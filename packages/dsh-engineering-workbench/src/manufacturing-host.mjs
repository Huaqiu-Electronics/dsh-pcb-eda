import { execFile } from 'node:child_process'
import { lstat, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import gerberToSvg from 'gerber-to-svg'
import { unzipSync } from 'fflate'
import { parseCsv, groupBomRows } from './bom-csv.ts'
import { localeFromHeader, t, translateFor } from './i18n.ts'
import { quoteBoard } from './price.mjs'
import { apply as navigation } from './tool.mjs'
import { validSnapshot } from './bom-snapshot.ts'
import { descriptionFields, manufacturerFields, mpnFields } from './bom-rows.ts'
import { Readable } from 'node:stream'
import { ORDERS_BROWSER_ROUTE, ORDERS_DOWNLOAD_ROUTE, ORDERS_OPEN_ROUTE, ORDERS_ROUTE, downloadHuaqiuArtifact, listHuaqiuOrders, openHuaqiuExternally, openHuaqiuOrders } from './orders/host.ts'
import { attachmentDisposition, isDownloadableUrl } from './orders/download.ts'
import {
  PROJECT_CONTEXT_LOCATE_ROUTE, PROJECT_CONTEXT_ROUTE, PROJECT_CONTEXT_SELECT_ROUTE,
  closeContext as closeProjectContext, locateProjectContext, readProjectContext, selectProjectContext,
} from './context/host.ts'
export { name, inject } from './tool.mjs'

const run = promisify(execFile)
const route = '/api/v1/engineering-workbench/manufacture'
const isLayer = name => /\.(gbr|ger|g[bt][clmops]|gko|gm\d+|g\d+|drl|xln)$/i.test(name)
const fields = [...mpnFields,...manufacturerFields,...descriptionFields,'Huaqiu PN','华秋料号']
const pendingSaves=new Map()

/** One sentence and a way back, for a download that failed inside a browser tab. */
function downloadErrorPage(message, locale = 'zh_CN'){
  const text=String(message).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
  return '<!doctype html><meta charset="utf-8"><title>'+translateFor(locale,'mfg.downloadFailed')+'</title>'+
    '<body style="font:14px/1.6 system-ui,sans-serif;padding:24px;color:#22302a;background:#fff">'+
    '<h1 style="font-size:15px;margin:0 0 8px">'+translateFor(locale,'mfg.thisFileCouldNotBe')+'</h1>'+
    `<p style="margin:0 0 14px;color:#5b6f63">${text}</p>`+
    '<button type="button" onclick="history.back()" style="padding:4px 10px">'+translateFor(locale,'mfg.back')+'</button>'+
    '</body>'
}
async function readSavedBom(file){
  let info
  try {info=await lstat(file)} catch(e){if(e.code==='ENOENT')return null;throw e}
  if(!info.isFile() || info.size>24*1024*1024)throw new Error(t('mfg.theSavedBomFileIs'))
  const saved=JSON.parse(await readFile(file,'utf8'))
  if(!validSnapshot(saved) || typeof saved.version!=='string' || typeof saved.savedAt!=='string')throw new Error(t('mfg.theSavedBomFileHas'))
  return saved
}
export async function saveBom(file,snapshot,expectedVersion){
  if(!validSnapshot(snapshot))throw new Error(t('mfg.theBomDataFormatIs'))
  const key=process.platform==='win32'?file.toLowerCase():file
  const write=(pendingSaves.get(key)??Promise.resolve()).catch(()=>{}).then(async()=>{
    const previous=await readSavedBom(file)
    if((previous?.version??null)!==expectedVersion)throw new Error(t('mfg.thisBomWasUpdatedIn'))
    const version=randomUUID(),savedAt=new Date().toISOString()
    const temp=file+'.'+version+'.tmp'
    try{
      await writeFile(temp,JSON.stringify({...snapshot,version,savedAt}),'utf8')
      await rename(temp,file)
    }finally{await rm(temp,{force:true})}
    return {version,savedAt}
  })
  pendingSaves.set(key,write)
  try{return await write}finally{if(pendingSaves.get(key)===write)pendingSaves.delete(key)}
}

async function exportText(service, source, kind, signal) {
  const cli = service.installations().kicad?.cli
  if (!cli) throw new Error(t('mfg.configureKicadInSettingsHardware'))
  const directory = await mkdtemp(join(tmpdir(), 'huaqiu-workbench-'))
  try {
    const output = join(directory, 'export.csv')
    const args = kind === 'bom'
      ? ['sch','export','bom','--fields',['Reference','Value','Footprint','QUANTITY','DNP',...fields].join(','),
          '--labels',['Refs','Value','Footprint','Qty','DNP',...fields].join(',')]
      : ['pcb','export','pos','--format','csv','--units','mm','--side','both']
    await run(cli, [...args, '--output', output, source.path], { windowsHide:true, signal, timeout:90000 })
    const text = await readFile(output,'utf8')
    return kind === 'bom' ? { rows:groupBomRows(parseCsv(text)) } : { text }
  } finally { await rm(directory, {recursive:true,force:true}) }
}

export async function searchOffers(tools, query, signal) {
  const find = tools.get('search_hqsch_parts')
  const supply = tools.get('get_hqsch_supply_chain')
  if (!find || !supply) throw new Error(t('mfg.enableTheHuaqiuPartSearch'))
  const page = await find.execute({query,page_size:6,require_eda_model:false}, {signal})
  const candidates = (page.items || []).filter(p => p.manufacturer?.id && p.mpn)
  if (!candidates.length) return { candidates:[] }
  signal.throwIfAborted()
  const offers = await supply.execute({parts:candidates.map(p => ({manufacturer_id:p.manufacturer.id,mpn:p.mpn}))}, {signal})
  return { candidates:candidates.map(p => ({
    mpn:p.mpn, manufacturer:p.manufacturer.name, manufacturerId:p.manufacturer.id, package:p.package, huaqiuPn:p.huaqiuPn,
    description:p.description,
    offers:offers.filter(o => o.manufacturerId === p.manufacturer.id && o.mpn.toUpperCase() === p.mpn.toUpperCase())
      .map(o => ({ vendor:o.vendorName || o.vendor, sku:o.sku, stock:o.stock, moq:o.moq, priceBreaks:o.priceBreaks }))
  })) }
}

async function renderLayer(text) {
  const warnings = new Set()
  const svg = await new Promise((resolve,reject) => {
    gerberToSvg(text, { attributes:{color:'#9ee4bd'} }, (error, svg) => error ? reject(error) : resolve(svg))
      .on('warning', warning => { if (warnings.size < 3) warnings.add(warning.message || String(warning)) })
  })
  return {svg,warnings:[...warnings]}
}

export async function manufacture(ctx, input, signal) {
  const {operation, path, quantity} = input
  if (operation === 'local-gerber') {
    if (typeof input.text !== 'string' || !input.text.trim() || Buffer.byteLength(input.text) > 16*1024*1024) throw new Error(t('mfg.theGerberFileIsEmpty'))
    return renderLayer(input.text)
  }
  if (operation === 'parts') {
    if (typeof input.query !== 'string' || !input.query.trim() || input.query.length > 200) throw new Error(t('mfg.invalidPartQuery'))
    return searchOffers(ctx.tools, input.query, signal)
  }
  const hardware = ctx.get('hardwareArtifacts')
  if (!hardware) throw new Error(t('mfg.enableTheHardwareEngineeringPlugin'))
  if (typeof path !== 'string' || path.length > 4096) throw new Error(t('mfg.selectAProjectFile'))
  if (operation === 'layers' || operation === 'gerber') {
    const pkg = await hardware.fabricate({boardPath:path,signal})
    const layers = pkg.archive.files.filter(f => isLayer(f.name))
    if (operation === 'layers') return {layers}
    const layer = layers.find(f => f.name === input.layer)
    if (!layer || layer.bytes > 32 * 1024 * 1024) throw new Error(t('mfg.theLayerDoesNotExist'))
    const files = unzipSync(pkg.archiveData, {filter:f => f.name === layer.name})
    return renderLayer(new TextDecoder().decode(files[layer.name]))
  }
  const source = await hardware.readSource({artifactPath:path, signal})
  if (source.kind === 'schematic' && (operation==='bom' || operation==='save-bom')){
    const file=source.path+'.hq-bom.json'
    if(operation==='save-bom')return saveBom(file,input.snapshot,input.version)
    let saved=null,warning=''
    try{saved=await readSavedBom(file)}catch(e){warning=t('mfg.theSavedBomCouldNot')+e.message}
    try{return {...await exportText(hardware,source,'bom',signal),saved,warning}}
    catch(e){
      if(!saved || signal.aborted)throw e
      return {rows:saved.lines.filter(l=>!l.row.manual).map(l=>l.row.source??l.row),saved,warning:t('mfg.theSchematicBomCouldNot')+e.message}
    }
  }
  if (source.kind !== 'pcb') throw new Error(t('mfg.selectAPcbFile'))
  if (operation === 'positions') return exportText(hardware, source, 'positions', signal)
  if (['pcb','smt'].includes(operation) && Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 100000) {
    return quoteBoard(operation,source.text,quantity,signal)
  }
  throw new Error(t('mfg.invalidManufacturingRequest'))
}

export function apply(ctx) {
  navigation(ctx)
  ctx.inject(['webServer'], scope => scope.effect(() => scope.webServer.register({
    kind:'exact', path:route, async handler(req,res) {
      if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json')) {
        res.writeHead(405); res.end(); return
      }
      res.setHeader('Content-Type','application/json; charset=utf-8')
      res.setHeader('Cache-Control','no-store')
      const ctrl = new AbortController()
      res.on('close', () => ctrl.abort())
      try {
        req.setEncoding('utf8')
        let body = ''
        for await (const chunk of req) {
          body += chunk
          if (body.length > 20*1024*1024) throw new Error(t('mfg.requestTooLarge'))
        }
        const data = await manufacture(ctx,JSON.parse(body),AbortSignal.any([ctrl.signal,AbortSignal.timeout(100000)]))
        res.end(JSON.stringify(data))
      } catch(error) {
        if (res.destroyed) return
        res.statusCode = 400
        res.end(JSON.stringify({error:error instanceof Error ? error.message : String(error)}))
      }
    },
  }), 'manufacturing preview and quotes'))
  // The account's Huaqiu orders (read-only). Kept off the manufacture route:
  // that one is a POST of the caller's own arguments, this one is a GET whose
  // answer depends on who is signed in.
  ctx.inject(['webServer'], scope => scope.effect(() => scope.webServer.register({
    kind:'exact', path:ORDERS_ROUTE, async handler(req,res) {
      if (req.method !== 'GET') { res.writeHead(405, {allow:'GET'}); res.end(); return }
      res.setHeader('Content-Type','application/json; charset=utf-8')
      res.setHeader('Cache-Control','no-store')
      const ctrl = new AbortController()
      res.on('close', () => ctrl.abort())
      try {
        const url = new URL(req.url ?? '/', 'http://dsh.internal')
        const data = await listHuaqiuOrders(ctx, {
          category: url.searchParams.get('category'),
          page: url.searchParams.get('page'),
          pageSize: url.searchParams.get('pageSize'),
          refresh: url.searchParams.get('refresh'),
        }, AbortSignal.any([ctrl.signal, AbortSignal.timeout(30000)]))
        res.end(JSON.stringify(data))
      } catch(error) {
        if (res.destroyed) return
        res.statusCode = typeof error?.status === 'number' ? error.status : 400
        res.end(JSON.stringify({error:error instanceof Error ? error.message : String(error)}))
      }
    },
  }), 'huaqiu orders'))
  // Signed-in handoff to the vendor's own order list. The token is attached
  // here, on the way out, and never returned to the panel: the browser tab gets
  // a 302 and follows it, and this handler keeps no copy of the URL it built.
  ctx.inject(['webServer'], scope => scope.effect(() => scope.webServer.register({
    kind:'exact', path:ORDERS_OPEN_ROUTE, async handler(req,res) {
      if (req.method !== 'GET') { res.writeHead(405, {allow:'GET'}); res.end(); return }
      // No caching, and no referrer on the way out: the query carries a session.
      res.setHeader('Cache-Control','no-store')
      res.setHeader('Referrer-Policy','no-referrer')
      try {
        const url = new URL(req.url ?? '/', 'http://dsh.internal')
        const location = await openHuaqiuOrders(ctx, { category: url.searchParams.get('category') })
        res.writeHead(302, {
          Location: location,
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        })
        res.end()
      } catch(error) {
        if (res.destroyed) return
        res.statusCode = typeof error?.status === 'number' ? error.status : 400
        res.setHeader('Content-Type','application/json; charset=utf-8')
        res.end(JSON.stringify({error:error instanceof Error ? error.message : String(error)}))
      }
    },
  }), 'huaqiu order handoff'))
  // One page in the browser the user is actually looking at. A redirect cannot
  // start a browser, and a window opened from inside the app stays in the app, so
  // the button posts here and this side runs the platform's open command with the
  // handoff URL `host.ts` built and allow-listed.
  ctx.inject(['webServer'], scope => scope.effect(() => scope.webServer.register({
    kind:'exact', path:ORDERS_BROWSER_ROUTE, async handler(req,res) {
      if (req.method !== 'POST') { res.writeHead(405, {allow:'POST'}); res.end(); return }
      res.setHeader('Content-Type','application/json; charset=utf-8')
      res.setHeader('Cache-Control','no-store')
      try {
        req.setEncoding('utf8')
        let body = ''
        for await (const chunk of req) {
          body += chunk
          if (body.length > 4096) throw new Error(t('mfg.requestTooLarge'))
        }
        const asked = body === '' ? {} : JSON.parse(body)
        const data = await openHuaqiuExternally(ctx, {
          category: typeof asked?.category === 'string' ? asked.category : null,
        })
        res.end(JSON.stringify({ ok: true, ...data }))
      } catch(error) {
        if (res.destroyed) return
        res.statusCode = typeof error?.status === 'number' ? error.status : 400
        res.end(JSON.stringify({error:error instanceof Error ? error.message : String(error)}))
      }
    },
  }), 'huaqiu order in the system browser'))
  // One fabrication file per click: the tab navigates here with the opaque
  // handle the order list handed out, and this route answers with the file
  // itself — or, when the vendor's file backend wants the site's own browser
  // session, with a redirect to that address. The vendor URL and the token stay
  // on this side (§12), and only handles this process minted resolve, so the
  // query cannot name a URL.
  ctx.inject(['webServer'], scope => scope.effect(() => scope.webServer.register({
    kind:'exact', path:ORDERS_DOWNLOAD_ROUTE, async handler(req,res) {
      if (req.method !== 'GET') { res.writeHead(405, {allow:'GET'}); res.end(); return }
      res.setHeader('Cache-Control','no-store')
      res.setHeader('X-Content-Type-Options','nosniff')
      const ctrl = new AbortController()
      res.on('close', () => ctrl.abort())
      const url = new URL(req.url ?? '/', 'http://dsh.internal')
      try {
        const outcome = await downloadHuaqiuArtifact(ctx, { ref: url.searchParams.get('ref') },
          AbortSignal.any([ctrl.signal, AbortSignal.timeout(60000)]))
        if (outcome.kind === 'vendor') {
          // The vendor's file backend authorises by the site's own browser
          // session, not by the API token: it answers 403 `Access Forbidden` to
          // this process and to a cookie-less browser alike (verified against
          // /files/pcbfile/… on 2026-12-10). So the tab is handed the vendor's
          // own address — the one its 下载 button uses — where that session can
          // do its job. Still allow-listed: a retained URL only ever points at a
          // Huaqiu host.
          if (!isDownloadableUrl(outcome.url)) {
            throw Object.assign(new Error(t('mfg.theHuaqiuFileAddressIs')), { status: 502 })
          }
          res.writeHead(302, {
            Location: outcome.url,
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
          })
          res.end()
          return
        }
        const {file} = outcome
        res.writeHead(200, {
          'Content-Type': file.contentType,
          'Content-Disposition': attachmentDisposition(file.fileName),
        })
        const body = Readable.fromWeb(file.body)
        // A browser that closes the tab must stop the upstream read, not just
        // leave it draining into a dead socket.
        res.on('close', () => body.destroy())
        body.on('error', () => res.destroy())
        body.pipe(res)
      } catch(error) {
        if (res.destroyed) return
        res.statusCode = typeof error?.status === 'number' ? error.status : 502
        const message = error instanceof Error ? error.message : String(error)
        // A click is a navigation, so a browser tab would otherwise show raw
        // JSON. Answer it with one short sentence and a way back; keep JSON for
        // anything that asked for it (a test, a script, the panel itself).
        if (String(req.headers.accept ?? '').includes('text/html')) {
          res.setHeader('Content-Type','text/html; charset=utf-8')
          res.end(downloadErrorPage(translateFor(localeFromHeader(req.headers['accept-language']), message), localeFromHeader(req.headers['accept-language'])))
          return
        }
        res.setHeader('Content-Type','application/json; charset=utf-8')
        res.end(JSON.stringify({error:message}))
      }
    },
  }), 'huaqiu order files'))
  // Which KiCad project this Session is on. The panel asks; the Host answers
  // from the Session's own binding, the workspace's last-active default, and
  // the existing discovery — in that order. Nothing here is cached in the
  // renderer, and a project that no longer resolves is reported, never replaced.
  registerProjectContext(ctx)
}

/**
 * The project-context surface: read, explicit selection, and Locate.
 *
 * Three exact routes rather than one prefix: each answers a different verb, and
 * an exact path cannot be shadowed by a vendor or a static handler.
 */
function registerProjectContext(ctx) {
  const json = (res, status, body) => {
    if (res.destroyed) return
    res.statusCode = status
    res.setHeader('Content-Type','application/json; charset=utf-8')
    res.setHeader('Cache-Control','no-store')
    res.end(JSON.stringify(body))
  }
  const failure = (res, error) => json(res, typeof error?.status === 'number' ? error.status : 500,
    {error:error instanceof Error ? error.message : String(error), code:error?.code})
  const readBody = async req => {
    req.setEncoding('utf8')
    let body = ''
    for await (const chunk of req) {
      body += chunk
      if (body.length > 8192) throw Object.assign(new Error(t('mfg.requestTooLarge')), { status: 413 })
    }
    return body === '' ? {} : JSON.parse(body)
  }
  // Loopback only, like the hardware routes: these paths write a Session's
  // project binding, so a page on another origin must not be able to post one.
  const trusted = req => {
    const host = String(req.headers.host ?? '')
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) return false
    const origin = req.headers.origin
    return origin === undefined || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(String(origin))
  }
  ctx.effect(() => () => { void closeProjectContext(ctx) }, 'engineering project context')
  ctx.inject(['webServer'], scope => scope.effect(() => scope.webServer.register({
    kind:'exact', path:PROJECT_CONTEXT_ROUTE, async handler(req,res) {
      if (!trusted(req)) { res.writeHead(403); res.end(); return }
      if (req.method !== 'GET') { res.writeHead(405, {allow:'GET'}); res.end(); return }
      try {
        const url = new URL(req.url ?? '/', 'http://dsh.internal')
        res.setHeader('Cache-Control','no-store')
        json(res, 200, await readProjectContext(ctx, {
          sessionId:url.searchParams.get('session'),
          cwdHint:url.searchParams.get('cwd'),
        }))
      } catch(error) { failure(res, error) }
    },
  }), 'engineering project context'))
  ctx.inject(['webServer'], scope => scope.effect(() => scope.webServer.register({
    kind:'exact', path:PROJECT_CONTEXT_SELECT_ROUTE, async handler(req,res) {
      if (!trusted(req)) { res.writeHead(403); res.end(); return }
      if (req.method !== 'POST') { res.writeHead(405, {allow:'POST'}); res.end(); return }
      try {
        const asked = await readBody(req)
        json(res, 200, await selectProjectContext(ctx, {
          sessionId:asked?.session, projectPath:asked?.projectPath, cwdHint:asked?.cwd,
        }))
      } catch(error) { failure(res, error) }
    },
  }), 'engineering project selection'))
  ctx.inject(['webServer'], scope => scope.effect(() => scope.webServer.register({
    kind:'exact', path:PROJECT_CONTEXT_LOCATE_ROUTE, async handler(req,res) {
      if (!trusted(req)) { res.writeHead(403); res.end(); return }
      if (req.method !== 'POST') { res.writeHead(405, {allow:'POST'}); res.end(); return }
      try {
        const asked = await readBody(req)
        json(res, 200, await locateProjectContext(ctx, {
          sessionId:asked?.session, cwdHint:asked?.cwd,
        }))
      } catch(error) { failure(res, error) }
    },
  }), 'engineering project locate'))
}

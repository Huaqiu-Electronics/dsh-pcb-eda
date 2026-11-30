import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import gerberToSvg from 'gerber-to-svg'
import { unzipSync } from 'fflate'
import { parseCsv, groupBomRows } from '../../hardware-artifacts/src/bom.ts'
import { quoteBoard } from './price.mjs'
import { apply as navigation } from './tool.mjs'
export { name, inject } from './tool.mjs'

const run = promisify(execFile)
const route = '/api/v1/engineering-workbench/manufacture'
const isLayer = name => /\.(gbr|ger|g[bt][clmops]|gko|gm\d+|g\d+|drl|xln)$/i.test(name)
const fields = ['MPN','Mpn','Manufacturer Part Number','型号','制造商料号','Manufacturer','品牌','Huaqiu PN','华秋料号']

async function exportText(service, source, kind, signal) {
  const cli = service.installations().kicad?.cli
  if (!cli) throw new Error('请在「设置 → 硬件工程」配置 KiCad。')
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
  if (!find || !supply) throw new Error('请启用华秋器件搜索插件。')
  const page = await find.execute({query,page_size:6,require_eda_model:false}, {signal})
  const candidates = (page.items || []).filter(p => p.manufacturer?.id && p.mpn)
  if (!candidates.length) return { candidates:[] }
  signal.throwIfAborted()
  const offers = await supply.execute({parts:candidates.map(p => ({manufacturer_id:p.manufacturer.id,mpn:p.mpn}))}, {signal})
  return { candidates:candidates.map(p => ({
    mpn:p.mpn, manufacturer:p.manufacturer.name, manufacturerId:p.manufacturer.id, package:p.package, huaqiuPn:p.huaqiuPn,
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
    if (typeof input.text !== 'string' || !input.text.trim() || Buffer.byteLength(input.text) > 16*1024*1024) throw new Error('Gerber 文件为空或超过 16 MiB。')
    return renderLayer(input.text)
  }
  if (operation === 'parts') {
    if (typeof input.query !== 'string' || !input.query.trim() || input.query.length > 200) throw new Error('无效的器件查询。')
    return searchOffers(ctx.tools, input.query, signal)
  }
  const hardware = ctx.get('hardwareArtifacts')
  if (!hardware) throw new Error('请启用硬件工程插件。')
  if (typeof path !== 'string' || path.length > 4096) throw new Error('请选择工程文件。')
  if (operation === 'layers' || operation === 'gerber') {
    const pkg = await hardware.fabricate({boardPath:path,signal})
    const layers = pkg.archive.files.filter(f => isLayer(f.name))
    if (operation === 'layers') return {layers}
    const layer = layers.find(f => f.name === input.layer)
    if (!layer || layer.bytes > 32 * 1024 * 1024) throw new Error('图层不存在或超出 32 MiB 预览上限。')
    const files = unzipSync(pkg.archiveData, {filter:f => f.name === layer.name})
    return renderLayer(new TextDecoder().decode(files[layer.name]))
  }
  const source = await hardware.readSource({artifactPath:path, signal})
  if (operation === 'bom' && source.kind === 'schematic') return exportText(hardware, source, 'bom', signal)
  if (source.kind !== 'pcb') throw new Error('请选择 PCB 文件。')
  if (operation === 'positions') return exportText(hardware, source, 'positions', signal)
  if (['pcb','smt'].includes(operation) && Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 100000) {
    return quoteBoard(operation,source.text,quantity,signal)
  }
  throw new Error('制造请求参数无效。')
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
          if (body.length > 20*1024*1024) throw new Error('请求过大。')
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
}

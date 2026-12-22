import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { accessToken, downloadHuaqiuArtifact, listHuaqiuOrders } from '../src/orders/host'
import {
  ARTIFACT_LIMIT,
  ArtifactFailure,
  ArtifactRegistry,
  attachmentDisposition,
  dispositionName,
  downloadArtifact,
  isDownloadableUrl,
  tokenForUrl,
} from '../src/orders/download'
import { ORDER_ORIGINS } from '../src/orders/providers'
import { CNC_FILE_URL, PRINT3D_FILE_URL, cncFileUrl, print3dFileUrl } from '../src/orders/sites'

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/huaqiu/${name}`, import.meta.url), 'utf8')) as unknown
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.HUAQIU_ACCESS_TOKEN
})

it('only accepts https URLs on a Huaqiu domain', () => {
  expect(isDownloadableUrl('https://www.hqpcb.com/files/pcbfile/demo/demo-board.zip')).toBe(true)
  expect(isDownloadableUrl('https://file1.huaqiu.com/web3/demo/bom.csv')).toBe(true)
  expect(isDownloadableUrl('https://www.hq3dp.cn/hq3dp/model.stl')).toBe(true)
  expect(isDownloadableUrl('https://www.hqcncx.cn/hqcnc/customer/download/file?fileId=a')).toBe(true)
  // A lookalike host is not a subdomain, and plain http is never accepted.
  expect(isDownloadableUrl('https://hqpcb.com.evil.test/a.zip')).toBe(false)
  expect(isDownloadableUrl('https://evilhuaqiu.com/a.zip')).toBe(false)
  expect(isDownloadableUrl('http://www.hqpcb.com/a.zip')).toBe(false)
  expect(isDownloadableUrl('javascript:alert(1)')).toBe(false)
  expect(isDownloadableUrl('not a url')).toBe(false)
})

it('keeps a handle for a downloadable URL and refuses everything else', () => {
  const registry = new ArtifactRegistry()
  const handle = registry.retain('https://www.hqpcb.com/files/demo.zip', 'demo.zip', 'pcb')
  expect(handle).toBeTypeOf('string')
  expect(registry.resolve(handle!)).toEqual({
    url: 'https://www.hqpcb.com/files/demo.zip', name: 'demo.zip', category: 'pcb',
  })
  expect(registry.retain('https://example.test/demo.zip', 'demo.zip', 'pcb')).toBeUndefined()
  expect(registry.resolve('never-issued')).toBeUndefined()
})

it('forgets a handle once its lifetime is over and keeps the map bounded', () => {
  let clock = 1_000
  const registry = new ArtifactRegistry({ ttlMs: 500, limit: 2, now: () => clock })
  const first = registry.retain('https://www.hqpcb.com/a.zip', 'a.zip', 'pcb')!
  clock += 499
  expect(registry.resolve(first)).toBeDefined()
  clock += 1
  expect(registry.resolve(first)).toBeUndefined()

  const a = registry.retain('https://www.hqpcb.com/a.zip', 'a.zip', 'pcb')!
  registry.retain('https://www.hqpcb.com/b.zip', 'b.zip', 'pcb')
  registry.retain('https://www.hqpcb.com/c.zip', 'c.zip', 'pcb')
  // Oldest first: the map can never grow past the limit, however long the panel runs.
  expect(registry.size).toBe(2)
  expect(registry.resolve(a)).toBeUndefined()
  registry.clear()
  expect(registry.size).toBe(0)
  expect(ARTIFACT_LIMIT).toBeGreaterThan(0)
})

it('builds a 3D file address on the 3D provider host', () => {
  const url = new URL(print3dFileUrl('id-1', '模型 1.stl'))
  // The route is a site literal, the origin a provider one: pin them together.
  expect(`${url.origin}${url.pathname}`).toBe(PRINT3D_FILE_URL)
  expect(url.origin).toBe(ORDER_ORIGINS['3d-print'])
  expect(url.searchParams.get('fileId')).toBe('id-1')
  expect(url.searchParams.get('fileName')).toBe('模型 1.stl')
  expect(isDownloadableUrl(url.toString())).toBe(true)
  expect(tokenForUrl(url.toString(), '3d-print')).toBe(true)
})

it('builds a CNC file address on the CNC provider host', () => {
  const url = new URL(cncFileUrl('id-2', '零件 2.step'))
  expect(`${url.origin}${url.pathname}`).toBe(CNC_FILE_URL)
  expect(url.origin).toBe(ORDER_ORIGINS.cnc)
  expect(url.searchParams.get('fileId')).toBe('id-2')
  expect(url.searchParams.get('fileName')).toBe('零件 2.step')
  expect(isDownloadableUrl(url.toString())).toBe(true)
  expect(tokenForUrl(url.toString(), 'cnc')).toBe(true)
})

it('sends the session token to the provider API host and nowhere else', () => {
  expect(tokenForUrl('https://www.hqpcb.com/files/pcbfile/demo/demo-board.zip', 'pcb')).toBe(true)
  expect(tokenForUrl('https://file1.huaqiu.com/web3/demo/bom.csv', 'pcba')).toBe(false)
  expect(tokenForUrl('https://dfmfile1.hqpcb.com/group3/a.png', 'pcb')).toBe(false)
})

it('streams a file with an attachment name, preferring the vendor header', async () => {
  const calls: { url: string; headers: Record<string, string> }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string> })
    return new Response('gerber-bytes', {
      headers: {
        'content-type': 'application/zip',
        'content-disposition': "attachment; filename=\"renamed.zip\"; filename*=UTF-8''%E6%9D%BF.zip",
        // A declared length must not be trusted: fetch decompresses the body.
        'content-length': '999',
      },
    })
  }))

  const file = await downloadArtifact({ url: 'https://www.hqpcb.com/a.zip', name: 'a.zip', token: 't' })
  expect(calls[0]!.headers.authorization).toBe('t')
  expect(file.contentType).toBe('application/zip')
  expect(file.fileName).toBe('板.zip')
  expect(await new Response(file.body).text()).toBe('gerber-bytes')
})

it('refuses an HTML answer instead of saving a login page as the file', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>login</html>', {
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })))
  await expect(downloadArtifact({ url: 'https://www.hqpcb.com/a.zip', name: 'a.zip' }))
    .rejects.toBeInstanceOf(ArtifactFailure)
})

it('reports a rejected session and a vendor error differently', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 403 })))
  const denied = await downloadArtifact({ url: 'https://www.hqpcb.com/a.zip', name: 'a.zip' }).catch(e => e)
  expect(denied).toBeInstanceOf(ArtifactFailure)
  expect(denied.status).toBe(0)

  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })))
  const broken = await downloadArtifact({ url: 'https://www.hqpcb.com/a.zip', name: 'a.zip' }).catch(e => e)
  expect(broken.status).toBe(502)
})

it('writes an attachment header a Chinese file name survives', () => {
  const header = attachmentDisposition('板-BOM.csv')
  expect(header.startsWith('attachment; filename="')).toBe(true)
  // The ASCII form stays readable, the encoded form carries the real name.
  expect(header).toContain("filename*=UTF-8''%E6%9D%BF-BOM.csv")
  expect(dispositionName(header)).toBe('板-BOM.csv')
  expect(dispositionName('attachment; filename=plain.zip')).toBe('plain.zip')
  expect(dispositionName(null)).toBeUndefined()
})

it('mints a handle while listing orders, then serves the file behind it', async () => {
  process.env.HUAQIU_ACCESS_TOKEN = 'token-1'
  const host = { get: () => undefined }
  const list = vi.fn(async () => json(fixture('pcb/expired.json')))
  vi.stubGlobal('fetch', list)

  const answer = await listHuaqiuOrders(host as never, { category: 'pcb' })
  const order = answer.items[0]!
  const ref = order.artifacts?.[0]?.ref
  expect(order.artifacts?.[0]).toMatchObject({ name: 'demo-board.zip', kind: 'PCB 文件' })
  expect(ref).toBeTypeOf('string')
  // The URL is not in the answer the renderer receives.
  expect(JSON.stringify(answer)).not.toContain('pcbfile_full')

  const download = vi.fn(async () => new Response('zip', { headers: { 'content-type': 'application/zip' } }))
  vi.stubGlobal('fetch', download)
  const outcome = await downloadHuaqiuArtifact(host as never, { ref })
  expect(outcome.kind).toBe('file')
  const [calledUrl, init] = download.mock.calls[0]! as unknown as [string, RequestInit]
  expect(calledUrl).toBe('https://www.hqpcb.com/files/pcbfile/demo/demo-board.zip')
  expect((init.headers as Record<string, string>).authorization).toBe('token-1')
})

it('does not send the token to the PCBA file host, and hands a login page to the browser', async () => {
  process.env.HUAQIU_ACCESS_TOKEN = 'token-2'
  const host = { get: () => undefined }
  vi.stubGlobal('fetch', vi.fn(async () => json(fixture('pcba/demand.json'))))
  const answer = await listHuaqiuOrders(host as never, { category: 'pcba' })
  const boms = answer.items[0]!.artifacts ?? []
  const bom = boms.find(file => file.kind === 'BOM')!
  expect(bom.ref).toBeTypeOf('string')

  const download = vi.fn(async () => new Response('<html>login</html>', {
    headers: { 'content-type': 'text/html' },
  }))
  vi.stubGlobal('fetch', download)
  const outcome = await downloadHuaqiuArtifact(host as never, { ref: bom.ref })
  // A login page is never saved as a CSV: the browser gets the vendor address
  // and the site's own session, which is the only credential that opens it.
  expect(outcome).toEqual({
    kind: 'vendor',
    url: 'https://file1.huaqiu.com/web3/demo/sensor-board-bom.csv',
  })
  const [, init] = download.mock.calls[0]! as unknown as [string, RequestInit]
  expect((init.headers as Record<string, string>).authorization).toBeUndefined()
})

it('hands the browser the vendor address when the PCB file backend refuses', async () => {
  // The captured PCB `pcbfile_full` is a PHP route that authorises by the site's
  // browser session: it answers 403 to the API token, to the token as a query
  // parameter and to a cookie-less browser alike. Nothing a server-side fetch
  // can add will open it, so the click ends at the vendor's own address.
  process.env.HUAQIU_ACCESS_TOKEN = 'token-4'
  const host = { get: () => undefined }
  vi.stubGlobal('fetch', vi.fn(async () => json(fixture('pcb/expired.json'))))
  const answer = await listHuaqiuOrders(host as never, { category: 'pcb' })
  const ref = answer.items[0]!.artifacts?.[0]?.ref
  expect(ref).toBeTypeOf('string')

  vi.stubGlobal('fetch', vi.fn(async () => new Response('<h1>Access Forbidden</h1>', {
    status: 403,
    headers: { 'content-type': 'text/html; charset=UTF-8' },
  })))
  const outcome = await downloadHuaqiuArtifact(host as never, { ref })
  expect(outcome).toEqual({
    kind: 'vendor',
    url: 'https://www.hqpcb.com/files/pcbfile/demo/demo-board.zip',
  })
  // The address is on a Huaqiu host, so the route may redirect to it.
  expect(isDownloadableUrl((outcome as { url: string }).url)).toBe(true)
})

it('builds a 3D model address from its file id, then serves it with the token', async () => {
  process.env.HUAQIU_ACCESS_TOKEN = 'token-3'
  const host = { get: () => undefined }
  vi.stubGlobal('fetch', vi.fn(async () => json(fixture('print3d/order.json'))))
  const answer = await listHuaqiuOrders(host as never, { category: '3d-print' })
  const model = answer.items[0]!.artifacts?.[0]
  expect(model).toMatchObject({ name: 'demo-model.stl', kind: '3D 模型' })
  expect(model?.ref).toBeTypeOf('string')
  // The list payload carries no address, so nothing of one appears in the answer.
  expect(JSON.stringify(answer)).not.toContain('hq3dp.cn')

  const download = vi.fn(async () => new Response('solid', { headers: { 'content-type': 'model/stl' } }))
  vi.stubGlobal('fetch', download)
  const outcome = await downloadHuaqiuArtifact(host as never, { ref: model!.ref })
  expect(outcome.kind).toBe('file')
  const [calledUrl, init] = download.mock.calls[0]! as unknown as [string, RequestInit]
  expect(calledUrl).toBe(
    'https://www.hq3dp.cn/hq3dp/customer/download/file?fileId=example-file-9300001&fileName=demo-model.stl',
  )
  expect((init.headers as Record<string, string>).authorization).toBe('token-3')
})

it('builds a CNC model address from its file id, then serves it with the token', async () => {
  process.env.HUAQIU_ACCESS_TOKEN = 'token-5'
  const host = { get: () => undefined }
  vi.stubGlobal('fetch', vi.fn(async () => json(fixture('cnc/order.json'))))
  const answer = await listHuaqiuOrders(host as never, { category: 'cnc' })
  const model = answer.items[0]!.artifacts?.[0]
  expect(model).toMatchObject({ name: 'demo-part.step', kind: 'CNC 模型' })
  expect(model?.ref).toBeTypeOf('string')
  expect(JSON.stringify(answer)).not.toContain('hqcncx.cn')

  const download = vi.fn(async () => new Response('solid', { headers: { 'content-type': 'application/octet-stream' } }))
  vi.stubGlobal('fetch', download)
  const outcome = await downloadHuaqiuArtifact(host as never, { ref: model!.ref })
  expect(outcome.kind).toBe('file')
  const [calledUrl, init] = download.mock.calls[0]! as unknown as [string, RequestInit]
  expect(calledUrl).toBe(
    'https://www.hqcncx.cn/hqcnc/customer/download/file?fileId=example-file-9400001&fileName=demo-part.step',
  )
  expect((init.headers as Record<string, string>).authorization).toBe('token-5')
})

it('refuses a missing or unknown handle without touching the network', async () => {
  const host = { get: () => undefined }
  const fetchSpy = vi.fn()
  vi.stubGlobal('fetch', fetchSpy)
  await expect(downloadHuaqiuArtifact(host as never, { ref: '  ' })).rejects.toThrow(/ref/u)
  await expect(downloadHuaqiuArtifact(host as never, { ref: 'not-a-handle' }))
    .rejects.toMatchObject({ status: 410 })
  expect(fetchSpy).not.toHaveBeenCalled()
})

it('resolves the token from the environment before the auth service', async () => {
  const auth = { getAccessToken: vi.fn(async () => 'from-auth') }
  const host = { get: (name: string) => name === 'huaqiuAuth' ? { auth } : undefined }
  process.env.HUAQIU_ACCESS_TOKEN = 'from-env'
  expect(await accessToken(host as never)()).toBe('from-env')
  delete process.env.HUAQIU_ACCESS_TOKEN
  expect(await accessToken(host as never)()).toBe('from-auth')
})

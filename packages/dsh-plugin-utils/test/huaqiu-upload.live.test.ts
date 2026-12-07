/**
 * Live contract probes for https://www.eda.cn/openapi/datastream/upload.
 *
 * All tests are skipped by default. Run the read-only probes with:
 *
 *   HUAQIU_UPLOAD_LIVE=1 pnpm --filter @huaqiu/dsh-plugin-utils test
 *
 * The write cases create throwaway public artifacts on eda.cn and are gated
 * separately — opt in only when that is acceptable:
 *
 *   HUAQIU_UPLOAD_LIVE=1 HUAQIU_UPLOAD_LIVE_WRITE=1 pnpm --filter @huaqiu/dsh-plugin-utils test
 *
 * Read-only observations recorded 2026-12-08: GET → 405 `Allow: POST`;
 * OPTIONS → reflected CORS headers; POST with JSON `{}` → HTTP 200 +
 * `{code:500000,message,result:null}`; POST multipart without `file` → HTTP
 * 400 Spring error document. No file is stored by those probes.
 *
 * Write observations: the endpoint filters by filename suffix (case-insensitive,
 * last suffix wins), not by MIME type or bytes. `.zip`, `.gz`/`.tar.gz`,
 * `.json`, `.png`, `.jpg`/`.jpeg`, `.gif`, `.txt`, `.csv`, `.pdf`, `.docx`,
 * `.xlsx`, `.7z`, `.rar` and `.mp4` were accepted. DSH source types
 * (`.js`, `.mjs`, `.d.mts`, `.yml`, `.svg`, `.md`) and npm tarballs
 * (`.tgz`, `.tar`) were rejected with business code `50000` and message
 * `上传文件返回失败: 不支持的文件类型`.
 */
import { describe, expect, it } from 'vitest'
import {
  createZip, HUAQIU_DATASTREAM_UPLOAD_URL, HuaqiuUploadError,
  isAcceptedHuaqiuUploadFilename, uploadArchive, uploadZip,
} from '../src/huaqiu-upload'

const live = process.env.HUAQIU_UPLOAD_LIVE === '1'
const write = process.env.HUAQIU_UPLOAD_LIVE_WRITE === '1'
const text = new TextEncoder()

describe.skipIf(!live)('Huaqiu datastream upload — live endpoint', () => {
  it('allows POST only', async () => {
    const response = await fetch(HUAQIU_DATASTREAM_UPLOAD_URL, { method: 'GET' })
    expect(response.status).toBe(405)
    expect(response.headers.get('allow')).toContain('POST')
  })

  it('reflects the origin on a CORS preflight', async () => {
    const response = await fetch(HUAQIU_DATASTREAM_UPLOAD_URL, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:3080',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:3080')
    expect(response.headers.get('access-control-allow-methods')).toContain('POST')
  })

  it('returns HTTP 200 with a business error code for a bad JSON body', async () => {
    const response = await fetch(HUAQIU_DATASTREAM_UPLOAD_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    expect(response.status).toBe(200)
    const payload = await response.json() as { code: number; message: string; result: unknown }
    expect(payload.code).toBe(500000)
    expect(payload.result).toBeNull()
    expect(typeof payload.message).toBe('string')
  })

  it('returns HTTP 400 when multipart has no file part', async () => {
    const form = new FormData()
    form.append('other', 'probe')
    const response = await fetch(HUAQIU_DATASTREAM_UPLOAD_URL, { method: 'POST', body: form })
    expect(response.status).toBe(400)
    const payload = await response.json() as { error: string; path: string }
    expect(payload.error).toBe('Bad Request')
    expect(payload.path).toBe('/openapi/datastream/upload')
  })
})

describe.skipIf(!live || !write)('Huaqiu datastream upload — live artifact types (writes fixtures)', () => {
  const zip = createZip([{ name: 'package.json', data: '{}' }])

  const accepted = [
    { name: 'plugin.zip', contentType: 'application/zip', bytes: zip },
    { name: 'plugin.tar.gz', contentType: 'application/gzip', bytes: text.encode('tarball probe') },
    { name: 'market-index.json', contentType: 'application/json', bytes: text.encode('{"format":1}') },
    { name: 'icon.png', contentType: 'image/png', bytes: text.encode('image probe') },
    { name: 'photo.jpeg', contentType: 'image/jpeg', bytes: text.encode('image probe') },
    { name: 'notes.txt', contentType: 'text/plain', bytes: text.encode('text probe') },
    // Extension-only check: the bytes and MIME type are deliberately wrong.
    { name: 'mislabelled.zip', contentType: 'text/plain', bytes: text.encode('not really a zip') },
  ]

  it.each(accepted)('accepts $name and serves the hosted URL', async ({ name, contentType, bytes }) => {
    expect(isAcceptedHuaqiuUploadFilename(name)).toBe(true)
    const result = await uploadArchive(bytes, { filename: `dsh-plugin-utils-probe-${name}`, contentType })
    expect(result.code).toBe(200000)
    expect(result.url).toMatch(/^https:\/\/file\.eda\.cn\//)
    expect(result.raw.result?.fileSize).toBe(bytes.length)
    const hosted = await fetch(result.url)
    expect(hosted.status).toBe(200)
    expect(new Uint8Array(await hosted.arrayBuffer())).toEqual(bytes)
  }, 30_000)

  const rejected = [
    { name: 'plugin.tgz', contentType: 'application/gzip', bytes: text.encode('npm tarball') },
    { name: 'plugin.tar', contentType: 'application/x-tar', bytes: text.encode('npm tarball') },
    { name: 'plugin.js', contentType: 'text/javascript', bytes: text.encode('module.exports = 1') },
    { name: 'plugin.mjs', contentType: 'text/javascript', bytes: zip },
    { name: 'plugin.d.mts', contentType: 'text/plain', bytes: text.encode('export {}') },
    { name: 'cordis.patch.yml', contentType: 'text/yaml', bytes: text.encode('name: probe') },
    { name: 'icon.svg', contentType: 'image/svg+xml', bytes: text.encode('<svg/>') },
    { name: 'README.md', contentType: 'text/markdown', bytes: text.encode('# probe') },
    { name: 'no-suffix', contentType: 'application/octet-stream', bytes: text.encode('probe') },
  ]

  it.each(rejected)('rejects $name with business code 50000', async ({ name, contentType, bytes }) => {
    expect(isAcceptedHuaqiuUploadFilename(name)).toBe(false)
    const failure = await uploadArchive(bytes, {
      filename: `dsh-plugin-utils-probe-${name}`,
      contentType,
    }).catch(error => error)
    expect(failure).toBeInstanceOf(HuaqiuUploadError)
    expect(failure.code).toBe(50000)
    expect(failure.message).toContain('不支持的文件类型')
  }, 30_000)

  it('uploads a complete plugin ZIP and returns a fetchable project archive', async () => {
    const result = await uploadZip(
      [
        { name: 'package.json', data: '{"name":"probe","version":"0.0.0"}' },
        { name: 'cordis.patch.yml', data: 'name: probe' },
        { name: 'lib/index.mjs', data: 'export const ok = true\n' },
        { name: 'locale/zh-CN.json', data: '{}' },
      ],
      { filename: 'dsh-plugin-utils-probe-plugin.zip' },
    )
    expect(result.code).toBe(200000)
    expect(result.raw.result?.fileSuffix).toBe('zip')
    expect(result.raw.result?.type).toBe(13)
    const hosted = await fetch(result.url)
    expect(hosted.status).toBe(200)
    expect(hosted.headers.get('content-type')).toBe('application/zip')
  }, 30_000)
})

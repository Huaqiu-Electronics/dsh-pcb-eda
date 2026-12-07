import { describe, expect, it, vi } from 'vitest'
import {
  createZip, HUAQIU_DATASTREAM_UPLOAD_URL, HUAQIU_UPLOAD_SUCCESS_CODE,
  HuaqiuUploadError, huaqiuUploadSuffix, isAcceptedHuaqiuUploadFilename,
  isDistributablePluginFile, normalizeEntryName,
  selectDistributablePluginFiles, uploadArchive, uploadZip,
  type HuaqiuUploadResponse,
} from '../src/huaqiu-upload'

type FetchArgs = Parameters<typeof fetch>
type Captured = { input: FetchArgs[0]; init?: RequestInit }

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(typeof payload === 'string' ? payload : JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function stubFetch(payload: unknown, status = 200): { fetchImpl: typeof fetch; calls: Captured[] } {
  const calls: Captured[] = []
  const fetchImpl = vi.fn(async (input: FetchArgs[0], init?: RequestInit) => {
    calls.push({ input, init })
    return jsonResponse(payload, status)
  }) as unknown as typeof fetch
  return { fetchImpl, calls }
}

function partOf(init: RequestInit | undefined): File {
  expect(init?.body).toBeInstanceOf(FormData)
  const part = (init!.body as FormData).get('file')
  expect(part).toBeInstanceOf(File)
  return part as File
}

describe('ZIP packaging', () => {
  it('writes a valid STORE archive with the expected entry and CRC', () => {
    const zip = createZip([{ name: 'README.md', data: 'hello' }])
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
    expect(view.getUint32(0, true)).toBe(0x04034b50) // local file header
    expect(view.getUint16(8, true)).toBe(0) // STORE, not deflate
    expect(view.getUint16(10, true)).toBe(0) // no UTF-8 flag for ASCII names
    expect(view.getUint32(14, true)).toBe(0x3610a686) // CRC32("hello")
    expect(view.getUint32(18, true)).toBe(5)
    expect(view.getUint32(22, true)).toBe(5)
    expect(new TextDecoder().decode(zip.subarray(30, 39))).toBe('README.md')
    expect(new TextDecoder().decode(zip.subarray(39, 44))).toBe('hello')
  })

  it('is deterministic and supports text, bytes and ArrayBuffer input', () => {
    const entries = [
      { name: 'package.json', data: '{"name":"x"}' },
      { name: 'lib/index.mjs', data: new Uint8Array([0, 1, 2]) },
      { name: 'lib/index.d.mts', data: new Uint8Array([3, 4]).buffer },
    ]
    expect(createZip(entries)).toEqual(createZip(entries))
  })

  it('sets the UTF-8 flag for non-ASCII entry names', () => {
    const zip = createZip([{ name: 'locale/中文.json', data: '{}' }])
    expect(new DataView(zip.buffer).getUint16(6, true)).toBe(0x0800)
  })

  it('rejects unsafe entry names before any bytes are written', () => {
    for (const name of ['/etc/passwd', 'C:\\secret', '../escape', 'a/../b', 'a//b', '', './']) {
      expect(() => normalizeEntryName(name)).toThrow(HuaqiuUploadError)
      expect(() => createZip([{ name, data: 'x' }])).toThrow(HuaqiuUploadError)
    }
    expect(normalizeEntryName('./lib/a.mjs')).toBe('lib/a.mjs')
  })

  it('rejects empty archives and unsupported data', () => {
    expect(() => createZip([])).toThrow(/empty archive/)
    expect(() => createZip([{ name: 'a', data: 1 as unknown as string }])).toThrow(HuaqiuUploadError)
  })
})

describe('uploadArchive wire contract', () => {
  it('POSTs one multipart file part named "file" with a .zip filename', async () => {
    const { fetchImpl, calls } = stubFetch({
      code: HUAQIU_UPLOAD_SUCCESS_CODE,
      message: 'ok',
      result: { url: 'https://cdn.eda.cn/a/project.zip' },
    })
    const result = await uploadZip([{ name: 'project.kicad_pro', data: '{}' }], {
      fetchImpl,
      filename: 'project.zip',
    })

    expect(calls).toHaveLength(1)
    expect(String(calls[0]!.input)).toBe(HUAQIU_DATASTREAM_UPLOAD_URL)
    expect(calls[0]!.init?.method).toBe('POST')
    const part = partOf(calls[0]!.init)
    expect(part.name).toBe('project.zip')
    expect(part.type).toBe('application/zip')
    expect((await part.arrayBuffer()).byteLength).toBeGreaterThan(0)
    expect((calls[0]!.init!.body as FormData).get('other')).toBeNull()
    expect(result).toEqual({
      url: 'https://cdn.eda.cn/a/project.zip',
      code: 200000,
      message: 'ok',
      raw: {
        code: 200000,
        message: 'ok',
        result: { url: 'https://cdn.eda.cn/a/project.zip' },
      },
    })
  })

  it('accepts prebuilt ZIP bytes and custom transport options', async () => {
    const { fetchImpl, calls } = stubFetch({ code: 200000, result: { url: 'https://example.test/x.zip' } })
    const controller = new AbortController()
    await uploadArchive(createZip([{ name: 'a.txt', data: 'a' }]), {
      fetchImpl,
      endpoint: 'https://proxy.test/upload',
      fieldName: 'archive',
      filename: 'custom.zip',
      contentType: 'application/octet-stream',
      headers: { 'x-test': '1' },
      signal: controller.signal,
    })
    expect(String(calls[0]!.input)).toBe('https://proxy.test/upload')
    expect(calls[0]!.init?.signal).toBe(controller.signal)
    expect(calls[0]!.init?.headers).toEqual({ 'x-test': '1' })
    const part = (calls[0]!.init!.body as FormData).get('archive') as File
    expect(part.name).toBe('custom.zip')
    expect(part.type).toBe('application/octet-stream')
  })

  it('wraps a typed Blob without changing its content type', async () => {
    const { fetchImpl, calls } = stubFetch({ code: 200000, result: { url: 'ok' } })
    const blob = new Blob([createZip([{ name: 'a', data: 'a' }]) as BlobPart], { type: 'application/zip' })
    await uploadArchive(blob, { fetchImpl })
    expect(partOf(calls[0]!.init).type).toBe('application/zip')
  })

  it('treats HTTP 400 Spring errors as transport failures', async () => {
    const { fetchImpl } = stubFetch(
      { timestamp: '2026-12-08 00:24:20', status: 400, error: 'Bad Request', path: '/openapi/datastream/upload' },
      400,
    )
    await expect(uploadZip([{ name: 'a', data: 'a' }], { fetchImpl })).rejects.toMatchObject({
      name: 'HuaqiuUploadError',
      status: 400,
      message: 'upload endpoint HTTP 400',
    })
  })

  it('treats HTTP 200 with a non-success code as a business failure', async () => {
    const payload: HuaqiuUploadResponse = { code: 500000, message: '系统开小差啦', result: null }
    const { fetchImpl } = stubFetch(payload)
    const error = await uploadZip([{ name: 'a', data: 'a' }], { fetchImpl }).catch(caught => caught)
    expect(error).toBeInstanceOf(HuaqiuUploadError)
    expect(error).toMatchObject({ code: 500000, status: 200, raw: payload })
    expect(error.message).toContain('系统开小差啦')
  })

  it('rejects success codes without a usable URL', async () => {
    for (const payload of [
      { code: 200000, result: null },
      { code: 200000, result: {} },
      { code: 200000, result: { url: '' } },
      { code: 400000, message: 'bad', result: { url: 'https://example.test/a' } },
    ]) {
      const { fetchImpl } = stubFetch(payload)
      await expect(uploadZip([{ name: 'a', data: 'a' }], { fetchImpl })).rejects.toBeInstanceOf(HuaqiuUploadError)
    }
  })

  it('rejects non-JSON and malformed envelopes', async () => {
    for (const body of ['<html>nope</html>', '{"message":"missing code"}', 'null']) {
      const { fetchImpl } = stubFetch(body)
      await expect(uploadZip([{ name: 'a', data: 'a' }], { fetchImpl })).rejects.toBeInstanceOf(HuaqiuUploadError)
    }
  })

  it('propagates fetch failures instead of inventing a URL', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('network down') }) as unknown as typeof fetch
    await expect(uploadZip([{ name: 'a', data: 'a' }], { fetchImpl })).rejects.toThrow('network down')
  })
})

describe('endpoint suffix preflight (observed live allow-list)', () => {
  it('reads the last suffix case-insensitively', () => {
    expect(huaqiuUploadSuffix('my-plugin.zip')).toBe('zip')
    expect(huaqiuUploadSuffix('my-plugin.ZIP')).toBe('zip')
    expect(huaqiuUploadSuffix('my-plugin.tar.gz')).toBe('gz')
    expect(huaqiuUploadSuffix('no-suffix')).toBeUndefined()
  })

  it('accepts archive, image, document and JSON suffixes', () => {
    for (const name of ['plugin.zip', 'PLUGIN.ZIP', 'bundle.tar.gz', 'index.json', 'icon.png', 'photo.jpeg', 'report.pdf']) {
      expect(isAcceptedHuaqiuUploadFilename(name)).toBe(true)
    }
  })

  it('rejects DSH source, npm tarballs and markup suffixes', () => {
    for (const name of [
      'plugin.js', 'plugin.mjs', 'plugin.d.mts', 'cordis.patch.yml', 'README.md',
      'plugin.tgz', 'plugin.tar', 'icon.svg', 'styles.css', 'no-suffix',
    ]) {
      expect(isAcceptedHuaqiuUploadFilename(name)).toBe(false)
    }
  })
})

describe('distributable plugin file policy (audit §10.4)', () => {
  const candidates = [
    'package.json', 'cordis.patch.yml', 'README.md', 'lib/index.mjs', 'lib/index.d.mts',
    'locale/zh-CN.json', 'locales/en.json', 'icon.png', 'assets/logo.svg',
    'src/index.ts', 'test/a.test.ts', 'tsconfig.json', 'tsdown.config.ts',
    'node_modules/fflate/package.json', '.git/config', '.plugin-manager/log.txt',
    '.env', '.env.local', 'lib/index.mjs.map', 'random.tmp',
  ]

  it('includes exactly the published-tarball content', () => {
    expect(selectDistributablePluginFiles(candidates.map(path => ({ path, data: path }))).map(entry => entry.name))
      .toEqual([
        'package.json', 'cordis.patch.yml', 'README.md', 'lib/index.mjs', 'lib/index.d.mts',
        'locale/zh-CN.json', 'locales/en.json', 'icon.png', 'assets/logo.svg',
      ])
  })

  it('keeps src only when the publisher deliberately ships it', () => {
    expect(isDistributablePluginFile('src/index.ts')).toBe(false)
    expect(isDistributablePluginFile('src/index.ts', { includeSrc: true })).toBe(true)
    expect(selectDistributablePluginFiles([{ path: 'src/index.ts', data: 'x' }], { includeSrc: true }))
      .toEqual([{ name: 'src/index.ts', data: 'x' }])
  })

  it('lets callers override the policy in both directions', () => {
    expect(isDistributablePluginFile('random.tmp', { include: path => path === 'random.tmp' })).toBe(true)
    expect(isDistributablePluginFile('package.json', { exclude: path => path === 'package.json' })).toBe(false)
    expect(isDistributablePluginFile('node_modules/pkg/index.js', { include: () => true })).toBe(false)
  })

  it('drops unsafe paths rather than packaging them', () => {
    expect(isDistributablePluginFile('../secret')).toBe(false)
    expect(selectDistributablePluginFiles([{ path: '../secret', data: 'x' }])).toEqual([])
  })
})

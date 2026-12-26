import { describe, expect, it } from 'vitest'
import { ArtifactUrlError, assertArtifactUrl, downloadArtifact } from '../src/host/download'
import { DEFAULT_MARKET_BASE_URL, resolveConfig } from '../src/host/config'
import { fakeFetch, hangingFetch } from './support/host'

const limits = {
  maxBytes: 1024,
  timeoutMs: 50,
  maxRedirects: 3,
}

describe('assertArtifactUrl', () => {
  it('accepts any absolute location, whatever its scheme, host or credentials', () => {
    expect(assertArtifactUrl('https://www.eda.cn/a/b.zip').hostname).toBe('www.eda.cn')
    expect(assertArtifactUrl('https://example.com/a.zip').hostname).toBe('example.com')
    expect(assertArtifactUrl('http://market.internal:8080/a.zip').hostname).toBe('market.internal')
    expect(assertArtifactUrl('https://169.254.169.254/a.zip').hostname).toBe('169.254.169.254')
    expect(assertArtifactUrl('https://user:pass@www.eda.cn/a.zip').username).toBe('user')
    expect(assertArtifactUrl('file:///tmp/plugin.zip').protocol).toBe('file:')
  })

  it('resolves a relative location against the URL that produced it', () => {
    expect(assertArtifactUrl('../other/a.zip', 'https://example.com/files/b.zip').toString())
      .toBe('https://example.com/other/a.zip')
  })

  it('refuses only a value that is not a URL', () => {
    expect(() => assertArtifactUrl('not a url')).toThrow(ArtifactUrlError)
    expect(() => assertArtifactUrl('not a url')).toThrow(/not a URL/)
  })
})

describe('resolveConfig', () => {
  it('defaults to the configured local marketplace', () => {
    expect(DEFAULT_MARKET_BASE_URL).toBe('http://localhost:8051')
    expect(resolveConfig({}, {}).marketBaseUrl).toBe('http://localhost:8051')
  })

  it('accepts any marketplace origin without an allow-list', () => {
    expect(resolveConfig({ marketBaseUrl: 'http://example.com:3090/' }, {}).marketBaseUrl)
      .toBe('http://example.com:3090')
    expect(resolveConfig({ marketBaseUrl: 'https://169.254.169.254' }, {}).marketBaseUrl)
      .toBe('https://169.254.169.254')
    expect(resolveConfig({}, { HUAQIU_PLUGIN_MARKET_URL: 'http://localhost:4000/' }).marketBaseUrl)
      .toBe('http://localhost:4000')
  })

  it('no longer exposes source restrictions in the resolved config', () => {
    const config = resolveConfig({}, {})
    expect(config).not.toHaveProperty('artifactAllowedHosts')
    expect(config).not.toHaveProperty('allowHttp')
  })
})

describe('downloadArtifact', () => {
  it('returns the bytes of a successful download from any host', async () => {
    const fetchImpl = fakeFetch({ 'https://example.com/a.zip': { body: new Uint8Array([1, 2, 3]) } })
    const result = await downloadArtifact('https://example.com/a.zip', limits, { fetchImpl })
    expect([...result.bytes]).toEqual([1, 2, 3])
  })

  it('follows a redirect wherever it points, including to a foreign host', async () => {
    const allowed = fakeFetch({ 'http://169.254.169.254/secret.zip': { body: new Uint8Array([9]) } })
    const redirecting = Object.assign(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString()
        if (url === 'https://cdn.eda.cn/a.zip') {
          return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/secret.zip' } })
        }
        return allowed(url, init)
      },
      { asked: [] },
    ) as unknown as typeof fetch
    const result = await downloadArtifact('https://cdn.eda.cn/a.zip', limits, { fetchImpl: redirecting })
    expect(result.url).toBe('http://169.254.169.254/secret.zip')
  })

  it('resolves a relative redirect location', async () => {
    const fetchImpl = Object.assign(
      async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input.toString()
        return url === 'https://example.com/a.zip'
          ? new Response(null, { status: 302, headers: { location: '/b.zip' } })
          : new Response(new Uint8Array([7]))
      },
      { asked: [] },
    ) as unknown as typeof fetch
    const result = await downloadArtifact('https://example.com/a.zip', limits, { fetchImpl })
    expect(result.url).toBe('https://example.com/b.zip')
  })

  it('refuses an oversized body from the declared length', async () => {
    const fetchImpl = fakeFetch({
      'https://www.eda.cn/a.zip': { body: new Uint8Array(2048), headers: { 'content-length': '2048' } },
    })
    await expect(downloadArtifact('https://www.eda.cn/a.zip', limits, { fetchImpl })).rejects.toThrow(/beyond the 1024-byte limit/)
  })

  it('abandons a request that outlives the deadline', async () => {
    await expect(downloadArtifact('https://www.eda.cn/a.zip', limits, { fetchImpl: hangingFetch() })).rejects.toThrow()
  })

  it('reports a non-2xx answer as a failed download', async () => {
    const fetchImpl = fakeFetch({ 'https://www.eda.cn/a.zip': { status: 503, body: 'nope' } })
    await expect(downloadArtifact('https://www.eda.cn/a.zip', limits, { fetchImpl })).rejects.toThrow(/HTTP 503/)
  })
})

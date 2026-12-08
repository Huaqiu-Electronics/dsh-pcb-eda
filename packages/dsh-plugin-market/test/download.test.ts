import { describe, expect, it } from 'vitest'
import { ArtifactUrlError, assertArtifactUrl, downloadArtifact, hostAllowed } from '../src/host/download'
import { resolveConfig } from '../src/host/config'
import { fakeFetch, hangingFetch } from './support/host'

const limits = {
  allowedHosts: ['www.eda.cn', '*.eda.cn'],
  maxBytes: 1024,
  timeoutMs: 50,
  maxRedirects: 3,
}

describe('assertArtifactUrl', () => {
  it('accepts an allow-listed https URL and a wildcard subdomain', () => {
    expect(assertArtifactUrl('https://www.eda.cn/a/b.zip', limits).hostname).toBe('www.eda.cn')
    expect(hostAllowed('cdn.eda.cn', limits.allowedHosts)).toBe(true)
    expect(hostAllowed('evil-eda.cn', limits.allowedHosts)).toBe(false)
  })

  it('accepts the hosted URL the datastream upload returns, with the shipped defaults', () => {
    // Observed live: POST www.eda.cn/openapi/datastream/upload answers
    // result.url = https://file.eda.cn/web1/M00/…zip — a different host from
    // the API that accepted the bytes.
    const shipped = { allowedHosts: resolveConfig({}, {}).artifactAllowedHosts, maxBytes: 1024, timeoutMs: 50 }
    expect(assertArtifactUrl('https://file.eda.cn/web1/M00/E0/56/a.zip', shipped).hostname).toBe('file.eda.cn')
  })

  it('refuses credentials, plain http, bare IPs and foreign hosts', () => {
    expect(() => assertArtifactUrl('https://user:pass@www.eda.cn/a.zip', limits)).toThrow(ArtifactUrlError)
    expect(() => assertArtifactUrl('http://www.eda.cn/a.zip', limits)).toThrow(/https/)
    expect(() => assertArtifactUrl('https://169.254.169.254/a.zip', limits)).toThrow(/bare IP/)
    expect(() => assertArtifactUrl('https://example.com/a.zip', limits)).toThrow(/permitted artifact hosts/)
    expect(() => assertArtifactUrl('not a url', limits)).toThrow(/not a URL/)
  })

  it('permits loopback http for the local development loop', () => {
    expect(assertArtifactUrl('http://127.0.0.1:3090/a.zip', limits).hostname).toBe('127.0.0.1')
  })
})

describe('downloadArtifact', () => {
  it('returns the bytes of a successful download', async () => {
    const fetchImpl = fakeFetch({ 'https://www.eda.cn/a.zip': { body: new Uint8Array([1, 2, 3]) } })
    const result = await downloadArtifact('https://www.eda.cn/a.zip', limits, { fetchImpl })
    expect([...result.bytes]).toEqual([1, 2, 3])
  })

  it('re-validates every redirect hop', async () => {
    const allowed = fakeFetch({ 'https://cdn.eda.cn/a.zip': { body: new Uint8Array([9]) } })
    const redirecting = Object.assign(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString()
        if (url === 'https://www.eda.cn/a.zip') {
          return new Response(null, { status: 302, headers: { location: 'https://cdn.eda.cn/a.zip' } })
        }
        return allowed(url, init)
      },
      { asked: [] },
    ) as unknown as typeof fetch
    const result = await downloadArtifact('https://www.eda.cn/a.zip', limits, { fetchImpl: redirecting })
    expect(result.url).toBe('https://cdn.eda.cn/a.zip')
  })

  it('refuses a redirect that leaves the allow-list', async () => {
    const fetchImpl = Object.assign(
      async () => new Response(null, { status: 302, headers: { location: 'https://example.com/secret.zip' } }),
      { asked: [] },
    ) as unknown as typeof fetch
    await expect(downloadArtifact('https://www.eda.cn/a.zip', limits, { fetchImpl })).rejects.toThrow(/permitted artifact hosts/)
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

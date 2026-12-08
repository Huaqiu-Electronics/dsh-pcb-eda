import { describe, expect, it } from 'vitest'
import {
  MarketError,
  createMarketplaceClient,
  listAllPlugins,
  type CreateSubmissionInput,
} from '../src/host/marketplace-client'
import { fakeFetch, hangingFetch } from './support/host'

const baseUrl = 'https://market.example.cn'

/** `encodeURIComponent` escapes the scope's `@` too. */
const enc = encodeURIComponent('@fixture/plugin')

const pluginSummary = {
  name: '@fixture/plugin',
  displayName: 'Fixture Plugin',
  description: 'fixture',
  category: 'pcb',
  iconUrl: null,
  publisher: { id: 'u1', name: 'Publisher' },
  latestVersion: '1.0.0',
  compatibility: { dsh: '^0.2.2-rc.1' },
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const listBody = { items: [pluginSummary], page: 1, pageSize: 24, total: 1, totalPages: 1 }

function client(table: Record<string, { status?: number; body?: string }>, token?: () => Promise<string | null>) {
  return createMarketplaceClient({
    baseUrl,
    timeoutMs: 100,
    fetchImpl: fakeFetch(table),
    ...(token === undefined ? {} : { token }),
  })
}

describe('listPlugins', () => {
  it('validates and returns the catalog page', async () => {
    const page = await client({ [`${baseUrl}/api/v1/plugins?page=1&pageSize=24`]: { body: JSON.stringify(listBody) } })
      .listPlugins({ page: 1, pageSize: 24 })
    expect(page.items[0]).toMatchObject({ name: '@fixture/plugin', latestVersion: '1.0.0' })
  })

  it('rejects a response that drifted from the contract', async () => {
    const body = JSON.stringify({ items: [{ ...pluginSummary, publisher: undefined }], page: 1, pageSize: 24, total: 1, totalPages: 1 })
    await expect(client({ [`${baseUrl}/api/v1/plugins?page=1&pageSize=24`]: { body } }).listPlugins({ page: 1, pageSize: 24 }))
      .rejects.toMatchObject({ kind: 'contract' })
  })

  it('reports an HTML error page as a contract failure rather than a parse crash', async () => {
    await expect(client({ [`${baseUrl}/api/v1/plugins?page=1&pageSize=24`]: { body: '<html>oops</html>' } })
      .listPlugins({ page: 1, pageSize: 24 })).rejects.toMatchObject({ kind: 'contract' })
  })

  it('walks every page and caps the walk', async () => {
    const pages: Record<string, { body: string }> = {}
    for (let page = 1; page <= 3; page += 1) {
      pages[`${baseUrl}/api/v1/plugins?page=${page}&pageSize=50`] = {
        body: JSON.stringify({
          items: [pluginSummary],
          page,
          pageSize: 50,
          total: 3,
          totalPages: 3,
        }),
      }
    }
    const all = await listAllPlugins(client(pages))
    expect(all.items).toHaveLength(3)
  })
})

describe('failure vocabulary', () => {
  it('separates unauthorized, not-found and rate-limited', async () => {
    await expect(client({ [`${baseUrl}/api/v1/plugins/${enc}`]: { status: 404, body: JSON.stringify({ error: { code: 'not_found', message: 'no such plugin' } }) } })
      .getPlugin('@fixture/plugin')).rejects.toMatchObject({ kind: 'not-found' })

    await expect(client({ [`${baseUrl}/api/v1/plugins/${enc}`]: { status: 429, body: '{}' } })
      .getPlugin('@fixture/plugin')).rejects.toMatchObject({ kind: 'rate-limited' })

    await expect(client({ [`${baseUrl}/api/v1/plugins/${enc}`]: { status: 500, body: '{}' } })
      .getPlugin('@fixture/plugin')).rejects.toMatchObject({ kind: 'server' })
  })

  it('reports a transport failure as a network error', async () => {
    const failing = (async () => {
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof fetch
    const failingClient = createMarketplaceClient({ baseUrl, timeoutMs: 50, fetchImpl: failing })
    await expect(failingClient.listPlugins({ page: 1 })).rejects.toMatchObject({ kind: 'network' })
  })

  it('distinguishes a timeout from a caller cancellation', async () => {
    const slow = createMarketplaceClient({ baseUrl, timeoutMs: 10, fetchImpl: hangingFetch() })
    await expect(slow.listPlugins({ page: 1 })).rejects.toMatchObject({ kind: 'timeout' })

    const controller = new AbortController()
    const cancelling = createMarketplaceClient({ baseUrl, timeoutMs: 5_000, fetchImpl: hangingFetch() })
    const pending = cancelling.listPlugins({ page: 1 }, controller.signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ kind: 'cancelled' })
  })
})

describe('authentication', () => {
  const submissionBody = {
    id: 's1',
    status: 'submitted',
    pluginName: '@fixture/plugin',
    version: '1.0.0',
    submitter: 'u1',
    artifact: { url: 'https://www.eda.cn/a.zip', sha512: 'a'.repeat(128), size: 10 },
    releaseNotes: null,
    submittedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    publishedAt: null,
    rejectionReason: null,
    reviews: [],
  }

  const input: CreateSubmissionInput = {
    name: '@fixture/plugin',
    version: '1.0.0',
    displayName: 'Fixture Plugin',
    description: 'fixture',
    category: 'pcb',
    manifest: { name: '@fixture/plugin', version: '1.0.0' },
    artifactUrl: 'https://www.eda.cn/a.zip',
    sha512: 'a'.repeat(128),
    artifactSize: 10,
  }

  it('attaches the Host token only to authenticated requests', async () => {
    const sent: Record<string, string>[] = []
    const recording = (async (input: string | URL | Request, init?: RequestInit) => {
      sent.push(Object.fromEntries(new Headers(init?.headers).entries()))
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('/submissions')) return new Response(JSON.stringify(submissionBody), { status: 201 })
      return new Response(JSON.stringify(listBody), { status: 200 })
    }) as unknown as typeof fetch
    const authClient = createMarketplaceClient({ baseUrl, timeoutMs: 100, fetchImpl: recording, token: async () => 'sekret' })

    await authClient.createSubmission(input)
    expect(sent[0]?.['x-user-token']).toBe('sekret')

    sent.length = 0
    await authClient.listPlugins({ page: 1 })
    expect(sent[0]?.['x-user-token']).toBeUndefined()
  })

  it('names the caller alongside the token, and only there', async () => {
    const sent: Record<string, string>[] = []
    const recording = (async (input: string | URL | Request, init?: RequestInit) => {
      sent.push(Object.fromEntries(new Headers(init?.headers).entries()))
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('/submissions')) return new Response(JSON.stringify(submissionBody), { status: 201 })
      return new Response(JSON.stringify(listBody), { status: 200 })
    }) as unknown as typeof fetch
    const authClient = createMarketplaceClient({
      baseUrl,
      timeoutMs: 100,
      fetchImpl: recording,
      token: async () => 'sekret',
      // A non-Latin display name must survive: header values are byte strings,
      // so it is percent-encoded rather than dropped.
      identity: async () => ({ id: 'user-42', name: '张工' }),
    })

    await authClient.createSubmission(input)
    expect(sent[0]?.['x-user-token']).toBe('sekret')
    expect(sent[0]?.['x-huaqiu-user']).toBe('user-42')
    expect(sent[0]?.['x-huaqiu-nickname']).toBe(encodeURIComponent('张工'))
    // The name is recoverable, not mangled.
    expect(decodeURIComponent(sent[0]?.['x-huaqiu-nickname'] ?? '')).toBe('张工')

    sent.length = 0
    await authClient.listPlugins({ page: 1 })
    expect(sent[0]?.['x-huaqiu-user']).toBeUndefined()
  })

  it('sends no identity when the Host cannot name one', async () => {
    const sent: Record<string, string>[] = []
    const recording = (async (input: string | URL | Request, init?: RequestInit) => {
      sent.push(Object.fromEntries(new Headers(init?.headers).entries()))
      return new Response(JSON.stringify(submissionBody), { status: 201 })
    }) as unknown as typeof fetch
    const authClient = createMarketplaceClient({ baseUrl, timeoutMs: 100, fetchImpl: recording, token: async () => 'sekret' })
    await authClient.createSubmission(input)
    expect(sent[0]?.['x-user-token']).toBe('sekret')
    expect(sent[0]?.['x-huaqiu-user']).toBeUndefined()
  })

  it('refuses an authenticated call when nobody is signed in', async () => {
    const authClient = createMarketplaceClient({ baseUrl, timeoutMs: 100, fetchImpl: fakeFetch({}), token: async () => null })
    await expect(authClient.createSubmission(input)).rejects.toMatchObject({ kind: 'unauthorized' })
  })

  it('never puts the token in the error text', async () => {
    const authClient = createMarketplaceClient({
      baseUrl,
      timeoutMs: 100,
      fetchImpl: fakeFetch({ [`${baseUrl}/api/v1/submissions`]: { status: 401, body: '{}' } }),
      token: async () => 'sekret',
    })
    const error = await authClient.createSubmission(input).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(MarketError)
    expect(String((error as MarketError).message)).not.toMatch(/sekret/)
  })
})

describe('getVersion', () => {
  const metadata = {
    name: '@fixture/plugin',
    displayName: 'Fixture Plugin',
    version: '1.0.0',
    description: null,
    artifact: { url: 'https://www.eda.cn/a.zip', sha512: 'a'.repeat(128), size: 10 },
    compatibility: {},
    manifest: {},
    publishedAt: '2026-01-01T00:00:00.000Z',
  }

  it('accepts valid installation metadata', async () => {
    const value = await client({ [`${baseUrl}/api/v1/plugins/${enc}/versions/1.0.0`]: { body: JSON.stringify(metadata) } })
      .getVersion('@fixture/plugin', '1.0.0')
    expect(value.artifact.sha512).toHaveLength(128)
  })

  it('refuses metadata with a malformed digest or a non-https URL', async () => {
    const badDigest = { ...metadata, artifact: { ...metadata.artifact, sha512: 'ABC' } }
    await expect(client({ [`${baseUrl}/api/v1/plugins/${enc}/versions/1.0.0`]: { body: JSON.stringify(badDigest) } })
      .getVersion('@fixture/plugin', '1.0.0')).rejects.toMatchObject({ kind: 'contract' })

    const badUrl = { ...metadata, artifact: { ...metadata.artifact, url: 'http://www.eda.cn/a.zip' } }
    await expect(client({ [`${baseUrl}/api/v1/plugins/${enc}/versions/1.0.0`]: { body: JSON.stringify(badUrl) } })
      .getVersion('@fixture/plugin', '1.0.0')).rejects.toMatchObject({ kind: 'contract' })
  })
})

describe('listVersions', () => {
  it('reads the approved version list from the detail response', async () => {
    const detail = {
      ...pluginSummary,
      repositoryUrl: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      versions: [{ version: '1.0.0', description: null, compatibility: {}, publishedAt: '2026-01-01T00:00:00.000Z' }],
    }
    const versions = await client({ [`${baseUrl}/api/v1/plugins/${enc}`]: { body: JSON.stringify(detail) } })
      .listVersions('@fixture/plugin')
    expect(versions.map((entry) => entry.version)).toEqual(['1.0.0'])
  })
})

import { describe, expect, it } from 'vitest'
import {
  MarketError,
  createMarketplaceClient,
  type CreateArtifactSubmissionInput,
} from '../src/host/marketplace-client'
import { fakeFetch, hangingFetch } from './support/host'

const baseUrl = 'https://www.eda.cn'
const api = `${baseUrl}/api/v1`
const SHA = 'a'.repeat(128)
const artifact = { url: 'https://www.eda.cn/data/common/a.zip', sha512: SHA, size: 10 }
const T0_ISO = '2026-01-01T00:00:00.000Z'

const summaryWire = {
  id: 'art_1',
  type: 'plugin',
  name: '@fixture/plugin',
  displayName: 'Fixture Plugin',
  shortDescription: 'fixture',
  categoryId: 'pcb',
  license: 'MIT',
  iconUrl: null,
  publisher: { id: 'u1', name: 'Publisher' },
  latestVersion: '1.0.0',
  compatibility: { dsh: '>=0.8.0' },
  updatedAt: T0_ISO,
}

const artifactListBody = (items: unknown[] = [summaryWire], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ items, page: 1, pageSize: 24, total: items.length, totalPages: 1, ...extra })

const submissionWire = {
  id: 'sub_201',
  uploadId: 'up_101',
  status: 'submitted',
  type: 'plugin',
  name: '@fixture/plugin',
  version: '1.0.0',
  displayName: 'Fixture Plugin',
  shortDescription: 'fixture',
  longDescription: null,
  categoryId: 'pcb',
  license: 'MIT',
  licenseName: null,
  releaseNotes: null,
  artifact,
  submittedAt: T0_ISO,
  updatedAt: T0_ISO,
  publishedAt: null,
  rejectionReason: null,
  reviews: [],
}

function client(table: Record<string, { status?: number; body?: string }>, token?: () => Promise<string | null>) {
  return createMarketplaceClient({
    baseUrl,
    timeoutMs: 100,
    fetchImpl: fakeFetch(table),
    ...(token === undefined ? {} : { token }),
  })
}

describe('wire protocol', () => {
  it('calls the /api/v1 prefix and maps the query names the API expects', async () => {
    const url = `${api}/artifacts?page=2&pageSize=24&type=plugin&category=pcb&q=led&sort=name&dsh=1.2.0&manager=1.0.0`
    const table = { [url]: { body: artifactListBody() } }
    const page = await client(table).listArtifacts({
      page: 2,
      pageSize: 24,
      type: 'plugin',
      category: 'pcb',
      q: 'led',
      sort: 'name',
      dsh: '1.2.0',
      manager: '1.0.0',
    })
    expect(page.items[0]).toMatchObject({
      id: 'art_1',
      type: 'plugin',
      name: '@fixture/plugin',
      latestVersion: '1.0.0',
      updatedAt: T0_ISO,
    })
  })

  it('accepts a base that already names /api/v1 without doubling the prefix', async () => {
    const seen: string[] = []
    const recording = (async (input: string | URL | Request) => {
      seen.push(typeof input === 'string' ? input : input.toString())
      return new Response(artifactListBody(), { status: 200 })
    }) as unknown as typeof fetch
    await createMarketplaceClient({ baseUrl: `${baseUrl}/api/v1/`, fetchImpl: recording }).listArtifacts()
    expect(seen[0]).toBe(`${api}/artifacts`)
  })

  it('reads pagination from the top level', async () => {
    const body = JSON.stringify({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 })
    const page = await client({ [`${api}/artifacts?page=1&pageSize=10`]: { body } })
      .listArtifacts({ page: 1, pageSize: 10 })
    expect(page).toEqual({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 })
  })

  it('rejects a response that drifted from the contract', async () => {
    const body = artifactListBody([{ ...summaryWire, publisher: undefined }])
    await expect(client({ [`${api}/artifacts`]: { body } }).listArtifacts())
      .rejects.toMatchObject({ kind: 'contract' })
  })

  it('reports an empty 200 body as a contract failure and an HTML error page by status', async () => {
    await expect(client({ [`${api}/artifacts`]: { body: '' } }).listArtifacts())
      .rejects.toMatchObject({ kind: 'contract' })

    await expect(client({ [`${api}/artifacts`]: { body: '<html>oops</html>' } }).listArtifacts())
      .rejects.toMatchObject({ kind: 'contract' })

    await expect(client({ [`${api}/artifacts`]: { status: 502, body: '<html>oops</html>' } }).listArtifacts())
      .rejects.toMatchObject({ kind: 'server' })
  })
})

describe('failure vocabulary', () => {
  const failure = (code: string, message: string, details?: Record<string, unknown>) =>
    JSON.stringify({ error: { code, message, ...(details === undefined ? {} : { details }) } })

  it('classifies documented error envelopes by status and code', async () => {
    const cases: [number, string, string, Record<string, unknown>?][] = [
      [401, 'unauthorized', 'unauthorized'],
      [403, 'forbidden', 'forbidden'],
      [404, 'not_found', 'not-found'],
      [429, 'rate_limited', 'rate-limited'],
      [500, 'internal', 'server'],
      [400, 'invalid_input', 'rejected'],
    ]
    for (const [status, code, kind, details] of cases) {
      const body = failure(code, `message ${status}`, details)
      const error = await client({ [`${api}/artifacts/${'art_1'}`]: { status, body } })
        .getArtifact('art_1').catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(MarketError)
      expect(error).toMatchObject({ kind, status, code, detail: `message ${status}` })
    }
  })

  it('keeps the conflict code and details.reason reachable', async () => {
    const body = failure('conflict', 'version already published', { reason: 'version_published' })
    const error = await client({ [`${api}/artifacts/art_1`]: { status: 409, body } })
      .getArtifact('art_1').catch((caught: unknown) => caught)
    expect(error).toMatchObject({
      kind: 'conflict',
      status: 409,
      code: 'conflict',
      details: { reason: 'version_published' },
    })
  })

  it('reports a transport failure as a network error', async () => {
    const failing = (async () => {
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof fetch
    const failingClient = createMarketplaceClient({ baseUrl, timeoutMs: 50, fetchImpl: failing })
    await expect(failingClient.listArtifacts()).rejects.toMatchObject({ kind: 'network' })
  })

  it('distinguishes a timeout from a caller cancellation', async () => {
    const slow = createMarketplaceClient({ baseUrl, timeoutMs: 10, fetchImpl: hangingFetch() })
    await expect(slow.listArtifacts()).rejects.toMatchObject({ kind: 'timeout' })

    const controller = new AbortController()
    const cancelling = createMarketplaceClient({ baseUrl, timeoutMs: 5_000, fetchImpl: hangingFetch() })
    const pending = cancelling.listArtifacts({}, controller.signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ kind: 'cancelled' })
  })
})

describe('authentication', () => {
  const input: CreateArtifactSubmissionInput = {
    uploadId: 'up_101',
    type: 'plugin',
    name: '@fixture/plugin',
    version: '1.0.0',
    displayName: 'Fixture Plugin',
    shortDescription: 'fixture',
    categoryId: 'pcb',
    license: 'MIT',
  }

  it('sends X-Token and the Host-attested user only on authenticated requests', async () => {
    const sent: { url: string; headers: Record<string, string> }[] = []
    const recording = (async (raw: string | URL | Request, init?: RequestInit) => {
      const url = typeof raw === 'string' ? raw : raw instanceof URL ? raw.toString() : raw.url
      sent.push({ url, headers: Object.fromEntries(new Headers(init?.headers).entries()) })
      if (url.endsWith('/artifacts') && init?.method === 'POST') return new Response(JSON.stringify(submissionWire), { status: 200 })
      return new Response(artifactListBody(), { status: 200 })
    }) as unknown as typeof fetch
    const authClient = createMarketplaceClient({
      baseUrl,
      timeoutMs: 100,
      fetchImpl: recording,
      token: async () => 'sekret',
      user: async () => ({ id: 'u_1001', nickname: '张工' }),
    })

    const submission = await authClient.createArtifactSubmission(input)
    expect(sent[0]?.url).toBe(`${api}/artifacts`)
    expect(sent[0]?.headers['x-token']).toBe('sekret')
    expect(sent[0]?.headers['x-huaqiu-user']).toBe('u_1001')
    expect(sent[0]?.headers['x-huaqiu-nickname']).toBe(encodeURIComponent('张工'))
    expect(submission).toMatchObject({ id: 'sub_201', uploadId: 'up_101', status: 'submitted', submittedAt: T0_ISO })

    sent.length = 0
    await authClient.listArtifacts()
    expect(sent[0]?.headers['x-token']).toBeUndefined()
    expect(sent[0]?.headers['x-huaqiu-user']).toBeUndefined()
  })

  it('still sends only X-Token when the Host has no user identity', async () => {
    const sent: Record<string, string>[] = []
    const recording = (async (_raw: string | URL | Request, init?: RequestInit) => {
      sent.push(Object.fromEntries(new Headers(init?.headers).entries()))
      return new Response(JSON.stringify(submissionWire), { status: 200 })
    }) as unknown as typeof fetch
    const authClient = createMarketplaceClient({
      baseUrl,
      timeoutMs: 100,
      fetchImpl: recording,
      token: async () => 'sekret',
      user: async () => null,
    })
    await authClient.createArtifactSubmission(input)
    expect(sent[0]?.['x-token']).toBe('sekret')
    expect(sent[0]?.['x-huaqiu-user']).toBeUndefined()
    expect(sent[0]?.['x-huaqiu-nickname']).toBeUndefined()
  })

  it('ignores a failing user resolver rather than blocking authentication', async () => {
    const sent: Record<string, string>[] = []
    const recording = (async (_raw: string | URL | Request, init?: RequestInit) => {
      sent.push(Object.fromEntries(new Headers(init?.headers).entries()))
      return new Response(JSON.stringify(submissionWire), { status: 200 })
    }) as unknown as typeof fetch
    const authClient = createMarketplaceClient({
      baseUrl,
      timeoutMs: 100,
      fetchImpl: recording,
      token: async () => 'sekret',
      user: async () => { throw new Error('auth service not ready') },
    })
    await authClient.createArtifactSubmission(input)
    expect(sent[0]?.['x-token']).toBe('sekret')
    expect(sent[0]?.['x-huaqiu-user']).toBeUndefined()
  })

  it('refuses an authenticated call when nobody is signed in, without calling fetch', async () => {
    const asked = fakeFetch({})
    const authClient = createMarketplaceClient({
      baseUrl,
      timeoutMs: 100,
      fetchImpl: asked,
      token: async () => null,
    })
    await expect(authClient.createArtifactSubmission(input)).rejects.toMatchObject({ kind: 'unauthorized' })
    expect(asked.asked).toEqual([])
  })

  it('never puts the token in the error text', async () => {
    const body = JSON.stringify({ error: { code: 'unauthorized', message: 'sign in first' } })
    const authClient = createMarketplaceClient({
      baseUrl,
      timeoutMs: 100,
      fetchImpl: fakeFetch({ [`${api}/artifacts`]: { status: 401, body } }),
      token: async () => 'sekret',
    })
    const error = await authClient.createArtifactSubmission(input).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(MarketError)
    expect((error as MarketError).kind).toBe('unauthorized')
    expect(String((error as MarketError).message)).not.toMatch(/sekret/)
  })

  it('sends the uploadId and submission fields without artifact bytes', async () => {
    let body: unknown = null
    let url = ''
    const recording = (async (raw: string | URL | Request, init?: RequestInit) => {
      url = typeof raw === 'string' ? raw : raw instanceof URL ? raw.toString() : raw.url
      body = JSON.parse(String(init?.body))
      return new Response(JSON.stringify(submissionWire), { status: 200 })
    }) as unknown as typeof fetch
    const authClient = createMarketplaceClient({ baseUrl, timeoutMs: 100, fetchImpl: recording, token: async () => 'sekret' })
    await authClient.createArtifactSubmission({
      ...input,
      longDescription: 'long fixture',
      licenseName: 'MIT',
      repositoryUrl: 'https://example.com/fixture',
      releaseNotes: 'first release',
      compatibility: { dsh: '>=1.0.0 <2.0.0' },
      source: { kind: 'local' },
    })
    expect(url).toBe(`${api}/artifacts`)
    expect(body).toMatchObject({
      uploadId: 'up_101',
      type: 'plugin',
      name: '@fixture/plugin',
      version: '1.0.0',
      displayName: 'Fixture Plugin',
      shortDescription: 'fixture',
      longDescription: 'long fixture',
      categoryId: 'pcb',
      license: 'MIT',
      repositoryUrl: 'https://example.com/fixture',
      releaseNotes: 'first release',
      compatibility: { dsh: '>=1.0.0 <2.0.0' },
      source: { kind: 'local' },
    })
    expect(body).not.toHaveProperty('artifactUrl')
    expect(body).not.toHaveProperty('sha512')
    expect(body).not.toHaveProperty('artifactSize')
  })

  it('submits a new version under the artifact and resubmits under the submission', async () => {
    const requests: { url: string; body: unknown }[] = []
    const recording = (async (raw: string | URL | Request, init?: RequestInit) => {
      requests.push({
        url: typeof raw === 'string' ? raw : raw instanceof URL ? raw.toString() : raw.url,
        body: init?.body === undefined ? null : JSON.parse(String(init.body)),
      })
      return new Response(JSON.stringify(submissionWire), { status: 200 })
    }) as unknown as typeof fetch
    const authClient = createMarketplaceClient({ baseUrl, timeoutMs: 100, fetchImpl: recording, token: async () => 'sekret' })

    const version = await authClient.submitArtifactVersion('art_1', {
      uploadId: 'up_102',
      version: '1.1.0',
      releaseNotes: 'second',
    })
    expect(requests[0]).toEqual({
      url: `${api}/artifacts/art_1/versions`,
      body: { uploadId: 'up_102', version: '1.1.0', releaseNotes: 'second' },
    })
    expect(version.id).toBe('sub_201')

    const resubmitted = await authClient.resubmitSubmission('sub_201', { uploadId: 'up_103' })
    expect(requests[1]).toEqual({
      url: `${api}/submissions/sub_201/resubmit`,
      body: { uploadId: 'up_103' },
    })
    expect(resubmitted).toMatchObject({ id: 'sub_201', uploadId: 'up_101', status: 'submitted' })
  })

  it('uploads the archive as multipart field `file` with the token, and lets fetch set the boundary', async () => {
    const calls: { url: string; headers: Record<string, string>; body: FormData }[] = []
    const recording = (async (raw: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: typeof raw === 'string' ? raw : raw instanceof URL ? raw.toString() : raw.url,
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: init?.body as FormData,
      })
      return new Response(
        JSON.stringify({
          id: 'up_101',
          fileName: 'fixture-plugin-1.0.0.zip',
          artifact: { url: 'https://www.eda.cn/data/common/a.zip', sha512: SHA, size: 3 },
          createdAt: T0_ISO,
        }),
        { status: 200 },
      )
    }) as unknown as typeof fetch
    const authClient = createMarketplaceClient({ baseUrl, timeoutMs: 100, fetchImpl: recording, token: async () => 'sekret' })

    const bytes = new Uint8Array([1, 2, 3])
    const upload = await authClient.uploadArtifact({ bytes, filename: 'fixture-plugin-1.0.0.zip' })
    expect(calls[0]?.url).toBe(`${api}/uploads`)
    expect(calls[0]?.headers['x-token']).toBe('sekret')
    expect(calls[0]?.headers['content-type']).toBeUndefined()
    const part = calls[0]?.body.get('file') as File
    expect(part.name).toBe('fixture-plugin-1.0.0.zip')
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(bytes)
    expect(upload).toEqual({
      id: 'up_101',
      fileName: 'fixture-plugin-1.0.0.zip',
      artifact: { url: 'https://www.eda.cn/data/common/a.zip', sha512: SHA, size: 3 },
      createdAt: T0_ISO,
    })
  })
})

describe('installation metadata', () => {
  const metadataWire = {
    id: 'art_1',
    type: 'plugin',
    name: '@fixture/plugin',
    displayName: 'Fixture Plugin',
    version: '1.0.0',
    description: null,
    artifact,
    compatibility: {},
    manifest: {},
    market: { schemaVersion: 1, type: 'plugin', name: '@fixture/plugin', version: '1.0.0' },
    publishedAt: T0_ISO,
  }

  it('accepts installation metadata with an http artifact from the test deployment', async () => {
    const value = await client({ [`${api}/artifacts/art_1/versions/1.0.0`]: { body: JSON.stringify(metadataWire) } })
      .getInstallationMetadata('art_1', '1.0.0')
    expect(value.artifact.sha512).toHaveLength(128)
    expect(value.publishedAt).toBe(T0_ISO)
  })

  it('refuses metadata with a malformed digest or a non-http URL', async () => {
    const badDigest = { ...metadataWire, artifact: { ...metadataWire.artifact, sha512: 'ABC' } }
    await expect(client({ [`${api}/artifacts/art_1/versions/1.0.0`]: { body: JSON.stringify(badDigest) } })
      .getInstallationMetadata('art_1', '1.0.0')).rejects.toMatchObject({ kind: 'contract' })

    const badUrl = { ...metadataWire, artifact: { ...metadataWire.artifact, url: 'ftp://www.eda.cn/a.zip' } }
    await expect(client({ [`${api}/artifacts/art_1/versions/1.0.0`]: { body: JSON.stringify(badUrl) } })
      .getInstallationMetadata('art_1', '1.0.0')).rejects.toMatchObject({ kind: 'contract' })
  })
})

describe('version list', () => {
  it('reads the published versions from items', async () => {
    const body = JSON.stringify({
      id: 'art_1',
      type: 'plugin',
      name: '@fixture/plugin',
      items: [{ version: '1.0.0', releaseNotes: null, compatibility: {}, publishedAt: T0_ISO, size: 10 }],
    })
    const versions = await client({ [`${api}/artifacts/art_1/versions`]: { body } }).listVersions('art_1')
    expect(versions).toEqual({
      id: 'art_1',
      type: 'plugin',
      name: '@fixture/plugin',
      items: [{ version: '1.0.0', releaseNotes: null, compatibility: {}, publishedAt: T0_ISO, size: 10 }],
    })
  })
})

describe('checkUpdates', () => {
  it('posts installed artifacts and returns the updates array', async () => {
    let url = ''
    let body: unknown = null
    const recording = (async (raw: string | URL | Request, init?: RequestInit) => {
      url = typeof raw === 'string' ? raw : raw instanceof URL ? raw.toString() : raw.url
      body = JSON.parse(String(init?.body))
      return new Response(JSON.stringify({
        updates: [{
          id: 'art_1',
          type: 'plugin',
          name: '@fixture/plugin',
          installedVersion: '0.9.0',
          latestVersion: '1.0.0',
          releaseNotes: 'notes',
          publishedAt: T0_ISO,
          artifact,
          compatibility: {},
        }],
      }), { status: 200 })
    }) as unknown as typeof fetch
    const updates = await createMarketplaceClient({ baseUrl, timeoutMs: 100, fetchImpl: recording })
      .checkUpdates([{ type: 'plugin', name: '@fixture/plugin', version: '0.9.0' }])
    expect(url).toBe(`${api}/artifacts/check-updates`)
    expect(body).toEqual({ artifacts: [{ type: 'plugin', name: '@fixture/plugin', version: '0.9.0' }] })
    expect(updates).toHaveLength(1)
    expect(updates[0]).toMatchObject({ id: 'art_1', installedVersion: '0.9.0', latestVersion: '1.0.0' })
  })
})

describe('listMySubmissions', () => {
  it('lists the signed-in user’s submissions with query filters', async () => {
    const url = `${api}/me/submissions?page=1&pageSize=10&status=under_review&q=fixture&type=plugin`
    const body = JSON.stringify({
      items: [{ ...submissionWire, status: 'under_review' }],
      page: 1,
      pageSize: 10,
      total: 1,
      totalPages: 1,
    })
    const submissions = await client({ [url]: { body } }, async () => 'sekret')
      .listMySubmissions({ page: 1, pageSize: 10, status: 'under_review', q: 'fixture', type: 'plugin' })

    expect(submissions).toMatchObject({ page: 1, pageSize: 10, total: 1, totalPages: 1 })
    expect(submissions.items[0]).toMatchObject({
      id: 'sub_201',
      uploadId: 'up_101',
      status: 'under_review',
      type: 'plugin',
      name: '@fixture/plugin',
      version: '1.0.0',
    })
  })

  it('refuses an unknown submission status as a contract failure', async () => {
    const body = JSON.stringify({
      items: [{ ...submissionWire, status: 'PENDING' }],
      page: 1,
      pageSize: 10,
      total: 1,
      totalPages: 1,
    })
    await expect(client({ [`${api}/me/submissions`]: { body } }, async () => 'sekret')
      .listMySubmissions()).rejects.toMatchObject({ kind: 'contract' })
  })
})

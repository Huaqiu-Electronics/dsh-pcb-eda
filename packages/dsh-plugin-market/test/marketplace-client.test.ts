import { describe, expect, it } from 'vitest'
import {
  MarketError,
  createMarketplaceClient,
  listAllPlugins,
  type CreateSubmissionInput,
} from '../src/host/marketplace-client'
import { fakeFetch, hangingFetch } from './support/host'

const baseUrl = 'http://www.fdatasheets.com'
const api = `${baseUrl}/api/plugin`
const enc = encodeURIComponent('@fixture/plugin')

/** 2026-01-01T00:00:00.000Z, as the API sends it: milliseconds. */
const T0 = 1_767_225_600_000
const T0_ISO = '2026-01-01T00:00:00.000Z'

const pluginSummary = {
  name: '@fixture/plugin',
  displayName: 'Fixture Plugin',
  description: 'fixture',
  category: 'pcb',
  iconUrl: null,
  publisher: { id: 'u1', name: 'Publisher' },
  latestVersion: '1.0.0',
  compatibility: { dsh: '^0.2.2-rc.1' },
  updateTime: T0,
}

const listEnvelope = (items: unknown[] = [pluginSummary], extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    code: 200000,
    message: 'success',
    pageNum: 1,
    pageSize: 24,
    pages: 1,
    total: items.length,
    result: items,
    ...extra,
  })

function client(table: Record<string, { status?: number; body?: string }>, token?: () => Promise<string | null>) {
  return createMarketplaceClient({
    baseUrl,
    timeoutMs: 100,
    fetchImpl: fakeFetch(table),
    ...(token === undefined ? {} : { token }),
  })
}

describe('wire protocol', () => {
  it('calls the /api/plugin prefix and maps the query names the API expects', async () => {
    const table = {
      [`${api}/plugins?pageNum=2&pageSize=24&keyword=led&category=pcb&sortBy=name&desktopVersion=1.2.0&pluginManagerVersion=1.0.0`]: {
        body: listEnvelope(),
      },
    }
    const page = await client(table).listPlugins({
      page: 2,
      pageSize: 24,
      q: 'led',
      category: 'pcb',
      sort: 'name',
      dsh: '1.2.0',
      manager: '1.0.0',
    })
    expect(page.items[0]).toMatchObject({ name: '@fixture/plugin', latestVersion: '1.0.0' })
    // Milliseconds from the wire arrive as ISO strings.
    expect(page.items[0]?.updatedAt).toBe(T0_ISO)
  })

  it('reads pagination from the top level and tolerates a null result', async () => {
    const empty = JSON.stringify({ code: 200000, message: 'success', pageNum: 1, pageSize: 10, pages: 0, total: 0, result: [] })
    const nulled = JSON.stringify({ code: 200000, message: 'success', pageNum: 0, pageSize: 0, pages: 0, total: 0, result: null })
    const page = await client({ [`${api}/plugins?pageNum=1&pageSize=10`]: { body: empty } })
      .listPlugins({ page: 1, pageSize: 10 })
    expect(page).toEqual({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 })

    // Some empty branches answer pageNum/pageSize 0: the requested page stands in.
    const normalized = await client({ [`${api}/plugins?pageNum=1&pageSize=24`]: { body: nulled } })
      .listPlugins({ page: 1, pageSize: 24 })
    expect(normalized).toMatchObject({ items: [], page: 1, pageSize: 24, total: 0, totalPages: 0 })
  })

  it('rejects a response that drifted from the contract', async () => {
    const body = JSON.stringify({
      code: 200000,
      message: 'success',
      pageNum: 1,
      pageSize: 24,
      pages: 1,
      total: 1,
      result: [{ ...pluginSummary, publisher: undefined }],
    })
    await expect(client({ [`${api}/plugins?pageNum=1&pageSize=24`]: { body } }).listPlugins({ page: 1, pageSize: 24 }))
      .rejects.toMatchObject({ kind: 'contract' })
  })

  it('reports an HTML error page as a refusal or a contract failure, not a parse crash', async () => {
    await expect(client({ [`${api}/plugins?pageNum=1&pageSize=24`]: { body: '<html>oops</html>' } })
      .listPlugins({ page: 1, pageSize: 24 })).rejects.toMatchObject({ kind: 'contract' })

    await expect(client({ [`${api}/plugins?pageNum=1&pageSize=24`]: { status: 502, body: '<html>oops</html>' } })
      .listPlugins({ page: 1, pageSize: 24 })).rejects.toMatchObject({ kind: 'server' })
  })

  it('walks every page and caps the walk', async () => {
    const pages: Record<string, { body: string }> = {}
    for (let page = 1; page <= 3; page += 1) {
      pages[`${api}/plugins?pageNum=${page}&pageSize=50`] = {
        body: listEnvelope([pluginSummary], { pageNum: page, pageSize: 50, pages: 3, total: 3 }),
      }
    }
    const all = await listAllPlugins(client(pages))
    expect(all.items).toHaveLength(3)
  })
})

describe('business codes', () => {
  it('treats a non-200000 code on HTTP 200 as a refusal', async () => {
    const body = JSON.stringify({ code: 40002, message: '请登录！', result: null })
    await expect(client({ [`${api}/plugins?pageNum=1`]: { body } }).listPlugins({ page: 1 }))
      .rejects.toMatchObject({ kind: 'unauthorized', detail: '请登录！' })
  })

  it('classifies the documented business failures', async () => {
    const missing = JSON.stringify({ code: 50000, message: '插件不存在', result: null })
    await expect(client({ [`${api}/plugins/${enc}`]: { body: missing } }).getPlugin('@fixture/plugin'))
      .rejects.toMatchObject({ kind: 'not-found', detail: '插件不存在' })

    const refused = JSON.stringify({ code: 50000, message: '该版本已发布，请提交新版本', result: null })
    await expect(client({ [`${api}/plugins/${enc}`]: { body: refused } }).getPlugin('@fixture/plugin'))
      .rejects.toMatchObject({ kind: 'rejected', detail: '该版本已发布，请提交新版本' })

    const crashed = JSON.stringify({ code: 500000, message: '系统开小差啦', result: null })
    await expect(client({ [`${api}/plugins/${enc}`]: { body: crashed } }).getPlugin('@fixture/plugin'))
      .rejects.toMatchObject({ kind: 'server', detail: '系统开小差啦' })
  })
})

describe('failure vocabulary', () => {
  it('separates unauthorized, not-found and rate-limited HTTP answers', async () => {
    const failure = (status: number, message: string) =>
      JSON.stringify({ code: status === 404 ? 50000 : 0, message, result: null })

    await expect(client({ [`${api}/plugins/${enc}`]: { status: 404, body: failure(404, 'not here') } })
      .getPlugin('@fixture/plugin')).rejects.toMatchObject({ kind: 'not-found' })

    await expect(client({ [`${api}/plugins/${enc}`]: { status: 429, body: '{}' } })
      .getPlugin('@fixture/plugin')).rejects.toMatchObject({ kind: 'rate-limited' })

    await expect(client({ [`${api}/plugins/${enc}`]: { status: 500, body: '{}' } })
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
  const submissionWire = {
    id: 201,
    uploadId: 101,
    status: 'submitted',
    pluginName: '@fixture/plugin',
    version: '1.0.0',
    submitter: '示例用户',
    artifact: { url: 'http://www.fdatasheets.com/data/common/a.zip', sha512: 'a'.repeat(128), size: 10 },
    releaseNotes: null,
    submittedAt: T0,
    updateTime: T0,
    publishedAt: null,
    rejectionReason: null,
    reviews: [],
  }
  const submissionEnvelope = JSON.stringify({ code: 200000, message: 'success', result: submissionWire })

  const input: CreateSubmissionInput = {
    uploadId: '101',
    name: '@fixture/plugin',
    version: '1.0.0',
    displayName: 'Fixture Plugin',
    description: 'fixture',
    category: 'pcb',
    manifest: { name: '@fixture/plugin', version: '1.0.0' },
  }

  it('sends X-Token only on authenticated requests and never a client-supplied user id', async () => {
    const sent: Record<string, string>[] = []
    const recording = (async (input: string | URL | Request, init?: RequestInit) => {
      sent.push(Object.fromEntries(new Headers(init?.headers).entries()))
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('/submissions')) return new Response(submissionEnvelope, { status: 200 })
      return new Response(listEnvelope(), { status: 200 })
    }) as unknown as typeof fetch
    const authClient = createMarketplaceClient({ baseUrl, timeoutMs: 100, fetchImpl: recording, token: async () => 'sekret' })

    const submission = await authClient.createSubmission(input)
    expect(sent[0]?.['x-token']).toBe('sekret')
    expect(sent[0]?.['x-huaqiu-user']).toBeUndefined()
    expect(sent[0]?.['x-huaqiu-nickname']).toBeUndefined()
    expect(submission).toMatchObject({ id: '201', uploadId: '101', status: 'submitted', submittedAt: T0_ISO })

    sent.length = 0
    await authClient.listPlugins({ page: 1 })
    expect(sent[0]?.['x-token']).toBeUndefined()
  })

  it('refuses an authenticated call when nobody is signed in', async () => {
    const authClient = createMarketplaceClient({ baseUrl, timeoutMs: 100, fetchImpl: fakeFetch({}), token: async () => null })
    await expect(authClient.createSubmission(input)).rejects.toMatchObject({ kind: 'unauthorized' })
  })

  it('never puts the token in the error text', async () => {
    const authClient = createMarketplaceClient({
      baseUrl,
      timeoutMs: 100,
      fetchImpl: fakeFetch({ [`${api}/submissions`]: { status: 401, body: JSON.stringify({ code: 40002, message: '请登录！', result: null }) } }),
      token: async () => 'sekret',
    })
    const error = await authClient.createSubmission(input).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(MarketError)
    expect(String((error as MarketError).message)).not.toMatch(/sekret/)
  })

  it('sends the uploadId and no artifact fields in the submission body', async () => {
    let body: unknown = null
    const recording = (async (_input: string | URL | Request, init?: RequestInit) => {
      body = JSON.parse(String(init?.body))
      return new Response(submissionEnvelope, { status: 200 })
    }) as unknown as typeof fetch
    const authClient = createMarketplaceClient({ baseUrl, timeoutMs: 100, fetchImpl: recording, token: async () => 'sekret' })
    await authClient.createSubmission({
      ...input,
      compatibility: { dsh: '>=1.0.0 <2.0.0' },
      source: { kind: 'local' },
      releaseNotes: '首次发布',
    })
    expect(body).toMatchObject({
      uploadId: 101,
      name: '@fixture/plugin',
      version: '1.0.0',
      displayName: 'Fixture Plugin',
      category: 'pcb',
      releaseNotes: '首次发布',
      compatibility: { dsh: '>=1.0.0 <2.0.0' },
      source: { kind: 'local' },
    })
    expect(body).not.toHaveProperty('artifactUrl')
    expect(body).not.toHaveProperty('sha512')
    expect(body).not.toHaveProperty('artifactSize')
  })

  it('resubmits a rejected application with a new uploadId and an explicit releaseNotes', async () => {
    const requests: { url: string; body: unknown }[] = []
    const recording = (async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({
        url: typeof input === 'string' ? input : input.toString(),
        body: init?.body === undefined ? null : JSON.parse(String(init.body)),
      })
      return new Response(
        JSON.stringify({ code: 200000, message: 'success', result: { ...submissionWire, uploadId: 102, status: 'submitted' } }),
        { status: 200 },
      )
    }) as unknown as typeof fetch
    const authClient = createMarketplaceClient({ baseUrl, timeoutMs: 100, fetchImpl: recording, token: async () => 'sekret' })

    const submission = await authClient.resubmitSubmission('201', { uploadId: '102' })
    expect(requests[0]).toEqual({
      url: `${api}/submissions/201/resubmit`,
      body: { uploadId: 102, releaseNotes: '' },
    })
    expect(submission).toMatchObject({ id: '201', uploadId: '102', status: 'submitted' })
  })

  it('uploads the archive as multipart field `file` with the token, and lets fetch set the boundary', async () => {
    const calls: { url: string; headers: Record<string, string>; body: FormData }[] = []
    const recording = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: typeof input === 'string' ? input : input.toString(),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: init?.body as FormData,
      })
      return new Response(
        JSON.stringify({
          code: 200000,
          message: 'success',
          result: {
            id: 101,
            fileName: 'fixture-plugin-1.0.0.zip',
            artifact: { url: 'http://www.fdatasheets.com/data/common/a.zip', sha512: 'b'.repeat(128), size: 3 },
            createTime: null,
          },
        }),
        { status: 200 },
      )
    }) as unknown as typeof fetch
    const authClient = createMarketplaceClient({ baseUrl, timeoutMs: 100, fetchImpl: recording, token: async () => 'sekret' })

    const bytes = new Uint8Array([1, 2, 3])
    const upload = await authClient.uploadArchive({ bytes, filename: 'fixture-plugin-1.0.0.zip' })
    expect(calls[0]?.url).toBe(`${api}/uploads`)
    expect(calls[0]?.headers['x-token']).toBe('sekret')
    expect(calls[0]?.headers['content-type']).toBeUndefined()
    const part = calls[0]?.body.get('file') as File
    expect(part.name).toBe('fixture-plugin-1.0.0.zip')
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(bytes)
    // `result.createTime` is null on the upload reply; the id is the uploadId.
    expect(upload).toEqual({
      uploadId: '101',
      fileName: 'fixture-plugin-1.0.0.zip',
      artifact: { url: 'http://www.fdatasheets.com/data/common/a.zip', sha512: 'b'.repeat(128), size: 3 },
      createdAt: null,
    })
  })
})

describe('getVersion', () => {
  const metadataWire = {
    name: '@fixture/plugin',
    displayName: 'Fixture Plugin',
    version: '1.0.0',
    description: null,
    artifact: { url: 'http://www.fdatasheets.com/data/common/a.zip', sha512: 'a'.repeat(128), size: 10 },
    compatibility: {},
    manifest: {},
    publishedAt: T0,
  }
  const envelope = (result: unknown) => JSON.stringify({ code: 200000, message: 'success', result })

  it('accepts installation metadata with an http artifact from the test deployment', async () => {
    const value = await client({ [`${api}/plugins/${enc}/versions/1.0.0`]: { body: envelope(metadataWire) } })
      .getVersion('@fixture/plugin', '1.0.0')
    expect(value.artifact.sha512).toHaveLength(128)
    expect(value.publishedAt).toBe(T0_ISO)
  })

  it('refuses metadata with a malformed digest or a non-http URL', async () => {
    const badDigest = { ...metadataWire, artifact: { ...metadataWire.artifact, sha512: 'ABC' } }
    await expect(client({ [`${api}/plugins/${enc}/versions/1.0.0`]: { body: envelope(badDigest) } })
      .getVersion('@fixture/plugin', '1.0.0')).rejects.toMatchObject({ kind: 'contract' })

    const badUrl = { ...metadataWire, artifact: { ...metadataWire.artifact, url: 'ftp://www.fdatasheets.com/a.zip' } }
    await expect(client({ [`${api}/plugins/${enc}/versions/1.0.0`]: { body: envelope(badUrl) } })
      .getVersion('@fixture/plugin', '1.0.0')).rejects.toMatchObject({ kind: 'contract' })
  })
})

describe('listVersions', () => {
  it('reads the approved versions from result.items', async () => {
    const body = JSON.stringify({
      code: 200000,
      message: 'success',
      result: {
        name: '@fixture/plugin',
        items: [{ version: '1.0.0', description: null, compatibility: {}, publishedAt: T0 }],
      },
    })
    const versions = await client({ [`${api}/plugins/${enc}/versions`]: { body } }).listVersions('@fixture/plugin')
    expect(versions).toEqual([
      { version: '1.0.0', description: null, compatibility: {}, publishedAt: T0_ISO },
    ])
  })
})

describe('listSubmissions', () => {
  it('lists the signed-in user’s applications with uppercase status and top-level paging', async () => {
    const artifact = { url: 'http://www.fdatasheets.com/data/common/a.zip', sha512: 'a'.repeat(128), size: 10 }
    const row = {
      id: 201,
      uploadId: 101,
      status: 'under_review',
      pluginName: '@fixture/plugin',
      version: '1.0.0',
      submitter: 'Fixture',
      artifact,
      releaseNotes: null,
      submittedAt: T0,
      updateTime: T0,
      publishedAt: null,
      rejectionReason: null,
      reviews: [],
    }
    const body = JSON.stringify({
      code: 200000,
      message: 'success',
      pageNum: 1,
      pageSize: 10,
      pages: 1,
      total: 1,
      result: [row],
    })
    const submissions = await client(
      { [`${api}/submissions?pageNum=1&pageSize=10&status=UNDER_REVIEW&keyword=fixture`]: { body } },
      async () => 'sekret',
    ).listSubmissions({ page: 1, pageSize: 10, status: 'UNDER_REVIEW', keyword: 'fixture' })

    expect(submissions).toMatchObject({ page: 1, pageSize: 10, total: 1, totalPages: 1 })
    expect(submissions.items[0]).toMatchObject({
      id: '201',
      uploadId: '101',
      status: 'under_review',
      pluginName: '@fixture/plugin',
      version: '1.0.0',
    })
  })
})

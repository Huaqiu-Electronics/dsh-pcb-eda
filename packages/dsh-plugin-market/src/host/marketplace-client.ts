/**
 * Typed client for the plugin-market **user API** (`{marketBaseUrl}/api/plugin`).
 *
 * This is the chiplet-rest contract the test deployment
 * (`http://www.fdatasheets.com/api/plugin`) serves, not the older `/api/v1`
 * market:
 *
 * - every response is a `{ code, message, result }` envelope and **business
 *   success is `code === 200000`**, even on HTTP 200. A non-success code is a
 *   refusal to report, never an empty result;
 * - list pagination is at the top level (`pageNum`, `pageSize`, `pages`,
 *   `total`, `result`) and `result` may be `null`; the version list nests its
 *   rows under `result.items`;
 * - timestamps are millisecond integers (normalised to ISO by `shared/validate`);
 * - the credential header is `X-Token`; user ids come from the token server-side
 *   and are never sent by this client;
 * - a submission references an upload by `uploadId` from `POST /uploads` —
 *   artifact URL, SHA-512 and size are not repeated in the submission body.
 *
 * Four rules shape this file, and every one of them is a spec requirement:
 *
 * 1. **Nothing unvalidated crosses the boundary.** Each response runs through a
 *    decoder from `shared/validate` before a caller sees it, so a marketplace
 *    that starts answering a different shape fails here rather than inside the
 *    installer (spec §6 "Validate server responses at the API boundary").
 * 2. **Credentials never leave the Host.** The token arrives through a resolver
 *    the Host owns and is attached only to the requests that need it. No caller
 *    of this client ever receives, stores or forwards the value (spec §7).
 * 3. **Failure has a vocabulary.** `MarketError.kind` separates "the user is
 *    signed out" from "the network died" from "the server is broken", because
 *    the UI has three different things to say and one generic toast helps
 *    nobody.
 * 4. **A catalog listing is not installation authorization**: callers install
 *    from {@link MarketplaceClient.getVersion} only (spec §6, §9).
 *
 * @module @huaqiu/dsh-plugin-market/host/marketplace-client
 */
import { apiBaseUrlOf } from './config'
import type {
  MarketInstallationMetadata,
  MarketPluginDetail,
  MarketPluginList,
  MarketSubmission,
  MarketSubmissionList,
  MarketSubmissionStatus,
  MarketUpload,
  MarketVersionSummary,
  Version,
} from '../shared/contracts'
import {
  ContractError,
  decodeApiFailure,
  decodeInstallationMetadata,
  decodePluginDetail,
  decodePluginList,
  decodeSubmission,
  decodeSubmissionList,
  decodeUpload,
  decodeVersionList,
  failureMessageOf,
  type ApiFailure,
} from '../shared/validate'

/** Why a marketplace call failed, in terms the UI can act on. */
export type MarketErrorKind =
  | 'unauthorized'
  | 'not-found'
  | 'rate-limited'
  | 'rejected'
  | 'server'
  | 'network'
  | 'timeout'
  | 'cancelled'
  | 'contract'

/** A marketplace call that did not produce a usable answer. */
export class MarketError extends Error {
  override readonly name = 'MarketError'
  readonly kind: MarketErrorKind
  readonly status: number | undefined
  /** The server's own message, when it sent one. Never contains a credential. */
  readonly detail: string | undefined

  constructor(kind: MarketErrorKind, message: string, options: { status?: number; detail?: string } = {}) {
    super(message)
    this.kind = kind
    this.status = options.status
    this.detail = options.detail
  }
}

/** Catalog query, in the plugin's own terms; the client maps it to the wire. */
export interface PluginListQuery {
  readonly page?: number
  readonly pageSize?: number
  readonly q?: string
  readonly category?: string
  readonly sort?: 'name' | 'updated' | 'created'
  readonly dsh?: string
  readonly manager?: string
}

/**
 * The submission body.
 *
 * `uploadId` is the upload record from {@link MarketplaceClient.uploadArchive};
 * the artifact URL, digest and size are read by the server from that record and
 * must not be repeated here.
 */
export interface CreateSubmissionInput {
  readonly uploadId: string
  readonly name: string
  readonly version: Version
  readonly displayName: string
  readonly description?: string
  readonly category: string
  readonly iconUrl?: string
  readonly repositoryUrl?: string
  readonly releaseNotes?: string
  readonly manifest: Readonly<Record<string, unknown>>
  readonly compatibility?: { readonly dsh?: string; readonly minManagerVersion?: string }
  readonly source?: { readonly kind: 'registry' | 'git' | 'local' | 'unknown'; readonly reference?: string }
}

/** A re-submission of a rejected application: a new upload, same application id. */
export interface ResubmitInput {
  readonly uploadId: string
  readonly releaseNotes?: string
}

/** Query for the signed-in user's applications; the wire status is uppercase. */
export interface SubmissionListQuery {
  readonly page?: number
  readonly pageSize?: number
  readonly status?: Uppercase<MarketSubmissionStatus>
  readonly keyword?: string
}

/** The bytes to upload as a plugin artifact. */
export interface UploadArchiveInput {
  readonly bytes: Uint8Array
  readonly filename: string
}

/**
 * Resolve the Huaqiu token for one request.
 *
 * Returns `null` when the person is not signed in — the caller decides whether
 * that is fatal (submitting: yes) or merely anonymous (browsing: no).
 */
export type TokenResolver = () => Promise<string | null>

export const DEFAULT_REQUEST_TIMEOUT_MS = 20_000

/** Uploads carry up to 100 MB; they get a longer deadline than a JSON call. */
export const DEFAULT_UPLOAD_TIMEOUT_MS = 120_000

export interface MarketplaceClientOptions {
  /** Deployment configuration (the origin), never a constant compiled into the UI. */
  readonly baseUrl: string
  readonly timeoutMs?: number
  readonly uploadTimeoutMs?: number
  /** Injectable for tests. */
  readonly fetchImpl?: typeof fetch
  /** Reads the Host-owned credential; omitted means "never authenticated". */
  readonly token?: TokenResolver
  readonly userAgent?: string
}

export interface MarketplaceClient {
  listPlugins(query: PluginListQuery, signal?: AbortSignal): Promise<MarketPluginList>
  getPlugin(name: string, signal?: AbortSignal): Promise<MarketPluginDetail>
  listVersions(name: string, signal?: AbortSignal): Promise<readonly MarketVersionSummary[]>
  getVersion(name: string, version: Version, signal?: AbortSignal): Promise<MarketInstallationMetadata>
  /** `POST /uploads` — the multipart upload that produces an `uploadId`. */
  uploadArchive(input: UploadArchiveInput, signal?: AbortSignal): Promise<MarketUpload>
  createSubmission(input: CreateSubmissionInput, signal?: AbortSignal): Promise<MarketSubmission>
  getSubmission(id: string, signal?: AbortSignal): Promise<MarketSubmission>
  /** `GET /submissions` — only the signed-in user's applications. */
  listSubmissions(query?: SubmissionListQuery, signal?: AbortSignal): Promise<MarketSubmissionList>
  /** `POST /submissions/:id/resubmit` — only for an application in `rejected`. */
  resubmitSubmission(id: string, input: ResubmitInput, signal?: AbortSignal): Promise<MarketSubmission>
}

/** How many catalog pages {@link listAllPlugins} will walk before giving up. */
const MAX_CATALOG_PAGES = 20

interface RequestOptions {
  readonly method: 'GET' | 'POST'
  readonly path: string
  readonly query?: Readonly<Record<string, string | number | undefined>>
  readonly json?: unknown
  readonly form?: FormData
  readonly authenticated?: boolean
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

function encodeName(name: string): string {
  return encodeURIComponent(name)
}

/** Submission and upload ids are integers on the wire; internally they are strings. */
function numericId(id: string): number {
  const value = Number(id)
  if (!Number.isInteger(value)) {
    throw new MarketError('contract', `identifier ${JSON.stringify(id)} is not a numeric id`)
  }
  return value
}

/**
 * Build the client.
 *
 * `baseUrl` must already be validated by {@link resolveConfig}; this module
 * deliberately does no scheme checking of its own so there is exactly one place
 * that decides what a usable marketplace URL is.
 */
export function createMarketplaceClient(options: MarketplaceClientOptions): MarketplaceClient {
  const apiBase = apiBaseUrlOf(options.baseUrl)
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  const uploadTimeoutMs = options.uploadTimeoutMs ?? Math.max(timeoutMs, DEFAULT_UPLOAD_TIMEOUT_MS)
  const doFetch = options.fetchImpl ?? globalThis.fetch
  const userAgent = options.userAgent ?? '@huaqiu/dsh-plugin-market'
  const resolveToken = options.token ?? (async () => null)

  async function request<T>(request: RequestOptions, decode: (value: unknown) => T): Promise<T> {
    const url = new URL(`${apiBase}${request.path}`)
    for (const [key, value] of Object.entries(request.query ?? {})) {
      if (value === undefined || value === '') continue
      url.searchParams.set(key, String(value))
    }

    const headers: Record<string, string> = { accept: 'application/json', 'user-agent': userAgent }
    if (request.json !== undefined) headers['content-type'] = 'application/json; charset=utf-8'
    if (request.authenticated === true) {
      const token = await resolveToken()
      if (token === null || token.trim() === '') {
        throw new MarketError('unauthorized', 'sign in to Huaqiu to continue')
      }
      // The token is attached here and nowhere else: it never reaches the
      // renderer, a log line, a config file or a manifest. The API derives the
      // user from this header and takes no user id from the client.
      headers['x-token'] = token
    }

    // One signal for two reasons: the caller's cancellation and our own
    // deadline. Which one fired decides whether this is `cancelled` or `timeout`.
    const deadlineMs = request.timeoutMs ?? timeoutMs
    const deadline = new AbortController()
    const timer = setTimeout(() => deadline.abort(), deadlineMs)
    const signal = request.signal === undefined ? deadline.signal : AbortSignal.any([request.signal, deadline.signal])

    let response: Response
    try {
      response = await doFetch(url.toString(), {
        method: request.method,
        headers,
        ...(request.form !== undefined
          ? { body: request.form }
          : request.json === undefined
            ? {}
            : { body: JSON.stringify(request.json) }),
        signal,
      })
    } catch (error) {
      if (request.signal?.aborted === true) throw new MarketError('cancelled', 'the request was cancelled')
      if (deadline.signal.aborted) {
        throw new MarketError('timeout', `the marketplace did not answer within ${deadlineMs}ms`)
      }
      throw new MarketError('network', `the marketplace is unreachable: ${messageOf(error)}`)
    } finally {
      clearTimeout(timer)
    }

    const text = await response.text().catch(() => '')
    const payload = text === '' ? null : parseJson(text)

    if (!response.ok) throw failureForStatus(response.status, payload, url.pathname)
    if (payload === null) {
      throw new MarketError('contract', `the marketplace returned an empty response for ${url.pathname}`, {
        status: response.status,
      })
    }
    const failure = decodeApiFailure(payload)
    if (failure !== null) throw failureForBusiness(failure, url.pathname)
    try {
      return decode(payload)
    } catch (error) {
      if (error instanceof ContractError) {
        throw new MarketError('contract', `the marketplace response does not match the published contract: ${error.message}`, {
          status: response.status,
        })
      }
      throw error
    }
  }

  return {
    listPlugins(query, signal) {
      return request(
        {
          method: 'GET',
          path: '/plugins',
          query: {
            pageNum: query.page,
            pageSize: query.pageSize,
            keyword: query.q,
            category: query.category,
            sortBy: query.sort,
            desktopVersion: query.dsh,
            pluginManagerVersion: query.manager,
          },
          ...(signal === undefined ? {} : { signal }),
        },
        (value) => decodePluginList(value, { page: query.page ?? 1, pageSize: query.pageSize ?? 10 }),
      )
    },

    getPlugin(name, signal) {
      return request(
        {
          method: 'GET',
          path: `/plugins/${encodeName(name)}`,
          ...(signal === undefined ? {} : { signal }),
        },
        decodePluginDetail,
      )
    },

    async listVersions(name, signal) {
      // The dedicated approved-version list (`result.items`); the detail
      // response carries the same rows in `result.versions` for convenience.
      const result = await request(
        {
          method: 'GET',
          path: `/plugins/${encodeName(name)}/versions`,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeVersionList,
      )
      return result.items
    },

    getVersion(name, version, signal) {
      return request(
        {
          method: 'GET',
          path: `/plugins/${encodeName(name)}/versions/${encodeURIComponent(version)}`,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeInstallationMetadata,
      )
    },

    uploadArchive(input, signal) {
      const form = new FormData()
      form.append('file', new Blob([input.bytes as unknown as BlobPart], { type: 'application/zip' }), input.filename)
      return request(
        {
          method: 'POST',
          path: '/uploads',
          form,
          authenticated: true,
          timeoutMs: uploadTimeoutMs,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeUpload,
      )
    },

    createSubmission(input, signal) {
      const body: Record<string, unknown> = {
        uploadId: numericId(input.uploadId),
        name: input.name,
        version: input.version,
        displayName: input.displayName,
        description: input.description ?? '',
        category: input.category,
        manifest: input.manifest,
        ...(input.iconUrl === undefined ? {} : { iconUrl: input.iconUrl }),
        ...(input.repositoryUrl === undefined ? {} : { repositoryUrl: input.repositoryUrl }),
        ...(input.releaseNotes === undefined ? {} : { releaseNotes: input.releaseNotes }),
        ...(input.compatibility === undefined ? {} : { compatibility: input.compatibility }),
        ...(input.source === undefined ? {} : { source: input.source }),
      }
      return request(
        {
          method: 'POST',
          path: '/submissions',
          json: body,
          authenticated: true,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeSubmission,
      )
    },

    getSubmission(id, signal) {
      return request(
        {
          method: 'GET',
          path: `/submissions/${encodeURIComponent(id)}`,
          authenticated: true,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeSubmission,
      )
    },

    listSubmissions(query = {}, signal) {
      return request(
        {
          method: 'GET',
          path: '/submissions',
          query: {
            pageNum: query.page,
            pageSize: query.pageSize,
            status: query.status,
            keyword: query.keyword,
          },
          authenticated: true,
          ...(signal === undefined ? {} : { signal }),
        },
        (value) => decodeSubmissionList(value, { page: query.page ?? 1, pageSize: query.pageSize ?? 10 }),
      )
    },

    resubmitSubmission(id, input, signal) {
      // `releaseNotes` is always sent: the API's current behaviour writes the
      // version's notes from this field (omitting it clears them), so an
      // explicit empty string is how "no notes" is stated.
      return request(
        {
          method: 'POST',
          path: `/submissions/${encodeURIComponent(id)}/resubmit`,
          json: {
            uploadId: numericId(input.uploadId),
            releaseNotes: input.releaseNotes ?? '',
          },
          authenticated: true,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeSubmission,
      )
    },
  }
}

/**
 * Walk the catalog page by page.
 *
 * Bounded on purpose: a marketplace that always reports another page must not
 * turn "refresh the catalog" into an infinite download.
 */
export async function listAllPlugins(
  client: MarketplaceClient,
  query: PluginListQuery = {},
  signal?: AbortSignal,
): Promise<MarketPluginList> {
  const first = await client.listPlugins({ pageSize: 50, ...query, page: 1 }, signal)
  const items = [...first.items]
  let page = first
  while (page.page < page.totalPages && page.page < MAX_CATALOG_PAGES) {
    page = await client.listPlugins({ pageSize: 50, ...query, page: page.page + 1 }, signal)
    items.push(...page.items)
  }
  return { ...first, items, page: 1, total: items.length, totalPages: 1 }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** Documented not-found sentences arrive as business code 50000. */
const NOT_FOUND_MESSAGE = /不存在|not found/i

/**
 * Read a business refusal (`HTTP 200` with `code !== 200000`).
 *
 * 40002 is "not signed in"; 500000 is an unhandled runtime failure; 50000 is
 * the common business refusal, whose documented texts include "插件不存在" and
 * "提交记录不存在" — those are classified as `not-found` so the UI can say "no
 * such plugin" instead of "refused".
 */
function failureForBusiness(failure: ApiFailure, path: string): MarketError {
  const detail = failure.message
  const suffix = `: ${detail}`
  if (failure.code === 40_002) {
    return new MarketError('unauthorized', `sign in to Huaqiu to use ${path}${suffix}`, { detail })
  }
  if (failure.code === 500_000) {
    return new MarketError('server', `the marketplace failed${suffix}`, { detail })
  }
  if (NOT_FOUND_MESSAGE.test(detail)) {
    return new MarketError('not-found', `the marketplace has no such entry${suffix}`, { detail })
  }
  return new MarketError('rejected', `the marketplace refused the request${suffix}`, { detail })
}

/**
 * Read one failed HTTP response into the error vocabulary.
 *
 * The server's message is used when the body carries one; an HTML error page or
 * an empty body falls back to a status-derived sentence so a proxy failure never
 * surfaces as "unexpected token < in JSON".
 */
function failureForStatus(status: number, payload: unknown, path: string): MarketError {
  const detail = failureMessageOf(payload)
  const suffix = detail === undefined ? '' : `: ${detail}`
  if (status === 401 || status === 403) {
    return new MarketError('unauthorized', `sign in to Huaqiu to use ${path}${suffix}`, { status, ...(detail === undefined ? {} : { detail }) })
  }
  if (status === 404) {
    return new MarketError('not-found', `the marketplace has no such entry${suffix}`, { status, ...(detail === undefined ? {} : { detail }) })
  }
  if (status === 429) {
    return new MarketError('rate-limited', `the marketplace asked this client to slow down${suffix}`, { status, ...(detail === undefined ? {} : { detail }) })
  }
  if (status >= 400 && status < 500) {
    return new MarketError('rejected', `the marketplace refused the request${suffix}`, { status, ...(detail === undefined ? {} : { detail }) })
  }
  return new MarketError('server', `the marketplace failed with HTTP ${status}${suffix}`, { status, ...(detail === undefined ? {} : { detail }) })
}

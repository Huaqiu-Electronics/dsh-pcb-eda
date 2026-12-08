/**
 * Typed client for the `huaqiu-plugin-market` versioned API.
 *
 * Three rules shape this file, and every one of them is a spec requirement:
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
 *
 * A catalog listing is *not* installation authorization: callers install from
 * {@link MarketplaceClient.getVersion} only (spec §6, §9).
 *
 * @module @huaqiu/dsh-plugin-market/host/marketplace-client
 */
import type {
  MarketInstallationMetadata,
  MarketPluginDetail,
  MarketPluginList,
  MarketSubmission,
  MarketVersionSummary,
  Version,
} from '../shared/contracts'
import {
  ContractError,
  decodeErrorBody,
  decodeInstallationMetadata,
  decodePluginDetail,
  decodePluginList,
  decodeSubmission,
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

/** Catalog query; mirrors the marketplace's `PluginListQuery`. */
export interface PluginListQuery {
  readonly page?: number
  readonly pageSize?: number
  readonly q?: string
  readonly category?: string
  readonly sort?: 'name' | 'updated' | 'created'
  readonly dsh?: string
  readonly manager?: string
}

/** The submission body; mirrors `CreateSubmissionInput`. */
export interface CreateSubmissionInput {
  readonly name: string
  readonly version: Version
  readonly displayName: string
  readonly description?: string
  readonly category: string
  readonly iconUrl?: string
  readonly repositoryUrl?: string
  readonly releaseNotes?: string
  readonly manifest: Readonly<Record<string, unknown>>
  readonly artifactUrl: string
  readonly sha512: string
  readonly artifactSize: number
  readonly compatibility?: { readonly dsh?: string; readonly minManagerVersion?: string }
  readonly source?: { readonly kind: 'registry' | 'git' | 'local' | 'unknown'; readonly reference?: string }
}

/**
 * Resolve the Huaqiu token for one request.
 *
 * Returns `null` when the person is not signed in — the caller decides whether
 * that is fatal (submitting: yes) or merely anonymous (browsing: no).
 */
export type TokenResolver = () => Promise<string | null>

/**
 * Resolve the identity the Host's session belongs to.
 *
 * The marketplace proves the token with the platform's own check, and that
 * check answers `result: boolean` — it never says *whose* token it is. It
 * therefore needs the Host to name the caller, and reading it from the same
 * session that produced the token keeps the two consistent. It is sent only
 * alongside a token, and the marketplace only reads it after accepting one.
 */
export type IdentityResolver = () => Promise<{ id: string; name: string } | null>

export const DEFAULT_REQUEST_TIMEOUT_MS = 20_000

export interface MarketplaceClientOptions {
  /** Deployment configuration, never a constant compiled into the UI. */
  readonly baseUrl: string
  readonly timeoutMs?: number
  /** Injectable for tests. */
  readonly fetchImpl?: typeof fetch
  /** Reads the Host-owned credential; omitted means "never authenticated". */
  readonly token?: TokenResolver
  /** Reads the identity behind that credential; omitted means "not named". */
  readonly identity?: IdentityResolver
  readonly userAgent?: string
}

export interface MarketplaceClient {
  listPlugins(query: PluginListQuery, signal?: AbortSignal): Promise<MarketPluginList>
  getPlugin(name: string, signal?: AbortSignal): Promise<MarketPluginDetail>
  listVersions(name: string, signal?: AbortSignal): Promise<readonly MarketVersionSummary[]>
  getVersion(name: string, version: Version, signal?: AbortSignal): Promise<MarketInstallationMetadata>
  createSubmission(input: CreateSubmissionInput, signal?: AbortSignal): Promise<MarketSubmission>
  getSubmission(id: string, signal?: AbortSignal): Promise<MarketSubmission>
}

/** How many catalog pages {@link listAllPlugins} will walk before giving up. */
const MAX_CATALOG_PAGES = 20

interface RequestOptions {
  readonly method: 'GET' | 'POST'
  readonly path: string
  readonly query?: Readonly<Record<string, string | number | undefined>>
  readonly body?: unknown
  readonly authenticated?: boolean
  readonly signal?: AbortSignal
}

function encodeName(name: string): string {
  return encodeURIComponent(name)
}

/**
 * Make a display name safe for a header value.
 *
 * Header values are byte strings: `fetch` throws on a name like "张工". The
 * nickname is percent-encoded and the marketplace decodes it, so a
 * non-Latin display name survives the trip instead of being dropped.
 */
function encodeHeaderValue(value: string): string {
  return encodeURIComponent(value)
}

/**
 * Build the client.
 *
 * `baseUrl` must already be validated by {@link resolveConfig}; this module
 * deliberately does no scheme checking of its own so there is exactly one place
 * that decides what a usable marketplace URL is.
 */
export function createMarketplaceClient(options: MarketplaceClientOptions): MarketplaceClient {
  const base = options.baseUrl.replace(/\/+$/, '')
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  const doFetch = options.fetchImpl ?? globalThis.fetch
  const userAgent = options.userAgent ?? '@huaqiu/dsh-plugin-market'
  const resolveToken = options.token ?? (async () => null)
  const resolveIdentity: IdentityResolver = options.identity ?? (async () => null)

  async function request<T>(request: RequestOptions, decode: (value: unknown) => T): Promise<T> {
    const url = new URL(`${base}${request.path}`)
    for (const [key, value] of Object.entries(request.query ?? {})) {
      if (value === undefined || value === '') continue
      url.searchParams.set(key, String(value))
    }

    const headers: Record<string, string> = { accept: 'application/json', 'user-agent': userAgent }
    if (request.body !== undefined) headers['content-type'] = 'application/json; charset=utf-8'
    if (request.authenticated === true) {
      const token = await resolveToken()
      if (token === null || token.trim() === '') {
        throw new MarketError('unauthorized', 'sign in to Huaqiu to continue')
      }
      // The token is attached here and nowhere else: it never reaches the
      // renderer, a log line, a config file or a manifest.
      headers['x-user-token'] = token

      // The token check the marketplace runs answers yes/no, not "who". Name
      // the caller from the same session, and only with a token in hand — the
      // marketplace refuses to read this without one.
      const identity = await resolveIdentity()
      if (identity !== null) {
        headers['x-huaqiu-user'] = identity.id
        if (identity.name !== '') headers['x-huaqiu-nickname'] = encodeHeaderValue(identity.name)
      }
    }

    // One signal for two reasons: the caller's cancellation and our own
    // deadline. Which one fired decides whether this is `cancelled` or `timeout`.
    const deadline = new AbortController()
    const timer = setTimeout(() => deadline.abort(), timeoutMs)
    const signal = request.signal === undefined ? deadline.signal : AbortSignal.any([request.signal, deadline.signal])

    let response: Response
    try {
      response = await doFetch(url.toString(), {
        method: request.method,
        headers,
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
        signal,
      })
    } catch (error) {
      if (request.signal?.aborted === true) throw new MarketError('cancelled', 'the request was cancelled')
      if (deadline.signal.aborted) {
        throw new MarketError('timeout', `the marketplace did not answer within ${timeoutMs}ms`)
      }
      throw new MarketError('network', `the marketplace is unreachable: ${messageOf(error)}`)
    } finally {
      clearTimeout(timer)
    }

    const text = await response.text().catch(() => '')
    const payload = text === '' ? null : parseJson(text)

    if (!response.ok) throw failureFor(response.status, payload, url.pathname)
    if (payload === null) {
      throw new MarketError('contract', `the marketplace returned an empty response for ${url.pathname}`, {
        status: response.status,
      })
    }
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
          path: '/api/v1/plugins',
          query: {
            page: query.page,
            pageSize: query.pageSize,
            q: query.q,
            category: query.category,
            sort: query.sort,
            dsh: query.dsh,
            manager: query.manager,
          },
          ...(signal === undefined ? {} : { signal }),
        },
        decodePluginList,
      )
    },

    getPlugin(name, signal) {
      return request(
        {
          method: 'GET',
          path: `/api/v1/plugins/${encodeName(name)}`,
          ...(signal === undefined ? {} : { signal }),
        },
        decodePluginDetail,
      )
    },

    async listVersions(name, signal) {
      // The detail response already carries the approved version list; there is
      // no separate endpoint, and asking twice would let the two answers
      // disagree.
      const detail = await request(
        {
          method: 'GET',
          path: `/api/v1/plugins/${encodeName(name)}`,
          ...(signal === undefined ? {} : { signal }),
        },
        decodePluginDetail,
      )
      return detail.versions
    },

    getVersion(name, version, signal) {
      return request(
        {
          method: 'GET',
          path: `/api/v1/plugins/${encodeName(name)}/versions/${encodeURIComponent(version)}`,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeInstallationMetadata,
      )
    },

    createSubmission(input, signal) {
      return request(
        {
          method: 'POST',
          path: '/api/v1/submissions',
          body: input,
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
          path: `/api/v1/submissions/${encodeURIComponent(id)}`,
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

/**
 * Read one failed response into the error vocabulary.
 *
 * The server's `{ error: { code, message } }` envelope is used when present;
 * an HTML error page or an empty body falls back to a status-derived sentence
 * so a proxy failure never surfaces as "unexpected token < in JSON".
 */
function failureFor(status: number, payload: unknown, path: string): MarketError {
  const body = decodeErrorBody(payload)
  const detail = body === null ? undefined : body.message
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

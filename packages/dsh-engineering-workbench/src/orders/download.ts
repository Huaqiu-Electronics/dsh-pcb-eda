/**
 * Host-side download plumbing for the files an order lists.
 *
 * The order payloads carry private, sometimes expiring download URLs for the
 * customer's own uploads. Handing one of those to the renderer would put a
 * credential-shaped URL in the panel's state for good (§4.2/§12), and letting a
 * request name a URL would turn this package into a proxy for the whole
 * internet. So the URLs stay here:
 *
 *  - {@link ArtifactRegistry} keeps `handle → url` for a bounded time and hands
 *    the renderer an opaque handle instead of the URL.
 *  - {@link downloadArtifact} resolves a handle and streams the file back. Only
 *    handles this process minted are resolvable, and only hosts whose domain is
 *    a Huaqiu property are ever fetched — a compromised payload cannot point the
 *    download at `example.test`.
 *
 * The access token is sent to the provider's own API host and nowhere else: a
 * vendor file host is a different origin, and a session token is not a cookie
 * the browser would have sent there either.
 *
 * @module
 */

import { t } from '../i18n'
import { randomUUID } from 'node:crypto'
import type { HuaqiuOrderCategory } from './contract'
import { ORDER_ORIGINS } from './providers'

/** How long one handle stays resolvable. A page open for a while keeps working. */
export const ARTIFACT_TTL_MS = 30 * 60_000

/** Upper bound on retained handles, so a long session cannot grow the map forever. */
export const ARTIFACT_LIMIT = 500

/**
 * Domain suffixes a download may reach, https only.
 *
 * Huaqiu serves the order data from `hqpcb.com`, `pcba.huaqiu.com`, `hq3dp.cn`
 * and `hqcncx.cn`, and the files from their CDNs (`file1.huaqiu.com`,
 * `dfmfile1.hqpcb.com`). Anything else is refused, however it got into the payload.
 */
export const ARTIFACT_HOSTS: readonly string[] = Object.freeze(['hqpcb.com', 'huaqiu.com', 'hq3dp.cn', 'hqcncx.cn'])

/** A resolved handle: where the file really is. */
export interface RetainedArtifact {
  readonly url: string
  readonly name: string
  readonly category: HuaqiuOrderCategory
}

/** True for an https URL on a Huaqiu-owned domain. */
export function isDownloadableUrl(raw: string): boolean {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') return false
    const host = url.hostname.toLowerCase()
    return ARTIFACT_HOSTS.some(suffix => host === suffix || host.endsWith(`.${suffix}`))
  } catch {
    return false
  }
}

export interface RegistryOptions {
  readonly ttlMs?: number
  readonly limit?: number
  readonly now?: () => number
  /** Injectable handle generator, for tests. */
  readonly create?: () => string
}

/**
 * `handle → vendor URL`, with a time and a size bound.
 *
 * Handles are random rather than derived from the URL: an order id or a file
 * name would let any page construct a handle for a file it was never shown.
 */
export class ArtifactRegistry {
  private readonly ttlMs: number
  private readonly limit: number
  private readonly now: () => number
  private readonly create: () => string
  private readonly entries = new Map<string, RetainedArtifact & { at: number }>()

  constructor(options: RegistryOptions = {}) {
    this.ttlMs = options.ttlMs ?? ARTIFACT_TTL_MS
    this.limit = options.limit ?? ARTIFACT_LIMIT
    this.now = options.now ?? Date.now
    this.create = options.create ?? (() => randomUUID())
  }

  /**
   * Keep a URL for later download.
   * @returns the handle, or `undefined` when the URL is not a Huaqiu https URL.
   */
  retain(url: string, name: string, category: HuaqiuOrderCategory): string | undefined {
    if (!isDownloadableUrl(url)) return undefined
    const handle = this.create()
    this.entries.set(handle, { url, name, category, at: this.now() })
    this.trim()
    return handle
  }

  /** The file behind a handle, if it is still within its lifetime. */
  resolve(handle: string): RetainedArtifact | undefined {
    const found = this.entries.get(handle)
    if (found === undefined) return undefined
    if (this.now() - found.at >= this.ttlMs) {
      this.entries.delete(handle)
      return undefined
    }
    return { url: found.url, name: found.name, category: found.category }
  }

  /** Drop everything; used when the service is invalidated. */
  clear(): void {
    this.entries.clear()
  }

  get size(): number {
    return this.entries.size
  }

  /** Evict the oldest handles once over the limit (insertion order = age). */
  private trim(): void {
    while (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next()
      if (oldest.done === true) return
      this.entries.delete(oldest.value)
    }
  }
}

/** A download that did not produce a file, with the reason the route reports. */
export class ArtifactFailure extends Error {
  /** HTTP status the route should answer with; `0` means "send the user to the site". */
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ArtifactFailure'
    this.status = status
  }
}

/**
 * What a successful download yields.
 *
 * Deliberately no length: `fetch` decodes a compressed response, so the vendor's
 * `Content-Length` describes bytes the client will never see and forwarding it
 * would truncate or stall the saved file.
 */
export interface ArtifactResponse {
  readonly body: ReadableStream<Uint8Array>
  readonly contentType: string
  /** The name to save as: the vendor's `Content-Disposition`, else the listed name. */
  readonly fileName: string
}

export interface DownloadOptions {
  readonly url: string
  readonly name: string
  /** Sent only when the URL is on the provider's own API host. */
  readonly token?: string
  readonly request?: typeof fetch
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

/** How long one file fetch may take end to end. */
const DOWNLOAD_TIMEOUT_MS = 60_000

/**
 * Whether the session token belongs on this URL.
 *
 * A provider's API host is the origin the token was issued for; a file host
 * (`file1.huaqiu.com`, `dfmfile1.hqpcb.com`) is not, and sending it there would
 * spread a session credential across every CDN the vendor happens to use.
 */
export function tokenForUrl(url: string, category: HuaqiuOrderCategory): boolean {
  try {
    return new URL(url).hostname.toLowerCase() === new URL(ORDER_ORIGINS[category]).hostname.toLowerCase()
  } catch {
    return false
  }
}

/** `filename="a.zip"; filename*=UTF-8''a%20b.zip` — RFC 6266, ASCII-safe. */
export function attachmentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/gu, '_').replaceAll('"', '_')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

/** The name in a `Content-Disposition` header, when the vendor sent a usable one. */
export function dispositionName(header: string | null): string | undefined {
  if (header === null) return undefined
  const encoded = /filename\*=UTF-8''([^;]+)/iu.exec(header)
  if (encoded?.[1] !== undefined) {
    try {
      return decodeURIComponent(encoded[1])
    } catch {
      // Fall through to the plain form.
    }
  }
  const plain = /filename="?([^";]+)"?/iu.exec(header)
  const name = plain?.[1]?.trim()
  return name === undefined || name === '' ? undefined : name
}

/**
 * Fetch one retained file.
 * @throws {@link ArtifactFailure} with the status the route should answer.
 */
export async function downloadArtifact(options: DownloadOptions): Promise<ArtifactResponse> {
  const request = options.request ?? fetch
  const timeout = AbortSignal.timeout(options.timeoutMs ?? DOWNLOAD_TIMEOUT_MS)
  const signal = options.signal === undefined ? timeout : AbortSignal.any([options.signal, timeout])
  const headers: Record<string, string> = { accept: '*/*' }
  if (options.token !== undefined) headers.authorization = options.token

  let response: Response
  try {
    // Redirects are followed by fetch itself; the final hop could leave the
    // allow-list, so the URL is re-checked when one is reported.
    response = await request(options.url, { headers, redirect: 'follow', signal })
  } catch (error) {
    if (options.signal?.aborted === true) throw error
    throw new ArtifactFailure(504, t('orders.downloadTimedOutOrThe'))
  }

  const finalUrl = response.url === '' ? options.url : response.url
  if (!isDownloadableUrl(finalUrl)) throw new ArtifactFailure(502, t('mfg.theHuaqiuFileAddressIs'))

  if (response.status === 401 || response.status === 403) {
    throw new ArtifactFailure(0, t('orders.huaqiuRequiresSignInAgain'))
  }
  if (!response.ok) throw new ArtifactFailure(502, t('orders.huaqiuFileServiceReturnedHttp', { status: String(response.status) }))

  const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? ''
  // An HTML body is the site's login or error page, never the file that was asked
  // for — serving it as `xxx.zip` would hand the user a broken download.
  if (contentType === 'text/html' || contentType === 'application/xhtml+xml') {
    throw new ArtifactFailure(0, t('orders.huaqiuReturnedAWebPage'))
  }
  if (response.body === null) throw new ArtifactFailure(502, t('orders.huaqiuReturnedNoFileContent'))

  return {
    body: response.body,
    contentType: contentType === '' ? 'application/octet-stream' : contentType,
    fileName: dispositionName(response.headers.get('content-disposition')) ?? options.name,
  }
}

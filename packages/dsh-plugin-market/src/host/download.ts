/**
 * Fetching an artifact ZIP from the URL the marketplace named.
 *
 * The URL is attacker-adjacent in one specific way: it is a contributor's
 * uploaded file on a vendor CDN, and the redirect chain in front of it is
 * whatever that CDN decides to do. So every hop is re-validated against the
 * same rules as the first:
 *
 * - `https` in production (plain `http` only for loopback or, when the
 *   marketplace itself is the plain-HTTP test deployment, for an allow-listed
 *   artifact host — see `resolveConfig().allowHttp`);
 * - no credentials in the URL;
 * - a host on the configured allow-list — which is also what prevents a
 *   redirect into `169.254.169.254` or `localhost`: neither is allow-listed;
 * - a streamed size cap, so an oversized body is abandoned mid-download rather
 *   than buffered and measured afterwards.
 *
 * Huaqiu credentials are deliberately **not** attached: an artifact is a public
 * object, and a token sent to storage would be a token leaked to storage
 * (spec §9 "Do not send Huaqiu authentication tokens to artifact storage").
 *
 * @module @huaqiu/dsh-plugin-market/host/download
 */

/** An artifact URL or response this plugin refuses to follow. */
export class ArtifactUrlError extends Error {
  override readonly name = 'ArtifactUrlError'
}

export interface DownloadLimits {
  readonly allowedHosts: readonly string[]
  readonly maxBytes: number
  readonly timeoutMs: number
  /** Redirects followed before the chain is declared abusive. */
  readonly maxRedirects?: number
  /**
   * Permit plain `http` artifact URLs on an allow-listed host. Set only when
   * the configured marketplace itself is plain HTTP (the test deployment).
   */
  readonly allowHttp?: boolean
}

export interface DownloadDeps {
  readonly fetchImpl?: typeof fetch
}

const LOOPBACK_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])$/
const IP_LITERAL = /^(?:\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\])$/i

/** Whether `host` matches an allow-list entry, exactly or as a `*.suffix` entry. */
export function hostAllowed(host: string, allowedHosts: readonly string[]): boolean {
  const target = host.toLowerCase()
  return allowedHosts.some((entry) => {
    const pattern = entry.trim().toLowerCase()
    if (pattern === '') return false
    if (pattern === target) return true
    if (!pattern.startsWith('*.')) return false
    const suffix = pattern.slice(1)
    return target.endsWith(suffix) && target.length > suffix.length
  })
}

/**
 * Validate one artifact URL against the limits.
 *
 * @throws ArtifactUrlError with a sentence naming the exact refusal.
 */
export function assertArtifactUrl(value: string, limits: DownloadLimits): URL {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new ArtifactUrlError(`the artifact URL is not a URL: ${JSON.stringify(value)}`)
  }
  if (url.username !== '' || url.password !== '') {
    throw new ArtifactUrlError('the artifact URL carries credentials, which are neither needed nor allowed')
  }
  const loopback = LOOPBACK_HOST.test(url.hostname)
  const hostIsAllowed = hostAllowed(url.hostname, limits.allowedHosts)
  // Plain HTTP is only kept for the two cases the deployment decided on: a
  // loopback dev server, or the plain-HTTP test marketplace fetching from its
  // own allow-listed artifact host.
  const plainPermitted = url.protocol === 'http:' && (loopback || (limits.allowHttp === true && hostIsAllowed))
  if (url.protocol !== 'https:' && !plainPermitted) {
    throw new ArtifactUrlError(`the artifact URL must use https (got ${url.protocol}//)`)
  }
  if (IP_LITERAL.test(url.hostname) && !loopback) {
    throw new ArtifactUrlError('the artifact URL points at a bare IP address, which is not a marketplace artifact host')
  }
  if (!loopback && !hostIsAllowed) {
    throw new ArtifactUrlError(
      `the artifact host ${url.hostname} is not one of the permitted artifact hosts (${limits.allowedHosts.join(', ')})`,
    )
  }
  return url
}

/** Read a streamed body into one buffer, abandoning it once the cap is passed. */
async function readBounded(response: Response, maxBytes: number): Promise<Buffer> {
  const declared = response.headers.get('content-length')
  if (declared !== null) {
    const length = Number(declared)
    if (Number.isFinite(length) && length > maxBytes) {
      throw new ArtifactUrlError(`the artifact declares ${length} bytes, beyond the ${maxBytes}-byte limit`)
    }
  }
  if (response.body === null) return Buffer.alloc(0)
  const chunks: Buffer[] = []
  let total = 0
  const reader = typeof response.body?.getReader === 'function' ? response.body.getReader() : undefined
  if (reader === undefined) {
    // A non-stream body (a test double): read it whole, then check the size.
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length > maxBytes) {
      throw new ArtifactUrlError(`the artifact is ${buffer.length} bytes, beyond the ${maxBytes}-byte limit`)
    }
    return buffer
  }
  try {
    for (;;) {
      const { done, value } = await reader.read() as { done: boolean; value?: Uint8Array }
      if (done) break
      if (value === undefined) continue
      total += value.byteLength
      if (total > maxBytes) {
        throw new ArtifactUrlError(`the artifact exceeds the ${maxBytes}-byte limit`)
      }
      chunks.push(Buffer.from(value))
    }
  } finally {
    reader.releaseLock?.()
  }
  return Buffer.concat(chunks, total)
}

export interface DownloadedArtifact {
  /** The URL the bytes actually came from, after redirects. */
  readonly url: string
  readonly bytes: Buffer
}

/**
 * Download an artifact, re-validating every redirect hop.
 *
 * @param value - the artifact URL from the installation metadata.
 * @param limits - hosts, size and deadline.
 * @param deps - injectable `fetch`.
 * @param signal - caller cancellation.
 */
export async function downloadArtifact(
  value: string,
  limits: DownloadLimits,
  deps: DownloadDeps = {},
  signal?: AbortSignal,
): Promise<DownloadedArtifact> {
  const doFetch = deps.fetchImpl ?? globalThis.fetch
  const maxRedirects = limits.maxRedirects ?? 3
  let current = assertArtifactUrl(value, limits)

  const deadline = new AbortController()
  const timer = setTimeout(() => deadline.abort(), limits.timeoutMs)
  const combined = signal === undefined ? deadline.signal : AbortSignal.any([signal, deadline.signal])

  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const response = await doFetch(current.toString(), {
        method: 'GET',
        // Manual redirects: the next URL is validated before it is fetched, and
        // `fetch` would otherwise have followed it to a host we never checked.
        redirect: 'manual',
        headers: { accept: 'application/zip, application/octet-stream' },
        signal: combined,
      })
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        if (location === null) {
          throw new ArtifactUrlError(`the artifact URL redirected (HTTP ${response.status}) without a location`)
        }
        current = assertArtifactUrl(new URL(location, current).toString(), limits)
        continue
      }
      if (!response.ok) {
        throw new ArtifactUrlError(`the artifact download failed with HTTP ${response.status}`)
      }
      return { url: current.toString(), bytes: await readBounded(response, limits.maxBytes) }
    }
    throw new ArtifactUrlError(`the artifact URL redirected more than ${maxRedirects} times`)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Fetching an artifact ZIP from the URL the marketplace named.
 *
 * The person operating DSH chooses where an artifact comes from. There is no
 * host allow-list, no scheme preference and no IP filter: a vendor CDN, a
 * local server, a foreign host and a redirect to any of them are all followed.
 * The two limits that remain are resource limits, not source restrictions:
 * a streamed size cap, so an oversized body is abandoned mid-download rather
 * than buffered and measured afterwards, and a deadline plus redirect cap so
 * a bad chain cannot hang the Host.
 *
 * Every redirect is still resolved against the URL that produced it, so a
 * relative `Location` works as usual. Credentials from the Huaqiu session are
 * deliberately **not** attached to a download: the marketplace never needs a
 * token at artifact storage (spec §9 "Do not send Huaqiu authentication tokens
 * to artifact storage"). Credentials embedded in the artifact URL itself are
 * the operator's business and are passed through untouched.
 *
 * @module @huaqiu/dsh-plugin-market/host/download
 */

/** An artifact response this plugin refuses to keep reading. */
export class ArtifactUrlError extends Error {
  override readonly name = 'ArtifactUrlError'
}

export interface DownloadLimits {
  readonly maxBytes: number
  readonly timeoutMs: number
  /** Redirects followed before the chain is declared abusive. */
  readonly maxRedirects?: number
}

export interface DownloadDeps {
  readonly fetchImpl?: typeof fetch
}

/**
 * Resolve one artifact URL.
 *
 * This only parses the value so it can be fetched (and so a redirect's
 * `Location` can be resolved against it). Whether a location is trustworthy is
 * the user's decision, not this function's.
 *
 * @throws ArtifactUrlError when the value is not a URL at all.
 */
export function assertArtifactUrl(value: string, base?: string | URL): URL {
  try {
    return base === undefined ? new URL(value) : new URL(value, base)
  } catch {
    throw new ArtifactUrlError(`the artifact URL is not a URL: ${JSON.stringify(value)}`)
  }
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
 * Download an artifact, resolving every redirect hop against the previous one.
 *
 * @param value - the artifact URL from the installation metadata.
 * @param limits - size, deadline and redirect budget.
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
  let current = assertArtifactUrl(value)

  const deadline = new AbortController()
  const timer = setTimeout(() => deadline.abort(), limits.timeoutMs)
  const combined = signal === undefined ? deadline.signal : AbortSignal.any([signal, deadline.signal])

  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const response = await doFetch(current.toString(), {
        method: 'GET',
        // Manual redirects: resolve each `Location` against the URL that
        // produced it, including when the next hop is relative.
        redirect: 'manual',
        headers: { accept: 'application/zip, application/octet-stream' },
        signal: combined,
      })
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        if (location === null) {
          throw new ArtifactUrlError(`the artifact URL redirected (HTTP ${response.status}) without a location`)
        }
        current = assertArtifactUrl(location, current)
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

/** Read exact-part metadata from the same client used by dsh-tool-part-search. */
import { createPartSearchService, type EdaModels } from '@huaqiu/part-search'

type ModelUrls = { symbol: URL | null; footprint: URL | null }

export class PartCache<T> {
  private readonly entries = new Map<string, { value: T; until: number }>()
  get(key: string) {
    const item = this.entries.get(key)
    if (item && item.until > Date.now()) return item.value
    this.entries.delete(key)
  }
  set(key: string, value: T) {
    this.entries.delete(key)
    if (this.entries.size >= 16) this.entries.delete(this.entries.keys().next().value!)
    this.entries.set(key, { value, until: Date.now() + 60000 })
  }
  delete(key: string) { this.entries.delete(key) }
}

export class ModelCache {
  readonly urls = new PartCache<ModelUrls>()
  readonly files = new PartCache<{ text: string; etag: string }>()
}

export interface SourceOptions { requestTimeoutMs: number; cache?: ModelCache }

export function componentSource(options: SourceOptions, signal: AbortSignal, fetcher: typeof fetch = fetch) {
  return createPartSearchService({
    timeoutMs: options.requestTimeoutMs,
    fetch: (input, init) => fetcher(input, {
      ...init,
      signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
    }),
  })
}

/** Optional models stay optional; URL presence is checked independently of search flags. */
export async function getModelUrls(mfgId: string, mpn: string, options: SourceOptions,
  signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<{symbol: URL | null; footprint: URL | null}> {
  signal.throwIfAborted()
  const key = mfgId + ':' + mpn
  const cached = options.cache?.urls.get(key)
  if (cached) return cached
  const models: EdaModels = await componentSource(options, signal, fetcher)
    .getEdaModels({ manufacturerId: mfgId, mpn })
  const read = (kind: 'symbol' | 'footprint'): URL | null => {
    const model = models[kind]
    if (!model) return null
    const url = new URL(model.url)
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw new Error(`Huaqiu ${kind} URL must use HTTPS without credentials`)
    }
    return url
  }
  const urls = { symbol: read('symbol'), footprint: read('footprint') }
  if (urls.symbol && urls.footprint) options.cache?.urls.set(key, urls)
  return urls
}

/** Read exact-part metadata from the same client used by dsh-tool-part-search. */
import { createPartSearchService } from '@huaqiu/part-search'

import type { ModelBundle } from './eda-model-download.ts'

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
  readonly bundles = new PartCache<ModelBundle>()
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

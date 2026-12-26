/**
 * DSH-side adapter for the shared `@huaqiu/part-search` EDA model downloader.
 *
 * The reusable download workflow (HTTP contract, ZIP decoding, huaqiu_pn
 * validation, caching hooks) lives in `@huaqiu/part-search`. This file only
 * maps DSH model options and exposes the small helpers the KiCad importer
 * shares internally.
 */
import { downloadEdaModels, requirePn, type DownloadedEdaModels } from '@huaqiu/part-search'
import type { ModelOptions } from './models.ts'

export type ModelBundle = DownloadedEdaModels

export { requirePn }

/** Absence of STEP is a normal package state, not a warning or failure. */
export function modelInfo(bundle: ModelBundle) {
  return { files: bundle.files, hasStep: !!bundle.step, warnings: [] as string[] }
}

export async function downloadModels(
  pn: string,
  options: ModelOptions,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
) {
  return downloadEdaModels(pn, {
    requestTimeoutMs: options.requestTimeoutMs,
    maxModelBytes: options.maxModelBytes,
    cache: options.cache,
    signal,
    fetch: fetcher,
  })
}

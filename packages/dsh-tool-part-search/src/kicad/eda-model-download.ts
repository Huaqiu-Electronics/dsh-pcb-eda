import { unzipSync } from 'fflate'
import type { ModelOptions } from './models.ts'

export interface ModelBundle {
  symbol: string
  footprint: string
  step?: Uint8Array
  files: { symbol: string; footprint: string; step?: string }
}

export function requirePn(input: unknown): string {
  if (typeof input !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/u.test(input)) {
    throw new Error('INVALID_HUAQIU_PN: supply huaqiu_pn from a Huaqiu search result')
  }
  return input
}

function unpack(bytes: Uint8Array, limit: number): ModelBundle {
  if (bytes[0] !== 80 || bytes[1] !== 75) throw new Error('INVALID_ZIP: expected a model ZIP')
  const names = new Map<string, string>()
  const sizes = new Map<string, number>()
  let count = 0
  let total = 0
  try {
    const files = unzipSync(bytes, { filter(entry) {
      const { name, originalSize } = entry
      if (++count > 32 || /[\\:\x00-\x1f]|^\/|(^|\/)\.\.(\/|$)/u.test(name)) throw new Error('unsafe ZIP entry')
      const kind = /\.(kicad_sym|kicad_mod|step|stp)$/iu.exec(name)?.[1]?.toLowerCase()
      if (!kind) return false
      const key = kind === 'stp' ? 'step' : kind
      if (names.has(key)) throw new Error('duplicate ' + key)
      if (!originalSize || originalSize > limit || (total += originalSize) > 2 * limit) throw new Error('empty model or size exceeds limit')
      names.set(key, name)
      sizes.set(name, originalSize)
      return true
    } })
    for (const [file, size] of sizes) {
      if (files[file]?.byteLength !== size) throw new Error('truncated model file')
    }
    const symbol = names.get('kicad_sym')
    const footprint = names.get('kicad_mod')
    const step = names.get('step')
    if (!symbol || !footprint) throw new Error(!symbol ? 'MISSING_SYMBOL' : 'MISSING_FOOTPRINT')
    const decoder = new TextDecoder('utf-8', { fatal: true })
    const sym = decoder.decode(files[symbol]).trim()
    const mod = decoder.decode(files[footprint]).trim()
    if (!sym || !mod) throw new Error('empty KiCad file')
    return { symbol: sym, footprint: mod, files: { symbol, footprint, ...(step && { step }) },
      ...(step && { step: files[step]! }) }
  } catch (error) {
    throw new Error('INVALID_MODEL_PACKAGE: ' + (error instanceof Error ? error.message : String(error)), { cause: error })
  }
}

export function modelInfo(bundle: ModelBundle) {
  return { files: bundle.files, hasStep: !!bundle.step,
    warnings: bundle.step ? [] : ['MISSING_STEP: 华秋模型包缺少 STEP，未提供 3D 模型。'] }
}

export async function downloadModels(pn: string, options: ModelOptions, signal: AbortSignal, fetcher: typeof fetch = fetch) {
  requirePn(pn)
  signal.throwIfAborted()
  const key = pn + ':' + options.maxModelBytes
  const cache = options.cache?.bundles
  const cached = cache?.get(key)
  if (cached) return cached
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(options.requestTimeoutMs)])
  const request = () => fetcher('https://www.eda.cn/api/chiplet/products/downloadSymbolAndFootprint', {
    method: 'POST', redirect: 'error',
    headers: { 'Content-Type': 'application/json', Cookie: 'i18n_redirected=zh' },
    body: JSON.stringify({ huaqiu_pn: pn }),
    signal: deadline,
  })
  const response = await request().catch(error => {
    deadline.throwIfAborted()
    if (error?.cause?.code !== 'UND_ERR_CONNECT_TIMEOUT') throw error
    // No request reached the server. Retry only within the original budget.
    return request()
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error('Huaqiu model ZIP: HTTP ' + response.status)
  }
  const length = Number(response.headers.get('content-length'))
  if (Number.isFinite(length) && length > options.maxModelBytes) {
    await response.body?.cancel()
    throw new Error(`Huaqiu model ZIP exceeds ${options.maxModelBytes} bytes`)
  }
  if (response.body === null) throw new Error(`Huaqiu model ZIP: empty response`)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > options.maxModelBytes) {
        await reader.cancel()
        throw new Error(`Huaqiu model ZIP exceeds ${options.maxModelBytes} bytes`)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  signal.throwIfAborted()
  const bundle = unpack(bytes, options.maxModelBytes)
  if (bundle.symbol.length + bundle.footprint.length + (bundle.step?.length ?? 0) <= 2_000_000
      && !/no-store/i.test(response.headers.get('cache-control') ?? '')) cache?.set(key, bundle)
  return bundle
}

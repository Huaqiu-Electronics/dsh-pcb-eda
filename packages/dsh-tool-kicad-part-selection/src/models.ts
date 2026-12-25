/** Fetch and summarize KiCad models without storing their source files. */

import { SchematicParser, type schematicProto } from 'kicad-sexpr-parser'
import { comparePinPads } from './pin-pads.ts'
import { getModelUrls, type SourceOptions } from './service.ts'
import { isCommonOnlyUnit, normalizeCommonUnits } from './symbol-units.ts'
import { summarizeFootprint } from '@huaqiu/kicad-plugin-utils'
export { summarizeFootprint }

/** Upper bound for each upstream model file read into memory. */
export interface ModelOptions extends SourceOptions {
  maxModelBytes: number
}

/** Limits required when fetching one already-selected upstream model. */
export type ModelFetchOptions = ModelOptions

export interface SymbolPin {
  unit: string
  number: string
  name: string
  type: string
}

/** KiCad symbol unit compatibility; not an electrical assessment. */
export interface BuilderCompatibility {
  status: 'ready' | 'unsupported_units'
  availableUnits: number[]
  normalization?: 'common_only_to_unit_1'
  nextAction: string
}

/** Inspect unit suffixes before a model chooses a symbol for scripted placement.
 * @param symbol Parsed upstream symbol, including nested unit sections.
 * @returns Supported positive units and a placement correction when needed.
 */
export function inspectBuilderCompatibility(symbol: schematicProto.I_LibSymbol, sourceText?: string): BuilderCompatibility {
  const sections = symbol.children ?? []
  const commonOnly = isCommonOnlyUnit(sections.map(child => child.name), symbol.name,
    sections.reduce((count, child) => count + (child.pins?.length ?? 0), 0),
    !(symbol.pins?.length) && sections.every(child => !(child.children?.length)))
    && (sourceText === undefined || normalizeCommonUnits(sourceText) !== sourceText)
  if (commonOnly) return { status: 'ready', availableUnits: [1], normalization: 'common_only_to_unit_1',
    nextAction: 'Import automatically normalizes this standalone common-only symbol to unit 1, preserving pins and graphics. Place unit 1; confirm physical pin numbers and package against the selected part.' }
  const availableUnits = [...new Set((symbol.children ?? []).flatMap(child => {
    const suffix = /_(\d+)_(\d+)$/u.exec(child.name)
    return suffix && Number(suffix[1]) > 0 && [0, 1].includes(Number(suffix[2])) ? [Number(suffix[1])] : []
  }))].sort((a, b) => a - b)
  const status = availableUnits.length > 0 ? 'ready' : 'unsupported_units'
  return { status, availableUnits, nextAction: status === 'ready'
    ? `Place a listed unit (${availableUnits.join(', ')}); confirm physical pin numbers and package against the selected part. A symbol name is not an MPN match.`
    : 'This symbol has no supported positive unit. Check whether a parent definition is needed, or select another online symbol; after different searches fail, use a compatible local symbol. Do not repeatedly place unit 1 or rewrite the parser.' }
}

export interface FootprintPad {
  number: string
  type: string
}

/** Downloaded model that cannot be parsed; the other model can remain usable. */
export interface InvalidModel {
  status: 'invalid'; code: 'MODEL_FORMAT_INVALID' | 'MODEL_PARSE_FAILED'
  sourceUrl: string; message: string; retryUnchanged: false; nextAction: string
}

export interface ModelSummary {
  part: string
  symbol: { status: 'missing' } | InvalidModel | {
    status: 'parsed'
    name: string
    subsymbols: string[]
    pinCount: number
    pins: SymbolPin[]
    builderCompatibility: BuilderCompatibility
  }
  footprint: { status: 'missing' } | InvalidModel | {
    status: 'parsed'
    name: string
    padCount: number
    pads: FootprintPad[]
  }
  validation:
    | { pinPadMatch: 'not_checked'; reason: 'model_unavailable' | 'invalid_pin_numbers' }
    | { pinPadMatch: 'number_sets_match' }
    | { pinPadMatch: 'mismatch'; missingPads: string[]; extraPads: string[] }
}

export async function fetchModelText(
  url: URL,
  type: string,
  options: ModelFetchOptions,
  signal: AbortSignal,
  fetcher: typeof fetch,
): Promise<string> {
  signal.throwIfAborted()
  const cache = options.cache?.files
  const hit = cache?.get(url.href)
  const response = await fetcher(url, {
    ...(hit ? { headers: { 'If-None-Match': hit.etag } } : {}),
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(options.requestTimeoutMs)]),
  })
  if (hit && response.status === 304) return hit.text
  cache?.delete(url.href)
  if (!response.ok) throw new Error(`Huaqiu ${type} file: HTTP ${response.status}`)
  const length = Number(response.headers.get('content-length'))
  if (Number.isFinite(length) && length > options.maxModelBytes) {
    await response.body?.cancel()
    throw new Error(`Huaqiu ${type} file exceeds ${options.maxModelBytes} bytes`)
  }
  if (response.body === null) throw new Error(`Huaqiu ${type} file: empty response`)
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
        throw new Error(`Huaqiu ${type} file exceeds ${options.maxModelBytes} bytes`)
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
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const etag = response.headers.get('etag')
  if (etag?.startsWith('"') && size <= 1_000_000 && !/no-store/i.test(response.headers.get('cache-control') ?? '')) {
    cache?.set(url.href, { text, etag })
  }
  return text
}

export function collectPins(symbol: schematicProto.I_LibSymbol): SymbolPin[] {
  const pins: SymbolPin[] = []
  const visit = (unit: schematicProto.I_LibSymbol): void => {
    for (const pin of unit.pins ?? []) {
      pins.push({ unit: unit.name, number: pin.number.text, name: pin.name.text, type: pin.type })
    }
    for (const child of unit.children ?? []) visit(child)
  }
  visit(symbol)
  return pins
}

function summarizeSymbol(text: string): ModelSummary['symbol'] {
  const symbols = new SchematicParser().parseLibSymbols(text)
  if (symbols.length !== 1 || !symbols[0]) throw new Error('Expected exactly one top-level KiCad symbol')
  const symbol = symbols[0]
  const pins = collectPins(symbol)
  return { status: 'parsed', name: symbol.name, subsymbols: (symbol.children ?? []).map(child => child.name), pinCount: pins.length, pins,
    builderCompatibility: inspectBuilderCompatibility(symbol, text) }
}

/** Fetch one complete Symbol library file for project-local import. */
export async function fetchSymbolSource(
  mfgId: string,
  mpn: string,
  options: ModelFetchOptions,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  knownUrl?: URL,
): Promise<{ text: string; sourceUrl: string; symbol: schematicProto.I_LibSymbol }> {
  const url = knownUrl ?? (await getModelUrls(mfgId, mpn, options, signal, fetcher)).symbol
  if (url === null) throw new Error(`Huaqiu symbol is missing for ${mfgId}:${mpn}`)
  const text = await fetchModelText(url, 'symbol', options, signal, fetcher)
  if (!/^\s*\(kicad_symbol_lib(?=\s|\()/.test(text)) {
    throw new Error('Huaqiu symbol file is not a KiCad Symbol library')
  }
  const symbols = new SchematicParser().parseLibSymbols(text)
  if (symbols.length !== 1 || !symbols[0]) {
    throw new Error('Huaqiu symbol file must define exactly one top-level KiCad symbol')
  }
  return { text, sourceUrl: url.href, symbol: symbols[0] }
}

/** Summarize valid models independently; file format/parse failures preserve the other model.
 * @param mfgId Selected manufacturer identifier. @param mpn Selected exact part number.
 * @param options Network limits. @param signal Cancellation. @param fetcher HTTP implementation.
 * @returns Independent model statuses; detail, download and size failures reject the call.
 */
export async function getComponentModels(
  mfgId: string,
  mpn: string,
  options: ModelOptions,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<ModelSummary> {
  const { symbol: symbolUrl, footprint: footprintUrl } = await getModelUrls(mfgId, mpn, options, signal, fetcher)
  const [symbolText, footprintText] = await Promise.all([
    symbolUrl === null ? null : fetchModelText(symbolUrl, 'symbol', options, signal, fetcher),
    footprintUrl === null ? null : fetchModelText(footprintUrl, 'footprint', options, signal, fetcher),
  ])
  const symbol = symbolText === null ? { status: 'missing' } as const : inspectModelText(symbolText, symbolUrl!, 'symbol')
  const footprint = footprintText === null ? { status: 'missing' } as const : inspectModelText(footprintText, footprintUrl!, 'footprint')
  return { part: `${mfgId}:${mpn}`, symbol, footprint, validation: validateNumbers(symbol, footprint) }
}

function validateNumbers(symbol: ModelSummary['symbol'], footprint: ModelSummary['footprint']): ModelSummary['validation'] {
  if (symbol.status !== 'parsed' || footprint.status !== 'parsed') {
    return { pinPadMatch: 'not_checked', reason: 'model_unavailable' }
  }
  const check = comparePinPads(symbol.pins.map(pin => pin.number), footprint.pads.map(pad => pad.number))
  if (!check.validPins) return { pinPadMatch: 'not_checked', reason: 'invalid_pin_numbers' }
  return check.matches ? { pinPadMatch: 'number_sets_match' }
    : { pinPadMatch: 'mismatch', missingPads: check.missingPads, extraPads: check.extraPads }
}

function inspectModelText(text: string, url: URL, type: 'symbol'): ModelSummary['symbol']
function inspectModelText(text: string, url: URL, type: 'footprint'): ModelSummary['footprint']
function inspectModelText(text: string, url: URL, type: 'symbol' | 'footprint'): ModelSummary['symbol'] | ModelSummary['footprint'] {
  const validHeader = type === 'symbol' ? /^\s*\(kicad_symbol_lib(?=\s|\()/u.test(text) : /^\s*\(footprint(?=\s|\()/u.test(text)
  try {
    if (!validHeader) throw new Error(`Downloaded ${type} is not a KiCad model; content begins: ${text.slice(0, 160)}`)
    return type === 'symbol' ? summarizeSymbol(text) : summarizeFootprint(text)
  } catch (error) {
    return { status: 'invalid', code: validHeader ? 'MODEL_PARSE_FAILED' : 'MODEL_FORMAT_INVALID', sourceUrl: url.href,
      message: (error instanceof Error ? error.message : String(error)).slice(0,400), retryUnchanged: false,
      nextAction: `The downloaded ${type} is unusable. Use the other model only if its status is parsed; choose another compatible ${type} or candidate. Do not retry unchanged or rewrite the parser.` }
  }
}

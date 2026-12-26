/** Fetch and summarize KiCad models without storing their source files. */

import { SchematicParser, type schematicProto } from 'kicad-sexpr-parser'
import { comparePinPads } from './pin-pads.ts'
import { downloadModels, modelInfo, type ModelBundle } from './eda-model-download.ts'
import type { SourceOptions } from './service.ts'
import { isCommonOnlyUnit, normalizeCommonUnits } from './symbol-units.ts'
import { children, parse, value, summarizeFootprint } from '@huaqiu/kicad-plugin-utils'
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
  sourceFile: string; message: string; retryUnchanged: false; nextAction: string
}

export interface ModelSummary extends ReturnType<typeof modelInfo> {
  huaqiu_pn: string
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

export function readSymbolSource(bundle: ModelBundle) {
  const text = bundle.symbol
  const symbols = new SchematicParser().parseLibSymbols(text)
  if (symbols.length !== 1 || !symbols[0]) throw new Error('Expected exactly one top-level KiCad symbol')
  return { text, sourceFile: bundle.files.symbol, symbol: symbols[0], ...modelInfo(bundle) }
}

export async function getComponentModels(pn: string, options: ModelOptions,
  signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<ModelSummary> {
  const bundle = await downloadModels(pn, options, signal, fetcher)
  const symbol = inspectModelText(bundle.symbol, bundle.files.symbol, 'symbol', pn)
  const footprint = inspectModelText(bundle.footprint, bundle.files.footprint, 'footprint', pn)
  return { part: pn, huaqiu_pn: pn, ...modelInfo(bundle), symbol, footprint, validation: validateNumbers(symbol, footprint) }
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

function inspectModelText(text: string, sourceFile: string, type: 'symbol', pn: string): ModelSummary['symbol']
function inspectModelText(text: string, sourceFile: string, type: 'footprint', pn: string): ModelSummary['footprint']
function inspectModelText(text: string, sourceFile: string, type: 'symbol' | 'footprint', pn: string): ModelSummary['symbol'] | ModelSummary['footprint'] {
  const validHeader = type === 'symbol' ? /^\s*\(kicad_symbol_lib(?=\s|\()/u.test(text) : /^\s*\(footprint(?=\s|\()/u.test(text)
  try {
    if (!validHeader) throw new Error(`Downloaded ${type} is not a KiCad model; content begins: ${text.slice(0, 160)}`)
    const root = parse(text)
    const item = type === 'symbol' ? children(root, 'symbol')[0] : root
    if (item) checkModelIdentity(item, pn)
    return type === 'symbol' ? summarizeSymbol(text) : summarizeFootprint(text)
  } catch (error) {
    return { status: 'invalid', code: validHeader ? 'MODEL_PARSE_FAILED' : 'MODEL_FORMAT_INVALID', sourceFile,
      message: (error instanceof Error ? error.message : String(error)).slice(0,400), retryUnchanged: false,
      nextAction: `The downloaded ${type} is unusable. Use the other model only if its status is parsed; choose another compatible ${type} or candidate. Do not retry unchanged or rewrite the parser.` }
  }
}

export function checkModelIdentity(item: ReturnType<typeof parse>, pn: string) {
  const properties = children(item, 'property').filter(p => value(p).toLowerCase() === 'huaqiu_pn')
  if (properties.length > 1 || properties.some(p => value(p, 2) !== pn)) {
    throw new Error(item.head + ' huaqiu_pn mismatch')
  }
  return properties.length === 1
}

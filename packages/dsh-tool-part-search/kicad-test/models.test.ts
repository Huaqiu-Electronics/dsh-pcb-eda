import { modelZip } from './model-fixture.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools'
import { createKicadLibraryTools } from '../src/kicad/tools.ts'
import { Config } from '../src/kicad/config.ts'
import { comparePinPads } from '../src/kicad/pin-pads.ts'
import { getComponentModels, inspectBuilderCompatibility, type ModelOptions } from '../src/kicad/models.ts'

const modelTool = createKicadLibraryTools(Config({})).readOnly.find(tool => tool.name === 'get_kicad_component_models')!

const options: ModelOptions = {
  requestTimeoutMs: 1000,
  maxModelBytes: 10000,
}

const symbol = `(kicad_symbol_lib (version 20211014) (generator kicad_symbol_editor)
  (symbol "Demo" (property "Reference" "U" (at 0 0 0) (effects (font (size 1.27 1.27))))
    (symbol "Demo_1_1" (pin input line (at 0 0 0) (length 2.54)
      (name "IN" (effects (font (size 1.27 1.27))))
      (number "1" (effects (font (size 1.27 1.27))))))))`

const footprint = `(footprint "Demo" (layer "F.Cu")
  (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask")))`

test('summarizes exact-part symbol pins and footprint pads without writing files', async () => {
  const requests: string[] = []
  const fetcher = (async (url: URL | RequestInfo, init?: RequestInit) => {
    requests.push(String(url))
    assert.equal(init?.method, 'POST')
    assert.equal(String(url), 'https://www.eda.cn/api/chiplet/products/downloadSymbolAndFootprint')
    assert.deepEqual(JSON.parse(String(init?.body)), { huaqiu_pn: 'G123' })
    return modelZip(symbol, footprint)
  }) as typeof fetch

  const result = await getComponentModels('G123', options, new AbortController().signal, fetcher)
  assert.equal(result.part, 'G123')
  assert.deepEqual(result.symbol, {
    status: 'parsed', name: 'Demo', subsymbols: ['Demo_1_1'], pinCount: 1,
    pins: [{ unit: 'Demo_1_1', number: '1', name: 'IN', type: 'input' }],
    builderCompatibility: { status: 'ready', availableUnits: [1], nextAction: 'Place a listed unit (1); confirm physical pin numbers and package against the selected part. A symbol name is not an MPN match.' },
  })
  assert.deepEqual(result.footprint, {
    status: 'parsed', name: 'Demo', padCount: 1, pads: [{ number: '1', type: 'smd' }],
  })
  assert.deepEqual(validateJsonSchemaValue(modelTool.output.schema, result), [])
  assert.deepEqual(result.validation, { pinPadMatch: 'number_sets_match' })
  assert.equal(requests.length, 1)
})

test('rejects invalid identity, HTTP failures, unsafe, oversized and incomplete packages', async () => {
  const read = (response: Response, pn = 'G123', limit = 10000) =>
    getComponentModels(pn, { ...options, maxModelBytes: limit }, new AbortController().signal, async () => response)
  await assert.rejects(read(new Response(), ''), /INVALID_HUAQIU_PN/)
  await assert.rejects(read(new Response(null, { status: 503 })), /503/)
  await assert.rejects(read(Response.json({})), /INVALID_ZIP/)
  await assert.rejects(read(modelZip(symbol)), /MISSING_FOOTPRINT/)
  await assert.rejects(read(modelZip(symbol, footprint), 'G123', 100), /exceeds/)
  await assert.rejects(read(modelZip(symbol, footprint, { '../bad.step': Buffer.from('x') })), /unsafe/)
  await assert.rejects(read(modelZip(symbol, footprint, { 'c.kicad_mod': Buffer.from('x') })), /duplicate/)
})

test('reports alternate-only and malformed units before placement', async () => {
  const { SchematicParser } = await import('kicad-sexpr-parser')
  for (const section of ['Demo_1_2', 'wrong_name']) {
    const parsed = new SchematicParser().parseLibSymbols(symbol.replaceAll('Demo_1_1', section))[0]!
    const result = inspectBuilderCompatibility(parsed)
    assert.equal(result.status, 'unsupported_units')
    assert.deepEqual(result.availableUnits, [])
    assert.match(result.nextAction, /Do not repeatedly place unit 1/)
  }
  const parsed = new SchematicParser().parseLibSymbols(symbol.replaceAll('Demo_1_1', 'Demo_2_1'))[0]!
  assert.deepEqual(inspectBuilderCompatibility(parsed).availableUnits, [2])
})

test('common-only pins are available as normalized unit 1; empty common graphics are not', async () => {
  const { SchematicParser } = await import('kicad-sexpr-parser')
  const parsed = new SchematicParser().parseLibSymbols(symbol.replaceAll('Demo_1_1', 'Demo_0_1'))[0]!
  assert.equal(inspectBuilderCompatibility(parsed).normalization, 'common_only_to_unit_1')
  assert.deepEqual(inspectBuilderCompatibility(parsed).availableUnits, [1])
  parsed.children![0]!.pins = []
  assert.equal(inspectBuilderCompatibility(parsed).status, 'unsupported_units')
})


test('invalid footprint preserves a parsed symbol and identifies its source without retrying', async () => {
  const fetcher: typeof fetch = async () => modelZip(symbol, 'bad')
  const result = await getComponentModels('G123', options, new AbortController().signal, fetcher)
  assert.equal(result.symbol.status, 'parsed')
  assert.equal(result.validation.pinPadMatch, 'not_checked')
  assert.equal(result.footprint.status, 'invalid')
  if (result.footprint.status !== 'invalid') throw new Error('expected invalid model')
  assert.equal(result.footprint.code, 'MODEL_FORMAT_INVALID')
  assert.equal(result.footprint.sourceFile, 'b.kicad_mod')
  assert.equal(result.footprint.retryUnchanged, false)
})

test('malformed symbol preserves a valid footprint', async () => {
  const fetcher: typeof fetch = async () => modelZip('(kicad_symbol_lib 是)', footprint)
  const result = await getComponentModels('G123', options, new AbortController().signal, fetcher)
  assert.equal(result.footprint.status, 'parsed')
  assert.equal(result.symbol.status, 'invalid')
  if (result.symbol.status !== 'invalid') throw new Error('expected invalid model')
  assert.equal(result.symbol.code, 'MODEL_PARSE_FAILED')
})

test('equal counts with different identifiers report both differences during read-only inspection', async () => {
  const fetcher: typeof fetch = async () => modelZip(symbol, footprint.replace('(pad "1"', '(pad "2"'))
  const result = await getComponentModels('G123', options, new AbortController().signal, fetcher)
  assert.deepEqual(validateJsonSchemaValue(modelTool.output.schema, result), [])
  assert.deepEqual(result.validation, { pinPadMatch: 'mismatch', missingPads: ['1'], extraPads: ['2'] })
})

test('compare identifiers as sets without coercing numeric, alphanumeric or missing pin numbers', () => {
  assert.equal(comparePinPads(['A1', '2', '2'], ['2', 'A1', '', 'A1']).matches, true)
  assert.equal(comparePinPads(['01'], ['1']).matches, false)
  assert.equal(comparePinPads(['1', ''], ['1']).matches, false)
  assert.equal(comparePinPads([], []).matches, false)
  assert.equal(comparePinPads(['1'], ['1', 'EP']).matches, false)
  assert.equal(comparePinPads(['1'], ['1', 'EP'], ['EP']).matches, true)
  assert.equal(comparePinPads(['1', '2'], ['1', 'EP'], ['EP']).matches, false)
})

test('one connect timeout retry shares the original deadline', async () => {
  let attempts = 0
  let deadline: RequestInit['signal']
  const fetcher: typeof fetch = async (_, init) => {
    if (++attempts === 1) {
      deadline = init?.signal
      throw new TypeError('fetch failed', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } })
    }
    assert.equal(init?.signal, deadline)
    return modelZip(symbol, footprint)
  }
  await getComponentModels('G123', options, new AbortController().signal, fetcher)
  assert.equal(attempts, 2)
})

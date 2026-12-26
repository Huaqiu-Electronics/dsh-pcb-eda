import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Config } from '../src/kicad/config.ts'
import { createKicadLibraryTools } from '../src/kicad/tools.ts'

const library = createKicadLibraryTools(Config({}))
const tools = [...library.readOnly, library.createImport({} as never)]
function display(name: string, result: unknown, full = false) {
  const tool = tools.find(t => t.name === name)!
  const [block] = tool.output.render({ full }, JSON.parse(JSON.stringify(result)))
  if (block?.type !== 'text') throw new Error('expected text')
  return JSON.parse(block.text)
}

test('long datasheets mark excerpts separately from source limits and keep every section', () => {
  const tool = 'get_kicad_datasheet'
  const ratings = { title: 'Absolute maximum ratings', contentType: 7, text: '5 V', imageUrls: ['link'] }
  const sheet = {
    part: '1:X', status: 'found', source: 'structured', datasheetUrl: 'https://example.test/doc',
    sections: [{ title: 'Description', contentType: 1, text: 'example '.repeat(1400), imageUrls: [] }, ratings],
    truncated: false,
  }
  const summary = display(tool, sheet)
  assert.equal(summary.excerptOnly, true)
  assert.equal(summary.truncated, false)
  assert.equal(summary.datasheetUrl, sheet.datasheetUrl)
  assert.match(summary.nextAction, /full=true/)
  assert.ok(summary.sections[0].text.length < 1800)
  assert.deepEqual(summary.sections[1], ratings)
  assert.deepEqual(display(tool, sheet, true), sheet)
  const limited = { ...sheet, truncated: true, sections: [ratings] }
  assert.deepEqual(display(tool, limited), limited)
  const missing = { ...sheet, status: 'missing', source: 'none', sections: [], datasheetUrl: null }
  assert.deepEqual(display(tool, missing), missing)
})

test('model views preserve errors and validation status while deferring pin and pad arrays', () => {
  const tool = 'get_kicad_component_models'
  const compatibility = { status: 'ready', availableUnits: [1], nextAction: 'Place unit 1' }
  const result = {
    part: '1:X', validation: { pinPadMatch: 'mismatch', missingPads: ['1'], extraPads: ['2'] },
    symbol: { status: 'parsed', name: 'X', pinCount: 1, subsymbols: ['X_1_1'], builderCompatibility: compatibility,
      pins: [{ unit: 'X_1_1', name: 'IN', number: '1', type: 'input' }] },
    footprint: { status: 'parsed', name: 'Y', padCount: 1, pads: [{ number: '2', type: 'smd' }] },
  }
  const summary = display(tool, result)
  assert.equal(summary.symbol.pinCount, 1)
  assert.deepEqual(summary.symbol.builderCompatibility.availableUnits, [1])
  assert.equal(summary.footprint.padCount, 1)
  assert.equal(summary.symbol.pins, undefined)
  assert.equal(summary.footprint.pads, undefined)
  assert.deepEqual(summary.validation, result.validation)
  assert.deepEqual(display(tool, result, true), result)
  const failure = { ...result, validation: { pinPadMatch: 'not_checked', reason: 'model_unavailable' }, symbol: { status: 'invalid', code: 'MODEL_PARSE_FAILED', message: 'Bad file',
    retryUnchanged: false, nextAction: 'Check model' }, footprint: { status: 'missing' } }
  assert.deepEqual(display(tool, failure), failure)
})

test('import views keep file identities, repair flags, write states and validation boundaries', () => {
  const symbol = {
    part: '1:X', libId: 'Lib:X', libraryPath: 'x.kicad_sym', tablePath: 'sym-lib-table',
    library: 'existing', table: 'updated', pinCount: 1, symbolTextRepaired: true,
    builderCompatibility: { status: 'unsupported_units', availableUnits: [], nextAction: 'Check units' },
  }
  assert.deepEqual(display('import_kicad_component', { ...symbol, sha256: 'hash', sourceUrl: 'url' }), symbol)
  const pair = {
    ...symbol, footprintId: 'Lib:Y', footprintPath: 'Y.kicad_mod', footprintTablePath: 'fp-lib-table',
    footprintLibrary: 'created', footprintTable: 'updated', padCount: 1,
    validation: { pinPadMatch: 'number_sets_match', electricalCompatibility: 'not_checked', packageDimensions: 'not_checked' },
  }
  assert.deepEqual(display('import_kicad_component', {
    ...pair, validation: { ...pair.validation, pinNumbers: ['1'], padNumbers: ['1'] },
  }), pair)
  for (const tool of tools) assert.ok(tool.description.length <= 210)
})

test('datasheet phrase search finds late text, reports misses and preserves full results', () => {
  const tool = tools.find(t => t.name === 'get_kicad_datasheet')!
  const result = { part: '1:X', status: 'found', source: 'pdf', truncated: true, datasheetUrl: 'https://example.test',
    sections: [{ title: 'Specs', contentType: 1, text: 'x'.repeat(4000) + 'Input Voltage 5V', imageUrls: [] }] }
  function read(args: object) {
    const [out] = tool.output.render(args, JSON.parse(JSON.stringify(result)))
    assert.ok(out?.type === 'text')
    return JSON.parse(out.text)
  }
  const found = read({ query: 'input voltage' })
  assert.match(found.sections[0].text, /5V/)
  assert.ok(found.sections[0].text.length < 510)
  assert.equal(found.truncated, true)
  assert.equal(read({ query: 'missing' }).matchedSections, 0)
  assert.deepEqual(read({ query: 'missing', full: true }), result)
})

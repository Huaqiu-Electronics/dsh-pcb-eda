import { modelZip } from './model-fixture.ts'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile, symlink,rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join,basename,dirname } from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools'
import { Config } from '../src/kicad/config.ts'
import { createKicadLibraryTools } from '../src/kicad/tools.ts'
import { importComponent } from '../src/kicad/import-component.ts'
import { partIdentity } from '../src/kicad/identity.ts'


const symbol = `(kicad_symbol_lib (version 20211014) (generator kicad_symbol_editor)
 (symbol "Demo" (property "Reference" "U" (at 0 0 0) (effects (font (size 1.27 1.27))))
 (symbol "Demo_1_1" (pin input line (at 0 0 0) (length 2.54)
 (name "IN" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27))))))))`
const symbolPower = symbol.replace('(property "Reference" "U" (at 0 0 0) (effects (font (size 1.27 1.27))))', '(property "Reference" "U" (at 0 0 0) (effects (font (size 1.27 1.27))))\n (property "huaqiu_pn" "G123" (at 0 0 0) (effects (font (size 1.27 1.27))))')
const footprint = `(footprint "Demo_Package" (version 20240108) (generator pcbnew) (layer "F.Cu")
 (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask")))`
const options = { requestTimeoutMs: 1000, maxModelBytes: 10000 }

async function fixture(fn: (root: string, run: (fp?: string, missing?: boolean) => ReturnType<typeof importComponent>, ctx: Context) => Promise<void>, symbolSource = symbol) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-component-'))
  const ctx = new Context()
  await ctx.plugin(LocalFileSystem, { cwd: root })
  try {
    const run = (fp = footprint, missing = false) => {
      const fetcher: typeof fetch = async () => modelZip(symbolSource, missing ? undefined : fp)
      return importComponent('G123', root, root, options, ctx.fs, undefined, new AbortController().signal, fetcher)
    }
    await fn(root, run, ctx)
  } finally { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) }
}

test('common-only import preserves pin/pad association, normalizes unit 1 and repeats safely', async () => fixture(async (root, run) => {
  const result = await run()
  assert.equal(result.builderCompatibility.normalization, 'common_only_to_unit_1')
  assert.equal(result.validation.pinPadMatch, 'number_sets_match')
  const text = await readFile(result.libraryPath, 'utf8')
  assert.ok(text.includes('Demo_1_1')); assert.ok(!text.includes('Demo_0_1'))
  const second = await run()
  assert.equal(second.library, 'existing'); assert.equal(second.footprintLibrary, 'existing')
  await assert.rejects(run(footprint.replace('(pad "1"', '(pad "2"')), /PIN_PAD_MISMATCH/)
}, symbol.replaceAll('Demo_1_1', 'Demo_0_1')))

test('unsupported unit error identifies part, sections and source before writing', async () => fixture(async (root, run) => {
  await assert.rejects(run(), /SYMBOL_UNITS_UNSUPPORTED: G123; symbol Demo; sections \[Demo_1_2\]; source a.kicad_sym/)
  assert.deepEqual(await readdir(root), [])
}, symbol.replaceAll('Demo_1_1', 'Demo_1_2')))

test('manufacturer_id is required and obsolete mfgId is rejected', () => {
  assert.deepEqual(partIdentity({ manufacturer_id: '7189', mpn: ' Demo ' }), { mfgId: '7189', mpn: 'Demo' })
  assert.throws(() => partIdentity({ mfgId: '7189', mpn: 'Demo' }), /Unsupported parameter mfgId/)
  assert.throws(() => partIdentity({ manufacturer_id: '1', mfgId: '2', mpn: 'Demo' }), /Unsupported parameter mfgId/)
  assert.throws(() => partIdentity({ manufacturer_id: 'invalid', mpn: 'Demo' }), /digits/)
})

test('imports both libraries, preserves table entries, returns association and is idempotent', async () => fixture(async (root, run) => {
  await writeFile(join(root, 'fp-lib-table'), '(fp_lib_table (version 7) (lib (name "Other")(type "KiCad")(uri "Other.pretty")(options "")(descr "")))\n')
  const result = await run()
  assert.equal(result.hasSymbol, true); assert.equal(result.hasFootprint, true)
  assert.equal(dirname(result.libraryPath),join(root,'libraries','symbols'))
  assert.equal(dirname(dirname(result.footprintPath)),join(root,'libraries','footprints'))
  assert.equal(result.validation.pinPadMatch, 'number_sets_match')
  assert.equal(await readFile(result.footprintPath, 'utf8'), `${footprint}\n`)
  const table = await readFile(result.footprintTablePath, 'utf8')
  assert.ok(table.includes('Other.pretty')); assert.ok(table.includes('${KIPRJMOD}/libraries/footprints/DSH_G123.pretty'))
  const second = await run()
  assert.equal(second.footprintLibrary, 'existing'); assert.equal(second.footprintTable, 'existing')
}))

test('root-level library registrations are rejected rather than reused',async()=>fixture(async(root,run)=>{
 const first=await run();
 const symbol=join(root,basename(first.libraryPath)),footprintDir=join(root,basename(dirname(first.footprintPath)));
 await rename(first.libraryPath,symbol);await rename(dirname(first.footprintPath),footprintDir);
 for(const [file,prefix] of [[first.tablePath,'libraries/symbols/'],[first.footprintTablePath,'libraries/footprints/']] as const){
  await writeFile(file,(await readFile(file,'utf8')).replace(prefix,''));
 }
 await assert.rejects(run(), /conflicting registration/);
 assert.ok(await readFile(symbol,'utf8'));
 assert.ok((await readdir(footprintDir)).length);

}))

test('missing or invalid footprint and mismatching numbered pads write nothing', async () => fixture(async (root, run) => {
  await assert.rejects(run(footprint, true), /MISSING_FOOTPRINT/)
  await assert.rejects(run('<html>error</html>'), /KiCad/)
  await assert.rejects(run(footprint.replace('(pad "1"', '(pad "2"')), /PIN_PAD_MISMATCH/)
  await assert.rejects(run(footprint.replace('Demo_Package', '../outside')), /safe local filename/)
  assert.deepEqual(await readdir(root), [])
}))

test('different footprint and conflicting table registration are never overwritten', async () => fixture(async (root, run) => {
  const first = await run()
  await writeFile(first.footprintPath, 'different')
  await assert.rejects(run(), /different content/)
  assert.equal(await readFile(first.footprintPath, 'utf8'), 'different')
  await writeFile(first.footprintPath, `${footprint}\n`)
  await writeFile(first.footprintTablePath, '(fp_lib_table (lib (name "DSH_G123")(type "KiCad")(uri "wrong.pretty")(options "")))')
  await assert.rejects(run(), /conflicting registration/)
}))

test('footprint directory junction outside project is rejected before writes', async () => fixture(async (root, run) => {
  const outside = await mkdtemp(join(tmpdir(), 'dsh-footprint-outside-'))
  try {
    await mkdir(join(root, 'libraries', 'footprints'), { recursive: true })
    await symlink(outside, join(root, 'libraries', 'footprints', 'DSH_G123.pretty'), 'junction')
    await assert.rejects(run(), /inside projectDir/)
    assert.deepEqual(await readdir(outside), [])
    assert.deepEqual(await readdir(root), ['libraries'])
  } finally { await rm(outside, { recursive: true, force: true }) }
}))

test('merged import dispatches both modes and validates results against the public schema', async t => fixture(async (root, _run, ctx) => {
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL | RequestInfo) => {
    const path = String(url)
    requests.push(path)
    return modelZip(symbol, footprint)
  })
  ctx.provide('sandboxPolicy', { resolve: () => undefined } as never)
  const tool = createKicadLibraryTools(Config({})).createImport(ctx)
  const exec = { agent: { session: { header: { cwd: root } } }, signal: new AbortController().signal }
  const run = async (mode?: string) => {
    const args = { huaqiu_pn: 'G123', ...(mode === undefined ? {} : { mode }) }
    const result = await tool.execute(args, exec as never)
    assert.deepEqual(validateJsonSchemaValue(tool.output.schema, result), [])
    const [block] = tool.output.render(args, JSON.parse(JSON.stringify(result)))
    assert.ok(block?.type === 'text')
    return JSON.parse(block.text)
  }
  await assert.rejects(run('unknown'), /mode/)
  assert.equal(requests.length, 0)
  const only = await run('symbol')
  assert.ok(only.libId)
  assert.match(only.libraryPath, /\.kicad_sym$/)
  assert.deepEqual(only.pins, [{ unit: 'Demo_1_1', number: '1', name: 'IN', type: 'input' }])
  assert.equal(only.huaqiu_pn, 'G123')
  assert.deepEqual(only.warnings, [])
  assert.equal(only.pinCount, only.pins.length)
  assert.equal(only.footprintId, undefined)
  assert.ok(!requests.some(path => path.endsWith('.kicad_mod')))
  assert.deepEqual(await readdir(join(root, 'libraries')), ['symbols'])
  assert.ok(!(await readdir(root)).includes('fp-lib-table'))
  const pair = await run()
  assert.equal(pair.libId, only.libId)
  assert.equal(pair.libraryPath, only.libraryPath)
  assert.deepEqual(pair.pins, only.pins)
  assert.equal(pair.validation.pinPadMatch, 'number_sets_match')
  assert.ok(pair.footprintId)
  assert.equal((await run('component')).footprintLibrary, 'existing')
}))

test('inspection and import reuse one ZIP per session', async t => fixture(async (root, _run, ctx) => {
  let details = 0
  t.mock.method(globalThis, 'fetch', async () => {
    details++
    return modelZip(symbol, footprint)
  })
  ctx.provide('sandboxPolicy', { resolve: () => undefined } as never)
  const library = createKicadLibraryTools(Config({}))
  const tools = [...library.readOnly, library.createImport(ctx)]
  const exec = { agent: { session: { header: { cwd: root } } }, signal: new AbortController().signal }
  const args = { huaqiu_pn: 'G123' }
  await tools[0]!.execute(args, exec as never)
  const result = await tools[2]!.execute(args, exec as never) as {footprintId: string}
  assert.match(result.footprintId, /Demo_Package/)
  assert.equal(details, 1)
  await tools[0]!.execute(args, { ...exec, agent: { session: {} } } as never)
  assert.equal(details, 2)
}))

test('STEP is written unchanged and linked locally with its transform preserved', async () => fixture(async (root, _, ctx) => {
  const bytes = Buffer.from('ISO-10303-21;\r\nEND-ISO-10303-21;\r\n')
  const fp = footprint.slice(0, -1) + ' (model "remote.step" (offset (xyz 1 2 3))))'
  const run = () => importComponent('G123', root, root, options, ctx.fs, undefined,
    new AbortController().signal, async () => modelZip(symbol, fp, { 'folder/model.step': bytes }))
  const result = await run()
  assert.deepEqual(result.warnings, [])
  assert.deepEqual(await readFile(result.stepPath!), bytes)
  assert.ok((await readFile(result.footprintPath, 'utf8')).includes('(model "${KIPRJMOD}/models/3d/HQ_G123.step" (offset (xyz 1 2 3)))'))
  await run()
  await writeFile(result.stepPath!, 'user modification')
  await assert.rejects(run(), /STEP already exists/)
}))

test('a missing STEP is a normal import without warnings or broken references', async () => fixture(async (_, run) => {
  const result = await run(footprint.slice(0, -1) + ' (model "remote.step"))')
  assert.equal(result.hasStep, false)
  assert.deepEqual(result.warnings, [])
  assert.doesNotMatch(await readFile(result.footprintPath, 'utf8'), /remote.step/)
}))

test('rejects a conflicting catalog number before writing libraries', async () => fixture(async (root, run) => {
  await assert.rejects(run(), /huaqiu_pn mismatch/)
  assert.deepEqual(await readdir(root), [])
}, symbol.replace('(property "Reference" "U"', '(property "huaqiu_pn" "G999"')))

test('missing symbol huaqiu_pn is added once and preserves unrelated properties', async () => fixture(async (root, run) => {
  const result = await run()
  const text = await readFile(result.libraryPath, 'utf8')
  assert.equal((text.match(/"huaqiu_pn"/g) ?? []).length, 1)
  assert.match(text, /\(property "huaqiu_pn" "G123"/)
  assert.match(text, /\(property "Reference" "U"/)
  assert.equal((text.match(/\(symbol "Demo_1_1"/g) ?? []).length, 1)
  assert.equal(result.huaqiu_pn, 'G123')
}))

test('correct symbol huaqiu_pn is preserved unchanged', async () => fixture(async (root, run) => {
  const result = await run()
  assert.equal(await readFile(result.libraryPath, 'utf8'), symbolPower + '\n')
}, symbolPower))

test('duplicate symbol huaqiu_pn is rejected before any write', async () => fixture(async (root, run) => {
  await assert.rejects(run(), /huaqiu_pn mismatch/)
  assert.deepEqual(await readdir(root), [])
}, symbolPower.replace('(property "huaqiu_pn" "G123"', '(property "huaqiu_pn" "G123" (at 0 0 0)) (property "huaqiu_pn" "G123"')))

test('batch validates before writing, imports unique parts in order and isolates errors', async t => fixture(async (root, _run, ctx) => {
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    const pn = JSON.parse(String(init.body)).huaqiu_pn
    requests.push(pn)
    if (pn === 'bad') return new Response('invalid zip')
    return modelZip(symbol.replaceAll('Demo', pn), footprint.replaceAll('Demo', pn))
  })
  ctx.provide('sandboxPolicy', { resolve: () => undefined } as never)
  const tool = createKicadLibraryTools(Config({})).createImport(ctx)
  const controller = new AbortController()
  const exec = { agent: { session: { header: { cwd: root } } }, signal: controller.signal } as never
  const args = { projectDir: root, items: ['G123', 'bad', 'G456', 'G123'].map(huaqiu_pn => ({ huaqiu_pn })) }
  await assert.rejects(tool.execute({ ...args, huaqiu_pn: 'G123' }, exec), /either/)
  await assert.rejects(tool.execute({ items: [...args.items, { huaqiu_pn: '../' }] }, exec), /INVALID_HUAQIU_PN/)
  assert.equal(requests.length, 0)
  assert.deepEqual(validateJsonSchemaValue(tool.parameters, args), [])
  const result = await tool.execute(args, exec)
  assert.deepEqual(validateJsonSchemaValue(tool.output.schema, result), [])
  const [block] = tool.output.render(args, JSON.parse(JSON.stringify(result)))
  assert.ok(block?.type === 'text')
  const batch = JSON.parse(block.text)
  assert.equal(batch.failed, 1)
  assert.equal(batch.succeeded, 3)
  assert.ok(batch.results[1].error)
  assert.equal(batch.results[2].value.huaqiu_pn, 'G456')
  assert.deepEqual(batch.results[0].value, batch.results[3].value)
  assert.deepEqual(requests, ['G123','bad','G456'])
  controller.abort()
  await assert.rejects(tool.execute(args, exec), /abort/i)
}))

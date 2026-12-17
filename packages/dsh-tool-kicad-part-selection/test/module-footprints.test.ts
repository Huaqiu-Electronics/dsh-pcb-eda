import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,readFile,rm,readdir,symlink,link,stat,unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {Context} from '@deepseek-ai/cordis'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import {localizeFootprints,inspectModuleFootprints} from '../src/module-footprints.ts'
import {footprintRequirements,auditFootprints,assignFootprintText} from '../src/footprint-links.ts'

const schematic=`(kicad_sch
 (lib_symbols (symbol "Old:Demo" (symbol "Demo_1_1" (pin input line (number "1")))))
 (symbol (lib_id "Old:Demo") (property "Reference" "U1") (property "Footprint" "kicad_api_lib:Demo"))
 (wire (pts (xy 30 30)(xy 35 30))))`;
const footprint=`(footprint "Demo_Package" (version 20240108) (layer "F.Cu")
 (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask")))`;
const options={requestTimeoutMs:1000,maxModelBytes:10000};
async function fixture(fn:(x:any)=>Promise<void>){
 const root=await mkdtemp(join(tmpdir(),'module-footprints-')),ctx=new Context();
 try{
  await ctx.plugin(LocalFileSystem,{cwd:root});
  const source=join(root,'source.kicad_sch'),project=join(root,'project');await mkdir(project);
  await writeFile(source,schematic);
  const local=join(root,'archive.kicad_mod');await writeFile(local,footprint);
  await fn({root,ctx,source,project,local});
 }finally{await ctx.fiber.dispose();await rm(root,{recursive:true,force:true})}
}

test('archive footprints localize once and apply to a copy without editing the source',async()=>fixture(async({ctx,root,source,project,local})=>{
 const before=await readFile(source,'utf8');assert.equal(footprintRequirements(before)[0]!.footprintId,'kicad_api_lib:Demo');
 const input={schematicPath:source,projectDir:project,assignments:[{references:['U1'],footprintPath:local}]};
 const first=await localizeFootprints(input,root,options,ctx.fs,undefined,new AbortController().signal);
 assert.equal(first.validation.status,'ready');assert.equal(await readFile(source,'utf8'),before);
 assert.equal(first.stage,'prepared');assert.equal(first.sourceUpdated,false);
 const prepared=await inspectModuleFootprints(source,project,root,ctx.fs,new AbortController().signal,true);
 assert.equal(prepared.status,'ready');assert.equal(prepared.validationScope,'source_with_mapping_applied');
 assert.equal((await inspectModuleFootprints(source,project,root,ctx.fs,new AbortController().signal)).status,'unresolved');
 assert.ok(first.mappingPath.includes(join('libraries','mappings')));
 const patched=assignFootprintText(before,first.mappings);assert.ok(patched.includes('(wire'));assert.equal((await auditFootprints(patched,project,ctx.fs,new AbortController().signal)).resolved,1);
 assert.equal((await auditFootprints(before,project,ctx.fs,new AbortController().signal)).status,'unresolved');
 const second=await localizeFootprints(input,root,options,ctx.fs,undefined,new AbortController().signal);assert.deepEqual(second.mappings,first.mappings);
 assert.equal((await readdir(join(project,'libraries','footprints'))).length,1);
 const targetPath=join(project,'copy.kicad_sch');
 const copy=await localizeFootprints({...input,targetPath},root,options,ctx.fs,undefined,new AbortController().signal);
 assert.equal(copy.stage,'applied');
 assert.equal(footprintRequirements(await readFile(targetPath,'utf8'))[0]!.footprintId,first.mappings.U1);
 assert.equal(await readFile(source,'utf8'),before);
}));

test('vendor symbol cache aliases are normalized before localization',async()=>fixture(async({ctx,root,source,project,local})=>{
 const before=await readFile(source,'utf8');
 // Vendor modules sometimes retain a suffixed cache key, while instances keep lib:name.
 const vendor=before.replace('(symbol "Old:Demo"','(symbol "Old:Demo_2"').replaceAll('"Demo_1_1"','"Demo_2_1_1"');
 await writeFile(source,vendor);
 assert.equal(footprintRequirements(vendor)[0]!.pinNumbers[0],'1');
 await localizeFootprints({schematicPath:source,projectDir:project,assignments:[{references:['U1'],footprintPath:local}]},root,options,ctx.fs,undefined,new AbortController().signal);
 assert.equal(await readFile(source,'utf8'),vendor);
}));

test('concurrent module imports preserve all project library registrations',async()=>fixture(async({ctx,root,source,project})=>{
 const source2=join(root,'second.kicad_sch');await writeFile(source2,(await readFile(source,'utf8'))+'\n');
 const fetcher=(async(url:any,init:any)=>String(url).endsWith('.kicad_mod')?new Response(footprint):Response.json({code:200000,result:{mpn:JSON.parse(init.body).mpn,cadUrlList:[{type:'footprint',fileUrl:'https://example.test/Demo.kicad_mod'}]}})) as typeof fetch;
 await Promise.all([source,source2].map((path,i)=>localizeFootprints({schematicPath:path,projectDir:project,assignments:[{references:['U1'],manufacturer_id:'7189',mpn:`Demo${i}`}]},root,options,ctx.fs,undefined,new AbortController().signal,fetcher)));
 assert.equal((await readFile(join(project,'fp-lib-table'),'utf8')).match(/\(lib /g)?.length,2);
}));

test('exact online footprint download is cached and never replaces the module symbol',async()=>fixture(async({ctx,root,source,project})=>{
 let requests=0;const fetcher=(async(url:any)=>{requests++;return String(url).endsWith('.kicad_mod')?new Response(footprint):Response.json({code:200000,result:{mpn:'Demo',cadUrlList:[{type:'footprint',fileUrl:'https://example.test/Demo.kicad_mod'}]}})}) as typeof fetch;
 const input={schematicPath:source,projectDir:project,assignments:[{references:['U1'],manufacturer_id:'7189',mpn:'Demo'}]};
 await localizeFootprints(input,root,options,ctx.fs,undefined,new AbortController().signal,fetcher);assert.equal(requests,2);
 await localizeFootprints(input,root,options,ctx.fs,undefined,new AbortController().signal,fetcher);assert.equal(requests,2);
 assert.equal((await readdir(project)).some(n=>n.endsWith('.kicad_sym')),false);
}));

test('pin mismatch writes no libraries; extra numbered pads require explicit explanation',async()=>fixture(async({ctx,root,source,project,local})=>{
 await assert.rejects(localizeFootprints({schematicPath:source,projectDir:project,targetPath:join(root,'..','outside.kicad_sch'),assignments:[{references:['U1'],footprintPath:local}]},root,options,ctx.fs,undefined,new AbortController().signal),/workspace/);
 assert.deepEqual(await readdir(project),[]);
 await writeFile(local,footprint.replace('(pad "1"','(pad "2"'));
 const input={schematicPath:source,projectDir:project,assignments:[{references:['U1'],footprintPath:local}]};
 await assert.rejects(localizeFootprints(input,root,options,ctx.fs,undefined,new AbortController().signal),/PIN_PAD_MISMATCH/);
 assert.deepEqual(await readdir(project),[]);
 await writeFile(local,footprint.replace(/\)$/, '(pad "2" np_thru_hole circle (at 2 2) (size 1 1) (drill 1) (layers "*.Cu" "*.Mask")))'));
 await assert.rejects(localizeFootprints({...input,assignments:[{...input.assignments[0]!,allowedExtraPads:['2']}]},root,options,ctx.fs,undefined,new AbortController().signal),/explanation/);
 assert.deepEqual(await readdir(project),[]);
}));


test('a path reused for new local bytes invalidates the mapping and rechecks pad numbers before writes', async () =>
  fixture(async ({ ctx, root, source, project, local }) => {
    const signal = new AbortController().signal
    const run = () => localizeFootprints({ schematicPath: source, projectDir: project,
      assignments: [{ references: ['U1'], footprintPath: local }] }, root, options, ctx.fs, undefined, signal)
    const check = () => inspectModuleFootprints(source, project, root, ctx.fs, signal, true)
    const initial = await run()
    const manifest = await readFile(initial.mappingPath, 'utf8')
    const [record] = JSON.parse(manifest).records
    assert.match(record.sourceSha256, /^[a-f0-9]{64}$/)
    const original = await readFile(record.footprintPath, 'utf8')
    const table = await readFile(join(project, 'fp-lib-table'), 'utf8')
    await writeFile(local, footprint.replace('(pad "1"', '(pad "2"'))
    const stale = await check()
    assert.equal(stale.status, 'unresolved')
    assert.equal(stale.stage, 'stale')
    await assert.rejects(run(), /PIN_PAD_MISMATCH.*missing .*1.*extra .*2/)
    assert.equal(await readFile(initial.mappingPath, 'utf8'), manifest)
    assert.equal(await readFile(join(project, 'fp-lib-table'), 'utf8'), table)
    assert.equal(await readFile(record.footprintPath, 'utf8'), original)

    // Same pin set, changed geometry: use a new content-addressed library and retain the old one.
    await writeFile(local, footprint.replace('(size 1 1)', '(size 2 1)'))
    const changed = await run()
    assert.notEqual(initial.mappings.U1, changed.mappings.U1)
    assert.equal((await check()).status, 'ready')
    assert.equal(await readFile(record.footprintPath, 'utf8'), original)
    assert.equal(await readFile(source, 'utf8'), schematic)
    await unlink(local)
    assert.equal((await check()).status, 'unresolved')
    await assert.rejects(run(), /Input must be a file/)
  }))

test('legacy records check both the selected source and the saved copy', async () =>
  fixture(async ({ ctx, root, source, project, local }) => {
    const signal = new AbortController().signal
    const input = { schematicPath: source, projectDir: project, assignments: [{ references: ['U1'], footprintPath: local }] }
    const run = () => localizeFootprints(input, root, options, ctx.fs, undefined, signal)
    const check = () => inspectModuleFootprints(source, project, root, ctx.fs, signal, true)
    const initial = await run()
    const manifest = JSON.parse(await readFile(initial.mappingPath, 'utf8'))
    const record = manifest.records[0]
    delete manifest.sourceByRef
    delete record.sourceSha256
    await writeFile(initial.mappingPath, JSON.stringify(manifest))
    assert.equal((await check()).status, 'ready')
    await writeFile(local, footprint.replace('(size 1 1)', '(size 2 1)'))
    assert.equal((await check()).status, 'unresolved')
    await writeFile(local, footprint)
    await writeFile(record.footprintPath, 'user edit')
    assert.equal((await check()).status, 'unresolved')
    await assert.rejects(run(), /different content|changed/)
    assert.equal(await readFile(record.footprintPath, 'utf8'), 'user edit')
  }))

test('only a separate output is allowed, including relative paths, directory aliases and hard links', async () =>
  fixture(async ({ ctx, root, source, project, local }) => {
    const run = (targetPath: string) => localizeFootprints({ schematicPath: source, projectDir: project, targetPath,
      assignments: [{ references: ['U1'], footprintPath: local }] }, root, options, ctx.fs, undefined, new AbortController().signal)
    const dir = join(root, 'inputs')
    await mkdir(dir)
    const alias = join(root, 'alias')
    await symlink(dir, alias, process.platform === 'win32' ? 'junction' : 'dir')
    const nested = join(dir, 'source.kicad_sch')
    await writeFile(nested, schematic)
    for (const target of [source, 'source.kicad_sch', 'project/../source.kicad_sch']) {
      await assert.rejects(run(target), /separate copy/)
    }
    await assert.rejects(localizeFootprints({ schematicPath: nested, projectDir: project,
      targetPath: join(alias, 'source.kicad_sch'), assignments: [{ references: ['U1'], footprintPath: local }] },
      root, options, ctx.fs, undefined, new AbortController().signal), /separate copy/)
    const hardlink = join(root, 'hardlink.kicad_sch')
    await link(source, hardlink)
    await assert.rejects(run(hardlink), /different content|separate copy/)
    assert.deepEqual(await readdir(project), [])
    assert.equal(await readFile(source, 'utf8'), schematic)
    assert.equal(await readFile(nested, 'utf8'), schematic)

    const copy = join(project, 'copy.kicad_sch')
    await run(copy)
    const before = await stat(copy, { bigint: true })
    const result = await run(copy)
    assert.equal(result.sourceUpdated, false)
    assert.equal((await stat(copy, { bigint: true })).mtimeNs, before.mtimeNs)
    await writeFile(copy, 'edited copy')
    await assert.rejects(run(copy), /different content/)
    assert.equal(await readFile(copy, 'utf8'), 'edited copy')
  }))

test('a partial import cannot silently apply a changed file for an unselected reference', async () =>
  fixture(async ({ ctx, root, source, project, local }) => {
    const second = '(symbol (lib_id "Old:Demo") (property "Reference" "U2") (property "Footprint" "old:Y"))'
    await writeFile(source, schematic.replace('(wire', second + ' (wire'))
    const run = (references: string[]) => localizeFootprints({ schematicPath: source, projectDir: project,
      assignments: [{ references, footprintPath: local }] }, root, options, ctx.fs, undefined, new AbortController().signal)
    const initial = await run(['U1', 'U2'])
    await writeFile(local, footprint.replace('(size 1 1)', '(size 2 1)'))
    await assert.rejects(run(['U1']), /Revalidate all assignments/)
    const updated = await run(['U1', 'U2'])
    assert.notEqual(updated.mappings.U1, initial.mappings.U1)
    assert.equal(updated.mappings.U1, updated.mappings.U2)
  }))

test('identical models from independent files can be updated one reference at a time', async () =>
  fixture(async ({ ctx, root, source, project, local }) => {
    const other = join(root, 'other.kicad_mod')
    const second = '(symbol (lib_id "Old:Demo") (property "Reference" "U2") (property "Footprint" "old:Y"))'
    await writeFile(source, schematic.replace('(wire', second + ' (wire'))
    await writeFile(other, footprint)
    const first = { references: ['U1'], footprintPath: local }
    const run = (assignments: typeof first[]) => localizeFootprints({ schematicPath: source, projectDir: project,
      assignments }, root, options, ctx.fs, undefined, new AbortController().signal)
    const initial = await run([first, { references: ['U2'], footprintPath: other }])
    assert.equal(initial.mappings.U1, initial.mappings.U2)
    await writeFile(local, footprint.replace('(size 1 1)', '(size 2 1)'))
    const updated = await run([first])
    assert.notEqual(updated.mappings.U1, initial.mappings.U1)
    assert.equal(updated.mappings.U2, initial.mappings.U2)
    assert.equal((await inspectModuleFootprints(source, project, root, ctx.fs, new AbortController().signal, true)).status, 'ready')
  }))

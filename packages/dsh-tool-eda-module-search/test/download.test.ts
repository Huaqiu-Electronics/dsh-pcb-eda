import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {Context} from '@deepseek-ai/cordis'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import {apply} from '../src/index.ts'
import {downloadIntoWorkspace} from '../src/download-core/save.ts'
import {zipSync,strToU8} from 'fflate'

process.env.DSH_ENABLE_EDA_SEARCH = '1'

const footprint=`(footprint "Demo_Package" (version 20240108) (layer "F.Cu")
 (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask")))`;

async function fixture(fn:(x:{ctx:Context;root:string})=>Promise<void>){
 const root=await mkdtemp(join(tmpdir(),'module-download-')),ctx=new Context()
 try {
  await ctx.plugin(LocalFileSystem,{cwd:root})
  await fn({ctx,root})
 } finally {
  await ctx.fiber.dispose()
  await rm(root,{recursive:true,force:true})
 }
}

test('module ZIP retains bounded footprint assets and rejects traversal paths before saving',async()=>fixture(async({ctx,root})=>{
 const config={apiBaseUrl:'https://www.eda.cn',requestTimeoutMs:1000,maxDetailBytes:10000,maxZipBytes:100000,maxSchematicBytes:10000,maxProjectBytes:10000,maxArchiveEntries:20};
 const make=(entry:string)=>{const zip=zipSync({'demo.kicad_sch':strToU8('(kicad_sch (version 20250114))'),[entry]:strToU8(footprint)});return (async(url:any)=>String(url).includes('/detail')?Response.json({result:{id:'demo',name:'demo',file_zip:'/demo.zip'}}):new Response(zip)) as typeof fetch};
 const out=join(root,'downloads');await mkdir(out);
 const first=await downloadIntoWorkspace('demo',out,root,config,ctx.fs,undefined,new AbortController().signal,make('parts.pretty/Demo.kicad_mod'));
 assert.equal(first.footprints.length,1);assert.equal(await readFile(first.footprints[0]!.footprintPath,'utf8'),footprint);
 await assert.rejects(downloadIntoWorkspace('demo',out,root,config,ctx.fs,undefined,new AbortController().signal,make('../escape.kicad_mod')),/Unsafe/);
}));

test('desktop downloads stay in the workspace and Edge still requires a matching project', async t => fixture(async ({ctx,root}) => {
  const zip = zipSync({ 'demo.kicad_sch': strToU8('(kicad_sch (version 20250114))') })
  t.mock.method(globalThis, 'fetch', async (url: URL) => String(url).includes('/detail')
    ? Response.json({ result: { id: 'demo', name: 'demo', file_zip: '/demo.zip' } }) : new Response(zip))
  const tools = new Map<string, any>()
  let host: unknown
  apply({
    fs: ctx.fs, sandboxPolicy: { resolve: () => undefined }, get: () => host,
    tools: { register(tool: any) { tools.set(tool.name, tool); return () => tools.delete(tool.name) } },
    skills: { registerProvider: () => () => {} }, effect: (fn: () => unknown) => fn(),
  } as never)
  const exec = { agent: { session: { header: { cwd: root } } }, signal: new AbortController().signal }
  const download = (targetDir: string) => tools.get('download_eda_module_schematic').execute({ moduleId: 'demo', targetDir }, exec)
  await assert.rejects(download('..'), /inside the agent workspace/)
  const result = await download('.')
  assert.equal(result.schematicPath, join(root, 'HQ_EDA_demo.kicad_sch'))
  assert.equal(await readFile(result.schematicPath, 'utf8'), '(kicad_sch (version 20250114))')
  host = { context: { getTargetHost: () => 'kicad' }, project: { getCurrent: () => ({ projectId: tmpdir() }) } }
  await assert.rejects(download('.'), /not the active KiCad project/)
}))

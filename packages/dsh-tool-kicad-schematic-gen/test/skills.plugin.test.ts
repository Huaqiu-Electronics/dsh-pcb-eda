import assert from 'node:assert/strict'
import {test} from 'node:test'
import {access,readFile,readdir} from 'node:fs/promises'
import {isAbsolute,join} from 'node:path'
import {apply,skillResourcePaths} from '../src/skills.ts'
test('migrated skill resolves resources and instructs the split component flow',async()=>{
 let provider:any
 apply({effect:(fn:()=>unknown)=>fn(),skills:{registerProvider:(fn:()=>unknown)=>{provider=fn();return()=>{}}}} as never)
 const [candidate]=await provider.list()
 assert.equal(candidate.name,'kicad-schematic-design')
 assert.ok(candidate.resourceBase.path.includes('skills'))
 await access(candidate.locator)
 const skill=await provider.get(candidate,{signal:new AbortController().signal})
 assert.match(skill.content,/hardware-workspace/)
 const refs=join(candidate.resourceBase.path,'references')
 const workspaceRules=/\.inputs\/|\.candidate\/|libraries\/|docs\/|previews\/|revN|\bGit\b/
 assert.doesNotMatch(skill.content,workspaceRules)
 for(const file of await readdir(refs)){
  if(file.endsWith('.md'))assert.doesNotMatch(await readFile(join(refs,file),'utf8'),workspaceRules,file)
 }
 assert.match(skill.content,/search_hqsch_parts/)
 assert.match(skill.content,/@huaqiu\/dsh-tool-kicad-schematic-gen/)
 assert.match(skill.content,/@huaqiu\/dsh-tool-part-search/)
 assert.match(skill.content,/manufacturer\.id/)
 assert.match(skill.content,/import_kicad_component/)
 assert.match(skill.content,/footprint: imported\.footprintId/)
 assert.ok(!skill.content.includes('@local/dsh-tool-part-search'))
 await access(new URL('../skills/kicad-schematic-design/references/component-pcb.md',import.meta.url))
 assert.ok(!skill.content.includes('search_kicad_components'))
 assert.match(skill.content,/已有 `get_eda_host_info` 返回值时复用/)
 assert.match(skill.content,/正常生成、读取和渲染原理图不依赖 PCB IPC/)
 assert.match(skill.content,/kicadCliPath/)
 const paths=skillResourcePaths()
 assert.equal(paths.skillDir,candidate.resourceBase.path)
 assert.equal(paths.geometryPath,join(paths.skillDir,'assets','drawing-patterns','geometry.mjs'))
 for(const path of Object.values(paths)){
  assert.ok(isAbsolute(path))
  await access(path)
 }
 // The path object shown to the model must be exactly the verified resources.
 assert.ok(skill.content.includes(JSON.stringify(paths,null,2)))
})

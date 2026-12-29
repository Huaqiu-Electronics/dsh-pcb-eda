import assert from 'node:assert/strict'
import {test} from 'node:test'
import {apply,Config,name} from '../src/index.ts'
test('component tools expose canonical part-search identities and optional import directories',()=>{
 process.env.DSH_ENABLE_EDA_SEARCH = '1'
 const tools:any[]=[]
 const ctx={inject:(_deps:string[],fn:(scope:unknown)=>void)=>fn(ctx),skills:{registerProvider:()=>()=>{}},effect:(fn:()=>unknown)=>fn(),tools:{register:(tool:unknown)=>{tools.push(tool);return()=>{}}}}
 apply(ctx as never,Config({
  requestTimeoutMs:15000,maxModelBytes:1000000,
  structuredApiBaseUrl:'https://task.eda.cn/prod-api/outside/datasheet/v1/components/',
  datasheetRequestTimeoutMs:30000,maxPdfBytes:12000000,maxPdfPages:12,
  maxTextChars:12000,maxImages:5,allowedPdfHosts:['file.elecfans.com','file1.elecfans.com'],
 }))
 assert.equal(name,'@huaqiu/dsh-tool-part-search')
 assert.deepEqual(tools.splice(0,3).map(t=>t.name),['search_hqsch_parts','get_hqsch_part','get_hqsch_supply_chain'])
 assert.deepEqual(tools.map(t=>t.name),['get_kicad_component_models','get_kicad_datasheet','import_kicad_component'])
 assert.ok(tools.every(t=>!t.description.includes('search_kicad_components')))
 for (const tool of tools) {
  const importing=tool.name.startsWith('import_')
  assert.deepEqual(Object.keys(tool.parameters.properties),importing
   ? ['huaqiu_pn','items','mode','projectDir'] : tool.name==='get_kicad_component_models'?['huaqiu_pn','full'] : ['manufacturer_id','mpn','items','full','query'],tool.name)
  if (importing) assert.deepEqual(tool.parameters.properties.mode.enum,['component','symbol'])
  else assert.equal(tool.parameters.properties.full.type,'boolean')
  if (tool.name === 'get_kicad_component_models') assert.deepEqual(tool.parameters.required, ['huaqiu_pn'])
  else {
    assert.equal(tool.parameters.required, undefined)
    assert.deepEqual(tool.parameters.properties.items.items.required, importing ? ['huaqiu_pn'] : ['manufacturer_id','mpn'])
  }
  assert.equal(tool.parameters.additionalProperties,false,tool.name)
  assert.equal(tool.parameters.anyOf,undefined,tool.name)
 }
})

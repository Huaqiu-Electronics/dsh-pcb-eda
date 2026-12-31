// @vitest-environment jsdom
import { act,cleanup,fireEvent,render,screen,waitFor,within } from '@testing-library/react'
import { afterEach,expect,it,vi } from 'vitest'
import { Manufacture } from '../src/Manufacture'
import { FabricationFiles } from '../src/FabricationFiles'
import { BOM_ENDPOINT } from '../src/bom/client'
import type { BomPayload } from '../src/bom/payload'
import { rebuildGroups } from '../src/bom/grouping'
import { applyOperations, regroup } from '../src/bom/operations'
import type { BomComponent, BomDocument, CandidateRecord } from '../src/bom/model'
import type { WorkspaceModels } from '../src/Mechanical'
import { emptyDocument } from '../src/bom/model'

const openOrderPage = vi.hoisted(() => vi.fn())
vi.mock('../../dsh-hardware-ui/src/client/order-page', () => ({ openOrderPage }))

afterEach(()=>{cleanup();localStorage.clear();openOrderPage.mockReset();vi.unstubAllGlobals();document.documentElement.lang='zh-CN'})

const NOW='2026-12-01T00:00:00Z'
const component=(id:string,designator:string,value:string,footprint:string,extra:Partial<BomComponent['attributes']>={}):BomComponent=>({
  componentId:id,
  attributes:{designator,value,footprint,description:'',properties:{},dnp:false,qtyPerAssembly:1,...extra},
  source:'design',
  firstSeenAt:NOW,
})
let itemSeq=0
/** The same settling the store does: groups must map to items the document holds. */
const payloadOf=(input:BomDocument):BomPayload=>{
  const document=regroup(input,{now:NOW,actor:'user',createId:()=>`p_test_${String(++itemSeq)}`})
  return {
    projectPath:document.projectPath,
    projectId:document.projectId,
    groups:rebuildGroups(document.components,document.procurementItems,{
      assemblyQty:document.assemblyQty,now:NOW,createItemId:()=>`p_test_${String(++itemSeq)}`,
    }).groups,
    synced:true,
    document,
  }
}

/**
 * A stand-in host that runs the real operation code.
 *
 * Mocking canned answers instead would let the panel and the store disagree about
 * what a revision check or a grouping rebuild does, which is exactly what these
 * tests exist to catch.
 */
function fakeHost(initial:BomDocument, gate?:{search?:()=>Promise<void>;hasToken?:boolean;orderError?:string}){
  let document=initial
  let minted=0
  const candidates:CandidateRecord[]=[{
    mpn:'CR10K',manufacturer:'M',manufacturerId:'1',
    offers:[{stock:150,moq:1,priceBreaks:[{breakMin:1,prices:{rmb:0.25}}]}],
  }]
  // What the vendor really answers with: `null` for every absent field, numbers as
  // strings, and the odd row with no MPN at all.
  const catalogue=[{
    mpn:'CR10K',manufacturer:null,manufacturerId:null,package:null,huaqiuPn:null,description:null,
    offers:[{vendor:null,sku:null,stock:'150',moq:null,priceBreaks:[{breakMin:1,breakMax:null,prices:{rmb:'0.25',cny:null}}]}],
  },{mpn:null,manufacturer:'M',offers:null}]
  const api=vi.fn(async(url:string,init?:RequestInit)=>{
    if(url!==BOM_ENDPOINT){
      if(url==='/api/v1/hardware/order') return Response.json({
        configured:true,baseUrl:'https://www.eda.cn',hasToken:gate?.hasToken!==false,provider:'huaqiu',
      })
      if(url==='/api/v1/hardware/order/pcb'){
        if(gate?.orderError!==undefined) return Response.json({ok:false,error:{message:gate.orderError}},{status:500})
        return Response.json({
          ok:true,kind:'pcb',orderUrl:'https://order.example/pcb/1',responseUrl:'https://order.example/pcb/1',
          launched:false,status:'ready',message:'Placed',endpoint:'/openapi/api/order',
          archive:{zipName:'main.zip',zipBytes:12,files:[]},
        })
      }
      if(url==='/api/v1/hardware/order/open') return Response.json({ok:true,launched:true,command:'open'})
      const {operation}=JSON.parse(String(init?.body)) as {operation?:string}
      if(operation==='facts') return Response.json({facts:{layers:2,widthMm:100.7,heightMm:80.2,thicknessMm:1.6,outerOz:1}})
      if(operation==='positions') return Response.json({text:'Ref,Val,Package,PosX,PosY,Rot,Side\nR1,10k,0603,1,2,0,T\n'})
      if(operation==='parts') return Response.json({candidates:catalogue})
      return Response.json(operation==='pcb'?{total:80}:{total:105})
    }
    const body=JSON.parse(String(init?.body)) as {operation:string;baseRevision?:number;operations?:unknown;procurementItemId?:string}
    const context={now:NOW,actor:'user' as const,createId:()=>`c${String(++minted)}`}
    // Every answer settles the items the groups need, exactly as the store does.
    const reply=()=>{const answer=payloadOf(document);document=answer.document;return Response.json(answer)}
    switch(body.operation){
      case 'sync':
      case 'read':
        return reply()
      case 'apply': {
        if(body.baseRevision!==undefined && body.baseRevision!==document.revision){
          return Response.json({error:'stale',code:'conflict',revision:document.revision,document,groups:payloadOf(document).groups},{status:409})
        }
        document=applyOperations(document,body.operations as never,context)
        return reply()
      }
      case 'search': {
        if(gate?.search!==undefined) await gate.search()
        document=applyOperations(document,[{kind:'setCandidates',procurementItemId:body.procurementItemId as string,candidates}],context)
        const answer=payloadOf(document);document=answer.document
        return Response.json({candidates,payload:answer})
      }
      case 'prepare-order':
        // No purchase selection is not a blocker: the vendor portal matches or
        // skips those lines, which is the whole point of the panel not refusing.
        return Response.json({snapshot:{snapshotId:'s_1',projectId:'p',documentRevision:document.revision,assemblyQty:document.assemblyQty,createdAt:NOW,rows:0,positions:[],bomCsv:'x'}})
      case 'submit-order':
        return Response.json({orderUrl:'https://order.example/smt/1',status:'ready',message:'Prepared',snapshotId:'s_1'})
      default:
        return Response.json({error:`unknown ${body.operation}`},{status:400})
    }
  })
  vi.stubGlobal('fetch',api)
  // An agent (or another window) editing the same document: the panel's revision is
  // now stale without it knowing.
  return {api,current:()=>document,touch:()=>{document={...document,revision:document.revision+1}}}
}

function documentWith(components:BomComponent[],assemblyQty=5):BomDocument{
  const base=emptyDocument('p_test','/lab/main.kicad_pro',NOW)
  return {...base,assemblyQty,components,revision:3,designUpdatedAt:NOW}
}

const props={path:'/lab/main.kicad_sch',board:'/lab/main.kicad_pcb',cwd:'/lab',session:'s',reference:'',select:vi.fn()}

it('tags DNP references and includes them in search and batch matching', async () => {
  const host = fakeHost(documentWith([
    component('c1', 'R1', '10k', 'R_0603'),
    component('c2', 'R2', '10k', 'R_0603', {dnp:true}),
  ]))
  render(<Manufacture {...props} tab="BOM"/>)
  const tagged = (await screen.findByText('R2')).closest('tr')!
  expect(within(tagged).getByText('DNP')).toBeTruthy()
  expect(within(screen.getByText('R1').closest('tr')!).queryByText('DNP')).toBeNull()
  expect(screen.queryByRole('button', {name:/不装配/})).toBeNull()
  const search = within(tagged).getByRole('button', {name:'搜索匹配物料 R2'})
  expect(search.hasAttribute('disabled')).toBe(false)
  fireEvent.click(search)
  const dialog = await screen.findByRole('dialog', {name:'搜索匹配物料 · R2'})
  fireEvent.click(within(dialog).getByRole('button', {name:'关闭'}))
  fireEvent.click(screen.getByRole('button', {name:/匹配 BOM 物料/}))
  await screen.findByRole('button', {name:'确认采购型号 R2'})
  await screen.findByRole('button', {name:'确认采购型号 R1'})
  expect(host.api.mock.calls.filter(([,init])=>String(init?.body).includes('"search"'))).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', {name:'确认采购型号 R2'}))
  await screen.findByRole('button',{name:'确认采购型号 R1'})
  expect(screen.queryByLabelText('本批次报价')).toBeNull()
})

it('renders local TSV placements in columns and keeps legacy plain-text coordinates readable',async()=>{
  render(<FabricationFiles tab="坐标文件" board="" />)
  const input=screen.getByLabelText('打开坐标文件')
  const localFile=(name:string,text:string)=>Object.assign(new File([text],name),{text:async()=>text})
  fireEvent.change(input,{target:{files:[localFile('parts.tsv','Ref\tVal\tPosX\r\nJ1\t"Connector\t4P"\t7.500\r\n')]}})
  const table=within(await screen.findByRole('table',{name:'坐标文件表格'}))
  expect(table.getAllByRole('cell').map(cell=>cell.textContent)).toEqual(['J1','Connector\t4P','7.500'])

  const plain='# Ref Val PosX\nJ1 Connector 7.500'
  fireEvent.change(input,{target:{files:[localFile('legacy.pos',plain)]}})
  await waitFor(()=>expect(screen.getByLabelText('坐标文件预览').querySelector('pre')?.textContent).toBe(plain))
  expect(screen.queryByRole('table',{name:'坐标文件表格'})).toBeNull()
})

it('shows the stored revision and reports that design parts are edited in the schematic',async()=>{
  fakeHost(documentWith([component('c1','R1','10k','R_0603')]))
  render(<Manufacture {...props} tab="BOM"/>)
  await screen.findByText('10k')
  expect(screen.getByText(/版本 3/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'编辑需求物料 R1'}))
  const material=within(await screen.findByRole('dialog',{name:'编辑需求物料'}))
  fireEvent.click(material.getByRole('button',{name:'应用'}))
  expect(await screen.findByText('设计物料请在原理图中修改。')).toBeTruthy()
})

it('applies a manual part and an assembly quantity as operations, and shows no change queue',async()=>{
  const initial=documentWith([component('c1','R1','10k','R_0603')])
  initial.unresolved=[{
    extractedKey:'rename:R7',designator:'R7',value:'10k',footprint:'R_0603',reason:'ambiguous',
    candidateComponentIds:['c1'],createdComponentId:'c9',
    detail:'2 persisted components have the same value and footprint.',detectedAt:NOW,
  }]
  fakeHost(initial)
  const app=render(<Manufacture {...props} tab="BOM"/>)
  await screen.findByText('10k')
  // An unattributable change is kept as a new part by the store; the panel has no
  // list to work through and never asks the user to resolve one.
  expect(screen.queryByText('待处理的组件变更')).toBeNull()
  expect(screen.queryByText('2 persisted components have the same value and footprint.')).toBeNull()
  expect(screen.queryByRole('button',{name:/合并到/})).toBeNull()
  expect(screen.queryByRole('button',{name:'保留为新元件'})).toBeNull()

  app.rerender(<Manufacture {...props} tab="order"/>)
  fireEvent.change(screen.getByRole('spinbutton',{name:/生产套数/}),{target:{value:'7'}})
  await waitFor(()=>expect(screen.getByRole('spinbutton')).toHaveProperty('value','7'))
  app.rerender(<Manufacture {...props} tab="BOM"/>)

  fireEvent.click(screen.getByRole('button',{name:'新增器件'}))
  const form=within(screen.getByRole('form',{name:'新增器件'}))
  fireEvent.change(form.getByLabelText('型号'),{target:{value:'固定夹'}})
  fireEvent.change(form.getByLabelText('原厂型号'),{target:{value:'CLIP2'}})
  fireEvent.change(form.getByLabelText('每套用量'),{target:{value:'2'}})
  fireEvent.change(form.getByLabelText('位号'),{target:{value:'BOM-1'}})
  fireEvent.click(form.getByRole('button',{name:'加入 BOM'}))
  await screen.findByText('BOM-1')
  const row=screen.getByText('BOM-1').closest('tr')!
  expect(within(row).getAllByRole('cell')[3]?.textContent).toBe('每套2套数7总量14')
})

it('names the row a price sweep is matching and counts its place in the queue',async()=>{
  const gates:(()=>void)[]=[]
  fakeHost(documentWith([component('c1','R1','10k','R_0603'),component('c2','U2','ABC2','QFN')]),{
    search:()=>new Promise<void>(resolve=>{gates.push(resolve)}),
  })
  render(<Manufacture {...props} tab="BOM"/>)
  await screen.findByText('10k')
  fireEvent.click(screen.getByRole('button',{name:/匹配 BOM 物料/}))

  // The row in flight is named and counted, and only that row claims to be
  // matching: the queue behind it has not been searched yet.
  await screen.findByText('正在匹配 R1（第 1/2 项）')
  // Matching replaces the revision text in the BOM toolbar with the progress strip,
  // so both stay on one row and the strip returns to the revision once done.
  const progressStrip=document.querySelector('.ew-query-progress')!
  expect(document.querySelector('.ew-bom-page .ew-files')?.contains(progressStrip)).toBe(true)
  expect(progressStrip.previousElementSibling?.textContent).toContain('导出 CSV')
  expect(screen.queryByText(/^版本/)).toBeNull()
  const first=screen.getByText('R1').closest('tr')!
  const second=screen.getByText('U2').closest('tr')!
  expect(first.getAttribute('data-matching')).toBe('true')
  expect(second.getAttribute('data-matching')).toBeNull()
  expect(within(first).getByText('匹配中')).toBeTruthy()
  expect(within(second).getByText('未报价')).toBeTruthy()
  expect(document.querySelector('progress')).toHaveProperty('value',0)

  await act(async()=>{gates.shift()?.()})
  await screen.findByText('正在匹配 U2（第 2/2 项）')
  expect(screen.getByText('U2').closest('tr')?.getAttribute('data-matching')).toBe('true')
  expect(screen.getByText('R1').closest('tr')?.getAttribute('data-matching')).toBeNull()

  // The sweep ends by itself: no leftover row claims to be matching, and the
  // progress strip is gone rather than sitting at its last value.
  await act(async()=>{gates.shift()?.()})
  await waitFor(()=>expect(screen.queryByText(/正在匹配/)).toBeNull())
  expect(screen.getByText(/^版本/)).toBeTruthy()
  expect(document.querySelector('[data-matching]')).toBeNull()
  expect(screen.getByText('R1').closest('tr')?.getAttribute('data-matching')).toBeNull()
})

it('places the PCB order directly at the BOM batch and reports it in-panel',async()=>{
  const host=fakeHost(documentWith([component('c1','R1','10k','R_0603'),component('c2','R2','1k','R_0603')],12))
  render(<Manufacture {...props} tab="order"/>)
  await waitFor(()=>expect(screen.getByRole('spinbutton')).toHaveProperty('disabled',false))
  // The old hand-off to the Quote and order tab is gone.
  expect(screen.queryByRole('button',{name:'报价与下单 ↗'})).toBeNull()
  const button=screen.getByRole('button',{name:'下单 PCB'})
  await waitFor(()=>expect(button.hasAttribute('disabled')).toBe(false))
  fireEvent.click(button)
  // No confirmation dialog: the click itself places the order.
  expect(screen.queryByRole('dialog')).toBeNull()
  await waitFor(()=>expect(openOrderPage).toHaveBeenCalledExactlyOnceWith('https://order.example/pcb/1'))
  const call=host.api.mock.calls.find(([url])=>url==='/api/v1/hardware/order/pcb')
  expect(call).toBeTruthy()
  expect(JSON.parse(String((call![1] as RequestInit).body))).toEqual({
    path:'/lab/main.kicad_pcb',cwd:'/lab',session:'s',quantity:12,
  })
  expect(screen.getByText('PCB 订单已提交')).toBeTruthy()
})

it('places a PCBA order directly from the stored BOM',async()=>{
  const host=fakeHost(documentWith([component('c1','R1','10k','R_0603')],12))
  render(<Manufacture {...props} tab="order"/>)
  await waitFor(()=>expect(screen.getByRole('spinbutton')).toHaveProperty('disabled',false))
  const button=screen.getByRole('button',{name:'下单贴片'})
  await waitFor(()=>expect(button.hasAttribute('disabled')).toBe(false))
  fireEvent.click(button)
  expect(screen.queryByRole('dialog')).toBeNull()
  await waitFor(()=>expect(openOrderPage).toHaveBeenCalledExactlyOnceWith('https://order.example/smt/1'))
  const prepare=host.api.mock.calls.find(([,init])=>String((init as RequestInit|undefined)?.body).includes('"prepare-order"'))
  expect(prepare).toBeTruthy()
  expect(JSON.parse(String((prepare![1] as RequestInit).body))).toMatchObject({
    operation:'prepare-order',board:'/lab/main.kicad_pcb',cwd:'/lab',session:'s',assemblyQty:12,
  })
  expect(host.api.mock.calls.some(([,init])=>String((init as RequestInit|undefined)?.body).includes('"submit-order"'))).toBe(true)
  expect(screen.getByText('PCBA（SMT）订单已提交')).toBeTruthy()
})

it('keeps duplicated file and BOM-source copy out of the PCB and PCBA cells',async()=>{
  fakeHost(documentWith([component('c1','R1','10k','R_0603')],12))
  render(<Manufacture {...props} tab="order"/>)
  await waitFor(()=>expect(screen.getByRole('spinbutton')).toHaveProperty('disabled',false))
  // The board filename is not repeated under the Bare PCB quote…
  expect(screen.getByText(/main.kicad_pcb/)).toBeTruthy()
  // …nor is the BOM-provenance sentence repeated under the PCBA quote.
  expect(screen.queryByText(/从工程工作台 BOM 下单|Orders from the engineering workbench BOM/)).toBeNull()
  expect(screen.getByText('PCB 裸板')).toBeTruthy()
  expect(screen.getByText('SMT 贴装')).toBeTruthy()
  // The hover cue and the BOM hint that belong to their cells stay.
  expect(screen.getByText('悬停查看 PCB 参数')).toBeTruthy()

})

it('allows direct ordering before BOM loading finishes and lists PCB facts on hover',async()=>{
  fakeHost(documentWith([component('c1','R1','10k','R_0603')],12))
  render(<Manufacture {...props} tab="order"/>)
  expect(screen.getByRole('button',{name:'下单 PCB'}).hasAttribute('disabled')).toBe(false)
  expect(screen.getByRole('button',{name:'下单贴片'}).hasAttribute('disabled')).toBe(false)
  await waitFor(()=>expect(screen.getByRole('spinbutton')).toHaveProperty('disabled',false))
  expect(screen.getByRole('button',{name:'下单 PCB'}).hasAttribute('disabled')).toBe(false)
  expect(screen.getByRole('button',{name:'下单贴片'}).hasAttribute('disabled')).toBe(false)

  // The Bare PCB cell lists the board's price-sensitive parameters in its hover card.
  const facts=await screen.findByRole('tooltip')
  expect(within(facts).getByText('价格敏感参数')).toBeTruthy()
  for(const label of ['层数','外形尺寸','板厚','最小线宽','最小钻孔','外层铜厚']) expect(within(facts).getByText(label)).toBeTruthy()
  expect(within(facts).getByText('2 层')).toBeTruthy()
  expect(within(facts).getByText('100.7 × 80.2 mm')).toBeTruthy()
  expect(within(facts).getByText('1.60 mm')).toBeTruthy()
  expect(within(facts).getAllByText('默认')).toHaveLength(2)
  expect(within(facts).getByText('1 oz')).toBeTruthy()
})

it('shows a failed direct order inline, without a dialog',async()=>{
  fakeHost(documentWith([component('c1','R1','10k','R_0603')]),{orderError:'下单服务不可用'})
  render(<Manufacture {...props} tab="order"/>)
  await waitFor(()=>expect(screen.getByRole('spinbutton')).toHaveProperty('disabled',false))
  const button=screen.getByRole('button',{name:'下单 PCB'})
  await waitFor(()=>expect(button.hasAttribute('disabled')).toBe(false))
  fireEvent.click(button)
  expect((await screen.findByRole('alert')).textContent).toBe('下单服务不可用')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(openOrderPage).not.toHaveBeenCalled()
  expect(button.hasAttribute('disabled')).toBe(false)
})

it('applies the part picked in the search dialog, then asks for one confirmation',async()=>{
  const host=fakeHost(documentWith([component('c1','R1','10k','R_0603')]))
  render(<Manufacture {...props} tab="BOM"/>)
  await screen.findByText('10k')
  fireEvent.click(screen.getByRole('button',{name:'搜索匹配物料 R1'}))
  const dialog=within(await screen.findByRole('dialog',{name:'搜索匹配物料 · R1'}))
  fireEvent.change(dialog.getByLabelText('搜索型号或华秋料号'),{target:{value:'CR10K'}})
  fireEvent.click(dialog.getByRole('button',{name:'搜索'}))
  fireEvent.click(await dialog.findByRole('button',{name:'设为候选 CR10K'}))

  const cells=()=>within(screen.getByText('10k').closest('tr')!).getAllByRole('cell')
  // The pick has to land on the matched-part cell …
  await waitFor(()=>expect(cells()[2]?.textContent).toContain('CR10K'))
  // … as a document-shaped record: the empty fields the catalogue sent as `null`
  // are gone, the numbers it sent as strings are numbers, and the row with no MPN
  // was dropped rather than failing the whole shortlist.
  expect(host.current().procurementItems[0]?.candidates).toEqual([{
    mpn:'CR10K',manufacturer:'',manufacturerId:'',
    offers:[{stock:150,priceBreaks:[{breakMin:1,prices:{rmb:0.25}}]}],
  }])
  // … and stay a pending decision until it is confirmed, exactly as before.
  expect(cells()[5]?.textContent).toContain('待确认')
  fireEvent.click(screen.getByRole('button',{name:'确认采购型号 R1'}))
  await waitFor(()=>expect(cells()[5]?.textContent).toContain('已报价'))
})

it('replays a pick that arrives on a stale revision instead of losing it',async()=>{
  const host=fakeHost(documentWith([component('c1','R1','10k','R_0603')]))
  render(<Manufacture {...props} tab="BOM"/>)
  await screen.findByText('10k')
  host.touch()

  fireEvent.click(screen.getByRole('button',{name:'搜索匹配物料 R1'}))
  const dialog=within(await screen.findByRole('dialog',{name:'搜索匹配物料 · R1'}))
  fireEvent.change(dialog.getByLabelText('搜索型号或华秋料号'),{target:{value:'CR10K'}})
  fireEvent.click(dialog.getByRole('button',{name:'搜索'}))
  fireEvent.click(await dialog.findByRole('button',{name:'设为候选 CR10K'}))

  const cells=()=>within(screen.getByText('10k').closest('tr')!).getAllByRole('cell')
  await waitFor(()=>expect(cells()[2]?.textContent).toContain('CR10K'))
  expect(host.current().procurementItems[0]?.purchase?.mpn).toBe('CR10K')
})


function workspaceFiles(entries: Record<string, Array<{name:string;type:'file'|'directory'}>>, calls: string[] = []): WorkspaceModels {
  return {
    readBytes: vi.fn(),
    list: async (_session, path) => {
      calls.push(path)
      return {ok: true as const, value: {truncated: false, entries: entries[path] ?? []}}
    },
  }
}

it('shows how many mechanical parts were detected in the Fab hub link strip', async () => {
  fakeHost(documentWith([]))
  const calls: string[] = []
  const files = workspaceFiles({
    '.': [{name: 'complex_hierarchy', type: 'directory'}, {name: 'node_modules', type: 'directory'}, {name: 'notes.txt', type: 'file'}],
    'complex_hierarchy': [
      {name: 'a.stl', type: 'file'}, {name: 'b.STEP', type: 'file'}, {name: 'c.stp', type: 'file'}, {name: 'd.obj', type: 'file'},
    ],
  }, calls)
  const openMech = vi.fn()
  render(<Manufacture {...props} tab="order" openMech={openMech} files={files} projectName="complex_hierarchy" />)
  expect(await screen.findByText('已检测到 3 个结构件')).toBeTruthy()
  expect(screen.getByText('位于 complex_hierarchy（.stl / .step / .stp）')).toBeTruthy()
  expect(calls).not.toContain('node_modules')
  const link = screen.getByRole('button', {name: '在结构设计标签页下单 3D 打印 / CNC →'})
  fireEvent.click(link)
  expect(openMech).toHaveBeenCalledTimes(1)
})

it('tells the user to create a mechanical part first when none are detected', async () => {
  fakeHost(documentWith([]))
  const openMech = vi.fn()
  render(<Manufacture {...props} tab="order" openMech={openMech} files={workspaceFiles({'.': []})} projectName="complex_hierarchy" />)
  expect(await screen.findByText('未检测到结构件')).toBeTruthy()
  expect(screen.getByText('请先在结构设计标签页创建模型')).toBeTruthy()
  const link = screen.getByRole('button', {name: '前往结构设计创建模型 →'})
  fireEvent.click(link)
  expect(openMech).toHaveBeenCalledTimes(1)
})

it('localizes the detected-part row in English', async () => {
  document.documentElement.lang = 'en-US'
  fakeHost(documentWith([]))
  const files = workspaceFiles({'.': [{name: 'bracket.step', type: 'file'}]})
  render(<Manufacture {...props} tab="order" openMech={vi.fn()} files={files} projectName="complex_hierarchy" />)
  expect(await screen.findByText('1 mechanical part(s) detected')).toBeTruthy()
  expect(screen.getByText('in complex_hierarchy (.stl / .step / .stp)')).toBeTruthy()
  expect(screen.getByRole('button', {name: 'Order 3D printing / CNC in Mech tab →'})).toBeTruthy()
})

it('keeps mechanical files in one shared, capped picker strip and shares the selection across both cards', async () => {
  fakeHost(documentWith([]))
  const files = workspaceFiles({
    '.': [{name: 'mechanical', type: 'directory'}],
    'mechanical': [
      {name: 'a.step', type: 'file'}, {name: 'b.step', type: 'file'}, {name: 'c.step', type: 'file'},
      {name: 'd.step', type: 'file'}, {name: 'e.stl', type: 'file'}, {name: 'f.stl', type: 'file'},
    ],
  })
  const openOrder = vi.fn()
  render(<Manufacture {...props} tab="order" openMech={vi.fn()} openOrder={openOrder} files={files} projectName="video" />)

  expect(await screen.findByText('检测到 6 个文件 (.stl / .step / .stp)')).toBeTruthy()
  // Six files is past the small-project threshold: nothing is preselected.
  expect(screen.getByText('文件较多，请手动勾选')).toBeTruthy()
  expect(screen.getAllByText('未选文件 · 人工报价')).toHaveLength(2)
  expect(screen.getByText('已选 0 / 6')).toBeTruthy()

  const group = screen.getByRole('group', {name: '选择模型文件（可多选）'})
  expect(group.querySelectorAll('.ew-mech-pill')).toHaveLength(3)
  expect(within(group).getByRole('button', {name: '+3 更多'})).toBeTruthy()
  const firstPill = group.querySelector<HTMLButtonElement>('.ew-mech-pill')!
  expect(firstPill.getAttribute('title')).toBe('mechanical/a.step')
  expect(firstPill.querySelector('span')?.textContent).toBe('a.step')

  // Expanding swaps the cap for the fixed-height scroll box with every pill.
  fireEvent.click(within(group).getByRole('button', {name: '展开全部 6 个 ▾'}))
  expect(group.querySelectorAll('.ew-mech-pill')).toHaveLength(6)
  expect(group.querySelector('.ew-mech-picker-pills')?.getAttribute('data-expanded')).toBe('true')
  expect(within(group).queryByRole('button', {name: '+3 更多'})).toBeNull()

  // Picking an .stl enables 3D printing but leaves CNC gated (CNC needs .step/.stp).
  const stlPill = within(group).getByRole('button', {name: 'e.stl'})
  fireEvent.click(stlPill)
  expect(stlPill.getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByText('已选 1 / 6')).toBeTruthy()
  expect(screen.getByText('已选 1 个 · 人工报价')).toBeTruthy()
  expect(screen.getByText('未选文件 · 人工报价')).toBeTruthy()
  expect((screen.getByRole('button', {name: '请在上方勾选文件'}) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', {name: '下单 3D 打印 →'}))
  expect(openOrder).toHaveBeenCalledWith('3d-print', [{path: 'mechanical/e.stl', name: 'e.stl'}], 'SLA')

  // Adding a STEP file shares the selection with CNC as well.
  fireEvent.click(within(group).getByRole('button', {name: 'a.step'}))
  expect(screen.getByText('已选 2 / 6')).toBeTruthy()
  // 3D takes both; CNC lists only the STEP file it can machine.
  expect(screen.getByText('已选 2 个 · 人工报价')).toBeTruthy()
  expect(screen.getByText('已选 1 个 · 人工报价')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', {name: '下单 CNC 加工 →'}))
  expect(openOrder).toHaveBeenLastCalledWith('cnc', [{path: 'mechanical/a.step', name: 'a.step'}], 'AL6061')

  // Clear all reselects nothing; select all selects every file.
  fireEvent.click(within(group).getByRole('button', {name: '清空'}))
  expect(screen.getByText('已选 0 / 6')).toBeTruthy()
  fireEvent.click(within(group).getByRole('button', {name: '全选'}))
  expect(screen.getByText('已选 6 / 6')).toBeTruthy()
})

it.each([4, 5])('starts with no selected files when %i mechanical models overflow the picker', async count => {
  fakeHost(documentWith([]))
  const names = ['a.step', 'b.stp', 'c.stl', 'd-draft.step', 'e-old.stl'].slice(0, count)
  const files = workspaceFiles({
    '.': [{name: 'mechanical', type: 'directory'}],
    'mechanical': names.map(name => ({name, type: 'file'})),
  })
  const openOrder = vi.fn()
  render(<Manufacture {...props} tab="order" openMech={vi.fn()} openOrder={openOrder} files={files} projectName="fan" />)
  expect(await screen.findByText(`已选 0 / ${count}`)).toBeTruthy()
  const group = screen.getByRole('group', {name: '选择模型文件（可多选）'})
  expect(group.querySelectorAll('.ew-mech-pill[aria-pressed=true]')).toHaveLength(0)
  expect(screen.getAllByRole('button', {name: '请在上方勾选文件'}).every(button => (button as HTMLButtonElement).disabled)).toBe(true)
  fireEvent.click(within(group).getByRole('button', {name:'a.step'}))
  fireEvent.click(screen.getByRole('button', {name:'下单 3D 打印 →'}))
  expect(openOrder).toHaveBeenCalledExactlyOnceWith('3d-print', [{path:'mechanical/a.step',name:'a.step'}], 'SLA')
  expect(files.readBytes).not.toHaveBeenCalled()
})

it('auto-selects every mechanical file in small projects and toggles them from the strip', async () => {
  fakeHost(documentWith([]))
  const files = workspaceFiles({
    '.': [{name: 'mechanical', type: 'directory'}],
    'mechanical': [{name: 'bracket.step', type: 'file'}, {name: 'lid.step', type: 'file'}],
  })
  const openOrder = vi.fn()
  render(<Manufacture {...props} tab="order" openMech={vi.fn()} openOrder={openOrder} files={files} projectName="fan" />)

  expect(await screen.findByText('检测到 2 个文件 (.stl / .step / .stp)')).toBeTruthy()
  expect(screen.getByText('已选 2 / 2')).toBeTruthy()
  expect(screen.queryByText('文件较多，请手动勾选')).toBeNull()
  expect(screen.queryByRole('button', {name: /展开全部/})).toBeNull()
  expect(screen.getAllByText('已选 2 个 · 人工报价')).toHaveLength(2)

  // Deselecting a pill immediately drops it from both order payloads.
  const group = screen.getByRole('group', {name: '选择模型文件（可多选）'})
  const lidPill = within(group).getByRole('button', {name: 'lid.step'})
  expect(lidPill.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(lidPill)
  expect(screen.getByText('已选 1 / 2')).toBeTruthy()
  expect(screen.getAllByText('已选 1 个 · 人工报价')).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', {name: '下单 3D 打印 →'}))
  expect(openOrder).toHaveBeenCalledWith('3d-print', [{path: 'mechanical/bracket.step', name: 'bracket.step'}], 'SLA')
})

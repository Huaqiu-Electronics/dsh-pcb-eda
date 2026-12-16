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
import { emptyDocument } from '../src/bom/model'

afterEach(()=>{cleanup();localStorage.clear();vi.unstubAllGlobals()})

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
function fakeHost(initial:BomDocument, gate?:{search?:()=>Promise<void>}){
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
  const api=vi.fn(async(url:string,init:RequestInit)=>{
    if(url!==BOM_ENDPOINT){
      const {operation}=JSON.parse(String(init.body)) as {operation:string}
      if(operation==='positions') return Response.json({text:'Ref,Val,Package,PosX,PosY,Rot,Side\nR1,10k,0603,1,2,0,T\n'})
      if(operation==='parts') return Response.json({candidates:catalogue})
      return Response.json(operation==='pcb'?{total:80}:{total:105})
    }
    const body=JSON.parse(String(init.body)) as {operation:string;baseRevision?:number;operations?:unknown;procurementItemId?:string}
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

const props={path:'/lab/main.kicad_sch',board:'/lab/main.kicad_pcb',cwd:'/lab',session:'s',reference:'',select:vi.fn(),order:vi.fn(),ask:vi.fn()}

it('reads the BOM document, prices a row through the catalogue, and keeps the batch quotes visible',async()=>{
  fakeHost(documentWith([component('c1','R1','10k','R_0603'),component('c2','U2','ABC2','QFN')]))
  const app=render(<Manufacture {...props} tab="BOM"/>)
  await screen.findByText('10k')
  fireEvent.click(screen.getByRole('button',{name:'查询华秋价格'}))
  // Searching records the shortlist; the part is only *pending* until confirmed.
  await screen.findByText('0/2 行有价')
  fireEvent.click(screen.getByRole('button',{name:'确认采购型号 R1'}))
  await screen.findByText('1/2 行有价')
  expect(screen.getByLabelText('本批次报价').textContent).toContain('¥1.25（部分）')
  fireEvent.click(screen.getByRole('button',{name:'确认采购型号 U2'}))
  await waitFor(()=>expect(screen.getByLabelText('本批次报价').textContent).toContain('2/2 行有价'))
  expect(screen.getByLabelText('本批次报价').textContent).toContain('¥2.50')
  app.rerender(<Manufacture {...props} tab="坐标文件"/>)
  const coordinates=within(await screen.findByRole('table',{name:'坐标文件表格'}))
  expect(coordinates.getAllByRole('columnheader').map(cell=>cell.textContent))
    .toEqual(['Ref','Val','Package','PosX','PosY','Rot','Side'])
  for(const price of ['¥2.50','¥80.00','¥105.00']) expect(screen.getAllByText(price).length).toBeGreaterThan(0)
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
  render(<Manufacture {...props} tab="BOM"/>)
  await screen.findByText('10k')
  // An unattributable change is kept as a new part by the store; the panel has no
  // list to work through and never asks the user to resolve one.
  expect(screen.queryByText('待处理的组件变更')).toBeNull()
  expect(screen.queryByText('2 persisted components have the same value and footprint.')).toBeNull()
  expect(screen.queryByRole('button',{name:/合并到/})).toBeNull()
  expect(screen.queryByRole('button',{name:'保留为新元件'})).toBeNull()

  fireEvent.change(screen.getByRole('spinbutton',{name:/生产套数/}),{target:{value:'7'}})
  await waitFor(()=>expect(screen.getByText(/版本 4/)).toBeTruthy())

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
  fireEvent.click(screen.getByRole('button',{name:'查询华秋价格'}))

  // The row in flight is named and counted, and only that row claims to be
  // matching: the queue behind it has not been searched yet.
  await screen.findByText('正在匹配 R1（第 1/2 项）')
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
  expect(document.querySelector('[data-matching]')).toBeNull()
  expect(screen.getByText('R1').closest('tr')?.getAttribute('data-matching')).toBeNull()
})

it('hands the order over to the order tab, which owns placing it',async()=>{
  const host=fakeHost(documentWith([component('c1','R1','10k','R_0603'),component('c2','R2','1k','R_0603')],12))
  const order=vi.fn()
  render(<Manufacture {...props} tab="BOM" order={order}/>)
  await screen.findByText('10k')
  // One click, one destination — exactly as before the BOM was rewritten. The
  // panel never prepares or places anything itself, so there is no second step and
  // no "Place order" button to find.
  fireEvent.click(screen.getByRole('button',{name:'报价与下单 ↗'}))
  // The batch travels with the handover: the Order page must open at the 生产套数
  // the BOM states (12 here, not the Order page's own default of 20).
  expect(order).toHaveBeenCalledExactlyOnceWith(12)
  expect(screen.queryByRole('button',{name:'提交下单'})).toBeNull()
  expect(screen.queryByText('校验通过，可以下单。')).toBeNull()
  expect(host.api.mock.calls.some(([, init]) => String((init as RequestInit).body).includes('prepare-order'))).toBe(false)
  // Unmapped lines are not listed here either: the order tab and the vendor portal
  // deal with them.
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByText(/没有采购选择|has no purchase selection/)).toBeNull()
})

it('does not hand over before the BOM — and its assembly quantity — has been read',async()=>{
  fakeHost(documentWith([component('c1','R1','10k','R_0603')]))
  const order=vi.fn()
  render(<Manufacture {...props} tab="BOM" order={order}/>)
  // First paint: the document is still loading, so no batch is known yet.
  expect(screen.getByRole('button',{name:'报价与下单 ↗'}).hasAttribute('disabled')).toBe(true)
  await screen.findByText('10k')
  expect(screen.getByRole('button',{name:'报价与下单 ↗'}).hasAttribute('disabled')).toBe(false)
  expect(order).not.toHaveBeenCalled()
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

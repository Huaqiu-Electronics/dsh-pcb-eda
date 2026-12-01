// @vitest-environment jsdom
import { cleanup,fireEvent,render,screen,waitFor,within } from '@testing-library/react'
import { afterEach,expect,it,vi } from 'vitest'
import { Manufacture } from '../src/Manufacture'
import { FabricationFiles } from '../src/FabricationFiles'
import type { SavedBom } from '../src/bom-snapshot'

afterEach(()=>{cleanup();localStorage.clear();vi.unstubAllGlobals()})

it('keeps three batch prices visible, excludes unconfirmed candidates, and previews the generated coordinates as a table',async()=>{
  const row={value:'10k',quantity:1,footprint:'R_0603',dnp:false,fields:{},references:['R1']}
  const api=vi.fn(async(_url:string,request:RequestInit)=>{
    const {operation,query}=JSON.parse(String(request.body))
    const response:Record<string,unknown>={
      bom:{rows:[row,{...row,value:'ABC2',references:['U2']}]},
      pcb:{total:80},smt:{total:105},positions:{text:'\uFEFFRef,Val,Package,PosX,PosY,Rot,Side\r\nR1,"1k, 1%","R_0603",1.250,-3.000,0.000,top\r\n'},
      parts:{candidates:[{mpn:query==='ABC2'?'ABC2':'CR10K',manufacturer:'M',manufacturerId:'1',offers:[
        {stock:150,moq:1,priceBreaks:[{breakMin:1,prices:{rmb:0.25}}]}
      ]}]},
    }
    return Response.json(response[operation])
  })
  vi.stubGlobal('fetch',api)
  const props={board:'/lab/main.kicad_pcb',path:'/lab/main.kicad_sch',cwd:'/lab',session:'s',reference:'',select:vi.fn(),order:vi.fn(),ask:vi.fn()}
  const app=render(<Manufacture {...props} tab="BOM"/>)
  await screen.findByText('10k')
  fireEvent.click(screen.getByRole('button',{name:'查询华秋价格'}))
  await screen.findByText('1/2 行有价')
  expect(screen.getByText('¥1.25（部分）')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'确认采购型号 R1'}))
  await screen.findByText('¥2.50')
  app.rerender(<Manufacture {...props} tab="坐标文件"/>)
  const coordinates=within(await screen.findByRole('table',{name:'坐标文件表格'}))
  expect(coordinates.getAllByRole('columnheader').map(cell=>cell.textContent))
    .toEqual(['Ref','Val','Package','PosX','PosY','Rot','Side'])
  expect(coordinates.getAllByRole('cell').map(cell=>cell.textContent))
    .toEqual(['R1','1k, 1%','R_0603','1.250','-3.000','0.000','top'])
  for(const price of ['¥2.50','¥80.00','¥105.00']) expect(screen.getByText(price)).toBeTruthy()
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

it('reads the selected schematic through the built-in BOM route when the running host predates the client',async()=>{
  const path='/lab/gdspider.kicad_sch'
  const row={value:'10k',quantity:2,references:['R1','R2'],footprint:'R_0603',fields:{},dnp:false}
  const api=vi.fn().mockResolvedValueOnce(new Response('not found',{status:404}))
    .mockResolvedValueOnce(Response.json({rows:[row]}))
  vi.stubGlobal('fetch',api)
  render(<Manufacture tab="BOM" path={path} board="" cwd="/lab" session="s" reference="" select={vi.fn()} order={vi.fn()} ask={vi.fn()}/>)
  await screen.findByRole('button',{name:'R1, R2'})
  expect(JSON.parse(api.mock.calls[1]![1].body)).toEqual({path,cwd:'/lab',session:'s'})
  expect(api.mock.calls[1]![0]).toBe('/api/v1/hardware/bom')
  expect(screen.getByRole('button',{name:'查询华秋价格'})).toHaveProperty('disabled',true)
})

it('groups BOM lines under fixed headings and filters the unpopulated components',async()=>{
  const row={value:'MCU',quantity:1,references:['U1'],footprint:'QFN',fields:{},dnp:false}
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({rows:[row,{...row,value:'DNP test point',references:['TP1'],dnp:true}]})))
  const props={path:'/lab/main.kicad_sch',board:'',cwd:'/lab',session:'s',reference:'',select:vi.fn(),order:vi.fn(),ask:vi.fn()}
  render(<Manufacture {...props} tab="BOM"/>)
  await screen.findByText('MCU')
  expect(screen.getAllByRole('columnheader').map(heading=>heading.textContent))
    .toEqual(['位号','需求物料','匹配物料','用量','库存 / 单价','选型结果'])
  fireEvent.click(screen.getByRole('button',{name:'不装配 1'}))
  expect(screen.queryByText('MCU')).toBeNull()
  const dnp = screen.getByRole('button',{name:'TP1'}).closest('tr')!
  expect(within(dnp).getAllByRole('cell')[3]?.textContent).toBe('每套1套数5总量0')
})

it('uses production sets for added components and restores the manual row and its quote',async()=>{
  const schematicRow={value:'MCU',quantity:1,references:['U1'],footprint:'QFN',fields:{},dnp:false}
  let saved:SavedBom | undefined
  const api=vi.fn(async(_url:string,request:RequestInit)=>{
    const {operation,query,snapshot}=JSON.parse(String(request.body))
    if(operation==='bom') return Response.json({rows:[schematicRow],saved})
    if(operation==='save-bom'){
      saved={...snapshot,version:'test',savedAt:'2026-12-01T00:00:00Z'}
      return Response.json({version:saved!.version,savedAt:saved!.savedAt})
    }
    return Response.json({candidates:query==='CLIP2'?[{
      mpn:'CLIP2',manufacturer:'M',manufacturerId:'1',offers:[
        {vendor:'V',sku:'SKU2',stock:100,priceBreaks:[{breakMin:1,prices:{rmb:0.5}}]},
      ],
    }]:[]})
  })
  vi.stubGlobal('fetch',api)
  const props={path:'/lab/main.kicad_sch',board:'',cwd:'/lab',session:'s',reference:'',select:vi.fn(),order:vi.fn(),ask:vi.fn()}
  const app=render(<Manufacture {...props} tab="BOM"/>)
  await screen.findByText('MCU')
  fireEvent.change(screen.getByRole('spinbutton',{name:/生产套数/}),{target:{value:'7'}})
  fireEvent.click(screen.getByRole('button',{name:'新增器件'}))
  const form=within(screen.getByRole('form',{name:'新增器件'}))
  fireEvent.change(form.getByLabelText('型号'),{target:{value:'固定夹'}})
  fireEvent.change(form.getByLabelText('原厂型号'),{target:{value:'CLIP2'}})
  fireEvent.change(form.getByLabelText('每套用量'),{target:{value:'2'}})
  fireEvent.change(form.getByLabelText('位号'),{target:{value:'u1'}})
  fireEvent.click(form.getByRole('button',{name:'加入 BOM'}))
  expect(form.getByRole('alert').textContent).toContain('未使用的单个位号')
  fireEvent.change(form.getByLabelText('位号'),{target:{value:''}})
  fireEvent.click(form.getByRole('button',{name:'加入 BOM'}))
  const manual = screen.getByText('BOM-1').closest('tr')!
  expect(within(manual).getAllByRole('cell')[3]?.textContent).toBe('每套2套数7总量14')
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button',{name:'查询华秋价格'}))
  await screen.findByText('1/2 行有价')
  expect(within(screen.getByText('BOM-1').closest('tr')!).getByText('CLIP2',{selector:'td:nth-child(3) dd'})).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'保存 BOM'}))
  await screen.findByText(/^已保存 ·/)
  expect(saved?.lines[1]).toMatchObject({row:{manual:true,quantity:2,references:['BOM-1']},selection:0})

  app.unmount()
  render(<Manufacture {...props} tab="BOM"/>)
  const restored=(await screen.findByText('BOM-1')).closest('tr')!
  expect(within(restored).getAllByRole('cell')[3]?.textContent).toBe('每套2套数7总量14')
  expect(within(restored).getByText('CLIP2',{selector:'td:nth-child(3) dd'})).toBeTruthy()
  expect(screen.queryByText(/原理图物料已变更/)).toBeNull()
})

it('edits BOM rows, stages a searched candidate, and confirms it after reopening',async()=>{
  const source={value:'',quantity:1,references:['R1'],footprint:'R_0603',fields:{MPN:'SOURCE-100',Description:'原理图描述'},dnp:false}
  let saved:SavedBom | undefined
  const api=vi.fn(async(_url:string,request:RequestInit)=>{
    const {operation,query,snapshot}=JSON.parse(String(request.body))
    if(operation==='bom') return Response.json({rows:[source],saved})
    if(operation==='save-bom'){
      saved={...snapshot,version:'edited',savedAt:'2026-12-01T00:00:00Z'}
      return Response.json({version:saved!.version,savedAt:saved!.savedAt})
    }
    return Response.json({candidates:query==='PICK-01'?[{
      mpn:'PICK-01',manufacturer:'Maker',manufacturerId:'1',description:'采购物料描述',
      offers:[{vendor:'Vendor One',sku:'SKU-PICK',stock:100,priceBreaks:[{breakMin:1,prices:{rmb:0.2}}]}],
    }]:[]})
  })
  vi.stubGlobal('fetch',api)
  const select=vi.fn()
  const props={path:'/lab/main.kicad_sch',board:'',cwd:'/lab',session:'s',reference:'',select,order:vi.fn(),ask:vi.fn()}
  const app=render(<Manufacture {...props} tab="BOM"/>)
  const original=await screen.findByText('SOURCE-100')
  expect(original.getAttribute('title')).toBe('SOURCE-100')
  expect(screen.getByText('原理图描述')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'编辑需求物料 R1'}))
  const material=within(screen.getByRole('dialog',{name:'编辑需求物料'}))
  fireEvent.change(material.getByLabelText('型号'),{target:{value:'10k'}})
  fireEvent.change(material.getByLabelText('描述'),{target:{value:'修改后的需求描述'}})
  fireEvent.click(material.getByRole('button',{name:'应用'}))
  expect(screen.getByText('10k')).toBeTruthy()
  expect(screen.getByText('修改后的需求描述')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'编辑位号 R1'}))
  const references=within(screen.getByRole('dialog',{name:'编辑位号'}))
  fireEvent.change(references.getByLabelText('位号'),{target:{value:'R9，R10'}})
  fireEvent.click(references.getByRole('button',{name:'应用'}))
  fireEvent.click(screen.getByRole('button',{name:'R9, R10'}))
  expect(select).toHaveBeenCalledWith('R1')

  fireEvent.click(screen.getByRole('button',{name:'搜索匹配物料 R9, R10'}))
  const search=within(screen.getByRole('dialog',{name:/搜索匹配物料/}))
  fireEvent.change(search.getByRole('searchbox'),{target:{value:'PICK-01'}})
  fireEvent.click(search.getByRole('button',{name:/^搜索$/}))
  fireEvent.click(await search.findByRole('button',{name:'设为候选 PICK-01'}))
  expect(screen.getByText('采购物料描述')).toBeTruthy()
  expect(screen.getByText('0/1 行有价')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'保存 BOM'}))
  await screen.findByText(/^已保存 ·/)
  expect(saved?.lines[0]).toMatchObject({row:{source,value:'10k',quantity:2,references:['R9','R10']},selection:-1,pending:0})

  app.unmount()
  render(<Manufacture {...props} tab="BOM"/>)
  fireEvent.click(await screen.findByRole('button',{name:'确认采购型号 R9, R10'}))
  expect(screen.getByText('1/1 行有价')).toBeTruthy()
  expect(screen.queryByText('Vendor One')).toBeNull()
  expect(screen.queryByText('SKU-PICK')).toBeNull()
  expect(screen.queryByRole('combobox')).toBeNull()
  const calls=api.mock.calls.length
  fireEvent.click(screen.getByRole('button',{name:'查询华秋价格'}))
  await waitFor(()=>expect(api.mock.calls.slice(calls).map(([,request])=>JSON.parse(String(request.body)).query)).toEqual(['PICK-01']))
  expect(screen.getByText('修改后的需求描述')).toBeTruthy()
})

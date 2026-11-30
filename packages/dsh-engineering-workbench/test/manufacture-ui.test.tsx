// @vitest-environment jsdom
import { cleanup,fireEvent,render,screen,waitFor,within } from '@testing-library/react'
import { afterEach,expect,it,vi } from 'vitest'
import { Manufacture } from '../src/Manufacture'

afterEach(()=>{cleanup();localStorage.clear();vi.unstubAllGlobals()})

it('keeps three batch prices visible, excludes unconfirmed candidates, and shows the placement text verbatim',async()=>{
  const row={value:'10k',quantity:1,footprint:'R_0603',dnp:false,fields:{},references:['R1']}
  const api=vi.fn(async(_url:string,request:RequestInit)=>{
    const {operation,query}=JSON.parse(String(request.body))
    const response:Record<string,unknown>={
      bom:{rows:[row,{...row,value:'ABC2',references:['U2']}]},
      pcb:{total:80},smt:{total:105},positions:{text:'Ref,PosX,PosY\nR1,1.250,-3.000\n'},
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
  fireEvent.change(screen.getByLabelText('R1 采购型号'),{target:{value:'0'}})
  await screen.findByText('¥2.50')
  app.rerender(<Manufacture {...props} tab="坐标文件"/>)
  await waitFor(()=>expect(app.container.querySelector('pre')?.textContent).toBe('Ref,PosX,PosY\nR1,1.250,-3.000\n'))
  for(const price of ['¥2.50','¥80.00','¥105.00']) expect(screen.getByText(price)).toBeTruthy()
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

it('keeps data aligned when reordering, resizing and restoring BOM columns',async()=>{
  const row={value:'MCU',quantity:1,references:['U1'],footprint:'QFN',fields:{},dnp:false}
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({rows:[row]})))
  const props={path:'/lab/main.kicad_sch',board:'',cwd:'/lab',session:'s',reference:'',select:vi.fn(),order:vi.fn(),ask:vi.fn()}
  const app=render(<Manufacture {...props} tab="BOM"/>)
  await screen.findByText('MCU')
  const bodyRow=()=>screen.getByRole('button',{name:'U1'}).closest('tr')!
  const width=()=>screen.getByRole('separator',{name:'名称 / 值列宽'})
  const original=Number(width().getAttribute('aria-valuenow'))
  fireEvent.keyDown(width(),{key:'ArrowRight'})
  fireEvent.keyDown(screen.getByText('位号',{selector:'.ew-bom-heading'}),{key:'ArrowLeft',altKey:true})
  expect(within(bodyRow()).getAllByRole('cell')[0]?.textContent).toBe('U1')
  app.rerender(<Manufacture {...props} tab="坐标文件"/>)
  app.rerender(<Manufacture {...props} tab="BOM"/>)
  expect(width().getAttribute('aria-valuenow')).toBe(String(original+8))
  expect(within(bodyRow()).getAllByRole('cell')[0]?.textContent).toBe('U1')
  fireEvent.click(screen.getByRole('button',{name:'重置列'}))
  expect(width().getAttribute('aria-valuenow')).toBe(String(original))
  expect(within(bodyRow()).getAllByRole('cell')[0]?.textContent).toBe('MCU')
})

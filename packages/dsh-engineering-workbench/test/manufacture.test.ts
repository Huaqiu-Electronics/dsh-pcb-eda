import { describe, expect, it, vi } from 'vitest'
import { basket,matchRow,type Candidate } from '../src/procurement'
import { quoteForm,quoteTotal } from '../src/price.mjs'
import { manufacture,searchOffers } from '../src/manufacturing-host.mjs'
const part:Candidate={mpn:'ABC2',manufacturer:'ACME',manufacturerId:'2',offers:[{
  vendor:'HQ',moq:10,stock:50,priceBreaks:[{breakMin:1,breakMax:19,prices:{rmb:2}},{breakMin:20,prices:{rmb:1}}]
}]}
const row={value:'ABC2',references:['U1'],quantity:2,footprint:'QFN',fields:{},dnp:false}
describe('manufacturing pricing',()=>{
  it('prices a shared MPN once across BOM rows, applies MOQ, stock and breaks, and includes DNP',()=>{
    const rows=[row,{...row,references:['U2']},{...row,references:['U3'],dnp:true}]
    const match=matchRow(row,[part])
    expect(basket(rows,{U1:match,U2:match},1)).toMatchObject({total:20,covered:2,lines:3})
    expect(basket(rows,{U1:match,U2:match,U3:match},6)).toMatchObject({total:36,covered:3})
    expect(basket(rows,{U1:match,U2:match},13)).toMatchObject({total:0,covered:0})
    expect(matchRow({...row,value:'10k'},[part]).selected).toBeUndefined()
  })
  it('calls both named tools and associates offers with the manufacturer and MPN',async()=>{
    const execute=vi.fn().mockResolvedValueOnce({items:[{mpn:'ABC2',manufacturer:{id:'2',name:'ACME'},description:'32-bit MCU'}]})
      .mockResolvedValueOnce([{mpn:'ABC2',manufacturerId:'2',stock:25,priceBreaks:[]},{mpn:'ABC2',manufacturerId:'3'}])
    const get=vi.fn(()=>({execute}))
    const result=await searchOffers({get},'ABC2',new AbortController().signal)
    expect(get.mock.calls).toEqual([['search_hqsch_parts'],['get_hqsch_supply_chain']])
    expect(result.candidates[0]?.offers).toHaveLength(1)
    expect(result.candidates[0]?.description).toBe('32-bit MCU')
    expect(execute.mock.calls[1]?.[0]).toEqual({parts:[{manufacturer_id:'2',mpn:'ABC2'}]})
  })
  it('uses the selected board, cm dimensions, assembly sides and physical pads',()=>{
    const source='(kicad_pcb (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal)) (gr_rect (start 0 0) (end 40 20) (layer "Edge.Cuts")) (footprint "QFN" (layer "F.Cu") (pad "1" smd rect)) (footprint "SO" (layer "B.Cu") (pad "1" smd rect) (pad "2" thru_hole circle)) (footprint "DNP" (attr dnp) (pad "1" smd rect)))'
    expect(quoteForm('pcb',source,8)).toMatchObject({bcount:'8',blength:'2.00',bwidth:'4.00'})
    expect(quoteForm('smt',source,8)).toMatchObject({number:'8',patch_pad_number:'3',plug_number:'1',bom_material_type_number:'3',single_or_double_technique:'2'})
    expect(quoteTotal('pcb',{data:{list:{pcb:{plate:25,gch:'10',discountfee:-2}}}})).toBe(33)
    expect(quoteTotal('smt',{suc:true,body:{smt_goods_fee_no_tax:100,smt_goods_fee_tax:13,total:113}})).toBe(113)
    expect(()=>quoteTotal('pcb',{code:400})).toThrow()
  })
  it('reads the board parameters behind the Bare PCB hover card without exporting a package',async()=>{
    const source='(kicad_pcb (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal)) (gr_rect (start 0 0) (end 40 20) (layer "Edge.Cuts")) (segment (start 0 0) (end 10 0) (width 0.4) (layer "F.Cu") (net 0)))'
    const readSource=vi.fn(async()=>({kind:'pcb',text:source}))
    const ctx={get:(name:string)=>name==='hardwareArtifacts'?{readSource}:undefined}
    const result=await manufacture(ctx,{operation:'facts',path:'/lab/main.kicad_pcb'},new AbortController().signal)
    expect(result).toMatchObject({facts:{layers:2,widthMm:40,heightMm:20,thicknessMm:1.6,minTrackMm:0.4}})
    expect(readSource).toHaveBeenCalledWith({artifactPath:'/lab/main.kicad_pcb',signal:expect.any(AbortSignal)})
  })
  it('renders an actual Gerber flash as SVG',async()=>{
    const data=await manufacture({}, {operation:'local-gerber',text:'%FSLAX24Y24*%\n%MOMM*%\n%ADD10C,1.0*%\nD10*\nX10000Y10000D03*\nM02*'},new AbortController().signal)
    if(!('svg' in data))throw new Error('the Gerber renderer returned no SVG')
    expect(data.svg).toContain('<svg')
    expect(data.svg).toContain('<circle')
  })
})

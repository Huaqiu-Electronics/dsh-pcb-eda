import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect,it } from 'vitest'
import { snapshotLines, restoreMatches, type SavedBom } from '../src/bom-snapshot'
import { saveBom } from '../src/manufacturing-host.mjs'
import { bomCsv } from '../src/bom-export'
import { BOM_HEADERS, ProcurementStatus } from '../src/bom-contract'
import { parseCsv } from '../src/bom-csv'
const row={references:['R1'],value:'=10K',quantity:1,footprint:'0603',dnp:false,fields:{}}
const item={mpn:'PART-1',manufacturer:'Maker',manufacturerId:'1',offers:[{vendor:'V',stock:100,priceBreaks:[{breakMin:1,prices:{rmb:0.2}}]}]}
const match={selected:item,candidates:[item]}
const snapshot={schema:1,quantity:5,boardKey:'main@rev',queriedAt:'2026-11-30T08:00:00Z',quotes:{pcb:'¥50',smt:'¥99'},lines:snapshotLines([row],{R1:match})}
it('round trips a manual selection, detects simultaneous saves and skips changed or new parts',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'workbench-bom-'))
  try{
    const file=join(dir,'a.kicad_sch.hq-bom.json')
    const writes=await Promise.allSettled([saveBom(file,snapshot,null),saveBom(file,snapshot,null)])
    expect(writes.map(w=>w.status).sort()).toEqual(['fulfilled','rejected'])
    const saved:SavedBom=JSON.parse(await readFile(file,'utf8'))
    const restored=restoreMatches([row],saved)
    expect(restored.matches.R1!.selected).toBe(restored.matches.R1!.candidates[0])
    expect(restoreMatches([{...row,value:'100K'}],saved)).toEqual({changed:true,matches:{}})
    const extra={...row,manual:true as const,references:['BOM-1'],quantity:2}
    await saveBom(file,{...snapshot,quantity:10,lines:snapshotLines([row,extra],{R1:match,'manual:BOM-1':match})},saved.version)
    const updated:SavedBom=JSON.parse(await readFile(file,'utf8'))
    expect(updated.quantity).toBe(10)
    expect(updated.lines[1]?.row).toEqual(extra)
    expect(restoreMatches([row,extra],updated).matches['manual:BOM-1']?.selected).toEqual(item)
  }finally{await rm(dir,{recursive:true,force:true})}
})
it('exports canonical headers and enum statuses, once per purchased part, and escapes spreadsheet formulas',()=>{
  const csv=bomCsv([row,{...row,manual:true,references:['BOM-1'],quantity:2}],{R1:match,'manual:BOM-1':match},5,'date')
  const [head,first,second]=parseCsv(csv.replace(/^\uFEFF/,''))
  expect(head).toEqual([...BOM_HEADERS])
  expect(first![1]).toBe("'=10K")
  expect(second![0]).toBe('BOM-1')
  expect(second![head!.indexOf('AssemblyQty')]).toBe('5')
  expect(second![head!.indexOf('RequiredQty')]).toBe('10')
  expect(first![head!.indexOf('ProcurementStatus')]).toBe(ProcurementStatus.Quoted)
  expect(second![head!.indexOf('ProcurementStatus')]).toBe(ProcurementStatus.Quoted)
  const cost=head!.indexOf('ConsolidatedAmountCNY')
  expect(first![cost]).toBe('3')
  expect(second![cost]).toBe('')
})
it('folds UI-only row states into the procurement enum without exporting Chinese labels',()=>{
  const dnp={...row,references:['TP1'],dnp:true}
  const [head,first]=parseCsv(bomCsv([dnp],{},5,'date').replace(/^\uFEFF/,''))
  expect(first![head!.indexOf('ProcurementStatus')]).toBe(ProcurementStatus.Unquoted)
  expect(first![head!.indexOf('SearchNotes')]).toBe('不装配')
  expect(head!.join(',')).not.toMatch(/[\u4e00-\u9fff]/u)
})

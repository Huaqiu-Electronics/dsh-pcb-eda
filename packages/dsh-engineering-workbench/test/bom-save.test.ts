import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect,it } from 'vitest'
import { snapshotLines, restoreMatches, type SavedBom } from '../src/bom-snapshot'
import { saveBom } from '../src/manufacturing-host.mjs'
import { bomCsv } from '../src/bom-export'
import { parseCsv } from '../../hardware-artifacts/src/bom'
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
    await saveBom(file,{...snapshot,quantity:10},saved.version)
    expect(JSON.parse(await readFile(file,'utf8')).quantity).toBe(10)
  }finally{await rm(dir,{recursive:true,force:true})}
})
it('exports the full batch once per purchased part and escapes spreadsheet formulas',()=>{
  const csv=bomCsv([row,{...row,references:['R2']}],{R1:match,R2:match},5,'date')
  const [head,first,second]=parseCsv(csv.replace(/^\uFEFF/,''))
  expect(first![1]).toBe("'=10K")
  const cost=head!.indexOf('合购金额（元，仅首行）')
  expect(first![cost]).toBe('2')
  expect(second![cost]).toBe('')
})

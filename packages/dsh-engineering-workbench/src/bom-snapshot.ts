import type { BomRecord } from '../../dsh-hardware-ui/src/client/transport'
import type { Candidate, MatchTable } from './procurement'

export interface SavedLine {
  row:BomRecord
  candidates?:Candidate[]
  selection?:number
  error?:string
}
export interface BomSnapshot {
  schema:1
  quantity:number
  queriedAt:string
  boardKey:string
  quotes:{pcb:string;smt:string}
  lines:SavedLine[]
}
export interface SavedBom extends BomSnapshot {version:string;savedAt:string}

export function snapshotLines(rows:readonly BomRecord[],matches:MatchTable):SavedLine[]{
  return rows.map(row=>{
    const match=matches[row.references.join(', ')]
    if(!match)return {row}
    return {row,candidates:match.candidates,selection:match.selected?match.candidates.indexOf(match.selected):-1,error:match.error}
  })
}
function signature(row:BomRecord) {
  return JSON.stringify([[...row.references].sort(),row.quantity,row.value,row.footprint,row.dnp,Object.entries(row.fields).sort(([a],[b])=>a.localeCompare(b))])
}
export function restoreMatches(rows:readonly BomRecord[],saved:SavedBom) {
  const previous=new Map(saved.lines.map(line=>[signature(line.row),line]))
  const matches:MatchTable={}
  let unchanged=0
  for(const row of rows){
    const line=previous.get(signature(row))
    if(!line)continue
    unchanged++
    if(line.candidates)matches[row.references.join(', ')]={candidates:line.candidates,
      selected:line.candidates[line.selection??-1],error:line.error}
  }
  return {matches,changed:unchanged!==rows.length || unchanged!==saved.lines.length}
}
const object=(x:unknown):x is Record<string,unknown>=>typeof x==='object' && x!==null && !Array.isArray(x)
const optionalNumber=(x:unknown)=>x==null || typeof x==='number' && Number.isFinite(x)
const optionalString=(x:unknown)=>x==null || typeof x==='string'
function candidate(x:unknown):boolean {
  return object(x) && typeof x.mpn==='string' && typeof x.manufacturerId==='string' && optionalString(x.manufacturer)
    && optionalString(x.package) && optionalString(x.huaqiuPn) && Array.isArray(x.offers) && x.offers.every(o=>
      object(o) && optionalString(o.vendor) && optionalString(o.sku) && optionalNumber(o.stock) && optionalNumber(o.moq)
      && Array.isArray(o.priceBreaks) && o.priceBreaks.every(t=>object(t) && optionalNumber(t.breakMin) && optionalNumber(t.breakMax)
        && object(t.prices) && optionalNumber(t.prices.rmb) && optionalNumber(t.prices.cny)))
}
export function validSnapshot(x:unknown):x is BomSnapshot {
  if(!object(x) || x.schema!==1 || typeof x.quantity!=='number' || !Number.isInteger(x.quantity) || x.quantity<1 || x.quantity>100000
    || typeof x.queriedAt!=='string' || typeof x.boardKey!=='string' || !object(x.quotes)
    || typeof x.quotes.pcb!=='string' || typeof x.quotes.smt!=='string' || !Array.isArray(x.lines))return false
  return x.lines.every(line=>{
    if(!object(line) || !object(line.row))return false
    const r=line.row
    return Array.isArray(r.references) && r.references.every(v=>typeof v==='string') && typeof r.value==='string'
      && typeof r.footprint==='string' && typeof r.dnp==='boolean' && typeof r.quantity==='number' && Number.isSafeInteger(r.quantity)
      && object(r.fields) && Object.values(r.fields).every(v=>typeof v==='string') && optionalString(line.error)
      && (line.candidates===undefined || Array.isArray(line.candidates) && line.candidates.every(candidate)
        && typeof line.selection==='number' && Number.isInteger(line.selection) && line.selection>=-1 && line.selection<line.candidates.length)
  })
}

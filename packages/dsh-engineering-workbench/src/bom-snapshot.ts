import { descriptionFields, rowKey, type BomLine } from './bom-rows'
import type { Candidate, MatchTable } from './procurement'

export interface SavedLine {
  row:BomLine
  candidates?:Candidate[]
  selection?:number
  pending?:number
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

export function snapshotLines(rows:readonly BomLine[],matches:MatchTable):SavedLine[]{
  return rows.map(row=>{
    const match=matches[rowKey(row)]
    if(!match)return {row}
    const pending=match.pending ? match.candidates.indexOf(match.pending) : -1
    return {row,candidates:match.candidates,selection:match.selected?match.candidates.indexOf(match.selected):-1,
      pending:pending>=0?pending:undefined,error:match.error}
  })
}
function signature(row:BomLine, includeDescription:boolean) {
  const fields=Object.entries(row.fields).filter(([name])=>includeDescription || !descriptionFields.includes(name))
  return JSON.stringify([row.manual??false,[...row.references].sort(),row.quantity,row.value,row.footprint,row.dnp,fields.sort(([a],[b])=>a.localeCompare(b))])
}
export function restoreRows(rows:readonly BomLine[],saved:SavedBom) {
  const edits=new Map<string,BomLine>()
  const additions:BomLine[]=[]
  for(const {row} of saved.lines){
    if(row.manual)additions.push(row)
    else if(row.source)edits.set(signature(row.source,true),row)
  }
  return [...rows.map(row=>edits.get(signature(row,true))??row),...additions]
}
export function restoreMatches(rows:readonly BomLine[],saved:SavedBom) {
  const previous=new Map(saved.lines.map(line=>[signature(line.row,false),line]))
  const matches:MatchTable={}
  let unchanged=0
  for(const row of rows){
    const line=previous.get(signature(row,false))
    if(!line)continue
    unchanged++
    if(line.candidates)matches[rowKey(row)]={candidates:line.candidates,
      selected:line.candidates[line.selection??-1],pending:line.candidates[line.pending??-1],error:line.error}
  }
  return {matches,changed:unchanged!==rows.length || unchanged!==saved.lines.length}
}
const object=(x:unknown):x is Record<string,unknown>=>typeof x==='object' && x!==null && !Array.isArray(x)
const optionalNumber=(x:unknown)=>x==null || typeof x==='number' && Number.isFinite(x)
const optionalString=(x:unknown)=>x==null || typeof x==='string'
function candidate(x:unknown):boolean {
  return object(x) && typeof x.mpn==='string' && typeof x.manufacturerId==='string' && optionalString(x.manufacturer)
    && optionalString(x.package) && optionalString(x.huaqiuPn) && optionalString(x.description) && Array.isArray(x.offers) && x.offers.every(o=>
      object(o) && optionalString(o.vendor) && optionalString(o.sku) && optionalNumber(o.stock) && optionalNumber(o.moq)
      && Array.isArray(o.priceBreaks) && o.priceBreaks.every(t=>object(t) && optionalNumber(t.breakMin) && optionalNumber(t.breakMax)
        && object(t.prices) && optionalNumber(t.prices.rmb) && optionalNumber(t.prices.cny)))
}
function validRow(r:unknown):r is BomLine {
  return object(r) && Array.isArray(r.references) && r.references.every(v=>typeof v==='string') && typeof r.value==='string'
    && typeof r.footprint==='string' && typeof r.dnp==='boolean' && typeof r.quantity==='number' && Number.isSafeInteger(r.quantity)
    && object(r.fields) && Object.values(r.fields).every(v=>typeof v==='string')
}
export function validSnapshot(x:unknown):x is BomSnapshot {
  if(!object(x) || x.schema!==1 || typeof x.quantity!=='number' || !Number.isInteger(x.quantity) || x.quantity<1 || x.quantity>100000
    || typeof x.queriedAt!=='string' || typeof x.boardKey!=='string' || !object(x.quotes)
    || typeof x.quotes.pcb!=='string' || typeof x.quotes.smt!=='string' || !Array.isArray(x.lines))return false
  return x.lines.every(line=>{
    if(!object(line) || !validRow(line.row))return false
    const r=line.row
    return (r.manual===undefined || r.manual===true && r.references.length===1 && r.quantity>=1 && r.quantity<=100000)
      && (r.source===undefined || !r.manual && validRow(r.source)) && optionalString(line.error)
      && (line.candidates===undefined ? line.pending===undefined : Array.isArray(line.candidates) && line.candidates.every(candidate)
        && typeof line.selection==='number' && Number.isInteger(line.selection) && line.selection>=-1 && line.selection<line.candidates.length
        && (line.pending===undefined || typeof line.pending==='number' && Number.isInteger(line.pending)
          && line.pending>=0 && line.pending<line.candidates.length && line.selection===-1))
  })
}

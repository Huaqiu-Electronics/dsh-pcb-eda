import type { BomLine } from './bom-rows'
import type { Candidate } from './procurement'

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

/**
 * The old sibling snapshot, read once.
 *
 * Only the *reading* half is left: `bom/legacy.ts` folds an existing
 * `<schematic>.hq-bom.json` into the stored document the first time a project is
 * opened. The writing half — `snapshotLines`, and the `restoreRows`/`restoreMatches`
 * pair that re-attached decisions to a fresh `kicad-cli` export by content
 * signature — is gone with the export it existed for.
 */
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

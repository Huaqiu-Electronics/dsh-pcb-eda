import { demandFor, descriptionOf, huaqiuPnOf, modelOf, originalMpn, referencesLabel, rowKey, type BomLine } from './bom-rows'
import { BOM_HEADERS, csvStatus, rowState, searchedMatch } from './bom-contract'
import { t } from './i18n'
import { basket, identity, shownMatch, type MatchTable } from './procurement'

function cell(value:unknown):string{
  let text=String(value??'')
  if(typeof value==='string' && (/^\s*[=+@-]/.test(text)||/^[\t\r\n]/.test(text)))text="'"+text
  return '"'+text.replaceAll('"','""')+'"'
}

/**
 * Export with the canonical headers and enum values from the BOM contract.
 * Column names and status values are deliberately locale-independent; only the
 * free-form `SearchNotes` cell carries a localised explanation where needed.
 */
export function bomCsv(rows:readonly BomLine[],matches:MatchTable,quantity:number,queriedAt:string){
  const summary=basket(rows,matches,quantity)
  const counted=new Set<string>()
  const table:unknown[][]=[[...BOM_HEADERS]]
  for(const row of rows){
    const match=matches[rowKey(row)]
    // Export the same Matched part the grid shows, not only the confirmed
    // purchase: a pending proposal or candidate preview must not vanish from
    // the CSV and surprise the user. `chosen` still drives status and
    // consolidated totals, so an unconfirmed match stays PendingConfirmation.
    const { chosen, preview, part }=shownMatch(match,row.dnp,demandFor(row,quantity))
    const consolidated=summary.priceFor(chosen)
    const price=consolidated??preview?.price
    const id=chosen&&identity(chosen)
    const first=!!id && !counted.has(id)
    if(id)counted.add(id)
    const state=rowState({dnp:row.dnp,error:match?.error,selected:!!chosen,needsConfirmation:match?.needsConfirmation,
      quoted:!!consolidated,hasCandidate:!!part,searched:searchedMatch(match),busy:false})
    const status=csvStatus(state)
    const searchNotes=[match?.error,row.dnp?t('bom.notAssembled'):''].filter(Boolean).join(' · ')
    table.push([referencesLabel(row),modelOf(row),row.footprint,originalMpn(row),row.quantity,quantity,demandFor(row,quantity),status,
      part?.mpn,part?.manufacturer,huaqiuPnOf(row)||part?.huaqiuPn,price?.offer.vendor,price?.offer.sku,price?.offer.stock,
      price && (price.offer.moq||1),price?.unit,first?consolidated?.count:'',first && consolidated?Number(consolidated.cost.toFixed(6)):'',
      !chosen?match?.candidates.map(c=>c.mpn).join(' / '):'',queriedAt,searchNotes,descriptionOf(row),part?.description])
  }
  return '\uFEFF'+table.map(r=>r.map(cell).join(',')).join('\r\n')+'\r\n'
}
export function downloadBom(path:string,csv:string){
  const link=document.createElement('a')
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
  link.href=url
  link.download=(path.split(/[\\/]/).pop()||t('bom.project')).replace(/\.kicad_sch$/i,'')+'-BOM.csv'
  document.body.append(link)
  try{link.click()}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}
}

import { demandFor, descriptionOf, modelOf, originalMpn, referencesLabel, rowKey, type BomLine } from './bom-rows'
import { basket, identity, type MatchTable } from './procurement'

function cell(value:unknown):string{
  let text=String(value??'')
  if(typeof value==='string' && (/^\s*[=+@-]/.test(text)||/^[\t\r\n]/.test(text)))text="'"+text
  return '"'+text.replaceAll('"','""')+'"'
}
export function bomCsv(rows:readonly BomLine[],matches:MatchTable,quantity:number,queriedAt:string){
  const summary=basket(rows,matches,quantity)
  const counted=new Set<string>()
  const table:unknown[][]=[['位号','型号','封装','原厂型号','每套用量','生产套数','需求数量','采购状态','采购型号','制造商','华秋料号','供应商','供应商料号','库存','起订量','单价（元）','同型号合购数量（仅首行）','合购金额（元，仅首行）','待确认候选型号','询价时间','查询说明','需求描述','匹配描述']]
  for(const row of rows){
    const match=matches[rowKey(row)],part=row.dnp?undefined:match?.selected
    const price=summary.priceFor(part)
    const id=part&&identity(part)
    const first=!!id && !counted.has(id)
    if(id)counted.add(id)
    const state=row.dnp?'不装配':match?.error?'查询失败':part?(price?'已匹配':'未报价'):match?.candidates.length?'待确认':match?'无匹配':'待查询'
    table.push([referencesLabel(row),modelOf(row),row.footprint,originalMpn(row),row.quantity,quantity,demandFor(row,quantity),state,
      part?.mpn,part?.manufacturer,part?.huaqiuPn,price?.offer.vendor,price?.offer.sku,price?.offer.stock,
      price && (price.offer.moq||1),price?.unit,first?price?.count:'',first && price?Number(price.cost.toFixed(6)):'',
      !part?match?.candidates.map(c=>c.mpn).join(' / '):'',queriedAt,match?.error,descriptionOf(row),part?.description])
  }
  return '\uFEFF'+table.map(r=>r.map(cell).join(',')).join('\r\n')+'\r\n'
}
export function downloadBom(path:string,csv:string){
  const link=document.createElement('a')
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
  link.href=url
  link.download=(path.split(/[\\/]/).pop()||'工程').replace(/\.kicad_sch$/i,'')+'-BOM.csv'
  document.body.append(link)
  try{link.click()}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}
}

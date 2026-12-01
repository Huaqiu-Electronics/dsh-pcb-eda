import { loadBom, type BomRecord } from '../../dsh-hardware-ui/src/client/transport'
import type { SavedBom } from './bom-snapshot'

export interface Offer {
  vendor?: string
  sku?: string
  stock?: number
  moq?: number
  priceBreaks: {breakMin?: number; breakMax?: number | null; prices: {rmb?: number|null; cny?: number|null}}[]
}
export interface Candidate {
  mpn:string; manufacturer:string; manufacturerId:string; package?:string; huaqiuPn?:string; offers:Offer[]
}
export interface Matching { candidates:Candidate[]; selected?:Candidate; error?:string }
export type MatchTable = Record<string, Matching>
export const rowKey = (r:BomRecord) => r.references.join(', ')
export const originalMpn = (r:BomRecord) => r.fields.MPN || r.fields.Mpn || r.fields['Manufacturer Part Number'] || r.fields['制造商料号'] || r.fields['型号'] || ''
export function searchTerm(r:BomRecord) {
  const pkg = r.footprint.split(':').pop() || ''
  const size = pkg.match(/(?:^|_)(\d{4})(?:_|$)/)?.[1]
  const passive = /^R\d/i.test(r.references[0] || '') ? '电阻' : /^C\d/i.test(r.references[0] || '') ? '电容' : ''
  const fallback = passive ? [r.value,size || pkg,passive].filter(Boolean).join(' ') : r.value
  return (originalMpn(r) || r.fields['Huaqiu PN'] || r.fields['华秋料号'] || fallback).slice(0,200)
}
export function matchRow(r:BomRecord,candidates:Candidate[]):Matching {
  const mpn = (originalMpn(r) || r.value).trim().toUpperCase()
  const maker = (r.fields.Manufacturer || r.fields['品牌'])?.trim().toUpperCase()
  const pn = (r.fields['Huaqiu PN'] || r.fields['华秋料号'])?.trim().toUpperCase()
  const exact = candidates.filter(p => (!maker || maker === p.manufacturer?.trim().toUpperCase())
    && (pn ? pn === p.huaqiuPn?.toUpperCase() : p.mpn.toUpperCase() === mpn))
  return { candidates, selected:exact.length === 1 ? exact[0] : undefined }
}
export function bestOffer(part:Candidate, demand:number) {
  const choices = part.offers.flatMap(offer => {
    const tiers = [...offer.priceBreaks].sort((a,b)=>(a.breakMin ?? 1)-(b.breakMin ?? 1))
    return tiers.flatMap((tier,i)=>{
      const count = Math.max(demand,offer.moq || 1,tier.breakMin || 1)
      const max = tier.breakMax ?? ((tiers[i+1]?.breakMin ?? Infinity)-1)
      if (count>max || offer.stock===undefined || offer.stock<count) return []
      const unit = tier.prices.rmb ?? tier.prices.cny
      if (typeof unit !== 'number' || !Number.isFinite(unit) || unit <= 0) return []
      return [{offer,count,unit,cost:count*unit}]
    })
  })
  return choices.sort((a,b) => a.cost-b.cost)[0]
}
const identity = (p:Candidate) => JSON.stringify([p.manufacturerId,p.mpn])
export function basket(rows:readonly BomRecord[], matches:MatchTable, quantity:number) {
  const demand = new Map<string,{part:Candidate;count:number}>()
  const included = rows.filter(r => !r.dnp)
  for (const row of included) {
    const part = matches[rowKey(row)]?.selected
    if (!part) continue
    const id = identity(part)
    demand.set(id,{part,count:(demand.get(id)?.count || 0)+row.quantity*quantity})
  }
  const prices = new Map([...demand].map(([id,{part,count}]) => [id,bestOffer(part,count)]))
  const priceFor = (part?:Candidate) => part && prices.get(identity(part))
  const covered = included.filter(r => priceFor(matches[rowKey(r)]?.selected)).length
  const total = [...prices.values()].reduce((sum,price) => sum+(price?.cost ?? 0),0)
  return {priceFor,covered,lines:included.length,total}
}

class MissingManufacturingRoute extends Error {
  constructor() {
    super('制造服务尚未加载，请从系统托盘退出华秋 DSH 后重新打开。')
  }
}

export async function manufacturingRequest<T>(operation:string, args:Record<string,unknown>, signal:AbortSignal):Promise<T> {
  const res = await fetch('/api/v1/engineering-workbench/manufacture', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({operation,...args}), signal,
  })
  if (!res.headers.get('content-type')?.includes('application/json')) {
    if (res.status === 404) throw new MissingManufacturingRoute()
    throw new Error('制造服务响应异常（HTTP '+res.status+'）。')
  }
  const body = await res.json()
  if (!res.ok || body.error) throw new Error(body.error || '制造服务暂时不可用。')
  return body as T
}

export async function readManufacturingBom(path:string, cwd:string, session:string, signal:AbortSignal) {
  try {
    const data = await manufacturingRequest<{rows:BomRecord[];saved?:SavedBom;warning?:string}>('bom',{path},signal)
    return { ...data, builtIn:false }
  } catch (error) {
    if (!(error instanceof MissingManufacturingRoute) || signal.aborted) throw error
    const data = await loadBom(path,{cwd,session,signal})
    return { rows:data.rows, saved:undefined, warning:undefined, builtIn:true }
  }
}

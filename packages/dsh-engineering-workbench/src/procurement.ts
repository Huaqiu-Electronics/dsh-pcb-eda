import { loadBom, type BomRecord } from '../../dsh-hardware-ui/src/client/transport'
import { cleanCandidate } from './bom/model'
import { demandFor, manufacturerOf, originalMpn, rowKey, type BomLine } from './bom-rows'
import { acceptLanguage, t, translateMessage } from './i18n'
import type { SavedBom } from './bom-snapshot'

export interface Offer {
  vendor?: string
  sku?: string
  stock?: number
  moq?: number
  priceBreaks: {breakMin?: number; breakMax?: number | null; prices: {rmb?: number|null; cny?: number|null}}[]
}
export interface Candidate {
  mpn:string; manufacturer:string; manufacturerId:string; package?:string; huaqiuPn?:string; description?:string; offers:Offer[]
}
export interface Matching {
  candidates:Candidate[]
  /** The persisted purchase, confirmed or not. */
  selected?:Candidate
  /** A catalogue result worth one click, shown as a pending confirmation. */
  pending?:Candidate
  /** `selected` is recorded but has not been confirmed, so ordering may still change. */
  needsConfirmation?:boolean
  error?:string
}
export type MatchTable = Record<string, Matching>
export function searchTerm(r:BomRecord) {
  const pkg = r.footprint.split(':').pop() || ''
  const size = pkg.match(/(?:^|_)(\d{4})(?:_|$)/)?.[1]
  const passive = /^R\d/i.test(r.references[0] || '') ? t('bom.resistor') : /^C\d/i.test(r.references[0] || '') ? t('bom.capacitor') : ''
  const fallback = passive ? [r.value,size || pkg,passive].filter(Boolean).join(' ') : r.value
  return (originalMpn(r) || r.fields['Huaqiu PN'] || r.fields['HQPN'] || r.fields['华秋料号'] || fallback).slice(0,200)
}
export function matchRow(r:BomRecord,candidates:Candidate[]):Matching {
  const mpn = (originalMpn(r) || r.value).trim().toUpperCase()
  const maker = manufacturerOf(r).trim().toUpperCase()
  const pn = (r.fields['Huaqiu PN'] || r.fields['HQPN'] || r.fields['华秋料号'])?.trim().toUpperCase()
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
export const identity = (p:Candidate) => JSON.stringify([p.manufacturerId,p.mpn.toUpperCase()])
/**
 * A catalogue answer, in the shape the grid can trust.
 *
 * The vendor sends `null` for absent fields and occasionally a row with no MPN at
 * all. Both used to reach the renderer (`identity` calls `.toUpperCase()` on the
 * MPN) and, once the grid persisted a shortlist, the BOM schema as well. Normalising
 * here is what keeps "search, then pick" a two-click operation.
 */
export function candidatesOf(reply:unknown):Candidate[] {
  const list = (reply as {candidates?:unknown} | undefined)?.candidates
  if (!Array.isArray(list)) return []
  return list
    .map(part => cleanCandidate(part) as unknown as Candidate)
    .filter(part => typeof part.mpn === 'string' && part.mpn !== '')
}
/**
 * The Matched part the Workbench BOM grid shows on a row.
 *
 * A row displays its persisted purchase when there is one. Otherwise it shows
 * the one-click proposal, then the cheapest quoted candidate, then the first
 * candidate — so a searched row always has a visible part. The grid and the
 * CSV exporter resolve through here so the export carries what the user saw,
 * even while the match is still pending confirmation.
 */
export function shownMatch(match: Matching | undefined, dnp: boolean, demand: number) {
  const chosen = dnp ? undefined : match?.selected
  const options = dnp ? [] : (match?.candidates ?? []).map(part => ({ part, price: bestOffer(part, demand) }))
  const preview = chosen ? undefined
    : options.find(option => option.part === match?.pending) ?? options.find(option => option.price) ?? options[0]
  return { chosen, preview, part: chosen ?? preview?.part }
}
export function basket(rows:readonly BomLine[], matches:MatchTable, quantity:number) {
  const demand = new Map<string,{part:Candidate;count:number}>()
  const included = rows.filter(r => !r.dnp)
  for (const row of included) {
    const part = matches[rowKey(row)]?.selected
    if (!part) continue
    const id = identity(part)
    demand.set(id,{part,count:(demand.get(id)?.count || 0)+demandFor(row,quantity)})
  }
  const prices = new Map([...demand].map(([id,{part,count}]) => [id,bestOffer(part,count)]))
  const priceFor = (part?:Candidate) => part && prices.get(identity(part))
  const covered = included.filter(r => priceFor(matches[rowKey(r)]?.selected)).length
  const total = [...prices.values()].reduce((sum,price) => sum+(price?.cost ?? 0),0)
  return {priceFor,covered,lines:included.length,total}
}

class MissingManufacturingRoute extends Error {
  constructor() {
    super(t('bom.theManufacturingServiceIsNot'))
  }
}

export async function manufacturingRequest<T>(operation:string, args:Record<string,unknown>, signal:AbortSignal):Promise<T> {
  const res = await fetch('/api/v1/engineering-workbench/manufacture', {
    method:'POST', headers:{'Content-Type':'application/json','Accept-Language':acceptLanguage()}, body:JSON.stringify({operation,...args}), signal,
  })
  if (!res.headers.get('content-type')?.includes('application/json')) {
    if (res.status === 404) throw new MissingManufacturingRoute()
    throw new Error(t('bom.manufacturingServiceReturnedAnUnexpected', { status: res.status }))
  }
  const body = await res.json()
  if (!res.ok || body.error) throw new Error(body.error ? translateMessage(body.error) : t('common.manufacturingServiceIsTemporarilyUnavailable'))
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

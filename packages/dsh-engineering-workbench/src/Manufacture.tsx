import { useCallback, useEffect, useMemo, useState } from 'react'
import { intlLocale, t, translateMessage } from './i18n'
import { useLocale } from './use-locale'
import { BomGrid } from './BomGrid'
import { FabricationFiles } from './FabricationFiles'
import { bomCsv, downloadBom } from './bom-export'
import { boardReferences, originalMpn, rowKey, type BomLine } from './bom-rows'
import { basket, bestOffer, manufacturingRequest, type Candidate, type MatchTable } from './procurement'
import type { BomPayload } from './bom/payload'
import { toView, type BomViewRow } from './bom/view'
import {
  applyBom, BomRequestError, prepareBomOrder, readBom, searchBomItem, submitBomOrder, syncBom,
} from './bom/client'
import type { BomOperationInput } from './bom/operations'
import type { OrderSnapshot } from './bom/order'

export const manufacturingTabs = ['BOM','Gerber','坐标文件'] as const
export type ManufacturingTab = typeof manufacturingTabs[number]
interface Props {
  tab:ManufacturingTab; path:string; board:string; boardKey?:string; cwd:string; session:string; reference:string; location?:string
  select:(v:string)=>void; order?:()=>void; ask:()=>void
}
const money = (n:number, digits=2) => '¥'+n.toLocaleString(intlLocale(),{minimumFractionDigits:2,maximumFractionDigits:digits})

/**
 * The BOM tab.
 *
 * Reads one persistent document from `BomStore` and writes through the same
 * operations an agent uses, so there is no Save button: a change is durable when the
 * operation succeeds, and a change made by the agent appears here on the next read.
 */
export function Manufacture({tab,path,board,boardKey=board,cwd,session,reference,location,select,ask}:Props) {
  useLocale()
  const QUERYING = t('mfg.querying'), UNQUOTED = t('mfg.notSearched'), NO_BOARD = t('mfg.selectABoardFile')
  const [payload,setPayload] = useState<BomPayload>()
  const [loading,setLoading]=useState(!!path)
  const [message,setMessage] = useState('')
  const [busy,setBusy] = useState(false)
  const [saving,setSaving] = useState(false)
  const [quotes,setQuotes] = useState({pcb:UNQUOTED,smt:UNQUOTED})
  const [queried,setQueried] = useState(false)
  const [snapshot,setSnapshot] = useState<OrderSnapshot>()
  const [blockers,setBlockers] = useState<readonly {code:string;message:string;designators:string[]}[]>([])
  const [orderUrl,setOrderUrl] = useState('')
  const [ordering,setOrdering] = useState(false)

  const view = useMemo(() => payload===undefined ? undefined : toView(payload.document,payload.groups), [payload])
  const rows = view?.lines ?? []
  const matches: MatchTable = view?.matches ?? {}
  const quantity = payload?.document.assemblyQty ?? 5
  const revision = payload?.document.revision ?? 0
  const summary = useMemo(()=>basket(rows,matches,quantity),[rows,matches,quantity])
  const editable = payload!==undefined && !loading && !busy && !saving && !ordering

  /** One place that turns a request failure into something the panel can show. */
  const fail = useCallback((error:unknown) => {
    const problem = error instanceof BomRequestError ? error : undefined
    if (problem?.payload !== undefined) setPayload(problem.payload)
    if (problem?.code === 'conflict') {
      setMessage(t('mfg.bomPendingConfirm'))
      return
    }
    setMessage(translateMessage(error instanceof Error ? error.message : String(error)))
  },[t])

  const load = useCallback((signal:AbortSignal, sync:boolean) => {
    setLoading(true)
    const request = sync ? syncBom({session,cwd},signal) : readBom({session,cwd},signal)
    request.then(next => {
      if (signal.aborted) return
      if (next?.document===undefined) throw new Error(t('mfg.theBomDataFormatIs'))
      setPayload(next)
      setMessage(next.warning ?? (next.document.components.length===0 ? t('mfg.bomNoComponents') : ''))
    }).catch(error => { if (!signal.aborted) fail(error) }).finally(() => { if (!signal.aborted) setLoading(false) })
  },[session,cwd,fail,t])

  useEffect(() => {
    if (!path) { setMessage(t('mfg.selectASchematicToGenerate')); return }
    const controller = new AbortController()
    load(controller.signal,true)
    return () => controller.abort()
  },[path,load])

  useEffect(() => {
    if (!queried) return
    const ctrl = new AbortController()
    setQuotes({pcb:board?QUERYING:NO_BOARD,smt:board?QUERYING:NO_BOARD})
    if (board) for (const kind of ['pcb','smt'] as const) {
      manufacturingRequest<{total:number}>(kind,{path:board,quantity},ctrl.signal).then(q=>{
        if (!ctrl.signal.aborted) setQuotes(prev=>({...prev,[kind]:money(q.total)}))
      }).catch(e=>{ if (!ctrl.signal.aborted) setQuotes(prev=>({...prev,[kind]:t('mfg.unquoted')+translateMessage(e instanceof Error ? e.message : String(e))})) })
    }
    return ()=>ctrl.abort()
  },[queried,quantity,board])

  /** Apply a batch against the revision this panel is showing. */
  const apply = useCallback(async (operations:BomOperationInput[], signal?:AbortSignal) => {
    if (payload===undefined) return
    setSaving(true)
    try {
      const next = await applyBom({session,cwd,baseRevision:payload.document.revision},operations,signal ?? new AbortController().signal)
      setPayload(next)
      setMessage('')
    } catch (error) { fail(error) } finally { setSaving(false) }
  },[payload,session,cwd,fail])

  const total = summary.covered ? money(summary.total)+(summary.covered<summary.lines?t('mfg.partial'):'') : t('mfg.noQuotedItemsYet')
  const querying = busy || quotes.pcb===QUERYING || quotes.smt===QUERYING

  /**
   * Search the catalogue for every item that has no purchase yet.
   *
   * Sequential on purpose: each search records its candidates, which bumps the
   * revision, so a parallel sweep would fight its own optimistic checks.
   */
  async function queryPrices() {
    if (view===undefined || payload===undefined) return
    const signal = new AbortController().signal
    setBusy(true); setQueried(true); setMessage('')
    try {
      let current = payload
      for (const entry of view.rows) {
        if (entry.row.dnp || entry.item===undefined) continue
        if (entry.item.purchase!==null && entry.item.needsConfirmation!==true) continue
        const answer = await searchBomItem(
          {session,cwd,baseRevision:current.document.revision},
          entry.item.procurementItemId,
          signal,
        )
        if (answer.payload!==undefined) { current = answer.payload; setPayload(answer.payload) }
      }
    } catch (error) { fail(error) } finally { setBusy(false) }
  }

  function add(row:BomLine) {
    void apply([{kind:'addManualComponent',attributes:{
      designator:row.references[0] ?? '',
      value:row.value,
      footprint:row.footprint,
      description:row.fields['Description'] ?? row.fields['描述'] ?? originalMpn(row),
      ...(row.fields['MPN']===undefined?{}:{mpn:row.fields['MPN']}),
      ...(row.fields['Manufacturer']===undefined?{}:{manufacturer:row.fields['Manufacturer']}),
      dnp:row.dnp,
      qtyPerAssembly:Math.max(1,row.quantity),
    }}])
  }

  function edit(row:BomLine, next:BomLine) {
    const entry = view?.rows.find(candidate => candidate.key===rowKey(row))
    const component = entry?.components.find(member => member.source==='manual')
    if (component===undefined) { setMessage(t('mfg.bomEditInSchematic')); return }
    void apply([{kind:'editManualComponent',componentId:component.componentId,attributes:attributesOf(next)}])
  }

  function choose(entry:BomViewRow|undefined, part:Candidate) {
    if (entry?.item===undefined) return
    const item = entry.item.procurementItemId
    void apply([
      {kind:'setPurchase',procurementItemId:item,purchase:purchaseOf(part,entry)},
      {kind:'confirmPurchase',procurementItemId:item},
    ])
  }

  function nominate(entry:BomViewRow|undefined, part:Candidate, results:Candidate[]) {
    if (entry?.item===undefined) return
    const item = entry.item.procurementItemId
    void apply([
      {kind:'setCandidates',procurementItemId:item,candidates:results},
      {kind:'setPurchase',procurementItemId:item,purchase:purchaseOf(part,entry)},
    ])
  }

  async function prepare(){
    setOrdering(true); setBlockers([]); setOrderUrl(''); setSnapshot(undefined)
    setMessage(t('mfg.bomPreparing'))
    try {
      const result = await prepareBomOrder({session,cwd,assemblyQty:quantity},new AbortController().signal)
      setSnapshot(result.snapshot)
      setMessage(t('mfg.bomReady'))
    } catch (error) {
      if (error instanceof BomRequestError && error.blockers!==undefined) {
        setBlockers(error.blockers)
        setMessage('')
      } else fail(error)
    } finally { setOrdering(false) }
  }

  async function submit(){
    if (snapshot===undefined) return
    setOrdering(true)
    try {
      const result = await submitBomOrder({session,cwd,snapshotId:snapshot.snapshotId},new AbortController().signal)
      setOrderUrl(result.orderUrl)
      setMessage(result.message)
      setSnapshot(undefined)
    } catch (error) { fail(error) } finally { setOrdering(false) }
  }

  const part = rows.find(r=>!r.manual && boardReferences(r).some(ref=>ref.toUpperCase()===reference.toUpperCase()))
  return <section className="ew-manufacture" data-manufacturing-tab={tab}>
    <header className="ew-pricing"><label>{t('mfg.assemblies')} <input type="number" min="1" max="100000" value={quantity} onChange={e=>{
      const n=e.target.valueAsNumber
      if(Number.isSafeInteger(n) && n>=1 && n<=100000 && n!==quantity){
        void apply([{kind:'setAssemblyQty',value:n}])
        setQueried(false); setQuotes({pcb:UNQUOTED,smt:UNQUOTED})
      }
    }} disabled={saving || loading}/> {t('mfg.sets')}</label><button onClick={queryPrices} disabled={loading || querying || ordering || !rows.length && !board}>{busy?t('mfg.matchingParts'):t('mfg.queryHuaqiuPrices')}</button>
      <button disabled={!board || ordering || rows.length===0} onClick={prepare}>{ordering?t('mfg.bomPreparing'):t('mfg.quoteAndOrder')}</button></header>
    <dl className="ew-prices" aria-label={t('mfg.quotesForThisBatch')}>
      <div><dt>{t('mfg.bomPurchase')}</dt><dd>{total}</dd>{summary.lines>0 && <small>{summary.covered}/{summary.lines} {t('mfg.linesPriced')}</small>}</div>
      <div><dt>{t('mfg.barePcb')}</dt><dd>{quotes.pcb}</dd></div><div><dt>{t('mfg.smtAssembly')}</dt><dd>{quotes.smt}</dd></div>
    </dl>
    {tab!=='BOM' ? <FabricationFiles key={tab+board} tab={tab} board={board}/> : <>
      {message && <p role="status">{message}</p>}
      {blockers.length>0 && <div role="alert" className="ew-bom-blockers"><b>{t('mfg.bomBlockers')}</b><ul>
        {blockers.map(blocker=><li key={blocker.code+blocker.designators.join(',')}>{blocker.designators.join(', ')||blocker.code} — {translateMessage(blocker.message)}</li>)}
      </ul></div>}
      {snapshot!==undefined && <div role="status" className="ew-bom-order">
        <span>{snapshot.bomRows.length} {t('mfg.linesPriced')} · {snapshot.positions.length} {t('mfg.partReference')} · {t('mfg.bomRevision')} {snapshot.documentRevision}</span>
        <button onClick={submit} disabled={ordering}>{t('mfg.bomPlaceOrder')}</button>
      </div>}
      {orderUrl!=='' && <p role="status"><a href={orderUrl} target="_blank" rel="noreferrer">{orderUrl}</a></p>}
      <div className="ew-files">
        <button onClick={()=>{const controller=new AbortController();load(controller.signal,true)}} disabled={loading || saving || ordering}>{loading?t('mfg.querying'):t('mfg.bomRefresh')}</button>
        <button disabled={!rows.length || querying} onClick={()=>downloadBom(path,bomCsv(rows,matches,quantity,payload?.document.designUpdatedAt??''))}>{t('mfg.exportCsv')}</button>
        <span role="status">{saving?t('mfg.saving'):payload===undefined?t('mfg.bomNeverSynced'):`${t('mfg.bomRevision')} ${revision}${payload.document.designUpdatedAt===undefined?'':' · '+new Date(payload.document.designUpdatedAt).toLocaleString(intlLocale())}`}</span>
        {view!==undefined && view.pendingConfirmation>0 && <span role="status">{view.pendingConfirmation} {t('mfg.bomPendingConfirm')}</span>}
      </div>
      <BomGrid rows={rows} matches={matches} quantity={quantity} reference={reference} busy={busy} summary={summary}
        select={select} editable={editable} add={editable ? add : undefined}
        choose={(key,part)=>choose(view?.rows.find(entry=>entry.key===key),part)}
        nominate={(key,part,results)=>nominate(view?.rows.find(entry=>entry.key===key),part,results)}
        edit={edit}/>
      {view!==undefined && view.unresolved.length>0 && <section className="ew-bom-unresolved" aria-label={t('mfg.bomUnresolved')}>
        <h4>{t('mfg.bomUnresolved')}</h4>
        <ul>{view.unresolved.map(change=><li key={change.extractedKey}>
          <b>{change.designator||change.extractedKey}</b> <span>{change.detail}</span>
          <button onClick={()=>void apply([{kind:'resolveComponent',extractedKey:change.extractedKey}])}>{t('mfg.bomResolveAsNew')}</button>
          {change.candidateComponentIds.map(id=>{
            const designator = view.rows.flatMap(entry=>entry.components).find(member=>member.componentId===id)?.attributes.designator ?? id
            return <button key={id} onClick={()=>void apply([{kind:'resolveComponent',extractedKey:change.extractedKey,componentId:id}])}>{t('mfg.bomMergeInto')} {designator}</button>
          })}
        </li>)}</ul>
      </section>}
      {part && <footer><label>{t('bom.ref')} <select aria-label={t('mfg.partReference')} value={reference} onChange={e=>select(e.target.value)}>{boardReferences(part).map(ref=><option key={ref}>{ref}</option>)}</select></label>
        <span>{location || t('mfg.noPositionMatchedOnThe')}</span><button onClick={ask}>{t('mfg.askAssistant')}</button></footer>}
    </>}
  </section>
}

/** A grid row's attributes, for the manual-edit operation. */
function attributesOf(row: BomLine) {
  return {
    designator: row.references[0] ?? '',
    value: row.value,
    footprint: row.footprint,
    description: row.fields['Description'] ?? row.fields['描述'] ?? originalMpn(row),
    ...(row.fields['MPN']===undefined?{}:{mpn:row.fields['MPN']}),
    ...(row.fields['Manufacturer']===undefined?{}:{manufacturer:row.fields['Manufacturer']}),
    dnp: row.dnp,
    qtyPerAssembly: Math.max(1,row.quantity),
  }
}

/** A chosen candidate as a purchase selection, priced for the current demand. */
function purchaseOf(part: Candidate, entry: BomViewRow) {
  const priced = bestOffer(part, Math.max(1, entry.group.demand))
  return {
    manufacturerId: part.manufacturerId,
    manufacturer: part.manufacturer,
    mpn: part.mpn,
    ...(part.huaqiuPn===undefined?{}:{hqpn:part.huaqiuPn}),
    ...(priced?.offer.vendor===undefined?{}:{supplier:priced.offer.vendor}),
    ...(priced?.offer.sku===undefined?{}:{supplierPn:priced.offer.sku}),
    ...(priced===undefined?{}:{unitPrice:priced.unit,currency:'CNY'}),
    ...(priced?.offer.moq===undefined?{}:{moq:priced.offer.moq}),
    ...(part.package===undefined?{}:{package:part.package}),
    ...(part.description===undefined?{}:{description:part.description}),
  }
}

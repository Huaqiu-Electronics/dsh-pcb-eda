import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { intlLocale, t, translateMessage } from './i18n'
import { useLocale } from './use-locale'
import { BomGrid } from './BomGrid'
import { FabricationFiles } from './FabricationFiles'
import { bomCsv, downloadBom } from './bom-export'
import { boardReferences, originalMpn, referencesLabel, rowKey, type BomLine } from './bom-rows'
import { basket, bestOffer, manufacturingRequest, type Candidate, type MatchTable } from './procurement'
import type { BomPayload } from './bom/payload'
import { toView, type BomViewRow } from './bom/view'
import { applyBom, BomRequestError, readBom, searchBomItem, subscribeBomCommits, syncBom } from './bom/client'
import type { BomOperationInput } from './bom/operations'
import { basename } from './files'
import {
  loadOrderConfig, messageOf, placeOrder, placeSmtOrder,
  type BoardFactsInfo, type OrderConfigInfo,
} from '../../dsh-hardware-ui/src/client/transport'
import { openOrderPage } from '../../dsh-hardware-ui/src/client/order-page'

export const manufacturingTabs = ['BOM','Gerber','坐标文件'] as const
export type ManufacturingTab = typeof manufacturingTabs[number]
type OrderKind = 'pcb' | 'smt'
interface Props {
  tab:ManufacturingTab; path:string; board:string; boardKey?:string; cwd:string; session:string; reference:string; location?:string
  select:(v:string)=>void; ask:()=>void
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
  const factTipId = useId()
  const [payload,setPayload] = useState<BomPayload>()
  const [loading,setLoading]=useState(!!path)
  const [message,setMessage] = useState('')
  const [busy,setBusy] = useState(false)
  const [saving,setSaving] = useState(false)
  const [quotes,setQuotes] = useState({pcb:UNQUOTED,smt:UNQUOTED})
  const [facts,setFacts] = useState<BoardFactsInfo>()
  const [orderKind,setOrderKind] = useState<OrderKind>()
  const [orderConfig,setOrderConfig] = useState<OrderConfigInfo|null>()
  const [placingOrder,setPlacingOrder] = useState(false)
  const placingOrderRef = useRef(false)
  const [orderError,setOrderError] = useState('')
  const [placedOrder,setPlacedOrder] = useState<{kind:OrderKind;url:string}>()
  const [queried,setQueried] = useState(false)
  /**
   * The row the sweep is on, and how many rows it will visit.
   *
   * The search runs one row at a time because each answer bumps the revision the
   * next request is checked against. That makes the sweep observable: the panel can
   * name the row in flight and count its place in the queue instead of showing one
   * opaque "matching" state over every unquoted row at once.
   */
  const [progress,setProgress] = useState<{done:number;total:number;key:string;refs:string}>()

  const view = useMemo(() => payload===undefined ? undefined : toView(payload.document,payload.groups), [payload])
  const rows = view?.lines ?? []
  const matches: MatchTable = view?.matches ?? {}
  const quantity = payload?.document.assemblyQty ?? 5
  const revision = payload?.document.revision ?? 0
  const summary = useMemo(()=>basket(rows,matches,quantity),[rows,matches,quantity])
  const editable = payload!==undefined && !loading && !busy && !saving
  /**
   * The revision the panel is showing, read by `apply` without a render closure.
   *
   * A batch must be sent against the newest revision this panel knows about, not the
   * one a click was rendered with: the agent edits the same document, and a stale
   * base would be refused as a conflict even though the click was perfectly valid.
   */
  const latestRevision = useRef(0)
  /** The project the panel is showing, so a commit for another one is ignored. */
  const latestProject = useRef('')
  const adopt = useCallback((next:BomPayload) => {
    latestRevision.current = next.document.revision
    latestProject.current = next.document.projectPath
    setPayload(next)
  },[])

  /** One place that turns a request failure into something the panel can show. */
  const fail = useCallback((error:unknown) => {
    const problem = error instanceof BomRequestError ? error : undefined
    if (problem?.payload !== undefined) adopt(problem.payload)
    if (problem?.code === 'conflict') {
      // `apply` already replays a batch once; reaching here means the document kept
      // moving, so say what happened instead of pretending nothing did.
      setMessage(t('mfg.theBomChangedElsewhere'))
      return
    }
    setMessage(translateMessage(error instanceof Error ? error.message : String(error)))
  },[t,adopt])

  const load = useCallback((signal:AbortSignal, sync:boolean) => {
    setLoading(true)
    const request = sync ? syncBom({session,cwd},signal) : readBom({session,cwd},signal)
    request.then(next => {
      if (signal.aborted) return
      if (next?.document===undefined) throw new Error(t('mfg.theBomDataFormatIs'))
      adopt(next)
      setMessage(next.warning ?? (next.document.components.length===0 ? t('mfg.bomNoComponents') : ''))
    }).catch(error => { if (!signal.aborted) fail(error) }).finally(() => { if (!signal.aborted) setLoading(false) })
  },[session,cwd,fail,adopt,t])

  useEffect(() => {
    if (!path) { setMessage(t('mfg.selectASchematicToGenerate')); return }
    const controller = new AbortController()
    load(controller.signal,true)
    return () => controller.abort()
  },[path,load])

  /**
   * Follow the document while the panel is open.
   *
   * The agent edits the same BOM through the same store as the grid, and the Host
   * announces every commit; this reads the revision the panel is missing instead of
   * showing whatever it happened to read at mount. Three cases are deliberately not
   * a reload: another project's commit, this panel's own write (already adopted from
   * the response), and a revision the panel has already seen. The read is quiet — no
   * spinner, no message — because nothing the user did caused it.
   */
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    const reread = () => {
      readBom({session,cwd},controller.signal).then(next => {
        if (!controller.signal.aborted && next?.document!==undefined) adopt(next)
      }).catch(() => { /* the next commit, or the read on focus, catches up */ })
    }
    const stop = subscribeBomCommits(commit => {
      if (commit.projectPath!==latestProject.current) return
      if (commit.revision<=latestRevision.current) return
      reread()
    })
    // A dropped stream (Host restart, laptop asleep) is cheap to resynchronize on
    // the one event that says the panel is visible again.
    const onVisible = () => { if (globalThis.document?.visibilityState==='visible') reread() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { controller.abort(); stop(); document.removeEventListener('visibilitychange', onVisible) }
  },[path,session,cwd,adopt])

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

  /**
   * Apply a batch against the newest revision this panel has seen.
   *
   * A `conflict` refusal means the document moved on under us — the agent edited it,
   * another window did, or a search replayed with it. The server answers with the
   * current document, so the batch is replayed once on top of it rather than being
   * dropped: every operation names its target by id, so a replay cannot double-apply
   * anything. Without this, picking a part from a search dialog silently did nothing
   * whenever the revision had moved, which is exactly the click the user made.
   */
  const apply = useCallback(async (operations:BomOperationInput[], signal?:AbortSignal) => {
    if (payload===undefined) return
    setSaving(true)
    try {
      for (let attempt=0; ; attempt++) {
        try {
          const next = await applyBom({session,cwd,baseRevision:latestRevision.current},operations,signal ?? new AbortController().signal)
          adopt(next)
          setMessage('')
          return
        } catch (error) {
          const stale = error instanceof BomRequestError && error.code==='conflict' && error.payload!==undefined
          if (attempt>0 || !stale) throw error
          adopt((error as BomRequestError).payload!)
        }
      }
    } catch (error) { fail(error) } finally { setSaving(false) }
  },[payload,session,cwd,fail,adopt])

  /** Read the board facts the Bare PCB hover card lists; no packaging or upload. */
  useEffect(() => {
    setFacts(undefined)
    if (!board) return
    const controller = new AbortController()
    manufacturingRequest<{facts:BoardFactsInfo}>('facts',{path:board},controller.signal)
      .then(result => { if (!controller.signal.aborted) setFacts(result.facts) })
      .catch(() => { /* the hover card stays hidden when the board cannot be read */ })
    return () => controller.abort()
  },[board])

  /** Ask the order service whether this account can place an order, when the dialog opens. */
  useEffect(() => {
    if (orderKind === undefined) return
    let live = true
    setOrderConfig(undefined)
    setOrderError('')
    loadOrderConfig()
      .then(config => { if (live) setOrderConfig(config) })
      .catch(() => { if (live) setOrderConfig(null) })
    return () => { live = false }
  },[orderKind])

  const total = summary.covered ? money(summary.total)+(summary.covered<summary.lines?t('mfg.partial'):'') : t('mfg.noQuotedItemsYet')
  const querying = busy || quotes.pcb===QUERYING || quotes.smt===QUERYING
  const canOrder = Boolean(board) && payload!==undefined && !saving

  function openOrder(kind:OrderKind) {
    if (!canOrder) return
    setPlacedOrder(undefined)
    setOrderError('')
    setOrderKind(kind)
  }

  function closeOrder() {
    if (placingOrderRef.current) return
    setOrderKind(undefined)
    setOrderError('')
  }

  /**
   * Place the order from the panel itself through the same endpoints the Order
   * destination uses, then show its page in the built-in Browser tab.
   */
  async function submitOrder() {
    if (orderKind === undefined || placingOrderRef.current) return
    if (!board) { setOrderError(t('mfg.selectABoardFile')); return }
    const kind = orderKind
    placingOrderRef.current = true
    setPlacingOrder(true)
    setOrderError('')
    try {
      const placed = kind === 'pcb'
        ? await placeOrder('pcb', { path: board, cwd, session, quantity })
        : await placeSmtOrder({ board, cwd, session, quantity })
      setPlacedOrder({ kind, url: placed.orderUrl })
      setOrderKind(undefined)
      openOrderPage(placed.orderUrl)
    } catch (error) {
      setOrderError(messageOf(error))
    } finally {
      placingOrderRef.current = false
      setPlacingOrder(false)
    }
  }

  /**
   * Search the catalogue for every item that has no purchase yet.
   *
   * Sequential on purpose: each search records its candidates, which bumps the
   * revision, so a parallel sweep would fight its own optimistic checks.
   */
  async function queryPrices() {
    if (view===undefined || payload===undefined) return
    const signal = new AbortController().signal
    const targets:{id:string;key:string;refs:string}[] = []
    for (const entry of view.rows) {
      const item = entry.item
      if (entry.row.dnp || item===undefined) continue
      if (item.purchase!==null && item.needsConfirmation!==true) continue
      targets.push({id:item.procurementItemId,key:entry.key,refs:referencesLabel(entry.row)})
    }
    setBusy(true); setQueried(true); setMessage('')
    try {
      let current = payload
      for (const [done,target] of targets.entries()) {
        setProgress({done,total:targets.length,key:target.key,refs:target.refs})
        const answer = await searchBomItem(
          {session,cwd,baseRevision:current.document.revision},
          target.id,
          signal,
        )
        if (answer.payload!==undefined) { current = answer.payload; adopt(answer.payload) }
      }
    } catch (error) { fail(error) } finally { setBusy(false); setProgress(undefined) }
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
    if (entry?.item===undefined) { setMessage(t('mfg.theRowVanishedFromTheBom')); return }
    const item = entry.item.procurementItemId
    void apply([
      {kind:'setPurchase',procurementItemId:item,purchase:purchaseOf(part,entry)},
      {kind:'confirmPurchase',procurementItemId:item},
    ])
  }

  function nominate(entry:BomViewRow|undefined, part:Candidate, results:Candidate[]) {
    if (entry?.item===undefined) { setMessage(t('mfg.theRowVanishedFromTheBom')); return }
    const item = entry.item.procurementItemId
    void apply([
      {kind:'setCandidates',procurementItemId:item,candidates:results},
      {kind:'setPurchase',procurementItemId:item,purchase:purchaseOf(part,entry)},
    ])
  }

  const part = rows.find(r=>!r.manual && boardReferences(r).some(ref=>ref.toUpperCase()===reference.toUpperCase()))
  return <section className="ew-manufacture" data-manufacturing-tab={tab}>
    <header className="ew-pricing"><label>{t('mfg.assemblies')} <input type="number" min="1" max="100000" value={quantity} onChange={e=>{
      const n=e.target.valueAsNumber
      if(Number.isSafeInteger(n) && n>=1 && n<=100000 && n!==quantity){
        void apply([{kind:'setAssemblyQty',value:n}])
        setQueried(false); setQuotes({pcb:UNQUOTED,smt:UNQUOTED})
      }
    }} disabled={saving || loading}/> {t('mfg.sets')}</label><button onClick={queryPrices} disabled={loading || querying || !rows.length && !board}>{t('mfg.queryHuaqiuPrices')}</button>
      {progress && <span className="ew-query-progress" role="status">
        {/* Decorative: the sentence beside it says the same thing, once. */}
        <progress max={progress.total} value={progress.done} aria-hidden="true"/>
        <span className="ew-query-progress-row" title={progress.refs}>
          {t('mfg.matchingProgress',{refs:progress.refs,current:progress.done+1,total:progress.total})}
        </span>
      </span>}</header>
    <dl className="ew-prices" aria-label={t('mfg.quotesForThisBatch')}>
      <div className="ew-price-card" data-kind="bom">
        <dt><span>{t('mfg.bomPurchase')}</span><span className="ew-price-badge">{t('mfg.badgeParts')}</span></dt>
        <dd className="ew-price-total">{total}</dd>
        {summary.lines>0 && <small>{summary.covered}/{summary.lines} {t('mfg.linesPriced')}</small>}
        <p className="ew-price-hint">{t('mfg.bomPurchaseHint')}</p>
      </div>
      <div className="ew-price-card" data-kind="pcb">
        <dt><span className="ew-price-badge" data-kind="pcb">PCB</span><span>{t('mfg.barePcb')}</span></dt>
        <dd className="ew-price-quote">{quotes.pcb}</dd>
        {board && <small className="ew-price-meta" title={board}>{basename(board)}</small>}
        <div className="ew-price-params">
          <span className="ew-price-factcue" tabIndex={0} aria-describedby={facts ? factTipId : undefined}>{t('mfg.hoverPcbFacts')}</span>
          {facts && <div className="ew-price-popover" role="tooltip" id={factTipId}>
            <strong>{t('mfg.factsTitle')}</strong>
            <div className="ew-price-facts">
              <div><small>{t('mfg.factLayers')}</small><span>{t('mfg.factLayersValue',{layers:facts.layers})}</span></div>
              <div><small>{t('mfg.factOutline')}</small><span>{`${facts.widthMm.toFixed(1)} × ${facts.heightMm.toFixed(1)} mm`}</span></div>
              <div><small>{t('mfg.factThickness')}</small><span>{`${facts.thicknessMm.toFixed(2)} mm`}</span></div>
              <div><small>{t('mfg.factMinTrace')}</small><span>{facts.minTrackMm===undefined ? t('mfg.factDefault') : `${facts.minTrackMm.toFixed(2)} mm`}</span></div>
              <div><small>{t('mfg.factMinDrill')}</small><span>{facts.minViaDrillMm===undefined ? t('mfg.factDefault') : `${facts.minViaDrillMm.toFixed(2)} mm`}</span></div>
              <div><small>{t('mfg.factOuterCopper')}</small><span>{`${facts.outerOz ?? 1} oz`}</span></div>
            </div>
          </div>}
        </div>
        <button type="button" className="ew-price-order" data-order-kind="pcb" disabled={!canOrder} onClick={()=>openOrder('pcb')}>{t('mfg.orderPcb')}</button>
      </div>
      <div className="ew-price-card" data-kind="smt">
        <dt><span className="ew-price-badge" data-kind="smt">PCBA</span><span>{t('mfg.smtAssembly')}</span></dt>
        <dd className="ew-price-quote">{quotes.smt}</dd>
        <p className="ew-price-hint">{t('mfg.smtCellHint')}</p>
        <button type="button" className="ew-price-order" data-order-kind="smt" disabled={!canOrder} onClick={()=>openOrder('smt')}>{t('mfg.orderSmt')}</button>
      </div>
    </dl>
    {placedOrder && <p className="ew-order-placed" role="status">
      <span>{placedOrder.kind==='pcb' ? t('mfg.pcbOrderPlaced') : t('mfg.smtOrderPlaced')}</span>
      <button type="button" onClick={()=>openOrderPage(placedOrder.url)}>{t('mfg.openOrderPage')}</button>
    </p>}
    {tab!=='BOM' ? <FabricationFiles key={tab+board} tab={tab} board={board}/> : <>
      {message && <p role="status">{message}</p>}
      <div className="ew-files">
        <button onClick={()=>{const controller=new AbortController();load(controller.signal,true)}} disabled={loading || saving}>{loading?t('mfg.querying'):t('mfg.bomRefresh')}</button>
        <button disabled={!rows.length || querying} onClick={()=>downloadBom(path,bomCsv(rows,matches,quantity,payload?.document.designUpdatedAt??''))}>{t('mfg.exportCsv')}</button>
        <span role="status">{saving?t('mfg.saving'):payload===undefined?t('mfg.bomNeverSynced'):`${t('mfg.bomRevision')} ${revision}${payload.document.designUpdatedAt===undefined?'':' · '+new Date(payload.document.designUpdatedAt).toLocaleString(intlLocale())}`}</span>
        {view!==undefined && view.pendingConfirmation>0 && <span role="status">{view.pendingConfirmation} {t('mfg.bomPendingConfirm')}</span>}
      </div>
      <BomGrid rows={rows} matches={matches} quantity={quantity} reference={reference} matching={progress?.key} summary={summary}
        select={select} editable={editable} add={editable ? add : undefined}
        choose={(key,part)=>choose(view?.rows.find(entry=>entry.key===key),part)}
        nominate={(key,part,results)=>nominate(view?.rows.find(entry=>entry.key===key),part,results)}
        edit={edit}/>
      {part && <footer><label>{t('bom.ref')} <select aria-label={t('mfg.partReference')} value={reference} onChange={e=>select(e.target.value)}>{boardReferences(part).map(ref=><option key={ref}>{ref}</option>)}</select></label>
        <span>{location || t('mfg.noPositionMatchedOnThe')}</span><button onClick={ask}>{t('mfg.askAssistant')}</button></footer>}
    </>}
    {orderKind && <OrderDialog kind={orderKind} board={board} quantity={quantity}
      estimate={orderKind==='pcb' ? quotes.pcb : quotes.smt} config={orderConfig}
      submitting={placingOrder} error={orderError} onCancel={closeOrder} onSubmit={()=>{void submitOrder()}}/>}
  </section>
}

interface OrderDialogProps {
  kind:OrderKind; board:string; quantity:number; estimate:string
  config:OrderConfigInfo|null|undefined; submitting:boolean; error:string
  onCancel:()=>void; onSubmit:()=>void
}

/** The small confirmation shown before a PCB or PCBA order is placed in-panel. */
function OrderDialog({kind,board,quantity,estimate,config,submitting,error,onCancel,onSubmit}:OrderDialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal()
    } else dialog.setAttribute('open','')
    return () => { if (typeof dialog.close === 'function' && dialog.open) dialog.close() }
  },[])
  const checking = config === undefined
  const needsSignIn = config?.hasToken === false
  const title = kind==='pcb' ? t('mfg.orderPcbTitle') : t('mfg.orderSmtTitle')
  return <dialog ref={ref} className="ew-order-dialog" data-kind={kind} aria-labelledby={titleId}
    onCancel={event=>{ event.preventDefault(); if (!submitting) onCancel() }}
    onClick={event=>{ if (event.target===ref.current && !submitting) onCancel() }}>
    <div className="ew-order-dialog-head">
      <h3 id={titleId}><span className="ew-order-dot" aria-hidden="true"/>{title}</h3>
      <button type="button" className="ew-order-close" aria-label={t('mfg.close')} disabled={submitting} onClick={onCancel}>×</button>
    </div>
    <div className="ew-order-dialog-body">
      <dl className="ew-order-summary">
        <div><dt>{t('common.boardFile')}</dt><dd title={board}>{basename(board)}</dd></div>
        <div><dt>{t('mfg.quantityLabel')}</dt><dd>{kind==='pcb' ? t('mfg.quantityPcs',{count:quantity}) : t('mfg.quantitySets',{count:quantity})}</dd></div>
        <div><dt>{t('mfg.serviceType')}</dt><dd>{kind==='pcb' ? t('mfg.pcbService') : t('mfg.smtService')}</dd></div>
        <div className="ew-order-summary-total"><dt>{t('mfg.estimatedTotal')}</dt><dd>{estimate}</dd></div>
      </dl>
      <p className="ew-order-dialog-desc">{t('mfg.orderDialogDesc')}</p>
      {needsSignIn && <p className="ew-order-dialog-warn" role="status">{t('mfg.signInToOrder')}</p>}
      {error && <p className="ew-order-dialog-error" role="alert">{error}</p>}
    </div>
    <div className="ew-order-dialog-actions">
      <button type="button" disabled={submitting} onClick={onCancel}>{t('mfg.cancel')}</button>
      <button type="button" className="ew-order-submit" disabled={submitting || checking || needsSignIn} onClick={onSubmit}>
        {submitting ? t('mfg.submittingOrder') : kind==='pcb' ? t('mfg.orderPcbDirectly') : t('mfg.orderSmtDirectly')}
      </button>
    </div>
  </dialog>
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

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
import {
  messageOf, placeOrder, placeSmtOrder,
  type BoardFactsInfo,
} from '../../dsh-hardware-ui/src/client/transport'
import { openOrderPage } from '../../dsh-hardware-ui/src/client/order-page'
import type { WorkspaceModels } from './Mechanical'

export const manufacturingTabs = ['BOM','Gerber','坐标文件','order'] as const
export type ManufacturingTab = typeof manufacturingTabs[number]
export type OrderStatusTone = 'idle' | 'warn' | 'info' | 'ok'
type OrderKind = 'pcb' | 'smt'
interface Props {
  tab:ManufacturingTab; path:string; board:string; boardKey?:string; cwd:string; session:string; reference:string; location?:string
  select:(v:string)=>void; openMech?:()=>void
  recordDraft?:import('./Workbench').Face['recordDraft']
  navigate?:(tab:ManufacturingTab)=>void
  openOrder?:(mode:'3d-print'|'cnc',models:Model[],preset:string)=>void
  filterRef?:string
  onStatus?:(status:string,tone?:OrderStatusTone)=>void
  files?:WorkspaceModels; projectName?:string
}
type Model = {path:string; name:string}
const MECH_PART_EXTENSIONS=new Set(['stl','step','stp'])
/** Pills rendered in the collapsed shared picker strip. */
const MECH_PILL_CAP = 3
/** Projects with at most this many models start with every file selected. */
const MECH_AUTO_SELECT_LIMIT = 5
/** Count orderable mechanical models (.stl/.step/.stp) across the session workspace. */
async function findMechanicalParts(files:WorkspaceModels,session:string,signal:AbortSignal):Promise<Model[]>{
  const models:Model[]=[]
  const paths=new Set<string>()
  const pending=['.']
  while(pending.length){
    signal.throwIfAborted()
    await Promise.all(pending.splice(-4).map(async path=>{
      const listed=await files.list(session,path,signal)
      if(!listed.ok){
        if(path==='.')throw new Error(listed.error.message??t('mechOrder.mechanicalPartsScanFailed'))
        return
      }
      for(const entry of listed.value.entries){
        const child=path==='.'?entry.name:path.replace(/[/\\]+$/,'')+'/'+entry.name
        if(entry.type==='directory'){
          if(['.git','node_modules'].includes(entry.name))continue
          pending.push(child)
        }else if(entry.type==='file'){
          const dot=entry.name.lastIndexOf('.')
          const extension=dot===-1?'':entry.name.slice(dot+1).toLowerCase()
          const key=child.toLowerCase()
          if(MECH_PART_EXTENSIONS.has(extension) && !paths.has(key)){paths.add(key);models.push({path:child,name:entry.name})}
        }
      }
    }))
  }
  // The same model is often copied into several folders (design export, mech
  // draft, release): one entry per file name keeps the order pills and the
  // 3D / CNC order list from repeating the same part three times.
  const names=new Set<string>()
  const unique:Model[]=[]
  for(const model of models.sort((a,b)=>a.path.localeCompare(b.path))){
    const key=model.name.toLowerCase()
    if(names.has(key))continue
    names.add(key)
    unique.push(model)
  }
  return unique
}
const money = (n:number, digits=2) => '¥'+n.toLocaleString(intlLocale(),{minimumFractionDigits:2,maximumFractionDigits:digits})

/**
 * The BOM tab.
 *
 * Reads one persistent document from `BomStore` and writes through the same
 * operations an agent uses, so there is no Save button: a change is durable when the
 * operation succeeds, and a change made by the agent appears here on the next read.
 */
export function Manufacture({tab,path,board,boardKey=board,cwd,session,reference,location,select,openMech,files,projectName,navigate,openOrder,filterRef,onStatus,recordDraft}:Props) {
  useLocale()
  const QUERYING = t('mfg.querying'), UNQUOTED = t('mfg.notSearched')
  const factTipId = useId()
  const [payload,setPayload] = useState<BomPayload>()
  const [loading,setLoading]=useState(!!path)
  const [message,setMessage] = useState('')
  const [busy,setBusy] = useState(false)
  const [saving,setSaving] = useState(false)
  const [quotes,setQuotes] = useState({pcb:UNQUOTED,smt:UNQUOTED})
  const [facts,setFacts] = useState<BoardFactsInfo>()
  const [placingKind,setPlacingKind] = useState<OrderKind>()
  const placingOrderRef = useRef(false)
  const [orderError,setOrderError] = useState('')
  const [placedOrder,setPlacedOrder] = useState<{kind:OrderKind;url:string}>()
  const [queryId,setQueryId] = useState(0)
  const [placements,setPlacements]=useState<number>()
  const [isQuerying,setIsQuerying]=useState(false)
  const [smtFee,setSmtFee] = useState<number>()
  const [pcbReady,setPcbReady] = useState(false)
  const [feedback,setFeedback] = useState('')
  const matching = useRef<AbortController>()
  const loadingRequest=useRef<AbortController>()
  useEffect(()=>()=>{
    matching.current?.abort()
    loadingRequest.current?.abort()
  },[])
  useEffect(()=>{
    if(!feedback)return
    const timer=setTimeout(()=>setFeedback(''),3500)
    return ()=>clearTimeout(timer)
  },[feedback])
  const [mechParts,setMechParts] = useState<{status:'idle'|'loading'|'ready'|'error';models:Model[]}>({status:'idle',models:[]})
  const [mechSelected,setMechSelected] = useState(0)
  const hasMechLink=openMech!==undefined
  useEffect(()=>{
    if(!hasMechLink || tab!=='order')return
    if(!files){setMechParts({status:'error',models:[]});return}
    const controller=new AbortController()
    setMechParts({status:'loading',models:[]})
    findMechanicalParts(files,session,controller.signal).then(models=>{
      if(!controller.signal.aborted)setMechParts({status:'ready',models})
    }).catch(()=>{
      if(!controller.signal.aborted)setMechParts({status:'error',models:[]})
    })
    return ()=>controller.abort()
  },[files,session,hasMechLink,tab])
  const mechProject=projectName ?? cwd.split(/[/\\]+/u).filter(Boolean).pop() ?? ''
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
    if(next.document.projectPath===latestProject.current && next.document.revision<latestRevision.current)return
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

  const load = useCallback((sync:boolean) => {
    loadingRequest.current?.abort()
    const controller=new AbortController()
    loadingRequest.current=controller
    const {signal}=controller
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
    load(true)
    return () => loadingRequest.current?.abort()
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
    if (!queryId || !board) {
      setIsQuerying(false)
      setQuotes({pcb:UNQUOTED,smt:UNQUOTED})
      setPcbReady(false)
      setSmtFee(undefined)
      setPlacements(undefined)
      return
    }
    setIsQuerying(true)
    setPlacements(undefined)
    const ctrl = new AbortController()
    setQuotes({pcb:QUERYING,smt:QUERYING})
    setPcbReady(false); setSmtFee(undefined)
    const requests=(['pcb','smt'] as const).map(kind=>{
      return manufacturingRequest<{total:number;placementCount?:number}>(kind,{path:board,quantity},ctrl.signal).then(q=>{
        if (ctrl.signal.aborted) return
        if(kind==='pcb')setPcbReady(true)
        else {setSmtFee(q.total);setPlacements(q.placementCount)}
        setQuotes(prev=>({...prev,[kind]:money(q.total)}))
      }).catch(e=>{ if (!ctrl.signal.aborted) setQuotes(prev=>({...prev,[kind]:t('mfg.unquoted')+translateMessage(e instanceof Error ? e.message : String(e))})) })
    })
    void Promise.all(requests).then(()=>{if(!ctrl.signal.aborted)setIsQuerying(false)})
    return ()=>ctrl.abort()
  },[queryId,quantity,board])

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

  const total = summary.covered ? money(summary.total)+(summary.covered<summary.lines?t('mfg.partial'):'') : '—'

  const canOrder = Boolean(board) && !saving && !busy && !isQuerying && placingKind===undefined

  /**
   * Place the order from the panel itself through the same endpoints the Order
   * destination uses, then show its page in the built-in Browser tab.
   */
  async function placeOrderNow(kind:OrderKind) {
    if (!canOrder || placingOrderRef.current) return
    if (!board) { setOrderError(t('mfg.selectABoardFile')); return }
    placingOrderRef.current = true
    setPlacingKind(kind)
    setOrderError('')
    setPlacedOrder(undefined)
    try {
      const placed = kind === 'pcb'
        ? await placeOrder('pcb', { path: board, cwd, session, quantity })
        : await placeSmtOrder({ board, cwd, session, ...(payload ? { quantity } : {}) })
      recordDraft?.(session,kind==='pcb'?'pcb':'pcba',board.split(/[/\\]/).pop()!,placed.snapshotId)
      setPlacedOrder({ kind, url: placed.orderUrl })
      openOrderPage(placed.orderUrl)
    } catch (error) {
      setOrderError(messageOf(error))
    } finally {
      placingOrderRef.current = false
      setPlacingKind(undefined)
    }
  }

  /**
   * Search the catalogue for every item that has no purchase yet.
   *
   * Sequential on purpose: each search records its candidates, which bumps the
   * revision, so a parallel sweep would fight its own optimistic checks.
   */
  function queryPrices(){
    setMessage('')
    setFeedback('')
    setQueryId(id=>id+1)
  }

  async function matchBomParts() {
    if (view===undefined || payload===undefined) return
    const controller = new AbortController()
    matching.current = controller
    const {signal} = controller
    const targets:{id:string;key:string;refs:string}[] = []
    for (const entry of view.rows) {
      const item = entry.item
      if (item===undefined) continue
      if (item.purchase!==null && item.needsConfirmation!==true) continue
      targets.push({id:item.procurementItemId,key:entry.key,refs:referencesLabel(entry.row)})
    }
    setBusy(true); setMessage('')
    try {
      let current = payload
      for (const [done,target] of targets.entries()) {
        setProgress({done,total:targets.length,key:target.key,refs:target.refs})
        const answer = await searchBomItem(
          {session,cwd,baseRevision:current.document.revision},
          target.id,
          signal,
        )
        if (signal.aborted) return
        if (answer.payload!==undefined) { current = answer.payload; adopt(answer.payload) }
      }
      setFeedback(t('studio.matchedDone'))
    } catch (error) {
      if(!signal.aborted)fail(error)
    } finally {
      if(!signal.aborted){setBusy(false); setProgress(undefined)}
    }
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
  const unmatched=view?.rows.filter(row=>!row.confirmed).length ?? 0
  const quoted=pcbReady && smtFee!==undefined
  const statusTone:OrderStatusTone=quoted?(unmatched?'warn':'ok'):unmatched?'warn':rows.length?'info':'idle'
  const status=quoted?t(unmatched?'studio.partial':'studio.quoted'):unmatched?t('studio.pending'):rows.length?t('studio.matched'):UNQUOTED
  useEffect(()=>onStatus?.(view===undefined?'':status,statusTone),[view,status,statusTone,onStatus])
  useEffect(()=>{
    if(quoted)setFeedback(t('studio.priceDone'))
  },[quoted])
  const matchButton=<button className={tab==='BOM'?'ew-primary':'ew-outline'} disabled={!editable || isQuerying || !unmatched}
    onClick={()=>matchBomParts()}>{busy?t('studio.matching'):t(unmatched?'studio.match':'studio.matched')} ({rows.length-unmatched}/{rows.length})</button>
  const matchProgress=progress && <span className="ew-query-progress" role="status">
    <progress max={progress.total} value={progress.done} aria-hidden="true"/>
    <span className="ew-query-progress-row" title={progress.refs}>
      {t('mfg.matchingProgress',{refs:progress.refs,current:progress.done+1,total:progress.total})}
    </span>
  </span>
  return <section className="ew-manufacture" data-manufacturing-tab={tab}>
    {feedback && <div role="status" className="ew-toast">{feedback}</div>}
    {tab==='order' && <>
    <header className="ew-pricing"><label>{t('mfg.assemblies')} <input type="number" min="1" max="100000" value={quantity} onChange={e=>{
      const n=e.target.valueAsNumber
      if(Number.isSafeInteger(n) && n>=1 && n<=100000 && n!==quantity){
        void apply([{kind:'setAssemblyQty',value:n}])
        setQueryId(0)
      }
    }} disabled={!editable || isQuerying}/> {t('mfg.sets')}</label>
      {matchButton}
      <button className="ew-primary" onClick={queryPrices} disabled={loading || busy || saving || isQuerying || !board}>{isQuerying?QUERYING:t('mfg.queryHuaqiuPrices')}</button>
      {matchProgress}
    </header>
    {message && <p role="status">{message}</p>}
    <header><strong>{t('studio.electronics')}</strong><small>{board.split(/[/\\]/).pop()} · {revision}</small>
      <button className="ew-link" onClick={()=>navigate?.('BOM')}>{t('studio.reviewBom')}</button>
    </header>
    <dl className="ew-prices" aria-label={t('mfg.quotesForThisBatch')}>
      <div className="ew-price-card" data-kind="bom">
        <dt><span>{t('mfg.bomPurchase')}</span><span className="ew-price-badge">{t('mfg.badgeParts')}</span></dt>
        <dd className="ew-price-total">{total}</dd>
        {summary.lines>0 && <small>{summary.covered}/{summary.lines} {t('mfg.linesPriced')}</small>}

      </div>
      <div className="ew-price-card" data-kind="pcb">
        <dt><span className="ew-price-badge" data-kind="pcb">PCB</span><span>{t('mfg.barePcb')}</span></dt>
        <dd className="ew-price-quote">{quotes.pcb}</dd>
        <div className="ew-price-params">
          <small>Gerber · {quantity} pcs</small>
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
        <button type="button" className="ew-price-order" data-order-kind="pcb" disabled={!canOrder} onClick={()=>{void placeOrderNow('pcb')}}>
          {placingKind==='pcb' ? t('mfg.submittingOrder') : t('mfg.orderPcb')}
        </button>
      </div>
      <div className="ew-price-card" data-kind="smt">
        <dt><span className="ew-price-badge" data-kind="smt">PCBA</span><span>{t('mfg.smtAssembly')}</span></dt>
        <dd className="ew-price-quote">{smtFee===undefined?quotes.smt:money(smtFee+summary.total)}</dd>
        <small>{t('common.placementFile')} · {quantity} {t('mfg.sets')}
          {placements!==undefined && <> · {placements} pts/board</>}
          {smtFee!==undefined && <> · {t('studio.fee')} {quotes.smt} + {t('mfg.bomPurchase')} {money(summary.total)}</>}
          {unmatched>0 && <> · {t('studio.excluded',{count:unmatched})}</>}
        </small>
        <button type="button" className="ew-price-order" data-order-kind="smt" disabled={!canOrder} onClick={()=>{void placeOrderNow('smt')}}>
          {placingKind==='smt' ? t('mfg.submittingOrder') : t('mfg.orderSmt')}
        </button>
      </div>
    </dl>
    {placedOrder && <p className="ew-order-placed" role="status">
      <span>{placedOrder.kind==='pcb' ? t('mfg.pcbOrderPlaced') : t('mfg.smtOrderPlaced')}</span>
      <button type="button" onClick={()=>openOrderPage(placedOrder.url)}>{t('mfg.openOrderPage')}</button>
    </p>}
    {orderError && <p className="ew-order-error" role="alert">{orderError}</p>}
    {openMech && <header><strong>{t('studio.mechanical')}</strong>
      {openOrder && mechParts.models.length>0 && <span className="ew-mech-selected">{t('mechOrder.selectedOf',{selected:mechSelected,total:mechParts.models.length})}</span>}
      <button className="ew-link" onClick={openMech}>{t('studio.inspect')}</button>
    </header>}
    {openMech && !(openOrder && mechParts.models.length>0) && <div className="ew-mech-link" data-has-parts={mechParts.status==='ready'&&mechParts.models.length>0}>
      <div className="ew-mech-link-text">
        {mechParts.status==='loading'
          ? <span>{t('mechOrder.detectingMechanicalParts')}</span>
          : mechParts.status==='ready'&&mechParts.models.length>0
            ? <><strong>{t('mechOrder.partsDetectedCount',{count:mechParts.models.length})}</strong><span>{t('mechOrder.partsDetectedIn',{project:mechProject})}</span></>
            : mechParts.status==='error'
              ? <span>{t('mechOrder.mechanicalPartsScanFailed')}</span>
              : <><strong>{t('mechOrder.noMechanicalPartsDetected')}</strong><span>{t('mechOrder.createMechanicalPartFirst')}</span></>}
      </div>
      {!openOrder && <button type="button" onClick={openMech}>{mechParts.status==='ready'&&mechParts.models.length>0?t('mechOrder.openMechTab'):t('mechOrder.openMechToCreate')}</button>}
    </div>}
    {openOrder && mechParts.models.length>0 && <MechanicalOrder models={mechParts.models} openOrder={openOrder} onSelectedChange={setMechSelected}/>}
    </>}
    {tab!=='order' && tab!=='BOM' && <div className="ew-fab-files">
      <FabricationFiles key={tab+board} tab={tab} board={board}/>
    </div>}
    <div hidden={tab!=='BOM'} className="ew-bom-page">
      {tab==='BOM' && message && <p role="status">{message}</p>}
      <div className="ew-files">
        {tab==='BOM' && matchButton}
        <button onClick={()=>load(true)} disabled={loading || saving || busy || isQuerying}>{loading?t('mfg.querying'):t('mfg.bomRefresh')}</button>
        <button disabled={!rows.length || isQuerying} onClick={()=>downloadBom(path,bomCsv(rows,matches,quantity,payload?.document.designUpdatedAt??''))}>{t('mfg.exportCsv')}</button>
        {tab==='BOM' && matchProgress ? matchProgress : <span role="status">{saving?t('mfg.saving'):payload===undefined?t('mfg.bomNeverSynced'):`${t('mfg.bomRevision')} ${revision}${payload.document.designUpdatedAt===undefined?'':' · '+new Date(payload.document.designUpdatedAt).toLocaleString(intlLocale())}`}</span>}
        {view!==undefined && view.pendingConfirmation>0 && <span role="status">{view.pendingConfirmation} {t('mfg.bomPendingConfirm')}</span>}
      </div>
      <BomGrid filterRef={filterRef} rows={rows} matches={matches} quantity={quantity} reference={reference} matching={progress?.key} summary={summary}
        select={select} editable={editable} add={editable ? add : undefined}
        choose={(key,part)=>choose(view?.rows.find(entry=>entry.key===key),part)}
        nominate={(key,part,results)=>nominate(view?.rows.find(entry=>entry.key===key),part,results)}
        edit={edit}/>
      {part && <footer><label>{t('bom.ref')} <select aria-label={t('mfg.partReference')} value={reference} onChange={e=>select(e.target.value)}>{boardReferences(part).map(ref=><option key={ref}>{ref}</option>)}</select></label>
        <span>{location || t('mfg.noPositionMatchedOnThe')}</span></footer>}
    </div>
    {tab!=='order' && <footer className="ew-handoff"><small>{t('studio.handoff')}</small>
      <button className="ew-link" onClick={()=>navigate?.('order')}>{t('studio.go')}</button>
    </footer>}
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
    ...(priced===undefined?{}:{unitPrice:priced.unit,currency:'CNY'}),
    ...(priced?.offer.moq===undefined?{}:{moq:priced.offer.moq}),
    ...(part.package===undefined?{}:{package:part.package}),
    ...(part.description===undefined?{}:{description:part.description}),
  }
}

/** Small projects auto-select every model; larger ones start cleared. */
function defaultMechanicalSelection(models: Model[]): Set<string> {
  return models.length <= MECH_AUTO_SELECT_LIMIT ? new Set(models.map(model => model.path)) : new Set()
}

/**
 * The shared mechanical-file picker and the two process cards below it.
 *
 * Files live once in the strip above the cards; each card only keeps its own
 * material preset and reads the shared selection. Large projects cap the
 * collapsed strip at three single-line CSS-truncated pills plus a `+N` pill,
 * and expand in place inside a fixed-height scroll box so the order buttons
 * never move.
 */
function MechanicalOrder({models,openOrder,onSelectedChange}:{models:Model[];openOrder:NonNullable<Props['openOrder']>;onSelectedChange?:(count:number)=>void}) {
  useLocale()
  const modelsKey = models.map(model => model.path).join('\n')
  const [selected,setSelected] = useState<Set<string>>(() => defaultMechanicalSelection(models))
  const [expanded,setExpanded] = useState(false)
  useEffect(() => {
    setSelected(defaultMechanicalSelection(models))
    setExpanded(false)
  }, [modelsKey])
  useEffect(() => {
    onSelectedChange?.(selected.size)
  }, [selected, onSelectedChange])
  const total = models.length
  const visible = expanded ? models : models.slice(0, MECH_PILL_CAP)
  const hasOverflow = total > MECH_PILL_CAP
  const hiddenCount = total - MECH_PILL_CAP
  const isLarge = total > MECH_AUTO_SELECT_LIMIT
  function toggle(path: string) {
    setSelected(previous => {
      const next = new Set(previous)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }
  return <>
    <div className="ew-mech-picker" role="group" aria-label={t('mechOrder.selectModels')}>
      <div className="ew-mech-picker-bar">
        <div className="ew-mech-picker-lead">
          <span>{t('mechOrder.filesDetected',{count:total})}</span>
          {isLarge && selected.size===0 && <span className="ew-mech-picker-warn">{t('mechOrder.selectManually')}</span>}
        </div>
        <div className="ew-mech-picker-actions">
          {total>1 && <>
            <button type="button" className="ew-mech-picker-action" onClick={()=>setSelected(new Set(models.map(model=>model.path)))}>{t('mechOrder.checkAll')}</button>
            <button type="button" className="ew-mech-picker-action" data-action="clear" onClick={()=>setSelected(new Set())}>{t('mechOrder.clearAll')}</button>
          </>}
          {hasOverflow && <button type="button" className="ew-mech-picker-toggle" aria-expanded={expanded} onClick={()=>setExpanded(value=>!value)}>
            {expanded ? t('mechOrder.collapseAll') : t('mechOrder.expandAll',{count:total})}
          </button>}
        </div>
      </div>
      <div className="ew-mech-picker-pills" data-expanded={expanded || undefined}>
        {visible.map(model=>
          <button key={model.path} type="button" className="ew-mech-pill" title={model.path} aria-pressed={selected.has(model.path)} onClick={()=>toggle(model.path)}>
            <span>{model.name}</span>
          </button>
        )}
        {!expanded && hasOverflow && <button type="button" className="ew-mech-more" onClick={()=>setExpanded(true)}>{t('mechOrder.moreFiles',{count:hiddenCount})}</button>}
      </div>
    </div>
    <div className="ew-service-grid">
      {(['3d-print','cnc'] as const).map(mode=><MechanicalCard key={mode} mode={mode} models={models} selected={selected} openOrder={openOrder}/>)}
    </div>
  </>
}

function MechanicalCard({mode,models,selected,openOrder}:{mode:'3d-print'|'cnc';models:Model[];selected:ReadonlySet<string>;openOrder:NonNullable<Props['openOrder']>}) {
  const print=mode==='3d-print'
  const eligible=models.filter(model=>print || !/\.stl$/i.test(model.name))
  const presets=print?['SLA','SLS','FDM']:['AL6061','AL7075','SUS304']
  const [preset,setPreset]=useState(presets[0]!)
  const files=eligible.filter(model=>selected.has(model.path))
  return <section className="ew-service" data-mode={mode}>
    <strong><span className="ew-price-badge">{print?'3DP':'CNC'}</span> {t(print?'studio.print':'studio.cnc')}</strong>
    <small>{files.length?t('mechOrder.selectedCount',{count:files.length}):t('mechOrder.noFilesSelected')} · {t('mechOrder.manualQuote')}</small>
    <div>{presets.map(value=><button key={value} type="button" aria-pressed={preset===value} onClick={()=>setPreset(value)}>
      {value==='SLA'?t('studio.resin'):value==='SLS'?t('studio.nylon'):value==='FDM'?'PLA (FDM)':value}
    </button>)}</div>
    <button type="button" className="ew-primary" disabled={!files.length} onClick={()=>openOrder(mode,files,preset)}>{files.length?t(print?'studio.printOrder':'studio.cncOrder'):t('mechOrder.pickFilesAbove')}</button>
  </section>
}

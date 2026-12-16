import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  loadOrderConfig, messageOf, placeOrder, placeSmtOrder, prepareFabrication,
  type FabricationProjection, type OrderConfigInfo, type PlacedOrder,
} from '../../dsh-hardware-ui/src/client/transport'
import { openOrderPage } from '../../dsh-hardware-ui/src/client/order-page'

export const manufacturingTabs = ['BOM','Gerber','坐标文件'] as const
export type ManufacturingTab = typeof manufacturingTabs[number]
interface Props {
  tab:ManufacturingTab; path:string; board:string; boardKey?:string; cwd:string; session:string; reference:string; location?:string
  select:(v:string)=>void; order?:(assemblyQty?:number)=>void; ask:()=>void
}
const money = (n:number, digits=2) => '¥'+n.toLocaleString(intlLocale(),{minimumFractionDigits:2,maximumFractionDigits:digits})
const formatBytes = (bytes:number) => bytes<1024
  ? `${String(bytes)} B`
  : bytes<1024*1024
    ? `${(bytes/1024).toFixed(1)} KB`
    : `${(bytes/(1024*1024)).toFixed(2)} MB`

/** One live-price probe. Nothing fetchable happens until `queryPrices` runs. */
type QuoteEntry =
  | { state:'idle' }
  | { state:'loading' }
  | { state:'ok'; total:number }
  | { state:'error'; message:string }

/**
 * Where the manual quote stands.
 *
 * `unquoted` until the user clicks 查询华秋价格; `fresh` once that call answered;
 * `stale` when a priced parameter (the batch quantity) changes afterwards. The
 * transition to `stale` never triggers a fetch — only the button does.
 */
type QuoteState = 'unquoted' | 'fresh' | 'stale'

/** The fabrication package prepared on demand for the in-tab order drawer. */
type PrepState =
  | { state:'idle' }
  | { state:'loading' }
  | { state:'ok'; data:FabricationProjection }
  | { state:'error'; message:string }

interface Placed {
  result: PlacedOrder
  kind: 'pcb' | 'pcba'
  quantity: number
}

/**
 * The BOM tab.
 *
 * Reads one persistent document from `BomStore` and writes through the same
 * operations an agent uses, so there is no Save button: a change is durable when the
 * operation succeeds, and a change made by the agent appears here on the next read.
 *
 * The same panel also owns the Manufacture (FAB) direct-order workflow: the BOM,
 * Bare PCB and SMT summary cards show explicit quote and eligibility states, and
 * the inline order drawer submits a real PCB or PCBA order without leaving the
 * tab. Prices are fetched only when 查询华秋价格 is clicked; ordering never
 * requires a quote first.
 */
export function Manufacture({tab,path,board,boardKey=board,cwd,session,reference,location,select,order,ask}:Props) {
  useLocale()
  const [payload,setPayload] = useState<BomPayload>()
  const [loading,setLoading]=useState(!!path)
  const [message,setMessage] = useState('')
  const [busy,setBusy] = useState(false)
  const [saving,setSaving] = useState(false)
  const [quoteState,setQuoteState] = useState<QuoteState>('unquoted')
  const [quotes,setQuotes] = useState<{pcb:QuoteEntry;smt:QuoteEntry}>({pcb:{state:'idle'},smt:{state:'idle'}})
  const [queriedAt,setQueriedAt] = useState<number>()
  /**
   * The row the sweep is on, and how many rows it will visit.
   *
   * The search runs one row at a time because each answer bumps the revision the
   * next request is checked against. That makes the sweep observable: the panel can
   * name the row in flight and count its place in the queue instead of showing one
   * opaque "matching" state over every unquoted row at once.
   */
  const [progress,setProgress] = useState<{done:number;total:number;key:string;refs:string}>()

  // Ordering state: what the host allows, the lazily prepared package, the inline
  // drawer, the submit outcome and the confirmation banner.
  const [config,setConfig] = useState<OrderConfigInfo>()
  const [configError,setConfigError] = useState('')
  const [prep,setPrep] = useState<PrepState>({state:'idle'})
  const [orderMode,setOrderMode] = useState<'pcb'|'pcba'>()
  const [orderMessage,setOrderMessage] = useState('')
  const [placing,setPlacing] = useState<'pcb'|'pcba'>()
  const [placed,setPlaced] = useState<Placed>()
  const prepController = useRef<AbortController>()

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

  /**
   * Ask the host what ordering needs: a configured KiCad and a signed-in account.
   *
   * This one GET is the only thing fetched on mount; it prices nothing and uploads
   * nothing. The cards use it to say why an order type cannot be placed instead of
   * letting a click fail.
   */
  useEffect(() => {
    const controller = new AbortController()
    loadOrderConfig().then(value => {
      if (controller.signal.aborted) return
      if (value===undefined || value===null || typeof value.configured!=='boolean' || typeof value.hasToken!=='boolean') {
        setConfig(undefined)
        setConfigError(t('mfg.orderConfigUnrecognized'))
        return
      }
      setConfigError('')
      setConfig(value)
    }).catch(error => {
      if (controller.signal.aborted) return
      setConfig(undefined)
      setConfigError(translateMessage(messageOf(error)))
    })
    return () => controller.abort()
  },[])

  // Abort a package preparation still running when the panel goes away.
  useEffect(() => () => { prepController.current?.abort() },[])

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

  // ── Manual pricing ────────────────────────────────────────────────────────
  const querying = busy || quotes.pcb.state==='loading' || quotes.smt.state==='loading'

  /**
   * The only price fetch in the panel.
   *
   * Runs the BOM search sweep and the two board quotes together; nothing here is
   * triggered by a render, a tab switch, a quantity edit or opening the order
   * drawer. Changing the quantity afterwards only marks the answer stale.
   */
  async function queryPrices() {
    if (loading || querying) return
    const signal = new AbortController().signal
    const boardSnapshot = board
    const quantitySnapshot = quantity
    const targets:{id:string;key:string;refs:string}[] = []
    if (view!==undefined && payload!==undefined) {
      for (const entry of view.rows) {
        const item = entry.item
        if (entry.row.dnp || item===undefined) continue
        if (item.purchase!==null && item.needsConfirmation!==true) continue
        targets.push({id:item.procurementItemId,key:entry.key,refs:referencesLabel(entry.row)})
      }
    }
    setBusy(true); setMessage('')
    if (boardSnapshot) setQuotes({pcb:{state:'loading'},smt:{state:'loading'}})
    const quote = async (kind:'pcb'|'smt') => {
      if (!boardSnapshot) return
      try {
        const answer = await manufacturingRequest<{total:number}>(kind,{path:boardSnapshot,quantity:quantitySnapshot},signal)
        setQuotes(prev => ({...prev,[kind]:{state:'ok',total:answer.total}}))
      } catch (error) {
        setQuotes(prev => ({...prev,[kind]:{state:'error',message:translateMessage(error instanceof Error ? error.message : String(error))}}))
      }
    }
    const quotesDone = Promise.all([quote('pcb'),quote('smt')])
    try {
      let current = payload
      for (const [done,target] of targets.entries()) {
        if (current === undefined) break
        setProgress({done,total:targets.length,key:target.key,refs:target.refs})
        const answer = await searchBomItem(
          {session,cwd,baseRevision:current.document.revision},
          target.id,
          signal,
        )
        if (answer.payload!==undefined) { current = answer.payload; adopt(answer.payload) }
      }
    } catch (error) { fail(error) } finally {
      await quotesDone
      setBusy(false); setProgress(undefined)
      setQueriedAt(Date.now())
      setQuoteState('fresh')
    }
  }

  /**
   * Install a new assembly quantity and age the quote instead of re-fetching it.
   *
   * The stored document is still written through the same operation as before; what
   * changed is that a fresh quote turns `stale` and waits for the next manual query.
   */
  function changeQuantity(next:number) {
    if (!Number.isSafeInteger(next) || next<1 || next>100000 || next===quantity) return
    if (payload===undefined) return
    void apply([{kind:'setAssemblyQty',value:next}])
    if (quoteState==='fresh') setQuoteState('stale')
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

  // ── Order eligibility ─────────────────────────────────────────────────────
  /**
   * Why an order type cannot be placed right now, or `''` when it can.
   *
   * A quote is never part of this: ordering does not require 查询华秋价格. The only
   * blockers are the real prerequisites — a board file, the BOM batch the quantity
   * lives in, a configured KiCad for the package, a signed-in Huaqiu account, and
   * for PCBA a schematic-backed BOM with at least one line. Unmatched parts are
   * not a blocker: the vendor portal matches or skips them.
   */
  const serviceBlocker = config===undefined
    ? (configError!=='' ? t('mfg.blockerOrderUnavailable',{reason:configError}) : t('mfg.checkingOrder'))
    : config.configured!==true
      ? t('mfg.blockerKicadMissing')
      : config.hasToken!==true
        ? t('mfg.blockerSignIn')
        : prep.state==='error'
          ? t('mfg.blockerPrepare',{reason:prep.message})
          : ''
  const bomBlocker = payload!==undefined
    ? ''
    : loading
      ? t('mfg.blockerBomNotReady')
      : t('mfg.blockerBomUnavailable')
  const pcbBlocker = !board ? t('mfg.blockerNoBoard') : serviceBlocker || bomBlocker
  const pcbaBlocker = !board
    ? t('mfg.blockerNoBoard')
    : !path
      ? t('mfg.blockerNoSchematic')
      : serviceBlocker || bomBlocker || (payload!==undefined && rows.length===0 ? t('mfg.blockerEmptyBom') : '')

  // ── Order drawer actions ──────────────────────────────────────────────────
  function ensurePrep() {
    if (prep.state!=='idle' || !board || config?.configured!==true) return
    const controller = new AbortController()
    prepController.current = controller
    setPrep({state:'loading'})
    prepareFabrication(board, path || undefined, cwd, controller.signal, session).then(data => {
      if (!controller.signal.aborted) setPrep({state:'ok',data})
    }).catch(error => {
      if (controller.signal.aborted) return
      setPrep({state:'error',message:translateMessage(messageOf(error))})
    })
  }

  function openOrderDrawer(mode:'pcb'|'pcba') {
    if (mode==='pcb' && pcbBlocker!=='') return
    if (mode==='pcba' && pcbaBlocker!=='') return
    setOrderMessage('')
    setPlaced(undefined)
    setOrderMode(mode)
    ensurePrep()
  }

  async function submitOrder() {
    if (orderMode===undefined || placing!==undefined) return
    if (orderMode==='pcb' && pcbBlocker!=='') return
    if (orderMode==='pcba' && pcbaBlocker!=='') return
    const kind = orderMode
    const quantitySnapshot = quantity
    setPlacing(kind)
    setOrderMessage('')
    try {
      const result = kind==='pcb'
        ? await placeOrder('pcb',{
          path:board,
          ...(path===''?{}:{schematic:path}),
          ...(cwd===''?{}:{cwd}),
          ...(session===''?{}:{session}),
          quantity:quantitySnapshot,
        },undefined)
        : await placeSmtOrder({
          board,
          ...(cwd===''?{}:{cwd}),
          ...(session===''?{}:{session}),
          quantity:quantitySnapshot,
        },undefined)
      setPlaced({result,kind,quantity:quantitySnapshot})
      setOrderMode(undefined)
    } catch (error) {
      setOrderMessage(translateMessage(messageOf(error)))
    } finally {
      setPlacing(undefined)
    }
  }

  // ── Derived display values ────────────────────────────────────────────────
  const fresh = quoteState==='fresh'
  const stale = quoteState==='stale'
  const total = summary.covered ? money(summary.total)+(summary.covered<summary.lines?t('mfg.partial'):'') : t('mfg.noQuotedItemsYet')
  const quoteStatusText = fresh
    ? t('mfg.quoteStatusFresh',{time:queriedAt===undefined?'':new Date(queriedAt).toLocaleTimeString(intlLocale())})
    : stale
      ? t('mfg.quoteStatusStale')
      : t('mfg.quoteStatusUnqueried')
  const bomBadge = fresh ? t('mfg.badgeQuoted') : stale ? t('mfg.badgeStale') : t('mfg.badgeNotQueried')
  const bomHint = fresh ? t('mfg.hintLivePricing') : stale ? t('mfg.hintRequery') : t('mfg.hintClickQuery')
  const badgeFor = (blocker:string, entry:QuoteEntry) =>
    blocker!=='' ? t('mfg.badgeIneligible')
      : entry.state==='error' ? t('mfg.badgeFailed')
      : fresh ? t('mfg.badgeQuoted')
      : stale ? t('mfg.badgeStale')
      : t('mfg.badgeNotSearched')
  const stateFor = (blocker:string, entry:QuoteEntry) =>
    blocker!=='' ? 'ineligible' : entry.state==='error' ? 'failed' : quoteState
  const quoteValue = (blocker:string, entry:QuoteEntry) =>
    blocker!=='' ? t('mfg.cannotPlaceValue')
      : entry.state==='ok' ? (quoteState==='unquoted' ? t('mfg.badgeNotSearched') : money(entry.total))
      : entry.state==='error' ? entry.message
      : entry.state==='loading' ? t('mfg.querying')
      : t('mfg.badgeNotSearched')
  const quoteSuffix = (blocker:string, entry:QuoteEntry) =>
    blocker!=='' ? t('mfg.blockedSuffix')
      : fresh && entry.state==='ok' ? `(${money(entry.total)})`
      : stale ? t('mfg.staleSuffix')
      : t('mfg.unquotedSuffix')
  const quoteHint = (blocker:string) =>
    blocker!=='' ? t('mfg.hintResolveBlocker')
      : fresh ? t('mfg.hintLivePricing')
      : stale ? t('mfg.hintRequeryOrOrder')
      : t('mfg.hintOrderableWithoutQuote')

  const facts = prep.state==='ok' ? prep.data.facts : undefined
  const pcbSpecs = facts===undefined ? '' : `${t('mfg.specLayersValue',{count:facts.layers})} · ${facts.widthMm.toFixed(1)}×${facts.heightMm.toFixed(1)} mm`
  const pcbTotal = fresh && quotes.pcb.state==='ok' ? quotes.pcb.total : undefined
  const smtTotal = fresh && quotes.smt.state==='ok' ? quotes.smt.total : undefined
  const bomTotal = summary.covered>0 ? summary.total : undefined
  const costText = (value:number|undefined) => value===undefined ? t('mfg.costUnqueried') : money(value)
  const estimate = orderMode==='pcb'
    ? pcbTotal
    : orderMode==='pcba'
      ? (pcbTotal!==undefined && smtTotal!==undefined && bomTotal!==undefined ? pcbTotal+smtTotal+bomTotal : undefined)
      : undefined
  const partialEstimate = orderMode==='pcba' && summary.covered<summary.lines
  const bomReady = view!==undefined && summary.lines>0 && summary.covered===summary.lines && view.pendingConfirmation===0
  const submitting = placing!==undefined
  const submitLabel = submitting
    ? t('mfg.submittingOrder')
    : (orderMode==='pcb' ? t('mfg.submitPcbOrder') : t('mfg.submitPcbaOrder')) + (estimate===undefined ? t('mfg.unquotedSuffix') : '')
  const quantityBusy = saving || loading || busy || submitting

  const part = rows.find(r=>!r.manual && boardReferences(r).some(ref=>ref.toUpperCase()===reference.toUpperCase()))
  return <section className="ew-manufacture" data-manufacturing-tab={tab} data-quote-state={quoteState}>
    <header className="ew-pricing"><label>{t('mfg.assemblies')} <input type="number" min="1" max="100000" value={quantity} onChange={e=>{
      changeQuantity(e.target.valueAsNumber)
    }} disabled={quantityBusy}/> {t('mfg.sets')}</label><button onClick={()=>void queryPrices()} disabled={loading || querying || !rows.length && !board}>{t('mfg.queryHuaqiuPrices')}</button>
      {progress && <span className="ew-query-progress" role="status">
        {/* Decorative: the sentence beside it says the same thing, once. */}
        <progress max={progress.total} value={progress.done} aria-hidden="true"/>
        <span className="ew-query-progress-row" title={progress.refs}>
          {t('mfg.matchingProgress',{refs:progress.refs,current:progress.done+1,total:progress.total})}
        </span>
      </span>}
      <span className="ew-quote-status" data-state={quoteState} role="status">{quoteStatusText}</span></header>
    <section className="ew-prices" aria-label={t('mfg.quotesForThisBatch')}>
      <article className="ew-price-card" data-card="bom" data-state={quoteState}>
        <div className="ew-price-head"><span>{t('mfg.bomPurchase')}</span><span className="ew-quote-badge" data-state={quoteState}>{bomBadge}</span></div>
        <strong className="ew-price-total">{total}</strong>
        <small className="ew-price-note">{summary.covered}/{summary.lines} {t('mfg.linesPriced')}</small>
        <div className="ew-price-actions"><span className="ew-price-note">{bomHint}</span></div>
      </article>
      <article className="ew-price-card" data-card="pcb" data-state={stateFor(pcbBlocker,quotes.pcb)}>
        <div className="ew-price-head"><span>{t('mfg.barePcb')}</span><span className="ew-quote-badge" data-state={stateFor(pcbBlocker,quotes.pcb)}>{badgeFor(pcbBlocker,quotes.pcb)}</span></div>
        <strong className="ew-price-total">{quoteValue(pcbBlocker,quotes.pcb)}</strong>
        {pcbBlocker==='' && pcbSpecs!=='' && <small className="ew-price-note">{pcbSpecs}</small>}
        {pcbBlocker!=='' && <p className="ew-blocker" role="status">{t('mfg.cannotPlacePcb',{reason:pcbBlocker})}</p>}
        <div className="ew-price-actions">
          <span className="ew-price-note">{quoteHint(pcbBlocker)}</span>
          <button type="button" className="ew-order-btn" data-order-open="pcb" disabled={pcbBlocker!==''} onClick={()=>openOrderDrawer('pcb')}>
            {t('mfg.orderBarePcb')} <span className="ew-order-btn-price" aria-hidden="true">{quoteSuffix(pcbBlocker,quotes.pcb)}</span>
          </button>
        </div>
      </article>
      <article className="ew-price-card" data-card="pcba" data-state={stateFor(pcbaBlocker,quotes.smt)}>
        <div className="ew-price-head"><span>{t('mfg.smtAssembly')}</span><span className="ew-quote-badge" data-state={stateFor(pcbaBlocker,quotes.smt)}>{badgeFor(pcbaBlocker,quotes.smt)}</span></div>
        <strong className="ew-price-total">{quoteValue(pcbaBlocker,quotes.smt)}</strong>
        {pcbaBlocker==='' && <small className="ew-price-note">{t('mfg.smtFeeNote')}</small>}
        {pcbaBlocker!=='' && <p className="ew-blocker" role="status">{t('mfg.cannotPlacePcba',{reason:pcbaBlocker})}</p>}
        <div className="ew-price-actions">
          <span className="ew-price-note">{quoteHint(pcbaBlocker)}</span>
          <button type="button" className="ew-order-btn ew-order-btn-primary" data-order-open="pcba" disabled={pcbaBlocker!==''} onClick={()=>openOrderDrawer('pcba')}>
            {t('mfg.orderPcba')} <span className="ew-order-btn-price" aria-hidden="true">{quoteSuffix(pcbaBlocker,quotes.smt)}</span>
          </button>
        </div>
      </article>
    </section>
    {orderMode!==undefined && <section className="ew-order-drawer" aria-label={t('mfg.placeOrderTitle')} data-order-mode={orderMode}>
      <div className="ew-drawer-head">
        <strong>{t('mfg.placeOrderTitle')}</strong>
        <div className="ew-order-mode" role="group" aria-label={t('mfg.orderMode')}>
          <button type="button" aria-pressed={orderMode==='pcb'} disabled={pcbBlocker!==''} onClick={()=>setOrderMode('pcb')}>{t('mfg.modePcbOnly')}</button>
          <button type="button" aria-pressed={orderMode==='pcba'} disabled={pcbaBlocker!==''} onClick={()=>setOrderMode('pcba')}>{t('mfg.modePcbaFull')}</button>
        </div>
        <button type="button" className="ew-drawer-close" onClick={()=>setOrderMode(undefined)}>{t('mfg.closePanel')}</button>
      </div>
      {quoteState!=='fresh' && <div className="ew-order-banner" role="status">
        <span>{stale ? t('mfg.staleBanner') : t('mfg.unquotedBanner')}</span>
        <button type="button" onClick={()=>void queryPrices()} disabled={loading || querying || !rows.length && !board}>{t('mfg.queryNow')}</button>
      </div>}
      {orderMessage!=='' && <p className="ew-order-message" role="alert">{orderMessage}</p>}
      <div className="ew-order-body">
        <div className="ew-order-config">
          <section className="ew-order-panel" aria-label={t('mfg.pcbSpecsTitle')}>
            <strong>{t('mfg.pcbSpecsTitle')}</strong>
            {prep.state==='idle' && <p className="ew-order-note">{t('mfg.packageMissing')}</p>}
            {prep.state==='loading' && <p className="ew-order-note" role="status">{t('mfg.preparingPackage')}</p>}
            {prep.state==='error' && <p className="ew-order-note" role="alert">{t('mfg.blockerPrepare',{reason:prep.message})}</p>}
            {prep.state==='ok' && <dl className="ew-spec-grid">
              <div><dt>{t('mfg.specLayers')}</dt><dd>{t('mfg.specLayersValue',{count:prep.data.facts.layers})}</dd></div>
              <div><dt>{t('mfg.specDimensions')}</dt><dd>{prep.data.facts.widthMm.toFixed(1)} × {prep.data.facts.heightMm.toFixed(1)} mm</dd></div>
              <div><dt>{t('mfg.specThickness')}</dt><dd>{prep.data.facts.thicknessMm.toFixed(2)} mm</dd></div>
              <div><dt>{t('mfg.specBaseMaterial')}</dt><dd>FR-4</dd></div>
              <div><dt>{t('mfg.specMaskFinish')}</dt><dd>{t('mfg.specMaskFinishValue')}</dd></div>
              <div><dt>{t('mfg.packageName')}</dt><dd title={prep.data.archive.zipName}>{t('mfg.packageFiles',{count:prep.data.archive.files.length,size:formatBytes(prep.data.archive.zipBytes)})}</dd></div>
            </dl>}
          </section>
          {orderMode==='pcba' && <section className="ew-order-panel" aria-label={t('mfg.smtSpecsTitle')}>
            <strong>{t('mfg.smtSpecsTitle')}</strong>
            <dl className="ew-spec-grid">
              <div><dt>{t('mfg.bomReadiness')}</dt><dd>{t('mfg.bomReadinessValue',{covered:summary.covered,lines:summary.lines})}</dd></div>
              <div><dt>{t('mfg.drawerQty')}</dt><dd>
                <span className="ew-qty">
                  <button type="button" aria-label={t('mfg.decreaseQuantity')} disabled={quantityBusy || quantity<=1} onClick={()=>changeQuantity(quantity-1)}>−</button>
                  <input type="number" min="1" max="100000" aria-label={t('mfg.drawerQty')} value={quantity} onChange={e=>changeQuantity(e.target.valueAsNumber)} disabled={quantityBusy}/>
                  <button type="button" aria-label={t('mfg.increaseQuantity')} disabled={quantityBusy} onClick={()=>changeQuantity(quantity+1)}>+</button>
                </span>
              </dd></div>
            </dl>
            <p className="ew-order-note" data-state={bomReady?'ok':'warn'}>{bomReady ? t('mfg.bomReadinessOk',{lines:summary.lines}) : t('mfg.bomNotReadyWarning')}</p>
          </section>}
        </div>
        <aside className="ew-order-summary" aria-label={t('mfg.costTitle')}>
          <strong>{t('mfg.costTitle')}</strong>
          <dl className="ew-cost-lines">
            <div><dt>{t('mfg.costPcb')}</dt><dd>{costText(pcbTotal)}</dd></div>
            {orderMode==='pcba' && <>
              <div><dt>{t('mfg.costBom',{covered:summary.covered,lines:summary.lines})}</dt><dd>{costText(bomTotal)}</dd></div>
              <div><dt>{t('mfg.costSmt')}</dt><dd>{costText(smtTotal)}</dd></div>
            </>}
          </dl>
          <div className="ew-cost-total"><span>{t('mfg.costTotal')}</span><strong data-state={estimate===undefined?'unquoted':'quoted'}>{estimate===undefined ? t('mfg.unquotedOrder') : money(estimate)+(partialEstimate?t('mfg.partial'):'')}</strong></div>
          <button type="button" className="ew-submit-order" disabled={submitting || (orderMode==='pcb' ? pcbBlocker!=='' : pcbaBlocker!=='')} onClick={()=>void submitOrder()}>{submitLabel}</button>
          <p className="ew-order-note">{t('mfg.drawerHint')}</p>
        </aside>
      </div>
    </section>}
    {placed!==undefined && <section className="ew-order-confirm" role="status" aria-label={placed.kind==='pcb' ? t('mfg.orderPlacedTitlePcb') : t('mfg.orderPlacedTitlePcba')}>
      <div className="ew-order-confirm-body">
        <strong>{placed.kind==='pcb' ? t('mfg.orderPlacedTitlePcb') : t('mfg.orderPlacedTitlePcba')}</strong>
        <span>{t('mfg.orderPlacedSets',{sets:placed.quantity})} · {placed.kind==='pcb' ? t('mfg.barePcb') : t('mfg.smtAssembly')}</span>
        {placed.result.orderUrl!==undefined && placed.result.orderUrl!=='' && <a href={placed.result.orderUrl} target="_blank" rel="noreferrer noopener">{placed.result.orderUrl}</a>}
      </div>
      <div className="ew-order-confirm-actions">
        {placed.result.orderUrl!==undefined && placed.result.orderUrl!=='' && <button type="button" onClick={()=>openOrderPage(placed.result.orderUrl)}>{t('mfg.openOrderPage')}</button>}
        {order!==undefined && <button type="button" onClick={()=>order(placed.quantity)}>{t('mfg.viewOrderDetails')}</button>}
        <button type="button" onClick={()=>setPlaced(undefined)}>{t('mfg.dismiss')}</button>
      </div>
    </section>}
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

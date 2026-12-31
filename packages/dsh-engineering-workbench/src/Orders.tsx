import { useEffect, useMemo, useState, useRef, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from 'react'
import { openOrderPage } from '../../dsh-hardware-ui/src/client/order-page'
import { t, translateMessage } from './i18n'
import { useLocale } from './use-locale'
import {
  artifactDownloadUrl,
  artifactText,
  categoryLabel,
  detailImages,
  detailRows,
  listSeparator,
  orderDescription,
  orderTitle,
  formatMoney,
  formatOrderTime,
  loadOrders,
  providerStateText,
  openInSystemBrowser,
  orderOpenUrl,
  orderSiteUrl,
  paymentText,
  statusText, reviewStatus,
  statusTone,
  titleArtifact,
} from './orders/client'
import { downloadWithSession } from './orders/prime'
import {
  ORDER_CATEGORIES,
  type HuaqiuOrder,
  type HuaqiuOrderCategory,
  type OrderArtifact,
  type OrdersResponse,
  type ProviderState,
} from './orders/contract'
import { styles } from './styles'

type Filter = HuaqiuOrderCategory | 'all'

/** One category's loaded pages and the state of its last request. */
interface Slice {
  readonly category: HuaqiuOrderCategory
  readonly items: HuaqiuOrder[]
  readonly page: number
  readonly pageSize: number
  readonly total: number
  readonly hasMore: boolean
  readonly state: ProviderState
  readonly message?: string
}

/** The style sheet this page adds to the workbench's own. */
const orderStyles = `
.ew[data-view=orders] .ew-orders{display:flex;flex-direction:column;gap:8px;padding:2px 12px 12px;overflow:auto;flex:1 1 0;min-height:0}
.ew-order{display:flex;gap:10px;padding:9px 10px;border:1px solid var(--studio-border,#DFDFD7);border-radius:12px;background:var(--studio-white,#fff)}
.ew-order-thumb{flex:0 0 68px;width:68px;height:68px;object-fit:contain;border-radius:8px;background:var(--studio-surface,#F7F7F3);display:grid;place-items:center;font-size:11px;color:var(--studio-muted,#6D7069)}
.ew-order-body{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:2px}
.ew-order-title{font-size:13px;line-height:1.35;overflow-wrap:anywhere}
.ew-order-title a{color:inherit;text-decoration:underline;text-underline-offset:2px;cursor:pointer}
.ew-order-title a:hover,.ew-order-file a:hover{color:var(--studio-green,#1F6B43)}
.ew-order-file a{color:inherit;text-underline-offset:2px}
.ew-order-file[data-download=none]{color:var(--studio-muted,#6D7069)}
.ew-order-body small{font-size:11.5px;line-height:1.4;color:var(--studio-muted,#6D7069);overflow-wrap:anywhere}
.ew-order-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;margin-top:2px;font-size:11.5px;font-variant-numeric:tabular-nums}
.ew-order-chip{border:1px solid var(--studio-border,#DFDFD7);border-radius:999px;padding:0 7px;font-size:11px;white-space:nowrap}
.ew-order-chip[data-tone=ok]{color:var(--studio-green,#1F6B43);border-color:var(--studio-soft-border,#BBD7C6);background:var(--studio-soft,#EBF4EE)}
.ew-order-chip[data-tone=warn]{color:var(--studio-amber,#B45309);border-color:var(--studio-amber-border,#F3D299);background:var(--studio-amber-soft,#FEF6E7)}
.ew-order-chip[data-tone=muted]{color:var(--studio-muted,#6D7069);border-color:var(--studio-border,#DFDFD7);background:var(--studio-surface,#F7F7F3)}
.ew-order-actions{display:flex;gap:6px;margin-top:5px;flex-wrap:wrap}
.ew-order-actions button{padding:2px 8px;font-size:11.5px}
.ew-order-details{display:grid;grid-template-columns:auto 1fr;gap:2px 12px;margin:7px 0 0;font-size:11.5px;line-height:1.5}
.ew-order-details dt{color:var(--studio-muted,#6D7069);white-space:nowrap}
.ew-order-details dd{margin:0;overflow-wrap:anywhere}
.ew-order-shots{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.ew-order-shots img{max-width:132px;max-height:96px;border-radius:4px;border:1px solid var(--studio-border,#DFDFD7);object-fit:contain;background:var(--studio-white,#fff)}
.ew-orders-foot{display:flex;align-items:center;gap:8px;padding:0 12px 12px;flex:none}
.ew-orders-time{margin-inline-start:auto;font-size:11.5px;color:var(--studio-muted,#6D7069);font-variant-numeric:tabular-nums}
.ew-orders-failure{margin:0 12px;font-size:11.5px;color:var(--studio-amber,#B45309)}
.ew-orders-notice{margin:0 12px;font-size:12px}
`

/**
 * Start one file's download with the vendor session already in place.
 *
 * A plain click races the vendor's file backend, which only answers a browser
 * that has visited `hqpcb.com` (see `orders/prime.ts`), so the click is taken
 * over: the vendor page is loaded first, then the file is started from a
 * temporary anchor — the panel, and whatever the user was reading, stays put.
 *
 * A modified click is left alone: the user asked for a new tab, and that tab has
 * a session of its own.
 */
function startDownload(
  event: ReactMouseEvent<HTMLAnchorElement>,
  category: HuaqiuOrderCategory,
  href: string,
  name: string,
): void {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  // A click has nobody to report to: the download itself is the feedback, and a
  // rejection here would only reach an unhandled-rejection log.
  void downloadWithSession({ category, href, name, primeUrl: orderOpenUrl(category) }).catch(() => {})
}

/**
 * The files of one order, each name a download link.
 *
 * A file whose address could not be turned into a handle — the vendor published
 * none, or published one outside the allowed domains — keeps its name but loses
 * the link, with the reason on the title: a link that cannot download is worse
 * than a name that explains itself.
 */
function OrderFiles({ files, category }: { files: readonly OrderArtifact[]; category: HuaqiuOrderCategory }) {
  return <span className="ew-order-file">
    {files.map((file, index) => {
      const href = file.ref === undefined ? undefined : artifactDownloadUrl(file.ref)
      const label = artifactText(file)
      return <span key={`${file.name}:${String(index)}`}>
        {index === 0 ? '' : listSeparator()}
        {href === undefined
          ? <span data-download="none" title={t('orders.huaqiuDidNotProvideA')}>{label}</span>
          : <a href={href} download={file.name} title={t('orders.download', { name: file.name })}
              onClick={event => { startDownload(event, category, href, file.name) }}>{label}</a>}
      </span>
    })}
  </span>
}

/**
 * Open one order list in the browser the user actually uses.
 *
 * If the host cannot start it (an older host, a machine with no opener), the
 * in-app order tab still takes them to the page — and, as a side effect, gives
 * the app the vendor session the next download needs.
 */
async function browse(category: HuaqiuOrderCategory): Promise<void> {
  try {
    await openInSystemBrowser(category)
  } catch {
    await openOrderPage(orderSiteUrl(category))
  }
}

function progressStep(order:HuaqiuOrder) {
  const state=order.status.normalized
  if(state==='completed'||state==='shipped')return 4
  if(state==='processing')return 3
  if(order.details.paid===true || reviewStatus(order)==='approved' || state==='unpaid')return 2
  if(reviewStatus(order)==='draft' || state==='expired' || state==='cancelled')return 0
  return 1
}

/** One order card; the page owns which card is expanded. */
function OrderCard({ order, expanded, onToggle, notify, reorder }: {
  notify:(message:string)=>void
  reorder?:(order:HuaqiuOrder)=>void
  order: HuaqiuOrder
  expanded: boolean
  onToggle: () => void
}) {
  const amount = formatMoney(order.amount)
  const created = formatOrderTime(order.createdAt)
  const payment = paymentText(order)
  const rows = expanded ? detailRows(order) : []
  const images = expanded ? detailImages(order) : []
  const key = `${order.category}:${order.id}`
  // Only expose a download when the provider supplied a file handle.
  const titled = titleArtifact(order)
  const titleHref = titled?.ref === undefined ? undefined : artifactDownloadUrl(titled.ref)
  const title = orderTitle(order)
  const description = (orderDescription(order)??order.description)?.replace(/([一-龥])(?=\d)/g,'$1 ')
  const number=order.orderNumber??order.id
  const dialog=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const element=dialog.current
    if(!element)return
    if(element.showModal)element.showModal()
    else element.setAttribute('open','')
    return ()=>element.close?.()
  },[expanded])
  const step=progressStep(order)
  async function copy(){
    try{
      await navigator.clipboard.writeText(number)
      notify(t('studio.copied'))
    }catch{notify(t('studio.copyFailed'))}
  }
  return <article className="ew-order" data-category={order.category} data-order={key}>
    {order.previewImage === undefined
      ? <span className="ew-order-thumb" aria-hidden="true">
        <svg viewBox="0 0 64 64" width="54" height="54" fill="currentColor" stroke="currentColor" strokeLinejoin="round">
          {order.category==='pcb'||order.category==='pcba'?<>
            <rect x="6" y="10" width="52" height="44" rx="4" opacity=".2"/>
            <path d="M12 14v18h10m30 18V32H42M16 46h8v-8m24-20h-8v8" fill="none" strokeWidth="2"/>
            <rect x="23" y="23" width="18" height="18" rx="2"/>
          </>:<>
            <path d="M8 21 33 8l23 13v25L32 57 8 44Z" opacity=".16"/>
            <path d="M8 21 32 34l24-13M32 34v23M8 44l24-10L33 8l23 38-24-12L8 21" fill="none"/>
            {order.category==='cnc' && <ellipse cx="32" cy="21" rx="10" ry="5"/>}
          </>}
        </svg>
      </span>
      : <img className="ew-order-thumb" src={order.previewImage} alt="" loading="lazy" referrerPolicy="no-referrer"
          onError={event => { event.currentTarget.hidden = true }}/>}
    <div className="ew-order-body">
      <div className="ew-order-title"><strong>
        <button title={title} onClick={onToggle}>{title.length>44?title.slice(0,24)+'…'+title.slice(-16):title}</button>
      </strong><span className="ew-order-chip">{categoryLabel(order.category)}</span></div>
      <small><code>{number}</code> <button aria-label={t('studio.copy')} title={t('studio.copy')} onClick={copy}>⧉</button></small>
      {description !== undefined && <small>{description}</small>}
      <div className="ew-order-meta">
        {created !== undefined && <span>{created}</span>}
        {order.quantity !== undefined && <span>×{order.quantity}</span>}
        {amount !== undefined && <span>{amount}</span>}
        <span className="ew-order-chip" data-tone={reviewStatus(order)==='draft'?'draft':statusTone(order)} title={String(order.status.raw??order.status.label)}>{statusText(order)}</span>
        {payment !== undefined && <span className="ew-order-chip" data-tone={order.details.paid?'ok':'warn'}>{payment}</span>}
      </div>
      <div className="ew-order-actions">
        <button type="button" aria-expanded={expanded} onClick={onToggle}>{expanded ? t('orders.hideDetails') : t('orders.viewDetails')}</button>
        <button type="button" title={t('orders.openTheHuaqiuOrderList')}
          onClick={() => void browse(order.category)}>{t('orders.viewOnHuaqiu')} ↗</button>
      </div>
      {expanded && <dialog ref={dialog} className="ew-details" aria-label={t('orders.viewDetails')}
        onCancel={onToggle} onClick={event=>{if(event.target===event.currentTarget)onToggle()}}>
        <div>
          <strong>{categoryLabel(order.category)} · <code>{number}</code></strong>
          <h3>{title}</h3>
          {titleHref && titled && <a href={titleHref} download={titled.name} title={t('orders.download',{name:artifactText(titled)})}
            onClick={event=>startDownload(event,order.category,titleHref,titled.name)}>{title}</a>}
          <ol>{t('studio.steps').split(',').map((name,index)=><li key={name} data-active={index<=step}>{name}</li>)}</ol>
          <div className="ew-order-meta">
            <span>{statusText(order)} ({order.status.raw})</span><span>{payment}</span>
            <span>×{order.quantity??'—'}</span><code>{amount??'—'}</code>
            <span>{description}</span><span>{created}</span>
          </div>
      {rows.length > 0 && <dl className="ew-order-details">
        {rows.map(entry => <div key={entry.label} style={{ display: 'contents' }}>
          <dt>{entry.label}</dt>
          <dd>{entry.artifacts === undefined ? entry.value.replace(/([一-龥])(?=\d)/g,'$1 ') : <OrderFiles files={entry.artifacts} category={order.category}/>}</dd>
        </div>)}
      </dl>}
      {images.length > 0 && <div className="ew-order-shots">
        {images.map(src => <img key={src} src={src} alt="" loading="lazy" referrerPolicy="no-referrer"
          onError={event => { event.currentTarget.hidden = true }}/>)}
      </div>}
          <div className="ew-order-actions">
            {reorder && <button className="ew-primary" onClick={()=>{onToggle();reorder(order)}}>{t('studio.reorder')}</button>}
            <button onClick={onToggle}>{t('studio.close')}</button>
            <button onClick={()=>void browse(order.category)}>{t('orders.viewOnHuaqiu')} ↗</button>
          </div>
        </div>
      </dialog>}
    </div>
  </article>
}

/** Turn one answer into slices for the categories it reported. */
function slicesOf(response: OrdersResponse, previous: Partial<Record<HuaqiuOrderCategory, Slice>> = {}) {
  const next: Partial<Record<HuaqiuOrderCategory, Slice>> = {}
  for (const category of ORDER_CATEGORIES) {
    const result = response.providers[category]
    if (result === undefined) continue
    const page = response.items.filter(order => order.category === category)
    const current = previous[category]
    // Appending rather than replacing is what `加载更多` needs; page 1 arrives
    // with no previous slice, so a refresh or a filter change starts clean.
    const items = current === undefined || current.page >= result.page
      ? page
      : [...current.items, ...page]
    next[category] = {
      category,
      items,
      page: result.page,
      pageSize: result.pageSize,
      total: result.total,
      hasMore: result.hasMore,
      state: result.state,
      ...(result.message === undefined ? {} : { message: result.message }),
    }
  }
  return next
}

/**
 * The Orders page body.
 *
 * The initial request loads all provider totals. `加载更多` advances every
 * category currently shown that still reports another page, so a view that
 * mixes providers never silently stops at the shortest list.
 */
const noDrafts:readonly HuaqiuOrder[]=[]
const noSubscription=()=>()=>{}

export function Orders({reorder,sessionId='',getDrafts,subscribeDrafts}:{
  reorder?:(order?:HuaqiuOrder)=>void
  sessionId?:string
  getDrafts?:(session:string)=>readonly HuaqiuOrder[]|undefined
  subscribeDrafts?:(listener:()=>void)=>()=>void
}={}) {
  const drafts=useSyncExternalStore(subscribeDrafts??noSubscription,()=>getDrafts?.(sessionId)??noDrafts)
  const [epoch, setEpoch] = useState(0)
  useLocale()
  const [search,setSearch]=useState('')
  const [status,setStatus]=useState('')
  const [toast,setToast]=useState('')
  useEffect(()=>{
    if(!toast)return
    const timer=setTimeout(()=>setToast(''),2500)
    return ()=>clearTimeout(timer)
  },[toast])
  const [filter, setFilter] = useState<Filter>('all')
  const [slices, setSlices] = useState<Partial<Record<HuaqiuOrderCategory, Slice>>>({})
  const [busy, setBusy] = useState(false)
  const [moreBusy, setMoreBusy] = useState(false)
  const [error, setError] = useState('')
  const [refreshedAt, setRefreshedAt] = useState<string>()
  const [expanded, setExpanded] = useState<string>()
  const nextPage=useRef<AbortController>()
  useEffect(()=>()=>nextPage.current?.abort(),[sessionId])

  useEffect(() => {
    const controller = new AbortController()
    setBusy(true)
    setMoreBusy(false)
    setError('')
    loadOrders({ category: 'all', ...(epoch === 0 ? {} : { refresh: true }) }, controller.signal)
      .then(response => {
        if (controller.signal.aborted) return
        setSlices(slicesOf(response))
        setRefreshedAt(response.refreshedAt)
        if(epoch)setToast(t('studio.refreshed'))
        setExpanded(undefined)
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(translateMessage(reason instanceof Error ? reason.message : String(reason)))
      })
      .finally(() => { if (!controller.signal.aborted) setBusy(false) })
    return () => { controller.abort() }
  }, [epoch,sessionId])

  const items = useMemo(() => Object.values(slices)
    .flatMap(slice => slice?.items ?? [])
    .sort((left, right) => {
      const a = left.createdAt === undefined ? Number.NEGATIVE_INFINITY : Date.parse(left.createdAt)
      const b = right.createdAt === undefined ? Number.NEGATIVE_INFINITY : Date.parse(right.createdAt)
      if (a !== b) return b - a
      return `${left.category}:${left.id}`.localeCompare(`${right.category}:${right.id}`)
    }), [slices])

  const pendingDrafts=drafts.filter(draft=>!items.some(item=>item.category===draft.category && item.id===draft.id))
  const visible=[...pendingDrafts,...items].filter(order=>{
    if(filter!=='all' && filter!==order.category)return false
    if(status==='unpaid' && order.details.paid!==false)return false
    if(status==='approved' && reviewStatus(order)!=='approved')return false
    if(status==='review' && !['review','waiting','draft'].includes(reviewStatus(order)??''))return false
    return [order.title,order.id,order.orderNumber,orderDescription(order),order.description,order.details.materialName,...(order.artifacts??[]).map(file=>file.name)]
      .join(' ').toLowerCase().includes(search.trim().toLowerCase())
  })
  const count=(category:Filter)=>Object.values(slices).reduce((sum,slice)=>
    sum+(category==='all'||slice.category===category?slice.total:0),0)
    +pendingDrafts.filter(item=>category==='all'||item.category===category).length
  const failures = useMemo(() => Object.values(slices)
    .filter((slice): slice is Slice => slice !== undefined && slice.state !== 'ok' && slice.state !== 'empty'), [slices])

  const hasMore = Object.values(slices).some(slice => slice?.hasMore && (filter==='all'||filter===slice.category))

  async function more() {
    const pending = Object.values(slices).filter((slice): slice is Slice => slice !== undefined && slice.hasMore && (filter==='all'||filter===slice.category))
    if (pending.length === 0) return
    const controller=new AbortController()
    nextPage.current=controller
    setMoreBusy(true)
    setError('')
    try {
      let merged = slices
      for (const slice of pending) {
        const response = await loadOrders({ category: slice.category }, controller.signal)
        if(controller.signal.aborted)return
        merged = { ...merged, ...slicesOf(response, merged) }
        setSlices(merged)
        setRefreshedAt(response.refreshedAt)
      }
    } catch (reason) {
      if(!controller.signal.aborted)setError(translateMessage(reason instanceof Error ? reason.message : String(reason)))
    } finally {
      if(!controller.signal.aborted)setMoreBusy(false)
    }
  }

  const answered = Object.keys(slices).length > 0
  const failedEvery = answered && items.length === 0
    && Object.values(slices).every(slice => slice !== undefined && slice.state !== 'ok' && slice.state !== 'empty')
  const isEmpty = !busy && answered && !failedEvery && items.length === 0
    && Object.values(slices).every(slice => slice?.state === 'empty')
  // Rebuilt every render so the filter strip follows the active locale.
  const filters: readonly { value: Filter; label: string }[] = [
    { value: 'all', label: t('orders.all') },
    ...ORDER_CATEGORIES.map(category => ({ value: category as Filter, label: categoryLabel(category) })),
  ]

  return <section className="ew" aria-label={t('orders.huaqiuOrders')} data-view="orders">
    <style>{styles}{orderStyles}</style>
    <header className="ew-head">
      <strong>{t('orders.huaqiuOrders')}</strong>
      {reorder && <button className="ew-primary" onClick={()=>reorder()}>{t('studio.new')}</button>}
      <button type="button" onClick={() => setEpoch(value => value + 1)} disabled={busy || moreBusy}>
        {busy ? t('orders.refreshing') : t('orders.refresh')}
      </button>
    </header>
    <nav className="ew-tools" aria-label={t('orders.orderCategories')}>
      {filters.map(entry => <button key={entry.value} type="button" aria-pressed={filter === entry.value}
        onClick={() => setFilter(entry.value)}>{entry.label} <span className="ew-count">{count(entry.value)}</span></button>)}
      {refreshedAt !== undefined && <span className="ew-orders-time">{t('orders.lastRefreshed')} {formatOrderTime(refreshedAt)}</span>}
    </nav>
    <div className="ew-files">
      <input type="search" placeholder={t('studio.search')} aria-label={t('studio.search')} value={search} onChange={event=>setSearch(event.target.value)}/>
      <select aria-label={t('studio.statuses')} value={status} onChange={event=>setStatus(event.target.value)}>
        <option value="">{t('studio.statuses')}</option>
        <option value="unpaid">{t('orders.unpaid')}</option>
        <option value="review">{t('studio.review')} / {t('studio.draft')}</option>
        <option value="approved">{t('studio.approved')}</option>
      </select>
    </div>
    {toast && <div className="ew-toast" role="status">{toast}</div>}
    {error !== '' && <p role="alert">{error}</p>}
    {failures.map(slice => <p key={slice.category} role="status" className="ew-orders-failure">
      {t('orders.providerFailure', { category: categoryLabel(slice.category), state: providerStateText(slice.state) })}
      {slice.message === undefined ? '' : ` — ${translateMessage(slice.message)}`}
    </p>)}
    <div className="ew-orders">
      {!busy && !visible.length && !isEmpty && !failedEvery && <p>{t('studio.noResults')}</p>}
      {visible.map(order => {
        const key = `${order.category}:${order.id}`
        return <OrderCard key={key} order={order} notify={setToast} reorder={reorder} expanded={expanded === key}
          onToggle={() => setExpanded(current => current === key ? undefined : key)}/>
      })}
    </div>
    {busy && items.length === 0 && <p role="status" className="ew-orders-notice">{t('orders.readingHuaqiuOrders')}</p>}
    {isEmpty && !visible.length && <p role="status" className="ew-orders-notice">
      {filter === 'all' ? t('orders.thereAreNoOrdersUnder') : t('orders.noOrders', { category: categoryLabel(filter) })}
    </p>}
    {!busy && items.length > 0 && hasMore && <div className="ew-orders-foot">
      <button type="button" onClick={() => void more()} disabled={moreBusy}>
        {moreBusy ? t('orders.loading') : t('orders.loadMore')}
      </button>
      <span role="status" className="ew-orders-time">{t('orders.showingEntries', { count: String(items.length) })}</span>
    </div>}
  </section>
}

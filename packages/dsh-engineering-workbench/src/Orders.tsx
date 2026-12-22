/**
 * The Orders page: the account's PCB, PCBA, 3D printing and CNC orders, read-only.
 *
 * It is a page of the engineering workbench like 电路设计 / 结构设计 / 评审 /
 * 制造 — same panel, same frame reservation, same entry points (the right-hand
 * tool rail, the shell's tab, the desktop caption menu's 订单 entry, the agent's
 * navigation tool) — so there is no new navigation system and no second visual
 * language to learn.
 *
 * Three deliberate refusals shape the screen:
 *
 *  - A provider failure is never an empty list. The failed category keeps a
 *    banner with its own reason while the other categories keep their orders.
 *  - A status is never translated beyond what the vendor published: a bare code
 *    is shown as a code, and payment is a separate chip from manufacturing.
 *  - Nothing here mutates an order. The two outgoing actions are opening the
 *    vendor's own order list in the user's browser, and downloading one of its
 *    files. Both go through this plugin's own routes: the host adds the session
 *    token on the way out, so the user does not have to sign in twice, and this
 *    renderer never holds a token (or a token-bearing URL) in its own state
 *    (§4.2/§4.3).
 *
 * @module
 */

import { useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react'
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
  paymentText,
  statusText,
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
.ew-order{display:flex;gap:10px;padding:9px 10px;border:1px solid var(--dsw-alias-border-l2,#bac8bc);border-radius:6px;background:var(--dsw-alias-bg-base,#fff)}
.ew-order-thumb{flex:0 0 68px;width:68px;height:68px;object-fit:contain;border-radius:4px;background:var(--dsw-alias-bg-layer-2,#e8ece2);display:grid;place-items:center;font-size:11px;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-order-body{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:2px}
.ew-order-title{font-size:13px;line-height:1.35;overflow-wrap:anywhere}
.ew-order-title a{color:inherit;text-decoration:underline;text-underline-offset:2px;cursor:pointer}
.ew-order-title a:hover,.ew-order-file a:hover{color:#1c6b3f}
.ew-order-file a{color:inherit;text-underline-offset:2px}
.ew-order-file[data-download=none]{color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-order-body small{font-size:11.5px;line-height:1.4;color:var(--dsw-alias-label-secondary,#5b6f63);overflow-wrap:anywhere}
.ew-order-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;margin-top:2px;font-size:11.5px;font-variant-numeric:tabular-nums}
.ew-order-chip{border:1px solid var(--dsw-alias-border-l2,#bac8bc);border-radius:999px;padding:0 7px;font-size:11px;white-space:nowrap}
.ew-order-chip[data-tone=ok]{color:#1c6b3f;border-color:#7fae92;background:#e7f2e9}
.ew-order-chip[data-tone=warn]{color:#8a5a1c;border-color:#c4a273;background:#f7efdf}
.ew-order-chip[data-tone=muted]{color:#6b7565;border-color:#b6bcb2;background:#eceee9}
.ew-order-actions{display:flex;gap:6px;margin-top:5px;flex-wrap:wrap}
.ew-order-actions button{padding:2px 8px;font-size:11.5px}
.ew-order-details{display:grid;grid-template-columns:auto 1fr;gap:2px 12px;margin:7px 0 0;font-size:11.5px;line-height:1.5}
.ew-order-details dt{color:var(--dsw-alias-label-secondary,#5b6f63);white-space:nowrap}
.ew-order-details dd{margin:0;overflow-wrap:anywhere}
.ew-order-shots{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.ew-order-shots img{max-width:132px;max-height:96px;border-radius:4px;border:1px solid var(--dsw-alias-border-l2,#bac8bc);object-fit:contain;background:#fff}
.ew-orders-foot{display:flex;align-items:center;gap:8px;padding:0 12px 12px;flex:none}
.ew-orders-time{margin-inline-start:auto;font-size:11.5px;color:var(--dsw-alias-label-secondary,#5b6f63);font-variant-numeric:tabular-nums}
.ew-orders-failure{margin:0 12px;font-size:11.5px;color:#8a5a1c}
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
    openOrderPage(orderOpenUrl(category))
  }
}

/** One order card; the page owns which card is expanded. */
function OrderCard({ order, expanded, onToggle }: {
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
  // The title is the uploaded file name for PCB, 3D printing and CNC orders, so
  // it is the download link itself; PCBA titles a product. `undefined` renders plain text.
  const titled = titleArtifact(order)
  const titleHref = titled?.ref === undefined ? undefined : artifactDownloadUrl(titled.ref)
  const title = orderTitle(order)
  const description = orderDescription(order)
  return <article className="ew-order" data-category={order.category} data-order={key}>
    {order.previewImage === undefined
      ? <span className="ew-order-thumb" aria-hidden="true">{categoryLabel(order.category)}</span>
      : <img className="ew-order-thumb" src={order.previewImage} alt="" loading="lazy" referrerPolicy="no-referrer"
          onError={event => { event.currentTarget.hidden = true }}/>}
    <div className="ew-order-body">
      <strong className="ew-order-title" title={title}>
        {titleHref === undefined || titled === undefined
          ? title
          : <a href={titleHref} download={titled.name}
              title={t('orders.download', { name: artifactText(titled) })}
              onClick={event => { startDownload(event, order.category, titleHref, titled.name) }}>{title}</a>}
      </strong>
      <small>{categoryLabel(order.category)} · {order.orderNumber ?? order.id}</small>
      {description !== undefined && <small>{description}</small>}
      <div className="ew-order-meta">
        {created !== undefined && <span>{created}</span>}
        {order.quantity !== undefined && <span>×{order.quantity}</span>}
        {amount !== undefined && <span>{amount}</span>}
        <span className="ew-order-chip" data-tone={statusTone(order)} title={t('orders.huaqiuOriginalStatus')}>{statusText(order)}</span>
        {payment !== undefined && <span className="ew-order-chip">{payment}</span>}
      </div>
      <div className="ew-order-actions">
        <button type="button" aria-expanded={expanded} onClick={onToggle}>{expanded ? t('orders.hideDetails') : t('orders.viewDetails')}</button>
        <button type="button" title={t('orders.openTheHuaqiuOrderList')}
          onClick={() => void browse(order.category)}>{t('orders.viewOnHuaqiu')} ↗</button>
      </div>
      {expanded && rows.length > 0 && <dl className="ew-order-details">
        {rows.map(entry => <div key={entry.label} style={{ display: 'contents' }}>
          <dt>{entry.label}</dt>
          <dd>{entry.artifacts === undefined ? entry.value : <OrderFiles files={entry.artifacts} category={order.category}/>}</dd>
        </div>)}
      </dl>}
      {expanded && images.length > 0 && <div className="ew-order-shots">
        {images.map(src => <img key={src} src={src} alt="" loading="lazy" referrerPolicy="no-referrer"
          onError={event => { event.currentTarget.hidden = true }}/>)}
      </div>}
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
 * Page 1 is fetched whenever the filter changes; `加载更多` advances every
 * category currently shown that still reports another page, so a view that
 * mixes providers never silently stops at the shortest list.
 */
export function Orders() {
  useLocale()
  const [filter, setFilter] = useState<Filter>('all')
  const [slices, setSlices] = useState<Partial<Record<HuaqiuOrderCategory, Slice>>>({})
  const [busy, setBusy] = useState(false)
  const [moreBusy, setMoreBusy] = useState(false)
  const [error, setError] = useState('')
  const [refreshedAt, setRefreshedAt] = useState<string>()
  const [expanded, setExpanded] = useState<string>()
  const [epoch, setEpoch] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setBusy(true)
    setError('')
    loadOrders({ category: filter, ...(epoch === 0 ? {} : { refresh: true }) }, controller.signal)
      .then(response => {
        if (controller.signal.aborted) return
        setSlices(slicesOf(response))
        setRefreshedAt(response.refreshedAt)
        setExpanded(undefined)
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(translateMessage(reason instanceof Error ? reason.message : String(reason)))
      })
      .finally(() => { if (!controller.signal.aborted) setBusy(false) })
    return () => { controller.abort() }
  }, [filter, epoch])

  const items = useMemo(() => Object.values(slices)
    .flatMap(slice => slice?.items ?? [])
    .sort((left, right) => {
      const a = left.createdAt === undefined ? Number.NEGATIVE_INFINITY : Date.parse(left.createdAt)
      const b = right.createdAt === undefined ? Number.NEGATIVE_INFINITY : Date.parse(right.createdAt)
      if (a !== b) return b - a
      return `${left.category}:${left.id}`.localeCompare(`${right.category}:${right.id}`)
    }), [slices])

  const failures = useMemo(() => Object.values(slices)
    .filter((slice): slice is Slice => slice !== undefined && slice.state !== 'ok' && slice.state !== 'empty'), [slices])

  const hasMore = Object.values(slices).some(slice => slice?.hasMore === true)

  async function more() {
    const pending = Object.values(slices).filter((slice): slice is Slice => slice !== undefined && slice.hasMore)
    if (pending.length === 0) return
    setMoreBusy(true)
    setError('')
    try {
      let merged = slices
      for (const slice of pending) {
        const response = await loadOrders({ category: slice.category }, new AbortController().signal)
        merged = { ...merged, ...slicesOf(response, merged) }
        setSlices(merged)
        setRefreshedAt(response.refreshedAt)
      }
    } catch (reason) {
      setError(translateMessage(reason instanceof Error ? reason.message : String(reason)))
    } finally {
      setMoreBusy(false)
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
      <span>{t('orders.huaqiuOrders')}</span>
      <button type="button" onClick={() => setEpoch(value => value + 1)} disabled={busy || moreBusy}>
        {busy ? t('orders.refreshing') : t('orders.refresh')}
      </button>
    </header>
    <nav className="ew-tools" aria-label={t('orders.orderCategories')}>
      {filters.map(entry => <button key={entry.value} type="button" aria-pressed={filter === entry.value}
        onClick={() => setFilter(entry.value)}>{entry.label}</button>)}
      {refreshedAt !== undefined && <span className="ew-orders-time">{t('orders.lastRefreshed')} {formatOrderTime(refreshedAt)}</span>}
    </nav>
    {error !== '' && <p role="alert">{error}</p>}
    {failures.map(slice => <p key={slice.category} role="status" className="ew-orders-failure">
      {t('orders.providerFailure', { category: categoryLabel(slice.category), state: providerStateText(slice.state) })}
      {slice.message === undefined ? '' : ` — ${translateMessage(slice.message)}`}
    </p>)}
    <div className="ew-orders">
      {items.map(order => {
        const key = `${order.category}:${order.id}`
        return <OrderCard key={key} order={order} expanded={expanded === key}
          onToggle={() => setExpanded(current => current === key ? undefined : key)}/>
      })}
    </div>
    {busy && items.length === 0 && <p role="status" className="ew-orders-notice">{t('orders.readingHuaqiuOrders')}</p>}
    {isEmpty && <p role="status" className="ew-orders-notice">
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

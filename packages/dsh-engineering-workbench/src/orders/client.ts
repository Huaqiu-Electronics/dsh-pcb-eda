/**
 * Browser half of the Orders page: one route call, and the reading rules for
 * what came back.
 *
 * Everything here is a pure function over the normalised contract except
 * {@link loadOrders}, so the presentation decisions (what a status chip says,
 * which detail rows a category has, which host a link may point at) are
 * testable without a browser.
 *
 * @module
 */

import {
  ORDER_CATEGORY_LABELS,
  type HuaqiuOrder,
  type HuaqiuOrderCategory,
  type OrderArtifact,
  type OrdersResponse,
  type ProviderState,
} from './contract'
import { ORDERS_BROWSER_ROUTE, ORDERS_DOWNLOAD_ROUTE, ORDERS_OPEN_ROUTE, ORDERS_ROUTE, orderSiteUrl } from './sites'

/**
 * The route and the vendor page table live in `sites.ts` because the host half
 * needs the same values; they are re-exported here so the browser half keeps one
 * import surface. The page never builds a vendor URL itself: it links to
 * {@link orderOpenUrl}, and the host adds the session token (§4.2).
 */
export { ORDER_SITE_HOSTS, ORDER_SITE_PAGES, isAllowedOrderUrl, orderSiteUrl } from './sites'
export { ORDERS_BROWSER_ROUTE, ORDERS_DOWNLOAD_ROUTE, ORDERS_OPEN_ROUTE, ORDERS_ROUTE }

/**
 * The link the `在华秋查看` button opens.
 *
 * It points at this plugin's own handoff route rather than at the vendor, so the
 * token is attached by the host on the way out and never becomes part of this
 * renderer's state. The answer is a `302`, which the browser tab follows.
 *
 * A panel served from somewhere the route cannot be resolved against (a null
 * origin, a `file://` URL) falls back to the plain vendor page: the button still
 * takes the user to their orders, they just sign in there as before.
 *
 * @param category - which order list to open.
 * @param base - document URL to resolve against; defaults to the current page.
 */
export function orderOpenUrl(category: HuaqiuOrderCategory, base?: string): string {
  try {
    const url = new URL(ORDERS_OPEN_ROUTE, base ?? window.location.href)
    url.searchParams.set('category', category)
    return url.toString()
  } catch {
    return orderSiteUrl(category)
  }
}

/**
 * Open one order list in the user's own browser.
 *
 * The panel used to hand the page to an in-app tab, which is not the browser the
 * user is looking at — on the desktop build the click reads as "nothing
 * happened". This call asks the host to start the platform's browser instead; the
 * page it opens is the same signed-in handoff, built on that side.
 *
 * @param category - which order list to open.
 * @throws an `Error` whose message is user-facing, when the host refuses or the
 *   browser cannot be started (the caller falls back to the in-app tab).
 */
export async function openInSystemBrowser(category: HuaqiuOrderCategory): Promise<void> {
  const response = await fetch(ORDERS_BROWSER_ROUTE, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ category }),
  })
  if (!response.ok) {
    const body = await response.json().catch(() => undefined) as { error?: string } | undefined
    throw new Error(body?.error ?? `无法在系统浏览器中打开华秋订单（HTTP ${response.status}）。`)
  }
}

/**
 * The link a file name points at: this plugin's download route plus the handle.
 *
 * The route is the only thing in the URL — the vendor address and the session
 * token are resolved by the host when the link is followed, so a copied or
 * logged link leaks nothing but an opaque, expiring handle (§4.2).
 *
 * @param ref - the handle from {@link OrderArtifact.ref}.
 * @param base - document URL to resolve against; defaults to the current page.
 * @returns `undefined` when the route cannot be resolved (a null origin), and
 *   the caller then shows a plain name rather than a link to nowhere.
 */
export function artifactDownloadUrl(ref: string, base?: string): string | undefined {
  if (ref === '') return undefined
  try {
    const url = new URL(ORDERS_DOWNLOAD_ROUTE, base ?? window.location.href)
    url.searchParams.set('ref', ref)
    return url.toString()
  } catch {
    return undefined
  }
}

/**
 * The artifact a card's title *is*, when the title came from a file name.
 *
 * PCB orders are named after the uploaded package and 3D orders after the model,
 * so the title is the file the user means. A PCBA order is named after its
 * product, and its files appear in the detail view instead.
 */
export function titleArtifact(order: HuaqiuOrder): OrderArtifact | undefined {
  return (order.artifacts ?? []).find(file => file.name === order.title && file.ref !== undefined)
}

/** Which categories a request asks for. */
export interface OrdersFilter {
  /** `all` (or undefined) asks every provider. */
  readonly category?: HuaqiuOrderCategory | 'all'
  readonly refresh?: boolean
}

/**
 * Read one page of orders from the host route.
 * @param filter - category filter and whether to bypass the host's cache.
 * @param signal - cancellation when the tab closes or the filter changes.
 */
export async function loadOrders(filter: OrdersFilter, signal: AbortSignal): Promise<OrdersResponse> {
  const params = new URLSearchParams()
  if (filter.category !== undefined && filter.category !== 'all') params.set('category', filter.category)
  if (filter.refresh === true) params.set('refresh', '1')
  const suffix = params.toString()
  const response = await fetch(`${ORDERS_ROUTE}${suffix === '' ? '' : `?${suffix}`}`, {
    signal,
    headers: { accept: 'application/json' },
  })
  if (!response.headers.get('content-type')?.includes('application/json')) {
    if (response.status === 404) throw new Error('订单服务尚未加载，请从系统托盘退出华秋 DSH 后重新打开。')
    throw new Error(`订单服务响应异常（HTTP ${response.status}）。`)
  }
  const body = await response.json() as OrdersResponse & { error?: string }
  if (!response.ok || body.error !== undefined) throw new Error(body.error ?? '订单服务暂时不可用。')
  return body
}

/** Chinese label for a provider state, for the failure banner. */
export const PROVIDER_STATE_TEXT: Readonly<Record<ProviderState, string>> = Object.freeze({
  ok: '正常',
  empty: '暂无订单',
  unauthenticated: '未连接华秋账号',
  network: '网络不可用',
  'rate-limited': '请求过于频繁',
  'invalid-response': '返回数据无法识别',
  unavailable: '服务暂时不可用',
})

/** Category chip text. */
export function categoryLabel(category: HuaqiuOrderCategory): string {
  return ORDER_CATEGORY_LABELS[category]
}

/** `2026-05-18 18:20` — the order time as the vendor shows it, in local terms. */
export function formatOrderTime(iso: string | undefined): string | undefined {
  if (iso === undefined) return undefined
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return undefined
  return parsed.toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  })
}

/** `¥61.00`, from the normalised amount. */
export function formatMoney(amount: HuaqiuOrder['amount']): string | undefined {
  if (amount === undefined) return undefined
  const digits = amount.currency === 'CNY' ? '¥' : `${amount.currency} `
  return `${digits}${amount.value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/**
 * The status chip text.
 *
 * A published label wins verbatim (§11). Without one the raw code is shown, and
 * labelled as a code: pretending a bare `99` means something would be the exact
 * invention this integration refuses to make.
 */
export function statusText(order: HuaqiuOrder): string {
  const label = order.status.label.trim()
  if (label !== '') return label
  const raw = order.status.raw
  if (raw === null || raw === '') return '状态未知'
  return `状态 ${String(raw)}`
}

/** Tone for the status chip, from the evidenced lifecycle only. */
export function statusTone(order: HuaqiuOrder): 'ok' | 'warn' | 'muted' | 'plain' {
  switch (order.status.normalized) {
    case 'completed':
    case 'shipped':
      return 'ok'
    case 'unpaid':
      return 'warn'
    case 'cancelled':
    case 'expired':
      return 'muted'
    default:
      return 'plain'
  }
}

/** Payment chip text, only when the payload actually evidences it. */
export function paymentText(order: HuaqiuOrder): string | undefined {
  const paid = order.details.paid
  if (paid === true) return '已支付'
  if (paid === false) return '未支付'
  return undefined
}

/** One row of the detail list. */
export interface DetailRow {
  readonly label: string
  readonly value: string
  /**
   * Files this row shows, when it shows files.
   *
   * A row with artifacts renders each name as a download link; `value` stays as
   * the plain-text form for anything that only reads strings (and for the
   * accessible name of a row that has no files to link).
   */
  readonly artifacts?: readonly OrderArtifact[]
}

function recordOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function textOf(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text === '' ? undefined : text
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value !== 'string' || value.trim() === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function millimetres(value: unknown, unit = 'mm'): string | undefined {
  const parsed = numberOf(value)
  return parsed === undefined ? undefined : `${Number(parsed.toFixed(2))}${unit === '' ? '' : ` ${unit}`}`
}

function moneyText(value: unknown): string | undefined {
  const parsed = numberOf(value)
  return parsed === undefined
    ? undefined
    : `¥${parsed.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function row(label: string, value: string | undefined): DetailRow | undefined {
  return value === undefined ? undefined : { label, value }
}

function fileRow(label: string, artifacts: readonly OrderArtifact[]): DetailRow | undefined {
  if (artifacts.length === 0) return undefined
  const value = artifacts.map(file => file.kind === undefined ? file.name : `${file.name}（${file.kind}）`).join('、')
  return { label, value, artifacts }
}

/** The provider-specific rows of one order's detail view (§8.2). */
export function detailRows(order: HuaqiuOrder): DetailRow[] {
  const details = order.details
  const rows: (DetailRow | undefined)[] = [
    row('订单号', order.orderNumber ?? order.id),
  ]
  if (order.category === 'pcb') {
    const images = Array.isArray(details.images) ? details.images.length : 0
    const schedule = Array.isArray(details.schedule) ? details.schedule.length : 0
    rows.push(
      row('层数', textOf(details.layers)),
      row('尺寸', details.lengthMm === null || details.widthMm === null
        ? undefined
        : `${millimetres(details.lengthMm)} × ${millimetres(details.widthMm)}`),
      row('板厚', millimetres(details.thicknessMm)),
      row('数量', textOf(details.quantity)),
      row('板材', textOf(details.material)),
      row('颜色', textOf(details.color)),
      row('表面处理', textOf(details.surfaceFinish)),
      row('交期', textOf(details.deliveryTime)),
      row('订单类型', textOf(details.orderStyle)),
      row('重量', details.weightKg === null ? undefined : `${String(details.weightKg)} kg`),
      row('原始状态', textOf(details.statusCode)),
      row('站点文案', textOf(details.statusDesc)),
      row('生产节点', schedule === 0 ? undefined : `${String(schedule)} 项`),
      row('付款时间', textOf(details.payTime)),
      row('预览图', images === 0 ? undefined : `${String(images)} 张`),
    )
  } else if (order.category === 'pcba') {
    // The files the demand carries (BOM, PCB design, position file). Each name is
    // a download link; the row keeps a plain-text value for its accessible name.
    const files = order.artifacts ?? []
    const bom = recordOf(details.bom)
    const assembly = Array.isArray(details.assembly) ? details.assembly.map(recordOf) : []
    rows.push(
      row('产品', textOf(details.productName)),
      row('数量', textOf(details.quantity)),
      row('需求状态', textOf(details.demandStatus)),
      row('支付状态', textOf(details.payStatus)),
      row('报价状态', textOf(details.quoteStatus)),
      row('审核状态', textOf(details.reviewStatus)),
      row('工程状态', textOf(details.engineeringStatus)),
      row('样品状态', textOf(details.sampleStatus)),
      row('物料种类', textOf(details.materials)),
      row('BOM', bom.quantity === null || bom.quantity === undefined
        ? undefined
        : `${String(numberOf(bom.quantity))} 套${textOf(bom.number) === undefined ? '' : ` · ${textOf(bom.number) as string}`}`),
      row('贴装面', assembly.length === 0
        ? undefined
        : (numberOf(assembly[0]?.singleOrDouble) ?? 0) > 1 ? '双面' : '单面'),
      fileRow('文件', files),
      row('售后', details.afterSales === true ? '有售后记录' : undefined),
    )
  } else {
    const items = Array.isArray(details.items) ? details.items.map(recordOf) : []
    const first = items[0]
    const surfaces = first !== undefined && Array.isArray(first.surface)
      ? first.surface.map(textOf).filter((entry): entry is string => entry !== undefined)
      : []
    rows.push(
      row('材料', first === undefined ? undefined : textOf(first.material)),
      row('颜色', first === undefined ? undefined : textOf(first.color)),
      row('尺寸', first === undefined
        ? undefined
        : [first.lengthMm, first.widthMm, first.heightMm].every(value => numberOf(value) !== undefined)
          ? `${millimetres(first.lengthMm)} × ${millimetres(first.widthMm)} × ${millimetres(first.heightMm)}`
          : undefined),
      row('体积', first === undefined || numberOf(first.volumeCm3) === undefined
        ? undefined
        : `${String(numberOf(first.volumeCm3))} cm³`),
      row('重量', first === undefined || numberOf(first.weightG) === undefined
        ? undefined
        : `${String(numberOf(first.weightG))} g`),
      row('表面处理', surfaces.length === 0 ? undefined : surfaces.join('、')),
      row('数量', textOf(details.quantity === undefined ? order.quantity : details.quantity) ?? textOf(order.quantity)),
      // The model is downloaded through the vendor's own file route, built from
      // the item's id and name (see `print3dFileUrl`); the row is a link too.
      fileRow('模型文件', order.artifacts ?? []),
      row('物料件数', items.length === 0 ? undefined : `${String(items.length)} 件`),
      row('预计发货', textOf(details.estimatedShippingDate)?.slice(0, 16).replace('T', ' ')),
      row('快递', textOf(details.expressName) === undefined
        ? undefined
        : `${textOf(details.expressName) as string}${textOf(details.expressService) === undefined ? '' : ` · ${textOf(details.expressService) as string}`}`),
      row('运费', moneyText(details.freight)),
      row('优惠', moneyText(details.discount)),
      row('实付', moneyText(details.paidAmount)),
      row('完成时间', textOf(details.finishTime)?.slice(0, 16).replace('T', ' ')),
      row('原始状态', textOf(details.orderStatusShow) ?? textOf(order.status.raw)),
    )
  }
  return rows.filter((entry): entry is DetailRow => entry !== undefined)
}

/** Preview images a detail view may show (public CDN URLs only). */
export function detailImages(order: HuaqiuOrder): string[] {
  const images = order.details.images
  const list = Array.isArray(images) ? images : []
  const urls = list
    .map(textOf)
    .filter((url): url is string => url !== undefined)
    .filter(url => {
      try {
        const parsed = new URL(url)
        return parsed.protocol === 'https:' || parsed.protocol === 'http:'
      } catch {
        return false
      }
    })
  return [...new Set(urls)]
}

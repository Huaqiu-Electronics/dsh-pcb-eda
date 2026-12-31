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
import { acceptLanguage, currentLocale, intlLocale, t, translateMessage, type CopyKey } from '../i18n'

import {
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
 * The handoff used to establish the vendor session for downloads.
 *
 * It points at this plugin's own handoff route rather than at the vendor, so the
 * token is attached by the host on the way out. The answer is a `302`.
 *
 * A panel served from somewhere the route cannot be resolved against (a null
 * origin, a `file://` URL) falls back to the vendor page reference.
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
    throw new Error(body?.error !== undefined ? translateMessage(body.error) : t('common.theHuaqiuOrderCouldNot', { status: response.status }))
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
 * PCB orders are named after the uploaded package, and 3D printing and CNC
 * orders after the model, so the title is the file the user means. A PCBA order
 * is named after its product, and its files appear in the detail view instead.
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
    headers: { accept: 'application/json', 'accept-language': acceptLanguage() },
  })
  if (!response.headers.get('content-type')?.includes('application/json')) {
    if (response.status === 404) throw new Error(t('orders.theOrderServiceIsNot'))
    throw new Error(t('orders.orderServiceReturnedAnUnexpected', { status: response.status }))
  }
  const body = await response.json() as OrdersResponse & { error?: string }
  if (!response.ok || body.error !== undefined) throw new Error(body.error === undefined ? t('common.orderServiceIsTemporarilyUnavailable') : translateMessage(body.error))
  return body
}

/** Copy keys for provider states; the source text stays in `locales.ts`. */
const PROVIDER_STATE_KEY: Readonly<Record<ProviderState, CopyKey>> = Object.freeze({
  ok: 'common.ok',
  empty: 'common.noOrders',
  unauthenticated: 'common.huaqiuAccountNotConnected',
  network: 'common.networkUnavailable',
  'rate-limited': 'common.tooManyRequests',
  'invalid-response': 'common.unrecognizedResponse',
  unavailable: 'common.serviceTemporarilyUnavailable',
})

/** Category copy keys for the filter strip and the card's category chip. */
const ORDER_CATEGORY_KEY: Readonly<Record<HuaqiuOrderCategory, CopyKey>> = Object.freeze({
  pcb: 'common.pcb',
  pcba: 'common.pcba',
  '3d-print': 'common.n3dPrinting',
  cnc: 'common.cncMachining',
})

/** Provider-state sentence in the active UI locale. */
export function providerStateText(state: ProviderState): string {
  return t(PROVIDER_STATE_KEY[state])
}

/** Category chip text. */
export function categoryLabel(category: HuaqiuOrderCategory): string {
  return t(ORDER_CATEGORY_KEY[category])
}

/** Stable keys for the file kinds this app attaches to normalized orders. */
const ARTIFACT_KIND_KEY: Readonly<Record<string, CopyKey>> = Object.freeze({
  'PCB 文件': 'common.pcbFile',
  '钢网文件': 'orders.kindStencil',
  'PCB 设计文件': 'common.pcbDesignFiles',
  '坐标文件': 'common.placementFile',
  BOM: 'common.bom',
  '其他': 'common.other',
  '3D 模型': 'common.n3dModel',
  'CNC 模型': 'orders.kindCncModel',
})

/** Locale-appropriate separator for inline lists. */
export function listSeparator(): string {
  return currentLocale() === 'en' ? ', ' : '、'
}

/** Localized kind text for an order artifact, leaving unknown vendor kinds as published. */
export function artifactKindLabel(kind: string): string {
  const key = ARTIFACT_KIND_KEY[kind]
  return key === undefined ? translateMessage(kind) : t(key)
}

/** A file name plus its localized kind, e.g. `demo.stl（3D model）`. */
export function artifactText(file: OrderArtifact): string {
  return file.kind === undefined
    ? file.name
    : `${file.name}${t('orders.text', { kind: artifactKindLabel(file.kind) })}`
}

/** Localized title, including the generic fallback used when an order has no name. */
export function orderTitle(order: HuaqiuOrder): string {
  if (order.details.untitled !== true) return order.title
  switch (order.category) {
    case '3d-print':
      return t('common.n3dPrint', { id: order.id })
    case 'cnc':
      return t('orders.cncMachiningTitle', { id: order.id })
    default:
      return order.title
  }
}

function joinParts(parts: readonly (string | undefined)[]): string | undefined {
  const kept = parts.filter((part): part is string => part !== undefined)
  return kept.length === 0 ? undefined : kept.join(' · ')
}

/**
 * The one-line summary under an order title, built in the active UI locale.
 *
 * Only the text this app itself composes is translated (units, counts, file
 * kinds). Vendor-supplied values such as material names, colors and finish
 * names are shown as published.
 */
export function orderDescription(order: HuaqiuOrder): string | undefined {
  const details = order.details
  if (order.category === 'pcb') {
    const layers = numberOf(details.layers)
    const length = numberOf(details.lengthMm)
    const width = numberOf(details.widthMm)
    return joinParts([
      layers === undefined ? undefined : t('common.layers', { layers: String(layers) }),
      length === undefined || width === undefined
        ? undefined
        : `${Number(length.toFixed(2))}×${Number(width.toFixed(2))} mm`,
      textOf(details.material),
      textOf(details.color),
    ]) ?? order.description
  }
  if (order.category === 'pcba') {
    const quantity = numberOf(details.quantity ?? order.quantity)
    const files = Array.isArray(order.artifacts) ? order.artifacts.length : 0
    const materials = numberOf(details.materials)
    return joinParts([
      quantity === undefined ? undefined : t('common.parts', { quantity: String(quantity) }),
      files === 0 ? undefined : t('common.files', { uploads: String(files) }),
      materials === undefined ? undefined : t('common.partTypes', { materials: String(materials) }),
    ]) ?? order.description
  }
  const items = Array.isArray(details.items) ? details.items.map(recordOf) : []
  const first = items[0]
  if (first === undefined) return order.description
  const length = numberOf(first.lengthMm)
  const width = numberOf(first.widthMm)
  const height = numberOf(first.heightMm)
  const surfaces = Array.isArray(first.surface)
    ? first.surface.map(textOf).filter((entry): entry is string => entry !== undefined)
    : []
  return joinParts([
    textOf(first.material),
    textOf(first.color),
    length === undefined || width === undefined || height === undefined
      ? undefined
      : `${Number(length.toFixed(2))}×${Number(width.toFixed(2))}×${Number(height.toFixed(2))} mm`,
    surfaces.length === 0 ? undefined : surfaces.join(listSeparator()),
    order.category === 'cnc' ? textOf(first.roughness) : undefined,
    order.category === 'cnc' ? textOf(first.tolerance) : undefined,
  ]) ?? order.description
}

/** `2026-05-18 18:20` — the order time as the vendor shows it, in local terms. */
export function formatOrderTime(iso: string | undefined): string | undefined {
  if (iso === undefined) return undefined
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return undefined
  return parsed.toLocaleString(intlLocale(), {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  })
}

/** `¥61.00`, from the normalised amount. */
export function formatMoney(amount: HuaqiuOrder['amount']): string | undefined {
  if (amount === undefined) return undefined
  const digits = amount.currency === 'CNY' ? '¥' : `${amount.currency} `
  return `${digits}${amount.value.toLocaleString(intlLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/**
 * The status chip text.
 *
 * A published label wins verbatim (§11). Without one the raw code is shown, and
 * labelled as a code: pretending a bare `99` means something would be the exact
 * invention this integration refuses to make.
 */
export function reviewStatus(order:HuaqiuOrder) {
  const {raw,label}=order.status
  if(label.trim()==='审核通过' || raw==='审核通过')return 'approved'
  if(label.trim())return undefined
  switch(String(raw)){
    case '99':return 'draft'
    case '100':return 'waiting'
    case '200':return 'review'
  }
}

export function statusText(order: HuaqiuOrder): string {
  const status=reviewStatus(order)
  if(status)return t(`studio.${status}`)
  const label = order.status.label.trim()
  if (label !== '') return translateMessage(label)
  const raw = order.status.raw
  if (raw === null || raw === '') return t('orders.statusUnknown')
  return t('orders.status', { raw: String(raw) })
}

/** Tone for the status chip, from the evidenced lifecycle only. */
export function statusTone(order: HuaqiuOrder): 'ok' | 'warn' | 'muted' | 'plain' {
  if(reviewStatus(order)==='approved')return 'ok'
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
  if (paid === true) return t('orders.paid2')
  if (paid === false) return t('orders.unpaid')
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
    : `¥${parsed.toLocaleString(intlLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function row(label: string, value: string | undefined): DetailRow | undefined {
  return value === undefined ? undefined : { label, value: translateMessage(value) }
}

function fileRow(label: string, artifacts: readonly OrderArtifact[]): DetailRow | undefined {
  if (artifacts.length === 0) return undefined
  const value = artifacts.map(artifactText).join(listSeparator())
  return { label, value, artifacts }
}

/** The provider-specific rows of one order's detail view (§8.2). */
export function detailRows(order: HuaqiuOrder): DetailRow[] {
  const details = order.details
  const rows: (DetailRow | undefined)[] = [
    row(t('orders.orderNumber'), order.orderNumber ?? order.id),
  ]
  if (order.category === 'pcb') {
    const images = Array.isArray(details.images) ? details.images.length : 0
    const schedule = Array.isArray(details.schedule) ? details.schedule.length : 0
    rows.push(
      row(t('orders.layers'), textOf(details.layers)),
      row(t('orders.size'), details.lengthMm === null || details.widthMm === null
        ? undefined
        : `${millimetres(details.lengthMm)} × ${millimetres(details.widthMm)}`),
      row(t('orders.thickness'), millimetres(details.thicknessMm)),
      row(t('orders.quantity'), textOf(details.quantity)),
      row(t('orders.material2'), textOf(details.material)),
      row(t('orders.color'), textOf(details.color)),
      row(t('orders.surfaceFinish'), textOf(details.surfaceFinish)),
      row(t('orders.leadTime'), textOf(details.deliveryTime)),
      row(t('orders.orderType'), textOf(details.orderStyle)),
      row(t('orders.weight'), details.weightKg === null ? undefined : `${String(details.weightKg)} kg`),
      row(t('orders.originalStatus'), textOf(details.statusCode)),
      row(t('orders.siteStatusText'), textOf(details.statusDesc)),
      row(t('orders.productionMilestones'), schedule === 0 ? undefined : t('orders.items', { schedule: String(schedule) })),
      row(t('orders.paymentTime'), textOf(details.payTime)),
      row(t('orders.previewImages'), images === 0 ? undefined : t('orders.images', { images: String(images) })),
    )
  } else if (order.category === 'pcba') {
    // The files the demand carries (BOM, PCB design, position file). Each name is
    // a download link; the row keeps a plain-text value for its accessible name.
    const files = order.artifacts ?? []
    const bom = recordOf(details.bom)
    const assembly = Array.isArray(details.assembly) ? details.assembly.map(recordOf) : []
    rows.push(
      row(t('orders.product'), textOf(details.productName)),
      row(t('orders.quantity'), textOf(details.quantity)),
      row(t('orders.demandStatus'), textOf(details.demandStatus)),
      row(t('orders.paymentStatus'), textOf(details.payStatus)),
      row(t('orders.quoteStatus'), textOf(details.quoteStatus)),
      row(t('orders.reviewStatus'), textOf(details.reviewStatus)),
      row(t('orders.engineeringStatus'), textOf(details.engineeringStatus)),
      row(t('orders.sampleStatus'), textOf(details.sampleStatus)),
      row(t('orders.partTypes'), textOf(details.materials)),
      row('BOM', bom.quantity === null || bom.quantity === undefined
        ? undefined
        : t('orders.sets', { sets: String(numberOf(bom.quantity)), number: textOf(bom.number) === undefined ? '' : ` · ${textOf(bom.number) as string}` })),
      row(t('orders.assemblySide'), assembly.length === 0
        ? undefined
        : (numberOf(assembly[0]?.singleOrDouble) ?? 0) > 1 ? t('orders.doubleSided') : t('orders.singleSided')),
      fileRow(t('mech.file'), files),
      row(t('orders.afterSales'), details.afterSales === true ? t('orders.hasAfterSalesRecord') : undefined),
    )
  } else {
    // 3D printing and CNC machining share the same page-order shape: items with
    // a nested product, plus shipping and payment facts. CNC adds the machining
    // roughness and tolerance chosen for the part.
    const isCnc = order.category === 'cnc'
    const items = Array.isArray(details.items) ? details.items.map(recordOf) : []
    const first = items[0]
    const surfaces = first !== undefined && Array.isArray(first.surface)
      ? first.surface.map(textOf).filter((entry): entry is string => entry !== undefined)
      : []
    rows.push(
      row(t('orders.material'), first === undefined ? undefined : textOf(first.material)),
      row(t('orders.color'), first === undefined ? undefined : textOf(first.color)),
      row(t('orders.size'), first === undefined
        ? undefined
        : [first.lengthMm, first.widthMm, first.heightMm].every(value => numberOf(value) !== undefined)
          ? `${millimetres(first.lengthMm)} × ${millimetres(first.widthMm)} × ${millimetres(first.heightMm)}`
          : undefined),
      row(t('orders.volume'), first === undefined || numberOf(first.volumeCm3) === undefined
        ? undefined
        : `${String(numberOf(first.volumeCm3))} cm³`),
      row(t('orders.weight'), first === undefined || numberOf(first.weightG) === undefined
        ? undefined
        : `${String(numberOf(first.weightG))} g`),
      row(t('orders.surfaceFinish'), surfaces.length === 0 ? undefined : surfaces.join('、')),
      row(t('orders.roughness'), isCnc && first !== undefined ? textOf(first.roughness) : undefined),
      row(t('orders.tolerance'), isCnc && first !== undefined ? textOf(first.tolerance) : undefined),
      row(t('orders.quantity'), textOf(details.quantity === undefined ? order.quantity : details.quantity) ?? textOf(order.quantity)),
      // The model is downloaded through the vendor's own file route, built from
      // the item's id and name (see `print3dFileUrl` / `cncFileUrl`); the row is a link too.
      fileRow(t('orders.modelFiles'), order.artifacts ?? []),
      row(t('orders.parts2'), items.length === 0 ? undefined : t('orders.parts', { items: String(items.length) })),
      row(t('orders.estimatedDispatch'), textOf(details.estimatedShippingDate)?.slice(0, 16).replace('T', ' ')),
      row(t('orders.courier'), textOf(details.expressName) === undefined
        ? undefined
        : `${textOf(details.expressName) as string}${textOf(details.expressService) === undefined ? '' : ` · ${textOf(details.expressService) as string}`}`),
      row(t('orders.freight'), moneyText(details.freight)),
      row(t('orders.discount'), moneyText(details.discount)),
      row(t('orders.paid'), moneyText(details.paidAmount)),
      row(t('orders.completed'), textOf(details.finishTime)?.slice(0, 16).replace('T', ' ')),
      row(t('orders.originalStatus'), textOf(details.orderStatusShow) ?? textOf(order.status.raw)),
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

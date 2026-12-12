/**
 * Host half of the Orders page: token resolution, query parsing, one service.
 *
 * The renderer never sees a Huaqiu token (§4.2/§12). It asks this route for
 * normalised orders; the token is read here, placed in an `authorization`
 * header by the providers, and never enters a response.
 *
 * The token comes from the product's existing authentication, through the same
 * narrow capability the artifact host uses: `huaqiuAuth.auth.getAccessToken()`.
 * `HUAQIU_ACCESS_TOKEN` is honoured first so a scripted or smoke run can pin a
 * credential without a login window — the same precedence the place-order path
 * already gives it.
 *
 * @module
 */

import { t } from '../i18n'
import { ORDER_CATEGORIES, type HuaqiuOrderCategory, type OrderListOptions, type OrdersResponse } from './contract'
import {
  ArtifactFailure,
  downloadArtifact,
  tokenForUrl,
  type ArtifactResponse,
} from './download'
import { HuaqiuOrdersService } from './service'
import {
  ORDERS_BROWSER_ROUTE,
  ORDERS_DOWNLOAD_ROUTE,
  ORDERS_OPEN_ROUTE,
  ORDERS_ROUTE,
  ORDER_TOKEN_PARAM,
  isAllowedOrderUrl,
  orderSiteUrl,
} from './sites'
import { launchInBrowser, type LaunchResult } from './launch'

/** The routes the Orders page reads; re-exported so the host half names them once. */
export { ORDERS_BROWSER_ROUTE, ORDERS_DOWNLOAD_ROUTE, ORDERS_OPEN_ROUTE, ORDERS_ROUTE }

/** The host context members this module needs (Cordis service lookup only). */
export interface OrdersHostContext {
  get(name: string): unknown
}

/** Shape of the `huaqiuAuth` service this module depends on. */
interface AuthLike {
  readonly auth?: { getAccessToken?: () => Promise<string | null> } | undefined
}

/**
 * Resolve the access token for one request.
 *
 * Never throws and never logs: an unreachable auth service is the same user
 * state as "not signed in", which the Orders page already knows how to show.
 */
export function accessToken(host: OrdersHostContext): () => Promise<string | undefined> {
  return async () => {
    const explicit = process.env.HUAQIU_ACCESS_TOKEN?.trim()
    if (explicit !== undefined && explicit !== '') return explicit
    let auth: AuthLike | undefined
    try {
      auth = host.get('huaqiuAuth') as AuthLike | undefined
    } catch {
      return undefined
    }
    try {
      const token = await auth?.auth?.getAccessToken?.()
      const trimmed = token?.trim()
      return trimmed === undefined || trimmed === '' ? undefined : trimmed
    } catch {
      return undefined
    }
  }
}

let cached: { host: OrdersHostContext; service: HuaqiuOrdersService } | undefined

/**
 * The process's one order service.
 *
 * One instance, not one per request: the short-lived page cache only works if
 * consecutive requests share it. Rebuilt when the host object changes (a plugin
 * reload gives a new context).
 */
export function ordersService(host: OrdersHostContext): HuaqiuOrdersService {
  if (cached?.host !== host) {
    cached = { host, service: new HuaqiuOrdersService({ token: accessToken(host) }) }
  }
  return cached.service
}

/** A query this route refuses; the handler answers 400. */
function badRequest(message: string): Error {
  return Object.assign(new Error(message), { status: 400, code: 'invalid-request' })
}

function categoryOf(value: string | null | undefined): HuaqiuOrderCategory | undefined {
  if (value === null || value === undefined || value === '' || value === 'all') return undefined
  const found = ORDER_CATEGORIES.find(candidate => candidate === value)
  if (found === undefined) {
    throw badRequest(t('orders.unknownOrderTypeAvailableAll', { value, categories: ORDER_CATEGORIES.join(' / ') }))
  }
  return found
}

function pageOf(value: string | null | undefined, field: string): number | undefined {
  if (value === null || value === undefined || value === '') return undefined
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1) throw badRequest(t('orders.parameterMustBeAPositive', { field }))
  return parsed
}

/** The raw query fields the route reads. */
export interface OrdersQuery {
  readonly category?: string | null
  readonly page?: string | null
  readonly pageSize?: string | null
  readonly refresh?: string | null
}

/**
 * Turn a route query into service options.
 * @throws an `Error` carrying `status: 400` when a field cannot be honoured.
 */
export function ordersOptions(query: OrdersQuery): OrderListOptions {
  const category = categoryOf(query.category)
  const page = pageOf(query.page, 'page')
  const pageSize = pageOf(query.pageSize, 'pageSize')
  return {
    ...(category === undefined ? {} : { category }),
    ...(page === undefined ? {} : { page }),
    ...(pageSize === undefined ? {} : { pageSize }),
    refresh: query.refresh === '1' || query.refresh === 'true',
  }
}

/**
 * Read orders for one request.
 * @param host - host context, used to resolve the token.
 * @param query - the route's query fields.
 * @param signal - cancellation of the HTTP request.
 */
export async function listHuaqiuOrders(
  host: OrdersHostContext,
  query: OrdersQuery,
  signal?: AbortSignal,
): Promise<OrdersResponse> {
  const options = ordersOptions(query)
  return ordersService(host).listOrders({ ...options, ...(signal === undefined ? {} : { signal }) })
}

/**
 * Whether {@link openHuaqiuOrders} may put the access token in a URL.
 *
 * On by default, because the captured traffic proves the vendor's own pages are
 * opened as `.../list?token=…` and the site consumes the parameter (§4.3). It is
 * still a switch: `HUAQIU_ORDER_SSO=0` (or `false` / `off`) turns the handoff
 * off without a rebuild, and the button then opens the plain list page.
 */
export function ssoHandoffEnabled(): boolean {
  const flag = process.env.HUAQIU_ORDER_SSO?.trim().toLowerCase()
  return flag !== '0' && flag !== 'false' && flag !== 'off'
}

/** What the handoff route reads. */
export interface OrdersOpenQuery {
  readonly category?: string | null
}

/**
 * The vendor URL one order category opens, with the session token when possible.
 *
 * The destination comes from {@link orderSiteUrl} — a fixed table — and the
 * result is re-checked against the allow-list, so neither a payload nor a query
 * string can steer the redirect to another host.
 *
 * @param host - host context, used to resolve the token.
 * @param query - the requested category; `all` is refused, since the vendor has
 *   one page per category and no combined one.
 * @returns an absolute `https://www.hqpcb.com/...` URL.
 * @throws an `Error` carrying `status: 400` when the category is missing/unknown.
 */
export async function openHuaqiuOrders(host: OrdersHostContext, query: OrdersOpenQuery): Promise<string> {
  const requested = query.category?.trim() ?? ''
  if (requested === '' || requested === 'all') {
    throw badRequest(t('orders.parameterCategoryIsRequiredAnd'))
  }
  const category = categoryOf(requested)
  if (category === undefined) throw badRequest(t('orders.parameterCategoryIsRequiredPcb'))

  const page = orderSiteUrl(category)
  if (!ssoHandoffEnabled()) return page

  const token = await accessToken(host)()
  if (token === undefined) return page

  const target = new URL(page)
  target.searchParams.set(ORDER_TOKEN_PARAM, token)
  const href = target.toString()
  return isAllowedOrderUrl(href) ? href : page
}

/** What the browser route reads. */
export interface OrdersBrowserQuery {
  readonly category?: string | null
}

/**
 * Open one order list in the user's own browser.
 *
 * The address is the signed-in handoff {@link openHuaqiuOrders} builds — the
 * token rides in its query, which is the shape the vendor's own pages consume
 * (§4.3) — and it is checked against the allow-list once more before anything
 * starts, so a redirect table edit cannot turn this into "run a browser on
 * whatever a payload said".
 *
 * @param host - host context, used to resolve the token.
 * @param query - the requested category.
 * @param launch - the OS opener; a test passes one that records the URL.
 * @throws an `Error` carrying `status` (400/503/502) when the page is unknown or
 *   the browser cannot be started.
 */
export async function openHuaqiuExternally(
  host: OrdersHostContext,
  query: OrdersBrowserQuery,
  launch: (url: string) => Promise<LaunchResult> = launchInBrowser,
): Promise<LaunchResult> {
  const location = await openHuaqiuOrders(host, query)
  if (!isAllowedOrderUrl(location)) {
    throw Object.assign(new Error(t('orders.theHuaqiuOrderAddressIs')), { status: 502, code: 'invalid-target' })
  }
  try {
    return await launch(location)
  } catch (error) {
    throw Object.assign(
      new Error(t('orders.theSystemBrowserCouldNot')),
      { status: 503, code: 'no-launcher', cause: error },
    )
  }
}

/** What the download route reads. */
export interface OrdersDownloadQuery {
  readonly ref?: string | null
}

/** What a download attempt produced. */
export type DownloadOutcome =
  | { readonly kind: 'file'; readonly file: ArtifactResponse }
  /**
   * The vendor refused to serve the file to this process.
   *
   * The PCB file backend authorises by the site's *browser session*: with the API
   * token, with the token as a query parameter, and with a browser's own headers
   * it answers `403 Access Forbidden`, and so does a cookie-less browser. The
   * only credential that opens it is the session the vendor's own 下载 button
   * rides on. So the route hands the browser that address and lets it try, rather
   * than pretending the server can fetch it.
   */
  | { readonly kind: 'vendor'; readonly url: string }

/**
 * Serve one retained file.
 *
 * The handle is the only input the renderer supplies, and the URL it resolves to
 * is re-validated at fetch time, so a rewritten query cannot reach another host.
 * The token is added only when the file lives on the provider's own API host —
 * a CDN is a different origin and does not get the session (`download.ts`).
 *
 * A vendor that answers with a login page instead of bytes (the PCB file backend
 * does that to every server-side request) is not an error the user can act on
 * here: the outcome names the vendor's own address so the route can hand the
 * browser over and let the site's session try.
 *
 * @param host - host context, used to resolve the token.
 * @param query - the `ref` handle from the link.
 * @param signal - cancellation, so a closed tab aborts the upstream fetch.
 * @throws an `Error` carrying `status` (400/404/410) when the handle is unusable.
 */
export async function downloadHuaqiuArtifact(
  host: OrdersHostContext,
  query: OrdersDownloadQuery,
  signal?: AbortSignal,
): Promise<DownloadOutcome> {
  const ref = query.ref?.trim() ?? ''
  if (ref === '') throw badRequest(t('orders.parameterRefIsRequired'))
  const retained = ordersService(host).artifact(ref)
  if (retained === undefined) {
    throw Object.assign(new Error(t('orders.thisDownloadLinkHasExpired')), { status: 410, code: 'expired' })
  }
  const token = tokenForUrl(retained.url, retained.category)
    ? await accessToken(host)()
    : undefined
  try {
    const file = await downloadArtifact({
      url: retained.url,
      name: retained.name,
      ...(token === undefined ? {} : { token }),
      ...(signal === undefined ? {} : { signal }),
    })
    return { kind: 'file', file }
  } catch (error) {
    if (error instanceof ArtifactFailure && error.status === 0) {
      return { kind: 'vendor', url: retained.url }
    }
    throw error
  }
}

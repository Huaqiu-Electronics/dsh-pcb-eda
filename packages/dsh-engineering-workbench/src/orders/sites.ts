/**
 * Where an order lives on the vendor's own site, and the routes this plugin
 * answers for it.
 *
 * Shared by both halves on purpose: the host half builds the signed-in handoff
 * redirect and is the only side that ever holds a token, while the browser half
 * only names the route. Nothing here imports a Node API, so the module is safe
 * in either bundle.
 *
 * The vendor pages are a fixed table rather than data from a response: a
 * redirect target must never be something a payload or a query string can pick.
 * The same holds for the download address of a 3D model or a CNC model, which
 * this module *builds* from the file id and name the payload publishes (see
 * {@link print3dFileUrl} and {@link cncFileUrl}).
 *
 * @module
 */

import type { HuaqiuOrderCategory } from './contract'

/** The route the Orders page reads. */
export const ORDERS_ROUTE = '/api/v1/engineering-workbench/orders'

/**
 * The route that sends the user to the vendor's own order list, signed in.
 *
 * It answers with a `302` to {@link ORDER_SITE_PAGES}, carrying the session as a
 * query token when one is available (the URL shape the captured traffic came
 * from, §4.3). The browser half links to *this* route, never to the vendor, so
 * the token is added by the host and never enters renderer state (§4.2).
 */
export const ORDERS_OPEN_ROUTE = '/api/v1/engineering-workbench/orders/open'

/**
 * The route that hands one vendor page to the OS default browser.
 *
 * A redirect cannot start a browser, so this one is a `POST` the panel makes on
 * click: the host builds the same signed-in handoff URL as
 * {@link ORDERS_OPEN_ROUTE} and runs the platform's "open" command with it. The
 * two are kept apart because a browser navigation follows the first and the
 * host answers this one itself.
 */
export const ORDERS_BROWSER_ROUTE = '/api/v1/engineering-workbench/orders/browser'

/**
 * The route that serves one fabrication file.
 *
 * It takes the opaque handle the order list handed out (`?ref=…`), never a URL,
 * so a link cannot be rewritten into a request for something else. The host
 * resolves the handle to the vendor's private URL and streams the bytes (§12) —
 * or, for a backend that only answers the site's own browser session, answers
 * `302` to that vendor address and lets the browser try (see `host.ts`).
 */
export const ORDERS_DOWNLOAD_ROUTE = '/api/v1/engineering-workbench/orders/download'

/** The query parameter the vendor pages accept as a session handoff (§4.3). */
export const ORDER_TOKEN_PARAM = 'token'

/**
 * The order list each vendor really has, as captured from the signed-in pages.
 *
 * Deliberately *list* pages, not guessed detail routes (§8.3): no per-order URL
 * pattern was ever verified, so an order opens the list it belongs to.
 */
export const ORDER_SITE_PAGES: Readonly<Record<HuaqiuOrderCategory, string>> = Object.freeze({
  pcb: 'https://www.hqpcb.com/mycenter/order/pcb/list',
  pcba: 'https://www.hqpcb.com/mycenter/order/pcba/list/new',
  '3d-print': 'https://www.hqpcb.com/mycenter/order/3dprint/list',
  // The CNC order list lives on the CNC site's own user center, not hqpcb.com.
  cnc: 'https://www.hqcncx.cn/mycenter/order/cnc/list',
})

/** Hosts an external navigation may reach; nothing else is ever opened. */
export const ORDER_SITE_HOSTS: readonly string[] = Object.freeze(['www.hqpcb.com', 'www.hqcncx.cn'])

/** The one external page an order may open. */
export function orderSiteUrl(category: HuaqiuOrderCategory): string {
  return ORDER_SITE_PAGES[category]
}

/** True for a URL on an allowed Huaqiu host — the only navigation this feature allows. */
export function isAllowedOrderUrl(raw: string): boolean {
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' && ORDER_SITE_HOSTS.includes(url.hostname)
  } catch {
    return false
  }
}

/**
 * The 3D site's own file route.
 *
 * A model is addressed by `fileId` + `fileName`, not by a URL: the list payload
 * publishes only `productFileId` and the model's name, and this is the call the
 * site itself makes (`docs/research/huaqiu-order-api.md` → "Get 3D print file").
 *
 * Absolute, like the page table above: it is a *site* route, which is what this
 * module owns. The API origins stay in `providers.ts`, in the host half, so the
 * browser bundle carries no vendor addresses it does not need.
 */
export const PRINT3D_FILE_URL = 'https://www.hq3dp.cn/hq3dp/customer/download/file'

/**
 * The download address of one 3D model.
 *
 * Built here, from the two fields the payload carries, because the vendor
 * publishes no address for a model. The result is handed straight to the host's
 * artifact registry and never to the renderer, exactly like a vendor URL that
 * did arrive in a payload (§4.2/§12).
 *
 * @param fileId - the item's internal `productFileId`.
 * @param fileName - the model's name, which the route also returns as a name.
 */
export function print3dFileUrl(fileId: string, fileName: string): string {
  const url = new URL(PRINT3D_FILE_URL)
  url.searchParams.set('fileId', fileId)
  url.searchParams.set('fileName', fileName)
  return url.toString()
}

/**
 * The CNC site's own file route.
 *
 * Like a 3D model, a CNC part is addressed by `fileId` + `fileName` from the
 * list payload (`productFileId` + `productName`). The CNC user center downloads
 * a part from `/hqcnc/customer/download/file` with those two query parameters.
 */
export const CNC_FILE_URL = 'https://www.hqcncx.cn/hqcnc/customer/download/file'

/**
 * The download address of one CNC model.
 *
 * @param fileId - the item's internal `productFileId`.
 * @param fileName - the model's name, which the route also returns as a name.
 */
export function cncFileUrl(fileId: string, fileName: string): string {
  const url = new URL(CNC_FILE_URL)
  url.searchParams.set('fileId', fileId)
  url.searchParams.set('fileName', fileName)
  return url.toString()
}

/**
 * Where an order lives on the vendor's own site, and the two routes this plugin
 * answers for it.
 *
 * Shared by both halves on purpose: the host half builds the signed-in handoff
 * redirect and is the only side that ever holds a token, while the browser half
 * only names the route. Nothing here imports a Node API, so the module is safe
 * in either bundle.
 *
 * The vendor pages are a fixed table rather than data from a response: a
 * redirect target must never be something a payload or a query string can pick.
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
})

/** Hosts an external navigation may reach; nothing else is ever opened. */
export const ORDER_SITE_HOSTS: readonly string[] = Object.freeze(['www.hqpcb.com'])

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

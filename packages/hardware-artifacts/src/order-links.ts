/** Shared by the Desktop link handler and the host that signs the navigation. */
export function isOrderPage(url: URL, pcbOrigin = 'https://www.hqpcb.com'): boolean {
  if (url.username || url.password) return false
  if (url.origin === pcbOrigin) {
    return /^\/mycenter\/orders\/(pcb|smt)\/quote\/?$/u.test(url.pathname)
      || url.pathname === '/quote'
      || /^\/mycenter\/order\/(pcb\/list|pcba\/list\/new|3dprint\/list)\/?$/u.test(url.pathname)
  }
  if (url.origin === 'https://www.hq3dp.cn') return url.pathname === '/quote'
  if (url.origin === 'https://www.hqcncx.cn') return url.pathname === '/quote' || url.pathname === '/mycenter/order/cnc/list'
  return false
}

/** The durable identity of an order page. Keep all vendor parameters except the rotating login token. */
export function orderReference(raw: string): string {
  const page = new URL(raw)
  page.searchParams.delete('token')
  return page.href
}

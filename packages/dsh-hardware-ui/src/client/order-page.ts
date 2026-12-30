/**
 * Open a placed order's page where the user already is.
 *
 * DSH has a `browser` tab kind (`sidebarRight.openTab('browser', { params: { url } })`),
 * so an order page belongs in the right panel beside the board it was made from.
 * Handing it to the OS browser instead splits the user's attention across two
 * windows and loses the page as soon as the browser is closed.
 *
 * The opener is registered by `apply` because only that scope holds the client
 * context; everything that produces an order URL — the panel's confirm button
 * and the tool-result watcher — goes through this one function, so there is a
 * single place that decides where a page opens. The host route is kept as a
 * last resort for a Host whose client has no Browser tab.
 *
 * @module
 */
import { isOrderPage, orderReference } from '../../../hardware-artifacts/src/order-links.js'
import { messageOf, openOrderUrl, resolveOrderUrl } from './transport.js'

/** One way to put a URL in front of the user; `true` means it succeeded. */
export type OrderPageOpener = (url: string) => boolean

/**
 * The opener lives on the window's global object, not in a module local.
 *
 * `dsh-hardware-ui` and `dsh-engineering-workbench` are separate client bundles,
 * and both import this module. A workbench bundle only calls `openOrderPage`, so
 * a module-local opener is tree-shaken out of that copy and always falls back to
 * the host route (which opens the OS browser). The shared global is visible from
 * every bundle in the same renderer no matter how each one was optimized.
 */
const OPENER_KEY = Symbol.for('@huaqiu/dsh-hardware-ui.order-page-opener')
interface OpenerGlobal {
  [OPENER_KEY]?: OrderPageOpener
  reportOrderError?: ((message: string) => void) | undefined
}
const openerStore = globalThis as OpenerGlobal

/** Install the client's own opener. Called once, from `apply`. */
export function setOrderPageOpener(next: OrderPageOpener, report?: (message: string) => void): void {
  openerStore[OPENER_KEY] = next
  openerStore.reportOrderError = report
}

/**
 * Show one order page: in a DSH Browser tab when the client has one.
 * @param url - the order reference, possibly from a session with a different login.
 */
export async function openOrderPage(url: string): Promise<boolean> {
  if (url === '') return false
  try {
    const reference = orderReference(url)
    const target = await resolveOrderUrl(reference)
    try {
      if (openerStore[OPENER_KEY]?.(target) === true) return true
    } catch {
      // A missing browser tab falls back to the system browser.
    }
    return (await openOrderUrl(reference)).launched
  } catch (error) {
    openerStore.reportOrderError?.(messageOf(error))
    return false
  }
}

/** Chat's Markdown links normally open directly. Resolve order links before the generic handler runs. */
export function installOrderLinks(doc: Document): () => void {
  const click = (event: MouseEvent): void => {
    if (event.button > 1) return
    const anchor = event.composedPath().find(node => node instanceof HTMLAnchorElement)
    if (!(anchor instanceof HTMLAnchorElement) || !anchor.href) return
    const url = URL.parse(anchor.href)
    if (!url || !isOrderPage(url)) return
    event.preventDefault()
    event.stopPropagation()
    void openOrderPage(url.href)
  }
  doc.addEventListener('click', click, true)
  doc.addEventListener('auxclick', click, true)
  return () => {
    doc.removeEventListener('click', click, true)
    doc.removeEventListener('auxclick', click, true)
  }
}

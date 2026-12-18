/**
 * Cross-entry navigation for the Plugin Market page.
 *
 * The page is mounted inside DSH's `main` slot and may be created, kept
 * mounted, or re-created at any time by the shell. Entry points outside the
 * page — the native Plugins page's Add plugin menu — need to say "open the
 * Discover tab", which is page state rather than a route, so the request is
 * handed over here:
 *
 * - a mounted page hears it through {@link subscribeMarketView};
 * - a page mounted later picks it up once through {@link takePendingMarketView}.
 *
 * There is at most one pending request: the latest intent wins and a request
 * delivered to a live page is consumed immediately.
 *
 * @module @huaqiu/dsh-plugin-market/client/navigation
 */

/** A top-level view the page can be asked to show. */
export type MarketView = 'installed' | 'discover'

let pending: MarketView | null = null
const listeners = new Set<(view: MarketView) => void>()

/**
 * Ask the Plugin Market page to show one view.
 * @param view - the view to switch to.
 */
export function requestMarketView(view: MarketView): void {
  if (listeners.size === 0) {
    pending = view
    return
  }
  pending = null
  for (const listener of [...listeners]) {
    try {
      listener(view)
    } catch {
      // One bad subscriber must not strand the rest.
    }
  }
}

/**
 * Take the request that was made while no page was mounted.
 * @returns the pending view, or null when there is none.
 */
export function takePendingMarketView(): MarketView | null {
  const view = pending
  pending = null
  return view
}

/**
 * Listen for view requests while the page is mounted.
 * @param listener - called with the requested view.
 * @returns disposer removing the listener.
 */
export function subscribeMarketView(listener: (view: MarketView) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

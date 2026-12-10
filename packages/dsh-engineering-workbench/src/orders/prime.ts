/**
 * Establish the vendor's own browser session before a file download.
 *
 * The PCB file backend answers `403 Access Forbidden` to every request that did
 * not come from a browser which has visited hqpcb.com — to this plugin's host
 * process with the API token or without it, and to a browser that has never
 * loaded a page on the site. That is why a download started right after opening
 * the panel fails, while the same click works after the user has pressed
 * `在华秋查看`: that page load is what gives the browser its site session.
 *
 * A download click must not depend on the user having pressed another button, so
 * this module presses it for them: the signed-in vendor page is loaded in a
 * hidden frame — the same page, origin and embedding the order tab already uses,
 * and hqpcb.com sends neither `X-Frame-Options` nor `frame-ancestors` — and the
 * download starts when that load has had its moment. The frame is dropped after a
 * while so a page that keeps talking to its own site does not stay around, and
 * one frame per category is reused, so repeated downloads do not reload the site.
 *
 * The URL handed in is this plugin's own handoff route (§4.2): the frame never
 * sees the vendor address with a token in it as renderer state, and no vendor URL
 * or token is read back out of the frame — it is cross-origin and stays opaque.
 *
 * @module
 */

import type { HuaqiuOrderCategory } from './contract'

/** How long a click waits for the vendor page before starting the download anyway. */
export const PRIME_TIMEOUT_MS = 4000

/** How long a loaded page is kept, so its own sign-in calls can finish. */
const FRAME_LINGER_MS = 15_000

/** After `load`, the page still calls its own sign-in API: give it a moment. */
const SETTLE_MS = 350

/** How long a primed session is trusted before the next click reloads the page. */
const PRIME_TTL_MS = 10 * 60 * 1000

/** One hidden frame per category, so a second download does not reload the site. */
let primed = new Map<HuaqiuOrderCategory, { at: number; done: Promise<void> }>()

/** Forget what was primed; the next click loads the vendor page again. */
export function resetSessionPrime(): void {
  primed = new Map()
}

/** One download the page means to start, once the session is there. */
export interface DownloadRequest {
  readonly category: HuaqiuOrderCategory
  /** This plugin's download route and the file's opaque handle — nothing else. */
  readonly href: string
  /** The name the browser should save the file as. */
  readonly name: string
  /** The signed-in vendor page whose load gives the browser its session. */
  readonly primeUrl: string
}

/**
 * Load one vendor page in a hidden frame and resolve when it has had its moment.
 *
 * `load` is the earliest point at which the response — and any cookie it carried
 * — is in the browser; the short settle after it covers the page's own sign-in
 * call, which runs from its scripts. A page that never finishes loading (a
 * blocked frame, an offline machine) must not hold the click hostage, so the
 * timeout resolves too: the download then simply tries, and fails the way it
 * would have without this step.
 */
function loadVendorPage(url: string, timeoutMs: number): Promise<void> {
  return new Promise<void>(resolve => {
    if (typeof document === 'undefined') { resolve(); return }
    const frame = document.createElement('iframe')
    frame.setAttribute('aria-hidden', 'true')
    frame.setAttribute('referrerpolicy', 'no-referrer')
    frame.tabIndex = -1
    frame.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;border:0;visibility:hidden'
    let settled = false
    const finish = (keep: boolean) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      frame.removeEventListener('load', onLoad)
      window.setTimeout(() => frame.remove(), keep ? FRAME_LINGER_MS : 0)
      resolve()
    }
    const onLoad = () => {
      window.setTimeout(() => { finish(true) }, SETTLE_MS)
    }
    const timer = window.setTimeout(() => { finish(false) }, timeoutMs)
    frame.addEventListener('load', onLoad)
    frame.src = url
    document.body.append(frame)
  })
}

/**
 * Make sure the browser has the vendor's session for one category.
 *
 * @param category - the provider whose site is being primed.
 * @param url - the signed-in handoff page for that category.
 * @param timeoutMs - patience for a page that never loads; a test shortens it.
 */
export function primeHuaqiuSession(
  category: HuaqiuOrderCategory,
  url: string,
  timeoutMs: number = PRIME_TIMEOUT_MS,
): Promise<void> {
  const known = primed.get(category)
  if (known !== undefined && Date.now() - known.at < PRIME_TTL_MS) return known.done
  const done = loadVendorPage(url, timeoutMs)
  primed.set(category, { at: Date.now(), done })
  return done
}

/**
 * Prime the session, then start the download the user asked for.
 *
 * The click that got here was cancelled, so nothing navigates: the file is
 * started from a temporary anchor, which keeps the panel (and whatever the user
 * was reading) exactly where it was. A file the host can stream needs none of
 * this, but priming costs one page load per category and saves every download
 * that the vendor's file backend would otherwise refuse.
 *
 * @param request - the file, and the page whose load gives the browser a session.
 * @param timeoutMs - patience for that page; a test shortens it.
 */
export async function downloadWithSession(
  request: DownloadRequest,
  timeoutMs: number = PRIME_TIMEOUT_MS,
): Promise<void> {
  await primeHuaqiuSession(request.category, request.primeUrl, timeoutMs)
  const anchor = document.createElement('a')
  anchor.href = request.href
  anchor.download = request.name
  anchor.rel = 'noopener'
  anchor.hidden = true
  anchor.style.display = 'none'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
}

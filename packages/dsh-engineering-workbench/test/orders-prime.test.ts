/**
 * Session priming before a download.
 *
 * Two things these tests protect: the click loads the vendor page *before* it
 * starts the file, and a page that never arrives cannot hold the click forever.
 * Both are requirements of the failure being fixed — a download that races the
 * vendor's session check is exactly the `403` this replaces.
 *
 * @module
 */

// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  downloadWithSession,
  primeHuaqiuSession,
  resetSessionPrime,
} from '../src/orders/prime'

const PRIME_URL = 'http://panel.test/api/v1/engineering-workbench/orders/open?category=pcb'
const DOWNLOAD_URL = 'http://panel.test/api/v1/engineering-workbench/orders/download?ref=ref-pcb-1'

function frames(): HTMLIFrameElement[] {
  return Array.from(document.querySelectorAll('iframe'))
}

beforeEach(() => {
  resetSessionPrime()
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

it('loads the signed-in vendor page in a hidden frame', () => {
  void primeHuaqiuSession('pcb', PRIME_URL, 30)
  const [frame] = frames()
  expect(frame).toBeDefined()
  expect(frame!.src).toBe(PRIME_URL)
  // Invisible, out of the tab order, and no referrer: the query carries a session.
  expect(frame!.getAttribute('aria-hidden')).toBe('true')
  expect(frame!.getAttribute('referrerpolicy')).toBe('no-referrer')
  expect(frame!.tabIndex).toBe(-1)
  expect(frame!.style.visibility).toBe('hidden')
})

it('lets the click go on when the page never arrives, and drops the frame', async () => {
  const started = Date.now()
  await primeHuaqiuSession('pcb', PRIME_URL, 30)
  expect(Date.now() - started).toBeLessThan(1500)
  await vi.waitFor(() => { expect(frames()).toHaveLength(0) })
})

it('primes one category once, so a second download does not reload the site', async () => {
  const create = vi.spyOn(document, 'createElement')
  const first = primeHuaqiuSession('pcb', PRIME_URL, 30)
  const second = primeHuaqiuSession('pcb', PRIME_URL, 30)
  await Promise.all([first, second])

  expect(second).toBe(first)
  const frames_ = create.mock.calls.filter(([tag]) => tag === 'iframe')
  expect(frames_).toHaveLength(1)
})

it('primes each category on its own site', async () => {
  const other = 'http://panel.test/api/v1/engineering-workbench/orders/open?category=3d-print'
  const first = primeHuaqiuSession('pcb', PRIME_URL, 30)
  const second = primeHuaqiuSession('3d-print', other, 30)
  expect(second).not.toBe(first)
  expect(frames().map(frame => frame.src)).toEqual([PRIME_URL, other])
  await Promise.all([first, second])
})

it('primes again after a reset, because the session may have expired', async () => {
  await primeHuaqiuSession('pcb', PRIME_URL, 30)
  resetSessionPrime()
  const create = vi.spyOn(document, 'createElement')
  await primeHuaqiuSession('pcb', PRIME_URL, 30)
  expect(create.mock.calls.filter(([tag]) => tag === 'iframe')).toHaveLength(1)
})

it('waits for the page it loaded, then leaves the frame to finish its own calls', async () => {
  const pending = primeHuaqiuSession('pcb', PRIME_URL, 5000)
  frames()[0]!.dispatchEvent(new Event('load'))
  await pending
  // Still mounted: the page's own sign-in call runs after `load`.
  expect(frames()).toHaveLength(1)
})

it('starts the file from a temporary anchor, after the vendor page was loaded', async () => {
  const created: string[] = []
  const createElement = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation((tag: string, options?: ElementCreationOptions) => {
    created.push(tag)
    return createElement(tag, options)
  })
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

  await downloadWithSession({
    category: 'pcb', href: DOWNLOAD_URL, name: 'demo-board.zip', primeUrl: PRIME_URL,
  }, 30)

  // The frame first, the file second — never the other way round.
  expect(created).toEqual(['iframe', 'a'])
  const anchor = click.mock.instances[0] as unknown as HTMLAnchorElement
  expect(anchor.getAttribute('href')).toBe(DOWNLOAD_URL)
  expect(anchor.getAttribute('download')).toBe('demo-board.zip')
  // Nothing is left in the document for the next round to trip over.
  expect(document.querySelectorAll('a')).toHaveLength(0)
})

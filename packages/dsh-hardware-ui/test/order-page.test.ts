// @vitest-environment jsdom
/**
 * Where a placed order page opens.
 *
 * The requirement is blunt: inside DSH, not in the OS browser. The fallback is
 * only for a Host whose client has no Browser tab, and the test pins that order
 * of preference so a future edit cannot quietly hand the page back to `open`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls = { opened: [] as string[], token: 'current' }
vi.mock('../src/client/transport.js', () => ({
  messageOf: (error: Error) => error.message,
  resolveOrderUrl: async (url: string) => {
    if (!calls.token) throw new Error('Sign in to Huaqiu')
    return url + '&token=' + calls.token
  },
  openOrderUrl: async (url: string) => {
    calls.opened.push(url)
    return { launched: true, command: 'open' }
  },
}))

import { installOrderLinks, openOrderPage, setOrderPageOpener } from '../src/client/order-page.js'

const URL_ONE = 'https://www.hqpcb.com/mycenter/orders/pcb/quote?type=PCB&id=1&guid=a&tid=354'

describe('order page placement', () => {
  beforeEach(() => {
    calls.opened.length = 0
    calls.token = 'current'
  })

  it('resolves a historical chat link on each click and leaves unrelated links alone', async () => {
    const opened: string[] = []
    setOrderPageOpener(url => { opened.push(url); return true })
    const dispose = installOrderLinks(document)
    const host = document.createElement('div')
    document.body.append(host)
    const shadow = host.attachShadow({ mode: 'open' })
    const link = document.createElement('a')
    link.href = URL_ONE + '&token=old'
    const label = document.createElement('span')
    link.append(label)
    shadow.append(link)
    const click = () => label.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }))
    try {
      expect(click()).toBe(false)
      await vi.waitFor(() => expect(opened).toEqual([URL_ONE + '&token=current']))
      calls.token = 'new'
      expect(click()).toBe(false)
      await vi.waitFor(() => expect(opened).toEqual([URL_ONE + '&token=current', URL_ONE + '&token=new']))
      expect(link.href).toBe(URL_ONE + '&token=old')
      link.href = 'https://www.hqpcb.com.example/quote?id=1'
      const other = vi.fn((event: MouseEvent) => event.preventDefault())
      link.addEventListener('click', other)
      click()
      expect(other).toHaveBeenCalledOnce()
    } finally {
      dispose()
      host.remove()
    }
  })

  it('reports a missing login without opening a stale or unsigned page', async () => {
    calls.token = ''
    const report = vi.fn()
    const opener = vi.fn()
    setOrderPageOpener(opener, report)
    expect(await openOrderPage(URL_ONE + '&token=old')).toBe(false)
    expect(report).toHaveBeenCalledWith('Sign in to Huaqiu')
    expect(opener).not.toHaveBeenCalled()
    expect(calls.opened).toEqual([])
  })

  it('uses the DSH tab opener when the client has one', async () => {
    const seen: string[] = []
    setOrderPageOpener(url => {
      seen.push(url)
      return true
    })
    await openOrderPage(URL_ONE)
    expect(seen).toEqual([URL_ONE + '&token=current'])
    expect(calls.opened).toEqual([])
  })

  it('falls back to the host route when no tab can open', async () => {
    setOrderPageOpener(() => false)
    await openOrderPage(URL_ONE)
    await vi.waitFor(() => { expect(calls.opened).toEqual([URL_ONE]) })
  })

  it('treats a throwing opener as "no tab", not as a lost order', async () => {
    setOrderPageOpener(() => { throw new Error('no browser tab type') })
    await openOrderPage(URL_ONE)
    await vi.waitFor(() => { expect(calls.opened).toEqual([URL_ONE]) })
  })

  it('ignores an empty URL', async () => {
    const seen: string[] = []
    setOrderPageOpener(url => { seen.push(url); return true })
    await openOrderPage('')
    expect(seen).toEqual([])
    expect(calls.opened).toEqual([])
  })

  it('shares the opener across independently bundled copies of this module', async () => {
    // Bundlers tree-shake `setOrderPageOpener` out of a bundle that only calls
    // `openOrderPage` (the engineering workbench). A separate module instance
    // must still reach the opener installed by the hardware UI plugin.
    const seen: string[] = []
    vi.resetModules()
    const installing = await import('../src/client/order-page.js')
    installing.setOrderPageOpener(url => { seen.push(url); return true })
    vi.resetModules()
    const opening = await import('../src/client/order-page.js')
    await opening.openOrderPage(URL_ONE)
    expect(seen).toEqual([URL_ONE + '&token=current'])
    expect(calls.opened).toEqual([])
  })
})

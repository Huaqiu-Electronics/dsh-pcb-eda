/**
 * The signed-in handoff to the vendor's own order list.
 *
 * The one thing these tests protect is *where the token goes*: it may travel in
 * the redirect to `www.hqpcb.com` (the URL shape the captured traffic came from,
 * §4.3), it may never steer that redirect elsewhere, and it may be switched off
 * without a rebuild.
 *
 * @module
 */

import { afterEach, expect, it, vi } from 'vitest'
import { openHuaqiuExternally, openHuaqiuOrders, ssoHandoffEnabled } from '../src/orders/host'
import { isAllowedOrderUrl } from '../src/orders/sites'
import { orderOpenUrl } from '../src/orders/client'

/** A host context whose auth service answers with `token`, if given. */
function host(token?: string): { get(name: string): unknown } {
  return {
    get(name: string) {
      if (name !== 'huaqiuAuth' || token === undefined) return undefined
      return { auth: { getAccessToken: async () => token } }
    },
  }
}

function statusOf(error: unknown): number | undefined {
  return (error as { status?: number } | undefined)?.status
}

afterEach(() => {
  vi.unstubAllEnvs()
})

it('adds the token to the vendor URL the capture used', async () => {
  vi.stubEnv('HUAQIU_ACCESS_TOKEN', '1508447d-5d67-513c-81fc-7335e7527b6b-6b18ed9a')
  const url = new URL(await openHuaqiuOrders(host(), { category: 'pcb' }))
  expect(url.protocol).toBe('https:')
  expect(url.hostname).toBe('www.hqpcb.com')
  expect(url.pathname).toBe('/mycenter/order/pcb/list')
  expect(url.searchParams.get('token')).toBe('1508447d-5d67-513c-81fc-7335e7527b6b-6b18ed9a')
})

it('resolves the token from the auth service when the environment has none', async () => {
  vi.stubEnv('HUAQIU_ACCESS_TOKEN', '')
  const url = new URL(await openHuaqiuOrders(host('from-auth-service'), { category: 'pcba' }))
  expect(url.pathname).toBe('/mycenter/order/pcba/list/new')
  expect(url.searchParams.get('token')).toBe('from-auth-service')
})

it('opens the plain list page when nobody is signed in', async () => {
  vi.stubEnv('HUAQIU_ACCESS_TOKEN', '')
  const href = await openHuaqiuOrders(host(), { category: 'pcb' })
  expect(href).toBe('https://www.hqpcb.com/mycenter/order/pcb/list')
  expect(href).not.toContain('token=')
})

it('can be switched off without a rebuild', async () => {
  vi.stubEnv('HUAQIU_ACCESS_TOKEN', 'secret-token')
  vi.stubEnv('HUAQIU_ORDER_SSO', '0')
  expect(ssoHandoffEnabled()).toBe(false)
  const href = await openHuaqiuOrders(host(), { category: '3d-print' })
  expect(href).toBe('https://www.hqpcb.com/mycenter/order/3dprint/list')
  expect(href).not.toContain('secret-token')
})

it('encodes a token that carries reserved characters', async () => {
  vi.stubEnv('HUAQIU_ACCESS_TOKEN', 'a+b/c&d=e f')
  const url = new URL(await openHuaqiuOrders(host(), { category: 'pcb' }))
  expect(url.searchParams.get('token')).toBe('a+b/c&d=e f')
  expect(url.searchParams.getAll('token')).toHaveLength(1)
})

it('refuses a missing, combined or unknown category', async () => {
  vi.stubEnv('HUAQIU_ACCESS_TOKEN', 'secret-token')
  for (const category of ['', 'all', 'smt', null]) {
    await expect(openHuaqiuOrders(host(), { category })).rejects.toSatisfy(
      error => statusOf(error) === 400,
      `category ${String(category)} should be refused`,
    )
  }
})

it('opens the CNC order list on the CNC site', async () => {
  vi.stubEnv('HUAQIU_ACCESS_TOKEN', 'secret-token')
  const url = new URL(await openHuaqiuOrders(host(), { category: 'cnc' }))
  expect(url.origin).toBe('https://www.hqcncx.cn')
  expect(url.pathname).toBe('/mycenter/order/cnc/list')
  expect(url.searchParams.get('token')).toBe('secret-token')
})

it('never redirects off the allow-listed hosts, whatever the category', async () => {
  vi.stubEnv('HUAQIU_ACCESS_TOKEN', 'secret-token')
  const expected: Record<string, string> = {
    pcb: 'https://www.hqpcb.com',
    pcba: 'https://www.hqpcb.com',
    '3d-print': 'https://www.hqpcb.com',
    cnc: 'https://www.hqcncx.cn',
  }
  for (const [category, origin] of Object.entries(expected)) {
    const url = new URL(await openHuaqiuOrders(host(), { category }))
    expect(url.origin).toBe(origin)
  }
})

it('the allow-list itself rejects anything but the vendor order hosts over https', () => {
  expect(isAllowedOrderUrl('https://www.hqpcb.com/mycenter/order/pcb/list')).toBe(true)
  expect(isAllowedOrderUrl('https://www.hqcncx.cn/mycenter/order/cnc/list')).toBe(true)
  expect(isAllowedOrderUrl('https://www.hqcncx.cn.evil.test/x')).toBe(false)
  expect(isAllowedOrderUrl('http://www.hqcncx.cn/mycenter/order/cnc/list')).toBe(false)
  expect(isAllowedOrderUrl('https://www.hqpcb.com.evil.test/x')).toBe(false)
  expect(isAllowedOrderUrl('http://www.hqpcb.com/mycenter/order/pcb/list')).toBe(false)
  expect(isAllowedOrderUrl('javascript:alert(1)')).toBe(false)
  expect(isAllowedOrderUrl('not a url')).toBe(false)
})

it('links to a root-relative handoff route, and degrades to the plain page', () => {
  // The host registers the exact path, so a panel served under a prefix must not
  // carry that prefix into the route.
  expect(orderOpenUrl('pcb', 'https://panel.example/dsh/'))
    .toBe('https://panel.example/api/v1/engineering-workbench/orders/open?category=pcb')
  // A base the route cannot resolve against still yields a usable vendor page.
  expect(orderOpenUrl('3d-print', '')).toBe('https://www.hqpcb.com/mycenter/order/3dprint/list')
})

it('starts the OS browser on the same signed-in handoff, and nothing else', async () => {
  vi.stubEnv('HUAQIU_ACCESS_TOKEN', 'secret-token')
  const started: string[] = []
  const result = await openHuaqiuExternally(host(), { category: 'pcb' }, async url => {
    started.push(url)
    return { launched: true, command: 'open' }
  })

  expect(result).toEqual({ launched: true, command: 'open' })
  expect(started).toHaveLength(1)
  const url = new URL(started[0]!)
  expect(url.origin).toBe('https://www.hqpcb.com')
  expect(url.pathname).toBe('/mycenter/order/pcb/list')
  expect(url.searchParams.get('token')).toBe('secret-token')
})

it('refuses a category before it starts anything', async () => {
  vi.stubEnv('HUAQIU_ACCESS_TOKEN', 'secret-token')
  const start = vi.fn(async () => ({ launched: true as const, command: 'open' }))
  for (const category of ['', 'all', 'smt']) {
    await expect(openHuaqiuExternally(host(), { category }, start)).rejects.toSatisfy(
      error => statusOf(error) === 400,
      `category ${category} should be refused`,
    )
  }
  expect(start).not.toHaveBeenCalled()
})

it('answers 503, with a sentence the panel can show, when no browser can be started', async () => {
  vi.stubEnv('HUAQIU_ACCESS_TOKEN', 'secret-token')
  await expect(openHuaqiuExternally(host(), { category: 'pcb' }, async () => {
    throw new Error('spawn ENOENT')
  })).rejects.toSatisfy(
    error => statusOf(error) === 503 && /系统浏览器/u.test((error as Error).message),
    'a missing opener should be a 503',
  )
})

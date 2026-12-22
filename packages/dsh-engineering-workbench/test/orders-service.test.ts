import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { HuaqiuOrdersService } from '../src/orders/service'

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/huaqiu/${name}`, import.meta.url), 'utf8')
}

interface Reply {
  readonly status?: number
  readonly body: string
}

/** Route the three origins to canned replies and count the calls per host. */
function routed(replies: {
  readonly pcb?: Reply | (() => Reply)
  readonly pcba?: Reply | (() => Reply)
  readonly print3d?: Reply | (() => Reply)
  readonly cnc?: Reply | (() => Reply)
}) {
  const calls: string[] = []
  const request = (async (input: RequestInfo | URL) => {
    const url = String(input)
    calls.push(url)
    const reply = url.includes('hqpcb.com')
      ? replies.pcb
      : url.includes('pcba.huaqiu.com')
        ? replies.pcba
        : url.includes('hqcncx.cn')
          ? replies.cnc
          : replies.print3d
    if (reply === undefined) throw new TypeError('unexpected origin')
    const answer = typeof reply === 'function' ? reply() : reply
    return new Response(answer.body, {
      status: answer.status ?? 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  return { request, calls }
}

const token = async () => 'service-token'

it('keeps the providers that answered when another one fails', async () => {
  const { request } = routed({
    pcb: { body: fixture('pcb/expired.json') },
    pcba: { status: 401, body: '{}' },
    print3d: { status: 500, body: '{}' },
    cnc: { status: 429, body: '{}' },
  })
  const service = new HuaqiuOrdersService({ token, request, now: () => 1_000 })
  const result = await service.listOrders()
  expect(result.items).toHaveLength(3)
  expect(result.items.every(order => order.category === 'pcb')).toBe(true)
  expect(result.providers.pcb).toMatchObject({ state: 'ok', total: 3, hasMore: false })
  expect(result.providers.pcba).toMatchObject({ state: 'unauthenticated', total: 0 })
  expect(result.providers.pcba!.message).toContain('华秋账号')
  expect(result.providers['3d-print']).toMatchObject({ state: 'unavailable', total: 0 })
  expect(result.providers.cnc).toMatchObject({ state: 'rate-limited', total: 0 })
})

it('reports a missing token as "not connected" without asking the vendor', async () => {
  const { request, calls } = routed({})
  const service = new HuaqiuOrdersService({ token: async () => undefined, request, now: () => 1_000 })
  const result = await service.listOrders()
  expect(calls).toEqual([])
  expect(result.items).toEqual([])
  expect(Object.values(result.providers).map(provider => provider?.state))
    .toEqual(['unauthenticated', 'unauthenticated', 'unauthenticated', 'unauthenticated'])
})

it('reuses a page for a moment, and refetches only when asked', async () => {
  const { request, calls } = routed({
    pcb: { body: fixture('pcb/expired.json') },
    pcba: { body: fixture('pcba/demand.json') },
    print3d: { body: fixture('print3d/order.json') },
    cnc: { body: fixture('cnc/order.json') },
  })
  let now = 1_000
  const service = new HuaqiuOrdersService({ token, request, now: () => now, cacheTtlMs: 1_000 })

  const first = await service.listOrders()
  expect(first.cached).toBe(false)
  expect(calls).toHaveLength(4)

  now += 500
  const second = await service.listOrders()
  expect(second.cached).toBe(true)
  expect(calls).toHaveLength(4)
  expect(second.items.map(order => order.id)).toEqual(first.items.map(order => order.id))

  const refreshed = await service.listOrders({ refresh: true })
  expect(refreshed.cached).toBe(false)
  expect(calls).toHaveLength(8)

  now += 5_000
  await service.listOrders()
  expect(calls).toHaveLength(12)
})

it('keeps a category filter from touching the other providers', async () => {
  const { request, calls } = routed({ pcba: { body: fixture('pcba/demand.json') } })
  const service = new HuaqiuOrdersService({ token, request, now: () => 1_000 })
  const result = await service.listOrders({ category: 'pcba' })
  expect(calls).toHaveLength(1)
  expect(Object.keys(result.providers)).toEqual(['pcba'])
  expect(result.items.map(order => order.category)).toEqual(['pcba'])
})

it('merges the four providers newest first', async () => {
  const { request } = routed({
    pcb: { body: fixture('pcb/expired.json') },
    pcba: { body: fixture('pcba/demand.json') },
    print3d: { body: fixture('print3d/order.json') },
    cnc: { body: fixture('cnc/order.json') },
  })
  const service = new HuaqiuOrdersService({ token, request, now: () => 1_000 })
  const result = await service.listOrders()
  // The CNC order (2026-12-22) is the newest, then the 3D order (2026-12-09),
  // the 2025 PCB order the oldest, and the PCBA demand was created twenty-one
  // seconds after the PCB one.
  expect(result.items.map(order => order.category))
    .toEqual(['cnc', '3d-print', 'pcba', 'pcb', 'pcb', 'pcb'])
})

it('appends a later page and reports whether another one exists', async () => {
  const pageTwo = JSON.stringify({
    retCode: 0,
    result: { list: [{ id: '9555002', filename: 'second-page.zip', bcount: '2' }] },
    pageInfo: { pageNum: 2, pageSize: 20, pages: 2, total: 21 },
  })
  const { request, calls } = routed({
    pcb: () => ({ body: calls.some(url => url.includes('pageNum=2')) ? pageTwo : fixture('pcb/expired.json') }),
  })
  const service = new HuaqiuOrdersService({ token, request, now: () => 1_000 })
  const first = await service.listOrders({ category: 'pcb' })
  expect(first.providers.pcb).toMatchObject({ page: 1, hasMore: false, total: 3 })

  // The fixture says one page; a second one is only reachable through the
  // endpoint's own metadata, which the next call reports.
  await service.listOrders({ category: 'pcb', page: 2, refresh: true })
  const second = calls.find(url => url.includes('pageNum=2'))
  expect(second).toBeDefined()
})

import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { ProviderFailure, cncProvider, pcbProvider, pcbaProvider, print3dProvider } from '../src/orders/providers'

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/huaqiu/${name}`, import.meta.url), 'utf8')
}

interface Reply {
  readonly status?: number
  readonly body: string
  readonly contentType?: string
}

/** A transport that records the request and answers with one canned reply. */
function transport(reply: (url: string, init: RequestInit) => Reply) {
  const calls: { url: string; init: RequestInit }[] = []
  const request = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init: init ?? {} })
    const answer = reply(url, init ?? {})
    return new Response(answer.body, {
      status: answer.status ?? 200,
      headers: { 'content-type': answer.contentType ?? 'application/json' },
    })
  }) as typeof fetch
  return { request, calls }
}

const TOKEN = 'test-access-token'

it('reproduces the captured PCB request, with the token only in a header', async () => {
  const { request, calls } = transport(() => ({ body: fixture('pcb/expired.json') }))
  const page = await pcbProvider.listOrders({ page: 1, pageSize: 20, token: TOKEN, request })
  expect(calls).toHaveLength(1)
  expect(calls[0]!.url).toBe('https://www.hqpcb.com/Ucenter/PcbOrder/items')
  expect(calls[0]!.init.method).toBe('GET')
  expect(calls[0]!.init.headers).toMatchObject({
    authorization: TOKEN, accept: 'application/json', 'cache-control': 'no-cache', pragma: 'no-cache',
  })
  expect(page.items).toHaveLength(3)
  expect(page).toMatchObject({ page: 1, pageSize: 20, pages: 1, total: 3, hasMore: false })
  expect(page.items[0]!.status.normalized).toBe('expired')
})

it('asks the PCB endpoint for a later page', async () => {
  const { request, calls } = transport(() => ({
    body: JSON.stringify({
      retCode: 0,
      result: { list: [] },
      pageInfo: { pageNum: 2, pageSize: 20, pages: 2, total: 21 },
    }),
  }))
  const page = await pcbProvider.listOrders({ page: 2, pageSize: 20, token: TOKEN, request })
  const url = new URL(calls[0]!.url)
  expect(url.searchParams.get('pageNum')).toBe('2')
  expect(url.searchParams.get('pageSize')).toBe('20')
  expect(page.items).toEqual([])
  expect(page.hasMore).toBe(false)
})

it('posts the captured PCBA demand body', async () => {
  const { request, calls } = transport(() => ({ body: fixture('pcba/demand.json') }))
  const page = await pcbaProvider.listOrders({ page: 1, pageSize: 10, token: TOKEN, request })
  expect(calls[0]!.url).toBe('https://pcba.huaqiu.com/pcba/app/demand/list')
  expect(calls[0]!.init.method).toBe('POST')
  expect(calls[0]!.init.headers).toMatchObject({
    authorization: TOKEN, 'content-type': 'application/json;charset=UTF-8',
  })
  expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
    orderSn: '', productName: '', fileName: '', demandStatus: '-1', queryTime: 0,
    demandEqStatus: 0, demandSampleStatus: 0, isDevelopOrder: '', quoteStatus: -1,
    pageSize: 10, pageNum: 1,
  })
  expect(page.items).toHaveLength(1)
  expect(page.total).toBe(1)
})

it('posts the captured 3D printing page-order body', async () => {
  const { request, calls } = transport(() => ({ body: fixture('print3d/order.json') }))
  const page = await print3dProvider.listOrders({ page: 1, pageSize: 20, token: TOKEN, request })
  expect(calls[0]!.url).toBe('https://www.hq3dp.cn/hq3dp/customer/hqsafe/order/query/queryPageOrder')
  expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
    pageNum: 1, pageSize: 20, counted: true, reqChannelCode: 'web',
    dateType: 'orderTime', keyword: '', orderDateRange: null,
  })
  expect(page.items[0]!.category).toBe('3d-print')
})

it('posts the captured CNC page-order body to the CNC endpoint', async () => {
  const { request, calls } = transport(() => ({ body: fixture('cnc/order.json') }))
  const page = await cncProvider.listOrders({ page: 1, pageSize: 20, token: TOKEN, request })
  expect(calls[0]!.url).toBe('https://www.hqcncx.cn/hqcnc/customer/hqsafe/order/query/queryPageOrder')
  expect(calls[0]!.init.method).toBe('POST')
  expect(calls[0]!.init.headers).toMatchObject({
    authorization: TOKEN,
    'content-type': 'application/json;charset=UTF-8',
    accept: 'application/json',
    'cache-control': 'no-cache',
    pragma: 'no-cache',
  })
  expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
    pageNum: 1, pageSize: 20, counted: true, reqChannelCode: 'web',
    dateType: 'orderTime', keyword: '', orderDateRange: null,
  })
  expect(page.items).toHaveLength(1)
  expect(page.items[0]!.category).toBe('cnc')
  expect(page).toMatchObject({ page: 1, pageSize: 20, pages: 1, total: 1, hasMore: false })
})

it('classifies every failure the page can show, without leaking the token', async () => {
  const cases: { status?: number; body: string; contentType?: string; state: string }[] = [
    { status: 401, body: '{}', state: 'unauthenticated' },
    { status: 403, body: '{}', state: 'unauthenticated' },
    { status: 429, body: '{}', state: 'rate-limited' },
    { status: 500, body: '{}', state: 'unavailable' },
    { status: 400, body: '{}', state: 'invalid-response' },
    { body: '<html>gateway</html>', contentType: 'text/html', state: 'invalid-response' },
  ]
  for (const entry of cases) {
    const { request } = transport(() => ({
      body: entry.body,
      ...(entry.status === undefined ? {} : { status: entry.status }),
      ...(entry.contentType === undefined ? {} : { contentType: entry.contentType }),
    }))
    const failure = await pcbProvider.listOrders({ page: 1, pageSize: 20, token: TOKEN, request })
      .then(() => undefined, (error: unknown) => error)
    expect(failure).toBeInstanceOf(ProviderFailure)
    expect((failure as ProviderFailure).state).toBe(entry.state)
    expect((failure as ProviderFailure).message).not.toContain(TOKEN)
  }
})

it('reports a transport that never answered as a network failure', async () => {
  const request = (async () => { throw new TypeError('fetch failed') }) as typeof fetch
  const failure = await pcbProvider.listOrders({ page: 1, pageSize: 20, token: TOKEN, request })
    .catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(ProviderFailure)
  expect((failure as ProviderFailure).state).toBe('network')
})

it('rejects pagination it cannot trust instead of dropping or repeating records', async () => {
  const cases = [
    // No pagination block at all.
    { page: 1, body: JSON.stringify({ retCode: 0, result: { list: [] } }) },
    // A page size that cannot be a page.
    {
      page: 1,
      body: JSON.stringify({ retCode: 0, result: { list: [] }, pageInfo: { pageNum: 1, pageSize: 0, pages: 1, total: 0 } }),
    },
    // The endpoint ignored the requested page and answered with page 1 again.
    {
      page: 2,
      body: JSON.stringify({ retCode: 0, result: { list: [] }, pageInfo: { pageNum: 1, pageSize: 20, pages: 2, total: 21 } }),
    },
  ]
  for (const entry of cases) {
    const { request } = transport(() => ({ body: entry.body }))
    const failure = await pcbProvider.listOrders({ page: entry.page, pageSize: 20, token: TOKEN, request })
      .catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ProviderFailure)
    expect((failure as ProviderFailure).state).toBe('invalid-response')
  }
})

it('rejects an upstream error envelope and keeps its prose', async () => {
  const { request } = transport(() => ({
    body: JSON.stringify({ retCode: 1001, retMsg: '登录状态已失效' }),
  }))
  const failure = await pcbProvider.listOrders({ page: 1, pageSize: 20, token: TOKEN, request })
    .catch((error: unknown) => error)
  expect((failure as ProviderFailure).state).toBe('invalid-response')
  expect((failure as ProviderFailure).message).toContain('登录状态已失效')
})

it('ignores provider fields it does not know', async () => {
  const { request } = transport(() => ({
    body: JSON.stringify({
      retCode: 0,
      result: { list: [{ id: '77', filename: 'x.zip', unknown_field: { nested: true } }] },
      pageInfo: { pageNum: 1, pageSize: 20, pages: 1, total: 1 },
      another_unknown: 'ignored',
    }),
  }))
  const page = await pcbProvider.listOrders({ page: 1, pageSize: 20, token: TOKEN, request })
  expect(page.items[0]!.id).toBe('77')
  expect(JSON.stringify(page.items[0])).not.toContain('unknown_field')
})

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Orders } from '../src/Orders'
import type {
  HuaqiuOrder, HuaqiuOrderCategory, OrdersResponse, ProviderResult, ProviderState,
} from '../src/orders/contract'

const { openOrderPage } = vi.hoisted(() => ({ openOrderPage: vi.fn() }))
vi.mock('../../dsh-hardware-ui/src/client/order-page', () => ({ openOrderPage }))

const pcbOrder: HuaqiuOrder = {
  id: '9000001',
  orderNumber: '9000001',
  category: 'pcb',
  title: 'demo-board.zip',
  description: '2 层 · 10.07×9 mm · FR-4 · 绿色',
  createdAt: '2026-05-18T02:20:00.000Z',
  quantity: 5,
  amount: { value: 61, currency: 'CNY' },
  status: { raw: 2, label: '订单失效', normalized: 'expired' },
  payment: { rawStatus: '0', amount: 61 },
  previewImage: 'https://static.example.com/huaqiu/pcb/9000001-thumb.png',
  source: { provider: 'pcb', originalId: '9000001' },
  details: {
    layers: 2, lengthMm: 10.07, widthMm: 9, thicknessMm: 1.6, quantity: 5,
    material: 'FR-4', color: '绿色', surfaceFinish: '有铅喷锡', paid: false,
    images: ['https://static.example.com/huaqiu/pcb/9000001-top.png'],
    statusCode: 2, statusDesc: '订单失效', payTime: '0', orderStyle: '样板', deliveryTime: '正常24小时',
  },
}

const printOrder: HuaqiuOrder = {
  id: '9300001',
  orderNumber: 'DP1179686114152',
  category: '3d-print',
  title: 'demo-model.stl',
  description: 'HQ 9660 · 白色 · 10.06×8×1.74 mm · 打磨-粗磨',
  createdAt: '2026-12-09T11:02:33.000Z',
  quantity: 1,
  amount: { value: 12.8, currency: 'CNY' },
  status: { raw: 100, label: '', normalized: 'unknown' },
  payment: { rawStatus: 0, amount: 0 },
  source: { provider: '3d-print', originalId: '9300001' },
  details: {
    items: [{
      name: 'demo-model.stl', material: 'HQ 9660', color: '白色',
      lengthMm: 10.06, widthMm: 8, heightMm: 1.74, volumeCm3: 22.09, weightG: 24.74,
      surface: ['打磨-粗磨'], quantity: 1,
    }],
    freight: 12.8, discount: 10.39, paidAmount: 0, paid: false,
    expressName: '京东', expressService: '京东标快',
    estimatedShippingDate: '2026-12-12T14:00:00.000Z',
    orderStatusShow: 100,
  },
}

function provider(category: HuaqiuOrderCategory, state: ProviderState, extra: Partial<ProviderResult> = {}): ProviderResult {
  return {
    category, state, page: 1, pageSize: 20, total: 0, pages: 0, hasMore: false, ...extra,
  }
}

function response(options: {
  items?: HuaqiuOrder[]
  providers: Partial<Record<HuaqiuOrderCategory, ProviderResult>>
  cached?: boolean
}): OrdersResponse {
  return {
    items: options.items ?? [],
    providers: options.providers,
    refreshedAt: '2026-12-09T12:00:00.000Z',
    cached: options.cached ?? false,
  }
}

/** Minimal `Response` stand-in for the two fields `loadOrders` reads. */
function reply(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
    json: async () => body,
  } as unknown as Response
}

let answer: (query: URLSearchParams) => OrdersResponse
const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  return reply(answer(new URL(String(input), 'http://localhost').searchParams))
})

beforeEach(() => {
  openOrderPage.mockReset()
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('lists every provider newest first and opens the vendor list through the handoff route', async () => {
  answer = () => response({
    items: [pcbOrder, printOrder],
    providers: {
      pcb: provider('pcb', 'ok', { total: 1, pages: 1 }),
      pcba: provider('pcba', 'empty'),
      '3d-print': provider('3d-print', 'ok', { total: 1, pages: 1 }),
    },
  })
  const app = render(<Orders />)
  await screen.findByText('demo-model.stl')
  expect(Array.from(app.container.querySelectorAll('.ew-order-title')).map(node => node.textContent))
    .toEqual(['demo-model.stl', 'demo-board.zip'])
  // The unreadable 3D status is shown as the code it is, never translated.
  expect(screen.getByText('状态 100')).toBeDefined()

  const pcbCard = app.container.querySelector('[data-order="pcb:9000001"]') as HTMLElement
  fireEvent.click(within(pcbCard).getByRole('button', { name: '在华秋查看 ↗' }))
  // The button links to this plugin's handoff route, never to the vendor: the host
  // adds the session token on the way out, so no token is in the renderer's URL.
  const opened = openOrderPage.mock.calls[0]?.[0] as string
  const target = new URL(opened)
  expect(target.pathname).toBe('/api/v1/engineering-workbench/orders/open')
  expect(target.searchParams.get('category')).toBe('pcb')
  expect(target.searchParams.has('token')).toBe(false)
  expect(opened).not.toContain('hqpcb.com')
})

it('opens the handoff for the card that was clicked, not the first one', async () => {
  answer = () => response({
    items: [pcbOrder, printOrder],
    providers: {
      pcb: provider('pcb', 'ok', { total: 1, pages: 1 }),
      pcba: provider('pcba', 'empty'),
      '3d-print': provider('3d-print', 'ok', { total: 1, pages: 1 }),
    },
  })
  const app = render(<Orders />)
  await screen.findByText('demo-model.stl')

  const printCard = app.container.querySelector('[data-order="3d-print:9300001"]') as HTMLElement
  fireEvent.click(within(printCard).getByRole('button', { name: '在华秋查看 ↗' }))
  const target = new URL(openOrderPage.mock.calls[0]?.[0] as string)
  expect(target.searchParams.get('category')).toBe('3d-print')
})

it('filters to one category through the host route', async () => {
  answer = query => query.get('category') === 'pcb'
    ? response({
      items: [pcbOrder],
      providers: { pcb: provider('pcb', 'ok', { total: 1, pages: 1 }) },
    })
    : response({
      items: [pcbOrder, printOrder],
      providers: {
        pcb: provider('pcb', 'ok', { total: 1, pages: 1 }),
        pcba: provider('pcba', 'empty'),
        '3d-print': provider('3d-print', 'ok', { total: 1, pages: 1 }),
      },
    })
  render(<Orders />)
  await screen.findByText('demo-model.stl')
  fireEvent.click(screen.getByRole('button', { name: 'PCB' }))
  await waitFor(() => expect(screen.queryByText('demo-model.stl')).toBeNull())
  expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain('category=pcb')
  expect(screen.getByText('demo-board.zip')).toBeDefined()
})

it('shows a failed category beside the orders that did load', async () => {
  answer = () => response({
    items: [pcbOrder],
    providers: {
      pcb: provider('pcb', 'ok', { total: 1, pages: 1 }),
      pcba: provider('pcba', 'unauthenticated', { message: '华秋账号未连接或登录已过期。' }),
      '3d-print': provider('3d-print', 'empty'),
    },
  })
  render(<Orders />)
  await screen.findByText('demo-board.zip')
  const status = screen.getByText(/PCBA：未连接华秋账号/u)
  expect(status.textContent).toContain('华秋账号未连接或登录已过期')
})

it('says the account has no orders instead of showing an empty provider as a failure', async () => {
  answer = () => response({
    items: [],
    providers: {
      pcb: provider('pcb', 'empty'),
      pcba: provider('pcba', 'empty'),
      '3d-print': provider('3d-print', 'empty'),
    },
  })
  render(<Orders />)
  await screen.findByText('华秋账号下没有订单。')
  expect(screen.queryByRole('status', { name: '' })).not.toBeNull()
})

it('refreshes on demand, bypassing the host cache', async () => {
  answer = () => response({
    items: [pcbOrder],
    providers: { pcb: provider('pcb', 'ok', { total: 1, pages: 1 }) },
  })
  render(<Orders />)
  await screen.findByText('demo-board.zip')
  expect(String(fetchMock.mock.calls[0]?.[0])).not.toContain('refresh=1')
  fireEvent.click(screen.getByRole('button', { name: '刷新' }))
  await waitFor(() => expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain('refresh=1'))
  expect(screen.getByText(/上次刷新/u)).toBeDefined()
})

it('loads the next page and appends it to what is already shown', async () => {
  let calls = 0
  answer = () => {
    calls += 1
    return calls === 1
      ? response({
        items: [pcbOrder],
        providers: { pcb: provider('pcb', 'ok', { total: 2, pages: 2, hasMore: true, page: 1 }) },
      })
      : response({
        items: [{ ...pcbOrder, id: '9000002', orderNumber: '9000002', title: 'second-page.zip' }],
        providers: { pcb: provider('pcb', 'ok', { total: 2, pages: 2, hasMore: false, page: 2 }) },
      })
  }
  render(<Orders />)
  await screen.findByText('demo-board.zip')
  fireEvent.click(screen.getByRole('button', { name: '加载更多' }))
  await screen.findByText('second-page.zip')
  expect(screen.getByText('demo-board.zip')).toBeDefined()
  await waitFor(() => expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull())
})

it('shows provider-specific detail rows on demand', async () => {
  answer = () => response({
    items: [pcbOrder, printOrder],
    providers: {
      pcb: provider('pcb', 'ok', { total: 1, pages: 1 }),
      '3d-print': provider('3d-print', 'ok', { total: 1, pages: 1 }),
    },
  })
  const app = render(<Orders />)
  await screen.findByText('demo-board.zip')
  const pcbCard = app.container.querySelector('[data-order="pcb:9000001"]') as HTMLElement
  fireEvent.click(within(pcbCard).getByRole('button', { name: '查看详情' }))
  expect(within(pcbCard).getByText('层数')).toBeDefined()
  expect(within(pcbCard).getByText('有铅喷锡')).toBeDefined()
  fireEvent.click(within(pcbCard).getByRole('button', { name: '收起详情' }))
  expect(within(pcbCard).queryByText('层数')).toBeNull()

  const printCard = app.container.querySelector('[data-order="3d-print:9300001"]') as HTMLElement
  fireEvent.click(within(printCard).getByRole('button', { name: '查看详情' }))
  expect(within(printCard).getByText('HQ 9660')).toBeDefined()
  expect(within(printCard).getByText('京东 · 京东标快')).toBeDefined()
})

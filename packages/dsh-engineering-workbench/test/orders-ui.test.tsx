// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Orders } from '../src/Orders'
import type {
  HuaqiuOrder, HuaqiuOrderCategory, OrdersResponse, ProviderResult, ProviderState,
} from '../src/orders/contract'

const { openOrderPage } = vi.hoisted(() => ({ openOrderPage: vi.fn() }))
vi.mock('../../dsh-hardware-ui/src/client/order-page', () => ({ openOrderPage }))

const { downloadWithSession } = vi.hoisted(() => ({
  downloadWithSession: vi.fn(async (_request: {
    category: string; href: string; name: string; primeUrl: string
  }) => {}),
}))
vi.mock('../src/orders/prime', () => ({ downloadWithSession }))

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
  artifacts: [{ name: 'demo-board.zip', kind: 'PCB 文件', ref: 'ref-pcb-1' }],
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
  // The payload names the model and publishes its id, so the host can build the
  // download address; the renderer only carries the handle.
  artifacts: [{ name: 'demo-model.stl', kind: '3D 模型', ref: 'ref-3d-1' }],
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
const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
  return reply(answer(new URL(String(input), 'http://localhost').searchParams))
})

beforeEach(() => {
  openOrderPage.mockReset()
  downloadWithSession.mockReset()
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})

/** The calls the page made to the "open in the system browser" route. */
function browserCalls(): { input: RequestInfo | URL; init?: RequestInit }[] {
  return fetchMock.mock.calls
    .filter(([input]) => String(input).includes('/orders/browser'))
    .map(([input, init]) => ({ input, init }))
}

afterEach(() => {
  cleanup()
  document.documentElement.lang = 'zh-CN'
  vi.unstubAllGlobals()
})

const pcbaOrder: HuaqiuOrder = {
  id: '9100001',
  orderNumber: 'BA12605182339',
  category: 'pcba',
  title: '传感器板 PCBA',
  createdAt: '2026-05-18T02:20:21.000Z',
  quantity: 5,
  amount: { value: 560.5, currency: 'CNY' },
  status: { raw: 99, label: '', normalized: 'unknown' },
  payment: { rawStatus: 0, amount: 560.5 },
  artifacts: [
    { name: 'sensor-board-design.zip', kind: 'PCB 设计文件', ref: 'ref-pcba-1' },
    { name: 'sensor-board-positions.csv', kind: '坐标文件', ref: 'ref-pcba-2' },
    { name: 'sensor-board-bom.csv', kind: 'BOM', ref: 'ref-pcba-3' },
  ],
  source: { provider: 'pcba', originalId: '9100001' },
  details: { productName: '传感器板 PCBA', quantity: 5, demandStatus: 99 },
}

const cncOrder: HuaqiuOrder = {
  id: '9400001',
  orderNumber: 'CNC11797921530033',
  category: 'cnc',
  title: 'demo-part.step',
  description: '铝合金6061 · 10.06×8×1.74 mm · 喷砂 · Ra3.2 · GB/T 1804-2000 M级',
  createdAt: '2026-12-22T07:41:41.000Z',
  quantity: 1,
  amount: { value: 12.8, currency: 'CNY' },
  status: { raw: 100, label: '', normalized: 'unknown' },
  payment: { rawStatus: 0, amount: 0 },
  artifacts: [{ name: 'demo-part.step', kind: 'CNC 模型', ref: 'ref-cnc-1' }],
  source: { provider: 'cnc', originalId: '9400001' },
  details: {
    items: [{
      name: 'demo-part.step', material: '铝合金6061', color: null,
      lengthMm: 10.06, widthMm: 8, heightMm: 1.74, volumeCm3: 22.08, weightG: 59.62,
      roughness: 'Ra3.2', tolerance: 'GB/T 1804-2000 M级',
      surface: ['喷砂'], quantity: 1,
    }],
    freight: 12.8, discount: 0, paidAmount: 0, paid: false,
    expressName: '京东', expressService: '京东标快',
    estimatedShippingDate: '2026-12-28T14:00:00.000Z',
    orderStatusShow: 100,
  },
}

it('lists every provider newest first and opens the vendor list in the system browser', async () => {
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
  expect(Array.from(app.container.querySelectorAll('.ew-order-title strong')).map(node => node.textContent))
    .toEqual(['demo-model.stl', 'demo-board.zip'])
  // The status pill keeps the raw provider code in its tooltip.
  expect(screen.getByText('待审核').title).toBe('100')

  const pcbCard = app.container.querySelector('[data-order="pcb:9000001"]') as HTMLElement
  fireEvent.click(within(pcbCard).getByRole('button', { name: '在华秋查看 ↗' }))
  // The button asks the host to start the OS browser — an in-app tab reads as
  // "nothing happened" on the desktop. The request carries a category, never a
  // token or a vendor URL: the host builds the signed-in handoff itself.
  await waitFor(() => expect(browserCalls()).toHaveLength(1))
  const { input, init } = browserCalls()[0]!
  expect(String(input)).toBe('/api/v1/engineering-workbench/orders/browser')
  expect(init?.method).toBe('POST')
  expect(JSON.parse(String(init?.body))).toEqual({ category: 'pcb' })
  expect(openOrderPage).not.toHaveBeenCalled()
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
  await waitFor(() => expect(browserCalls()).toHaveLength(1))
  const { init } = browserCalls()[0]!
  expect(JSON.parse(String(init?.body))).toEqual({ category: '3d-print' })
})

it('falls back to the in-app order tab when no browser can be started', async () => {
  answer = () => response({
    items: [pcbOrder],
    providers: { pcb: provider('pcb', 'ok', { total: 1, pages: 1 }) },
  })
  const app = render(<Orders />)
  await screen.findByText('demo-board.zip')
  fetchMock.mockImplementation(async (input, init) => String(input).includes('/orders/browser')
    ? reply({ error: '无法启动系统浏览器，请手动打开华秋网站查看订单。' }, 503)
    : reply(answer(new URL(String(input), 'http://localhost').searchParams)))

  const card = app.container.querySelector('[data-order="pcb:9000001"]') as HTMLElement
  fireEvent.click(within(card).getByRole('button', { name: '在华秋查看 ↗' }))
  await waitFor(() => { expect(openOrderPage).toHaveBeenCalledTimes(1) })
  // The in-app opener resolves the vendor page against the current login.
  const target = new URL(openOrderPage.mock.calls[0]?.[0] as string)
  expect(target.href).toBe('https://www.hqpcb.com/mycenter/order/pcb/list')
})

it('filters the cached order feed to one category', async () => {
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
  fireEvent.click(screen.getByRole('button', { name: 'PCB 1' }))
  await waitFor(() => expect(screen.queryByText('demo-model.stl')).toBeNull())
  expect(fetchMock).toHaveBeenCalledTimes(1)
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
  fireEvent.click(within(pcbCard).getByRole('button', { name: '关闭' }))
  expect(within(pcbCard).queryByText('层数')).toBeNull()

  const printCard = app.container.querySelector('[data-order="3d-print:9300001"]') as HTMLElement
  fireEvent.click(within(printCard).getByRole('button', { name: '查看详情' }))
  expect(within(printCard).getByText('HQ 9660')).toBeDefined()
  expect(within(printCard).getByText('京东 · 京东标快')).toBeDefined()
})

it('links a PCB package name to the download route, never to the vendor', async () => {
  answer = () => response({
    items: [pcbOrder],
    providers: { pcb: provider('pcb', 'ok', { total: 1, pages: 1 }), pcba: provider('pcba', 'empty'), '3d-print': provider('3d-print', 'empty') },
  })
  const app = render(<Orders />)
  await screen.findByText('demo-board.zip')
  const card = app.container.querySelector('[data-order="pcb:9000001"]') as HTMLElement
  fireEvent.click(within(card).getByRole('button',{name:'demo-board.zip'}))
  const link = within(card).getByRole('link', { name: 'demo-board.zip' }) as HTMLAnchorElement

  const target = new URL(link.getAttribute('href')!, 'http://localhost')
  expect(target.pathname).toBe('/api/v1/engineering-workbench/orders/download')
  expect(target.searchParams.get('ref')).toBe('ref-pcb-1')
  // Nothing about the vendor or the session travels in the link.
  expect(link.getAttribute('href')).not.toContain('hqpcb.com')
  expect(target.searchParams.has('token')).toBe(false)
  expect(link.getAttribute('download')).toBe('demo-board.zip')
})

it('primes the vendor session before starting a download, instead of navigating', async () => {
  answer = () => response({
    items: [pcbOrder],
    providers: { pcb: provider('pcb', 'ok', { total: 1, pages: 1 }) },
  })
  const app = render(<Orders />)
  await screen.findByText('demo-board.zip')
  const card = app.container.querySelector('[data-order="pcb:9000001"]') as HTMLElement
  fireEvent.click(within(card).getByRole('button',{name:'demo-board.zip'}))
  const link = within(card).getByRole('link', { name: 'demo-board.zip' })

  fireEvent.click(link)
  await waitFor(() => { expect(downloadWithSession).toHaveBeenCalledTimes(1) })
  const request = downloadWithSession.mock.calls[0]![0]
  expect(request.category).toBe('pcb')
  expect(request.name).toBe('demo-board.zip')
  expect(new URL(request.href, 'http://localhost').pathname)
    .toBe('/api/v1/engineering-workbench/orders/download')
  // The page primed first is this plugin's handoff, so the renderer still holds
  // no vendor address and no token — the host attaches them on the way out.
  expect(new URL(request.primeUrl, 'http://localhost').pathname)
    .toBe('/api/v1/engineering-workbench/orders/open')
  expect(request.primeUrl).not.toContain('hqpcb.com')
  expect(request.primeUrl).not.toContain('token=')
})

it('leaves a modified click alone, so it can still open a new tab', async () => {
  answer = () => response({
    items: [pcbOrder],
    providers: { pcb: provider('pcb', 'ok', { total: 1, pages: 1 }) },
  })
  const app = render(<Orders />)
  await screen.findByText('demo-board.zip')
  const card = app.container.querySelector('[data-order="pcb:9000001"]') as HTMLElement
  fireEvent.click(within(card).getByRole('button',{name:'demo-board.zip'}))
  const link = within(card).getByRole('link', { name: 'demo-board.zip' })
  // jsdom tries to follow any anchor it dispatches on; a hash keeps that inside
  // the document, so this test watches the guard rather than jsdom's navigation.
  link.setAttribute('href', '#')
  fireEvent.click(link, { ctrlKey: true })
  expect(downloadWithSession).not.toHaveBeenCalled()
})

it('shows a file name without a link when no handle could be minted', async () => {
  // A URL outside the download allow-list (or an absent one) yields a name only:
  // a link that cannot download is worse than a name that says why.
  const unlinked: HuaqiuOrder = {
    ...pcbaOrder,
    artifacts: [{ name: 'sensor-board-bom.csv', kind: 'BOM' }],
  }
  answer = () => response({
    items: [unlinked],
    providers: { pcb: provider('pcb', 'empty'), pcba: provider('pcba', 'ok', { total: 1, pages: 1 }), '3d-print': provider('3d-print', 'empty') },
  })
  const app = render(<Orders />)
  await screen.findByText('传感器板 PCBA')
  const card = app.container.querySelector('[data-order="pcba:9100001"]') as HTMLElement
  fireEvent.click(within(card).getByRole('button', { name: '查看详情' }))
  expect(within(card).queryAllByRole('link')).toHaveLength(0)
  const plain = card.querySelector('[data-download=none]') as HTMLElement
  expect(plain.textContent).toBe('sensor-board-bom.csv（BOM）')
  expect(plain.getAttribute('title')).toContain('华秋')
})

it('links a 3D model, by its title and by the detail row', async () => {
  answer = () => response({
    items: [printOrder],
    providers: { pcb: provider('pcb', 'empty'), pcba: provider('pcba', 'empty'), '3d-print': provider('3d-print', 'ok', { total: 1, pages: 1 }) },
  })
  const app = render(<Orders />)
  await screen.findByText('demo-model.stl')
  const card = app.container.querySelector('[data-order="3d-print:9300001"]') as HTMLElement

  // The card is named after the model, so the title is the download link itself.
  fireEvent.click(within(card).getByRole('button',{name:'demo-model.stl'}))
  const title = within(card).getByRole('link', { name: 'demo-model.stl' }) as HTMLAnchorElement
  const target = new URL(title.getAttribute('href')!, 'http://localhost')
  expect(target.pathname).toBe('/api/v1/engineering-workbench/orders/download')
  expect(target.searchParams.get('ref')).toBe('ref-3d-1')
  expect(target.searchParams.has('token')).toBe(false)
  expect(title.getAttribute('download')).toBe('demo-model.stl')


  const rows = Array.from(card.querySelectorAll('.ew-order-details div'))
  const model = rows.find(row => row.querySelector('dt')?.textContent === '模型文件')!
  const link = model.querySelector('a') as HTMLAnchorElement
  expect(link.textContent).toBe('demo-model.stl（3D 模型）')
  expect(new URL(link.getAttribute('href')!, 'http://localhost').searchParams.get('ref')).toBe('ref-3d-1')
  // Neither the vendor host nor the file id reaches the panel.
  expect(card.innerHTML).not.toContain('hq3dp.cn')
  expect(card.innerHTML).not.toContain('example-file')
})

it('links every PCBA upload — BOM, PCB design and position file — by its own handle', async () => {
  answer = () => response({
    items: [pcbaOrder],
    providers: { pcb: provider('pcb', 'empty'), pcba: provider('pcba', 'ok', { total: 1, pages: 1 }), '3d-print': provider('3d-print', 'empty') },
  })
  const app = render(<Orders />)
  await screen.findByText('传感器板 PCBA')
  const card = app.container.querySelector('[data-order="pcba:9100001"]') as HTMLElement
  fireEvent.click(within(card).getByRole('button', { name: '查看详情' }))

  const links = within(card).getAllByRole('link').filter(node => node.textContent?.includes('.csv') || node.textContent?.includes('.zip'))
  expect(links.map(node => node.textContent)).toEqual([
    'sensor-board-design.zip（PCB 设计文件）',
    'sensor-board-positions.csv（坐标文件）',
    'sensor-board-bom.csv（BOM）',
  ])
  const refs = links.map(node => new URL(node.getAttribute('href')!, 'http://localhost').searchParams.get('ref'))
  expect(refs).toEqual(['ref-pcba-1', 'ref-pcba-2', 'ref-pcba-3'])
  expect(card.innerHTML).not.toContain('hqpcb.com')
  expect(card.innerHTML).not.toContain('file1.huaqiu.com')
})


it('shows a CNC order with its machining parameters and links its model', async () => {
  answer = () => response({
    items: [cncOrder],
    providers: {
      pcb: provider('pcb', 'empty'), pcba: provider('pcba', 'empty'),
      '3d-print': provider('3d-print', 'empty'), cnc: provider('cnc', 'ok', { total: 1, pages: 1 }),
    },
  })
  const app = render(<Orders />)
  await screen.findByText('demo-part.step')
  const card = app.container.querySelector('[data-order="cnc:9400001"]') as HTMLElement
  expect(within(card).getByText('CNC11797921530033')).toBeDefined()
  expect(within(card).getByText('铝合金 6061 · 10.06×8×1.74 mm · 喷砂 · Ra3.2 · GB/T 1804-2000 M级')).toBeDefined()
  expect(within(card).getByText('待审核')).toBeDefined()

  fireEvent.click(within(card).getByRole('button',{name:'demo-part.step'}))
  const title = within(card).getByRole('link', { name: 'demo-part.step' }) as HTMLAnchorElement
  expect(new URL(title.getAttribute('href')!, 'http://localhost').searchParams.get('ref')).toBe('ref-cnc-1')


  expect(within(card).getByText('铝合金 6061')).toBeDefined()
  expect(within(card).getByText('Ra3.2')).toBeDefined()
  expect(within(card).getByText('GB/T 1804-2000 M级')).toBeDefined()
  expect(within(card).getByText('喷砂')).toBeDefined()
  const rows = Array.from(card.querySelectorAll('.ew-order-details div'))
  const model = rows.find(row => row.querySelector('dt')?.textContent === '模型文件')!
  expect(model.querySelector('a')?.textContent).toBe('demo-part.step（CNC 模型）')
  expect(card.innerHTML).not.toContain('hqcncx.cn')
  expect(card.innerHTML).not.toContain('example-file')
})

it('filters the cached order feed to CNC orders', async () => {
  answer = query => query.get('category') === 'cnc'
    ? response({
      items: [cncOrder],
      providers: { cnc: provider('cnc', 'ok', { total: 1, pages: 1 }) },
    })
    : response({
      items: [cncOrder, pcbOrder],
      providers: {
        pcb: provider('pcb', 'ok', { total: 1, pages: 1 }),
        cnc: provider('cnc', 'ok', { total: 1, pages: 1 }),
      },
    })
  render(<Orders />)
  await screen.findByText('demo-part.step')
  fireEvent.click(screen.getByRole('button', { name: 'CNC 机加工 1' }))
  await waitFor(() => expect(screen.queryByText('demo-board.zip')).toBeNull())
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(screen.getByText('demo-part.step')).toBeDefined()
})


it('renders every order label in English under an English document', async () => {
  document.documentElement.lang = 'en-US'
  const fallbackPrint: HuaqiuOrder = {
    ...printOrder,
    id: '9300002',
    orderNumber: undefined,
    title: '3D 打印 9300002',
    artifacts: undefined,
    details: { ...printOrder.details, untitled: true },
  }
  answer = () => response({
    items: [cncOrder, fallbackPrint, printOrder, pcbOrder],
    providers: {
      pcb: provider('pcb', 'ok', { total: 1, pages: 1 }),
      '3d-print': provider('3d-print', 'ok', { total: 1, pages: 1 }),
      cnc: provider('cnc', 'ok', { total: 1, pages: 1 }),
    },
  })
  const app = render(<Orders />)
  await screen.findByText('demo-part.step')

  for (const name of ['All', 'PCB', 'PCBA', '3D printing', 'CNC machining']) {
    expect(screen.getByRole('button', { name: new RegExp('^'+name+' '+String.raw`\d+`) })).toBeDefined()
  }
  expect(screen.queryByRole('button', { name: 'CNC 机加工' })).toBeNull()

  const cncCard = app.container.querySelector('[data-order="cnc:9400001"]') as HTMLElement
  expect(within(cncCard).getByText('CNC11797921530033')).toBeDefined()
  // App-composed counts and units follow the locale; vendor values stay verbatim.
  expect(within(cncCard).getByText('铝合金 6061 · 10.06×8×1.74 mm · 喷砂 · Ra3.2 · GB/T 1804-2000 M级')).toBeDefined()
  fireEvent.click(within(cncCard).getByRole('button', { name: 'View details' }))
  expect(within(cncCard).getByText('Roughness')).toBeDefined()
  expect(within(cncCard).getByText('Tolerance')).toBeDefined()
  const cncRows = Array.from(cncCard.querySelectorAll('.ew-order-details div'))
  const cncModelRow = cncRows.find(row => row.querySelector('dt')?.textContent === 'Model files')!
  expect(cncModelRow.querySelector('a')?.textContent).toBe('demo-part.step (CNC model)')

  const printCard = app.container.querySelector('[data-order="3d-print:9300001"]') as HTMLElement
  expect(within(printCard).getByText('DP1179686114152')).toBeDefined()
  fireEvent.click(within(printCard).getByRole('button', { name: 'View details' }))
  const printRows = Array.from(printCard.querySelectorAll('.ew-order-details div'))
  const printModelRow = printRows.find(row => row.querySelector('dt')?.textContent === 'Model files')!
  expect(printModelRow.querySelector('a')?.textContent).toBe('demo-model.stl (3D model)')

  const fallbackCard = app.container.querySelector('[data-order="3d-print:9300002"]') as HTMLElement
  expect(within(fallbackCard).getByText('3D print 9300002')).toBeDefined()

  const pcbCard = app.container.querySelector('[data-order="pcb:9000001"]') as HTMLElement
  expect(within(pcbCard).getByText('2 layers · 10.07×9 mm · FR-4 · 绿色')).toBeDefined()
  expect(within(pcbCard).getByText('Order expired')).toBeDefined()
  fireEvent.click(within(pcbCard).getByRole('button',{name:'demo-board.zip'}))
  const pcbTitle = within(pcbCard).getByRole('link', { name: 'demo-board.zip' })
  expect(pcbTitle.getAttribute('title')).toBe('Download demo-board.zip (PCB file)')
})

it('updates the filter strip when the document language changes at runtime', async () => {
  answer = () => response({
    items: [cncOrder],
    providers: { cnc: provider('cnc', 'ok', { total: 1, pages: 1 }) },
  })
  render(<Orders />)
  await screen.findByText('demo-part.step')
  expect(screen.getByRole('button', { name: 'CNC 机加工 1' })).toBeDefined()
  document.documentElement.lang = 'en-US'
  await waitFor(() => expect(screen.getByRole('button', { name: 'CNC machining 1' })).toBeDefined())
  expect(screen.getByRole('button', { name: '3D printing 0' })).toBeDefined()
})

it('filters by order number and status, and reorders from the details modal',async()=>{
  const reorder=vi.fn()
  answer=()=>response({
    items:[pcbOrder,printOrder],
    providers:{pcb:provider('pcb','ok',{total:1,pages:1}),'3d-print':provider('3d-print','ok',{total:1,pages:1})},
  })
  render(<Orders reorder={reorder}/>)
  await screen.findByText('demo-model.stl')
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:printOrder.orderNumber}})
  expect(screen.queryByText('demo-board.zip')).toBeNull()
  fireEvent.change(screen.getByRole('combobox'),{target:{value:'approved'}})
  expect(screen.queryByText('demo-model.stl')).toBeNull()
  fireEvent.change(screen.getByRole('combobox'),{target:{value:'review'}})
  fireEvent.click(screen.getByRole('button',{name:'demo-model.stl'}))
  const dialog=within(screen.getByRole('dialog'))
  expect(dialog.getAllByRole('listitem')).toHaveLength(5)
  fireEvent.click(dialog.getByRole('button',{name:'再次下单'}))
  expect(reorder).toHaveBeenCalledWith(printOrder)
  expect(screen.queryByRole('dialog')).toBeNull()
})

// @vitest-environment jsdom
/**
 * FAB direct ordering workflow.
 *
 * Prices are fetched only by 查询华秋价格, never by a render, a tab switch, opening
 * the order drawer, or changing the batch size. Ordering is never gated on a
 * quote: both Bare PCB and PCBA can be submitted straight from the Manufacture
 * tab, while an ineligible order type shows its exact blocker instead of a
 * dead button. The host calls asserted here are the same ones the Order tab
 * uses, so a direct FAB order is a real order, not a second implementation.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Manufacture } from '../src/Manufacture'
import { BOM_ENDPOINT } from '../src/bom/client'
import type { BomPayload } from '../src/bom/payload'
import { rebuildGroups } from '../src/bom/grouping'
import { applyOperations, regroup } from '../src/bom/operations'
import type { BomComponent, BomDocument, CandidateRecord } from '../src/bom/model'
import { emptyDocument } from '../src/bom/model'

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals() })

const NOW = '2026-12-01T00:00:00Z'
const component = (id: string, designator: string, value: string, footprint: string): BomComponent => ({
  componentId: id,
  attributes: { designator, value, footprint, description: '', properties: {}, dnp: false, qtyPerAssembly: 1 },
  source: 'design',
  firstSeenAt: NOW,
})
let itemSeq = 0
const payloadOf = (input: BomDocument): BomPayload => {
  const document = regroup(input, { now: NOW, actor: 'user', createId: () => `p_test_${String(++itemSeq)}` })
  return {
    projectPath: document.projectPath,
    projectId: document.projectId,
    groups: rebuildGroups(document.components, document.procurementItems, {
      assemblyQty: document.assemblyQty, now: NOW, createItemId: () => `p_test_${String(++itemSeq)}`,
    }).groups,
    synced: true,
    document,
  }
}
function documentWith(components: BomComponent[], assemblyQty = 5): BomDocument {
  const base = emptyDocument('p_test', '/lab/main.kicad_pro', NOW)
  return { ...base, assemblyQty, components, revision: 3, designUpdatedAt: NOW }
}

interface HostOptions {
  components?: BomComponent[]
  assemblyQty?: number
  orderConfig?: { configured?: boolean; hasToken?: boolean }
}

/**
 * Stand-in host for both halves the panel talks to: the workbench BOM route and
 * the hardware order routes. The BOM route runs the real operation code so the
 * panel and the store cannot quietly disagree.
 */
function fakeHost(options: HostOptions = {}) {
  let document = documentWith(options.components ?? [component('c1', 'R1', '10k', 'R_0603')], options.assemblyQty ?? 5)
  let minted = 0
  const candidates: CandidateRecord[] = [{
    mpn: 'CR10K', manufacturer: 'M', manufacturerId: '1',
    offers: [{ stock: 150, moq: 1, priceBreaks: [{ breakMin: 1, prices: { rmb: 0.25 } }] }],
  }]
  const orderConfig = {
    configured: true, hasToken: true, baseUrl: 'https://order.example', provider: 'huaqiu',
    ...options.orderConfig,
  }
  const api = vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url === '/api/v1/hardware/order') return Response.json(orderConfig)
    if (url === '/api/v1/hardware/fabrication') {
      return Response.json({
        boardPath: '/lab/main.kicad_pcb', revision: 'r1', generatedAt: NOW,
        facts: { layers: 2, widthMm: 100, heightMm: 80, thicknessMm: 1.6, minTrackMm: 0.15 },
        archive: {
          zipName: 'main.zip', zipBytes: 2048,
          files: [{ name: 'main-F_Cu.gtl', bytes: 100 }, { name: 'main-B_Cu.gbl', bytes: 100 }],
        },
      })
    }
    if (url === '/api/v1/hardware/order/pcb') {
      return Response.json({
        kind: 'pcb', orderUrl: 'https://order.example/pcb/1', responseUrl: 'https://order.example/pcb/1',
        launched: false, status: 'ready', message: 'Prepared', endpoint: 'https://order.example',
        archive: { zipName: 'main.zip', zipBytes: 2048, files: [] },
      })
    }
    if (url !== BOM_ENDPOINT) {
      const { operation } = JSON.parse(String(init.body)) as { operation: string }
      if (operation === 'pcb') return Response.json({ total: 80 })
      if (operation === 'smt') return Response.json({ total: 105 })
      if (operation === 'positions') return Response.json({ text: 'Ref,Val,Package,PosX,PosY,Rot,Side\nR1,10k,0603,1,2,0,T\n' })
      return Response.json({ candidates: [] })
    }
    const body = JSON.parse(String(init.body)) as {
      operation: string; baseRevision?: number; operations?: unknown; procurementItemId?: string
    }
    const context = { now: NOW, actor: 'user' as const, createId: () => `c${String(++minted)}` }
    const reply = () => { const answer = payloadOf(document); document = answer.document; return Response.json(answer) }
    switch (body.operation) {
      case 'sync':
      case 'read':
        return reply()
      case 'apply': {
        document = applyOperations(document, body.operations as never, context)
        return reply()
      }
      case 'search': {
        document = applyOperations(document, [{ kind: 'setCandidates', procurementItemId: body.procurementItemId as string, candidates }], context)
        const answer = payloadOf(document); document = answer.document
        return Response.json({ candidates, payload: answer })
      }
      case 'prepare-order':
        return Response.json({
          snapshot: {
            snapshotId: 's_1', projectId: 'p', documentRevision: document.revision,
            assemblyQty: document.assemblyQty, createdAt: NOW, rows: 0, positions: [], bomCsv: 'x',
          },
        })
      case 'submit-order':
        return Response.json({ orderUrl: 'https://order.example/smt/1', status: 'ready', message: 'Prepared', snapshotId: 's_1' })
      default:
        return Response.json({ error: `unknown ${body.operation}` }, { status: 400 })
    }
  })
  vi.stubGlobal('fetch', api)
  return { api, current: () => document }
}

const baseProps = {
  path: '/lab/main.kicad_sch', board: '/lab/main.kicad_pcb', cwd: '/lab', session: 's',
  reference: '', select: vi.fn(), ask: vi.fn(),
}

const quoteCalls = (api: ReturnType<typeof vi.fn>) => api.mock.calls.filter(([url, init]) =>
  String(url).endsWith('/manufacture')
  && /"operation":"(pcb|smt)"/.test(String((init as RequestInit | undefined)?.body ?? '')))
const bodyOf = (init: RequestInit | undefined) => JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>

it('prices only on the manual query button, and marks a changed quantity stale without re-fetching', async () => {
  const host = fakeHost({
    components: [component('c1', 'R1', '10k', 'R_0603'), component('c2', 'R2', '1k', 'R_0603')],
      assemblyQty: 5,
  })
  render(<Manufacture {...baseProps} tab="BOM" />)
  await screen.findByText('10k')
  await waitFor(() => expect(screen.getByRole('button', { name: '下单裸板 PCB' }).hasAttribute('disabled')).toBe(false))
  const panel = document.querySelector<HTMLElement>('.ew-manufacture')!

  // Rendering the panel quotes nothing and fetches no board price.
  expect(host.api.mock.calls.filter(([url]) => String(url).endsWith('/manufacture'))).toHaveLength(0)
  expect(quoteCalls(host.api)).toHaveLength(0)
  expect(panel.getAttribute('data-quote-state')).toBe('unquoted')
  expect(screen.getByText('报价状态：未查询（手动触发）')).toBeTruthy()
  // Explicit unquoted state on each card; both order types remain orderable.
  const prices = within(screen.getByLabelText('本批次报价'))
  expect(prices.getByText('未查询')).toBeTruthy()
  // Badge plus value on each of the two board cards.
  expect(prices.getAllByText('未询价')).toHaveLength(4)
  expect(prices.getAllByText('无需询价即可下单')).toHaveLength(2)
  expect(screen.getByRole('button', { name: '下单裸板 PCB' }).hasAttribute('disabled')).toBe(false)
  expect(screen.getByRole('button', { name: '下单 PCBA（SMT）' }).hasAttribute('disabled')).toBe(false)

  // Opening the order drawer is not a quote trigger either.
  fireEvent.click(screen.getByRole('button', { name: '下单裸板 PCB' }))
  const drawer = await screen.findByRole('region', { name: '创建制造订单' })
  expect(within(drawer).getByText(/尚未查询价格/)).toBeTruthy()
  expect(quoteCalls(host.api)).toHaveLength(0)

  // The single manual trigger answers both board quotes (and sweeps the BOM rows).
  fireEvent.click(within(drawer).getByRole('button', { name: '立即查询华秋价格' }))
  await waitFor(() => expect(panel.getAttribute('data-quote-state')).toBe('fresh'))
  const quoted = quoteCalls(host.api).map(([, init]) => bodyOf(init as RequestInit | undefined).operation).sort()
  expect(quoted).toEqual(['pcb', 'smt'])
  expect(within(drawer).queryByText(/尚未查询价格/)).toBeNull()
  expect(screen.getByLabelText('本批次报价').textContent).toContain('¥80.00')
  expect(screen.getByLabelText('本批次报价').textContent).toContain('¥105.00')
  const quotesAfterQuery = quoteCalls(host.api).length

  // Editing the batch size ages the quote; it never refetches by itself.
  fireEvent.change(screen.getByRole('spinbutton', { name: /生产套数/ }), { target: { value: '8' } })
  await waitFor(() => expect(panel.getAttribute('data-quote-state')).toBe('stale'))
  expect(screen.getByText('报价已过期（参数已变更）· 请重新查询华秋价格')).toBeTruthy()
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
  expect(quoteCalls(host.api)).toHaveLength(quotesAfterQuery)
  expect(within(drawer).getByText(/参数变更后报价已过期/)).toBeTruthy()
  // The stale quote keeps its last answer visible but the estimate is unquoted.
  expect(within(drawer).getByText('未报价订单')).toBeTruthy()
})

it('submits a PCBA order directly from the drawer from the stored BOM without a quote', async () => {
  const host = fakeHost({
    components: [component('c1', 'R1', '10k', 'R_0603'), component('c2', 'U2', 'ABC', 'QFN')],
    assemblyQty: 5,
  })
  const order = vi.fn()
  render(<Manufacture {...baseProps} tab="BOM" order={order} />)
  await screen.findByText('10k')
  await waitFor(() => expect(screen.getByRole('button', { name: '下单 PCBA（SMT）' }).hasAttribute('disabled')).toBe(false))
  fireEvent.click(screen.getByRole('button', { name: '下单 PCBA（SMT）' }))
  const drawer = await screen.findByRole('region', { name: '创建制造订单' })
  expect(within(drawer).getByRole('region', { name: 'SMT 贴装与元件采购' })).toBeTruthy()
  // Unmatched/unconfirmed lines are an advisory, not a blocker.
  expect(within(drawer).getByText(/部分 BOM 行尚未匹配或确认/)).toBeTruthy()
  fireEvent.click(within(drawer).getByRole('button', { name: /提交 PCBA（SMT）订单/ }))

  const banner = await screen.findByRole('status', { name: 'PCBA（SMT）订单已提交' })
  expect(banner.textContent).toContain('https://order.example/smt/1')
  expect(screen.queryByRole('region', { name: '创建制造订单' })).toBeNull()
  // The same two host calls the Order tab uses: a BOM snapshot, then its submit.
  const calls = host.api.mock.calls
    .filter(([url]) => String(url) === BOM_ENDPOINT)
    .map(([, init]) => bodyOf(init as RequestInit | undefined))
  expect(calls.some(body => body.operation === 'prepare-order'
    && body.board === '/lab/main.kicad_pcb' && body.assemblyQty === 5)).toBe(true)
  expect(calls.some(body => body.operation === 'submit-order' && body.snapshotId === 's_1')).toBe(true)
  // Placed inside the FAB tab: no hand-over to the Orders page happened.
  expect(order).not.toHaveBeenCalled()
})

it('prepares the package once when the drawer opens and shows auto-detected specs', async () => {
  const host = fakeHost({ components: [component('c1', 'R1', '10k', 'R_0603')], assemblyQty: 5 })
  render(<Manufacture {...baseProps} tab="BOM" />)
  await screen.findByText('10k')
  await waitFor(() => expect(screen.getByRole('button', { name: '下单裸板 PCB' }).hasAttribute('disabled')).toBe(false))
  const fabricationCalls = () => host.api.mock.calls.filter(([url]) => String(url) === '/api/v1/hardware/fabrication')
  expect(fabricationCalls()).toHaveLength(0)

  fireEvent.click(screen.getByRole('button', { name: '下单裸板 PCB' }))
  const drawer = await screen.findByRole('region', { name: '创建制造订单' })
  await within(drawer).findByText('2 层')
  expect(within(drawer).getByText('100.0 × 80.0 mm')).toBeTruthy()
  expect(within(drawer).getByText('1.60 mm')).toBeTruthy()
  expect(within(drawer).getByText('2 个文件 · 2.0 KB')).toBeTruthy()
  expect(within(drawer).getByText('未报价订单')).toBeTruthy()
  expect(fabricationCalls()).toHaveLength(1)

  fireEvent.click(within(drawer).getByRole('button', { name: '关闭面板' }))
  expect(screen.queryByRole('region', { name: '创建制造订单' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '下单裸板 PCB' }))
  await screen.findByRole('region', { name: '创建制造订单' })
  expect(fabricationCalls()).toHaveLength(1)
})

it('shows explicit blockers instead of enabling an ineligible order type', async () => {
  // Scenario C: no board file — both paths are blocked with the exact reason.
  fakeHost({ components: [component('c1', 'R1', '10k', 'R_0603')] })
  const app = render(<Manufacture {...baseProps} board="" tab="BOM" />)
  expect(await screen.findByText('无法下单裸板 PCB：未选择有效的 .kicad_pcb 板文件。')).toBeTruthy()
  expect(screen.getByText('无法下单 PCBA：未选择有效的 .kicad_pcb 板文件。')).toBeTruthy()
  expect(screen.getByRole('button', { name: '下单裸板 PCB' }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('button', { name: '下单 PCBA（SMT）' }).hasAttribute('disabled')).toBe(true)
  // Even a quote cannot make an ineligible card orderable.
  fireEvent.click(screen.getByRole('button', { name: '查询华秋价格' }))
  await waitFor(() => expect(app.container.querySelector('.ew-manufacture')?.getAttribute('data-quote-state')).toBe('fresh'))
  expect(screen.getByRole('button', { name: '下单裸板 PCB' }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByText('无法下单裸板 PCB：未选择有效的 .kicad_pcb 板文件。')).toBeTruthy()
})

it('blocks ordering with the sign-in reason when the account is not signed in', async () => {
  fakeHost({ orderConfig: { hasToken: false } })
  render(<Manufacture {...baseProps} tab="BOM" />)
  expect(await screen.findByText('无法下单裸板 PCB：请先登录华秋账号后再下单。')).toBeTruthy()
  expect(screen.getByText('无法下单 PCBA：请先登录华秋账号后再下单。')).toBeTruthy()
  expect(screen.getByRole('button', { name: '下单裸板 PCB' }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('button', { name: '下单 PCBA（SMT）' }).hasAttribute('disabled')).toBe(true)
})

it('keeps bare PCB orderable when PCBA has no BOM lines to assemble', async () => {
  fakeHost({ components: [] })
  render(<Manufacture {...baseProps} tab="BOM" />)
  await waitFor(() => expect(screen.getByRole('button', { name: '下单裸板 PCB' }).hasAttribute('disabled')).toBe(false))
  expect(screen.getByText('无法下单 PCBA：BOM 中没有可装配的物料。')).toBeTruthy()
  expect(screen.getByRole('button', { name: '下单 PCBA（SMT）' }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('button', { name: '下单裸板 PCB' }).hasAttribute('disabled')).toBe(false)
})

it('names the missing schematic as the PCBA blocker', async () => {
  fakeHost()
  render(<Manufacture {...baseProps} path="" tab="BOM" />)
  expect(await screen.findByText('无法下单 PCBA：未选择根原理图，无法准备装配 BOM。')).toBeTruthy()
  expect(screen.getByRole('button', { name: '下单 PCBA（SMT）' }).hasAttribute('disabled')).toBe(true)
})

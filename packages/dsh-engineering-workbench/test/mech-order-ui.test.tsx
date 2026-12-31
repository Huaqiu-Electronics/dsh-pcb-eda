// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MechOrder } from '../src/MechOrder'
import type { WorkspaceModels } from '../src/Mechanical'
import type { MechPreparedOrder } from '../src/mech-order/contract'

const mocks = vi.hoisted(() => ({
  prepareMechOrderModel: vi.fn(),
  queryMechOrderOptions: vi.fn(),
  priceMechOrder: vi.fn(),
  submitMechOrder: vi.fn(),
  openOrderPage: vi.fn(),
}))

vi.mock('../src/mech-order/client', () => ({
  prepareMechOrderModel: mocks.prepareMechOrderModel,
  queryMechOrderOptions: mocks.queryMechOrderOptions,
  priceMechOrder: mocks.priceMechOrder,
  submitMechOrder: mocks.submitMechOrder,
  MechOrderTransportError: class extends Error {
    code: string
    status: number
    constructor(message: string, details: { code?: string; status?: number } = {}) {
      super(message)
      this.code = details.code ?? 'request-failed'
      this.status = details.status ?? 0
    }
  },
}))
vi.mock('../../dsh-hardware-ui/src/client/order-page', () => ({ openOrderPage: mocks.openOrderPage }))

const priced = {
  autoPriced: true,
  quoteType: 1,
  payAmount: '39.16',
  originalPayAmount: '39.16',
  discountTotal: '0',
  deliveryTimeNum: 72,
  deliveryTimeTypeName: '标准交期',
}

beforeEach(() => {
  mocks.priceMechOrder.mockResolvedValue(priced)
})

afterEach(() => {
  cleanup()
  document.documentElement.lang = 'zh-CN'
  vi.clearAllMocks()
})

function workspaceFiles(bytes = new Uint8Array([1, 2, 3])): WorkspaceModels {
  return {
    list: async () => ({ ok: true, value: { entries: [], truncated: false } }),
    readBytes: async () => ({ ok: true, value: { data: bytes, eof: true } }),
  }
}

function tabInfo(params: { mode: string; path?: string; name?: string; session?: string; models?: {path:string;name:string}[]; requestId?: string }) {
  return () => ({ tab: { navigation: { params: { session: 'sess', ...params } } } })
}

async function confirmUpload(count = 1) {
  fireEvent.click(await screen.findByRole('button', { name: `确认上传 ${count} 个模型并解析` }))
}

const geometry = { width: '8.00', length: '10.06', height: '1.74', volume: '22.09', surfaceArea: '311.52' }

const prepared3d: MechPreparedOrder = {
  category: '3d-print',
  file: { fileId: 'F3D', fileName: 'part.stl' },
  geometry,
  materialTypes: [{ materialTypeCode: 'sz', materialTypeName: '树脂' }],
}

const preparedCnc: MechPreparedOrder = {
  category: 'cnc',
  file: { fileId: 'FCNC', fileName: 'bracket.step' },
  geometry,
  materialTypes: [{ materialTypeCode: 'LHJ', materialTypeName: '铝合金' }],
  cnc: {
    roughnessList: [
      { id: 'R2', value: 'Ra3.2' },
      { id: 'R1', value: 'Ra1.6', defaultFlag: 1 },
    ],
    toleranceList: [{ id: 'T1', value: 'M级', defaultFlag: 1 }],
    threadList: [],
  },
}

const processes = [
  {
    processId: 'P1',
    processName: '打磨',
    options: [{ id: 'O1', propertyValueName: '粗磨', children: [] }],
  },
  { processId: 'P2', processName: '上色', options: [] },
]

describe('3D printing / CNC order configurator', () => {
  it('renders 3D options, updates the order summary, and submits to the quote handoff', async () => {
    mocks.prepareMechOrderModel.mockResolvedValue(prepared3d)
    mocks.queryMechOrderOptions.mockImplementation(async (_category: string, query: { materialTypeCode?: string; materialId?: string }) => {
      if (query.materialTypeCode !== undefined) {
        return {
          materials: [{
            materialId: 'M1',
            materialName: 'HQ 9660',
            colorList: [{ id: 'C1', materialColor: '白色' }, { id: 'C2', materialColor: '黑色' }],
          }],
        }
      }
      if (query.materialId !== undefined) return { processes }
      return {}
    })
    mocks.submitMechOrder.mockResolvedValue({
      category: '3d-print',
      initDataId: 'INIT-1',
      quoteUrl: 'https://www.hq3dp.cn/quote?token=t&initDataId=INIT-1',
    })
    const openPage = vi.fn()
    render(<MechOrder files={workspaceFiles()} useTabInfo={tabInfo({ mode: '3d-print', path: 'mechanical/part.stl', name: 'part.stl' })} openPage={openPage} />)

    expect(await screen.findByRole('heading', { name: '3D 打印下单设置' })).toBeTruthy()
    await confirmUpload()
    await waitFor(() => expect(mocks.prepareMechOrderModel).toHaveBeenCalledWith('3d-print', 'part.stl', expect.any(Uint8Array), expect.anything()))
    expect((await screen.findByRole('button', { name: '树脂' })).getAttribute('aria-pressed')).toBe('true')

    const summary = screen.getByTestId('mech-order-summary')
    await waitFor(() => {
      expect(summary.textContent).toContain('part.stl')
      expect(summary.textContent).toContain('1 件')
      expect(summary.textContent).toContain('10.06 × 8.00 × 1.74 cm')
      expect(summary.textContent).toContain('22.09 cm³')
      expect(summary.textContent).toContain('HQ 9660')
      expect(summary.textContent).toContain('白色')
      expect(summary.textContent).toContain('无')
      expect(summary.textContent).toContain('人工报价')
    })
    expect(screen.queryByTestId('mech-order-preview')).toBeNull()
    expect(screen.queryByText(/paramJson/)).toBeNull()
    expect(screen.queryByText(/queryListMaterialType|queryListByMaterialId|\/openapi\//)).toBeNull()
    expect(screen.queryByText(/fileId:/)).toBeNull()
    expect(screen.queryByText(/安全与接口约定|responseCode/)).toBeNull()

    fireEvent.click(await screen.findByRole('button', { name: '黑色' }))
    await waitFor(() => expect(summary.textContent).toContain('黑色'))

    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '3' } })
    await waitFor(() => expect(summary.textContent).toContain('3 件'))

    const finish = await screen.findByRole('checkbox', { name: '打磨' })
    const colorProcess = screen.getByRole('checkbox', { name: '上色' })
    fireEvent.click(finish)
    await waitFor(() => expect(summary.textContent).toContain('打磨'))
    fireEvent.click(await screen.findByRole('button', { name: '粗磨' }))
    await waitFor(() => {
      expect(summary.textContent).toContain('打磨 · 粗磨')
      expect(screen.getByRole('button', { name: '粗磨' }).getAttribute('aria-pressed')).toBe('true')
    })
    fireEvent.click(colorProcess)
    await waitFor(() => expect(summary.textContent).toContain('打磨 · 粗磨, 上色'))

    const submit = screen.getByRole('button', { name: '继续去华秋报价 ↗' })
    await waitFor(() => expect(submit.hasAttribute('disabled')).toBe(false))
    fireEvent.click(submit)
    await waitFor(() => expect(mocks.submitMechOrder).toHaveBeenCalledTimes(1))
    const selection = mocks.submitMechOrder.mock.calls[0]![0] as Record<string, unknown>
    expect(selection).toMatchObject({
      category: '3d-print',
      materialTypeCode: 'sz',
      materialId: 'M1',
      materialName: 'HQ 9660',
      materialColorId: 'C2',
      materialColor: '黑色',
    })
    expect(selection.items).toEqual([{
      fileId: 'F3D', fileName: 'part.stl', quantity: 3, geometry,
    }])
    expect(selection.processParams).toEqual([
      { processId: 'P1', processPropertyId: 'O1', value: '' },
      { processId: 'P2', processPropertyId: '0', value: '' },
    ])
    expect(selection).not.toHaveProperty('roughnessId')
    await waitFor(() => expect(mocks.priceMechOrder).toHaveBeenLastCalledWith(expect.objectContaining({
      category: '3d-print',
      items: [{ fileId: 'F3D', fileName: 'part.stl', quantity: 3, geometry }],
    }), expect.anything()))
    await waitFor(() => expect(openPage).toHaveBeenCalledWith('https://www.hq3dp.cn/quote?token=t&initDataId=INIT-1'))
    fireEvent.click(await screen.findByRole('button', { name: '再次打开报价页' }))
    expect(openPage).toHaveBeenCalledTimes(2)
  })

  it('renders CNC machining defaults, updates the order summary, and sends roughness/tolerance without colour', async () => {
    mocks.prepareMechOrderModel.mockResolvedValue(preparedCnc)
    mocks.queryMechOrderOptions.mockImplementation(async (_category: string, query: { materialTypeCode?: string; materialId?: string }) => {
      if (query.materialTypeCode !== undefined) {
        return { materials: [{ materialId: 'M2', materialName: '铝合金6061', colorList: [] }] }
      }
      return { processes: [] }
    })
    mocks.submitMechOrder.mockResolvedValue({
      category: 'cnc',
      initDataId: 'INIT-2',
      quoteUrl: 'https://www.hqcncx.cn/quote?token=t&initDataId=INIT-2',
    })
    const openPage = vi.fn()
    render(<MechOrder files={workspaceFiles()} useTabInfo={tabInfo({ mode: 'cnc', path: 'mechanical/bracket.step', name: 'bracket.step' })} openPage={openPage} />)

    expect(await screen.findByRole('heading', { name: 'CNC 机加工下单设置' })).toBeTruthy()
    await confirmUpload()
    const roughness = (await screen.findByLabelText(/表面粗糙度/)) as HTMLSelectElement
    const tolerance = screen.getByLabelText(/公差/) as HTMLSelectElement
    expect(roughness.value).toBe('R1')
    expect(tolerance.value).toBe('T1')
    expect(screen.queryByText(/materialColorId/)).toBeNull()

    const summary = screen.getByTestId('mech-order-summary')
    await waitFor(() => {
      expect(summary.textContent).toContain('bracket.step')
      expect(summary.textContent).toContain('Ra1.6')
      expect(summary.textContent).toContain('M级')
      expect(summary.textContent).not.toContain('颜色')
    })

    fireEvent.change(roughness, { target: { value: 'R2' } })
    await waitFor(() => expect(summary.textContent).toContain('Ra3.2'))

    const submit = screen.getByRole('button', { name: '继续去华秋报价 ↗' })
    await waitFor(() => expect(submit.hasAttribute('disabled')).toBe(false))
    fireEvent.click(submit)
    await waitFor(() => expect(mocks.submitMechOrder).toHaveBeenCalledTimes(1))
    const selection = mocks.submitMechOrder.mock.calls[0]![0] as Record<string, unknown>
    expect(selection).toMatchObject({ category: 'cnc', roughnessId: 'R2', toleranceId: 'T1' })
    expect(selection.items).toEqual([{
      fileId: 'FCNC', fileName: 'bracket.step', quantity: 1, geometry,
    }])
    expect(selection).not.toHaveProperty('materialColorId')
    expect(openPage).toHaveBeenCalledWith('https://www.hqcncx.cn/quote?token=t&initDataId=INIT-2')
  })

  it('guards an .stl in CNC mode and offers switching to 3D printing', async () => {
    mocks.prepareMechOrderModel.mockResolvedValue(prepared3d)
    mocks.queryMechOrderOptions.mockResolvedValue({ materials: [], processes: [] })
    render(<MechOrder files={workspaceFiles()} useTabInfo={tabInfo({ mode: 'cnc', path: 'mechanical/part.stl', name: 'part.stl' })} openPage={vi.fn()} />)

    expect((await screen.findByRole('alert')).textContent).toContain('CNC 机加工仅支持 .step 或 .stp 模型')
    expect(screen.getByRole('button', { name: '全选' }).hasAttribute('disabled')).toBe(true)
    expect(mocks.prepareMechOrderModel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '切换到 3D 打印' }))
    await confirmUpload()
    await waitFor(() => expect(mocks.prepareMechOrderModel).toHaveBeenCalledTimes(1))
    expect(mocks.prepareMechOrderModel.mock.calls[0]!.slice(0, 2)).toEqual(['3d-print', 'part.stl'])
    expect(await screen.findByRole('heading', { name: '3D 打印下单设置' })).toBeTruthy()
  })

  it('lists every orderable mechanical model and submits several files together', async () => {
    const preparedBracket: MechPreparedOrder = {
      ...prepared3d,
      file: { fileId: 'FBRACKET', fileName: 'bracket.step' },
      geometry: { ...geometry, volume: '10.00' },
    }
    mocks.prepareMechOrderModel.mockImplementation(async (_category: string, fileName: string) =>
      fileName === 'bracket.step' ? preparedBracket : prepared3d)
    mocks.queryMechOrderOptions.mockImplementation(async (_category: string, query: { materialTypeCode?: string }) => {
      if (query.materialTypeCode !== undefined) {
        return { materials: [{ materialId: 'M1', materialName: 'HQ 9660', colorList: [{ id: 'C1', materialColor: '白色' }] }] }
      }
      return { processes: [] }
    })
    mocks.submitMechOrder.mockResolvedValue({
      category: '3d-print',
      initDataId: 'INIT-MULTI',
      quoteUrl: 'https://www.hq3dp.cn/quote?token=t&initDataId=INIT-MULTI',
    })
    const mechanicalFiles: WorkspaceModels = {
      list: async (_session, path) => {
        if (path === '.') return { ok: true, value: { entries: [{ name: 'mechanical', type: 'directory' }], truncated: false } }
        if (path === 'mechanical') {
          return { ok: true, value: {
            entries: [
              { name: 'part.stl', type: 'file' },
              { name: 'bracket.step', type: 'file' },
              { name: 'notes.txt', type: 'file' },
            ],
            truncated: false,
          } }
        }
        return { ok: true, value: { entries: [], truncated: false } }
      },
      readBytes: async () => ({ ok: true, value: { data: new Uint8Array([1, 2, 3]), eof: true } }),
    }
    const openPage = vi.fn()
    render(<MechOrder files={mechanicalFiles} useTabInfo={tabInfo({ mode: '3d-print', path: 'mechanical/part.stl', name: 'part.stl' })} openPage={openPage} />)

    const partCheckbox = await screen.findByRole('checkbox', { name: 'part.stl' })
    const bracketCheckbox = await screen.findByRole('checkbox', { name: 'bracket.step' })
    expect((partCheckbox as HTMLInputElement).checked).toBe(true)
    expect((bracketCheckbox as HTMLInputElement).checked).toBe(false)
    expect(screen.queryByRole('checkbox', { name: 'notes.txt' })).toBeNull()
    await screen.findByRole('button', { name: '确认上传 1 个模型并解析' })

    const checkAll = screen.getByRole('button', { name: '全选' })
    fireEvent.click(checkAll)
    await waitFor(() => {
      expect((partCheckbox as HTMLInputElement).checked).toBe(true)
      expect((bracketCheckbox as HTMLInputElement).checked).toBe(true)
    })
    expect(screen.getByRole('button', { name: '取消全选' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '取消全选' }))
    await waitFor(() => {
      expect((partCheckbox as HTMLInputElement).checked).toBe(false)
      expect((bracketCheckbox as HTMLInputElement).checked).toBe(false)
    })
    expect(screen.getByRole('button', { name: '全选' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '全选' }))
    await waitFor(() => {
      expect((partCheckbox as HTMLInputElement).checked).toBe(true)
      expect((bracketCheckbox as HTMLInputElement).checked).toBe(true)
    })
    expect(mocks.prepareMechOrderModel).not.toHaveBeenCalled()
    await confirmUpload(2)
    const summary = screen.getByTestId('mech-order-summary')
    await waitFor(() => {
      expect(summary.textContent).toContain('part.stl × 1')
      expect(summary.textContent).toContain('bracket.step × 1')
      expect(summary.textContent).toContain('2 件')
      expect(summary.textContent).toContain('2 个模型')
      expect(summary.textContent).toContain('32.09 cm³')
    })

    const submit = screen.getByRole('button', { name: '继续去华秋报价 ↗' })
    await waitFor(() => expect(submit.hasAttribute('disabled')).toBe(false))
    fireEvent.click(submit)
    await waitFor(() => expect(mocks.submitMechOrder).toHaveBeenCalledTimes(1))
    const selection = mocks.submitMechOrder.mock.calls[0]![0] as { items: Array<Record<string, unknown>> }
    expect(selection.items).toHaveLength(2)
    expect(selection.items.map(item => [item.fileName, item.quantity]).sort()).toEqual([
      ['bracket.step', 1],
      ['part.stl', 1],
    ])
    await waitFor(() => expect(mocks.priceMechOrder).toHaveBeenLastCalledWith(expect.objectContaining({
      items: expect.arrayContaining([
        expect.objectContaining({ fileName: 'part.stl', quantity: 1 }),
        expect.objectContaining({ fileName: 'bracket.step', quantity: 1 }),
      ]),
    }), expect.anything()))
  })

  it('never reads or uploads any of five distinct models until the exact selection is confirmed', async () => {
    const names = ['a.step', 'b.stl', 'c.stp', 'd-draft.step', 'e-old.stl']
    const models = names.map(name => ({ name, path: 'mechanical/' + name }))
    const bytesByPath = new Map(models.map((model, index) => [model.path, new Uint8Array([index + 1])]))
    const readBytes = vi.fn<WorkspaceModels['readBytes']>(async (_session, path) =>
      ({ ok: true, value: { data: bytesByPath.get(path)!, eof: true } }))
    const files: WorkspaceModels = {
      list: async (_session, path) => ({ ok: true, value: {
        entries: path === '.' ? [{ name: 'mechanical', type: 'directory' }]
          : path === 'mechanical' ? names.map(name => ({ name, type: 'file' })) : [],
        truncated: false,
      } }),
      readBytes,
    }
    mocks.prepareMechOrderModel.mockImplementation(async (category, name) => ({
      ...prepared3d, category, file: { fileId: name, fileName: name },
    }))
    mocks.queryMechOrderOptions.mockResolvedValue({ materials: [], processes: [] })

    // Reproduce the previous Fab handoff with every path already selected.
    const { rerender } = render(<MechOrder files={files} useTabInfo={tabInfo({
      mode: '3d-print', models, requestId: 'first',
    })} />)
    await screen.findByRole('button', { name: '确认上传 5 个模型并解析' })
    for (const model of models) {
      expect(screen.getByText(model.path)).toBeTruthy()
      expect((screen.getByRole('checkbox', { name: model.name }) as HTMLInputElement).checked).toBe(true)
    }
    expect(readBytes).not.toHaveBeenCalled()
    expect(mocks.prepareMechOrderModel).not.toHaveBeenCalled()
    expect(mocks.priceMechOrder).not.toHaveBeenCalled()

    // Selecting/unselecting files (including select-all) does not send bytes.
    fireEvent.click(screen.getByRole('button', { name: '取消全选' }))
    fireEvent.click(screen.getByRole('button', { name: '全选' }))
    for (const name of names.slice(2)) fireEvent.click(screen.getByRole('checkbox', { name }))
    expect(readBytes).not.toHaveBeenCalled()
    expect(mocks.prepareMechOrderModel).not.toHaveBeenCalled()
    await confirmUpload(2)
    await waitFor(() => expect(mocks.prepareMechOrderModel).toHaveBeenCalledTimes(2))
    expect(readBytes.mock.calls.map(call => call[1])).toEqual(models.slice(0, 2).map(model => model.path))
    expect(mocks.prepareMechOrderModel.mock.calls.map(call => [call[1], [...call[2]]])).toEqual([
      ['a.step', [1]], ['b.stl', [2]],
    ])

    // Adding a file requires fresh confirmation; removing it again must not revive consent.
    fireEvent.click(screen.getByRole('checkbox', { name: 'd-draft.step' }))
    await screen.findByRole('button', { name: '确认上传 3 个模型并解析' })
    fireEvent.click(screen.getByRole('checkbox', { name: 'd-draft.step' }))
    await screen.findByRole('button', { name: '确认上传 2 个模型并解析' })
    expect(readBytes).toHaveBeenCalledTimes(2)
    expect(mocks.prepareMechOrderModel).toHaveBeenCalledTimes(2)

    // Confirm the original selection again, then reopen the tab while it is approved.
    await confirmUpload(2)
    await waitFor(() => expect(mocks.prepareMechOrderModel).toHaveBeenCalledTimes(4))

    // A fresh navigation (including a reused tab) cannot inherit the old approval.
    rerender(<MechOrder files={files} useTabInfo={tabInfo({
      mode: '3d-print', models: [models[4]!], requestId: 'second',
    })} />)
    await screen.findByRole('button', { name: '确认上传 1 个模型并解析' })
    expect(readBytes).toHaveBeenCalledTimes(4)
    expect(mocks.prepareMechOrderModel).toHaveBeenCalledTimes(4)
    await confirmUpload(1)
    await waitFor(() => expect(mocks.prepareMechOrderModel).toHaveBeenCalledTimes(5))
    expect(readBytes.mock.calls[4]![1]).toBe(models[4]!.path)
    expect(mocks.prepareMechOrderModel.mock.calls[4]!.slice(0, 3)).toEqual(['3d-print', 'e-old.stl', new Uint8Array([5])])
  })

  it('requires confirmation again when switching manufacturing services for the same STEP file', async () => {
    const files = workspaceFiles()
    mocks.prepareMechOrderModel.mockResolvedValue(preparedCnc)
    mocks.queryMechOrderOptions.mockResolvedValue({ materials: [], processes: [] })
    render(<MechOrder files={files} useTabInfo={tabInfo({ mode: 'cnc', path: 'mechanical/bracket.step', name: 'bracket.step' })} />)
    await confirmUpload()
    await waitFor(() => expect(mocks.prepareMechOrderModel).toHaveBeenCalledTimes(1))
    expect(mocks.prepareMechOrderModel.mock.calls[0]![0]).toBe('cnc')
    fireEvent.click(screen.getByRole('button', { name: '3D 打印', exact: true }))
    await screen.findByRole('button', { name: '确认上传 1 个模型并解析' })
    expect(mocks.prepareMechOrderModel).toHaveBeenCalledTimes(1)
    await confirmUpload()
    await waitFor(() => expect(mocks.prepareMechOrderModel).toHaveBeenCalledTimes(2))
    expect(mocks.prepareMechOrderModel.mock.calls[1]![0]).toBe('3d-print')
  })

  it('shows a localized English shell and explains read failures', async () => {
    document.documentElement.lang = 'en-US'
    const files: WorkspaceModels = {
      list: async () => ({ ok: true, value: { entries: [], truncated: false } }),
      readBytes: async () => ({ ok: false, error: { message: 'denied' } }),
    }
    render(<MechOrder files={files} useTabInfo={tabInfo({ mode: '3d-print', path: 'mechanical/part.stl', name: 'part.stl' })} openPage={vi.fn()} />)
    expect(await screen.findByRole('heading', { name: '3D Printing Order Setup' })).toBeTruthy()
    expect(screen.getByText('Order Summary')).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm upload and parse 1 model(s)' }))
    expect((await screen.findByRole('alert')).textContent).toContain('The model file could not be read.')
    expect(screen.getByRole('button', { name: 'Continue to Quote on Huaqiu ↗' }).hasAttribute('disabled')).toBe(true)
  })
})
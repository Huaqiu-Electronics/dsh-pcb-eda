// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MechOrder } from '../src/MechOrder'
import type { WorkspaceModels } from '../src/Mechanical'
import type { MechPreparedOrder } from '../src/mech-order/contract'

const mocks = vi.hoisted(() => ({
  prepareMechOrderModel: vi.fn(),
  queryMechOrderOptions: vi.fn(),
  submitMechOrder: vi.fn(),
  openOrderPage: vi.fn(),
}))

vi.mock('../src/mech-order/client', () => ({
  prepareMechOrderModel: mocks.prepareMechOrderModel,
  queryMechOrderOptions: mocks.queryMechOrderOptions,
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

function tabInfo(params: { mode: string; path: string; name: string; session?: string }) {
  return () => ({ tab: { navigation: { params: { ...params, session: 'sess' } } } })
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
  it('renders 3D options, updates the live paramJson, and submits to the quote handoff', async () => {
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
      quoteUrl: '/api/v1/engineering-workbench/mech-order/quote?category=3d-print&initDataId=INIT-1',
    })
    const openPage = vi.fn()
    render(<MechOrder files={workspaceFiles()} useTabInfo={tabInfo({ mode: '3d-print', path: 'mechanical/part.stl', name: 'part.stl' })} openPage={openPage} />)

    expect(await screen.findByRole('heading', { name: '3D 打印下单设置' })).toBeTruthy()
    expect(mocks.prepareMechOrderModel).toHaveBeenCalledWith('3d-print', 'part.stl', expect.any(Uint8Array), expect.anything())
    expect((await screen.findByRole('button', { name: '树脂' })).getAttribute('aria-pressed')).toBe('true')

    const preview = screen.getByTestId('mech-order-preview')
    await waitFor(() => {
      expect(preview.textContent).toContain('"materialColorId": "C1"')
      expect(preview.textContent).toContain('"productWidth": "8.00"')
      expect(preview.textContent).toContain('"productFileId": "F3D"')
      expect(preview.textContent).toContain('"quantity": 1')
    })

    fireEvent.click(await screen.findByRole('button', { name: '黑色' }))
    await waitFor(() => {
      expect(preview.textContent).toContain('"materialColorId": "C2"')
      expect(preview.textContent).toContain('"materialColor": "黑色"')
    })

    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '3' } })
    await waitFor(() => expect(preview.textContent).toContain('"quantity": 3'))

    const [finish, colorProcess] = await screen.findAllByRole('checkbox')
    fireEvent.click(finish!)
    await waitFor(() => {
      expect(preview.textContent).toContain('"processId": "P1"')
      expect(preview.textContent).toContain('"processPropertyId": "0"')
    })
    fireEvent.click(await screen.findByRole('button', { name: '粗磨' }))
    await waitFor(() => {
      expect(preview.textContent).toContain('"processPropertyId": "O1"')
      expect(screen.getByRole('button', { name: '粗磨' }).getAttribute('aria-pressed')).toBe('true')
    })
    fireEvent.click(colorProcess!)
    await waitFor(() => {
      expect(preview.textContent).toContain('"processId": "P2"')
      expect(preview.textContent).toContain('"processPropertyId": "0"')
    })

    const submit = screen.getByRole('button', { name: '创建报价并打开报价页 ↗' })
    await waitFor(() => expect(submit.hasAttribute('disabled')).toBe(false))
    fireEvent.click(submit)
    await waitFor(() => expect(mocks.submitMechOrder).toHaveBeenCalledTimes(1))
    const selection = mocks.submitMechOrder.mock.calls[0]![0] as Record<string, unknown>
    expect(selection).toMatchObject({
      category: '3d-print',
      fileId: 'F3D',
      fileName: 'part.stl',
      quantity: 3,
      materialTypeCode: 'sz',
      materialId: 'M1',
      materialName: 'HQ 9660',
      materialColorId: 'C2',
      materialColor: '黑色',
    })
    expect(selection.processParams).toEqual([
      { processId: 'P1', processPropertyId: 'O1', value: '' },
      { processId: 'P2', processPropertyId: '0', value: '' },
    ])
    expect(selection).not.toHaveProperty('roughnessId')
    await waitFor(() => expect(openPage).toHaveBeenCalledWith('/api/v1/engineering-workbench/mech-order/quote?category=3d-print&initDataId=INIT-1'))
    fireEvent.click(await screen.findByRole('button', { name: '再次打开报价页' }))
    expect(openPage).toHaveBeenCalledTimes(2)
  })

  it('renders CNC precision defaults and sends roughness/tolerance without colour', async () => {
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
      quoteUrl: '/api/v1/engineering-workbench/mech-order/quote?category=cnc&initDataId=INIT-2',
    })
    const openPage = vi.fn()
    render(<MechOrder files={workspaceFiles()} useTabInfo={tabInfo({ mode: 'cnc', path: 'mechanical/bracket.step', name: 'bracket.step' })} openPage={openPage} />)

    expect(await screen.findByRole('heading', { name: 'CNC 机加工下单设置' })).toBeTruthy()
    const roughness = (await screen.findByLabelText(/表面粗糙度/)) as HTMLSelectElement
    const tolerance = screen.getByLabelText(/公差/) as HTMLSelectElement
    expect(roughness.value).toBe('R1')
    expect(tolerance.value).toBe('T1')
    expect(screen.queryByText(/materialColorId/)).toBeNull()

    const preview = screen.getByTestId('mech-order-preview')
    await waitFor(() => {
      expect(preview.textContent).toContain('"roughnessId": "R1"')
      expect(preview.textContent).toContain('"toleranceId": "T1"')
      expect(preview.textContent).not.toContain('materialColorId')
    })

    fireEvent.change(roughness, { target: { value: 'R2' } })
    await waitFor(() => expect(preview.textContent).toContain('"roughnessId": "R2"'))

    const submit = screen.getByRole('button', { name: '创建报价并打开报价页 ↗' })
    await waitFor(() => expect(submit.hasAttribute('disabled')).toBe(false))
    fireEvent.click(submit)
    await waitFor(() => expect(mocks.submitMechOrder).toHaveBeenCalledTimes(1))
    const selection = mocks.submitMechOrder.mock.calls[0]![0] as Record<string, unknown>
    expect(selection).toMatchObject({ category: 'cnc', roughnessId: 'R2', toleranceId: 'T1' })
    expect(selection).not.toHaveProperty('materialColorId')
    expect(openPage).toHaveBeenCalledWith('/api/v1/engineering-workbench/mech-order/quote?category=cnc&initDataId=INIT-2')
  })

  it('guards an .stl in CNC mode and offers switching to 3D printing', async () => {
    mocks.prepareMechOrderModel.mockResolvedValue(prepared3d)
    mocks.queryMechOrderOptions.mockResolvedValue({ materials: [], processes: [] })
    render(<MechOrder files={workspaceFiles()} useTabInfo={tabInfo({ mode: 'cnc', path: 'mechanical/part.stl', name: 'part.stl' })} openPage={vi.fn()} />)

    expect((await screen.findByRole('alert')).textContent).toContain('CNC 机加工仅支持 .step 或 .stp 模型')
    expect(mocks.prepareMechOrderModel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '切换到 3D 打印' }))
    await waitFor(() => expect(mocks.prepareMechOrderModel).toHaveBeenCalledTimes(1))
    expect(mocks.prepareMechOrderModel.mock.calls[0]!.slice(0, 2)).toEqual(['3d-print', 'part.stl'])
    expect(await screen.findByRole('heading', { name: '3D 打印下单设置' })).toBeTruthy()
  })

  it('shows a localized English shell and explains read failures', async () => {
    document.documentElement.lang = 'en-US'
    const files: WorkspaceModels = {
      list: async () => ({ ok: true, value: { entries: [], truncated: false } }),
      readBytes: async () => ({ ok: false, error: { message: 'denied' } }),
    }
    render(<MechOrder files={files} useTabInfo={tabInfo({ mode: '3d-print', path: 'mechanical/part.stl', name: 'part.stl' })} openPage={vi.fn()} />)
    expect(await screen.findByRole('heading', { name: '3D Printing Order Setup' })).toBeTruthy()
    expect((await screen.findByRole('alert')).textContent).toContain('The model file could not be read.')
    expect(screen.getByRole('button', { name: 'Create Quote & Open in Browser ↗' }).hasAttribute('disabled')).toBe(true)
  })
})
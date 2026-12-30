import { basename, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MechOrderClient } from '../src/mech-order/api'
import { registerMechOrderTools } from '../src/mech-order/tools'
import type { orderToolOutput } from '../../hardware-artifacts/src/order-output'

interface Tool {
  name: string
  description: string
  output: typeof orderToolOutput
  execute(args: unknown, exec: unknown): Promise<unknown>
}

const exec = { agent: { session: { header: { cwd: '/workspace' } } }, signal: new AbortController().signal }
const geometry = { width: '1', length: '2', height: '3', volume: '6', surfaceArea: '22' }

function setup() {
  const tools = new Map<string, Tool>()
  const fs = {
    resolve: async (path: string, options: { cwd?: string }) => ({ displayPath: resolve(options.cwd ?? '/', path) }),
    contains: (root: { displayPath: string }, file: { displayPath: string }) => file.displayPath.startsWith(root.displayPath + '/'),
    readBytes: vi.fn(async () => new Uint8Array([1, 2, 3])),
  }
  registerMechOrderTools({
    get: name => name === 'fs' ? fs : undefined,
    tools: { register: tool => tools.set((tool as Tool).name, tool as Tool) },
    effect: factory => factory(),
  })
  const prepare = vi.spyOn(MechOrderClient.prototype, 'prepare').mockImplementation(async (category, _, __, input) => ({
    category, geometry, file: { fileName: input.fileName, fileId: basename(input.fileName) },
    materialTypes: [{ materialTypeCode: 'type', materialTypeName: 'Type' }],
    cnc: {
      roughnessList: [{ id: 'R1', value: 'Ra3.2' }, { id: 'R2', value: 'Ra1.6', defaultFlag: 1 }],
      toleranceList: [{ id: 'T1', value: '0.1' }], threadList: [],
    },
  }))
  vi.spyOn(MechOrderClient.prototype, 'options').mockImplementation(async (_, __, query) => query.materialId
    ? { processes: [{ processId: 'P1', processName: 'Polish', options: [{ id: 'O1', children: [] }] }] }
    : { materials: [{ materialId: 'M1', materialName: 'Material', colorList: [{ id: 'C1', materialColor: 'White' }] }] })
  const submit = vi.spyOn(MechOrderClient.prototype, 'submit').mockResolvedValue('INIT-1')
  return {
    print: tools.get('hardware_place_3d_print_order')!,
    cnc: tools.get('hardware_place_cnc_order')!,
    fs, prepare, submit,
  }
}

beforeEach(() => {
  vi.stubEnv('HUAQIU_OUT_USER_NO', 'U1')
  vi.stubEnv('HUAQIU_ACCESS_TOKEN', 'secret-token')
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('mechanical order tools', () => {
  it('submits one 3D printing quote with quantities, geometry, color and processes', async () => {
    const { print, fs, submit } = setup()
    const args = {
      confirm: true, path: 'mechanical/part.stl', quantity: 3, additionalItems: [{ path: 'case.STEP' }],
      materialId: 'Material', materialColorId: 'White', processes: [{ processId: 'P1', processPropertyId: 'O1' }],
    }
    const value = await print.execute(args, exec)
    expect(fs.readBytes).toHaveBeenCalledWith({ displayPath: '/workspace/mechanical/part.stl' }, exec.signal, 64 * 1024 * 1024)
    expect(submit).toHaveBeenCalledTimes(1)
    expect(submit.mock.calls[0]?.[0]).toMatchObject({
      category: '3d-print', materialId: 'M1', materialColorId: 'C1',
      processParams: [{ processId: 'P1', processPropertyId: 'O1', value: '' }],
      items: [{ fileName: 'part.stl', quantity: 3, geometry }, { fileName: 'case.STEP', quantity: 1, geometry }],
    })
    expect(print.description).toContain('include the exact orderUrl')
    const text = print.output.render(args, value)[0]!.text
    expect(text).not.toContain('secret-token')
    expect(JSON.parse(text)).toMatchObject({ status: 'ready', orderUrl: 'https://www.hq3dp.cn/quote?initDataId=INIT-1' })
    expect(print.output.presentationMeta(args, value)).toEqual({
      orderUrl: 'https://www.hq3dp.cn/quote?token=secret-token&initDataId=INIT-1',
    })
  })

  it('uses CNC defaults and the CNC quote page', async () => {
    const { cnc, submit } = setup()
    const args = { path: 'bracket.stp', confirm: true }
    const value = await cnc.execute(args, exec)
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ category: 'cnc', roughnessId: 'R2', toleranceId: 'T1' })
    expect(submit.mock.calls[0]?.[0]).not.toHaveProperty('materialColorId')
    expect(cnc.description).toContain('include the exact orderUrl')
    expect(JSON.parse(cnc.output.render(args, value)[0]!.text).orderUrl).toBe('https://www.hqcncx.cn/quote?initDataId=INIT-1')
  })

  it('rejects unconfirmed requests, bad models and unsafe paths before upload', async () => {
    const { cnc, fs, prepare, submit } = setup()
    const args = { confirm: true, path: 'bracket.step' }
    await expect(cnc.execute({ ...args, confirm: false }, exec)).rejects.toThrow(/confirmation/)
    await expect(cnc.execute({ ...args, additionalItems: [{ path: 'part.stl' }] }, exec)).rejects.toThrow(/STEP/)
    await expect(cnc.execute({ ...args, quantity: 0 }, exec)).rejects.toThrow(/Quantity/)
    await expect(cnc.execute({ ...args, path: '../outside.step' }, exec)).rejects.toThrow(/outside/)
    expect(fs.readBytes).not.toHaveBeenCalled()
    expect(prepare).not.toHaveBeenCalled()
    expect(submit).not.toHaveBeenCalled()
  })

  it('does not submit after cancellation, invalid options or a partial upload failure', async () => {
    const { print, prepare, submit } = setup()
    const args = { confirm: true, path: 'part.stl' }
    await expect(print.execute(args, { ...exec, signal: AbortSignal.abort() })).rejects.toThrow()
    await expect(print.execute({ ...args, materialColorId: 'unknown' }, exec)).rejects.toThrow(/color/)
    const prepareModel = prepare.getMockImplementation()!
    prepare.mockImplementationOnce(prepareModel).mockRejectedValueOnce(new Error('upload failed'))
    await expect(print.execute({ ...args, additionalItems: [{ path: 'second.stl' }] }, exec)).rejects.toThrow(/upload failed/)
    expect(submit).not.toHaveBeenCalled()
  })
})

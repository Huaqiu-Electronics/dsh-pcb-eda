import { describe, expect, it } from 'vitest'
import {
  buildQuoteInitData,
  mechFileGate,
  mechQuoteHandoffPath,
  mechQuoteUrl,
  serializeQuoteParamJson,
  type MechQuoteSelection,
} from '../src/mech-order/contract'

const base: MechQuoteSelection = {
  category: '3d-print',
  fileId: '1318654000129481',
  fileName: 'Body.STL',
  quantity: 2,
  geometry: { width: '8.00', length: '10.06', height: '1.74', volume: '22.09', surfaceArea: '311.52' },
  materialTypeCode: 'sz',
  materialId: '1310661609361768401',
  materialName: 'HQ 9660',
  materialColorId: '9001',
  materialColor: '白色',
  processParams: [{ processId: 'P1', processPropertyId: '0', value: '' }],
}

describe('mechanical order contract', () => {
  it('guards extensions per order type and explains an .stl in CNC mode', () => {
    expect(mechFileGate('3d-print', 'part.stl')).toEqual({ ok: true })
    expect(mechFileGate('3d-print', 'PART.STEP')).toEqual({ ok: true })
    expect(mechFileGate('3d-print', 'part.stp')).toEqual({ ok: true })
    expect(mechFileGate('cnc', 'part.STEP')).toEqual({ ok: true })
    expect(mechFileGate('cnc', 'part.stp')).toEqual({ ok: true })
    expect(mechFileGate('cnc', 'part.stl')).toEqual({ ok: false, reason: 'cncRequiresStep', extension: 'stl' })
    expect(mechFileGate('3d-print', 'notes.txt')).toEqual({ ok: false, reason: 'unsupported', extension: 'txt' })
    expect(mechFileGate('cnc', 'model')).toEqual({ ok: false, reason: 'cncRequiresStep', extension: '' })
  })

  it('builds the 3D paramJson with colour and without CNC-only fields', () => {
    const payload = buildQuoteInitData(base)
    const item = payload.itemList[0]
    expect(item.productName).toBe('Body.STL')
    expect(item.quantity).toBe(2)
    expect(item.productFileId).toBe('1318654000129481')
    const product = item.itemProduct as Record<string, unknown>
    expect(product.materialTypeCode).toBe('sz')
    expect(product.materialColorId).toBe('9001')
    expect(product.materialColor).toBe('白色')
    expect(product.materialId).toBe('1310661609361768401')
    expect(product.materialName).toBe('HQ 9660')
    expect(product.productWidth).toBe('8.00')
    expect(product.productLength).toBe('10.06')
    expect(product.productHeight).toBe('1.74')
    expect(product.productVolume).toBe('22.09')
    expect(product.productSurfaceArea).toBe('311.52')
    expect(product.itemProductParamList).toEqual([{ processId: 'P1', processPropertyId: '0', value: '' }])
    expect(product).not.toHaveProperty('roughnessId')
    expect(product).not.toHaveProperty('toleranceId')
    // Every id stays a string.
    for (const value of [item.productFileId, product.materialTypeCode, product.materialId, product.materialColorId]) {
      expect(typeof value).toBe('string')
    }
  })

  it('builds the CNC paramJson with roughness and tolerance, without colour', () => {
    const payload = buildQuoteInitData({
      ...base,
      category: 'cnc',
      fileName: 'Body.step',
      materialColorId: undefined,
      materialColor: undefined,
      roughnessId: 'R1',
      toleranceId: 'T2',
    })
    const product = payload.itemList[0].itemProduct as Record<string, unknown>
    expect(product.roughnessId).toBe('R1')
    expect(product.toleranceId).toBe('T2')
    expect(product).not.toHaveProperty('materialColorId')
    expect(product).not.toHaveProperty('materialColor')
  })

  it('serializes paramJson exactly once, as a JSON string', () => {
    const serialized = serializeQuoteParamJson(base)
    expect(typeof serialized).toBe('string')
    const parsed = JSON.parse(serialized) as { itemList: [{ itemProduct: { materialId: unknown } }] }
    expect(parsed).toEqual(buildQuoteInitData(base))
    expect(typeof parsed.itemList[0].itemProduct.materialId).toBe('string')
    // A double-stringified payload would parse to a string instead of an object.
    expect(typeof JSON.parse(serialized)).toBe('object')
  })

  it('builds the official quote page URL and the local token-free handoff', () => {
    const url = new URL(mechQuoteUrl('3d-print', 'INIT 1', 'a+b/c&d=e f'))
    expect(url.origin).toBe('https://www.hq3dp.cn')
    expect(url.pathname).toBe('/quote')
    expect(url.searchParams.get('token')).toBe('a+b/c&d=e f')
    expect(url.searchParams.get('initDataId')).toBe('INIT 1')
    const cnc = new URL(mechQuoteUrl('cnc', 'INIT2', 'tok'))
    expect(cnc.origin).toBe('https://www.hqcncx.cn')
    expect(cnc.pathname).toBe('/quote')
    expect(cnc.searchParams.get('initDataId')).toBe('INIT2')

    const handoff = mechQuoteHandoffPath('cnc', 'INIT2')
    expect(handoff).toBe('/api/v1/engineering-workbench/mech-order/quote?category=cnc&initDataId=INIT2')
    expect(handoff).not.toContain('tok')
  })
})
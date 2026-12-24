import { describe, expect, it } from 'vitest'
import {
  buildPriceRequest,
  buildQuoteInitData,
  mechFileGate,
  mechQuoteHandoffPath,
  mechQuoteUrl,
  serializeQuoteParamJson,
  type MechQuoteSelection,
} from '../src/mech-order/contract'

const geometry = { width: '8.00', length: '10.06', height: '1.74', volume: '22.09', surfaceArea: '311.52' }
const base: MechQuoteSelection = {
  category: '3d-print',
  items: [{ fileId: '1318654000129481', fileName: 'Body.STL', quantity: 2, geometry }],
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
    const item = payload.itemList[0]!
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
      items: [{ fileId: 'F-CNC', fileName: 'Body.step', quantity: 1, geometry }],
      materialColorId: undefined,
      materialColor: undefined,
      roughnessId: 'R1',
      toleranceId: 'T2',
    })
    const product = payload.itemList[0]!.itemProduct as Record<string, unknown>
    expect(product.roughnessId).toBe('R1')
    expect(product.toleranceId).toBe('T2')
    expect(product).not.toHaveProperty('materialColorId')
    expect(product).not.toHaveProperty('materialColor')
  })

  it('serializes paramJson exactly once, as a JSON string', () => {
    const serialized = serializeQuoteParamJson(base)
    expect(typeof serialized).toBe('string')
    const parsed = JSON.parse(serialized) as { itemList: Array<{ itemProduct: { materialId: unknown } }> }
    expect(parsed).toEqual(buildQuoteInitData(base))
    expect(typeof parsed.itemList[0]!.itemProduct.materialId).toBe('string')
    // A double-stringified payload would parse to a string instead of an object.
    expect(typeof JSON.parse(serialized)).toBe('object')
  })

  it('builds a multi-file quote payload with one item per model', () => {
    const multi: MechQuoteSelection = {
      ...base,
      items: [
        { fileId: 'F1', fileName: 'part-a.stl', quantity: 2, geometry },
        { fileId: 'F2', fileName: 'part-b.step', quantity: 3, geometry: { ...geometry, volume: '10.00', surfaceArea: '120.00' } },
      ],
    }
    const payload = buildQuoteInitData(multi)
    expect(payload.itemList).toHaveLength(2)
    expect(payload.itemList.map(item => [item.productFileId, item.productName, item.quantity])).toEqual([
      ['F1', 'part-a.stl', 2],
      ['F2', 'part-b.step', 3],
    ])
    expect((payload.itemList[1]!.itemProduct as Record<string, unknown>).productVolume).toBe('10.00')
    expect((payload.itemList[1]!.itemProduct as Record<string, unknown>).materialId).toBe(base.materialId)
  })

  it('builds the multi-item vendor price request for 3D printing', () => {
    const multi: MechQuoteSelection = {
      ...base,
      items: [
        { fileId: 'F1', fileName: 'part-a.stl', quantity: 2, geometry },
        { fileId: 'F2', fileName: 'part-b.stl', quantity: 1, geometry: { ...geometry, volume: '10.00' } },
      ],
    }
    const request = buildPriceRequest(multi, { orderItemBaseId: 9000 })
    expect(request).toMatchObject({
      reqChannelCode: 'web',
      calcPriceSceneCode: 'offerPrice',
      bizModuleType: 1,
      deliveryTimeType: '1',
    })
    expect(request).not.toHaveProperty('couponList')
    const items = request.calcItemList as Array<Record<string, unknown>>
    expect(items).toHaveLength(2)
    expect(items.map(item => [item.orderItemId, item.quantity, item.productName, item.productFileId])).toEqual([
      [9000, 2, 'part-a.stl', 'F1'],
      [9001, 1, 'part-b.stl', 'F2'],
    ])
    const product = items[0]!.calcProduct as Record<string, unknown>
    expect(product).toMatchObject({
      materialId: base.materialId,
      materialColorId: '9001',
      materialColor: '白色',
      productWidth: '8.00',
      productLength: '10.06',
      productHeight: '1.74',
      productVolume: '22.09',
      productSurfaceArea: '311.52',
    })
    expect(product.calcProductParamList).toEqual([{ processId: 'P1', processPropertyId: null, value: '' }])
    expect((items[1]!.calcProduct as Record<string, unknown>).productVolume).toBe('10.00')

    const withCoupon = buildPriceRequest(multi, {
      orderItemBaseId: 9000,
      couponList: [{ externalCouponId: 'CP1', couponCategory: 1 }],
    })
    expect(withCoupon.couponList).toEqual([{ externalCouponId: 'CP1', couponCategory: 1 }])
  })

  it('builds the CNC vendor price request without 3D colour or geometry fields', () => {
    const cnc: MechQuoteSelection = {
      ...base,
      category: 'cnc',
      items: [
        { fileId: 'C1', fileName: 'a.step', quantity: 1, geometry },
        { fileId: 'C2', fileName: 'b.stp', quantity: 2, geometry },
      ],
      materialColorId: undefined,
      materialColor: undefined,
      roughnessId: 'R1',
      toleranceId: 'T2',
      processParams: [{ processId: 'PS', processPropertyId: '0', value: '' }],
    }
    const request = buildPriceRequest(cnc, { orderItemBaseId: 10 })
    expect(request.bizModuleType).toBe(2)
    const product = (request.calcItemList as Array<Record<string, unknown>>)[0]!.calcProduct as Record<string, unknown>
    expect(product).toMatchObject({ materialId: base.materialId, toleranceId: 'T2', roughnessId: 'R1' })
    expect(product).not.toHaveProperty('materialColorId')
    expect(product).not.toHaveProperty('productWidth')
    expect(product.calcProductParamList).toEqual([{ processId: 'PS', processPropertyId: null, value: '' }])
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
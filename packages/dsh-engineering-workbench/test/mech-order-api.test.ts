import { describe, expect, it, vi } from 'vitest'
import { MechOrderClient, MechOrderError } from '../src/mech-order/api'
import { buildQuoteInitData, type MechQuoteSelection } from '../src/mech-order/contract'

interface Call {
  readonly url: string
  readonly init?: RequestInit
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
}

function bodyOf(call: Call): Record<string, unknown> {
  return JSON.parse(String(call.init?.body)) as Record<string, unknown>
}

function clientWith(handler: (url: string, init: RequestInit | undefined) => Response | Promise<Response>, options: {
  parseRetryDelayMs?: number
  parseMaxAttempts?: number
  sleep?: (ms: number) => Promise<void>
} = {}): { client: MechOrderClient; calls: Call[] } {
  const calls: Call[] = []
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, ...(init === undefined ? {} : { init }) })
    return handler(url, init)
  }) as typeof fetch
  const client = new MechOrderClient({
    fetchImpl,
    ...options,
    ...(options.parseMaxAttempts === undefined ? {} : { parseMaxAttempts: options.parseMaxAttempts }),
  })
  return { client, calls }
}

const geometry = { width: '8.00', length: '10.06', height: '1.74', volume: '22.09', surfaceArea: '311.52' }
const selection: MechQuoteSelection = {
  category: '3d-print',
  items: [{ fileId: 'F123', fileName: 'Body.STL', quantity: 1, geometry }],
  materialTypeCode: 'sz',
  materialId: 'M1',
  materialName: 'HQ 9660',
  materialColorId: 'C1',
  materialColor: '白色',
  processParams: [{ processId: 'P1', processPropertyId: '0', value: '' }],
}

describe('mechanical order API client', () => {
  it('prepares a 3D model through the customer upload, parse and material types', async () => {
    const calls: Call[] = []
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, ...(init === undefined ? {} : { init }) })
      if (url === 'https://www.hq3dp.cn/hq3dp/customer/upload/file') {
        return json({ retCode: 0, result: {
          fileId: 'F123', fileName: 'stored.STL', fileSize: '1024', originalFileName: 'Body.STL',
        } })
      }
      if (url.endsWith('/openapi/hq3dp/file/updateParseFile')) {
        return json({ responseCode: '0', responseData: {
          productWidth: '8.00', productLength: '10.06', productHeight: '1.74',
          productVolume: '22.09', productSurfaceArea: '311.52',
        } })
      }
      if (url.endsWith('/openapi/hq3dp/cfg/materialType/queryListMaterialType')) {
        return json({ responseCode: '0', responseData: [
          { materialTypeCode: 'sz', materialTypeName: '树脂', sort: 2 },
          { materialTypeCode: 'off', materialTypeName: '停用', isEnabled: 0, sort: 1 },
          { materialTypeCode: 'js', materialTypeName: '金属', sort: 1 },
        ] })
      }
      return json({}, 404)
    }) as typeof fetch
    const client = new MechOrderClient({ fetchImpl })
    const result = await client.prepare('3d-print', 'U1', 'TOKEN-U1', { bytes: new TextEncoder().encode('solid Body'), fileName: 'Body.STL' })

    expect(result.category).toBe('3d-print')
    expect(result.file).toEqual({ fileId: 'F123', fileName: 'Body.STL', fileSize: '1024', originalFileName: 'Body.STL' })
    expect(result.geometry).toEqual({ width: '8.00', length: '10.06', height: '1.74', volume: '22.09', surfaceArea: '311.52' })
    expect(result.materialTypes.map(type => type.materialTypeCode)).toEqual(['js', 'sz'])
    expect(result.cnc).toBeUndefined()
    expect(calls.map(call => call.url)).toEqual([
      'https://www.hq3dp.cn/hq3dp/customer/upload/file',
      'https://www.eda.cn/openapi/hq3dp/file/updateParseFile',
      'https://www.eda.cn/openapi/hq3dp/cfg/materialType/queryListMaterialType',
    ])

    const upload = calls[0]!
    expect(new Headers(upload.init?.headers).get('authorization')).toBe('TOKEN-U1')
    const form = upload.init?.body
    expect(form).toBeInstanceOf(FormData)
    const uploaded = (form as FormData).get('file') as File
    expect(uploaded.name).toBe('Body.STL')
    expect(await uploaded.text()).toBe('solid Body')
    expect((form as FormData).get('fileBizType')).toBe('cust_3D_model')
    expect((form as FormData).get('bizModuleType')).toBeNull()

    expect(bodyOf(calls[1]!)).toEqual({ outUserNo: 'U1', fileId: 'F123' })
    expect(bodyOf(calls[2]!)).toEqual({ outUserNo: 'U1' })
  })

  it('retries file/updateParseFile on 100008 with the same fileId and 5 s backoff', async () => {
    let parseCalls = 0
    const delays: number[] = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      expect(String(input)).toBe('https://www.eda.cn/openapi/hq3dp/file/updateParseFile')
      parseCalls += 1
      if (parseCalls < 4) return json({ responseCode: '100008', responseInfo: 'parsing' })
      return json({ responseCode: '0', responseData: { productWidth: '1' } })
    }) as unknown as typeof fetch
    const client = new MechOrderClient({
      fetchImpl,
      parseRetryDelayMs: 5000,
      sleep: async ms => { delays.push(ms) },
    })
    await expect(client.parseFile('3d-print', 'U1', 'F-SAME')).resolves.toEqual({ productWidth: '1' })
    expect(parseCalls).toBe(4)
    expect(delays).toEqual([5000, 5000, 5000])
    for (const call of vi.mocked(fetchImpl).mock.calls) {
      expect(JSON.parse(String(call[1]?.body))).toEqual({ outUserNo: 'U1', fileId: 'F-SAME' })
    }
  })

  it('stops after the parse attempt budget and keeps the upstream response code', async () => {
    let parseCalls = 0
    const delays: number[] = []
    const { client } = clientWith(() => {
      parseCalls += 1
      return json({ responseCode: '100008', responseInfo: 'still parsing' })
    }, { parseRetryDelayMs: 1, parseMaxAttempts: 4, sleep: async ms => { delays.push(ms) } })
    await expect(client.parseFile('cnc', 'U1', 'F')).rejects.toSatisfy(
      (error: unknown) => error instanceof MechOrderError
        && error.responseCode === '100008'
        && error.message.includes('4 attempts'),
    )
    expect(parseCalls).toBe(4)
    expect(delays).toHaveLength(3)
  })

  it('does not retry a non-transient business error', async () => {
    let calls = 0
    const { client } = clientWith(() => {
      calls += 1
      return json({ responseCode: '40000', errorMessage: 'bad fileId' })
    }, { sleep: async () => {} })
    await expect(client.parseFile('3d-print', 'U1', 'F')).rejects.toMatchObject({
      code: 'upstream-error', responseCode: '40000', status: 502,
    })
    expect(calls).toBe(1)
  })

  it('hydrates materials, process trees and CNC precision options', async () => {
    const calls: Call[] = []
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, ...(init === undefined ? {} : { init }) })
      if (url.endsWith('/openapi/hqcnc/cfg/materialType/queryListMaterial')) {
        return json({ responseCode: '0', responseData: { list: [
          { materialId: 101, materialName: '铝合金6061', recommendFlag: 1, colorList: [{ materialColorId: '9001', materialColor: '本色' }] },
          { materialId: '102', materialName: '铝合金7075', materialCode: '7075' },
          { materialName: 'missing id' },
        ] } })
      }
      if (url.endsWith('/openapi/hqcnc/cfg/process/queryListByMaterialId')) {
        return json({ responseCode: '0', responseData: [
          {
            processId: 'P1', processName: '阳极氧化', processSort: 1,
            options: [{ id: 801, propertyValueName: '本色雾面', children: [
              { id: '8011', propertyValueName: '细砂', children: [] },
            ] }],
          },
          { processId: 'P2', processName: '喷砂', processSort: 0, options: [] },
        ] })
      }
      if (url.endsWith('/openapi/hqcnc/cfg/getCfgSelect')) {
        return json({ responseCode: '0', responseData: {
          roughnessList: [
            { roughnessId: 'R2', roughnessValue: 'Ra3.2', defaultFlag: 0, sort: 2 },
            { roughnessId: 'R1', roughnessValue: 'Ra1.6', defaultFlag: 1, sort: 1 },
          ],
          toleranceList: [{ toleranceId: 'T1', toleranceValue: 'M级', defaultFlag: 1 }],
          threadList: [{ threadId: 'TH1', threadValue: 'M6' }],
        } })
      }
      return json({}, 404)
    }) as typeof fetch
    const client = new MechOrderClient({ fetchImpl })

    const options = await client.options('cnc', 'U1', { materialTypeCode: 'LHJ', materialId: '101' })
    expect(options.materials?.map(material => material.materialId)).toEqual(['101', '102'])
    expect(options.materials?.[0]).toMatchObject({
      materialId: '101', materialName: '铝合金6061', recommendFlag: 1,
      colorList: [{ id: '9001', materialColor: '本色' }],
    })
    expect(options.processes?.map(process => process.processId)).toEqual(['P2', 'P1'])
    expect(options.processes?.[1]?.options[0]).toMatchObject({
      id: '801', propertyValueName: '本色雾面',
      children: [{ id: '8011', propertyValueName: '细砂', children: [] }],
    })
    expect(calls.map(call => bodyOf(call))).toEqual([
      { outUserNo: 'U1', materialTypeCode: 'LHJ' },
      { outUserNo: 'U1', materialId: '101' },
    ])

    const cnc = await client.cncOptions('U1')
    expect(cnc.roughnessList).toEqual([
      { id: 'R1', value: 'Ra1.6', defaultFlag: 1, sort: 1 },
      { id: 'R2', value: 'Ra3.2', defaultFlag: 0, sort: 2 },
    ])
    expect(cnc.toleranceList).toEqual([{ id: 'T1', value: 'M级', defaultFlag: 1 }])
    expect(cnc.threadList).toEqual([{ id: 'TH1', value: 'M6' }])
  })

  it('submits one stringified paramJson and returns initDataId', async () => {
    const calls: Call[] = []
    const { client } = clientWith((url, init) => {
      calls.push({ url, ...(init === undefined ? {} : { init }) })
      return json({ responseCode: '0', responseData: 'INIT-999' })
    })
    await expect(client.submit(selection, 'U1')).resolves.toBe('INIT-999')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://www.eda.cn/openapi/hq3dp/tempRecord/saveOrUpdate')
    const body = bodyOf(calls[0]!)
    expect(body.outUserNo).toBe('U1')
    expect(body.bizType).toBe('quoteInitData')
    expect(typeof body.outSerialNo).toBe('string')
    expect(String(body.outSerialNo)).toMatch(/^DSH-/u)
    expect(String(body.outSerialNo).length).toBeLessThanOrEqual(64)
    expect(typeof body.paramJson).toBe('string')
    expect(JSON.parse(String(body.paramJson))).toEqual(buildQuoteInitData(selection))
    // key insertion mirrors the API report, and the nested object is not a string
    const parsed = JSON.parse(String(body.paramJson)) as { itemList: [{ itemProduct: Record<string, unknown> }] }
    expect(typeof parsed.itemList[0].itemProduct).toBe('object')
    expect(typeof parsed.itemList[0].itemProduct.materialId).toBe('string')
  })

  it('rejects a non-zero responseCode even when HTTP status is 200', async () => {
    const { client } = clientWith(() => json({ responseCode: '40000', error_message: 'paramJson invalid' }))
    await expect(client.submit(selection, 'U1')).rejects.toSatisfy(
      (error: unknown) => error instanceof MechOrderError
        && error.code === 'upstream-error'
        && error.status === 502
        && error.responseCode === '40000'
        && error.message.includes('paramJson invalid'),
    )
  })

  it('rejects missing responseCode and incomplete geometry', async () => {
    const { client } = clientWith(() => json({ responseData: 'INIT' }))
    await expect(client.submit(selection, 'U1')).rejects.toMatchObject({ code: 'upstream-error', status: 502 })

    const missingGeometry = clientWith((url) => {
      if (url.endsWith('/hq3dp/customer/upload/file')) {
        return json({ retCode: 0, result: { fileId: 'F1', fileName: 'a.stl' } })
      }
      return json({ responseCode: '0', responseData: { productWidth: '1' } })
    })
    await expect(missingGeometry.client.prepare('3d-print', 'U1', 'TOKEN', { bytes: new Uint8Array([1]), fileName: 'a.stl' }))
      .rejects.toMatchObject({ code: 'invalid-response', status: 502 })
    expect(missingGeometry.calls.map(call => call.url)).toEqual([
      'https://www.hq3dp.cn/hq3dp/customer/upload/file',
      'https://www.eda.cn/openapi/hq3dp/file/updateParseFile',
    ])
  })

  it('validates selections locally before calling the gateway', async () => {
    const { client, calls } = clientWith(() => json({ responseCode: '0', responseData: 'INIT' }))
    await expect(client.submit({ ...selection, category: 'cnc' }, 'U1')).rejects.toMatchObject({ code: 'invalid-request' })
    await expect(client.submit({ ...selection, items: [{ ...selection.items[0]!, quantity: 0 }] }, 'U1')).rejects.toMatchObject({ code: 'invalid-request' })
    await expect(client.submit({ ...selection, items: [{ ...selection.items[0]!, fileName: 'Body.obj' }] }, 'U1')).rejects.toMatchObject({ code: 'invalid-request' })
    await expect(client.submit({ ...selection, items: [] }, 'U1')).rejects.toMatchObject({ code: 'invalid-request' })
    await expect(client.submit({ ...selection, items: [selection.items[0]!, selection.items[0]!] }, 'U1')).rejects.toMatchObject({ code: 'invalid-request' })
    await expect(client.submit(selection, '')).rejects.toMatchObject({ code: 'unauthorized', status: 401 })
    expect(calls).toHaveLength(0)
  })

  it('queries the live multi-item price and applies the website-selected usable coupon', async () => {
    const calls: Call[] = []
    let priceCall = 0
    const multi: MechQuoteSelection = {
      ...selection,
      items: [
        { fileId: 'F1', fileName: 'a.STL', quantity: 2, geometry },
        { fileId: 'F2', fileName: 'b.STL', quantity: 1, geometry: { ...geometry, volume: '10.00' } },
      ],
    }
    const { client } = clientWith((url, init) => {
      calls.push({ url, ...(init === undefined ? {} : { init }) })
      if (url.endsWith('/calcPrice/getPrice')) {
        priceCall += 1
        if (priceCall === 1) {
          return json({ retCode: 0, result: {
            quoteType: 1, originalPayAmount: '100.00', payAmount: '100.00', discountTotal: '0',
            deliveryTimeNum: 72, deliveryTimeTypeName: '标准交期', freightOnlineAmt: '0',
          } })
        }
        return json({ retCode: 0, result: {
          quoteType: 1, originalPayAmount: '100.00', payAmount: '85.00', discountTotal: '15.00',
          deliveryTimeNum: 72, deliveryTimeTypeName: '标准交期',
        } })
      }
      if (url.endsWith('/coupon/queryAvailableList')) {
        return json({ retCode: 0, result: [
          { externalCouponId: 'CP1', couponCategory: 1, usable: true, selected: true },
          { externalCouponId: 'CP2', couponCategory: 1, usable: false, selected: true },
          { externalCouponId: 'CP3', couponCategory: 1, usable: true, selected: false },
        ] })
      }
      return json({}, 404)
    })
    const price = await client.price(multi, 'TOKEN-1', { orderItemBaseId: 123 })
    expect(price).toEqual({
      autoPriced: true,
      quoteType: 1,
      payAmount: '85.00',
      originalPayAmount: '100.00',
      discountTotal: '15.00',
      deliveryTimeNum: 72,
      deliveryTimeTypeName: '标准交期',
    })
    expect(calls.map(call => call.url)).toEqual([
      'https://www.hq3dp.cn/hq3dp/customer/calcPrice/getPrice',
      'https://www.hq3dp.cn/hq3dp/customer/coupon/queryAvailableList',
      'https://www.hq3dp.cn/hq3dp/customer/calcPrice/getPrice',
    ])
    for (const call of calls) {
      expect(new Headers(call.init?.headers).get('authorization')).toBe('TOKEN-1')
    }
    const first = bodyOf(calls[0]!)
    expect(first.calcItemList).toHaveLength(2)
    expect((first.calcItemList as Array<Record<string, unknown>>).map(item => [item.orderItemId, item.quantity])).toEqual([
      [123, 2],
      [124, 1],
    ])
    expect(bodyOf(calls[1]!)).toEqual({
      reqChannelCode: 'web',
      orderList: [{ originalPayAmount: '100.00', freightOnlineAmt: '0' }],
      usable: null,
    })
    const second = bodyOf(calls[2]!)
    expect(second.couponList).toEqual([{ externalCouponId: 'CP1', couponCategory: 1 }])
    expect(second.calcItemList).toHaveLength(2)
  })

  it('returns manual quote responses and uses the CNC customer origin', async () => {
    const calls: Call[] = []
    const cnc: MechQuoteSelection = {
      ...selection,
      category: 'cnc',
      items: [{ fileId: 'CF1', fileName: 'part.step', quantity: 1, geometry }],
      materialColorId: undefined,
      materialColor: undefined,
      roughnessId: 'R1',
      toleranceId: 'T1',
    }
    const { client } = clientWith((url, init) => {
      calls.push({ url, ...(init === undefined ? {} : { init }) })
      return json({ retCode: 0, result: { quoteType: 2 } })
    })
    await expect(client.price(cnc, 'TOKEN-CNC')).resolves.toEqual({ autoPriced: false, quoteType: 2 })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://www.hqcncx.cn/hqcnc/customer/calcPrice/getPrice')
    expect(bodyOf(calls[0]!).bizModuleType).toBe(2)
  })

  it('surfaces price errors and does not call coupons when pricing failed', async () => {
    const { client, calls } = clientWith(() => json({ retCode: 101000, retMsg: '工艺属性ID不能为空' }))
    await expect(client.price(selection, 'TOKEN')).rejects.toSatisfy(
      (error: unknown) => error instanceof MechOrderError
        && error.code === 'upstream-error'
        && error.responseCode === '101000'
        && error.message.includes('工艺属性ID不能为空'),
    )
    expect(calls).toHaveLength(1)
    await expect(client.price(selection, '')).rejects.toMatchObject({ code: 'unauthorized', status: 401 })
    expect(calls).toHaveLength(1)
  })

  it('surfaces customer upload failures and validates empty files before network calls', async () => {
    const rejected = clientWith(() => json({ retCode: 100008, retMsg: '无权访问此文件！' }))
    await expect(rejected.client.prepare('3d-print', 'U1', 'TOKEN', { bytes: new Uint8Array([1]), fileName: 'a.stl' }))
      .rejects.toSatisfy((error: unknown) => error instanceof MechOrderError
        && error.code === 'upstream-error'
        && error.responseCode === '100008'
        && error.message.includes('无权访问此文件'))
    const unauthorized = clientWith(() => json({}, 401))
    await expect(unauthorized.client.prepare('3d-print', 'U1', 'TOKEN', { bytes: new Uint8Array([1]), fileName: 'a.stl' }))
      .rejects.toMatchObject({ code: 'unauthorized', status: 401 })
    const empty = clientWith(() => json({}))
    await expect(empty.client.prepare('3d-print', 'U1', 'TOKEN', { bytes: new Uint8Array(), fileName: 'a.stl' }))
      .rejects.toMatchObject({ code: 'invalid-file', status: 422 })
    await expect(empty.client.prepare('3d-print', 'U1', '', { bytes: new Uint8Array([1]), fileName: 'a.stl' }))
      .rejects.toMatchObject({ code: 'unauthorized', status: 401 })
    expect(empty.calls).toHaveLength(0)
  })

  it('uploads CNC models through the CNC customer site with bizModuleType 2', async () => {
    const { client, calls } = clientWith((url) => {
      if (url === 'https://www.hqcncx.cn/hqcnc/customer/upload/file') {
        return json({ retCode: 0, result: { fileId: 'CF1', fileName: 'part.step' } })
      }
      if (url.endsWith('/openapi/hqcnc/file/updateParseFile')) {
        return json({ responseCode: '0', responseData: {
          productWidth: '8', productLength: '10.06', productHeight: '1.74',
          productVolume: '22.09', productSurfaceArea: '311.52',
        } })
      }
      if (url.endsWith('/openapi/hqcnc/cfg/materialType/queryListMaterialType')) {
        return json({ responseCode: '0', responseData: [] })
      }
      if (url.endsWith('/openapi/hqcnc/cfg/getCfgSelect')) {
        return json({ responseCode: '0', responseData: {} })
      }
      return json({}, 404)
    })
    const result = await client.prepare('cnc', 'U1', 'TOKEN-CNC', { bytes: new Uint8Array([1]), fileName: 'part.step' })
    expect(result.file.fileId).toBe('CF1')
    expect(calls[0]!.url).toBe('https://www.hqcncx.cn/hqcnc/customer/upload/file')
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('TOKEN-CNC')
    expect((calls[0]!.init?.body as FormData).get('bizModuleType')).toBe('2')
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('TOKEN-CNC')
  })

  it('guards CNC against .stl before any network call', async () => {
    const { client, calls } = clientWith(() => json({}))
    await expect(client.prepare('cnc', 'U1', 'TOKEN', { bytes: new Uint8Array([1]), fileName: 'Body.stl' }))
      .rejects.toMatchObject({ code: 'unsupported-file', status: 422 })
    expect(calls).toHaveLength(0)
  })
})
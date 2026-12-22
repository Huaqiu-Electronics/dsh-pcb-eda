import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import {
  classifyLabel, normalizeCnc, normalizePcb, normalizePcba, normalizePrint3d, numberOf, siteTime,
  type RetainArtifact,
} from '../src/orders/normalize'
import { cncResponseSchema, pcbResponseSchema, pcbaResponseSchema, print3dResponseSchema } from '../src/orders/schema'

/** Read a sanitized fixture; every fixture states its own provenance. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/huaqiu/${name}`, import.meta.url), 'utf8')) as unknown
}

/** A sink that records what it was asked to keep, so a handle is visible in a test. */
function sink(): RetainArtifact & { readonly kept: string[] } {
  const kept: string[] = []
  const retain = (url: string) => {
    kept.push(url)
    return `ref-${String(kept.length)}`
  }
  return Object.assign(retain, { kept })
}

function pcbOrders(name: string, retain?: RetainArtifact) {
  const payload = pcbResponseSchema.parse(fixture(name))
  return (payload.result?.list ?? []).map(record => normalizePcb(record, retain))
}

it('normalises a captured expired PCB order without inventing anything', () => {
  const [order] = pcbOrders('pcb/expired.json')
  expect(order).toBeDefined()
  expect(order!.id).toBe('9000001')
  expect(order!.orderNumber).toBe('9000001')
  expect(order!.category).toBe('pcb')
  expect(order!.title).toBe('demo-board.zip')
  // 2026-05-18 10:20 on the vendor's Beijing clock.
  expect(order!.createdAt).toBe('2026-05-18T02:20:00.000Z')
  expect(order!.quantity).toBe(5)
  expect(order!.amount).toEqual({ value: 61, currency: 'CNY' })
  expect(order!.status).toEqual({ raw: 2, label: '订单失效', normalized: 'expired' })
  expect(order!.payment).toEqual({ rawStatus: '0', amount: 61 })
  expect(order!.previewImage).toBe('https://static.example.com/huaqiu/pcb/9000001-thumb.png')
  expect(order!.source).toEqual({ provider: 'pcb', originalId: '9000001' })
  expect(order!.details).toMatchObject({
    layers: 2, lengthMm: 10.07, widthMm: 9, thicknessMm: 1.6,
    material: 'FR-4', color: '绿色', surfaceFinish: '有铅喷锡', paid: false,
  })
  expect(order!.details.images).toHaveLength(2)
  expect(order!.description).toContain('2 层')
  expect(order!.description).toContain('10.07×9 mm')
})

it('keeps private file URLs out of the normalised order', () => {
  for (const order of pcbOrders('pcb/expired.json')) {
    const text = JSON.stringify(order)
    expect(text).not.toContain('pcbfile_full')
    expect(text).not.toContain('/files/pcbfile/')
    // The design file name is useful; its download link is not.
    expect(order.details.file).toMatch(/\.zip$/u)
  }
})

it('reads published status text, and stays out of the ones it cannot read', () => {
  const orders = pcbOrders('pcb/unpaid.json')
  expect(orders.map(order => order.status.normalized)).toEqual(['unpaid', 'processing'])
  // The second order's paytime is a timestamp, the first still says '0'.
  expect(orders[0]!.details.paid).toBe(false)
  expect(orders[1]!.details.paid).toBe(true)
  expect(orders[1]!.quantity).toBe(20)
})

it('normalises a PCBA demand and turns its private file URLs into handles', () => {
  const payload = pcbaResponseSchema.parse(fixture('pcba/demand.json'))
  const [order] = (payload.result ?? []).map(record => normalizePcba(record))
  expect(order).toBeDefined()
  expect(order!.id).toBe('9100001')
  expect(order!.orderNumber).toBe('BA12605182339')
  expect(order!.title).toBe('传感器板 PCBA')
  expect(order!.quantity).toBe(5)
  expect(order!.amount).toEqual({ value: 560.5, currency: 'CNY' })
  expect(order!.createdAt).toBe('2026-05-18T02:20:21.000Z')
  expect(order!.status.normalized).toBe('unknown')
  expect(order!.status.label).toBe('')
  // The five lifecycle dimensions stay separate.
  expect(order!.details).toMatchObject({
    demandStatus: 99, payStatus: 0, quoteStatus: 0, reviewStatus: 0,
    engineeringStatus: 0, sampleStatus: 0,
  })
  // Without a sink there is still a name and a kind, just no download handle.
  expect(order!.artifacts).toEqual([
    { name: 'sensor-board-design.zip', kind: 'PCB 设计文件' },
    { name: 'sensor-board-positions.csv', kind: '坐标文件' },
    { name: 'sensor-board-bom.csv', kind: 'BOM' },
  ])
  // Every uploaded file is offered as a download, by handle only.
  const retain = sink()
  const [linked] = (payload.result ?? []).map(record => normalizePcba(record, retain))
  expect(linked!.artifacts).toEqual([
    { name: 'sensor-board-design.zip', kind: 'PCB 设计文件', ref: 'ref-1' },
    { name: 'sensor-board-positions.csv', kind: '坐标文件', ref: 'ref-2' },
    { name: 'sensor-board-bom.csv', kind: 'BOM', ref: 'ref-3' },
  ])
  expect(retain.kept).toEqual([
    'https://file1.huaqiu.com/web3/demo/sensor-board-design.zip',
    'https://file1.huaqiu.com/web3/demo/sensor-board-positions.csv',
    'https://file1.huaqiu.com/web3/demo/sensor-board-bom.csv',
  ])
  // The handle is the only trace: neither the URL nor the signed query survives.
  expect(JSON.stringify(linked)).not.toContain('file1.huaqiu.com')
  expect(JSON.stringify(order)).not.toContain('invoiceVo')
  expect(JSON.stringify(order)).not.toContain('deliverVo')
})

it('normalises a 3D printing order from the nested item/product data', () => {
  const payload = print3dResponseSchema.parse(fixture('print3d/order.json'))
  const [order] = (payload.result ?? []).map(record => normalizePrint3d(record))
  expect(order).toBeDefined()
  expect(order!.id).toBe('9300001')
  expect(order!.orderNumber).toBe('DP1179686114152')
  expect(order!.title).toBe('demo-model.stl')
  expect(order!.quantity).toBe(1)
  expect(order!.amount).toEqual({ value: 12.8, currency: 'CNY' })
  expect(order!.createdAt).toBe('2026-12-09T11:02:33.000Z')
  expect(order!.previewImage).toBe('https://static.example.com/huaqiu/3dp/9300001-preview.png')
  expect(order!.status).toEqual({ raw: 100, label: '', normalized: 'unknown' })
  expect(order!.description).toBe('HQ 9660 · 白色 · 10.06×8×1.74 mm · 打磨-粗磨')
  expect(order!.details).toMatchObject({
    expressName: '京东', expressService: '京东标快', freight: 12.8, discount: 10.39,
    paidAmount: 0, paid: false,
  })
  expect(order!.details.estimatedShippingDate).toBe('2026-12-12T14:00:00.000Z')
  expect(order!.details.items).toEqual([
    expect.objectContaining({
      name: 'demo-model.stl', material: 'HQ 9660', color: '白色',
      lengthMm: 10.06, widthMm: 8, heightMm: 1.74, volumeCm3: 22.09, weightG: 24.74,
      surface: ['打磨-粗磨'], quantity: 1,
    }),
  ])
  // Without a sink the model still has a name and a kind, just no handle.
  expect(order!.artifacts).toEqual([{ name: 'demo-model.stl', kind: '3D 模型' }])
  // The payload publishes an id and a name, not an address, so the file route is
  // built from both — and handed to the sink, never kept in the order.
  const retain = sink()
  const [linked] = (payload.result ?? []).map(record => normalizePrint3d(record, retain))
  expect(retain.kept).toEqual([
    'https://www.hq3dp.cn/hq3dp/customer/download/file?fileId=example-file-9300001&fileName=demo-model.stl',
  ])
  expect(linked!.artifacts).toEqual([{ name: 'demo-model.stl', kind: '3D 模型', ref: 'ref-1' }])
  expect(JSON.stringify(linked)).not.toContain('hq3dp.cn')
})

it('normalises a CNC order, keeping its machining parameters and file handle host-side', () => {
  const payload = cncResponseSchema.parse(fixture('cnc/order.json'))
  const [order] = (payload.result ?? []).map(record => normalizeCnc(record))
  expect(order).toBeDefined()
  expect(order!.id).toBe('9400001')
  expect(order!.orderNumber).toBe('CNC11797921530033')
  expect(order!.category).toBe('cnc')
  expect(order!.title).toBe('demo-part.step')
  expect(order!.quantity).toBe(1)
  expect(order!.amount).toEqual({ value: 12.8, currency: 'CNY' })
  // 2026-12-22 15:41:41 on the vendor's Beijing clock.
  expect(order!.createdAt).toBe('2026-12-22T07:41:41.000Z')
  expect(order!.previewImage).toBe('https://static.example.com/huaqiu/cnc/9400001-preview.png')
  expect(order!.status).toEqual({ raw: 100, label: '', normalized: 'unknown' })
  expect(order!.description).toBe('铝合金6061 · 10.06×8×1.74 mm · 喷砂 · Ra3.2 · GB/T 1804-2000 M级')
  expect(order!.details).toMatchObject({
    expressName: '京东', expressService: '京东标快', freight: 12.8, discount: 0,
    paidAmount: 0, paid: false,
  })
  expect(order!.details.estimatedShippingDate).toBe('2026-12-28T14:00:00.000Z')
  expect(order!.details.items).toEqual([
    expect.objectContaining({
      name: 'demo-part.step', material: '铝合金6061', color: null,
      lengthMm: 10.06, widthMm: 8, heightMm: 1.74, volumeCm3: 22.08, weightG: 59.62,
      surface: ['喷砂'], roughness: 'Ra3.2', tolerance: 'GB/T 1804-2000 M级', quantity: 1,
    }),
  ])
  // Without a sink the model still has a name and a kind, just no handle.
  expect(order!.artifacts).toEqual([{ name: 'demo-part.step', kind: 'CNC 模型' }])
  // The CNC site's own file route is built from the item id and name, handed to
  // the sink, and never kept in the normalised order.
  const retain = sink()
  const [linked] = (payload.result ?? []).map(record => normalizeCnc(record, retain))
  expect(retain.kept).toEqual([
    'https://www.hqcncx.cn/hqcnc/customer/download/file?fileId=example-file-9400001&fileName=demo-part.step',
  ])
  expect(linked!.artifacts).toEqual([{ name: 'demo-part.step', kind: 'CNC 模型', ref: 'ref-1' }])
  expect(JSON.stringify(linked)).not.toContain('hqcncx.cn')
})

it('survives a record that carries nothing but its identity', () => {
  const pcb = normalizePcb(pcbResponseSchema.parse({
    retCode: 0,
    result: { list: [{ id: 42 }] },
    pageInfo: { pageNum: 1, pageSize: 20, pages: 1, total: 1 },
  }).result!.list![0]!)
  expect(pcb.id).toBe('42')
  expect(pcb.title).toBe('PCB 42')
  expect(pcb.createdAt).toBeUndefined()
  expect(pcb.amount).toBeUndefined()
  expect(pcb.quantity).toBeUndefined()
  expect(pcb.previewImage).toBeUndefined()
  expect(pcb.status.normalized).toBe('unknown')
  expect(pcb.details.images).toEqual([])

  const pcba = normalizePcba({ demandId: '7' })
  expect(pcba.id).toBe('7')
  expect(pcba.title).toBe('PCBA 7')
  expect(pcba.artifacts).toBeUndefined()

  const print3d = normalizePrint3d({ orderId: '8' })
  expect(print3d.id).toBe('8')
  expect(print3d.title).toBe('3D 打印 8')
  expect(print3d.details.items).toEqual([])

  const cnc = normalizeCnc({ orderId: '10' })
  expect(cnc.id).toBe('10')
  expect(cnc.title).toBe('CNC 机加工 10')
  expect(cnc.details.items).toEqual([])
})

it('converts numeric strings and rounded money, and refuses nonsense', () => {
  expect(numberOf(' 12.345 ')).toBe(12.345)
  expect(numberOf('')).toBeUndefined()
  expect(numberOf('n/a')).toBeUndefined()
  expect(numberOf(Number.NaN)).toBeUndefined()
  expect(numberOf(null)).toBeUndefined()

  const order = normalizePcb({ id: '9', final_amount: '61.005', bcount: ' 7 ' })
  expect(order.amount).toEqual({ value: 61.01, currency: 'CNY' })
  expect(order.quantity).toBe(7)
})

it('converts only real site timestamps', () => {
  expect(siteTime('2026-05-18 10:20')).toBe('2026-05-18T02:20:00.000Z')
  expect(siteTime('2026-05-18 10:20:21')).toBe('2026-05-18T02:20:21.000Z')
  expect(siteTime('2026-13-01 10:20')).toBeUndefined()
  expect(siteTime('0')).toBeUndefined()
  expect(siteTime('')).toBeUndefined()
  expect(siteTime(null)).toBeUndefined()
})

it('maps only the status words the vendor publishes', () => {
  expect(classifyLabel('订单失效')).toBe('expired')
  expect(classifyLabel('待付款')).toBe('unpaid')
  expect(classifyLabel('生产中')).toBe('processing')
  expect(classifyLabel('已发货')).toBe('shipped')
  expect(classifyLabel('已取消')).toBe('cancelled')
  expect(classifyLabel('审核中')).toBe('pending')
  expect(classifyLabel('已完成')).toBe('completed')
  expect(classifyLabel('需要确认')).toBe('unknown')
  expect(classifyLabel(undefined)).toBe('unknown')
})

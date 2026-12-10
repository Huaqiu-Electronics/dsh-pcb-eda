/**
 * Privacy invariants of the order-capture tooling.
 *
 * `scripts/huaqiu-order-discovery.mjs` writes fixtures that are committed, so
 * its sanitisers are the only thing standing between a real account and the
 * repository. These tests feed deliberately hostile payloads through them and
 * assert that credentials, personal blocks, signed URLs and phone numbers never
 * survive — and that the final guard refuses to write a fixture when one does.
 *
 * @module
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertClean, discoverServices } from '../huaqiu-order-discovery/services.mjs'

const META = {
  capturedAt: '2026-12-10',
  endpoint: 'POST https://example.invalid/list',
  page: 'https://www.hqpcb.com/mycenter/order/pcb/list',
}

const [pcb, pcba, print3d] = discoverServices()

/** A leak the guard must catch, as small as possible. */
const forbidden = [
  [/Bearer\s/i, 'a bearer token'],
  [/[?&](token|sign|signature|secret)=/i, 'a query credential'],
  [/(?<!\d)1[3-9]\d{9}(?!\d)/, 'a mobile number'],
  [/zhang\.san|user@(?!example\.com)/i, 'an email address'],
]

function assertNoLeak(fixture, service) {
  const text = JSON.stringify(fixture)
  for (const [pattern, label] of forbidden) {
    assert.doesNotMatch(text, pattern, `${service.id} fixture leaked ${label}`)
  }
}

test('each service matches only its own list endpoint', () => {
  assert.deepEqual(discoverServices().map(service => service.id), ['pcb', 'pcba', '3d-print'])

  assert.ok(pcb.matches('https://www.hqpcb.com/Ucenter/PcbOrder/items?pageNum=2'))
  assert.ok(pcba.matches('https://pcba.huaqiu.com/pcba/app/demand/list'))
  assert.ok(print3d.matches(
    'https://www.hq3dp.cn/hq3dp/customer/hqsafe/order/query/queryPageOrder',
  ))

  // A detail route, a different list and a lookalike path must not capture.
  assert.equal(pcb.matches('https://www.hqpcb.com/Ucenter/PcbOrder/detail?id=1'), false)
  assert.equal(pcba.matches('https://pcba.huaqiu.com/pcba/app/demand/detail'), false)
  assert.equal(print3d.matches('https://www.hq3dp.cn/hq3dp/customer/hqsafe/order/query/queryPage'), false)
})

test('PCB capture keeps the order but drops the contact block and every link', () => {
  const fixture = pcb.sanitize({
    retCode: 0,
    retMsg: '操作成功',
    result: {
      list: [{
        id: '123456789',
        filename: 'customer-board-v2.zip',
        pcbfile_full: 'https://www.hqpcb.com/files/a.zip?X-Amz-Signature=deadbeef',
        big_images: ['https://cdn.hqpcb.com/a.png?sign=abc', 'https://cdn.hqpcb.com/b.jpg'],
        status_desc: '请联系 13812345678 / zhang.san@example.org 处理',
        ordertime: '2026-05-18 10:20',
        order_status: 2,
        status: '3',
        customer: { phone: '13812345678', address: '上海市某路 1 号' },
        lack: [{ reason: '13800001111' }],
        internalToken: 'Bearer abcdefghijklmnop',
      }],
      stats: { total: 1, tip: '13812345678' },
      pagination: { page: 1 },
    },
    pageInfo: { pageNum: 1, pageSize: 20, pages: 1, total: 1 },
  }, META)

  const [record] = fixture.result.list
  assert.equal(record.id, '9000001')
  assert.equal(record.filename, 'demo-board-1.zip')
  assert.equal(record.pcbfile_full, 'https://www.hqpcb.com/files/pcbfile/demo/demo-board-1.zip')
  assert.deepEqual(record.big_images, [
    'https://static.example.com/huaqiu/pcb/9000001-1.png',
    'https://static.example.com/huaqiu/pcb/9000001-2.jpg',
  ])
  assert.equal(record.customer, undefined)
  assert.equal(record.lack, undefined)
  assert.equal(record.internalToken, undefined)
  // Counts survive, a phone number typed into the same block does not.
  assert.deepEqual(fixture.result.stats, { total: 1 })
  // The vendor's own status codes and label are what the mapping is derived from.
  assert.equal(record.order_status, 2)
  assert.equal(record.status_desc, '请联系 138****0000 / user@example.com 处理')

  assert.deepEqual(fixture._provenance.omitted, [
    'result.list[].customer',
    'result.list[].internalToken',
    'result.list[].lack',
    'result.pagination',
  ])
  assertNoLeak(fixture, pcb)
})

test('PCB capture rewrites URLs hidden in an unmodelled schedule entry', () => {
  const fixture = pcb.sanitize({
    retCode: 0,
    result: {
      list: [{
        id: '1',
        status_desc: '订单失效',
        schedule: [{ status: 'done', time: '2026-05-18', url: 'https://x.invalid/y?token=1', operatorPhone: '13812345678' }],
      }],
    },
    pageInfo: { pageNum: 1, pageSize: 20, pages: 1, total: 1 },
  }, META)

  assert.deepEqual(fixture.result.list[0].schedule, [
    { status: 'done', time: '2026-05-18', url: 'https://files.example.com/huaqiu/redacted/file' },
  ])
  assert.deepEqual(fixture._provenance.omittedAsPersonal, [
    'result.list[].schedule[].operatorPhone',
  ])
  assertNoLeak(fixture, pcb)
})

test('PCBA capture empties free text and keeps the raw status codes', () => {
  const fixture = pcba.sanitize({
    result: [{
      demandId: '9100001',
      demandSn: 'BA12605182339',
      productName: '客户的传感器板',
      memo: '张工 13812345678 尽快',
      externalOrderSn: 'ER20001',
      demandStatus: 99,
      payStatus: 0,
      quoteStatus: 0,
      reviewStatus: 0,
      pcbaDataVoList: [{
        demandPcbaId: '9100002',
        buyBom: 1,
        demandFileVoList: [
          { fileName: '客户BOM.csv', fileUrl: 'https://files.invalid/b.csv?sign=abc', fileType: 1 },
          { fileName: '客户设计.zip', fileUrl: 'https://files.invalid/d.zip', fileType: 2 },
        ],
        demandBomVo: { bomSn: 'BOM1234567', qty: 5, modelSelectionFile: 'https://files.invalid/s.zip?token=2' },
        smtDetailVo: { singleOrDoubleTechnique: 1, lineOperator: '13812345678' },
      }],
      invoiceInfo: { taxNo: '91310000', title: '某公司' },
      deliveryInfo: { receiver: '张三', phone: '13812345678', address: '上海市某路 1 号' },
    }],
    errInfo: '操作失败 13812345678',
    page: { total: 1, pages: 1, counted: true, pageSize: 10, pageNum: 1 },
    retCode: 0,
    retMsg: '',
  }, META)

  const [record] = fixture.result
  assert.equal(record.demandId, '9100000')
  assert.equal(record.demandSn, 'BA00000000001')  // letter prefix and length preserved
  assert.equal(record.productName, '示例 PCBA 需求 1')
  assert.equal(record.memo, '')
  assert.equal(record.externalOrderSn, 'ER00001')
  // Six status dimensions, untouched: the viewer shows them raw.
  assert.equal(record.demandStatus, 99)
  assert.equal(record.payStatus, 0)
  assert.equal(record.quoteStatus, 0)
  assert.equal(record.invoiceInfo, undefined)
  assert.equal(record.deliveryInfo, undefined)
  assert.equal(fixture.errInfo, '(redacted)')

  const [data] = record.pcbaDataVoList
  assert.equal(data.demandPcbaId, '9100001')
  assert.deepEqual(data.demandFileVoList.map(file => file.fileName), [
    'demo-demand-1-1-bom.csv',
    'demo-demand-1-2-design.zip',
  ])
  // A known file field keeps the vendor's public host, with a demo path.
  assert.ok(data.demandFileVoList.every(file => file.fileUrl.startsWith('https://file1.huaqiu.com/web3/demo/')))
  assert.equal(data.demandBomVo.bomSn, 'BOM0000001')
  assert.equal(data.demandBomVo.modelSelectionFile, 'demo-demand-1-selection.zip')
  // An unmodelled sub-field matching the personal pattern is dropped, not kept.
  assert.equal(data.smtDetailVo.lineOperator, undefined)

  assertNoLeak(fixture, pcba)
})

test('3D-print capture replaces the order, the model and the preview link', () => {
  const fixture = print3d.sanitize({
    result: [{
      orderId: '9300001',
      hqId: '9300001',
      orderNo: 'DP1179686114152',
      orderStatus: 100,
      orderStatusShow: 100,
      orderTime: '2026-12-09 19:02:33',
      payAmount: '0',
      remark: '打电话 13812345678',
      mchTradeNo: '4200001234',
      preAuditorUid: 778,
      couponInfo: { couponId: 'abc', amount: '10.39' },
      itemList: [{
        orderItemId: '9300002',
        productName: '客户外壳.stl',
        productFileId: 'file-abc',
        productImageId: 'image-abc',
        productImageUrl: 'https://cdn.hq3dp.cn/p.png?sign=abc',
        surfaceList: ['打磨-粗磨'],
        product: {
          orderItemId: '9300002',
          materialName: 'HQ 9660',
          materialColor: '白色',
          materialId: '1301241140376248401',
          productLength: '10.06',
        },
      }],
    }],
    page: { counted: true, pageNum: 1, pageSize: 20, pages: 1, total: 1 },
    retCode: 0,
    retMsg: null,
    errInfo: null,
  }, META)

  const [record] = fixture.result
  assert.equal(record.orderId, '9300001')
  assert.equal(record.orderNo, 'DP0000000000001')
  assert.equal(record.remark, '')
  assert.equal(record.mchTradeNo, undefined)
  assert.equal(record.preAuditorUid, undefined)
  assert.equal(record.couponInfo, undefined)
  assert.equal(record.orderStatus, 100)

  const [item] = record.itemList
  assert.equal(item.productName, 'demo-model-1.stl')
  assert.equal(item.productFileId, 'example-file-9300001')
  assert.equal(item.productImageUrl, 'https://static.example.com/huaqiu/3dp/9300001-preview.png')
  assert.deepEqual(item.surfaceList, ['打磨-粗磨'])
  assert.equal(item.product.materialColorId, undefined)
  assert.equal(item.product.materialId, '0000000000000001')

  assertNoLeak(fixture, print3d)
})

test('a response without pagination is refused instead of becoming a fixture', () => {
  assert.throws(() => pcb.sanitize({ retCode: 0, result: { list: [] } }, META), /no pageInfo/)
  assert.throws(() => pcba.sanitize({ retCode: 0, result: [] }, META), /no page block/)
  assert.throws(() => print3d.sanitize({ retCode: 0, result: [] }, META), /no page block/)
})

test('the last guard refuses a fixture that still carries a credential', () => {
  assert.throws(() => assertClean({ note: 'Bearer abcdefghijklmnop' }, { id: 'pcb' }), /bearer token/)
  assert.throws(() => assertClean({ note: 'call 13812345678' }, { id: 'pcb' }), /mobile number/)
  assert.throws(() => assertClean({ url: 'https://x/y?sign=abc' }, { id: 'pcb' }), /query token/)
  assert.doesNotThrow(() => assertClean({ note: '138****0000' }, { id: 'pcb' }))
})

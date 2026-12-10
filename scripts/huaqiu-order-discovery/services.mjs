/**
 * Service descriptors for `scripts/huaqiu-order-discovery.mjs`.
 *
 * One entry per order source: where to open it, which response to keep, and how
 * to turn that response into something that is safe to commit. Development
 * tooling only — no plugin imports this file, and the production order viewer
 * has no dependency on it.
 *
 * Sanitisation policy, in order of importance:
 *
 * 1. **Allow-list, never deny-list.** A record keeps only the fields named
 *    below. Anything else — `customer`, `lack`, an invoice block, a delivery
 *    block, a coupon id, whatever the vendor adds next quarter — is dropped and
 *    its *name* is reported in `_provenance.omitted`, so a reviewer can see that
 *    something was left out without ever seeing the value.
 * 2. **Identifiers are replaced, not trimmed.** Order, demand, item and file ids
 *    become demo numbers of the same shape. A serial keeps its letter prefix and
 *    its length so the fixture still exercises the parser the same way.
 * 3. **URLs are rewritten, keeping only their shape.** A *known* file field
 *    (`pcbfile_full`, `fileUrl`) keeps the vendor's public file host and loses
 *    its account-scoped path and signature, so a committed fixture still
 *    exercises the download policy; every other URL becomes an example URL.
 * 4. **Free text is scrubbed.** Memos, remarks and status text pass through a
 *    phone/email scrub, and fields that exist only to carry a person's message
 *    (`memo`, `remark`) are emptied outright.
 * 5. **A final guard refuses to write.** {@link assertClean} re-reads the
 *    finished fixture and throws if it still contains an authorization header,
 *    a bearer token, a cookie name, a `token=`/`sign=` query parameter or a
 *    Chinese mobile number. A failing fixture is not written at all.
 *
 * Nothing here mutates the vendor account: the descriptor only names a *list*
 * page, and the capture script only reads responses the page itself requested.
 */

import { extname } from 'node:path'

/** Where example media and generic links point after sanitisation. */
const DEMO_MEDIA = 'https://static.example.com/huaqiu'
const DEMO_FILES = 'https://files.example.com/huaqiu'
/**
 * Where a *known* download field points after sanitisation.
 *
 * The host is public and is what the app's download policy keys on; the path is
 * per-account and signed, so only the shape is kept. `example.com` here would
 * silently drop the fixture out of the code path it exists to cover.
 */
const DEMO_DOWNLOADS = 'https://file1.huaqiu.com/web3/demo'

/**
 * Key names that never survive, even when they appear somewhere this module did
 * not anticipate (a nested block, a `schedule` entry, a future field).
 */
const SENSITIVE_KEY = /token|cookie|auth|session|password|secret|signature|phone|mobile|telephone|address|receiver|consignee|contact|email|idcard|tax|openid|unionid/i

/** Markers that make {@link assertClean} refuse to write a fixture. */
const LEAK_MARKERS = [
  ['authorization', /"authorization"\s*:/i],
  ['bearer token', /Bearer\s+[A-Za-z0-9._-]{8,}/i],
  ['cookie', /"cookie"\s*:/i],
  ['query token', /[?&](token|access_token|sign|signature)=/i],
  ['query secret', /[?&](secret|key|password)=/i],
  ['mobile number', /(?<!\d)1[3-9]\d{9}(?!\d)/],
]

/** A context object accumulated while one response is sanitised. */
function createContext() {
  return {
    /** Paths whose values were dropped because they are not allow-listed. */
    omitted: new Set(),
    /** Paths that were dropped for matching {@link SENSITIVE_KEY}. */
    sensitive: new Set(),
  }
}

function asObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function pathOf(url) {
  try {
    return new URL(url).pathname.toLowerCase()
  } catch {
    return ''
  }
}

function extensionOf(name, fallback) {
  if (typeof name !== 'string' || name === '') return fallback
  // A signed URL ends in `?sign=…`; the extension lives on the path, not the
  // query. And an extension is a short token, not whatever follows the last dot
  // in someone's file name — anything else is replaced wholesale.
  const path = /^https?:\/\//i.test(name) ? pathOf(name) : name
  const ext = extname(path.split('?')[0].split('#')[0])
  return /^\.[A-Za-z0-9]{1,6}$/.test(ext) ? ext.toLowerCase() : fallback
}

/**
 * A fixed-width demo counter: `00001`, `0000000000001`. Zero padded to the
 * width of the value it replaces, so a serial keeps its length and still parses
 * exactly as the real one did.
 */
function demoCounter(index, width) {
  return String(index + 1).padStart(width, '0')
}

/**
 * Replace a serial number, keeping its letter prefix and its length.
 * `BA12605182339` becomes `BA0001000000`, which parses identically.
 */
function demoSerial(value, index, fallbackPrefix) {
  const text = typeof value === 'string' ? value : ''
  const match = /^([A-Za-z]+)(\d+)$/.exec(text)
  const prefix = match?.[1] ?? fallbackPrefix
  const width = match?.[2].length ?? 12
  return `${prefix}${demoCounter(index, width)}`
}

/**
 * Replace an identifier with a demo number.
 * Strings stay strings: the upstream sends both, and the fixture should keep
 * that difference visible.
 */
function demoId(value, seed) {
  const text = String(seed)
  return typeof value === 'number' ? Number(text) : text
}

/** Scrub a free-text field of the two things that are always personal. */
function scrubText(value) {
  if (typeof value !== 'string') return value
  return value
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, 'user@example.com')
    // Masked rather than replaced: it stays visibly a phone number, and the
    // masked form no longer trips the leak guard below.
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '138****0000')
}

/**
 * Keep only allow-listed fields, remembering what was dropped.
 * @param record - the upstream object.
 * @param fields - field names that may be committed.
 * @param ctx - sanitisation context.
 * @param path - dotted path used in `_provenance.omitted`.
 */
function allowFields(record, fields, ctx, path) {
  const out = {}
  for (const [key, value] of Object.entries(asObject(record))) {
    if (!fields.includes(key)) {
      ctx.omitted.add(`${path}.${key}`)
      continue
    }
    out[key] = value
  }
  return out
}

/**
 * Replace any URL-shaped string with an example URL, keeping only its
 * extension. Signed links and paths with query strings are exactly what must
 * not survive, and a loose `schedule` entry is a plausible place to find one.
 */
function rewriteUrl(value, base) {
  if (typeof value !== 'string') return value
  const urlShaped = /^https?:\/\//i.test(value) || /^\/[^\s]*\?/.test(value)
  if (!urlShaped) return scrubText(value)
  const withoutOrigin = value.replace(/^https?:\/\/[^/]+/i, '')
  const ext = extensionOf(withoutOrigin.replace(/\?.*$/, ''), '')
  return `${base}/redacted/file${ext}`
}

/**
 * Sanitise a `schedule`-like array: unknown keys survive only when they are
 * plainly primitive and not personal. The PCB schedule is empty in every
 * capture so far, but it is the one place a phone number could hide.
 */
function allowLooseArray(entries, ctx, path) {
  return asArray(entries).map(entry => {
    if (entry === null || typeof entry !== 'object') {
      return typeof entry === 'string' ? rewriteUrl(entry, DEMO_FILES) : entry
    }
    const out = {}
    for (const [key, value] of Object.entries(entry)) {
      if (SENSITIVE_KEY.test(key)) {
        ctx.sensitive.add(`${path}[].${key}`)
        continue
      }
      out[key] = typeof value === 'string' ? rewriteUrl(value, DEMO_FILES) : value
    }
    return out
  })
}

/**
 * Keep only the numeric counters of a `stats`-like block.
 * A count is not personal; a label someone typed into the same block might be —
 * and a numeric *string* there can be a phone number, so strings are dropped.
 */
function sanitizeCounts(stats) {
  const out = {}
  for (const [key, value] of Object.entries(asObject(stats))) {
    if (typeof value === 'number' || typeof value === 'boolean') out[key] = value
  }
  return out
}

/** Build the `_provenance` header every fixture carries. */
function provenance(meta, ctx, recordCount, note) {
  const omitted = [...ctx.omitted].sort()
  const sensitive = [...ctx.sensitive].sort()
  return {
    source: 'captured',
    endpoint: meta.endpoint,
    capturedAt: meta.capturedAt,
    page: meta.page,
    records: recordCount,
    sanitization:
      'Allow-listed fields only; ids and serials replaced with demo values of the same shape; file, image and document URLs replaced with example URLs; free text scrubbed of phone numbers and email addresses; authorization and cookie material never read from the response.',
    omitted,
    ...(sensitive.length === 0 ? {} : { omittedAsPersonal: sensitive }),
    note,
  }
}

/**
 * Refuse a fixture that still looks like it carries a credential or a person.
 * @param fixture - the finished object.
 * @param service - which service produced it, for the error message.
 */
export function assertClean(fixture, service) {
  const text = JSON.stringify(fixture)
  for (const [label, pattern] of LEAK_MARKERS) {
    if (pattern.test(text)) {
      throw new Error(`${service.id}: sanitised fixture still contains a ${label}; refusing to write it`)
    }
  }
  return fixture
}

// ---------------------------------------------------------------------------
// PCB — GET https://www.hqpcb.com/Ucenter/PcbOrder/items
// ---------------------------------------------------------------------------

/**
 * Fields kept from a PCB order record.
 *
 * `customer` (the account's contact block) and `lack` (material-shortage
 * workflow) are deliberately absent: the viewer never shows them, and the first
 * is personal. `id`, `filename`, `pcbfile`, `pcbfile_full`, `thumb_image` and
 * `big_images` are kept but replaced — they prove that the normaliser drops
 * private paths without carrying one.
 */
const PCB_FIELDS = [
  'id',
  'type',
  'blayer',
  'blength',
  'bwidth',
  'bcount',
  'bheight',
  'spray',
  'pcbfile',
  'webpay',
  'amount',
  'weight',
  'deltime',
  'ordertime',
  'paytime',
  'orderstyle',
  'units',
  'status',
  'color',
  'board_type',
  'shipping_status',
  'final_amount',
  'filename',
  'order_status',
  'status_desc',
  'fee',
  'total',
  'schedule',
  'pcbfile_full',
  'thumb_image',
  'big_images',
  'wait_material_status_desc',
]

function sanitizePcbRecord(record, index, ctx) {
  const out = allowFields(record, PCB_FIELDS, ctx, 'result.list[]')
  const id = String(9_000_001 + index)
  const board = `demo-board-${String(index + 1)}`
  const archive = `${board}${extensionOf(record.filename, '.zip')}`

  if ('id' in out) out.id = demoId(record.id, 9_000_001 + index)
  if ('filename' in out) out.filename = archive
  if ('pcbfile' in out) out.pcbfile = `/files/pcbfile/demo/${archive}`
  if ('pcbfile_full' in out) out.pcbfile_full = `https://www.hqpcb.com/files/pcbfile/demo/${archive}`
  if ('thumb_image' in out) out.thumb_image = `${DEMO_MEDIA}/pcb/${id}-thumb.png`
  if ('big_images' in out) {
    out.big_images = asArray(record.big_images)
      .map((image, position) => `${DEMO_MEDIA}/pcb/${id}-${String(position + 1)}${extensionOf(image, '.png')}`)
  }
  if ('schedule' in out) out.schedule = allowLooseArray(record.schedule, ctx, 'result.list[].schedule')
  if ('status_desc' in out) out.status_desc = scrubText(record.status_desc)

  return out
}

function sanitizePcb(body, meta) {
  const ctx = createContext()
  const envelope = asObject(body)
  const result = asObject(envelope.result)
  const list = asArray(result.list).map((record, index) => sanitizePcbRecord(asObject(record), index, ctx))
  if (envelope.pageInfo === undefined || envelope.pageInfo === null) {
    throw new Error('the response carries no pageInfo, so it cannot stand in for a page')
  }

  for (const key of Object.keys(result)) {
    if (key !== 'list' && key !== 'stats') ctx.omitted.add(`result.${key}`)
  }
  for (const key of Object.keys(envelope)) {
    if (!['retCode', 'retMsg', 'result', 'pageInfo'].includes(key)) ctx.omitted.add(key)
  }

  const fixture = {
    _provenance: provenance(
      meta,
      ctx,
      list.length,
      `PCB orders as the vendor returned them. status_desc is the vendor's own label; keep docs/reports/huaqiu-orders-status-mapping.md in step with these values.`,
    ),
    retCode: envelope.retCode,
    retMsg: envelope.retMsg,
    result: {
      list,
      ...(result.stats === undefined ? {} : { stats: sanitizeCounts(result.stats) }),
    },
    pageInfo: envelope.pageInfo,
  }
  return assertClean(fixture, { id: 'pcb' })
}

// ---------------------------------------------------------------------------
// PCBA — POST https://pcba.huaqiu.com/pcba/app/demand/list
// ---------------------------------------------------------------------------

/** Fields kept from a PCBA demand record. */
const PCBA_FIELDS = [
  'referer',
  'demandEqStatus',
  'isSourceDemand',
  'memo',
  'demandSupplementStatus',
  'productName',
  'quoteStatus',
  'demandType',
  'isReturnOrder',
  'demandSampleStatus',
  'demandId',
  'demandSn',
  'payType',
  'demandMaterialsExceptionStatus',
  'demandEqCreateTime',
  'mailingType',
  'demandMaterialsNumber',
  'isProjectCust',
  'demandStatus',
  'orderPriceTotal',
  'payablePrice',
  'externalOrderSn',
  'isDevelopOrder',
  'originalOrderPriceTotal',
  'isAfterSales',
  'createTime',
  'goodsPrice',
  'qty',
  'reviewStatus',
  'payStatus',
  'pcbaDataVoList',
]

const PCBA_DATA_FIELDS = ['demandPcbaId', 'buyBom', 'demandFileVoList', 'demandBomVo', 'smtDetailVo']
const PCBA_FILE_FIELDS = ['fileName', 'fileUrl', 'fileType']
const PCBA_BOM_FIELDS = [
  'modelSelectionFile',
  'bomOrderWideDiscountPrice',
  'bomSn',
  'qty',
  'bomItemSource',
  'modelSelectionType',
  'bomPrice',
  'discountPriceVersion',
]
const PCBA_SMT_FIELDS = ['singleOrDoubleTechnique']

/** File kind → demo suffix, mirroring the vendor's `fileType` codes. */
const PCBA_FILE_SUFFIX = { 1: 'bom.csv', 2: 'design.zip', 3: 'positions.csv' }

function sanitizePcbaData(data, index, ctx, demandIndex) {
  const out = allowFields(data, PCBA_DATA_FIELDS, ctx, 'result[].pcbaDataVoList[]')
  const demand = `demo-demand-${String(demandIndex + 1)}`

  if ('demandPcbaId' in out) out.demandPcbaId = demoId(data.demandPcbaId, 9_100_001 + index)
  if ('demandFileVoList' in out) {
    out.demandFileVoList = asArray(data.demandFileVoList).map((file, position) => {
      const entry = allowFields(asObject(file), PCBA_FILE_FIELDS, ctx, 'result[].pcbaDataVoList[].demandFileVoList[]')
      const kind = Number(asObject(file).fileType)
      const name = `${demand}-${String(position + 1)}-${PCBA_FILE_SUFFIX[kind] ?? `file${String(position + 1)}.dat`}`
      if ('fileName' in entry) entry.fileName = name
      if ('fileUrl' in entry) entry.fileUrl = `${DEMO_DOWNLOADS}/${name}`
      return entry
    })
  }
  if ('demandBomVo' in out && data.demandBomVo !== null && data.demandBomVo !== undefined) {
    const bom = allowFields(asObject(data.demandBomVo), PCBA_BOM_FIELDS, ctx, 'result[].pcbaDataVoList[].demandBomVo')
    if ('bomSn' in bom) bom.bomSn = demoSerial(bom.bomSn, index, 'BOM')
    if ('modelSelectionFile' in bom) bom.modelSelectionFile = `${demand}-selection${extensionOf(bom.modelSelectionFile, '.zip')}`
    out.demandBomVo = bom
  }
  if ('smtDetailVo' in out && data.smtDetailVo !== null && data.smtDetailVo !== undefined) {
    out.smtDetailVo = allowFields(asObject(data.smtDetailVo), PCBA_SMT_FIELDS, ctx, 'result[].pcbaDataVoList[].smtDetailVo')
  }
  return out
}

function sanitizePcbaRecord(record, index, ctx) {
  const out = allowFields(record, PCBA_FIELDS, ctx, 'result[]')

  if ('demandId' in out) out.demandId = demoId(record.demandId, 9_100_000 + index)
  if ('demandSn' in out) out.demandSn = demoSerial(record.demandSn, index, 'BA')
  if ('externalOrderSn' in out && typeof record.externalOrderSn === 'string' && record.externalOrderSn !== '') {
    out.externalOrderSn = demoSerial(record.externalOrderSn, index, 'EXT')
  }
  // `productName` names the customer's own board; keep the shape, lose the name.
  if ('productName' in out) out.productName = `示例 PCBA 需求 ${String(index + 1)}`
  // `memo` is the customer's free-text note to the factory. Empty by policy.
  if ('memo' in out) out.memo = ''
  if ('pcbaDataVoList' in out) {
    out.pcbaDataVoList = asArray(record.pcbaDataVoList)
      .map((data, position) => sanitizePcbaData(asObject(data), position, ctx, index))
  }
  return out
}

function sanitizePcba(body, meta) {
  const ctx = createContext()
  const envelope = asObject(body)
  const list = asArray(envelope.result).map((record, index) => sanitizePcbaRecord(asObject(record), index, ctx))
  if (envelope.page === undefined || envelope.page === null) {
    throw new Error('the response carries no page block, so it cannot stand in for a page')
  }

  for (const key of Object.keys(envelope)) {
    if (!['result', 'errInfo', 'page', 'retCode', 'retMsg'].includes(key)) ctx.omitted.add(key)
  }

  const fixture = {
    _provenance: provenance(
      meta,
      ctx,
      list.length,
      'PCBA demands. The payload publishes six independent status codes and no display label, which is why the viewer keeps the raw code instead of inventing one. The invoice and delivery blocks are dropped entirely: both carry encoded personal data.',
    ),
    result: list,
    errInfo: typeof envelope.errInfo === 'string' && envelope.errInfo !== '' ? '(redacted)' : envelope.errInfo,
    page: envelope.page,
    retCode: envelope.retCode,
    retMsg: envelope.retMsg,
  }
  return assertClean(fixture, { id: 'pcba' })
}

// ---------------------------------------------------------------------------
// 3D printing — POST https://www.hq3dp.cn/hq3dp/customer/hqsafe/order/query/queryPageOrder
// ---------------------------------------------------------------------------

/** Fields kept from a 3D-print order record. */
const PRINT3D_FIELDS = [
  'actPayTotalAmount',
  'bizModuleType',
  'cTime',
  'cancelTime',
  'deliveryTimeCategory',
  'deliveryTimeNum',
  'deliveryTimeType',
  'discountTotal',
  'estimatedShippingDate',
  'evaluationStatus',
  'expressBizlineName',
  'expressName',
  'expressType',
  'finishTime',
  'firstPayTime',
  'freightDiscountAmt',
  'freightOnlineActualAmt',
  'freightOnlineAmt',
  'hqId',
  'itemList',
  'orderId',
  'orderNo',
  'orderStatus',
  'orderStatusShow',
  'orderTime',
  'originalPayAmount',
  'payAmount',
  'payTime',
  'payTotalAmount',
  'payUrlDuration',
  'preAuditRejectTime',
  'preAuditRemark',
  'preAuditStatus',
  'preAuditTime',
  'printDnTime',
  'processDeliveryTimeNum',
  'productCourierWeight',
  'productDiscountAmt',
  'quoteType',
  'refundTotalAmount',
  'refundStatus',
  'refundedAmount',
  'refundedQuantity',
  'remark',
  'showOrderAmount',
  'signWbTime',
  'uTime',
  'waitPayTime',
]

const PRINT3D_ITEM_FIELDS = [
  'actualAmount',
  'adjustFee',
  'cTime',
  'deliveryCategory',
  'deliveryTimeNum',
  'deliveryTimeType',
  'deliveryTimeUnit',
  'discountAmount',
  'freightDiscountAmt',
  'freightShareActualAmt',
  'freightShareAmt',
  'orderItemId',
  'processDeliveryTimeNum',
  'product',
  'productAmount',
  'productDiscountAmt',
  'productFileId',
  'productImageId',
  'productImageUrl',
  'productName',
  'productStatus',
  'productUnitPrice',
  'quantity',
  'quoteType',
  'refundStatus',
  'refundedAmount',
  'refundedQuantity',
  'surfaceList',
  'uTime',
]

const PRINT3D_PRODUCT_FIELDS = [
  'cTime',
  'materialColor',
  'materialColorId',
  'materialId',
  'materialName',
  'materialTypeCode',
  'orderItemId',
  'productHeight',
  'productLength',
  'productSurfaceArea',
  'productVolume',
  'productVolumeWeight',
  'productWeight',
  'productWidth',
  'uTime',
]

function sanitizePrint3dItem(item, index, ctx, orderIndex) {
  const out = allowFields(item, PRINT3D_ITEM_FIELDS, ctx, 'result[].itemList[]')
  const model = `demo-model-${String(orderIndex + 1)}`
  const id = String(9_300_001 + orderIndex)

  if ('orderItemId' in out) out.orderItemId = demoId(item.orderItemId, 9_300_001 + index)
  if ('productFileId' in out) out.productFileId = `example-file-${id}`
  if ('productImageId' in out) out.productImageId = `example-image-${id}`
  if ('productImageUrl' in out) out.productImageUrl = `${DEMO_MEDIA}/3dp/${id}-preview.png`
  if ('productName' in out) out.productName = `${model}${extensionOf(item.productName, '.stl')}`
  if ('surfaceList' in out) {
    out.surfaceList = asArray(item.surfaceList).map(surface => scrubText(surface))
  }
  if ('product' in out && item.product !== null && item.product !== undefined) {
    const product = allowFields(asObject(item.product), PRINT3D_PRODUCT_FIELDS, ctx, 'result[].itemList[].product')
    if ('orderItemId' in product) product.orderItemId = demoId(product.orderItemId, 9_300_001 + index)
    if ('materialId' in product) product.materialId = demoCounter(orderIndex, 16)
    if ('materialColorId' in product) product.materialColorId = demoCounter(orderIndex, 16)
    out.product = product
  }
  return out
}

function sanitizePrint3dRecord(record, index, ctx) {
  const out = allowFields(record, PRINT3D_FIELDS, ctx, 'result[]')

  if ('orderId' in out) out.orderId = demoId(record.orderId, 9_300_001 + index)
  if ('hqId' in out) out.hqId = demoId(record.hqId, 9_300_001 + index)
  if ('orderNo' in out) out.orderNo = demoSerial(record.orderNo, index, 'DP')
  if ('preAuditRemark' in out) out.preAuditRemark = scrubText(record.preAuditRemark)
  // `remark` is the customer's note. Empty by policy, like the PCBA memo.
  if ('remark' in out) out.remark = ''
  if ('itemList' in out) {
    out.itemList = asArray(record.itemList)
      .map((item, position) => sanitizePrint3dItem(asObject(item), position, ctx, index))
  }

  return out
}

function sanitizePrint3d(body, meta) {
  const ctx = createContext()
  const envelope = asObject(body)
  const list = asArray(envelope.result).map((record, index) => sanitizePrint3dRecord(asObject(record), index, ctx))
  if (envelope.page === undefined || envelope.page === null) {
    throw new Error('the response carries no page block, so it cannot stand in for a page')
  }

  for (const key of Object.keys(envelope)) {
    if (!['result', 'errInfo', 'page', 'retCode', 'retMsg'].includes(key)) ctx.omitted.add(key)
  }

  const fixture = {
    _provenance: provenance(
      meta,
      ctx,
      list.length,
      '3D-print orders. The coupon block is dropped: it carries an account-scoped coupon id. orderStatus is a vendor code with no published meaning, so the viewer shows it raw.',
    ),
    result: list,
    errInfo: envelope.errInfo,
    page: envelope.page,
    retCode: envelope.retCode,
    retMsg: envelope.retMsg,
  }
  return assertClean(fixture, { id: '3d-print' })
}

// ---------------------------------------------------------------------------
// Descriptors
// ---------------------------------------------------------------------------

/**
 * The three services, in the order the capture script visits them.
 *
 * `matches` looks at the path only: the vendor answers these paths from more
 * than one host (the PCBA and 3D lists are rendered under `www.hqpcb.com` while
 * their APIs live on their own subdomains), and the paths themselves are
 * distinctive enough not to collide.
 */
const SERVICES = [
  {
    id: 'pcb',
    directory: 'pcb',
    page: 'https://www.hqpcb.com/mycenter/order/pcb/list',
    origin: 'https://www.hqpcb.com',
    path: '/Ucenter/PcbOrder/items',
    method: 'GET',
    matches: url => pathOf(url) === '/ucenter/pcborder/items',
    sanitize: sanitizePcb,
  },
  {
    id: 'pcba',
    directory: 'pcba',
    page: 'https://www.hqpcb.com/mycenter/order/pcba/list/new',
    origin: 'https://pcba.huaqiu.com',
    path: '/pcba/app/demand/list',
    method: 'POST',
    matches: url => pathOf(url) === '/pcba/app/demand/list',
    sanitize: sanitizePcba,
  },
  {
    id: '3d-print',
    directory: 'print3d',
    page: 'https://www.hqpcb.com/mycenter/order/3dprint/list',
    origin: 'https://www.hq3dp.cn',
    path: '/hq3dp/customer/hqsafe/order/query/queryPageOrder',
    method: 'POST',
    matches: url => pathOf(url) === '/hq3dp/customer/hqsafe/order/query/querypageorder',
    sanitize: sanitizePrint3d,
  },
]

/** The service descriptors, frozen so a caller cannot mutate the policy. */
export function discoverServices() {
  return SERVICES.map(service => Object.freeze({ ...service }))
}

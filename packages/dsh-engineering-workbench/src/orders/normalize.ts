/**
 * Field normalisation for the four order providers.
 *
 * Two rules shape everything here:
 *
 *  - A missing or unreadable value stays missing. Nothing is defaulted to zero,
 *    "未知" or a made-up date, because a card that says "0.00" about an order
 *    with no published price is a lie the user cannot detect.
 *  - A status is only translated when the provider itself published something
 *    readable. The captured PCB page states 「订单失效」 in `status_desc`, so the
 *    label is shown verbatim and mapped to `expired`. PCBA, 3D printing and CNC
 *    publish bare codes that were never verified against their own UI, so those
 *    stay `unknown` and the raw code is what the card shows.
 *
 * @module
 */

import type { HuaqiuOrder, HuaqiuOrderStatus, OrderArtifact } from './contract'
import type { CncRecord, PcbRecord, PcbaRecord, Print3dRecord } from './schema'
import { cncFileUrl, print3dFileUrl } from './sites'

/**
 * Turns a vendor file URL into an opaque download handle.
 *
 * The host owns the only implementation (it is the only side allowed to hold a
 * private, expiring vendor URL); passing `undefined` — as the browser-facing
 * tests and any caller that does not want download links do — simply produces
 * artifacts without `ref`, which the page renders as plain names.
 *
 * @returns a handle, or `undefined` when the URL must not be handed out.
 */
export type RetainArtifact = (url: string, name: string) => string | undefined

/** An artifact with a handle minted for it, when a sink was supplied and allowed it. */
function artifactOf(
  retain: RetainArtifact | undefined,
  name: string | undefined,
  kind: string | undefined,
  url: string | undefined,
): OrderArtifact | undefined {
  if (name === undefined) return undefined
  const ref = url === undefined || retain === undefined ? undefined : retain(url, name)
  return { name, ...(kind === undefined ? {} : { kind }), ...(ref === undefined ? {} : { ref }) }
}

/** A finite number from a JSON number or a numeric string; anything else is absent. */
export function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (text === '') return undefined
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : undefined
}

/** A non-empty trimmed string. */
export function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text === '' ? undefined : text
}

/** Round to the fen, the precision a money column is read at. */
export function money(value: unknown): number | undefined {
  const parsed = numberOf(value)
  return parsed === undefined ? undefined : Math.round(parsed * 100) / 100
}

/** Keep only an absolute http(s) URL — never a `javascript:` or file reference. */
export function webUrl(value: unknown): string | undefined {
  const text = textOf(value)
  if (text === undefined) return undefined
  try {
    const url = new URL(text)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined
  } catch {
    return undefined
  }
}

/**
 * `2026-05-18 10:20` (China Standard Time, no DST) to ISO 8601.
 *
 * The four sites render Beijing time without an offset, and all are
 * Chinese services, so the conversion is a fixed −08:00 rather than the
 * machine's zone: a user in Berlin must still see the order time the vendor
 * shows, and cross-provider ordering has to compare equal clocks.
 */
export function siteTime(value: unknown): string | undefined {
  const text = textOf(value)
  if (text === undefined) return undefined
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/u.exec(text)
  if (match === null) return undefined
  const [, year, month, day, hour = '0', minute = '0', second = '0'] = match
  const parts = [Number(year), Number(month), Number(day), Number(hour), Number(minute), Number(second)] as const
  const [y, mo, d, h, mi, s] = parts
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return undefined
  return new Date(Date.UTC(y, mo - 1, d, h, mi, s) - 8 * 3_600_000).toISOString()
}

/**
 * Status words the PCBA/PCB pages publish, in the order they are tried.
 *
 * Evidence for each row is the vendor's own display text, so this is a reading
 * of a published label rather than a guess at a numeric code. Order matters:
 * 「已取消」 must win over 「取消查询」 and 「未付款」 over 「待付款」.
 */
const LABEL_RULES: readonly { readonly words: readonly string[]; readonly status: HuaqiuOrderStatus }[] = Object.freeze([
  { words: ['已取消', '订单取消'], status: 'cancelled' },
  { words: ['失效', '已过期', '过期'], status: 'expired' },
  { words: ['已完成', '已收货', '交易完成'], status: 'completed' },
  { words: ['已发货', '已出货', '运输中', '派送中', '已签收'], status: 'shipped' },
  { words: ['生产中', '生产', '制造中', '加工中', '制作中'], status: 'processing' },
  { words: ['待付款', '未付款', '未支付', '待支付'], status: 'unpaid' },
  { words: ['待审核', '审核中', '待确认', '待生产', '待发货', '待处理'], status: 'pending' },
])

/** Translate a provider-published label; unreadable or unknown text stays unknown. */
export function classifyLabel(label: string | undefined): HuaqiuOrderStatus {
  if (label === undefined) return 'unknown'
  for (const rule of LABEL_RULES) {
    if (rule.words.some(word => label.includes(word))) return rule.status
  }
  return 'unknown'
}

/** Join the parts that exist, so a missing parameter never leaves a dangling separator. */
function summarise(parts: readonly (string | undefined)[]): string | undefined {
  const kept = parts.filter((part): part is string => part !== undefined && part !== '')
  return kept.length === 0 ? undefined : kept.join(' · ')
}

// ---------------------------------------------------------------------------
// PCB
// ---------------------------------------------------------------------------

/**
 * A PCB order.
 *
 * `final_amount`, `total` and `fee` carry the same figure in every capture; the
 * order of preference is final → total → fee so an order whose final amount was
 * adjusted shows the adjustment, never the pre-adjustment total.
 */
export function normalizePcb(record: PcbRecord, retain?: RetainArtifact): HuaqiuOrder {
  const id = String(record.id).trim()
  const layers = numberOf(record.blayer)
  const length = numberOf(record.blength)
  const width = numberOf(record.bwidth)
  const thickness = numberOf(record.bheight)
  const quantity = numberOf(record.bcount)
  const label = textOf(record.status_desc)
  const worth = money(record.final_amount) ?? money(record.total) ?? money(record.fee)
  const payTime = textOf(record.paytime)
  const schedule = Array.isArray(record.schedule) ? record.schedule : []
  const fileName = textOf(record.filename)
  // The package the customer uploaded, plus the stencil file when the site
  // published one. Both are download links; the URL itself stays with the host.
  const artifacts = [
    artifactOf(retain, fileName, 'PCB 文件', webUrl(record.pcbfile_full)),
    artifactOf(retain, textOf(record.stenfile), '钢网文件', webUrl(record.stenfile_full)),
  ].filter((entry): entry is OrderArtifact => entry !== undefined)
  const description = summarise([
    layers === undefined ? undefined : `${String(layers)} 层`,
    length === undefined || width === undefined
      ? undefined
      : `${Number(length.toFixed(2))}×${Number(width.toFixed(2))} mm`,
    textOf(record.board_type),
    textOf(record.color),
  ])

  return {
    id,
    // The PCB site addresses an order by its id, so that id is also the number
    // the order page shows; there is no second order number in this payload.
    orderNumber: id,
    category: 'pcb',
    title: fileName ?? `PCB ${id}`,
    ...(description === undefined ? {} : { description }),
    ...(siteTime(record.ordertime) === undefined ? {} : { createdAt: siteTime(record.ordertime) as string }),
    ...(quantity === undefined ? {} : { quantity }),
    ...(worth === undefined ? {} : { amount: { value: worth, currency: 'CNY' } }),
    status: {
      raw: (record.order_status ?? record.status ?? null) as string | number | null,
      label: label ?? '',
      normalized: classifyLabel(label),
    },
    // `paytime` is the payment *timestamp*: '0' and '' are how this payload says
    // "not paid yet", a real value is the moment it was paid.
    payment: {
      rawStatus: (record.paytime ?? '') as string | number,
      ...(money(record.webpay) === undefined ? {} : { amount: money(record.webpay) as number }),
    },
    ...(webUrl(record.thumb_image) === undefined ? {} : { previewImage: webUrl(record.thumb_image) as string }),
    ...(artifacts.length === 0 ? {} : { artifacts }),
    source: { provider: 'pcb', originalId: id },
    details: {
      untitled: fileName === undefined,
      file: fileName ?? null,
      layers: layers ?? null,
      lengthMm: length ?? null,
      widthMm: width ?? null,
      thicknessMm: thickness ?? null,
      quantity: quantity ?? null,
      material: textOf(record.board_type) ?? null,
      color: textOf(record.color) ?? null,
      surfaceFinish: textOf(record.spray) ?? null,
      orderStyle: textOf(record.orderstyle) ?? null,
      deliveryTime: textOf(record.deltime) ?? null,
      weightKg: numberOf(record.weight) ?? null,
      shippingStatus: record.shipping_status ?? null,
      schedule,
      images: (record.big_images ?? []).map(webUrl).filter((url): url is string => url !== undefined),
      amounts: {
        fee: money(record.fee) ?? null,
        total: money(record.total) ?? null,
        final: money(record.final_amount) ?? null,
        paid: money(record.webpay) ?? null,
      },
      payTime: payTime ?? null,
      paid: payTime !== undefined && payTime !== '0',
      statusCode: record.status ?? null,
      statusDesc: label ?? null,
    },
  }
}

// ---------------------------------------------------------------------------
// PCBA
// ---------------------------------------------------------------------------

/** `fileType` values observed on a captured demand, by the file each carries. */
const PCBA_FILE_KINDS: Readonly<Record<string, string>> = Object.freeze({
  '1': 'BOM',
  '2': 'PCB 设计文件',
  '3': '坐标文件',
})

/**
 * A PCBA demand.
 *
 * No display label exists in this payload: the site renders 需求 / 支付 / 报价 /
 * 审核 / 工程 / 样品 separately, from six independent codes. Those dimensions
 * are kept apart in `details` instead of being collapsed into one status, and
 * the card's status is the raw demand code until the mapping is verified.
 */
export function normalizePcba(record: PcbaRecord, retain?: RetainArtifact): HuaqiuOrder {
  const id = String(record.demandId).trim()
  const orderNumber = textOf(record.demandSn)
  const quantity = numberOf(record.qty)
  const worth = money(record.payablePrice) ?? money(record.orderPriceTotal)
  const uploads = (record.pcbaDataVoList ?? []).flatMap(entry => entry.demandFileVoList ?? [])
    .map(file => ({
      name: textOf(file.fileName),
      kind: PCBA_FILE_KINDS[String(file.fileType ?? '')] ?? '其他',
      url: webUrl(file.fileUrl),
    }))
    .filter((file): file is { name: string; kind: string; url: string | undefined } => file.name !== undefined)
  // Each uploaded file becomes a download link: the BOM, the PCB package and the
  // position file the customer sent for this demand. The signed URL stays with
  // the host; the renderer only receives the handle.
  const artifacts = uploads
    .map(file => artifactOf(retain, file.name, file.kind, file.url))
    .filter((entry): entry is OrderArtifact => entry !== undefined)
  const bom = (record.pcbaDataVoList ?? [])
    .map(entry => entry.demandBomVo)
    .find(entry => entry !== null && entry !== undefined)
  const productName = textOf(record.productName)
  const description = summarise([
    quantity === undefined ? undefined : `${String(quantity)} 件`,
    uploads.length === 0 ? undefined : `${String(uploads.length)} 个文件`,
    numberOf(record.demandMaterialsNumber) === undefined
      ? undefined
      : `${String(numberOf(record.demandMaterialsNumber))} 种物料`,
  ])

  const naturalTitle = productName ?? uploads[0]?.name ?? orderNumber
  return {
    id,
    ...(orderNumber === undefined ? {} : { orderNumber }),
    category: 'pcba',
    title: naturalTitle ?? `PCBA ${id}`,
    ...(description === undefined ? {} : { description }),
    ...(siteTime(record.createTime) === undefined ? {} : { createdAt: siteTime(record.createTime) as string }),
    ...(quantity === undefined ? {} : { quantity }),
    ...(worth === undefined ? {} : { amount: { value: worth, currency: 'CNY' } }),
    status: {
      raw: (record.demandStatus ?? null) as string | number | null,
      label: '',
      normalized: 'unknown',
    },
    payment: {
      rawStatus: (record.payStatus ?? '') as string | number,
      ...(money(record.payablePrice) === undefined ? {} : { amount: money(record.payablePrice) as number }),
    },
    ...(artifacts.length === 0 ? {} : { artifacts }),
    source: { provider: 'pcba', originalId: id },
    details: {
      untitled: naturalTitle === undefined,
      productName: productName ?? null,
      demandStatus: record.demandStatus ?? null,
      payStatus: record.payStatus ?? null,
      quoteStatus: record.quoteStatus ?? null,
      reviewStatus: record.reviewStatus ?? null,
      engineeringStatus: record.demandEqStatus ?? null,
      engineeringCreatedAt: siteTime(record.demandEqCreateTime) ?? null,
      sampleStatus: record.demandSampleStatus ?? null,
      afterSales: record.isAfterSales === true || record.isAfterSales === 1,
      materials: numberOf(record.demandMaterialsNumber) ?? null,
      bom: bom === undefined ? null : {
        quantity: numberOf(bom.qty) ?? null,
        number: textOf(bom.bomSn) ?? null,
        price: money(bom.bomPrice) ?? null,
      },
      assembly: (record.pcbaDataVoList ?? [])
        .map(entry => entry.smtDetailVo)
        .filter((entry): entry is NonNullable<typeof entry> => entry !== null && entry !== undefined)
        .map(entry => ({ singleOrDouble: numberOf(entry.singleOrDoubleTechnique) ?? null })),
      // The uploaded files live in `artifacts` (name + kind + download handle);
      // their private URLs never enter this record (§12).
    },
  }
}

// ---------------------------------------------------------------------------
// 3D printing
// ---------------------------------------------------------------------------

/**
 * A 3D printing order.
 *
 * `orderStatus` and `orderStatusShow` carry the same numeric code in the
 * capture and no label exists anywhere in the payload, so the relationship the
 * vendor documents is still unverified — the order stays `unknown` and both
 * codes are preserved.
 */
export function normalizePrint3d(record: Print3dRecord, retain?: RetainArtifact): HuaqiuOrder {
  const id = String(record.orderId).trim()
  const orderNumber = textOf(record.orderNo)
  const items = (record.itemList ?? []).map(item => {
    const product = item.product ?? {}
    const name = textOf(product.productName) ?? textOf(item.productName)
    const length = numberOf(product.productLength)
    const width = numberOf(product.productWidth)
    const height = numberOf(product.productHeight)
    return {
      name: name ?? null,
      material: textOf(product.materialName) ?? null,
      color: textOf(product.materialColor) ?? null,
      lengthMm: length ?? null,
      widthMm: width ?? null,
      heightMm: height ?? null,
      volumeCm3: numberOf(product.productVolume) ?? null,
      weightG: numberOf(product.productWeight) ?? null,
      surface: (item.surfaceList ?? []).map(textOf).filter((entry): entry is string => entry !== undefined),
      quantity: numberOf(item.quantity) ?? null,
      image: webUrl(product.productImageUrl ?? item.productImageUrl) ?? null,
      amount: money(item.productAmount) ?? null,
    }
  })
  const first = items[0]
  const totalQuantity = items.reduce<number | undefined>((sum, item) => {
    if (item.quantity === null) return sum
    return (sum ?? 0) + item.quantity
  }, undefined)
  const worth = money(record.payTotalAmount) ?? money(record.showOrderAmount) ?? money(record.originalPayAmount)
  const payTime = textOf(record.payTime)
  // A model is published as an internal `productFileId` plus a name, not as a
  // URL, so the download address is built on the vendor's own file route. It is
  // handed to the registry exactly like an address that did arrive in a payload,
  // and the renderer only ever sees the handle.
  const artifacts = (record.itemList ?? [])
    .map(item => {
      const name = textOf(item.product?.productName) ?? textOf(item.productName)
      const fileId = textOf(item.productFileId)
      const url = name === undefined || fileId === undefined ? undefined : print3dFileUrl(fileId, name)
      return artifactOf(retain, name, '3D 模型', url)
    })
    .filter((entry): entry is OrderArtifact => entry !== undefined)
  const description = summarise([
    first?.material ?? undefined,
    first?.color ?? undefined,
    first === undefined || first.lengthMm === null || first.widthMm === null || first.heightMm === null
      ? undefined
      : `${Number(first.lengthMm.toFixed(2))}×${Number(first.widthMm.toFixed(2))}×${Number(first.heightMm.toFixed(2))} mm`,
    first === undefined || first.surface.length === 0 ? undefined : first.surface.join('、'),
  ])

  return {
    id,
    ...(orderNumber === undefined ? {} : { orderNumber }),
    category: '3d-print',
    title: first?.name ?? orderNumber ?? `3D 打印 ${id}`,
    ...(description === undefined ? {} : { description }),
    ...(siteTime(record.orderTime) === undefined ? {} : { createdAt: siteTime(record.orderTime) as string }),
    ...(totalQuantity === undefined ? {} : { quantity: totalQuantity }),
    ...(worth === undefined ? {} : { amount: { value: worth, currency: 'CNY' } }),
    status: {
      raw: (record.orderStatus ?? null) as string | number | null,
      label: '',
      normalized: 'unknown',
    },
    payment: {
      rawStatus: (record.payTime ?? record.payAmount ?? '') as string | number,
      ...(money(record.payAmount) === undefined ? {} : { amount: money(record.payAmount) as number }),
    },
    ...(first?.image === null || first?.image === undefined ? {} : { previewImage: first.image }),
    ...(artifacts.length === 0 ? {} : { artifacts }),
    source: { provider: '3d-print', originalId: id },
    details: {
      untitled: first?.name === undefined && orderNumber === undefined,
      items,
      orderStatusShow: record.orderStatusShow ?? null,
      preAuditStatus: record.preAuditStatus ?? null,
      estimatedShippingDate: siteTime(record.estimatedShippingDate) ?? null,
      expressName: textOf(record.expressName) ?? null,
      expressService: textOf(record.expressBizlineName) ?? null,
      finishTime: siteTime(record.finishTime) ?? null,
      payTime: payTime ?? null,
      paid: payTime !== undefined,
      freight: money(record.freightOnlineAmt) ?? null,
      discount: money(record.discountTotal) ?? null,
      payable: money(record.payTotalAmount) ?? null,
      paidAmount: money(record.payAmount) ?? null,
      cancelledAt: siteTime(record.cancelTime) ?? null,
    },
  } satisfies HuaqiuOrder
}

// ---------------------------------------------------------------------------
// CNC machining
// ---------------------------------------------------------------------------

/**
 * A CNC machining order.
 *
 * The payload mirrors the 3D printing one — order-level status codes, items
 * under `itemList`, product facts nested under each item — and adds the two
 * machining parameters the customer chose: `roughnessValue` and
 * `toleranceValue`. As with 3D printing, no readable status label is published,
 * so the order stays `unknown` and the raw code is preserved.
 */
export function normalizeCnc(record: CncRecord, retain?: RetainArtifact): HuaqiuOrder {
  const id = String(record.orderId).trim()
  const orderNumber = textOf(record.orderNo)
  const items = (record.itemList ?? []).map(item => {
    const product = item.product ?? {}
    const name = textOf(product.productName) ?? textOf(item.productName)
    const length = numberOf(product.productLength)
    const width = numberOf(product.productWidth)
    const height = numberOf(product.productHeight)
    return {
      name: name ?? null,
      material: textOf(product.materialName) ?? null,
      color: textOf(product.materialColor) ?? null,
      lengthMm: length ?? null,
      widthMm: width ?? null,
      heightMm: height ?? null,
      volumeCm3: numberOf(product.productVolume) ?? null,
      weightG: numberOf(product.productWeight) ?? null,
      roughness: textOf(product.roughnessValue) ?? null,
      tolerance: textOf(product.toleranceValue) ?? null,
      surface: (item.surfaceList ?? []).map(textOf).filter((entry): entry is string => entry !== undefined),
      quantity: numberOf(item.quantity) ?? null,
      image: webUrl(product.productImageUrl ?? item.productImageUrl) ?? null,
      amount: money(item.productAmount) ?? null,
    }
  })
  const first = items[0]
  const totalQuantity = items.reduce<number | undefined>((sum, item) => {
    if (item.quantity === null) return sum
    return (sum ?? 0) + item.quantity
  }, undefined)
  const worth = money(record.payTotalAmount) ?? money(record.showOrderAmount) ?? money(record.originalPayAmount)
  const payTime = textOf(record.payTime)
  // A CNC model is published as an internal `productFileId` plus a name, not as
  // a URL, so the download address is built on the CNC site's own file route.
  // It is handed to the registry exactly like an address that did arrive in a
  // payload, and the renderer only ever sees the handle.
  const artifacts = (record.itemList ?? [])
    .map(item => {
      const name = textOf(item.product?.productName) ?? textOf(item.productName)
      const fileId = textOf(item.productFileId)
      const url = name === undefined || fileId === undefined ? undefined : cncFileUrl(fileId, name)
      return artifactOf(retain, name, 'CNC 模型', url)
    })
    .filter((entry): entry is OrderArtifact => entry !== undefined)
  const description = summarise([
    first?.material ?? undefined,
    first?.color ?? undefined,
    first === undefined || first.lengthMm === null || first.widthMm === null || first.heightMm === null
      ? undefined
      : `${Number(first.lengthMm.toFixed(2))}×${Number(first.widthMm.toFixed(2))}×${Number(first.heightMm.toFixed(2))} mm`,
    first === undefined || first.surface.length === 0 ? undefined : first.surface.join('、'),
    first?.roughness ?? undefined,
    first?.tolerance ?? undefined,
  ])

  return {
    id,
    ...(orderNumber === undefined ? {} : { orderNumber }),
    category: 'cnc',
    title: first?.name ?? orderNumber ?? `CNC 机加工 ${id}`,
    ...(description === undefined ? {} : { description }),
    ...(siteTime(record.orderTime) === undefined ? {} : { createdAt: siteTime(record.orderTime) as string }),
    ...(totalQuantity === undefined ? {} : { quantity: totalQuantity }),
    ...(worth === undefined ? {} : { amount: { value: worth, currency: 'CNY' } }),
    status: {
      raw: (record.orderStatus ?? null) as string | number | null,
      label: '',
      normalized: 'unknown',
    },
    payment: {
      rawStatus: (record.payTime ?? record.payAmount ?? '') as string | number,
      ...(money(record.payAmount) === undefined ? {} : { amount: money(record.payAmount) as number }),
    },
    ...(first?.image === null || first?.image === undefined ? {} : { previewImage: first.image }),
    ...(artifacts.length === 0 ? {} : { artifacts }),
    source: { provider: 'cnc', originalId: id },
    details: {
      untitled: first?.name === undefined && orderNumber === undefined,
      items,
      orderStatusShow: record.orderStatusShow ?? null,
      preAuditStatus: record.preAuditStatus ?? null,
      estimatedShippingDate: siteTime(record.estimatedShippingDate) ?? null,
      expressName: textOf(record.expressName) ?? null,
      expressService: textOf(record.expressBizlineName) ?? null,
      finishTime: siteTime(record.finishTime) ?? null,
      payTime: payTime ?? null,
      paid: payTime !== undefined,
      freight: money(record.freightOnlineAmt) ?? null,
      discount: money(record.discountTotal) ?? null,
      payable: money(record.payTotalAmount) ?? null,
      paidAmount: money(record.payAmount) ?? null,
      cancelledAt: siteTime(record.cancelTime) ?? null,
    },
  } satisfies HuaqiuOrder
}

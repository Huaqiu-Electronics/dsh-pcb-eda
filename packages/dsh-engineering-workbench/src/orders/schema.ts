/**
 * Tolerant schemas for the four captured order responses.
 *
 * Every schema validates only what the list actually needs. The captured
 * payloads show numeric values carried as strings, nullable fields, empty
 * strings standing in for absent values, and optional nested arrays — so a
 * field is required only when the normalised order would be meaningless
 * without it (an identifier, and the pagination block). Everything else is
 * optional and may be null, which keeps one changed/unknown optional field from
 * rejecting an otherwise usable page.
 *
 * Unknown provider fields are dropped rather than rejected: the normaliser
 * copies the fields it needs into `details`, and a stray upstream addition is
 * none of this product's business.
 *
 * @module
 */

import { z } from 'zod'

/** A value the upstream may send as a JSON string or a JSON number. */
const scalar = z.union([z.string(), z.number()])
/** String-or-number, nullable, optional — the shape most captured fields have. */
const maybe = scalar.nullish()
/** Text, nullable, optional. */
const optionalText = z.string().nullish()
/** A boolean the upstream may encode as a number or a string. */
const maybeBoolean = z.union([z.boolean(), z.number(), z.string()]).nullish()

/** An identifier that must actually carry something. */
const identifier = z.union([z.string(), z.number()])
  .refine(value => String(value).trim() !== '', 'identifier is empty')

/**
 * Pagination metadata.
 *
 * Required on purpose: an order list whose pagination cannot be read would
 * either drop records or repeat them, so a page like that is a failed request,
 * not an empty list (§6, §7.2).
 */
export const pageInfoSchema = z.looseObject({
  pageNum: scalar,
  pageSize: scalar,
  pages: scalar,
  total: scalar,
})

export type PageInfo = z.infer<typeof pageInfoSchema>

const imageListSchema = z.array(z.string()).nullish()

// ---------------------------------------------------------------------------
// PCB — GET https://www.hqpcb.com/Ucenter/PcbOrder/items
// ---------------------------------------------------------------------------

export const pcbRecordSchema = z.looseObject({
  id: identifier,
  filename: optionalText,
  // The uploaded package and its absolute download URL. The URL is private and
  // is handed to the host only, never to the renderer (see `download.ts`).
  pcbfile: optionalText,
  pcbfile_full: optionalText,
  stenfile: optionalText,
  stenfile_full: optionalText,
  blayer: maybe,
  blength: maybe,
  bwidth: maybe,
  bheight: maybe,
  bcount: maybe,
  color: optionalText,
  board_type: optionalText,
  spray: optionalText,
  deltime: optionalText,
  orderstyle: optionalText,
  weight: maybe,
  units: maybe,
  ordertime: optionalText,
  paytime: maybe,
  status: maybe,
  order_status: maybe,
  status_desc: optionalText,
  shipping_status: maybe,
  fee: maybe,
  total: maybe,
  final_amount: maybe,
  webpay: maybe,
  thumb_image: optionalText,
  big_images: imageListSchema,
  schedule: z.array(z.unknown()).nullish(),
})

export const pcbResponseSchema = z.looseObject({
  retCode: maybe,
  retMsg: optionalText,
  result: z.looseObject({ list: z.array(pcbRecordSchema).nullish() }).nullish(),
  pageInfo: pageInfoSchema,
})

export type PcbRecord = z.infer<typeof pcbRecordSchema>
export type PcbResponse = z.infer<typeof pcbResponseSchema>

// ---------------------------------------------------------------------------
// PCBA — POST https://pcba.huaqiu.com/pcba/app/demand/list
// ---------------------------------------------------------------------------

const pcbaFileSchema = z.looseObject({
  fileName: optionalText,
  fileType: maybe,
  /** Absolute download URL, host-side only. */
  fileUrl: optionalText,
})

const pcbaBomSchema = z.looseObject({
  qty: maybe,
  bomSn: optionalText,
  bomItemSource: maybe,
  modelSelectionType: maybe,
  bomPrice: maybe,
})

const pcbaDataSchema = z.looseObject({
  demandPcbaId: maybe,
  buyBom: maybe,
  demandFileVoList: z.array(pcbaFileSchema).nullish(),
  demandBomVo: pcbaBomSchema.nullish(),
  smtDetailVo: z.looseObject({ singleOrDoubleTechnique: maybe }).nullish(),
})

export const pcbaRecordSchema = z.looseObject({
  demandId: identifier,
  demandSn: optionalText,
  productName: optionalText,
  createTime: optionalText,
  demandStatus: maybe,
  payStatus: maybe,
  quoteStatus: maybe,
  reviewStatus: maybe,
  demandEqStatus: maybe,
  demandSampleStatus: maybe,
  demandEqCreateTime: optionalText,
  orderPriceTotal: maybe,
  payablePrice: maybe,
  originalOrderPriceTotal: maybe,
  goodsPrice: maybe,
  qty: maybe,
  demandMaterialsNumber: maybe,
  demandType: maybe,
  isAfterSales: maybeBoolean,
  pcbaDataVoList: z.array(pcbaDataSchema).nullish(),
})

export const pcbaResponseSchema = z.looseObject({
  retCode: maybe,
  retMsg: optionalText,
  errInfo: optionalText,
  result: z.array(pcbaRecordSchema).nullish(),
  page: pageInfoSchema,
})

export type PcbaRecord = z.infer<typeof pcbaRecordSchema>
export type PcbaResponse = z.infer<typeof pcbaResponseSchema>

// ---------------------------------------------------------------------------
// 3D printing — POST https://www.hq3dp.cn/hq3dp/customer/hqsafe/order/query/queryPageOrder
// ---------------------------------------------------------------------------

const print3dProductSchema = z.looseObject({
  productName: optionalText,
  productImageUrl: optionalText,
  materialName: optionalText,
  materialColor: optionalText,
  materialTypeCode: optionalText,
  productLength: maybe,
  productWidth: maybe,
  productHeight: maybe,
  productVolume: maybe,
  productWeight: maybe,
  productSurfaceArea: maybe,
})

const print3dItemSchema = z.looseObject({
  orderItemId: maybe,
  quantity: maybe,
  productName: optionalText,
  productImageUrl: optionalText,
  productAmount: maybe,
  productUnitPrice: maybe,
  // An internal file id, not a URL. The site serves the model from
  // `/hq3dp/customer/download/file?fileId=…&fileName=…`, so `normalize.ts` builds
  // that address from this id and the model's name.
  productFileId: optionalText,
  surfaceList: z.array(z.string()).nullish(),
  product: print3dProductSchema.nullish(),
})

export const print3dRecordSchema = z.looseObject({
  orderId: identifier,
  orderNo: optionalText,
  orderStatus: maybe,
  orderStatusShow: maybe,
  orderTime: optionalText,
  finishTime: optionalText,
  payTime: optionalText,
  cancelTime: optionalText,
  payAmount: maybe,
  payTotalAmount: maybe,
  showOrderAmount: maybe,
  originalPayAmount: maybe,
  freightOnlineAmt: maybe,
  discountTotal: maybe,
  preAuditStatus: maybe,
  estimatedShippingDate: optionalText,
  expressName: optionalText,
  expressBizlineName: optionalText,
  itemList: z.array(print3dItemSchema).nullish(),
})

export const print3dResponseSchema = z.looseObject({
  retCode: maybe,
  retMsg: optionalText,
  errInfo: optionalText,
  result: z.array(print3dRecordSchema).nullish(),
  page: pageInfoSchema,
})

export type Print3dRecord = z.infer<typeof print3dRecordSchema>
export type Print3dResponse = z.infer<typeof print3dResponseSchema>

// ---------------------------------------------------------------------------
// CNC machining — POST https://www.hqcncx.cn/hqcnc/customer/hqsafe/order/query/queryPageOrder
// ---------------------------------------------------------------------------

const cncProductSchema = z.looseObject({
  productName: optionalText,
  productImageUrl: optionalText,
  materialName: optionalText,
  materialColor: optionalText,
  materialTypeCode: optionalText,
  productLength: maybe,
  productWidth: maybe,
  productHeight: maybe,
  productVolume: maybe,
  productWeight: maybe,
  productSurfaceArea: maybe,
  roughnessValue: optionalText,
  toleranceValue: optionalText,
})

const cncItemSchema = z.looseObject({
  orderItemId: maybe,
  quantity: maybe,
  productName: optionalText,
  productImageUrl: optionalText,
  productAmount: maybe,
  productUnitPrice: maybe,
  // An internal file id, not a URL. The site serves the model from
  // `/hqcnc/customer/download/file?fileId=…&fileName=…`, so `normalize.ts` builds
  // that address from this id and the model's name.
  productFileId: optionalText,
  surfaceList: z.array(z.string()).nullish(),
  product: cncProductSchema.nullish(),
})

export const cncRecordSchema = z.looseObject({
  orderId: identifier,
  orderNo: optionalText,
  orderStatus: maybe,
  orderStatusShow: maybe,
  orderTime: optionalText,
  finishTime: optionalText,
  payTime: optionalText,
  cancelTime: optionalText,
  payAmount: maybe,
  payTotalAmount: maybe,
  showOrderAmount: maybe,
  originalPayAmount: maybe,
  freightOnlineAmt: maybe,
  discountTotal: maybe,
  preAuditStatus: maybe,
  estimatedShippingDate: optionalText,
  expressName: optionalText,
  expressBizlineName: optionalText,
  itemList: z.array(cncItemSchema).nullish(),
})

export const cncResponseSchema = z.looseObject({
  retCode: maybe,
  retMsg: optionalText,
  errInfo: optionalText,
  result: z.array(cncRecordSchema).nullish(),
  page: pageInfoSchema,
})

export type CncRecord = z.infer<typeof cncRecordSchema>
export type CncResponse = z.infer<typeof cncResponseSchema>

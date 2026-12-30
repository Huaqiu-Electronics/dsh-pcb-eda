/**
 * 3D printing / CNC order placement — the one contract both halves share.
 *
 * Only pure data and pure functions live here: the host client and the UI share
 * the same multi-item selection, quote-init payload and live price request
 * builders.
 *
 * API reference: `docs/reports/huaqiu-3d-printing-and-cnc-openapi.md`.
 */

export const MAX_MODEL_BYTES = 64 * 1024 * 1024
export const MAX_QUANTITY = 100_000

/** The two mechanical order types this workbench places. */
export type MechOrderCategory = '3d-print' | 'cnc'

export const MECH_ORDER_CATEGORIES: readonly MechOrderCategory[] = Object.freeze(['3d-print', 'cnc'])

/** The service prefix on the Huaqiu openapi gateway, per category. */
export const MECH_ORDER_PREFIX: Readonly<Record<MechOrderCategory, string>> = Object.freeze({
  '3d-print': '/openapi/hq3dp',
  cnc: '/openapi/hqcnc',
})

/** Official quote page origins, per category. */
export const MECH_ORDER_QUOTE_ORIGIN: Readonly<Record<MechOrderCategory, string>> = Object.freeze({
  '3d-print': 'https://www.hq3dp.cn',
  cnc: 'https://www.hqcncx.cn',
})

/** The public file persistence endpoint used to give Huaqiu a fetchable model. */

/** Routes served by this workbench's host half. */
export const MECH_ORDER_ROUTE = '/api/v1/engineering-workbench/mech-order'
export const MECH_ORDER_MODEL_ROUTE = '/api/v1/engineering-workbench/mech-order/model'
export const MECH_ORDER_QUOTE_ROUTE = '/api/v1/engineering-workbench/mech-order/quote'

/** Suffix guard: what each order type accepts. */
export const MECH_ORDER_EXTENSIONS: Readonly<Record<MechOrderCategory, readonly string[]>> = Object.freeze({
  '3d-print': Object.freeze(['stl', 'step', 'stp']),
  cnc: Object.freeze(['step', 'stp']),
})

/** Final suffix of a path or name, lower-case without the dot. */
export function mechOrderExtension(fileName: string): string {
  const base = fileName.split(/[\\/]/u).pop() ?? ''
  const dot = base.lastIndexOf('.')
  return dot <= 0 ? '' : base.slice(dot + 1).toLowerCase()
}

/** Why a model cannot be ordered with one category. */
export type MechFileGate =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'cncRequiresStep' | 'unsupported'; readonly extension: string }

/** Whether one model file can be uploaded to the chosen order type. */
export function mechFileGate(category: MechOrderCategory, fileName: string): MechFileGate {
  const extension = mechOrderExtension(fileName)
  const allowed = MECH_ORDER_EXTENSIONS[category]
  if (allowed !== undefined && allowed.includes(extension)) return { ok: true }
  return {
    ok: false,
    reason: category === 'cnc' ? 'cncRequiresStep' : 'unsupported',
    extension,
  }
}

/** Geometry returned by `file/updateParseFile`, as strings preserved verbatim. */
export interface MechGeometry {
  readonly width: string
  readonly length: string
  readonly height: string
  readonly volume: string
  readonly surfaceArea: string
}

export interface MechFileInfo {
  readonly fileId: string
  readonly fileName: string
  readonly fileSize?: string
  readonly originalFileName?: string
}

export interface MechMaterialType {
  readonly materialTypeCode: string
  readonly materialTypeName: string
  readonly id?: string
  readonly sort?: number
}

export interface MechMaterialColor {
  readonly id: string
  readonly materialColor: string
}

export interface MechMaterial {
  readonly materialId: string
  readonly materialName: string
  readonly materialCode?: string
  readonly recommendFlag?: number
  readonly sort?: number
  readonly colorList: readonly MechMaterialColor[]
}

export interface MechProcessOptionNode {
  readonly id: string
  readonly optionType?: number
  readonly parentId?: string
  readonly processId?: string
  readonly propertyTypeCode?: string
  readonly propertyTypeName?: string
  readonly propertyValueCode?: string
  readonly propertyValueName?: string
  readonly children: readonly MechProcessOptionNode[]
}

export interface MechProcess {
  readonly processId: string
  readonly processName: string
  readonly processCategoryCode?: string
  readonly processCategoryName?: string
  readonly processDescription?: string
  readonly processSort?: number
  readonly tips?: string
  readonly options: readonly MechProcessOptionNode[]
}

export interface MechListOption {
  readonly id: string
  readonly value: string
  readonly defaultFlag?: number
  readonly sort?: number
}

export interface MechCncOptions {
  readonly roughnessList: readonly MechListOption[]
  readonly toleranceList: readonly MechListOption[]
  readonly threadList: readonly MechListOption[]
}

/** One selected process entry for `itemProductParamList`. */
export interface MechProcessParam {
  readonly processId: string
  readonly processPropertyId: string
  readonly value: string
}

/** One model line in a multi-file 3D printing / CNC quote. */
export interface MechQuoteItem {
  readonly fileId: string
  readonly fileName: string
  readonly quantity: number
  readonly geometry: MechGeometry
}

/** The selection that becomes one temporary quote record and one live price request. */
export interface MechQuoteSelection {
  readonly category: MechOrderCategory
  readonly items: readonly MechQuoteItem[]
  readonly materialTypeCode: string
  readonly materialId: string
  readonly materialName: string
  readonly materialColorId?: string
  readonly materialColor?: string
  readonly roughnessId?: string
  readonly toleranceId?: string
  readonly processParams: readonly MechProcessParam[]
}

/** One applied coupon in the price request. */
export interface MechPriceCoupon {
  readonly externalCouponId: string
  readonly couponCategory: number
}

/** The result the configurator renders as the estimated price. */
export interface MechPriceResult {
  readonly autoPriced: boolean
  readonly quoteType?: number
  readonly payAmount?: string
  readonly originalPayAmount?: string
  readonly discountTotal?: string
  readonly deliveryTimeNum?: number
  readonly deliveryTimeTypeName?: string
  readonly estimatedShippingDate?: string
}

/**
 * The `paramJson` object for `tempRecord/saveOrUpdate` with
 * `bizType=quoteInitData`.
 *
 * Keep the key insertion order aligned with the API report examples: IDs are
 * strings, geometry is copied from the parse response, and 3D-only (color) or
 * CNC-only (roughness/tolerance) fields are added only for their category.
 */
export function buildQuoteInitData(selection: MechQuoteSelection): {
  itemList: Array<Record<string, unknown>>
} {
  const itemProduct = (geometry: MechGeometry): Record<string, unknown> => {
    const product: Record<string, unknown> = {
      materialTypeCode: selection.materialTypeCode,
    }
    if (selection.category === '3d-print') {
      if (selection.materialColorId !== undefined && selection.materialColorId !== '') {
        product.materialColorId = selection.materialColorId
      }
      if (selection.materialColor !== undefined && selection.materialColor !== '') {
        product.materialColor = selection.materialColor
      }
    } else {
      if (selection.toleranceId !== undefined && selection.toleranceId !== '') {
        product.toleranceId = selection.toleranceId
      }
      if (selection.roughnessId !== undefined && selection.roughnessId !== '') {
        product.roughnessId = selection.roughnessId
      }
    }
    product.materialId = selection.materialId
    product.materialName = selection.materialName
    product.productWidth = geometry.width
    product.productLength = geometry.length
    product.productHeight = geometry.height
    product.productVolume = geometry.volume
    product.productSurfaceArea = geometry.surfaceArea
    product.itemProductParamList = selection.processParams.map(param => ({
      processId: param.processId,
      processPropertyId: param.processPropertyId,
      value: param.value,
    }))
    return product
  }
  return {
    itemList: selection.items.map(item => ({
      productName: item.fileName,
      quantity: item.quantity,
      productFileId: item.fileId,
      itemProduct: itemProduct(item.geometry),
    })),
  }
}

/** Customer API root on the vendor site, used for price querying with the session token. */
export function mechCustomerUrl(category: MechOrderCategory, path: string): string {
  const prefix = category === 'cnc' ? '/hqcnc/customer' : '/hq3dp/customer'
  return `${MECH_ORDER_QUOTE_ORIGIN[category]}${prefix}${path}`
}

/**
 * The website `calcPrice/getPrice` request for one or more models.
 *
 * Mirrors the browser payload: one `calcItemList` entry per model, each with its
 * own geometry and `orderItemId`; colour is 3D-only and roughness/tolerance are
 * CNC-only. Items share the material and process selection just like the
 * temporary quote record.
 */
export function buildPriceRequest(
  selection: MechQuoteSelection,
  options: { readonly orderItemBaseId?: number; readonly couponList?: readonly MechPriceCoupon[] } = {},
): Record<string, unknown> {
  const baseId = options.orderItemBaseId ?? Date.now() * 1000
  const calcProductParamList = selection.processParams.map(param => ({
    processId: param.processId,
    processPropertyId: param.processPropertyId === '0' ? null : param.processPropertyId,
    value: param.value,
  }))
  const calcItemList = selection.items.map((item, index) => {
    const calcProduct: Record<string, unknown> = selection.category === '3d-print'
      ? {
        materialId: selection.materialId,
        ...(selection.materialColorId === undefined ? {} : { materialColorId: selection.materialColorId }),
        ...(selection.materialColor === undefined ? {} : { materialColor: selection.materialColor }),
        productWidth: item.geometry.width,
        productLength: item.geometry.length,
        productHeight: item.geometry.height,
        productVolume: item.geometry.volume,
        productSurfaceArea: item.geometry.surfaceArea,
        calcProductParamList,
      }
      : {
        materialId: selection.materialId,
        ...(selection.toleranceId === undefined ? {} : { toleranceId: selection.toleranceId }),
        ...(selection.roughnessId === undefined ? {} : { roughnessId: selection.roughnessId }),
        calcProductParamList,
      }
    return {
      orderItemId: baseId + index,
      quantity: item.quantity,
      productName: item.fileName,
      productFileId: item.fileId,
      calcProduct,
    }
  })
  return {
    reqChannelCode: 'web',
    calcPriceSceneCode: 'offerPrice',
    bizModuleType: selection.category === 'cnc' ? 2 : 1,
    calcItemList,
    deliveryTimeType: '1',
    ...(options.couponList === undefined || options.couponList.length === 0 ? {} : { couponList: options.couponList }),
  }
}

/** `paramJson` is a JSON string, never a second JSON object. */
export function serializeQuoteParamJson(selection: MechQuoteSelection): string {
  return JSON.stringify(buildQuoteInitData(selection))
}

/** The vendor quote page URL, with the session token and `initDataId`. */
export function mechQuoteUrl(category: MechOrderCategory, initDataId: string, token: string): string {
  const origin = MECH_ORDER_QUOTE_ORIGIN[category]
  const params = new URLSearchParams()
  params.set('token', token)
  params.set('initDataId', initDataId)
  return `${origin}/quote?${params.toString()}`
}

/** The local same-origin handoff URL; the GET redirect route resolves it to the official quote page. */
export function mechQuoteHandoffPath(category: MechOrderCategory, initDataId: string): string {
  const params = new URLSearchParams({ category, initDataId })
  return `${MECH_ORDER_QUOTE_ROUTE}?${params.toString()}`
}

/** One material type list response, newest fields tolerated. */
export interface MechPreparedOrder {
  readonly category: MechOrderCategory
  readonly file: MechFileInfo
  readonly geometry: MechGeometry
  readonly materialTypes: readonly MechMaterialType[]
  readonly cnc?: MechCncOptions
}

/** One options query response: materials for a type, or processes for a material. */
export interface MechOptionsResult {
  readonly materials?: readonly MechMaterial[]
  readonly processes?: readonly MechProcess[]
}

/** One created temporary record: what the quote page needs. */
export interface MechSubmittedOrder {
  readonly category: MechOrderCategory
  readonly initDataId: string
  readonly quoteUrl: string
}

export interface OptionLeaf {
  readonly id: string
  readonly label: string
}

export function optionLeaves(nodes: readonly MechProcessOptionNode[]): OptionLeaf[] {
  const leaves: OptionLeaf[] = []
  const walk = (node: MechProcessOptionNode): void => {
    if (node.children.length > 0) {
      for (const child of node.children) walk(child)
      return
    }
    leaves.push({
      id: node.id,
      label: node.propertyValueName ?? node.propertyTypeName ?? node.propertyValueCode ?? node.id,
    })
  }
  for (const node of nodes) walk(node)
  return leaves
}

export function pickDefaultOption(items: readonly MechListOption[]): MechListOption | undefined {
  return items.find(item => item.defaultFlag === 1) ?? items[0]
}

export function buildProcessParams(
  processes: readonly MechProcess[],
  selected: Readonly<Record<string, string>>,
): MechProcessParam[] {
  const params: MechProcessParam[] = []
  for (const process of processes) {
    const propertyId = selected[process.processId]
    if (propertyId === undefined) continue
    params.push({
      processId: process.processId,
      processPropertyId: propertyId,
      value: '',
    })
  }
  return params
}

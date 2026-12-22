/**
 * 3D printing / CNC order placement — the one contract both halves share.
 *
 * Only pure data and pure functions live here: the browser uses them to draw the
 * live `paramJson` preview, the host uses the same builder to create the
 * temporary record, so the payload a person reviews is byte-for-byte the payload
 * that is sent.
 *
 * API reference: `docs/reports/huaqiu-3d-printing-and-cnc-openapi.md`.
 */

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
export const MECH_ORDER_UPLOAD_URL = 'https://www.eda.cn/api/file/operation/persistence/file'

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

/** The selection that becomes one temporary quote record. */
export interface MechQuoteSelection {
  readonly category: MechOrderCategory
  readonly fileId: string
  readonly fileName: string
  readonly quantity: number
  readonly geometry: MechGeometry
  readonly materialTypeCode: string
  readonly materialId: string
  readonly materialName: string
  readonly materialColorId?: string
  readonly materialColor?: string
  readonly roughnessId?: string
  readonly toleranceId?: string
  readonly processParams: readonly MechProcessParam[]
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
  itemList: [Record<string, unknown>]
} {
  const itemProduct: Record<string, unknown> = {
    materialTypeCode: selection.materialTypeCode,
  }
  if (selection.category === '3d-print') {
    if (selection.materialColorId !== undefined && selection.materialColorId !== '') {
      itemProduct.materialColorId = selection.materialColorId
    }
    if (selection.materialColor !== undefined && selection.materialColor !== '') {
      itemProduct.materialColor = selection.materialColor
    }
  } else {
    if (selection.toleranceId !== undefined && selection.toleranceId !== '') {
      itemProduct.toleranceId = selection.toleranceId
    }
    if (selection.roughnessId !== undefined && selection.roughnessId !== '') {
      itemProduct.roughnessId = selection.roughnessId
    }
  }
  itemProduct.materialId = selection.materialId
  itemProduct.materialName = selection.materialName
  itemProduct.productWidth = selection.geometry.width
  itemProduct.productLength = selection.geometry.length
  itemProduct.productHeight = selection.geometry.height
  itemProduct.productVolume = selection.geometry.volume
  itemProduct.productSurfaceArea = selection.geometry.surfaceArea
  itemProduct.itemProductParamList = selection.processParams.map(param => ({
    processId: param.processId,
    processPropertyId: param.processPropertyId,
    value: param.value,
  }))
  return {
    itemList: [{
      productName: selection.fileName,
      quantity: selection.quantity,
      productFileId: selection.fileId,
      itemProduct,
    }],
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
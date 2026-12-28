/**
 * Host-side client for Huaqiu's 3D printing (`/openapi/hq3dp`) and CNC
 * (`/openapi/hqcnc`) order-placement openapi.
 *
 * The flow, in order (see `docs/reports/huaqiu-3d-printing-and-cnc-openapi.md`):
 *   1. website `upload/file`  — upload with the signed-in website token so the
 *      official quote page can read the file; OpenAPI `upload/remoteFile`
 *      creates a file the website customer API cannot access, which makes the
 *      quote page fall back to manual review
 *   2. `file/updateParseFile` — geometry, retrying transient `100008` failures
 *   4. option queries — material types, materials, processes, CNC cfgSelect
 *   5. `tempRecord/saveOrUpdate` — create the quote initialization record
 *   6. vendor `calcPrice/getPrice` — live multi-item price (with coupon lookup)
 *
 * Every openapi response is checked for `responseCode === "0"` and every vendor
 * price response for `retCode === 0`; HTTP 200 alone is never treated as
 * success. All IDs remain strings end to end.
 */

import {
  MECH_ORDER_CATEGORIES,
  MECH_ORDER_PREFIX,
  buildPriceRequest,
  buildQuoteInitData,
  mechCustomerUrl,
  mechFileGate,
  serializeQuoteParamJson,
  type MechCncOptions,
  type MechGeometry,
  type MechListOption,
  type MechMaterial,
  type MechMaterialColor,
  type MechMaterialType,
  type MechOptionsResult,
  type MechOrderCategory,
  type MechPreparedOrder,
  type MechProcess,
  type MechProcessOptionNode,
  type MechPriceCoupon,
  type MechPriceResult,
  type MechProcessParam,
  type MechQuoteSelection,
} from './contract'

/** A failure with a stable code for the route/UI to branch on. */
export class MechOrderError extends Error {
  override readonly name = 'MechOrderError'
  readonly code: string
  readonly status: number
  /** Upstream business `responseCode`, when the failure came from one. */
  readonly responseCode?: string

  constructor(message: string, details: { code: string; status?: number; responseCode?: string }) {
    super(message)
    this.code = details.code
    this.status = details.status ?? 400
    if (details.responseCode !== undefined) this.responseCode = details.responseCode
  }
}

export interface MechOrderClientOptions {
  /** Gateway origin, default `https://www.eda.cn`. */
  readonly baseUrl?: string
  readonly fetchImpl?: typeof fetch
  /** Delay between parse retries; default 5 s. */
  readonly parseRetryDelayMs?: number
  readonly parseMaxAttempts?: number
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

const DEFAULT_BASE_URL = 'https://www.eda.cn'
const DEFAULT_PARSE_ATTEMPTS = 4
const DEFAULT_PARSE_RETRY_MS = 5_000
const MAX_MODEL_BYTES = 64 * 1024 * 1024
const MAX_QUANTITY = 100_000

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function textOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() === '' ? undefined : value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return undefined
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

interface MECH_PRICE_INTERNAL {
  readonly raw: Record<string, unknown>
  readonly price: MechPriceResult
}

function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

/** A response list, tolerating paginated `{ list | records | rows }` envelopes. */
function listOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  const record = recordOf(value)
  for (const key of ['list', 'records', 'rows', 'items'] as const) {
    if (Array.isArray(record[key])) return record[key] as unknown[]
  }
  return []
}

function errorMessageOf(record: Record<string, unknown>): string {
  return textOf(record.errorMessage)
    ?? textOf(record.error_message)
    ?? textOf(record.responseInfo)
    ?? textOf(record.message)
    ?? ''
}

function sortByOrder<T extends { readonly sort?: number }>(items: readonly T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((left, right) =>
      (left.item.sort ?? Number.MAX_SAFE_INTEGER) - (right.item.sort ?? Number.MAX_SAFE_INTEGER)
      || left.index - right.index)
    .map(entry => entry.item)
}

/** The default sleep honours cancellation, so an aborted request does not linger 5 s. */
function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function normalizeProcessNode(value: unknown): MechProcessOptionNode | undefined {
  const record = recordOf(value)
  const id = textOf(record.id)
  if (id === undefined) return undefined
  return {
    id,
    ...(numberOf(record.optionType) === undefined ? {} : { optionType: numberOf(record.optionType)! }),
    ...(textOf(record.parentId) === undefined ? {} : { parentId: textOf(record.parentId)! }),
    ...(textOf(record.processId) === undefined ? {} : { processId: textOf(record.processId)! }),
    ...(textOf(record.propertyTypeCode) === undefined ? {} : { propertyTypeCode: textOf(record.propertyTypeCode)! }),
    ...(textOf(record.propertyTypeName) === undefined ? {} : { propertyTypeName: textOf(record.propertyTypeName)! }),
    ...(textOf(record.propertyValueCode) === undefined ? {} : { propertyValueCode: textOf(record.propertyValueCode)! }),
    ...(textOf(record.propertyValueName) === undefined ? {} : { propertyValueName: textOf(record.propertyValueName)! }),
    children: arrayOf(record.children)
      .map(normalizeProcessNode)
      .filter((entry): entry is MechProcessOptionNode => entry !== undefined),
  }
}

function normalizeListOptions(value: unknown, idKey: string, valueKey: string): MechListOption[] {
  const items: MechListOption[] = []
  for (const raw of arrayOf(value)) {
    const record = recordOf(raw)
    const id = textOf(record[idKey]) ?? textOf(record.id)
    const text = textOf(record[valueKey]) ?? textOf(record.name) ?? textOf(record.value)
    if (id === undefined || text === undefined) continue
    items.push({
      id,
      value: text,
      ...(numberOf(record.defaultFlag) === undefined ? {} : { defaultFlag: numberOf(record.defaultFlag)! }),
      ...(numberOf(record.sort) === undefined ? {} : { sort: numberOf(record.sort)! }),
    })
  }
  return sortByOrder(items)
}

function validateSelection(selection: MechQuoteSelection): void {
  const invalid = (message: string): never => {
    throw new MechOrderError(message, { code: 'invalid-request', status: 400 })
  }
  if (!MECH_ORDER_CATEGORIES.includes(selection.category)) invalid(`unknown order category ${String(selection.category)}`)
  if (!Array.isArray(selection.items) || selection.items.length === 0) invalid('at least one model is required')
  const seenFiles = new Set<string>()
  for (const raw of selection.items) {
    const item = recordOf(raw)
    const fileName = item.fileName
    const fileId = item.fileId
    if (typeof fileName !== 'string' || fileName.trim() === '') invalid('fileName is required')
    if (typeof fileId !== 'string' || fileId.trim() === '') invalid('fileId is required')
    if (seenFiles.has(fileId as string)) invalid(`duplicate fileId ${String(fileId)}`)
    seenFiles.add(fileId as string)
    const gate = mechFileGate(selection.category, fileName as string)
    if (!gate.ok) invalid(`file ${fileName as string} is not accepted for ${selection.category}`)
    const quantity = item.quantity
    if (!Number.isSafeInteger(quantity) || (quantity as number) < 1 || (quantity as number) > MAX_QUANTITY) {
      invalid('quantity must be an integer between 1 and 100000')
    }
    const geometry = recordOf(item.geometry)
    for (const field of ['width', 'length', 'height', 'volume', 'surfaceArea'] as const) {
      if (typeof geometry[field] !== 'string' || (geometry[field] as string).trim() === '') {
        invalid(`geometry.${field} is required`)
      }
    }
  }
  for (const field of ['materialTypeCode', 'materialId', 'materialName'] as const) {
    if (typeof selection[field] !== 'string' || selection[field].trim() === '') invalid(`${field} is required`)
  }
  if (selection.category === 'cnc') {
    if (typeof selection.roughnessId !== 'string' || selection.roughnessId.trim() === '') invalid('roughnessId is required for CNC')
    if (typeof selection.toleranceId !== 'string' || selection.toleranceId.trim() === '') invalid('toleranceId is required for CNC')
  }
  if (!Array.isArray(selection.processParams)) invalid('processParams must be an array')
  for (const raw of selection.processParams) {
    const param = recordOf(raw)
    if (typeof param.processId !== 'string' || param.processId.trim() === '') invalid('processId is required')
    if (typeof param.processPropertyId !== 'string' || param.processPropertyId.trim() === '') invalid('processPropertyId is required')
    if (typeof param.value !== 'string') invalid('process value must be a string')
  }
}

export class MechOrderClient {
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly parseRetryDelayMs: number
  private readonly parseMaxAttempts: number
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>

  constructor(options: MechOrderClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? process.env.HUAQIU_MECH_ORDER_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/u, '')
    const fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.fetchImpl = (input, init) => fetchImpl(input, init)
    this.parseRetryDelayMs = options.parseRetryDelayMs ?? DEFAULT_PARSE_RETRY_MS
    this.parseMaxAttempts = Math.max(1, options.parseMaxAttempts ?? DEFAULT_PARSE_ATTEMPTS)
    this.sleep = options.sleep ?? defaultSleep
  }

  private async openApi(
    category: MechOrderCategory,
    path: string,
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const url = `${this.baseUrl}${MECH_ORDER_PREFIX[category]}${path}`
    let response: Response
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json;charset=UTF-8', accept: 'application/json' },
        body: JSON.stringify(body),
        ...(signal === undefined ? {} : { signal }),
      })
    } catch (error) {
      if (signal?.aborted === true) throw error
      const detail = error instanceof Error ? error.message : String(error)
      throw new MechOrderError(`Huaqiu openapi unreachable: ${detail}`, { code: 'upstream-unreachable', status: 502 })
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new MechOrderError(
        `Huaqiu openapi rejected the request (HTTP ${String(response.status)})${detail === '' ? '' : `: ${detail.slice(0, 300)}`}`,
        { code: 'upstream-http', status: 502 },
      )
    }
    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      throw new MechOrderError('Huaqiu openapi returned a non-JSON response', { code: 'invalid-response', status: 502 })
    }
    const envelope = recordOf(payload)
    const responseCode = textOf(envelope.responseCode)
    if (responseCode !== '0') {
      const message = errorMessageOf(envelope)
      throw new MechOrderError(
        `Huaqiu ${path} failed (${responseCode ?? 'missing responseCode'})${message === '' ? '' : `: ${message}`}`,
        { code: 'upstream-error', status: 502, ...(responseCode === undefined ? {} : { responseCode }) },
      )
    }
    return envelope.responseData
  }

  /** Customer-site JSON request used by the live price and coupon endpoints. */
  private async customerRequest(
    category: MechOrderCategory,
    path: string,
    token: string,
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    let response: Response
    try {
      response = await this.fetchImpl(mechCustomerUrl(category, path), {
        method: 'POST',
        headers: {
          'content-type': 'application/json;charset=UTF-8',
          accept: 'application/json',
          authorization: token,
        },
        body: JSON.stringify(body),
        ...(signal === undefined ? {} : { signal }),
      })
    } catch (error) {
      if (signal?.aborted === true) throw error
      const detail = error instanceof Error ? error.message : String(error)
      throw new MechOrderError(`Huaqiu price service unreachable: ${detail}`, { code: 'upstream-unreachable', status: 502 })
    }
    if (response.status === 401 || response.status === 403) {
      throw new MechOrderError('Huaqiu session expired while querying the price', { code: 'unauthorized', status: 401 })
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new MechOrderError(
        `Huaqiu price service rejected the request (HTTP ${String(response.status)})${detail === '' ? '' : `: ${detail.slice(0, 300)}`}`,
        { code: 'upstream-http', status: 502 },
      )
    }
    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      throw new MechOrderError('Huaqiu price service returned a non-JSON response', { code: 'invalid-response', status: 502 })
    }
    const envelope = recordOf(payload)
    const retCode = textOf(envelope.retCode)
    if (retCode !== '0') {
      const message = textOf(envelope.retMsg) ?? textOf(envelope.errorMessage) ?? textOf(envelope.message) ?? ''
      throw new MechOrderError(
        `Huaqiu ${path} failed (${retCode ?? 'missing retCode'})${message === '' ? '' : `: ${message}`}`,
        { code: 'upstream-error', status: 502, ...(retCode === undefined ? {} : { responseCode: retCode }) },
      )
    }
    return envelope.result
  }

  /**
   * Upload through the website customer API, not OpenAPI `upload/remoteFile`.
   *
   * The official quote page later calls `file/updateParse` with the website
   * session token; files created through OpenAPI belong to a different tenant
   * path and that call returns `100008 无权访问此文件！`, which makes the page
   * discard geometry and switch to manual review.
   */
  private async uploadCustomerFile(
    category: MechOrderCategory,
    token: string,
    bytes: Uint8Array,
    fileName: string,
    signal?: AbortSignal,
  ): Promise<{ fileId: string; fileName: string; fileSize?: string; originalFileName?: string }> {
    if (bytes.byteLength === 0) throw new MechOrderError('the model file is empty', { code: 'invalid-file', status: 422 })
    if (bytes.byteLength > MAX_MODEL_BYTES) {
      throw new MechOrderError('the model file exceeds 64 MiB', { code: 'file-too-large', status: 413 })
    }
    const plainName = fileName.split(/[\\/]/u).pop() ?? fileName
    const form = new FormData()
    const copy = new Uint8Array(bytes.byteLength)
    copy.set(bytes)
    form.append('file', new Blob([copy], { type: 'application/octet-stream' }), plainName)
    form.append('fileBizType', 'cust_3D_model')
    if (category === 'cnc') form.append('bizModuleType', '2')
    const path = '/upload/file'
    let response: Response
    try {
      response = await this.fetchImpl(mechCustomerUrl(category, path), {
        method: 'POST',
        headers: { accept: 'application/json', authorization: token },
        body: form,
        ...(signal === undefined ? {} : { signal }),
      })
    } catch (error) {
      if (signal?.aborted === true) throw error
      const detail = error instanceof Error ? error.message : String(error)
      throw new MechOrderError(`model upload failed: ${detail}`, { code: 'upload-unreachable', status: 502 })
    }
    if (response.status === 401 || response.status === 403) {
      throw new MechOrderError('Huaqiu session expired while uploading the model', { code: 'unauthorized', status: 401 })
    }
    if (!response.ok) {
      throw new MechOrderError(`model upload failed (HTTP ${String(response.status)})`, { code: 'upload-http', status: 502 })
    }
    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      throw new MechOrderError('model upload returned a non-JSON response', { code: 'upload-invalid', status: 502 })
    }
    const envelope = recordOf(payload)
    const retCode = textOf(envelope.retCode)
    if (retCode !== '0') {
      const message = textOf(envelope.retMsg) ?? textOf(envelope.errorMessage) ?? ''
      throw new MechOrderError(
        `Huaqiu ${path} failed (${retCode ?? 'missing retCode'})${message === '' ? '' : `: ${message}`}`,
        { code: 'upstream-error', status: 502, ...(retCode === undefined ? {} : { responseCode: retCode }) },
      )
    }
    const result = recordOf(envelope.result)
    const fileId = textOf(result.fileId)
    if (fileId === undefined) {
      throw new MechOrderError('upload/file returned no fileId', { code: 'invalid-response', status: 502 })
    }
    return {
      fileId,
      fileName: textOf(result.originalFileName) ?? textOf(result.fileName) ?? plainName,
      ...(textOf(result.fileSize) === undefined ? {} : { fileSize: textOf(result.fileSize)! }),
      ...(textOf(result.originalFileName) === undefined ? {} : { originalFileName: textOf(result.originalFileName)! }),
    }
  }

  /**
   * Upload, register, parse and load the option catalogues for one model.
   *
   * `outUserNo` is the signed-in Huaqiu user id. The returned `fileId` is reused
   * for retries and by the later temporary-record submission.
   */
  async prepare(
    category: MechOrderCategory,
    outUserNo: string,
    token: string,
    input: { readonly bytes: Uint8Array; readonly fileName: string },
    signal?: AbortSignal,
  ): Promise<MechPreparedOrder> {
    const gate = mechFileGate(category, input.fileName)
    if (!gate.ok) {
      throw new MechOrderError(
        gate.reason === 'cncRequiresStep'
          ? 'CNC machining requires a .step or .stp model'
          : `unsupported model format${gate.extension === '' ? '' : ` .${gate.extension}`}`,
        { code: 'unsupported-file', status: 422 },
      )
    }
    if (typeof outUserNo !== 'string' || outUserNo.trim() === '') {
      throw new MechOrderError('a signed-in Huaqiu account is required', { code: 'unauthorized', status: 401 })
    }
    if (typeof token !== 'string' || token.trim() === '') {
      throw new MechOrderError('a signed-in Huaqiu session is required', { code: 'unauthorized', status: 401 })
    }
    const fileName = input.fileName.split(/[\\/]/u).pop() ?? input.fileName
    const file = await this.uploadCustomerFile(category, token, input.bytes, fileName, signal)
    const fileId = file.fileId

    const parsed = recordOf(await this.parseFile(category, outUserNo, fileId, signal))
    const width = textOf(parsed.productWidth)
    const length = textOf(parsed.productLength)
    const height = textOf(parsed.productHeight)
    const volume = textOf(parsed.productVolume)
    const surfaceArea = textOf(parsed.productSurfaceArea)
    if (width === undefined || length === undefined || height === undefined || volume === undefined || surfaceArea === undefined) {
      throw new MechOrderError('file/updateParseFile returned incomplete geometry', { code: 'invalid-response', status: 502 })
    }
    const geometry: MechGeometry = { width, length, height, volume, surfaceArea }

    const [materialTypes, cnc] = await Promise.all([
      this.materialTypes(category, outUserNo, signal),
      category === 'cnc' ? this.cncOptions(outUserNo, signal) : Promise.resolve(undefined),
    ])
    return {
      category,
      file,
      geometry,
      materialTypes,
      ...(cnc === undefined ? {} : { cnc }),
    }
  }

  /** `file/updateParseFile`, with bounded retries for transient `100008`. */
  async parseFile(
    category: MechOrderCategory,
    outUserNo: string,
    fileId: string,
    signal?: AbortSignal,
  ): Promise<unknown> {
    let lastError: unknown
    for (let attempt = 1; attempt <= this.parseMaxAttempts; attempt += 1) {
      try {
        return await this.openApi(category, '/file/updateParseFile', { outUserNo, fileId }, signal)
      } catch (error) {
        lastError = error
        if (signal?.aborted === true) throw error
        const transient = error instanceof MechOrderError
          && (error.responseCode === '100008' || error.code === 'upstream-unreachable' || error.code === 'upstream-http')
        if (!transient || attempt >= this.parseMaxAttempts) break
        await this.sleep(this.parseRetryDelayMs, signal)
      }
    }
    if (lastError instanceof MechOrderError) {
      throw new MechOrderError(
        `${lastError.message} (parse failed after ${String(this.parseMaxAttempts)} attempts)`,
        { code: lastError.code, status: lastError.status, ...(lastError.responseCode === undefined ? {} : { responseCode: lastError.responseCode }) },
      )
    }
    throw lastError
  }

  async materialTypes(category: MechOrderCategory, outUserNo: string, signal?: AbortSignal): Promise<MechMaterialType[]> {
    const data = await this.openApi(category, '/cfg/materialType/queryListMaterialType', { outUserNo }, signal)
    const types: MechMaterialType[] = []
    for (const raw of listOf(data)) {
      const record = recordOf(raw)
      if (record.isEnabled !== undefined && Number(record.isEnabled) === 0) continue
      const materialTypeCode = textOf(record.materialTypeCode)
      const materialTypeName = textOf(record.materialTypeName)
      if (materialTypeCode === undefined || materialTypeName === undefined) continue
      types.push({
        materialTypeCode,
        materialTypeName,
        ...(textOf(record.id) === undefined ? {} : { id: textOf(record.id)! }),
        ...(numberOf(record.sort) === undefined ? {} : { sort: numberOf(record.sort)! }),
      })
    }
    return sortByOrder(types)
  }

  async materials(category: MechOrderCategory, outUserNo: string, materialTypeCode: string, signal?: AbortSignal): Promise<MechMaterial[]> {
    const data = await this.openApi(category, '/cfg/materialType/queryListMaterial', { outUserNo, materialTypeCode }, signal)
    const materials: MechMaterial[] = []
    for (const raw of listOf(data)) {
      const record = recordOf(raw)
      const materialId = textOf(record.materialId)
      const materialName = textOf(record.materialName)
      if (materialId === undefined || materialName === undefined) continue
      const colors: MechMaterialColor[] = []
      for (const rawColor of arrayOf(record.colorList)) {
        const color = recordOf(rawColor)
        const id = textOf(color.id) ?? textOf(color.materialColorId)
        const name = textOf(color.materialColor) ?? textOf(color.colorName)
        if (id !== undefined && name !== undefined) colors.push({ id, materialColor: name })
      }
      materials.push({
        materialId,
        materialName,
        ...(textOf(record.materialCode) === undefined ? {} : { materialCode: textOf(record.materialCode)! }),
        ...(numberOf(record.recommendFlag) === undefined ? {} : { recommendFlag: numberOf(record.recommendFlag)! }),
        ...(numberOf(record.sort) === undefined ? {} : { sort: numberOf(record.sort)! }),
        colorList: colors,
      })
    }
    return sortByOrder(materials)
  }

  async processes(category: MechOrderCategory, outUserNo: string, materialId: string, signal?: AbortSignal): Promise<MechProcess[]> {
    const data = await this.openApi(category, '/cfg/process/queryListByMaterialId', { outUserNo, materialId }, signal)
    const processes: MechProcess[] = []
    for (const raw of listOf(data)) {
      const record = recordOf(raw)
      const processId = textOf(record.processId)
      const processName = textOf(record.processName)
      if (processId === undefined || processName === undefined) continue
      processes.push({
        processId,
        processName,
        ...(textOf(record.processCategoryCode) === undefined ? {} : { processCategoryCode: textOf(record.processCategoryCode)! }),
        ...(textOf(record.processCategoryName) === undefined ? {} : { processCategoryName: textOf(record.processCategoryName)! }),
        ...(textOf(record.processDescription) === undefined ? {} : { processDescription: textOf(record.processDescription)! }),
        ...(numberOf(record.processSort) === undefined ? {} : { processSort: numberOf(record.processSort)! }),
        ...(textOf(record.tips) === undefined ? {} : { tips: textOf(record.tips)! }),
        options: arrayOf(record.options)
          .map(normalizeProcessNode)
          .filter((entry): entry is MechProcessOptionNode => entry !== undefined),
      })
    }
    return processes
      .map((process, index) => ({ process, index }))
      .sort((left, right) =>
        (left.process.processSort ?? Number.MAX_SAFE_INTEGER) - (right.process.processSort ?? Number.MAX_SAFE_INTEGER)
        || left.index - right.index)
      .map(entry => entry.process)
  }

  async cncOptions(outUserNo: string, signal?: AbortSignal): Promise<MechCncOptions> {
    const data = recordOf(await this.openApi('cnc', '/cfg/getCfgSelect', { outUserNo }, signal))
    return {
      roughnessList: normalizeListOptions(data.roughnessList, 'roughnessId', 'roughnessValue'),
      toleranceList: normalizeListOptions(data.toleranceList, 'toleranceId', 'toleranceValue'),
      threadList: normalizeListOptions(data.threadList, 'threadId', 'threadValue'),
    }
  }

  /** Selection-driven catalogue queries. */
  async options(
    category: MechOrderCategory,
    outUserNo: string,
    query: { readonly materialTypeCode?: string; readonly materialId?: string },
    signal?: AbortSignal,
  ): Promise<MechOptionsResult> {
    const result: { materials?: readonly MechMaterial[]; processes?: readonly MechProcess[] } = {}
    if (query.materialTypeCode !== undefined && query.materialTypeCode.trim() !== '') {
      result.materials = await this.materials(category, outUserNo, query.materialTypeCode, signal)
    }
    if (query.materialId !== undefined && query.materialId.trim() !== '') {
      result.processes = await this.processes(category, outUserNo, query.materialId, signal)
    }
    if (result.materials === undefined && result.processes === undefined) {
      throw new MechOrderError('materialTypeCode or materialId is required', { code: 'invalid-request', status: 400 })
    }
    return result
  }

  /**
   * Query the vendor's live multi-item price with the signed-in user's session
   * token, automatically applying the website-selected usable coupon when one
   * exists. A manual-quote (`quoteType !== 1`) response is still successful and
   * is returned with `autoPriced: false`.
   */
  async price(
    selection: MechQuoteSelection,
    token: string,
    options: { readonly signal?: AbortSignal; readonly orderItemBaseId?: number } = {},
  ): Promise<MechPriceResult> {
    if (typeof token !== 'string' || token.trim() === '') {
      throw new MechOrderError('a signed-in Huaqiu account is required', { code: 'unauthorized', status: 401 })
    }
    validateSelection(selection)
    const normalize = (raw: unknown): MECH_PRICE_INTERNAL => {
      const result = recordOf(raw)
      const quoteType = numberOf(result.quoteType)
      const payAmount = textOf(result.payAmount) ?? textOf(result.payTotalAmount)
      return {
        raw: result,
        price: {
          autoPriced: quoteType === 1 && payAmount !== undefined,
          ...(quoteType === undefined ? {} : { quoteType }),
          ...(payAmount === undefined ? {} : { payAmount }),
          ...(textOf(result.originalPayAmount) === undefined ? {} : { originalPayAmount: textOf(result.originalPayAmount)! }),
          ...(textOf(result.discountTotal) === undefined ? {} : { discountTotal: textOf(result.discountTotal)! }),
          ...(numberOf(result.deliveryTimeNum) === undefined ? {} : { deliveryTimeNum: numberOf(result.deliveryTimeNum)! }),
          ...(textOf(result.deliveryTimeTypeName) === undefined ? {} : { deliveryTimeTypeName: textOf(result.deliveryTimeTypeName)! }),
          ...(textOf(result.estimatedShippingDate) === undefined ? {} : { estimatedShippingDate: textOf(result.estimatedShippingDate)! }),
        },
      }
    }
    const first = normalize(await this.customerRequest(
      selection.category,
      '/calcPrice/getPrice',
      token,
      buildPriceRequest(selection, options.orderItemBaseId === undefined ? {} : { orderItemBaseId: options.orderItemBaseId }),
      options.signal,
    ))
    const original = first.price.originalPayAmount
    if (!first.price.autoPriced || original === undefined) return first.price
    try {
      const rawCoupons = await this.customerRequest(selection.category, '/coupon/queryAvailableList', token, {
        reqChannelCode: 'web',
        orderList: [{
          originalPayAmount: original,
          freightOnlineAmt: textOf(first.raw.freightOnlineAmt) ?? '0',
        }],
        usable: null,
      }, options.signal)
      const coupons: MechPriceCoupon[] = []
      for (const rawCoupon of listOf(rawCoupons)) {
        const coupon = recordOf(rawCoupon)
        if (coupon.usable !== true || coupon.selected !== true) continue
        const externalCouponId = textOf(coupon.externalCouponId)
        const couponCategory = numberOf(coupon.couponCategory)
        if (externalCouponId === undefined || couponCategory === undefined) continue
        coupons.push({ externalCouponId, couponCategory })
      }
      if (coupons.length === 0) return first.price
      const discounted = normalize(await this.customerRequest(
        selection.category,
        '/calcPrice/getPrice',
        token,
        buildPriceRequest(selection, {
          ...(options.orderItemBaseId === undefined ? {} : { orderItemBaseId: options.orderItemBaseId }),
          couponList: coupons,
        }),
        options.signal,
      ))
      return discounted.price
    } catch (error) {
      if (options.signal?.aborted === true) throw error
      return first.price
    }
  }

  /** Create the quote initialisation record and return its `initDataId`. */
  async submit(
    selection: MechQuoteSelection,
    outUserNo: string,
    options: { readonly outSerialNo?: string; readonly signal?: AbortSignal } = {},
  ): Promise<string> {
    if (typeof outUserNo !== 'string' || outUserNo.trim() === '') {
      throw new MechOrderError('a signed-in Huaqiu account is required', { code: 'unauthorized', status: 401 })
    }
    validateSelection(selection)
    const outSerialNo = options.outSerialNo ?? `DSH-${String(Date.now())}-${Math.random().toString(36).slice(2, 10)}`
    if (outSerialNo.length > 64) throw new MechOrderError('outSerialNo exceeds 64 characters', { code: 'invalid-request' })
    const paramJson = serializeQuoteParamJson(selection)
    // A plain JSON parse check keeps the one-string contract honest before sending.
    JSON.parse(paramJson)
    const data = await this.openApi(selection.category, '/tempRecord/saveOrUpdate', {
      outUserNo,
      bizType: 'quoteInitData',
      outSerialNo,
      paramJson,
    }, options.signal)
    const initDataId = textOf(data)
    if (initDataId === undefined) {
      throw new MechOrderError('tempRecord/saveOrUpdate returned no initDataId', { code: 'invalid-response', status: 502 })
    }
    return initDataId
  }
}

/** Exported for the host route and tests: the exact JSON string the server sees. */
export { buildQuoteInitData, serializeQuoteParamJson }
export type { MechProcessParam }
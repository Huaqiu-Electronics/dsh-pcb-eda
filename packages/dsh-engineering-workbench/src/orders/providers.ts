/**
 * The four order providers.
 *
 * Each adapter owns its own request shape, response schema, pagination
 * arithmetic and error classification — the four vendors share an
 * `Authorization` token and nothing else. Nothing in here knows about React,
 * and no message that leaves this module can carry the token.
 *
 * Endpoint provenance: `docs/research/huaqiu-order-api.md` (captured from the
 * signed-in order pages). The pagination parameters of the PCB list are the one
 * unverified piece: the captured request carried none, so page 1 with the
 * vendor's own page size is sent exactly as captured, and later pages add
 * `pageNum`/`pageSize` optimistically — a server that ignores them is detected
 * below instead of being allowed to repeat page 1 forever.
 *
 * @module
 */

import type { HuaqiuOrder, HuaqiuOrderCategory, OrderPage, ProviderState } from './contract'
import { t } from '../i18n'
import { normalizeCnc, normalizePcb, normalizePcba, normalizePrint3d, type RetainArtifact } from './normalize'
import {
  cncResponseSchema, pcbResponseSchema, pcbaResponseSchema, print3dResponseSchema,
  type PageInfo,
} from './schema'
import type { ZodType } from 'zod'

/** Origins the four list endpoints live on. */
export const ORDER_ORIGINS: Readonly<Record<HuaqiuOrderCategory, string>> = Object.freeze({
  pcb: 'https://www.hqpcb.com',
  pcba: 'https://pcba.huaqiu.com',
  '3d-print': 'https://www.hq3dp.cn',
  cnc: 'https://www.hqcncx.cn',
})

/** Paths, relative to each origin. */
export const ORDER_PATHS: Readonly<Record<HuaqiuOrderCategory, string>> = Object.freeze({
  pcb: '/Ucenter/PcbOrder/items',
  pcba: '/pcba/app/demand/list',
  '3d-print': '/hq3dp/customer/hqsafe/order/query/queryPageOrder',
  cnc: '/hqcnc/customer/hqsafe/order/query/queryPageOrder',
})

/** The page size each site uses when the user opens its list. */
export const DEFAULT_PAGE_SIZES: Readonly<Record<HuaqiuOrderCategory, number>> = Object.freeze({
  pcb: 20,
  pcba: 10,
  '3d-print': 20,
  cnc: 20,
})

/** Request timeout for one provider call. */
const TIMEOUT_MS = 20_000

/**
 * A provider call that did not produce a page.
 *
 * `state` is the classification the service reports, so the Orders page can say
 * "登录已过期" instead of "no orders" when the token was rejected.
 */
export class ProviderFailure extends Error {
  readonly state: ProviderState

  constructor(state: ProviderState, message: string) {
    super(message)
    this.name = 'ProviderFailure'
    this.state = state
  }
}

export interface OrderProviderRequest {
  readonly page: number
  readonly pageSize: number
  /** A Huaqiu access token; only ever placed in the `authorization` header. */
  readonly token: string
  /**
   * Mints download handles for the files the payload lists.
   *
   * Supplied by the service, which owns the host-side URL registry; omitted in
   * tests that only care about the normalised values.
   */
  readonly retain?: RetainArtifact
  readonly origin?: string
  /** Injectable transport; defaults to global fetch. */
  readonly request?: typeof fetch
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

export interface HuaqiuOrderProvider {
  readonly category: HuaqiuOrderCategory
  readonly defaultPageSize: number
  readonly origin: string
  readonly path: string
  listOrders(request: OrderProviderRequest): Promise<OrderPage<HuaqiuOrder>>
}

/** HTTP status → the vocabulary the UI localises. */
function stateOfStatus(status: number): ProviderState {
  if (status === 401 || status === 403) return 'unauthenticated'
  if (status === 429) return 'rate-limited'
  if (status >= 500) return 'unavailable'
  return 'invalid-response'
}

function reasonOfStatus(status: number, category: HuaqiuOrderCategory): string {
  const state = stateOfStatus(status)
  if (state === 'unauthenticated') return t('orders.theHuaqiuAccountIsNot')
  if (state === 'rate-limited') return t('orders.tooManyRequestsToThe')
  if (state === 'unavailable') return t('orders.huaqiuOrderServiceIsTemporarily', { category: category.toUpperCase(), status: String(status) })
  return t('orders.huaqiuOrderServiceReturnedHttp', { status: String(status) })
}

/** Keep a diagnostic short, single-line and free of anything secret. */
function sanitizeDetail(detail: string): string {
  return detail.replace(/\s+/gu, ' ').trim().slice(0, 160)
}

/**
 * Read one provider's JSON answer.
 *
 * The token only ever travels in the request headers of this call; the error
 * paths below never see the request object, so no failure can leak it.
 */
async function callJson(
  transport: Required<Pick<OrderProviderRequest, 'token' | 'request' | 'timeoutMs'>> & {
    readonly signal?: AbortSignal
  },
  url: string,
  init: RequestInit,
  category: HuaqiuOrderCategory,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(transport.timeoutMs)
  const signal = transport.signal === undefined ? timeout : AbortSignal.any([transport.signal, timeout])
  let response: Response
  try {
    response = await transport.request(url, { ...init, signal })
  } catch (error) {
    // A cancelled page is the caller's decision, not a provider failure.
    if (transport.signal?.aborted === true) throw error
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    throw new ProviderFailure('network', timedOut ? t('orders.theHuaqiuOrderServiceRequest') : t('orders.theHuaqiuOrderServiceCould'))
  }
  const body = await response.text().catch(() => '')
  if (!response.ok) throw new ProviderFailure(stateOfStatus(response.status), reasonOfStatus(response.status, category))
  try {
    return JSON.parse(body) as unknown
  } catch {
    throw new ProviderFailure('invalid-response', t('orders.huaqiuOrderServiceReturnedA'))
  }
}

/**
 * Reject an upstream error envelope.
 *
 * The services share `retCode` (0 = success) but not `retMsg`; the text
 * is shown to the user and is already prose, so only its length is bounded.
 */
function checkEnvelope(json: unknown, category: HuaqiuOrderCategory): void {
  if (json === null || typeof json !== 'object') {
    throw new ProviderFailure('invalid-response', t('orders.huaqiuOrderServiceReturnedAn'))
  }
  const code = (json as { retCode?: unknown }).retCode
  if (code === undefined || code === null) return
  const value = Number(code)
  if (value === 0) return
  const message = (json as { retMsg?: unknown; errInfo?: unknown }).retMsg
    ?? (json as { errInfo?: unknown }).errInfo
  const detail = typeof message === 'string' && message.trim() !== '' ? `：${sanitizeDetail(message)}` : ''
  throw new ProviderFailure('invalid-response', t('orders.huaqiuOrderServiceReturnedError', { code: String(code), detail }))
}

/** Validate one payload, reporting which field broke the shape. */
function validate<T>(schema: ZodType<T>, json: unknown, category: HuaqiuOrderCategory): T {
  const parsed = schema.safeParse(json)
  if (parsed.success) return parsed.data
  const issues = parsed.error.issues.slice(0, 3).map(issue => {
    const path = issue.path.join('.')
    return path === '' ? issue.message : `${path || '(root)'}: ${issue.message}`
  })
  throw new ProviderFailure(
    'invalid-response',
    t('orders.huaqiuOrderResponseCouldNot', { detail: sanitizeDetail(issues.join('; ')) }),
  )
}

/** What one page says about itself, after validation. */
interface PageFacts {
  readonly page: number
  readonly pageSize: number
  readonly pages: number
  readonly total: number
  readonly hasMore: boolean
}

/**
 * Read pagination metadata, refusing a page whose numbers make no sense.
 *
 * A `pages`/`pageNum` that cannot be trusted would either drop records or repeat
 * them (§7.2), so it fails the provider instead of producing a plausible list.
 * A request for page > 1 whose answer is a different page means the vendor
 * ignored the parameter — also a failure, never a silent duplicate.
 */
function readPage(info: PageInfo, requestedPage: number, category: HuaqiuOrderCategory): PageFacts {
  const page = Number(info.pageNum)
  const pageSize = Number(info.pageSize)
  const pages = Number(info.pages)
  const total = Number(info.total)
  const valid = Number.isInteger(page) && page >= 1
    && Number.isInteger(pageSize) && pageSize > 0
    && Number.isInteger(pages) && pages >= 0
    && Number.isInteger(total) && total >= 0
  if (!valid) {
    throw new ProviderFailure('invalid-response', t('orders.huaqiuOrderServiceReturnedInvalid'))
  }
  if (requestedPage > 1 && page !== requestedPage) {
    throw new ProviderFailure(
      'invalid-response',
      t('orders.huaqiuOrderServiceDidNot'),
    )
  }
  return { page, pageSize, pages, total, hasMore: page < pages }
}

// ---------------------------------------------------------------------------
// PCB
// ---------------------------------------------------------------------------

/**
 * The PCB list query.
 *
 * `pageInfo` says page 1 / size 20 while the captured request carried no query
 * at all, so that combination is reproduced verbatim. Every other page adds the
 * parameters the other two services use; if the endpoint ignores them,
 * `readPage` reports it instead of returning page 1 again.
 */
function pcbQuery(page: number, pageSize: number): string {
  if (page === 1 && pageSize === DEFAULT_PAGE_SIZES.pcb) return ''
  return `?${new URLSearchParams({ pageNum: String(page), pageSize: String(pageSize) }).toString()}`
}

function pcbHeaders(token: string): Record<string, string> {
  return {
    authorization: token,
    accept: 'application/json',
    // The site sends both of these; they keep a proxy from answering with a
    // stale order list.
    'cache-control': 'no-cache',
    pragma: 'no-cache',
  }
}

export const pcbProvider: HuaqiuOrderProvider = {
  category: 'pcb',
  defaultPageSize: DEFAULT_PAGE_SIZES.pcb,
  origin: ORDER_ORIGINS.pcb,
  path: ORDER_PATHS.pcb,

  async listOrders(request) {
    const { page, pageSize } = request
    const transport = {
      token: request.token,
      request: request.request ?? fetch,
      timeoutMs: request.timeoutMs ?? TIMEOUT_MS,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    }
    const origin = (request.origin ?? ORDER_ORIGINS.pcb).replace(/\/+$/u, '')
    const json = await callJson(
      transport,
      `${origin}${ORDER_PATHS.pcb}${pcbQuery(page, pageSize)}`,
      { method: 'GET', headers: pcbHeaders(request.token) },
      'pcb',
    )
    checkEnvelope(json, 'pcb')
    const payload = validate(pcbResponseSchema, json, 'pcb')
    const facts = readPage(payload.pageInfo, page, 'pcb')
    const items = (payload.result?.list ?? []).map(record => normalizePcb(record, request.retain))
    return { items, ...facts }
  },
}

// ---------------------------------------------------------------------------
// PCBA
// ---------------------------------------------------------------------------

/**
 * The demand-list body, exactly as the site posts it.
 *
 * Every filter is present with the site's own "no filter" value (`-1`, `0`, an
 * empty string): the endpoint validates the whole object.
 */
function pcbaBody(page: number, pageSize: number): Record<string, unknown> {
  return {
    orderSn: '',
    productName: '',
    fileName: '',
    demandStatus: '-1',
    queryTime: 0,
    demandEqStatus: 0,
    demandSampleStatus: 0,
    isDevelopOrder: '',
    quoteStatus: -1,
    pageSize,
    pageNum: page,
  }
}

export const pcbaProvider: HuaqiuOrderProvider = {
  category: 'pcba',
  defaultPageSize: DEFAULT_PAGE_SIZES.pcba,
  origin: ORDER_ORIGINS.pcba,
  path: ORDER_PATHS.pcba,

  async listOrders(request) {
    const { page, pageSize } = request
    const transport = {
      token: request.token,
      request: request.request ?? fetch,
      timeoutMs: request.timeoutMs ?? TIMEOUT_MS,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    }
    const origin = (request.origin ?? ORDER_ORIGINS.pcba).replace(/\/+$/u, '')
    const json = await callJson(
      transport,
      `${origin}${ORDER_PATHS.pcba}`,
      {
        method: 'POST',
        headers: {
          authorization: request.token,
          // The endpoint is typed: it rejects a body without the charset.
          'content-type': 'application/json;charset=UTF-8',
          accept: 'application/json',
          'cache-control': 'no-cache',
        },
        body: JSON.stringify(pcbaBody(page, pageSize)),
      },
      'pcba',
    )
    checkEnvelope(json, 'pcba')
    const payload = validate(pcbaResponseSchema, json, 'pcba')
    const facts = readPage(payload.page, page, 'pcba')
    const items = (payload.result ?? []).map(record => normalizePcba(record, request.retain))
    return { items, ...facts }
  },
}

// ---------------------------------------------------------------------------
// 3D printing
// ---------------------------------------------------------------------------

/** The page-order body, as the 3D printing and CNC sites post it. */
function pageOrderBody(page: number, pageSize: number): Record<string, unknown> {
  return {
    pageNum: page,
    pageSize,
    counted: true,
    reqChannelCode: 'web',
    dateType: 'orderTime',
    keyword: '',
    orderDateRange: null,
  }
}

export const print3dProvider: HuaqiuOrderProvider = {
  category: '3d-print',
  defaultPageSize: DEFAULT_PAGE_SIZES['3d-print'],
  origin: ORDER_ORIGINS['3d-print'],
  path: ORDER_PATHS['3d-print'],

  async listOrders(request) {
    const { page, pageSize } = request
    const transport = {
      token: request.token,
      request: request.request ?? fetch,
      timeoutMs: request.timeoutMs ?? TIMEOUT_MS,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    }
    const origin = (request.origin ?? ORDER_ORIGINS['3d-print']).replace(/\/+$/u, '')
    const json = await callJson(
      transport,
      `${origin}${ORDER_PATHS['3d-print']}`,
      {
        method: 'POST',
        headers: {
          authorization: request.token,
          'content-type': 'application/json',
          accept: 'application/json',
          'cache-control': 'no-cache',
          pragma: 'no-cache',
        },
        body: JSON.stringify(pageOrderBody(page, pageSize)),
      },
      '3d-print',
    )
    checkEnvelope(json, '3d-print')
    const payload = validate(print3dResponseSchema, json, '3d-print')
    const facts = readPage(payload.page, page, '3d-print')
    const items = (payload.result ?? []).map(record => normalizePrint3d(record, request.retain))
    return { items, ...facts }
  },
}

// ---------------------------------------------------------------------------
// CNC machining
// ---------------------------------------------------------------------------

export const cncProvider: HuaqiuOrderProvider = {
  category: 'cnc',
  defaultPageSize: DEFAULT_PAGE_SIZES.cnc,
  origin: ORDER_ORIGINS.cnc,
  path: ORDER_PATHS.cnc,

  async listOrders(request) {
    const { page, pageSize } = request
    const transport = {
      token: request.token,
      request: request.request ?? fetch,
      timeoutMs: request.timeoutMs ?? TIMEOUT_MS,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    }
    const origin = (request.origin ?? ORDER_ORIGINS.cnc).replace(/\/+$/u, '')
    const json = await callJson(
      transport,
      `${origin}${ORDER_PATHS.cnc}`,
      {
        method: 'POST',
        headers: {
          authorization: request.token,
          'content-type': 'application/json;charset=UTF-8',
          accept: 'application/json',
          'cache-control': 'no-cache',
          pragma: 'no-cache',
        },
        body: JSON.stringify(pageOrderBody(page, pageSize)),
      },
      'cnc',
    )
    checkEnvelope(json, 'cnc')
    const payload = validate(cncResponseSchema, json, 'cnc')
    const facts = readPage(payload.page, page, 'cnc')
    const items = (payload.result ?? []).map(record => normalizeCnc(record, request.retain))
    return { items, ...facts }
  },
}

/** Every provider, in the order the Orders page shows the categories. */
export const ORDER_PROVIDERS: readonly HuaqiuOrderProvider[] = Object.freeze([
  pcbProvider, pcbaProvider, print3dProvider, cncProvider,
])

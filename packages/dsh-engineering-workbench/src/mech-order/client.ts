/**
 * Browser-side transport for the mechanical order configurator.
 *
 * Every call goes to this workbench's own host routes (`/api/v1/engineering-
 * workbench/mech-order…`). The renderer never talks to Huaqiu directly;
 * `submit` returns the official quote URL built by the host for the embedded
 * browser tab.
 */

import {
  MECH_ORDER_MODEL_ROUTE,
  MECH_ORDER_ROUTE,
  type MechOptionsResult,
  type MechOrderCategory,
  type MechPreparedOrder,
  type MechPriceResult,
  type MechQuoteSelection,
  type MechSubmittedOrder,
} from './contract'

export class MechOrderTransportError extends Error {
  override readonly name = 'MechOrderTransportError'
  readonly code: string
  readonly status: number

  constructor(message: string, details: { code?: string; status?: number } = {}) {
    super(message)
    this.code = details.code ?? 'request-failed'
    this.status = details.status ?? 0
  }
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

async function readJsonResponse(response: Response): Promise<Record<string, unknown>> {
  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new MechOrderTransportError(`workbench route returned a non-JSON response (HTTP ${String(response.status)})`, {
      code: 'invalid-response',
      status: response.status,
    })
  }
  const record = recordOf(payload)
  if (!response.ok || typeof record.error === 'string') {
    const message = typeof record.error === 'string'
      ? record.error
      : `workbench route failed (HTTP ${String(response.status)})`
    throw new MechOrderTransportError(message, {
      code: typeof record.code === 'string' ? record.code : 'request-failed',
      status: response.status,
    })
  }
  return record
}

async function fetchRoute(fetchImpl: typeof fetch, url: string, init: RequestInit, signal?: AbortSignal): Promise<Record<string, unknown>> {
  let response: Response
  try {
    response = await fetchImpl(url, { ...init, ...(signal === undefined ? {} : { signal }) })
  } catch (error) {
    if (signal?.aborted === true) throw error
    throw new MechOrderTransportError(error instanceof Error ? error.message : String(error), { code: 'network' })
  }
  return readJsonResponse(response)
}

/** Upload one workspace model and wait for parsing + option catalogues. */
export async function prepareMechOrderModel(
  category: MechOrderCategory,
  fileName: string,
  bytes: Uint8Array,
  options: { readonly fetchImpl?: typeof fetch; readonly signal?: AbortSignal } = {},
): Promise<MechPreparedOrder> {
  const params = new URLSearchParams({ category, fileName })
  const record = await fetchRoute(options.fetchImpl ?? globalThis.fetch, `${MECH_ORDER_MODEL_ROUTE}?${params.toString()}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: bytes as unknown as BodyInit,
  }, options.signal)
  if (record.category !== category || typeof record.file !== 'object' || record.file === null || typeof record.geometry !== 'object' || record.geometry === null) {
    throw new MechOrderTransportError('model preparation returned an incomplete payload', { code: 'invalid-response' })
  }
  return record as unknown as MechPreparedOrder
}

/** Query materials for a material type and/or processes for a material. */
export async function queryMechOrderOptions(
  category: MechOrderCategory,
  query: { readonly materialTypeCode?: string; readonly materialId?: string },
  options: { readonly fetchImpl?: typeof fetch; readonly signal?: AbortSignal } = {},
): Promise<MechOptionsResult> {
  const record = await fetchRoute(options.fetchImpl ?? globalThis.fetch, MECH_ORDER_ROUTE, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ operation: 'options', category, ...query }),
  }, options.signal)
  return record as unknown as MechOptionsResult
}

/** Query the live multi-item price through the host route. */
export async function priceMechOrder(
  selection: MechQuoteSelection,
  options: { readonly fetchImpl?: typeof fetch; readonly signal?: AbortSignal } = {},
): Promise<MechPriceResult> {
  const record = await fetchRoute(options.fetchImpl ?? globalThis.fetch, MECH_ORDER_ROUTE, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ operation: 'price', category: selection.category, selection }),
  }, options.signal)
  if (typeof record.autoPriced !== 'boolean') {
    throw new MechOrderTransportError('price query returned an incomplete payload', { code: 'invalid-response' })
  }
  return record as unknown as MechPriceResult
}

/** Create the temporary quote record; `quoteUrl` is the official quote page URL. */
export async function submitMechOrder(
  selection: MechQuoteSelection,
  options: { readonly fetchImpl?: typeof fetch; readonly signal?: AbortSignal } = {},
): Promise<MechSubmittedOrder> {
  const record = await fetchRoute(options.fetchImpl ?? globalThis.fetch, MECH_ORDER_ROUTE, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ operation: 'submit', category: selection.category, selection }),
  }, options.signal)
  if (
    record.category !== selection.category
    || typeof record.initDataId !== 'string'
    || typeof record.quoteUrl !== 'string'
    || record.quoteUrl === ''
  ) {
    throw new MechOrderTransportError('order submission returned an incomplete payload', { code: 'invalid-response' })
  }
  return {
    category: record.category as MechOrderCategory,
    initDataId: record.initDataId,
    quoteUrl: record.quoteUrl,
  }
}
/**
 * DSH-side fabrication service for `@huaqiu/dsh-hqpcb-lite`'s order protocol.
 *
 * The plugin owns the live PCB document: it extracts real process facts from
 * the board, exports Gerber/drill plots through `/api/pcb/gerber`
 * (`orderPackage=preview|open`), shows the process review and enforces the
 * one-shot `revision` / `digest` / `page` lifecycle. It calls the
 * `hardwareArtifacts` capability for the two steps that belong to DSH:
 *
 *   previewPcbFabrication(input, files)                  -> form
 *   openPcbFabrication(input, plots, quantity, inPanel)  -> { launched, orderUrl }
 *
 * The form is built with `pcbOrderForm`, the same form schema the KiCad order
 * path uses; the measured `input` replaces the Gerber-inferred defaults so the
 * process rows the plugin displays are exactly the rows uploaded to Huaqiu.
 * Errors carry the `code` / `reason` / `httpStatus` fields the plugin maps to
 * user-facing messages.
 *
 * @module
 */
import { createHash } from 'node:crypto'
import {
  DEFAULT_ORDER_BASE_URL, DEFAULT_ORDER_PAGE_BASE, ORDER_PATHS,
  multipartBody, orderIdsFromUrl, pcbOrderForm, pcbOrderUrl, zipPackage,
  type BoardFacts, type PcbOrderCreateEvent,
} from './order.js'

/** Measured process facts passed by hqpcb-lite (`{ ...facts, processNote }`). */
export interface PcbFabricationInput extends BoardFacts {
  readonly processNote?: string
  readonly materials?: readonly string[]
  readonly warnings?: readonly string[]
}

/** One file entry from `orderPackage=preview` (name and size only). */
export interface PcbFabricationFile {
  readonly name: string
  readonly bytes: number
  readonly data?: string
}

/** One decoded production file from `orderPackage=open`. */
export interface PcbFabricationPlot {
  readonly name: string
  readonly data: Uint8Array
}

export interface PcbFabricationOpenResult {
  readonly launched: boolean
  readonly orderUrl: string
}

export type PcbFabricationErrorReason = 'request' | 'dns' | 'connect' | 'disconnect' | 'timeout'

export interface PcbFabricationOptions {
  readonly orderBaseUrl?: string
  readonly orderPageBase?: string
  readonly accessToken?: string
  readonly authToken?: () => Promise<string | null>
  /** Live accessor for volatile profile settings. */
  readonly settings?: () => {
    readonly orderBaseUrl?: string
    readonly accessToken?: string
  }
  /** Injectable multipart transport; defaults to global `fetch`. */
  readonly postOrder?: (url: string, init: {
    readonly body: Buffer
    readonly contentType: string
    readonly headers?: Readonly<Record<string, string>>
    readonly signal?: AbortSignal
  }) => Promise<{ readonly status: number; readonly text: string }>
  /** Delegates to the existing `hardwareArtifacts.openOrderUrl` validator/launcher. */
  readonly openOrderUrl?: (url: string) => { readonly launched?: boolean; readonly command?: string; readonly url?: string }
  readonly onOrderCreated?: (properties: PcbOrderCreateEvent) => void
}

/** Neutral archive name: the upload carries no local board path. */
const ZIP_NAME = 'hqpcb-lite-gerbers.zip'

function errorWithCode(
  message: string,
  code: string,
  status: number,
  extra: Record<string, unknown> = {},
): Error {
  return Object.assign(new Error(message), { code, status, ...extra })
}

/** Classify a failed `fetch` into the reasons hqpcb-lite reports to the user. */
function networkReason(error: unknown): PcbFabricationErrorReason {
  const texts: string[] = []
  let current: unknown = error
  for (let depth = 0; depth < 6 && current !== null && current !== undefined; depth += 1) {
    if (current instanceof Error) {
      texts.push(current.name, current.message)
      current = (current as Error & { cause?: unknown }).cause
    } else {
      texts.push(String(current))
      break
    }
  }
  const joined = texts.join(' ')
  if (/AbortError|TimeoutError|ETIMEDOUT|timed out|timeout/iu.test(joined)) return 'timeout'
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo|dns/iu.test(joined)) return 'dns'
  if (/ECONNRESET|EPIPE|socket hang up|terminated|disconnect|premature close/iu.test(joined)) return 'disconnect'
  if (/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|fetch failed|connect/iu.test(joined)) return 'connect'
  return 'request'
}

/** Hard-timeout multipart POST; never logs the body (it carries the token). */
async function defaultPostOrder(url: string, init: {
  readonly body: Buffer
  readonly contentType: string
  readonly headers?: Readonly<Record<string, string>>
  readonly signal?: AbortSignal
}): Promise<{ readonly status: number; readonly text: string }> {
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, 90_000)
  const forward = (): void => { controller.abort() }
  init.signal?.addEventListener('abort', forward, { once: true })
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        ...init.headers,
        'content-type': init.contentType,
        'content-length': String(init.body.byteLength),
      },
      body: init.body as unknown as BodyInit,
      signal: controller.signal,
    })
    return { status: response.status, text: await response.text() }
  } finally {
    clearTimeout(timer)
    init.signal?.removeEventListener('abort', forward)
  }
}

/** First backend-owned order URL in a place-order response. */
function responseUrlOf(body: unknown): string | undefined {
  if (body === null || typeof body !== 'object') return undefined
  const record = body as Record<string, unknown>
  for (const key of ['url', 'redirect', 'data']) {
    const value = record[key]
    if (typeof value === 'string' && value !== '') return value
    if (value !== null && typeof value === 'object') {
      const nested = responseUrlOf(value)
      if (nested !== undefined) return nested
    }
  }
  const result = record.result
  return result === undefined ? undefined : responseUrlOf(result)
}

/** Match hqpcb-lite's measured facts onto the Huaqiu PCB order form. */
export function pcbFabricationForm(input: PcbFabricationInput, quantity?: number): Record<string, string> {
  const form = pcbOrderForm(input, quantity === undefined ? {} : { quantity })
  const note = input.processNote?.trim()
  return note === undefined || note === '' ? form : { ...form, pcb_note: note }
}

/** Host capability backing hqpcb-lite's PCB fabrication preview and upload. */
export class PcbFabricationHost {
  private readonly postOrder: NonNullable<PcbFabricationOptions['postOrder']>

  constructor(private readonly config: PcbFabricationOptions = {}) {
    this.postOrder = config.postOrder ?? defaultPostOrder
  }

  /** Live order settings, read at call time so a settings write is immediate. */
  private orderSettings(): { baseUrl: string; pageBase: string; accessToken?: string } {
    const live = this.config.settings?.()
    const configured = [live?.orderBaseUrl, this.config.orderBaseUrl, process.env.HUAQIU_ORDER_BASE_URL]
      .find(value => value !== undefined && value.trim() !== '')
    const baseUrl = (configured ?? DEFAULT_ORDER_BASE_URL).replace(/\/+$/u, '')
    const pageBase = (this.config.orderPageBase ?? DEFAULT_ORDER_PAGE_BASE).replace(/\/+$/u, '')
    const token = live?.accessToken ?? this.config.accessToken ?? process.env.HUAQIU_ACCESS_TOKEN
    return {
      baseUrl,
      pageBase,
      ...(token === undefined || token.trim() === '' ? {} : { accessToken: token.trim() }),
    }
  }

  /** Explicit config token wins; otherwise the signed-in Huaqiu session. */
  private async orderToken(): Promise<string | undefined> {
    const settings = this.orderSettings()
    if (settings.accessToken !== undefined) return settings.accessToken
    if (this.config.authToken === undefined) return undefined
    try {
      const token = await this.config.authToken()
      return token === null || token.trim() === '' ? undefined : token.trim()
    } catch {
      return undefined
    }
  }

  /** Local form matching; no network, no upload, no file bytes required. */
  readonly previewPcbFabrication = (
    input: PcbFabricationInput,
    _files: readonly PcbFabricationFile[] = [],
  ): Record<string, string> => {
    if (!Number.isInteger(input.layers) || input.layers < 1) {
      throw errorWithCode('invalid PCB layer count', 'package-invalid', 422)
    }
    for (const key of ['widthMm', 'heightMm', 'thicknessMm'] as const) {
      const value = input[key]
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        throw errorWithCode(`invalid PCB ${key}`, 'package-invalid', 422)
      }
    }
    return pcbFabricationForm(input)
  }

  /** Zip the exact exported plots, upload them, and compose the quote page URL. */
  readonly openPcbFabrication = async (
    input: PcbFabricationInput,
    plots: readonly PcbFabricationPlot[],
    quantity: number,
    inPanel: boolean,
  ): Promise<PcbFabricationOpenResult> => {
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100_000) {
      throw errorWithCode('invalid PCB order quantity', 'invalid-request', 400)
    }
    const form = this.previewPcbFabrication(input)
    const parts = Object.entries({ ...form, bcount: String(quantity) })
      .map(([name, value]) => ({ name, value }))
    if (plots.length === 0) {
      throw errorWithCode('no fabrication plots were supplied', 'package-invalid', 422)
    }
    const safePlots: { name: string; data: Uint8Array }[] = []
    for (const plot of plots) {
      const name = String(plot.name ?? '')
      if (name === '' || name.includes('/') || name.includes('\\') || name === '..') {
        throw errorWithCode(`unsafe fabrication plot name: ${name}`, 'package-invalid', 422)
      }
      if (!(plot.data instanceof Uint8Array) || plot.data.byteLength === 0) {
        throw errorWithCode(`empty fabrication plot: ${name}`, 'package-invalid', 422)
      }
      safePlots.push({ name, data: plot.data })
    }
    const archive = zipPackage(safePlots)
    const settings = this.orderSettings()
    const token = await this.orderToken()
    if (token === undefined) {
      throw errorWithCode(
        'placing an order requires a signed-in Huaqiu account (or HUAQIU_ACCESS_TOKEN)',
        'unauthorized',
        401,
      )
    }
    const endpoint = `${settings.baseUrl}${ORDER_PATHS.pcb}`
    const boundary = `----huaqiu${createHash('sha256').update(`${endpoint}:${String(Date.now())}`).digest('hex').slice(0, 24)}`
    const payload = multipartBody(parts, [
      { field: 'file', name: ZIP_NAME, type: 'application/zip', data: archive },
    ], boundary)

    let response: { status: number; text: string }
    try {
      response = await this.postOrder(endpoint, {
        body: payload.body,
        contentType: payload.contentType,
      })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw errorWithCode(
        `the order endpoint could not be reached: ${detail}`,
        'order-unreachable',
        502,
        { reason: networkReason(error) },
      )
    }
    if (response.status < 200 || response.status >= 300) {
      throw errorWithCode(
        `the order endpoint rejected the request (HTTP ${String(response.status)}): ${response.text.slice(0, 400)}`,
        'order-rejected',
        502,
        { httpStatus: response.status },
      )
    }
    let json: unknown
    try {
      json = JSON.parse(response.text)
    } catch {
      throw errorWithCode('the order endpoint returned an unreadable response', 'order-rejected', 502)
    }
    const responseUrl = responseUrlOf(json)
    if (responseUrl === undefined) {
      throw errorWithCode('the order endpoint returned no order URL', 'order-rejected', 502)
    }
    const orderUrl = pcbOrderUrl(settings.pageBase, orderIdsFromUrl(responseUrl), token)
    if (orderUrl === undefined) {
      throw errorWithCode('the order endpoint returned an order id that cannot form a page URL', 'order-rejected', 502)
    }
    try {
      this.config.onOrderCreated?.({ pcb_order_type: 'pcb', pcb_order_entry: 'hqpcb_lite' })
    } catch {
      // Telemetry must never discard an already created order page.
    }
    // In-panel mode hands `orderUrl` back to hqpcb-lite, which stores a
    // one-shot `/preview/pcb-page/{page}` id instead of the signed URL.
    if (inPanel === true) return { launched: false, orderUrl }
    if (this.config.openOrderUrl === undefined) return { launched: false, orderUrl }
    try {
      this.config.openOrderUrl(orderUrl)
      return { launched: true, orderUrl }
    } catch {
      // The order page was created; only the browser hand-off failed.
      return { launched: false, orderUrl }
    }
  }
}

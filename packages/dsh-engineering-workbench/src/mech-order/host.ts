/**
 * Host half of the 3D printing / CNC order configurator.
 *
 * Three same-origin routes keep vendor calls off the renderer:
 *   - POST `MECH_ORDER_ROUTE`          options / price / submit (`tempRecord/saveOrUpdate`)
 *   - POST `MECH_ORDER_MODEL_ROUTE`    raw model bytes -> upload, parse, catalogues
 *   - GET  `MECH_ORDER_QUOTE_ROUTE`    302 handoff to the vendor quote page
 *
 * Submit returns the official vendor quote URL so the desktop embedded browser
 * can open it directly. The embedded browser only loads HTTP(S) targets and
 * blocks the Host's own loopback origin, so a relative/local handoff URL cannot
 * be used there. The GET route remains available as a same-origin redirect
 * fallback for hosts that can navigate it.
 *
 * @module
 */

import {
  MAX_MODEL_BYTES,
  MECH_ORDER_CATEGORIES,
  MECH_ORDER_MODEL_ROUTE,
  MECH_ORDER_QUOTE_ORIGIN,
  MECH_ORDER_QUOTE_ROUTE,
  MECH_ORDER_ROUTE,
  mechFileGate,
  mechQuoteUrl,
  type MechOrderCategory,
  type MechOptionsResult,
  type MechPreparedOrder,
  type MechPriceResult,
  type MechQuoteSelection,
  type MechSubmittedOrder,
} from './contract'
import { MechOrderClient, MechOrderError } from './api'

export { MECH_ORDER_MODEL_ROUTE, MECH_ORDER_QUOTE_ROUTE, MECH_ORDER_ROUTE }

/** The host context members this module needs (Cordis service lookup only). */
export interface MechOrderHostContext {
  get(name: string): unknown
}

interface AuthLike {
  readonly auth?: {
    getAccessToken?: () => Promise<string | null>
    getUserInfo?: () => Promise<unknown> | unknown
  } | undefined
}

interface HostScope {
  readonly webServer: {
    register(route: {
      kind: 'exact'
      path: string
      handler: (req: HostRequest, res: HostResponse) => Promise<void> | void
    }): unknown
  }
  effect(factory: () => unknown, label?: string): unknown
}

interface HostRequest extends AsyncIterable<Uint8Array | string> {
  readonly method?: string
  readonly url?: string
  readonly headers: Record<string, string | string[] | undefined>
  setEncoding?(encoding: string): void
}

interface HostResponse {
  statusCode: number
  destroyed?: boolean
  setHeader(name: string, value: string): void
  writeHead(status: number, headers?: Record<string, string>): unknown
  end(chunk?: string): unknown
  on(event: 'close', listener: () => void): unknown
}

const MAX_JSON_BYTES = 256 * 1024

function authOf(host: MechOrderHostContext): AuthLike | undefined {
  try {
    return host.get('huaqiuAuth') as AuthLike | undefined
  } catch {
    return undefined
  }
}

/** Resolve the session token, with `HUAQIU_ACCESS_TOKEN` first, never throwing. */
export function mechAccessToken(host: MechOrderHostContext): () => Promise<string | undefined> {
  return async () => {
    const explicit = process.env.HUAQIU_ACCESS_TOKEN?.trim()
    if (explicit !== undefined && explicit !== '') return explicit
    try {
      const token = await authOf(host)?.auth?.getAccessToken?.()
      const trimmed = token?.trim()
      return trimmed === undefined || trimmed === '' ? undefined : trimmed
    } catch {
      return undefined
    }
  }
}

function pickUserNumber(info: unknown): string | undefined {
  if (typeof info === 'string' || typeof info === 'number') {
    const text = String(info).trim()
    return text === '' ? undefined : text
  }
  if (typeof info !== 'object' || info === null) return undefined
  const record = info as Record<string, unknown>
  for (const key of ['id', 'userId', 'userNo', 'outUserNo'] as const) {
    const value = record[key]
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  if (record.userInfo !== undefined) return pickUserNumber(record.userInfo)
  if (record.user !== undefined) return pickUserNumber(record.user)
  return undefined
}

/** Resolve the openapi `outUserNo`, with `HUAQIU_OUT_USER_NO` first, never throwing. */
export function mechOutUserNo(host: MechOrderHostContext): () => Promise<string | undefined> {
  return async () => {
    const explicit = process.env.HUAQIU_OUT_USER_NO?.trim()
    if (explicit !== undefined && explicit !== '') return explicit
    try {
      const info = await authOf(host)?.auth?.getUserInfo?.()
      return pickUserNumber(info)
    } catch {
      return undefined
    }
  }
}

let cached: { host: MechOrderHostContext; client: MechOrderClient } | undefined

/** The process's one mechanical-order API client. */
export function mechOrderClient(host: MechOrderHostContext): MechOrderClient {
  if (cached?.host !== host) cached = { host, client: new MechOrderClient() }
  return cached.client
}

export function isMechOrderCategory(value: unknown): value is MechOrderCategory {
  return typeof value === 'string' && (MECH_ORDER_CATEGORIES as readonly string[]).includes(value)
}

function failure(status: number, message: string, code = 'invalid-request'): MechOrderError {
  return new MechOrderError(message, { code, status })
}

async function requireOutUserNo(host: MechOrderHostContext): Promise<string> {
  const outUserNo = await mechOutUserNo(host)()
  if (outUserNo === undefined) {
    throw failure(401, 'Sign in to Huaqiu before placing a 3D printing or CNC order', 'unauthorized')
  }
  return outUserNo
}

/** Upload, parse and load catalogues for one model (host route body handler). */
export async function prepareMechOrder(
  host: MechOrderHostContext,
  category: MechOrderCategory,
  input: { readonly bytes: Uint8Array; readonly fileName: string },
  signal?: AbortSignal,
  client: MechOrderClient = mechOrderClient(host),
): Promise<MechPreparedOrder> {
  if (!isMechOrderCategory(category)) throw failure(400, `unknown order category ${String(category)}`)
  const gate = mechFileGate(category, input.fileName)
  if (!gate.ok) {
    throw failure(
      422,
      gate.reason === 'cncRequiresStep'
        ? 'CNC machining requires a .step or .stp model'
        : `unsupported model format${gate.extension === '' ? '' : ` .${gate.extension}`}`,
      'unsupported-file',
    )
  }
  if (input.bytes.byteLength === 0) throw failure(422, 'the model file is empty', 'invalid-file')
  if (input.bytes.byteLength > MAX_MODEL_BYTES) throw failure(413, 'the model file exceeds 64 MiB', 'file-too-large')
  const outUserNo = await requireOutUserNo(host)
  const token = await mechAccessToken(host)()
  if (token === undefined) {
    throw failure(401, 'Sign in to Huaqiu before uploading a model', 'unauthorized')
  }
  return client.prepare(category, outUserNo, token, input, signal)
}

/** Materials (by type) and processes (by materialId) for the configurator. */
export async function queryMechOrderOptions(
  host: MechOrderHostContext,
  category: MechOrderCategory,
  query: { readonly materialTypeCode?: string; readonly materialId?: string },
  signal?: AbortSignal,
  client: MechOrderClient = mechOrderClient(host),
): Promise<MechOptionsResult> {
  if (!isMechOrderCategory(category)) throw failure(400, `unknown order category ${String(category)}`)
  const outUserNo = await requireOutUserNo(host)
  return client.options(category, outUserNo, query, signal)
}

/** Live multi-item price using the signed-in user's session token. */
export async function priceMechOrder(
  host: MechOrderHostContext,
  selection: MechQuoteSelection,
  signal?: AbortSignal,
  client: MechOrderClient = mechOrderClient(host),
): Promise<MechPriceResult> {
  if (!isMechOrderCategory(selection?.category)) {
    throw failure(400, `unknown order category ${String(selection?.category)}`)
  }
  if (typeof selection !== 'object' || selection === null) throw failure(400, 'order selection is required')
  const token = await mechAccessToken(host)()
  if (token === undefined) throw failure(401, 'Sign in to Huaqiu before querying prices', 'unauthorized')
  return client.price(selection, token, signal === undefined ? {} : { signal })
}

/** Create the temporary quote record and return the official quote URL to open. */
export async function submitMechOrder(
  host: MechOrderHostContext,
  selection: MechQuoteSelection,
  signal?: AbortSignal,
  client: MechOrderClient = mechOrderClient(host),
): Promise<MechSubmittedOrder> {
  if (!isMechOrderCategory(selection?.category)) {
    throw failure(400, `unknown order category ${String(selection?.category)}`)
  }
  if (typeof selection !== 'object' || selection === null) throw failure(400, 'order selection is required')
  const outUserNo = await requireOutUserNo(host)
  const token = await mechAccessToken(host)()
  if (token === undefined) throw failure(401, 'Sign in to Huaqiu before opening the quote page', 'unauthorized')
  signal?.throwIfAborted()
  const initDataId = await client.submit(selection, outUserNo, signal === undefined ? {} : { signal })
  return {
    category: selection.category,
    initDataId,
    quoteUrl: mechQuoteUrl(selection.category, initDataId, token),
  }
}

/** Build the vendor quote URL for the redirect; caller must hold the token. */
export async function openMechOrderQuote(
  host: MechOrderHostContext,
  category: MechOrderCategory,
  initDataId: string,
): Promise<string> {
  if (!isMechOrderCategory(category)) throw failure(400, `unknown order category ${String(category)}`)
  const id = initDataId.trim()
  if (id === '' || id.length > 256 || /[\u0000-\u001f\u007f\s]/u.test(id)) {
    throw failure(400, 'initDataId is required')
  }
  const token = await mechAccessToken(host)()
  if (token === undefined) throw failure(401, 'Sign in to Huaqiu before opening the quote page', 'unauthorized')
  const url = mechQuoteUrl(category, id, token)
  const origin = new URL(url).origin
  if (origin !== MECH_ORDER_QUOTE_ORIGIN[category]) throw failure(500, 'quote page origin is not allowed', 'invalid-redirect')
  return url
}

async function readJson(req: HostRequest, limit: number): Promise<unknown> {
  let body = ''
  for await (const chunk of req) {
    body += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
    if (Buffer.byteLength(body) > limit) throw failure(413, 'request body is too large', 'too-large')
  }
  if (body.trim() === '') return {}
  try {
    return JSON.parse(body)
  } catch {
    throw failure(400, 'request body is not valid JSON', 'invalid-json')
  }
}

async function readBinary(req: HostRequest, limit: number): Promise<Uint8Array> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
    total += buffer.byteLength
    if (total > limit) throw failure(413, 'the model file exceeds 64 MiB', 'file-too-large')
    chunks.push(buffer)
  }
  return Buffer.concat(chunks, total)
}

function header(req: HostRequest, name: string): string {
  const value = req.headers[name]
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '')
}

function sendJson(res: HostResponse, status: number, payload: unknown): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(payload))
}

function sendFailure(res: HostResponse, error: unknown): void {
  if (res.destroyed === true) return
  const status = typeof (error as { status?: unknown })?.status === 'number'
    ? (error as { status: number }).status
    : 400
  const code = typeof (error as { code?: unknown })?.code === 'string'
    ? (error as { code: string }).code
    : 'error'
  const message = error instanceof Error ? error.message : String(error)
  sendJson(res, status, { error: message, code })
}

/** Register the three mechanical-order routes on a Cordis host context. */
export function registerMechOrder(ctx: MechOrderHostContext & {
  inject(names: string[], factory: (scope: HostScope) => unknown): unknown
}): void {
  const host = ctx
  host.inject(['webServer'], scope => scope.effect(() => scope.webServer.register({
    kind: 'exact',
    path: MECH_ORDER_ROUTE,
    async handler(req, res) {
      if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); res.end(); return }
      if (!header(req, 'content-type').startsWith('application/json')) {
        sendJson(res, 415, { error: 'application/json is required', code: 'invalid-content-type' })
        return
      }
      const ctrl = new AbortController()
      res.on('close', () => ctrl.abort())
      try {
        const body = await readJson(req, MAX_JSON_BYTES) as Record<string, unknown>
        const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(60000)])
        const category = body.category
        if (!isMechOrderCategory(category)) throw failure(400, `unknown order category ${String(category)}`)
        if (body.operation === 'options') {
          const data = await queryMechOrderOptions(ctx, category, {
            ...(typeof body.materialTypeCode === 'string' ? { materialTypeCode: body.materialTypeCode } : {}),
            ...(typeof body.materialId === 'string' ? { materialId: body.materialId } : {}),
          }, signal)
          sendJson(res, 200, data)
          return
        }
        if (body.operation === 'price') {
          const selection = body.selection
          if (typeof selection !== 'object' || selection === null || Array.isArray(selection)) {
            throw failure(400, 'order selection is required')
          }
          const data = await priceMechOrder(ctx, selection as MechQuoteSelection, signal)
          sendJson(res, 200, data)
          return
        }
        if (body.operation === 'submit') {
          const selection = body.selection
          if (typeof selection !== 'object' || selection === null || Array.isArray(selection)) {
            throw failure(400, 'order selection is required')
          }
          const data = await submitMechOrder(ctx, selection as MechQuoteSelection, signal)
          sendJson(res, 200, data)
          return
        }
        throw failure(400, 'operation must be options, price or submit')
      } catch (error) {
        sendFailure(res, error)
      }
    },
  }), 'mechanical order options and submission'))

  host.inject(['webServer'], scope => scope.effect(() => scope.webServer.register({
    kind: 'exact',
    path: MECH_ORDER_MODEL_ROUTE,
    async handler(req, res) {
      if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); res.end(); return }
      if (!header(req, 'content-type').startsWith('application/octet-stream')) {
        sendJson(res, 415, { error: 'application/octet-stream is required', code: 'invalid-content-type' })
        return
      }
      const ctrl = new AbortController()
      res.on('close', () => ctrl.abort())
      try {
        const url = new URL(req.url ?? '/', 'http://dsh.internal')
        const category = url.searchParams.get('category') ?? ''
        if (!isMechOrderCategory(category)) throw failure(400, `unknown order category ${category}`)
        const fileName = url.searchParams.get('fileName')?.trim() ?? ''
        if (fileName === '' || fileName.length > 512) throw failure(400, 'fileName is required')
        const bytes = await readBinary(req, MAX_MODEL_BYTES)
        const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(180000)])
        const data = await prepareMechOrder(ctx, category, { bytes, fileName }, signal)
        sendJson(res, 200, data)
      } catch (error) {
        sendFailure(res, error)
      }
    },
  }), 'mechanical order model preparation'))

  host.inject(['webServer'], scope => scope.effect(() => scope.webServer.register({
    kind: 'exact',
    path: MECH_ORDER_QUOTE_ROUTE,
    async handler(req, res) {
      if (req.method !== 'GET') { res.writeHead(405, { allow: 'GET' }); res.end(); return }
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('Referrer-Policy', 'no-referrer')
      try {
        const url = new URL(req.url ?? '/', 'http://dsh.internal')
        const category = url.searchParams.get('category') ?? ''
        if (!isMechOrderCategory(category)) throw failure(400, `unknown order category ${category}`)
        const location = await openMechOrderQuote(ctx, category, url.searchParams.get('initDataId') ?? '')
        res.writeHead(302, {
          Location: location,
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        })
        res.end()
      } catch (error) {
        sendFailure(res, error)
      }
    },
  }), 'mechanical order quote handoff'))
}

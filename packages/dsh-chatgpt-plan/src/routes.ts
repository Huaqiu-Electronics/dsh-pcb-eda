/**
 * Same-origin host routes for the presentation plugin.
 *
 *   GET  /api/v1/chatgpt-plan/status                  → safe capability status
 *   POST /api/v1/chatgpt-plan/sign-in/start           body { registrationId?, forceConsent? }
 *   POST /api/v1/chatgpt-plan/sign-in/cancel          body { attemptId? }
 *   POST /api/v1/chatgpt-plan/sign-in/callback        body { attemptId, callbackUrl }
 *   POST /api/v1/chatgpt-plan/accounts/select         body { registrationId }
 *   POST /api/v1/chatgpt-plan/accounts/sign-out       body { registrationId }
 *   POST /api/v1/chatgpt-plan/models/refresh          body {}
 *   POST /api/v1/chatgpt-plan/explanation/ack         body {}
 *
 * Security posture: loopback `Host` only, same-origin `Origin`/`Sec-Fetch-Site`
 * when the browser sends them, never any CORS header or preflight answer, and
 * every mutation requires a JSON content type plus the custom
 * `x-dsh-chatgpt-plan` header (which a cross-origin page cannot add without a
 * preflight this server never grants). Responses carry safe projections only.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { capabilityMissingError, toPlanErrorEnvelope } from './capability.js'
import {
  CHATGPT_PLAN_CSRF_HEADER,
  CHATGPT_PLAN_ROUTE_PREFIX,
  type PlanErrorEnvelope,
  type PlanHostCapability,
  type PlanStartSignInInput,
} from './types.js'

/** Largest accepted request body; every valid body is a tiny JSON object. */
export const CHATGPT_PLAN_MAX_BODY_BYTES = 16 * 1024

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
} as const

const MUTATION_PATHS = new Set([
  '/sign-in/start',
  '/sign-in/cancel',
  '/sign-in/callback',
  '/accounts/select',
  '/accounts/sign-out',
  '/models/refresh',
  '/explanation/ack',
])

/** A malformed local request, answered with an explicit HTTP status. */
class RequestError extends Error {
  readonly code: string
  readonly status: number

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'RequestError'
    this.status = status
    this.code = code
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, JSON_HEADERS)
  res.end(JSON.stringify(body))
}

function fail(res: ServerResponse, status: number, error: PlanErrorEnvelope): void {
  sendJson(res, status, { ok: false, error })
}

function normalizePath(rawUrl: string | undefined): string {
  const raw = rawUrl ?? '/'
  const withoutQuery = raw.split(/[?#]/, 1)[0] ?? '/'
  return withoutQuery.length > 1 ? withoutQuery.replace(/\/+$/, '') : withoutQuery
}

function headerOf(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name]
  return typeof value === 'string' ? value : undefined
}

function hostWithoutPort(host: string): string {
  if (host.startsWith('[')) {
    const end = host.indexOf(']')
    return end === -1 ? host : host.slice(0, end + 1)
  }
  const colon = host.lastIndexOf(':')
  return colon === -1 ? host : host.slice(0, colon)
}

function isLoopbackHost(host: string): boolean {
  const name = hostWithoutPort(host.toLowerCase())
  return name === 'localhost' || name === '127.0.0.1' || name === '[::1]'
}

function isSameOriginLoopback(req: IncomingMessage): boolean {
  const host = headerOf(req, 'host')
  if (host === undefined || host.length === 0 || host.length > 255) return false
  if (!/^[a-z0-9.[\]:-]+$/i.test(host) || !isLoopbackHost(host)) return false
  const allowed = [`http://${host.toLowerCase()}`, `https://${host.toLowerCase()}`]
  const origin = req.headers.origin
  if (origin !== undefined) {
    if (typeof origin !== 'string' || !allowed.includes(origin.toLowerCase())) return false
  }
  const site = headerOf(req, 'sec-fetch-site')
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return false
  return true
}

function hasJsonMutationHeaders(req: IncomingMessage): boolean {
  const marker = headerOf(req, CHATGPT_PLAN_CSRF_HEADER)
  if (marker?.trim().toLowerCase() !== '1') return false
  const contentType = headerOf(req, 'content-type')?.toLowerCase() ?? ''
  return contentType.split(';', 1)[0]?.trim() === 'application/json'
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += buffer.length
    if (size > CHATGPT_PLAN_MAX_BODY_BYTES) {
      throw new RequestError(413, 'INVALID_REQUEST', 'Request body is too large.')
    }
    chunks.push(buffer)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text.length === 0) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new RequestError(400, 'INVALID_REQUEST', 'Request body must be valid JSON.')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new RequestError(400, 'INVALID_REQUEST', 'Request body must be a JSON object.')
  }
  return parsed as Record<string, unknown>
}

function optionalToken(body: Record<string, unknown>, field: string): string | undefined {
  const value = body[field]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(value)) {
    throw new RequestError(400, 'INVALID_REQUEST', `"${field}" must be a plain identifier.`)
  }
  return value
}

function requiredToken(body: Record<string, unknown>, field: string): string {
  const value = optionalToken(body, field)
  if (value === undefined) {
    throw new RequestError(400, 'INVALID_REQUEST', `"${field}" is required.`)
  }
  return value
}

function requiredCallbackUrl(body: Record<string, unknown>, field: string): string {
  const value = body[field]
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) {
    throw new RequestError(400, 'INVALID_REQUEST', `"${field}" must be the full callback URL.`)
  }
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new RequestError(400, 'INVALID_REQUEST', `"${field}" must be a valid URL.`)
  }
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1') {
    throw new RequestError(400, 'INVALID_REQUEST', '"callbackUrl" must be a local 127.0.0.1 callback URL.')
  }
  return value
}

function hostFailureStatus(error: PlanErrorEnvelope): number {
  if (error.status !== undefined && error.status >= 400 && error.status <= 599) return error.status
  if (error.code === 'PLAN_CAPABILITY_INVALID' || error.code === 'PLAN_CAPABILITY_MISSING') return 503
  if (error.code === 'PLAN_UNAVAILABLE') return 503
  return 409
}

/**
 * Build one prefix route handler from a lazy capability resolver. The resolver
 * runs per request so a host plugin mounted later (or reloaded) is observed.
 */
export function createChatgptPlanHandler(
  resolveHost: () => PlanHostCapability | undefined,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const mutation = async (
    host: PlanHostCapability,
    route: string,
    body: Record<string, unknown>,
    res: ServerResponse,
  ): Promise<void> => {
    switch (route) {
      case '/sign-in/start': {
        const registrationId = optionalToken(body, 'registrationId')
        const options: PlanStartSignInInput = {
          ...registrationId === undefined ? {} : { registrationId },
          ...body.forceConsent === true ? { forceConsent: true } : {},
        }
        const pending = await host.startSignIn(options)
        sendJson(res, 200, { ok: true, pending })
        return
      }
      case '/sign-in/cancel': {
        const attemptId = optionalToken(body, 'attemptId')
        sendJson(res, 200, { ok: true, status: await host.cancelSignIn(attemptId) })
        return
      }
      case '/sign-in/callback': {
        const attemptId = requiredToken(body, 'attemptId')
        const callbackUrl = requiredCallbackUrl(body, 'callbackUrl')
        sendJson(res, 200, { ok: true, status: await host.submitCallbackUrl(attemptId, callbackUrl) })
        return
      }
      case '/accounts/select': {
        const registrationId = requiredToken(body, 'registrationId')
        sendJson(res, 200, { ok: true, status: await host.selectAccount(registrationId) })
        return
      }
      case '/accounts/sign-out': {
        const registrationId = requiredToken(body, 'registrationId')
        sendJson(res, 200, { ok: true, status: await host.signOut(registrationId) })
        return
      }
      case '/models/refresh':
        sendJson(res, 200, { ok: true, status: await host.refreshModels() })
        return
      case '/explanation/ack':
        sendJson(res, 200, { ok: true, status: await host.acknowledgeExplanation() })
        return
      default:
        fail(res, 404, { code: 'NOT_FOUND', message: 'Unknown ChatGPT plan route.' })
    }
  }

  return async (req, res) => {
    try {
      const method = (req.method ?? 'GET').toUpperCase()
      const pathname = normalizePath(req.url)
      if (pathname !== CHATGPT_PLAN_ROUTE_PREFIX && !pathname.startsWith(`${CHATGPT_PLAN_ROUTE_PREFIX}/`)) {
        fail(res, 404, { code: 'NOT_FOUND', message: 'Unknown ChatGPT plan route.' })
        return
      }
      if (!isSameOriginLoopback(req)) {
        fail(res, 403, { code: 'FORBIDDEN_ORIGIN', message: 'ChatGPT plan requests must be same-origin loopback requests.' })
        return
      }
      const route = pathname.slice(CHATGPT_PLAN_ROUTE_PREFIX.length)

      if (route === '/status') {
        if (method !== 'GET') {
          fail(res, 405, { code: 'METHOD_NOT_ALLOWED', message: 'Use GET for the status route.' })
          return
        }
        const host = resolveHost()
        if (host === undefined) {
          sendJson(res, 200, { ok: true, capability: 'missing' })
          return
        }
        sendJson(res, 200, { ok: true, capability: 'available', status: await host.getStatus() })
        return
      }

      if (!MUTATION_PATHS.has(route)) {
        fail(res, 404, { code: 'NOT_FOUND', message: 'Unknown ChatGPT plan route.' })
        return
      }
      if (method !== 'POST') {
        fail(res, 405, { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for ChatGPT plan state changes.' })
        return
      }
      if (!hasJsonMutationHeaders(req)) {
        fail(res, 403, {
          code: 'FORBIDDEN_REQUEST',
          message: 'ChatGPT plan state changes require the same-origin JSON request headers.',
        })
        return
      }
      const body = await readJsonBody(req)
      const host = resolveHost()
      if (host === undefined) {
        fail(res, 503, capabilityMissingError())
        return
      }
      await mutation(host, route, body, res)
    } catch (error) {
      if (error instanceof RequestError) {
        fail(res, error.status, { code: error.code, message: error.message })
        return
      }
      const envelope = toPlanErrorEnvelope(error)
      fail(res, hostFailureStatus(envelope), envelope)
    }
  }
}

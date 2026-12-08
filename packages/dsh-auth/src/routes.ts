/**
 * HTTP adapter: receives the browser-pushed credentials and serves the node
 * auth state (probe / boot restore). Same-origin through `ctx.webServer`:
 *
 *   POST /api/v1/huaqiu/auth/session   body { token, userId, nickname?, expiresAt? } → cache set
 *   POST /api/v1/huaqiu/auth/logout                                → cache cleared
 *   GET  /api/v1/huaqiu/auth/session   → { authenticated, user }
 *   GET  /api/v1/huaqiu/auth/config    → { hostMode, subscriptionOrigin, subscriptionApiBaseUrl }
 *   GET  /api/v1/huaqiu/auth/user-info → { userInfo } (node-side eda.cn call)
 *   GET  /api/v1/huaqiu/auth/ai-usage  → { usage }    (node-side subscription-balances call)
 *   GET  /api/v1/huaqiu/auth/reset-grants     → { grants }       (node-side reset-grants call)
 *   POST /api/v1/huaqiu/auth/reset-grants/use → { ok, result }   (node-side reset use call)
 *
 * `config` tells the browser half whether it is running under an HQ Edge host
 * (hq-edge passes the operator credential to hq-edge itself, so the sidebar
 * login entrypoint is suppressed). These routes are the browser→node transport
 * for Phase 0A (start-p0.md §4: smallest supported extension point —
 * `apiProxy`'s dispatch table is closed, so a plugin-owned `webServer` route is
 * the documented channel).
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { getLogger, type PluginLogger } from '@huaqiu/dsh-plugin-log'
import type { HuaqiuAuthService, HuaqiuUserInfo } from './service.js'
import { HostLoginIncompleteError } from './service.js'
import { aiUsageFromPayload, type AiUsage } from './subscription-balances.js'
import {
  buildResetGrantsUrl,
  buildResetUseUrl,
  parseResetUsePayload,
  resetGrantsViewFromPayload,
  type ResetGrantsView,
  type ResetUseResultVO,
} from './reset-grants.js'

// Lazy so test suites that `vi.mock('@deepseek-ai/dsh-home-paths', …)` before
// their TMP constant is initialised don't trigger `dshHomePath('logs')` at
// module-load time.
let _log: PluginLogger | null = null
function log(): PluginLogger {
  if (_log === null) _log = getLogger('dsh-auth')
  return _log
}

/**
 * eda.cn user-profile endpoint, reached with the access token as `X-token`
 * (the same endpoint hq-eda-ai's `/api/middleware/getUserInfo` proxies).
 * Returns `{ code: 200000, result: { id, nickname, headimage, phone, username } }`.
 */
export const EDA_USER_INFO_URL = 'https://www.eda.cn/api/chiplet/u/base/get'

export interface EdaUserProfile {
  nickname?: string
  headimage?: string
  phone?: string
  username?: string
}

/** Fetch the eda.cn profile for a token. Null on any failure (UI degrades). */
export async function fetchEdaUserProfile(
  token: string,
  doFetch: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<EdaUserProfile | null> {
  try {
    const res = await doFetch(EDA_USER_INFO_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-token': token,
      },
      body: '{}',
    })
    if (!res.ok) return null
    const body = (await res.json()) as { code?: number; result?: Record<string, unknown> }
    if (body.code !== 200000 || !body.result) return null
    const r = body.result
    return {
      ...(typeof r.nickname === 'string' && r.nickname ? { nickname: r.nickname } : {}),
      ...(typeof r.headimage === 'string' && r.headimage ? { headimage: r.headimage } : {}),
      ...(typeof r.phone === 'string' && r.phone ? { phone: r.phone } : {}),
      ...(typeof r.username === 'string' && r.username ? { username: r.username } : {}),
    }
  } catch (err) {
    log().warn('fetchEdaUserProfile failed', { error: String((err as Error)?.message || err) })
    return null
  }
}

export const AUTH_ROUTE_PREFIX = '/api/v1/huaqiu/auth'

// ── Subscription balances / AI usage (proxied by the node half) ──────────────

/**
 * The authoritative subscription-balances endpoint
 * (`GET /sub-api/subscriptions/balances/current`).
 *
 * It may be served over PLAIN `http`, which is why the node half must be the one
 * to call it: a WebView fetch is refused by App Transport Security ("the
 * resource could not be loaded because the App Transport Security policy
 * requires the use of a secure connection") and, independently, by CORS (the
 * response sends no `Access-Control-Allow-Origin`). Node's fetch is subject to
 * neither. The URL is injected as resolved config by HQ Edge (`HQ_AI_ENV`);
 * this module has no hardcoded environment URL, and every payload is validated
 * against the single schema in `./subscription-balances.js`.
 */

/** Upstream budget for one balances call. */
export const AI_USAGE_TIMEOUT_MS = 10_000

/** Host-only label for diagnostics (never log the full URL or the token). */
function safeHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return '<invalid-url>'
  }
}

/**
 * Fetch and normalize AI usage for a token.
 *
 * `quotaRemainPercent` comes straight from the AI Points group — no local ratio
 * is derived. `null` on any failure (invalid payload, timeout, network, non-2xx)
 * so the UI degrades to「—」; never throws.
 *
 * The upstream header is `X-Token` (capital T).
 */
export async function fetchAiUsage(
  token: string,
  subscriptionBalancesUrl: string,
  doFetch: typeof fetch = globalThis.fetch.bind(globalThis),
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<AiUsage | null> {
  const timeoutMs = options.timeoutMs ?? AI_USAGE_TIMEOUT_MS
  const controller = new AbortController()
  const onAbort = () => controller.abort(options.signal?.reason)
  if (options.signal) {
    if (options.signal.aborted) controller.abort(options.signal.reason)
    else options.signal.addEventListener('abort', onAbort, { once: true })
  }
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs)
  const host = safeHost(subscriptionBalancesUrl)
  try {
    const res = await doFetch(subscriptionBalancesUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        'X-Token': token,
      },
      signal: controller.signal,
    })
    if (!res.ok) {
      log().warn('subscription balances request failed', { host, status: res.status })
      return null
    }
    const usage = aiUsageFromPayload(await res.json())
    if (!usage) log().warn('subscription balances payload unusable', { host })
    return usage
  } catch (err) {
    log().warn('subscription balances request failed', {
      host,
      error: String((err as Error)?.message || err),
    })
    return null
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}

// ── AI quota-reset grants (proxied by the node half) ─────────────────────────

/** Upstream budget for one reset-grants/use call. */
export const RESET_TIMEOUT_MS = 10_000

/**
 * Combine an outer abort signal (the browser closing the loopback response)
 * with an upstream timeout. Kept local to the reset calls so the existing
 * `/ai-usage` fetch stays untouched.
 */
function abortAfter(timeoutMs: number, outer?: AbortSignal): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController()
  const onAbort = () => controller.abort(outer?.reason)
  if (outer) {
    if (outer.aborted) controller.abort(outer.reason)
    else outer.addEventListener('abort', onAbort, { once: true })
  }
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs)
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer)
      outer?.removeEventListener('abort', onAbort)
    },
  }
}

/**
 * Fetch the pending quota-reset grants for a token.
 *
 * The upstream API is the one `homeForEDA`'s `getMyResetGrants()` uses:
 * `GET {origin}/user-rest/api/ai/reset/my?status=0` with the `X-Token`
 * header. The origin is the SAME `HQ_AI_ENV`-resolved base used by the
 * subscription API (`service.subscriptionApiBaseUrl`), so prod/test never mix.
 * The WebView cannot call it directly (plain http on TEST → ATS + CORS).
 *
 * `null` on any failure (invalid payload, timeout, network, non-2xx) so the
 * menu degrades to「—」; never throws.
 */
export async function fetchResetGrants(
  token: string,
  baseUrl: string,
  doFetch: typeof fetch = globalThis.fetch.bind(globalThis),
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<ResetGrantsView | null> {
  const url = buildResetGrantsUrl(baseUrl)
  const host = safeHost(url)
  const { signal, dispose } = abortAfter(options.timeoutMs ?? RESET_TIMEOUT_MS, options.signal)
  try {
    const res = await doFetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Token': token,
      },
      signal,
    })
    if (!res.ok) {
      log().warn('reset grants request failed', { host, status: res.status })
      return null
    }
    const grants = resetGrantsViewFromPayload(await res.json())
    if (!grants) log().warn('reset grants payload unusable', { host })
    return grants
  } catch (err) {
    log().warn('reset grants request failed', {
      host,
      error: String((err as Error)?.message || err),
    })
    return null
  } finally {
    dispose()
  }
}

/**
 * Consume one pending grant (`POST {origin}/user-rest/api/ai/reset/use` with
 * `{ grantId }`). A successful business response with an empty result still
 * counts as used — the upstream may already have consumed it, and the caller
 * re-reads the count afterwards either way. `null` on any failure.
 */
export async function postResetGrantUse(
  token: string,
  baseUrl: string,
  grantId: number,
  doFetch: typeof fetch = globalThis.fetch.bind(globalThis),
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<ResetUseResultVO | null> {
  const url = buildResetUseUrl(baseUrl)
  const host = safeHost(url)
  const { signal, dispose } = abortAfter(options.timeoutMs ?? RESET_TIMEOUT_MS, options.signal)
  try {
    const res = await doFetch(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Token': token,
      },
      body: JSON.stringify({ grantId }),
      signal,
    })
    if (!res.ok) {
      log().warn('reset use request failed', { host, status: res.status })
      return null
    }
    const result = parseResetUsePayload(await res.json(), grantId)
    if (!result) log().warn('reset use payload unusable', { host })
    return result
  } catch (err) {
    log().warn('reset use request failed', {
      host,
      error: String((err as Error)?.message || err),
    })
    return null
  } finally {
    dispose()
  }
}

export type AuthHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void> | void

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function normalizeUserInfo(data: Record<string, unknown>): HuaqiuUserInfo | null {
  const token = typeof data.token === 'string' && data.token.length > 0 ? data.token : null
  const id = typeof data.userId === 'string' && data.userId.length > 0
    ? data.userId
    : typeof data.userId === 'number' && Number.isFinite(data.userId) ? String(data.userId)
    : typeof data.id === 'string' && data.id.length > 0 ? data.id
    : typeof data.id === 'number' && Number.isFinite(data.id) ? String(data.id)
    : null
  if (!token || !id) return null
  const nickname = typeof data.nickname === 'string' && data.nickname.length > 0 ? data.nickname : undefined
  const avatar = typeof data.avatar === 'string' && data.avatar.length > 0 ? data.avatar : undefined
  const expiresAt = typeof data.expiresAt === 'number' && Number.isFinite(data.expiresAt)
    ? data.expiresAt
    : undefined
  return {
    id,
    token,
    ...(nickname ? { nickname } : {}),
    ...(avatar ? { avatar } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
  }
}

export function createAuthHandler(service: HuaqiuAuthService): AuthHandler {
  return async (req, res) => {
    try {
      const url = req.url ?? ''
      const q = url.indexOf('?')
      const pathname = (q >= 0 ? url.slice(0, q) : url).replace(/\/+$/, '')

      if (req.method === 'POST' && pathname === `${AUTH_ROUTE_PREFIX}/session`) {
        const body = JSON.parse(await readBody(req) || '{}') as Record<string, unknown>
        const info = normalizeUserInfo(body)
        if (!info) {
          sendJson(res, 400, { error: 'token and userId are required' })
          return
        }
        service.setCredentials(info)
        sendJson(res, 200, { ok: true })
        return
      }

      if (req.method === 'POST' && pathname === `${AUTH_ROUTE_PREFIX}/logout`) {
        // Forward through `auth.logout()` rather than invalidating locally: in
        // host mode the EDA host owns the session, so only it can log the
        // operator out. A rejected request surfaces as 500 and the browser
        // half keeps its current (authenticated) state.
        await service.auth.logout()
        sendJson(res, 200, { ok: true })
        return
      }

      if (req.method === 'GET' && pathname === `${AUTH_ROUTE_PREFIX}/session`) {
        const user = await service.auth.getUserInfo()
        const authenticated = await service.auth.isAuthenticated()
        sendJson(res, 200, { authenticated, user })
        return
      }

      // Launch-wizard preference. Deliberately NOT part of `/config`: that
      // document is cached at boot by `refreshHost()`, while this must be
      // fresh every launch (and readable before the wizard renders). Storage
      // lives on the node half (`~/.dsh/auth/onboarding.json`) because each
      // launch binds a new loopback port, so browser storage is a fresh origin.
      if (pathname === `${AUTH_ROUTE_PREFIX}/onboarding`) {
        if (req.method === 'GET') {
          sendJson(res, 200, { suppressed: service.isOnboardingSuppressed() })
          return
        }
        if (req.method === 'POST') {
          const body = JSON.parse(await readBody(req) || '{}') as Record<string, unknown>
          // Only `true` is meaningful today; keep the body shape so a future
          // reset (suppressed: false) needs no new route.
          if (body.suppressed !== true) {
            sendJson(res, 400, { error: 'suppressed: true is required' })
            return
          }
          service.suppressOnboarding()
          sendJson(res, 200, { ok: true })
          return
        }
      }

      if (req.method === 'GET' && pathname === `${AUTH_ROUTE_PREFIX}/config`) {
        // `subscriptionOrigin` is the SAME resolved HQ_AI_ENV value as the
        // usage endpoint; the browser half uses it to build the host-dialog
        // URL instead of hardcoding gen.eda.cn.
        sendJson(res, 200, {
          hostMode: service.hostMode,
          subscriptionOrigin: service.subscriptionOrigin,
          // Origin of the resolved balances API — lets the browser build the
          // GEN/ERC active-subscription calls without hardcoding eda.cn.
          subscriptionApiBaseUrl: service.subscriptionApiBaseUrl,
          // Full profile URL (path included) resolved from the same HQ_AI_ENV;
          // null in standalone → the browser keeps lib.ts's PROD default.
          profileUrl: service.profileUrl,
        })
        return
      }

      if (req.method === 'GET' && pathname === `${AUTH_ROUTE_PREFIX}/user-info`) {
        // Rich profile (nickname + headimage) for the sidebar when the host
        // session carries only {token, userId} — e.g. host mode under kicad.
        // The token is resolved by the node half (host → pushed → persisted).
        const token = await service.auth.getAccessToken()
        if (!token) {
          sendJson(res, 200, { userInfo: null })
          return
        }
        const userInfo = await fetchEdaUserProfile(token)
        sendJson(res, 200, { userInfo })
        return
      }

      if (req.method === 'GET' && pathname === `${AUTH_ROUTE_PREFIX}/ai-usage`) {
        // The WebView CANNOT reach this endpoint itself (plain http → ATS +
        // CORS), so the node half performs the call with the credential IT
        // resolved (host → pushed → persisted) — the same shape as /user-info
        // above. The URL itself is resolved by HQ Edge; absent → no call.
        const token = await service.auth.getAccessToken()
        if (!token || !service.subscriptionBalancesUrl) {
          sendJson(res, 200, { usage: null })
          return
        }
        const controller = new AbortController()
        const onClose = () => controller.abort()
        res.on('close', onClose)
        let usage: AiUsage | null
        try {
          usage = await fetchAiUsage(
            token,
            service.subscriptionBalancesUrl,
            globalThis.fetch.bind(globalThis),
            { signal: controller.signal },
          )
        } finally {
          res.off('close', onClose)
        }
        sendJson(res, 200, { usage })
        return
      }

      // Acknowledged reset-grant baseline. Node-owned file, not browser
      // storage: each DSH launch binds a new loopback port (new origin), so
      // `localStorage` cannot remember that the reminder was already seen.
      if (pathname === `${AUTH_ROUTE_PREFIX}/reset-grants/record`) {
        if (req.method === 'GET') {
          sendJson(res, 200, { record: service.getResetGrantRecord() })
          return
        }
        if (req.method === 'POST') {
          const body = JSON.parse(await readBody(req) || '{}') as Record<string, unknown>
          const count = body.count
          if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
            sendJson(res, 400, { error: 'a non-negative integer count is required' })
            return
          }
          service.setResetGrantRecord(count)
          sendJson(res, 200, { ok: true })
          return
        }
      }

      if (req.method === 'GET' && pathname === `${AUTH_ROUTE_PREFIX}/reset-grants`) {
        // Same origin + credential resolution as /ai-usage: the node half
        // owns the upstream call, the browser reads a same-origin route.
        const token = await service.auth.getAccessToken()
        if (!token || !service.subscriptionApiBaseUrl) {
          sendJson(res, 200, { grants: null })
          return
        }
        const controller = new AbortController()
        const onClose = () => controller.abort()
        res.on('close', onClose)
        let grants: ResetGrantsView | null
        try {
          grants = await fetchResetGrants(
            token,
            service.subscriptionApiBaseUrl,
            globalThis.fetch.bind(globalThis),
            { signal: controller.signal },
          )
        } finally {
          res.off('close', onClose)
        }
        sendJson(res, 200, { grants })
        return
      }

      if (req.method === 'POST' && pathname === `${AUTH_ROUTE_PREFIX}/reset-grants/use`) {
        const body = JSON.parse(await readBody(req) || '{}') as Record<string, unknown>
        const grantId = typeof body.grantId === 'number'
          && Number.isInteger(body.grantId)
          && body.grantId > 0 ? body.grantId : null
        if (grantId === null) {
          sendJson(res, 400, { ok: false, result: null })
          return
        }
        const token = await service.auth.getAccessToken()
        if (!token || !service.subscriptionApiBaseUrl) {
          sendJson(res, 502, { ok: false, result: null })
          return
        }
        const result = await postResetGrantUse(token, service.subscriptionApiBaseUrl, grantId)
        sendJson(res, result ? 200 : 502, { ok: result !== null, result })
        return
      }

      if (req.method === 'POST' && pathname === `${AUTH_ROUTE_PREFIX}/login`) {
        // Host-mode login: forward to HQ Edge, which asks EDA (KiCad) to open
        // its TriggerLoginDialog. The host answers as soon as the dialog
        // closes, so this route settles promptly on both outcomes — the browser
        // half is single-flighted and must never be left holding the promise.
        try {
          await service.auth.login()
        } catch (err) {
          if (err instanceof HostLoginIncompleteError) {
            // A dismissed dialog is the operator's own choice: report it as
            // "still signed out" (401), never as an internal error (500).
            sendJson(res, 401, {
              ok: false,
              authenticated: false,
              reason: err.reason,
              error: err.message,
            })
            return
          }
          throw err
        }
        const user = await service.auth.getUserInfo()
        sendJson(res, 200, { ok: true, authenticated: user !== null, user })
        return
      }

      sendJson(res, 404, { error: 'not found' })
    } catch (err) {
      sendJson(res, 500, { error: 'internal error', detail: String(err) })
    }
  }
}

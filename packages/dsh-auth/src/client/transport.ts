/**
 * Browser→node credential transport over the plugin-owned webServer routes
 * (same-origin; no CORS, no external dependency). This is the chosen Phase 0A
 * browser→host channel — `apiProxy`'s dispatch table is closed, so a
 * plugin-owned `webServer` route is the smallest supported extension point.
 */
import type { AiUsage, AuthTokenPayload, ResetGrantsView, ResetUseResultVO } from './lib.js'

export interface AuthTransport {
  pushSession(info: AuthTokenPayload): Promise<void>
  pushLogout(): Promise<void>
  /**
   * Runtime config resolved by the node half (`/config`):
   * - `hostMode`: whether the plugin runs under an HQ Edge host (in host mode
   *   the browser half's own login UI is suppressed);
   * - `subscriptionOrigin`: the SAME `HQ_AI_ENV`-resolved origin used for the
   *   subscription dialog (null → standalone PROD fallback);
   * - `subscriptionApiBaseUrl`: origin of the resolved balances API, used for
   *   the GEN/ERC active-subscription calls (null → quota unavailable);
   * - `profileUrl`: full「Go to profile」URL from the same resolution (null →
   *   standalone keeps lib.ts's PROD default).
   */
  fetchRuntimeConfig(): Promise<AuthRuntimeConfig>
  /**
   * Whether the launch onboarding wizard was permanently dismissed on THIS PC
   * (`GET /onboarding`). False on any failure — a broken preference must not
   * hide a first-run explanation.
   */
  fetchOnboardingSuppressed(): Promise<boolean>
  /** Persist「never show the launch wizard again」on this PC (`POST /onboarding`). */
  suppressOnboarding(): Promise<void>
  /**
   * Fetch the node half's authoritative session. The node resolves host-mode
   * credentials first (host session → pushed browser session → persisted
   * file), so in host mode this is how the browser half learns the host-owned
   * credential without ever opening the auth.eda.cn iframe.
   */
  fetchSession(): Promise<{ authenticated: boolean; user: HostSessionUser | null }>
  /**
   * Ask the node half to trigger the EDA login dialog through the host.
   * Standalone (no host) must NOT call this — login is the browser iframe
   * there. In host mode the node blocks until the dialog is completed (the
   * host route waits for AuthStateChanged), then the caller re-fetches the
   * session to pick up the fresh credential.
   */
  triggerLogin(): Promise<void>
  /**
   * Fetch the rich eda.cn profile (nickname + headimage) for the current
   * token. The node half resolves the token (host → pushed → persisted) and
   * calls eda.cn; used by the sidebar in host mode when the host session
   * carries only {token, userId} — e.g. host mode under kicad.
   */
  fetchUserInfo(): Promise<EdaUserProfile | null>
  /**
   * Fetch the account's AI usage from the NODE half (`/ai-usage`), which
   * performs the upstream subscription-balances call (endpoint resolved by HQ
   * Edge from `HQ_AI_ENV`) with the `X-Token` header. This half must NOT call
   * that endpoint itself: the TEST endpoint is plain `http`, which the WebView
   * refuses on two independent grounds — App Transport Security and CORS.
   * Null on failure (the sidebar shows「—」).
   */
  fetchAiUsage(): Promise<AiUsage | null>
  /**
   * Pending quota-reset grants from the node half (`/reset-grants`), which
   * performs the upstream `/user-rest/api/ai/reset/my` call with the resolved
   * credential and `HQ_AI_ENV` origin. Null on any failure — the account menu
   * shows「—」instead of a guessed number.
   *
   * Optional so any transport built before this seam (e.g. a test stub or an
   * older harness) still satisfies the interface.
   */
  fetchResetGrants?(): Promise<ResetGrantsView | null>
  /**
   * Consume one pending grant through the node half
   * (`POST /reset-grants/use`, body `{ grantId }`). Returns null when the
   * upstream refused or the payload was unusable; callers re-read the count
   * afterwards regardless of the outcome.
   */
  useResetGrant?(grantId: number): Promise<ResetUseResultVO | null>
  /**
   * Acknowledged reset-grant baseline, stored by the NODE half on this PC
   * (`~/.dsh/auth/reset-grants.json`). `localStorage` cannot hold it: every
   * launch binds a new loopback port, i.e. a new browser origin.
   */
  fetchResetGrantRecord?(): Promise<ResetGrantRecord | null>
  /** Persist the acknowledged reset-grant count through the node half. */
  writeResetGrantRecord?(count: number): Promise<void>
}

/** Node-persisted baseline behind the reset reminder. */
export interface ResetGrantRecord {
  count: number
  time: number
}

/** Minimal session user shape returned by the node `/session` route. */
export interface HostSessionUser {
  id?: string | number
  token?: string
  nickname?: string
  avatar?: string
  expiresAt?: number
}

/** Runtime config served by the node `/config` route. */
export interface AuthRuntimeConfig {
  hostMode: boolean
  /** Absolute http(s) origin; null = standalone (client keeps its default). */
  subscriptionOrigin: string | null
  /** Origin for GEN/ERC quota calls; null = no environment configured. */
  subscriptionApiBaseUrl: string | null
  /** Full profile URL (path kept); null = standalone PROD fallback. */
  profileUrl: string | null
}

/**
 * The EDA host's login dialog closed without yielding a credential.
 *
 * Distinct from a transport failure so UI surfaces can treat "the operator
 * dismissed the dialog" as a normal, non-error outcome.
 */
export class HostLoginDismissedError extends Error {
  constructor() {
    super('host login dialog dismissed')
    this.name = 'HostLoginDismissedError'
  }
}

/** Accept only an absolute http(s) URL; anything else → null. A path is kept. */
function normalizeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim().replace(/\/+$/, '')
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return trimmed
  } catch {
    return null
  }
}

/** Accept only a finite `quotaRemainPercent`; anything else → unavailable. */
function normalizeUsage(value: unknown): AiUsage | null {
  if (value === null || typeof value !== 'object') return null
  const percent = (value as { quotaRemainPercent?: unknown }).quotaRemainPercent
  return typeof percent === 'number' && Number.isFinite(percent)
    ? { quotaRemainPercent: percent }
    : null
}

/** Accept only a finite count and a numeric-or-null pending grant id. */
function normalizeResetGrants(value: unknown): ResetGrantsView | null {
  if (value === null || typeof value !== 'object') return null
  const record = value as { count?: unknown; pendingGrantId?: unknown }
  if (typeof record.count !== 'number' || !Number.isFinite(record.count)) return null
  const id = record.pendingGrantId
  if (id !== null && (typeof id !== 'number' || !Number.isFinite(id))) return null
  return { count: record.count, pendingGrantId: id as number | null }
}

function normalizeResetUse(value: unknown): ResetUseResultVO | null {
  if (value === null || typeof value !== 'object') return null
  const grantId = (value as { grantId?: unknown }).grantId
  return typeof grantId === 'number' && Number.isFinite(grantId)
    ? value as ResetUseResultVO
    : null
}

/** Rich eda.cn profile served by the node `/user-info` route. */
export interface EdaUserProfile {
  nickname?: string
  headimage?: string
  phone?: string
  username?: string
}

export function createWebServerAuthTransport(
  base: string = '/api/v1/huaqiu/auth',
  doFetch: typeof fetch = globalThis.fetch.bind(globalThis),
): AuthTransport {
  return {
    async pushSession(info) {
      const res = await doFetch(`${base}/session`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          token: info.token,
          userId: info.id,
          ...(info.nickname !== undefined ? { nickname: info.nickname } : {}),
          ...(info.avatar !== undefined ? { avatar: info.avatar } : {}),
          ...(info.expiresAt !== undefined ? { expiresAt: info.expiresAt } : {}),
        }),
      })
      if (!res.ok) throw new Error(`auth push failed: HTTP ${res.status}`)
    },
    async pushLogout() {
      const res = await doFetch(`${base}/logout`, { method: 'POST' })
      if (!res.ok) throw new Error(`auth logout push failed: HTTP ${res.status}`)
    },
    async fetchOnboardingSuppressed() {
      try {
        const res = await doFetch(`${base}/onboarding`, {
          method: 'GET',
          headers: { accept: 'application/json' },
        })
        if (!res.ok) return false
        const body = await res.json() as { suppressed?: unknown }
        return body.suppressed === true
      } catch {
        return false
      }
    },
    async suppressOnboarding() {
      const res = await doFetch(`${base}/onboarding`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ suppressed: true }),
      })
      if (!res.ok) throw new Error(`onboarding preference failed: HTTP ${res.status}`)
    },
    async fetchRuntimeConfig() {
      try {
        const res = await doFetch(`${base}/config`, {
          method: 'GET',
          headers: { accept: 'application/json' },
        })
        if (!res.ok) {
          return {
            hostMode: false,
            subscriptionOrigin: null,
            subscriptionApiBaseUrl: null,
            profileUrl: null,
          }
        }
        const body = await res.json() as {
          hostMode?: unknown
          subscriptionOrigin?: unknown
          subscriptionApiBaseUrl?: unknown
          profileUrl?: unknown
        }
        return {
          hostMode: body.hostMode === true,
          subscriptionOrigin: normalizeHttpUrl(body.subscriptionOrigin),
          subscriptionApiBaseUrl: normalizeHttpUrl(body.subscriptionApiBaseUrl),
          profileUrl: normalizeHttpUrl(body.profileUrl),
        }
      } catch {
        // Offline/same-origin failure: fall back to standalone (show the login
        // entrypoint) rather than hiding it — a login UI is never a security
        // regression, but a missing one in standalone would lock the user out.
        return {
          hostMode: false,
          subscriptionOrigin: null,
          subscriptionApiBaseUrl: null,
          profileUrl: null,
        }
      }
    },
    async fetchSession() {
      const res = await doFetch(`${base}/session`, {
        method: 'GET',
        headers: { accept: 'application/json' },
      })
      if (!res.ok) return { authenticated: false, user: null }
      const body = await res.json() as { authenticated?: unknown; user?: unknown }
      const user = body.user && typeof body.user === 'object' ? body.user as HostSessionUser : null
      return { authenticated: body.authenticated === true, user }
    },
    async triggerLogin() {
      const res = await doFetch(`${base}/login`, {
        method: 'POST',
        headers: { accept: 'application/json' },
      })
      // 401 = the operator closed the host dialog without signing in (the node
      // route maps HostLoginIncompleteError to 401). That is a normal outcome,
      // not a transport failure: callers must be able to tell the two apart so
      // a dismissal does not surface as an error banner.
      if (res.status === 401) throw new HostLoginDismissedError()
      if (!res.ok) throw new Error(`auth login trigger failed: HTTP ${res.status}`)
    },
    async fetchUserInfo() {
      try {
        const res = await doFetch(`${base}/user-info`, {
          method: 'GET',
          headers: { accept: 'application/json' },
        })
        if (!res.ok) return null
        const body = await res.json() as { userInfo?: EdaUserProfile | null }
        return body.userInfo ?? null
      } catch {
        return null
      }
    },
    async fetchAiUsage() {
      try {
        const res = await doFetch(`${base}/ai-usage`, {
          method: 'GET',
          headers: { accept: 'application/json' },
        })
        if (!res.ok) return null
        const body = await res.json() as { usage?: unknown }
        return normalizeUsage(body.usage)
      } catch {
        return null
      }
    },
    async fetchResetGrants() {
      try {
        const res = await doFetch(`${base}/reset-grants`, {
          method: 'GET',
          headers: { accept: 'application/json' },
        })
        if (!res.ok) return null
        const body = await res.json() as { grants?: unknown }
        return normalizeResetGrants(body.grants)
      } catch {
        return null
      }
    },
    async useResetGrant(grantId) {
      try {
        const res = await doFetch(`${base}/reset-grants/use`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ grantId }),
        })
        if (!res.ok) return null
        const body = await res.json() as { result?: unknown }
        return normalizeResetUse(body.result)
      } catch {
        return null
      }
    },
    async fetchResetGrantRecord() {
      try {
        const res = await doFetch(`${base}/reset-grants/record`, {
          method: 'GET',
          headers: { accept: 'application/json' },
        })
        if (!res.ok) return null
        const body = await res.json() as { record?: unknown }
        const record = body.record
        if (!record || typeof record !== 'object') return null
        const { count, time } = record as { count?: unknown; time?: unknown }
        if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) return null
        return { count, time: typeof time === 'number' && Number.isFinite(time) ? time : 0 }
      } catch {
        return null
      }
    },
    async writeResetGrantRecord(count) {
      const res = await doFetch(`${base}/reset-grants/record`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ count }),
      })
      if (!res.ok) throw new Error(`reset grant record failed: HTTP ${res.status}`)
    },
  }
}

/**
 * HQ Edge host mode for `dsh-auth`.
 *
 * In standalone DSH, credentials arrive only when the user logs in through the
 * browser (auth.eda.cn iframe → postMessage → `webServer` route →
 * `setCredentials`). That means the node half is empty until a browser tab
 * focuses the card, and every tool returns `needs_auth` in the gap — including
 * across a process restart (the in-memory cache is gone).
 *
 * Host mode removes that gap. When HQ Edge is the host, it already holds the
 * operator-supplied token + user id, and exposes them on a loopback route. The
 * node half fetches them on boot and is authoritative immediately, without
 * waiting for a browser. The browser half is untouched — host mode is *mode*,
 * not API (spec §5/§14).
 *
 * Resolution order inside `getUserInfo()` (spec §6.2):
 *   1. host session   — HQ Edge configured → fetch + cache (TTL)
 *   2. pushed session — what the browser half sent (today's behaviour)
 *   3. persisted file — node-side `~/.dsh/auth/session.json`, written on every set
 *   4. null           → tools return needs_auth
 */

import { getLogger, type PluginLogger } from '@huaqiu/dsh-plugin-log'
import {
  AI_ENV_KEYS,
  PROD_AI_GATEWAY_BASE_URL,
  normalizeGatewayBaseUrl,
  resolveAiEndpoints,
  type AiEndpoints,
} from './gateway.js'

// Lazy so test suites that `vi.mock('@deepseek-ai/dsh-home-paths', …)` before
// the test's TMP constant is initialised don't trigger `dshHomePath('logs')` at
// module-load time. Every site goes through `log()` instead of holding a module
// reference to the logger.
let _log: PluginLogger | null = null
function log(): PluginLogger {
  if (_log === null) _log = getLogger('dsh-auth')
  return _log
}

export interface HuaqiuAuthConfig {
  /** HQ Edge base URL, e.g. "http://localhost:18080". Absent → standalone. */
  hqEdgeBaseUrl?: string
  /** Path on the host; default "/api/v1/auth/token". */
  hostAuthPath?: string
  /** Host endpoint that triggers the EDA login dialog; default "/api/v1/auth/login". */
  hostLoginPath?: string
  /** Host endpoint that requests EDA logout; default "/api/v1/auth/logout". */
  hostLogoutPath?: string
  /** Seconds a host session is reused before re-fetching. Default 300. */
  hostSessionTtlSeconds?: number
  /** Seconds remote token-validation results are cached. Default 60. */
  validationTtlSeconds?: number
  /**
   * OpenAI-compatible Huaqiu AI gateway root. HQ Edge passes the concrete URL
   * resolved from its `HQ_AI_ENV`; standalone DSH resolves it from the same
   * selector (`prod` / `test`) via {@link resolveAiEndpoints}.
   */
  aiGatewayBaseUrl?: string
  /**
   * Which endpoint table produced the gateway URL. Diagnostic only — the
   * browser half never reads `HQ_AI_ENV` (spec §8: the plugin is the single
   * place that inspects these variables).
   */
  aiEnvironment?: 'prod' | 'test'
  /**
   * Subscription balances endpoint (`GET /sub-api/subscriptions/balances/current`).
   * HQ Edge injects the concrete URL; standalone DSH resolves it from
   * `HQ_AI_ENV`, so `/ai-usage` follows the same environment as the gateway.
   * Empty under a host that injected nothing → `/ai-usage` returns null instead
   * of calling a stale/default endpoint.
   */
  subscriptionBalancesUrl?: string
  /**
   * Subscription landing-page origin, from the SAME `HQ_AI_ENV` (overlay > env >
   * preset, standalone only). The browser half builds the GEN/ERC host-dialog
   * URL from it instead of hardcoding gen.eda.cn.
   */
  subscriptionOrigin?: string
  /**
   * Full「Go to profile」URL from the SAME `HQ_AI_ENV` (overlay > env > preset,
   * standalone only). Null → the browser half keeps its own PROD default.
   */
  profileUrl?: string
}

export const DEFAULT_HOST_AUTH_PATH = '/api/v1/auth/token'
export const DEFAULT_HOST_LOGIN_PATH = '/api/v1/auth/login'
export const DEFAULT_HOST_LOGOUT_PATH = '/api/v1/auth/logout'
export const DEFAULT_HOST_TTL_SECONDS = 300
export const DEFAULT_VALIDATION_TTL_SECONDS = 60

/**
 * Resolve the effective config: overlay `config` (highest) > env (safety net
 * for non-supervisor installs) > `HQ_AI_ENV` preset table.
 *
 * The preset table is the STANDALONE default only (see the AI-endpoint block):
 * it is what makes a Desktop build follow `HQ_AI_ENV=test`. Under a host the
 * supervisor's concrete values stay authoritative and an absent injection
 * stays absent.
 */
export function resolveHostConfig(
  config?: Partial<HuaqiuAuthConfig> | null,
  env: NodeJS.ProcessEnv = process.env,
): HuaqiuAuthConfig {
  const baseUrl = config?.hqEdgeBaseUrl
    ?? env.HQ_EDGE_BASE_URL
    ?? ''
  const hostAuthPath = config?.hostAuthPath
    ?? env.HQ_EDGE_AUTH_PATH
    ?? DEFAULT_HOST_AUTH_PATH
  const hostLoginPath = config?.hostLoginPath
    ?? env.HQ_EDGE_LOGIN_PATH
    ?? DEFAULT_HOST_LOGIN_PATH
  const hostLogoutPath = config?.hostLogoutPath
    ?? env.HQ_EDGE_LOGOUT_PATH
    ?? DEFAULT_HOST_LOGOUT_PATH
  const ttlRaw = config?.hostSessionTtlSeconds ?? env.HQ_EDGE_HOST_TTL_SECONDS
  let ttl = DEFAULT_HOST_TTL_SECONDS
  if (typeof ttlRaw === 'number' && Number.isFinite(ttlRaw) && ttlRaw > 0) {
    ttl = ttlRaw
  } else if (typeof ttlRaw === 'string' && ttlRaw.trim().length > 0) {
    const parsed = Number.parseInt(ttlRaw, 10)
    if (Number.isFinite(parsed) && parsed > 0) ttl = parsed
  }
  const vTtlRaw = config?.validationTtlSeconds ?? env.HQ_EDGE_VALIDATION_TTL_SECONDS
  let validationTtlSeconds = DEFAULT_VALIDATION_TTL_SECONDS
  if (typeof vTtlRaw === 'number' && Number.isFinite(vTtlRaw) && vTtlRaw > 0) {
    validationTtlSeconds = vTtlRaw
  } else if (typeof vTtlRaw === 'string' && vTtlRaw.trim().length > 0) {
    const parsed = Number.parseInt(vTtlRaw, 10)
    if (Number.isFinite(parsed) && parsed > 0) validationTtlSeconds = parsed
  }
  // Resolved AI endpoints. One selector decides all of them:
  //   overlay config (what HQ Edge injects) > explicit env URL > `HQ_AI_ENV`
  //   preset table — but the preset table is only consulted STANDALONE.
  // Under a host, an absent injection must stay absent (no endpoint → `/ai-usage`
  // returns null) instead of silently pointing the browser at a default
  // environment the host never chose.
  const ai = resolveAiEndpointsForConfig(config, env)
  const standalone = baseUrl.trim().length === 0
  const nonEmpty = (...values: readonly (string | undefined)[]): string => {
    for (const value of values) {
      if (typeof value === 'string' && value.trim().length > 0) return value.trim()
    }
    return ''
  }
  const subscriptionBalancesUrl = nonEmpty(
    config?.subscriptionBalancesUrl,
    env.HQ_AI_SUBSCRIPTION_BALANCES_URL,
    standalone ? ai.subscriptionBalancesUrl : '',
  )
  const subscriptionOrigin = nonEmpty(
    config?.subscriptionOrigin,
    env.HQ_AI_SUBSCRIPTION_ORIGIN,
    standalone ? ai.subscriptionOrigin : '',
  ).replace(/\/+$/, '')
  const profileUrl = nonEmpty(
    config?.profileUrl,
    env.HQ_AI_PROFILE_URL,
    standalone ? ai.profileUrl : '',
  ).replace(/\/+$/, '')
  return {
    hqEdgeBaseUrl: baseUrl,
    hostAuthPath,
    hostLoginPath,
    hostLogoutPath,
    hostSessionTtlSeconds: ttl,
    validationTtlSeconds,
    subscriptionBalancesUrl,
    subscriptionOrigin,
    profileUrl,
    aiGatewayBaseUrl: ai.gatewayBaseUrl,
    aiEnvironment: ai.environment,
  }
}

/**
 * The effective Huaqiu AI endpoints for this configuration.
 *
 * Precedence: overlay `aiGatewayBaseUrl` (HQ Edge injected a concrete URL) >
 * explicit `HQ_AI_GATEWAY_URL` > the `HQ_AI_ENV` preset table (`prod` /
 * `test`). The overlay value is normalized like every other gateway input:
 * trim/trailing slashes, and the exact retired PROD URL maps to the current
 * PROD gateway. The subscription URLs stay on their own keys above so a host
 * that only injects the gateway still keeps the deployment's other endpoints.
 */
export function resolveAiEndpointsForConfig(
  config?: Partial<HuaqiuAuthConfig> | null,
  env: NodeJS.ProcessEnv = process.env,
): AiEndpoints {
  const resolved = resolveAiEndpoints(env[AI_ENV_KEYS.selector], env, (value) => {
    log().warn('invalid HQ_AI_ENV — falling back to prod', { value })
  })
  const overlayRaw = (config?.aiGatewayBaseUrl ?? '').trim()
  if (overlayRaw.length === 0) return resolved
  return { ...resolved, gatewayBaseUrl: normalizeGatewayBaseUrl(overlayRaw) }
}

/**
 * Target for the host-mode migration of an existing legacy PROD provider row.
 *
 * Only two concrete inputs are trusted: the upgraded supervisor's overlay
 * `aiGatewayBaseUrl`, or a non-blank explicit process `HQ_AI_GATEWAY_URL`.
 * Neither exists under an old HQ Edge plugin set (its overlay predates
 * `aiGatewayBaseUrl`), so the fallback is simply the known current PROD
 * gateway — old host mode never infers TEST from `HQ_AI_ENV` or account URLs
 * and performs no standalone environment seeding. Exact legacy values are
 * normalized to the current PROD URL; arbitrary explicit gateways are kept.
 */
export function resolveHostGatewayMigrationTarget(
  config?: Partial<HuaqiuAuthConfig> | null,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const overlay = (config?.aiGatewayBaseUrl ?? '').trim()
  if (overlay.length > 0) return normalizeGatewayBaseUrl(overlay)
  const explicit = (env[AI_ENV_KEYS.gateway] ?? '').trim()
  if (explicit.length > 0) return normalizeGatewayBaseUrl(explicit)
  return PROD_AI_GATEWAY_BASE_URL
}

export interface HostSession {
  info: ResolvedHostUser
  fetchedAt: number
}

export interface ResolvedHostUser {
  id: string
  token: string
  nickname?: string
  /**
   * The HOST's own verdict on the credential.
   *
   * HQ Edge receives its credential from EDA (`AuthStateChanged`) and reports
   * `authenticated` alongside the token; that verdict is authoritative for host
   * mode. This plugin must not substitute its own guess: the token class EDA
   * hands to HQ Edge is not necessarily known to the public `www.eda.cn`
   * token-validation endpoint, so a remote probe there can answer "not valid"
   * for a credential the operator's own editor considers live.
   */
  authenticated: boolean
  /**
   * Host-side state version (HQ Edge bumps it on every credential replace and
   * clear). A change means "this is a different credential than the one you
   * looked at", which is how a 401-driven invalidation gets undone.
   */
  version?: number
  /** Unix seconds, when the host knows the expiry. */
  expiresAt?: number
}

/**
 * Fetches the host (HQ Edge) session over the loopback `GET` on EVERY call.
 * The GET is in-memory and loopback-cheap, and the DSH browser half polls this
 * resolver every few seconds (client/index.tsx `refreshHost`) — so re-fetching
 * is exactly what makes a host logout (token cleared) become visible within one
 * poll instead of leaving the UI "logged in" until a page reload.
 *
 * Caching rule — **a usable (authenticated) session is NEVER held across a
 * clear**. We fetch fresh each time and drop the cache the moment the host
 * reports no credential (logout / not-yet-logged-in). The only thing the cache
 * is now used for is a TRANSIENT ERROR FALLBACK: if the host is momentarily
 * unreachable we return a recent usable session (within `ttlMs`) rather than
 * spuriously logging the operator out — but never past the TTL, or a stale
 * fallback would mask a real logout that happened while the host was down.
 */
export class HostSessionResolver {
  private cache: HostSession | null = null

  constructor(
    readonly baseUrl: string,
    readonly path: string,
    readonly ttlMs: number,
    private readonly doFetch: typeof fetch = globalThis.fetch.bind(globalThis),
  ) {}

  /** Host mode is active iff a base URL was configured. */
  get enabled(): boolean {
    return this.baseUrl.length > 0
  }

  async resolve(): Promise<ResolvedHostUser | null> {
    if (!this.enabled) return null
    const now = Date.now()
    const url = `${this.baseUrl}${this.path}`
    let info: ResolvedHostUser | null = null
    let status: number | null = null
    try {
      const res = await this.doFetch(url, {
        method: 'GET',
        headers: { accept: 'application/json' },
      })
      status = res.status
      if (res.ok) {
        const data = await res.json() as Record<string, unknown>
        info = normalizeHostUser(data)
      }
    } catch (err) {
      // Network error: the host is momentarily unreachable. Fall back to a
      // RECENT usable cache so a transient blip does not log the operator out —
      // but only within the TTL window, or a stale fallback would mask a real
      // logout that happened while the host was down.
      log().warn('host session fetch failed', { url, error: String(err) })
      if (this.cache !== null && now - this.cache.fetchedAt < this.ttlMs) {
        return this.cache.info
      }
      return null
    }
    if (info !== null && info.authenticated) {
      this.cache = { info, fetchedAt: now }
      // Never log the credential itself — id/version are enough to correlate
      // this plugin with the HQ Edge log line that served it.
      log().debug('host session resolved', {
        url,
        status,
        userId: info.id,
        version: info.version ?? null,
        authenticated: info.authenticated,
      })
      return info
    }
    // Unusable (unreachable, unparseable, or the host says it has no
    // credential — including a logout that just cleared the token). Drop the
    // cache so the very next call re-asks the host and sees the state flip.
    // We NEVER hold a positive (authenticated) session across a clear: the DSH
    // browser half polls every few seconds and would otherwise miss the logout
    // for the whole TTL and stay "logged in" until a reload (see
    // client/index.tsx refreshHost).
    this.cache = null
    log().info('no usable host session', {
      url,
      status,
      parsed: info !== null,
      hostAuthenticated: info?.authenticated ?? null,
    })
    return null
  }

  /** Drop the cached value so the next `resolve()` re-fetches (reactive invalidation). */
  clear(): void {
    this.cache = null
  }
}

function asId(raw: unknown): string | null {
  if (typeof raw === 'string' && raw.length > 0) return raw
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw)
  return null
}

/**
 * Parse the host route payload into a credential, tolerating key-name drift.
 *
 * HQ Edge answers `GET /api/v1/auth/token` with
 * `{ authenticated, token, userId, version }`. The `authenticated` flag is the
 * host's own verdict and is carried through verbatim; hosts that predate it
 * (or a minimal `{ token, userId }` stub) omit the key, in which case the
 * presence of a usable token+id is taken as the old contract was: authenticated.
 */
export function normalizeHostUser(data: Record<string, unknown>): ResolvedHostUser | null {
  const token = typeof data.token === 'string' && data.token.length > 0
    ? data.token
    : null
  const id = asId(data.userId)
    ?? asId(data.id)
    ?? asId(data.user_id)
  if (!token || !id) return null
  const nickname = typeof data.nickname === 'string' && data.nickname.length > 0
    ? data.nickname
    : undefined
  const authenticated = data.authenticated === undefined ? true : data.authenticated === true
  const version = typeof data.version === 'number' && Number.isFinite(data.version)
    ? data.version
    : undefined
  const expiresAt = typeof data.expiresAt === 'number' && Number.isFinite(data.expiresAt)
    ? data.expiresAt
    : undefined
  return {
    id,
    token,
    authenticated,
    ...(nickname ? { nickname } : {}),
    ...(version !== undefined ? { version } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
  }
}

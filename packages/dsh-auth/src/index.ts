/**
 * `@huaqiu/dsh-auth` — node plugin entry.
 *
 * Provides the `huaqiuAuth` service (capability, not token transport) and
 * mounts the browser→node credential routes on `ctx.webServer`.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { CredentialProvider, CredentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { getLogger, type PluginLogger } from '@huaqiu/dsh-plugin-log'
import type { AiEndpoints } from './gateway.js'
import { optionalServerHostOf } from '@huaqiu/dsh-plugin-utils/server'
import { resolveNewApiSource, type NewApiHeaderContext } from './newapi-source.js'
import {
  DEFAULT_HOST_AUTH_PATH,
  resolveAiEndpointsForConfig,
  resolveHostConfig,
  resolveHostGatewayMigrationTarget,
  type HuaqiuAuthConfig,
} from './host.js'
import {
  HuaqiuApiKeySync,
  HUAQIU_API_KEY_REF,
  type CredentialStore,
  type VolatileCredentialStore,
} from './apiKeySync.js'
import { HuaqiuStandaloneCredentialBridge } from './standaloneCredentials.js'
import {
  ensureHuaqiuGatewayProvider,
  migrateHuaqiuGatewayProvider,
  type ProviderLogger,
  type SettingsPort,
} from './provider.js'
import { InMemoryHuaqiuAuthService, type HuaqiuAuthService } from './service.js'
import { AUTH_ROUTE_PREFIX, createAuthHandler } from './routes.js'

const log = getLogger('dsh-auth')

/**
 * How many 500 ms retries the gateway settings maintenance makes while the
 * `llm-pi-ai` row is still mounting (see the settings effect in `apply`).
 * Shared by standalone provisioning and the HQ Edge host-mode migration.
 */
const SEED_RETRIES = 40

export type { HuaqiuAuthApi, HuaqiuAuthService, HuaqiuUserInfo } from './service.js'
export { InMemoryHuaqiuAuthService } from './service.js'
export { AUTH_ROUTE_PREFIX, createAuthHandler, type AuthHandler } from './routes.js'
export {
  DEFAULT_HUAQIU_API_KEY_SYNC_MS,
  HuaqiuApiKeySync,
  HUAQIU_API_KEY_REF,
  type CredentialStore,
} from './apiKeySync.js'
export { HuaqiuStandaloneCredentialBridge } from './standaloneCredentials.js'
export {
  AI_ENV_KEYS,
  HUAQIU_AI_API_KEY_REF,
  HUAQIU_WORKBENCH_AUTO_MODEL_ID,
  HUAQIU_AI_PROVIDER_ID,
  LEGACY_PROD_AI_GATEWAY_BASE_URL,
  PROD_AI_GATEWAY_BASE_URL,
  joinEndpointUrl,
  managedGatewayBaseUrls,
  normalizeGatewayBaseUrl,
  parseAiEnvironment,
  resolveAiEndpoints,
  trimGatewayBaseUrl,
  type AiEndpoints,
  type AiEnvironment,
} from './gateway.js'
export {
  DEFAULT_MODEL_SETTINGS_NS,
  PROVIDER_SETTINGS_NS,
  ensureHuaqiuGatewayProvider,
  huaqiuProviderEntry,
  isManagedGatewayBaseUrl,
  migrateHuaqiuGatewayProvider,
  type HostGatewayMigrationAction,
  type ProviderAction,
  type SettingsPort,
} from './provider.js'
export {
  resolveAiEndpointsForConfig,
  resolveHostGatewayMigrationTarget,
} from './host.js'
export type { HuaqiuAuthConfig } from './host.js'

export const name = '@huaqiu/dsh-auth'
export const inject = ['webServer'] as const

declare module '@deepseek-ai/cordis' {
  interface Context {
    huaqiuAuth: HuaqiuAuthService
  }
}

/**
 * @param ctx cordis context
 * @param config overlay `config` (hq-edge supervisor injects `hqEdgeBaseUrl`
 *   here). When present with a base URL, the plugin runs in HQ Edge host mode:
 *   the node half fetches the credential from HQ Edge instead of waiting for a
 *   browser login. Env (`HQ_EDGE_BASE_URL` …) is the fallback for installs
 *   without a supervisor (spec §6.4).
 */
export function apply(ctx: Context, config?: Partial<HuaqiuAuthConfig>): void {
  // The single most useful line when a harness upgrade "loses" the credential:
  // it proves whether the overlay `config` still reached `apply(ctx, config)`.
  // When `hostMode` is false under HQ Edge, the endpoint was not delivered and
  // every tool will report `needs_auth` no matter what the browser does.
  log.info('applying dsh-auth node half', {
    hasConfig: config != null,
    configKeys: config != null ? Object.keys(config) : [],
    hqEdgeBaseUrl: config?.hqEdgeBaseUrl ?? null,
  })

  const service = new InMemoryHuaqiuAuthService(config)
  ctx.effect(() => ctx.provide('huaqiuAuth', service))

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: AUTH_ROUTE_PREFIX,
    handler: createAuthHandler(service),
  }))

  // Host mode: mirror the operator token into the DSH credential reference
  // `HUAQIU_API_KEY` so the bundled `huaqiu` AI provider can resolve it per
  // request (task huaqiu-ai-gateway §5). The sync re-fetches the loopback
  // token endpoint on an immediate round plus a 5 s non-overlapping poll.
  //
  // Standalone (no HQ Edge — the Desktop distribution): the credential arrives
  // as a browser push, so a change-driven bridge mirrors it instead, and the
  // gateway provider itself is seeded into `llm-pi-ai`'s settings section from
  // the same `HQ_AI_ENV` (prod / test) table HQ Edge uses. Both paths end with
  // the SAME shape: `HUAQIU_API_KEY` set in memory → `huaqiu / auto-model`
  // usable after login, no restart and no manual key entry.
  const resolved = resolveHostConfig(config)
  const storeProvider = (): CredentialStore | null => {
    const credentials = ctx.get('credentials') as
      | (CredentialProvider & Partial<VolatileCredentialStore>)
      | undefined
    if (credentials === undefined) return null
    const store: CredentialStore & Partial<VolatileCredentialStore> = {
      set: (ref, value) => credentials.set(ref as CredentialRef, value),
      unset: (ref) => credentials.unset(ref as CredentialRef),
    }
    if (typeof credentials.setVolatile === 'function') {
      store.setVolatile = (ref, value) => credentials.setVolatile!(ref as CredentialRef, value)
      store.unsetVolatile = (ref) => credentials.unsetVolatile!(ref as CredentialRef)
    }
    return store
  }
  const syncLog = {
    debug: (msg: string, ctx2?: Record<string, unknown>) => log.debug(msg, ctx2),
    info: (msg: string, ctx2?: Record<string, unknown>) => log.info(msg, ctx2),
    warn: (msg: string, ctx2?: Record<string, unknown>) => log.warn(msg, ctx2),
  }

  if (service.hostMode) {
    ctx.effect(() => {
      const sync = new HuaqiuApiKeySync(
        resolved.hqEdgeBaseUrl ?? '',
        resolved.hostAuthPath ?? DEFAULT_HOST_AUTH_PATH,
        // Lazy per-round resolution: the `credentials` service may not be
        // activated yet while this plugin boots (activation order). Direct
        // `ctx.credentials` property access would throw "cannot get property
        // ... without inject" in that window; `ctx.get('credentials')`
        // returns undefined instead, so the round is skipped and the next
        // poll retries once the service is live (self-healing, no restart).
        //
        // The store prefers the mounted provider's in-memory `setVolatile`
        // channel when it exists, so the HQ Edge token mirrors into RAM only —
        // no `.credentials.yaml` write, no cross-process lock. When the mounted
        // provider predates that channel the durable `set`/`unset` fallback is
        // used (the previous persistent behavior).
        storeProvider,
        syncLog,
      )
      sync.start()
      return () => sync.dispose()
    })
  } else {
    // Browser login → `HUAQIU_API_KEY` (in memory).
    //
    // Mounted under `inject(['credentials'])` rather than immediately: this
    // `apply()` runs as soon as `webServer` exists, while the credentials
    // provider — a `Service` whose async init reads `.credentials.yaml` — can
    // still be activating, and `ctx.get('credentials')` answers `undefined`
    // until its fiber is ACTIVE. After a DSH restart the bridge's initial
    // read is the ONLY chance to restore the mirror (the browser half just
    // reads `/session`; it never pushes again), so a mount that raced
    // activation left the operator signed in but every turn failing
    // `MISSING_CREDENTIAL` until the next manual login.
    ctx.inject(['credentials'], (scoped) => {
      scoped.effect(() => {
        const bridge = new HuaqiuStandaloneCredentialBridge(service.auth, storeProvider, syncLog)
        bridge.start()
        return () => bridge.dispose()
      })
    })
  }

  // Gateway settings maintenance — mounted in BOTH credential modes.
  //
  // Standalone: seed the `huaqiu` provider + default model from `HQ_AI_ENV`
  // and re-point a managed gateway. HQ Edge host mode: migration-only — repair
  // a persisted legacy PROD provider row through the same settings seam so an
  // updated plugin can migrate an install whose old HQ Edge executable still
  // writes the retired URL (and does so again on every restart). Host mode
  // never seeds a provider/default model (HQ Edge owns those and uses
  // `auto-model`), and a TEST or custom provider is left alone.
  //
  // The rows must already be mounted before their settings sections can be
  // edited: `describe()` only reports ACTIVE entries, and this plugin
  // activates before `llm-pi-ai` in the composed tree. So the work waits for
  // the loader to settle and retries until the row appears (bounded), instead
  // of racing the composition and silently doing nothing.
  ctx.inject(['settings'], (scoped) => {
    const settings = (scoped as unknown as { settings?: SettingsPort }).settings
    if (settings === undefined) return
    const hostMigrationTarget = service.hostMode
      ? resolveHostGatewayMigrationTarget(config)
      : null
    const endpoints = service.hostMode ? null : resolveAiEndpointsForConfig(config)
    scoped.effect(() => {
      let disposed = false
      const timers = new Set<ReturnType<typeof setTimeout>>()
      const schedule = (fn: () => void): void => {
        const timer = setTimeout(() => {
          timers.delete(timer)
          if (!disposed) fn()
        }, 500)
        timers.add(timer)
      }
      const attempt = (tryNumber: number): void => {
        if (disposed) return
        const work = hostMigrationTarget !== null
          ? migrateHuaqiuGatewayProvider(settings, hostMigrationTarget, log as unknown as ProviderLogger)
              .then(action => action === 'skipped-no-pi-ai-row')
          : ensureHuaqiuGatewayProvider(settings, endpoints!, log as unknown as ProviderLogger)
              .then(action => action === 'skipped-no-pi-ai-row')
        void work
          .then((rowMissing) => {
            // Rows still mounting: try again shortly. Any other outcome is
            // final — either it reconciled/wrote, or the composition has no
            // gateway (or the write was rejected and already warned about).
            if (rowMissing && tryNumber < SEED_RETRIES) schedule(() => attempt(tryNumber + 1))
          })
          .catch((error: unknown) => {
            // Maintenance is best-effort: a composition without the two rows
            // simply has no gateway to offer, and must never fail the boot.
            log.warn('huaqiu gateway settings maintenance skipped', { error: String(error) })
          })
      }
      attempt(0)
      return () => {
        disposed = true
        for (const timer of timers) clearTimeout(timer)
        timers.clear()
      }
    })
  })

  // This inference-only seam excludes discovery and all unrelated HTTP calls.
  const newApiHeaders = ctx as unknown as NewApiHeaderContext
  newApiHeaders.on('llm-pi-ai/request-headers', (request, headers, next) => {
    if (request.provider !== 'huaqiu') return next()
    const edge = ctx.get('hqEdge') as { context?: { getTargetHost?(): string } } | undefined
    const source = resolveNewApiSource(
      service.hostMode,
      optionalServerHostOf({ get: name => ctx.get(name) })?.deployment,
      edge?.context?.getTargetHost?.(),
    )
    if (source !== undefined) headers.set('X-Client-Source', source)
    return next()
  })

  // Register the managed Huaqiu route with the harness admission/circuit seam
  // in BOTH standalone desktop and HQ Edge host mode. The service is provided
  // by `llm-retry`; if that plugin is absent the registration is skipped
  // without affecting boot. Host mode resolves its endpoint from the injected
  // overlay / explicit env (falling back to the managed PROD gateway), while
  // standalone uses the `HQ_AI_ENV` endpoint table.
  const admissionEndpoint = resolveHuaqiuAdmissionEndpoint(service.hostMode, config)
  ctx.inject(['llmAdmission'], (scoped) => {
    const admission = (scoped as unknown as { llmAdmission?: LlmAdmissionView }).llmAdmission
    if (admission === undefined) return
    scoped.effect(() => admission.registerRoute(createHuaqiuAdmissionPolicy({ gatewayBaseUrl: admissionEndpoint })))
  })

  log.info('dsh-auth node half ready', { routes: AUTH_ROUTE_PREFIX, hostMode: service.hostMode })

  // React to a LIVE failed Huaqiu request, not to the durable turn/end node:
  // Cordis events are in-memory and are not replayed when a session is restored,
  // so reopening DSH can never pop the native login dialog for an old failure.
  // The harness owns the `agent/request-error` event typings and dsh-auth does
  // not depend on them, so register through the narrow structural view below.
  ;(ctx as unknown as {
    on(event: 'agent/request-error', listener: RequestErrorListenerView): unknown
  }).on('agent/request-error', createHuaqiuMissingCredentialLoginListener(service))
}

/**
 * Narrow structural view of the harness `agent/request-error` waterfall. Only
 * the fields this plugin reads are modelled; the real payload also carries
 * `agent`, `turn`, `step`, `retryPolicy` and a required `signal`.
 */
export interface RequestErrorPayloadView {
  readonly provider: string
  readonly failure: { readonly code: string }
  readonly signal?: AbortSignal
}

export type RequestErrorActionView = { readonly kind: 'retry' } | undefined

export type RequestErrorListenerView = (
  payload: RequestErrorPayloadView,
  next: () => Promise<RequestErrorActionView>,
) => Promise<RequestErrorActionView>

/** Narrow structural view of the harness process-local admission service. */
export interface LlmAdmissionView {
  registerRoute(policy: HuaqiuAdmissionPolicyView): () => void
}

export interface HuaqiuAdmissionPolicyView {
  readonly provider: string
  readonly endpoint?: string
  readonly maxConcurrent?: number
  readonly maxAdmissionWaitMs?: number
  readonly circuit?: Readonly<Record<string, number>>
}

/**
 * Resolve the managed gateway endpoint used as the admission route identity.
 * Host mode trusts the injected overlay / explicit env / managed PROD target;
 * standalone resolves through the shared `HQ_AI_ENV` table.
 * @param hostMode - whether the plugin runs under an HQ Edge host.
 * @param config - plugin overlay configuration.
 * @returns normalized managed gateway base URL.
 */
export function resolveHuaqiuAdmissionEndpoint(
  hostMode: boolean,
  config?: Partial<HuaqiuAuthConfig>,
): string {
  return hostMode
    ? resolveHostGatewayMigrationTarget(config)
    : resolveAiEndpointsForConfig(config).gatewayBaseUrl
}

/**
 * Managed Huaqiu route admission defaults: two simultaneous dispatches per
 * process shared by all callers, a bounded 120s local wait, and the route
 * circuit thresholds from the recovery contract.
 * @param endpoints - resolved gateway endpoint(s) for the active host mode.
 * @returns route policy to register with `llmAdmission`.
 */
export function createHuaqiuAdmissionPolicy(
  endpoints: Pick<AiEndpoints, 'gatewayBaseUrl'>,
): HuaqiuAdmissionPolicyView {
  return {
    provider: 'huaqiu',
    endpoint: endpoints.gatewayBaseUrl,
    maxConcurrent: 2,
    maxAdmissionWaitMs: 120_000,
    circuit: {
      failureThreshold: 3,
      failureWindowMs: 60_000,
      initialCooldownMs: 30_000,
      maxCooldownMs: 120_000,
      recoveryJitterMs: 10_000,
    },
  }
}

/** The slice of `HuaqiuAuthService` the automatic-login hook depends on. */
export interface AutoLoginAuthView {
  readonly hostMode: boolean
  readonly auth: { login(): Promise<void> }
}

/**
 * Build the live-failure login hook. One instance per running DSH process, so
 * `loginInFlight` coalesces simultaneous failures and is cleared once login
 * settles — successfully or otherwise — without ever retrying the model turn.
 */
export function createHuaqiuMissingCredentialLoginListener(
  service: AutoLoginAuthView,
  warn: PluginLogger['warn'] = (message, fields) => log.warn(message, fields),
): RequestErrorListenerView {
  let loginInFlight: Promise<void> | undefined

  return async (payload, next) => {
    // Delegate first: an inner retry policy may own this failure, in which
    // case the dialog must not open and the original action is preserved.
    const action = await next()
    if (action?.kind === 'retry') return action

    if (
      service.hostMode &&
      payload.provider === 'huaqiu' &&
      payload.failure.code === 'MISSING_CREDENTIAL' &&
      payload.signal?.aborted !== true &&
      loginInFlight === undefined
    ) {
      // Fire and forget: the host login route can block for minutes, while the
      // failed turn must close immediately. Catching here keeps a login error
      // from replacing the original LLM failure in the waterfall.
      loginInFlight = service.auth.login()
        .catch((error: unknown) => {
          warn('automatic Huaqiu login failed', { error: String(error) })
        })
        .finally(() => {
          loginInFlight = undefined
        })
    }
    return action
  }
}

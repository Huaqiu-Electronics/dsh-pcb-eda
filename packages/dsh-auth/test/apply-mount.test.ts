/**
 * `apply()` — how the standalone credential bridge is mounted.
 *
 * The regression this guards: `apply()` runs as soon as `webServer` exists,
 * which can be before the `credentials` provider is ACTIVE (its async init
 * reads `.credentials.yaml`). A bridge started in that window could not write,
 * and after a DSH restart nothing ever pushed the credential again — the
 * operator stayed signed in while every turn failed `MISSING_CREDENTIAL`. So
 * the mount must wait for the service (`ctx.inject(['credentials'])`) instead
 * of running immediately.
 */
import { describe, expect, it, vi, afterEach } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../src/index.js'
import { HuaqiuApiKeySync } from '../src/apiKeySync.js'
import { HuaqiuStandaloneCredentialBridge } from '../src/standaloneCredentials.js'
import {
  LEGACY_PROD_AI_GATEWAY_BASE_URL,
  PROD_AI_GATEWAY_BASE_URL,
} from '../src/gateway.js'
import {
  DEFAULT_MODEL_SETTINGS_NS,
  PROVIDER_SETTINGS_NS,
  type SettingsDescriptorView,
  type SettingsPort,
} from '../src/provider.js'

const { loggerMock } = vi.hoisted(() => ({
  loggerMock: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}))
vi.mock('@huaqiu/dsh-plugin-log', () => ({ getLogger: () => loggerMock }))

// Isolate the persisted-session directory: the bridge's initial read falls back
// to `~/.dsh/auth/session.json`, which must never be this machine's real one.
const TMP = mkdtempSync(join(tmpdir(), 'dsh-auth-apply-test-'))
vi.mock('@deepseek-ai/dsh-home-paths', () => ({ dshHomePath: () => TMP }))

/** One `ctx.inject(deps, callback)` registration, replayable by the test. */
interface Injection {
  readonly deps: readonly string[]
  run(context: FakeContext): void
}

interface FakeContext {
  effect(run: () => void | (() => void)): () => void
  provide(name: string, value: unknown): () => void
  get(name: string): unknown
  inject(deps: readonly string[], callback: (context: FakeContext) => void): unknown
  on(): () => void
  webServer: { register(): () => void }
  settings?: SettingsPort
  readonly services: Map<string, unknown>
  readonly injections: Injection[]
  readonly disposers: (() => void)[]
}

/**
 * A context with just the surface `apply()` uses.
 *
 * `effect()` runs its callback immediately (cordis semantics) and keeps the
 * returned disposer; `inject()` only records, so the test decides when the
 * injected service "becomes available".
 */
function fakeContext(): FakeContext {
  const services = new Map<string, unknown>()
  const injections: Injection[] = []
  const disposers: (() => void)[] = []
  const context: FakeContext = {
    services,
    injections,
    disposers,
    effect(run) {
      const disposer = run()
      if (typeof disposer === 'function') disposers.push(disposer)
      return () => {}
    },
    provide(name, value) {
      services.set(name, value)
      return () => services.delete(name)
    },
    get(name) {
      return services.get(name)
    },
    inject(deps, callback) {
      injections.push({ deps, run: callback })
      return {}
    },
    on: () => () => {},
    webServer: { register: () => () => {} },
  }
  return context
}

function credentialStore(value = vi.fn().mockResolvedValue(undefined)) {
  return {
    set: value,
    unset: value,
    setVolatile: value,
    unsetVolatile: value,
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  loggerMock.debug.mockReset()
  loggerMock.info.mockReset()
  loggerMock.warn.mockReset()
})

/** Let queued promise callbacks settle without relying on real timers. */
async function flushMicrotasks(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await Promise.resolve()
}

function providerRow(providers: Record<string, unknown>, revision = 0): SettingsDescriptorView {
  return {
    ns: PROVIDER_SETTINGS_NS,
    value: { providers },
    user: { providers },
    revision,
  }
}

function defaultRow(): SettingsDescriptorView {
  return {
    ns: DEFAULT_MODEL_SETTINGS_NS,
    value: { provider: 'huaqiu', model: 'auto-model' },
    user: { provider: 'huaqiu', model: 'auto-model' },
    revision: 0,
  }
}

/** Settings store whose provider row can be read/updated and externally rewritten. */
function settingsStore(initialProviders: Record<string, unknown>) {
  let providers = initialProviders
  let revision = 0
  const update = vi.fn(async (ns: string, patch: object, expectedRevision?: number) => {
    if (expectedRevision !== undefined && expectedRevision !== revision) {
      const error = new Error('conflict') as Error & { code?: string }
      error.code = 'SETTINGS_CONFLICT'
      throw error
    }
    if (ns === PROVIDER_SETTINGS_NS) {
      const incoming = (patch as { providers: Record<string, Record<string, unknown>> }).providers
      const next = { ...providers }
      for (const [key, value] of Object.entries(incoming)) {
        next[key] = { ...(next[key] as Record<string, unknown>), ...value }
      }
      providers = next
      revision += 1
    }
  })
  const settings: SettingsPort = {
    describe: () => [providerRow(providers, revision), defaultRow()],
    update,
  }
  return {
    settings,
    update,
    get providers() { return providers },
    overwrite(next: Record<string, unknown>) {
      providers = next
      revision += 1
    },
  }
}

function runSettingsInjection(ctx: FakeContext): void {
  const injection = ctx.injections.find(entry => entry.deps.includes('settings'))
  expect(injection).toBeDefined()
  injection!.run(ctx)
}

describe('apply() mounting the standalone bridge', () => {
  it('waits for the credentials service instead of running the bridge immediately', () => {
    const start = vi.spyOn(HuaqiuStandaloneCredentialBridge.prototype, 'start').mockImplementation(() => {})
    const ctx = fakeContext()
    apply(ctx as never, {})

    const injection = ctx.injections.find(entry => entry.deps.includes('credentials'))
    expect(injection).toBeDefined()
    // Nothing has been mirrored yet: the service is not there.
    expect(start).not.toHaveBeenCalled()

    ctx.services.set('credentials', credentialStore())
    injection!.run(ctx)
    expect(start).toHaveBeenCalledTimes(1)

    for (const dispose of ctx.disposers) dispose()
  })

  it('mounts exactly one bridge for the whole plugin lifetime', () => {
    const start = vi.spyOn(HuaqiuStandaloneCredentialBridge.prototype, 'start').mockImplementation(() => {})
    const ctx = fakeContext()
    apply(ctx as never, {})
    const injections = ctx.injections.filter(entry => entry.deps.includes('credentials'))
    expect(injections).toHaveLength(1)

    ctx.services.set('credentials', credentialStore())
    injections[0]!.run(ctx)
    // A second mount would double-subscribe the auth signal and double-write.
    expect(start).toHaveBeenCalledTimes(1)

    for (const dispose of ctx.disposers) dispose()
  })

  it('host mode keeps the polling sync and never mounts the standalone bridge', () => {
    const start = vi.spyOn(HuaqiuStandaloneCredentialBridge.prototype, 'start').mockImplementation(() => {})
    const ctx = fakeContext()
    apply(ctx as never, { hqEdgeBaseUrl: 'http://127.0.0.1:9' })

    expect(ctx.injections.some(entry => entry.deps.includes('credentials'))).toBe(false)
    expect(start).not.toHaveBeenCalled()
    for (const dispose of ctx.disposers) dispose()
  })
})


const RECOVERY_DEFAULTS = {
  retryPolicy: {
    mode: 'normal',
    maxRetries: 5,
    retryableCodes: ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'],
    backoff: { initialDelayMs: 1_000, maxDelayMs: 15_000, jitterRatio: 0.2 },
  },
  streamIdleTimeoutMs: 300_000,
  firstOutputTimeoutMs: 120_000,
}

describe('apply() gateway settings maintenance', () => {
  it('host mode migrates a legacy PROD provider through settings, repeatedly, without seeding defaults', async () => {
    const syncStart = vi.spyOn(HuaqiuApiKeySync.prototype, 'start').mockImplementation(() => {})
    const store = settingsStore({
      huaqiu: {
        displayName: '华秋 AI',
        apiKeyEnv: 'HUAQIU_API_KEY',
        api: 'openai-completions',
        baseURL: LEGACY_PROD_AI_GATEWAY_BASE_URL,
        models: [{ id: 'auto-model', name: 'auto-model', contextWindow: 1_000_000 }],
        customKnob: true,
      },
      other: { baseURL: 'https://other.example/v1' },
    })

    // Old HQ Edge overlay: host mode configured, but no aiGatewayBaseUrl field.
    const ctx = fakeContext()
    ctx.settings = store.settings
    apply(ctx as never, { hqEdgeBaseUrl: 'http://127.0.0.1:9' })
    expect(syncStart).toHaveBeenCalledTimes(1)
    expect(ctx.injections.some(entry => entry.deps.includes('settings'))).toBe(true)
    runSettingsInjection(ctx)
    await flushMicrotasks()

    expect(store.update).toHaveBeenCalledTimes(1)
    expect(store.update.mock.calls[0]![0]).toBe(PROVIDER_SETTINGS_NS)
    expect(store.update.mock.calls[0]![1]).toEqual({
      providers: { huaqiu: { baseURL: PROD_AI_GATEWAY_BASE_URL, ...RECOVERY_DEFAULTS } },
    })
    expect(store.update.mock.calls.filter(call => call[0] === DEFAULT_MODEL_SETTINGS_NS)).toHaveLength(0)
    expect(store.providers.huaqiu).toMatchObject({
      displayName: '华秋 AI',
      apiKeyEnv: 'HUAQIU_API_KEY',
      api: 'openai-completions',
      baseURL: PROD_AI_GATEWAY_BASE_URL,
      customKnob: true,
      models: [{ id: 'auto-model', name: 'auto-model', contextWindow: 1_000_000 }],
      ...RECOVERY_DEFAULTS,
    })
    expect(store.providers.other).toEqual({ baseURL: 'https://other.example/v1' })
    for (const dispose of ctx.disposers) dispose()

    // Simulate an old HQ Edge supervisor rewriting the retired URL on restart.
    store.overwrite({
      ...store.providers,
      huaqiu: { ...(store.providers.huaqiu as Record<string, unknown>), baseURL: LEGACY_PROD_AI_GATEWAY_BASE_URL },
    })
    const ctx2 = fakeContext()
    ctx2.settings = store.settings
    apply(ctx2 as never, { hqEdgeBaseUrl: 'http://127.0.0.1:9' })
    runSettingsInjection(ctx2)
    await flushMicrotasks()
    expect(store.update).toHaveBeenCalledTimes(2)
    expect(store.update.mock.calls[1]![1]).toEqual({
      providers: { huaqiu: { baseURL: PROD_AI_GATEWAY_BASE_URL } },
    })
    expect((store.providers.huaqiu as Record<string, unknown>).baseURL).toBe(PROD_AI_GATEWAY_BASE_URL)
    for (const dispose of ctx2.disposers) dispose()
  })

  it('host mode uses an explicit concrete overlay gateway for the migration target', async () => {
    vi.spyOn(HuaqiuApiKeySync.prototype, 'start').mockImplementation(() => {})
    const store = settingsStore({
      huaqiu: { baseURL: `${LEGACY_PROD_AI_GATEWAY_BASE_URL}/` },
    })
    const ctx = fakeContext()
    ctx.settings = store.settings
    apply(ctx as never, {
      hqEdgeBaseUrl: 'http://127.0.0.1:9',
      aiGatewayBaseUrl: 'https://gateway.example.com/api/ai/v1',
    })
    runSettingsInjection(ctx)
    await flushMicrotasks()
    expect(store.update.mock.calls[0]![1]).toEqual({
      providers: { huaqiu: { baseURL: 'https://gateway.example.com/api/ai/v1', ...RECOVERY_DEFAULTS } },
    })
    for (const dispose of ctx.disposers) dispose()
  })

  it('host mode adds recovery defaults without rewriting TEST/custom URLs and never writes when the provider is absent', async () => {
    vi.spyOn(HuaqiuApiKeySync.prototype, 'start').mockImplementation(() => {})
    for (const baseURL of [
      'http://www.fdatasheets.com/user-rest/ai/v1',
      'https://custom.example/v1',
    ]) {
      const store = settingsStore({ huaqiu: { baseURL } })
      const ctx = fakeContext()
      ctx.settings = store.settings
      apply(ctx as never, { hqEdgeBaseUrl: 'http://127.0.0.1:9' })
      runSettingsInjection(ctx)
      await flushMicrotasks()
      expect(store.update).toHaveBeenCalledTimes(1)
      expect(store.update.mock.calls[0]![1]).toEqual({
        providers: { huaqiu: RECOVERY_DEFAULTS },
      })
      expect(store.providers.huaqiu).toMatchObject({ baseURL, ...RECOVERY_DEFAULTS })
      for (const dispose of ctx.disposers) dispose()
    }
    const absent = settingsStore({ other: { baseURL: 'https://other.example/v1' } })
    const ctx = fakeContext()
    ctx.settings = absent.settings
    apply(ctx as never, { hqEdgeBaseUrl: 'http://127.0.0.1:9' })
    runSettingsInjection(ctx)
    await flushMicrotasks()
    expect(absent.update).not.toHaveBeenCalled()
    for (const dispose of ctx.disposers) dispose()
  })

  it('waits for the late-mounted pi-ai row within the bounded retry and disposes its timer', async () => {
    vi.useFakeTimers()
    vi.spyOn(HuaqiuApiKeySync.prototype, 'start').mockImplementation(() => {})
    let rows: SettingsDescriptorView[] = [defaultRow()]
    const update = vi.fn(async (ns: string, patch: object) => {
      if (ns === PROVIDER_SETTINGS_NS) {
        const provider = (patch as { providers: { huaqiu: Record<string, unknown> } })
          .providers.huaqiu
        rows = [providerRow({ huaqiu: provider }), defaultRow()]
      }
    })
    const settings: SettingsPort = {
      describe: () => rows,
      update,
    }
    const ctx = fakeContext()
    ctx.settings = settings
    apply(ctx as never, { hqEdgeBaseUrl: 'http://127.0.0.1:9' })
    runSettingsInjection(ctx)
    await flushMicrotasks()
    expect(update).not.toHaveBeenCalled()

    // The adapter row mounts later: the next bounded retry migrates it.
    rows = [providerRow({ huaqiu: { baseURL: LEGACY_PROD_AI_GATEWAY_BASE_URL } }), defaultRow()]
    await vi.advanceTimersByTimeAsync(500)
    await flushMicrotasks()
    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]![1]).toEqual({
      providers: { huaqiu: { baseURL: PROD_AI_GATEWAY_BASE_URL, ...RECOVERY_DEFAULTS } },
    })
    for (const dispose of ctx.disposers) dispose()

    // Disposal before the retry timer fires leaves no update behind.
    let disposedRows: SettingsDescriptorView[] = [defaultRow()]
    const disposedUpdate = vi.fn(async () => {})
    const ctx2 = fakeContext()
    ctx2.settings = { describe: () => disposedRows, update: disposedUpdate }
    apply(ctx2 as never, { hqEdgeBaseUrl: 'http://127.0.0.1:9' })
    runSettingsInjection(ctx2)
    await flushMicrotasks()
    for (const dispose of ctx2.disposers) dispose()
    disposedRows = [providerRow({ huaqiu: { baseURL: LEGACY_PROD_AI_GATEWAY_BASE_URL } }), defaultRow()]
    await vi.advanceTimersByTimeAsync(1_000)
    await flushMicrotasks()
    expect(disposedUpdate).not.toHaveBeenCalled()
  })

  it('skips safely when the settings service is unavailable', () => {
    vi.spyOn(HuaqiuApiKeySync.prototype, 'start').mockImplementation(() => {})
    const ctx = fakeContext()
    apply(ctx as never, { hqEdgeBaseUrl: 'http://127.0.0.1:9' })
    expect(() => runSettingsInjection(ctx)).not.toThrow()
    for (const dispose of ctx.disposers) dispose()
  })

  it('warns and reports no success when a host-mode write is rejected or remains stale', async () => {
    vi.useFakeTimers()
    vi.spyOn(HuaqiuApiKeySync.prototype, 'start').mockImplementation(() => {})

    // Rejected write.
    const rejectedUpdate = vi.fn(async () => { throw new Error('read-only config') })
    const ctx = fakeContext()
    ctx.settings = {
      describe: () => [providerRow({ huaqiu: { baseURL: LEGACY_PROD_AI_GATEWAY_BASE_URL } })],
      update: rejectedUpdate,
    }
    apply(ctx as never, { hqEdgeBaseUrl: 'http://127.0.0.1:9' })
    runSettingsInjection(ctx)
    await flushMicrotasks()
    expect(rejectedUpdate).toHaveBeenCalledTimes(1)
    expect(loggerMock.warn).toHaveBeenCalledWith(
      'Huaqiu AI gateway migration write was rejected',
      expect.objectContaining({ ns: PROVIDER_SETTINGS_NS }),
    )
    // No indefinite retry after a rejected write.
    await vi.advanceTimersByTimeAsync(5_000)
    await flushMicrotasks()
    expect(rejectedUpdate).toHaveBeenCalledTimes(1)
    for (const dispose of ctx.disposers) dispose()

    // Stale write: update resolves but the effective route is still legacy.
    loggerMock.warn.mockReset()
    const staleUpdate = vi.fn(async () => {})
    const ctx2 = fakeContext()
    ctx2.settings = {
      describe: () => [providerRow({ huaqiu: { baseURL: LEGACY_PROD_AI_GATEWAY_BASE_URL } })],
      update: staleUpdate,
    }
    apply(ctx2 as never, { hqEdgeBaseUrl: 'http://127.0.0.1:9' })
    runSettingsInjection(ctx2)
    await flushMicrotasks()
    expect(staleUpdate).toHaveBeenCalledTimes(1)
    expect(loggerMock.warn).toHaveBeenCalledWith(
      'Huaqiu AI gateway migration write did not take effect',
      expect.objectContaining({ ns: PROVIDER_SETTINGS_NS }),
    )
    for (const dispose of ctx2.disposers) dispose()
  })
})

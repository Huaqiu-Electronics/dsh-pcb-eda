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
import { HuaqiuStandaloneCredentialBridge } from '../src/standaloneCredentials.js'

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
  vi.restoreAllMocks()
})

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

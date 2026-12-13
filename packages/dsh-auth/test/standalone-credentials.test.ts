/**
 * Tests for the standalone credential bridge (`standaloneCredentials.ts`).
 *
 * Contract under test:
 *  - a credential that already exists at boot reaches `HUAQIU_API_KEY` without
 *    waiting for a new login (silent restore / pushed session);
 *  - a bridge that starts before the credentials service is ACTIVE recovers on
 *    its own — after a DSH restart the browser half never pushes again, so a
 *    one-shot miss would leave the operator signed in but every turn failing
 *    MISSING_CREDENTIAL;
 *  - a rejected write is retried, and only a landed write counts as mirrored;
 *  - every push (login, refresh) mirrors the token in memory;
 *  - an unchanged token writes nothing (no store churn);
 *  - logout unsets the reference so the next request fails as
 *    MISSING_CREDENTIAL rather than silently reusing a dead token;
 *  - dispose() stops listening and stops retrying.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  HUAQIU_API_KEY_REF,
  type SyncLogger,
} from '../src/apiKeySync.js'
import {
  HuaqiuStandaloneCredentialBridge,
  type StandaloneAuthPort,
} from '../src/standaloneCredentials.js'

type Listener = (info: { token: string } | null) => void

function fakeAuth(initial: { id: string, token: string } | null) {
  const listeners = new Set<Listener>()
  const auth: StandaloneAuthPort & { push: (token: string | null) => void, listenerCount: () => number } = {
    getUserInfo: vi.fn().mockResolvedValue(initial),
    onAuthStateChanged: vi.fn((listener: Listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }),
    push: (token) => {
      for (const listener of listeners) listener(token === null ? null : { token })
    },
    listenerCount: () => listeners.size,
  }
  return auth
}

function fakeStore() {
  return {
    set: vi.fn().mockResolvedValue(undefined),
    unset: vi.fn().mockResolvedValue(undefined),
    setVolatile: vi.fn().mockResolvedValue(undefined),
    unsetVolatile: vi.fn().mockResolvedValue(undefined),
  }
}

const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() } as unknown as SyncLogger

/** A fresh logger, so an assertion cannot see another test's lines. */
function ownLogger(): SyncLogger & { warn: ReturnType<typeof vi.fn> } {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn() } as unknown as SyncLogger & { warn: ReturnType<typeof vi.fn> }
}

async function flush(times = 4): Promise<void> {
  for (let i = 0; i < times; i += 1) await Promise.resolve()
}

describe('HuaqiuStandaloneCredentialBridge', () => {
  it('mirrors an existing credential at start()', async () => {
    const store = fakeStore()
    const auth = fakeAuth({ id: 'u1', token: 'tok-existing' })
    const bridge = new HuaqiuStandaloneCredentialBridge(auth, () => store, logger)
    bridge.start()
    await flush()
    expect(store.setVolatile).toHaveBeenCalledWith(HUAQIU_API_KEY_REF, 'tok-existing')
    expect(store.set).not.toHaveBeenCalled()
    bridge.dispose()
  })

  it('mirrors a push and skips an unchanged token', async () => {
    const store = fakeStore()
    const auth = fakeAuth(null)
    const bridge = new HuaqiuStandaloneCredentialBridge(auth, () => store, logger)
    auth.push('tok-1')
    await flush()
    expect(store.setVolatile).toHaveBeenCalledTimes(1)
    auth.push('tok-1')
    await flush()
    expect(store.setVolatile).toHaveBeenCalledTimes(1)
    auth.push('tok-2')
    await flush()
    expect(store.setVolatile).toHaveBeenLastCalledWith(HUAQIU_API_KEY_REF, 'tok-2')
    bridge.dispose()
  })

  it('clears the reference on logout', async () => {
    const store = fakeStore()
    const auth = fakeAuth({ id: 'u1', token: 'tok-1' })
    const bridge = new HuaqiuStandaloneCredentialBridge(auth, () => store, logger)
    await bridge.mirror('tok-1')
    auth.push(null)
    await flush()
    expect(store.unsetVolatile).toHaveBeenCalledWith(HUAQIU_API_KEY_REF)
    // Nothing to clear twice.
    auth.push(null)
    await flush()
    expect(store.unsetVolatile).toHaveBeenCalledTimes(1)
    bridge.dispose()
  })

  it('restores the mirror after a restart when the credentials service appears late', async () => {
    // The reported fault: `apply()` runs before the credentials provider is
    // ACTIVE, nothing pushes the credential again after a restart, so the
    // initial read was the only chance — and it used to be lost forever.
    const auth = fakeAuth({ id: 'u1', token: 'tok-restored' })
    let store: ReturnType<typeof fakeStore> | null = null
    const bridge = new HuaqiuStandaloneCredentialBridge(auth, () => store, ownLogger(), {
      delayMs: 2,
      attempts: 50,
    })
    bridge.start()
    await flush()
    expect(auth.getUserInfo).toHaveBeenCalled()

    store = fakeStore()
    await vi.waitFor(() => {
      expect(store!.setVolatile).toHaveBeenCalledWith(HUAQIU_API_KEY_REF, 'tok-restored')
    }, { timeout: 500, interval: 5 })
    expect(store.set).not.toHaveBeenCalled()
    bridge.dispose()
  })

  it('retries a rejected write and only then records the token as mirrored', async () => {
    const log = ownLogger()
    const store = fakeStore()
    store.setVolatile = vi.fn()
      .mockRejectedValueOnce(new Error('store locked'))
      .mockResolvedValue(undefined)
    const auth = fakeAuth({ id: 'u1', token: 'tok-1' })
    const bridge = new HuaqiuStandaloneCredentialBridge(auth, () => store, log, { delayMs: 2, attempts: 5 })
    bridge.start()
    await vi.waitFor(() => {
      expect(store.setVolatile).toHaveBeenCalledTimes(2)
    }, { timeout: 500, interval: 5 })
    expect(store.setVolatile).toHaveBeenLastCalledWith(HUAQIU_API_KEY_REF, 'tok-1')
    expect(log.warn).toHaveBeenCalled()
    // The token now counts as mirrored, so the same push is a no-op.
    auth.push('tok-1')
    await flush(8)
    expect(store.setVolatile).toHaveBeenCalledTimes(2)
    bridge.dispose()
  })

  it('gives up after its attempt budget instead of spinning forever', async () => {
    const log = ownLogger()
    const auth = fakeAuth({ id: 'u1', token: 'tok-1' })
    const bridge = new HuaqiuStandaloneCredentialBridge(auth, () => null, log, { delayMs: 1, attempts: 2 })
    bridge.start()
    await vi.waitFor(() => {
      expect(log.warn).toHaveBeenCalledWith(
        'huaqiu api-key credential not mirrored: the credentials service stayed unavailable',
      )
    }, { timeout: 500, interval: 5 })
    bridge.dispose()
  })

  it('stops listening and stops retrying after dispose()', async () => {
    const store = fakeStore()
    const auth = fakeAuth(null)
    const bridge = new HuaqiuStandaloneCredentialBridge(auth, () => store, logger)
    expect(auth.listenerCount()).toBe(1)
    bridge.dispose()
    expect(auth.listenerCount()).toBe(0)
    auth.push('tok-3')
    await flush()
    expect(store.setVolatile).not.toHaveBeenCalled()
  })

  it('stops the retry timer on dispose()', async () => {
    const provider = vi.fn(() => null)
    const auth = fakeAuth({ id: 'u1', token: 'tok-1' })
    const bridge = new HuaqiuStandaloneCredentialBridge(auth, provider, ownLogger(), {
      delayMs: 5,
      attempts: 100,
    })
    bridge.start()
    await vi.waitFor(() => { expect(provider.mock.calls.length).toBeGreaterThan(1) }, { interval: 2 })
    bridge.dispose()
    // Let an in-flight attempt observe `disposed` before the baseline is read.
    await flush(8)
    const settled = provider.mock.calls.length
    await new Promise(resolve => setTimeout(resolve, 25))
    expect(provider.mock.calls.length).toBe(settled)
  })
})

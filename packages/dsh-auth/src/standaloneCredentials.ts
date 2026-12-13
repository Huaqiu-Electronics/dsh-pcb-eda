/**
 * Standalone (no HQ Edge) mirror of the browser-login credential.
 *
 * Host mode has `HuaqiuApiKeySync`: it polls HQ Edge's loopback token endpoint
 * and mirrors the operator token into `HUAQIU_API_KEY`. A standalone product
 * build (the Desktop distribution) has no such endpoint — the credential
 * arrives the way it always did, as a push from the browser half
 * (`auth.eda.cn` iframe → postMessage → `webServer` route → `setCredentials`).
 *
 * So this bridge subscribes to the auth service's own change signal instead of
 * polling, and does exactly what the host sync does with the value it gets:
 *
 *   - a pushed credential (login / silent restore / token refresh) → mirror its
 *     token into `HUAQIU_API_KEY` through the in-memory credential channel, so
 *     the `huaqiu` provider can resolve it per request without the value ever
 *     reaching `.credentials.yaml`;
 *   - a logout / cleared session → unset the reference;
 *   - an unchanged token → write nothing (no churn on the store).
 *
 * ## Why a retry exists at all
 *
 * Unlike the host sync (a 5 s poll), this bridge is edge-triggered: after DSH
 * restarts there is no login and no push — the browser half only *reads*
 * `/session`, so nothing would ever fire the change signal again. The single
 * read in {@link HuaqiuStandaloneCredentialBridge.start} is therefore the ONLY
 * chance to restore the mirror for an already-signed-in operator, and it runs
 * while the `credentials` provider may still be activating (that provider's
 * async init reads `.credentials.yaml`, so `ctx.get('credentials')` answers
 * `undefined` until its fiber is active).
 *
 * A missed start used to be permanent: the operator stayed signed in (user
 * info and quota calls resolve the persisted session directly), while every
 * turn failed `MISSING_CREDENTIAL` and the Models page said the environment
 * variable was not detected — until the next manual login. So the initial read
 * now retries on a bounded schedule, and a value is only recorded as mirrored
 * AFTER the write succeeded (a failed write must not latch "already done").
 *
 * `apply()` additionally mounts this bridge under `ctx.inject(['credentials'])`,
 * so the mount itself cannot lose that race; the retry covers a provider that
 * appears, disappears (reload) or rejects a write.
 *
 * @module @huaqiu/dsh-auth/standaloneCredentials
 */

import {
  clearVolatile,
  HUAQIU_API_KEY_REF,
  isVolatileStore,
  writeVolatile,
} from './apiKeySync.js'
import type { CredentialStore, CredentialStoreProvider, SyncLogger } from './apiKeySync.js'

/** Delay between mirror attempts while the credentials service is not writable. */
export const MIRROR_RETRY_MS = 250

/** Attempts before giving up (≈ 10 s at {@link MIRROR_RETRY_MS}). */
export const MIRROR_RETRY_LIMIT = 40

/** The slice of `huaqiuAuth.auth` this bridge depends on. */
export interface StandaloneAuthPort {
  /** Current credential (pushed value, else the persisted silent-login one). */
  getUserInfo(): Promise<{ readonly id: string, readonly token: string } | null>
  /** Notifies on every credential change (login, refresh, logout). */
  onAuthStateChanged(listener: (info: { readonly token: string } | null) => void): () => void
}

/** Tuning for the retry schedule; defaults are {@link MIRROR_RETRY_MS} / {@link MIRROR_RETRY_LIMIT}. */
export interface MirrorRetryOptions {
  /** Delay between attempts in milliseconds. */
  readonly delayMs?: number
  /** Attempts before the bridge stops retrying. */
  readonly attempts?: number
}

export class HuaqiuStandaloneCredentialBridge {
  private readonly unsubscribe: () => void
  private readonly delayMs: number
  private readonly maxAttempts: number
  /** Token value the store is known to hold (`null` when known-unset). */
  private lastToken: string | null = null
  /**
   * Newest value the auth service reported. Kept until the store holds it, so
   * a failed write is retried instead of being silently dropped.
   */
  private desired: { readonly token: string | null } | null = null
  /** One write at a time, in reporting order (a slow write cannot outrun a newer one). */
  private chain: Promise<void> = Promise.resolve()
  private timer: ReturnType<typeof setTimeout> | null = null
  private attempts = 0
  private disposed = false

  constructor(
    private readonly auth: StandaloneAuthPort,
    private readonly storeProvider: CredentialStoreProvider,
    private readonly log: SyncLogger,
    retry: MirrorRetryOptions = {},
  ) {
    this.delayMs = retry.delayMs ?? MIRROR_RETRY_MS
    this.maxAttempts = retry.attempts ?? MIRROR_RETRY_LIMIT
    // Subscribe FIRST, then read the current value: a credential pushed
    // between the read and the subscription can then never be missed.
    this.unsubscribe = this.auth.onAuthStateChanged((info) => {
      this.report(info === null ? null : info.token)
    })
  }

  /**
   * Initial synchronization: a credential that already existed when the plugin
   * booted (a pushed login from an earlier page, or the persisted silent-login
   * session) reaches the reference without waiting for the next login.
   *
   * This is the only restore path after a DSH restart, so a failure here is
   * retried rather than left to a push that will never come.
   */
  start(): void {
    this.read()
  }

  dispose(): void {
    this.disposed = true
    this.unsubscribe()
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  /**
   * Mirror one credential value (or its absence) into `HUAQIU_API_KEY`.
   *
   * @returns `true` when the store now holds the requested state, `false` when
   *   it could not be written (no provider yet, or a rejected write) — the
   *   caller is expected to retry.
   */
  async mirror(token: string | null): Promise<boolean> {
    const store = this.storeProvider()
    if (store === null) {
      // The credentials service may still be activating; another attempt is
      // scheduled by the caller. Same self-healing rule as the host sync.
      this.log.debug('huaqiu api-key bridge skipped: credentials service unavailable')
      return false
    }
    if (token !== null && token.length > 0) {
      if (token === this.lastToken) return true
      await writeVolatile(store, HUAQIU_API_KEY_REF, token)
      // Recorded only after the write landed: latching first would turn one
      // failed write into a permanently missing credential.
      this.lastToken = token
      this.log.info('huaqiu api-key credential synced from login', { inMemory: isVolatileStore(store) })
      return true
    }
    if (this.lastToken === null) return true
    await clearVolatile(store, HUAQIU_API_KEY_REF)
    this.lastToken = null
    this.log.info('huaqiu api-key credential cleared after logout', { inMemory: isVolatileStore(store) })
    return true
  }

  /** Read the auth service once; a failure retries on the same schedule. */
  private read(): void {
    void this.auth.getUserInfo()
      .then((info) => this.report(info === null ? null : info.token))
      .catch((error: unknown) => {
        this.log.warn('huaqiu api-key bridge initial sync failed', { error: String(error) })
        this.retryLater(() => this.read())
      })
  }

  /** Record one reported value (or its absence) and apply it. */
  private report(token: string | null): void {
    if (this.disposed) return
    this.desired = { token }
    this.enqueue()
  }

  /** Queue one serialized drain; errors never escape into the auth emitter. */
  private enqueue(): void {
    this.chain = this.chain.then(() => this.drain()).catch((error: unknown) => {
      this.log.warn('huaqiu api-key bridge write failed', { error: String(error) })
    })
  }

  /** Apply the newest reported value; schedule a retry while the store refuses. */
  private async drain(): Promise<void> {
    while (!this.disposed) {
      const desired = this.desired
      if (desired === null) return
      let settled = false
      try {
        settled = await this.mirror(desired.token)
      } catch (error) {
        this.log.warn('huaqiu api-key bridge write failed', { error: String(error) })
      }
      if (this.disposed) return
      // A newer value arrived while this write was in flight: apply that one.
      if (this.desired !== desired) continue
      if (!settled) {
        this.retryLater(() => this.enqueue())
        return
      }
      this.desired = null
      this.attempts = 0
      return
    }
  }

  /** Schedule one bounded retry; never keeps the DSH process alive for it. */
  private retryLater(run: () => void): void {
    if (this.disposed || this.timer !== null) return
    if (this.attempts >= this.maxAttempts) {
      this.log.warn('huaqiu api-key credential not mirrored: the credentials service stayed unavailable')
      return
    }
    this.attempts += 1
    const timer = setTimeout(() => {
      this.timer = null
      if (!this.disposed) run()
    }, this.delayMs)
    if (typeof timer.unref === 'function') timer.unref()
    this.timer = timer
  }
}

/** Re-exported so `index.ts` can build the store provider in one place. */
export type { CredentialStore }

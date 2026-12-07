/**
 * In-memory credential cache (client side). The authoritative copy lives in
 * the NODE half's `~/.dsh/auth/session.json`; browser storage is deliberately
 * not used: every DSH launch binds a new loopback port, i.e. a new browser
 * origin, so anything kept there would not survive a restart.
 */
import type { AuthTokenPayload } from './lib.js'

export interface AuthStorage {
  get(): AuthTokenPayload | null
  set(info: AuthTokenPayload): void
  clear(): void
}

/** Session-scoped cache. Cross-launch restore comes from the node file. */
export function createMemoryAuthStorage(): AuthStorage {
  let current: AuthTokenPayload | null = null
  return {
    get() {
      if (current === null) return null
      // Never hand out an expired token (5-day window parity with auth.eda.cn).
      if (current.expiresAt !== undefined && current.expiresAt * 1000 <= Date.now()) {
        current = null
        return null
      }
      return current
    },
    set(info) { current = info },
    clear() { current = null },
  }
}

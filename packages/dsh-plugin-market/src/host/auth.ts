/**
 * Bridge to the Huaqiu credential the DSH Host already owns.
 *
 * `@huaqiu/dsh-auth` provides `ctx.huaqiuAuth.auth` — a *capability*, not a
 * token transport: it knows whether a credential exists, whether it is still
 * valid, and it can hand the token to code that runs inside the Host. This
 * module is the only place in the plugin that touches that token.
 *
 * There is deliberately no login UI here, no second session store and no
 * separate token cache (spec §7 "Do not create a second Huaqiu login system").
 * The browser half signs in through the existing auth plugin; this half only
 * reads the result, and never exposes it to the renderer.
 *
 * @module @huaqiu/dsh-plugin-market/host/auth
 */
import type { TokenResolver, UserResolver } from './marketplace-client'

/** The part of `ctx.huaqiuAuth` this plugin depends on. */
export interface HuaqiuUserIdentity {
  readonly id: string
  /** Optional display identity; sent percent-encoded, never trusted for auth. */
  readonly nickname?: string
}

export interface HuaqiuAuthApiLike {
  isAuthenticated?(): Promise<boolean>
  getAccessToken?(): Promise<string | null>
  getUserInfo?(): Promise<{ id: string; nickname?: string } | null>
  invalidate?(): void
}

export interface HuaqiuAuthServiceLike {
  readonly auth?: HuaqiuAuthApiLike
}

/** What the plugin asks of the Host's authentication, in one place. */
export interface AuthBridge {
  /** False when the auth plugin is not mounted (yet). */
  readonly available: boolean
  /** Whether a credential exists and is known to be valid. */
  isAuthenticated(): Promise<boolean>
  /** The Host-owned token, or null. Never given to the renderer. */
  token(): Promise<string | null>
  /** The user id (and optional nickname) the Host's credential belongs to. */
  user(): Promise<HuaqiuUserIdentity | null>
  /** Mark the credential stale after a rejected request, keeping it recoverable. */
  invalidate(): void
}

/**
 * Wrap `ctx.huaqiuAuth`.
 *
 * `resolve` is read on every call rather than captured once: cordis services
 * arrive when their provider activates, which may be after this plugin's own
 * `apply` ran. Capturing the service at startup would leave the bridge
 * permanently anonymous on a Host whose auth plugin started second.
 *
 * Every method is defensive: the auth service is a separate bundle that may be
 * disabled, still starting, or a different build. A missing capability reports
 * "not authenticated" instead of throwing, so an unauthenticated Host degrades
 * to a read-only catalog rather than a broken panel.
 */
export function createAuthBridge(resolve: () => HuaqiuAuthServiceLike | undefined): AuthBridge {
  const api = (): HuaqiuAuthApiLike | undefined => resolve()?.auth
  return {
    get available() {
      return api() !== undefined
    },
    async isAuthenticated() {
      const current = api()
      if (current?.isAuthenticated === undefined) return false
      try {
        return (await current.isAuthenticated()) === true
      } catch {
        return false
      }
    },
    async token() {
      const current = api()
      if (current?.getAccessToken === undefined) return null
      try {
        const token = await current.getAccessToken()
        return typeof token === 'string' && token.trim() !== '' ? token : null
      } catch {
        return null
      }
    },
    async user() {
      const current = api()
      if (current?.getUserInfo === undefined) return null
      try {
        const info = await current.getUserInfo()
        if (info === null || typeof info.id !== 'string' || info.id === '') return null
        const nickname = info.nickname !== undefined && info.nickname.trim() !== '' ? info.nickname : undefined
        return { id: info.id, ...(nickname === undefined ? {} : { nickname }) }
      } catch {
        return null
      }
    },
    invalidate() {
      // Capability-level invalidation: the credential is kept so the next
      // validation can recover, unlike a logout which drops it.
      try {
        api()?.invalidate?.()
      } catch {
        // The auth plugin's own state is not this plugin's to repair.
      }
    },
  }
}

/** The token resolver the marketplace client wants. */
export function tokenResolverOf(bridge: AuthBridge): TokenResolver {
  return () => bridge.token()
}

/**
 * The user-id resolver the marketplace client wants.
 *
 * Deployments whose token check only answers "valid / invalid" require the
 * caller to attest who holds the token (`x-huaqiu-user`). The DSH Host owns
 * both values from the same session, so the marketplace client sends them
 * together on authenticated requests; the renderer never sees either.
 */
export function userResolverOf(bridge: AuthBridge): UserResolver {
  return async () => {
    const identity = await bridge.user()
    return identity === null ? null : { id: identity.id, ...(identity.nickname === undefined ? {} : { nickname: identity.nickname }) }
  }
}

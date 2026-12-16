/**
 * Auth client core — the Phase 0A POC logic, factored as a testable factory.
 * `apply()` in index.ts wires this to the real window/document and an in-memory
 * credential cache; the durable session is the node half's session.json.
 */
import {
  AUTH_ORIGIN,
  buildLoginUrl,
  buildSubscriptionUrl,
  fetchSubscriptionQuota,
  handleAuthMessage,
  SUBSCRIPTION_PREFERRED_SIZE,
  type AiUsage,
  type AuthMessageEventLike,
  type AuthTokenPayload,
  type LoginOptions,
  type ResetGrantsView,
  type ResetUseResultVO,
  type SubscriptionQuota,
} from './lib.js'
import { closeLoginDialog, isLoginDialogOpen, openLoginDialog } from './ui/login-dialog.js'
import { closeSubscriptionDialog, isSubscriptionDialogOpen, openSubscriptionDialog } from './ui/subscription-dialog.js'
import type { AuthStorage } from './storage.js'
import type { AuthTransport, ResetGrantRecord } from './transport.js'

export type { ResetGrantRecord } from './transport.js'

export interface AuthClientDeps {
  storage: AuthStorage
  transport: AuthTransport
  /** Strict origin gate; defaults to auth.eda.cn. */
  trustedOrigin?: string
  loginUrl?: string
  windowLike: Pick<Window, 'addEventListener' | 'removeEventListener'>
  documentLike: Pick<Document, 'createElement' | 'body'>
  /**
   * Host-side native dialog opener (wired by the client entry from the lazy
   * `hqEdge` service). In host mode the subscription dialog must be opened by
   * the EDA host through DialogService.OpenUrl (hqEdge.openUrl) — a browser
   * iframe cannot be shown over the host UI. Absent/undefined = the host has
   * no dialog service; `openSubscriptionDialog()` then resolves
   * `host-unavailable` and the caller degrades gracefully.
   */
  openHostDialog?: (url: string, options: {
    title?: string
    size?: { width?: number; height?: number }
    key?: string
  }) => Promise<void>
}

/** Explicit result of {@link AuthClient['auth']['openSubscriptionDialog']}. */
export type SubscriptionDialogOutcome =
  | { readonly status: 'opened' }
  | { readonly status: 'already-open' }
  /** No usable credential; the caller should offer login. */
  | { readonly status: 'signed-out' }
  /** Host mode with no dialog service wired (or nothing to open). */
  | { readonly status: 'host-unavailable' }

export interface AuthClient {
  auth: {
    isAuthenticated(): boolean
    /** HQ Edge host mode: EDA owns the credential; login triggers the EDA dialog. */
    isHostMode(): boolean
    /**
     * Launch-wizard dismissal persisted by the NODE half on this PC
     * (`~/.dsh/auth/onboarding.json`). Browser storage cannot hold it: every
     * launch binds a new loopback port, so the origin changes each time.
     */
    isOnboardingSuppressed(): Promise<boolean>
    /** Persist「never show the launch wizard again」for this PC. */
    suppressOnboarding(): Promise<void>
    getAccessToken(): Promise<string | null>
    getUserInfo(): Promise<AuthTokenPayload | null>
    /**
     * Rich eda.cn profile (nickname + headimage) for the current token. The
     * node half resolves the token and calls eda.cn — used by the sidebar in
     * host mode when the host session carries only {token, userId} (e.g.
     * kicad). Null on failure; the UI degrades to the HQ icon.
     */
    getUserProfile(): Promise<{ nickname?: string; headimage?: string } | null>
    login(options?: LoginOptions): Promise<void>
    /**
     * Open the shared Huaqiu login surface.
     *
     * This is the single public entry point other plugins should call instead
     * of embedding their own auth UI: standalone opens the dsh-auth login
     * dialog (backdrop + card + auth.eda.cn iframe), host mode asks the EDA
     * host to open its own login dialog. Same behaviour as {@link login}; the
     * explicit name makes the intent clear at call sites.
     */
    openLoginDialog(options?: LoginOptions): Promise<void>
    /**
     * Request logout. In host mode this asks the EDA host (through the node
     * half → hq-edge → TriggerLogout) to log out; it never declares the
     * operator logged out locally. Throws when the request is rejected, so
     * the UI keeps showing the authenticated state.
     */
    logout(): Promise<void>
    /**
     * Active subscription quota for one eda.cn product, fetched directly from
     * the environment's subscription API (`/sub-api/subscriptions/active`) —
     * the origin is injected by HQ Edge via the node `/config` route, so this
     * follows `HQ_AI_ENV` and no host is hardcoded. Null on fetch failure /
     * no credential / no configured origin.
     */
    getSubscriptionQuota(productCode: string): Promise<SubscriptionQuota | null>
    /**
     *「Go to profile」URL resolved by HQ Edge from the same `HQ_AI_ENV` (node
     * `/config`). Null in standalone → callers fall back to lib.ts's PROD
     * default via {@link buildProfileUrl}.
     */
    getProfileUrl(): string | null
    /**
     * AI token usage for the signed-in account. Resolved by the NODE half
     * (`GET /api/v1/huaqiu/auth/ai-usage`) — the endpoint is served over plain
     * `http`, which this WebView refuses (App Transport Security + CORS), so the
     * request must not be made from here. Null on fetch failure / no credential,
     * the same one-round-trip shape as {@link getSubscriptionQuota}.
     */
    getAiTokenUsage(): Promise<AiUsage | null>
    /**
     * Pending quota-reset grants for the signed-in account. Resolved by the
     * NODE half (`GET /api/v1/huaqiu/auth/reset-grants`) against the same
     * `HQ_AI_ENV` origin the subscription API uses. Null on fetch failure /
     * no credential — the account menu shows「—」.
     */
    getResetGrants(): Promise<ResetGrantsView | null>
    /**
     * Consume one pending reset grant (`POST /reset-grants/use`). Callers MUST
     * re-read {@link getResetGrants} afterwards, even on failure: the upstream
     * may have consumed the grant before the response was lost. Null on
     * failure; never throws.
     */
    useResetGrant(grantId: number): Promise<ResetUseResultVO | null>
    /** Acknowledged reset-grant baseline read from the node-side file. */
    getResetGrantRecord(): Promise<ResetGrantRecord | null>
    /** Persist the acknowledged reset-grant count on this PC. */
    acknowledgeResetGrants(count: number): Promise<void>
    /**
     * Open the subscription landing page (`gen.eda.cn/subscription` with the
     * token). Host mode: ask the EDA host to open its NATIVE dialog through
     * DialogService.OpenUrl (preferred size 1400×740). Standalone DSH: open
     * the in-app iframe dialog at the same preferred size.
     *
     * Returns an explicit outcome instead of silently no-op'ing: without a
     * credential the caller may open login; without a host dialog service it
     * shows its own fallback copy; when a standalone dialog is already open
     * it is left untouched. Transport/dialog failures reject.
     */
    openSubscriptionDialog(): Promise<SubscriptionDialogOutcome>
    onAuthStateChanged(listener: (info: AuthTokenPayload | null) => void): () => void
  }
  /** Route window 'message' events here. Exposed for direct testing. */
  handleMessageEvent(event: AuthMessageEventLike): void
  /** Re-push persisted credentials on boot (acceptance group D). */
  restore(): Promise<void>
  /** Re-push persisted credentials on demand (heals a reset/absent node half). */
  syncNow(): Promise<void>
  /**
   * Resolve host mode from the node half and, when active, adopt the host-owned
   * session as the browser credential. Resolves `hostMode`; the resolved
   * session is emitted through `onAuthStateChanged` so apps and the HIT cards
   * flip to authenticated without ever opening the auth.eda.cn iframe.
   */
  refreshHost(): Promise<boolean>
  /** Browser→node transport (used to read host mode before UI registration). */
  transport: AuthTransport
  /**
   * Desktop-shell mandatory login: while enabled (and not in host mode),
   * automatically open the login dialog when signed out, reopen it after a
   * logout, and ignore the embed's `close_dialog` message until a credential
   * arrives. The client entry enables this after host-mode resolution when the
   * shell is DSH Desktop.
   */
  setMandatoryLogin(enabled: boolean): void
  dispose(): void
}

export function createAuthClient(deps: AuthClientDeps): AuthClient {
  const trustedOrigin = deps.trustedOrigin ?? AUTH_ORIGIN
  const loginUrl = deps.loginUrl ?? `${AUTH_ORIGIN}/`
  const { storage, transport } = deps
  const listeners = new Set<(info: AuthTokenPayload | null) => void>()

  // Host-mode credential state. In host mode hq-edge owns the session (EDA
  // hands the operator token over on launch) — the node half resolves it and
  // the browser adopts it through `/session`, so the auth gate, the HIT cards
  // and the sidebar all read authenticated without an iframe login.
  let hostMode = false
  let hostSession: AuthTokenPayload | null = null
  let hostSessionLoaded = false
  /**
   * The host login trigger in flight. In host mode `auth.login()` POSTs to the
   * node half, which asks EDA (KiCad) to open its modal dialog and answers only
   * once the user dismisses it. Several surfaces call this (sidebar entry, HIT
   * cards, a click burst from an impatient user), so it is single-flighted:
   * each extra POST would occupy one of the webview's few connections to DSH
   * for the whole dialog, and once that pool is exhausted the next click never
   * reaches the host — which is what "the login button stopped opening the
   * dialog" looks like from the outside.
   */
  let inflightLogin: Promise<void> | null = null
  /**
   * Why the last host-session resolution failed, if it did. Transport errors
   * must NOT masquerade as a healthy `signed-out`: the dialog opener surfaces
   * them as a rejection so callers can show retry copy instead of "sign in".
   */
  let hostResolveError: unknown
  /**
   * Desktop-shell mandatory login (see {@link AuthClient['setMandatoryLogin']}).
   * Disabled by default so DSH Web keeps its optional login behavior.
   */
  let mandatoryLogin = false
  /**
   * Subscription origin resolved by HQ Edge from `HQ_AI_ENV` and served on the
   * node `/config` route. Null in standalone → lib's PROD fallback.
   */
  let subscriptionOrigin: string | null = null
  /**
   * Origin of the resolved subscription-balances API (node `/config`). Null
   * when no environment is configured → GEN/ERC quota calls are skipped.
   */
  let subscriptionApiBaseUrl: string | null = null
  /**
   *「Go to profile」URL resolved by HQ Edge from `HQ_AI_ENV`. Null in
   * standalone → lib.ts keeps its PROD fallback.
   */
  let profileUrl: string | null = null

  const emit = (info: AuthTokenPayload | null): void => {
    for (const listener of listeners) listener(info)
  }
  const closeIframe = (): void => {
    // The dialog module owns the DOM. Tear it down on any close path
    // (token success, logout, close_dialog postMessage, dispose).
    if (isLoginDialogOpen()) closeLoginDialog()
  }
  /**
   * Cross-launch restore. `storage` is only an in-memory cache: the durable
   * copy is the node half's `~/.dsh/auth/session.json`, served by GET /session.
   * One shared promise keeps the first-paint reads from issuing three fetches.
   */
  let restorePromise: Promise<void> | null = null
  const adoptPersistedSession = async (): Promise<AuthTokenPayload | null> => {
    try {
      const session = await transport.fetchSession()
      if (!session.authenticated || !session.user) return null
      const info = normalizeHostUserPayload(session.user)
      if (info) storage.set(info)
      return info
    } catch {
      return null
    }
  }
  /**
   * Open the login dialog (backdrop + centered card + auth.eda.cn iframe).
   *
   * The dialog is ALWAYS transparent (no `transparent` option exists): the
   * embedded doc sets its own root to `background: transparent` (we never
   * send `fill=full`), and the iframe sits inside a host-painted card so
   * Blink's white base canvas never reaches the user. See the long header
   * in `ui/login-dialog.ts` for the full why.
   */
  const openIframe = (options: LoginOptions = {}): void => {
    if (isLoginDialogOpen()) return
    const baseUrl = loginUrl
    openLoginDialog(
      {
        ...(options.lang ? { lang: options.lang } : {}),
        ...(options.theme ? { theme: options.theme } : {}),
      },
      () => {
        // Re-render safety: nothing to do here — the auth client's own state
        // is just the dialog-open boolean, which `isLoginDialogOpen()` reads
        // directly from the dialog module.
        void baseUrl
      },
    )
  }

  /**
   * Adopt the host-owned session as the browser credential (host mode only).
   * Kept synchronous for `isAuthenticated()`'s first-paint fast path — callers
   * that need the resolved payload use `getUserInfo()` / `getAccessToken()`,
   * which await host resolution before returning.
   */
  const resolveHost = async (): Promise<void> => {
    hostSessionLoaded = true
    hostResolveError = undefined
    if (!hostMode) {
      hostSession = null
      return
    }
    try {
      const session = await transport.fetchSession()
      hostSession = session.authenticated ? normalizeHostUserPayload(session.user) : null
    } catch (error) {
      // Host unreachable: stay logged out rather than inventing a session.
      // The error is retained for the dialog opener, which must not report it
      // as a genuine signed-out state.
      hostSession = null
      hostResolveError = error
    }
  }

  /**
   * The one login entry point: standalone opens the shared auth dialog, host
   * mode single-flights the EDA-held login trigger. Both `login()` and
   * `openLoginDialog()` point here so callers cannot drift apart.
   */
  const openLogin = async (options?: LoginOptions): Promise<void> => {
    // Host mode: hq-edge owns the session — ask the host (EDA) to open its
    // own login dialog instead of the auth.eda.cn iframe. The node route
    // blocks until the dialog completes; then re-resolve and emit (only on
    // a real change, so a redundant trigger never re-renders every card).
    if (hostMode) {
      // One trigger per dialog (see `inflightLogin`).
      if (inflightLogin !== null) return inflightLogin
      const attempt = (async (): Promise<void> => {
        const prevToken = hostSession?.token
        await transport.triggerLogin()
        hostSessionLoaded = false
        await resolveHost()
        if (hostSession?.token !== prevToken) emit(hostSession)
      })()
      inflightLogin = attempt.finally(() => {
        inflightLogin = null
      })
      return inflightLogin
    }
    openIframe(options ?? {})
  }

  const auth = {
    // Host mode is STRICT (mirrors the node half): hq-edge is the single
    // source of truth, so a pushed/persisted credential left behind by an
    // earlier standalone login must never report the operator as logged in
    // while the host has no session — that mismatch is exactly how the HIT
    // card reads "logged in" while the tool still gates on needs_auth.
    isAuthenticated: (): boolean => (hostMode ? hostSession !== null : storage.get() !== null),
    isHostMode: (): boolean => hostMode,
    getAccessToken: async (): Promise<string | null> => {
      if (hostMode && !hostSessionLoaded) await resolveHost()
      if (!hostMode && storage.get() === null) await restore()
      return hostMode
        ? (hostSession?.token ?? null)
        : (hostSession?.token ?? storage.get()?.token ?? null)
    },
    getUserInfo: async (): Promise<AuthTokenPayload | null> => {
      if (hostMode && !hostSessionLoaded) await resolveHost()
      if (!hostMode && storage.get() === null) await restore()
      return hostMode ? hostSession : (hostSession ?? storage.get())
    },
    isOnboardingSuppressed: (): Promise<boolean> => transport.fetchOnboardingSuppressed(),
    suppressOnboarding: (): Promise<void> => transport.suppressOnboarding(),
    getUserProfile: async (): Promise<{ nickname?: string; headimage?: string } | null> => {
      if (hostMode && !hostSessionLoaded) await resolveHost()
      if (!(await auth.getAccessToken())) return null
      return transport.fetchUserInfo()
    },
    login: openLogin,
    openLoginDialog: openLogin,
    logout: async (): Promise<void> => {
      if (hostMode) {
        // Host-owned session: ask the EDA host to log out (node half →
        // hq-edge → AuthService.TriggerLogout). Success only means the
        // request was accepted, so re-resolve the host session and emit the
        // HOST's verdict — never a locally invented "logged out". A rejected
        // request throws and leaves `hostSession` (the real state) intact.
        await transport.pushLogout()
        hostSessionLoaded = false
        await resolveHost()
        emit(hostSession)
        return
      }
      storage.clear()
      try {
        await transport.pushLogout()
      } catch {
        /* node may be absent — local state is still cleared */
      }
      // Close BEFORE emitting so a mandatory-login listener reacting to the
      // logout can immediately reopen the dialog without it being torn down.
      closeIframe()
      emit(null)
    },
    getSubscriptionQuota: async (productCode: string): Promise<SubscriptionQuota | null> => {
      if (hostMode && !hostSessionLoaded) await resolveHost()
      const token = await auth.getAccessToken()
      const id = hostMode
        ? (hostSession?.id ?? null)
        : (hostSession?.id ?? storage.get()?.id ?? null)
      if (!token || !id) return null
      return fetchSubscriptionQuota({
        userId: id,
        token,
        productCode,
        ...(subscriptionApiBaseUrl ? { baseUrl: subscriptionApiBaseUrl } : {}),
      })
    },
    getProfileUrl: (): string | null => profileUrl,
    getAiTokenUsage: async (): Promise<AiUsage | null> => {
      if (hostMode && !hostSessionLoaded) await resolveHost()
      // Gate on a credential first: the node route resolves the token itself,
      // so a request without one is a guaranteed-null round trip.
      if (!(await auth.getAccessToken())) return null
      return transport.fetchAiUsage()
    },
    getResetGrants: async (): Promise<ResetGrantsView | null> => {
      if (hostMode && !hostSessionLoaded) await resolveHost()
      // Same credential gate as getAiTokenUsage: the node route resolves the
      // token itself, so a request without one is a guaranteed-null round trip.
      if (!(await auth.getAccessToken())) return null
      return (await transport.fetchResetGrants?.()) ?? null
    },
    useResetGrant: async (grantId: number): Promise<ResetUseResultVO | null> => {
      if (hostMode && !hostSessionLoaded) await resolveHost()
      if (!(await auth.getAccessToken())) return null
      return (await transport.useResetGrant?.(grantId)) ?? null
    },
    getResetGrantRecord: async (): Promise<ResetGrantRecord | null> => {
      // Older transports (test stubs / harnesses) simply have no baseline;
      // treat that as "never acknowledged", same as a missing file.
      return (await transport.fetchResetGrantRecord?.()) ?? null
    },
    acknowledgeResetGrants: async (count: number): Promise<void> => {
      if (!transport.writeResetGrantRecord) return
      await transport.writeResetGrantRecord(count)
    },
    openSubscriptionDialog: async (): Promise<SubscriptionDialogOutcome> => {
      if (hostMode && !hostSessionLoaded) await resolveHost()
      const token = await auth.getAccessToken()
      if (!token) {
        // A failed host resolution is a transport failure, not "signed out".
        if (hostMode && hostResolveError !== undefined) throw hostResolveError
        return { status: 'signed-out' }
      }
      const url = buildSubscriptionUrl({
        token,
        ...(subscriptionOrigin ? { origin: subscriptionOrigin } : {}),
      })
      if (hostMode) {
        // The EDA host owns the UI — open its native dialog. No dialog service
        // means the caller keeps its own affordance and shows fallback copy.
        if (!deps.openHostDialog) return { status: 'host-unavailable' }
        await deps.openHostDialog(url, {
          title: 'Huaqiu EDA subscription',
          size: { width: SUBSCRIPTION_PREFERRED_SIZE.width, height: SUBSCRIPTION_PREFERRED_SIZE.height },
          key: 'hq-subscription-dialog',
        })
        return { status: 'opened' }
      }
      if (isSubscriptionDialogOpen()) return { status: 'already-open' }
      openSubscriptionDialog(url, { size: SUBSCRIPTION_PREFERRED_SIZE })
      return { status: 'opened' }
    },
    onAuthStateChanged: (listener: (info: AuthTokenPayload | null) => void): (() => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }

  const handleMessageEvent = (event: AuthMessageEventLike): void => {
    // Offline deployment: no origin gate (see lib.ts). Envelope validation is
    // the only gate, so unrelated window messages can never corrupt state.
    const msg = handleAuthMessage(event)
    if (!msg) return
    if (msg.kind === 'token') {
      hostSession = null
      storage.set(msg.info)
      void transport.pushSession(msg.info).catch(() => { /* node push is best-effort; syncNow heals */ })
      emit(msg.info)
      closeIframe()
    } else if (msg.kind === 'logout') {
      hostSession = null
      storage.clear()
      // Close before emitting (same ordering as `logout()`): the mandatory
      // login listener reopens the dialog synchronously on `null`.
      closeIframe()
      emit(null)
      void transport.pushLogout().catch(() => { /* local state already cleared */ })
    } else if (msg.kind === 'close') {
      // The embed's `close_dialog` must not dismiss the mandatory login dialog
      // while authentication is incomplete.
      if (!mandatoryLogin || auth.isAuthenticated()) closeIframe()
    }
  }

  const onWindowMessage = (event: MessageEvent): void => {
    handleMessageEvent({ origin: event.origin, data: event.data })
  }

  // Mandatory login (DSH Desktop shell): a logout while the app is running
  // reopens the login dialog. Host mode owns its login surface, so it is left
  // untouched.
  listeners.add((info) => {
    if (!mandatoryLogin || info !== null || hostMode) return
    openIframe()
  })

  deps.windowLike.addEventListener('message', onWindowMessage)

  /**
   * Restore the durable session from the NODE file, never from browser
   * storage (new loopback port on each DSH launch = new origin). Emit only on
   * a real change so a missing node session does not falsely sign out a
   * credential that is still in the in-memory cache after a failed push.
   */
  const restore = (): Promise<void> => {
    if (restorePromise === null) {
      const before = storage.get()?.token ?? null
      restorePromise = (async () => {
        if (hostMode) return
        const info = await adoptPersistedSession()
        if ((info?.token ?? null) !== before) emit(info ?? storage.get())
      })()
    }
    return restorePromise
  }

  return {
    auth,
    handleMessageEvent,
    restore,
    /**
     * Resolve host mode + host session from the node half and emit the result.
     * Called at apply() boot; also re-runnable on demand (e.g. focus) so a
     * late host handover still flips the gate.
     */
    async refreshHost(): Promise<boolean> {
      // Remember what callers currently believe, so we only notify on a real
      // change. This routine is re-run periodically in host mode (there is no
      // push channel into the webview), and re-emitting an identical payload
      // would re-render every mounted card and HIT for nothing.
      const prevToken = hostSession?.token ?? storage.get()?.token ?? null
      let mode = false
      try {
        const runtime = await transport.fetchRuntimeConfig()
        mode = runtime.hostMode
        subscriptionOrigin = runtime.subscriptionOrigin
        subscriptionApiBaseUrl = runtime.subscriptionApiBaseUrl
        profileUrl = runtime.profileUrl
      } catch {
        mode = false
        subscriptionOrigin = null
        subscriptionApiBaseUrl = null
        profileUrl = null
      }
      hostMode = mode
      hostSessionLoaded = false
      await resolveHost()
      // Standalone: the node file (writePersisted) is the durable credential.
      // Adopt it so a newly bound port — a fresh browser origin — still comes
      // back signed in without any localStorage.
      if (!mode) await adoptPersistedSession()
      const next = hostSession ?? storage.get()
      if (next?.token !== prevToken) emit(next)
      return hostMode
    },
    /**
     * Browser→node transport. Exposed so the client entry can read host mode
     * (whether an HQ Edge host supplies the credential and the login UI should
     * be suppressed) before registering the sidebar entrypoint.
     */
    transport,
    setMandatoryLogin(enabled: boolean): void {
      mandatoryLogin = enabled
      // Open immediately when the shell requires login and the resolved
      // session is absent. Host mode and already-authenticated sessions keep
      // the dialog closed; an already-open dialog is left untouched.
      if (enabled && !hostMode && !auth.isAuthenticated()) openIframe()
    },
    /**
     * Re-push the persisted credential to the node half. Healing path: the
     * node keeps auth in memory, so a `dsh web` restart (or a failed first
     * push) drops it while the browser still has the token. Callers re-sync on
     * focus / visibilitychange / login-card mount so the tool gate reflects
     * the actual browser login without requiring a page reload.
     */
    async syncNow(): Promise<void> {
      // Host mode has no browser-side credential to reconcile; `refreshHost()`
      // owns the host session and deliberately emits only on real changes.
      if (hostMode) return
      // The node file is authoritative; only re-push when it has no session
      // (e.g. an earlier push failed after the browser accepted the token).
      const nodeInfo = await adoptPersistedSession()
      const info = storage.get()
      if (nodeInfo) {
        if ((nodeInfo.token ?? null) !== (info?.token ?? null)) emit(nodeInfo)
        return
      }
      if (!info) return
      try {
        await transport.pushSession(info)
      } catch {
        /* sync is best-effort; a later focus event retries */
      }
    },
    dispose() {
      deps.windowLike.removeEventListener('message', onWindowMessage)
      closeIframe()
      if (isSubscriptionDialogOpen()) closeSubscriptionDialog()
      hostMode = false
      hostSession = null
      hostSessionLoaded = false
      mandatoryLogin = false
      restorePromise = null
      subscriptionOrigin = null
      subscriptionApiBaseUrl = null
      profileUrl = null
      void trustedOrigin // referenced for clarity: the auth iframe URL comes from it
    },
  }
}

/** Map the node `/session` user into the client payload shape. */
function normalizeHostUserPayload(
  user: { id?: string | number; token?: string; nickname?: string; avatar?: string; expiresAt?: number } | null,
): AuthTokenPayload | null {
  if (!user) return null
  const token = typeof user.token === 'string' && user.token.length > 0 ? user.token : null
  const id = typeof user.id === 'string' && user.id.length > 0
    ? user.id
    : typeof user.id === 'number' && Number.isFinite(user.id) ? String(user.id)
    : null
  if (!token || !id) return null
  return {
    id,
    token,
    ...(user.nickname !== undefined && typeof user.nickname === 'string' ? { nickname: user.nickname } : {}),
    ...(user.avatar !== undefined && typeof user.avatar === 'string' ? { avatar: user.avatar } : {}),
    ...(user.expiresAt !== undefined && typeof user.expiresAt === 'number' ? { expiresAt: user.expiresAt } : {}),
  }
}

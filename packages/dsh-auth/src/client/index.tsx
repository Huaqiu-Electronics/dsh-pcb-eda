/**
 * `@huaqiu/dsh-auth` — browser half (the Phase 0A POC).
 *
 * Opens the auth.eda.cn login page in an overlay iframe, STRICTLY validates
 * the postMessage origin, caches credentials in memory, and pushes them to the
 * node half over the plugin-owned webServer routes. The durable session lives
 * in `~/.dsh/auth/session.json` (node half): browser storage is unusable
 * because every DSH launch binds a new loopback port, i.e. a new origin.
 * Provides the client-side `huaqiuAuth` service mirroring the node surface.
 *
 * On top of the credential flow it wires the two UI surfaces the login UX
 * needs:
 *   - `sidebar.footer.action` — a persistent 华秋EDA login entrypoint at the
 *     bottom of the sidebar (login/logout, live state).
 *   - `tool.call.toolview` (keyed per Huaqiu tool) — when a node tool returns
 *     `status: "needs_auth"` the tool card becomes the login HIT: an embedded
 *     auth.eda.cn iframe + login-state line, so login is a step of the
 *     conversation instead of a dead error the agent has to relay.
 *   - `shell.overlay` — the launch onboarding wizard, registered ONLY in host
 *     mode (hq-edge started this dsh inside an EDA host). Standalone desktop
 *     already has an obvious account entrypoint and must not see it.
 */
import { createMemoryAuthStorage } from './storage.js'
import { createWebServerAuthTransport } from './transport.js'
import { createAuthClient, type AuthClient } from './client.js'
import { disposeAuth, registerAuth, registerAuthSync, registerHqEdgeGetter } from './auth-state.js'
import { HuaqiuToolView } from './ui/needs-auth-toolview.jsx'
import { HuaqiuAuthSidebarAction } from './ui/sidebar-action.jsx'
import { HuaqiuTurnErrorSubscribeAction } from './ui/turn-error-cta.jsx'
import { HuaqiuOnboardingWizard } from './ui/onboarding-wizard.jsx'
import { disposeUiEnv } from './ui-env.js'
import { optionalClientHostOf } from '@huaqiu/dsh-plugin-utils/client'

/**
 * Client cordis inject: REAL service names only (the loader maps these to
 * `ctx.inject([...])` dependencies). The `slots` registry service comes from
 * `@deepseek-ai/dsh-client-ui-slots`; it is required to register the toolview
 * and sidebar entries. The PACKAGE-level `dsh.client.inject` in package.json
 * (graph ordering) stays as-is and is NOT this export.
 */
export const inject: string[] = ['slots']

/**
 * Huaqiu tools that still surface the auth login card via this plugin.
 *
 * Currently EMPTY: all five Huaqiu tools now own their keyed HIT cards in
 * their own plugins (`@huaqiu/dsh-tool-symbol-footprint` for the three
 * symbol/footprint generators, `@huaqiu/dsh-tool-kicad-schematic-gen` for the
 * schematic design flow), and each renders its own inline login card for
 * `needs_auth`. Keeping the toolview keys here would double-register the same
 * `tool.call.toolview` slot with an ambiguous winner.
 *
 * The auth plugin remains the credential owner: the `huaqiuAuth` client
 * service, the sidebar login entrypoint and the webServer credential channel.
 */
export const AUTH_TOOL_NAMES: readonly string[] = []

/**
 * How often the browser re-pulls the host-owned session in host mode.
 *
 * KiCad's HQ auth token watcher polls the credential file every 3s and
 * publishes an `auth_state_changed` event on change, so 5s bounds the
 * end-to-end lag of an EDA-side login/logout reaching this UI at well under
 * ten seconds while staying negligible against two loopback requests.
 */
const HOST_RESYNC_INTERVAL_MS = 5000

/**
 * Query parameter the Desktop shell puts on the dedicated toolchain setup
 * window. The setup window is the same frontend document as the workspace
 * (`@huaqiu/dsh-hardware-ui`'s setup surface trims it down with a body rule),
 * so this package recognises it by the same literal the hardware UI reads:
 * `hardware-toolchain-setup=1`.
 */
export const TOOLCHAIN_SETUP_WINDOW_PARAM = 'hardware-toolchain-setup'

/**
 * Is this document the dedicated toolchain setup window?
 * @param search - Current document search string (`window.location.search`).
 * @returns true in the setup window.
 */
export function isToolchainSetupWindow(search: string): boolean {
  return new URLSearchParams(search).get(TOOLCHAIN_SETUP_WINDOW_PARAM) === '1'
}

/**
 * Should the mandatory desktop login dialog be armed?
 * DSH Desktop requires login at startup and during use, DSH Web keeps optional
 * login. The one exemption is the dedicated toolchain setup window: it is an
 * installer-owned surface (its only job is to finish installing and show
 * "Toolchain ready"), so the non-dismissible login dialog must not pop up over
 * it. Every other desktop window keeps the mandatory login.
 * @param shell - Resolved `hostShell` fact of the composition.
 * @param search - Current document search string (`window.location.search`).
 * @returns true when the shell must arm `setMandatoryLogin(true)`.
 */
export function shouldRequireDesktopLogin(shell: string | undefined, search: string): boolean {
  return shell === 'desktop' && !isToolchainSetupWindow(search)
}

/** Minimal structural client context (dsh-client-runtime provides this). */
export interface ClientContext {
  provide?(name: string, value: unknown): () => void
  get?<T>(name: string): T | undefined
  slots?: {
    inject(key: string, callback: () => () => void): () => void
    register(spec: { name: string; key?: string; id?: string }, component: unknown): unknown
  }
}

export function apply(ctx: ClientContext): () => void {
  const client: AuthClient = createAuthClient({
    storage: createMemoryAuthStorage(),
    transport: createWebServerAuthTransport(),
    windowLike: window,
    documentLike: document,
    // Host mode subscription dialog: the EDA host owns the UI. Open its
    // native window through the hqEdge service's DialogService.OpenUrl
    // bridge, which acknowledges once the dialog is launched.
    openHostDialog: async (url, options) => {
      const hqEdge = ctx.get?.<{
        openUrl?(url: string, opts?: Record<string, unknown>): Promise<unknown>
      } | undefined>('hqEdge')
      if (!hqEdge || typeof hqEdge.openUrl !== 'function') {
        // Without the EDA bridge no native dialog can ever appear. Reject so
        // callers surface their fallback copy instead of reporting a launch
        // that never happened.
        throw new Error('hqEdge.openUrl is unavailable')
      }
      await hqEdge.openUrl(url, {
        ...(options.title ? { title: options.title } : {}),
        ...(options.size ? { size: options.size } : {}),
        ...(options.key ? { key: options.key } : {}),
      })
    },
  })

  // The sidebar needs the host identity (targetHost) to decide whether the
  // host already has its own login surface (hq-eda hides the trigger; kicad /
  // generic keep it). Lazy so edge-bridge load order never matters.
  registerHqEdgeGetter(() => ctx.get?.('hqEdge'))

  // Which shell is drawing the frontend comes from the composition's
  // `hostShell` fact, never from a global. DSH Desktop requires login at
  // startup; DSH Web keeps optional login. The dedicated toolchain setup
  // window (`?hardware-toolchain-setup=1`) is the one exception: it is the
  // installer's own document and must finish installing without the login
  // dialog covering it (see `shouldRequireDesktopLogin`).
  const shell = optionalClientHostOf({ get: (name) => ctx.get?.(name) })?.shell
  const requireDesktopLogin = shouldRequireDesktopLogin(shell, window.location.search)

  const disposers: Array<() => void> = []
  let disposed = false
  const disposeProvide = ctx.provide?.('huaqiuAuth', { auth: client.auth })
  registerAuth(client.auth)
  registerAuthSync(() => { void client.syncNow() })
  void client.restore()
  disposers.push(client.auth.onAuthStateChanged((info) => {
    void client.syncNow()
  }))

  // Healing: re-sync on focus/visibility. The node half now owns the durable
  // session file, so this ADOPTS what the node has (surviving a new port); it
  // only re-pushes when the node has no session but this page does (e.g. an
  // earlier push failed). In host mode there is nothing local to push, so the
  // host-owned session is re-pulled — an EDA-side login/logout performed while
  // this tab was hidden can only be discovered by asking.
  const sync = (): void => {
    void client.syncNow()
    if (client.auth.isHostMode()) void client.refreshHost().catch(() => undefined)
  }
  window.addEventListener('focus', sync)
  document.addEventListener('visibilitychange', sync)
  disposers.push(() => {
    window.removeEventListener('focus', sync)
    document.removeEventListener('visibilitychange', sync)
  })

  /**
   * In HQ Edge host mode (config.hqEdgeBaseUrl set on the node half), EDA
   * launches hq-edge WITH the operator credential, so hq-edge — not this
   * plugin — owns authentication for the session. `refreshHost()` resolves
   * that host mode and adopts the host-owned session as the browser
   * credential, so the auth gate / HIT cards read authenticated immediately.
   *
   * The sidebar entrypoint is registered UNCONDITIONALLY and decides its own
   * visibility: it hides itself only when the host is hq-eda (which has a
   * native login button + status badge). Standalone DSH and other hosts
   * (kicad, generic — no login surface of their own) keep the trigger. The
   * mode is read from the node half over the plugin-owned webServer route
   * (async), so the component re-renders when the host session lands
   * (auth-state emits on adopt).
   */
  const slots = ctx.slots
  void client.refreshHost().catch(() => undefined).then(async () => {
    // Session restoration must settle before deciding whether login is needed.
    await client.restore().catch(() => undefined)
    if (disposed) return

    // Desktop shell: login is a mandatory startup experience. Enabled only
    // after host-mode resolution, so EDA host mode keeps its host-owned login
    // and DSH Web keeps optional login. The client auto-opens the dialog when
    // signed out and reopens it after a logout. The dedicated toolchain setup
    // window is exempt (see `shouldRequireDesktopLogin`): finishing an
    // installation must not be covered by the login dialog.
    if (requireDesktopLogin) client.setMandatoryLogin(true)

    // Host-mode credential watch.
    //
    // In host mode the credential is owned by EDA (KiCad), not by this plugin:
    // the operator can log in or out from EDA's own dialog, from another
    // webview (online library), or through hq-edge — none of which can reach
    // into this webview, because the DSH panel is deliberately not part of the
    // copilot WEBVIEW_CONTROLLER broadcast set (it has no JS bridge at all).
    // So the host session must be re-pulled to notice changes; otherwise the
    // UI stays stale until KiCad is restarted and the page re-loads.
    //
    // `refreshHost()` only emits when the token actually changed, so this poll
    // costs two loopback requests per tick and no re-render when nothing moved.
    if (client.auth.isHostMode()) {
      let polling = false
      const timer = window.setInterval(() => {
        if (polling) return
        polling = true
        void client.refreshHost()
          .catch(() => undefined)
          .finally(() => { polling = false })
      }, HOST_RESYNC_INTERVAL_MS)
      disposers.push(() => { window.clearInterval(timer) })
    }

    if (slots && typeof slots.inject === 'function' && typeof slots.register === 'function') {
      for (const toolName of AUTH_TOOL_NAMES) {
        disposers.push(slots.inject('tool.call.toolview', () => slots.register({ name: 'tool.call.toolview', key: toolName }, HuaqiuToolView) as () => void))
      }
      disposers.push(slots.inject('sidebar.footer.action', () => slots.register({ name: 'sidebar.footer.action', id: 'huaqiu-auth' }, HuaqiuAuthSidebarAction) as () => void))
      // The turn-error action slot only exists on harness versions that ship
      // the seam; `inject` waits for its declaration, so an older harness
      // simply never calls this and the shipped error card stays unchanged.
      disposers.push(slots.inject('conversation.chat.turn-error.action', () => slots.register({
        name: 'conversation.chat.turn-error.action',
        id: 'huaqiu-turn-error-cta',
      }, HuaqiuTurnErrorSubscribeAction) as () => void))

      // Launch onboarding, EMBEDDED HOST ONLY. When hq-edge starts dsh inside
      // an EDA host, a signed-out operator gets one wizard at launch that
      // explains what the Huaqiu account unlocks; standalone DSH desktop keeps
      // its existing account entrypoint and never sees this. Registration is
      // gated on host mode, and the component re-checks it, so the modal cannot
      // appear in a standalone build. The「never show again」choice is stored by
      // the node half (`~/.dsh/auth/onboarding.json`): a new loopback port per
      // launch makes browser storage unreachable, so the browser half asks for
      // it over `/onboarding` and the wizard stays hidden before first paint.
      if (client.auth.isHostMode()) {
        disposers.push(slots.inject('shell.overlay', () => slots.register({
          name: 'shell.overlay',
          id: 'huaqiu-onboarding-wizard',
        }, HuaqiuOnboardingWizard) as () => void))
      }
    }
  })

  return () => {
    disposed = true
    for (const dispose of disposers) {
      try {
        dispose()
      } catch {
        /* already disposed */
      }
    }
    disposeProvide?.()
    client.dispose()
    disposeAuth()
    disposeUiEnv()
  }
}

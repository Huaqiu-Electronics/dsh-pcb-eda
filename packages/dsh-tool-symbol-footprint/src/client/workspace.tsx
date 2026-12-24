/**
 * `@huaqiu/dsh-tool-symbol-footprint` — Component Gen workspace (browser half).
 *
 * Two sidebar entry rows (封装生成 / Symbol 生成), injected between the shell's
 * New Session button and the workspace browser (task-board style), + one
 * `main` panel entry that draws the `@huaqiu/component-gen-app` workspace in
 * the central content area (not a modal overlay). A single shared
 * `{ open, page }` state drives both rows and the panel, and the app is the
 * single HIL driver — generation runs through the plugin's own webServer routes
 * (`/api/v1/huaqiu/component-gen/*`) with no agent tool involved.
 *
 * Clicking either row while signed out opens the shared Huaqiu login dialog
 * (`huaqiuAuth.auth.openLoginDialog`, the same surface the sidebar account
 * button uses) instead of the workspace; the generation pages no longer own a
 * login popup of their own.
 *
 * Copy follows the host UI language: the sidebar rows translate through the
 * app's copy pack (`app.footprintTitle` / `app.symbolTitle` / tooltips) and
 * re-apply whenever `<html lang>` changes (`dsh-client-locale` rewrites the
 * attribute), so both dsh web and the HQ Edge host stay in sync without a
 * `locale` service dependency. The language is resolved when the rows are
 * mounted and re-read on every re-application — never captured when this
 * bundle is evaluated, which happens before dsh resolves the preference and
 * can otherwise pin the copy to the served markup's `en` until the user
 * switches languages by hand.
 *
 * Auth is the `huaqiuAuth` CLIENT service (structural, never imported): the
 * same sanctioned source the GenHit card uses. The ports adapter only
 * consumes its public surface.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  ComponentGenApp, createHttpPorts, injectAppStyles, translateFor,
  type ComponentGenAuthPort, type ComponentGenPage, type ComponentGenPorts,
} from '@huaqiu/component-gen-app'
import { optionalClientHostOf } from '@huaqiu/dsh-plugin-utils/client'
import {
  FOOTPRINT_ENTRY_SELECTOR, FOOTPRINT_ICON, SYMBOL_ENTRY_SELECTOR, SYMBOL_ICON,
  mountComponentGenSidebarEntries,
} from './sidebar-entry.js'
import {
  FOOTPRINT_TAB_ID, FOOTPRINT_TAB_KIND, SYMBOL_TAB_ID, SYMBOL_TAB_KIND,
  installDesktopToolsNav,
} from './tool-nav.js'
import type { HuaqiuAuthClientService } from './index.js'
import { placeSupportOf, type HqEdgePlaceLike } from './place.js'

/** Stable key of the central panel this workspace occupies. */
export const COMPONENT_GEN_PANEL_KEY = 'huaqiu-component-gen'

/** Shared workspace state for the two sidebar actions + the main panel. */
interface WorkspaceState {
  open: boolean
  page: ComponentGenPage
}
const listeners = new Set<() => void>()
const state: WorkspaceState = { open: false, page: 'footprint' }

/**
 * Central-panel selector from `ctx.layout` (`ui-layout`). The sidebar rows are
 * plain DOM, so they cannot go through the shell's own panel list; selecting
 * the registered `main` key is what puts the workspace in the content area.
 * Absent in unit tests / hosts without ui-layout — the local `open` state then
 * drives the panel on its own.
 */
type MainPanelLayout = {
  selectPanel?(panelId: string | null): void
  panelInfo?: {
    getSnapshot(): { activePanelId: string | null }
    subscribe(listener: () => void): () => void
  }
}
let layout: MainPanelLayout | undefined

function announce(): void {
  for (const fn of [...listeners]) {
    try { fn() } catch { /* one bad subscriber must not strand the rest */ }
  }
}

/** Subscribe to workspace state changes (active bridge for sidebar entries). */
export function subscribeWorkspace(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Ask the shell to show/leave our central panel (no-op without a layout). */
function selectMainPanel(panelId: string | null): void {
  try {
    layout?.selectPanel?.(panelId)
  } catch {
    /* the main key was not registered yet — the local state still holds */
  }
}

/**
 * Mirror the shell's active panel into the local state: selecting any other
 * destination (Conversation, Plugins, …) closes our panel's open flag so the
 * sidebar row stops highlighting even when navigation did not come from us.
 */
function syncOpenFromLayout(activePanelId: string | null): void {
  const open = activePanelId === COMPONENT_GEN_PANEL_KEY
  if (state.open === open) return
  state.open = open
  announce()
}

function openPage(page: ComponentGenPage): void {
  const changed = !state.open || state.page !== page
  state.page = page
  state.open = true
  if (changed) announce()
  selectMainPanel(COMPONENT_GEN_PANEL_KEY)
}

/** Close the workspace and return the main area to the Conversation. */
function closeWorkspace(): void {
  if (state.open) {
    state.open = false
    announce()
  }
  selectMainPanel(null)
}

/** Toggle: close when already open on this page, otherwise open it. */
function togglePage(page: ComponentGenPage): void {
  if (state.open && state.page === page) closeWorkspace()
  else openPage(page)
}

function useWorkspaceState(): WorkspaceState {
  const [, force] = useState(0)
  useEffect(() => {
    const listener = (): void => force((n) => n + 1)
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }, [])
  return { open: state.open, page: state.page }
}

/** Host color scheme marker written by ui-layout's theme presenter. */
function detectTheme(): 'dark' | 'light' {
  if (typeof document === 'undefined') return 'light'
  return document.body?.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light'
}

/** Host UI language from `<html lang>` (same heuristic as the GenHit theme). */
function detectLocale(): string | undefined {
  if (typeof document !== 'undefined') {
    const tag = document.documentElement?.getAttribute('lang')
    if (tag) {
      const primary = tag.toLowerCase().split('-')[0]
      if (primary === 'zh' || primary === 'en') return primary
    }
  }
  return undefined
}

/**
 * Last language the rows were announced for — change detection only, never
 * the copy source (see {@link resolveLang}).
 */
let currentLang: string | undefined = detectLocale()

/**
 * Resolve the UI language the sidebar copy is rendered in.
 *
 * Read live from `<html lang>` on every call instead of returning the
 * `currentLang` snapshot: this module is evaluated when its bundle script
 * loads, which — for a plugin that waits on injected services before `apply()`
 * mounts anything — can be long before dsh resolves the stored language
 * preference and rewrites the attribute (the served markup declares `en`).
 * A snapshot taken at evaluation time keeps the wrong language even after an
 * observer is running, because the rewrite it missed is already over by then.
 */
function resolveLang(): string | undefined {
  return detectLocale()
}

let localeObserver: MutationObserver | null = null
/** Live `startLocaleObserver` callers: the observer is shared, so it dies with the LAST one. */
let localeObserverUsers = 0

/**
 * Watch `<html lang>` — `dsh-client-locale` rewrites it on every language
 * change (dsh web) and HQ Edge mirrors it too. On change, re-resolve the
 * language and announce so the sidebar rows re-apply their localized labels
 * and the open panel re-renders with the new language.
 *
 * @returns disposer for THIS caller; the shared observer is only disconnected
 *   once every caller has disposed (a reload applies the new instance before
 *   disposing the old one, and the old disposer must not silence the new one).
 */
function startLocaleObserver(): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined' || !document.documentElement) {
    return () => {}
  }
  // Re-read before observing: a rewrite that landed between module evaluation
  // and this call happened while nothing was watching, and no later mutation
  // is guaranteed (dsh writes the resolved language once at activation).
  // Reading here and observing here closes the window from both sides — an
  // earlier rewrite is picked up by the read, a later one by the observer.
  currentLang = detectLocale()
  if (localeObserver === null) {
    localeObserver = new MutationObserver(() => {
      const next = detectLocale()
      if (next !== currentLang) {
        currentLang = next
        announce()
      }
    })
    localeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
  }
  localeObserverUsers += 1
  return () => {
    localeObserverUsers -= 1
    if (localeObserverUsers <= 0 && localeObserver !== null) {
      localeObserverUsers = 0
      localeObserver.disconnect()
      localeObserver = null
    }
  }
}

/**
 * Build the workspace ports: component-gen HTTP + dsh-auth client auth.
 *
 * When the host provides `hqEdge` (edge-bridge browser half, HQ Edge-hosted
 * DSH only), a Place port is attached so generated symbols/footprints can be
 * sent straight into the editor. Editor compatibility is resolved lazily at
 * every call via the shared frontend matrix — standalone DSH (no `hqEdge`
 * service) simply gets no Place capability.
 */
export function createWorkspacePorts(
  auth: HuaqiuAuthClientService['auth'] | undefined,
  getHqEdge?: () => HqEdgePlaceLike | undefined,
  track?: ComponentGenPorts['track'],
): ComponentGenPorts {
  const authPort: ComponentGenAuthPort = {
    isAuthenticated: async () => auth?.isAuthenticated() ?? false,
    getUserInfo: async () => {
      try { return (await auth?.getUserInfo()) ?? null } catch { return null }
    },
    login: async () => {
      const openLogin = auth?.openLoginDialog ?? auth?.login
      try { await openLogin?.call(auth) } catch { /* dsh-auth owns the dialog */ }
    },
    onAuthStateChanged: (cb) => {
      if (!auth?.onAuthStateChanged) return () => {}
      return auth.onAuthStateChanged((info) => cb(!!info))
    },
  }
  const place = getHqEdge
    ? {
        canPlace: (type: 'symbol' | 'footprint'): boolean =>
          placeSupportOf(getHqEdge, type)?.() != null,
        placeArtifact: async (request: {
          type: 'symbol' | 'footprint'
          artifactUri: string
          filename?: string
          useDefaultLibName?: boolean
        }) => {
          const support = placeSupportOf(getHqEdge, request.type)?.()
          if (!support) throw new Error('placement unavailable in the current editor')
          return support.place(request)
        },
      }
    : undefined
  const ports = createHttpPorts({
    base: '/api/v1/huaqiu/component-gen',
    artifactsBase: '/api/v1/huaqiu/artifacts',
    auth: authPort,
    ...(place ? { place } : {}),
  })
  return track ? { ...ports, track } : ports
}

/**
 * Central-panel body hosting the app in the main content area.
 *
 * This is a `main` slot occupant (keyed by {@link COMPONENT_GEN_PANEL_KEY}),
 * not a modal: the shell's own navigation decides whether it is shown, and
 * the sidebar rows select it through `ctx.layout.selectPanel`. The close
 * button returns to the Conversation (`selectPanel(null)`).
 */
function ComponentGenPanel({ ports }: { ports: ComponentGenPorts }): JSX.Element {
  const { open, page } = useWorkspaceState()
  const lang = detectLocale()
  // Esc also returns to the Conversation while the panel is open.
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') closeWorkspace()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])
  if (!open) return <></>
  return (
    <div className="cga-main">
      <ComponentGenApp ports={ports} page={page} lang={lang} onClose={closeWorkspace} />
    </div>
  )
}

/** Structural slice of a mounted-session source (`sidebarRight.mounted`). */
interface MountedSessionLike {
  getSnapshot(): string | undefined
  subscribe(listener: () => void): () => void
}

/** Structural slice of `ctx.sidebarRight` used by the desktop right-tab path. */
interface SidebarRightService {
  openTab(kind: string, options?: { revealIfOpened?: boolean }): void
  mounted?: MountedSessionLike
}

/** Structural slice of `ctx.sidebarRightTabs`. */
interface SidebarRightTabsRegistry {
  register(definition: { id: string; kind: string; keepMounted?: boolean; title: () => string }): () => void
}

/** Client context subset this workspace reads. */
export interface WorkspaceContext {
  slots?: {
    inject(key: string, callback: () => () => void): () => void
    register(
      spec: { name: string; key?: string; id?: string; order?: number; inject?: () => unknown },
      component: unknown,
    ): unknown
  }
  get?(name: string): unknown
  inject?(deps: readonly string[], callback: (scope: WorkspaceContext) => void): void
  effect?(fn: () => (() => void) | void, label?: string): void
  provide?(name: string, value: unknown): void
}

const GENERATOR_TABS: Record<ComponentGenPage, {
  id: string
  kind: string
  titleKey: 'app.footprintTitle' | 'app.symbolTitle'
}> = {
  footprint: { id: FOOTPRINT_TAB_ID, kind: FOOTPRINT_TAB_KIND, titleKey: 'app.footprintTitle' },
  symbol: { id: SYMBOL_TAB_ID, kind: SYMBOL_TAB_KIND, titleKey: 'app.symbolTitle' },
}

const GENERATOR_PAGES: readonly ComponentGenPage[] = ['footprint', 'symbol']

/** Re-render a tab seat when the host switches `<html lang>`. */
function useHostLocale(): string | undefined {
  return useSyncExternalStore(subscribeWorkspace, () => resolveLang())
}

interface GeneratorTabProps {
  page: ComponentGenPage
  ports: ComponentGenPorts
  useTabInfo?: () => { tab: { actions?: { close(): void } } }
}

/**
 * Right-sidebar tab body: the same generator app the web profile hosts in the
 * `main` panel, with its close button wired to the tab's own action.
 */
function GeneratorTabBody({ page, ports, useTabInfo }: GeneratorTabProps): JSX.Element {
  const lang = useHostLocale()
  const actions = typeof useTabInfo === 'function' ? useTabInfo().tab.actions : undefined
  return (
    <div className="cga-main">
      <ComponentGenApp ports={ports} page={page} lang={lang} onClose={() => { actions?.close() }} />
    </div>
  )
}

/** Live chip title for a generator tab (language flips relabel open tabs). */
function GeneratorTabTitle({ page }: { page: ComponentGenPage }): JSX.Element {
  useHostLocale()
  return <>{translateFor(resolveLang())(GENERATOR_TABS[page].titleKey)}</>
}

function sidebarRightOf(ctx: WorkspaceContext): SidebarRightService | undefined {
  try {
    return (typeof ctx.get === 'function' ? ctx.get('sidebarRight') : undefined) as SidebarRightService | undefined
  } catch {
    return undefined
  }
}

/**
 * Register the two generator tab types and their seats on the desktop profile.
 * `sidebarRightTabs` arrives from the shell's right-panel plugin; a host that
 * never provides it simply keeps the generators unreachable (no crash).
 */
function installDesktopTabs(
  ctx: WorkspaceContext,
  slots: WorkspaceContext['slots'],
  ports: ComponentGenPorts,
  disposers: Array<() => void>,
): void {
  const register = (scope: WorkspaceContext): void => {
    let registry: SidebarRightTabsRegistry | undefined
    try {
      const direct = (scope as { sidebarRightTabs?: SidebarRightTabsRegistry }).sidebarRightTabs
      registry = direct ?? (typeof scope.get === 'function'
        ? scope.get('sidebarRightTabs') as SidebarRightTabsRegistry | undefined
        : undefined)
    } catch {
      registry = undefined
    }
    if (!registry || typeof registry.register !== 'function') return
    const runEffect = (fn: () => () => void, label: string): void => {
      if (typeof scope.effect === 'function') scope.effect(fn, label)
      else if (typeof ctx.effect === 'function') ctx.effect(fn, label)
      else disposers.push(fn())
    }
    for (const page of GENERATOR_PAGES) {
      const tab = GENERATOR_TABS[page]
      runEffect(() => registry!.register({
        id: tab.id,
        kind: tab.kind,
        // Keep upload/draft/result state alive while the user visits another tab.
        keepMounted: true,
        title: () => translateFor(resolveLang())(tab.titleKey),
      }), `component-gen tab type: ${page}`)
      if (!slots) continue
      runEffect(() => slots.inject('sidebar.right.pane.tab', () => slots.register({
        name: 'sidebar.right.pane.tab',
        key: tab.id,
        inject: () => ({ page, ports }),
      }, GeneratorTabBody) as () => void), `component-gen tab body: ${page}`)
      runEffect(() => slots.inject('sidebar.right.pane.tab.title', () => slots.register({
        name: 'sidebar.right.pane.tab.title',
        key: tab.id,
        inject: () => ({ page }),
      }, GeneratorTabTitle) as () => void), `component-gen tab title: ${page}`)
    }
  }
  if (typeof ctx.inject === 'function') {
    ctx.inject(['sidebarRightTabs'], (scope) => { register(scope) })
  } else {
    register(ctx)
  }
}

/**
 * Register the workspace UI. Call from the client `apply()`; returns a
 * disposer. `auth` is the `huaqiuAuth` client service (may be absent).
 * `getHqEdge` lazily resolves the `hqEdge` service (absent in standalone DSH
 * — Place then stays hidden).
 *
 * Two navigation shapes share one app:
 *  - web profile (`hostShell === 'web'` or absent): the two left-sidebar rows
 *    and the central `main` panel (unchanged);
 *  - desktop profile: the `Tools` caption menu and right-rail button open the
 *    generators as right-workspace tabs alongside Circuit Design / 3D / Fab /
 *    Orders, and the left sidebar keeps no generator rows.
 */
export function installWorkspace(
  ctx: WorkspaceContext,
  auth: HuaqiuAuthClientService['auth'] | undefined,
): () => void {
  const disposers: Array<() => void> = []
  const getHqEdge = (): HqEdgePlaceLike | undefined =>
    (typeof ctx.get === 'function' ? ctx.get('hqEdge') : undefined) as HqEdgePlaceLike | undefined
  const getAnalytics = () => typeof ctx.get === 'function' ? ctx.get('huaqiuAnalytics') as { track?(event: string, properties?: Record<string, unknown>): void } | undefined : undefined
  const ports = createWorkspacePorts(auth, getHqEdge, (event, properties) => getAnalytics()?.track?.(event, properties))
  disposers.push(startLocaleObserver())

  // Which UI shell draws this frontend: the composition supplies `hostShell`
  // before any client plugin mounts. Absent fact = web profile (the previous
  // left-sidebar behaviour), never a guessed desktop surface.
  const shell = optionalClientHostOf({ get: (name) => ctx.get?.(name) })?.shell
  const desktopShell = shell === 'desktop'

  /** Trigger the shared Huaqiu login when the panel needs a signed-in account. */
  const needsLogin = (): boolean => {
    if (auth === undefined || auth.isAuthenticated()) return false
    const openLogin = auth.openLoginDialog ?? auth.login
    if (typeof openLogin !== 'function') return false
    void openLogin
      .call(auth, { lang: resolveLang(), theme: detectTheme() })
      .catch(() => { /* dialog dismissed / host refused — stay signed out */ })
    return true
  }

  const slots = ctx.slots
  const hasSlots = slots !== undefined
    && typeof slots.inject === 'function'
    && typeof slots.register === 'function'

  if (desktopShell) {
    // Desktop: generators live behind Tools and open as right-workspace tabs.
    layout = undefined
    const sidebarRight = sidebarRightOf(ctx)
    const mounted = sidebarRight?.mounted
    const selectDesktopTool = (page: ComponentGenPage): void => {
      // 神策埋点：与左侧栏入口共用事件名（无论是否登录都计数）
      getAnalytics()?.track?.(page === 'footprint' ? 'click_generate_footprint' : 'click_generate_symbol')
      if (needsLogin()) return
      const tabs = sidebarRightOf(ctx)
      try {
        if (tabs && typeof tabs.openTab === 'function') {
          tabs.openTab(GENERATOR_TABS[page].kind, { revealIfOpened: true })
        }
      } catch {
        /* no mounted Session surface — leave navigation unchanged */
      }
    }
    disposers.push(installDesktopToolsNav({
      items: [
        {
          key: 'footprint',
          icon: FOOTPRINT_ICON,
          label: () => translateFor(resolveLang())('app.footprintTitle'),
          tooltip: () => translateFor(resolveLang())('app.footprintTooltip'),
          onSelect: () => selectDesktopTool('footprint'),
        },
        {
          key: 'symbol',
          icon: SYMBOL_ICON,
          label: () => translateFor(resolveLang())('app.symbolTitle'),
          tooltip: () => translateFor(resolveLang())('app.symbolTooltip'),
          onSelect: () => selectDesktopTool('symbol'),
        },
      ],
      toolsLabel: () => translateFor(resolveLang())('app.toolsTitle'),
      toolsTooltip: () => translateFor(resolveLang())('app.toolsTooltip'),
      subscribe: subscribeWorkspace,
      ...(mounted
        ? {
            available: () => mounted.getSnapshot() !== undefined,
            subscribeAvailable: (listener: () => void) => mounted.subscribe(listener),
          }
        : {}),
    }))
    installDesktopTabs(ctx, hasSlots ? slots : undefined, ports, disposers)
    injectAppStyles()
    return () => {
      layout = undefined
      for (const dispose of disposers) {
        try { dispose() } catch { /* already disposed */ }
      }
      disposers.length = 0
    }
  }

  // Web profile: central-panel selection + external-navigation sync. `layout`
  // is a core shell service; a host without it (tests / minimal shells) keeps
  // the local open flag as the only source of truth.
  const layoutService = (typeof ctx.get === 'function' ? ctx.get('layout') : undefined) as MainPanelLayout | undefined
  layout = layoutService
  if (layoutService?.panelInfo) {
    const sync = (): void => {
      syncOpenFromLayout(layoutService.panelInfo!.getSnapshot().activePanelId)
    }
    disposers.push(layoutService.panelInfo.subscribe(sync))
    sync()
  }

  // Two task-board-style sidebar rows (between New Session and the workspace
  // browser). Ordered deterministically: footprint first, symbol second.
  // Labels/tooltips are functions so the shared refresh subscription re-applies
  // them whenever the UI language changes.
  disposers.push(mountComponentGenSidebarEntries([
    {
      selector: FOOTPRINT_ENTRY_SELECTOR,
      attribute: 'data-hqcg-footprint-entry',
      icon: FOOTPRINT_ICON,
      label: () => translateFor(resolveLang())('app.footprintTitle'),
      tooltip: () => translateFor(resolveLang())('app.footprintTooltip'),
      position: 'before',
      onToggle: () => {
        // 神策埋点：点击封装生成（无论是否登录都计数）
        getAnalytics()?.track?.('click_generate_footprint')
        if (needsLogin()) return
        togglePage('footprint')
      },
      isOpen: () => state.open && state.page === 'footprint',
    },
    {
      selector: SYMBOL_ENTRY_SELECTOR,
      attribute: 'data-hqcg-symbol-entry',
      icon: SYMBOL_ICON,
      label: () => translateFor(resolveLang())('app.symbolTitle'),
      tooltip: () => translateFor(resolveLang())('app.symbolTooltip'),
      position: 'after',
      onToggle: () => {
        // 神策埋点：点击符号生成（无论是否登录都计数）
        getAnalytics()?.track?.('click_generate_symbol')
        if (needsLogin()) return
        togglePage('symbol')
      },
      isOpen: () => state.open && state.page === 'symbol',
    },
  ], subscribeWorkspace))

  if (hasSlots) {
    const Panel = (): JSX.Element => <ComponentGenPanel ports={ports} />
    disposers.push(slots.inject('main', () => slots.register({ name: 'main', key: COMPONENT_GEN_PANEL_KEY }, Panel) as () => void))
  }

  injectAppStyles()

  return () => {
    layout = undefined
    for (const dispose of disposers) {
      try { dispose() } catch { /* already disposed */ }
    }
    disposers.length = 0
  }
}

/**
 * Browser half of `@huaqiu/dsh-hardware-ui`.
 *
 * Occupies existing DSH seats only: one `keepMounted` right-panel tab body, its
 * live tab title, and one settings section. Native open lives inside the viewer
 * with the resolved artifact in scope, so no conversation-level action is
 * registered — and no conversation-level navigation either: every destination
 * has an entry point of its own (the workbench's toolbars and pages, the desktop
 * menu), and each one navigates this single tab to the destination it means, so
 * nothing duplicates that inside the panel or above the conversation.
 *
 * The tab type declares itself the panel's default page (`default: true`), so
 * expanding the column opens Hardware Engineering instead of the guide. Inside
 * the panel there is no tab strip and no destination strip: the tab shows the one
 * destination it was opened at, its body fills the panel, and its title — the
 * same string the shell's chip shows — says which destination that is. The host
 * lays the two panel controls (full screen, collapse) over the header's end.
 *
 * Two store handles, not one: DSH pins a handle to a single slot scope, and
 * `settings.section` is `root` while `sidebar.right.pane.tab` is `session`.
 * Mounting one handle in both scopes is rejected at load time ("one handle, one
 * scope"). The viewer's two session-scope seats — body and title — deliberately
 * share the viewer handle: one viewer, one destination.
 */
import { optionalClientHostOf } from '@huaqiu/dsh-plugin-utils/client'
import { HardwareSettingsSection, HardwareViewerBody, HardwareViewerTitle } from './components.js'
import { HardwareSettingsIcon } from './settings-icons.js'
import { PlaceOrderBody } from './place-order.js'
import { ToolchainToastHost } from './toolchain-view.js'
import { TOOLCHAIN_ONBOARDING_STEP, ToolchainOnboarding } from './wizard.js'
import { isSetupWindow } from './toolchain/setup-window.js'
import { applySetupDocument, SetupSurface } from './toolchain/setup-document.js'
import { ToolchainController } from './toolchain.js'
import type {
  ConfigFormLike, HardwareController, HardwareInstallationConfig,
  NativeApplication, ViewerNavigationParams,
} from './model.js'
import { createHardwareStore } from './store.js'
import { COPY, HARDWARE_UI_NS, installCopyLocale, type CopyLocale } from './copy.js'
import { exportDfmGerber, loadInstallations, loadProjects, openArtifact, releaseDfmGerber } from './transport.js'
import { installDocumentPreviews } from './document/index.js'
import { OpenInApplicationAction, type ApplicationActionInjected } from './document/OpenInApplicationAction.js'
import { DfmCheckAction, type DfmCheckActionInjected } from './document/DfmCheckAction.js'
import {
  DOCUMENT_ACTION_SLOT, DFM_CHECK_TAB_KIND, extraDfmCheckTabIds, findDfmCheckTabId,
  type DfmCheckTabParams,
} from './document/contract.js'
import { installOrderLinks, setOrderPageOpener } from './order-page.js'
import { ORDER_TAB_ID, ORDER_TAB_KIND, OrderTabBody, orderTabRegistration } from './order-tab.js'
import { OrderWatcher } from './order-watcher.js'
import type { DocumentClientContext } from './document/contract.js'
import { documentWorkspaceScope, sessionWorkspaceScope, workspaceReaderFor, type WorkspaceReadWire, type WorkspaceSessions } from '@huaqiu/dsh-plugin-utils/workspace-files'
import type { CompanionReader } from './document/model/types.js'

/** Real Cordis service names this browser plugin waits for. */
export const inject = ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs', 'configForms'] as const

export const HARDWARE_SETTINGS_ID = 'hardware-engineering'
export const HARDWARE_TAB_ID = '@huaqiu/dsh-hardware-ui'
export const HARDWARE_TAB_KIND = 'hardware-engineering'
/** The project-selection view that fronts the order destination. */
export const PLACE_ORDER_TAB_ID = '@huaqiu/dsh-hardware-ui/place-order'
export const PLACE_ORDER_TAB_KIND = 'hardware-place-order'
/** Document-header action that hands the previewed design to KiCad. */
export const KICAD_ACTION_ID = 'hardware-ui-open-in-kicad'
/** Document-header action that hands the previewed model to SolidCraft. */
export const SOLIDCRAFT_ACTION_ID = 'hardware-ui-open-in-solidcraft'
/** Document-header action that exports Gerbers and opens a DFM check tab. */
export const DFM_CHECK_ACTION_ID = 'hardware-ui-dfm-check'
/** Host plugin row id whose volatile config backs the product settings page. */
export const HARDWARE_CONFIG_ENTRY = 'hardware-artifacts'

declare global {
  interface Window {
    /**
     * Desktop's preload surface, reached through `contextBridge` (PO-02).
     *
     * Only the member this plugin needs is declared: Desktop windows run with
     * `contextIsolation: true`, so the plugin cannot publish a callback by
     * assigning a window global — it must hand the callback to preload, which
     * the caption menu then runs.
     */
    dshDesktop?: {
      registerPlaceOrder?: (handler: () => boolean) => () => void
      /**
       * Step the Desktop window back while another native application opens.
       *
       * Mac hides the fullscreen workspace first, so the editor the user asked
       * for can actually appear on screen instead of staying behind its Space.
       */
      hideForExternalApp?: () => void | Promise<void>
      /**
       * The setup surface's two exits.
       *
       * Present only in the document the shell loaded for toolchain setup; absent
       * in the workspace, which closes and focuses itself the way it always has.
       */
      toolchainSetup?: {
        close?: () => void | Promise<void>
        openWorkspace?: () => void | Promise<void>
      }
      /** Desktop's embedded HQDFM bridge, published by the app preload. */
      dfm?: { readonly supported: boolean }
    }
  }
}

interface SlotSpec {
  name: string
  id?: string
  key?: string
  order?: number
  label?: () => string
  /** Makes the renderer re-derive the entry's `t` seat on a locale switch. */
  locale?: string
  store?: unknown
  inject?: (...args: unknown[]) => unknown
}

interface ClientContext {
  readonly slots?: {
    inject(key: string, callback: () => () => void): () => void
    register(spec: SlotSpec, component: unknown): () => void
  }
  /** DSH's locale service; optional so a Host without it still gets the panel. */
  readonly locale?: CopyLocale
  /** Cordis service lookup; the host-context helper reads the shell fact from it. */
  readonly get?: (name: string) => unknown
  readonly sidebarRight?: {
    mounted?: { getSnapshot(): string | undefined }
    openTabs?: { getSnapshot(): readonly { sessionId: string; tabId: string; kind: string }[] }
    openTab(kind: string, options?: {
      params?: Readonly<Record<string, unknown>>
      revealIfOpened?: boolean
      replaceTab?: string
    }): void
    close?: (tabId: string) => void
  }
  readonly sidebarRightTabs?: {
    register(definition: {
      id: string
      kind: string
      keepMounted?: boolean
      /** One tab per order; without it every order would share one page. */
      multiple?: boolean
      title: (address: string) => string
      /**
       * Seed this kind into a fresh docked pane, i.e. make it the page the
       * expand button opens. At most one registered type may declare it.
       */
      default?: boolean
    }): () => void
  }
  readonly configForms?: {
    get<T>(entryId: string): ConfigFormLike<T>
  }
  /**
   * Workspace byte reads, used to resolve the child sheets a schematic declares.
   *
   * Readable only from inside a nested `inject(['remote', …])` scope: Cordis
   * throws `cannot get property "remote" without inject` on a direct access, and
   * declaring `remote` on the whole plugin would drop the product panel on a
   * Host that has no client remote.
   */
  readonly remote?: { readonly workspaceFiles?: WorkspaceReadWire }
  readonly sessions?: WorkspaceSessions
  /** DSH's document-renderer registry; absent on a Host without document previews. */
  readonly documentPreviews?: DocumentClientContext['documentPreviews']
  effect?(fn: () => (() => void) | void, label?: string): void
  inject?(dependencies: readonly string[], callback: (scope: ClientContext) => void): void
}

/** Holder for a dependency that arrives after this plugin installs its renderers. */
interface WorkspaceHolder {
  files?: WorkspaceReadWire
  sessions?: WorkspaceSessions
}

/**
 * Build the companion-file reader for the 3D document body.
 *
 * An OBJ's MTL, its textures and a glTF's external buffers are ordinary files
 * beside the document, and §5.4/§5.5 allow exactly one way to read them: DSH's
 * own bounded file read. So this is the same `readBytes` the sheet probe uses,
 * with the whole file requested — no second HTTP server, no `file://` path
 * handed to the renderer, and no plugin-local filesystem access.
 *
 * A companion that cannot be read resolves to `undefined` rather than throwing:
 * the model renders with the geometry it has and the status line lists what was
 * missing (§5.4). Same holder as the probe, so a late `remote` still works.
 * @param workspace - holder filled by nested injection once `remote` is available.
 * @returns a per-session reader factory that stays usable across a late dependency.
 */
function companionReaderFactory(workspace: WorkspaceHolder): (sessionId: string, address: string) => CompanionReader | undefined {
  return (sessionId, address) => {
    const files = workspace.files
    if (files === undefined) return undefined
    const scope = documentWorkspaceScope(sessionId, address, sessionWorkspaceScope(workspace.sessions, sessionId))
    if (scope === undefined) return undefined
    const reader = workspaceReaderFor(files, scope)
    return async (path, signal) => {
      try {
        const result = await reader.readBytes(sessionId, path, {}, signal)
        if (!result.ok || !result.value.eof) return undefined
        return new Uint8Array(result.value.data)
      } catch {
        return undefined
      }
    }
  }
}

/** Artifact kind discriminator carried in navigation params. */
export function kindForPath(path: string): string {
  if (path.toLowerCase().endsWith('.kicad_sch')) return 'schematic'
  if (path.toLowerCase().endsWith('.kicad_pcb')) return 'pcb'
  if (path.toLowerCase().endsWith('.kicad_pro')) return 'project'
  return 'file'
}

/** Install all product UI contributions on a DSH client context. */
export function apply(ctx: ClientContext): void {
  // Root scope: the settings section. The viewer owns the session scope below.
  const rootStore = createHardwareStore()
  // Session scope: each viewer owns its own selection/discovery state.
  const viewerStore = createHardwareStore()
  let navigation = 0
  const effect = (fn: () => (() => void) | void, label: string): void => {
    if (ctx.effect !== undefined) ctx.effect(fn, label)
    else fn()
  }

  // Register the product's zh/en dictionaries with DSH's locale service and
  // bind the copy facade to the active language. Everything below reads through
  // that facade, so a language switch follows the host setting without any
  // render site knowing about locales.
  const disposeCopy = installCopyLocale(ctx.locale)
  effect(() => disposeCopy, 'hardware-ui: dictionaries')

  const controller: HardwareController = {
    discover(cwd, project, session) {
      return loadProjects(cwd, project, session)
    },
    installations() {
      return loadInstallations()
    },
    async saveInstallation(application, root) {
      const form = ctx.configForms?.get<HardwareInstallationConfig>(HARDWARE_CONFIG_ENTRY)
      if (form === undefined) throw new Error(COPY.settings.hostSettingsUnavailable)
      const field = application === 'kicad' ? 'kicadRoot' : 'solidcraftRoot'
      const accepted = await form.set(field, root)
      if (!accepted) {
        throw new Error(COPY.settings.hostRejected(application === 'kicad' ? 'KiCad' : 'SolidCraft'))
      }
    },
    configForm() {
      return ctx.configForms?.get<HardwareInstallationConfig>(HARDWARE_CONFIG_ENTRY)
    },
    openDestination(destination, path) {
      navigation += 1
      const kind = path === undefined ? undefined : kindForPath(path)
      const params: ViewerNavigationParams = {
        destination,
        ...(path === undefined ? {} : { path }),
        ...(kind === undefined ? {} : { kind }),
        navigationRevision: navigation,
      }
      ctx.sidebarRight?.openTab(HARDWARE_TAB_KIND, {
        params: params as unknown as Readonly<Record<string, unknown>>,
        revealIfOpened: true,
      })
    },
    // One tab, not one per click: a menu that is pressed twice must reveal what
    // the first press opened rather than stack two project lists.
    placeOrder() {
      const tabs = ctx.sidebarRight
      if (tabs === undefined) return false
      tabs.openTab(PLACE_ORDER_TAB_KIND, { revealIfOpened: true })
      return true
    },
    /**
     * Hand the chosen project to the existing order destination. The path and
     * the project travel in the navigation params, so the viewer discovers that
     * project and the order panel packages the board — no second packaging path.
     */
    orderProject(request) {
      navigation += 1
      const params: ViewerNavigationParams = {
        destination: 'order',
        path: request.boardPath,
        kind: 'pcb',
        projectPath: request.projectPath,
        ...(request.schematicPath === undefined ? {} : { schematicPath: request.schematicPath }),
        orderKind: request.kind,
        navigationRevision: navigation,
      }
      ctx.sidebarRight?.openTab(HARDWARE_TAB_KIND, {
        params: params as unknown as Readonly<Record<string, unknown>>,
        revealIfOpened: true,
      })
    },
    async openNative(request) {
      await openArtifact({
        application: request.application,
        artifactPath: request.artifactPath,
        kind: request.kind,
      })
    },
  }

  // One toolchain controller for every seat (§10.5). Created here, not inside a
  // component, so the wizard step, the Settings section, the notices and the
  // sidebar dot share one poll and one idea of what is configured — and a
  // download keeps running while the user navigates or closes the panel.
  //
  // One per *document*, not per application: the dedicated setup window
  // (`docs/tasks/dedicated-window.md` §5) is a second document with its own
  // client controller, and both drive the same Host service — the single
  // provisioning owner, which joins a second install of a component instead of
  // starting another.
  const toolchain = new ToolchainController()
  // The client composition's host facts (shell + native embedding), published
  // before this plugin mounts. The workbench reads `nativeEmbedding` to decide
  // whether to expose its embedded DFM destination.
  const host = optionalClientHostOf({ get: name => ctx.get?.(name) })
  const face = {
    openManufacture:(path:string,project?:string)=>ctx.sidebarRight?.openTab('huaqiu-engineering-workbench-manufacture',{
      revealIfOpened:true,params:{view:'manufacture',fabTab:'order',project,path,requestId:crypto.randomUUID()},
    }),
    ...controller, toolchain, nativeEmbedding: host?.capabilities.nativeEmbedding === true }
  effect(() => { toolchain.start(); return () => { toolchain.stop() } }, 'hardware-ui: toolchain capability')

  // Which document this is: the workspace, or the Hardware Environment surface
  // the installer's launch asked for. Decided once, from the URL the shell loaded
  // into its one window (`apps/desktop/src/toolchain-setup-route.ts`).
  const setupDocument = typeof window !== 'undefined' && isSetupWindow(window.location.search)

  effect(() => ctx.sidebarRightTabs?.register({
    id: ORDER_TAB_ID,
    kind: ORDER_TAB_KIND,
    multiple: true,
    title: () => COPY.order.tabTitle,
  }) ?? (() => {}), 'hardware-ui: order tab type')

  effect(() => ctx.sidebarRightTabs?.register({
    id: HARDWARE_TAB_ID,
    kind: HARDWARE_TAB_KIND,
    keepMounted: true,
    // The panel's default page: an expansion seeds this kind into the empty
    // docked pane, replacing the product's general-purpose start page.
    default: true,
    title: () => COPY.product.name,
  }) ?? (() => {}), 'hardware-ui: right-panel tab type')

  // The Place Order view is its own tab: reachable with no engineering document
  // open, and a single instance so a second menu click only brings it forward.
  effect(() => ctx.sidebarRightTabs?.register({
    id: PLACE_ORDER_TAB_ID,
    kind: PLACE_ORDER_TAB_KIND,
    title: () => COPY.order.placeOrder.title,
  }) ?? (() => {}), 'hardware-ui: place order tab type')

  // The desktop shell's Place Order menu (PO-02) needs one thing from this
  // plugin: a way to ask for the workflow. Desktop preload owns the registry
  // (`dshDesktop.registerPlaceOrder`) and the caption entry runs whatever is
  // registered, so the menu never reaches into business logic. Leaving the
  // registration behind when the plugin unloads keeps "not loaded" honest.
  //
  // The shell fact decides whether that handshake exists at all: probing the
  // preload global here would make this plugin a second detector of its host.
  if (typeof window !== 'undefined' && host?.capabilities.desktopBridge === true) {
    effect(() => {
      const unregister = window.dshDesktop?.registerPlaceOrder?.(() => controller.placeOrder())
      return () => { unregister?.() }
    }, 'hardware-ui: place order handle')
  }

  const slots = ctx.slots
  if (slots === undefined) return

  effect(() => slots.inject('sidebar.right.pane.tab', () => slots.register({
    name: 'sidebar.right.pane.tab',
    key: HARDWARE_TAB_ID,
    locale: HARDWARE_UI_NS,
    store: viewerStore,
    inject: () => face,
  }, HardwareViewerBody)), 'hardware-ui: viewer body')

  // The chip's own title. A tab type's `title(address)` is captured at open time
  // and a later navigation only reveals the tab it already found, so the chip
  // needs this live seat to keep naming the destination the viewer is showing.
  // Same handle as the body: both seats are `session` scope, and one viewer has
  // exactly one destination.
  effect(() => slots.inject('sidebar.right.pane.tab.title', () => slots.register({
    name: 'sidebar.right.pane.tab.title',
    key: HARDWARE_TAB_ID,
    locale: HARDWARE_UI_NS,
    store: viewerStore,
  }, HardwareViewerTitle)), 'hardware-ui: viewer title')

  effect(() => slots.inject('sidebar.right.pane.tab', () => slots.register(
    orderTabRegistration() as never,
    OrderTabBody,
  )), 'hardware-ui: order page body')

  // Project selection for the Place Order workflow: same panel seat, its own tab.
  effect(() => slots.inject('sidebar.right.pane.tab', () => slots.register({
    name: 'sidebar.right.pane.tab',
    key: PLACE_ORDER_TAB_ID,
    locale: HARDWARE_UI_NS,
    inject: () => ({
      discover: controller.discover,
      installations: controller.installations,
      orderProject: controller.orderProject,
    }),
  }, PlaceOrderBody)), 'hardware-ui: place order body')

  effect(() => slots.inject('settings.section', () => slots.register({
    name: 'settings.section',
    id: HARDWARE_SETTINGS_ID,
    order: 85,
    label: () => COPY.product.name,
    locale: HARDWARE_UI_NS,
    store: rootStore,
    inject: () => face,
  }, HardwareSettingsSection)), 'hardware-ui: CAD installation settings')

  // Settings navigation icon, keyed by the section id it belongs to. Without it
  // the settings shell falls back to its default gear for this section.
  effect(() => slots.inject('settings.section.icon', () => slots.register({
    name: 'settings.section.icon',
    id: HARDWARE_SETTINGS_ID,
  }, HardwareSettingsIcon)), 'hardware-ui: hardware settings icon')

  // First run is a `settings.onboarding` step, not a panel drawer: the shell
  // mounts it on a blank first session, and the step owns its own modal chrome.
  // Registering here also makes `openOnboarding('hardware-engineering-toolchain')`
  // work from the launcher when a user wants the wizard back.
  //
  // The setup surface is the one document that must not: the workspace wizard is
  // not what it shows, and mounting both would put a modal inside the document
  // whose whole job is that modal's replacement.
  if (!setupDocument) {
    effect(() => slots.inject('settings.onboarding', () => slots.register({
      name: 'settings.onboarding',
      id: TOOLCHAIN_ONBOARDING_STEP,
      order: 12,
      label: () => COPY.toolchain.onboardingTitle,
      locale: HARDWARE_UI_NS,
      inject: () => ({
        toolchain,
        configForm: () => ctx.configForms?.get<HardwareInstallationConfig>(HARDWARE_CONFIG_ENTRY),
      }),
    }, ToolchainOnboarding)), 'hardware-ui: toolchain onboarding step')
  }

  // The installer's setup surface: the same controller, model and rows, painted
  // full-page with no workspace around them. Registered only in the document the
  // shell loaded for it, so the workspace is never covered by an installation
  // surface it did not ask for.
  //
  // The registration alone would still leave the shell rendering behind the
  // surface; `setup-document.ts` hides it, and the surface portals into `<body>`
  // so that rule leaves exactly one thing on screen: the dialog.
  if (setupDocument) {
    effect(() => applySetupDocument(), 'hardware-ui: setup document')
    effect(() => slots.inject('shell.overlay', () => slots.register({
      name: 'shell.overlay',
      id: 'hardware-ui-toolchain-setup-window',
      locale: HARDWARE_UI_NS,
      inject: () => ({ controller: toolchain }),
    }, SetupSurface)), 'hardware-ui: toolchain setup window')
  }

  // Notices ride the shell overlay (§11): a download that finished while the
  // user was reading a schematic must still reach them, and no failure here
  // opens a modal.
  effect(() => slots.inject('shell.overlay', () => slots.register({
    name: 'shell.overlay',
    id: 'hardware-ui-toolchain-toasts',
    locale: HARDWARE_UI_NS,
    inject: () => ({ controller: toolchain }),
  }, ToolchainToastHost)), 'hardware-ui: toolchain notices')

  // An order page belongs in DSH's built-in Browser tab beside its board, not
  // in an iframe of our own or the OS browser. The PCB and PCBA order forms open
  // there from the first step, so the vendor's Next step (smt.hqchip.com) stays
  // in the same unified Browser experience. When this Host has no sidebar, the
  // opener reports failure and `openOrderPage` falls back, so a placed order is
  // never lost to a missing tab.
  setOrderPageOpener(url => {
    const tabs = ctx.sidebarRight
    if (tabs === undefined) return false
    tabs.openTab('browser', { params: { url } })
    return true
  }, message => toolchain.toast('error', message))
  if (typeof document !== 'undefined') {
    effect(() => installOrderLinks(document), 'hardware-ui: order links')
  }

  // Agent-driven orders end in a tool result, which no client code sees. The
  // watcher reads the transcript and opens the page through the same opener.
  effect(() => slots.inject('conversation.session.header.actions', () => slots.register({
    name: 'conversation.session.header.actions',
    id: 'hardware-ui-order-watcher',
    order: 999,
    inject: () => ({}),
  }, OrderWatcher)), 'hardware-ui: order page in a Browser tab')

  // `Open in KiCad` and `Open in SolidCraft` (§4 of the toolchain-aware task):
  // one component, one launch route, two registrations on the document header's
  // own action list. DSH renders that list only once the previewed file's Host
  // path is known, so neither action derives, guesses or rewrites a path — each
  // asks the Host to launch the configured GUI and reports what it confirmed.
  //
  // Two registrations rather than one action with a selector: the labels are
  // application-specific, and §4 forbids a generic application chooser. They
  // never appear together either, because the Host's verified format lists are
  // disjoint — a document has exactly one route.
  //
  // `order` decides which action leads the header. DSH's own "open with the
  // system default application" control registers on this list at the default
  // order 0, so a positive order puts ours after it. SolidCraft takes a negative
  // one: a `.step` or `.stl` document hands off to the *configured* SolidCraft
  // first, whatever Windows associates the suffix with — the requirement is that
  // the toolchain configuration, not the OS default app, decides the primary
  // option. KiCad keeps its long-standing position behind that control, because
  // no KiCad document is shared with another application here.
  const documentActions: readonly { application: NativeApplication; id: string; order: number }[] = [
    { application: 'kicad', id: KICAD_ACTION_ID, order: 90 },
    { application: 'solidcraft', id: SOLIDCRAFT_ACTION_ID, order: -10 },
  ]
  for (const entry of documentActions) {
    effect(() => slots.inject(DOCUMENT_ACTION_SLOT, () => slots.register({
      name: DOCUMENT_ACTION_SLOT,
      id: entry.id,
      order: entry.order,
      locale: HARDWARE_UI_NS,
      inject: (): ApplicationActionInjected => ({
        application: entry.application,
        installations: () => loadInstallations(),
        open: path => openArtifact({
          application: entry.application,
          artifactPath: path,
          // A label for the route's own bookkeeping: the launch resolves the
          // executable by suffix, so `kind` is never a dispatch decision.
          kind: entry.application === 'kicad' ? kindForPath(path) : 'mechanical-3d',
        }),
        notify: (tone, text) => toolchain.toast(tone, text),
        // Availability follows the live configuration: a settings write re-reads
        // the installation report instead of waiting for a DSH restart (§5).
        subscribe: listener => toolchain.onCapabilityChange(listener),
      }),
    }, OpenInApplicationAction)), `hardware-ui: open in ${entry.application} action`)
  }

  // `DFM 检查` on a `.kicad_pcb` document: export Gerbers once here, then hand
  // the dataset to the single DFM tab registered by the engineering workbench.
  // `order: 85` puts it just left of `Open in KiCad` (order 90).
  effect(() => slots.inject(DOCUMENT_ACTION_SLOT, () => slots.register({
    name: DOCUMENT_ACTION_SLOT,
    id: DFM_CHECK_ACTION_ID,
    order: 85,
    locale: HARDWARE_UI_NS,
    inject: (): DfmCheckActionInjected => ({
      installations: () => loadInstallations(),
      canDfm: () => typeof window !== 'undefined' && window.dshDesktop?.dfm?.supported === true,
      exportGerber: path => exportDfmGerber({ source: 'kicad', path, inputPath: path }),
      openDfmTab: (path, dataset) => {
        const tabs = ctx.sidebarRight
        if (tabs === undefined) throw new Error('sidebarRight is unavailable')
        navigation += 1
        const params: DfmCheckTabParams = {
          path,
          source: 'kicad',
          datasetId: dataset.datasetId,
          gerberDirectory: dataset.directory,
          navigationRevision: navigation,
        }
        // One DFM check tab per session: navigate the existing tab in place
        // (using `replaceTab` so a floating/other-pane tab is found too), and
        // clean up any duplicates left by an earlier multi-instance layout.
        const sessionId = tabs.mounted?.getSnapshot()
        const inventory = sessionId === undefined ? [] : tabs.openTabs?.getSnapshot() ?? []
        const replaceTab = sessionId === undefined ? undefined : findDfmCheckTabId(inventory, sessionId)
        if (sessionId !== undefined) {
          for (const extra of extraDfmCheckTabIds(inventory, sessionId)) tabs.close?.(extra)
        }
        tabs.openTab(DFM_CHECK_TAB_KIND, {
          params: params as unknown as Readonly<Record<string, unknown>>,
          revealIfOpened: true,
          ...(replaceTab === undefined ? {} : { replaceTab }),
        })
      },
      releaseGerber: datasetId => releaseDfmGerber(datasetId),
      notify: (tone, text) => toolchain.toast(tone, text),
      subscribe: listener => toolchain.onCapabilityChange(listener),
    }),
  }, DfmCheckAction)), 'hardware-ui: dfm check action')

  // Document renderers ride DSH's own document pipeline: they contribute
  // registry entries and bodies, and nothing else. Installed through a nested
  // injection so a Host without the document-preview service loses only the
  // ECAD previews, not the product panel.
  //
  // The companion reader's dependency is acquired in its own nested injection
  // rather than read off `ctx` (Cordis throws on an undeclared access) or
  // declared plugin-wide (which would take the product panel down with it on a
  // Host without a client remote).
  const workspace: WorkspaceHolder = {}
  const documentOptions = {
    readCompanion: companionReaderFactory(workspace),
  }
  if (ctx.inject !== undefined) {
    ctx.inject(['remote', 'remote:workspaceFiles', 'sessions'], (scope) => {
      workspace.files = scope.remote?.workspaceFiles
      workspace.sessions = scope.sessions
    })
    ctx.inject(['documentPreviews'], (scope) => {
      installDocumentPreviews(scope as unknown as DocumentClientContext, documentOptions)
    })
  } else {
    installDocumentPreviews(ctx as unknown as DocumentClientContext, documentOptions)
  }
}

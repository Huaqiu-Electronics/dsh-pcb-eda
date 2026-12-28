/**
 * User-visible copy for the Hardware Engineering UI, backed by DSH's locale
 * service.
 *
 * The dictionaries live in {@link ./locales.ts} in the same zh-source/en-checked
 * shape as `@huaqiu/dsh-huaqiu-about` and the other bilingual plugins. `apply`
 * registers them as namespace {@link HARDWARE_UI_NS} and binds a translator;
 * this module keeps the structured call-site API (nested groups, interpolation
 * as functions, string arrays) so nothing that renders needs to change when a
 * language switches. DSH dictionaries are flat `{name}` templates, so the
 * lookup and interpolation happen here, at read time.
 *
 * Reads are deliberately getters/functions, never captured constants: DSH's
 * renderer re-renders every slot outlet on a locale change, and `bind()` reads
 * the active locale at call time. Before a locale service is bound (unit tests,
 * a Host without one), the context-independent zh dictionary is used — the
 * behaviour this module had when it shipped zh-only.
 *
 * Wording rules that hold across both languages:
 *   - Commands, file names, extension names, and host paths are NOT translated
 *     (`kicad-cli`, `.kicad_pcb`, `Settings → Hardware Engineering`).
 *   - Host-origin text is never re-spelled here: {@link describeHostError} maps
 *     a stable host `code` to a sentence and appends the host detail only where
 *     it is technical output (kicad-cli stderr) rather than prose.
 *   - Interpolation is a function, not a `{placeholder}` at the call site: a
 *     function cannot be rendered with its placeholders unfilled by accident.
 *
 * Adding a language is mechanical: add its dictionary to `locales.ts` (checked
 * against the `zh` key union) and pass it to `locale.register` in `index.ts`.
 * No render site moves.
 *
 * @module @huaqiu/dsh-hardware-ui/client/copy
 */

import { en, zh, type HardwareCopyKey } from './locales.js'

/** DSH locale namespace owned by this plugin. */
export const HARDWARE_UI_NS = 'hardware-ui.huaqiu'

/** Fallback dictionary locale, used only until DSH's locale service is bound. */
export const LOCALE = 'zh_CN' as const

export type TranslateCopy = (key: HardwareCopyKey, params?: Record<string, unknown>) => string

/** The slice of DSH's client locale service this module needs. */
export interface CopyLocale {
  register(namespace: string, dictionaries: { readonly zh: typeof zh; readonly en: typeof en }): unknown
  bind(namespace: string): (key: string, params?: Record<string, unknown>) => string
  /** DSH's locale service notifies subscribers on every locale snapshot change. */
  subscribe?(listener: () => void): () => void
}

/**
 * One blocker code, spelled; an unknown code falls back to itself.
 *
 * These are the only codes preparation can answer with: the parts that cannot be
 * placed. A missing or unconfirmed purchase is not among them, because the vendor
 * portal matches or skips those lines and refusing here would only strand an order.
 */
function blockerReason(code: string): string {
  switch (code) {
    case 'no-components': return translateCopy('order.blockerNoComponents')
    case 'missing-position': return translateCopy('order.blockerMissingPosition')
    case 'no-positions': return translateCopy('order.blockerNoPositions')
    default: return code
  }
}

function interpolate(template: string, params?: Record<string, unknown>): string {
  return template.replace(/\{([A-Za-z][\w.-]*)\}/gu, (match, name: string) => {
    const value = params?.[name]
    return value === undefined ? match : String(value)
  })
}

const fallback: TranslateCopy = (key, params) => interpolate(zh[key], params)
let active: TranslateCopy = fallback
const copyListeners = new Set<() => void>()

function notifyCopyListeners(): void {
  for (const listener of [...copyListeners]) {
    try {
      listener()
    } catch {
      /* one crashing subscriber must not strand the others on stale copy */
    }
  }
}

/** Read one dictionary entry through the active locale. */
export function translateCopy(key: HardwareCopyKey, params?: Record<string, unknown>): string {
  return active(key, params)
}

/**
 * Subscribe to active-locale changes for non-React surfaces (the 3D viewport).
 * The callback fires after DSH's locale service publishes a new snapshot; reads
 * through {@link translateCopy} / {@link COPY} already return the new language.
 */
export function subscribeCopyLocale(listener: () => void): () => void {
  copyListeners.add(listener)
  return () => {
    copyListeners.delete(listener)
  }
}

/**
 * Bind the copy facade to DSH's locale service.
 *
 * Call once from the client entry. The returned disposer restores the zh
 * fallback so an HMR reload cannot leave a stale binding behind.
 */
export function installCopyLocale(locale?: CopyLocale): () => void {
  if (locale === undefined) return () => {}
  const dispose = locale.register(HARDWARE_UI_NS, { zh, en })
  const bound = locale.bind(HARDWARE_UI_NS)
  const installed: TranslateCopy = (key, params) => bound(key, params)
  active = installed
  const unsubscribe = locale.subscribe?.(notifyCopyListeners)
  notifyCopyListeners()
  return () => {
    if (typeof unsubscribe === 'function') unsubscribe()
    if (active === installed) active = fallback
    if (typeof dispose === 'function') dispose()
  }
}

export const COPY = {
  /** Product name — tab title, settings section label, wizard title. */
  product: {
    get name(): string { return translateCopy('product.name') },
  },

  /** The four persistent destinations, in `DESTINATIONS` order. */
  destinations: {
    get schematic(): string { return translateCopy('destinations.schematic') },
    get pcb(): string { return translateCopy('destinations.pcb') },
    get '3d'(): string { return translateCopy('destinations.3d') },
    get order(): string { return translateCopy('destinations.order') },
  },

  /** Navigation row + viewer strip. */
  viewer: {
    discoveryFailed: (detail: string): string => translateCopy('viewer.discoveryFailed', { detail }),
    installationFailed: (detail: string): string => translateCopy('viewer.installationFailed', { detail }),
    get noArtifact(): string { return translateCopy('viewer.noArtifact') },
    get kicadMissing(): string { return translateCopy('viewer.kicadMissing') },
    kicadVersion: (version: string): string => translateCopy('viewer.kicadVersion', { version }),
    get openInKicad(): string { return translateCopy('viewer.openInKicad') },
    openInKicadTitle: (path: string): string => translateCopy('viewer.openInKicadTitle', { path }),
    get selectArtifactFirst(): string { return translateCopy('viewer.selectArtifactFirst') },
    get configureKicad(): string { return translateCopy('viewer.configureKicad') },
    get selectProject(): string { return translateCopy('viewer.selectProject') },
    // aria labels / titles (screen-reader text is visible text too)
    get projectField(): string { return translateCopy('viewer.projectField') },
    get schematicSheetField(): string { return translateCopy('viewer.schematicSheetField') },
    get boardField(): string { return translateCopy('viewer.boardField') },
    get ecadThemeLight(): string { return translateCopy('viewer.ecadThemeLight') },
    get ecadThemeDark(): string { return translateCopy('viewer.ecadThemeDark') },
    get ecadThemeFollowHost(): string { return translateCopy('viewer.ecadThemeFollowHost') },
    get ecadThemeToggleTitle(): string { return translateCopy('viewer.ecadThemeToggleTitle') },
    get ecadThemeFollowHostTitle(): string { return translateCopy('viewer.ecadThemeFollowHostTitle') },
  },

  /**
   * Empty viewers. A placeholder names what is missing and then says how to get
   * it: the agent creates hardware, so the copy points there instead of stopping
   * at "not available".
   */
  placeholder: {
    title: {
      get schematic(): string { return translateCopy('placeholder.title.schematic') },
      get pcb(): string { return translateCopy('placeholder.title.pcb') },
      get '3d'(): string { return translateCopy('placeholder.title.3d') },
      get order(): string { return translateCopy('placeholder.title.order') },
    },
    /** One sentence: what the agent can create for this destination. */
    guide: {
      get schematic(): string { return translateCopy('placeholder.guide.schematic') },
      get pcb(): string { return translateCopy('placeholder.guide.pcb') },
      get '3d'(): string { return translateCopy('placeholder.guide.3d') },
      get order(): string { return translateCopy('placeholder.guide.order') },
    },
    /** Shown instead of a destination guide when no project was discovered. */
    get noProject(): string { return translateCopy('placeholder.noProject') },
  },

  /**
   * Discovery outcomes. These are the panel's OWN sentences for a host state —
   * the host also sends a `message`, but re-deriving it here keeps the copy in
   * one place and lets the count/cwd be woven in. {@link issueText} bridges the
   * two: known codes get translated, unknown ones fall back to the host text.
   */
  discovery: {
    selectionRequiredCount: (count: number): string => translateCopy('discovery.selectionRequiredCount', { count }),
    get selectionRequiredArtifact(): string { return translateCopy('discovery.selectionRequiredArtifact') },
    get noProjectSelected(): string { return translateCopy('discovery.noProjectSelected') },
    get noSchematic(): string { return translateCopy('discovery.noSchematic') },
    get noBoard(): string { return translateCopy('discovery.noBoard') },
    get noBoardToOrder(): string { return translateCopy('discovery.noBoardToOrder') },
    // Host `issue.code` vocabulary.
    noProject: (cwd: string): string => cwd === ''
      ? translateCopy('discovery.noProject')
      : translateCopy('discovery.noProjectIn', { cwd }),
    missingProject: (path: string): string => translateCopy('discovery.missingProject', { path }),
    badManifest: (detail: string): string => translateCopy('discovery.badManifest', { detail }),
  },

  /** schematic / pcb / 3d stages. */
  preview: {
    get loading(): string { return translateCopy('preview.loading') },
    get kindSchematic(): string { return translateCopy('preview.kindSchematic') },
    get kindBoard(): string { return translateCopy('preview.kindBoard') },
    revision: (revision: string): string => translateCopy('preview.revision', { revision }),
    get ecadHint(): string { return translateCopy('preview.ecadHint') },
    ecadKindMismatch: (expected: string, actual: string): string =>
      translateCopy('preview.ecadKindMismatch', { expected, actual }),
    get ecadOverlay(): string { return translateCopy('preview.ecadOverlay') },
    get kicadNotConfigured(): string { return translateCopy('preview.kicadNotConfigured') },
    get glbExporting(): string { return translateCopy('preview.glbExporting') },
    get glbLoading(): string { return translateCopy('preview.glbLoading') },
    get glbCached(): string { return translateCopy('preview.glbCached') },
    get glbGenerated(): string { return translateCopy('preview.glbGenerated') },
    get glbOverlay(): string { return translateCopy('preview.glbOverlay') },
  },

  /** Order Placing destination. */
  order: {
    get title(): string { return translateCopy('order.title') },
    get packaging(): string { return translateCopy('order.packaging') },
    get packageReady(): string { return translateCopy('order.packageReady') },
    get packagePending(): string { return translateCopy('order.packagePending') },
    get packageRunning(): string { return translateCopy('order.packageRunning') },
    get packageNotPrepared(): string { return translateCopy('order.packageNotPrepared') },
    get packageCard(): string { return translateCopy('order.packageCard') },
    packageFiles: (files: number, size: string): string => translateCopy('order.packageFiles', { files, size }),

    get pcbTitle(): string { return translateCopy('order.pcbTitle') },
    get pcbSubtitle(): string { return translateCopy('order.pcbSubtitle') },
    pcbSummary: (zip: string, files: number, size: string): string =>
      translateCopy('order.pcbSummary', { zip, files, size }),
    get pcbAction(): string { return translateCopy('order.pcbAction') },

    get smtTitle(): string { return translateCopy('order.smtTitle') },
    get smtSubtitle(): string { return translateCopy('order.smtSubtitle') },
    smtSummary: (placements: number, lines: number, size: string): string =>
      translateCopy('order.smtSummary', { placements, lines, size }),
    get smtAction(): string { return translateCopy('order.smtAction') },
    /** Kind name interpolated into the result sentences (not a standalone label). */
    get smtShort(): string { return translateCopy('order.smtShort') },

    get boardFile(): string { return translateCopy('order.boardFile') },
    get placements(): string { return translateCopy('order.placements') },
    get bomLines(): string { return translateCopy('order.bomLines') },
    get credential(): string { return translateCopy('order.credential') },
    get signedIn(): string { return translateCopy('order.signedIn') },
    get signedOut(): string { return translateCopy('order.signedOut') },

    /**
     * One blocker of an assembly order, phrased for the person looking at it.
     *
     * The BOM store reports a stable `code` and the designators it applies to; the
     * sentence is chosen here, and unknown codes fall back to the code itself so a
     * newer host cannot render an empty list item.
     */
    blocker: (code: string, designators: readonly string[]): string => {
      const sentence = blockerReason(code)
      return designators.length === 0 ? sentence : `${designators.join(', ')} — ${sentence}`
    },
    /** Every blocker of one refusal in one line. */
    blockedBy: (lines: readonly string[]): string => translateCopy('order.blockedBy', { lines: lines.join('；') }),

    get bomSource(): string { return translateCopy('order.bomSource') },
    get bomSourceValue(): string { return translateCopy('order.bomSourceValue') },

    get signInToOrder(): string { return translateCopy('order.signInToOrder') },
    get signInToOrderSmt(): string { return translateCopy('order.signInToOrderSmt') },
    get waitingForPackage(): string { return translateCopy('order.waitingForPackage') },
    get configureToPackage(): string { return translateCopy('order.configureToPackage') },
    get selectRootSchematic(): string { return translateCopy('order.selectRootSchematic') },

    // Board facts (values keep their units, which are not prose).
    get layers(): string { return translateCopy('order.layers') },
    layersValue: (layers: number): string => translateCopy('order.layersValue', { layers }),
    get outline(): string { return translateCopy('order.outline') },
    get thickness(): string { return translateCopy('order.thickness') },
    get minTrace(): string { return translateCopy('order.minTrace') },
    get minDrill(): string { return translateCopy('order.minDrill') },
    get outerCopper(): string { return translateCopy('order.outerCopper') },
    get defaultValue(): string { return translateCopy('order.defaultValue') },
    copperValue: (oz: number | string): string => translateCopy('order.copperValue', { oz }),

    get agentEntryPoints(): string { return translateCopy('order.agentEntryPoints') },
    get submitting(): string { return translateCopy('order.submitting') },

    get tabTitle(): string { return translateCopy('order.tabTitle') },
    tabOrder: (id: string): string => translateCopy('order.tabOrder', { id }),
    get tabMissing(): string { return translateCopy('order.tabMissing') },
    get tabAddressHint(): string { return translateCopy('order.tabAddressHint') },
    get openInSystemBrowser(): string { return translateCopy('order.openInSystemBrowser') },

    get resultTitlePcb(): string { return translateCopy('order.resultTitlePcb') },
    get resultTitleSmt(): string { return translateCopy('order.resultTitleSmt') },
    get resultLaunched(): string { return translateCopy('order.resultLaunched') },
    get resultReady(): string { return translateCopy('order.resultReady') },
    get resultNote(): string { return translateCopy('order.resultNote') },
    resultLaunchedMessage: (kind: string): string => translateCopy('order.resultLaunchedMessage', { kind }),
    resultReadyMessage: (kind: string): string => translateCopy('order.resultReadyMessage', { kind }),
    get openInBrowser(): string { return translateCopy('order.openInBrowser') },
    get opening(): string { return translateCopy('order.opening') },
    get copyUrl(): string { return translateCopy('order.copyUrl') },
    get copied(): string { return translateCopy('order.copied') },

    /**
     * The one-click contract, stated once where the click happens.
     *
     * There is no confirmation dialog: the button uploads, so the panel says
     * that plainly instead of asking afterwards.
     */
    get uploadHint(): string { return translateCopy('order.uploadHint') },

    get batch(): string { return translateCopy('order.batch') },
    batchUnits: (count: number): string => translateCopy('order.batchUnits', { count }),

    /**
     * The project-selection view in front of this destination.
     *
     * It only chooses *what* to order; the package, the price, the token and the
     * page stay where they already were, so this block is deliberately short.
     */
    placeOrder: {
      get title(): string { return translateCopy('order.placeOrder.title') },
      get lead(): string { return translateCopy('order.placeOrder.lead') },
      get workspace(): string { return translateCopy('order.placeOrder.workspace') },
      get workspaceUnknown(): string { return translateCopy('order.placeOrder.workspaceUnknown') },
      get refresh(): string { return translateCopy('order.placeOrder.refresh') },
      get refreshing(): string { return translateCopy('order.placeOrder.refreshing') },
      get loading(): string { return translateCopy('order.placeOrder.loading') },
      get noProjects(): string { return translateCopy('order.placeOrder.noProjects') },
      get noProjectsHint(): string { return translateCopy('order.placeOrder.noProjectsHint') },
      discoveryFailed: (detail: string): string =>
        translateCopy('order.placeOrder.discoveryFailed', { detail }),
      get colProject(): string { return translateCopy('order.placeOrder.colProject') },
      get colArtifacts(): string { return translateCopy('order.placeOrder.colArtifacts') },
      get colActions(): string { return translateCopy('order.placeOrder.colActions') },
      get pcbAction(): string { return translateCopy('order.placeOrder.pcbAction') },
      get pcbaAction(): string { return translateCopy('order.placeOrder.pcbaAction') },
      boardCount: (count: number): string => translateCopy('order.placeOrder.boardCount', { count }),
      get noSchematic(): string { return translateCopy('order.placeOrder.noSchematic') },
      get noBoard(): string { return translateCopy('order.placeOrder.noBoard') },
      get needsKicad(): string { return translateCopy('order.placeOrder.needsKicad') },
      get kicadReady(): string { return translateCopy('order.placeOrder.kicadReady') },
      /** Emitted while the readiness probes are still in flight, never as a claim. */
      get checking(): string { return translateCopy('order.placeOrder.checking') },
      get needsSignIn(): string { return translateCopy('order.placeOrder.needsSignIn') },
      get signInReady(): string { return translateCopy('order.placeOrder.signInReady') },
      get selectedProject(): string { return translateCopy('order.placeOrder.selectedProject') },
      get multipleProjects(): string { return translateCopy('order.placeOrder.multipleProjects') },
    },
    quoteBasis: (count: number): string => translateCopy('order.quoteBasis', { count }),
  },

  /**
   * First-run wizard, following `docs/prototype/huaqiu_eda_hardware_toolchain_ux_prototype.html`.
   *
   * These texts are the prototype's own, so a reviewer can diff the running
   * modal against the design instead of translating in their head.
   */
  wizard: {
    get title(): string { return translateCopy('wizard.title') },
    get badge(): string { return translateCopy('wizard.badge') },
    get lead(): string { return translateCopy('wizard.lead') },
    /** Lead line when the Windows installer opened this page for a chosen component set. */
    requestLead: (components: string): string => translateCopy('wizard.requestLead', { components }),
    get callout(): string { return translateCopy('wizard.callout') },
    get kicadTitle(): string { return translateCopy('wizard.kicadName') },
    get kicadChip(): string { return translateCopy('wizard.kicadChip') },
    get kicadBlurb(): string { return translateCopy('wizard.kicadBlurb') },
    get kicadPlaceholder(): string { return translateCopy('wizard.kicadPlaceholder') },
    get solidcraftPlaceholder(): string { return translateCopy('wizard.solidcraftPlaceholder') },
    get solidcraftTitle(): string { return translateCopy('wizard.solidcraftName') },
    get solidcraftChip(): string { return translateCopy('wizard.solidcraftChip') },
    get solidcraftBlurb(): string { return translateCopy('wizard.solidcraftBlurb') },
    get selectFile(): string { return translateCopy('wizard.selectFile') },
    /**
     * The prototype's wizard badge once a tool is usable: `✓ Ready (v10.0.7)`.
     * It says "ready", not "configured", because the wizard is about what the user
     * can start using now — a path the Host just validated counts, saved or not.
     */
    ready: (label: string): string => translateCopy('wizard.ready', { label }),
    get readyDetected(): string { return translateCopy('wizard.readyDetected') },
    dontHave: (name: string): string => translateCopy('wizard.dontHave', { name }),
    get serverDownload(): string { return translateCopy('wizard.serverDownload') },
    get footer(): string { return translateCopy('wizard.footer') },
    get skip(): string { return translateCopy('wizard.skipNow') },
    get save(): string { return translateCopy('wizard.save') },
  },

  /**
   * The dedicated setup window the installer opens (`docs/tasks/dedicated-window.md`).
   *
   * Its job is one sentence long: install what the installer asked for, report
   * each tool separately, and get out of the way. Nothing here mentions projects,
   * sessions or the workspace, because this window never asks for one.
   */
  setup: {
    get title(): string { return translateCopy('setup.title') },
    get badge(): string { return translateCopy('setup.badge') },
    get lead(): string { return translateCopy('setup.lead') },
    get installed(): string { return translateCopy('setup.installed') },
    get installedPlain(): string { return translateCopy('setup.installedPlain') },
    installedVersion: (version: string): string => translateCopy('setup.installedVersion', { version }),
    get queued(): string { return translateCopy('setup.queued') },
    get queuedLead(): string { return translateCopy('setup.queuedLead') },
    get cancelled(): string { return translateCopy('setup.cancelled') },
    get cancel(): string { return translateCopy('setup.cancel') },
    get retry(): string { return translateCopy('setup.retry') },
    get install(): string { return translateCopy('setup.install') },
    get openDsh(): string { return translateCopy('setup.openDsh') },
    get close(): string { return translateCopy('setup.close') },
    get footNote(): string { return translateCopy('setup.footNote') },
    get doneTitle(): string { return translateCopy('setup.doneTitle') },
    get partialTitle(): string { return translateCopy('setup.partialTitle') },
    get failedTitle(): string { return translateCopy('setup.failedTitle') },
    get doneLead(): string { return translateCopy('setup.doneLead') },
    get partialLead(): string { return translateCopy('setup.partialLead') },
    get closeHint(): string { return translateCopy('setup.closeHint') },
  },

  /** Settings section (the two CAD installation roots). */
  settings: {
    get title(): string { return translateCopy('settings.title') },
    get lead(): string { return translateCopy('settings.lead') },
    get kicadTitle(): string { return translateCopy('settings.kicadTitle') },
    get kicadBlurb(): string { return translateCopy('settings.kicadCardBlurb') },
    get kicadPlaceholder(): string { return translateCopy('settings.kicadPlaceholder') },
    get solidcraftTitle(): string { return translateCopy('settings.solidcraftTitle') },
    get solidcraftBlurb(): string { return translateCopy('settings.solidcraftCardBlurb') },
    get solidcraftPlaceholder(): string { return translateCopy('settings.solidcraftPlaceholder') },
    pathField: (title: string): string => translateCopy('settings.pathField', { title }),
    get validate(): string { return translateCopy('settings.validate') },
    get validating(): string { return translateCopy('settings.validating') },
    get configured(): string { return translateCopy('settings.configured') },
    get notConfigured(): string { return translateCopy('settings.notConfigured') },
    get notDetected(): string { return translateCopy('settings.notDetected') },
    savedAndValidated: (application: string): string =>
      translateCopy('settings.savedAndValidated', { application }),
    savedButInvalid: (application: string, detail: string): string =>
      translateCopy('settings.savedButInvalid', { application, detail }),
    get hostSettingsUnavailable(): string { return translateCopy('settings.hostSettingsUnavailable') },
    hostRejected: (application: string): string => translateCopy('settings.hostRejected', { application }),
    get statusVerified(): string { return translateCopy('settings.statusVerified') },
    get statusAwaiting(): string { return translateCopy('settings.statusAwaiting') },
    get statusUnsaved(): string { return translateCopy('settings.statusUnsaved') },
    /** The fading success badge that replaces the (no longer printed) path line. */
    statusSavedBadge: (version: string): string => translateCopy('settings.statusSavedBadge', { version }),
    get statusSavedPlain(): string { return translateCopy('settings.statusSavedPlain') },
    download: (tool: 'kicad' | 'solidcraft', version: string): string => (tool === 'kicad'
      ? translateCopy('settings.downloadKicad', { version })
      : translateCopy('settings.downloadSolidCraft', { version })),
  },

  /**
   * Toolchain capability: discovery lines, status pills, download affordances
   * and the transient notices of §11. Every sentence here is one that only the
   * plugin can say — the Host's own text arrives separately and is passed
   * through {@link describeHostError} where it is technical.
   */
  toolchain: {
    get checking(): string { return translateCopy('toolchain.checking') },
    get kicadMissing(): string { return translateCopy('toolchain.kicadMissing') },
    get solidcraftMissing(): string { return translateCopy('toolchain.solidcraftMissing') },
    get discovering(): string { return translateCopy('toolchain.discovering') },
    get notDetected(): string { return translateCopy('toolchain.notDetected') },
    detected: (path: string, version: string): string => translateCopy('toolchain.detected', { path, version }),
    detectedInvalid: (path: string, detail: string): string =>
      translateCopy('toolchain.detectedInvalid', { path, detail }),
    get browse(): string { return translateCopy('toolchain.browse') },
    download: (name: string, version: string): string => translateCopy('toolchain.download', { name, version }),
    downloadUnavailable: (name: string): string => translateCopy('toolchain.downloadUnavailable', { name }),
    downloadUnavailableWith: (name: string, detail: string): string =>
      translateCopy('toolchain.downloadUnavailableWith', { name, detail }),
    get official(): string { return translateCopy('toolchain.official') },
    get downloading(): string { return translateCopy('toolchain.downloading') },
    get statusNotConfigured(): string { return translateCopy('toolchain.statusNotConfigured') },
    get browseTitle(): string { return translateCopy('toolchain.browseTitle') },

    // Executable picker (prototype §3): title, breadcrumb link, hint, footer.
    pickerTitle: (name: string): string => translateCopy('toolchain.pickerTitle', { name }),
    get pickerHint(): string { return translateCopy('toolchain.pickerHint') },
    get pickerNative(): string { return translateCopy('toolchain.pickerNative') },
    get pickerNativeWaiting(): string { return translateCopy('toolchain.pickerNativeWaiting') },
    get pickerRoot(): string { return translateCopy('toolchain.pickerRoot') },
    get pickerNoSelection(): string { return translateCopy('toolchain.pickerNoSelection') },
    get pickerOpen(): string { return translateCopy('toolchain.pickerOpen') },
    get pickerCancel(): string { return translateCopy('toolchain.pickerCancel') },
    pickerOrigin: (origin: 'managed' | 'system' | 'user-local'): string => (origin === 'managed'
      ? translateCopy('toolchain.pickerOriginManaged')
      : origin === 'user-local'
        ? translateCopy('toolchain.pickerOriginUserLocal')
        : translateCopy('toolchain.pickerOriginSystem')),
    get pickerValid(): string { return translateCopy('toolchain.pickerValid') },
    get pickerInvalid(): string { return translateCopy('toolchain.pickerInvalid') },
    get cancel(): string { return translateCopy('toolchain.cancel') },
    get retryCheck(): string { return translateCopy('toolchain.retryCheck') },
    get statusUnconfigured(): string { return translateCopy('toolchain.statusUnconfigured') },
    get statusValidating(): string { return translateCopy('toolchain.statusValidating') },
    get statusConfigured(): string { return translateCopy('toolchain.statusConfigured') },
    get statusInvalid(): string { return translateCopy('toolchain.statusInvalid') },
    statusDownloading: (percent: string): string => translateCopy('toolchain.statusDownloading', { percent }),
    get statusExtracting(): string { return translateCopy('toolchain.statusExtracting') },
    statusExtractingPercent: (percent: string): string =>
      translateCopy('toolchain.statusExtractingPercent', { percent }),
    get statusVerifying(): string { return translateCopy('toolchain.statusVerifying') },
    get statusPromoting(): string { return translateCopy('toolchain.statusPromoting') },
    get statusCancelling(): string { return translateCopy('toolchain.statusCancelling') },
    get statusDone(): string { return translateCopy('toolchain.statusDone') },
    get statusFailed(): string { return translateCopy('toolchain.statusFailed') },
    toastStarted: (name: string, version: string): string => translateCopy('toolchain.toastStarted', { name, version }),
    toastDownloaded: (name: string, version: string): string =>
      translateCopy('toolchain.toastDownloaded', { name, version }),
    toastExtracting: (name: string): string => translateCopy('toolchain.toastExtracting', { name }),
    toastInstalled: (name: string, version: string): string =>
      translateCopy('toolchain.toastInstalled', { name, version }),
    toastFailed: (name: string, detail: string): string => translateCopy('toolchain.toastFailed', { name, detail }),
    toastChecksum: (name: string): string => translateCopy('toolchain.toastChecksum', { name }),
    toastCancelled: (name: string): string => translateCopy('toolchain.toastCancelled', { name }),
    toastSaved: (name: string, version: string): string => translateCopy('toolchain.toastSaved', { name, version }),
    toastInvalid: (name: string, detail: string): string => translateCopy('toolchain.toastInvalid', { name, detail }),
    get toastSkipped(): string { return translateCopy('toolchain.toastSkipped') },
    browseUnsupported: (detail: string): string => translateCopy('toolchain.browseUnsupported', { detail }),
    get onboardingTitle(): string { return translateCopy('toolchain.onboardingTitle') },
    get onboardingLead(): string { return translateCopy('toolchain.onboardingLead') },
    get onboardingAria(): string { return translateCopy('toolchain.onboardingAria') },
    get skip(): string { return translateCopy('toolchain.skip') },
    get finish(): string { return translateCopy('toolchain.finish') },
    get footNote(): string { return translateCopy('toolchain.footNote') },
    indicator: (summary: string): string => translateCopy('toolchain.indicator', { summary }),
    get pending(): string { return translateCopy('toolchain.pending') },
  },

  /**
   * Host error sentences, keyed by the stable `code` in the route envelope
   * (`packages/hardware-artifacts/src/routes.ts`). A code missing here is not a
   * bug in the UI: the host detail is then shown verbatim, which is the right
   * answer for an unmodelled failure.
   */
  errors: {
    get unauthorized(): string { return translateCopy('errors.unauthorized') },
    get forbidden(): string { return translateCopy('errors.forbidden') },
    get 'missing-artifact'(): string { return translateCopy('errors.missing-artifact') },
    get 'unsupported-artifact'(): string { return translateCopy('errors.unsupported-artifact') },
    get 'invalid-identity'(): string { return translateCopy('errors.invalid-identity') },
    get 'missing-executable'(): string { return translateCopy('errors.missing-executable') },
    get 'not-configured'(): string { return translateCopy('errors.not-configured') },
    get 'too-large'(): string { return translateCopy('errors.too-large') },
    get 'export-timeout'(): string { return translateCopy('errors.export-timeout') },
    get 'export-failed'(): string { return translateCopy('errors.export-failed') },
    get 'unsupported-source'(): string { return translateCopy('errors.unsupported-source') },
    get 'invalid-gerber-dataset'(): string { return translateCopy('errors.invalid-gerber-dataset') },
    get 'invalid-archive'(): string { return translateCopy('errors.invalid-archive') },
    get 'hqpcb-lite-unavailable'(): string { return translateCopy('errors.hqpcb-lite-unavailable') },
    get 'hqpcb-lite-failed'(): string { return translateCopy('errors.hqpcb-lite-failed') },
    get 'launch-failed'(): string { return translateCopy('errors.launch-failed') },
    get 'stale-revision'(): string { return translateCopy('errors.stale-revision') },
    get 'invalid-request'(): string { return translateCopy('errors.invalid-request') },
    get 'invalid-application'(): string { return translateCopy('errors.invalid-application') },
    get 'confirmation-required'(): string { return translateCopy('errors.confirmation-required') },
    get 'invalid-order-url'(): string { return translateCopy('errors.invalid-order-url') },
    get 'order-unreachable'(): string { return translateCopy('errors.order-unreachable') },
    get 'order-rejected'(): string { return translateCopy('errors.order-rejected') },
    get 'quote-unreachable'(): string { return translateCopy('errors.quote-unreachable') },
    get 'quote-unreadable'(): string { return translateCopy('errors.quote-unreadable') },
    get 'not-found'(): string { return translateCopy('errors.not-found') },
    get 'method-not-allowed'(): string { return translateCopy('errors.method-not-allowed') },
    get 'unknown-job'(): string { return translateCopy('errors.unknown-job') },
    get internal(): string { return translateCopy('errors.internal') },
  },
}

export type HardwareCopy = typeof COPY

/**
 * Codes whose host detail is a technical tail worth keeping next to the
 * translated sentence: kicad-cli stderr, an HTTP failure, a backend payload.
 * For the rest the detail merely restates the sentence in English.
 */
const KEEPS_DETAIL = new Set([
  'export-failed',
  'hqpcb-lite-failed',
  // The tail is the OS-level reason a spawn failed (ENOENT, EACCES, bad image),
  // which is the only part of that failure the user can act on.
  'launch-failed',
  'order-unreachable',
  'order-rejected',
  // The tail is the service's own status or parse reason.
  'quote-unreachable',
  'quote-unreadable',
  'invalid-order-url',
  'internal',
])

/**
 * One host error → one sentence in the active locale.
 *
 * `detail` is the host's own message. Unknown codes keep it untouched, so an
 * unmodelled failure still says something specific instead of collapsing into
 * a generic "出错了".
 */
export function describeHostError(code: string | undefined, detail: string): string {
  if (code === undefined) return detail
  const sentence = (COPY.errors as Record<string, string | undefined>)[code]
  if (sentence === undefined) return detail
  return KEEPS_DETAIL.has(code) && detail !== ''
    ? `${sentence}${translateCopy('error.detail', { detail })}`
    : sentence
}

/**
 * Translate one discovery `issue` without losing the host's specifics.
 *
 * The count and the workspace come from the discovery result, not from the
 * host sentence, so the wording does not depend on how the host phrased it.
 */
export function issueText(
  issue: { readonly code: string; readonly message: string },
  context: { readonly cwd?: string; readonly count?: number } = {},
): string {
  switch (issue.code) {
    case 'selection-required':
      return context.count !== undefined && context.count > 1
        ? COPY.discovery.selectionRequiredCount(context.count)
        : COPY.discovery.selectionRequiredArtifact
    case 'no-project':
      return COPY.discovery.noProject(context.cwd ?? '')
    case 'missing-project':
      // Host text is `${path} does not exist`; the path is the useful half.
      return COPY.discovery.missingProject(issue.message.replace(/\s+does not exist\s*$/u, ''))
    case 'bad-manifest':
      return COPY.discovery.badManifest(issue.message.replace(/^invalid \.hardware-engineering\.json:\s*/u, ''))
    default:
      return issue.message
  }
}

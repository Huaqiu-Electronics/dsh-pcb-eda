/**
 * Structural view of the DSH document-preview seats this package extends.
 *
 * Why structural and not imported: the DSH client packages are not installed in
 * this repository (only `@deepseek-ai/cordis` is), and the sibling packages
 * declare the same seams by shape for the same reason (`dsh-eda-selection`,
 * `dsh-huaqiu-about`). Every field below is read from the framework's
 * published contract, not guessed:
 *
 * - `DocumentPreviewDefinition` / `DocumentLoadMode`
 *   `@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/document/registry.ts:6-33`
 * - `DocumentContent` / `DocumentBodyOwner` / `DocumentPreviewProps`
 *   `…/src/client/document/contract.ts:17-98`
 * - the owner fields a body actually receives, and the `locale`-less prop set
 *   `…/src/client/TextPreview.tsx:381-386`
 * - `sidebar.right.tab.document` is a keyed slot whose `key` is the definition
 *   id and whose props carry the enclosing tab reader
 *   `…/src/client/document/contract.ts:48-60`
 *
 * A drift in any of these is a compile-time failure here, not a runtime
 * surprise: the body components consume this module's types only.
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/contract
 */

/** Content delivery mode the document owner performs for a renderer. */
export type DocumentLoadMode = 'text-pages' | 'bytes-complete' | 'renderer'

/** One renderer implementation, independent of its keyed body registration. */
export interface DocumentPreviewDefinition {
  /** Unique implementation name, also the document slot key. */
  readonly id: string
  /** File suffixes without a leading dot; matching is case-insensitive. */
  readonly extensions: readonly string[]
  /** Suffixes among `extensions` that are not readable text. */
  readonly binaryExtensions?: readonly string[]
  /** External implementations win over product implementations. */
  readonly priority?: 'builtin' | 'extension'
  /** Localized implementation label, evaluated when the toolbar renders. */
  readonly title: () => string
  /** Content delivery mode supplied by the document owner. */
  readonly loading: DocumentLoadMode
  /** Whether the implementation consumes the document's wrap preference. */
  readonly wrap?: boolean
  /** Whether a `text-pages` body exposes source-line anchors. */
  readonly sourceLines?: boolean
}

/** One loaded text window; unused by whole-byte renderers, required by the union. */
export interface DocumentTextPage {
  readonly offset: number
  readonly text: string
  readonly lines: number
}

/** Ordinary file contents, or a request for the selected renderer to load them. */
export type DocumentContent =
  | {
    readonly kind: 'text'
    readonly text: string
    readonly pages: readonly DocumentTextPage[]
    readonly eof: boolean
  }
  | { readonly kind: 'bytes'; readonly data: Uint8Array<ArrayBuffer> }
  | {
    readonly kind: 'renderer'
    readonly revision: number
    readonly loaded: (version: string) => void
    readonly failed: () => void
    readonly reload: () => void
  }

/** Content and viewing inputs the document body owner supplies. */
export interface DocumentBodyOwner {
  readonly addResource: (address: string) => void
  readonly setResources: (addresses: readonly string[]) => void
  readonly resourceAddress: string
  readonly content: DocumentContent
  readonly wrap: boolean
  readonly scrollportRef: (element: HTMLElement | null) => void
}

/** The enclosing document tab, as the tab reader exposes it. */
export interface DocumentTabInfo {
  readonly tab: {
    readonly id: string
    /** Aborted when the tab record ends; every asynchronous mount binds to it. */
    readonly signal: AbortSignal
  }
}

/** File metadata one `file` resource read exposes, as far as a body needs it. */
export interface DocumentResourceMeta {
  /** Host-resolved absolute path; the base for a document's companion files. */
  readonly value?: { readonly absolutePath?: string }
}

/** Standard props of a `sidebar.right.tab.document` body. */
export interface DocumentBodyProps extends DocumentBodyOwner {
  readonly sessionId: string
  readonly useTabInfo: () => DocumentTabInfo
  /**
   * The owner's own `file` resource reader (`useResource<'file'>(address)`).
   *
   * Supplied by the framework to every body — the Markdown body reads its image
   * directory through it — but declared optional here because this package's
   * structural contract is also exercised by tests that mount a body without it.
   * A body must keep working when it is absent, falling back to the address.
   */
  readonly useResource?: (address: string) => DocumentResourceMeta
}

/**
 * The slice of the slot registry this package registers through.
 *
 * Two seat shapes matter here. A *keyed* slot takes `key` (the document body
 * slot keys its entries by renderer id); a *list* slot takes `id` plus `order`
 * (the document action list draws its entries sorted by `order`). Registering a
 * list entry with a `key` instead of an `id` type-checks nowhere and silently
 * does nothing at runtime, which is why both spellings are declared.
 */
export interface SlotSpec {
  readonly name: string
  /** Keyed-slot entry key; the definition id for a document body. */
  readonly key?: string
  /** List-slot entry id. */
  readonly id?: string
  /** Position within a list slot; lower draws first. */
  readonly order?: number
  readonly label?: () => string
  readonly locale?: string
  readonly store?: unknown
  readonly inject?: (...args: unknown[]) => object
}

/** The slice of the slot service this package calls. */
export interface SlotService {
  inject(key: string, callback: () => () => void): () => void
  register(spec: SlotSpec, component: unknown): () => void
}

/** The slice of the document-preview registry this package calls. */
export interface DocumentPreviewService {
  register(definition: DocumentPreviewDefinition): () => void
}

/** Workspace byte window, matching the Host endpoint's `readBytes` options. */
export interface WorkspaceByteReadOptions {
  readonly range?: { readonly offset?: number; readonly length?: number }
  readonly baseFile?: string
}

/** Result envelope of one Client Remote call: failures travel, they do not throw. */
export type RemoteResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: unknown }

/** The slice of `remote.workspaceFiles` a child-sheet probe needs. */
export interface WorkspaceFilesRemote {
  readBytes(
    sessionId: string,
    path: string,
    options: WorkspaceByteReadOptions,
    signal?: AbortSignal,
  ): Promise<RemoteResult<unknown>>
}

/**
 * Client context this package's document integration needs.
 *
 * Every service is optional: the product UI registered by `apply` must keep
 * working on a Host whose document-preview service is absent, so the caller
 * guards each seat instead of parking the whole plugin behind `inject`.
 */
export interface DocumentClientContext {
  readonly documentPreviews?: DocumentPreviewService
  readonly slots?: SlotService
  readonly remote?: { readonly workspaceFiles?: WorkspaceFilesRemote }
  effect?(fn: () => (() => void) | void, label?: string): void
  inject?(dependencies: readonly string[], callback: (scope: DocumentClientContext) => void): void
  get?(name: string): unknown
}

/** The document seat every body registers into. */
export const DOCUMENT_BODY_SLOT = 'sidebar.right.tab.document'

/**
 * The document header's action list — the seat a contextual action contributes to.
 *
 * Transcribed from `…/document/contract.ts:66-85` in
 * `@deepseek-ai/dsh-client-ui-sidebar-documentpreview`: a `list` slot at session
 * scope whose only owner prop is the previewed file's absolute path, rendered in
 * the header "once the file's Host path is known". That last clause is the reason
 * the path needs no validation of its own here: an absent path means the slot is
 * not rendered at all.
 */
export const DOCUMENT_ACTION_SLOT = 'sidebar.right.tab.document.actions'

/** What a document action receives from the owner. */
export interface DocumentActionOwner {
  /** Absolute path of the previewed file in the Host's filesystem. */
  readonly absolutePath: string
}

/**
 * Single-instance tab kind for a DFM check opened from a `.kicad_pcb` document.
 *
 * Shared by the document-header action (which opens the tab) and the engineering
 * workbench (which registers the tab type and its body/title seats), so the two
 * halves of the product cannot drift on the kind string. Repeated checks — from
 * the document header or from `hardware_dfm_check` — navigate this one tab
 * instead of creating another, so the shared HQDFM HWND and its Gerber dataset
 * do not accumulate across clicks.
 */
export const DFM_CHECK_TAB_KIND = 'huaqiu-engineering-workbench-dfm-check'

/** One open tab entry in DSH's `sidebarRight.openTabs` inventory. */
export interface DfmCheckTabEntry {
  readonly sessionId: string
  readonly tabId: string
  readonly kind: string
}

/**
 * The tab to navigate when opening a DFM check in a session, if any.
 *
 * Passing it as `replaceTab` makes the host update that tab in place even when
 * it lives in a floating panel or another docked pane, which keeps the total
 * number of DFM check tabs at one per session.
 */
export function findDfmCheckTabId(
  tabs: readonly DfmCheckTabEntry[],
  sessionId: string,
): string | undefined {
  return tabs.find(tab => tab.sessionId === sessionId && tab.kind === DFM_CHECK_TAB_KIND)?.tabId
}

/**
 * Extra DFM check tabs left over from an earlier multi-instance layout.
 * Closed on the next check so the single-instance rule also holds after an upgrade.
 */
export function extraDfmCheckTabIds(
  tabs: readonly DfmCheckTabEntry[],
  sessionId: string,
): string[] {
  return tabs
    .filter(tab => tab.sessionId === sessionId && tab.kind === DFM_CHECK_TAB_KIND)
    .slice(1)
    .map(tab => tab.tabId)
}

/**
 * Navigation params carried from the document action to its DFM check tab.
 *
 * The action performs the single `kicad-cli` Gerber export and hands ownership
 * of the dataset to the tab, which adopts it instead of exporting a second time.
 */
export interface DfmCheckTabParams {
  /** Absolute path of the board that was exported. */
  readonly path: string
  /** The export source; always `kicad` for a `.kicad_pcb` document action. */
  readonly source: 'kicad'
  /** Id of the exported dataset, used to release it when the tab closes. */
  readonly datasetId: string
  /** Directory holding the exported Gerber files, handed to HQDFM. */
  readonly gerberDirectory: string
  /** Revision that distinguishes repeated checks of the same board. */
  readonly navigationRevision: number
}

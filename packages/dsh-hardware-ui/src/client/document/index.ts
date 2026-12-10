/**
 * Registration of the Hardware Engineering document renderers.
 *
 * The whole point of this module is how little it does: a handful of file
 * extensions become entries in DSH's existing document-preview registry, and the
 * existing `text` tab type — which already claims every workspace file — renders
 * our bodies through the keyed `sidebar.right.tab.document` seat. No second tab
 * system, no second explorer, no document identity of our own, and no change to
 * the panel layout: the MDI decides *when* a document opens, we only decide
 * *how* these types are drawn.
 *
 * One body per *kind*, not per format: schematic, PCB, symbol library,
 * footprint, STEP and "any other 3D model". The two library kinds share the
 * ECAD body because they share its lifecycle; the mesh formats share a body
 * because they share a scene, a camera rig and a disposal path (§3.3 of the
 * 3D/SolidCraft task). Adding STL or 3MF means adding an adapter under
 * `./model/adapters/`, not another registration.
 *
 * Priority is `'extension'` (a plugin implementation) rather than `'builtin'`,
 * which is what makes the ECAD viewer, not the plain-text view, the default for
 * a `.kicad_sch`. The text view stays available in the document's viewer menu
 * because the owner keeps every matching definition as a candidate — being able
 * to read the raw S-expression of the file you are looking at is a feature, not
 * a fallback.
 *
 * @module @huaqiu/dsh-hardware-ui/client/document
 */

import { DOCUMENT_BODY_SLOT, type DocumentClientContext, type DocumentPreviewDefinition } from './contract.js'
import { HARDWARE_UI_NS } from '../copy.js'
import { DOCUMENT_COPY } from './copy.js'
import { EcadBody, type EcadBodyInjected } from './EcadBody.js'
import type { EcadDocumentKind } from './mount.js'
import { ModelBody, type ModelBodyInjected } from './ModelBody.js'
import { StepBody, type StepBodyInjected } from './StepBody.js'
import { MODEL_EXTENSIONS } from './model/index.js'
import type { CompanionReader } from './model/types.js'
import type { ProbeSheetFile } from './EcadBody.js'
import type { PcbSelectionBinding } from '../pcb-selection-binding.js'

/** Implementation identity of the schematic body; also its document slot key. */
export const SCHEMATIC_BODY_ID = '@huaqiu/dsh-hardware-ui/document/schematic'
/** Implementation identity of the PCB body; also its document slot key. */
export const PCB_BODY_ID = '@huaqiu/dsh-hardware-ui/document/pcb'
/** Implementation identity of the symbol-library body; also its document slot key. */
export const SYMBOL_BODY_ID = '@huaqiu/dsh-hardware-ui/document/symbol'
/** Implementation identity of the footprint body; also its document slot key. */
export const FOOTPRINT_BODY_ID = '@huaqiu/dsh-hardware-ui/document/footprint'
/** Implementation identity of the 3D model body; also its document slot key. */
export const STEP_BODY_ID = '@huaqiu/dsh-hardware-ui/document/step'
/** Implementation identity of the mesh-format body (STL, 3MF, OBJ, glTF, PLY, AMF). */
export const MODEL_BODY_ID = '@huaqiu/dsh-hardware-ui/document/model'

/** Suffixes each registration claims. Matching is case-insensitive in the registry. */
export const SCHEMATIC_EXTENSIONS = ['kicad_sch'] as const
export const PCB_EXTENSIONS = ['kicad_pcb'] as const
export const SYMBOL_EXTENSIONS = ['kicad_sym'] as const
export const FOOTPRINT_EXTENSIONS = ['kicad_mod'] as const
export const STEP_EXTENSIONS = ['step', 'stp'] as const
/**
 * Suffixes the mesh body claims, derived from its adapters.
 *
 * Derived rather than restated so the registry and the adapter table cannot
 * disagree: a format that gains an adapter is previewable on the next load, and
 * a format whose adapter is removed stops claiming its files.
 */
export const MESH_EXTENSIONS: readonly string[] = MODEL_EXTENSIONS

/**
 * The four registrations, in the order they are installed.
 * @returns fresh definitions; the registry rejects a duplicate id, so callers cannot share one object.
 */
export function documentPreviewDefinitions(): readonly DocumentPreviewDefinition[] {
  return [
    {
      id: SCHEMATIC_BODY_ID,
      extensions: SCHEMATIC_EXTENSIONS,
      priority: 'extension',
      title: () => DOCUMENT_COPY.viewer.schematic,
      // Both ECAD formats are read whole before parsing: the parser needs the
      // complete S-expression tree, and a board or schematic is far below the
      // Host's complete-read cap.
      loading: 'bytes-complete',
      wrap: false,
    },
    {
      id: PCB_BODY_ID,
      extensions: PCB_EXTENSIONS,
      priority: 'extension',
      title: () => DOCUMENT_COPY.viewer.pcb,
      loading: 'bytes-complete',
      wrap: false,
    },
    {
      // A library file is one document per *file*: the symbols inside are its
      // content, not sibling documents. That is why this is a definition of its
      // own rather than a longer schematic list — a `.kicad_sym` cannot be
      // handed to the sheet parser.
      id: SYMBOL_BODY_ID,
      extensions: SYMBOL_EXTENSIONS,
      priority: 'extension',
      title: () => DOCUMENT_COPY.viewer.symbol,
      loading: 'bytes-complete',
      wrap: false,
    },
    {
      id: FOOTPRINT_BODY_ID,
      extensions: FOOTPRINT_EXTENSIONS,
      priority: 'extension',
      title: () => DOCUMENT_COPY.viewer.footprint,
      loading: 'bytes-complete',
      wrap: false,
    },
    {
      id: STEP_BODY_ID,
      extensions: STEP_EXTENSIONS,
      priority: 'extension',
      title: () => DOCUMENT_COPY.viewer.model,
      loading: 'bytes-complete',
      wrap: false,
    },
    {
      // A separate id, not a longer STEP list: STEP keeps its OCCT reader and its
      // own body untouched (§3.2), and the mesh formats share one body, one
      // scene and one disposal path (§3.3). The toolbar therefore shows "3D
      // model" for both, which is what the user sees either way.
      id: MODEL_BODY_ID,
      extensions: MESH_EXTENSIONS,
      priority: 'extension',
      title: () => DOCUMENT_COPY.viewer.model,
      loading: 'bytes-complete',
      wrap: false,
    },
  ]
}

/** What the host half of the product can contribute to the document surfaces. */
export interface DocumentPreviewOptions {
  readonly getPcbSelection?: () => PcbSelectionBinding | undefined
  readonly isActiveTab?: (id: string) => boolean
  /**
   * Build the child-sheet probe for one session, or return undefined when the
   * workspace remote is unavailable. Absent means "disclose the references
   * without claiming to know whether they exist".
   */
  readonly probeSheet?: (sessionId: string) => ProbeSheetFile | undefined
  /** Same-origin URL of the packaged STEP reader; defaults to the host route. */
  readonly stepWasmUrl?: string
  /**
   * Build the companion reader for one session, or return undefined when the
   * workspace remote is unavailable.
   *
   * Backed by DSH's own bounded file read, so the plugin runs no filesystem
   * access of its own: the Host applies its regular-file and size gates, and a
   * companion it cannot read is a warning on a model that still renders.
   */
  readonly readCompanion?: (sessionId: string) => CompanionReader | undefined
}

/**
 * Install the document renderers on a client context.
 *
 * Every seat is guarded: a Host without the document-preview service simply
 * gets no ECAD preview, and the product's own panel keeps working. Registration
 * runs inside `ctx.effect` when the framework offers it, so unloading the plugin
 * (or an HMR reload) retires the definitions and bodies with it.
 * @param ctx - client context carrying the document registry and slot registry.
 * @param options - host-provided contributions.
 */
export function installDocumentPreviews(ctx: DocumentClientContext, options: DocumentPreviewOptions = {}): void {
  const previews = ctx.documentPreviews
  const slots = ctx.slots
  if (previews === undefined || slots === undefined) return
  const effect = (fn: () => (() => void) | void, label: string): void => {
    if (ctx.effect !== undefined) ctx.effect(fn, label)
    else void fn()
  }

  for (const definition of documentPreviewDefinitions()) {
    effect(() => previews.register(definition), `hardware-ui: document ${definition.id}`)
  }

  const ecad = (kind: EcadDocumentKind, id: string): void => {
    effect(() => slots.inject(DOCUMENT_BODY_SLOT, () => slots.register({
      name: DOCUMENT_BODY_SLOT,
      key: id,
      locale: HARDWARE_UI_NS,
      // The injected slice is what the body reads; the framework calls this
      // once per mount with the enclosing session.
      inject: (sessionId: unknown): EcadBodyInjected => {
        const probe = options.probeSheet?.(String(sessionId))
        return {
          kind,
          ...(probe === undefined ? {} : { probeSheet: probe }),
          ...(kind === 'pcb' ? { getPcbSelection: options.getPcbSelection, isActiveTab: options.isActiveTab } : {}),
        }
      },
    }, EcadBody)), `hardware-ui: document body ${id}`)
  }
  ecad('schematic', SCHEMATIC_BODY_ID)
  ecad('pcb', PCB_BODY_ID)
  // One body for four kinds: the differences are the parser/renderer pair and
  // whether a library needs a picker, not four lifecycles (§3 of the 3D task
  // keeps the same rule for the mesh formats).
  ecad('symbol', SYMBOL_BODY_ID)
  ecad('footprint', FOOTPRINT_BODY_ID)

  effect(() => slots.inject(DOCUMENT_BODY_SLOT, () => slots.register({
    name: DOCUMENT_BODY_SLOT,
    key: STEP_BODY_ID,
    locale: HARDWARE_UI_NS,
    inject: (): StepBodyInjected => (options.stepWasmUrl === undefined ? {} : { wasmUrl: options.stepWasmUrl }),
  }, StepBody)), `hardware-ui: document body ${STEP_BODY_ID}`)

  effect(() => slots.inject(DOCUMENT_BODY_SLOT, () => slots.register({
    name: DOCUMENT_BODY_SLOT,
    key: MODEL_BODY_ID,
    locale: HARDWARE_UI_NS,
    inject: (sessionId: unknown): ModelBodyInjected => {
      // The session arrives here, once, with the enclosing tab; the document's
      // own path arrives at render time and resolves the references locally.
      const read = options.readCompanion?.(String(sessionId))
      return read === undefined ? {} : { readCompanion: read }
    },
  }, ModelBody)), `hardware-ui: document body ${MODEL_BODY_ID}`)
}

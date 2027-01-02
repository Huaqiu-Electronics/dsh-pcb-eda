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
 * Schematic and PCB are deliberately **not** here: a sheet hierarchy is a
 * project, not a file, so those two suffixes belong to the engineering
 * workbench's project-aware body (which renders this module's `EcadBody`
 * when the file has no same-named project). This module keeps what a single
 * file can answer on its own — symbol libraries, footprints, STEP and the mesh
 * formats.
 *
 * One body per *kind*, not per format. The two library kinds share the ECAD
 * body because they share its lifecycle; the mesh formats share a body because
 * they share a scene, a camera rig and a disposal path (§3.3 of the 3D/SolidCraft
 * task). Adding STL or 3MF means adding an adapter under `./model/adapters/`,
 * not another registration.
 *
 * Priority is `'extension'` (a plugin implementation) rather than `'builtin'`,
 * which is what makes the ECAD viewer, not the plain-text view, the default for
 * a `.kicad_sym`. The text view stays available in the document's viewer menu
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

/** Implementation identity of the symbol-library body; also its document slot key. */
export const SYMBOL_BODY_ID = '@huaqiu/dsh-hardware-ui/document/symbol'
/** Implementation identity of the footprint body; also its document slot key. */
export const FOOTPRINT_BODY_ID = '@huaqiu/dsh-hardware-ui/document/footprint'
/** Implementation identity of the 3D model body; also its document slot key. */
export const STEP_BODY_ID = '@huaqiu/dsh-hardware-ui/document/step'
/** Implementation identity of the mesh-format body (STL, 3MF, OBJ, glTF, PLY, AMF, WRL). */
export const MODEL_BODY_ID = '@huaqiu/dsh-hardware-ui/document/model'

/** Suffixes each registration claims. Matching is case-insensitive in the registry. */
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
  readonly readCompanion?: (sessionId: string, resourceAddress: string) => CompanionReader | undefined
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
      inject: (): EcadBodyInjected => ({ kind }),
    }, EcadBody)), `hardware-ui: document body ${id}`)
  }
  // One body for both kinds: the differences are the parser/renderer pair and
  // whether a library needs a picker, not two lifecycles (§3 of the 3D task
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
    inject: (sessionId: unknown): ModelBodyInjected => ({
      // A tab's resource address, not the current active execution host, owns
      // the companion coordinates. Capture it when the model starts loading.
      ...(options.readCompanion === undefined ? {} : {
        readCompanionFor: (address: string) => options.readCompanion?.(String(sessionId), address),
      }),
    }),
  }, ModelBody)), `hardware-ui: document body ${MODEL_BODY_ID}`)
}

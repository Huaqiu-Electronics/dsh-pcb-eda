/**
 * The internal adapter boundary between the 3D document body and a format.
 *
 * Deliberately tiny and internal: it exists so the MDI body, the viewer and the
 * lifecycle have exactly one thing to know about a file — "give me an
 * `Object3D`, tell me what units it is in, and tell me how to release it" — and
 * so a format can be replaced (3MF with `lib3mf`, say) without touching the
 * document integration (§5.3, §5.6 of the 3D/SolidCraft task).
 *
 * It is not a public package: nothing is exported from the plugin's entry point,
 * because a second consumer would immediately want a second renderer.
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/model/types
 */

import type { Object3D } from 'three'

/** Linear unit, spelled the way the format that declared it spells it. */
export type ModelUnit = 'mm' | 'cm' | 'm' | 'in' | 'ft' | 'um' | 'unknown'

/** One loaded model, ready to be mounted. */
export interface ModelLoadResult {
  /** The model, in the viewer's millimetre convention when the unit was known. */
  readonly object: Object3D
  /** Extension-shaped format name (`stl`, `3mf`, …) for the status line. */
  readonly format: string
  readonly metadata: ModelMetadata
  /**
   * Release the geometries, materials, textures and object URLs this load
   * created. Called once by the body; must be idempotent.
   */
  dispose(): void
}

export interface ModelMetadata {
  /** Unit the file declares or its specification fixes; `unknown` when neither. */
  readonly units: ModelUnit
  /**
   * Where {@link units} came from. `declared` is the file's own statement,
   * `format` is its specification (glTF is metres), `unknown` means the format
   * carries none — STL and OBJ above all.
   */
  readonly unitSource: 'declared' | 'format' | 'unknown'
  /** Model title from the file's metadata, when the format has one. */
  readonly title?: string
  /** Top-level objects the importer produced. */
  readonly objectCount: number
  /** Distinct materials the importer produced. */
  readonly materials: number
  /**
   * Non-blocking problems: a missing MTL, an unreadable texture, a 3MF extension
   * the loader skips. The model still renders; the body states these instead of
   * failing a document that is mostly viewable (§5.4).
   */
  readonly warnings: readonly string[]
}

/**
 * Read one file that sits beside the document.
 *
 * Backed by DSH's own authorized workspace read, so a companion file outside the
 * workspace is refused by the Host rather than silently read by this plugin.
 * `undefined` means "could not be read" — missing, refused, too large — which is
 * a warning for the adapter, never an error for the document.
 */
export type CompanionReader = (relative: string, signal: AbortSignal) => Promise<Uint8Array | undefined>

/** Everything an adapter may use. */
export interface ModelSource {
  /** Exact document bytes; the file itself is never written back. */
  readonly bytes: Uint8Array
  /** Absolute path the Host reported, when it reported one. */
  readonly path?: string
  readonly signal: AbortSignal
  /** Companion reader, absent when the Host path is unknown. */
  readonly readCompanion?: CompanionReader
}

/** One format implementation. */
export interface ModelFormatAdapter {
  /** Stable id, also the registry key. */
  readonly id: string
  /** Suffixes this adapter claims, lower case, no dot. */
  readonly extensions: readonly string[]
  /** Human-facing format name for the status line. */
  readonly label: string
  /** Parse the bytes into a model. Rejects with `DocumentRenderError`. */
  load(source: ModelSource): Promise<ModelLoadResult>
}

/** A global byte ceiling shared by every format, matching the STEP reader's gate. */
export const MAX_MODEL_BYTES = 64 * 1024 * 1024

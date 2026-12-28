/**
 * The format registry and the mount that turns bytes into a live 3D view.
 *
 * One registry, one mount, one scene. A document body asks this module for the
 * adapter that claims its suffix and hands it the bytes DSH already read; the
 * module owns the size gate, the layout wait, the cancellation checks and the
 * ownership hand-off to the shared viewer. That is the whole "smallest
 * integration point" §4.1 asked for — the MDI and the renderer stay exactly as
 * they were, and adding a format means adding one adapter here.
 *
 * STEP is deliberately not in this list: its reader is the OpenCascade wasm path
 * in `../step.ts`, which the task preserves as-is (§3.2) and which must not be
 * treated as a universal mesh importer (§3.3).
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/model
 */

import { DocumentRenderError, waitForLayout } from '../mount.js'
import { amfAdapter } from './adapters/amf.js'
import { gltfAdapter } from './adapters/gltf.js'
import { objAdapter } from './adapters/obj.js'
import { plyAdapter } from './adapters/ply.js'
import { stlAdapter } from './adapters/stl.js'
import { threeMfAdapter } from './adapters/threemf.js'
import { wrlAdapter } from './adapters/wrl.js'
import { mountModelView } from '../../viewport/mountModelView.js'
import { MAX_MODEL_BYTES, type CompanionReader, type ModelFormatAdapter, type ModelMetadata } from './types.js'

/**
 * Every mesh adapter, in the order the document toolbar and the capability line
 * report them. Kept as a value (not a lookup table) so the list itself is
 * testable and the type checker sees every adapter.
 */
export const MODEL_ADAPTERS: readonly ModelFormatAdapter[] = Object.freeze([
  stlAdapter, threeMfAdapter, objAdapter, gltfAdapter, plyAdapter, amfAdapter, wrlAdapter,
])

/**
 * Source up axis per adapter. glTF/OBJ/PLY use the three.js Y-up convention;
 * STEP/STL/3MF/AMF and KiCad's VRML files are Z-up. The shared viewer rotates
 * Y-up models into its Z-up world.
 */
const MODEL_UP_AXIS: Readonly<Record<string, 'y' | 'z'>> = {
  gltf: 'y',
  obj: 'y',
  ply: 'y',
  stl: 'z',
  '3mf': 'z',
  amf: 'z',
  wrl: 'z',
}

/** Suffixes the 3D document body claims, derived from the adapters. */
export const MODEL_EXTENSIONS: readonly string[] = Object.freeze(
  MODEL_ADAPTERS.flatMap(adapter => adapter.extensions),
)

/**
 * The adapter that claims one file.
 *
 * Matching is on the final suffix, case-insensitively, exactly like the document
 * registry's own matching — so `.STL` and `.stl` cannot disagree about who owns
 * the file.
 * @param path - absolute path, bare file name, or a resource address.
 * @returns the adapter, or undefined when no mesh adapter claims this suffix.
 */
export function modelAdapterFor(path: string): ModelFormatAdapter | undefined {
  const withoutQuery = path.split(/[?#]/u)[0] ?? path
  const lower = withoutQuery.toLowerCase()
  const dot = lower.lastIndexOf('.')
  if (dot === -1) return undefined
  const suffix = lower.slice(dot + 1)
  return MODEL_ADAPTERS.find(adapter => adapter.extensions.includes(suffix))
}

/** A live 3D document. */
export interface MountedModelDocument {
  /** Release the model, the viewer and the canvas. Idempotent. */
  dispose(): void
  /** Re-fit the camera to the model bounds. */
  fit(): void
  /** What the status line reports about the file. */
  readonly metadata: ModelMetadata
  /** Extension-shaped format name. */
  readonly format: string
}

export interface ModelDocumentRequest {
  /** Exact document bytes; the source file is never modified. */
  readonly bytes: Uint8Array
  /** Absolute path the Host reported, when it reported one. */
  readonly path?: string
  readonly container: HTMLElement
  readonly signal: AbortSignal
  /** Reads this document's companion files through the Host. */
  readonly readCompanion?: CompanionReader
}

/**
 * Load one mesh document into a container.
 * @param request - bytes, path, container, lifetime and companion reader.
 * @returns the live mount; call `dispose()` when the document closes or reloads.
 */
export async function mountModelDocument(request: ModelDocumentRequest): Promise<MountedModelDocument> {
  const { bytes, container, signal } = request
  if (signal.aborted) throw new DocumentRenderError('aborted', 'render abandoned')
  if (bytes.byteLength === 0) throw new DocumentRenderError('parse', 'file is empty')
  if (bytes.byteLength > MAX_MODEL_BYTES) {
    throw new DocumentRenderError('toolarge', `${bytes.byteLength} bytes exceeds ${MAX_MODEL_BYTES}`)
  }
  const adapter = modelAdapterFor(request.path ?? '')
  if (adapter === undefined) {
    throw new DocumentRenderError('parse', `no importer for ${request.path ?? 'this file'}`)
  }

  await waitForLayout(container, signal)
  if (signal.aborted) throw new DocumentRenderError('aborted', 'render abandoned')

  const loaded = await adapter.load({
    bytes,
    ...(request.path === undefined ? {} : { path: request.path }),
    signal,
    ...(request.readCompanion === undefined ? {} : { readCompanion: request.readCompanion }),
  })
  // A tab that closed while the model was being parsed must not attach: the
  // adapter's resources are released here and the caller sees an abort.
  if (signal.aborted) {
    loaded.dispose()
    throw new DocumentRenderError('aborted', 'render abandoned')
  }

  const view = mountModelView({
    object: loaded.object,
    container,
    // The adapter owns its geometries, materials, textures and object URLs; the
    // viewer calls this exactly once, on dispose or when WebGL is unavailable.
    disposeModel: loaded.dispose,
    canvasAttribute: 'modelCanvas',
    upAxis: MODEL_UP_AXIS[adapter.id] ?? 'y',
  })
  return {
    fit: view.fit,
    dispose: view.dispose,
    metadata: loaded.metadata,
    format: loaded.format,
  }
}

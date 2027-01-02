/**
 * Document body for the mesh formats: STL, 3MF, OBJ, glTF/GLB, PLY, AMF, WRL/VRML.
 *
 * Same shape as `StepBody` — bytes in, picture out, no derived artefact, so a
 * changed file arrives as a new byte array and simply re-runs the effect — with
 * two differences the task asks for:
 *
 * - The status line states what was actually read: the format, the unit and
 *   where the unit came from, how many objects and materials, and any companion
 *   that could not be loaded. §5.7 forbids presenting a model of unknown units as
 *   if its dimensions were authoritative, and the cheapest honest answer is to
 *   say "unit unknown" instead of drawing a ruler nobody asked for.
 * - A companion failure is a warning, not a failure. The model still renders and
 *   the line says which file was missing (§5.4).
 *
 * Layout and states are shared with the STEP body on purpose: one 3D document
 * looks like another until the status line says otherwise.
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/ModelBody
 */

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { C, MONO, R } from '../theme.js'
import { DOCUMENT_COPY } from './copy.js'
import type { DocumentBodyProps } from './contract.js'
import { DocumentRenderError } from './mount.js'
import { documentFilePath } from './paths.js'
import { modelAdapterFor, mountModelDocument } from './model/index.js'
import type { CompanionReader, ModelMetadata } from './model/types.js'

/** Props the registration injects for the mesh kind. */
export interface ModelBodyInjected {
  /**
   * Reads a companion file — the MTL of an OBJ, the buffers and textures of a
   * glTF — through DSH's own bounded file read.
   *
   * Absent on a Host without a workspace remote, or without the absolute path a
   * companion must resolve against; the adapters treat that as "no companion
   * could be read" rather than as a failure (§5.4).
   */
  readonly readCompanionFor?: (resourceAddress: string) => CompanionReader | undefined
}

/** Standard document props plus the companion reader. */
export type ModelBodyProps = DocumentBodyProps & ModelBodyInjected

type ModelState =
  | { readonly phase: 'loading' }
  | { readonly phase: 'ready'; readonly metadata: ModelMetadata; readonly format: string }
  | { readonly phase: 'error'; readonly message: string }

const STAGE: React.CSSProperties = {
  position: 'relative', width: '100%', height: '100%', minHeight: 0, overflow: 'hidden', background: C.base,
}
const HOST: React.CSSProperties = { position: 'absolute', inset: 0 }
const CENTER: React.CSSProperties = {
  position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center',
  justifyContent: 'center', gap: 6, padding: 24, textAlign: 'center', color: C.text3, fontSize: 11, lineHeight: 1.6,
}
const ERROR_TITLE: React.CSSProperties = { margin: 0, color: C.text2, fontSize: 12, fontWeight: 600 }
const ERROR_LINE: React.CSSProperties = { margin: 0, maxWidth: 420, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }
const HINT: React.CSSProperties = {
  position: 'absolute', right: 8, bottom: 8, padding: '2px 8px', borderRadius: R.pill,
  background: 'rgba(0,0,0,0.55)', color: '#e4e4e7', fontSize: 10, fontFamily: MONO,
  pointerEvents: 'none', maxWidth: 'calc(100% - 16px)',
}

/** Human-readable text for a mesh-format failure. */
export function modelFailureText(error: unknown, format?: string): string {
  const copy = DOCUMENT_COPY.state
  if (error instanceof DocumentRenderError) {
    if (error.reason === 'parse') return copy.modelInvalid(format ?? DOCUMENT_COPY.viewer.model)
    // The document parsed; a file it points at did not arrive. Saying which file
    // is the whole point (§5.4, §9).
    if (error.reason === 'missing-companion') return copy.modelMissing(format ?? DOCUMENT_COPY.viewer.model, error.message)
    if (error.reason === 'toolarge') return copy.tooLarge('64 MB')
    if (error.reason === 'aborted') return copy.aborted
    if (error.message.includes('webgl')) return copy.noWebgl
    return copy.renderFailed(error.message)
  }
  return copy.renderFailed(error instanceof Error ? error.message : String(error))
}

/**
 * The status line: format, unit honesty, and what loaded.
 *
 * Segments, not one sentence: an STL has no declared unit, so its line reads
 * `STL · 单位未知 · 1 个对象` rather than claiming millimetres, and a model with
 * no materials simply has one segment fewer (§5.7, §5.8).
 * @param metadata - what the adapter reported.
 * @param format - extension-shaped format name.
 * @returns the sentence shown over the model.
 */
export function modelStatusText(metadata: ModelMetadata, format: string): string {
  const copy = DOCUMENT_COPY.model
  const parts = [
    format.toUpperCase(),
    metadata.units === 'unknown' ? copy.unitUnknown : copy.unit(metadata.units),
    copy.objects(metadata.objectCount),
  ]
  if (metadata.materials > 0) parts.push(copy.materials(metadata.materials))
  if (metadata.warnings.length > 0) parts.push(copy.warnings(metadata.warnings.length))
  return parts.join(copy.separator)
}

/**
 * The tooltip behind the status line.
 *
 * Two facts do not fit on the line: the model's own declared title (3MF's
 * `Title` metadata is the only human name some files carry) and *which*
 * companions failed to load. Both are one hover away instead of absent (§5.4).
 * @param metadata - what the adapter reported.
 * @returns the tooltip text, or undefined when there is nothing to add.
 */
export function modelHintText(metadata: ModelMetadata): string | undefined {
  const tips: string[] = []
  if (metadata.title !== undefined && metadata.title !== '') tips.push(metadata.title)
  if (metadata.warnings.length > 0) tips.push(DOCUMENT_COPY.model.missing(metadata.warnings.join('、')))
  return tips.length === 0 ? undefined : tips.join('\n')
}

/**
 * Render one mesh document inside its tab.
 * @param props - document bytes, tab lifetime, companion reader.
 * @returns the model, a loading line, or an in-document explanation.
 */
export function ModelBody(props: ModelBodyProps): ReactNode {
  const { content, resourceAddress } = props
  const { tab } = props.useTabInfo()
  const host = useRef<HTMLDivElement | null>(null)
  const [state, setState] = useState<ModelState>({ phase: 'loading' })
  const data = content.kind === 'bytes' ? content.data : undefined
  // The Host's absolute path is the base for companion files; the address is the
  // fallback, and it is enough because the Host resolves workspace-relative reads.
  const meta = props.useResource?.(resourceAddress)
  const path = meta?.value?.absolutePath ?? documentFilePath(resourceAddress)?.path
  const adapter = modelAdapterFor(path ?? '')
  // Read through a ref, not through the dependency array: the reader is a
  // function of the session, which cannot change within one mount, and an
  // unstable identity here would restart the mount on every render.
  const companionOf = useRef(props.readCompanionFor)
  companionOf.current = props.readCompanionFor

  useEffect(() => {
    const container = host.current
    if (data === undefined || container === null) return
    const controller = new AbortController()
    const lifetime = AbortSignal.any([tab.signal, controller.signal])
    let mounted: { dispose(): void } | undefined
    setState({ phase: 'loading' })
    const readCompanion = companionOf.current?.(resourceAddress)

    void (async () => {
      const live = await mountModelDocument({
        bytes: data,
        ...(path === undefined ? {} : { path }),
        container,
        signal: lifetime,
        ...(readCompanion === undefined ? {} : { readCompanion }),
      })
      mounted = live
      if (lifetime.aborted) {
        live.dispose()
        mounted = undefined
        return
      }
      setState({ phase: 'ready', metadata: live.metadata, format: live.format })
    })().catch((error: unknown) => {
      if (lifetime.aborted) return
      setState({ phase: 'error', message: modelFailureText(error, adapter?.label) })
    })

    return () => {
      controller.abort()
      mounted?.dispose()
    }
    // `readCompanion` and `adapter` are deliberately absent: both are stable for
    // the life of a mount, and re-running the effect for them would rebuild the
    // scene for no change in the document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, tab.signal, path, resourceAddress])

  return (
    <div data-model-preview style={STAGE}>
      <div ref={host} style={HOST} data-model-host />
      {state.phase === 'loading' && (
        <p style={CENTER} data-model-loading>{DOCUMENT_COPY.state.modelLoading(adapter?.label ?? '3D')}</p>
      )}
      {state.phase === 'error' && (
        <div style={CENTER} role="alert" data-model-error>
          <p style={ERROR_TITLE}>{DOCUMENT_COPY.viewer.model}</p>
          <p style={ERROR_LINE}>{state.message}</p>
        </div>
      )}
      {state.phase === 'ready' && (
        <span style={HINT} data-model-hint title={modelHintText(state.metadata)}>
          {modelStatusText(state.metadata, state.format)}
        </span>
      )}
    </div>
  )
}

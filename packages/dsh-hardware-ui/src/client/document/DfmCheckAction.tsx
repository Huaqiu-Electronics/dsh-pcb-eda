/**
 * `DFM 检查` — a document-header action for `.kicad_pcb` documents.
 *
 * Unlike `Open in KiCad`, this action stays inside DSH: it asks the Host to
 * export a fresh Gerber dataset with `kicad-cli` and then navigates the single
 * DFM tab to adopt that dataset and render it with the embedded HQDFM window.
 * Repeated clicks replace the tab's dataset instead of opening another tab, so
 * the shared HQDFM HWND and Gerber cache never pile up. The export happens
 * exactly once here; the tab must not run `kicad-cli` again, because every
 * export creates its own cache directory and only one owner may release it.
 *
 * The button shares the same header slot and availability conventions as
 * `OpenInApplicationAction`: an unavailable action is drawn muted with its
 * reason in the tooltip and repeated in the notice channel on click, rather
 * than disabled with no explanation. Visually it is the header's red primary
 * CTA (like the PCB order button), at the front of the right-hand toolbar
 * just before the `PCB` viewer control. Nothing here guesses a path — the slot
 * owner hands over the Host's absolute path or does not render the slot at all.
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/DfmCheckAction
 */

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { R, buttonStyle, disabled } from '../theme.js'
import { DOCUMENT_COPY } from './copy.js'
import type { DocumentActionOwner } from './contract.js'
import { displayName } from './paths.js'
import { extensionOf } from './OpenInApplicationAction.js'
import { messageOf, type GerberDatasetInfo } from '../transport.js'
import type { InstallationsInfo } from '../model.js'

/** What the header should offer right now. */
export type DfmCheckGate =
  | { readonly phase: 'checking' }
  | { readonly phase: 'supported' }
  | { readonly phase: 'unsupported' }
  | { readonly phase: 'unavailable'; readonly reason: string }

/**
 * Pure availability decision for one document.
 *
 * Only `.kicad_pcb` is a direct `kicad-cli` board input here. The desktop
 * bridge must support native window embedding and KiCad's `kicad-cli` must be
 * configured before the export route can succeed.
 */
export function dfmCheckGate(
  absolutePath: string,
  installed: InstallationsInfo,
  canDfm: boolean,
): DfmCheckGate {
  if (extensionOf(absolutePath) !== '.kicad_pcb') return { phase: 'unsupported' }
  if (!canDfm) return { phase: 'unavailable', reason: DOCUMENT_COPY.dfmCheck.unsupported }
  const kicad = installed.kicad
  if (kicad === undefined || kicad.configured !== true || kicad.cliAvailable !== true) {
    return { phase: 'unavailable', reason: DOCUMENT_COPY.dfmCheck.kicadCliMissing }
  }
  return { phase: 'supported' }
}

/** Host / client faces injected when the action is registered on the slot. */
export interface DfmCheckActionInjected {
  installations: () => Promise<InstallationsInfo>
  canDfm: () => boolean
  exportGerber: (absolutePath: string) => Promise<GerberDatasetInfo>
  openDfmTab: (absolutePath: string, dataset: GerberDatasetInfo) => void | Promise<void>
  releaseGerber: (datasetId: string) => Promise<unknown>
  notify: (tone: 'ok' | 'warn' | 'error' | 'info', text: string) => void
  subscribe?: (listener: () => void) => () => void
}

export type DfmCheckActionProps = DocumentActionOwner & DfmCheckActionInjected

// The red primary action shared with the PCB order button. Its `order: -1`
// puts it ahead of the viewer controls (`PCB`, reload, ...) inside the
// right-hand toolbar; the header's flex:1 path is promoted to `order: -2` so
// the path still stays on the left instead of being pushed right of the button.
const PRIMARY: React.CSSProperties = buttonStyle('primary', {
  padding: '3px 12px',
  fontSize: 12,
  fontWeight: 600,
  borderRadius: R.md,
  order: -1,
})
const BUTTON: React.CSSProperties = { ...PRIMARY, whiteSpace: 'nowrap' }
const MUTED: React.CSSProperties = { ...PRIMARY, ...disabled(true), whiteSpace: 'nowrap' }

/** Render the header action for a KiCad board document. */
export function DfmCheckAction(props: DfmCheckActionProps): ReactNode {
  const {
    absolutePath, installations, canDfm, exportGerber,
    openDfmTab, releaseGerber, notify, subscribe,
  } = props
  const [gate, setGate] = useState<DfmCheckGate>({ phase: 'checking' })
  const [busy, setBusy] = useState(false)
  const gatedFor = useRef<string | undefined>(undefined)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const name = displayName(absolutePath)
  const hidden = gate.phase === 'checking' || gate.phase === 'unsupported'

  useLayoutEffect(() => {
    if (hidden) return
    const button = buttonRef.current
    if (button === null) return
    // `PathLabel` is `flex: 1 1 auto`, so it fills the left side and pushes the
    // viewer controls to the right edge. Promoting it one step ahead of this
    // button keeps the path on the left while the button sits at the front of
    // the right-hand toolbar, immediately before the `PCB` viewer control.
    let header: HTMLElement | null = button.parentElement
    while (header !== null && header.querySelector('[data-textpreview-path]') === null) {
      header = header.parentElement
    }
    const path = header?.querySelector<HTMLElement>('[data-textpreview-path]')
    if (path == null) return
    const previous = path.style.order
    path.style.order = '-2'
    return () => { path.style.order = previous }
  }, [hidden])

  useEffect(() => {
    let live = true
    const read = (): void => {
      void installations()
        .then((installed) => {
          if (live) setGate(dfmCheckGate(absolutePath, installed, canDfm()))
        })
        .catch(() => {
          if (live) setGate({ phase: 'unsupported' })
        })
    }
    if (gatedFor.current !== absolutePath) {
      gatedFor.current = absolutePath
      setGate({ phase: 'checking' })
    }
    read()
    const stop = subscribe?.(read)
    return () => {
      live = false
      stop?.()
    }
  }, [absolutePath, installations, canDfm, subscribe])

  if (hidden) return null

  const check = (): void => {
    if (gate.phase === 'unavailable') {
      notify('warn', gate.reason)
      return
    }
    if (busy) return
    setBusy(true)
    let dataset: GerberDatasetInfo | undefined
    void exportGerber(absolutePath)
      .then(async (created) => {
        dataset = created
        await openDfmTab(absolutePath, created)
        notify('ok', DOCUMENT_COPY.dfmCheck.done)
      })
      .catch((error: unknown) => {
        // If the tab could not take ownership, drop the fresh dataset instead
        // of leaving an orphan cache directory behind.
        if (dataset !== undefined) void releaseGerber(dataset.datasetId).catch(() => {})
        notify('error', DOCUMENT_COPY.dfmCheck.failed(messageOf(error)))
      })
      .finally(() => { setBusy(false) })
  }

  const label = busy ? DOCUMENT_COPY.dfmCheck.busy : DOCUMENT_COPY.dfmCheck.label
  const title = gate.phase === 'unavailable'
    ? gate.reason
    : DOCUMENT_COPY.dfmCheck.title(name)

  return (
    <button
      ref={buttonRef}
      type="button"
      aria-disabled={gate.phase === 'unavailable' || busy}
      aria-busy={busy || undefined}
      title={title}
      onClick={check}
      style={gate.phase === 'unavailable' ? MUTED : BUTTON}
      data-dfm-check={absolutePath}
      data-dfm-check-state={gate.phase === 'unavailable' ? 'unavailable' : 'ready'}
    >
      {label}
    </button>
  )
}

/**
 * DFM workbench destination: the native HQDFM window fills this tab's content area.
 *
 * The division of labor is the one the task spec fixes:
 * - this view owns the hardware behavior — resolve the board, ask
 *   `hardware-artifacts` for a fresh Gerber export, hand its directory to the
 *   desktop host, report the visible rectangle, hide on switch-away and stop on
 *   close/teardown;
 * - the desktop host (Electron main + Win32 addon) owns the process, the HWND
 *   attach/embed, visibility, z-order and cleanup. No HWND, Win32 message or
 *   authentication token ever reaches this component.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  exportDfmGerber, messageOf, releaseDfmGerber, type GerberDatasetInfo,
} from '../../dsh-hardware-ui/src/client/transport'
import { loadProjectContext } from './context/transport'
import { classifyDfmInput, isDirectDfmHintPath } from './dfm-input'
import { filesOf, matches } from './files'
import { t } from './i18n'
import { useLocale } from './use-locale'
import type { Selection } from './Workbench'

interface DfmBounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly devicePixelRatio: number
}

interface DfmResult {
  readonly ok: boolean
  readonly error?: string
}

/** The slice of the desktop preload bridge (`window.dshDesktop.dfm`) this view uses. */
interface DfmBridge {
  readonly supported: boolean
  start(options: { gerberPath: string; bounds: DfmBounds }): Promise<DfmResult>
  openGerber(path: string): Promise<DfmResult>
  setBounds(bounds: DfmBounds): void
  setVisible(visible: boolean): void
  stop(): Promise<void>
  status(): Promise<{ readonly running: boolean }>
}

/**
 * The desktop host's DFM bridge, or `undefined` when this client has no native
 * embedding (browser, macOS/Linux, desktop host without the native addon).
 */
function dfmBridge(): DfmBridge | undefined {
  if (typeof window === 'undefined') return undefined
  const desktop = (window as unknown as { dshDesktop?: { dfm?: DfmBridge } }).dshDesktop
  return desktop?.dfm?.supported === true ? desktop.dfm : undefined
}

/** A failure whose message is already user copy, not a raw host error. */
class DfmProblem extends Error {}

type Phase = 'idle' | 'exporting' | 'starting' | 'ready' | 'error' | 'unavailable'

export interface DfmProps {
  sessionId: string
  selectionFor: (session: string) => Selection
  useSessions: (read: (s: { byId: Record<string, { cwd?: string }> }) => string | undefined) => string | undefined
  useTabInfo: () => { tab: { visible?: boolean; navigation: { params?: unknown } } }
}

const styles = `
.ew-dfm{flex:1 1 auto;display:flex;flex-direction:column;min-height:0;min-width:0;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#111);font:13px/1.5 system-ui,sans-serif}
.ew-dfm-notice{flex:0 0 auto;padding:6px 10px;font-size:12px;background:var(--dsw-alias-bg-layer-2,#fff6dc);border-bottom:1px solid var(--dsw-alias-border-l2,#d8c58a)}
.ew-dfm-area{position:relative;flex:1 1 auto;min-height:0;min-width:0;overflow:hidden}
.ew-dfm-placeholder{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:16px;text-align:center;color:var(--dsw-alias-label-secondary,#555)}
.ew-dfm-placeholder button{appearance:none;padding:4px 14px;border:1px solid var(--dsw-alias-border-l2,#9aa);border-radius:4px;background:var(--dsw-alias-bg-layer-1,#f5f5f5);color:inherit;font:inherit;cursor:pointer}
`

function measure(element: HTMLElement | null): DfmBounds | undefined {
  if (element === null) return undefined
  const rect = element.getBoundingClientRect()
  if (!(rect.width > 0) || !(rect.height > 0)) return undefined
  return {
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
    devicePixelRatio: window.devicePixelRatio > 0 ? window.devicePixelRatio : 1,
  }
}

function sameBounds(a: DfmBounds, b: DfmBounds): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && a.devicePixelRatio === b.devicePixelRatio
}

/** Delete an expired temporary Gerber dataset; cleanup failures must never surface as UI errors. */
async function releaseQuietly(datasetId: string): Promise<void> {
  try { await releaseDfmGerber(datasetId) } catch { /* already gone or host gone */ }
}

export function Dfm(props: DfmProps) {
  useLocale()
  const { sessionId, selectionFor, useSessions, useTabInfo } = props
  const cwd = useSessions(s => s.byId[sessionId]?.cwd) ?? ''
  const info = useTabInfo()
  const visible = info.tab.visible !== false
  const params = info.tab.navigation.params as { readonly path?: string; readonly source?: string } | undefined
  const hintPath = typeof params?.path === 'string' ? params.path : undefined
  const hintSource = typeof params?.source === 'string' ? params.source : undefined

  const areaRef = useRef<HTMLDivElement | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const mountedRef = useRef(true)
  const visibleRef = useRef(visible)
  /** The dataset HQDFM is currently showing (kept alive until a newer one loads). */
  const loadedRef = useRef<GerberDatasetInfo | undefined>(undefined)
  const boundsRef = useRef<DfmBounds | undefined>(undefined)
  /** Whether the host window was last told to show. */
  const shownRef = useRef(false)
  /** Bumped to abandon an activation whose result is no longer wanted. */
  const seqRef = useRef(0)
  /** Activations run one at a time so a late `start` can never outlive a newer one. */
  const chainRef = useRef<Promise<void>>(Promise.resolve())

  const enter = useCallback((next: Phase) => {
    if (mountedRef.current) setPhase(next)
  }, [])

  const enqueue = useCallback((task: () => Promise<void>) => {
    const next = chainRef.current.then(task, task)
    chainRef.current = next.catch(() => {})
    return next
  }, [])

  const runActivation = useCallback(async (seq: number): Promise<void> => {
    const stale = () => seq !== seqRef.current || !mountedRef.current
    if (stale()) return
    const bridge = dfmBridge()
    if (bridge === undefined) {
      enter('unavailable')
      if (mountedRef.current) setError(t('dfm.unsupported'))
      return
    }
    if (mountedRef.current) { setError(''); setNotice('') }
    enter('exporting')
    /** An export that has not been adopted by HQDFM yet; released on every failure path. */
    let owned: GerberDatasetInfo | undefined
    try {
      const selected = selectionFor(sessionId).board
      // Non-KiCad inputs (AD .PcbDoc, Allegro .brd, Gerber folder/zip) come from
      // the navigation hint or the current non-KiCad selection; they never
      // appear in the KiCad-only project board list.
      const directSelected = selected !== undefined && !/\.kicad_pcb$/i.test(selected)
        ? selected
        : undefined
      let inputPath: string
      let source: ReturnType<typeof classifyDfmInput>
      if (hintPath !== undefined && (hintSource !== undefined || isDirectDfmHintPath(hintPath))) {
        inputPath = hintPath
        source = classifyDfmInput(hintPath, hintSource)
      } else if (directSelected !== undefined) {
        inputPath = directSelected
        source = classifyDfmInput(directSelected, hintSource)
      } else {
        const context = await loadProjectContext(sessionId, cwd)
        if (stale()) return
        const project = context.status === 'ready' ? context.project : undefined
        const { boards } = filesOf(project)
        const boardPath = boards.find(file => file.path === selected)?.path
          ?? (hintPath === undefined ? undefined : boards.find(file => matches(file.path, hintPath))?.path)
          ?? project?.defaultBoard
          ?? (boards.length === 1 ? boards[0]!.path : '')
        if (boardPath === '') throw new DfmProblem(t('dfm.noBoard'))
        inputPath = boardPath
        source = classifyDfmInput(boardPath, hintSource)
      }
      const dataset = await exportDfmGerber({ source, path: inputPath, inputPath, session: sessionId })
      owned = dataset
      if (stale()) return
      enter('starting')
      const bounds = boundsRef.current ?? measure(areaRef.current)
      if (bounds === undefined) throw new DfmProblem(t('dfm.failed', { detail: 'the DFM area has no size' }))
      const status = await bridge.status()
      if (stale()) return
      const result = status.running
        ? await bridge.openGerber(dataset.directory)
        : await bridge.start({ gerberPath: dataset.directory, bounds })
      if (!result.ok) {
        // HQDFM kept the dataset it already had (if any); drop the new export.
        owned = undefined
        void releaseQuietly(dataset.datasetId)
        if (status.running && loadedRef.current !== undefined) {
          // A reload failure never destroys the loaded dataset: stay ready on the old one.
          if (!stale()) {
            enter('ready')
            if (mountedRef.current) setNotice(t('dfm.reloadFailed', { detail: result.error ?? '' }))
          }
          return
        }
        throw new Error(result.error ?? 'HQDFM rejected the session')
      }
      // From here on HQDFM shows `dataset`: it becomes the dataset to keep alive.
      const previous = loadedRef.current
      loadedRef.current = dataset
      owned = undefined
      if (previous !== undefined && previous.datasetId !== dataset.datasetId) void releaseQuietly(previous.datasetId)
      // The host may have been hidden while we were exporting; follow the tab's current visibility.
      const show = visibleRef.current
      const latest = boundsRef.current ?? bounds
      bridge.setBounds(latest)
      bridge.setVisible(show)
      shownRef.current = show
      if (stale()) return
      enter('ready')
    } catch (cause) {
      if (owned !== undefined) void releaseQuietly(owned.datasetId)
      if (stale()) return
      bridge.setVisible(false)
      shownRef.current = false
      enter('error')
      if (mountedRef.current) {
        setError(cause instanceof DfmProblem ? cause.message : t('dfm.failed', { detail: messageOf(cause) }))
      }
    }
  }, [cwd, enter, hintPath, hintSource, selectionFor, sessionId])

  const activate = useCallback(() => {
    seqRef.current += 1
    const seq = seqRef.current
    void enqueue(() => runActivation(seq))
  }, [enqueue, runActivation])

  // Track current visibility for async steps (and hide the native window on switch-away).
  visibleRef.current = visible
  useEffect(() => {
    if (visible) return
    // Switching away only hides: the process and its dataset stay alive.
    seqRef.current += 1
    const bridge = dfmBridge()
    if (bridge === undefined) return
    bridge.setVisible(false)
    shownRef.current = false
  }, [visible])

  // Entering (or re-entering) the destination always re-exports and reloads the latest board.
  useEffect(() => {
    if (!visible) return
    if (dfmBridge() === undefined) {
      enter('unavailable')
      setError(t('dfm.unsupported'))
      return
    }
    activate()
  }, [visible, activate, enter])

  // Keep the native window on the exact rectangle of the content area.
  useEffect(() => {
    const element = areaRef.current
    if (element === null) return
    const sync = () => {
      const next = measure(element)
      if (next === undefined) return
      const previous = boundsRef.current
      if (previous !== undefined && sameBounds(previous, next)) return
      boundsRef.current = next
      const bridge = dfmBridge()
      if (bridge !== undefined && shownRef.current) bridge.setBounds(next)
    }
    const observer = new ResizeObserver(sync)
    observer.observe(element)
    window.addEventListener('resize', sync)
    sync()
    return () => { observer.disconnect(); window.removeEventListener('resize', sync) }
  }, [])

  // Closing the tab (or the workbench going away) unmounts this body: stop HQDFM and
  // release its Gerber data. Ordinary destination switches never reach this cleanup.
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      seqRef.current += 1
      const bridge = dfmBridge()
      void (async () => {
        // Let an in-flight activation settle first so a late `start` cannot leave an orphan.
        await chainRef.current
        try { await bridge?.stop() } catch { /* host already gone */ }
        const current = loadedRef.current
        loadedRef.current = undefined
        shownRef.current = false
        if (current !== undefined) await releaseQuietly(current.datasetId)
      })()
    }
  }, [])

  const status = phase === 'exporting' ? t('dfm.exporting')
    : phase === 'starting' ? t('dfm.starting')
      : phase === 'error' || phase === 'unavailable' ? error
        : ''
  const failed = phase === 'error' || phase === 'unavailable'

  return <section className="ew-dfm" data-hardware-dfm data-dfm-phase={phase} aria-label={t('dfm.tabTitle')}>
    <style>{styles}</style>
    {notice !== '' && <div className="ew-dfm-notice" role="status" data-dfm-notice>{notice}</div>}
    <div ref={areaRef} className="ew-dfm-area" data-dfm-area>
      {phase !== 'ready' && <div className="ew-dfm-placeholder" data-dfm-placeholder>
        {status !== '' && <span role={failed ? 'alert' : 'status'}>{status}</span>}
        {phase === 'error' && <button type="button" data-dfm-retry onClick={() => { activate() }}>{t('dfm.retry')}</button>}
      </div>}
    </div>
  </section>
}
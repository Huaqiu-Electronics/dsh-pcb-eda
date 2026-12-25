/**
 * Body of a per-board `DFM 检查` tab opened from a `.kicad_pcb` document header.
 *
 * This is intentionally a standalone component, separate from `Dfm.tsx`:
 * `Dfm.tsx` is the original single-instance workbench destination, and keeping
 * this feature in its own file avoids merge contention on that shared file.
 *
 * The division of labor matches `Dfm.tsx`:
 * - this view owns the hardware behavior — adopt the Gerber dataset already
 *   exported by the document-header action (or export one as a fallback), hand
 *   its directory to the desktop host, report the visible rectangle, hide on
 *   switch-away and release its dataset on close;
 * - the desktop host (Electron main + Win32 addon) owns the single HQDFM
 *   process, the HWND attach/embed, visibility, z-order and cleanup. No HWND,
 *   Win32 message or authentication token ever reaches this component.
 *
 * The tab is registered with `keepMounted: true` so switching away only hides
 * the native window — it never stops HQDFM. Starting/stopping HQDFM on every
 * tab switch is slow (kicad-cli + Qt launch + token validation) and can hit
 * the host's 15s `ready` timeout on restart.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  exportDfmGerber, messageOf, releaseDfmGerber, type GerberDatasetInfo,
} from '../../dsh-hardware-ui/src/client/transport'
import { loadProjectContext } from './context/transport'
import { classifyDfmInput, isDirectDfmHintPath } from './dfm-input'
import { dfmOwnership } from './dfm-ownership'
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

function dfmBridge(): DfmBridge | undefined {
  if (typeof window === 'undefined') return undefined
  const desktop = (window as unknown as { dshDesktop?: { dfm?: DfmBridge } }).dshDesktop
  return desktop?.dfm?.supported === true ? desktop.dfm : undefined
}

/** A failure whose message is already user copy, not a raw host error. */
class DfmProblem extends Error {}

type Phase = 'idle' | 'exporting' | 'starting' | 'ready' | 'error' | 'unavailable'

export interface DfmCheckBodyProps {
  sessionId: string
  selectionFor: (session: string) => Selection
  useSessions: (read: (s: { byId: Record<string, { cwd?: string }> }) => string | undefined) => string | undefined
  useTabInfo: () => {
    tab: {
      visible?: boolean
      navigation: { params?: unknown; revision?: number }
    }
  }
}

let dfmCheckTabSerial = 0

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

async function releaseQuietly(datasetId: string): Promise<void> {
  try { await releaseDfmGerber(datasetId) } catch { /* already gone or host gone */ }
}

export function DfmCheckBody(props: DfmCheckBodyProps) {
  useLocale()
  const { sessionId, selectionFor, useSessions, useTabInfo } = props
  const cwd = useSessions(s => s.byId[sessionId]?.cwd) ?? ''
  const info = useTabInfo()
  const visible = info.tab.visible !== false
  const params = info.tab.navigation.params as {
    readonly path?: string
    readonly source?: string
    readonly datasetId?: string
    readonly gerberDirectory?: string
  } | undefined
  const hintPath = typeof params?.path === 'string' ? params.path : undefined
  const hintSource = typeof params?.source === 'string' ? params.source : undefined
  const adoptDatasetId = typeof params?.datasetId === 'string' ? params.datasetId : undefined
  const adoptDirectory = typeof params?.gerberDirectory === 'string' ? params.gerberDirectory : undefined
  const revision = info.tab.navigation.revision ?? 0
  const ownerIdRef = useRef(`dfm-check-tab-${++dfmCheckTabSerial}`)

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
    /** Dataset this tab owns until HQDFM has accepted it; released on failure. */
    let owned: GerberDatasetInfo | undefined
    try {
      let dataset: GerberDatasetInfo
      if (adoptDatasetId !== undefined && adoptDirectory !== undefined) {
        // The document-header action already ran kicad-cli and handed over
        // this dataset. Adopting it as-is avoids a second export and a
        // directory ownership conflict; this tab becomes responsible for it.
        dataset = {
          datasetId: adoptDatasetId,
          directory: adoptDirectory,
          boardPath: hintPath ?? '',
          revision: '',
          generatedAt: '',
          files: [],
          totalBytes: 0,
        }
        owned = dataset
      } else {
        const selected = selectionFor(sessionId).board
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
        dataset = await exportDfmGerber({ source, path: inputPath, inputPath, session: sessionId })
        owned = dataset
      }
      if (stale()) return
      enter('starting')
      const bounds = boundsRef.current ?? measure(areaRef.current)
      if (bounds === undefined) throw new DfmProblem(t('dfm.failed', { detail: 'the DFM area has no size' }))
      const status = await bridge.status()
      if (stale()) return
      // Reuse the single running HQDFM process whenever possible: `start()` on
      // an already-running host delegates to `openGerber` anyway, but deciding
      // here keeps the reload path explicit and avoids a `ready` wait.
      const result = status.running
        ? await bridge.openGerber(dataset.directory)
        : await bridge.start({ gerberPath: dataset.directory, bounds })
      if (!result.ok) {
        owned = undefined
        void releaseQuietly(dataset.datasetId)
        if (status.running && loadedRef.current !== undefined) {
          if (!stale()) {
            if (visibleRef.current) dfmOwnership.claim(ownerIdRef.current)
            enter('ready')
            if (mountedRef.current) setNotice(t('dfm.reloadFailed', { detail: result.error ?? '' }))
          }
          return
        }
        throw new Error(result.error ?? 'HQDFM rejected the session')
      }
      const previous = loadedRef.current
      loadedRef.current = dataset
      owned = undefined
      if (previous !== undefined && previous.datasetId !== dataset.datasetId) void releaseQuietly(previous.datasetId)
      const show = visibleRef.current
      const latest = boundsRef.current ?? bounds
      if (show) dfmOwnership.claim(ownerIdRef.current)
      else dfmOwnership.release(ownerIdRef.current)
      bridge.setBounds(latest)
      bridge.setVisible(show)
      shownRef.current = show
      if (stale()) return
      enter('ready')
    } catch (cause) {
      if (owned !== undefined) void releaseQuietly(owned.datasetId)
      if (stale()) return
      if (dfmOwnership.activeOwner === ownerIdRef.current) {
        bridge.setVisible(false)
        shownRef.current = false
        dfmOwnership.release(ownerIdRef.current)
      }
      enter('error')
      if (mountedRef.current) {
        setError(cause instanceof DfmProblem ? cause.message : t('dfm.failed', { detail: messageOf(cause) }))
      }
    }
  }, [adoptDatasetId, adoptDirectory, cwd, enter, hintPath, hintSource, selectionFor, sessionId])

  const activate = useCallback(() => {
    seqRef.current += 1
    const seq = seqRef.current
    void enqueue(() => runActivation(seq))
  }, [enqueue, runActivation])

  // Switching away cancels in-flight work and hides the native window only when
  // no other visible DFM tab reclaims it. The process and dataset stay alive.
  visibleRef.current = visible
  useEffect(() => {
    if (visible) return
    seqRef.current += 1
    const bridge = dfmBridge()
    const wasOwner = dfmOwnership.activeOwner === ownerIdRef.current
    const handedOver = dfmOwnership.release(ownerIdRef.current)
    if (bridge !== undefined && wasOwner && !handedOver && shownRef.current) {
      bridge.setVisible(false)
      shownRef.current = false
    }
  }, [visible])

  // Entering (or re-entering) the tab reloads the adopted dataset. Because the
  // tab is kept mounted, this only runs on visibility/navigation changes —
  // never on a mount/unmount churn that would restart HQDFM.
  useEffect(() => {
    if (!visible) return
    if (dfmBridge() === undefined) {
      enter('unavailable')
      setError(t('dfm.unsupported'))
      return
    }
    activate()
  }, [visible, activate, enter, revision])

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

  // Join the shared-HWND arbitration before the unmount cleanup below.
  useEffect(() => {
    return dfmOwnership.join({
      id: ownerIdRef.current,
      visible: () => visibleRef.current,
      reclaim: () => {
        const bridge = dfmBridge()
        const bounds = boundsRef.current ?? measure(areaRef.current)
        if (bridge === undefined || bounds === undefined) return
        boundsRef.current = bounds
        bridge.setBounds(bounds)
        bridge.setVisible(true)
        shownRef.current = true
      },
    })
  }, [])

  // Explicit tab close: release this tab's dataset and hide its HWND claim.
  // HQDFM itself is deliberately left running (hidden) for the other DFM tabs;
  // Electron main terminates it on `will-quit`. Stopping on tab close would
  // force a fresh 15s `ready` wait on the next check or tab switch.
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      seqRef.current += 1
      const bridge = dfmBridge()
      void (async () => {
        await chainRef.current
        const current = loadedRef.current
        loadedRef.current = undefined
        // The arbitration `join` cleanup runs before this effect's cleanup, so
        // `activeOwner === undefined` means no other DFM check tab reclaimed.
        if (shownRef.current && dfmOwnership.activeOwner === undefined) {
          bridge?.setVisible(false)
          shownRef.current = false
        }
        if (current !== undefined) await releaseQuietly(current.datasetId)
      })()
    }
  }, [])

  const status = phase === 'exporting' ? t('dfm.exporting')
    : phase === 'starting' ? t('dfm.starting')
      : phase === 'error' || phase === 'unavailable' ? error
        : ''
  const failed = phase === 'error' || phase === 'unavailable'

  return <section className="ew-dfm" data-hardware-dfm data-dfm-check-body data-dfm-phase={phase} aria-label={t('dfm.tabTitle')}>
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

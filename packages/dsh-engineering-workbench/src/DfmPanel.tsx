/**
 * Shared native DFM panel for the workbench destination and per-board check tabs.
 * A single desktop HWND is shared across both entry points. The client arbiter
 * serializes native commands; each panel owns its own Gerber dataset.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  exportDfmGerber, messageOf, releaseDfmGerber, type GerberDatasetInfo,
} from '../../dsh-hardware-ui/src/client/transport'
import { loadProjectContext } from './context/transport'
import { measureDfmBounds, sameDfmBounds, type DfmBounds } from './dfm-bounds'
import { classifyDfmInput, isDirectDfmHintPath } from './dfm-input'
import { dfmOwnership } from './dfm-ownership'
import { filesOf, matches } from './files'
import { t } from './i18n'
import { useLocale } from './use-locale'
import type { Selection } from './Workbench'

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

// HQDFM's acknowledgement has no request ID. The bridge also combines
// explicit native rejections and transport failures into one error string,
// and stop() may resolve after a force-kill attempt rather than confirmed
// process exit. Quarantine that bridge for the rest of this desktop session;
// reopening on the same host could accept a late reply for the wrong board.
const quarantined = new WeakMap<DfmBridge, string>()
const quarantineKey = 'huaqiu.dfm.restartRequired'

function quarantineDetail(bridge: DfmBridge): string | undefined {
  const detail = quarantined.get(bridge)
  if (detail !== undefined) return detail
  // A renderer reload or plugin HMR is not a desktop process restart.
  try { if (window.sessionStorage.getItem(quarantineKey) !== null) return '' } catch { /* storage unavailable */ }
  return undefined
}

async function quarantineNative(bridge: DfmBridge, detail: string): Promise<never> {
  quarantined.set(bridge, detail)
  try { window.sessionStorage.setItem(quarantineKey, '1') } catch { /* in-memory guard remains */ }
  try { bridge.setVisible(false) } catch { /* still attempt to stop */ }
  try { await bridge.stop() } catch { /* remain quarantined even if stop failed */ }
  throw new DfmProblem(t('dfm.restartRequired', { detail }))
}

async function loadNative(bridge: DfmBridge, running: boolean, directory: string, bounds: DfmBounds): Promise<void> {
  let result: DfmResult
  try {
    result = running
      ? await bridge.openGerber(directory)
      : await bridge.start({ gerberPath: directory, bounds })
  } catch (cause) {
    return quarantineNative(bridge, messageOf(cause))
  }
  if (!result.ok) return quarantineNative(bridge, result.error ?? 'HQDFM rejected the session')
}

/** A failure whose message is already user copy, not a raw host error. */
class DfmProblem extends Error {}

type Phase = 'idle' | 'exporting' | 'starting' | 'ready' | 'error' | 'unavailable'

export interface DfmPanelProps {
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

let dfmTabSerial = 0

const styles = `
.ew-dfm{flex:1 1 auto;display:flex;flex-direction:column;min-height:0;min-width:0;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#111);font:13px/1.5 system-ui,sans-serif}
.ew-dfm-area{position:relative;flex:1 1 auto;min-height:0;min-width:0;overflow:hidden}
.ew-dfm-placeholder{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:16px;text-align:center;color:var(--dsw-alias-label-secondary,#555)}
.ew-dfm-placeholder button{appearance:none;padding:4px 14px;border:1px solid var(--dsw-alias-border-l2,#9aa);border-radius:4px;background:var(--dsw-alias-bg-layer-1,#f5f5f5);color:inherit;font:inherit;cursor:pointer}
`

async function releaseQuietly(datasetId: string): Promise<void> {
  try { await releaseDfmGerber(datasetId) } catch { /* already gone or host gone */ }
}

export function DfmPanel(props: DfmPanelProps & { perBoard: boolean }) {
  useLocale()
  const { sessionId, selectionFor, useSessions, useTabInfo, perBoard } = props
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
  const adoptDatasetId = perBoard && typeof params?.datasetId === 'string' ? params.datasetId : undefined
  const adoptDirectory = perBoard && typeof params?.gerberDirectory === 'string' ? params.gerberDirectory : undefined
  const revision = info.tab.navigation.revision ?? 0
  const ownerIdRef = useRef(`dfm-tab-${++dfmTabSerial}`)

  const areaRef = useRef<HTMLDivElement | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState('')
  const mountedRef = useRef(true)
  const visibleRef = useRef(visible)
  /** This tab’s last accepted dataset; another owner may currently be displaying its own. */
  const loadedRef = useRef<GerberDatasetInfo | undefined>(undefined)
  const boundsRef = useRef<DfmBounds | undefined>(undefined)
  /** Whether the host window was last told to show. */
  const shownRef = useRef(false)
  /** Bumped to abandon an activation whose result is no longer wanted. */
  const seqRef = useRef(0)
  const loadedKeyRef = useRef<string | undefined>(undefined)
  const failedRef = useRef(false)
  const releasedRef = useRef(new Set<string>())
  const adoptedIdsRef = useRef(new Set<string>())
  const activateRef = useRef<(reclaim?: boolean) => void>(() => {})

  const releaseDataset = useCallback(async (datasetId: string) => {
    if (releasedRef.current.has(datasetId)) return
    releasedRef.current.add(datasetId)
    await releaseQuietly(datasetId)
  }, [])

  const enter = useCallback((next: Phase) => {
    if (mountedRef.current) setPhase(next)
  }, [])

  const runActivation = useCallback(async (seq: number, key: string, reclaim: boolean, selected: string | undefined): Promise<void> => {
    const ownerId = ownerIdRef.current
    const stale = () => seq !== seqRef.current || !mountedRef.current || !visibleRef.current
      || dfmOwnership.activeOwner !== ownerId
    if (stale()) return
    const bridge = dfmBridge()
    if (bridge === undefined) {
      failedRef.current = true
      enter('unavailable')
      if (mountedRef.current) setError(t('dfm.unsupported'))
      dfmOwnership.release(ownerId)
      return
    }
    setError('')
    enter('exporting')
    let owned: GerberDatasetInfo | undefined
    /** This call alone may show the HWND, after its dataset is acknowledged. */
    const present = (bounds: DfmBounds) => {
      if (stale()) return
      const latest = measureDfmBounds(areaRef.current) ?? boundsRef.current ?? bounds
      boundsRef.current = latest
      bridge.setBounds(latest)
      bridge.setVisible(true)
      shownRef.current = true
      enter('ready')
    }
    try {
      const previousFailure = quarantineDetail(bridge)
      if (previousFailure !== undefined) throw new DfmProblem(t('dfm.restartRequired', { detail: previousFailure }))
      let dataset: GerberDatasetInfo
      if (reclaim && loadedRef.current !== undefined && loadedKeyRef.current === key) {
        dataset = loadedRef.current
      } else if (adoptDatasetId !== undefined && adoptDirectory !== undefined && !releasedRef.current.has(adoptDatasetId)) {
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
        if (loadedRef.current?.datasetId !== dataset.datasetId) owned = dataset
      } else {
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
        if (loadedRef.current?.datasetId !== dataset.datasetId) owned = dataset
      }
      if (stale()) return
      enter('starting')
      const bounds = measureDfmBounds(areaRef.current) ?? boundsRef.current
      if (bounds === undefined) throw new DfmProblem(t('dfm.failed', { detail: 'the DFM area has no size' }))
      const status = await bridge.status()
      if (stale()) return
      // Reuse the single running HQDFM process whenever possible: `start()` on
      // an already-running host delegates to `openGerber` anyway, but deciding
      // here keeps the reload path explicit and avoids a `ready` wait.
      await loadNative(bridge, status.running, dataset.directory, bounds)
      // A successful native load can still be cached for this tab when
      // another tab took ownership during the await. It cannot be shown.
      if (seq !== seqRef.current || !mountedRef.current) return
      const previous = loadedRef.current
      loadedRef.current = dataset
      loadedKeyRef.current = key
      owned = undefined
      if (previous !== undefined && previous.datasetId !== dataset.datasetId) void releaseDataset(previous.datasetId)
      present(bounds)
    } catch (cause) {
      if (stale()) return
      failedRef.current = true
      enter('error')
      setError(cause instanceof DfmProblem ? cause.message : t('dfm.failed', { detail: messageOf(cause) }))
      dfmOwnership.release(ownerId)
    } finally {
      if (owned !== undefined) void releaseDataset(owned.datasetId)
    }
  }, [adoptDatasetId, adoptDirectory, cwd, enter, hintPath, hintSource, sessionId, releaseDataset])

  const activate = useCallback((reclaim = false) => {
    if (!mountedRef.current || !visibleRef.current) return
    const seq = ++seqRef.current
    failedRef.current = false
    const selected = selectionFor(sessionId).board
    const key = JSON.stringify([sessionId, cwd, hintPath, hintSource, adoptDatasetId, adoptDirectory, revision, selected])
    // Claim before any async work: latest navigation wins even if an older
    // export or native command completes later. The old window is hidden.
    dfmOwnership.claim(ownerIdRef.current)
    enter('exporting')
    void dfmOwnership.enqueue(() => runActivation(seq, key, reclaim, selected))
  }, [runActivation, sessionId, cwd, hintPath, hintSource, adoptDatasetId, adoptDirectory, revision, selectionFor, enter])
  activateRef.current = activate

  visibleRef.current = visible
  useEffect(() => {
    mountedRef.current = true
    return dfmOwnership.join({
      id: ownerIdRef.current,
      visible: () => mountedRef.current && visibleRef.current && !failedRef.current,
      conceal: () => {
        dfmBridge()?.setVisible(false)
        shownRef.current = false
      },
      reclaim: () => activateRef.current(true),
    })
  }, [])

  // Take responsibility for document-header exports even if the tab closes
  // before its queued activation starts (e.g. rapid split-pane switches).
  useEffect(() => {
    if (adoptDatasetId !== undefined && adoptDirectory !== undefined) {
      adoptedIdsRef.current.add(adoptDatasetId)
    }
  }, [adoptDatasetId, adoptDirectory])

  useEffect(() => {
    if (visible) return
    seqRef.current += 1
    dfmOwnership.release(ownerIdRef.current)
  }, [visible])

  // Normal re-entry exports the latest board; handoff reuses the accepted
  // dataset when it still matches the tab's navigation.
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
      const next = measureDfmBounds(element)
      if (next === undefined) return
      const previous = boundsRef.current
      if (previous !== undefined && sameDfmBounds(previous, next)) return
      boundsRef.current = next
      const bridge = dfmBridge()
      if (bridge !== undefined && shownRef.current && visibleRef.current && dfmOwnership.activeOwner === ownerIdRef.current) bridge.setBounds(next)
    }
    const onTransitionEnd = (event: Event) => {
      if ((event as TransitionEvent).propertyName === 'transform') sync()
    }
    const observer = new ResizeObserver(sync)
    observer.observe(element)
    window.addEventListener('resize', sync)
    document.addEventListener('transitionend', onTransitionEnd)
    sync()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', sync)
      document.removeEventListener('transitionend', onTransitionEnd)
    }
  }, [])

  // Close releases the tab's dataset after pending native commands settle.
  // Per-board checks keep HQDFM running; the workbench destination may stop
  // it on close only if no other DFM panel is mounted.
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      seqRef.current += 1
      const bridge = dfmBridge()
      void dfmOwnership.enqueue(async () => {
        if (mountedRef.current) return
        if (!perBoard && dfmOwnership.empty) {
          try { await bridge?.stop() } catch { /* host already gone */ }
        }
        const current = loadedRef.current
        loadedRef.current = undefined
        loadedKeyRef.current = undefined
        if (current !== undefined) await releaseDataset(current.datasetId)
        for (const id of adoptedIdsRef.current) await releaseDataset(id)
        adoptedIdsRef.current.clear()
      })
    }
  }, [perBoard, releaseDataset])

  const status = phase === 'exporting' ? t('dfm.exporting')
    : phase === 'starting' ? t('dfm.starting')
      : phase === 'error' || phase === 'unavailable' ? error
        : ''
  const failed = phase === 'error' || phase === 'unavailable'
  const currentBridge = dfmBridge()
  const restartRequired = currentBridge !== undefined && quarantineDetail(currentBridge) !== undefined

  return <section className="ew-dfm" data-hardware-dfm data-dfm-check-body={perBoard ? true : undefined} data-dfm-phase={phase} aria-label={t('dfm.tabTitle')}>
    <style>{styles}</style>
    <div ref={areaRef} className="ew-dfm-area" data-dfm-area>
      {phase !== 'ready' && <div className="ew-dfm-placeholder" data-dfm-placeholder>
        {status !== '' && <span role={failed ? 'alert' : 'status'}>{status}</span>}
        {phase === 'error' && !restartRequired && <button type="button" data-dfm-retry onClick={() => { activate() }}>{t('dfm.retry')}</button>}
      </div>}
    </div>
  </section>
}

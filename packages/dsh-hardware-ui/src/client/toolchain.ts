/**
 * Client-side toolchain state: one controller, shared by every surface.
 *
 * The wizard step and the Settings section must never disagree about what is
 * configured (§10.5), so nothing here is duplicated per surface: both read this
 * controller, which is the only thing that polls the Host, starts a download,
 * or opens a native chooser. The controller holds no React state — it exposes a
 * `useSyncExternalStore`-shaped snapshot — so it can live for the lifetime of
 * the plugin, survive the settings dialog closing, and keep a download running
 * while the user navigates away.
 *
 * Two kinds of fact arrive from the Host and are kept apart deliberately:
 *   - `status` is authoritative (the Host resolves paths with the same parser a
 *     manual save uses), and is re-read after every write;
 *   - `job` is a mirror of one install run, polled only while it is running.
 *
 * Everything the surfaces show about a tool is a projection of those two; none
 * of them decides "configured" on its own.
 *
 * @module @huaqiu/dsh-hardware-ui/client/toolchain
 */
import { COPY } from './copy.js'
import { messageOf } from './transport.js'
import {
  acceptToolchainSetupRequest, browseToolchain, cancelToolchain, installToolchain,
  loadToolchainSetupRequest, loadToolchainStatus, saveToolchain, startToolchainDiscovery, validateToolchain,
} from './transport.js'

export type ToolchainId = 'kicad' | 'solidcraft'

/** §10.3 status semantics: green only ever follows a successful validation. */
export type ToolState = 'unconfigured' | 'validating' | 'configured' | 'invalid'

export type ToolSource = 'manual' | 'browse' | 'download' | 'detected'

/**
 * Phase of one install run, as the Host reports it.
 *
 * No `layout`: extraction is 7-Zip's, so there is no separate step that counts
 * what landed. `cancelled` is terminal and means the run stopped on request — the
 * Host keeps that snapshot, so a poll can still explain it.
 */
export type InstallPhase =
  | 'download' | 'verify' | 'extract' | 'promote' | 'done' | 'failed' | 'cancelled'

/** One directory discovery looked at, and what it found there. */
export interface DiscoveryCandidate {
  readonly path: string
  readonly origin: 'managed' | 'system' | 'user-local'
  readonly valid: boolean
  readonly version?: string
  readonly cli?: string
  readonly error?: string
}

/** Background discovery state for one tool (§4.2 — never blocks the UI). */
export interface ToolDiscoveryView {
  readonly tool: ToolchainId
  readonly state: 'idle' | 'running' | 'done' | 'failed'
  readonly candidates: readonly DiscoveryCandidate[]
  readonly selected?: DiscoveryCandidate
  readonly error?: string
  readonly finishedAt?: number
}

/** One tool's row in the two cards. */
export interface ToolStatus {
  readonly tool: ToolchainId
  readonly state: ToolState
  readonly installPath?: string
  readonly cliPath?: string
  readonly appPath?: string
  readonly version?: string
  readonly source?: ToolSource
  readonly validatedAt?: number
  readonly error?: string
  readonly discovery: ToolDiscoveryView
  readonly download?: { readonly version: string; readonly url: string }
}

/**
 * The executable picker the card's Browse opens (prototype §"SIMULATED OS SYSTEM
 * FILE EXPLORER DIALOG"): the detected executables as a list, a path field, and a
 * link that hands the choice to the real OS dialog.
 */
export interface ToolchainPicker {
  readonly tool: ToolchainId
  /** Row the user clicked; mirrored into the footer's path field. */
  readonly chosen?: string
  /** The real OS chooser is open; the modal waits for it. */
  readonly nativePending: boolean
  /** Rows on offer, from the last discovery answer (invalid ones included, disabled). */
  readonly candidates: readonly DiscoveryCandidate[]
  readonly refreshing: boolean
}

/**
 * The installer's hardware-environment request (`docs/tasks/more-robust-way.md`).
 *
 * Only `remaining` is actionable: the installer names components, the Host says
 * which of them are still missing, and the page opens for those. A request is
 * never proof that anything is installed.
 */
export interface SetupRequestView {
  readonly state: 'none' | 'pending' | 'rejected'
  readonly components?: readonly ToolchainId[]
  readonly remaining?: readonly ToolchainId[]
  readonly requestedAt?: string
  readonly error?: { readonly code: string; readonly message: string }
}

/** Everything both surfaces need, from one poll. */
export interface ToolchainStatus {
  readonly kicad: ToolStatus
  readonly solidcraft: ToolStatus
  readonly setupRequest: SetupRequestView
  readonly manifest:
    | { readonly state: 'unknown' | 'loading' }
    | { readonly state: 'ready'; readonly schemaVersion: number; readonly url: string }
    | { readonly state: 'unavailable'; readonly code: string; readonly message: string }
  readonly target: { readonly platform: string; readonly arch: string; readonly downloadsSupported: boolean }
  readonly official: Readonly<Record<ToolchainId, string>>
  /** Jobs the poll asked about, one per tool (both tools may install at once). */
  readonly jobs?: readonly InstallJob[]
  /** First of `jobs`; kept for callers that only ever watch one run. */
  readonly job?: InstallJob
}

/** One install run, as the Host reports it. */
export interface InstallJob {
  readonly id: string
  readonly tool: ToolchainId
  readonly version: string
  readonly phase: InstallPhase
  readonly received: number
  readonly total?: number
  readonly percent?: number
  readonly message: string
  readonly errorCode?: string
  readonly error?: string
  readonly installPath?: string
  readonly startedAt: number
  readonly finishedAt?: number
}

/**
 * Verdict for the text currently in one card's input.
 *
 * The wizard's primary button must not pretend a typed path is usable, and the
 * Settings verdict must not claim "not saved" about a path the Host just
 * accepted, so the input's own validity is checked against the Host whenever the
 * text settles ({@link ToolchainController.setDraft} debounces it).
 */
export interface DraftCheck {
  readonly state: 'pending' | 'valid' | 'invalid'
  /** Root the Host normalised the text to; present when known. */
  readonly installPath?: string
  readonly version?: string
  readonly error?: string
}

/** A save the Host just accepted, shown as the card's success badge until it fades. */
export interface SaveConfirmation {
  readonly at: number
  readonly version?: string
}

/** Verdict of a validate / save round trip. */
export interface ValidationOutcome {
  readonly ok: boolean
  readonly installPath?: string
  readonly cliPath?: string
  readonly appPath?: string
  readonly version?: string
  readonly error?: string
}

/** Result of a native browse request (§6.2). */
export interface BrowseOutcome {
  readonly kind: 'picked' | 'cancelled' | 'unsupported'
  readonly path?: string
  readonly mechanism?: string
  readonly message?: string
}

/** Tone of one transient notice (§11 — never a modal for an ordinary failure). */
export type ToastTone = 'ok' | 'warn' | 'error' | 'info'

export interface ToastItem {
  readonly id: number
  readonly tone: ToastTone
  readonly text: string
}

/** Immutable render state; identity changes only when something changed. */
export interface ToolchainSnapshot {
  readonly status?: ToolchainStatus
  readonly loading: boolean
  readonly error?: string
  /** Tool whose save round trip is in flight, for per-card button state. */
  readonly saving?: ToolchainId
  /**
   * Install jobs by tool. Keyed by tool, not "the current job": both tools can
   * download at the same time, and each card owns its own bar.
   */
  readonly jobs: Readonly<Partial<Record<ToolchainId, InstallJob>>>
  /** Path currently held in each card's input, kept here so both surfaces agree. */
  readonly drafts: Readonly<Record<ToolchainId, string>>
  /** Live verdict of each card's text, from the Host's own validation. */
  readonly checks: Readonly<Partial<Record<ToolchainId, DraftCheck>>>
  /** Saves the Host accepted recently; the card shows a badge, then it fades. */
  readonly confirmed: Readonly<Partial<Record<ToolchainId, SaveConfirmation>>>
  readonly toasts: readonly ToastItem[]
  /**
   * Jobs the user asked to stop, by id.
   *
   * A request is not a result: the Host keeps the job alive until aria2 or 7-Zip
   * has actually exited, so the bar stays — labelled "Cancelling…" — until the
   * Host reports a terminal phase. Dropping the job here would show a settled
   * surface over a process that is still writing.
   */
  readonly cancelling: readonly string[]
  /** Open executable picker (Browse), if any. */
  readonly picker?: ToolchainPicker
}

/** Transport surface the controller needs; injectable so tests need no HTTP. */
export interface ToolchainTransport {
  status(jobIds?: readonly string[]): Promise<ToolchainStatus>
  validate(tool: ToolchainId, path: string): Promise<ValidationOutcome>
  save(tool: ToolchainId, path: string, source: ToolSource): Promise<ValidationOutcome>
  browse(tool: ToolchainId): Promise<BrowseOutcome>
  install(tool: ToolchainId): Promise<InstallJob | undefined>
  cancel(id: string): Promise<boolean>
  discover(tool?: ToolchainId): Promise<void>
  acceptSetupRequest(): Promise<boolean>
  /** The handoff alone, for the idle beat (no toolchain probing on the Host). */
  setupRequest(): Promise<SetupRequestView>
}

/** Real transport: the plugin's own route prefix, via `transport.ts`. */
export const HOST_TRANSPORT: ToolchainTransport = {
  status: jobIds => loadToolchainStatus(jobIds),
  validate: (tool, path) => validateToolchain(tool, path),
  save: (tool, path, source) => saveToolchain(tool, path, source),
  browse: tool => browseToolchain(tool),
  install: tool => installToolchain(tool),
  cancel: id => cancelToolchain(id),
  discover: tool => startToolchainDiscovery(tool),
  acceptSetupRequest: () => acceptToolchainSetupRequest(),
  setupRequest: () => loadToolchainSetupRequest(),
}

/** How long one toast stays before it fades on its own. */
const TOAST_MS = 7000
/** Poll cadence while a job or a discovery run is live. */
const POLL_MS = 700
/**
 * Idle cadence for the installer handoff.
 *
 * The request is written by another process while this window is already open,
 * and nothing in the page changes when that happens — so a slow beat is the only
 * way the news can arrive. It asks the Host for the handoff alone, which is one
 * stat, and only a changed answer costs a full status poll.
 */
export const SETUP_REQUEST_BEAT_MS = 30_000
/** How long a typed path must settle before its validity is asked of the Host. */
const CHECK_MS = 500
/** How long the "saved" badge stays on a card after the Host accepted the write. */
const CONFIRM_MS = 6000

const EMPTY_DRAFTS: Readonly<Record<ToolchainId, string>> = { kicad: '', solidcraft: '' }

/**
 * Is this job still doing work? */
export function jobRunning(job: InstallJob | undefined): boolean {
  if (job === undefined) return false
  return job.phase !== 'done' && job.phase !== 'failed' && job.phase !== 'cancelled'
}

/**
 * Has the user asked this job to stop, without the Host having finished?
 *
 * Both halves matter: a request alone is not a result (the process may still be
 * writing), and a job that already ended has nothing left to cancel.
 * @param snapshot - controller state.
 * @param job - the job a surface is drawing.
 * @returns true while the row should read "Cancelling…".
 */
export function jobCancelling(snapshot: ToolchainSnapshot, job: InstallJob | undefined): boolean {
  if (job === undefined || !jobRunning(job)) return false
  return snapshot.cancelling.includes(job.id)
}

/**
 * Merge the jobs a poll returned into the per-tool map.
 *
 * The Host answers about the ids we asked for plus any run still in flight, so
 * anything it omits is kept from the previous snapshot — a poll that races the
 * end of a run must not blank the other card's bar, and a job another window
 * started (`docs/tasks/dedicated-window.md` §5) lands in the same map. Incoming
 * jobs win for their own tool.
 */
function collectJobs(
  status: ToolchainStatus,
  previous: Readonly<Partial<Record<ToolchainId, InstallJob>>>,
): Readonly<Partial<Record<ToolchainId, InstallJob>>> {
  const incoming = status.jobs ?? (status.job === undefined ? [] : [status.job])
  if (incoming.length === 0) return previous
  const next = { ...previous }
  for (const job of incoming) next[job.tool] = job
  return next
}

/** Whole-percent progress, derived when the Host has no reliable total. */
export function jobPercent(job: InstallJob | undefined): number | undefined {
  if (job === undefined) return undefined
  if (job.percent !== undefined) return job.percent
  if (job.total === undefined || job.total <= 0) return undefined
  return Math.min(100, Math.round((job.received / job.total) * 100))
}

/**
 * Availability of each tool, as the Host validated it.
 *
 * The only honest source of "is this installed", and the only thing first-launch
 * behaviour may branch on. Onboarding disposition (`toolchainSetup`) is a
 * separate fact and is never derived from this, nor the other way round.
 * @param status - last status the Host reported, if any.
 * @returns per-tool availability; false before the first answer.
 */
export function toolchainAvailability(status: ToolchainStatus | undefined): Readonly<Record<ToolchainId, boolean>> {
  return {
    kicad: status?.kicad.state === 'configured',
    solidcraft: status?.solidcraft.state === 'configured',
  }
}

/**
 * Both tools are installed and validated.
 *
 * Availability only — *not* "the wizard has been answered", and not a condition
 * any flow may force the user to reach: SolidCraft is optional, and a user who
 * skipped it in the installer or in Settings stays skipped
 * (`docs/tasks/more-robust-way.md` §4).
 */
export function setupComplete(status: ToolchainStatus | undefined): boolean {
  const available = toolchainAvailability(status)
  return available.kicad && available.solidcraft
}

/** True while any tool is missing; drives the sidebar dot, never a modal (§10.4). */
export function setupIncomplete(status: ToolchainStatus | undefined): boolean {
  if (status === undefined) return false
  const available = toolchainAvailability(status)
  return !available.kicad || !available.solidcraft
}

/** The installer left a request this page still has work for. */
export function pendingSetupRequest(status: ToolchainStatus | undefined): SetupRequestView | undefined {
  const request = status?.setupRequest
  if (request === undefined || request.state !== 'pending') return undefined
  return request
}

/** A request whose components the Host already resolves: nothing left to do. */
export function setupRequestSatisfied(status: ToolchainStatus | undefined): boolean {
  const request = pendingSetupRequest(status)
  return request !== undefined && (request.remaining?.length ?? 0) === 0
}

/** One status line for the sidebar indicator's tooltip. */
export function setupSummary(status: ToolchainStatus | undefined): string {
  if (status === undefined) return COPY.toolchain.checking
  const kicad = status.kicad.state === 'configured' ? `KiCad v${status.kicad.version ?? '?'}` : COPY.toolchain.kicadMissing
  const solidcraft = status.solidcraft.state === 'configured'
    ? `SolidCraft v${status.solidcraft.version ?? '?'}`
    : COPY.toolchain.solidcraftMissing
  return `${kicad} · ${solidcraft}`
}

/**
 * The configuration facts that change what an external hand-off can do.
 *
 * Deliberately narrow: the stored root, the verdict and the resolved executables
 * — not discovery candidates, drafts, job progress or toasts. Two statuses with
 * the same signature describe the same set of launchable applications, so a
 * document action has nothing to re-read.
 * @param status - last status the Host reported, if any.
 * @returns a comparable string; empty before the first answer.
 */
function capabilitySignatureOf(status: ToolchainStatus | undefined): string {
  if (status === undefined) return ''
  const one = (tool: ToolStatus): string =>
    [tool.state, tool.installPath, tool.cliPath, tool.appPath, tool.version, tool.error].join('|')
  return `${one(status.kicad)}::${one(status.solidcraft)}`
}

type Listener = () => void

/**
 * The one toolchain state machine of the browser half.
 *
 * Writes are serialised by the Host (validate/save/install each answer before
 * the next poll), so the controller keeps no queue: it refreshes after every
 * write it issues and lets the poll be the arbiter. Polling stops as soon as
 * nothing is running, which keeps an idle settings panel free of requests.
 */
export class ToolchainController {
  private snapshot: ToolchainSnapshot = {
    loading: true, jobs: {}, drafts: EMPTY_DRAFTS, checks: {}, confirmed: {}, toasts: [], cancelling: [],
  }
  private readonly listeners = new Set<Listener>()
  /** Listeners that only care about the stored configuration, not UI churn. */
  private readonly capabilityListeners = new Set<() => void>()
  /** Last configuration signature seen, so a toast never wakes those listeners. */
  private capabilitySignature = ''
  private toastSeq = 0
  private timer?: ReturnType<typeof setTimeout>
  /** The idle handoff beat (see {@link SETUP_REQUEST_BEAT_MS}). */
  private beat?: ReturnType<typeof setTimeout>
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>()
  private stopped = false
  private started = false
  /** §11 notices fire once per phase *per tool*, so two downloads cannot mute each other. */
  private readonly phases = new Map<ToolchainId, InstallPhase>()
  /** The job id each tool's card is watching; the poll asks for all of them at once. */
  private readonly watched = new Map<ToolchainId, string>()
  /** Debounce timers for the input's own validity check, one per tool. */
  private readonly checkTimers = new Map<ToolchainId, ReturnType<typeof setTimeout>>()
  /** Per-tool sequence so a late answer cannot overwrite a newer verdict. */
  private readonly checkSeq = new Map<ToolchainId, number>()
  /** Timers that retract the "saved" badge after {@link CONFIRM_MS}. */
  private readonly confirmTimers = new Map<ToolchainId, ReturnType<typeof setTimeout>>()

  constructor(
    private readonly transport: ToolchainTransport = HOST_TRANSPORT,
    private readonly pollMs = POLL_MS,
  ) {}

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Subscribe to *configuration* changes only.
   *
   * A component that re-reads the Host's installation report on every snapshot
   * would re-probe both installations on every toast, draft keystroke and job
   * tick. This fires only when the stored root, the verdict or the resolved
   * executables of either tool move — which is exactly "the user changed the
   * configuration", and exactly what a document action must not miss (§5 of the
   * toolchain-aware open-in-app task).
   * @param listener - called after the snapshot adopted a different configuration.
   * @returns unsubscribe.
   */
  onCapabilityChange = (listener: () => void): (() => void) => {
    this.capabilityListeners.add(listener)
    return () => { this.capabilityListeners.delete(listener) }
  }

  getSnapshot = (): ToolchainSnapshot => this.snapshot

  private set(patch: Partial<ToolchainSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of this.listeners) listener()
    const signature = capabilitySignatureOf(this.snapshot.status)
    if (signature === this.capabilitySignature) return
    this.capabilitySignature = signature
    for (const listener of this.capabilityListeners) listener()
  }

  /**
   * Boot the capability once per client session: read the status, then start
   * discovery in the background (§4.2 — the wizard opens first, discovery
   * answers later). Safe to call twice: the second call is a no-op.
   */
  start(): void {
    if (this.started) return
    this.started = true
    void this.refresh()
    void this.transport.discover().catch(() => { /* discovery failure is a state, not an error */ })
    this.scheduleSetupRequestBeat()
  }

  /** Stop polling and drop timers (plugin unload). */
  stop(): void {
    this.stopped = true
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = undefined
    if (this.beat !== undefined) clearTimeout(this.beat)
    this.beat = undefined
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    for (const timer of this.checkTimers.values()) clearTimeout(timer)
    this.checkTimers.clear()
    for (const timer of this.confirmTimers.values()) clearTimeout(timer)
    this.confirmTimers.clear()
    this.listeners.clear()
    this.capabilityListeners.clear()
  }

  /** Signature of the last handoff the client acted on (`state:components:time`). */
  private requestSignature = ''

  /** One slow beat, re-armed by its own answer. */
  private scheduleSetupRequestBeat(): void {
    if (this.stopped) return
    if (this.beat !== undefined) clearTimeout(this.beat)
    this.beat = setTimeout(() => {
      this.beat = undefined
      void this.checkSetupRequest()
    }, SETUP_REQUEST_BEAT_MS)
  }

  /**
   * Notice a handoff written while this window is already open.
   *
   * The installer launches a second process, which hands the lock back and quits;
   * the only trace left for this process is the request file, so the page has to
   * ask. A changed answer pulls the full status, which is what decides `remaining`
   * and lets the onboarding step open.
   */
  async checkSetupRequest(): Promise<void> {
    if (this.stopped) return
    try {
      const request = await this.transport.setupRequest()
      if (this.stopped) return
      const signature = `${request.state}:${(request.components ?? []).join(',')}:${request.requestedAt ?? ''}`
      if (signature !== this.requestSignature) {
        this.requestSignature = signature
        if (request.state !== 'none') await this.refresh()
      }
    } catch {
      // A Host that cannot answer is a state the next beat re-asks about.
    }
    this.scheduleSetupRequestBeat()
  }

  /** Read the Host status, asking about every job a card is watching. */
  async refresh(jobIds?: readonly string[]): Promise<void> {
    if (this.stopped) return
    const asked = jobIds ?? [...this.watched.values()]
    try {
      const status = await this.transport.status(asked.length === 0 ? undefined : asked)
      if (this.stopped) return
      // Keep the drafts in step with authoritative paths, but never overwrite
      // text the user is typing: only a changed stored root moves the input.
      let drafts = this.snapshot.drafts
      const kicad = this.syncDraft('kicad', status.kicad.installPath)
      if (kicad !== undefined) drafts = { ...drafts, kicad }
      const solidcraft = this.syncDraft('solidcraft', status.solidcraft.installPath)
      if (solidcraft !== undefined) drafts = { ...drafts, solidcraft }
      const jobs = collectJobs(status, this.snapshot.jobs)
      // A stored root the Host itself resolved is valid by definition; adopt its
      // verdict so a configured tool needs no round trip to light up the button.
      const checks = { ...this.snapshot.checks }
      if ((kicad ?? solidcraft) !== undefined) {
        if (kicad !== undefined) checks.kicad = { state: 'valid', installPath: kicad }
        if (solidcraft !== undefined) checks.solidcraft = { state: 'valid', installPath: solidcraft }
      }
      this.set({ status, loading: false, error: undefined, drafts, jobs, checks })
      // Adopt the handoff the status carried, so the idle beat does not treat a
      // request this poll already answered as news and poll again.
      this.requestSignature = `${status.setupRequest.state}:${(status.setupRequest.components ?? []).join(',')}:${status.setupRequest.requestedAt ?? ''}`
      for (const job of Object.values(jobs)) {
        if (job !== undefined) this.noteJob(job)
      }
      // Stop asking about runs that are over — but only when we actually know
      // that. A poll that arrives before the Host reports a just-started job (or
      // answers nothing about it) must not silently drop the bar it is drawing.
      for (const [tool, id] of this.watched) {
        const seen = jobs[tool]
        if (seen !== undefined && seen.id === id && jobRunning(seen)) continue
        if (seen !== undefined && seen.id !== id && jobRunning(seen)) {
          this.watched.set(tool, seen.id)
          continue
        }
        this.watched.delete(tool)
      }
      this.scheduleIfBusy()
      // A cancel request stops describing anything once its job is over: the bar
      // is gone, and the terminal phase is what the surface should read.
      const cancelling = this.snapshot.cancelling.filter(id => Object.values(jobs).some(job => job?.id === id && jobRunning(job)))
      if (cancelling.length !== this.snapshot.cancelling.length) this.set({ cancelling })
    } catch (error) {
      if (this.stopped) return
      this.set({ loading: false, error: messageOf(error) })
    }
  }

  /** Last authoritative root seen per tool; the draft follows it, not the other way round. */
  private roots: Record<ToolchainId, string> = { kicad: '', solidcraft: '' }

  /**
   * Move the input with the authoritative root, unless the user owns the text.
   *
   * The input follows a changed stored root only while it is empty or still shows
   * the previous root. Anything the user typed — or picked in the executable
   * picker — is theirs until they save it, so a poll (or the rescan the picker
   * itself triggers) cannot erase it.
   */
  private syncDraft(tool: ToolchainId, installPath: string | undefined): string | undefined {
    const next = installPath ?? ''
    const previous = this.roots[tool]
    if (next === previous) return undefined
    this.roots[tool] = next
    const draft = this.snapshot.drafts[tool]
    if (draft !== '' && draft !== previous) return undefined
    return next
  }

  /** One card's input text, with the other tool's text untouched. */
  private withDraft(tool: ToolchainId, value: string): Readonly<Record<ToolchainId, string>> {
    return tool === 'kicad'
      ? { ...this.snapshot.drafts, kicad: value }
      : { ...this.snapshot.drafts, solidcraft: value }
  }


  /** Poll again while anything is live; sleep otherwise. */
  private scheduleIfBusy(): void {
    if (this.stopped) return
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = undefined
    const busy = Object.values(this.snapshot.jobs).some(jobRunning)
      || jobRunning(this.snapshot.status?.job)
      || this.snapshot.status?.kicad.discovery.state === 'running'
      || this.snapshot.status?.solidcraft.discovery.state === 'running'
    if (!busy) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.refresh()
    }, this.pollMs)
  }

  /** One notice, deduplicated by text so a poll cannot spam the overlay. */
  toast(tone: ToastTone, text: string): void {
    if (this.snapshot.toasts.some(item => item.text === text)) return
    this.toastSeq += 1
    const id = this.toastSeq
    this.set({ toasts: [...this.snapshot.toasts, { id, tone, text }].slice(-3) })
    this.timers.set(id, setTimeout(() => {
      this.timers.delete(id)
      this.dismiss(id)
    }, TOAST_MS))
  }

  /** Drop one notice (the overlay's own close button). */
  dismiss(id: number): void {
    const timer = this.timers.get(id)
    if (timer !== undefined) {
      clearTimeout(timer)
      this.timers.delete(id)
    }
    if (!this.snapshot.toasts.some(item => item.id === id)) return
    this.set({ toasts: this.snapshot.toasts.filter(item => item.id !== id) })
  }

  /** Fire the transitions §11 allows; nothing else notifies. */
  private noteJob(job: InstallJob): void {
    const previous = this.phases.get(job.tool)
    if (previous === job.phase) return
    this.phases.set(job.tool, job.phase)
    const name = job.tool === 'kicad' ? 'KiCad' : 'SolidCraft'
    if (job.phase === 'verify') this.toast('info', COPY.toolchain.toastDownloaded(name, job.version))
    else if (job.phase === 'extract' || job.phase === 'promote') {
      if (previous !== 'extract' && previous !== 'promote') {
        this.toast('info', COPY.toolchain.toastExtracting(name))
      }
    } else if (job.phase === 'done') {
      this.toast('ok', COPY.toolchain.toastInstalled(name, job.version))
    } else if (job.phase === 'failed') {
      this.toast('error', job.errorCode === 'checksum-mismatch'
        ? COPY.toolchain.toastChecksum(name)
        : COPY.toolchain.toastFailed(name, job.error ?? job.message))
    } else if (job.phase === 'cancelled') {
      this.toast('warn', COPY.toolchain.toastCancelled(name))
    }
  }

  /** Start the manifest-provided download for one tool (§7.4). */
  async install(tool: ToolchainId): Promise<void> {
    const name = tool === 'kicad' ? 'KiCad' : 'SolidCraft'
    try {
      const job = await this.transport.install(tool)
      if (job === undefined) {
        this.toast('warn', COPY.toolchain.downloadUnavailable(name))
        return
      }
      // Watch this tool's job; the other card keeps watching its own, so two
      // simultaneous downloads both keep a live bar.
      this.watched.set(tool, job.id)
      this.phases.delete(tool)
      // Record it locally even when no status is known yet: the bar has to exist
      // between the `install` answer and the first poll that mentions the job.
      const current = this.snapshot.status
      this.set({
        jobs: { ...this.snapshot.jobs, [tool]: job },
        ...(current === undefined ? {} : { status: { ...current, job } }),
      })
      this.toast('info', COPY.toolchain.toastStarted(name, job.version))
      this.scheduleIfBusy()
      void this.refresh([...this.watched.values()])
    } catch (error) {
      this.toast('warn', COPY.toolchain.downloadUnavailableWith(name, messageOf(error)))
    }
  }

  /**
   * Accept the installer's handoff, once the setup page owns it.
   *
   * Called after the page has opened with the requested selection, never before:
   * a request that was never accepted stays on disk and is delivered again, which
   * is also the recovery path when the first launch fails (§3 of the revised
   * design). A failed accept is not worth a modal — the next poll re-offers it.
   * @returns true when the Host consumed a pending request.
   */
  async acceptSetupRequest(): Promise<boolean> {
    try {
      const accepted = await this.transport.acceptSetupRequest()
      if (accepted) await this.refresh()
      return accepted
    } catch (error) {
      this.toast('warn', messageOf(error))
      return false
    }
  }

  /**
   * Ask the Host to stop a running job, and keep watching it until it has.
   *
   * The Host answers whether the request reached a *running* job. When it did, the
   * job is not over — aria2 and 7-Zip may still be finishing — so the job stays
   * watched and its bar stays on screen, relabelled `Cancelling…`. The poll then
   * reports the real terminal phase, which is the only thing that ends the bar.
   *
   * When the answer is `false` the job was already over (or was never this
   * window's): nothing is relabelled, and the next poll tells the truth.
   * @param id - the Host job id.
   */
  async cancel(id: string): Promise<void> {
    this.set({ cancelling: this.snapshot.cancelling.includes(id) ? this.snapshot.cancelling : [...this.snapshot.cancelling, id] })
    let accepted = false
    try {
      accepted = await this.transport.cancel(id)
    } catch (error) {
      this.toast('error', messageOf(error))
    }
    if (!accepted) {
      // Not a running job any more: stop claiming it is being cancelled, and ask
      // once more so the surface learns the phase it actually ended in.
      this.set({ cancelling: this.snapshot.cancelling.filter(item => item !== id) })
      await this.refresh([id])
      return
    }
    // Accepted: the job remains watched. Keep polling even though the user has
    // stopped caring, because the cleanup has not finished caring.
    await this.refresh([...new Set([...this.watched.values(), id])])
  }

  /** Native chooser; a picked path lands in that card's input, not in config. */
  async browse(tool: ToolchainId): Promise<string | undefined> {
    try {
      const outcome = await this.transport.browse(tool)
      if (outcome.kind === 'picked' && outcome.path !== undefined) {
        this.set({ drafts: this.withDraft(tool, outcome.path) })
        return outcome.path
      }
      if (outcome.kind === 'unsupported') {
        this.toast('warn', COPY.toolchain.browseUnsupported(outcome.message ?? ''))
      }
      return undefined
    } catch (error) {
      this.toast('error', messageOf(error))
      return undefined
    }
  }

  /** Open the executable picker for one tool (the card's Browse). */
  openPicker(tool: ToolchainId): void {
    const discovery = this.snapshot.status?.[tool].discovery
    this.set({
      picker: {
        tool,
        candidates: discovery?.candidates ?? [],
        nativePending: false,
        refreshing: false,
      },
    })
    // A fresh profile may still be scanning, and an all-invalid list is worth
    // re-checking: the picker opens at once and fills in as the scan answers.
    if (discovery === undefined || discovery.state !== 'done' || discovery.candidates.length === 0) {
      void this.refreshPicker()
    }
  }

  closePicker(): void {
    if (this.snapshot.picker === undefined) return
    this.set({ picker: undefined })
  }

  /** Highlight one row (the footer path field follows it). */
  choosePick(path: string): void {
    const picker = this.snapshot.picker
    if (picker === undefined) return
    this.set({ picker: { ...picker, chosen: path } })
  }

  /** Re-run discovery from inside the picker, then re-list what it found. */
  async refreshPicker(): Promise<void> {
    const picker = this.snapshot.picker
    if (picker === undefined) return
    this.set({ picker: { ...picker, refreshing: true } })
    try {
      await this.transport.discover(picker.tool)
    } catch (error) {
      this.toast('warn', messageOf(error))
    }
    await this.refresh()
    const current = this.snapshot.picker
    if (current === undefined || current.tool !== picker.tool) return
    this.set({
      picker: {
        ...current,
        candidates: this.snapshot.status?.[picker.tool].discovery.candidates ?? current.candidates,
        refreshing: false,
      },
    })
  }

  /** Take the highlighted row into the card's input and close the picker. */
  confirmPick(): void {
    const picker = this.snapshot.picker
    if (picker === undefined || picker.chosen === undefined) return
    this.setDraft(picker.tool, picker.chosen)
    this.set({ picker: undefined })
  }

  /** The picker's "Open Native OS Picker" link: the real dialog decides. */
  async nativePick(): Promise<void> {
    const picker = this.snapshot.picker
    if (picker === undefined || picker.nativePending) return
    this.set({ picker: { ...picker, nativePending: true } })
    const picked = await this.browse(picker.tool)
    const current = this.snapshot.picker
    if (current === undefined) return
    this.set({ picker: picked === undefined ? { ...current, nativePending: false } : undefined })
  }

  /**
   * Type a path without persisting it, and ask the Host whether it is usable.
   *
   * The verdict is not cosmetic: the wizard's primary button is enabled only
   * when a tool is configured or one input has been verified, so this check is
   * what keeps "greyed out" honest instead of guessing from the text.
   */
  setDraft(tool: ToolchainId, value: string): void {
    this.set({ drafts: this.withDraft(tool, value) })
    this.scheduleCheck(tool, value)
  }

  /** Debounce a validity check for the text that just changed. */
  private scheduleCheck(tool: ToolchainId, value: string): void {
    const pending = this.checkTimers.get(tool)
    if (pending !== undefined) {
      clearTimeout(pending)
      this.checkTimers.delete(tool)
    }
    const text = value.trim()
    if (text === '') {
      this.patchCheck(tool, undefined)
      return
    }
    // Text that still spells the stored root needs no round trip: the Host has
    // already validated it, and a poll may not have landed yet.
    const root = this.roots[tool]
    if (root !== '' && text === root) {
      this.patchCheck(tool, { state: 'valid', installPath: root })
      return
    }
    const known = this.knownVersion(tool, text)
    if (known !== undefined) {
      this.patchCheck(tool, { state: 'valid', version: known })
      return
    }
    this.patchCheck(tool, { state: 'pending' })
    const timer = setTimeout(() => {
      this.checkTimers.delete(tool)
      void this.runCheck(tool, text)
    }, CHECK_MS)
    this.checkTimers.set(tool, timer)
  }

  /** A discovered, already-validated executable: no process needs to run again. */
  private knownVersion(tool: ToolchainId, text: string): string | undefined {
    const candidates = this.snapshot.status?.[tool].discovery.candidates ?? []
    const match = candidates.find(candidate => candidate.valid && candidate.path === text)
    return match?.version ?? (match === undefined ? undefined : '?')
  }

  /** Ask the Host about one path and record the verdict if it is still current. */
  private async runCheck(tool: ToolchainId, text: string): Promise<void> {
    if (this.stopped) return
    const seq = (this.checkSeq.get(tool) ?? 0) + 1
    this.checkSeq.set(tool, seq)
    let outcome: ValidationOutcome
    try {
      outcome = await this.transport.validate(tool, text)
    } catch (error) {
      outcome = { ok: false, error: messageOf(error) }
    }
    if (this.stopped || this.checkSeq.get(tool) !== seq) return
    // The input moved on while the answer was in flight: this verdict is stale.
    if (this.snapshot.drafts[tool].trim() !== text) return
    this.patchCheck(tool, outcome.ok
      ? { state: 'valid', ...(outcome.installPath === undefined ? {} : { installPath: outcome.installPath }), ...(outcome.version === undefined ? {} : { version: outcome.version }) }
      : { state: 'invalid', ...(outcome.error === undefined ? {} : { error: outcome.error }) })
  }

  /** Replace (or drop, with `undefined`) one tool's verdict. */
  private patchCheck(tool: ToolchainId, check: DraftCheck | undefined): void {
    const next = { ...this.snapshot.checks }
    if (check === undefined) delete next[tool]
    else next[tool] = check
    this.set({ checks: next })
  }

  /**
   * Show the success badge for a write the Host accepted, then retract it.
   *
   * The badge replaces the verdict line, so the card stops shouting the full
   * executable path (or "not saved") about a path that is in fact saved.
   */
  private confirm(tool: ToolchainId, version: string | undefined): void {
    this.clearConfirm(tool)
    this.set({
      confirmed: {
        ...this.snapshot.confirmed,
        [tool]: { at: Date.now(), ...(version === undefined ? {} : { version }) },
      },
    })
    const timer = setTimeout(() => {
      this.confirmTimers.delete(tool)
      this.clearConfirm(tool)
    }, CONFIRM_MS)
    this.confirmTimers.set(tool, timer)
  }

  private clearConfirm(tool: ToolchainId): void {
    const timer = this.confirmTimers.get(tool)
    if (timer !== undefined) {
      clearTimeout(timer)
      this.confirmTimers.delete(tool)
    }
    if (this.snapshot.confirmed[tool] === undefined) return
    const next = { ...this.snapshot.confirmed }
    delete next[tool]
    this.set({ confirmed: next })
  }

  /** Validate and persist one path through the Host (§6.3). */
  async save(tool: ToolchainId, path: string, source: ToolSource = 'manual'): Promise<ValidationOutcome> {
    const name = tool === 'kicad' ? 'KiCad' : 'SolidCraft'
    this.set({ saving: tool })
    this.clearConfirm(tool)
    try {
      const outcome = await this.transport.save(tool, path, source)
      if (outcome.ok) {
        // The Host stores the *root* it resolved, which is rarely what the user
        // typed (an executable path, a `bin` directory). Adopting that root here
        // is what ends the "not saved" state: the input then shows what is saved,
        // and the verdict stops being a false alarm.
        const accepted = outcome.installPath ?? path.trim()
        this.roots[tool] = accepted
        const draft = this.snapshot.drafts[tool]
        if (draft.trim() !== accepted) this.set({ drafts: this.withDraft(tool, accepted) })
        this.patchCheck(tool, {
          state: 'valid', installPath: accepted,
          ...(outcome.version === undefined ? {} : { version: outcome.version }),
        })
        this.confirm(tool, outcome.version)
        this.toast('ok', COPY.toolchain.toastSaved(name, outcome.version ?? '?'))
      } else {
        this.patchCheck(tool, { state: 'invalid', ...(outcome.error === undefined ? {} : { error: outcome.error }) })
        this.toast('warn', COPY.toolchain.toastInvalid(name, outcome.error ?? COPY.toolchain.notDetected))
      }
      await this.refresh()
      return outcome
    } catch (error) {
      this.toast('error', messageOf(error))
      return { ok: false, error: messageOf(error) }
    } finally {
      this.set({ saving: undefined })
    }
  }

  /** Check a path without persisting anything (the input's own verdict). */
  async validate(tool: ToolchainId, path: string): Promise<ValidationOutcome> {
    try {
      return await this.transport.validate(tool, path)
    } catch (error) {
      return { ok: false, error: messageOf(error) }
    }
  }

  /** Re-run discovery on demand (the card's "check again"). */
  async discover(tool?: ToolchainId): Promise<void> {
    try {
      await this.transport.discover(tool)
    } catch (error) {
      this.toast('warn', messageOf(error))
    }
    await this.refresh()
  }

  /** Adopt a discovered candidate into that card's input (§4.3). */
  adopt(tool: ToolchainId, path: string): void {
    this.setDraft(tool, path)
  }
}

/**
 * The toolchain setup model: what a setup surface may conclude, without a shape.
 *
 * Two presentations drive this page — the first-run wizard inside the workspace
 * and the dedicated installer window (`docs/tasks/dedicated-window.md`) — and
 * neither may derive "installed", "running" or "done" for itself. Everything
 * here is a projection of the Host status and the controller's jobs, so both
 * surfaces always say the same thing about the same machine.
 *
 * Deliberately not a framework: five pure functions and two types. The
 * controller (`../toolchain.ts`) still owns polling, jobs, drafts and toasts; a
 * new provisioning path was never needed for a second window.
 *
 * @module @huaqiu/dsh-hardware-ui/client/toolchain/setup
 */
import {
  jobCancelling, jobPercent, jobRunning,
  type InstallJob, type InstallPhase, type ToolStatus, type ToolchainId, type ToolchainSnapshot,
} from '../toolchain.js'

/** Both tools, in prototype order. */
export const TOOLCHAIN_IDS: readonly ToolchainId[] = ['kicad', 'solidcraft']

/** What one row of the setup page is doing, per tool. */
export type ToolSetupState =
  /** The Host validated an installation: nothing to download. */
  | 'installed'
  /** A job of this tool's own is in flight (download or extraction). */
  | 'running'
  /** An attempt failed, or a configured root stopped validating. */
  | 'failed'
  /**
   * The user stopped the run.
   *
   * Its own state, not `failed` and not `installed`: nothing is wrong with the
   * machine, and nothing was installed — the page offers a retry and says what
   * happened. Reporting it as a failure would send the user to a support path
   * for something they chose.
   */
  | 'cancelled'
  /** Nothing installed, nothing attempted — queued at best. */
  | 'waiting'

/** One row, ready to paint. */
export interface ToolSetupRow {
  readonly id: ToolchainId
  readonly state: ToolSetupState
  readonly version?: string
  /** Failure text from the Host or the job; never a path. */
  readonly error?: string
  /** 0-100 while a job runs, absent otherwise. */
  readonly percent?: number
  /**
   * The running job's stage, so the row can name it (§9): `verify` and `promote`
   * have no percentage, and must not be described as extracting because of it.
   */
  readonly phase?: InstallPhase
  /** The job's own line ("下载中", "解压中…"), or the failure's. */
  readonly detail?: string
  /**
   * The running job's id, so a surface can cancel it without re-reading the
   * controller's snapshot (which would make the row depend on someone else's
   * subscription to repaint).
   */
  readonly jobId?: string
  /** The user asked to stop it and the Host has not finished yet. */
  readonly cancelling?: boolean
}

/**
 * State of one tool, from the two facts that can disagree.
 *
 * A running job outranks the Host's `configured` claim: while an extraction runs
 * the tool is neither usable nor broken. A failure outranks "not configured",
 * because it is the more specific truth the user needs.
 * @param tool - the Host's row for this tool, if the first status arrived.
 * @param job - this tool's own job, from the controller.
 * @returns the row state; `waiting` when the Host has said nothing yet.
 */
export function toolSetupState(tool: ToolStatus | undefined, job: InstallJob | undefined): ToolSetupState {
  if (job !== undefined && job.tool === tool?.tool && jobRunning(job)) return 'running'
  if (job !== undefined && job.tool === tool?.tool && job.phase === 'failed') return 'failed'
  // A cancellation outranks the Host's row for this attempt: the tool may well be
  // configured (a replacement was interrupted) or plainly absent, and either way
  // what just happened is that the user stopped it.
  if (job !== undefined && job.tool === tool?.tool && job.phase === 'cancelled') return 'cancelled'
  if (tool === undefined) return 'waiting'
  if (tool.state === 'configured') return 'installed'
  if (tool.state === 'invalid') return 'failed'
  return 'waiting'
}

/**
 * The rows a setup surface paints, in order.
 * @param snapshot - controller snapshot; only `status` and `jobs` are read.
 * @returns one row per tool; empty before the first status arrives.
 */
export function setupRows(snapshot: ToolchainSnapshot): readonly ToolSetupRow[] {
  const status = snapshot.status
  if (status === undefined) return []
  return TOOLCHAIN_IDS.map(id => {
    const tool = status[id]
    const job = snapshot.jobs[id]
    const state = toolSetupState(tool, job)
    const mine = job !== undefined && job.tool === id ? job : undefined
    const cancelling = jobCancelling(snapshot, mine)
    const percent = state === 'running' && job !== undefined ? jobPercent(job) : undefined
    const failure = state === 'failed' ? mine?.error ?? tool.error : undefined
    // The row's own line is what the job says it is doing. A pending cancel is
    // drawn from `cancelling` instead, so the copy stays in the view.
    const message = state === 'running' && job !== undefined && job.message !== '' ? job.message : undefined
    return {
      id,
      state,
      ...(state === 'running' && job !== undefined ? { jobId: job.id, phase: job.phase } : {}),
      ...(cancelling ? { cancelling } : {}),
      ...(state === 'installed' && tool.version !== undefined ? { version: tool.version } : {}),
      ...(failure === undefined ? {} : { error: failure }),
      ...(message === undefined ? {} : { detail: message }),
      ...(percent === undefined ? {} : { percent: Math.max(0, Math.min(100, Math.round(percent))) }),
    }
  })
}

/**
 * How a whole setup page resolves.
 *
 * `partial` is a terminal state, not a failure: one tool installed and the other
 * failed is a legitimate end (`dedicated-window.md` §5), and the surface must
 * offer a retry rather than blocking on the missing one.
 */
export type SetupOutcome =
  /** No status yet: paint the shell, conclude nothing. */
  | 'waiting'
  /** Nothing installed, nothing running, nothing attempted. */
  | 'idle'
  /** At least one job is in flight. */
  | 'running'
  /** Every tool the page covers is installed. */
  | 'complete'
  /** Something is installed and something is not, and nothing is running. */
  | 'partial'
  /** Nothing installed and at least one attempt failed. */
  | 'failed'

/**
 * Reduce the rows to one outcome.
 * @param rows - rows from {@link setupRows}.
 * @returns the page outcome.
 */
export function setupOutcome(rows: readonly ToolSetupRow[]): SetupOutcome {
  if (rows.length === 0) return 'waiting'
  if (rows.some(row => row.state === 'running')) return 'running'
  const installed = rows.filter(row => row.state === 'installed').length
  if (installed === rows.length) return 'complete'
  if (installed > 0) return 'partial'
  if (rows.some(row => row.state === 'failed')) return 'failed'
  // A cancel is not a failure and it is not an installation: with nothing
  // installed and nothing running, the page is simply idle and the user stopped
  // it themselves, so the retry is offered rather than a diagnosis.
  return 'idle'
}

/**
 * Tools a "retry" may start: everything not already installed.
 *
 * Never filters on a previous failure, because a `waiting` row the user wants to
 * retry by hand is the same action.
 * @param rows - rows from {@link setupRows}.
 * @returns the ids worth installing now.
 */
export function installableTools(rows: readonly ToolSetupRow[]): readonly ToolchainId[] {
  return rows.filter(row => row.state !== 'installed' && row.state !== 'running').map(row => row.id)
}

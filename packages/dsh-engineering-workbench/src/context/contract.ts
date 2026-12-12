/**
 * The project context the workbench resolves for one Session.
 *
 * Shared by both halves: the Host answers it, the panel renders it. Nothing
 * here imports a Node API, so the module is safe in either bundle.
 *
 * The four concepts the lifecycle keeps apart are all visible in this shape:
 * the *persisted* selection is `rememberedPath` (the stored path, kept even
 * when it no longer resolves), the *resolved* selection is `projectPath` (the
 * canonical path a discovered project actually has), the *discovered* set is
 * `projects`, and the *active* project is the entry of `projects` whose path
 * matches `projectPath`. `status` says whether an active project exists at all.
 *
 * @module
 */

import type { HardwareProjectInfo } from '../../../dsh-hardware-ui/src/client/model'

/** Where the resolved project came from, in the §3 precedence order. */
export type ProjectContextSource = 'session' | 'workspace' | 'single-project' | 'none'

/**
 * Whether the resolved project can be used.
 *
 * `ready` is the only status that carries a project. `missing` and `moved` keep
 * the remembered path so the panel can say what it was looking for, and neither
 * ever substitutes another project. `ambiguous` means several projects were
 * discovered and the user has not chosen one; `none` means the workspace holds
 * no KiCad project; `unavailable` means discovery itself could not run.
 */
export type ProjectContextStatus = 'ready' | 'missing' | 'moved' | 'ambiguous' | 'unavailable' | 'none'

/**
 * A stable explanation for a non-ready status.
 *
 * The panel picks its sentence from this code, so the reason survives a locale
 * change; `message` is reserved for host failures whose text is already prose.
 */
export type ProjectContextReason =
  | 'projectNotFound'
  | 'projectMoved'
  | 'selectionRequired'
  | 'noProjects'
  | 'discoveryFailed'
  | 'workspaceUnavailable'
  | 'notPersisted'

/** One workspace's last-active project, as the Host stored it. */
export interface WorkspaceProjectRecord {
  readonly workspaceId: string
  readonly lastActiveProjectPath: string
  readonly lastActiveProjectPathRelativeToWorkspace?: string
  readonly updatedAt: number
}

/** What the Host answers for one Session. */
export interface ProjectContextView {
  readonly sessionId: string
  /** Discovery root: the Session's own workspace directory. */
  readonly cwd: string
  /**
   * The DSH workspace identity, when the Session belongs to one.
   *
   * Absent means no workspace preference was read or written (§3.4); it is
   * never guessed from the directory name.
   */
  readonly workspaceId?: string

  readonly source: ProjectContextSource
  readonly status: ProjectContextStatus
  readonly reason?: ProjectContextReason
  /** Host prose for a failure the panel cannot name by code alone. */
  readonly message?: string

  /** Every project the discovery found in this workspace, in stable order. */
  readonly projects: readonly HardwareProjectInfo[]

  /**
   * The resolved project itself; only when `status === 'ready'`.
   *
   * Not necessarily a member of `projects`: a project the user located outside
   * the workspace is confirmed by discovery directly, so the panel can render it
   * without adding it to the workspace's list.
   */
  readonly project?: HardwareProjectInfo

  /** Canonical path of the active project; only when `status === 'ready'`. */
  readonly projectPath?: string
  /** Recovery aid for a workspace root that moved. */
  readonly projectPathRelativeToCwd?: string
  /** The stored path, kept for `missing`/`moved` so the panel can name it. */
  readonly rememberedPath?: string
  /** Whether the binding was recovered from the relative path on this read. */
  readonly recovered?: true

  /**
   * Failures that did not stop the resolution.
   *
   * The one that matters is a workspace preference write that failed after the
   * Session event succeeded (§4.1): the Session binding stays authoritative and
   * this list says the workspace default did not move.
   */
  readonly warnings?: readonly string[]
}

/** The body of an explicit selection or a locate request. */
export interface SelectProjectRequest {
  readonly sessionId: string
  readonly projectPath: string
  /** Discovery root the panel already used; the Host prefers the Session header. */
  readonly cwd?: string
}

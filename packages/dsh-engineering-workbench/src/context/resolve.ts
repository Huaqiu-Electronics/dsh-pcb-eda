/**
 * The one project-context resolver.
 *
 * Initial loading, restoration, workspace switching and explicit selection all
 * call this module, so the precedence rules exist in exactly one place (§4):
 *
 *  1. the Session's own binding — always authoritative when it resolves;
 *  2. the workspace's last-active project — only for a Session without a binding;
 *  3. the single discovered project — only when discovery found exactly one;
 *  4. otherwise ask the user.
 *
 * Two behaviours are deliberate and easy to "improve" by mistake:
 *
 *  - A stored project that no longer resolves is **never** replaced by another
 *    project, not even one with the same basename (§5.3, §12). `missing` and
 *    `moved` keep the remembered path so the panel can name what it lost.
 *  - A Session binding is never invalidated by a stale workspace preference
 *    (§9.3). The preference is read only when the Session has no binding.
 *
 * Everything the module touches outside itself is injected, so the rules are
 * testable without a filesystem, a Session log, or a storage backend.
 *
 * @module
 */

import type {
  ProjectContextReason, ProjectContextSource, ProjectContextStatus, ProjectContextView, WorkspaceProjectRecord,
} from './contract'
import type { ProjectBinding, ProjectSelectedPayload } from './events'
import { basenameOf, relativeTo, resolveInside, samePath } from './paths'
import type { PreferenceWrite } from './preference'

/** The fields of one discovered project this module reads. */
export interface DiscoveredProject {
  readonly path: string
  readonly name: string
}

/** The discovery projection the resolver consumes (a subset of the Host service). */
export interface DiscoveryLike {
  readonly cwd: string
  readonly projects: readonly DiscoveredProject[]
  readonly issue?: { readonly code: string; readonly message: string }
}

/** Everything the resolver needs from its Host. */
export interface ProjectContextDeps {
  /** Current epoch milliseconds; injected so tests can pin `selectedAt`. */
  now(): number
  /** DSH workspace identity for a directory, or `undefined` when unowned. */
  workspaceIdOf(cwd: string): Promise<string | undefined>
  /**
   * Run the existing discovery.
   *
   * @param cwd - workspace root to walk.
   * @param scope - cache scope; the Session for user-visible discovery, a
   *   dedicated key for a validation that must not disturb that list.
   * @param explicitProject - one project to confirm instead of walking.
   */
  discover(cwd: string, scope: string, explicitProject?: string): Promise<DiscoveryLike>
  /** Fold the Session's latest valid binding. */
  readBinding(sessionId: string): Promise<ProjectBinding | undefined>
  /** Append one selection; throws when the Session cannot record it. */
  appendBinding(sessionId: string, payload: ProjectSelectedPayload): Promise<void>
  readPreference(workspaceId: string | undefined): Promise<WorkspaceProjectRecord | undefined>
  writePreference(record: WorkspaceProjectRecord): Promise<PreferenceWrite>
  log(message: string): void
}

/** One resolution request. */
export interface ResolveRequest {
  readonly sessionId: string
  /** Workspace root the Session belongs to (from its header, never the panel's guess). */
  readonly cwd: string
  /** A project to confirm instead of taking the remembered one (explicit selection). */
  readonly explicitProject?: string
}

/** A structured refusal the HTTP layer can turn into a status and a code. */
export class ProjectContextError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'ProjectContextError'
  }
}

/** The cache scope a validation discovery uses, so it never rewrites the panel's list. */
export function validationScope(sessionId: string): string {
  return `engineering-project-validation:${sessionId}`
}

/**
 * Resolve the context of one Session.
 *
 * @param deps - Host capabilities.
 * @param request - the Session, its workspace root, and an optional explicit path.
 * @throws ProjectContextError when an explicit path is not a recognized project.
 */
export async function resolveProjectContext(
  deps: ProjectContextDeps,
  request: ResolveRequest,
): Promise<ProjectContextView> {
  const cwd = request.cwd.trim()
  if (cwd === '') {
    return {
      sessionId: request.sessionId,
      cwd,
      source: 'none',
      status: 'unavailable',
      reason: 'workspaceUnavailable',
      projects: [],
    }
  }

  let workspaceId: string | undefined
  try {
    workspaceId = await deps.workspaceIdOf(cwd)
  } catch (error) {
    // A registry that cannot answer (or a directory that vanished) means no
    // preference, never a guessed id (§3.4).
    deps.log(`workspace identity for ${cwd} is unavailable: ${messageOf(error)}`)
  }

  let discovery: DiscoveryLike
  try {
    discovery = await deps.discover(cwd, request.sessionId)
  } catch (error) {
    return {
      sessionId: request.sessionId,
      cwd,
      ...(workspaceId === undefined ? {} : { workspaceId }),
      source: 'none',
      status: 'unavailable',
      reason: 'discoveryFailed',
      message: messageOf(error),
      projects: [],
    }
  }

  const root = discovery.cwd === '' ? cwd : discovery.cwd
  const projects = discovery.projects
  const base = { sessionId: request.sessionId, cwd: root, ...(workspaceId === undefined ? {} : { workspaceId }) }

  // Explicit selection short-circuits the precedence: the user named the project.
  if (request.explicitProject !== undefined) {
    const wanted = request.explicitProject.trim()
    const known = projects.find(project => samePath(project.path, wanted))
    const confirmed = known ?? await confirmOutside(deps, request.sessionId, root, wanted)
    if (confirmed === undefined) {
      throw new ProjectContextError(`${wanted} is not a KiCad project this workspace can open`, 'unknown-project', 404)
    }
    return adopt(deps, base, projects, confirmed, 'session', { strict: true })
  }

  const binding = await deps.readBinding(request.sessionId)
  if (binding !== undefined) {
    const remembered = binding.projectPath
    const match = projects.find(project => samePath(project.path, remembered))
    if (match !== undefined) return ready(base, projects, match, 'session')

    // §5.2: the recorded relative path is resolved against the *current* root.
    if (binding.projectPathRelativeToCwd !== undefined) {
      const resolved = resolveInside(root, binding.projectPathRelativeToCwd)
      const recovered = resolved === undefined ? undefined : projects.find(project => samePath(project.path, resolved))
      if (recovered !== undefined) {
        return adopt(deps, base, projects, recovered, 'session', { strict: false, recovered: true })
      }
    }

    // A project the user located outside this workspace stays valid: confirm it
    // directly, on a scope that leaves the panel's own list untouched.
    const outside = await confirmOutside(deps, request.sessionId, root, remembered)
    if (outside !== undefined) return adopt(deps, base, projects, outside, 'session', { strict: false })

    const lookalike = projects.filter(project => basenameOf(project.path).toLowerCase() === basenameOf(remembered).toLowerCase())
    const status: ProjectContextStatus = lookalike.length > 0 ? 'moved' : 'missing'
    const reason: ProjectContextReason = lookalike.length > 0 ? 'projectMoved' : 'projectNotFound'
    // Read before the "no projects" branch on purpose: a workspace whose project
    // was deleted *and* which now holds nothing else still has a binding to
    // report, and §5.3 forbids dropping it in favour of "nothing found".
    return { ...base, source: 'session', status, reason, rememberedPath: remembered, projects }
  }

  // No Session binding: the workspace default is only a default (§3.2).
  const preference = workspaceId === undefined ? undefined : await deps.readPreference(workspaceId)
  if (preference !== undefined) {
    const remembered = preference.lastActiveProjectPath
    const match = projects.find(project => samePath(project.path, remembered))
    if (match !== undefined) return adopt(deps, base, projects, match, 'workspace', { strict: false })

    const resolved = preference.lastActiveProjectPathRelativeToWorkspace === undefined
      ? undefined
      : resolveInside(root, preference.lastActiveProjectPathRelativeToWorkspace)
    const recovered = resolved === undefined ? undefined : projects.find(project => samePath(project.path, resolved))
    if (recovered !== undefined) {
      return adopt(deps, base, projects, recovered, 'workspace', { strict: false, recovered: true })
    }

    const outside = await confirmOutside(deps, request.sessionId, root, remembered)
    if (outside !== undefined) return adopt(deps, base, projects, outside, 'workspace', { strict: false })

    // The default no longer resolves. It is a *default*, so it may not block a
    // workspace that now has exactly one project — but it is also never
    // silently replaced by a different one (§12).
    if (projects.length === 1) return adopt(deps, base, projects, projects[0] as DiscoveredProject, 'single-project', { strict: false })
    const lookalike = projects.some(project => basenameOf(project.path).toLowerCase() === basenameOf(remembered).toLowerCase())
    return {
      ...base,
      source: 'workspace',
      status: lookalike ? 'moved' : 'missing',
      reason: lookalike ? 'projectMoved' : 'projectNotFound',
      rememberedPath: remembered,
      projects,
    }
  }

  if (projects.length === 0) return { ...base, source: 'none', status: 'none', reason: 'noProjects', projects }
  if (projects.length === 1) return adopt(deps, base, projects, projects[0] as DiscoveredProject, 'single-project', { strict: false })

  return { ...base, source: 'none', status: 'ambiguous', reason: 'selectionRequired', projects }
}

/** A ready view over the discovery list. */
function ready(
  base: Omit<ProjectContextView, 'projects' | 'source' | 'status'>,
  projects: readonly DiscoveredProject[],
  project: DiscoveredProject,
  source: ProjectContextSource,
  extras: { readonly recovered?: true } = {},
): ProjectContextView {
  const relative = relativeTo(base.cwd, project.path)
  return {
    ...base,
    source,
    status: 'ready',
    projects: projects as unknown as ProjectContextView['projects'],
    project: project as unknown as ProjectContextView['project'],
    projectPath: project.path,
    ...(relative === undefined ? {} : { projectPathRelativeToCwd: relative }),
    ...(extras.recovered === true ? { recovered: true as const } : {}),
  }
}

/**
 * Adopt one project and record the choice.
 *
 * `strict` is the difference between a user's click and the resolver's own
 * pick: a click must fail when it cannot be recorded (the panel must not show
 * a selection as durable that is not), while an automatic pick still resolves —
 * with a warning — because refusing to show a valid project would be worse than
 * losing the memory of it (§3.2).
 */
async function adopt(
  deps: ProjectContextDeps,
  base: Omit<ProjectContextView, 'projects' | 'source' | 'status'>,
  projects: readonly DiscoveredProject[],
  project: DiscoveredProject,
  source: ProjectContextSource,
  options: { readonly strict: boolean; readonly recovered?: boolean },
): Promise<ProjectContextView> {
  const view = ready(base, projects, project, source, options.recovered === true ? { recovered: true } : {})
  const warnings: string[] = []
  const relative = relativeTo(base.cwd, project.path)
  const payload: ProjectSelectedPayload = {
    projectPath: project.path,
    ...(relative === undefined ? {} : { projectPathRelativeToCwd: relative }),
    selectedAt: deps.now(),
  }

  try {
    await deps.appendBinding(base.sessionId, payload)
  } catch (error) {
    const message = messageOf(error)
    if (options.strict) throw new ProjectContextError(`the project selection could not be recorded: ${message}`, 'not-persisted', 503)
    warnings.push(`the project selection could not be recorded: ${message}`)
  }

  if (base.workspaceId !== undefined) {
    const written = await deps.writePreference({
      workspaceId: base.workspaceId,
      lastActiveProjectPath: project.path,
      ...(relative === undefined ? {} : { lastActiveProjectPathRelativeToWorkspace: relative }),
      updatedAt: deps.now(),
    })
    if (written !== 'persisted') {
      warnings.push('the workspace project default was not updated')
    }
  }

  return warnings.length === 0 ? view : { ...view, warnings }
}

/**
 * Confirm a project that is not in the workspace's discovered list.
 *
 * Discovery accepts an absolute project path outside its root, so this is the
 * same contract, run on a scope of its own: validating a remembered path must
 * not replace the list the panel is showing.
 * @returns the discovered project, when the path still is a recognized project.
 */
async function confirmOutside(
  deps: ProjectContextDeps,
  sessionId: string,
  cwd: string,
  path: string,
): Promise<DiscoveredProject | undefined> {
  const normalized = path.trim()
  if (normalized === '') return undefined
  // Inside the workspace the walk already answered; a second call would only
  // repeat it and could mask a deletion the list already reflects.
  if (relativeTo(cwd, normalized) !== undefined) return undefined
  try {
    const confirmed = await deps.discover(cwd, validationScope(sessionId), normalized)
    return confirmed.projects.find(project => samePath(project.path, normalized))
  } catch {
    return undefined
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

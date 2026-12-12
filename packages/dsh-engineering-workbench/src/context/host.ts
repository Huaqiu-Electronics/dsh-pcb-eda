/**
 * Host half of the project context: routes, service lookups, and the one place
 * a selection is written.
 *
 * The Host owns what the panel must not: which DSH workspace a Session belongs
 * to, whether a stored path is still a recognized project, the Session log
 * append, and the workspace preference record. The panel sends a Session id and
 * a clicked path; it never sends a workspace id and never writes state.
 *
 * Workspace identity comes from `ctx.workspaceRegistry` — resolved by the
 * Session's own directory, never by a name or a raw path — and the discovery
 * root comes from the Session's header, not from the query string (§2.1, §8.3).
 *
 * @module
 */

import { foldProjectBinding, sessionLogPort, type ProjectBinding, type ProjectSelectedPayload } from './events'
import { normalizePath, samePath } from './paths'
import { WorkspacePreferenceStore, type PreferenceWrite, type StorageFacility } from './preference'
import {
  ProjectContextError, resolveProjectContext, validationScope,
  type DiscoveryLike, type ProjectContextDeps,
} from './resolve'
import type { ProjectContextView, WorkspaceProjectRecord } from './contract'

/** The read route: one Session's resolved context. */
export const PROJECT_CONTEXT_ROUTE = '/api/v1/engineering-workbench/project-context'

/** Explicit selection of a discovered project. */
export const PROJECT_CONTEXT_SELECT_ROUTE = `${PROJECT_CONTEXT_ROUTE}/select`

/** Re-point the binding at a project the user locates on disk. */
export const PROJECT_CONTEXT_LOCATE_ROUTE = `${PROJECT_CONTEXT_ROUTE}/locate`

/** The subset of a DSH Session this module reads. */
interface SessionLike {
  readonly header?: { readonly cwd?: string }
  append?: (type: string, data: unknown) => unknown
  snapshotEvents?: () => readonly { type: string; seq: number; data?: unknown }[]
}

/** A structurally typed Cordis host context. */
interface HostContext {
  get?: (name: string) => unknown
  logger?: { warn?: (message: string) => void; info?: (message: string) => void }
}

/** The discovery service, as `hardware-artifacts` publishes it. */
interface DiscoveryService {
  discover(cwd: string, explicitProject?: string, sessionId?: string): DiscoveryLike
}

/** The workspace registry, as DSH publishes it. */
interface WorkspaceRegistry {
  resolveByPath?(path: string): Promise<{ id?: string } | undefined>
  list?(): readonly { id?: string; path: string }[]
}

/** A directory picker capability, when the Host has a native one. */
interface DirectoryPicker {
  capability?(): { kind?: string; pick?: (signal: AbortSignal) => Promise<string | null> }
}

const service = <T>(ctx: HostContext, name: string): T | undefined => {
  const get = ctx.get
  return typeof get === 'function' ? get.call(ctx, name) as T | undefined : undefined
}

const log = (ctx: HostContext, message: string): void => {
  const warn = ctx.logger?.warn
  if (typeof warn === 'function') warn.call(ctx.logger, `engineering-workbench: ${message}`)
}

/**
 * The workspace root of one Session, from its own header.
 *
 * A missing header cwd is not an error: the Session belongs to no workspace,
 * which is §3.4's case — the panel still works, the preference does not.
 */
export async function sessionRoot(ctx: HostContext, sessionId: string): Promise<string | undefined> {
  const live = service<{ get?: (id: string) => SessionLike | undefined }>(ctx, 'sessions')?.get?.(sessionId)?.header?.cwd
  if (live !== undefined && live !== '') return live
  try {
    const stored = await service<{ stat?: (id: string) => Promise<{ header?: { cwd?: string } } | undefined> }>(ctx, 'sessionPersistence')
      ?.stat?.(sessionId)
    const cwd = stored?.header?.cwd
    if (cwd !== undefined && cwd !== '') return cwd
  } catch {
    // A session the persistence layer cannot answer for is not an error here.
  }
  return undefined
}

/**
 * Resolve the DSH workspace owning one directory.
 *
 * `resolveByPath` is the registry's own canon and rejects a directory that no
 * longer exists; the `list()` fallback keeps a workspace whose folder was
 * deleted (§5.3) associable, by comparing canonical paths rather than by
 * guessing from a name.
 */
export async function workspaceIdOf(ctx: HostContext, cwd: string): Promise<string | undefined> {
  const registry = service<WorkspaceRegistry>(ctx, 'workspaceRegistry')
  if (registry === undefined) return undefined
  try {
    const workspace = await registry.resolveByPath?.(cwd)
    if (workspace?.id !== undefined) return workspace.id
  } catch (error) {
    log(ctx, `workspace lookup for ${cwd} failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  const canonical = normalizePath(cwd)
  return registry.list?.().find(entry => samePath(entry.path, canonical))?.id
}

/**
 * The dependencies of one Host context.
 *
 * Built once per context: the preference store owns an open storage domain, and
 * a second `open` of the same domain name rejects with `already-open`. Callers
 * therefore share one resolver wiring for the plugin's lifetime.
 */
export function contextDeps(ctx: HostContext): ProjectContextDeps {
  const existing = depsFor.get(ctx)
  if (existing !== undefined) return existing
  const port = sessionLogPort(ctx as { get?: (name: string) => unknown })
  const preferences = new WorkspacePreferenceStore(
    () => service<StorageFacility>(ctx, 'storageDomain'),
    message => log(ctx, message),
  )
  // Open ahead of the first read: a restore should not answer "no default"
  // merely because the domain was still loading.
  void preferences.ready()
  preferenceStoreFor.set(ctx, preferences)

  const deps: ProjectContextDeps = {
    now: () => Date.now(),
    workspaceIdOf: cwd => workspaceIdOf(ctx, cwd),
    async discover(cwd, scope, explicitProject) {
      const discovery = service<DiscoveryService>(ctx, 'hardwareArtifacts')
      if (typeof discovery?.discover !== 'function') {
        throw Object.assign(new Error('project discovery is unavailable in this Host'), { code: 'discovery-unavailable' })
      }
      return discovery.discover(cwd, explicitProject, scope)
    },
    async readBinding(sessionId) {
      const events = await port.events(sessionId)
      return events === undefined ? undefined : foldProjectBinding(events, message => log(ctx, message))
    },
    async appendBinding(sessionId, payload) {
      port.append(sessionId, payload)
    },
    // Awaiting `ready()` is what makes the very first read after a boot see the
    // stored default: the domain loads its records on open, and reading a
    // half-open domain would silently answer "no default".
    async readPreference(workspaceId) {
      await preferences.ready()
      return preferences.get(workspaceId)
    },
    writePreference: record => preferences.set(record),
    log: message => log(ctx, message),
  }
  depsFor.set(ctx, deps)
  return deps
}

/** One resolver wiring per Host context. */
const depsFor = new WeakMap<object, ProjectContextDeps>()

/** One store per Host context, so `close()` on unmount reaches the same one. */
const preferenceStoreFor = new WeakMap<object, WorkspacePreferenceStore>()

/** Release the storage domain this context opened, if any. */
export async function closeContext(ctx: object): Promise<void> {
  const store = preferenceStoreFor.get(ctx)
  preferenceStoreFor.delete(ctx)
  depsFor.delete(ctx)
  await store?.close()
}

/** Read one Session's resolved context. */
export async function readProjectContext(
  ctx: HostContext,
  options: { readonly sessionId: string; readonly cwdHint?: string | null },
): Promise<ProjectContextView> {
  const sessionId = requireSession(options.sessionId)
  const cwd = await sessionRoot(ctx, sessionId) ?? clean(options.cwdHint)
  if (cwd === '') {
    return { sessionId, cwd: '', source: 'none', status: 'unavailable', reason: 'workspaceUnavailable', projects: [] }
  }
  return resolveProjectContext(contextDeps(ctx), { sessionId, cwd })
}

/**
 * Select one project explicitly.
 *
 * The Session event is written first and must succeed; the workspace default is
 * written second and a failure there is reported beside a still-valid Session
 * binding (§4.1).
 */
export async function selectProjectContext(
  ctx: HostContext,
  options: { readonly sessionId: string; readonly projectPath?: string | null; readonly cwdHint?: string | null },
): Promise<ProjectContextView> {
  const sessionId = requireSession(options.sessionId)
  const projectPath = clean(options.projectPath)
  if (projectPath === '') {
    throw new ProjectContextError('a project path is required', 'invalid-request', 400)
  }
  const cwd = await sessionRoot(ctx, sessionId) ?? clean(options.cwdHint)
  if (cwd === '') throw new ProjectContextError('this Session has no workspace directory', 'no-workspace', 409)
  return resolveProjectContext(contextDeps(ctx), { sessionId, cwd, explicitProject: projectPath })
}

/**
 * Locate a project on disk and bind the Session to it.
 *
 * The chooser is the Host's own (§7 "Locate project"); a Host without one gets
 * a refusal rather than a silent re-scan, because re-scanning cannot find a
 * project that left the workspace.
 */
export async function locateProjectContext(
  ctx: HostContext,
  options: { readonly sessionId: string; readonly cwdHint?: string | null },
): Promise<ProjectContextView> {
  const sessionId = requireSession(options.sessionId)
  const cwd = await sessionRoot(ctx, sessionId) ?? clean(options.cwdHint)
  if (cwd === '') throw new ProjectContextError('this Session has no workspace directory', 'no-workspace', 409)

  const picker = service<DirectoryPicker>(ctx, 'directoryPicker')?.capability?.()
  if (picker?.kind !== 'native' || picker.pick === undefined) {
    throw new ProjectContextError('this Host has no directory chooser; restore the project folder and refresh', 'no-picker', 503)
  }
  const abort = new AbortController()
  const timer = setTimeout(() => { abort.abort() }, 10 * 60_000)
  timer.unref?.()
  let picked: string | null
  try {
    picked = await picker.pick(abort.signal)
  } finally {
    clearTimeout(timer)
  }
  if (picked === null || picked.trim() === '') {
    throw new ProjectContextError('the project location was not chosen', 'cancelled', 409)
  }

  const deps = contextDeps(ctx)
  let projectPath = picked.trim()
  if (!/\.kicad_pro$/iu.test(projectPath)) {
    // A folder: it must hold exactly one project, or the user must pick the
    // file itself. Guessing among several would be the substitution §5.3 bans.
    const scan = await deps.discover(projectPath, validationScope(`${sessionId}:locate`))
    if (scan.projects.length !== 1) {
      throw new ProjectContextError('that folder does not hold exactly one KiCad project', 'ambiguous-location', 409)
    }
    projectPath = (scan.projects[0] as { path: string }).path
  }
  return resolveProjectContext(deps, { sessionId, cwd, explicitProject: projectPath })
}

function clean(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim() : ''
}

function requireSession(value: string | null | undefined): string {
  const sessionId = clean(value)
  if (sessionId === '') throw new ProjectContextError('a session id is required', 'invalid-request', 400)
  return sessionId
}

export type { ProjectBinding, ProjectSelectedPayload, PreferenceWrite, WorkspaceProjectRecord }

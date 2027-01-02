/** Browser-only transport adapter for RC.2's session-authorized workspace files. */
import type {
  WorkspaceByteReadOptions, WorkspaceLocation,
} from '@deepseek-ai/dsh-api-workspace-files/types'
import type {} from '@deepseek-ai/dsh-api-workspace-files/remote'
import type { TypertRemoteNamespaceMap } from '@deepseek-ai/dsh-typert-protocol'
import { isAbsoluteWorkspacePath, parseFileAddress, resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'

export { parseFileAddress }
export type { WorkspaceByteReadOptions }

/** Select methods directly from the pinned SDK's generated Client remote declaration. */
export type WorkspaceReadWire = Pick<TypertRemoteNamespaceMap['workspaceFiles'], 'readBytes'>
export type WorkspaceFilesWire = Pick<TypertRemoteNamespaceMap['workspaceFiles'], 'list' | 'readBytes'>

export interface WorkspaceScope {
  sessionId: string
  cwd?: string
  hostId?: string
}

export interface WorkspaceSession {
  executionWorkingDirectory(): string | undefined
  projections: { faceOf(key: string): { getSnapshot(): unknown } }
}
export interface WorkspaceSessions {
  binding(id: string): { session?: WorkspaceSession } | null | undefined
}

/** The retained binding is for this session, never the globally active tab. */
export function sessionWorkspaceScope(sessions: WorkspaceSessions | undefined, sessionId: string): WorkspaceScope | undefined {
  const session = sessions?.binding(sessionId)?.session
  if (!session || !sessionId) return undefined
  const host = session.projections.faceOf('workingDirectoryHost').getSnapshot() as { id?: string; cwd?: string } | null | undefined
  return { sessionId, cwd: session.executionWorkingDirectory(), hostId: host?.id && typeof host.cwd === 'string' ? host.id : undefined }
}

/** A file resource names its own host, independent of the session's current
 * execution selection. Relative paths only use a root on the same host; an
 * explicit absolute path needs no root because the Host authorizes it. */
export function documentWorkspaceScope(sessionId: string, address: string, active?: WorkspaceScope): WorkspaceScope | undefined {
  const file = parseFileAddress(address)
  if (!file || !sessionId || (file.scope === 'session' && file.sessionId !== sessionId)) return undefined
  const hostId = file.scope === 'session' ? file.hostId : undefined
  return { sessionId, hostId, cwd: active?.sessionId === sessionId && active.hostId === hostId ? active.cwd : undefined }
}

function locationOf(scope: WorkspaceScope | undefined, sessionId: string, path: string, baseFile?: string): WorkspaceLocation | undefined {
  if (!scope || !sessionId || scope.sessionId !== sessionId) return undefined
  const cwd = scope.cwd && isAbsoluteWorkspacePath(scope.cwd) ? scope.cwd : undefined
  const absolute = path === '.' ? cwd : resolveWorkspacePath(cwd, path)
  // The one exception to absolute locations is the SDK's baseFile-relative read.
  // Keep it relative on the wire and let the Host authorize both base and target.
  if (baseFile !== undefined && (!isAbsoluteWorkspacePath(baseFile) || isAbsoluteWorkspacePath(path))) return undefined
  if (baseFile === undefined && (absolute === undefined || !isAbsoluteWorkspacePath(absolute))) return undefined
  return { path: baseFile === undefined ? absolute! : path, ...(scope.hostId === undefined ? {} : { hostId: scope.hostId }) }
}

const unavailable = { ok: false, error: { code: 'workspace-file/host-unavailable', message: 'Workspace folder is unavailable' } } as const

/** Capture the coordinate scope by value, so later directory or host switches
 * cannot reinterpret paths already selected in a mounted operation. No HTTP,
 * filesystem, or authorization bypass: all reads still use the same Remote. */
export function workspaceReaderFor(remote: WorkspaceReadWire, scope: WorkspaceScope | undefined) {
  const captured = scope && { ...scope }
  return {
    async readBytes(sessionId: string, path: string, options: WorkspaceByteReadOptions, signal?: AbortSignal) {
      const location = locationOf(captured, sessionId, path, options.baseFile)
      if (location === undefined) return unavailable
      return remote.readBytes(sessionId as Parameters<WorkspaceReadWire['readBytes']>[0], location, options, signal)
    },
  }
}

export function workspaceFilesFor(remote: WorkspaceFilesWire, scope: WorkspaceScope | undefined) {
  const captured = scope && { ...scope }
  return {
    ...workspaceReaderFor(remote, captured),
    async list(sessionId: string, path: string, signal?: AbortSignal) {
      const location = locationOf(captured, sessionId, path)
      if (location === undefined) return unavailable
      return remote.list(sessionId as Parameters<WorkspaceFilesWire['list']>[0], location, signal)
    },
  }
}

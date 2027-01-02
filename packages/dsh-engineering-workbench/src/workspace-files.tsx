import { useMemo, type ComponentType } from 'react'
import type {
  WorkspaceByteReadOptions, WorkspaceDirectoryListing, WorkspaceFileBytes, WorkspaceLocation,
} from '@deepseek-ai/dsh-api-workspace-files/types'
import { isAbsoluteWorkspacePath, resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import type { WorkspaceModels } from './Mechanical'

type WireResult<T> = { ok: true; value: T } | { ok: false; error: { code?: string; message?: string } }

/** RC.2 client wire boundary. Keep the SDK-owned argument and result shapes;
 * domain views still carry workspace-relative model paths for navigation and orders. */
export interface WorkspaceFilesWire {
  list(sessionId: string, location: WorkspaceLocation, signal?: AbortSignal): Promise<WireResult<WorkspaceDirectoryListing>>
  readBytes(sessionId: string, location: WorkspaceLocation, options: WorkspaceByteReadOptions, signal?: AbortSignal): Promise<WireResult<WorkspaceFileBytes<Uint8Array<ArrayBuffer>>>>
}

interface WorkspaceScope {
  sessionId: string
  cwd?: string
  hostId?: string
}

function locationOf(scope: WorkspaceScope, path: string): WorkspaceLocation | undefined {
  if (!scope.cwd || !isAbsoluteWorkspacePath(scope.cwd)) return undefined
  const absolute = path === '.' ? scope.cwd : resolveWorkspacePath(scope.cwd, path)
  if (!isAbsoluteWorkspacePath(absolute)) return undefined
  return { path: absolute, ...(scope.hostId === undefined ? {} : { hostId: scope.hostId }) }
}

const unavailable = { ok: false, error: { code: 'workspace-file/host-unavailable', message: 'Workspace folder is unavailable' } } as const

/** Only the adapter crosses the typed Gateway boundary. Scope is pinned to the
 * mounted tab, so a change of cwd/host cannot reinterpret consented model paths. */
export function workspaceModelsFor(remote: WorkspaceFilesWire, scope: WorkspaceScope): WorkspaceModels {
  return {
    async list(session, path, signal) {
      const location = session === scope.sessionId ? locationOf(scope, path) : undefined
      if (location === undefined) return unavailable
      const result = await remote.list(session, location, signal)
      return result.ok ? { ok: true, value: { entries: [...result.value.entries], truncated: result.value.truncated } } : result
    },
    async readBytes(session, path, options, signal) {
      const location = session === scope.sessionId ? locationOf(scope, path) : undefined
      if (location === undefined) return unavailable
      return remote.readBytes(session, location, options, signal)
    },
  }
}

interface SessionScopeProps {
  sessionId?: string
  useProjection?: (key: string) => unknown
  useSessions?: (select: (state: { byId: Record<string, { cwd?: string }> }) => string | undefined) => string | undefined
}

/** Match Harness FilesBody: the live workingDirectoryHost wins; local projection
 * falls back to this tab's original session cwd, not any globally selected session. */
function useWorkspaceScope(props: SessionScopeProps): WorkspaceScope {
  const sessionId = props.sessionId ?? ''
  const host = props.useProjection?.('workingDirectoryHost') as { id?: string; cwd?: string } | null | undefined
  const projected = props.useProjection?.('workingDirectory')
  const listed = props.useSessions?.(state => state.byId[sessionId]?.cwd)
  return {
    sessionId,
    cwd: host?.id ? host.cwd : typeof projected === 'string' ? projected : listed,
    hostId: host?.id,
  }
}

/** A workspace change remounts the domain tab and drops old selections/upload
 * confirmations. The raw Remote never reaches a product component. */
export function withWorkspaceModels<P extends { files?: WorkspaceModels }>(Body: ComponentType<P>) {
  return function WorkspaceFileBody(props: Omit<P, 'files'> & SessionScopeProps & { workspaceFiles?: WorkspaceFilesWire }) {
    const { sessionId, hostId, cwd } = useWorkspaceScope(props)
    const files = useMemo(() => props.workspaceFiles === undefined ? undefined : workspaceModelsFor(props.workspaceFiles, { sessionId, hostId, cwd }),
      [props.workspaceFiles, sessionId, hostId, cwd])
    return <Body {...({ ...props, files } as P)} key={JSON.stringify([sessionId, hostId, cwd])}/>
  }
}

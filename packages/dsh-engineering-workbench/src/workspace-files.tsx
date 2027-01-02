import { useMemo, type ComponentType } from 'react'
import { workspaceFilesFor, type WorkspaceFilesWire, type WorkspaceScope } from '@huaqiu/dsh-plugin-utils/workspace-files'
import type { WorkspaceModels } from './Mechanical'

export type { WorkspaceFilesWire }

/** Domain views keep relative model paths. Only the shared SDK adapter crosses
 * the Gateway; the workbench narrows its directory result for the model views. */
export function workspaceModelsFor(remote: WorkspaceFilesWire, scope: WorkspaceScope): WorkspaceModels {
  const files = workspaceFilesFor(remote, scope.cwd ? scope : undefined)
  return {
    readBytes: files.readBytes,
    async list(session, path, signal) {
      const result = await files.list(session, path, signal)
      return result.ok ? { ok: true, value: { entries: [...result.value.entries], truncated: result.value.truncated } } : result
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

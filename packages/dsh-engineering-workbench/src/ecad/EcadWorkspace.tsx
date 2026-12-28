import { ReviewCanvas, type ReviewRequest } from './ReviewCanvas'
import { EcadViewer } from '@huaqiu/ecad-renderer'
import type { CrossProbeMediator, EcadThemeMode } from '@huaqiu/ecad-renderer'
import type { HierarchyNode, EcadCanvasKind } from '@huaqiu/ecad-renderer'
import type { ProjectModel } from './adapters/project-model'
import { canonicalPath } from './paths'
import { useEcadThemeMode } from '../../../dsh-hardware-ui/src/client/theme-mode'

export interface EcadWorkspaceProps {
  focus?: ReviewRequest | undefined
  dismissFocus?: () => void
  model?: ProjectModel
  hierarchy: HierarchyNode[]
  crossProbe?: CrossProbeMediator | undefined
  loading?: boolean
  error?: string
  kind: EcadCanvasKind
  path: string
  theme?: EcadThemeMode
}

/** Adapt product data; the renderer owns the complete viewer and its UI. */
export function EcadWorkspace({ focus, dismissFocus, model, loading, error, kind, path, hierarchy, crossProbe, theme }: EcadWorkspaceProps) {
  const hostTheme = useEcadThemeMode()
  const canvasTheme = theme ?? hostTheme
  const data = kind === 'schematic' ? model?.schematics.get(path) : model?.pcbs.get(path)
  const failure = model?.failures.find(entry => canonicalPath(entry.path) === canonicalPath(path))
  if (focus && model && data && !loading && !error && !failure) {
    return <ReviewCanvas key={focus.requestId} request={focus} model={model} hierarchy={hierarchy}
      kind={kind} path={path} crossProbe={crossProbe} dismissFocus={dismissFocus} theme={canvasTheme} />
  }
  return <EcadViewer kind={kind} data={data} filePath={path} hierarchy={hierarchy}
    schematics={model?.schematics} crossProbe={crossProbe} loading={loading} error={error ?? failure?.message}
    theme={canvasTheme} />
}

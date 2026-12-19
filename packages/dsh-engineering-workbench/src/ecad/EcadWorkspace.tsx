import { EcadViewer } from '@huaqiu/ecad-renderer'
import type { CrossProbeMediator } from '@huaqiu/ecad-renderer'
import type { HierarchyNode, EcadCanvasKind } from '@huaqiu/ecad-renderer'
import type { ProjectModel } from './adapters/project-model'
import { canonicalPath } from './paths'

export interface EcadWorkspaceProps {
  model?: ProjectModel
  hierarchy: HierarchyNode[]
  crossProbe?: CrossProbeMediator | undefined
  loading?: boolean
  error?: string
  kind: EcadCanvasKind
  path: string
}

/** Adapt product data; the renderer owns the complete viewer and its UI. */
export function EcadWorkspace({ model, loading, error, kind, path, hierarchy, crossProbe }: EcadWorkspaceProps) {
  const data = kind === 'schematic' ? model?.schematics.get(path) : model?.pcbs.get(path)
  const failure = model?.failures.find(entry => canonicalPath(entry.path) === canonicalPath(path))
  return <EcadViewer kind={kind} data={data} filePath={path} hierarchy={hierarchy}
    schematics={model?.schematics} crossProbe={crossProbe} loading={loading} error={error ?? failure?.message} />
}

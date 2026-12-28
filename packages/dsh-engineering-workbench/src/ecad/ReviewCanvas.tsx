import { useLayoutEffect, useRef, useState } from 'react'
import { KicadCanvas } from '@huaqiu/ecad-renderer'
import type { EcadWorkspaceProps } from './EcadWorkspace'
import type { ProjectModel } from './adapters/project-model'
import { t } from '../i18n'
import { focusReviewTarget, reviewPage, type SchematicFocus, type SchematicFocusViewer } from './review-focus'
import { markPcbReview, type PcbFocus, type PcbFocusViewer } from './pcb-review-focus'
import { createPcbReviewHighlighter } from './pcb-review-highlight'

export interface ReviewRequest {
  requestId?: string
  schematicFocus?: SchematicFocus
  pcbFocus?: PcbFocus
}

// Use the renderer's canvas lifecycle only for an explicit finding. Normal tabs
// retain the full viewer, hierarchy, properties and file-pair cross-probing.
export function ReviewCanvas({ model, kind, path, hierarchy, request, dismissFocus, crossProbe, theme }:
  EcadWorkspaceProps & { model: ProjectModel; request: ReviewRequest }) {
  const overlay = useRef<HTMLDivElement>(null)
  const [viewer, ready] = useState<unknown>(null)
  const [failed, setFailed] = useState(false)
  const sch = kind === 'schematic' ? request.schematicFocus : undefined
  const pcb = kind === 'pcb' ? request.pcbFocus : undefined
  const board = model.pcbs.get(path)
  const sheet = model.schematics.get(path)
  const target = sch ?? pcb
  const valid = target?.revision && model.revisions.get(path) === target.revision &&
    (sch ? reviewPage(hierarchy, sch, sheet) && sheet?.symbols?.some(s => s.uuid === sch.uuid)
      : pcb && Array.isArray(pcb.points) && pcb.points.length > 0 && pcb.points.length <= 512)

  useLayoutEffect(() => {
    if (!viewer || !valid) return
    try {
      if (sch && focusReviewTarget(viewer as SchematicFocusViewer, sch)) return
      if (pcb && board && overlay.current) {
        const canvas = viewer as PcbFocusViewer
        const cleanup = markPcbReview(canvas, pcb, overlay.current, createPcbReviewHighlighter(canvas, board))
        if (cleanup) return cleanup
      }
    } catch {
      // A renderer without the required capability must not show a false location.
    }
    setFailed(true)
  }, [viewer, valid, sch, pcb, board])

  return <div style={{ position:'relative', flex:1, minHeight:0 }}>
    <button style={{position:'absolute', top:4, right:4, zIndex:2}} onClick={dismissFocus}>{t('workbench.closeFocus')}</button>
    {failed || !valid ? <p role="alert">{t('workbench.staleFocus')}</p> :
      <KicadCanvas kind={kind} data={kind === 'pcb' ? board! : sheet!} filePath={path}
        sheetPath={sch?.sheetPath} rootFilePath={model.rootSchPath} crossProbe={crossProbe} theme={theme} onReady={ready} />}
    <div ref={overlay} style={{position:'absolute', inset:0, pointerEvents:'none', overflow:'hidden'}} />
  </div>
}

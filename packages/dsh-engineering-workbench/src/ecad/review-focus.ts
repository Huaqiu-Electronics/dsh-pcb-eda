import type { HierarchyNode } from './hierarchy'

export interface SchematicFocus {
  uuid: string
  pin?: string
  sheetPath: string
  revision: string
  switchProject?: true
}

export interface SchematicFocusRequest extends SchematicFocus {
  requestId: string
}

export interface SchematicFocusViewer {
  zoom_fit_item?: (uuid: string) => void
  show_erc?: (uuid: string, pins: { pin_num: string; severity: 'warning' }[]) => void
}

export function reviewPage(
  nodes: readonly HierarchyNode[], target: SchematicFocus, document: HierarchyNode['document'],
): HierarchyNode | undefined {
  if (!document) return
  for (const node of nodes) {
    if (node.sheetPath === target.sheetPath && node.document === document) return node
    const child = reviewPage(node.children, target, document)
    if (child) return child
  }
}

export function focusReviewTarget(viewer: SchematicFocusViewer, target: SchematicFocus): boolean {
  if (viewer.show_erc) {
    viewer.show_erc(target.uuid, target.pin ? [{ pin_num: target.pin, severity: 'warning' }] : [])
    return true
  }
  if (target.pin || !viewer.zoom_fit_item) return false
  viewer.zoom_fit_item(target.uuid)
  return true
}

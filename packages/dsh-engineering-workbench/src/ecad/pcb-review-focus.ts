import type { createPcbReviewHighlighter, HighlightViewer } from './pcb-review-highlight'

export interface PcbReviewPoint {
  x: number
  y: number
  layer?: string
  uuid?: string
  reference?: string
  pad?: string
}

export interface PcbFocus {
  revision: string
  points: readonly PcbReviewPoint[]
  switchProject?: true
}

export interface PcbFocusRequest extends PcbFocus { requestId: string }

export interface PcbFocusViewer extends HighlightViewer {
  viewport?: { camera?: {
    readonly matrix?: unknown
    bbox: { x: number; y: number; w: number; h: number }
    world_to_screen(point: PcbReviewPoint): PcbReviewPoint
  } }
  layers?: NonNullable<HighlightViewer['layers']> & { in_ui_order(): Iterable<{ name: string; visible: boolean }> }
}

export function markPcbReview(viewer: PcbFocusViewer, focus: PcbFocus, overlay: HTMLElement,
  highlight?: ReturnType<typeof createPcbReviewHighlighter>): (() => void) | undefined {
  const camera = viewer.viewport?.camera
  if (!camera || !focus.points.length) return
  if (focus.points.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y))) return
  const result = highlight?.(focus.points)
  const objects = result?.highlighted
  const targets = focus.points.map((point, index) => ({ point, object: objects?.get(index) }))
  // A zone can cover the entire board. When a violation also names a smaller
  // object, center the view on that area and draw the zone there as well.
  const local = targets.filter(target => !target.object?.zone)
  const boxes = (local.length ? local : targets).map(({ point, object }) => {
    const bounds = object?.bounds
    if (bounds && [bounds.x, bounds.y, bounds.w, bounds.h].every(Number.isFinite)) return bounds
    return { x: point.x, y: point.y, w: 0, h: 0 }
  })
  const minX = Math.min(...boxes.map(box => box.x)), maxX = Math.max(...boxes.map(box => box.x + box.w))
  const minY = Math.min(...boxes.map(box => box.y)), maxY = Math.max(...boxes.map(box => box.y + box.h))
  const w = Math.max(maxX - minX + 8, 18), h = Math.max(maxY - minY + 8, 18)
  camera.bbox = { x: (minX + maxX - w) / 2, y: (minY + maxY - h) / 2, w, h }
  const requiredLayers = new Set(targets.flatMap(({ point, object }) => [point.layer, ...(object?.layers ?? [])]))
  for (const layer of viewer.layers?.in_ui_order() ?? []) if (requiredLayers.has(layer.name)) layer.visible = true
  viewer.draw?.()

  overlay.dataset.pcbReviewHighlighted = [...(objects?.values() ?? [])].map(object => object.id).join(' ')
  const markers = targets.flatMap(({ point, object }, index) => {
    if (object) return []
    const marker = overlay.ownerDocument.createElement('span')
    marker.className = 'ecad-pcb-review-marker'
    marker.textContent = focus.points.length > 1 ? String(index + 1) : ''
    return [{ marker, point }]
  })
  overlay.replaceChildren(...markers.map(item => item.marker))
  let frame: number | undefined
  const positionMarkers = () => {
    for (const { marker, point } of markers) {
      const screen = camera.world_to_screen(point)
      marker.style.transform = `translate(${screen.x}px, ${screen.y}px) translate(-50%, -50%)`
    }
    frame = requestAnimationFrame(positionMarkers)
  }
  if (markers.length) positionMarkers()
  return () => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    result?.clear()
    delete overlay.dataset.pcbReviewHighlighted
    overlay.replaceChildren()
  }
}

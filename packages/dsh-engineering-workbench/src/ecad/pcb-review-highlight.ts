import type { boardProto } from '@huaqiu/kicad-sexpr-parser'
import { pcbObjectId } from '@huaqiu/dsh-kicad-review-core/kicad-parse'
import { footprintExtent, type Extent } from './footprint-extent'
import type { PcbReviewPoint } from './pcb-review-focus'

interface Identity { uuid?: string; tstamp?: string }
interface Position { x: number; y: number }
interface At { position: Position; rotation: number }
interface BoardNode extends Identity {
  typeId: string
  reference?: string
  number?: string
  at?: At
  start?: Position
  end?: Position
  bbox?: Extent
  layer?: string
  layers?: readonly string[]
  parent?: BoardNode
  pads?: Iterable<BoardNode>
  zones?: Iterable<BoardNode>
  polygons?: readonly { points: readonly Position[] }[]
  filled_polygons?: readonly { layer: string; points: readonly Position[] }[]
}
interface BoardDocument {
  items(): Iterable<BoardNode>
  footprints: Iterable<BoardNode>
  segments: Iterable<BoardNode>
}
interface Color { r: number; g: number; b: number; a: number; copy(): Color }
interface Layer { name: string; color: Color }
interface Graphics { render(matrix: unknown, depth: number, alpha: number): void; dispose(): void }
interface Renderer {
  state: { push(): void; pop(): void; matrix: { translate_self(x: number, y: number): void; rotate_self(angle: number): void } }
  start_layer(name: string): void
  end_layer(): Graphics
  remove_layer?(layer: Graphics): void
  line(points: readonly Position[], width: number, color: Color): void
  polygon(points: readonly Position[], color: Color): void
}

function applyFootprintTransform(renderer: Renderer, parent: At | undefined) {
  if (parent) {
    renderer.state.matrix.translate_self(parent.position.x, parent.position.y)
    renderer.state.matrix.rotate_self(parent.rotation * Math.PI / 180)
  }
}
export interface HighlightViewer {
  board?: BoardDocument
  renderer?: Renderer
  painter?: { filter_net: number | null; painter_for(item: BoardNode): unknown; paint_item(layer: Layer, item: BoardNode): void }
  layers?: { overlay?: Layer }
  viewport?: { camera?: { readonly matrix?: unknown } }
  on_draw?(): void
  draw?(): void
}

export interface HighlightedPcbObject {
  id: string
  bounds?: Extent
  layers: readonly string[]
  zone: boolean
}

const identityOf = (node: Identity) => pcbObjectId(node.uuid || node.tstamp)

function indexObjects(board: BoardDocument, source: boardProto.I_KicadPCB) {
  const index = new Map<string, Set<BoardNode>>()
  const references = new Map<string, Set<BoardNode>>()
  function record(map: Map<string, Set<BoardNode>>, key: string, node: BoardNode) {
    let matches = map.get(key)
    if (!matches) { matches = new Set(); map.set(key, matches) }
    matches.add(node)
  }
  const add = (node: BoardNode, source?: Identity) => {
    const id = (source && identityOf(source)) ?? identityOf(node)
    if (id) record(index, id, node)
    const reference = node.typeId === 'Footprint' ? node.reference
      : node.typeId === 'Pad' && node.parent?.reference && `${node.parent.reference}.${node.number}`
    if (reference) record(references, reference.toUpperCase(), node)
  }
  for (const node of board.items()) add(node)
  // Some renderer node types retain only the legacy timestamp. Pair them with
  // their source records, which are used to build these collections in order.
  Array.from(board.segments).forEach((node, index) => add(node, source.segments?.[index]))
  Array.from(board.footprints).forEach((footprint, index) => {
    const sourceFootprint = source.footprints?.[index]
    Array.from(footprint.pads ?? []).forEach((pad, index) => add(pad, sourceFootprint?.pads?.[index]))
    Array.from(footprint.zones ?? []).forEach((zone, index) => add(zone, sourceFootprint?.zones?.[index]))
  })
  return { index, references }
}

function resolveNode(matches: ReadonlySet<BoardNode> | undefined, point: PcbReviewPoint) {
  if (!matches?.size) return
  if (matches.size === 1) return matches.values().next().value
  // Older boards may assign the same timestamp to multiple tracks. A native
  // DRC track coordinate is an endpoint, so use it only if it is unambiguous.
  const samePoint = (position: Position | undefined) => position !== undefined
    && Math.abs(position.x - point.x) < 0.00001 && Math.abs(position.y - point.y) < 0.00001
  const candidates = [...matches].filter(node => (!point.layer || node.layer === point.layer)
    && (samePoint(node.start) || samePoint(node.end)))
  return candidates.length === 1 ? candidates[0] : undefined
}

export function createPcbReviewHighlighter(viewer: HighlightViewer, source: boardProto.I_KicadPCB) {
  const { board, painter, renderer } = viewer
  const overlay = viewer.layers?.overlay
  const originalDraw = viewer.on_draw
  if (!board || !painter || !renderer || !overlay || !originalDraw) return
  const { index, references } = indexObjects(board, source)

  return (points: readonly PcbReviewPoint[]) => {
    const targets = points.map(point => {
      const id = pcbObjectId(point.uuid)
      const ref = point.reference && (point.pad ? `${point.reference}.${point.pad}` : point.reference).toUpperCase()
      const node = (id ? resolveNode(index.get(id), point) : undefined) ?? (ref ? resolveNode(references.get(ref), point) : undefined)
      return node && painter.painter_for(node) ? node : undefined
    })
    if (!targets.some(Boolean)) return

    const highlighted = new Map<number, HighlightedPcbObject>()
    const color = Object.assign(overlay.color.copy(), { r: 0.19, g: 0.98, b: 1, a: 1 })
    const layer: Layer = { name: overlay.name, color }
    const fills: { points: readonly Position[]; parent?: At }[] = []
    const filter = painter.filter_net
    painter.filter_net = null
    renderer.start_layer('PCB review highlight')
    let graphics: Graphics
    try {
      targets.forEach((node, index) => {
        if (!node) return
        const zone = node.typeId === 'Zone'
        const parent = node.parent?.typeId === 'Footprint' ? node.parent.at : undefined
        const point = points[index]!
        renderer.state.push()
        try {
          applyFootprintTransform(renderer, parent)
          if (zone) {
            const selectedLayer = point.layer && (node.layers?.includes(point.layer) || node.layer === point.layer)
              ? point.layer : undefined
            const filled = node.filled_polygons?.filter(polygon => polygon.points.length > 2 && (!selectedLayer || selectedLayer === polygon.layer)) ?? []
            const outlines = node.polygons ?? []
            if (!filled.length && !outlines.some(polygon => polygon.points.length > 2)) return
            for (const { points } of filled) fills.push({ points, parent })
            for (const { points } of outlines) {
              if (points.length > 2) renderer.line([...points, points[0]!], 0.18, color)
            }
          } else {
            painter.paint_item(layer, node)
          }
          const bounds = node.typeId === 'Footprint' ? footprintExtent(node) : parent && zone ? undefined : node.bbox
          const id = pcbObjectId(point.uuid) ?? (point.pad ? `${point.reference}.${point.pad}` : point.reference) ?? ''
          highlighted.set(index, { id, bounds, zone,
            layers: [...(node.layers ?? []), node.layer, node.parent?.layer].filter((value): value is string => !!value) })
        } catch {
          // A malformed renderer object can still be located by its DRC point.
        } finally {
          renderer.state.pop()
        }
      })
    } finally {
      painter.filter_net = filter
      graphics = renderer.end_layer()
    }

    let fillGraphics: Graphics | undefined
    if (fills.length) {
      const fillColor = Object.assign(color.copy(), { a: 0.36 })
      renderer.start_layer('PCB review zone fills')
      try {
        for (const { points, parent } of fills) {
          renderer.state.push()
          try {
            applyFootprintTransform(renderer, parent)
            renderer.polygon(points, fillColor)
          } finally {
            renderer.state.pop()
          }
        }
      } finally {
        fillGraphics = renderer.end_layer()
      }
    }
    const dispose = () => {
      for (const layer of [graphics, fillGraphics]) {
        if (!layer) continue
        layer.dispose()
        renderer.remove_layer?.(layer)
      }
    }
    if (!highlighted.size) { dispose(); return }
    const draw = () => {
      originalDraw.call(viewer)
      const camera = viewer.viewport?.camera
      if (camera?.matrix) {
        fillGraphics?.render(camera.matrix, 0.99, 1)
        graphics.render(camera.matrix, 1, 1)
      }
    }
    viewer.on_draw = draw
    return { highlighted, clear() {
      if (viewer.on_draw === draw) viewer.on_draw = originalDraw
      dispose()
    } }
  }
}

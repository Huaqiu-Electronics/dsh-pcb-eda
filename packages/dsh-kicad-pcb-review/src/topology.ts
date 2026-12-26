import type { inspectBoard } from './board.js'
import type { BoardLocation } from './result.js'

type Board = ReturnType<typeof inspectBoard>
type Point = Pick<BoardLocation, 'x' | 'y'>
type Edge = { to: string; length: number; width?: number; location: BoardLocation; kind: 'track' | 'via' | 'pad' }
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const key = (p: Point, layer: string) => [Math.round(p.x * 1e6), Math.round(p.y * 1e6), layer].join(',')

function segmentLength(a: Point, b: Point, m?: Point) {
  if (!m) return distance(a, b)
  const cross = Math.abs((m.x-a.x)*(b.y-a.y)-(m.y-a.y)*(b.x-a.x))
  if (!cross) return distance(a, b)
  const radius = distance(a,m)*distance(m,b)*distance(a,b)/(2*cross)
  const angle = 2*Math.asin(Math.min(1, distance(a,b)/(2*radius)))
  const major = (a.x-m.x)*(b.x-m.x)+(a.y-m.y)*(b.y-m.y) > 0
  return radius*(major ? 2*Math.PI-angle : angle)
}

function resolve(board: Board, name: string) {
  const matches = board.references.get(name.trim().toUpperCase())
  if (matches?.length !== 1) throw new Error('Missing or ambiguous board reference: ' + name)
  return matches[0]!
}

export function measure(board: Board, from: string, to: string) {
  const a = resolve(board, from)
  const b = resolve(board, to)
  return { from:a, to:b, centerDistanceMm:distance(a,b), dx:b.x-a.x, dy:b.y-a.y }
}

export function tracePath(board: Board, from: string, to: string, expectedNet?: string) {
  const { facts } = board
  const a = resolve(board, from)
  const b = resolve(board, to)
  const pads = facts.footprints.flatMap(fp => fp.pads)
  const net = pads.find(p => p.location === a)?.net
  if (!net || pads.find(p => p.location === b)?.net !== net || (expectedNet && expectedNet !== net)) {
    throw new Error('Select two numbered pads on the same named net')
  }
  const graph = new Map<string, Edge[]>()
  function connect(left: string, right: string, edge: Omit<Edge,'to'>) {
    if (!graph.has(left)) graph.set(left, [])
    if (!graph.has(right)) graph.set(right, [])
    graph.get(left)!.push({...edge, to:right})
    graph.get(right)!.push({...edge, to:left})
  }
  const copper = facts.layers.map(layer => layer.canonical_name).filter(name => name.endsWith('.Cu'))
  for (const track of facts.tracks) {
    if (track.net !== net || !track.location) continue
    const length = segmentLength(track.start, track.end, track.mid)
    const location = {...track.location, label: [net, track.layer, track.width+' mm', length.toFixed(2)+' mm'].join(' · ')}
    connect(key(track.start,track.layer),key(track.end,track.layer),{kind:'track',length,width:track.width,location})
  }
  for (const pad of pads) {
    if (pad.net !== net || !pad.location) continue
    const layers = pad.layers.includes('*.Cu') ? copper : pad.layers.filter(layer => layer.endsWith('.Cu'))
    for (const layer of layers) {
      connect(key(pad.location,layer),key(pad.location,'pad:'+pad.location.label),{kind:'pad',length:0,location:pad.location})
    }
  }
  for (const via of facts.vias) {
    if (via.net !== net || !via.location) continue
    const ends = via.layers.map(layer => copper.indexOf(layer))
    if (ends.length !== 2 || Math.min(...ends)<0) continue
    for (const layer of copper.slice(Math.min(...ends),Math.max(...ends)+1)) {
      connect(key(via.location,layer),key(via.location,'via'),{kind:'via',length:0,location:via.location})
    }
  }
  const start = key(a,'pad:'+a.label)
  const end = key(b,'pad:'+b.label)
  const pending = new Set([start])
  const costs = new Map([[start,0]])
  const previous = new Map<string,{node:string;edge:Edge}>()
  while (pending.size) {
    let node = pending.values().next().value!
    for (const candidate of pending) if (costs.get(candidate)! < costs.get(node)!) node = candidate
    if (node === end) break
    pending.delete(node)
    for (const edge of graph.get(node) ?? []) {
      const next = costs.get(node)! + edge.length
      if (next >= (costs.get(edge.to) ?? Infinity)) continue
      costs.set(edge.to,next)
      previous.set(edge.to,{node,edge})
      pending.add(edge.to)
    }
  }
  const edges: Edge[] = []
  for (let node=end; node!==start;) {
    const step = previous.get(node)
    if (!step) throw new Error('No explicit endpoint route found. Check pours, pad overlaps and interior junctions before judging connectivity.')
    edges.push(step.edge)
    node=step.node
  }
  edges.reverse()
  const widths = edges.flatMap(e => e.width === undefined ? [] : [e.width])
  if (!widths.length) throw new Error('No measurable track between these pads')
  const minWidth = Math.min(...widths)
  const locations = [...new Set(edges.map(e => e.location))]
  return { from, to, net, lengthMm:costs.get(end), minWidth, maxWidth:Math.max(...widths),
    layers:[...new Set(edges.filter(e=>e.kind==='track').map(e=>e.location.layer))],
    viaCount:new Set(edges.filter(e=>e.kind==='via').map(e=>e.location)).size,
    branches: [...new Set(edges.filter(e => (graph.get(e.to)?.length ?? 0)>2).map(e=>e.to))].length,
    zoneCount:facts.zones.filter(z=>z.net===net).length,
    locations, narrow:edges.filter(e=>e.width===minWidth).map(e=>e.location),
    scope:'Shortest explicit track centerline in mm. Excludes plane conduction and vertical barrel lengths.' }
}

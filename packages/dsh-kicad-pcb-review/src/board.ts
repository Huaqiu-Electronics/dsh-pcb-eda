import { parseBoardText, parseSchematicText } from '../../dsh-engineering-workbench/src/ecad/kicad-parse.js'
import { pcbObjectId as boardObjectId } from '../../dsh-engineering-workbench/src/ecad/pcb-object-id.js'
import type { ReviewLocation } from '../../dsh-kicad-schematic-review/src/review-result.js'
import type { BoardLocation, PcbFinding } from './result.js'

type Point = Pick<BoardLocation, 'x' | 'y'>
type Identity = { uuid?: string; tstamp?: string }
export { boardObjectId }

function location(item: Identity, point: Point | undefined, label: string, layer?: string, reference?: string, pad?: string): BoardLocation | undefined {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return
  return { ...point, label, uuid: boardObjectId(item.uuid || item.tstamp), layer, reference, pad }
}

export function inspectBoard(text: string) {
  const board = parseBoardText(text)
  if (!Array.isArray(board.footprints) || !Array.isArray(board.nets)) throw new Error('Invalid KiCad board')
  const nets = new Map(board.nets.map(net => [net.number, net.name]))
  const footprints = board.footprints.map(fp => {
    const field = (name: string) => fp.properties_kicad_8?.find(property => property.name === name)?.value
      ?? fp.properties?.[name] ?? fp.fp_texts?.find(property => property.type === name.toLowerCase())?.text
    const reference = field('Reference') ?? fp.library_link
    const origin = fp.at?.position
    const angle = (fp.at?.rotation ?? 0) * Math.PI / 180
    const cos = Math.cos(angle), sin = Math.sin(angle)
    return {
      reference, value: field('Value'), library: fp.library_link,
      location: location(fp, origin, reference, fp.layer === 'B.Cu' ? 'B.Cu' : 'F.Cu', reference),
      pads: (fp.pads ?? []).map(pad => {
        const local = pad.at?.position
        const position = origin && local ? {
          x: origin.x + local.x * cos + local.y * sin,
          y: origin.y - local.x * sin + local.y * cos,
        } : undefined
        const layers = pad.layers ?? []
        return {
          number: pad.number, net: nets.get(pad.net?.number ?? -1) ?? pad.net?.name,
          layers, size: pad.size, drill: pad.drill,
          location: location(pad, position, pad.number ? `${reference}.${pad.number}` : `${reference} pad`,
            layers.find(layer => !layer.startsWith('*') && layer.endsWith('.Cu')) ?? fp.layer, pad.number ? reference : undefined, pad.number),
        }
      }),
    }
  })
  const tracks = (board.segments ?? []).map(track => ({
    net: nets.get(track.net), width: track.width, layer: track.layer, start: track.start, end: track.end,
    ...('mid' in track ? { mid: track.mid } : {}),
    location: location(track, 'mid' in track ? track.mid : { x: (track.start.x + track.end.x) / 2, y: (track.start.y + track.end.y) / 2 }, nets.get(track.net) ?? 'Track', track.layer),
  }))
  const vias = (board.vias ?? []).map(via => ({
    net: nets.get(via.net), diameter: via.size, drill: via.drill, layers: via.layers,
    location: location(via, via.at?.position, nets.get(via.net) ?? 'Via', via.layers?.[0]),
  }))
  const zones = (board.zones ?? []).map(zone => {
    const vertex = zone.polygons?.[0]?.pts?.[0]
    return {
      net: nets.get(zone.net) ?? zone.net_name, layer: zone.layer, layers: zone.layers,
      outlines: zone.polygons, filled: !!zone.filled_polygons?.length, keepout: zone.keepout,
      location: location(zone, vertex && ('x' in vertex ? vertex : vertex.start),
        zone.name || zone.net_name || 'Zone', zone.layer || zone.layers?.[0]),
    }
  })
  const points = [...footprints.flatMap(fp => [fp.location, ...fp.pads.map(pad => pad.location)]),
    ...tracks.map(track => track.location), ...vias.map(via => via.location), ...zones.map(zone => zone.location)]
  const locations = new Map<string, BoardLocation>()
  const repeated = new Set<string>()
  for (const point of points) {
    const uuid = point?.uuid
    if (!uuid || repeated.has(uuid)) continue
    if (locations.has(uuid)) {
      locations.delete(uuid)
      repeated.add(uuid)
    } else {
      locations.set(uuid, point)
    }
  }
  const references = new Map<string, BoardLocation[]>()
  for (const point of points) {
    if (!point?.reference || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue
    const key = (point.pad ? `${point.reference}.${point.pad}` : point.reference).toUpperCase()
    if (!references.has(key)) references.set(key, [])
    references.get(key)!.push(point)
  }
  return {
    facts: { layers: board.layers, thickness: board.general?.thickness, stackup: board.setup?.stackup,
      nets: board.nets, footprints, tracks, vias, zones },
    locations, references,
  }
}

function referenceMentions(text: string) {
  return text.match(/[A-Za-z]+[A-Za-z0-9_]*\d[A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)?/g) ?? []
}

export function layoutTargets(references: ReadonlyMap<string, BoardLocation[]>, text: string, requested: readonly string[] = []) {
  const unique = new Set([...requested, ...referenceMentions(text)].map(reference => reference.trim().toUpperCase()))
  const result = [...unique].flatMap(reference => {
    const matches = references.get(reference)
    return matches?.length === 1 ? matches : []
  })
  return result.slice(0, 12)
}

interface DrcItem { uuid?: string; pos?: Point; description?: string }
interface DrcRecord { type?: string; description?: string; severity?: string; items?: DrcItem[] }

const pcbParityTypes = new Set(['duplicate_footprints', 'extra_footprint', 'footprint_symbol_mismatch', 'footprint_symbol_field_mismatch', 'net_conflict'])

export function hasMissingFootprints(report: Record<string, unknown>) {
  return Array.isArray(report.schematic_parity) && report.schematic_parity.some(item => item?.type === 'missing_footprint')
}

export function rootSchematicLocations(text: string, path: string, revision: string): Map<string, ReviewLocation> {
  const schematic = parseSchematicText(text)
  if (!schematic.uuid) return new Map()
  const sheetPath = `/${schematic.uuid}`
  return new Map((schematic.symbols ?? []).flatMap(symbol => {
    const uuid = boardObjectId(symbol.uuid)
    const reference = symbol.instances?.projects?.flatMap(project => project.paths ?? [])
      .find(entry => entry.path === sheetPath && entry.reference)?.reference
      || symbol.properties?.find(property => property.name === 'Reference')?.text
    return uuid && reference ? [[uuid, { path, revision, sheetPath, uuid, reference }]] : []
  }))
}

function missingFootprintTargets(record: DrcRecord, schematic: ReadonlyMap<string, ReviewLocation>) {
  const byId = (record.items ?? []).flatMap(item => {
    const uuid = boardObjectId(item.uuid)
    const target = uuid ? schematic.get(uuid) : undefined
    return target ? [target] : []
  })
  if (byId.length || !schematic.size) return byId
  // KiCad can report a missing footprint with an empty items array. Its description lists the reference before the value.
  const [description = ''] = (record.description ?? '').split(' (', 1)
  const mentions = new Set(referenceMentions(description).map(reference => reference.toUpperCase()))
  const matching = [...schematic.values()].filter(target => mentions.has(target.reference.toUpperCase()))
  return matching.length === 1 ? matching : []
}

export function nativeFindings(report: Record<string, unknown>, locations: ReadonlyMap<string, BoardLocation>,
  references: ReadonlyMap<string, BoardLocation[]> = new Map(),
  schematic: ReadonlyMap<string, ReviewLocation> = new Map()): PcbFinding[] {
  if (report.coordinate_units !== 'mm' || !Array.isArray(report.violations)) throw new Error('Invalid KiCad DRC report')
  const coords = (point: Point) => `${point.x.toFixed(4)},${point.y.toFixed(4)}`
  const padsByPosition = new Map<string, BoardLocation[]>()
  for (const pad of [...references.values()].flat().filter(point => point.pad)) {
    const key = coords(pad)
    if (!padsByPosition.has(key)) padsByPosition.set(key, [])
    padsByPosition.get(key)!.push(pad)
  }
  const groups = [['violations', 'drc'], ['unconnected_items', 'unconnected'], ['schematic_parity', 'parity']] as const
  return groups.flatMap(([key, source]) => {
    const records = report[key]
    if (!Array.isArray(records)) return []
    return (records as DrcRecord[]).map(record => ({
      source, status: 'confirmed', rule:record.type,
      title: record.description || record.type || 'KiCad DRC',
      severity: record.severity === 'error' ? 'error' : record.severity === 'exclusion' || record.severity === 'excluded' ? 'excluded' : 'warning',
      ...(source === 'parity' && record.type === 'missing_footprint' ? {
        schematicLocations: missingFootprintTargets(record, schematic),
      } : {}),
      locations: (record.items ?? []).flatMap(item => {
        if (source === 'parity' && record.type === 'missing_footprint') return []
        const uuid = boardObjectId(item.uuid)
        const exact = uuid ? locations.get(uuid) : undefined
        const matchingPads = record.type === 'net_conflict' && item.pos ? padsByPosition.get(coords(item.pos)) : undefined
        const indexed = exact ?? (matchingPads?.length === 1 ? matchingPads[0] : undefined)
        // Parity may include schematic-only objects and coordinates in the schematic coordinate system.
        const point = source === 'parity' ? indexed ?? (pcbParityTypes.has(record.type ?? '') ? item.pos : undefined) : item.pos ?? indexed
        if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return []
        return [{ x: point.x, y: point.y, uuid, layer: indexed?.layer, reference: indexed?.reference, pad: indexed?.pad,
          label: indexed?.label ?? item.description ?? record.type ?? 'PCB' }]
      }),
    }))
  })
}

/**
 * Properties panel — renders details about the currently selected ECAD item(s).
 *
 * The renderer reports `SelectionItem` unions (PCB footprint/pad/track/via,
 * schematic symbol/wire/bus/label/junction/no-connect/sheet) each carrying the
 * raw KiCad parse node as `.data`. This module pulls the useful subset out of
 * each shape and paints a consistent label/value grid.
 *
 * Layout follows `theme.ts` tokens so the panel inherits light/dark behaviour.
 * It expects a parent that already constrains width (typically 240–280 px),
 * so this component only defines internal stacking and row geometry.
 */
import { createElement, type CSSProperties, type ReactNode } from 'react'
import type { SelectionItem } from './model.js'
import { C, MONO, MONO_TEXT, MUTED, R, SECTION_TITLE } from './theme.js'

/** How many decimal places to keep on mm coordinates / sizes. */
const PRECISION = 3

const PANEL: CSSProperties = {
  display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0,
  border: `1px solid ${C.border}`, borderRadius: R.lg, background: C.base,
  overflow: 'hidden',
}
const PANEL_SCROLL: CSSProperties = {
  flex: '1 1 0', overflowY: 'auto', overflowX: 'hidden',
  padding: '10px 12px',
}
const GROUP: CSSProperties = { marginBottom: 14, display: 'flex', flexDirection: 'column', gap: 4 }
const ROW: CSSProperties = {
  display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0,
}
const LABEL: CSSProperties = {
  flex: '0 0 auto', width: 92, fontSize: 10, color: C.text3,
  textTransform: 'capitalize', whiteSpace: 'nowrap',
}
const VALUE: CSSProperties = {
  ...MONO_TEXT, flex: '1 1 0', minWidth: 0, fontSize: 11, color: C.text,
  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
}
const VALUE_WRAP: CSSProperties = { ...VALUE, whiteSpace: 'normal', lineHeight: 1.5 }
const HEADER: CSSProperties = {
  fontSize: 13, fontWeight: 600, color: C.text, margin: 0, padding: '4px 0 2px',
  borderBottom: `1px solid ${C.borderSoft}`, marginBottom: 6,
}
const HEADER_SUB: CSSProperties = {
  fontSize: 10, color: C.text3, fontWeight: 400, marginBottom: 4,
}
const EMPTY: CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  padding: '24px 16px', color: C.text3, fontSize: 11, textAlign: 'center',
  lineHeight: 1.6,
}

function n3(n: number): string {
  if (!Number.isFinite(n)) return String(n)
  return n.toFixed(PRECISION)
}

/**
 * Format an `I_At`-like position. The KiCad parser exposes `at.position.x/y`
 * with optional `at.rotation`; a few track/via types put coordinates directly
 * under `at`. Either shape is accepted.
 */
function coordText(at?: { position?: { x?: number; y?: number }; x?: number; y?: number }): string {
  if (at === undefined) return '—'
  if (at.position !== undefined) {
    return `${n3(at.position.x ?? 0)}, ${n3(at.position.y ?? 0)}`
  }
  return `${n3(at.x ?? 0)}, ${n3(at.y ?? 0)}`
}

function rotOf(at?: { position?: { x?: number; y?: number }; rotation?: number }): number {
  return at?.rotation ?? 0
}

function sectionTitle(text: string): ReactNode {
  return createElement('div', { style: SECTION_TITLE }, text)
}

function row(label: string, value: string, wrap = false): ReactNode {
  const valueStyle = wrap ? VALUE_WRAP : VALUE
  return createElement('div', { style: ROW, key: label },
    createElement('div', { style: LABEL }, label),
    createElement('div', { style: valueStyle, title: value }, value || '—'),
  )
}

function group(title: string, rows_: ReactNode[]): ReactNode {
  return createElement('div', { style: GROUP, key: title }, sectionTitle(title), ...rows_)
}

/** Wrap a value in monospace so long paths and UUIDs stay legible. */
function mono(text: string): ReactNode {
  return createElement('span', { style: { fontFamily: MONO } }, text)
}

// ---- PCB footprints ----------------------------------------------------------

function pcbFootprintPanel(item: Extract<SelectionItem, { kind: 'pcb-footprint' }>): ReactNode[] {
  const fp = item.data
  const at = fp.at
  const rot = rotOf(at)
  const posX = at?.position?.x ?? 0
  const posY = at?.position?.y ?? 0
  const isMirror = rot > 180 || fp.layer?.toLowerCase() === 'b.courtyard'
  const propRows: ReactNode[] = []
  if (fp.properties !== undefined) {
    for (const [k, v] of Object.entries(fp.properties)) {
      if (v) propRows.push(row(k, String(v), true))
    }
  }
  return [
    createElement('h3', { style: HEADER, key: 'hdr' }, item.reference || mono(fp.library_link ?? item.id)),
    createElement('div', { style: HEADER_SUB, key: 'sub' }, mono(fp.library_link ?? '')),
    group('Basic properties', [
      row('X', `${n3(posX)} mm`),
      row('Y', `${n3(posY)} mm`),
      row('Rotation', `${n3(rot)}°`),
      row('Mirror', isMirror ? 'Yes' : 'No'),
      row('Layer', fp.layer ?? '—'),
    ]),
    group('Instance properties', [
      row('Reference', item.reference || '—'),
      row('Value', item.value || '—'),
      row('Locked', fp.locked ? 'Yes' : 'No'),
      row('Placed', fp.placed ? 'Yes' : 'No'),
    ]),
    group('Body', [
      row('Pads', String(fp.pads?.length ?? 0)),
      row('Models', String(fp.models?.length ?? 0)),
      row('Tags', fp.tags || '—', true),
    ]),
    ...(propRows.length > 0 ? [group('Custom properties', propRows)] : []),
  ]
}

// ---- PCB pads ----------------------------------------------------------------

function pcbPadPanel(item: Extract<SelectionItem, { kind: 'pcb-pad' }>): ReactNode[] {
  const pad = item.data
  const at = pad.at
  return [
    createElement('h3', { style: HEADER, key: 'hdr' }, `${item.reference} · Pad ${pad.number}`),
    group('Basic properties', [
      row('X', `${n3(at?.position?.x ?? 0)} mm`),
      row('Y', `${n3(at?.position?.y ?? 0)} mm`),
      row('Shape', pad.shape),
      row('Size', `${n3(pad.size?.x ?? 0)} × ${n3(pad.size?.y ?? 0)} mm`),
      row('Layers', (pad.layers ?? []).join(', ') || '—'),
    ]),
    group('Drill & net', [
      row('Type', pad.type),
      row('Drill', pad.drill?.diameter !== undefined ? `${n3(pad.drill.diameter)} mm` : '—'),
      row('Net', pad.net !== undefined ? `${pad.net.name} (#${pad.net.number})` : '—'),
    ]),
    group('Electrical', [
      row('Pin function', pad.pinfunction || '—'),
      row('Pin type', pad.pintype || '—'),
      row('Thermal width', `${n3(pad.thermal_width)} mm`),
      row('Thermal gap', `${n3(pad.thermal_gap)} mm`),
    ]),
  ]
}

// ---- PCB tracks (lines / arcs) -----------------------------------------------

function pcbTrackPanel(item: Extract<SelectionItem, { kind: 'pcb-track' }>): ReactNode[] {
  const seg = item.data
  const isArc = 'mid' in seg
  return [
    createElement('h3', { style: HEADER, key: 'hdr' }, isArc ? 'Arc' : 'Track'),
    group('Basic properties', [
      row('Net', item.netName ?? '—'),
      row('Layer', seg.layer),
      row('Width', `${n3(seg.width)} mm`),
      row('Start', `${n3(seg.start.x)}, ${n3(seg.start.y)}`),
      row('End', `${n3(seg.end.x)}, ${n3(seg.end.y)}`),
      ...(isArc ? [row('Mid', `${n3((seg as { mid?: { x: number; y: number } }).mid?.x ?? 0)}, ${n3((seg as { mid?: { x: number; y: number } }).mid?.y ?? 0)}`)] : []),
    ]),
  ]
}

// ---- PCB vias ----------------------------------------------------------------

function pcbViaPanel(item: Extract<SelectionItem, { kind: 'pcb-via' }>): ReactNode[] {
  const via = item.data
  return [
    createElement('h3', { style: HEADER, key: 'hdr' }, 'Via'),
    group('Basic properties', [
      row('Net', item.netName ?? '—'),
      row('Type', via.type),
      row('X', `${n3(via.at?.position?.x ?? 0)} mm`),
      row('Y', `${n3(via.at?.position?.y ?? 0)} mm`),
    ]),
    group('Dimensions', [
      row('Size', `${n3(via.size)} mm`),
      row('Drill', `${n3(via.drill)} mm`),
      row('Layers', (via.layers ?? []).join(' — ') || '—'),
    ]),
  ]
}

// ---- Schematic symbols -------------------------------------------------------

function schematicSymbolPanel(item: Extract<SelectionItem, { kind: 'sch-symbol' }>): ReactNode[] {
  const sym = item.data
  const at = sym.at
  const posX = at?.position?.x ?? 0
  const posY = at?.position?.y ?? 0
  const rot = rotOf(at)
  const mirror = sym.mirror
  const props = sym.properties ?? []
  const propRows = props.map(p => row(p.name || 'Property', p.text || '—', true))
  return [
    createElement('h3', { style: HEADER, key: 'hdr' }, item.reference || mono(sym.lib_id ?? item.id)),
    group('Basic properties', [
      row('X', `${n3(posX)}`),
      row('Y', `${n3(posY)}`),
      row('Rotation', `${n3(rot)}°`),
      row('Mirror', mirror ? `Axis ${mirror}` : 'No'),
    ]),
    group('Instance properties', [
      row('Library link', sym.lib_id ?? '—'),
      row('Unit', String(sym.unit ?? 1)),
      row('In BOM', sym.in_bom ? 'Yes' : 'No'),
      row('On board', sym.on_board ? 'Yes' : 'No'),
      row('DNP', sym.dnp ? 'Yes' : 'No'),
    ]),
    group('Footprint & value', [
      row('Reference', item.reference || '—'),
      row('Value', item.value || '—'),
    ]),
    ...(propRows.length > 0 ? [group('Symbol properties', propRows)] : []),
  ]
}

// ---- Schematic wires / buses --------------------------------------------------

function schematicWirePanel(item: Extract<SelectionItem, { kind: 'sch-wire' | 'sch-bus' }>): ReactNode[] {
  const pts = item.data.pts ?? []
  const strokeW = item.data.stroke?.width
  const firstP = pts[0]
  const lastP = pts[pts.length - 1]
  return [
    createElement('h3', { style: HEADER, key: 'hdr' }, item.kind === 'sch-wire' ? 'Wire' : 'Bus'),
    group('Geometry', [
      row('Points', String(pts.length)),
      row('Width', strokeW !== undefined ? `${n3(strokeW)}` : '—'),
      ...(firstP !== undefined ? [row('First pt', `${n3(firstP.x)}, ${n3(firstP.y)}`)] : []),
      ...(lastP !== undefined && pts.length > 1 ? [row('Last pt', `${n3(lastP.x)}, ${n3(lastP.y)}`)] : []),
    ]),
  ]
}

// ---- Schematic labels --------------------------------------------------------

function schematicLabelPanel(item: Extract<SelectionItem, { kind: 'sch-label' }>): ReactNode[] {
  const at = item.data.at
  const posX = at?.position?.x ?? 0
  const posY = at?.position?.y ?? 0
  const rot = rotOf(at)
  const shape = (item.data as { shape?: string }).shape
  return [
    createElement('h3', { style: HEADER, key: 'hdr' }, 'Label'),
    group('Basic properties', [
      row('Text', item.text, true),
      row('X', `${n3(posX)}`),
      row('Y', `${n3(posY)}`),
      row('Rotation', `${n3(rot)}°`),
      row('Shape', shape ?? '—'),
    ]),
  ]
}

// ---- Schematic junctions / no-connects ---------------------------------------

function schematicDotPanel(
  label: string,
  data: Extract<SelectionItem, { kind: 'sch-junction' | 'sch-no-connect' }>['data'],
): ReactNode[] {
  const at = data.at
  const diameter = 'diameter' in data ? (data as { diameter?: number }).diameter : undefined
  return [
    createElement('h3', { style: HEADER, key: 'hdr' }, label),
    group('Basic properties', [
      row('X', `${n3(at?.position?.x ?? 0)}`),
      row('Y', `${n3(at?.position?.y ?? 0)}`),
      ...(diameter !== undefined ? [row('Diameter', `${n3(diameter)}`)] : []),
    ]),
  ]
}

// ---- Schematic hierarchical sheets -------------------------------------------

function schematicSheetPanel(item: Extract<SelectionItem, { kind: 'sch-sheet' }>): ReactNode[] {
  const sh = item.data
  const at = sh.at
  const props = sh.properties ?? []
  const propRows = props.map(p => row(p.name || 'Property', p.text || '—', true))
  return [
    createElement('h3', { style: HEADER, key: 'hdr' }, item.name || mono(sh.uuid ?? item.id)),
    group('Basic properties', [
      row('X', `${n3(at?.position?.x ?? 0)}`),
      row('Y', `${n3(at?.position?.y ?? 0)}`),
      row('Width', `${n3(sh.size?.x ?? 0)}`),
      row('Height', `${n3(sh.size?.y ?? 0)}`),
    ]),
    group('Sheet', [
      row('File', item.sheetFile || '—', true),
      row('In BOM', sh.in_bom ? 'Yes' : 'No'),
      row('On board', sh.on_board ? 'Yes' : 'No'),
      row('DNP', sh.dnp ? 'Yes' : 'No'),
      row('Pins', String(sh.pins?.length ?? 0)),
    ]),
    ...(propRows.length > 0 ? [group('Sheet properties', propRows)] : []),
  ]
}

// ---- Dispatcher --------------------------------------------------------------

function renderItem(item: SelectionItem): ReactNode[] {
  switch (item.kind) {
    case 'pcb-footprint': return pcbFootprintPanel(item)
    case 'pcb-pad': return pcbPadPanel(item)
    case 'pcb-track': return pcbTrackPanel(item)
    case 'pcb-via': return pcbViaPanel(item)
    case 'sch-symbol': return schematicSymbolPanel(item)
    case 'sch-wire':
    case 'sch-bus': return schematicWirePanel(item)
    case 'sch-label': return schematicLabelPanel(item)
    case 'sch-junction': return schematicDotPanel('Junction', item.data)
    case 'sch-no-connect': return schematicDotPanel('No-Connect', item.data)
    case 'sch-sheet': return schematicSheetPanel(item)
    default: return [createElement('p', { style: { ...MUTED, margin: 0 } }, `Unknown item kind: ${(item as { kind: string }).kind}`)]
  }
}

/** Sidebar that shows properties of the currently selected ECAD item. */
export function PropertiesPanel({ selection, selectionKind }: {
  readonly selection?: readonly SelectionItem[]
  readonly selectionKind?: 'schematic' | 'pcb'
}): ReactNode {
  if (selection === undefined || selection.length === 0) {
    return createElement('div', { style: PANEL, 'data-hardware-properties': true },
      createElement('div', { style: EMPTY },
        createElement('span', null,
          '点击画布上的组件查看属性',
          createElement('br', null),
          createElement('span', { style: { color: C.text3, fontSize: 10 } },
            selectionKind === 'pcb'
              ? '支持 Footprint / Pad / Via / 走线'
              : selectionKind === 'schematic'
                ? '支持 Symbol / Wire / Label / Sheet'
                : '（仅在原理图 / PCB 视图可用）',
          ),
        ),
      ),
    )
  }
  if (selection.length > 1) {
    // Multi-select: one header + a condensed list of what was clicked.
    const lines: ReactNode[] = []
    for (const item of selection) {
      const kindLabel = item.kind.replace(/^(pcb|sch)-/, '')
      let id: string
      if ('reference' in item && typeof (item as { reference?: string }).reference === 'string') {
        id = (item as { reference: string }).reference
      } else if ('name' in item && typeof (item as { name?: string }).name === 'string') {
        id = (item as { name: string }).name
      } else {
        id = item.id
      }
      lines.push(row(kindLabel, id))
    }
    return createElement('div', { style: PANEL, 'data-hardware-properties': true },
      createElement('div', { style: PANEL_SCROLL },
        createElement('h3', { style: HEADER, key: 'hdr' }, `已选中 ${selection.length} 个对象`),
        group('列表', lines),
      ),
    )
  }
  const item = selection[0]!
  return createElement('div', { style: PANEL, 'data-hardware-properties': true },
    createElement('div', { style: PANEL_SCROLL },
      ...renderItem(item),
    ),
  )
}

/**
 * KiCad adapter.
 *
 * Components come from `kicad-cli sch export bom`, not from parsing the schematic
 * here. That is a deliberate choice rather than a shortcut: the CLI already owns
 * the three decisions this adapter must not get wrong — what `in_bom` excludes,
 * which symbols are DNP, and how a multi-unit symbol is collapsed into one
 * physical part — and the Host has no viewer file source to run
 * `buildProjectModel()` against. Property-name mapping stays in this file either
 * way; nothing KiCad-shaped escapes it.
 *
 * Positions come from `kicad-cli pcb export pos`, the same export the ordering
 * path already used.
 *
 * @module
 */

import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { groupBomRows, parseCsv } from '../../bom-csv'
import { descriptionFields, manufacturerFields, mpnFields } from '../../bom-rows'
import type { AdapterCall, AdapterProject, EdaAdapter } from '../adapter'
import type { DesignAttributes } from '../model'
import { hash64 } from '../normalize'
import type { BoardPosition } from '../order'
import type { ExtractResult, ExtractedComponent } from '../reconcile'

const run = promisify(execFile)

/** Everything KiCad is asked for, in one place: the export and the reader agree. */
const EXTRA_FIELDS = [...mpnFields, ...manufacturerFields, ...descriptionFields, 'Huaqiu PN', '华秋料号']
const BOM_FIELDS = ['Reference', 'Value', 'Footprint', 'QUANTITY', 'DNP', ...EXTRA_FIELDS]
const BOM_LABELS = ['Refs', 'Value', 'Footprint', 'Qty', 'DNP', ...EXTRA_FIELDS]

/** The slice of the hardware service this adapter needs. */
export interface KicadInstallation {
  installations(): { kicad?: { cli?: string } }
}

export class KicadAdapter implements EdaAdapter {
  readonly id = 'kicad'

  constructor(private readonly service: KicadInstallation) {}

  private cli(): string {
    const cli = this.service.installations().kicad?.cli
    if (cli === undefined || cli === '') {
      throw new Error('Configure KiCad in Settings → Hardware to read the design BOM.')
    }
    return cli
  }

  /** Run one `kicad-cli` export into a temporary file and return its text. */
  private async export(source: string, kind: 'bom' | 'positions', call?: AdapterCall): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), 'huaqiu-bom-'))
    try {
      const output = join(directory, 'export.csv')
      const args = kind === 'bom'
        ? ['sch', 'export', 'bom', '--fields', BOM_FIELDS.join(','), '--labels', BOM_LABELS.join(',')]
        : ['pcb', 'export', 'pos', '--format', 'csv', '--units', 'mm', '--side', 'both']
      await run(this.cli(), [...args, '--output', output, source], {
        windowsHide: true,
        timeout: 90_000,
        ...(call?.signal === undefined ? {} : { signal: call.signal }),
      })
      return await readFile(output, 'utf8')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }

  async extractComponents(project: AdapterProject, call?: AdapterCall): Promise<ExtractResult> {
    const schematic = project.rootSheet?.path ?? project.schematic?.path
    if (schematic === undefined) {
      // Nothing to read is not the same as "the design is empty"; `complete: false`
      // keeps reconciliation from archiving a BOM that is still valid.
      return { components: [], designFingerprint: hash64(`none:${project.path}`), extractedAt: new Date().toISOString(), complete: false }
    }
    const text = await this.export(schematic, 'bom', call)
    return {
      components: componentsFromCsv(text),
      // The fingerprint is over the exported table, so it changes exactly when the
      // BOM would change. A whitespace edit in the schematic does not churn it.
      designFingerprint: hash64(`${schematic}\n${text}`),
      extractedAt: new Date().toISOString(),
      complete: text.trim() !== '',
    }
  }

  async extractPositions(
    project: AdapterProject,
    board?: string,
    call?: AdapterCall,
  ): Promise<BoardPosition[]> {
    const target = board ?? project.defaultBoard ?? project.boards?.[0]?.path
    if (target === undefined) return []
    return positionsFromCsv(await this.export(target, 'positions', call))
  }
}

/** Turn a KiCad BOM export into one neutral component per designator. */
export function componentsFromCsv(text: string): ExtractedComponent[] {
  const components: ExtractedComponent[] = []
  for (const row of groupBomRows(parseCsv(text))) {
    const mpn = firstField(row.fields, mpnFields)
    const manufacturer = firstField(row.fields, manufacturerFields)
    const description = firstField(row.fields, descriptionFields) ?? row.value
    const properties: Record<string, string> = {}
    for (const [name, value] of Object.entries(row.fields)) {
      if (mpnFields.includes(name) || manufacturerFields.includes(name) || descriptionFields.includes(name)) continue
      properties[name] = value
    }
    const datasheet = properties.Datasheet ?? properties.datasheet
    // A grouped BOM row covers several references; the BOM is per physical part, so
    // each designator becomes its own component with a quantity of one.
    row.references.forEach((designator, index) => {
      const attributes: DesignAttributes = {
        designator: designator.trim(),
        value: row.value,
        footprint: row.footprint,
        description,
        ...(mpn === undefined ? {} : { mpn }),
        ...(manufacturer === undefined ? {} : { manufacturer }),
        ...(datasheet === undefined ? {} : { datasheet }),
        properties,
        dnp: row.dnp,
        qtyPerAssembly: 1,
      }
      components.push({
        attributes,
        adapterMetadata: { adapter: 'kicad', identity: { row: String(index), references: row.references.join(',') } },
      })
    })
  }
  return components
}

/** `kicad-cli pcb export pos` text → neutral positions with numeric coordinates. */
export function positionsFromCsv(text: string): BoardPosition[] {
  const lines = text.split(/\r?\n/u).filter(line => line.trim() !== '')
  const header = lines.shift()
  if (header === undefined) return []
  const columns = parseCsv(header)[0]?.map(cell => cell.trim().toLowerCase()) ?? []
  const column = (name: string): number => columns.indexOf(name)
  const refIndex = column('ref')
  const xIndex = column('posx')
  const yIndex = column('posy')
  const rotationIndex = column('rot')
  const sideIndex = column('side')
  if (refIndex === -1 || xIndex === -1 || yIndex === -1) return []
  const positions: BoardPosition[] = []
  for (const line of lines) {
    const cells = parseCsv(line)[0] ?? []
    const designator = (cells[refIndex] ?? '').trim()
    if (designator === '') continue
    const x = Number((cells[xIndex] ?? '').replace(/mm$/u, ''))
    const y = Number((cells[yIndex] ?? '').replace(/mm$/u, ''))
    const rotation = Number(cells[rotationIndex] ?? '0')
    const side = (cells[sideIndex] ?? '').trim()
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    positions.push({
      designator,
      x,
      y,
      rotation: Number.isFinite(rotation) ? rotation : 0,
      ...(side === '' ? {} : { side: side.toLowerCase().startsWith('b') ? 'B' : 'T' }),
    })
  }
  return positions
}

function firstField(fields: Record<string, string>, names: readonly string[]): string | undefined {
  for (const name of names) {
    const value = fields[name]
    if (value !== undefined && value !== '') return value
  }
  return undefined
}

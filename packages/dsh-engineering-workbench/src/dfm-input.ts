/**
 * Source classification for DFM workbench inputs.
 *
 * KiCad project discovery lists `.kicad_pcb` boards only; AD `.PcbDoc`, Allegro
 * `.brd` and existing Gerber directories/archives arrive as a navigation hint
 * (`params.path` / `params.source`) or a non-KiCad selection and are routed by
 * format rather than being dropped by the KiCad board matcher.
 */
import type { DfmExportSource } from '../../dsh-hardware-ui/src/client/transport'

const SOURCES: readonly DfmExportSource[] = ['kicad', 'altium', 'allegro', 'gerber']

export function isDfmExportSource(value: unknown): value is DfmExportSource {
  return typeof value === 'string' && (SOURCES as readonly string[]).includes(value)
}

/**
 * True when a hint path names a non-KiCad input directly (AD/Allegro PCB or a
 * Gerber zip), so it must not be required to appear in the KiCad board list.
 */
export function isDirectDfmHintPath(path: string | undefined): boolean {
  if (path === undefined || path.trim() === '') return false
  const lower = path.toLowerCase()
  // `.kicad_pcb` is longer than a plain extension; never let the folder heuristic
  // treat a KiCad board as a Gerber directory that skips project board matching.
  if (lower.endsWith('.kicad_pcb')) return false
  return lower.endsWith('.pcbdoc') || lower.endsWith('.brd') || lower.endsWith('.zip') || !/\.[a-z0-9]{2,6}$/i.test(lower)
}

/** Classify one resolved or workspace-relative input path into a DFM source. */
export function classifyDfmInput(path: string, sourceHint?: unknown): DfmExportSource {
  if (isDfmExportSource(sourceHint)) return sourceHint
  const lower = path.toLowerCase()
  if (lower.endsWith('.kicad_pcb')) return 'kicad'
  if (lower.endsWith('.pcbdoc')) return 'altium'
  if (lower.endsWith('.brd')) return 'allegro'
  return 'gerber'
}

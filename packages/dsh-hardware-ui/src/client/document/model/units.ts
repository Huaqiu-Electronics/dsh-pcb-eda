/**
 * Units and the viewer's millimetre convention.
 *
 * §5.7 of the 3D/SolidCraft task is the requirement this module exists for, and
 * it is a correctness requirement rather than a cosmetic one:
 *
 * - STEP and 3MF may declare their unit; glTF's specification fixes it at
 *   metres; STL and OBJ carry none at all.
 * - The viewer draws in millimetres so one model can be compared with the next,
 *   but "unknown" must stay unknown. Scaling an unreferenced STL by 1 is honest;
 *   calling it millimetres is not, and the status line says so.
 * - Nothing here rewrites geometry. A known unit becomes one uniform scale on
 *   the container the adapter returns, which is the cheapest transform that
 *   cannot introduce the precision errors a per-vertex rewrite would.
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/model/units
 */

import type { ModelUnit } from './types.js'

/** Millimetres per unit, for the units CAD and 3D-printing files actually use. */
const MM_PER_UNIT: Readonly<Record<Exclude<ModelUnit, 'unknown'>, number>> = Object.freeze({
  mm: 1,
  cm: 10,
  m: 1000,
  in: 25.4,
  ft: 304.8,
  um: 0.001,
})

/**
 * Normalise a unit spelling to the viewer's vocabulary.
 *
 * Formats spell the same unit differently — 3MF uses `millimeter`, glTF's spec
 * says `metre`, AMF says `micron` — so the mapping is explicit and anything not
 * listed is unknown rather than guessed.
 * @param raw - the unit token as the file wrote it.
 * @returns the recognised unit, or `unknown` for anything else.
 */
export function normalizeUnit(raw: string | undefined): ModelUnit {
  if (raw === undefined) return 'unknown'
  switch (raw.trim().toLowerCase()) {
    case 'mm':
    case 'millimeter':
    case 'millimetre':
    case 'millimeters':
    case 'millimetres':
      return 'mm'
    case 'cm':
    case 'centimeter':
    case 'centimetre':
      return 'cm'
    case 'm':
    case 'meter':
    case 'metre':
    case 'meters':
    case 'metres':
      return 'm'
    case 'in':
    case 'inch':
    case 'inches':
      return 'in'
    case 'ft':
    case 'foot':
    case 'feet':
      return 'ft'
    case 'um':
    case 'micron':
    case 'micrometer':
    case 'micrometre':
      return 'um'
    default:
      return 'unknown'
  }
}

/**
 * Scale factor that brings one unit to millimetres.
 * @param unit - a recognised unit, or `unknown`.
 * @returns millimetres per unit, or 1 when the unit is unknown (no scaling, no claim).
 */
export function millimetresPerUnit(unit: ModelUnit): number {
  return unit === 'unknown' ? 1 : MM_PER_UNIT[unit]
}

/**
 * Should the viewer scale this model, and by how much?
 * @param unit - the unit the adapter resolved.
 * @returns the factor to apply to the model container.
 */
export function viewerScale(unit: ModelUnit): number {
  return millimetresPerUnit(unit)
}

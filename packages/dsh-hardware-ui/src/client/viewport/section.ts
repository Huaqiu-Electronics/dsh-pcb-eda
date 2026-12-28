import { Box3, Plane, Vector3 } from 'three'

/** Axis a section plane is perpendicular to. */
export type SectionAxis = 'x' | 'y' | 'z'

export const SECTION_AXES: readonly SectionAxis[] = ['x', 'y', 'z']

export interface SectionState {
  axis: SectionAxis | null
  /** Slider position 0..100 across the content bounds along the cut axis. */
  percent: number
  /** Keep the other half of the model. */
  flipped: boolean
}

const AXIS_NORMALS: Record<SectionAxis, [number, number, number]> = {
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1],
}

/**
 * Build the clipping plane for an axis-aligned section cut.
 *
 * The plane normal points along `axis` (negated when `flipped`), and its
 * position is `percent` (0..100) of the content bounds projected on that
 * normal. Three keeps the side where `normal · p + constant >= 0`; shifting
 * the constant therefore slides the cut through the model.
 */
export function computeSectionPlane(
  bounds: Box3,
  axis: SectionAxis,
  percent: number,
  flipped = false,
  target = new Plane(),
): Plane {
  const [nx, ny, nz] = AXIS_NORMALS[axis]
  const normal = new Vector3(nx, ny, nz)
  if (flipped) normal.negate()

  let lo = Infinity
  let hi = -Infinity
  for (const x of [bounds.min.x, bounds.max.x]) {
    for (const y of [bounds.min.y, bounds.max.y]) {
      for (const z of [bounds.min.z, bounds.max.z]) {
        const d = x * normal.x + y * normal.y + z * normal.z
        if (d < lo) lo = d
        if (d > hi) hi = d
      }
    }
  }

  const t = Math.min(1, Math.max(0, percent / 100))
  const offset = lo + (hi - lo) * t
  target.normal.copy(normal)
  target.constant = -offset
  return target
}
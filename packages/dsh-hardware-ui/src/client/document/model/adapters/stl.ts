/**
 * STL adapter — the 3D-printing interchange format, binary and ASCII.
 *
 * `STLLoader.parse` accepts an `ArrayBuffer` and decides binary versus ASCII
 * itself: it reads the triangle count at offset 80 and compares it with the
 * expected length, then falls back to looking for the `solid` keyword. Both
 * spellings of the task's P0 requirement (§2.1) therefore take the same path.
 *
 * Units are the honest gap: STL has no unit field and no convention. The model
 * is shown at its own scale and the status line says the unit is unknown, which
 * is what §5.7 asks for instead of quietly assuming millimetres.
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/model/adapters/stl
 */

import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { DocumentRenderError } from '../../mount.js'
import { disposerFor, importedMaterial, summarize, toArrayBuffer } from '../mesh.js'
import type { ModelFormatAdapter, ModelLoadResult, ModelSource } from '../types.js'
import { Group, Mesh } from 'three'

export const stlAdapter: ModelFormatAdapter = {
  id: 'stl',
  extensions: ['stl'],
  label: 'STL',
  async load(source: ModelSource): Promise<ModelLoadResult> {
    let geometry
    try {
      geometry = new STLLoader().parse(toArrayBuffer(source.bytes))
    } catch (error) {
      throw new DocumentRenderError('parse', error instanceof Error ? error.message : String(error))
    }
    const position = geometry.getAttribute('position')
    if (position === undefined || (position.count ?? 0) === 0) {
      throw new DocumentRenderError('parse', 'no triangles')
    }
    if (geometry.getAttribute('normal') === undefined) geometry.computeVertexNormals()
    // Binary STL may carry per-face colours; honour them when present.
    const vertexColors = geometry.getAttribute('color') !== undefined
    const group = new Group()
    group.add(new Mesh(geometry, importedMaterial(vertexColors)))
    return {
      object: group,
      format: 'stl',
      metadata: { units: 'unknown', unitSource: 'unknown', ...summarize(group), warnings: [] },
      dispose: disposerFor(group),
    }
  },
}

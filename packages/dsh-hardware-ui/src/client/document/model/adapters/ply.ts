/**
 * PLY adapter — polygon meshes, ASCII and binary, with vertex colours when the
 * file carries them.
 *
 * PLY is the P2 "if practical" format. `PLYLoader` ships with the installed
 * Three.js and returns a `BufferGeometry` whose `color` attribute holds the
 * per-vertex colours a scanned or printed mesh usually carries, so supporting it
 * costs one wrapper and delivers the requirement with no new dependency.
 *
 * PLY declares no unit, so the unit stays unknown (§5.7).
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/model/adapters/ply
 */

import { Group, Mesh } from 'three'
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js'
import { DocumentRenderError } from '../../mount.js'
import { disposerFor, importedMaterial, summarize, toArrayBuffer } from '../mesh.js'
import type { ModelFormatAdapter, ModelLoadResult, ModelSource } from '../types.js'

export const plyAdapter: ModelFormatAdapter = {
  id: 'ply',
  extensions: ['ply'],
  label: 'PLY',
  async load(source: ModelSource): Promise<ModelLoadResult> {
    let geometry
    try {
      geometry = new PLYLoader().parse(toArrayBuffer(source.bytes))
    } catch (error) {
      throw new DocumentRenderError('parse', error instanceof Error ? error.message : String(error))
    }
    const position = geometry.getAttribute('position')
    if (position === undefined || (position.count ?? 0) === 0) {
      throw new DocumentRenderError('parse', 'no vertices in this PLY')
    }
    // A point cloud alone cannot be shaded; the loader leaves normals out when the
    // file has faces only as indices, so compute them when they are missing.
    if (geometry.getAttribute('normal') === undefined) geometry.computeVertexNormals()
    const vertexColors = geometry.getAttribute('color') !== undefined
    const group = new Group()
    group.add(new Mesh(geometry, importedMaterial(vertexColors)))
    return {
      object: group,
      format: 'ply',
      metadata: { units: 'unknown', unitSource: 'unknown', ...summarize(group), warnings: [] },
      dispose: disposerFor(group),
    }
  },
}

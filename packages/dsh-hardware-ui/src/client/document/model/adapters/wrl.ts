/**
 * VRML 2.0 adapter — `.wrl` models, including the legacy KiCad 3D shapes.
 *
 * Three.js ships `VRMLLoader`, so no extra dependency is needed. KiCad's
 * `.wrl` convention is one VRML unit = 0.1 inch (2.54 mm) with Z up, matching
 * the legacy 3D cache exporter; models are therefore scaled uniformly into the
 * viewer's millimetre convention and treated as Z-up.
 *
 * VRML can name external textures through `ImageTexture`. A document must never
 * reach the network on its own, so the loader runs with a `LoadingManager` that
 * allows embedded `data:` images and replaces every other URL with a 1x1
 * transparent pixel. Geometry and colours still render; external texture files
 * are simply not fetched.
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/model/adapters/wrl
 */

import { LoadingManager } from 'three'
import { VRMLLoader } from 'three/addons/loaders/VRMLLoader.js'
import { DocumentRenderError } from '../../mount.js'
import { decodeText } from '../companions.js'
import { disposerFor, hasGeometry, summarize } from '../mesh.js'
import type { ModelFormatAdapter, ModelLoadResult, ModelSource } from '../types.js'

/** Legacy KiCad VRML unit: 1 unit = 0.1 inch = 2.54 mm. */
export const VRML_UNIT_MM = 2.54

/** Inline 1x1 transparent PNG used to neutralise external texture references. */
const EMPTY_TEXTURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

/** A manager that never lets a document-triggered loader touch the network. */
function offlineManager(): LoadingManager {
  const manager = new LoadingManager()
  manager.setURLModifier(url => (/^data:/iu.test(url) ? url : EMPTY_TEXTURE))
  return manager
}

export const wrlAdapter: ModelFormatAdapter = {
  id: 'wrl',
  extensions: ['wrl'],
  label: 'VRML',
  async load(source: ModelSource): Promise<ModelLoadResult> {
    if (source.signal.aborted) throw new DocumentRenderError('aborted', 'render abandoned')

    let scene
    try {
      scene = new VRMLLoader(offlineManager()).parse(decodeText(source.bytes), '')
    } catch (error) {
      if (error instanceof DocumentRenderError) throw error
      throw new DocumentRenderError('parse', error instanceof Error ? error.message : String(error))
    }

    if (source.signal.aborted) {
      disposerFor(scene)()
      throw new DocumentRenderError('aborted', 'render abandoned')
    }
    if (!hasGeometry(scene)) {
      disposerFor(scene)()
      throw new DocumentRenderError('parse', 'no mesh geometry in this WRL')
    }

    // KiCad's VRML exporter divides millimetres by 2.54; undo that here so the
    // model's bounds, grid and camera all share the viewer's millimetre scale.
    scene.scale.setScalar(VRML_UNIT_MM)

    return {
      object: scene,
      format: 'wrl',
      metadata: { units: 'mm', unitSource: 'format', ...summarize(scene), warnings: [] },
      dispose: disposerFor(scene),
    }
  },
}
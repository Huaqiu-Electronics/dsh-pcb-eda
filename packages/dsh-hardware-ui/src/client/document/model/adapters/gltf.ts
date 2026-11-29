/**
 * glTF 2.0 adapter — `.glb` (binary, resources embedded) and `.gltf` (JSON with
 * buffers and images beside it).
 *
 * glTF is the one format here whose linear unit is fixed by its specification:
 * metres. The model is therefore scaled once on its container so the viewer's
 * millimetre convention holds, and the status line reports `m` as a *format*
 * fact rather than a guess (§5.7).
 *
 * External resources are resolved through DSH's authorized read and published as
 * object URLs (§5.5). A `data:` URI is already embedded and is left to the
 * loader; an absolute or remote URL is not this document's to fetch and is left
 * alone too, so a model that references `https://…` shows whatever loaded
 * locally and reports the rest instead of reaching the network.
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/model/adapters/gltf
 */

import { Group } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { DocumentRenderError } from '../../mount.js'
import { createCompanions, decodeText, directoryOf, gltfResourceReferences } from '../companions.js'
import { disposerFor, hasGeometry, summarize, toArrayBuffer } from '../mesh.js'
import type { ModelFormatAdapter, ModelLoadResult, ModelSource } from '../types.js'

/** glTF's magic number: `glTF` little-endian. */
const GLB_MAGIC = 0x46546c67

/** True when the bytes are a binary glTF container rather than JSON text. */
export function isGlb(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false
  return (bytes[0] ?? 0) + ((bytes[1] ?? 0) << 8) + ((bytes[2] ?? 0) << 16) + ((bytes[3] ?? 0) << 24) === GLB_MAGIC
}

/** Trailing-slash base the loader concatenates a relative URI onto. */
function baseOf(path: string | undefined): string {
  if (path === undefined) return ''
  const directory = directoryOf(path)
  return directory === '' ? '' : `${directory}/`
}

/** Wrap `GLTFLoader.parse`'s callback API in a promise. */
function parseGltf(
  loader: GLTFLoader,
  data: ArrayBuffer | string,
  base: string,
): Promise<{ scene: Group }> {
  return new Promise((resolvePromise, reject) => {
    loader.parse(
      data,
      base,
      result => { resolvePromise({ scene: result.scene as Group }) },
      error => { reject(error instanceof Error ? error : new Error(String(error))) },
    )
  })
}

export const gltfAdapter: ModelFormatAdapter = {
  id: 'gltf',
  extensions: ['glb', 'gltf'],
  label: 'glTF',
  async load(source: ModelSource): Promise<ModelLoadResult> {
    const binary = isGlb(source.bytes)
    const companions = createCompanions({ path: source.path, read: source.readCompanion, signal: source.signal })
    const warnings: string[] = []
    let scene: Group

    try {
      let payload: ArrayBuffer | string
      if (binary) {
        payload = toArrayBuffer(source.bytes)
      } else {
        const text = decodeText(source.bytes)
        let json: unknown
        try {
          json = JSON.parse(text)
        } catch (error) {
          throw new DocumentRenderError('parse', `not valid glTF JSON: ${error instanceof Error ? error.message : String(error)}`)
        }
        for (const resource of gltfResourceReferences(json)) {
          const asset = await companions.readBytes(resource.reference)
          if (asset === undefined) {
            // A buffer is the geometry itself: without it there is no document to
            // show, and the loader's own failure for a truncated buffer is an
            // unreadable `RangeError`. Naming the file is the useful answer.
            if (resource.geometry) throw new DocumentRenderError('missing-companion', resource.reference)
            warnings.push(resource.reference)
            continue
          }
          companions.publish(asset)
        }
        payload = text
      }
      if (source.signal.aborted) throw new DocumentRenderError('aborted', 'render abandoned')
      const loaded = await parseGltf(new GLTFLoader(companions.manager), payload, baseOf(source.path))
      scene = loaded.scene
    } catch (error) {
      companions.dispose()
      if (error instanceof DocumentRenderError) throw error
      throw new DocumentRenderError('parse', error instanceof Error ? error.message : String(error))
    }

    if (!hasGeometry(scene)) {
      companions.dispose()
      throw new DocumentRenderError('parse', 'no mesh geometry in this glTF')
    }
    // Metres to millimetres is one exact factor of 1000 on the container.
    scene.scale.setScalar(1000)

    return {
      object: scene,
      format: binary ? 'glb' : 'gltf',
      metadata: { units: 'm', unitSource: 'format', ...summarize(scene), warnings },
      dispose: () => {
        disposerFor(scene)()
        companions.dispose()
      },
    }
  },
}

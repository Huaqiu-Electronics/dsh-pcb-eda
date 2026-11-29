/**
 * OBJ adapter, with its MTL and texture companions.
 *
 * OBJ itself is geometry-only text; everything that makes it presentable lives
 * beside it in a `.mtl` library and in the textures that library names. The task
 * (§5.4) is specific about how those are reached: resolve them relative to the
 * document, read them through DSH's authorized file access, and degrade with a
 * warning — never fail the document and never reach for a browser-side fetch of
 * a `file://` path or a duplicate file server.
 *
 * So the flow is: read the OBJ text, find its `mtllib` references, read each
 * library, publish every texture the library names as an object URL, and hand
 * `OBJLoader` a `LoadingManager` that answers from those URLs. A missing library
 * or texture leaves the geometry intact and adds one line to the status, which is
 * the "retain the available geometry" half of the same requirement.
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/model/adapters/obj
 */

import type { Group } from 'three'
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { DocumentRenderError } from '../../mount.js'
import {
  createCompanions, decodeText, directoryOf, mtlTextureReferences, objLibraryReferences, whenIdle,
} from '../companions.js'
import { disposerFor, hasGeometry, summarize } from '../mesh.js'
import type { ModelFormatAdapter, ModelLoadResult, ModelSource } from '../types.js'

/** Trailing-slash directory spelling the loaders concatenate onto a name. */
function baseOf(path: string | undefined): string {
  if (path === undefined) return ''
  const directory = directoryOf(path)
  return directory === '' ? '' : `${directory}/`
}

export const objAdapter: ModelFormatAdapter = {
  id: 'obj',
  extensions: ['obj'],
  label: 'OBJ',
  async load(source: ModelSource): Promise<ModelLoadResult> {
    const text = decodeText(source.bytes)
    const companions = createCompanions({ path: source.path, read: source.readCompanion, signal: source.signal })
    const warnings: string[] = []
    let object: Group

    try {
      let materials: ReturnType<MTLLoader['parse']> | undefined
      let textures = 0
      for (const reference of objLibraryReferences(text)) {
        const file = await companions.readBytes(reference)
        if (file === undefined) {
          // Named in the file, unreadable on disk: geometry survives, colour does not.
          warnings.push(reference)
          continue
        }
        const libraryText = decodeText(file.bytes)
        // Textures are resolved against the library, not against the OBJ — the
        // two are usually in the same folder, but that is not a rule OBJ states.
        for (const texture of mtlTextureReferences(libraryText)) {
          const asset = await companions.readBytes(texture, file.path)
          if (asset === undefined) {
            warnings.push(texture)
            continue
          }
          companions.publish(asset)
          textures += 1
        }
        const creator = new MTLLoader(companions.manager).parse(libraryText, baseOf(file.path))
        // Loads the maps through the manager now, so every texture is requested
        // against a URL this module has already published.
        creator.preload()
        materials = creator
      }

      // The view draws once, immediately after this returns, so the images have
      // to be decoded before that frame or the model appears untextured.
      if (textures > 0) await whenIdle(companions.manager)

      const loader = new OBJLoader(companions.manager)
      if (materials !== undefined) loader.setMaterials(materials)
      object = loader.parse(text)
    } catch (error) {
      companions.dispose()
      throw new DocumentRenderError('parse', error instanceof Error ? error.message : String(error))
    }

    if (!hasGeometry(object)) {
      companions.dispose()
      throw new DocumentRenderError('parse', 'no faces in this OBJ')
    }

    return {
      object,
      format: 'obj',
      metadata: { units: 'unknown', unitSource: 'unknown', ...summarize(object), warnings },
      dispose: () => {
        disposerFor(object)()
        companions.dispose()
      },
    }
  },
}

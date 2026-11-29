/**
 * 3MF adapter — the P0 additive-manufacturing format.
 *
 * **Why the Three.js loader.** `ThreeMFLoader` ships with the installed
 * `three@0.185.1`, parses from an `ArrayBuffer`, and covers the parts of the core
 * specification this product needs: the build items, their components and
 * component transforms, multiple objects, base materials with their colours, and
 * texture groups. That satisfies §5.3 without adding `lib3mf`: the task is
 * explicit that a maintained loader in the dependency we already ship wins over
 * a new wasm implementation, and that lib3mf is only justified by customer
 * models the loader cannot read.
 *
 * **What it does not do, stated rather than implied:** the loader does *not*
 * scale by the model's `unit` (it parses the attribute and never applies it), it
 * does not support implicit-function geometry beyond data-only parsing, and it
 * ignores production extensions that require a slicer. This adapter therefore
 * reads the unit from the package's own model XML and applies it as one scale on
 * the returned container — a display normalisation, not a geometry rewrite —
 * and reports the rest as a documented limitation (§5.3, format matrix).
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/model/adapters/threemf
 */

import { Group } from 'three'
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js'
import { unzipSync } from 'three/addons/libs/fflate.module.js'
import { DocumentRenderError } from '../../mount.js'
import { decodeText } from '../companions.js'
import { disposerFor, hasGeometry, summarize, toArrayBuffer } from '../mesh.js'
import type { ModelFormatAdapter, ModelLoadResult, ModelSource } from '../types.js'
import { normalizeUnit, viewerScale } from '../units.js'

/** What the package's model part says about itself. */
interface ModelDeclaration {
  readonly unit: string
  readonly title?: string
}

/**
 * Read `unit` and the title from the package's model XML.
 *
 * A 3MF package is a zip whose model part is named by `_rels/.rels`; in practice
 * every producer writes exactly one `*.model` part, so this reads that one and
 * gives up gracefully (unknown unit, no title) when the package is unusual —
 * the geometry still comes from the loader, which does its own rels lookup.
 * @param bytes - the whole package.
 * @returns the declared unit (3MF defaults to millimetre) and the title.
 */
export function readModelDeclaration(bytes: Uint8Array): ModelDeclaration {
  const files = unzipSync(bytes)
  const name = Object.keys(files).find(entry => entry.toLowerCase().endsWith('.model'))
  if (name === undefined) return { unit: 'millimeter' }
  const xml = decodeText(files[name] as Uint8Array)
  const unit = /<model\b[^>]*\bunit\s*=\s*"([^"]*)"/iu.exec(xml)?.[1] ?? 'millimeter'
  const title = /<metadata\b[^>]*\bname\s*=\s*"Title"[^>]*>([^<]*)</iu.exec(xml)?.[1]
  return { unit, ...(title === undefined || title.trim() === '' ? {} : { title: title.trim() }) }
}

export const threeMfAdapter: ModelFormatAdapter = {
  id: '3mf',
  extensions: ['3mf'],
  label: '3MF',
  async load(source: ModelSource): Promise<ModelLoadResult> {
    let declaration: ModelDeclaration
    try {
      declaration = readModelDeclaration(source.bytes)
    } catch (error) {
      throw new DocumentRenderError('parse', `not a 3MF package: ${error instanceof Error ? error.message : String(error)}`)
    }
    let object
    try {
      object = new ThreeMFLoader().parse(toArrayBuffer(source.bytes))
    } catch (error) {
      throw new DocumentRenderError('parse', error instanceof Error ? error.message : String(error))
    }
    if (!(object instanceof Group)) {
      // A single-part model comes back as one mesh; the adapter's contract is a
      // container either way, and a mesh has no `children` to report.
      const single = new Group()
      single.add(object)
      object = single
    }
    if (!hasGeometry(object)) throw new DocumentRenderError('parse', 'no mesh geometry in this 3MF package')

    const units = normalizeUnit(declaration.unit)
    // One transform on the container: geometry keeps the coordinates the file
    // wrote, and the viewer's millimetre convention is met by scale alone.
    object.scale.setScalar(viewerScale(units))

    return {
      object,
      format: '3mf',
      metadata: {
        units,
        unitSource: 'declared',
        ...(declaration.title === undefined ? {} : { title: declaration.title }),
        ...summarize(object),
        warnings: [],
      },
      dispose: disposerFor(object),
    }
  },
}

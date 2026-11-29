/**
 * AMF adapter — additive manufacturing's XML predecessor to 3MF.
 *
 * AMF is P2 ("evaluate and implement if a suitable maintained loader is
 * practical"). It is practical here: `AMFLoader` ships with the installed
 * Three.js and parses from an `ArrayBuffer`, handling both plain XML and the
 * zipped container some writers produce.
 *
 * Units are the one thing this adapter has to be careful about. The loader reads
 * the document's `<amf unit="…">` and scales the geometry to millimetres — but
 * only for the five spellings in its own table; any other value leaves the
 * geometry untouched. So this adapter reads the same attribute itself and says
 * what the result actually is: `mm` when the loader's conversion applied, and
 * "unknown" when it did not, instead of inheriting a claim the loader never
 * made (§5.7).
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/model/adapters/amf
 */

import { Group } from 'three'
import { AMFLoader } from 'three/addons/loaders/AMFLoader.js'
import { DocumentRenderError } from '../../mount.js'
import { decodeText } from '../companions.js'
import { disposerFor, hasGeometry, summarize, toArrayBuffer } from '../mesh.js'
import type { ModelFormatAdapter, ModelLoadResult, ModelSource } from '../types.js'

/**
 * The unit the AMF document declares, or undefined when it declares none.
 *
 * `unit` is an attribute of the root `<amf>` element, so the first match is the
 * document's own statement. Returned exactly as written, because the loader's
 * own lookup is case-sensitive.
 * @param text - the document as decoded text.
 * @returns the raw unit token, or undefined when the root declares none.
 */
export function amfUnitOf(text: string): string | undefined {
  const match = /<amf\b[^>]*\bunit\s*=\s*["']([^"']*)["']/iu.exec(text)
  return match?.[1]?.trim() || undefined
}

/**
 * Unit spellings `AMFLoader` actually converts, copied from its own
 * `loadDocumentScale` table (`AMFLoader.js:162-167`).
 *
 * The comparison is case-sensitive on purpose. The loader does a plain object
 * lookup, so `unit="Millimeter"` is *not* converted, and the AMF specification's
 * legal `centimeter` is not in the table either: reporting millimetres for
 * either file would be exactly the false claim §5.7 forbids.
 */
const CONVERTED_UNITS: ReadonlySet<string> = new Set(['millimeter', 'inch', 'feet', 'meter', 'micron'])

export const amfAdapter: ModelFormatAdapter = {
  id: 'amf',
  extensions: ['amf'],
  label: 'AMF',
  async load(source: ModelSource): Promise<ModelLoadResult> {
    // A zipped AMF hides its declaration inside the archive; the loader still
    // parses it, and this adapter then reports the unit as unknown rather than
    // claiming a conversion it could not verify.
    const zipped = source.bytes[0] === 0x50 && source.bytes[1] === 0x4b
    const declared = zipped ? undefined : amfUnitOf(decodeText(source.bytes))
    // The attribute's absence means millimetres both in the spec and in the
    // loader; a value the loader does not convert means the geometry is of no
    // known scale, whatever the file intended.
    const conversion = zipped ? false : CONVERTED_UNITS.has(declared ?? 'millimeter')

    let object
    try {
      object = new AMFLoader().parse(toArrayBuffer(source.bytes))
    } catch (error) {
      throw new DocumentRenderError('parse', error instanceof Error ? error.message : String(error))
    }
    if (object === null || object === undefined) {
      throw new DocumentRenderError('parse', 'no AMF document in this file')
    }
    const group = object instanceof Group ? object : new Group().add(object)
    if (!hasGeometry(group)) throw new DocumentRenderError('parse', 'no mesh geometry in this AMF')

    return {
      object: group,
      format: 'amf',
      metadata: {
        // The loader scaled a recognised unit to millimetres; anything else it
        // left alone, and the geometry is then of no known scale.
        units: conversion ? 'mm' : 'unknown',
        unitSource: conversion ? (declared === undefined ? 'format' : 'declared') : 'unknown',
        ...summarize(group),
        warnings: [],
      },
      dispose: disposerFor(group),
    }
  },
}

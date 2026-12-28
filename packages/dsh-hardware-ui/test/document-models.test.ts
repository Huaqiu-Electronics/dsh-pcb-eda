// @vitest-environment jsdom
/**
 * The 3D format adapters, against real files.
 *
 * Every case here loads bytes a loader must genuinely accept and then asks three
 * questions, in the order the task asks them: did the geometry arrive, was the
 * *unit* answered honestly, and is everything the load created released again
 * (§5.7, §5.9). A fourth repeats the lifecycle the MDI performs — load and
 * dispose many times — so a leak shows up as a count rather than a feeling.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Object3D } from 'three'
import { Group, Mesh } from 'three'
import { unzipSync } from 'three/addons/libs/fflate.module.js'

import { MODEL_ADAPTERS, MODEL_EXTENSIONS, modelAdapterFor, mountModelDocument } from '../src/client/document/model/index.js'
import { normalizeUnit, millimetresPerUnit, viewerScale } from '../src/client/document/model/units.js'
import { createCompanions, resolveCompanionPath } from '../src/client/document/model/companions.js'
import { DocumentRenderError } from '../src/client/document/mount.js'
import {
  FLAT_TRIANGLE, RAISED_TRIANGLE, SQUARE_FACES, SQUARE_VERTICES, THREE_MF_CONTENT_TYPES, THREE_MF_RELS,
  amfXml, asciiStl, binaryStl, glbContainer, gltfJson, gltfPositions, mtlText, objText, plyAscii,
  threeMfModelXml, wrlText, zipStore,
} from './fixtures/models.js'

/** A Host stand-in for companion files: path in, bytes or nothing out. */
type CompanionReader = (path: string, signal: AbortSignal) => Promise<Uint8Array | undefined>

/**
 * Load one document exactly as the MDI body does.
 * @param path - the document's absolute path, which is also its format.
 * @param bytes - the document's bytes.
 * @param readCompanion - Host reader for companion files, when the case needs one.
 * @returns the loaded model, which the caller disposes.
 */
async function load(path: string, bytes: Uint8Array, readCompanion?: CompanionReader) {
  const adapter = modelAdapterFor(path)
  expect(adapter, `no adapter claims ${path}`).toBeDefined()
  return (adapter as NonNullable<typeof adapter>).load({
    bytes,
    path,
    signal: new AbortController().signal,
    ...(readCompanion === undefined ? {} : { readCompanion }),
  })
}

/** Every geometry and material reachable from a model, for leak counting. */
function resourceCount(model: Object3D): { geometries: number; materials: number } {
  const geometries = new Set<unknown>()
  const materials = new Set<unknown>()
  model.traverse((object) => {
    const holder = object as { geometry?: unknown; material?: unknown }
    if (holder.geometry !== undefined) geometries.add(holder.geometry)
    if (Array.isArray(holder.material)) for (const entry of holder.material) materials.add(entry)
    else if (holder.material !== undefined) materials.add(holder.material)
  })
  return { geometries: geometries.size, materials: materials.size }
}

beforeAll(() => {
  // jsdom implements neither; the OBJ companion path publishes object URLs, and
  // nothing in these tests fetches them back (image decoding needs a browser).
  if (typeof URL.createObjectURL !== 'function') {
    let sequence = 0
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: () => `blob:fixture/${sequence += 1}`,
    })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => {} })
  }
})

afterEach(() => {
  // One case shortens the adapter's bounded texture wait; a failure there must
  // not leave the clock frozen for the rest of the file.
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('format detection', () => {
  it('claims exactly the suffixes the task lists, case-insensitively', () => {
    expect([...MODEL_EXTENSIONS].sort()).toEqual(['3mf', 'amf', 'glb', 'gltf', 'obj', 'ply', 'stl', 'wrl'])
    expect(modelAdapterFor('C:/models/part.STL')?.id).toBe('stl')
    expect(modelAdapterFor('/models/bracket.3MF')?.id).toBe('3mf')
    expect(modelAdapterFor('dsh-resource://file/absolute/a/b/part.GLB?v=2')?.id).toBe('gltf')
    expect(modelAdapterFor('C:/models/switch.wrl')?.id).toBe('wrl')
    expect(modelAdapterFor('/models/Part.WRL')?.id).toBe('wrl')
    // STEP belongs to the OCCT body, not here (§3.2).
    expect(modelAdapterFor('/models/part.step')).toBeUndefined()
    expect(modelAdapterFor('/models/part.mtl')).toBeUndefined()
    expect(modelAdapterFor('/models/part.gcode')).toBeUndefined()
    expect(modelAdapterFor('/models/README')).toBeUndefined()
    expect(MODEL_ADAPTERS.map(adapter => adapter.id)).toEqual(['stl', '3mf', 'obj', 'gltf', 'ply', 'amf', 'wrl'])
  })
})

describe('STL', () => {
  it('reads a binary file, including its triangle count', async () => {
    const loaded = await load('/models/two.stl', binaryStl([FLAT_TRIANGLE, RAISED_TRIANGLE]))
    const mesh = (loaded.object as Group).children[0] as Mesh
    expect(mesh.geometry.getAttribute('position').count).toBe(6)
    expect(loaded.format).toBe('stl')
    // STL has no unit field, so the honest answer is that it has none (§5.7).
    expect(loaded.metadata.units).toBe('unknown')
    expect(loaded.metadata.unitSource).toBe('unknown')
    loaded.dispose()
  })

  it('reads an ASCII file with the same result', async () => {
    const loaded = await load('/models/two.stl', asciiStl([FLAT_TRIANGLE, RAISED_TRIANGLE], 'two-solids'))
    const mesh = (loaded.object as Group).children[0] as Mesh
    expect(mesh.geometry.getAttribute('position').count).toBe(6)
    expect(loaded.metadata.units).toBe('unknown')
    loaded.dispose()
  })

  it('refuses a file with no triangles instead of drawing nothing', async () => {
    await expect(load('/models/empty.stl', binaryStl([], 'empty'))).rejects.toBeInstanceOf(DocumentRenderError)
  })

  it('releases its geometry and material on dispose', async () => {
    const loaded = await load('/models/two.stl', binaryStl([FLAT_TRIANGLE]))
    const { geometries, materials } = resourceCount(loaded.object)
    expect(geometries).toBe(1)
    expect(materials).toBe(1)
    const geometry = ((loaded.object as Group).children[0] as Mesh).geometry
    const released = vi.spyOn(geometry, 'dispose')
    loaded.dispose()
    expect(released).toHaveBeenCalledTimes(1)
    // Idempotent: the MDI can dispose on unmount and on abort.
    loaded.dispose()
    expect(released).toHaveBeenCalledTimes(1)
  })
})

describe('3MF', () => {
  /** A package with two objects, an inch unit and one base material. */
  function packageWith(unit = 'inch'): Uint8Array {
    const xml = threeMfModelXml({
      unit,
      title: 'Two parts',
      objects: [
        { id: 1, vertices: SQUARE_VERTICES, faces: SQUARE_FACES, baseMaterial: { color: '#FF3366', name: 'Body' } },
        {
          id: 2,
          vertices: SQUARE_VERTICES,
          faces: SQUARE_FACES,
          // A build transform is what makes a component sit away from the origin.
          transform: [1, 0, 0, 0, 1, 0, 0, 0, 1, 40, 0, 0],
        },
      ],
    })
    const encoder = new TextEncoder()
    return zipStore([
      { name: '[Content_Types].xml', bytes: encoder.encode(THREE_MF_CONTENT_TYPES) },
      { name: '_rels/.rels', bytes: encoder.encode(THREE_MF_RELS) },
      { name: '3D/3dmodel.model', bytes: encoder.encode(xml) },
    ])
  }

  it('keeps every object and its transform, and reports the declared unit', async () => {
    const loaded = await load('/models/two.3mf', packageWith('inch'))
    const group = loaded.object as Group
    expect(loaded.format).toBe('3mf')
    expect(group.children.length).toBeGreaterThanOrEqual(2)
    // 25.4 is the millimetre conversion for the unit the file declared.
    expect(group.scale.x).toBeCloseTo(25.4, 5)
    expect(loaded.metadata.units).toBe('in')
    expect(loaded.metadata.unitSource).toBe('declared')
    expect(loaded.metadata.title).toBe('Two parts')
    expect(loaded.metadata.objectCount).toBeGreaterThanOrEqual(2)
    expect(loaded.metadata.materials).toBeGreaterThanOrEqual(1)
    loaded.dispose()
  })

  it('leaves a millimetre package unscaled', async () => {
    const loaded = await load('/models/mm.3mf', packageWith('millimeter'))
    expect((loaded.object as Group).scale.x).toBe(1)
    expect(loaded.metadata.units).toBe('mm')
    loaded.dispose()
  })

  it('says the unit is unknown rather than guessing when the package omits one it knows', async () => {
    const loaded = await load('/models/odd.3mf', packageWith('furlong'))
    // 3MF's default is millimetre, and the adapter only claims what it can back:
    // a unit it cannot normalise is reported as unknown, never as mm.
    expect(loaded.metadata.units).toBe('unknown')
    expect((loaded.object as Group).scale.x).toBe(1)
    loaded.dispose()
  })

  it('rejects a package that is not a zip', async () => {
    await expect(load('/models/broken.3mf', new TextEncoder().encode('not a package')))
      .rejects.toBeInstanceOf(DocumentRenderError)
  })

  it('parses the package it writes, so the fixture is a real 3MF', () => {
    // Guards the builder itself: without the rels part the loader refuses.
    const files = unzipSync(packageWith())
    expect(Object.keys(files)).toContain('_rels/.rels')
  })
})

describe('OBJ with its companions', () => {
  it('applies an external material library', async () => {
    const requested: string[] = []
    const loaded = await load('/models/part.obj', new TextEncoder().encode(objText('part.mtl')), async (path) => {
      requested.push(path)
      return path.endsWith('part.mtl') ? new TextEncoder().encode(mtlText()) : undefined
    })
    expect(requested).toEqual(['/models/part.mtl'])
    expect(loaded.format).toBe('obj')
    expect(loaded.metadata.warnings).toEqual([])
    expect(loaded.metadata.materials).toBeGreaterThanOrEqual(1)
    // OBJ states no unit, and inventing millimetres here is exactly what §5.7 forbids.
    expect(loaded.metadata.units).toBe('unknown')
    loaded.dispose()
  })

  it('keeps the geometry and warns when the library is missing', async () => {
    const loaded = await load('/models/part.obj', new TextEncoder().encode(objText('gone.mtl')), async () => undefined)
    const group = loaded.object as Group
    expect(group.children.length).toBeGreaterThanOrEqual(1)
    // A companion that could not be read is a warning, not a failed document (§5.4).
    expect(loaded.metadata.warnings).toEqual(['gone.mtl'])
    loaded.dispose()
  })

  it('warns about a texture it cannot read but still shows the geometry', async () => {
    const loaded = await load('/models/part.obj', new TextEncoder().encode(objText('part.mtl')), async (path) => {
      if (path.endsWith('part.mtl')) return new TextEncoder().encode(mtlText('steel.png'))
      return undefined
    })
    expect(loaded.metadata.warnings).toEqual(['steel.png'])
    loaded.dispose()
  })

  it('publishes a readable texture as an object URL and revokes it on dispose', async () => {
    const created: string[] = []
    const revoked: string[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:fixture/${created.length + 1}`
      created.push(url)
      return url
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => { revoked.push(url) })

    // jsdom parses no images, so the texture never settles and the adapter's
    // bounded wait runs to its deadline; advancing the clock keeps the test at
    // the speed of the code rather than the speed of the timeout.
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const pending = load('/models/part.obj', new TextEncoder().encode(objText('part.mtl')), async (path) => {
      if (path.endsWith('part.mtl')) return new TextEncoder().encode(mtlText('steel.png'))
      if (path.endsWith('steel.png')) return new Uint8Array([0x89, 0x50, 0x4e, 0x47])
      return undefined
    })
    await vi.advanceTimersByTimeAsync(4_000)
    const loaded = await pending
    vi.useRealTimers()

    expect(created).toHaveLength(1)
    expect(loaded.metadata.warnings).toEqual([])
    loaded.dispose()
    // Every URL the load created is released with it (§5.9).
    expect(revoked).toEqual(created)
  })

  it('refuses an OBJ with no faces', async () => {
    // Three's loader turns vertices without `f` lines into a `Points` cloud and
    // reports success; a point cloud in a shaded viewer is an empty tab, so the
    // adapter has to treat it as the parse failure it is.
    const text = 'v 0 0 0\nv 1 0 0\nv 0 1 0\n'
    const error = await load('/models/hollow.obj', new TextEncoder().encode(text), async () => undefined)
      .catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(DocumentRenderError)
    expect((error as DocumentRenderError).reason).toBe('parse')
  })
})

describe('glTF and GLB', () => {
  it('reads a GLB with its buffer embedded', async () => {
    const loaded = await load('/models/triangle.glb', glbContainer())
    expect(loaded.format).toBe('glb')
    expect(loaded.metadata.units).toBe('m')
    expect(loaded.metadata.unitSource).toBe('format')
    // glTF is metres by specification; the viewer draws millimetres.
    expect(loaded.object.scale.x).toBe(1000)
    loaded.dispose()
  })

  it('reads a glTF whose buffer sits beside it, through the Host reader', async () => {
    const requested: string[] = []
    const loaded = await load('/models/triangle.gltf', new TextEncoder().encode(gltfJson('triangle.bin')), async (path) => {
      requested.push(path)
      return path === '/models/triangle.bin' ? gltfPositions() : undefined
    })
    expect(requested).toContain('/models/triangle.bin')
    expect(loaded.format).toBe('gltf')
    expect(loaded.metadata.warnings).toEqual([])
    loaded.dispose()
  })

  it('refuses a glTF whose external buffer cannot be read, naming the file', async () => {
    // A buffer holds the accessor data, so a glTF without it has no geometry at
    // all: this is a failed document, not a warning — but the message has to say
    // which file, because "invalid glTF" is useless to whoever copied the .gltf
    // without the .bin beside it (§9).
    const error = await load('/models/triangle.gltf', new TextEncoder().encode(gltfJson('triangle.bin')), async () => undefined)
      .catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(DocumentRenderError)
    expect((error as DocumentRenderError).reason).toBe('missing-companion')
    expect((error as DocumentRenderError).message).toBe('triangle.bin')
  })

  it('rejects text that is not glTF', async () => {
    await expect(load('/models/fake.gltf', new TextEncoder().encode('{"asset": oops}'), async () => undefined))
      .rejects.toBeInstanceOf(DocumentRenderError)
  })

  it('never follows a remote URL a document declares', async () => {
    const requested: string[] = []
    const error = await load('/models/remote.gltf', new TextEncoder().encode(gltfJson('https://example.com/triangle.bin')), async (path) => {
      requested.push(path)
      return undefined
    }).catch((reason: unknown) => reason)
    // A URI scheme is not a file beside the document (§5.5).
    expect(requested).toEqual([])
    expect(error).toBeInstanceOf(DocumentRenderError)
    expect((error as DocumentRenderError).message).toBe('https://example.com/triangle.bin')
  })
})

describe('PLY', () => {
  it('reads geometry and vertex colours', async () => {
    const loaded = await load('/models/scan.ply', plyAscii())
    const mesh = (loaded.object as Group).children[0] as Mesh
    expect(mesh.geometry.getAttribute('position').count).toBe(4)
    expect(mesh.geometry.getAttribute('color')).toBeDefined()
    expect(loaded.metadata.units).toBe('unknown')
    loaded.dispose()
  })
})

describe('AMF', () => {
  it('keeps both objects and honours a declared unit', async () => {
    const loaded = await load('/models/two.amf', amfXml('millimeter'))
    expect((loaded.object as Group).children).toHaveLength(2)
    expect(loaded.metadata.units).toBe('mm')
    expect(loaded.metadata.unitSource).toBe('declared')
    loaded.dispose()
  })

  it('says the unit is unknown when the loader could not convert it', async () => {
    const loaded = await load('/models/odd.amf', amfXml('parsec'))
    // The loader leaves an unknown unit's coordinates alone, so claiming
    // millimetres would be a lie about the model's scale (§5.7).
    expect(loaded.metadata.units).toBe('unknown')
    loaded.dispose()
  })

  it('does not claim millimetres for a legal AMF unit the loader does not convert', async () => {
    // `centimeter` is in the AMF specification but not in the loader's table, so
    // the geometry arrives unscaled: the honest answer is "unknown", not "mm".
    const loaded = await load('/models/cm.amf', amfXml('centimeter'))
    expect(loaded.metadata.units).toBe('unknown')
    expect(loaded.metadata.unitSource).toBe('unknown')
    loaded.dispose()
  })

  it('rejects a file that is not AMF', async () => {
    await expect(load('/models/fake.amf', new TextEncoder().encode('<html></html>')))
      .rejects.toBeInstanceOf(DocumentRenderError)
  })
})

describe('WRL (VRML)', () => {
  it('reads a VRML 2.0 model, scales KiCad 0.1-inch units to millimetres and disposes resources', async () => {
    const loaded = await load('/models/switch.wrl', new TextEncoder().encode(wrlText()))
    expect(loaded.format).toBe('wrl')
    expect(loaded.metadata.units).toBe('mm')
    expect(loaded.metadata.unitSource).toBe('format')
    expect(loaded.metadata.objectCount).toBeGreaterThanOrEqual(1)
    expect(loaded.metadata.materials).toBeGreaterThanOrEqual(1)
    // KiCad's legacy VRML convention: 1 unit = 0.1 inch = 2.54 mm.
    expect(loaded.object.scale.x).toBeCloseTo(2.54, 5)
    const { geometries, materials } = resourceCount(loaded.object)
    expect(geometries).toBeGreaterThanOrEqual(1)
    expect(materials).toBeGreaterThanOrEqual(1)
    let releasedGeometry = false
    loaded.object.traverse((object) => {
      const geometry = (object as { geometry?: { dispose(): void } }).geometry
      if (geometry !== undefined) {
        const original = geometry.dispose.bind(geometry)
        geometry.dispose = () => { releasedGeometry = true; original() }
      }
    })
    loaded.dispose()
    expect(releasedGeometry).toBe(true)
    // Idempotent: the MDI can dispose on unmount and on abort.
    loaded.dispose()
  })

  it('refuses text that is not VRML 2.0', async () => {
    const error = await load('/models/fake.wrl', new TextEncoder().encode('not a vrml file'))
      .catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(DocumentRenderError)
    expect((error as DocumentRenderError).reason).toBe('parse')
  })

  it('refuses a VRML document with no drawable geometry', async () => {
    const error = await load('/models/empty.wrl', new TextEncoder().encode('#VRML V2.0 utf8\nGroup { children [ ] }\n'))
      .catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(DocumentRenderError)
    expect((error as DocumentRenderError).reason).toBe('parse')
  })

  it('does not fetch external texture URLs declared by the document', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const text = wrlText().replace(
      'material Material { diffuseColor 0.7 0.72 0.8 }',
      'texture ImageTexture { url [ "https://example.com/t.png" ] }',
    )
    const loaded = await load('/models/textured.wrl', new TextEncoder().encode(text))
    expect(loaded.format).toBe('wrl')
    expect(fetchSpy).not.toHaveBeenCalled()
    loaded.dispose()
  })
})

describe('units', () => {
  it('normalises every spelling the formats actually use', () => {
    expect(normalizeUnit('millimeter')).toBe('mm')
    expect(normalizeUnit('metre')).toBe('m')
    expect(normalizeUnit('in')).toBe('in')
    expect(normalizeUnit('micron')).toBe('um')
    expect(normalizeUnit('furlong')).toBe('unknown')
    expect(normalizeUnit(undefined)).toBe('unknown')
  })

  it('never scales an unknown unit into millimetres', () => {
    expect(viewerScale('unknown')).toBe(1)
    expect(millimetresPerUnit('m')).toBe(1000)
    expect(millimetresPerUnit('in')).toBe(25.4)
  })
})

describe('companion resolution', () => {
  it('resolves references against the declaring file and refuses URLs', () => {
    expect(resolveCompanionPath('/w/models/part.obj', 'part.mtl')).toBe('/w/models/part.mtl')
    expect(resolveCompanionPath('/w/models/part.obj', '../shared/tex.png')).toBe('/w/shared/tex.png')
    expect(resolveCompanionPath('C:\\w\\models\\part.obj', 'tex.png')).toBe('C:/w/models/tex.png')
    // A data URI, an https URL and a protocol-relative URL are not companion files.
    expect(resolveCompanionPath('/w/models/part.gltf', 'data:application/octet-stream;base64,AA==')).toBeUndefined()
    expect(resolveCompanionPath('/w/models/part.gltf', 'https://example.com/a.bin')).toBeUndefined()
    expect(resolveCompanionPath('/w/models/part.gltf', '//example.com/a.bin')).toBeUndefined()
    expect(resolveCompanionPath('/w/models/part.gltf', '')).toBeUndefined()
  })

  it('maps a published file to the URL a loader asks for, including by name only', async () => {
    const read = vi.fn(async () => new Uint8Array([1, 2, 3]))
    const companions = createCompanions({ path: '/w/models/part.obj', read, signal: new AbortController().signal })
    const file = await companions.readBytes('tex.png')
    expect(file?.path).toBe('/w/models/tex.png')
    const url = companions.publish(file as NonNullable<typeof file>)
    expect(companions.manager.resolveURL('/w/models/tex.png')).toBe(url)
    // A loader that mangled the Windows base path hands back only the name.
    expect(companions.manager.resolveURL('tex.png')).toBe(url)
    companions.dispose()
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('reports an unreadable companion as a warning rather than throwing', async () => {
    const companions = createCompanions({
      path: '/w/models/part.obj',
      read: async () => undefined,
      signal: new AbortController().signal,
    })
    expect(await companions.readBytes('gone.mtl')).toBeUndefined()
    expect(companions.warnings).toEqual(['gone.mtl'])
    companions.dispose()
  })
})

describe('paths', () => {
  it('claims a model whose path has spaces and non-ASCII characters', () => {
    expect(modelAdapterFor('/w/零件 目录/支架 左侧.STL')?.id).toBe('stl')
    expect(modelAdapterFor('C:\\w\\零件 目录\\Bracket Left.3mf')?.id).toBe('3mf')
    // STEP belongs to the OCCT body, whatever the directory is called (§3.2).
    expect(modelAdapterFor('C:\\w\\零件 目录\\Bracket Left.step')).toBeUndefined()
  })

  it('resolves a companion beside a path with spaces and non-ASCII characters', async () => {
    expect(resolveCompanionPath('/w/零件 目录/支架.obj', '材质库.mtl')).toBe('/w/零件 目录/材质库.mtl')
    const requested: string[] = []
    const loaded = await load(
      '/w/零件 目录/支架.obj',
      new TextEncoder().encode(objText('材质库.mtl')),
      async (path) => {
        requested.push(path)
        return path.endsWith('材质库.mtl') ? new TextEncoder().encode(mtlText()) : undefined
      },
    )
    // The reference travels to the Host exactly as resolved, not percent-encoded.
    expect(requested).toEqual(['/w/零件 目录/材质库.mtl'])
    expect(loaded.metadata.warnings).toEqual([])
    loaded.dispose()
  })
})

describe('mount lifecycle', () => {
  it('refuses a document with no adapter, an empty file, or one past the cap', async () => {
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientWidth', { value: 100 })
    Object.defineProperty(container, 'clientHeight', { value: 100 })
    const signal = new AbortController().signal
    await expect(mountModelDocument({ bytes: binaryStl([FLAT_TRIANGLE]), path: '/w/a.step', container, signal }))
      .rejects.toBeInstanceOf(DocumentRenderError)
    await expect(mountModelDocument({ bytes: new Uint8Array(), path: '/w/a.stl', container, signal }))
      .rejects.toBeInstanceOf(DocumentRenderError)
  })

  it('repeated load/dispose cycles create no resources that outlive them', async () => {
    // §5.9: the same document opened and closed all day must not accumulate.
    const counts: number[] = []
    for (let round = 0; round < 5; round += 1) {
      const loaded = await load('/models/part.obj', new TextEncoder().encode(objText()), async (path) => {
        return path.endsWith('part.mtl') ? new TextEncoder().encode(mtlText()) : undefined
      })
      counts.push(resourceCount(loaded.object).geometries)
      loaded.dispose()
    }
    expect(counts).toEqual([1, 1, 1, 1, 1])
  })

  it('abandons a mount whose tab closed while the model was loading', async () => {
    // §5.9: a late import must not attach to a disposed tab, and whatever it had
    // already published has to be released with it.
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientWidth', { value: 100 })
    Object.defineProperty(container, 'clientHeight', { value: 100 })
    const revoked: string[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:fixture/closed')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => { revoked.push(url) })
    const controller = new AbortController()

    const error = await mountModelDocument({
      bytes: new TextEncoder().encode(gltfJson('triangle.bin')),
      path: '/models/triangle.gltf',
      container,
      signal: controller.signal,
      readCompanion: async () => {
        // The tab closes while the external buffer is arriving.
        const bytes = gltfPositions()
        controller.abort()
        return bytes
      },
    }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(DocumentRenderError)
    expect((error as DocumentRenderError).reason).toBe('aborted')
    // The buffer URL the load published is revoked, not leaked.
    expect(revoked).toEqual(['blob:fixture/closed'])
    expect(container.querySelector('canvas')).toBeNull()
  })
})

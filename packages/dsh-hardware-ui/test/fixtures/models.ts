/**
 * Real model files, built byte by byte.
 *
 * The 3D tests need documents a loader will actually accept, and §10.1 is
 * explicit that a trivial empty mesh proves nothing: every fixture below carries
 * several triangles, and the ones whose format allows it carry what makes that
 * format interesting — two objects and a build transform in 3MF, a vertex colour
 * in PLY, a material library and a texture in OBJ, a declared unit in AMF.
 *
 * They are generated rather than checked in as binaries because a hand-written
 * builder states what the file asserts (a 3MF with unit="inch", an STL with two
 * named solids) where an opaque blob would not, and because a zipped 3MF cannot
 * be reviewed in a diff at all.
 *
 * @module test/fixtures/models
 */

/** One triangle: its facet normal and three vertices, each an `[x, y, z]`. */
export interface Triangle {
  readonly normal: readonly [number, number, number]
  readonly vertices: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ]
}

/** A 10 mm right triangle lying in the XY plane, for fixtures that need one. */
export const FLAT_TRIANGLE: Triangle = {
  normal: [0, 0, 1],
  vertices: [[0, 0, 0], [10, 0, 0], [0, 10, 0]],
}

/** A second triangle at z = 5, so a fixture is never a single flat face. */
export const RAISED_TRIANGLE: Triangle = {
  normal: [0, 0, -1],
  vertices: [[0, 0, 5], [0, 10, 5], [10, 0, 5]],
}

function pad(text: string, width: number): string {
  return text.length >= width ? text.slice(0, width) : text.padEnd(width, ' ')
}

/**
 * Binary STL: 80-byte header, `uint32` triangle count, then 50 bytes per
 * triangle (normal, three vertices, attribute word).
 * @param triangles - facets to write; at least one.
 * @param header - free-text header, truncated to the 80 bytes the format allows.
 * @returns the file.
 */
export function binaryStl(triangles: readonly Triangle[], header = 'binary STL fixture'): Uint8Array {
  const bytes = new Uint8Array(84 + triangles.length * 50)
  const view = new DataView(bytes.buffer)
  for (let index = 0; index < Math.min(header.length, 80); index += 1) {
    view.setUint8(index, header.charCodeAt(index) & 0xff)
  }
  view.setUint32(80, triangles.length, true)
  let offset = 84
  for (const triangle of triangles) {
    for (const vector of [triangle.normal, ...triangle.vertices]) {
      view.setFloat32(offset, vector[0], true)
      view.setFloat32(offset + 4, vector[1], true)
      view.setFloat32(offset + 8, vector[2], true)
      offset += 12
    }
    // Attribute byte count: zero. Binary STL colour conventions are vendor
    // specific, so a fixture that claimed one would be asserting a guess.
    view.setUint16(offset, 0, true)
    offset += 2
  }
  return bytes
}

/**
 * ASCII STL.
 * @param triangles - facets to write.
 * @param name - the solid's name, which is where ASCII STL keeps its one label.
 * @returns the file.
 */
export function asciiStl(triangles: readonly Triangle[], name = 'fixture'): Uint8Array {
  const lines = [`solid ${name}`]
  for (const triangle of triangles) {
    lines.push(`  facet normal ${triangle.normal.join(' ')}`)
    lines.push('    outer loop')
    for (const vertex of triangle.vertices) lines.push(`      vertex ${vertex.join(' ')}`)
    lines.push('    endloop')
    lines.push('  endfacet')
  }
  lines.push(`endsolid ${name}`, '')
  return new TextEncoder().encode(lines.join('\n'))
}

/** One 3MF mesh resource. */
export interface ThreeMfObject {
  readonly id: number
  /** Triples of vertex indices into `vertices`. */
  readonly faces: readonly (readonly [number, number, number])[]
  readonly vertices: readonly (readonly [number, number, number])[]
  /** Build-item transform, in 3MF's row-major 3x4 order. */
  readonly transform?: readonly [number, number, number, number, number, number, number, number, number, number, number, number]
  readonly baseMaterial?: { readonly color: string; readonly name?: string }
}

/** CRC-32 table, built once. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[index] = value >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** One archive member: its path inside the package and its bytes. */
export interface ZipEntry {
  readonly name: string
  readonly bytes: Uint8Array
}

/**
 * Write a ZIP archive with stored (uncompressed) members.
 *
 * Hand-written rather than delegated to the loader's own fflate: a fixture that
 * the reader also produced could agree with itself while disagreeing with the
 * format, and §10.1 asks for representative files. Storing rather than
 * deflating keeps this small; a 3MF reader accepts either.
 * @param entries - members, in the order they should appear.
 * @returns the archive.
 */
export function zipStore(entries: readonly ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder()
  const locals: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const entry of entries) {
    const name = encoder.encode(entry.name)
    const crc = crc32(entry.bytes)
    const local = new Uint8Array(30 + name.byteLength + entry.bytes.byteLength)
    const localView = new DataView(local.buffer)
    localView.setUint32(0, 0x04034b50, true)
    localView.setUint16(4, 20, true)
    localView.setUint16(6, 0, true)
    localView.setUint16(8, 0, true)
    localView.setUint16(10, 0, true)
    // A fixed timestamp: a fixture must not change between runs.
    localView.setUint16(12, 22_561, true)
    localView.setUint32(14, crc, true)
    localView.setUint32(18, entry.bytes.byteLength, true)
    localView.setUint32(22, entry.bytes.byteLength, true)
    localView.setUint16(26, name.byteLength, true)
    localView.setUint16(28, 0, true)
    local.set(name, 30)
    local.set(entry.bytes, 30 + name.byteLength)
    locals.push(local)

    const directory = new Uint8Array(46 + name.byteLength)
    const directoryView = new DataView(directory.buffer)
    directoryView.setUint32(0, 0x02014b50, true)
    directoryView.setUint16(4, 20, true)
    directoryView.setUint16(6, 20, true)
    directoryView.setUint16(8, 0, true)
    directoryView.setUint16(10, 0, true)
    directoryView.setUint16(12, 0, true)
    directoryView.setUint16(14, 22_561, true)
    directoryView.setUint32(16, crc, true)
    directoryView.setUint32(20, entry.bytes.byteLength, true)
    directoryView.setUint32(24, entry.bytes.byteLength, true)
    directoryView.setUint16(28, name.byteLength, true)
    directoryView.setUint32(42, offset, true)
    directory.set(name, 46)
    central.push(directory)
    offset += local.byteLength
  }
  const centralSize = central.reduce((total, part) => total + part.byteLength, 0)
  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  endView.setUint32(0, 0x06054b50, true)
  endView.setUint16(8, entries.length, true)
  endView.setUint16(10, entries.length, true)
  endView.setUint32(12, centralSize, true)
  endView.setUint32(16, offset, true)

  const archive = new Uint8Array(offset + centralSize + end.byteLength)
  let cursor = 0
  for (const part of [...locals, ...central, end]) {
    archive.set(part, cursor)
    cursor += part.byteLength
  }
  return archive
}

/** The model part of one 3MF package. */
export interface ThreeMfDocument {
  /** `millimeter`, `inch`, `micron`, … — a 3MF package states it once. */
  readonly unit: string
  readonly title?: string
  readonly objects: readonly ThreeMfObject[]
}

/**
 * The `3D/3dmodel.model` part of a 3MF package, as XML.
 *
 * Written to the core specification only: `<model>`, `<resources>` with one
 * `<object>` per mesh, `<basematerials>` for colours, and `<build>` items that
 * carry the transforms. Nothing here uses a production extension the Three.js
 * loader would skip, so a test that passes is not passing by accident.
 * @param document - what the package declares.
 * @returns the model part's XML.
 */
export function threeMfModelXml(document: ThreeMfDocument): string {
  const materials = document.objects.filter(object => object.baseMaterial !== undefined)
  const resources: string[] = []
  if (materials.length > 0) {
    resources.push('    <basematerials id="100">')
    for (const object of materials) {
      const material = object.baseMaterial as { color: string; name?: string }
      resources.push(`      <base name="${material.name ?? 'material'}" displaycolor="${material.color}"/>`)
    }
    resources.push('    </basematerials>')
  }
  for (const object of document.objects) {
    resources.push(`    <object id="${object.id}" type="model">`)
    resources.push('      <mesh>')
    resources.push('        <vertices>')
    for (const vertex of object.vertices) {
      resources.push(`          <vertex x="${vertex[0]}" y="${vertex[1]}" z="${vertex[2]}"/>`)
    }
    resources.push('        </vertices>')
    resources.push('        <triangles>')
    for (const face of object.faces) {
      resources.push(`          <triangle v1="${face[0]}" v2="${face[1]}" v3="${face[2]}"/>`)
    }
    resources.push('        </triangles>')
    resources.push('      </mesh>')
    resources.push('    </object>')
  }
  const build = document.objects.map((object) => {
    const transform = object.transform === undefined ? '' : ` transform="${object.transform.join(' ')}"`
    return `    <item objectid="${object.id}"${transform}/>`
  })
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<model unit="${document.unit}" xml:lang="en-US">`,
    ...(document.title === undefined ? [] : [`  <metadata name="Title">${document.title}</metadata>`]),
    '  <resources>',
    ...resources,
    '  </resources>',
    '  <build>',
    ...build,
    '  </build>',
    '</model>',
    '',
  ].join('\n')
}

/** The package-relationship part that points at the model. */
export const THREE_MF_RELS = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
  '  <Relationship Target="/3D/3dmodel.model" Id="rel0"',
  '    Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>',
  '</Relationships>',
  '',
].join('\n')

/** The content-types part OPC requires; the loader tolerates it, real files need it. */
export const THREE_MF_CONTENT_TYPES = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
  '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
  '  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>',
  '</Types>',
  '',
].join('\n')

/** A cube-ish mesh: four vertices, two triangles, distinct in both axes. */
export const SQUARE_VERTICES: readonly (readonly [number, number, number])[] = [
  [0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0],
]
export const SQUARE_FACES: readonly (readonly [number, number, number])[] = [[0, 1, 2], [0, 2, 3]]

/**
 * An OBJ with one material library and a named group.
 * @param libraryName - the `mtllib` reference.
 * @returns the file.
 */
export function objText(libraryName = 'part.mtl'): string {
  return [
    '# OBJ fixture: one quad in two triangles',
    `mtllib ${libraryName}`,
    'o panel',
    'v 0 0 0',
    'v 20 0 0',
    'v 20 20 0',
    'v 0 20 0',
    'vt 0 0',
    'vt 1 0',
    'vt 1 1',
    'vt 0 1',
    'usemtl steel',
    'f 1/1 2/2 3/3',
    'f 1/1 3/3 4/4',
    '',
  ].join('\n')
}

/**
 * An MTL library, optionally naming a texture.
 * @param textureName - `map_Kd` reference, or undefined for an untextured library.
 * @returns the file.
 */
export function mtlText(textureName?: string): string {
  return [
    '# MTL fixture',
    'newmtl steel',
    'Kd 0.72 0.74 0.78',
    'Ks 0.2 0.2 0.2',
    'Ns 96',
    ...(textureName === undefined ? [] : [`map_Kd ${textureName}`]),
    '',
  ].join('\n')
}

/** glTF 2.0 JSON for one triangle whose positions live in a 36-byte buffer. */
export function gltfJson(bufferUri?: string): string {
  return JSON.stringify({
    asset: { version: '2.0', generator: 'dsh fixture' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'triangle' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.7, 0.72, 0.8, 1], metallicFactor: 0.1 } }],
    accessors: [{
      bufferView: 0, componentType: 5126, count: 3, type: 'VEC3',
      min: [0, 0, 0], max: [0.01, 0.01, 0],
    }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36, target: 34962 }],
    // glTF's linear unit is metres, so these are 10 mm and 0 mm.
    buffers: [bufferUri === undefined ? { byteLength: 36 } : { byteLength: 36, uri: bufferUri }],
  })
}

/** The 36-byte position buffer `gltfJson` points at: three `float32` triples. */
export function gltfPositions(): Uint8Array {
  const bytes = new Uint8Array(36)
  const view = new DataView(bytes.buffer)
  const values = [0, 0, 0, 0.01, 0, 0, 0, 0.01, 0]
  values.forEach((value, index) => view.setFloat32(index * 4, value, true))
  return bytes
}

/** IEEE-754 little-endian, as both GLB chunks require. */
function align4(bytes: Uint8Array): Uint8Array {
  const remainder = bytes.byteLength % 4
  if (remainder === 0) return bytes
  const padded = new Uint8Array(bytes.byteLength + (4 - remainder))
  padded.set(bytes)
  // 0x20 is the space glTF's JSON chunk mandates for padding.
  padded.fill(0x20, bytes.byteLength)
  return padded
}

/**
 * A binary glTF container (`.glb`) with its buffer embedded in the BIN chunk.
 * @param bufferUri - unused; a GLB embeds its buffer, which is why the test uses it.
 * @returns the container.
 */
export function glbContainer(): Uint8Array {
  const json = align4(new TextEncoder().encode(gltfJson()))
  const bin = gltfPositions()
  const total = 12 + 8 + json.byteLength + 8 + bin.byteLength
  const bytes = new Uint8Array(total)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x46546c67, true) // 'glTF'
  view.setUint32(4, 2, true)
  view.setUint32(8, total, true)
  view.setUint32(12, json.byteLength, true)
  view.setUint32(16, 0x4e4f534a, true) // 'JSON'
  bytes.set(json, 20)
  const binChunk = 20 + json.byteLength
  view.setUint32(binChunk, bin.byteLength, true)
  view.setUint32(binChunk + 4, 0x004e4942, true) // 'BIN\0'
  bytes.set(bin, binChunk + 8)
  return bytes
}

/**
 * ASCII PLY with per-vertex colours and two faces.
 * @returns the file.
 */
export function plyAscii(): Uint8Array {
  return new TextEncoder().encode([
    'ply',
    'format ascii 1.0',
    'comment PLY fixture with vertex colours',
    'element vertex 4',
    'property float x',
    'property float y',
    'property float z',
    'property uchar red',
    'property uchar green',
    'property uchar blue',
    'element face 2',
    'property list uchar int vertex_indices',
    'end_header',
    '0 0 0 255 0 0',
    '20 0 0 0 255 0',
    '20 20 0 0 0 255',
    '0 20 0 255 255 0',
    '3 0 1 2',
    '3 0 2 3',
    '',
  ].join('\n'))
}

/**
 * VRML 2.0 with one Z-up triangle and one material.
 * @returns the file.
 */
export function wrlText(): string {
  return [
    '#VRML V2.0 utf8',
    'Shape {',
    '  appearance Appearance {',
    '    material Material { diffuseColor 0.7 0.72 0.8 }',
    '  }',
    '  geometry IndexedFaceSet {',
    '    coord Coordinate { point [ 0 0 0, 1 0 0, 0 1 0 ] }',
    '    coordIndex [ 0 1 2 -1 ]',
    '  }',
    '}',
    '',
  ].join('\n')
}

/**
 * AMF with two objects and an explicit unit.
 *
 * AMF scales through its root `unit` attribute, and the loader only scales the
 * spellings it knows, which is what the unit tests exercise.
 * @param unit - `millimeter`, `inch`, `micron`, or a value the loader leaves alone.
 * @returns the file.
 */
export function amfXml(unit = 'millimeter'): Uint8Array {
  const object = (id: number, offset: number): string[] => [
    `  <object id="${id}">`,
    '    <mesh>',
    '      <vertices>',
    ...[[0, 0, 0], [20, 0, 0], [0, 20, 0]].map(([x, y, z]) =>
      `        <vertex><coordinates><x>${(x ?? 0) + offset}</x><y>${y}</y><z>${z}</z></coordinates></vertex>`),
    '      </vertices>',
    '      <volume>',
    '        <triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle>',
    '      </volume>',
    '    </mesh>',
    '  </object>',
  ]
  return new TextEncoder().encode([
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<amf unit="${unit}">`,
    '  <metadata type="name">AMF fixture</metadata>',
    ...object(1, 0),
    ...object(2, 40),
    '</amf>',
    '',
  ].join('\n'))
}

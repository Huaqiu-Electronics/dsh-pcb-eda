/**
 * Shared arithmetic for the mesh adapters: bytes to a parser's input, and one
 * correct release of whatever a loader produced.
 *
 * Disposal is the part worth centralising. Each loader hands back a different
 * shape — a bare `BufferGeometry` (STL, PLY), a `Group` of meshes with materials
 * (3MF, AMF, OBJ), a scene graph with textures (glTF) — and a document tab can be
 * opened and closed all day, so missing one material leaks one GPU buffer per
 * visit (§5.9).
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/model/mesh
 */

import {
  DoubleSide, Group, Mesh, MeshStandardMaterial, type BufferGeometry, type Material, type Object3D, type Texture,
} from 'three'

/** Neutral steel, matching the STEP reader's default so formats look alike. */
export const DEFAULT_MODEL_COLOR = 0xb8bcc4

/**
 * A parser-ready `ArrayBuffer` view of document bytes.
 *
 * The bytes arrive as a `Uint8Array` that may be a window into a larger buffer
 * (a paged read, a subarray); handing the whole buffer to a parser would prepend
 * whatever surrounds the document and break every magic-number check.
 *
 * The realm check is not paranoia: every Three.js loader branches on
 * `data instanceof ArrayBuffer`, and a `Uint8Array` created by another realm —
 * an iframe, a test environment's own typed arrays — has a buffer that fails
 * that check while being a perfectly good buffer. The loaders then quietly take
 * their text branch and parse a binary file as ASCII, which succeeds and returns
 * nothing, so the failure surfaces as "no geometry" rather than as a type error.
 * Copying into this realm's `ArrayBuffer` is the only reliable answer; the
 * identity check keeps the common case allocation-free.
 * @param bytes - document bytes.
 * @returns exactly those bytes as an `ArrayBuffer` of this realm.
 */
export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
  if (whole && Object.getPrototypeOf(bytes.buffer) === ArrayBuffer.prototype) return bytes.buffer as ArrayBuffer
  const copy = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(copy).set(bytes)
  return copy
}

/** Material every imported mesh gets: rough metal, double-sided, colour-aware. */
export function importedMaterial(vertexColors: boolean): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color: vertexColors ? 0xffffff : DEFAULT_MODEL_COLOR,
    metalness: 0.25,
    roughness: 0.55,
    // Imported meshes do not guarantee consistent winding; a single-sided
    // material shows holes on inverted faces.
    side: DoubleSide,
    vertexColors,
  })
}

/** One traversal's worth of disposable resources. */
interface Owned {
  readonly geometries: Set<{ dispose(): void }>
  readonly materials: Set<Material>
  readonly textures: Set<Texture>
}

function collect(root: Object3D): Owned {
  const owned: Owned = { geometries: new Set(), materials: new Set(), textures: new Set() }
  root.traverse((object) => {
    const mesh = object as {
      geometry?: { dispose(): void }
      material?: Material | readonly Material[]
    }
    if (mesh.geometry !== undefined) owned.geometries.add(mesh.geometry)
    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : mesh.material === undefined ? [] : [mesh.material as Material]
    for (const material of materials) {
      owned.materials.add(material)
      // Textures are reached from the material that references them; disposing
      // the material alone leaves the GPU upload behind.
      for (const value of Object.values(material as unknown as Record<string, unknown>)) {
        const texture = value as Texture | null
        if (texture !== null && typeof texture === 'object' && texture.isTexture === true) owned.textures.add(texture)
      }
    }
  })
  return owned
}

/**
 * Release every GPU resource a loaded model owns.
 * @param root - the object returned by a loader.
 * @returns a disposer that is safe to call twice.
 */
export function disposerFor(root: Object3D): () => void {
  const owned = collect(root)
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    for (const geometry of owned.geometries) geometry.dispose()
    for (const texture of owned.textures) texture.dispose()
    for (const material of owned.materials) material.dispose()
    owned.geometries.clear()
    owned.textures.clear()
    owned.materials.clear()
  }
}

/** Count what the status line reports: top-level objects and distinct materials. */
export function summarize(root: Object3D): { objectCount: number; materials: number } {
  const materials = new Set<unknown>()
  root.traverse((object) => {
    const material = (object as { material?: Material | readonly Material[] }).material
    if (Array.isArray(material)) for (const entry of material) materials.add(entry)
    else if (material !== undefined) materials.add(material)
  })
  return { objectCount: root.children.length === 0 ? 1 : root.children.length, materials: materials.size }
}

/**
 * Does this object carry any triangle at all? A loader can succeed on nothing.
 *
 * The distinction matters more than it looks: `OBJLoader` turns a file that has
 * vertices but no `f` lines into a `Points` cloud, which is a *correct* parse of
 * a point-cloud OBJ and an invisible document in a shaded viewer. Counting
 * positions would call that a successful load and leave the tab showing nothing,
 * so the test is "is there something that draws a surface": a mesh, with at
 * least one triangle's worth of vertices, that is not a point or line primitive.
 * @param root - the object a loader returned.
 * @returns true when at least one drawable surface exists.
 */
export function hasGeometry(root: Object3D): boolean {
  let found = false
  root.traverse((object) => {
    if (found) return
    const holder = object as { geometry?: BufferGeometry; isPoints?: boolean; isLine?: boolean }
    if (holder.isPoints === true || holder.isLine === true) return
    const position = holder.geometry?.getAttribute?.('position')
    if (position !== undefined && (position.count ?? 0) >= 3) found = true
  })
  return found
}

/** Wrap one bare geometry in the group every adapter returns, so the shape is uniform. */
export function singleMeshGroup(
  geometry: BufferGeometry,
  vertexColors: boolean,
): { group: Group; dispose(): void } {
  const material = importedMaterial(vertexColors)
  const mesh = new Mesh(geometry, material)
  mesh.name = ''
  const group = new Group()
  group.add(mesh)
  return {
    group,
    dispose: () => {
      geometry.dispose()
      material.dispose()
    },
  }
}

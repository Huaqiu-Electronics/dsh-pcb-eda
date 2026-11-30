import { DoubleSide, Mesh, MeshStandardMaterial } from 'three'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'

export const meshFileTypes = '.stl,.obj'

export function parseMeshFile(name: string, bytes: ArrayBuffer) {
  if (/\.obj$/i.test(name)) return new OBJLoader().parse(new TextDecoder().decode(bytes))
  if (!/\.stl$/i.test(name)) throw new Error('请选择 STL 或 OBJ 文件。')

  // Check the declared binary triangle count before the loader allocates its arrays.
  const header = new TextDecoder('ascii').decode(bytes.slice(0, 9))
  const binary = bytes.byteLength >= 84 && 84 + new DataView(bytes).getUint32(80, true) * 50 === bytes.byteLength
  if (bytes.byteLength < 84 || (!binary && !header.includes('solid'))) {
    throw new Error('STL 文件不完整或格式无效。')
  }
  const geometry = new STLLoader().parse(bytes)
  if (!geometry.getAttribute('normal') || !binary) geometry.computeVertexNormals()
  return new Mesh(geometry, new MeshStandardMaterial({ side: DoubleSide, vertexColors: geometry.hasAttribute('color') }))
}

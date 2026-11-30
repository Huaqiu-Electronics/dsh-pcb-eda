import { expect, it } from 'vitest'
import { parseMeshFile } from '../../dsh-hardware-ui/src/client/mesh-file'

it('reads ASCII and binary STL and a standalone OBJ with real loaders', () => {
  const ascii = new TextEncoder().encode([
    'solid lid', 'facet normal 0 0 1', 'outer loop', 'vertex 0 0 0',
    'vertex 1 0 0', 'vertex 0 1 0', 'endloop', 'endfacet', 'endsolid lid',
  ].join('\n'))
  const binary = new ArrayBuffer(134)
  const triangle = new DataView(binary)
  triangle.setUint32(80, 1, true)
  triangle.setFloat32(92, 1, true)
  triangle.setFloat32(108, 1, true)
  triangle.setFloat32(124, 1, true)
  for (const data of [ascii.buffer, binary]) {
    const model = parseMeshFile('lid.STL', data)
    expect('geometry' in model && model.geometry.getAttribute('position').count).toBe(3)
  }
  const obj = new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n')
  expect(parseMeshFile('lid.obj', obj.buffer).children).toHaveLength(1)
  expect(() => parseMeshFile('broken.stl', binary.slice(0, 90))).toThrow('STL')
})

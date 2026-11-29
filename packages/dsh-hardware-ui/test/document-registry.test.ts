/**
 * What the plugin actually contributes to DSH's document seats.
 *
 * The claim under test is narrow and load-bearing: one definition per document
 * kind in the document-preview registry, one body per kind in the keyed document
 * slot under the same ids, and nothing registered at all when the Host does not
 * expose those seats. If this drifts, ECAD files silently fall back to the text
 * view and the 3D formats stop previewing.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@huaqiu/ecad-renderer', () => ({
  renderSchematic: async () => ({ canvas: {}, viewer: {}, dispose: () => {} }),
  renderPcb: async () => ({ canvas: {}, viewer: {}, dispose: () => {} }),
  renderSymbol: async () => ({ canvas: {}, viewer: {}, dispose: () => {} }),
  renderFootprint: async () => ({ canvas: {}, viewer: {}, dispose: () => {} }),
}))
vi.mock('three', () => ({
  AmbientLight: class {}, Box3: class {}, BufferGeometry: class {}, Color: class {}, DirectionalLight: class {},
  DoubleSide: 2, Float32BufferAttribute: class {}, Group: class {}, HemisphereLight: class {}, LoadingManager: class {},
  Mesh: class {}, MeshStandardMaterial: class {}, PerspectiveCamera: class {}, Scene: class {}, Vector3: class {},
  WebGLRenderer: class {},
}))
vi.mock('three/addons/controls/OrbitControls.js', () => ({ OrbitControls: class {} }))
vi.mock('occt-import-js', () => ({ default: async () => ({ ReadStepFile: () => ({ success: false, meshes: [] }) }) }))

import {
  FOOTPRINT_BODY_ID, FOOTPRINT_EXTENSIONS, MESH_EXTENSIONS, MODEL_BODY_ID, PCB_BODY_ID, SCHEMATIC_BODY_ID,
  STEP_BODY_ID, STEP_EXTENSIONS, SYMBOL_BODY_ID, SYMBOL_EXTENSIONS,
  documentPreviewDefinitions, installDocumentPreviews,
} from '../src/client/document/index.js'
import type { DocumentClientContext, DocumentPreviewDefinition } from '../src/client/document/contract.js'

interface RecordedSlot {
  readonly spec: { readonly name: string; readonly key: string; readonly inject?: (...args: unknown[]) => object }
  readonly component: unknown
}

function fakeContext(): {
  ctx: DocumentClientContext
  definitions: DocumentPreviewDefinition[]
  slots: RecordedSlot[]
  bodies: string[]
  effects: string[]
  disposeAll(): void
} {
  const definitions: DocumentPreviewDefinition[] = []
  const slots: RecordedSlot[] = []
  const bodies: string[] = []
  const effects: string[] = []
  const disposers: (() => void)[] = []
  const ctx: DocumentClientContext = {
    documentPreviews: {
      register(definition) {
        definitions.push(definition)
        return () => {
          const index = definitions.indexOf(definition)
          if (index !== -1) definitions.splice(index, 1)
        }
      },
    },
    slots: {
      inject(key, callback) {
        bodies.push(key)
        return callback()
      },
      register(spec, component) {
        slots.push({ spec: spec as RecordedSlot['spec'], component })
        return () => {
          const index = slots.indexOf(slots[slots.length - 1] as RecordedSlot)
          if (index !== -1) slots.splice(index, 1)
        }
      },
    },
    effect(fn, label) {
      effects.push(label ?? '')
      const disposer = fn()
      if (typeof disposer === 'function') disposers.push(disposer)
    },
  }
  return {
    ctx, definitions, slots, bodies, effects,
    disposeAll: () => { for (const disposer of disposers.reverse()) disposer() },
  }
}

describe('documentPreviewDefinitions', () => {
  it('claims every required suffix with an external-band priority and whole-byte reads', () => {
    const definitions = documentPreviewDefinitions()
    expect(definitions.map(definition => definition.id))
      .toEqual([SCHEMATIC_BODY_ID, PCB_BODY_ID, SYMBOL_BODY_ID, FOOTPRINT_BODY_ID, STEP_BODY_ID, MODEL_BODY_ID])
    expect(definitions.map(definition => definition.extensions)).toEqual([
      ['kicad_sch'], ['kicad_pcb'], ['kicad_sym'], ['kicad_mod'], ['step', 'stp'], MESH_EXTENSIONS,
    ])
    for (const definition of definitions) {
      // 'extension' is what puts the graphic viewer ahead of the plain-text
      // fallback in the owner's ranking.
      expect(definition.priority).toBe('extension')
      expect(definition.loading).toBe('bytes-complete')
      expect(definition.wrap).toBe(false)
    }
  })

  it('covers every format the task requires, and nothing it excludes', () => {
    // §2.1's table, spelled out here so a format cannot disappear silently. STEP
    // keeps its own definition; the mesh body covers the rest.
    for (const suffix of ['kicad_sym']) expect(SYMBOL_EXTENSIONS).toContain(suffix)
    for (const suffix of ['kicad_mod']) expect(FOOTPRINT_EXTENSIONS).toContain(suffix)
    for (const suffix of ['step', 'stp']) expect(STEP_EXTENSIONS).toContain(suffix)
    for (const suffix of ['stl', '3mf', 'obj', 'glb', 'gltf', 'ply', 'amf']) {
      expect(MESH_EXTENSIONS).toContain(suffix)
    }
    // A material library is not a document, a glTF container's `.bin` is not
    // either, and §2.1 puts G-code, FBX, USD and VRML out of scope.
    for (const suffix of ['mtl', 'bin', 'gcode', 'gco', 'fbx', 'usd', 'wrl', 'xml']) {
      expect(MESH_EXTENSIONS).not.toContain(suffix)
    }
  })

  it('labels each viewer for the document toolbar', () => {
    expect(documentPreviewDefinitions().map(definition => definition.title()))
      .toEqual(['原理图', 'PCB', '符号', '封装', '3D 模型', '3D 模型'])
  })

  it('returns a fresh list, so installing twice cannot share mutation', () => {
    expect(documentPreviewDefinitions()).not.toBe(documentPreviewDefinitions())
  })
})

describe('installDocumentPreviews', () => {
  it('registers one definition and one body per kind under the same id', () => {
    const fake = fakeContext()
    installDocumentPreviews(fake.ctx)

    expect(fake.definitions.map(definition => definition.id))
      .toEqual([SCHEMATIC_BODY_ID, PCB_BODY_ID, SYMBOL_BODY_ID, FOOTPRINT_BODY_ID, STEP_BODY_ID, MODEL_BODY_ID])
    expect(fake.bodies).toEqual(Array.from({ length: 6 }, () => 'sidebar.right.tab.document'))
    expect(fake.slots.map(entry => entry.spec.key))
      .toEqual([SCHEMATIC_BODY_ID, PCB_BODY_ID, SYMBOL_BODY_ID, FOOTPRINT_BODY_ID, STEP_BODY_ID, MODEL_BODY_ID])
    expect(fake.slots.every(entry => entry.spec.name === 'sidebar.right.tab.document')).toBe(true)
    // A body is useless without its definition, so both live under one effect label each.
    expect(fake.effects).toEqual([
      `hardware-ui: document ${SCHEMATIC_BODY_ID}`,
      `hardware-ui: document ${PCB_BODY_ID}`,
      `hardware-ui: document ${SYMBOL_BODY_ID}`,
      `hardware-ui: document ${FOOTPRINT_BODY_ID}`,
      `hardware-ui: document ${STEP_BODY_ID}`,
      `hardware-ui: document ${MODEL_BODY_ID}`,
      `hardware-ui: document body ${SCHEMATIC_BODY_ID}`,
      `hardware-ui: document body ${PCB_BODY_ID}`,
      `hardware-ui: document body ${SYMBOL_BODY_ID}`,
      `hardware-ui: document body ${FOOTPRINT_BODY_ID}`,
      `hardware-ui: document body ${STEP_BODY_ID}`,
      `hardware-ui: document body ${MODEL_BODY_ID}`,
    ])
  })

  it('injects the kind each ECAD body renders', () => {
    const fake = fakeContext()
    installDocumentPreviews(fake.ctx)
    expect(fake.slots[0]?.spec.inject?.('session-1')).toEqual({ kind: 'schematic' })
    expect(fake.slots[1]?.spec.inject?.('session-1')).toEqual({ kind: 'pcb' })
    expect(fake.slots[2]?.spec.inject?.('session-1')).toEqual({ kind: 'symbol' })
    expect(fake.slots[3]?.spec.inject?.('session-1')).toEqual({ kind: 'footprint' })
  })

  it('passes the sheet probe through when the host provides one', () => {
    const fake = fakeContext()
    const probe = async (): Promise<boolean> => true
    installDocumentPreviews(fake.ctx, { probeSheet: () => probe })
    expect(fake.slots[0]?.spec.inject?.('session-1')).toEqual({ kind: 'schematic', probeSheet: probe })
    // One body serves all four ECAD kinds, so the probe rides along with each;
    // a library declares no sheets, so it never calls one.
    expect(fake.slots[2]?.spec.inject?.('session-1')).toEqual({ kind: 'symbol', probeSheet: probe })
    expect(fake.slots[3]?.spec.inject?.('session-1')).toEqual({ kind: 'footprint', probeSheet: probe })
  })

  it('takes the reader URL from the host when one is supplied', () => {
    const fake = fakeContext()
    installDocumentPreviews(fake.ctx, { stepWasmUrl: '/custom/occt.wasm' })
    expect(fake.slots[4]?.spec.inject?.()).toEqual({ wasmUrl: '/custom/occt.wasm' })
  })

  it('injects the companion reader into the mesh body, and nothing when it is absent', () => {
    const read = async (): Promise<Uint8Array | undefined> => undefined
    const fake = fakeContext()
    installDocumentPreviews(fake.ctx, { readCompanion: sessionId => (sessionId === 'session-1' ? read : undefined) })
    expect(fake.slots[5]?.spec.inject?.('session-1')).toEqual({ readCompanion: read })
    // The reader is per session, so a different tab cannot borrow another's.
    expect(fake.slots[5]?.spec.inject?.('session-2')).toEqual({})

    const bare = fakeContext()
    installDocumentPreviews(bare.ctx)
    // Absent, not a stub that fails: the adapters then report every companion as
    // unreadable instead of pretending they tried.
    expect(bare.slots[5]?.spec.inject?.('session-1')).toEqual({})
  })

  it('registers nothing when the Host has no document seats, instead of throwing', () => {
    expect(() => installDocumentPreviews({})).not.toThrow()
    const slotsOnly: RecordedSlot[] = []
    installDocumentPreviews({
      slots: { inject: (_key, callback) => callback(), register: (spec) => { slotsOnly.push({ spec: spec as RecordedSlot['spec'], component: undefined }); return () => {} } },
    })
    expect(slotsOnly).toEqual([])
  })

  it('retires every registration when the plugin unloads', () => {
    const fake = fakeContext()
    installDocumentPreviews(fake.ctx)
    expect(fake.definitions).toHaveLength(6)
    fake.disposeAll()
    expect(fake.definitions).toHaveLength(0)
    expect(fake.slots).toHaveLength(0)
  })
})

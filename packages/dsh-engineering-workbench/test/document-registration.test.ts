// @vitest-environment jsdom
/**
 * 工作台接管的两个文档后缀。
 *
 * 这是"文件点击 → 哪个视图"的接线本身：定义、body、子图探针三样必须成对出现，
 * 少一样就是"文件打开成空白"或"层次里的子图永远标成不可读"。
 */
import { expect, it, vi } from 'vitest'

// body 的渲染链路会用到渲染器；这个文件只验注册，不画图。
vi.mock('@huaqiu/ecad-renderer', async importOriginal => ({ ...await importOriginal<typeof import('@huaqiu/ecad-renderer')>(),
  renderSchematic: vi.fn(), renderPcb: vi.fn(), renderSymbol: vi.fn(), renderFootprint: vi.fn(),
}))
vi.mock('../../dsh-hardware-ui/src/client/transport', () => ({
  loadProjects: vi.fn(),
  messageOf: String,
  loadArtifactSource: vi.fn(() => new Promise(() => {})),
}))

import type { DocumentPreviewDefinition } from '../../dsh-hardware-ui/src/client/document/contract'
import {
  installProjectDocumentViews,
  projectDocumentDefinitions,
  PCB_DOCUMENT_ID,
  SCHEMATIC_DOCUMENT_ID,
  type ProbeRemote,
  type ProjectDocumentContext,
} from '../src/document/index'
import { EcadProjectBody } from '../src/document/EcadProjectBody'

interface RecordedSlot {
  readonly spec: { readonly name: string; readonly key: string; readonly inject?: (...args: unknown[]) => object }
  readonly component: unknown
}

interface Fake {
  ctx: ProjectDocumentContext
  definitions: DocumentPreviewDefinition[]
  slots: RecordedSlot[]
  bodies: string[]
  effects: string[]
  disposeAll(): void
}

function fakeContext(): Fake {
  const definitions: DocumentPreviewDefinition[] = []
  const slots: RecordedSlot[] = []
  const bodies: string[] = []
  const effects: string[] = []
  const disposers: (() => void)[] = []
  const ctx: ProjectDocumentContext = {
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
        const entry = { spec: spec as RecordedSlot['spec'], component }
        slots.push(entry)
        return () => {
          const index = slots.indexOf(entry)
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

/** 只回答一个字：读一个字节能不能成。 */
function fakeRemote(answer: boolean | Error): ProbeRemote & { calls: unknown[][] } {
  const calls: unknown[][] = []
  return {
    calls,
    async readBytes(session, path, options, signal) {
      calls.push([session, path, options, signal])
      if (answer instanceof Error) throw answer
      return { ok: answer }
    },
  }
}

it('claims exactly the two suffixes a project can describe', () => {
  const definitions = projectDocumentDefinitions()

  expect(definitions.map(definition => definition.id)).toEqual([SCHEMATIC_DOCUMENT_ID, PCB_DOCUMENT_ID])
  expect(definitions.map(definition => definition.extensions)).toEqual([['kicad_sch'], ['kicad_pcb']])
  for (const definition of definitions) {
    // 外部实现压过内置纯文本视图；整文件读取后才能交给工程模型解析。
    expect(definition.priority).toBe('extension')
    expect(definition.loading).toBe('bytes-complete')
    expect(definition.wrap).toBe(false)
    expect(definition.title()).not.toBe('')
  }
})

it('registers one body per definition under the same id, carrying the document kind', () => {
  const fake = fakeContext()
  installProjectDocumentViews(fake.ctx)

  expect(fake.definitions.map(definition => definition.id)).toEqual([SCHEMATIC_DOCUMENT_ID, PCB_DOCUMENT_ID])
  expect(fake.bodies).toEqual(['sidebar.right.tab.document', 'sidebar.right.tab.document'])
  expect(fake.slots.map(entry => entry.spec.key)).toEqual([SCHEMATIC_DOCUMENT_ID, PCB_DOCUMENT_ID])
  expect(fake.slots.every(entry => entry.component === EcadProjectBody)).toBe(true)
  expect(fake.effects).toEqual([
    `engineering-workbench: document schematic`,
    `engineering-workbench: document body schematic`,
    `engineering-workbench: document pcb`,
    `engineering-workbench: document body pcb`,
  ])
  expect(fake.slots[0]?.spec.inject?.('session-1')).toEqual({ kind: 'schematic' })
  expect(fake.slots[1]?.spec.inject?.('session-1')).toEqual({ kind: 'pcb' })
})

it('answers child-sheet existence with one byte read through the session', async () => {
  const remote = fakeRemote(true)
  const fake = fakeContext()
  installProjectDocumentViews(fake.ctx, remote)
  const inject = fake.slots[0]?.spec.inject?.('session-1') as { probeSheet?: (path: string, signal: AbortSignal) => Promise<boolean> }
  const signal = new AbortController().signal

  await expect(inject.probeSheet?.('/lab/power.kicad_sch', signal)).resolves.toBe(true)
  expect(remote.calls).toEqual([['session-1', '/lab/power.kicad_sch', { range: { offset: 0, length: 1 } }, signal]])
})

it('reports a sheet it cannot read, instead of failing the document', async () => {
  const fake = fakeContext()
  installProjectDocumentViews(fake.ctx, fakeRemote(new Error('offline')))
  const inject = fake.slots[0]?.spec.inject?.('s-1') as { probeSheet: (path: string, signal: AbortSignal) => Promise<boolean> }

  await expect(inject.probeSheet('/lab/a.kicad_sch', new AbortController().signal)).resolves.toBe(false)
})

it('omits the probe when the host has no workspace read', () => {
  const fake = fakeContext()
  installProjectDocumentViews(fake.ctx)
  // 缺席不是"读失败"：body 据此只列出引用，不断言文件在不在。
  expect(fake.slots[0]?.spec.inject?.('session-1')).toEqual({ kind: 'schematic' })
})

it('registers nothing when the host has no document seats', () => {
  expect(() => installProjectDocumentViews({})).not.toThrow()
  const slots: RecordedSlot[] = []
  installProjectDocumentViews({
    slots: {
      inject: (_key, callback) => callback(),
      register: (spec) => {
        slots.push({ spec: spec as RecordedSlot['spec'], component: undefined })
        return () => {}
      },
    },
  })
  expect(slots).toEqual([])
})

it('retires every registration when the plugin unloads', () => {
  const fake = fakeContext()
  installProjectDocumentViews(fake.ctx)
  expect(fake.definitions).toHaveLength(2)
  fake.disposeAll()
  expect(fake.definitions).toHaveLength(0)
  expect(fake.slots).toHaveLength(0)
})

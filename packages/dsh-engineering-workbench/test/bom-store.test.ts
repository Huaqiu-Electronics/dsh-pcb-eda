import { describe, expect, it } from 'vitest'
import type { BomDomain, StorageFacility } from '../src/bom/store'
import { ProjectBomStore, RevisionConflictError } from '../src/bom/store'
import type { BomActor } from '../src/bom/model'
import type { BoardPosition, OrderSnapshot } from '../src/bom/order'
import { OrderBlockedError } from '../src/bom/order'
import type { ExtractResult } from '../src/bom/reconcile'

const NOW = '2026-12-01T00:00:00Z'
const PROJECT = { projectId: 'p1', projectPath: '/lab/board/main.kicad_pro' }
const OTHER = { projectId: 'p2', projectPath: '/lab/other/main.kicad_pro' }

/** An in-memory stand-in for the Host's per-record storage domain. */
function facility(records = new Map<string, unknown>()): StorageFacility {
  return {
    async open(): Promise<BomDomain> {
      return {
        table: () => ({
          get: (key: string) => records.get(key),
          put: async (key: string, value: unknown) => { records.set(key, value) },
        }),
        close: async () => {},
      }
    },
  }
}

let ids = 0
function storeOn(records = new Map<string, unknown>()) {
  const warnings: string[] = []
  const store = new ProjectBomStore({
    facility: () => facility(records),
    now: () => NOW,
    createId: () => `id${String(++ids)}`,
    warn: message => warnings.push(message),
  })
  return { store, records, warnings }
}

function extraction(parts: { designator: string; value: string; dnp?: boolean }[]): ExtractResult {
  return {
    components: parts.map(part => ({
      attributes: {
        designator: part.designator,
        value: part.value,
        footprint: 'R_0603',
        description: '',
        properties: {},
        dnp: part.dnp ?? false,
        qtyPerAssembly: 1,
      },
    })),
    designFingerprint: 'f1',
    extractedAt: NOW,
    complete: true,
  }
}

const positions: BoardPosition[] = [
  { designator: 'R1', x: 1, y: 2, rotation: 0 },
  { designator: 'R2', x: 3, y: 4, rotation: 90 },
]
const deps = { positions: async () => positions, board: '/lab/board/main.kicad_pcb' }

describe('the BOM store', () => {
  it('survives a restart and keeps per-project documents apart', async () => {
    const { store, records } = storeOn()
    await store.reconcile(PROJECT, extraction([{ designator: 'R1', value: '10k' }]))
    const first = await store.read(PROJECT)
    const item = first.procurementItems[0]
    if (item === undefined) throw new Error('no item')
    await store.applyOperations(PROJECT, first.revision, [{
      kind: 'setPurchase', procurementItemId: item.procurementItemId,
      purchase: { mpn: 'RC0603-10K', manufacturer: 'Yageo', unitPrice: 0.25, currency: 'CNY' },
    }], 'user')
    await store.reconcile(OTHER, extraction([{ designator: 'U1', value: 'MCU' }]))

    // A fresh process reads what the last one wrote.
    const reopened = storeOn(records).store
    expect((await reopened.read(PROJECT)).procurementItems[0]?.purchase?.mpn).toBe('RC0603-10K')
    const other = await reopened.read(OTHER)
    expect(other.projectPath).toBe(OTHER.projectPath)
    expect(other.procurementItems[0]?.purchase).toBeNull()
    expect(other.components.map(component => component.attributes.designator)).toEqual(['U1'])
  })

  it('initialises a project that has no stored document from the design', async () => {
    const { store, warnings } = storeOn()
    expect((await store.read(PROJECT)).revision).toBe(0)
    const reconciled = await store.reconcile(PROJECT, extraction([{ designator: 'R1', value: '10k' }]))
    expect(reconciled.revision).toBe(1)
    // A new part needs review, but nothing about the read was exceptional.
    expect(warnings).toEqual([])
  })

  it('refuses a stale write and hands back the document to reread', async () => {
    const { store } = storeOn()
    const reconciled = await store.reconcile(PROJECT, extraction([{ designator: 'R1', value: '10k' }]))
    const item = reconciled.procurementItems[0]
    if (item === undefined) throw new Error('no item')

    // The agent read revision 1; the person then changed the note to revision 2.
    await store.applyOperations(PROJECT, 1, [{
      kind: 'setNote', procurementItemId: item.procurementItemId, note: 'human first',
    }], 'user')

    const stale = store.applyOperations(PROJECT, 1, [{
      kind: 'setNote', procurementItemId: item.procurementItemId, note: 'agent',
    }], 'agent')
    await expect(stale).rejects.toBeInstanceOf(RevisionConflictError)
    await expect(stale).rejects.toMatchObject({ current: { revision: 2 } })

    // After rereading, the same intent applies.
    const current = await store.read(PROJECT)
    const applied = await store.applyOperations(PROJECT, current.revision, [{
      kind: 'setNote', procurementItemId: item.procurementItemId, note: 'agent',
    }], 'agent')
    expect(applied.procurementItems[0]?.note).toBe('agent')
    expect(applied.revision).toBe(3)
  })

  it('serialises writes for one project so a read-modify-write cannot interleave', async () => {
    const { store } = storeOn()
    const reconciled = await store.reconcile(PROJECT, extraction([{ designator: 'R1', value: '10k' }]))
    const item = reconciled.procurementItems[0]
    if (item === undefined) throw new Error('no item')
    const results = await Promise.allSettled([
      store.applyOperations(PROJECT, reconciled.revision, [{
        kind: 'setNote', procurementItemId: item.procurementItemId, note: 'first',
      }], 'user'),
      store.applyOperations(PROJECT, reconciled.revision, [{
        kind: 'setNote', procurementItemId: item.procurementItemId, note: 'second',
      }], 'agent'),
    ])
    // Exactly one wins at that revision; the other is told to reread.
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
    expect((await store.read(PROJECT)).revision).toBe(reconciled.revision + 1)
  })
})

describe('order preparation', () => {
  async function prepared(parts: { designator: string; value: string; dnp?: boolean }[]) {
    const started = storeOn()
    const store = started.store
    const document = await store.reconcile(PROJECT, extraction(parts))
    return { ...started, document }
  }

  async function buy(store: ProjectBomStore, mpn: string, actor: BomActor = 'user') {
    const document = await store.read(PROJECT)
    const operations = document.procurementItems.map(item => ([
      { kind: 'setPurchase' as const, procurementItemId: item.procurementItemId, purchase: { mpn, manufacturer: 'Yageo' } },
      { kind: 'confirmPurchase' as const, procurementItemId: item.procurementItemId },
    ])).flat()
    return await store.applyOperations(PROJECT, document.revision, operations, actor)
  }

  it('prepares an order even when no line has a purchase selection', async () => {
    const { store } = await prepared([{ designator: 'R1', value: '10k' }, { designator: 'R2', value: '22k' }])
    // The vendor portal matches or skips unmapped lines, so the Workbench must not
    // refuse an order the user already decided to place.
    const snapshot = await store.prepareOrder(PROJECT, {}, deps)
    expect(snapshot.bomRows.map(row => [row.designators.join(','), row.mpn]))
      .toEqual([['R1', '10k'], ['R2', '22k']])
    expect(snapshot.positions).toHaveLength(2)
  })

  it('refuses an order for a part that has no position on the board', async () => {
    const { store } = await prepared([
      { designator: 'R1', value: '10k' },
      { designator: 'R2', value: '22k' },
      { designator: 'C9', value: '100n' },
    ])
    const failure = store.prepareOrder(PROJECT, {}, deps)
    await expect(failure).rejects.toBeInstanceOf(OrderBlockedError)
    const error = await failure.then(
      () => { throw new Error('the order should have been blocked') },
      (reason: unknown) => reason as OrderBlockedError,
    )
    // Procurement never blocks; a part that cannot be placed still does.
    expect(error.blockers).toEqual([
      expect.objectContaining({ code: 'missing-position', designators: ['C9'] }),
    ])
  })

  it('keeps an unattributable design change as a new part instead of queueing it', async () => {
    const { store } = storeOn()
    await store.reconcile(PROJECT, extraction([{ designator: 'R1', value: '10k' }, { designator: 'R2', value: '10k' }]))
    // R3 has no designator history and two persisted parts share its value and
    // footprint: the change cannot be attributed, so it is kept as a new part.
    const document = await store.reconcile(PROJECT, extraction([{ designator: 'R3', value: '10k' }]))

    expect(document.unresolved).toEqual([])
    const designators = document.components.map(component => component.attributes.designator).sort()
    expect(designators).toEqual(['R1', 'R2', 'R3'])
    // The parts the change could have continued stay alive: archiving one would
    // destroy the only record of whatever was bought for it.
    expect(document.components.filter(component => component.archived === true)).toEqual([])
  })

  it('builds the vendor CSV from confirmed purchases, at the assembly quantity, without DNP parts', async () => {
    const { store } = await prepared([
      { designator: 'R1', value: '10k' },
      { designator: 'R2', value: '10k' },
      { designator: 'D1', value: 'LED', dnp: true },
    ])
    await buy(store, 'RC0603-10K')
    const snapshot = await store.prepareOrder(PROJECT, { assemblyQty: 3 }, deps)

    expect(snapshot.assemblyQty).toBe(3)
    expect(snapshot.documentRevision).toBe((await store.read(PROJECT)).revision)
    expect(snapshot.vendorBomCsv.startsWith('\uFEFF序号,型号,规格参数,封装,品牌,位号,单机用量')).toBe(true)
    // One line for the two identical resistors, with the confirmed part number.
    expect(snapshot.bomRows).toHaveLength(1)
    expect(snapshot.bomRows[0]?.designators).toEqual(['R1', 'R2'])
    expect(snapshot.bomRows[0]?.mpn).toBe('RC0603-10K')
    expect(snapshot.vendorBomCsv).toContain('RC0603-10K')
    expect(snapshot.vendorBomCsv).not.toContain('LED')
    expect(snapshot.positions).toHaveLength(2)
  })

  it('reports placement gaps by designator', async () => {
    const { store } = await prepared([{ designator: 'R1', value: '10k' }, { designator: 'R2', value: '22k' }])
    await buy(store, 'RC0603-10K')
    const partial = { positions: async () => [positions[0] as BoardPosition], board: deps.board }
    const failure = store.prepareOrder(PROJECT, {}, partial)
    await expect(failure).rejects.toMatchObject({
      blockers: [expect.objectContaining({ code: 'missing-position', designators: ['R2'] })],
    })
  })

  it('refuses to submit a snapshot the BOM has moved past', async () => {
    const { store } = await prepared([{ designator: 'R1', value: '10k' }])
    await buy(store, 'RC0603-10K')
    const snapshot: OrderSnapshot = await store.prepareOrder(PROJECT, {}, deps)
    await expect(store.verifySnapshot(PROJECT, snapshot.snapshotId)).resolves.toBe(snapshot)

    const document = await store.read(PROJECT)
    const item = document.procurementItems[0]
    if (item === undefined) throw new Error('no item')
    await store.applyOperations(PROJECT, document.revision, [{
      kind: 'setPurchase', procurementItemId: item.procurementItemId, purchase: { mpn: 'RC0603-22K' },
    }], 'user')

    await expect(store.verifySnapshot(PROJECT, snapshot.snapshotId)).rejects.toThrow(/Prepare the order again/u)
    // The snapshot itself is untouched: submission sends exactly what was prepared.
    expect(store.snapshot(snapshot.snapshotId)?.vendorBomCsv).toBe(snapshot.vendorBomCsv)
  })
})

import { describe, expect, it } from 'vitest'
import { rebuildGroups, type BomGroup } from '../src/bom/grouping'
import type { BomComponent, BomDocument, ProcurementItem, PurchaseSelection } from '../src/bom/model'
import { emptyDocument } from '../src/bom/model'
import { applyOperations, regroup } from '../src/bom/operations'
import { candidateIdOf } from '../src/bom/normalize'

const NOW = '2026-12-01T00:00:00Z'

/** Ids must be unique per call or `putItem` would merge two new lines. */
let ids = 0
const context = { now: NOW, actor: 'user' as const, createId: () => `id${String(++ids)}` }

function component(componentId: string, designator: string, value: string): BomComponent {
  return {
    componentId,
    attributes: {
      designator, value, footprint: 'R_0603', description: '', properties: {}, dnp: false, qtyPerAssembly: 1,
    },
    source: 'design',
    firstSeenAt: NOW,
  }
}

let seq = 0
function grouped(components: BomComponent[], items: readonly ProcurementItem[] = [], assemblyQty = 5) {
  return rebuildGroups(components, items, {
    assemblyQty, now: NOW, actor: 'user', createItemId: () => `p${String(++seq)}`,
  })
}

function purchase(mpn: string): PurchaseSelection {
  return { mpn, manufacturer: 'Yageo', manufacturerId: '1', unitPrice: 0.25, currency: 'CNY' }
}

function itemOf(groups: readonly BomGroup[], items: readonly ProcurementItem[], designator: string): ProcurementItem {
  const group = groups.find(candidate => candidate.componentIds.some(id => id === designator))
    ?? groups.find(candidate => candidate.componentIds.length > 0)
  const item = items.find(candidate => candidate.procurementItemId === group?.procurementItemId)
  if (item === undefined) throw new Error('no item')
  return item
}

describe('grouping', () => {
  it('buys equivalent parts once and keeps a different value on its own line', () => {
    const result = grouped([component('a', 'R1', '10k'), component('b', 'R2', '10k'), component('c', 'R3', '22k')])
    expect(result.groups).toHaveLength(2)
    const shared = result.groups.find(group => group.componentIds.length === 2)
    expect(shared?.componentIds).toEqual(['a', 'b'])
    // Two parts per assembly per line, times five assemblies.
    expect(shared?.demand).toBe(10)
  })

  it('gives DNP parts no procurement quantity', () => {
    const dnp = component('a', 'R1', '10k')
    dnp.attributes.dnp = true
    const result = grouped([dnp, component('b', 'R2', '10k')])
    // Placement status is part of the requirement, so a DNP part is its own line;
    // it is still shown, and it contributes nothing to what is bought.
    expect(result.groups).toHaveLength(2)
    const notPlaced = result.groups.find(group => group.dnp)
    expect(notPlaced?.demand).toBe(0)
    expect(result.groups.find(group => !group.dnp)?.demand).toBe(5)
  })

  it('keeps a confirmed purchase on the larger half of a split and re-asks for the other', () => {
    const before = grouped([component('a', 'R1', '10k'), component('b', 'R2', '10k')])
    const bought: ProcurementItem = {
      ...(before.procurementItems[0] as ProcurementItem),
      purchase: purchase('RC0603-10K'),
      needsConfirmation: undefined,
    }
    // R2 changes value: the old item must stay with R1 and R2 becomes a new line
    // whose inherited selection is explicitly unconfirmed.
    const after = grouped([component('a', 'R1', '10k'), component('b', 'R2', '22k')], [bought])
    expect(after.procurementItems).toHaveLength(2)
    const kept = itemOf(after.groups, after.procurementItems, 'a')
    expect(kept.procurementItemId).toBe(bought.procurementItemId)
    expect(kept.purchase?.mpn).toBe('RC0603-10K')
    expect(kept.needsConfirmation).toBeUndefined()
    const split = after.procurementItems.find(item => item.procurementItemId !== bought.procurementItemId)
    // The decision comes along as a suggestion, and the order path will refuse it.
    expect(split?.purchase?.mpn).toBe('RC0603-10K')
    expect(split?.needsConfirmation).toBe(true)
  })

  it('re-asks for confirmation when two different purchases are merged into one line', () => {
    const first = grouped([component('a', 'R1', '10k')])
    const second = grouped([component('b', 'R2', '10k')])
    const items: ProcurementItem[] = [
      { ...(first.procurementItems[0] as ProcurementItem), purchase: purchase('A-10K') },
      { ...(second.procurementItems[0] as ProcurementItem), purchase: purchase('B-10K') },
    ]
    // R2 is edited to 10k/0603 and so joins R1's line; two vendors cannot both win.
    const merged = grouped([component('a', 'R1', '10k'), component('b', 'R2', '10k')], items)
    expect(merged.groups).toHaveLength(1)
    expect(merged.procurementItems).toHaveLength(1)
    expect(merged.procurementItems[0]?.needsConfirmation).toBe(true)
  })

  it('keeps candidates but not the confirmation when a value changes under a purchase', () => {
    const before = grouped([component('a', 'R1', '10k')])
    const bought: ProcurementItem = {
      ...(before.procurementItems[0] as ProcurementItem),
      purchase: purchase('RC0603-10K'),
      candidates: [{ mpn: 'RC0603-10K', manufacturer: 'Yageo', manufacturerId: '1', offers: [] }],
    }
    const after = grouped([component('a', 'R1', '22k')], [bought])
    const item = itemOf(after.groups, after.procurementItems, 'a')
    expect(item.procurementItemId).toBe(bought.procurementItemId)
    expect(item.candidates).toHaveLength(1)
    expect(item.needsConfirmation).toBe(true)
  })
})

describe('operations', () => {
  function document(): BomDocument {
    const base = emptyDocument('p', '/lab/main.kicad_pro', NOW)
    const withParts: BomDocument = {
      ...base,
      assemblyQty: 5,
      components: [component('a', 'R1', '10k'), component('b', 'R2', '10k')],
    }
    return regroup(withParts, context)
  }

  it('records a selection as unconfirmed until somebody confirms it', () => {
    const start = document()
    const item = start.procurementItems[0] as ProcurementItem
    const chosen = applyOperations(start, [{
      kind: 'setPurchase', procurementItemId: item.procurementItemId, purchase: purchase('RC0603-10K'),
    }], context)
    expect(chosen.procurementItems[0]?.purchase?.mpn).toBe('RC0603-10K')
    // Choosing is not confirming: ordering must still ask.
    expect(chosen.procurementItems[0]?.needsConfirmation).toBe(true)
    expect(chosen.revision).toBe(start.revision + 1)

    const confirmed = applyOperations(chosen, [{
      kind: 'confirmPurchase', procurementItemId: item.procurementItemId,
    }], context)
    expect(confirmed.procurementItems[0]?.needsConfirmation).toBeUndefined()
    expect(confirmed.procurementItems[0]?.purchase?.mpn).toBe('RC0603-10K')
  })

  it('lets an agent leave a note and clear a selection like a person would', () => {
    const start = document()
    const item = start.procurementItems[0] as ProcurementItem
    const withNote = applyOperations(start, [
      { kind: 'setNote', procurementItemId: item.procurementItemId, note: 'ask the vendor about tape size' },
      { kind: 'setPurchase', procurementItemId: item.procurementItemId, purchase: purchase('RC0603-10K') },
    ], { ...context, actor: 'agent' })
    expect(withNote.procurementItems[0]?.note).toBe('ask the vendor about tape size')
    expect(withNote.procurementItems[0]?.updatedBy).toBe('agent')

    const cleared = applyOperations(withNote, [
      { kind: 'clearPurchase', procurementItemId: item.procurementItemId },
    ], context)
    expect(cleared.procurementItems[0]?.purchase).toBeNull()
    expect(cleared.procurementItems[0]?.needsConfirmation).toBeUndefined()
  })

  it('drops a purchase when the chosen candidate is rejected', () => {
    const start = document()
    const item = start.procurementItems[0] as ProcurementItem
    const candidate = { mpn: 'RC0603-10K', manufacturer: 'Yageo', manufacturerId: '1', offers: [] }
    const chosen = applyOperations(start, [
      { kind: 'setCandidates', procurementItemId: item.procurementItemId, candidates: [candidate] },
      { kind: 'setPurchase', procurementItemId: item.procurementItemId, purchase: purchase('RC0603-10K') },
    ], context)
    const rejected = applyOperations(chosen, [{
      kind: 'rejectCandidate',
      procurementItemId: item.procurementItemId,
      // Candidate ids are derived from the part, so no stored row is needed.
      candidateId: candidateIdOf(candidate),
    }], context)
    expect(rejected.procurementItems[0]?.purchase).toBeNull()
    expect(rejected.procurementItems[0]?.candidates).toEqual([])
  })

  it('refuses to edit a design part as if it were manual', () => {
    const start = document()
    expect(() => applyOperations(start, [{
      kind: 'editManualComponent', componentId: 'a',
      attributes: { designator: 'R1', value: '22k' },
    }], context)).toThrow(/schematic/u)
  })

  it('adds a manual part and counts it in the assembly quantity', () => {
    const start = document()
    const added = applyOperations(start, [{
      kind: 'addManualComponent',
      attributes: { designator: 'J9', value: 'SMA-KE', footprint: 'SMA' },
    }], context)
    const manual = added.components.find(entry => entry.source === 'manual')
    expect(manual?.attributes.designator).toBe('J9')
    expect(added.procurementItems).toHaveLength(start.procurementItems.length + 1)
  })
})

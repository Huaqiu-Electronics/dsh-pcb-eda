import { describe, expect, it } from 'vitest'
import type { BomComponent } from '../src/bom/model'
import { reconcileComponents, type ExtractResult } from '../src/bom/reconcile'

const NOW = '2026-12-01T00:00:00Z'

let counter = 0
const nextId = (): string => `c${String(++counter)}`

function stored(
  componentId: string,
  designator: string,
  value: string,
  footprint = 'R_0603',
  extra: Partial<BomComponent> = {},
): BomComponent {
  return {
    componentId,
    attributes: {
      designator, value, footprint, description: '', properties: {}, dnp: false, qtyPerAssembly: 1,
    },
    source: 'design',
    firstSeenAt: NOW,
    ...extra,
  }
}

function extraction(
  components: { designator: string; value: string; footprint?: string; dnp?: boolean }[],
  complete = true,
): ExtractResult {
  return {
    components: components.map(component => ({
      attributes: {
        designator: component.designator,
        value: component.value,
        footprint: component.footprint ?? 'R_0603',
        description: '',
        properties: {},
        dnp: component.dnp ?? false,
        qtyPerAssembly: 1,
      },
    })),
    designFingerprint: 'f',
    extractedAt: NOW,
    complete,
  }
}

function reconcile(persisted: BomComponent[], extracted: ExtractResult) {
  counter = 0
  return reconcileComponents(persisted, extracted.components, {
    now: NOW, assemblyQty: 5, complete: extracted.complete, createId: nextId,
  })
}

describe('design reconciliation', () => {
  it('adds a component the design now contains, and records it as a review item', () => {
    const outcome = reconcile([], extraction([{ designator: 'R1', value: '10k' }]))
    expect(outcome.components).toHaveLength(1)
    expect(outcome.addedIds).toEqual(['c1'])
    // A new part is visible immediately, and one review row says where it came from.
    expect(outcome.unresolved).toEqual([expect.objectContaining({
      reason: 'no-candidate',
      designator: 'R1',
      createdComponentId: 'c1',
    })])
  })

  it('archives a deleted component and keeps it in the document', () => {
    const outcome = reconcile(
      [stored('old', 'R1', '10k'), stored('keep', 'R2', '1k')],
      extraction([{ designator: 'R2', value: '1k' }]),
    )
    const archived = outcome.components.find(component => component.componentId === 'old')
    // Archiving hides it from the grid but keeps the row, which is the only place
    // its procurement history can live.
    expect(archived?.archived).toBe(true)
    expect(outcome.archivedIds).toEqual(['old'])
    expect(outcome.components.find(component => component.componentId === 'keep')?.archived).toBe(false)
  })

  it('never archives anything from an incomplete extraction', () => {
    const outcome = reconcile(
      [stored('a', 'R1', '10k'), stored('b', 'R2', '1k')],
      extraction([{ designator: 'R1', value: '10k' }], false),
    )
    expect(outcome.archivedIds).toEqual([])
    expect(outcome.skippedArchive).toBe(true)
    expect(outcome.components.every(component => component.archived !== true)).toBe(true)
  })

  it('keeps the component id when a designator is renamed and the part is the same', () => {
    const outcome = reconcile([stored('r1', 'R1', '10k')], extraction([{ designator: 'R7', value: '10k' }]))
    expect(outcome.components).toHaveLength(1)
    expect(outcome.components[0]?.componentId).toBe('r1')
    expect(outcome.components[0]?.attributes.designator).toBe('R7')
    expect(outcome.addedIds).toEqual([])
    expect(outcome.archivedIds).toEqual([])
  })

  it('keeps identity when a value changes, and reports the change', () => {
    const outcome = reconcile([stored('r1', 'R1', '10k')], extraction([{ designator: 'R1', value: '22k' }]))
    expect(outcome.components[0]?.componentId).toBe('r1')
    expect(outcome.components[0]?.attributes.value).toBe('22k')
    // The purchase decision for `10k` is now questionable; the caller flags it.
    expect(outcome.changedIds).toEqual(['r1'])
    expect(outcome.unresolved).toEqual([])
  })

  it('asks instead of guessing when two persisted parts could be the same rename', () => {
    const outcome = reconcile(
      [stored('a', 'R1', '10k'), stored('b', 'R2', '10k')],
      extraction([{ designator: 'R9', value: '10k' }]),
    )
    expect(outcome.unresolved).toEqual([expect.objectContaining({
      reason: 'ambiguous',
      candidateComponentIds: ['a', 'b'],
    })])
    // Neither candidate is archived: archiving would drop the purchase the user is
    // being asked about.
    expect(outcome.archivedIds).toEqual([])
    // The design row is still visible, as a new component that resolution can merge.
    const created = outcome.unresolved[0]?.createdComponentId
    expect(created).toBeDefined()
    expect(outcome.components.find(component => component.componentId === created)?.attributes.value).toBe('10k')
  })

  it('reports a designator the extraction produced twice instead of summing it', () => {
    const outcome = reconcile([], extraction([
      { designator: 'R1', value: '10k' }, { designator: 'R1', value: '22k' },
    ]))
    expect(outcome.unresolved).toEqual(expect.arrayContaining([
      expect.objectContaining({ reason: 'designator-conflict', designator: 'R1' }),
    ]))
    expect(outcome.components).toHaveLength(1)
  })

  it('ignores adapter metadata when recognising a component', () => {
    const before = stored('r1', 'R1', '10k', 'R_0603', {
      adapterMetadata: { adapter: 'kicad', identity: { row: '3' } },
    })
    const without = reconcile([before], extraction([{ designator: 'R1', value: '10k' }]))
    expect(without.components[0]?.componentId).toBe('r1')
    expect(without.changedIds).toEqual([])
    expect(without.components[0]?.adapterMetadata).toBeUndefined()
  })

  it('keeps manual components through a refresh and orders them after the design', () => {
    const manual: BomComponent = {
      componentId: 'm1',
      attributes: {
        designator: 'J9', value: 'SMA', footprint: 'SMA', description: '', properties: {},
        dnp: false, qtyPerAssembly: 1,
      },
      source: 'manual',
      firstSeenAt: NOW,
    }
    const outcome = reconcile([manual, stored('r1', 'R1', '10k')], extraction([{ designator: 'R1', value: '10k' }]))
    expect(outcome.components.map(component => component.componentId)).toEqual(['r1', 'm1'])
    expect(outcome.archivedIds).toEqual([])
  })
})

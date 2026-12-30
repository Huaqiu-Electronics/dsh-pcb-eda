import { describe, expect, it, vi } from 'vitest'
import { DfmOwnership } from '../src/dfm-ownership'

describe('shared HQDFM window ownership', () => {
  it('claims the window for the latest active tab and hands it back on hide', () => {
    const arbiter = new DfmOwnership()
    let aVisible = true
    const reclaimB = vi.fn()
    const reclaimA = vi.fn()
    const leaveA = arbiter.join({ id: 'a', visible: () => aVisible, conceal: vi.fn(), reclaim: reclaimA })
    const leaveB = arbiter.join({ id: 'b', visible: () => true, conceal: vi.fn(), reclaim: reclaimB })

    arbiter.claim('a')
    expect(arbiter.activeOwner).toBe('a')
    arbiter.claim('b')
    expect(arbiter.activeOwner).toBe('b')

    arbiter.release('b')
    expect(arbiter.activeOwner).toBe('a')
    expect(reclaimA).toHaveBeenCalledTimes(1)

    aVisible = false
    arbiter.release('a')
    expect(arbiter.activeOwner).toBe('b')
    expect(reclaimB).toHaveBeenCalledTimes(1)

    leaveB()
    leaveA()
    expect(arbiter.empty).toBe(true)
  })

  it('hands the claim to another visible tab when the holder unmounts', () => {
    const arbiter = new DfmOwnership()
    const reclaim = vi.fn()
    const leaveA = arbiter.join({ id: 'a', visible: () => true, conceal: vi.fn(), reclaim: vi.fn() })
    arbiter.join({ id: 'b', visible: () => true, conceal: vi.fn(), reclaim })
    arbiter.claim('a')

    leaveA()
    expect(arbiter.activeOwner).toBe('b')
    expect(reclaim).toHaveBeenCalledTimes(1)
  })

  it('keeps the claim empty when no other tab is visible', () => {
    const arbiter = new DfmOwnership()
    const leaveA = arbiter.join({ id: 'a', visible: () => true, conceal: vi.fn(), reclaim: vi.fn() })
    const reclaimB = vi.fn()
    arbiter.join({ id: 'b', visible: () => false, conceal: vi.fn(), reclaim: reclaimB })
    arbiter.claim('a')

    leaveA()
    expect(arbiter.activeOwner).toBeUndefined()
    expect(reclaimB).not.toHaveBeenCalled()
  })
})

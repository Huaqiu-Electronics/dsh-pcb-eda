import { describe, expect, it, vi } from 'vitest'
import {
  requestMarketView,
  subscribeMarketView,
  takePendingMarketView,
} from '../src/client/navigation'

describe('market view requests', () => {
  it('parks a request while no page is mounted and hands it over once', () => {
    requestMarketView('discover')
    expect(takePendingMarketView()).toBe('discover')
    expect(takePendingMarketView()).toBeNull()
  })

  it('keeps only the latest parked request', () => {
    requestMarketView('discover')
    requestMarketView('installed')
    expect(takePendingMarketView()).toBe('installed')
  })

  it('delivers at once to a mounted page instead of parking', () => {
    const listener = vi.fn()
    const off = subscribeMarketView(listener)
    requestMarketView('discover')
    expect(listener).toHaveBeenCalledWith('discover')
    expect(takePendingMarketView()).toBeNull()
    off()
  })

  it('stops delivering after the page unmounts and parks again', () => {
    const listener = vi.fn()
    const off = subscribeMarketView(listener)
    off()
    requestMarketView('discover')
    expect(listener).not.toHaveBeenCalled()
    expect(takePendingMarketView()).toBe('discover')
  })

  it('keeps delivering when one listener throws', () => {
    const broken = (): void => { throw new Error('broken subscriber') }
    const healthy = vi.fn()
    const offBroken = subscribeMarketView(broken)
    const offHealthy = subscribeMarketView(healthy)
    expect(() => requestMarketView('discover')).not.toThrow()
    expect(healthy).toHaveBeenCalledWith('discover')
    offBroken()
    offHealthy()
  })
})

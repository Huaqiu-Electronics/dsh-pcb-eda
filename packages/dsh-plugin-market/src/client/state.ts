/**
 * Shared marketplace state for the browser half.
 *
 * Both slot occupants (the sidebar panel icon and the main workspace page)
 * read the same store through `useSyncExternalStore`: the sidebar badge shows
 * only the count of available updates, and the page refreshes that count after
 * workspace load, install, update, removal and explicit update checks.
 *
 * @module @huaqiu/dsh-plugin-market/client/state
 */
import type { MarketStatus, UpdateCheckResult } from '../shared/contracts'
import { api } from './api'

export interface MarketSharedState {
  readonly status: MarketStatus | null
  readonly availableUpdates: number
  readonly lastCheckedAt: string | null
}

const INITIAL: MarketSharedState = { status: null, availableUpdates: 0, lastCheckedAt: null }

let state: MarketSharedState = INITIAL
const listeners = new Set<() => void>()
let statusInflight: Promise<MarketStatus> | null = null
let workspaceInflight: Promise<MarketStatus | null> | null = null

function emit(): void {
  for (const listener of [...listeners]) listener()
}

export function subscribeMarket(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getMarketState(): MarketSharedState {
  return state
}

export function patchMarketState(patch: Partial<MarketSharedState>): void {
  state = { ...state, ...patch }
  emit()
}

/** Fetch `/status` and fold its update summary into the shared state. */
export function refreshStatus(): Promise<MarketStatus> {
  if (statusInflight === null) {
    statusInflight = api.status()
      .then((status) => {
        patchMarketState({
          status,
          availableUpdates: status.availableUpdates,
          lastCheckedAt: status.lastCheckedAt,
        })
        return status
      })
      .finally(() => {
        statusInflight = null
      })
  }
  return statusInflight
}

/** Explicit Check updates: reconcile + ask the marketplace and update the badge. */
export async function checkUpdatesNow(): Promise<UpdateCheckResult> {
  const result = await api.checkUpdates()
  patchMarketState({ availableUpdates: result.count, lastCheckedAt: result.lastCheckedAt })
  return result
}

/**
 * Workspace-load refresh: status first, then one update check when reachable.
 * Deduplicated so both slot occupants mounting share one round trip.
 */
export function loadWorkspace(): Promise<MarketStatus | null> {
  if (workspaceInflight === null) {
    const run = (async () => {
      let status: MarketStatus
      try {
        status = await refreshStatus()
      } catch {
        return null
      }
      if (status.reachable) {
        try {
          await checkUpdatesNow()
        } catch {
          // Status already carries the warning; the badge keeps the Host's count.
        }
      }
      return status
    })()
    workspaceInflight = run
    void run.finally(() => {
      if (workspaceInflight === run) workspaceInflight = null
    })
  }
  return workspaceInflight
}

/** Best-effort badge refresh after a mutation already succeeded. */
export async function refreshAfterMutation(): Promise<void> {
  try {
    await refreshStatus()
  } catch {
    // The mutation's own result is what the page reports.
  }
}

/** Test-only reset. */
export function __resetMarketState(): void {
  state = INITIAL
  statusInflight = null
  workspaceInflight = null
}

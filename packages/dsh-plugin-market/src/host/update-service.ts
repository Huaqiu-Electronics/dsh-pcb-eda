/**
 * Update checking and per-artifact updates.
 *
 * ```
 * checkUpdates()  → reconcile → installed.json → POST /artifacts/check-updates
 *                   → shared Host state (last checked time + available updates)
 * updateArtifact()→ one install through the marketplace installation service
 * updateAll()     → independent per-artifact update results; one failure never
 *                   aborts the rest of the batch
 * ```
 *
 * No background timers: checking only happens when the Host is asked to check
 * (workspace load, Installed tab, explicit Check updates).
 *
 * @module @huaqiu/dsh-plugin-market/host/update-service
 */
import type {
  ArtifactType,
  HostError,
  InstalledArtifact,
  MarketAvailableUpdate,
  UpdateArtifactResult,
  UpdateBatchResult,
  UpdateCheckResult,
} from '../shared/contracts'
import { ServiceError } from './errors'
import type { InstallError, InstallService } from './install-service'
import { MarketError, type MarketplaceClient } from './marketplace-client'
import type { ReconcileResult, Reconciler } from './reconcile'

export interface UpdateStateSnapshot {
  readonly lastCheckedAt: string | null
  readonly updates: readonly MarketAvailableUpdate[]
  readonly warning?: string
  readonly warningCode?: string
}

export interface UpdateServiceOptions {
  readonly installed: Pick<import('./installed-store').InstalledStore, 'list'>
  readonly reconciler: Pick<Reconciler, 'reconcile'>
  readonly client: Pick<MarketplaceClient, 'checkUpdates'>
  readonly installer: Pick<InstallService, 'install'>
  readonly now?: () => Date
}

export interface UpdateService {
  state(): UpdateStateSnapshot
  /** Re-reconcile and drop updates that no longer match installed state. */
  sync(): Promise<UpdateStateSnapshot>
  checkUpdates(): Promise<UpdateCheckResult>
  updateArtifact(type: ArtifactType, name: string): Promise<UpdateArtifactResult>
  updateAll(): Promise<UpdateBatchResult>
  /** Forget updates for one artifact after an explicit install or removal. */
  forget(type: ArtifactType, name: string): void
}

function keyOf(type: string, name: string): string {
  return `${type}:${name}`
}

function sameIdentity(left: { type: string; name: string }, right: { type: string; name: string }): boolean {
  return left.type === right.type && left.name === right.name
}

function hostErrorOf(error: unknown): HostError {
  if (error instanceof MarketError) {
    return {
      code: error.code ?? error.kind,
      message: error.message,
      ...(typeof error.details?.reason === 'string' ? { params: { reason: error.details.reason } } : {}),
    }
  }
  if (error instanceof Error && 'stage' in error && typeof (error as { stage?: unknown }).stage === 'string') {
    const install = error as InstallError
    return { code: `install_${install.stage}`, message: install.message }
  }
  if (error instanceof Error && 'code' in error && typeof (error as { code?: unknown }).code === 'string') {
    return { code: (error as { code: string }).code, message: error.message }
  }
  return { code: 'internal', message: error instanceof Error ? error.message : String(error) }
}

export function createUpdateService(options: UpdateServiceOptions): UpdateService {
  const { reconciler, client, installer } = options
  const clock = options.now ?? (() => new Date())

  let lastCheckedAt: string | null = null
  let updates: MarketAvailableUpdate[] = []
  let warning: string | undefined
  let warningCode: string | undefined

  function snapshot(): UpdateStateSnapshot {
    return {
      lastCheckedAt,
      updates: [...updates],
      ...(warning === undefined ? {} : { warning }),
      ...(warningCode === undefined ? {} : { warningCode }),
    }
  }

  /** Keep only updates that still describe an installed artifact at its recorded version. */
  function retainValid(entries: readonly InstalledArtifact[]): void {
    const versions = new Map(entries.map((entry) => [keyOf(entry.type, entry.name), entry.version]))
    const seen = new Set<string>()
    updates = updates.filter((update) => {
      const key = keyOf(update.type, update.name)
      if (seen.has(key)) return false
      if (versions.get(key) !== update.installedVersion) return false
      seen.add(key)
      return true
    })
  }

  async function reconcileAndEntries(): Promise<ReconcileResult> {
    return reconciler.reconcile()
  }

  function updateFor(entries: readonly InstalledArtifact[], type: ArtifactType, name: string): MarketAvailableUpdate | null {
    const entry = entries.find((item) => item.type === type && item.name === name)
    if (entry === undefined) return null
    return updates.find(
      (update) => update.type === type && update.name === name && update.installedVersion === entry.version,
    ) ?? null
  }

  async function applyUpdate(
    entry: InstalledArtifact,
    update: MarketAvailableUpdate,
  ): Promise<UpdateArtifactResult> {
    const targetVersion = update.latestVersion
    try {
      await installer.install({ type: update.type, artifactId: update.id, version: targetVersion })
    } catch (error) {
      return {
        type: entry.type,
        name: entry.name,
        status: 'failed',
        installedVersion: entry.version,
        targetVersion,
        error: hostErrorOf(error),
      }
    }
    updates = updates.filter((item) => !sameIdentity(item, update))
    const after = await reconcileAndEntries()
    retainValid(after.entries)
    return {
      type: entry.type,
      name: entry.name,
      status: 'succeeded',
      installedVersion: targetVersion,
      targetVersion,
    }
  }

  async function checkUpdates(): Promise<UpdateCheckResult> {
    const result = await reconcileAndEntries()
    const entries = result.entries
    const checkedAt = clock().toISOString()
    if (entries.length === 0) {
      updates = []
      lastCheckedAt = checkedAt
      warning = undefined
      warningCode = undefined
      return { count: 0, lastCheckedAt: checkedAt, updates: [] }
    }
    try {
      const found = await client.checkUpdates(
        entries.map((entry) => ({ type: entry.type, name: entry.name, version: entry.version })),
      )
      const versions = new Map(entries.map((entry) => [keyOf(entry.type, entry.name), entry.version]))
      const seen = new Set<string>()
      updates = found.filter((update) => {
        const key = keyOf(update.type, update.name)
        if (seen.has(key)) return false
        if (versions.get(key) !== update.installedVersion) return false
        seen.add(key)
        return true
      })
      lastCheckedAt = checkedAt
      warning = undefined
      warningCode = undefined
      return { count: updates.length, lastCheckedAt: checkedAt, updates: [...updates] }
    } catch (error) {
      warning = error instanceof Error ? error.message : String(error)
      warningCode = error instanceof MarketError ? error.kind : 'internal'
      throw error
    }
  }

  async function updateArtifact(type: ArtifactType, name: string): Promise<UpdateArtifactResult> {
    let result = await reconcileAndEntries()
    let entry = result.entries.find((item) => item.type === type && item.name === name)
    if (entry === undefined) {
      throw new ServiceError('not_installed', `${name} is not a marketplace-managed ${type}`)
    }
    let update = updateFor(result.entries, type, name)
    if (update === null) {
      // Nothing cached for this version yet: ask the marketplace once.
      await checkUpdates()
      result = await reconcileAndEntries()
      entry = result.entries.find((item) => item.type === type && item.name === name)
      if (entry === undefined) {
        throw new ServiceError('not_installed', `${name} is not a marketplace-managed ${type}`)
      }
      update = updateFor(result.entries, type, name)
    }
    if (update === null) {
      throw new ServiceError('no_update', `${name} already has the latest published version installed`)
    }
    return applyUpdate(entry, update)
  }

  async function updateAll(): Promise<UpdateBatchResult> {
    let result = await reconcileAndEntries()
    if (updates.length === 0) {
      try {
        await checkUpdates()
      } catch {
        // The batch still reports whatever is known; check failures are
        // visible through `status()` and the explicit Check updates action.
      }
      result = await reconcileAndEntries()
    }
    const targets = updates.filter((update) =>
      result.entries.some(
        (entry) => entry.type === update.type && entry.name === update.name && entry.version === update.installedVersion,
      ),
    )
    const results: UpdateArtifactResult[] = []
    for (const target of targets) {
      // Reconcile before each item so an artifact removed or replaced while
      // the batch runs is reported truthfully instead of updated blindly.
      const current = await reconcileAndEntries()
      const entry = current.entries.find((item) => item.type === target.type && item.name === target.name)
      if (entry === undefined) {
        results.push({
          type: target.type,
          name: target.name,
          status: 'failed',
          installedVersion: target.installedVersion,
          targetVersion: target.latestVersion,
          error: { code: 'not_installed', message: `${target.name} is no longer installed` },
        })
        continue
      }
      if (entry.version !== target.installedVersion) {
        // Something else updated it in the meantime: current state is newer
        // than the snapshot; skip it rather than downgrade.
        results.push({
          type: target.type,
          name: target.name,
          status: 'succeeded',
          installedVersion: entry.version,
          targetVersion: target.latestVersion,
        })
        continue
      }
      try {
        results.push(await applyUpdate(entry, target))
      } catch (error) {
        results.push({
          type: target.type,
          name: target.name,
          status: 'failed',
          installedVersion: entry.version,
          targetVersion: target.latestVersion,
          error: hostErrorOf(error),
        })
      }
    }
    return { results }
  }

  return {
    state: snapshot,

    async sync() {
      const result = await reconcileAndEntries()
      retainValid(result.entries)
      return snapshot()
    },
    checkUpdates,
    updateArtifact,
    updateAll,
    forget(type, name) {
      updates = updates.filter((item) => !(item.type === type && item.name === name))
    },
  }
}

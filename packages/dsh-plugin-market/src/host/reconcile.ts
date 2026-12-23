/**
 * Reconciliation service.
 *
 * `installed.json` records what this plugin *installed*; it is not proof that
 * the artifact still exists:
 *
 * - a plugin is present only when DSH's native `pluginManager.listBundles()`
 *   still reports the bundle installed, enabled or part of the profile;
 * - a skill is present only when `$DSH_HOME/skills/<name>/` exists *and* its
 *   marketplace ownership marker names the same skill. A matching directory
 *   name alone never proves ownership.
 *
 * Entries that fail verification are pruned and the manifest is rewritten
 * atomically. Corrupt state is preserved (the store already moved a corrupt
 * file aside) and an unknown schema version is never rewritten.
 *
 * @module @huaqiu/dsh-plugin-market/host/reconcile
 */
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { ArtifactType, InstalledArtifact } from '../shared/contracts'
import { HIDDEN_BUNDLES, type Lifecycle } from './lifecycle'
import { readSkillMarker } from './skill'
import { skillsRoot, type PluginHome } from './store'
import type { InstalledStore, InstalledStoreIssue } from './installed-store'

export interface PrunedEntry {
  readonly type: ArtifactType
  readonly name: string
  readonly reason: 'plugin_missing' | 'skill_missing' | 'skill_marker_missing' | 'skill_marker_mismatch'
}

export interface ReconcileResult {
  /** Entries confirmed to exist locally after reconciliation. */
  readonly entries: readonly InstalledArtifact[]
  readonly pruned: readonly PrunedEntry[]
  readonly issue?: InstalledStoreIssue
  readonly backupPath?: string
}

export interface ReconcilerOptions {
  readonly installed: InstalledStore
  readonly lifecycle: Pick<Lifecycle, 'bundles'>
  readonly home: PluginHome
  readonly homeRoot: string
}

export interface Reconciler {
  reconcile(): Promise<ReconcileResult>
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

export function createReconciler(options: ReconcilerOptions): Reconciler {
  const { installed, lifecycle, homeRoot } = options

  return {
    async reconcile(): Promise<ReconcileResult> {
      const state = await installed.read()
      const manifestEntries = state.manifest.artifacts
      const issue = state.issue
      const backupPath = state.backupPath

      if (manifestEntries.length === 0) {
        return {
          entries: [],
          pruned: [],
          ...(issue === undefined ? {} : { issue }),
          ...(backupPath === undefined ? {} : { backupPath }),
        }
      }

      // An unreadable plugin manager means plugin existence cannot be verified;
      // keep plugin entries rather than pruning on an absence we cannot prove.
      let bundles: readonly { name: string; installed: boolean; enabled: boolean; availability: string }[] | null
      try {
        bundles = await lifecycle.bundles()
      } catch {
        bundles = null
      }

      const kept: InstalledArtifact[] = []
      const pruned: PrunedEntry[] = []
      const root = skillsRoot(homeRoot)

      for (const entry of manifestEntries) {
        if (entry.type === 'plugin') {
          if (bundles === null) {
            kept.push(entry)
            continue
          }
          const bundle = bundles.find((item) => item.name === entry.name)
          const present =
            bundle !== undefined
            && !HIDDEN_BUNDLES.has(entry.name)
            && (bundle.installed || bundle.enabled || bundle.availability === 'profile')
          if (!present) {
            pruned.push({ type: 'plugin', name: entry.name, reason: 'plugin_missing' })
            continue
          }
          kept.push(entry)
          continue
        }

        // Skill: directory + ownership marker must both agree with the record.
        const directory = join(root, entry.name)
        if (!(await exists(directory))) {
          pruned.push({ type: 'skill', name: entry.name, reason: 'skill_missing' })
          continue
        }
        const marker = await readSkillMarker(directory)
        if (marker === null) {
          pruned.push({ type: 'skill', name: entry.name, reason: 'skill_marker_missing' })
          continue
        }
        if (marker.name !== entry.name || marker.managedBy !== 'huaqiu-plugin-market') {
          pruned.push({ type: 'skill', name: entry.name, reason: 'skill_marker_mismatch' })
          continue
        }
        if (marker.version !== entry.version) {
          pruned.push({ type: 'skill', name: entry.name, reason: 'skill_marker_mismatch' })
          continue
        }
        kept.push(entry)
      }

      if (pruned.length > 0 && issue !== 'unsupported_schema') {
        try {
          await installed.replace({ schemaVersion: 1, artifacts: kept })
        } catch {
          // The store refused the write (unknown schema or I/O); the original
          // state is preserved and callers still see the verified view.
        }
      }

      return {
        entries: kept,
        pruned,
        ...(issue === undefined ? {} : { issue }),
        ...(backupPath === undefined ? {} : { backupPath }),
      }
    },
  }
}

export type { PluginHome }

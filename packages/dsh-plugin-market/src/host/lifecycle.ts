/**
 * The local plugin lifecycle, over DSH's own runtime APIs.
 *
 * Enumeration, enable/disable and uninstall all go through `pluginManager`
 * rather than through this plugin's own bookkeeping: DSH persists the enabled
 * set in the profile manifest and this plugin must not keep a second copy of it
 * (spec §10 "Avoid creating a second independent source of truth for plugin
 * enabled state").
 *
 * What this module adds on top of the raw bundle list is *interpretation*:
 * a display name, whether the source allows sharing, and the install state a
 * catalog entry should show.
 *
 * @module @huaqiu/dsh-plugin-market/host/lifecycle
 */
import type { BundleSourceKind, InstallState, InstalledPlugin, Version } from '../shared/contracts'
import { evaluateShareEligibility, type EligibilityFacts } from './eligibility'
import type { BundleInfoLike, ChangeResultLike, PluginManagerPort } from './install-service'
import { compareVersions } from './semver'

/** The `LocalizedText` shape DSH uses for display strings. */
type LocalizedText = string | Readonly<Record<string, string>>

/** Pick English (or the first available translation) out of a localized field. */
export function localized(value: LocalizedText | undefined): string | undefined {
  if (typeof value === 'string') return value.trim() === '' ? undefined : value
  if (value === undefined) return undefined
  const english = value.en
  if (typeof english === 'string' && english.trim() !== '') return english
  for (const entry of Object.values(value)) {
    if (typeof entry === 'string' && entry.trim() !== '') return entry
  }
  return undefined
}

/** The display name DSH computed for a bundle, falling back to its package name. */
export function displayNameOf(bundle: BundleInfoLike): string {
  const meta = (bundle as { meta?: { title?: LocalizedText } }).meta
  return localized(meta?.title) ?? bundle.name
}

/** The bundle's description, preferring DSH's localized metadata over package.json. */
export function descriptionOf(bundle: BundleInfoLike): string | undefined {
  const meta = (bundle as { meta?: { description?: LocalizedText } }).meta
  const localizedDescription = localized(meta?.description)
  if (localizedDescription !== undefined) return localizedDescription
  const raw = typeof bundle.description === 'string' ? bundle.description.trim() : ''
  return raw === '' ? undefined : raw
}

/** Read one bundle's eligibility facts out of DSH's own metadata. */
export function factsOf(bundle: BundleInfoLike): EligibilityFacts {
  return {
    name: bundle.name,
    official: bundle.official,
    availability: bundle.availability,
    installed: bundle.installed,
    ...(bundle.source === undefined ? {} : { source: bundle.source }),
    ...(bundle.readOnlyReason === undefined ? {} : { readOnlyReason: bundle.readOnlyReason }),
  }
}

/** Project one bundle into the plugin-local wire shape. */
export function toInstalledPlugin(bundle: BundleInfoLike): InstalledPlugin {
  const eligibility = evaluateShareEligibility(factsOf(bundle))
  const description = descriptionOf(bundle)
  return {
    name: bundle.name,
    displayName: displayNameOf(bundle),
    version: bundle.version ?? null,
    enabled: bundle.enabled,
    installed: bundle.installed,
    official: bundle.official,
    removable: bundle.removable,
    rowCount: Array.isArray(bundle.rows) ? bundle.rows.length : 0,
    ...(description === undefined ? {} : { description }),
    sourceKind: eligibility.kind,
    eligibility,
  }
}

/**
 * Bundles DSH itself hides from its Plugins page, mirrored from
 * `@deepseek-ai/dsh-official-bundles` `HIDDEN_BUNDLES` (v0.2.2-rc.1) as consumed
 * by `ui-plugin-manager`'s `PluginManagerPage` Installed list.
 *
 * These are the installation's own profile layers — core rows, the web/app
 * surface, and standalone tools — not plugins a person installed. They stay
 * enabled and addressable by package name (details still resolve), but must
 * never be presented as installed plugins here. Kept local rather than
 * imported: this package deliberately talks to the Host through structural
 * ports so a different DSH build cannot break module loading.
 */
export const HIDDEN_BUNDLES: ReadonlySet<string> = new Set([
  '@deepseek-ai/dsh-base',
  '@deepseek-ai/dsh-web-app',
  '@deepseek-ai/dsh-headless',
  '@deepseek-ai/dsh-sdk-app',
  '@deepseek-ai/dsh-acp-app',
  '@deepseek-ai/dsh-sdk-minimal',
  '@deepseek-ai/dsh-experimental-terminal-bundle',
  '@deepseek-ai/dsh-experimental-tool-worktree',
])

const SOURCE_KINDS: readonly BundleSourceKind[] = Object.freeze([
  'registry',
  'market',
  'file',
  'link',
  'git',
  'bundled',
  'unknown',
])

/** Guard a bundle's derived source kind against a caller that shaped it oddly. */
function safeSourceKind(kind: BundleSourceKind): BundleSourceKind {
  return SOURCE_KINDS.includes(kind) ? kind : 'unknown'
}

export interface InstalledCatalogEntry {
  /** The approved version this Host can offer, when the catalog has one. */
  readonly latestVersion?: Version
  readonly compatible: boolean
}

/**
 * Decide what a catalog entry's install button should say.
 *
 * `incompatible` is reported for a plugin whose approved version this Host
 * refuses — it is still worth showing, because "requires DSH 0.3" is a better
 * answer than "not available" (spec §5, §13).
 */
export function installStateOf(
  installedVersion: Version | null,
  entry: InstalledCatalogEntry,
): InstallState {
  if (entry.latestVersion === undefined) return installedVersion === null ? 'not_installed' : 'installed'
  if (installedVersion !== null) {
    const order = compareVersions(entry.latestVersion, installedVersion)
    if (order === null) return 'installed'
    return order > 0 ? 'update_available' : 'installed'
  }
  return entry.compatible ? 'not_installed' : 'incompatible'
}

export interface Lifecycle {
  /** Every bundle the profile knows, as the Installed list shows them. */
  list(): Promise<InstalledPlugin[]>
  /** One bundle, or null. */
  find(name: string): Promise<InstalledPlugin | null>
  /** The raw bundle record, for callers that need `source`/`enabled`. */
  bundle(name: string): Promise<BundleInfoLike | null>
  /** Select or deselect a bundle's patch layer. */
  setEnabled(name: string, enabled: boolean): Promise<ChangeResultLike>
  /** Remove a bundle from the profile. */
  uninstall(name: string): Promise<ChangeResultLike>
}

export interface LifecycleOptions {
  readonly pluginManager: PluginManagerPort
}

/**
 * Whether a bundle belongs to this profile — the meaning of "Installed".
 *
 * `listBundles()` answers with every bundle the *installation* ships, which on
 * a stock profile is ~40 optional/experimental bundles that were never added to
 * this profile. Listing them would bury the handful the person actually has,
 * and every one of them would offer Enable/Remove against a package the profile
 * does not own. A bundle is in the profile when any of these holds:
 *
 * - it is `enabled` (the profile runs its patch layer right now);
 * - it is `installed` (pnpm recorded it as a profile dependency);
 * - its `availability` is `profile` (the profile manifest declares it).
 *
 * DSH's own builtin bundles are excluded first, matching the official plugin
 * manager's `HIDDEN_BUNDLES` filter. `find`/`bundle` intentionally do not use
 * this predicate, so a detail view opened by package name still resolves.
 *
 * Deliberately not a filter for `available` bundles: a disabled bundle that the
 * profile installed stays visible, because re-enabling it is this panel's job.
 */
export function inProfile(bundle: BundleInfoLike): boolean {
  if (HIDDEN_BUNDLES.has(bundle.name)) return false
  return bundle.enabled || bundle.installed || bundle.availability === 'profile'
}

/**
 * Build the lifecycle facade.
 *
 * `listBundles` may report a bundle twice in a pathological profile; the first
 * entry wins so the Installed list never shows duplicates.
 */
export function createLifecycle(options: LifecycleOptions): Lifecycle {
  const { pluginManager } = options

  async function bundles(): Promise<readonly BundleInfoLike[]> {
    const listed = await pluginManager.listBundles()
    const seen = new Map<string, BundleInfoLike>()
    for (const bundle of listed) if (!seen.has(bundle.name)) seen.set(bundle.name, bundle)
    return [...seen.values()]
  }

  return {
    async list() {
      const listed = await bundles()
      return listed
        .filter(inProfile)
        .map(toInstalledPlugin)
        .sort((left, right) => (left.name < right.name ? -1 : 1))
    },

    async find(name) {
      const bundle = (await bundles()).find((item) => item.name === name)
      return bundle === undefined ? null : toInstalledPlugin(bundle)
    },

    async bundle(name) {
      return (await bundles()).find((item) => item.name === name) ?? null
    },

    setEnabled(name, enabled) {
      return pluginManager.setBundleEnabled(name, enabled)
    },

    uninstall(name) {
      return pluginManager.removeBundle(name)
    },
  }
}

/** Normalize a source kind a caller constructed by hand. */
export function normalizeSourceKind(kind: BundleSourceKind): BundleSourceKind {
  return safeSourceKind(kind)
}

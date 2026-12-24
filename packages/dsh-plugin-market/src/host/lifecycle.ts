/**
 * The local plugin lifecycle, over DSH's own runtime APIs.
 *
 * Enumeration, enable/disable and uninstall go through `pluginManager` rather
 * than through this plugin's own bookkeeping: DSH persists the enabled set in
 * the profile manifest and this plugin must not keep a second copy of it.
 *
 * @module @huaqiu/dsh-plugin-market/host/lifecycle
 */
import type { BundleSourceKind, InstallState, ShareEligibility } from '../shared/contracts'
import { evaluateShareEligibility } from './eligibility'
import type { BundleInfoLike, ChangeResultLike, PluginManagerPort } from './install-service'
import { compareVersions } from './semver'

export interface InstalledPlugin {
  readonly name: string
  readonly displayName: string
  readonly version: string | null
  readonly enabled: boolean
  readonly installed: boolean
  readonly official: boolean
  readonly removable: boolean
  readonly rowCount: number
  readonly description?: string
  readonly readOnlyReason?: string
  readonly sourceKind: BundleSourceKind
  readonly eligibility: ShareEligibility
}

type LocalizedText = string | Readonly<Record<string, string>>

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

export function displayNameOf(bundle: BundleInfoLike): string {
  const meta = (bundle as { meta?: { title?: LocalizedText } }).meta
  return localized(meta?.title) ?? bundle.name
}

export function descriptionOf(bundle: BundleInfoLike): string | undefined {
  const meta = (bundle as { meta?: { description?: LocalizedText } }).meta
  const localizedDescription = localized(meta?.description)
  if (localizedDescription !== undefined) return localizedDescription
  const raw = typeof bundle.description === 'string' ? bundle.description.trim() : ''
  return raw === '' ? undefined : raw
}

export function toInstalledPlugin(bundle: BundleInfoLike, managed = false): InstalledPlugin {
  const eligibility = evaluateShareEligibility({
    name: bundle.name,
    official: bundle.official,
    availability: bundle.availability,
    installed: bundle.installed,
    ...(bundle.source === undefined ? {} : { source: bundle.source }),
    ...(bundle.readOnlyReason === undefined ? {} : { readOnlyReason: bundle.readOnlyReason }),
    managed,
  })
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
    ...(bundle.readOnlyReason === undefined ? {} : { readOnlyReason: bundle.readOnlyReason }),
    sourceKind: eligibility.kind,
    eligibility,
  }
}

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

/**
 * Huaqiu's own product packages (`@huaqiu/hardware-engineering` and the
 * product rows it ships) are built into the installation, not user-installed
 * plugins. They are omitted from the Installed list unless the marketplace
 * itself installed an artifact of that name (`installed.json`), which is the
 * only case where the user chose to add it.
 */
export const HUAQIU_BUILTIN_SCOPE = '@huaqiu/'

export interface InstalledCatalogEntry {
  readonly latestVersion?: string
  readonly compatible: boolean
}

export function installStateOf(installedVersion: string | null, entry: InstalledCatalogEntry): InstallState {
  if (entry.latestVersion === undefined) return installedVersion === null ? 'not_installed' : 'installed'
  if (installedVersion !== null) {
    const order = compareVersions(entry.latestVersion, installedVersion)
    if (order === null) return 'installed'
    return order > 0 ? 'update_available' : 'installed'
  }
  return entry.compatible ? 'not_installed' : 'incompatible'
}

export interface Lifecycle {
  list(): Promise<InstalledPlugin[]>
  find(name: string): Promise<InstalledPlugin | null>
  bundle(name: string): Promise<BundleInfoLike | null>
  bundles(): Promise<readonly BundleInfoLike[]>
  setEnabled(name: string, enabled: boolean): Promise<ChangeResultLike>
  uninstall(name: string): Promise<ChangeResultLike>
}

export interface LifecycleOptions {
  readonly pluginManager: PluginManagerPort
  /** Whether the marketplace `installed.json` records this plugin. */
  readonly isManaged?: (name: string) => boolean | Promise<boolean>
}

export function inProfile(bundle: BundleInfoLike): boolean {
  if (HIDDEN_BUNDLES.has(bundle.name)) return false
  return bundle.enabled || bundle.installed || bundle.availability === 'profile'
}

/** Whether the bundle is a Huaqiu product builtin rather than a user install. */
export function isHuaqiuBuiltin(name: string): boolean {
  return name.startsWith(HUAQIU_BUILTIN_SCOPE)
}

export function createLifecycle(options: LifecycleOptions): Lifecycle {
  const { pluginManager } = options
  const isManaged = async (name: string): Promise<boolean> => (await options.isManaged?.(name)) === true

  async function bundles(): Promise<readonly BundleInfoLike[]> {
    const listed = await pluginManager.listBundles()
    const seen = new Map<string, BundleInfoLike>()
    for (const bundle of listed) if (!seen.has(bundle.name)) seen.set(bundle.name, bundle)
    return [...seen.values()]
  }

  return {
    async list() {
      const listed = (await bundles()).filter(inProfile)
      const projected = await Promise.all(
        listed.map(async (bundle) => {
          const managed = await isManaged(bundle.name)
          return isHuaqiuBuiltin(bundle.name) && !managed ? null : toInstalledPlugin(bundle, managed)
        }),
      )
      return projected
        .filter((item): item is InstalledPlugin => item !== null)
        .sort((left, right) => (left.name < right.name ? -1 : 1))
    },
    async find(name) {
      const bundle = (await bundles()).find((item) => item.name === name)
      return bundle === undefined ? null : toInstalledPlugin(bundle, await isManaged(name))
    },
    async bundle(name) {
      return (await bundles()).find((item) => item.name === name) ?? null
    },
    bundles,
    setEnabled(name, enabled) {
      return pluginManager.setBundleEnabled(name, enabled)
    },
    uninstall(name) {
      return pluginManager.removeBundle(name)
    },
  }
}

export function normalizeSourceKind(kind: BundleSourceKind): BundleSourceKind {
  return kind
}

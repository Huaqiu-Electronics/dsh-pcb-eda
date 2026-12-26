/**
 * The local plugin lifecycle, over DSH's own runtime APIs.
 *
 * Enumeration, enable/disable and uninstall go through `pluginManager` rather
 * than through this plugin's own bookkeeping: DSH persists the enabled set in
 * the profile manifest and this plugin must not keep a second copy of it.
 *
 * @module @huaqiu/dsh-plugin-market/host/lifecycle
 */
import type {
  BundleSourceKind,
  InstallState,
  InstalledBundle,
  InstalledBundlePlugin,
  InstalledBundlePluginCapabilities,
  ShareEligibility,
} from '../shared/contracts'
import { evaluateShareEligibility } from './eligibility'
import type {
  BundleInfoLike,
  ChangeResultLike,
  PluginInfoLike,
  PluginManagerPort,
  PluginMetaLike,
} from './install-service'
import { compareVersions } from './semver'

/** The marketplace bundle record (package ownership), before runtime plugin projection. */
export interface InstalledPackage {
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

/** Modules the marketplace protects itself, independent of the native protection list. */
export const MARKET_MANAGEMENT_MODULE = '@huaqiu/dsh-plugin-market'
const MARKET_MANAGEMENT_MODULES: ReadonlySet<string> = new Set([MARKET_MANAGEMENT_MODULE])

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isManagerUnavailable(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'manager_unavailable'
}

function childCapabilities(manageable: boolean): InstalledBundlePluginCapabilities {
  return { enable: manageable, disable: manageable }
}

interface BundleRow {
  readonly rowId: string
  readonly moduleName: string
  readonly entryId?: string
  readonly meta?: PluginMetaLike
}

function bundleRowOf(value: unknown): BundleRow | null {
  if (typeof value !== 'object' || value === null) return null
  const row = value as Record<string, unknown>
  if (typeof row.rowId !== 'string' || row.rowId === '') return null
  if (typeof row.moduleName !== 'string' || row.moduleName === '') return null
  const entryId = typeof row.entryId === 'string' && row.entryId !== '' ? row.entryId : undefined
  const meta = typeof row.meta === 'object' && row.meta !== null ? row.meta as PluginMetaLike : undefined
  return {
    rowId: row.rowId,
    moduleName: row.moduleName,
    ...(entryId === undefined ? {} : { entryId }),
    ...(meta === undefined ? {} : { meta }),
  }
}

function bundleRowsOf(bundle: BundleInfoLike): BundleRow[] {
  if (!Array.isArray(bundle.rows)) return []
  return bundle.rows.map(bundleRowOf).filter((row): row is BundleRow => row !== null)
}

/** A standalone plugin bundle is represented by one plugin entry named after the package. */
function isStandaloneBundle(bundle: InstalledBundle): boolean {
  return bundle.plugins.length === 0
    || (bundle.plugins.length === 1 && bundle.plugins[0]?.name === bundle.name)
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

export function toInstalledPlugin(bundle: BundleInfoLike, managed = false): InstalledPackage {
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
 * product rows it ships) are built into the installation rather than installed
 * from the marketplace. They still appear in the Installed list as official
 * bundles so their contained plugins can be managed in the bundle detail view.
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
  list(): Promise<InstalledPackage[]>
  find(name: string): Promise<InstalledPackage | null>
  bundle(name: string): Promise<BundleInfoLike | null>
  bundles(): Promise<readonly BundleInfoLike[]>
  setEnabled(name: string, enabled: boolean): Promise<ChangeResultLike>
  uninstall(name: string): Promise<ChangeResultLike>
  /** Hierarchical installed inventory: one record per bundle with its contained runtime plugins. */
  listInstalledBundles(): Promise<InstalledBundle[]>
  /** Contained runtime plugins of one installed bundle. */
  listBundlePlugins(bundleName: string): Promise<InstalledBundlePlugin[]>
  /** Enable or disable one bundle-contained runtime plugin entry through the native manager. */
  setPluginEnabled(pluginId: string, enabled: boolean): Promise<ChangeResultLike>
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

  /**
   * Compose the hierarchical installed inventory from DSH's own bundle and
   * plugin listings. Ownership comes from each bundle's declared rows joined to
   * live Loader entries by `entryId`; rows without a live entry (for example a
   * disabled parent bundle) remain visible with plugin management disabled.
   */
  async function listInstalledBundles(): Promise<InstalledBundle[]> {
    const [listedBundles, listedPlugins] = await Promise.all([bundles(), pluginManager.listPlugins()])

    // One live entry per native runtime identity; duplicate listings collapse.
    const liveByEntryId = new Map<string, PluginInfoLike>()
    for (const plugin of listedPlugins) {
      if (typeof plugin.entryId !== 'string' || plugin.entryId === '' || liveByEntryId.has(plugin.entryId)) continue
      liveByEntryId.set(plugin.entryId, plugin)
    }

    // A live entry claimed by more than one bundle's rows has ambiguous ownership
    // and is not assigned to either bundle.
    const claims = new Map<string, number>()
    for (const bundle of listedBundles) {
      const seen = new Set<string>()
      for (const row of bundleRowsOf(bundle)) {
        if (row.entryId === undefined || seen.has(row.entryId)) continue
        seen.add(row.entryId)
        claims.set(row.entryId, (claims.get(row.entryId) ?? 0) + 1)
      }
    }

    const visible = listedBundles.filter(inProfile)
    const result = await Promise.all(visible.map(async (bundle): Promise<InstalledBundle> => {
      const managed = await isManaged(bundle.name)
      const official = bundle.official || (isHuaqiuBuiltin(bundle.name) && !managed)
      const description = descriptionOf(bundle)
      const plugins: InstalledBundlePlugin[] = []
      const seenChildren = new Set<string>()
      for (const row of bundleRowsOf(bundle)) {
        if (seenChildren.has(row.rowId)) continue
        seenChildren.add(row.rowId)
        const live = row.entryId !== undefined && (claims.get(row.entryId) ?? 0) === 1
          ? liveByEntryId.get(row.entryId)
          : undefined
        const matched = live !== undefined && live.moduleName === row.moduleName ? live : undefined
        if (matched !== undefined) {
          const hostProtected = MARKET_MANAGEMENT_MODULES.has(matched.moduleName)
          const nativeReason = typeof matched.readOnlyReason === 'string' && matched.readOnlyReason !== ''
            ? matched.readOnlyReason
            : undefined
          const readOnlyReason = hostProtected
            ? 'management-required'
            : nativeReason ?? (matched.patchId === undefined ? 'unaddressable' : undefined)
          const manageable = readOnlyReason === undefined && matched.patchId !== undefined
          const title = localized(matched.meta?.title) ?? localized(row.meta?.title)
          const childDescription = localized(matched.meta?.description) ?? localized(row.meta?.description)
          plugins.push({
            id: matched.entryId,
            name: matched.moduleName,
            ...(title === undefined ? {} : { displayName: title }),
            ...(childDescription === undefined ? {} : { description: childDescription }),
            enabled: matched.enabled,
            capabilities: childCapabilities(manageable),
            ...(readOnlyReason === undefined ? {} : { readOnlyReason }),
            ...(matched.fiberPhase === undefined ? {} : { fiberPhase: matched.fiberPhase }),
            ...(matched.diagnostic === undefined ? {} : { diagnostic: matched.diagnostic }),
          })
          continue
        }
        // Keep declared rows visible even when the bundle is disabled or the
        // entry is not live; they have no native entry to manage yet.
        const title = localized(row.meta?.title)
        const childDescription = localized(row.meta?.description)
        plugins.push({
          id: row.rowId,
          name: row.moduleName,
          ...(title === undefined ? {} : { displayName: title }),
          ...(childDescription === undefined ? {} : { description: childDescription }),
          enabled: false,
          capabilities: childCapabilities(false),
          readOnlyReason: bundle.enabled ? 'unavailable' : 'bundle-disabled',
        })
      }
      return {
        name: bundle.name,
        displayName: displayNameOf(bundle),
        ...(description === undefined ? {} : { description }),
        ...(bundle.version === undefined ? {} : { version: bundle.version }),
        official,
        enabled: bundle.enabled,
        managed,
        ...(bundle.readOnlyReason === undefined ? {} : { readOnlyReason: bundle.readOnlyReason }),
        removable: bundle.removable,
        sourceKind: evaluateShareEligibility({
          name: bundle.name,
          official: bundle.official,
          availability: bundle.availability,
          installed: bundle.installed,
          ...(bundle.source === undefined ? {} : { source: bundle.source }),
          ...(bundle.readOnlyReason === undefined ? {} : { readOnlyReason: bundle.readOnlyReason }),
          managed,
        }).kind,
        plugins,
      }
    }))
    return result.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
  }

  async function listBundlePlugins(bundleName: string): Promise<InstalledBundlePlugin[]> {
    const inventory = await listInstalledBundles()
    return [...(inventory.find((bundle) => bundle.name === bundleName)?.plugins ?? [])]
  }

  async function setPluginEnabled(pluginId: string, enabled: boolean): Promise<ChangeResultLike> {
    const failed = (code: string, diagnostic?: string): ChangeResultLike => ({
      changed: false,
      application: 'failed',
      error: { code, ...(diagnostic === undefined ? {} : { diagnostic }) },
    })
    if (typeof pluginId !== 'string' || pluginId.trim() === '') return failed('unknown-plugin')
    let inventory: InstalledBundle[]
    try {
      inventory = await listInstalledBundles()
    } catch (error) {
      if (isManagerUnavailable(error)) throw error
      return failed('operation-error', messageOf(error))
    }
    let owner: InstalledBundle | undefined
    let target: InstalledBundlePlugin | undefined
    for (const bundle of inventory) {
      const child = bundle.plugins.find((plugin) => plugin.id === pluginId)
      if (child !== undefined) {
        owner = bundle
        target = child
        break
      }
    }
    if (owner === undefined || target === undefined) {
      const standalone = inventory.find((bundle) => bundle.name === pluginId && isStandaloneBundle(bundle))
      if (standalone !== undefined) {
        return failed('invalid-operation', 'standalone plugins are managed through the bundle lifecycle')
      }
      return failed('unknown-plugin')
    }
    if (isStandaloneBundle(owner)) {
      return failed('invalid-operation', 'standalone plugins are managed through the bundle lifecycle')
    }
    if (!owner.enabled) {
      return failed('bundle-disabled', 'the parent bundle is disabled')
    }
    if (!(enabled ? target.capabilities.enable : target.capabilities.disable)) {
      return failed(target.readOnlyReason ?? 'invalid-operation')
    }
    try {
      return await pluginManager.setPluginEnabled(pluginId, enabled)
    } catch (error) {
      if (isManagerUnavailable(error)) throw error
      return failed('operation-error', messageOf(error))
    }
  }

  return {
    async list() {
      const listed = (await bundles()).filter(inProfile)
      const projected = await Promise.all(
        listed.map(async (bundle) => toInstalledPlugin(bundle, await isManaged(bundle.name))),
      )
      return projected.sort((left, right) => (left.name < right.name ? -1 : 1))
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
    listInstalledBundles,
    listBundlePlugins,
    setPluginEnabled,
  }
}

export function normalizeSourceKind(kind: BundleSourceKind): BundleSourceKind {
  return kind
}

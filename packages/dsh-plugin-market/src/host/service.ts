/**
 * The plugin's own service layer: everything the HTTP routes and the browser
 * half ask for, in one place.
 *
 * Division of labour:
 *
 * - **The marketplace** decides what exists and what is approved.
 * - **DSH's plugin manager** decides what is installed and enabled.
 * - **This plugin** owns `DSH_HOME/plugin-market/` (its extracted artifacts,
 *   `installed.json`, `pending-submissions.json`) and the ownership marker of
 *   marketplace-installed skills.
 *
 * Nothing here returns a credential, and nothing here returns a filesystem path
 * except the store's own directory in {@link PluginMarketService.status}.
 *
 * @module @huaqiu/dsh-plugin-market/host/service
 */
import type {
  AddInspection,
  AddInstallResult,
  AddRegistries,
  ArtifactDetailView,
  ArtifactType,
  DiscoverItem,
  DiscoverResult,
  InstallResult,
  InstalledBundle,
  InstalledBundlePlugin,
  InstalledItem,
  MarketArtifactDetail,
  MarketAvailableUpdate,
  MarketCategoryList,
  MarketInstallationMetadata,
  MarketStatus,
  MarketSubmission,
  MarketSubmissionStatus,
  MySubmissionsResult,
  PluginManagementResult,
  RemoveResult,
  ShareCandidatesResult,
  SharePreview,
  SubmissionResult,
  UpdateArtifactResult,
  UpdateBatchResult,
  UpdateCheckResult,
  Version,
} from '../shared/contracts'
import { isRegistryUrl, type AddPluginPort } from './add-service'
import type { AuthBridge } from './auth'
import { compareVersions, satisfies } from './semver'
import type { ResolvedConfig } from './config'
import { ServiceError } from './errors'
import type { InstalledStore } from './installed-store'
import type { InstallService } from './install-service'
import type { Lifecycle } from './lifecycle'
import { HIDDEN_BUNDLES, installStateOf, isHuaqiuBuiltin } from './lifecycle'
import { MarketError, type ArtifactListQuery, type MarketplaceClient } from './marketplace-client'
import { newPendingId, toPendingView, type PendingRecord, type PendingStore } from './pending'
import type { Reconciler } from './reconcile'
import type { ShareService, ShareSubmitInput } from './share-service'
import { isSystemSkillSource, skillEligibilityOf, skillSourceKind, type SkillCatalog } from './skill-catalog'
import type { UpdateService } from './update-service'

export { ServiceError }
export type { ServiceErrorCode } from './errors'
export type { ShareSubmitInput }

/** A request this service refuses with a wire code. */
export type InstallInput = {
  readonly type: ArtifactType
  readonly artifactId: string
  readonly version: Version
}

export interface DiscoverQuery {
  readonly page?: number
  readonly pageSize?: number
  readonly type?: ArtifactType | 'all'
  readonly q?: string
  readonly category?: string
  readonly sort?: 'name' | 'updated' | 'created'
  /** Filter to artifacts compatible with this Host; the UI sets it from status. */
  readonly compatibleOnly?: boolean
}

export interface SubmissionQuery {
  readonly page?: number
  readonly pageSize?: number
  readonly status?: MarketSubmissionStatus
  readonly q?: string
  readonly type?: ArtifactType
}

export interface EnableResultShape {
  readonly name: string
  readonly enabled: boolean
  readonly application: string
  readonly restartRequired: boolean
  readonly detail?: string
}

export interface AddInspectInput {
  readonly spec: string
  /** Registry asked first; an http(s) URL. Absent keeps the Host's configured source. */
  readonly registry?: string
}

export interface AddInstallInput extends AddInspectInput {
  /** Activate the installed bundle; defaults to false so the dialog offers Enable now, as DSH's does. */
  readonly enable?: boolean
  /** Pending install-script packages the person approved for this attempt. */
  readonly approvedBuilds?: readonly string[]
}

export interface ResubmitInput {
  readonly uploadId: string
  readonly releaseNotes?: string
}

export interface PluginMarketService {
  status(): Promise<MarketStatus>
  categories(): Promise<MarketCategoryList>
  discover(query: DiscoverQuery): Promise<DiscoverResult>
  detail(id: string): Promise<ArtifactDetailView>
  /** Installation metadata for one version; used before an install commits. */
  metadata(artifactId: string, version: Version): Promise<MarketInstallationMetadata>
  installed(): Promise<readonly InstalledItem[]>
  /** Hierarchical installed inventory: bundles with their contained runtime plugins. */
  installedBundles(): Promise<readonly InstalledBundle[]>
  /** Enable or disable one bundle-contained runtime plugin entry. */
  setPluginEnabled(pluginId: string, enabled: boolean): Promise<PluginManagementResult>
  install(input: InstallInput): Promise<InstallResult>
  update(type: ArtifactType, name: string): Promise<UpdateArtifactResult>
  updateAll(): Promise<UpdateBatchResult>
  uninstall(type: ArtifactType, name: string): Promise<RemoveResult>
  setEnabled(name: string, enabled: boolean): Promise<EnableResultShape>
  checkUpdates(): Promise<UpdateCheckResult>
  shareCandidates(): Promise<ShareCandidatesResult>
  sharePreview(type: ArtifactType, name: string, version?: Version): Promise<SharePreview>
  shareSubmit(input: ShareSubmitInput): Promise<SubmissionResult>
  submissions(query: SubmissionQuery): Promise<MySubmissionsResult>
  submission(id: string): Promise<MarketSubmission>
  resubmitSubmission(id: string, input: ResubmitInput): Promise<SubmissionResult>
  retrySubmission(id: string): Promise<SubmissionResult>
  discardPending(id: string): Promise<void>
  /** Check what an arbitrary install spec names through DSH's plugin manager. */
  addInspect(input: AddInspectInput): Promise<AddInspection>
  /** Install an arbitrary spec (npm package, git URL, tarball, local path) through DSH's plugin manager. */
  addInstall(input: AddInstallInput): Promise<AddInstallResult>
  /** The install sources DSH's plugin manager offers. */
  addRegistries(): Promise<AddRegistries>
}

export interface ServiceOptions {
  readonly config: ResolvedConfig
  readonly client: MarketplaceClient
  readonly auth: AuthBridge
  readonly lifecycle: Lifecycle
  readonly installer: InstallService
  readonly add: AddPluginPort
  readonly reconciler: Reconciler
  readonly updates: UpdateService
  readonly shares: ShareService
  readonly installed: InstalledStore
  readonly pending: PendingStore
  /** DSH-visible skills (user DSH root, shared agents root, project roots, bundled). */
  readonly skills: Pick<SkillCatalog, 'list'>
  readonly dshVersion: string | null
  readonly managerVersion: string
  readonly platform: string
  readonly pluginHome: string
  readonly profileDir?: string
  /** For logging/diagnostics only; not exposed in responses. */
  readonly now?: () => Date
}

const CATALOG_WARNING_KINDS = new Set(['network', 'timeout', 'server', 'contract', 'rejected', 'rate-limited'])
const ACTIVE_SUBMISSION_STATUSES: ReadonlySet<MarketSubmissionStatus> = new Set([
  'submitted',
  'under_review',
  'approved',
])

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isCompatible(
  entry: { readonly compatibility?: { readonly dsh?: string; readonly minManagerVersion?: string } },
  options: { readonly dshVersion: string | null; readonly managerVersion: string },
): boolean {
  const dsh = entry.compatibility?.dsh
  if (dsh !== undefined && dsh.trim() !== '') {
    if (options.dshVersion !== null && !satisfies(options.dshVersion, dsh)) return false
  }
  const manager = entry.compatibility?.minManagerVersion
  if (manager !== undefined && manager.trim() !== '') {
    const order = compareVersions(options.managerVersion, manager)
    if (order === null || order < 0) return false
  }
  return true
}

function incompatibilityOf(
  entry: { readonly compatibility?: { readonly dsh?: string; readonly minManagerVersion?: string } },
  options: { readonly dshVersion: string | null; readonly managerVersion: string },
): string | undefined {
  const dsh = entry.compatibility?.dsh
  if (dsh !== undefined && dsh.trim() !== '') {
    if (options.dshVersion !== null && !satisfies(options.dshVersion, dsh)) return `requires DSH ${dsh}`
  }
  const manager = entry.compatibility?.minManagerVersion
  if (manager !== undefined && manager.trim() !== '') {
    const order = compareVersions(options.managerVersion, manager)
    if (order === null || order < 0) return `requires Plugin Manager ${manager}`
  }
  return undefined
}

function submissionInputFromRecord(record: PendingRecord) {
  return {
    uploadId: record.uploadId,
    type: record.type,
    name: record.name,
    version: record.version,
    displayName: record.metadata.displayName,
    shortDescription: record.metadata.shortDescription,
    ...(record.metadata.longDescription === undefined ? {} : { longDescription: record.metadata.longDescription }),
    categoryId: record.metadata.categoryId,
    license: record.metadata.license,
    ...(record.metadata.licenseName === undefined ? {} : { licenseName: record.metadata.licenseName }),
    ...(record.metadata.repositoryUrl === undefined ? {} : { repositoryUrl: record.metadata.repositoryUrl }),
    ...(record.metadata.releaseNotes === undefined ? {} : { releaseNotes: record.metadata.releaseNotes }),
    ...(record.manifest === undefined ? {} : { manifest: record.manifest }),
    compatibility: record.compatibility ?? {},
    source: { kind: 'local' as const },
  }
}

export function createPluginMarketService(options: ServiceOptions): PluginMarketService {
  const { client, lifecycle, installer, reconciler, updates, shares, installed, pending } = options
  const constraintOptions = { dshVersion: options.dshVersion, managerVersion: options.managerVersion }

  function addRegistryOf(registry: string | undefined): string | undefined {
    if (registry === undefined) return undefined
    const trimmed = registry.trim()
    if (trimmed === '') return undefined
    if (!isRegistryUrl(trimmed)) {
      throw new ServiceError('invalid_input', 'registry must be an http:// or https:// URL')
    }
    return trimmed
  }

  function addSpecOf(spec: string): string {
    const trimmed = spec.trim()
    if (trimmed === '') throw new ServiceError('invalid_input', 'spec is required')
    return trimmed
  }

  async function safeReconcile(): Promise<void> {
    try {
      await reconciler.reconcile()
    } catch {
      // Never let local bookkeeping break a catalog or mutation response.
    }
  }

  async function safeSync(): Promise<void> {
    try {
      await updates.sync()
    } catch {
      // See above.
    }
  }

  /**
   * The local inventory the Installed tab and catalog state both read.
   *
   * Plugins are all in-profile bundles DSH reports (builtin DSH/Huaqiu bundles
   * excluded; see `lifecycle.list`); skills are everything `ctx.skills` says
   * DSH can see. `installed.json` only enriches the artifacts the marketplace
   * installed itself — marketplace marker, recorded date, update shortcut and
   * pending submission. A locally installed plugin or skill never becomes
   * marketplace-managed merely because its name matches an `installed.json`
   * entry unless that entry exists and the native artifact is still present.
   */
  async function buildInventory(availableUpdates: readonly MarketAvailableUpdate[]): Promise<InstalledItem[]> {
    const managedEntries = await installed.list()
    const managedByKey = new Map(managedEntries.map((entry) => [`${entry.type}:${entry.name}`, entry]))
    const updatesByKey = new Map(availableUpdates.map((update) => [`${update.type}:${update.name}`, update]))
    const items: InstalledItem[] = []
    const seen = new Set<string>()

    let plugins: readonly Awaited<ReturnType<Lifecycle['list']>>[number][] = []
    try {
      plugins = await lifecycle.list()
    } catch {
      plugins = []
    }
    let bundleInventory: readonly InstalledBundle[] = []
    try {
      bundleInventory = await lifecycle.listInstalledBundles()
    } catch {
      bundleInventory = []
    }
    const childrenByBundle = new Map(bundleInventory.map((bundle) => [bundle.name, bundle.plugins]))
    for (const plugin of plugins) {
      const key = `plugin:${plugin.name}`
      if (seen.has(key)) continue
      seen.add(key)
      const managed = managedByKey.get(key)
      const update = managed === undefined ? undefined : updatesByKey.get(key)
      const record = await pending.latest('plugin', plugin.name).catch(() => null)
      const version = plugin.version ?? managed?.version ?? null
      const official = plugin.official || HIDDEN_BUNDLES.has(plugin.name) || (isHuaqiuBuiltin(plugin.name) && managed === undefined)
      const children = childrenByBundle.get(plugin.name)
      items.push({
        type: 'plugin',
        name: plugin.name,
        displayName: plugin.displayName,
        version,
        ...(plugin.description === undefined ? {} : { description: plugin.description }),
        ...(managed === undefined ? {} : { installedAt: managed.installedAt }),
        ...(managed?.artifactId === undefined ? {} : { artifactId: managed.artifactId }),
        managed: managed !== undefined,
        official,
        ...(plugin.readOnlyReason === undefined ? {} : { readOnlyReason: plugin.readOnlyReason }),
        enabled: plugin.enabled,
        removable: !official && plugin.removable && plugin.readOnlyReason === undefined,
        sourceKind: plugin.sourceKind,
        eligibility: plugin.eligibility,
        latestVersion: managed === undefined ? version : update?.latestVersion ?? managed.version,
        updateAvailable: managed !== undefined && update !== undefined && update.latestVersion !== managed.version,
        submission: activeSubmissionOf(record),
        ...(children === undefined ? {} : { plugins: children }),
      })
    }

    let skills: readonly Awaited<ReturnType<SkillCatalog['list']>>[number][] = []
    try {
      skills = await options.skills.list()
    } catch {
      skills = []
    }
    for (const skill of skills) {
      const key = `skill:${skill.name}`
      if (seen.has(key)) continue
      seen.add(key)
      const managed = managedByKey.get(key)
      const update = managed === undefined ? undefined : updatesByKey.get(key)
      const record = await pending.latest('skill', skill.name).catch(() => null)
      const eligibility = skillEligibilityOf(skill, managed !== undefined)
      const version = managed?.version ?? skill.version
      const official = isSystemSkillSource(skill.source)
      items.push({
        type: 'skill',
        name: skill.name,
        displayName: skill.name,
        version,
        ...(skill.description === null ? {} : { description: skill.description }),
        ...(managed === undefined ? {} : { installedAt: managed.installedAt }),
        ...(managed?.artifactId === undefined ? {} : { artifactId: managed.artifactId }),
        managed: managed !== undefined,
        official,
        skillSource: skill.source,
        enabled: true,
        removable: managed !== undefined || (skill.directory !== null && !official),
        sourceKind: managed === undefined ? skillSourceKind(skill.source) : eligibility.kind,
        eligibility,
        latestVersion: managed === undefined ? version : update?.latestVersion ?? managed.version,
        updateAvailable: managed !== undefined && update !== undefined && update.latestVersion !== managed.version,
        submission: activeSubmissionOf(record),
      })
    }

    return items.sort((left, right) => {
      if (left.type !== right.type) return left.type === 'plugin' ? -1 : 1
      return left.name < right.name ? -1 : left.name > right.name ? 1 : 0
    })
  }

  async function localInventory(): Promise<ReadonlyMap<string, InstalledItem>> {
    await safeReconcile()
    const items = await buildInventory(updates.state().updates)
    return new Map(items.map((item) => [`${item.type}:${item.name}`, item]))
  }

  async function probe(): Promise<{ reachable: boolean; warning?: string; warningCode?: string }> {
    try {
      await client.listArtifacts({ page: 1, pageSize: 1 })
      return { reachable: true }
    } catch (error) {
      if (error instanceof MarketError) {
        return { reachable: false, warning: error.message, warningCode: error.kind }
      }
      return { reachable: false, warning: messageOf(error), warningCode: 'internal' }
    }
  }

  function activeSubmissionOf(record: PendingRecord | null): MarketSubmission | null {
    return record?.submission ?? null
  }

  async function findSubmissionFor(
    predicate: (item: MarketSubmission) => boolean,
    status?: MarketSubmissionStatus,
  ): Promise<MarketSubmission | null> {
    try {
      for (let pageNo = 1; pageNo <= 5; pageNo += 1) {
        const page = await client.listMySubmissions({
          page: pageNo,
          pageSize: 50,
          ...(status === undefined ? {} : { status }),
        })
        const found = page.items.find(predicate)
        if (found !== undefined) return found
        if (pageNo >= page.totalPages || page.items.length === 0) break
      }
      return null
    } catch {
      return null
    }
  }

  async function submissionStatusOf(record: PendingRecord): Promise<MarketSubmission | null> {
    if (record.submissionId === undefined) return record.submission ?? null
    try {
      const current = await client.getMySubmission(record.submissionId)
      await pending.save({ ...record, submission: current, lastError: undefined })
      return current
    } catch {
      return record.submission ?? null
    }
  }

  async function status(): Promise<MarketStatus> {
    await safeSync()
    const [probeResult, authenticated] = await Promise.all([probe(), options.auth.isAuthenticated()])
    const state = updates.state()
    return {
      reachable: probeResult.reachable,
      dshVersion: options.dshVersion,
      managerVersion: options.managerVersion === '' ? null : options.managerVersion,
      authenticated,
      platform: options.platform,
      pluginHome: options.pluginHome,
      lastCheckedAt: state.lastCheckedAt,
      availableUpdates: state.updates.length,
      ...(probeResult.warning === undefined ? {} : { warning: probeResult.warning }),
      ...(probeResult.warningCode === undefined ? {} : { warningCode: probeResult.warningCode }),
    }
  }

  return {
    status,

    async categories() {
      return client.listCategories()
    },

    async discover(query) {
      const request: ArtifactListQuery = {
        page: query.page ?? 1,
        pageSize: Math.min(Math.max(query.pageSize ?? 24, 1), 100),
        type: query.type ?? 'all',
        sort: query.sort ?? 'updated',
        ...(query.q === undefined || query.q.trim() === '' ? {} : { q: query.q.trim() }),
        ...(query.category === undefined || query.category.trim() === '' ? {} : { category: query.category.trim() }),
        ...(options.dshVersion === null ? {} : { dsh: options.dshVersion }),
        ...(options.managerVersion === '' ? {} : { manager: options.managerVersion }),
      }

      let page
      try {
        page = await client.listArtifacts(request)
      } catch (error) {
        // Browsing must survive a marketplace outage: the panel shows the
        // warning and still offers local state.
        if (error instanceof MarketError && CATALOG_WARNING_KINDS.has(error.kind)) {
          return {
            items: [],
            page: request.page ?? 1,
            pageSize: request.pageSize ?? 24,
            total: 0,
            totalPages: 0,
            warning: error.message,
            warningCode: error.kind,
            lastCheckedAt: updates.state().lastCheckedAt,
          }
        }
        throw error
      }

      const locals = await localInventory()
      const items: DiscoverItem[] = []
      for (const entry of page.items) {
        const local = locals.get(`${entry.type}:${entry.name}`)
        const installedVersion = local?.version ?? null
        const compatible = isCompatible(entry, constraintOptions)
        let state = installStateOf(installedVersion, { latestVersion: entry.latestVersion ?? undefined, compatible })
        if (query.compatibleOnly === true && !compatible) state = 'incompatible'
        const eligibility = local?.eligibility ?? null
        items.push({
          ...entry,
          installState: state,
          installedVersion,
          compatible,
          eligibility,
        })
      }

      return {
        ...page,
        items,
        lastCheckedAt: updates.state().lastCheckedAt,
      }
    },

    async detail(id) {
      const detail: MarketArtifactDetail = await client.getArtifact(id)
      const locals = await localInventory()
      const local = locals.get(`${detail.type}:${detail.name}`)
      const installedVersion = local?.version ?? null
      const compatible = isCompatible(detail, constraintOptions)
      const compatibilityError = incompatibilityOf(detail, constraintOptions)
      const eligibility = local?.eligibility ?? null
      const record = await pending.latest(detail.type, detail.name)
      return {
        ...detail,
        installedVersion,
        installState: installStateOf(installedVersion, { latestVersion: detail.latestVersion ?? undefined, compatible }),
        eligibility,
        submission: activeSubmissionOf(record),
        ...(compatibilityError === undefined ? {} : { compatibilityError }),
      }
    },

    metadata(artifactId, version) {
      return installer.metadata(artifactId, version)
    },

    async installed() {
      let availableUpdates = updates.state().updates
      try {
        availableUpdates = (await updates.sync()).updates
      } catch {
        // The local inventory still answers from DSH's own state.
      }
      return buildInventory(availableUpdates)
    },

    async installedBundles() {
      let availableUpdates = updates.state().updates
      try {
        availableUpdates = (await updates.sync()).updates
      } catch {
        // The runtime inventory still answers from DSH's own state.
      }
      const bundles = await lifecycle.listInstalledBundles()
      const managedEntries = await installed.list()
      const managedByKey = new Map(
        managedEntries.filter((entry) => entry.type === 'plugin').map((entry) => [entry.name, entry]),
      )
      const updatesByKey = new Map(
        availableUpdates.filter((update) => update.type === 'plugin').map((update) => [update.name, update]),
      )
      const result: InstalledBundle[] = []
      for (const bundle of bundles) {
        const managed = managedByKey.get(bundle.name)
        const update = updatesByKey.get(bundle.name)
        const record = await pending.latest('plugin', bundle.name).catch(() => null)
        const version = bundle.version ?? managed?.version
        result.push({
          ...bundle,
          ...(managed === undefined
            ? { managed: bundle.managed ?? false }
            : {
                managed: true,
                installedAt: managed.installedAt,
                ...(managed.artifactId === undefined ? {} : { artifactId: managed.artifactId }),
              }),
          ...(version === undefined ? {} : { version }),
          latestVersion: managed === undefined ? version ?? null : update?.latestVersion ?? managed.version,
          updateAvailable: managed !== undefined && update !== undefined && update.latestVersion !== managed.version,
          submission: activeSubmissionOf(record),
        })
      }
      return result
    },

    async setPluginEnabled(pluginId, enabled) {
      if (typeof pluginId !== 'string' || pluginId.trim() === '') {
        throw new ServiceError('invalid_input', 'pluginId is required', { field: 'pluginId' })
      }
      if (typeof enabled !== 'boolean') {
        throw new ServiceError('invalid_input', 'enabled must be a boolean', { field: 'enabled' })
      }
      const id = pluginId.trim()
      const change = await lifecycle.setPluginEnabled(id, enabled)
      let after: readonly InstalledBundle[] = []
      try {
        after = await lifecycle.listInstalledBundles()
      } catch {
        after = []
      }
      let entry: InstalledBundlePlugin | undefined
      for (const bundle of after) {
        const found = bundle.plugins.find((plugin) => plugin.id === id)
        if (found !== undefined) {
          entry = found
          break
        }
      }
      const succeeded = change.application === 'applied'
        || change.application === 'restart-required'
        || change.application === 'overridden'
      const result: PluginManagementResult = {
        pluginId: id,
        enabled: entry?.enabled ?? change.enabled ?? false,
        applied: succeeded,
        ...(change.application === 'restart-required' ? { restartRequired: true } : {}),
        ...(change.application === 'overridden' ? { overridden: true } : {}),
        ...(!succeeded
          ? {
              reason: change.error?.code ?? change.error?.diagnostic ?? change.application,
              ...(change.error?.diagnostic === undefined ? {} : { diagnostic: change.error.diagnostic }),
            }
          : entry === undefined
            ? { reason: 'stale-inventory' }
            : {}),
      }
      return result
    },

    async install(input) {
      const result = await installer.install(input)
      updates.forget(result.type, result.name)
      await safeSync()
      return result
    },

    async update(type, name) {
      const result = await updates.updateArtifact(type, name)
      await safeSync()
      return result
    },

    async updateAll() {
      const result = await updates.updateAll()
      await safeSync()
      return result
    },

    async uninstall(type, name) {
      const result = await installer.remove(type, name)
      updates.forget(type, name)
      await safeSync()
      return result
    },

    async setEnabled(name, enabled) {
      let bundle = null
      try {
        bundle = await lifecycle.bundle(name)
      } catch {
        bundle = null
      }
      if (bundle === null) {
        throw new ServiceError('not_installed', `${name} is not part of this profile`, { name })
      }
      const result = await lifecycle.setEnabled(name, enabled)
      const after = await lifecycle.bundle(name)
      return {
        name,
        enabled: after?.enabled ?? enabled,
        application: result.application,
        restartRequired: result.application === 'restart-required',
        ...(result.error === undefined ? {} : { detail: result.error.code }),
      }
    },

    checkUpdates() {
      return updates.checkUpdates()
    },

    async shareCandidates() {
      await safeReconcile()
      return shares.candidates()
    },

    async sharePreview(type, name, version) {
      await safeReconcile()
      return shares.preview(type, name, version)
    },

    async shareSubmit(input) {
      await safeReconcile()
      return shares.submit(input)
    },

    async submissions(query) {
      const request = {
        page: query.page ?? 1,
        pageSize: Math.min(Math.max(query.pageSize ?? 20, 1), 100),
        ...(query.status === undefined ? {} : { status: query.status }),
        ...(query.q === undefined || query.q.trim() === '' ? {} : { q: query.q.trim() }),
        ...(query.type === undefined ? {} : { type: query.type }),
      }
      const page = await client.listMySubmissions(request)
      const records = await pending.list()
      return {
        ...page,
        pending: records
          .filter((record) => {
            const status = record.submission?.status
            if (status === 'rejected' || status === 'withdrawn') return false
            return record.submissionId === undefined || record.lastError !== undefined
          })
          .sort((left, right) => (left.createdAt < right.createdAt ? 1 : left.createdAt > right.createdAt ? -1 : 0))
          .map(toPendingView),
      }
    },

    async submission(id) {
      const submission = await client.getMySubmission(id)
      const record = (await pending.findBySubmission(id)) ?? (await pending.find(id))
      if (record !== null) {
        await pending.save({ ...record, submissionId: submission.id, submission, lastError: undefined })
      }
      return submission
    },

    async resubmitSubmission(id, input) {
      if (typeof input.uploadId !== 'string' || input.uploadId.trim() === '') {
        throw new ServiceError('invalid_input', 'uploadId is required', { field: 'uploadId' })
      }
      // Refuse before touching the marketplace when the submission is already
      // settled (withdrawn or approved): only a rejected submission is resubmittable.
      let current: MarketSubmission | null = null
      try {
        current = (await client.getMySubmission(id)) ?? null
      } catch {
        current = null
      }
      if (current !== null && current.status !== 'rejected') {
        throw new MarketError(
          'conflict',
          current.status === 'withdrawn'
            ? `submission ${id} was withdrawn and cannot be resubmitted`
            : `submission ${id} is ${current.status} and cannot be resubmitted`,
          {
            status: 409,
            code: 'conflict',
            details: { reason: 'submission_not_rejected', status: current.status },
          },
        )
      }
      let submission: MarketSubmission
      try {
        submission = await client.resubmitSubmission(id, {
          uploadId: input.uploadId,
          ...(input.releaseNotes === undefined ? {} : { releaseNotes: input.releaseNotes }),
        })
      } catch (error) {
        if (error instanceof MarketError || error instanceof ServiceError) throw error
        throw new ServiceError('submission_failed', messageOf(error))
      }
      const record = await pending.findBySubmission(id)
      if (record !== null) {
        await pending.save({
          ...record,
          uploadId: input.uploadId,
          submissionId: submission.id,
          submission,
          lastError: undefined,
        })
      }
      return { submission, uploaded: false }
    },

    async retrySubmission(id) {
      const record = (await pending.find(id)) ?? (await pending.findBySubmission(id))
      if (record === null) throw new ServiceError('invalid_input', `unknown pending submission ${id}`, { id })

      const finish = async (submission: MarketSubmission): Promise<SubmissionResult> => {
        await pending.save({
          ...record,
          submissionId: submission.id,
          submission,
          lastError: undefined,
        })
        return { submission, uploaded: false }
      }

      try {
        if (record.submissionId !== undefined) {
          try {
            const current = await client.getMySubmission(record.submissionId)
            if (current.status !== 'rejected') return await finish(current)
          } catch {
            // Fall through and try the resubmission with the stored upload.
          }
          try {
            const submission = await client.resubmitSubmission(record.submissionId, {
              uploadId: record.uploadId,
              ...(record.metadata.releaseNotes === undefined
                ? {}
                : { releaseNotes: record.metadata.releaseNotes }),
            })
            return await finish(submission)
          } catch (error) {
            if (
              error instanceof MarketError
              && error.kind === 'conflict'
              && (error.details?.reason === 'submission_not_rejected'
                || error.details?.reason === 'version_published')
            ) {
              const current = await client.getMySubmission(record.submissionId).catch(() => null)
              if (current !== null) return await finish(current)
            }
            throw error
          }
        }

        const body = submissionInputFromRecord(record)
        try {
          const submission = await client.createArtifactSubmission(body)
          return await finish(submission)
        } catch (error) {
          if (error instanceof MarketError && error.kind === 'conflict' && error.details?.reason === 'version_pending') {
            const matches = (item: MarketSubmission) =>
              item.type === record.type
              && item.name === record.name
              && item.version === record.version
            const rejected = await findSubmissionFor((item) => matches(item) && item.status === 'rejected', 'rejected')
            if (rejected !== null) {
              const submission = await client.resubmitSubmission(rejected.id, {
                uploadId: record.uploadId,
                ...(record.metadata.releaseNotes === undefined
                  ? {}
                  : { releaseNotes: record.metadata.releaseNotes }),
              })
              return await finish(submission)
            }
            const active = await findSubmissionFor(
              (item) => matches(item) && ACTIVE_SUBMISSION_STATUSES.has(item.status),
            )
            if (active !== null) return await finish(active)
          }
          throw error
        }
      } catch (error) {
        const message = messageOf(error)
        await pending.save({ ...record, lastError: message })
        if (error instanceof MarketError || error instanceof ServiceError) throw error
        throw new ServiceError('submission_failed', message)
      }
    },

    async discardPending(id) {
      const record = await pending.find(id)
      if (record === null) throw new ServiceError('not_installed', `unknown pending submission ${id}`, { id })
      await pending.remove(record.id)
    },

    async addInspect(input) {
      const spec = addSpecOf(input.spec)
      const registry = addRegistryOf(input.registry)
      return options.add.inspect(spec, registry)
    },

    async addInstall(input) {
      const spec = addSpecOf(input.spec)
      const registry = addRegistryOf(input.registry)
      const approvedBuilds = input.approvedBuilds === undefined || input.approvedBuilds.length === 0
        ? undefined
        : [...input.approvedBuilds]
      return options.add.install(spec, registry, {
        enable: input.enable === true,
        ...(approvedBuilds === undefined ? {} : { approvedBuilds }),
      })
    },

    addRegistries() {
      return options.add.registries()
    },
  }
}

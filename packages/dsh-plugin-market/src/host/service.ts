/**
 * The plugin's own service layer: everything the HTTP routes and the browser
 * half ask for, in one place.
 *
 * Division of labour, restated because it is the whole design:
 *
 * - **The marketplace** decides what exists and what is approved.
 * - **DSH's plugin manager** decides what is installed and enabled.
 * - **This plugin** decides what happens between those two — and owns exactly
 *   one thing itself: the extracted artifacts under `DSH_HOME/plugin-market`.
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
  DiscoverItem,
  DiscoverResult,
  InstallResult,
  InstalledPlugin,
  MarketInstallationMetadata,
  MarketPluginDetail,
  MarketPluginSummary,
  MarketStatus,
  MarketSubmission,
  PluginDetailView,
  SharePreview,
  SubmissionResult,
  Version,
} from '../shared/contracts'
import { MARKET_CATEGORIES } from '../shared/contracts'
import { isRegistryUrl, type AddPluginPort } from './add-service'
import type { AuthBridge } from './auth'
import type { ResolvedConfig } from './config'
import type { Lifecycle } from './lifecycle'
import { installStateOf } from './lifecycle'
import type { InstallService } from './install-service'
import { InstallError, declaredDshRange } from './install-service'
import { MarketError, type CreateSubmissionInput, type MarketplaceClient, type PluginListQuery } from './marketplace-client'
import { artifactFilename } from './package-service'
import type { PackageService, PreparedShare } from './package-service'
import { ShareError } from './package-service'
import type { PendingRecord, PendingStore } from './pending'
import { newPendingId } from './pending'
import { compareVersions, satisfies } from './semver'

/** Categories the marketplace accepts; a submission must name one. */
export const SUBMISSION_CATEGORIES: readonly string[] = MARKET_CATEGORIES

/** A request this service refuses, with the wire code the route reports. */
export class ServiceError extends Error {
  override readonly name = 'ServiceError'
  readonly code:
    | 'not_installed'
    | 'not_eligible'
    | 'invalid_input'
    | 'not_shareable'
    | 'submission_failed'
    /** The DSH plugin manager is not available in this profile. */
    | 'manager_unavailable'
  constructor(
    code: ServiceError['code'],
    message: string,
    readonly params?: Readonly<Record<string, string>>,
  ) {
    super(message)
    this.code = code
  }
}

export interface DiscoverQuery {
  readonly page?: number
  readonly pageSize?: number
  readonly q?: string
  readonly category?: string
  readonly sort?: 'name' | 'updated' | 'created'
  /** Filter to plugins compatible with this Host; the UI sets it from status. */
  readonly compatibleOnly?: boolean
}

export interface InstallInput {
  readonly name: string
  readonly version: Version
  readonly enable?: boolean
}

export interface ShareSubmitInput {
  readonly name: string
  readonly releaseNotes?: string
  readonly category?: string
  readonly displayName?: string
  readonly description?: string
  /** Reuse the upload of a previous attempt when its digest matches. */
  readonly reuseUpload?: boolean
}

export interface EnableResult {
  readonly name: string
  readonly enabled: boolean
  readonly application: string
  readonly restartRequired: boolean
  readonly detail?: string
}

export interface PluginMarketService {
  status(): Promise<MarketStatus>
  discover(query: DiscoverQuery): Promise<DiscoverResult>
  installed(): Promise<InstalledPlugin[]>
  detail(name: string): Promise<PluginDetailView>
  install(input: InstallInput): Promise<InstallResult>
  setEnabled(name: string, enabled: boolean): Promise<EnableResult>
  uninstall(name: string): Promise<EnableResult>
  sharePreview(name: string): Promise<SharePreview>
  shareSubmit(input: ShareSubmitInput): Promise<SubmissionResult>
  retrySubmission(id: string): Promise<SubmissionResult>
  submission(id: string): Promise<MarketSubmission>
  /** Metadata for one version, used by the install button before it commits. */
  metadata(name: string, version: Version): Promise<MarketInstallationMetadata>
  /** Check what an arbitrary install spec names through DSH's plugin manager. */
  addInspect(input: AddInspectInput): Promise<AddInspection>
  /** Install an arbitrary spec (npm package, git URL, tarball, local path) through DSH's plugin manager. */
  addInstall(input: AddInstallInput): Promise<AddInstallResult>
  /** The install sources DSH's plugin manager offers. */
  addRegistries(): Promise<AddRegistries>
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

export interface ServiceOptions {
  readonly config: ResolvedConfig
  readonly client: MarketplaceClient
  readonly auth: AuthBridge
  readonly lifecycle: Lifecycle
  readonly installer: InstallService
  readonly add: AddPluginPort
  readonly packages: PackageService
  readonly pending: PendingStore
  readonly dshVersion: string | null
  readonly managerVersion: string
  readonly platform: string
  /** Absolute plugin store root, reported in {@link PluginMarketService.status}. */
  readonly pluginHome: string
  /**
   * Delete the artifacts this plugin stored for one package.
   *
   * Injected rather than called through `store.ts` directly so the service
   * layer stays free of filesystem work, and so a test can assert the call
   * without a store on disk. Only ever invoked for a package whose uninstall
   * the manager already applied — see {@link PluginMarketService.uninstall}.
   */
  readonly discardStoredArtifacts: (name: string) => Promise<void>
}

const CATALOG_WARNING_KINDS = new Set(['network', 'timeout', 'server', 'contract', 'rejected', 'rate-limited'])

/** A version in one of these states already has an application on the server. */
const ACTIVE_SUBMISSION_STATUSES: ReadonlySet<MarketSubmission['status']> = new Set([
  'submitted',
  'under_review',
  'approved',
])

/** The API's refusal when the same version is already pending or published. */
const DUPLICATE_SUBMISSION_MESSAGE = /正在审核|重复提交/

/**
 * A detail view for an installed plugin the public catalog does not list yet.
 *
 * A version under review (or one whose application is still pending) is not a
 * published catalog entry, so `GET /plugins/{name}` answers 插件不存在. The
 * Installed list still has to open: its local metadata plus the last known
 * application carry the whole detail view.
 */
function localDetailView(plugin: InstalledPlugin, record: PendingRecord | null): PluginDetailView {
  const version = plugin.version
  const submission = record?.submission ?? null
  const dsh = record === null ? undefined : declaredDshRange(record.manifest)
  const compatibility = dsh === undefined ? {} : { dsh }
  return {
    name: plugin.name,
    displayName: plugin.displayName,
    description: record?.description ?? plugin.description ?? '',
    category: record?.category ?? 'other',
    iconUrl: null,
    publisher: { id: '', name: '' },
    ...(version === null ? {} : { latestVersion: version }),
    compatibility,
    updatedAt: submission?.updatedAt ?? null,
    repositoryUrl: null,
    createdAt: submission?.submittedAt ?? null,
    versions: version === null
      ? []
      : [{
        version,
        description: null,
        compatibility,
        publishedAt: submission?.publishedAt ?? null,
      }],
    installedVersion: version,
    installState: installStateOf(version, {
      ...(version === null ? {} : { latestVersion: version }),
      compatible: true,
    }),
    eligibility: plugin.eligibility,
    submission,
  }
}

/** Word-for-word why a catalog entry cannot be installed on this Host. */
function incompatibilityOf(entry: MarketPluginSummary, options: ServiceOptions): string | null {
  const dsh = entry.compatibility?.dsh
  if (dsh === undefined || dsh.trim() === '') return null
  if (options.dshVersion === null) return null
  return satisfies(options.dshVersion, dsh) ? null : `requires DSH ${dsh}`
}

function isCompatible(entry: MarketPluginSummary, options: ServiceOptions): boolean {
  const dsh = entry.compatibility?.dsh
  if (dsh !== undefined && dsh.trim() !== '' && options.dshVersion !== null && !satisfies(options.dshVersion, dsh)) {
    return false
  }
  const manager = entry.compatibility?.minManagerVersion
  if (manager !== undefined && manager.trim() !== '') {
    const order = compareVersions(options.managerVersion, manager)
    if (order === null || order < 0) return false
  }
  return true
}

/**
 * Build the service.
 *
 * @param options - resolved configuration plus the collaborators this plugin owns.
 */
export function createPluginMarketService(options: ServiceOptions): PluginMarketService {
  const { client, lifecycle, installer, packages, pending } = options

  /** Validate the optional registry request shared by inspect and install. */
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

  /**
   * The installed set, as a lookup.
   *
   * A profile without the plugin manager has no installed set to report — but
   * the catalog is still browsable, so a missing manager empties the map rather
   * than failing the whole Discover request.
   */
  async function installedMap(): Promise<Map<string, InstalledPlugin>> {
    try {
      const listed = await lifecycle.list()
      return new Map(listed.map((plugin) => [plugin.name, plugin]))
    } catch {
      return new Map()
    }
  }

  async function submissionFor(name: string): Promise<MarketSubmission | null> {
    const record = await pending.latest(name)
    return record?.submission ?? null
  }

  /** Refresh the local snapshot of the last known application, if any. */
  async function refreshLatest(previous: PendingRecord | null): Promise<MarketSubmission | null> {
    const knownId = previous?.submissionId
    if (previous === null || knownId === undefined) return null
    const latest = await client.getSubmission(knownId).catch((error: unknown) => {
      // An application the server no longer knows is treated as absent;
      // any other failure (network, server) is the caller's to see.
      if (error instanceof MarketError && error.kind === 'not-found') return null
      throw error
    })
    if (latest !== null) await pending.save({ ...previous, submission: latest, lastError: undefined })
    return latest
  }

  /**
   * The server's own record of an active application for this version.
   *
   * Used only when a submission was refused as a duplicate: the local store
   * may have been cleared or the application made from another machine, and
   * the server list recovers the authoritative id.
   */
  async function findActiveSubmission(name: string, version: Version): Promise<MarketSubmission | null> {
    try {
      const page = await client.listSubmissions({ page: 1, pageSize: 50, keyword: name })
      return page.items.find(
        (item) => item.pluginName === name && item.version === version && ACTIVE_SUBMISSION_STATUSES.has(item.status),
      ) ?? null
    } catch {
      return null
    }
  }

  /**
   * The local record behind a submission.
   *
   * The renderer only ever knows the *marketplace* submission id, so the lookup
   * accepts either that or this machine's own record id: asking the user to
   * distinguish two opaque uuids would be a bug, not an interface.
   */
  async function recordFor(id: string): Promise<PendingRecord | null> {
    const direct = await pending.find(id)
    if (direct !== null) return direct
    return pending.findBySubmission(id)
  }

  /** Probe the catalog with the smallest possible request. */
  async function probe(): Promise<{ reachable: boolean; warning?: string; warningCode?: string }> {
    try {
      await client.listPlugins({ page: 1, pageSize: 1 })
      return { reachable: true }
    } catch (error) {
      if (error instanceof MarketError) return { reachable: false, warning: error.message, warningCode: error.kind }
      return { reachable: false, warning: error instanceof Error ? error.message : String(error), warningCode: 'internal' }
    }
  }

  async function eligibilityFor(name: string): Promise<InstalledPlugin['eligibility'] | null> {
    const plugin = await lifecycle.find(name)
    return plugin?.eligibility ?? null
  }

  return {
    async status() {
      const [probeResult, authenticated] = await Promise.all([probe(), options.auth.isAuthenticated()])
      return {
        marketBaseUrl: options.config.marketBaseUrl,
        reachable: probeResult.reachable,
        dshVersion: options.dshVersion,
        managerVersion: options.managerVersion === '' ? null : options.managerVersion,
        authenticated,
        platform: options.platform,
        pluginHome: options.pluginHome,
        ...(probeResult.warning === undefined ? {} : { warning: probeResult.warning }),
        ...(probeResult.warningCode === undefined ? {} : { warningCode: probeResult.warningCode }),
      }
    },

    async discover(query) {
      const request: PluginListQuery = {
        page: query.page ?? 1,
        pageSize: Math.min(Math.max(query.pageSize ?? 24, 1), 100),
        ...(query.q === undefined || query.q.trim() === '' ? {} : { q: query.q.trim() }),
        ...(query.category === undefined ? {} : { category: query.category }),
        sort: query.sort ?? 'updated',
        // The server-side filters mirror what this Host is actually running, so
        // a page is not half-full of plugins the user cannot install.
        ...(options.dshVersion === null ? {} : { dsh: options.dshVersion }),
        ...(options.managerVersion === '' ? {} : { manager: options.managerVersion }),
      }

      let page
      try {
        page = await client.listPlugins(request)
      } catch (error) {
        // Browsing must survive a marketplace outage: the panel shows the
        // warning and still lists what is installed locally.
        if (error instanceof MarketError && CATALOG_WARNING_KINDS.has(error.kind)) {
          return {
            items: [],
            page: request.page ?? 1,
            pageSize: request.pageSize ?? 24,
            total: 0,
            totalPages: 0,
            warning: error.message,
            warningCode: error.kind,
          }
        }
        throw error
      }

      const installed = await installedMap()
      const items: DiscoverItem[] = page.items.map((entry) => {
        const local = installed.get(entry.name)
        const compatible = isCompatible(entry, options)
        const state = installStateOf(local?.version ?? null, {
          ...(entry.latestVersion === undefined ? {} : { latestVersion: entry.latestVersion }),
          compatible,
        })
        return {
          ...entry,
          installState: query.compatibleOnly === true && !compatible ? 'incompatible' : state,
          installedVersion: local?.version ?? null,
          compatible,
          eligibility: local?.eligibility ?? null,
        }
      })

      return { ...page, items }
    },

    async installed() {
      const items = await lifecycle.list()
      return Promise.all(items.map(async (plugin) => ({
        ...plugin,
        submission: (await pending.latest(plugin.name))?.submission ?? null,
      })))
    },

    async detail(name) {
      const local = await lifecycle.find(name)
      let detail: MarketPluginDetail
      try {
        detail = await client.getPlugin(name)
      } catch (error) {
        if (local !== null && error instanceof MarketError && error.kind === 'not-found') {
          return localDetailView(local, await pending.latest(name))
        }
        throw error
      }
      const latest = detail.latestVersion ?? detail.versions[0]?.version
      const compatible = isCompatible(detail, options)
      const incompatibility = incompatibilityOf(detail, options)
      return {
        ...detail,
        installedVersion: local?.version ?? null,
        installState: installStateOf(local?.version ?? null, {
          ...(latest === undefined ? {} : { latestVersion: latest }),
          compatible: incompatibility === null,
        }),
        eligibility: local?.eligibility ?? null,
        submission: await submissionFor(name),
        compatibility: detail.versions[0]?.compatibility ?? detail.compatibility ?? {},
      }
    },

    install(input) {
      return installer.install({
        name: input.name,
        version: input.version,
        ...(input.enable === undefined ? {} : { enable: input.enable }),
      })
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

    async setEnabled(name, enabled) {
      const bundle = await lifecycle.bundle(name)
      if (bundle === null) throw new ServiceError('not_installed', `${name} is not part of this profile`, { name })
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

    async uninstall(name) {
      const bundle = await lifecycle.bundle(name)
      if (bundle === null) throw new ServiceError('not_installed', `${name} is not part of this profile`, { name })
      const result = await lifecycle.uninstall(name)
      // The bytes are the one thing this plugin owns (spec §10: uninstall must
      // not remove data it does not own, and must remove what it does). They go
      // only after the manager reports the package gone: a failed uninstall
      // keeps them so the retry does not have to download again.
      if (result.application !== 'failed' && result.application !== 'cancelled') {
        await options.discardStoredArtifacts(name).catch(() => undefined)
      }
      return {
        name,
        enabled: false,
        application: result.application,
        restartRequired: result.application === 'restart-required',
        ...(result.error === undefined ? {} : { detail: result.error.code }),
      }
    },

    async sharePreview(name) {
      const plugin = await lifecycle.find(name)
      if (plugin === null) throw new ServiceError('not_installed', `${name} is not installed in this profile`, { name })
      if (!plugin.eligibility.eligible) throw new ServiceError('not_eligible', plugin.eligibility.reason, (plugin.eligibility.reasonCode === undefined ? {} : { reasonCode: plugin.eligibility.reasonCode }))
      if (plugin.version === null) throw new ServiceError('not_shareable', `${name} declares no version`, { name })
      const prepared = await packages.prepare(name, plugin.version)
      return prepared.preview
    },

    async shareSubmit(input) {
      const plugin = await lifecycle.find(input.name)
      if (plugin === null) throw new ServiceError('not_installed', `${input.name} is not installed in this profile`, { name: input.name })
      if (!plugin.eligibility.eligible) throw new ServiceError('not_eligible', plugin.eligibility.reason, (plugin.eligibility.reasonCode === undefined ? {} : { reasonCode: plugin.eligibility.reasonCode }))
      if (plugin.version === null) throw new ServiceError('not_shareable', `${input.name} declares no version`, { name: input.name })
      if (input.category !== undefined && !SUBMISSION_CATEGORIES.includes(input.category)) {
        throw new ServiceError('invalid_input', `unknown category ${JSON.stringify(input.category)}`, { category: input.category })
      }

      // Signed in is a precondition, checked before an upload rather than after:
      // uploading an artifact the marketplace will refuse to accept wastes the
      // contributor's bandwidth and leaves an orphaned file behind.
      const token = await options.auth.token()
      if (token === null) throw new MarketError('unauthorized', 'sign in to Huaqiu before sharing a plugin')

      // Refresh the last known application before packaging or uploading: an
      // active one for this same version means there is nothing to submit, and
      // a rejected one is re-opened rather than duplicated.
      const previous = await pending.latest(input.name)
      const latest = await refreshLatest(previous)
      if (latest !== null && latest.version === plugin.version && ACTIVE_SUBMISSION_STATUSES.has(latest.status)) {
        return { submission: latest, uploaded: false }
      }

      const prepared: PreparedShare = await packages.prepare(input.name, plugin.version)
      const resubmitOf = latest !== null && latest.status === 'rejected' && latest.version === prepared.version
        ? latest
        : null

      // A digest-identical artifact from an earlier attempt is already hosted;
      // re-uploading it would just create a second copy of the same bytes. Not
      // when resubmitting a rejected application: the API's flow is a fresh
      // upload against the same application id.
      const reuse = resubmitOf === null
        && previous !== null
        && previous.version === prepared.version
        && previous.sha512 === prepared.preview.sha512
        && input.reuseUpload !== false

      let uploadId: string
      let artifactUrl: string
      let artifactSize: number
      let uploaded = false
      if (reuse && previous !== null) {
        uploadId = previous.uploadId
        artifactUrl = previous.artifactUrl
        artifactSize = previous.artifactSize
      } else {
        const upload = await client.uploadArchive({
          bytes: prepared.archive,
          filename: artifactFilename(prepared.name, prepared.version),
        })
        // The submission references the upload record, so the record must
        // describe the bytes this Host packaged — not something else.
        if (upload.artifact.sha512 !== prepared.preview.sha512 || upload.artifact.size !== prepared.preview.byteSize) {
          throw new MarketError(
            'contract',
            'the marketplace recorded a different artifact than the bytes that were uploaded',
          )
        }
        uploadId = upload.uploadId
        artifactUrl = upload.artifact.url
        artifactSize = upload.artifact.size
        uploaded = true
      }

      const record: PendingRecord = {
        id: reuse && previous !== null ? previous.id : newPendingId(),
        name: prepared.name,
        version: prepared.version,
        uploadId,
        artifactUrl,
        sha512: prepared.preview.sha512,
        artifactSize,
        displayName: input.displayName ?? displayNameOfManifest(prepared.manifest) ?? prepared.name,
        description: input.description ?? descriptionOfManifest(prepared.manifest) ?? '',
        category: input.category ?? 'other',
        ...(input.releaseNotes === undefined ? {} : { releaseNotes: input.releaseNotes }),
        manifest: prepared.manifest,
        createdAt: reuse && previous !== null ? previous.createdAt : new Date().toISOString(),
        ...(resubmitOf === null ? {} : { submissionId: resubmitOf.id, submission: resubmitOf }),
      }
      // Persisted *before* the submission call: if the process dies between the
      // upload and the submission, the uploaded artifact is still recoverable.
      await pending.save(record)

      const body: CreateSubmissionInput = {
        uploadId: record.uploadId,
        name: record.name,
        version: record.version,
        displayName: record.displayName,
        description: record.description,
        category: record.category,
        ...(record.releaseNotes === undefined ? {} : { releaseNotes: record.releaseNotes }),
        manifest: record.manifest,
        compatibility: compatibilityOfSubmission(record.manifest),
        source: { kind: 'local' },
      }

      try {
        // A rejected application is re-opened, never duplicated: same
        // application id, new upload. `releaseNotes` is sent explicitly because
        // omitting it clears the version's notes under the API's current
        // behaviour.
        let submission: MarketSubmission
        if (resubmitOf !== null) {
          submission = await client.resubmitSubmission(resubmitOf.id, {
            uploadId: record.uploadId,
            releaseNotes: input.releaseNotes ?? '',
          })
        } else {
          try {
            submission = await client.createSubmission(body)
          } catch (error) {
            // The server may already hold an active application this machine
            // has no record of (another machine, or a cleared store). Recover
            // it rather than reporting "do not submit again" as a failure.
            if (
              error instanceof MarketError
              && error.kind === 'rejected'
              && DUPLICATE_SUBMISSION_MESSAGE.test(error.message)
            ) {
              const existing = await findActiveSubmission(input.name, plugin.version)
              if (existing !== null) {
                await pending.save({ ...record, submissionId: existing.id, submission: existing, lastError: undefined })
                return { submission: existing, uploaded }
              }
            }
            throw error
          }
        }
        await pending.save({ ...record, submissionId: submission.id, submission, lastError: undefined })
        return { submission, uploaded }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        await pending.save({ ...record, lastError: message })
        // A 401 here is the *marketplace's* answer, not the credential
        // authority's. Invalidating the Host's Huaqiu session because a
        // third-party service refused a request would sign the person out of
        // every other Huaqiu surface too (ordering included), and the panel
        // would report "signed out" for something that is usually the
        // marketplace's own configuration. dsh-auth re-validates the token
        // upstream on its own schedule, so a genuinely dead credential heals
        // there without this plugin forcing it.
        throw error instanceof MarketError
          ? error
          : new ServiceError('submission_failed', message)
      }
    },

    async retrySubmission(id) {
      const record = await recordFor(id)
      if (record === null) throw new ServiceError('invalid_input', `unknown pending submission ${id}`)
      try {
        if (record.submissionId !== undefined) {
          const current = await client.getSubmission(record.submissionId)
          // A rejected application whose stored upload is no longer the one the
          // server holds means the resubmission itself failed: send the new
          // upload again instead of reporting the stale rejection.
          if (current.status === 'rejected' && current.uploadId !== record.uploadId) {
            const submission = await client.resubmitSubmission(current.id, {
              uploadId: record.uploadId,
              releaseNotes: record.releaseNotes ?? '',
            })
            await pending.save({ ...record, submissionId: submission.id, submission, lastError: undefined })
            return { submission, uploaded: false }
          }
          await pending.save({ ...record, submission: current, lastError: undefined })
          return { submission: current, uploaded: false }
        }
        let submission: MarketSubmission
        try {
          submission = await client.createSubmission({
            uploadId: record.uploadId,
            name: record.name,
            version: record.version,
            displayName: record.displayName,
            description: record.description,
            category: record.category,
            ...(record.releaseNotes === undefined ? {} : { releaseNotes: record.releaseNotes }),
            manifest: record.manifest,
            compatibility: compatibilityOfSubmission(record.manifest),
            source: { kind: 'local' },
          })
        } catch (error) {
          if (
            error instanceof MarketError
            && error.kind === 'rejected'
            && DUPLICATE_SUBMISSION_MESSAGE.test(error.message)
          ) {
            const existing = await findActiveSubmission(record.name, record.version)
            if (existing !== null) {
              await pending.save({ ...record, submissionId: existing.id, submission: existing, lastError: undefined })
              return { submission: existing, uploaded: false }
            }
          }
          throw error
        }
        await pending.save({ ...record, submissionId: submission.id, submission, lastError: undefined })
        return { submission, uploaded: false }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        await pending.save({ ...record, lastError: message })
        // Same reasoning as `shareSubmit`: the marketplace is not the credential
        // authority, so its 401 must not sign the Host out of Huaqiu.
        throw error instanceof MarketError ? error : new ServiceError('submission_failed', message)
      }
    },

    async submission(id) {
      const submission = await client.getSubmission(id)
      const record = await recordFor(id)
      // Keep the local snapshot in step with the authoritative answer.
      if (record !== null) await pending.save({ ...record, submission, lastError: undefined })
      return submission
    },

    metadata(name, version) {
      return installer.metadata(name, version)
    },
  }
}

function displayNameOfManifest(manifest: Readonly<Record<string, unknown>>): string | null {
  const value = manifest.displayName ?? manifest.title
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

function descriptionOfManifest(manifest: Readonly<Record<string, unknown>>): string | null {
  const value = manifest.description
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

/**
 * The compatibility a submission declares.
 *
 * Taken from the artifact's own `engines.dsh` when present — the marketplace
 * re-reads the same field from the ZIP and rejects a mismatch, so declaring it
 * here saves a rejection instead of causing one.
 */
function compatibilityOfSubmission(
  manifest: Readonly<Record<string, unknown>>,
): { readonly dsh?: string; readonly minManagerVersion?: string } {
  const dsh = declaredDshRange(manifest)
  return dsh === undefined ? {} : { dsh }
}

/** Re-exported so routes can distinguish "not installed" from "server broke". */
export { InstallError, ShareError }

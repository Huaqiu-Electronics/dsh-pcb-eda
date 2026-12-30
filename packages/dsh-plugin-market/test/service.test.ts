import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AddPluginPort } from '../src/host/add-service'
import type { AuthBridge } from '../src/host/auth'
import { ServiceError } from '../src/host/errors'
import { InstallError, type BundleInfoLike, type InstallService, type PluginInfoLike } from '../src/host/install-service'
import type { InstalledStore } from '../src/host/installed-store'
import { createLifecycle, type Lifecycle } from '../src/host/lifecycle'
import { MarketError, type MarketplaceClient } from '../src/host/marketplace-client'
import type { PendingRecord, PendingStore } from '../src/host/pending'
import type { Reconciler } from '../src/host/reconcile'
import { createPluginMarketService, type PluginMarketService } from '../src/host/service'
import type { ShareService } from '../src/host/share-service'
import type { SkillEntry } from '../src/host/skill-catalog'
import { createUpdateService } from '../src/host/update-service'
import type {
  ArtifactType,
  InstalledArtifact,
  MarketArtifactDetail,
  MarketArtifactSummary,
  MarketAvailableUpdate,
  MarketInstallationMetadata,
  MarketStatus,
  MarketSubmission,
  ShareCandidate,
  SharePreview,
  SubmissionResult,
} from '../src/shared/contracts'
import { createTestHome, fakePluginManager, pluginInfoOf, type TestHome } from './support/host'

const SHA = 'a'.repeat(128)
const NOW = '2026-01-02T03:04:05.000Z'
const CLOCK = '2026-02-03T04:05:06.000Z'

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  vi.restoreAllMocks()
})

// ── Fixtures ────────────────────────────────────────────────────────────────
function artifact(over: Partial<InstalledArtifact> = {}): InstalledArtifact {
  return { type: 'plugin', name: '@fixture/plugin', version: '1.0.0', installedAt: NOW, artifactId: 'art_1', ...over }
}

function bundle(over: Record<string, unknown> = {}): BundleInfoLike {
  return {
    name: '@fixture/plugin',
    official: false,
    availability: 'profile',
    installed: true,
    enabled: true,
    removable: true,
    version: '1.0.0',
    source: 'file:/tmp/plugin',
    rows: [],
    ...over,
  } as BundleInfoLike
}

function skillEntry(over: Partial<SkillEntry> = {}): SkillEntry {
  return {
    name: 'demo-skill',
    description: 'A test skill',
    source: 'user-dsh',
    directory: '/tmp/dsh-skills/demo-skill',
    version: '0.2.0',
    valid: true,
    ...over,
  }
}

function summary(over: Partial<MarketArtifactSummary> = {}): MarketArtifactSummary {
  return {
    id: 'art_1',
    type: 'plugin',
    name: '@fixture/plugin',
    displayName: 'Fixture Plugin',
    shortDescription: 'fixture plugin',
    categoryId: 'pcb',
    license: 'MIT',
    iconUrl: null,
    publisher: { id: 'u1', name: 'Publisher' },
    latestVersion: '1.1.0',
    compatibility: {},
    updatedAt: NOW,
    ...over,
  }
}

function detail(over: Record<string, unknown> = {}): MarketArtifactDetail {
  return {
    ...summary(),
    longDescription: 'long fixture',
    repositoryUrl: null,
    createdAt: NOW,
    status: 'active',
    versions: [
      { version: '1.0.0', releaseNotes: null, publishedAt: NOW, size: 100, compatibility: {} },
      { version: '1.1.0', releaseNotes: 'new', publishedAt: NOW, size: 120, compatibility: {} },
    ],
    ...over,
  } as MarketArtifactDetail
}

function update(over: Partial<MarketAvailableUpdate> = {}): MarketAvailableUpdate {
  return {
    id: 'art_1',
    type: 'plugin',
    name: '@fixture/plugin',
    installedVersion: '1.0.0',
    latestVersion: '1.1.0',
    releaseNotes: null,
    publishedAt: NOW,
    artifact: { url: 'https://www.eda.cn/a.zip', sha512: SHA, size: 100 },
    compatibility: {},
    ...over,
  }
}

function submission(over: Partial<MarketSubmission> = {}): MarketSubmission {
  return {
    id: 'sub_1',
    uploadId: 'up_1',
    status: 'under_review',
    type: 'plugin',
    name: '@fixture/plugin',
    version: '1.0.0',
    displayName: 'Fixture Plugin',
    shortDescription: 'fixture plugin',
    longDescription: null,
    categoryId: 'pcb',
    license: 'MIT',
    licenseName: null,
    releaseNotes: null,
    artifact: { url: 'https://www.eda.cn/a.zip', sha512: SHA, size: 100 },
    submittedAt: NOW,
    updatedAt: NOW,
    publishedAt: null,
    rejectionReason: null,
    reviews: [],
    ...over,
  }
}

function pendingRecord(over: Partial<PendingRecord> = {}): PendingRecord {
  return {
    id: 'pend_1',
    uploadId: 'up_1',
    type: 'plugin',
    name: '@fixture/plugin',
    version: '1.0.0',
    artifactUrl: 'https://www.eda.cn/a.zip',
    sha512: SHA,
    size: 100,
    metadata: {
      displayName: 'Fixture Plugin',
      shortDescription: 'fixture plugin',
      categoryId: 'pcb',
      license: 'MIT',
    },
    manifest: { name: '@fixture/plugin', version: '1.0.0' },
    compatibility: { dsh: '>=0.8.0' },
    createdAt: NOW,
    ...over,
  }
}

function installResult(
  input: { readonly type: ArtifactType; readonly artifactId: string; readonly version: string },
  name = '@fixture/plugin',
) {
  return {
    type: input.type,
    id: input.artifactId,
    name,
    version: input.version,
    enabled: true,
    application: 'applied',
    restartRequired: false,
    warnings: [],
  }
}

function metadataOf(over: Partial<MarketInstallationMetadata> = {}): MarketInstallationMetadata {
  return {
    id: 'art_1',
    type: 'plugin',
    name: '@fixture/plugin',
    displayName: 'Fixture Plugin',
    version: '1.0.0',
    description: 'fixture',
    artifact: { url: 'https://www.eda.cn/a.zip', sha512: SHA, size: 100 },
    compatibility: {},
    manifest: {},
    market: { schemaVersion: 1, type: 'plugin', name: '@fixture/plugin', version: '1.0.0' },
    publishedAt: NOW,
    ...over,
  }
}

// ── Harness ─────────────────────────────────────────────────────────────────
interface HarnessOptions {
  readonly installed?: readonly InstalledArtifact[]
  readonly bundles?: readonly BundleInfoLike[]
  readonly plugins?: readonly PluginInfoLike[]
  readonly skills?: readonly SkillEntry[]
  readonly pending?: readonly PendingRecord[]
  readonly dshVersion?: string | null
  readonly managerVersion?: string
  readonly authenticated?: boolean
}

async function harness(options: HarnessOptions = {}) {
  const home: TestHome = await createTestHome()
  cleanups.push(home.cleanup)
  if (options.installed !== undefined) {
    await home.installed.replace({ schemaVersion: 1, artifacts: [...options.installed] })
  }
  for (const record of options.pending ?? []) await home.pending.save(record)

  const manager = fakePluginManager(options.bundles ?? [], options.plugins ?? [])

  const client = {
    listCategories: vi.fn<MarketplaceClient['listCategories']>(async () => ({ items: [] })),
    listArtifacts: vi.fn<MarketplaceClient['listArtifacts']>(async () => ({
      items: [], page: 1, pageSize: 24, total: 0, totalPages: 0,
    })),
    getArtifact: vi.fn<MarketplaceClient['getArtifact']>(async () => {
      throw new MarketError('not-found', 'missing artifact')
    }),
    listVersions: vi.fn<MarketplaceClient['listVersions']>(),
    getInstallationMetadata: vi.fn<MarketplaceClient['getInstallationMetadata']>(),
    uploadArtifact: vi.fn<MarketplaceClient['uploadArtifact']>(),
    createArtifactSubmission: vi.fn<MarketplaceClient['createArtifactSubmission']>(async () => {
      throw new MarketError('rejected', 'refused')
    }),
    resubmitSubmission: vi.fn<MarketplaceClient['resubmitSubmission']>(async () => {
      throw new MarketError('rejected', 'refused')
    }),
    listMyArtifacts: vi.fn<MarketplaceClient['listMyArtifacts']>(),
    listMySubmissions: vi.fn<MarketplaceClient['listMySubmissions']>(async () => ({
      items: [], page: 1, pageSize: 50, total: 0, totalPages: 0,
    })),
    getMySubmission: vi.fn<MarketplaceClient['getMySubmission']>(async () => {
      throw new MarketError('not-found', 'missing submission')
    }),
    updateArtifactMetadata: vi.fn<MarketplaceClient['updateArtifactMetadata']>(),
    checkUpdates: vi.fn<MarketplaceClient['checkUpdates']>(async () => []),
    listAdminSubmissions: vi.fn<MarketplaceClient['listAdminSubmissions']>(),
    getAdminSubmission: vi.fn<MarketplaceClient['getAdminSubmission']>(),
    downloadAdminArtifact: vi.fn<MarketplaceClient['downloadAdminArtifact']>(),
    approveSubmission: vi.fn<MarketplaceClient['approveSubmission']>(),
    rejectSubmission: vi.fn<MarketplaceClient['rejectSubmission']>(),
    withdrawArtifact: vi.fn<MarketplaceClient['withdrawArtifact']>(),
    withdrawArtifactVersion: vi.fn<MarketplaceClient['withdrawArtifactVersion']>(),
  }

  const installer = {
    metadata: vi.fn<InstallService['metadata']>(async (_id, version) => metadataOf({ version })),
    install: vi.fn<InstallService['install']>(async (input) => installResult(input)),
    remove: vi.fn<InstallService['remove']>(async (type, name) => ({
      type, name, removed: true, application: 'applied', restartRequired: false,
    })),
  }

  const readLifecycle = createLifecycle({
    pluginManager: manager,
    isManaged: async (name) => (await home.installed.find('plugin', name)) !== null,
  })
  const lifecycle = {
    list: vi.fn<Lifecycle['list']>(() => readLifecycle.list()),
    find: vi.fn<Lifecycle['find']>((name) => readLifecycle.find(name)),
    bundle: vi.fn<Lifecycle['bundle']>((name) => readLifecycle.bundle(name)),
    bundles: vi.fn<Lifecycle['bundles']>(() => readLifecycle.bundles()),
    setEnabled: vi.fn<Lifecycle['setEnabled']>((name, enabled) => readLifecycle.setEnabled(name, enabled)),
    uninstall: vi.fn<Lifecycle['uninstall']>((name) => readLifecycle.uninstall(name)),
    listInstalledBundles: vi.fn<Lifecycle['listInstalledBundles']>(() => readLifecycle.listInstalledBundles()),
    listBundlePlugins: vi.fn<Lifecycle['listBundlePlugins']>((bundleName) =>
      readLifecycle.listBundlePlugins(bundleName)),
    setPluginEnabled: vi.fn<Lifecycle['setPluginEnabled']>((pluginId, enabled) =>
      readLifecycle.setPluginEnabled(pluginId, enabled)),
  }

  const reconciler = {
    reconcile: vi.fn<Reconciler['reconcile']>(async () => ({
      entries: await home.installed.list(),
      pruned: [],
    })),
  }

  const shares = {
    candidates: vi.fn<ShareService['candidates']>(async () => ({ items: [] })),
    preview: vi.fn<ShareService['preview']>(async (type, name, version) => ({
      type,
      name,
      version: version ?? '0.1.0',
      fileCount: 1,
      byteSize: 10,
      sha512: SHA,
      files: ['huaqiu-market.json'],
      excluded: [],
      warnings: [],
      market: {},
    })),
    submit: vi.fn<ShareService['submit']>(async () => ({
      submission: submission({ status: 'submitted' }),
      uploaded: true,
    })),
  }

  const add = {
    inspect: vi.fn<AddPluginPort['inspect']>(async () => ({
      status: 'accepted', kind: 'registry', name: '@fixture/added', version: '1.2.3',
    })),
    install: vi.fn<AddPluginPort['install']>(async () => ({
      changed: true, application: 'applied', bundle: '@fixture/added', version: '1.2.3', enabled: false,
    })),
    registries: vi.fn<AddPluginPort['registries']>(async () => ({ defaultUrl: null, urls: [] })),
  }

  const auth: AuthBridge = {
    available: true,
    isAuthenticated: vi.fn(async () => options.authenticated ?? true),
    token: vi.fn(async () => 'tok'),
    user: vi.fn(async () => null),
    invalidate: vi.fn(),
  }

  const updates = createUpdateService({
    installed: home.installed as Pick<InstalledStore, 'list'>,
    reconciler,
    client: { checkUpdates: client.checkUpdates },
    installer: { install: installer.install },
    now: () => new Date(CLOCK),
  })

  const skills = {
    list: vi.fn(async () => options.skills ?? []),
  }

  const service: PluginMarketService = createPluginMarketService({
    config: {
      marketBaseUrl: 'https://www.eda.cn',
      requestTimeoutMs: 1_000,
      maxArtifactBytes: 10_000_000,
      maxArchiveEntries: 1_000,
      maxExpandedBytes: 50_000_000,
      maxCompressionRatio: 100,
    },
    client: client as unknown as MarketplaceClient,
    auth,
    lifecycle,
    installer,
    add,
    reconciler,
    updates,
    shares,
    installed: home.installed,
    pending: home.pending as PendingStore,
    skills,
    dshVersion: options.dshVersion === undefined ? '0.8.26' : options.dshVersion,
    managerVersion: options.managerVersion ?? '0.7.32',
    platform: 'darwin',
    pluginHome: home.home.root,
  })

  return { service, home, manager, client, installer, lifecycle, shares, add, auth, updates, reconciler, skills }
}

// ── Status & categories ─────────────────────────────────────────────────────
describe('status', () => {
  it('probes the marketplace and exposes only renderer-safe fields', async () => {
    const h = await harness()
    const status: MarketStatus = await h.service.status()
    expect(status).toEqual({
      reachable: true,
      dshVersion: '0.8.26',
      managerVersion: '0.7.32',
      authenticated: true,
      platform: 'darwin',
      pluginHome: h.home.home.root,
      lastCheckedAt: null,
      availableUpdates: 0,
    })
    expect(status).not.toHaveProperty('marketBaseUrl')
    expect(status).not.toHaveProperty('token')
    expect(h.client.listArtifacts).toHaveBeenCalledWith({ page: 1, pageSize: 1 })
  })

  it('reports a marketplace outage as a warning without failing status', async () => {
    const h = await harness()
    h.client.listArtifacts.mockRejectedValueOnce(new MarketError('timeout', 'marketplace timed out'))
    const timedOut = await h.service.status()
    expect(timedOut).toMatchObject({ reachable: false, warning: 'marketplace timed out', warningCode: 'timeout' })

    h.client.listArtifacts.mockRejectedValueOnce(new Error('boom'))
    const crashed = await h.service.status()
    expect(crashed).toMatchObject({ reachable: false, warning: 'boom', warningCode: 'internal' })
  })

  it('reports an unknown manager version as null and the auth state from the bridge', async () => {
    const h = await harness({ managerVersion: '', authenticated: false })
    const status = await h.service.status()
    expect(status.managerVersion).toBeNull()
    expect(status.authenticated).toBe(false)
  })
})

describe('categories', () => {
  it('delegates to the marketplace client', async () => {
    const h = await harness()
    h.client.listCategories.mockResolvedValueOnce({
      items: [{ id: 'pcb', name: 'PCB', description: null, sortOrder: 1, enabled: true }],
    })
    await expect(h.service.categories()).resolves.toEqual({
      items: [{ id: 'pcb', name: 'PCB', description: null, sortOrder: 1, enabled: true }],
    })
  })
})

// ── Discover & detail ───────────────────────────────────────────────────────
describe('discover', () => {
  it('normalizes the query and merges install state, compatibility and eligibility', async () => {
    const h = await harness({
      installed: [
        artifact(),
        artifact({ type: 'skill', name: 'demo-skill', version: '0.2.0', artifactId: 'art_skill' }),
      ],
      bundles: [bundle()],
      skills: [skillEntry()],
    })
    h.client.listArtifacts.mockResolvedValueOnce({
      items: [
        summary(),
        summary({ id: 'art_skill', type: 'skill', name: 'demo-skill', latestVersion: '0.2.0' }),
        summary({ id: 'art_new', name: '@fixture/new', latestVersion: '2.0.0', compatibility: { dsh: '>=0.9.0' } }),
      ],
      page: 1,
      pageSize: 24,
      total: 3,
      totalPages: 1,
    })

    const result = await h.service.discover({})

    expect(h.client.listArtifacts).toHaveBeenCalledWith({
      page: 1,
      pageSize: 24,
      type: 'all',
      sort: 'updated',
      dsh: '0.8.26',
      manager: '0.7.32',
    })
    expect(result).toMatchObject({ page: 1, pageSize: 24, total: 3, totalPages: 1, lastCheckedAt: null })

    const [plugin, skill, fresh] = result.items
    expect(plugin).toMatchObject({
      installState: 'update_available',
      installedVersion: '1.0.0',
      compatible: true,
      eligibility: { eligible: false, kind: 'market', reasonCode: 'share.marketInstalled' },
    })
    expect(skill).toMatchObject({
      installState: 'installed',
      installedVersion: '0.2.0',
      compatible: true,
      eligibility: { eligible: false, kind: 'market', reasonCode: 'share.marketInstalled' },
    })
    expect(fresh).toMatchObject({
      installState: 'incompatible',
      installedVersion: null,
      compatible: false,
      eligibility: null,
    })
  })

  it('trims q/category, clamps pageSize and omits unavailable runtime constraints', async () => {
    const h = await harness({ dshVersion: null, managerVersion: '' })
    await h.service.discover({
      page: 2,
      pageSize: 500,
      type: 'skill',
      q: '  led ',
      category: ' pcb ',
      sort: 'name',
      compatibleOnly: true,
    })
    expect(h.client.listArtifacts).toHaveBeenCalledWith({
      page: 2,
      pageSize: 100,
      type: 'skill',
      sort: 'name',
      q: 'led',
      category: 'pcb',
    })

    await h.service.discover({ pageSize: 0, q: '   ', category: '  ' })
    expect(h.client.listArtifacts).toHaveBeenLastCalledWith({
      page: 1,
      pageSize: 1,
      type: 'all',
      sort: 'updated',
    })
  })

  it('survives catalog transport failures with a localized warning', async () => {
    const h = await harness()
    h.client.listArtifacts.mockRejectedValueOnce(new MarketError('network', 'marketplace unreachable'))
    const degraded = await h.service.discover({ page: 3, pageSize: 10 })
    expect(degraded).toMatchObject({
      items: [],
      page: 3,
      pageSize: 10,
      total: 0,
      totalPages: 0,
      warning: 'marketplace unreachable',
      warningCode: 'network',
    })

    h.client.listArtifacts.mockRejectedValueOnce(new MarketError('unauthorized', 'sign in first'))
    await expect(h.service.discover({})).rejects.toBeInstanceOf(MarketError)
  })
})

describe('detail', () => {
  it('merges installed version, compatibility error and pending submission', async () => {
    const h = await harness({
      installed: [artifact()],
      bundles: [bundle()],
      pending: [
        pendingRecord({
          id: 'pend_1',
          submissionId: 'sub_9',
          submission: submission({ id: 'sub_9', status: 'under_review' }),
        }),
      ],
    })
    h.client.getArtifact.mockResolvedValueOnce(detail({ latestVersion: '1.1.0', compatibility: { dsh: '>=9.0.0' } }))

    const result = await h.service.detail('art_1')
    expect(result).toMatchObject({
      id: 'art_1',
      installedVersion: '1.0.0',
      installState: 'update_available',
      compatibilityError: 'requires DSH >=9.0.0',
      eligibility: { eligible: false, kind: 'market', reasonCode: 'share.marketInstalled' },
      submission: { id: 'sub_9', status: 'under_review' },
    })
  })

  it('reports a never-installed artifact without local eligibility', async () => {
    const h = await harness()
    h.client.getArtifact.mockResolvedValueOnce(detail({ latestVersion: '1.0.0', versions: [] }))
    const result = await h.service.detail('art_1')
    expect(result).toMatchObject({
      installedVersion: null,
      installState: 'not_installed',
      eligibility: null,
      submission: null,
    })
    expect(result).not.toHaveProperty('compatibilityError')
  })

  it('forwards marketplace refusals', async () => {
    const h = await harness()
    h.client.getArtifact.mockRejectedValueOnce(new MarketError('not-found', 'no such artifact'))
    await expect(h.service.detail('gone')).rejects.toMatchObject({ kind: 'not-found' })
  })
})

// ── Installed list ──────────────────────────────────────────────────────────
describe('installed', () => {
  it('joins installed.json entries with live bundles, cached updates and pending submissions', async () => {
    const h = await harness({
      installed: [
        artifact(),
        artifact({ type: 'skill', name: 'demo-skill', version: '0.2.0', artifactId: 'art_skill', installedAt: NOW }),
        artifact({ type: 'plugin', name: '@fixture/ghost', version: '1.0.0', artifactId: 'art_ghost' }),
      ],
      bundles: [bundle({ meta: { title: 'Fixture Plugin' } })],
      skills: [skillEntry()],
      pending: [
        pendingRecord({
          id: 'pend_skill',
          type: 'skill',
          name: 'demo-skill',
          version: '0.2.0',
          submissionId: 'sub_skill',
          submission: submission({
            id: 'sub_skill',
            type: 'skill',
            name: 'demo-skill',
            version: '0.2.0',
            status: 'approved',
          }),
        }),
      ],
    })
    h.client.checkUpdates.mockResolvedValueOnce([update()])
    await h.service.checkUpdates()

    const items = await h.service.installed()
    expect(items).toHaveLength(2)

    expect(items[0]).toMatchObject({
      type: 'plugin',
      name: '@fixture/plugin',
      displayName: 'Fixture Plugin',
      version: '1.0.0',
      artifactId: 'art_1',
      enabled: true,
      removable: true,
      sourceKind: 'market',
      latestVersion: '1.1.0',
      updateAvailable: true,
      submission: null,
      eligibility: { eligible: false, kind: 'market', reasonCode: 'share.marketInstalled' },
    })

    expect(items[1]).toMatchObject({
      type: 'skill',
      name: 'demo-skill',
      displayName: 'demo-skill',
      version: '0.2.0',
      artifactId: 'art_skill',
      enabled: true,
      removable: true,
      sourceKind: 'market',
      latestVersion: '0.2.0',
      updateAvailable: false,
      submission: { id: 'sub_skill', status: 'approved' },
      eligibility: { eligible: false, kind: 'market', reasonCode: 'share.marketInstalled' },
    })

    const status = await h.service.status()
    expect(status.availableUpdates).toBe(1)
    expect(status.lastCheckedAt).toBe(CLOCK)
  })

  it('falls back to the package name when the bundle has no title', async () => {
    const h = await harness({ installed: [artifact()], bundles: [bundle()] })
    const [item] = await h.service.installed()
    expect(item?.displayName).toBe('@fixture/plugin')
  })

  it('lists DSH-visible plugins and skills outside installed.json and filters builtin bundles', async () => {
    const h = await harness({
      bundles: [
        bundle({
          name: 'dsh-plugin-whale-pet',
          version: '0.2.9',
          enabled: true,
          installed: true,
          removable: true,
          source: 'dsh-plugin-whale-pet@^0.2.9',
        }),
        bundle({
          name: '@fixture/linked',
          version: '1.0.0',
          enabled: true,
          installed: true,
          removable: true,
          source: 'link:/dev/linked',
        }),
        bundle({
          name: '@huaqiu/hardware-engineering',
          version: '0.8.26',
          availability: 'installation',
          enabled: true,
          installed: true,
          removable: false,
        }),
        bundle({
          name: '@huaqiu/dsh-engineering-workbench',
          version: '0.8.26',
          availability: 'profile',
          enabled: true,
          installed: true,
          removable: true,
          source: 'link:/dev/workbench',
        }),
        bundle({ name: '@deepseek-ai/dsh-base', availability: 'installation', enabled: true, installed: true }),
      ],
      skills: [
        skillEntry({
          name: 'find-skills',
          source: 'user-agents',
          directory: '/Users/dev/.agents/skills/find-skills',
          version: null,
          description: 'Find skills',
        }),
        skillEntry({
          name: 'project-skill',
          source: 'project-dsh',
          directory: '/work/project/.dsh/skills/project-skill',
        }),
        skillEntry({
          name: 'bundled-skill',
          source: 'bundled',
          directory: '/opt/dsh/bundled/bundled-skill',
        }),
        skillEntry({
          name: 'flat-skill',
          source: 'user-agents',
          directory: null,
          version: null,
          valid: false,
        }),
      ],
    })

    const items = await h.service.installed()
    expect(items.map((item) => `${item.type}:${item.name}`)).toEqual([
      'plugin:@fixture/linked',
      'plugin:@huaqiu/dsh-engineering-workbench',
      'plugin:@huaqiu/hardware-engineering',
      'plugin:dsh-plugin-whale-pet',
      'skill:bundled-skill',
      'skill:find-skills',
      'skill:flat-skill',
      'skill:project-skill',
    ])

    expect(items[0]).toMatchObject({
      sourceKind: 'link',
      removable: true,
      version: '1.0.0',
      official: false,
      eligibility: { eligible: true, kind: 'link', reasonCode: 'share.distributable' },
    })
    expect(items[0]).not.toHaveProperty('installedAt')
    expect(items[0]).not.toHaveProperty('artifactId')

    expect(items[3]).toMatchObject({
      name: 'dsh-plugin-whale-pet',
      version: '0.2.9',
      enabled: true,
      removable: true,
      sourceKind: 'registry',
      latestVersion: '0.2.9',
      updateAvailable: false,
      eligibility: { eligible: true, kind: 'registry' },
    })
    expect(items[1]).toMatchObject({
      name: '@huaqiu/dsh-engineering-workbench',
      official: false,
      sourceKind: 'link',
      eligibility: { eligible: true, kind: 'link', reasonCode: 'share.distributable' },
    })
    expect(items[2]).toMatchObject({
      name: '@huaqiu/hardware-engineering',
      official: true,
      removable: false,
      sourceKind: 'bundled',
    })

    expect(items[5]).toMatchObject({
      name: 'find-skills',
      version: null,
      sourceKind: 'local',
      removable: true,
      latestVersion: null,
      updateAvailable: false,
      eligibility: { eligible: true, kind: 'local' },
    })
    expect(items[5]).not.toHaveProperty('installedAt')

    expect(items[4]).toMatchObject({
      sourceKind: 'bundled',
      removable: false,
      official: true,
      eligibility: { eligible: false, reasonCode: 'share.bundled' },
    })
    expect(items[6]).toMatchObject({
      sourceKind: 'local',
      removable: false,
      eligibility: { eligible: false, reasonCode: 'share.unknown' },
    })
    expect(items[7]).toMatchObject({
      sourceKind: 'project',
      removable: true,
      eligibility: { eligible: true, kind: 'project', reasonCode: 'share.registry' },
    })
  })

  it('keeps marketplace-managed and official Huaqiu bundles visible with consistent tagging', async () => {
    const h = await harness({
      installed: [artifact({ name: '@huaqiu/gerber-exporter', artifactId: 'art_gerber' })],
      bundles: [
        bundle({
          name: '@huaqiu/gerber-exporter',
          enabled: true,
          installed: true,
          removable: true,
          source: 'link:/tmp/market-cache',
        }),
        bundle({
          name: '@huaqiu/hardware-engineering',
          availability: 'installation',
          enabled: true,
          installed: false,
          removable: false,
        }),
      ],
    })
    const items = await h.service.installed()
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      name: '@huaqiu/gerber-exporter',
      sourceKind: 'market',
      removable: true,
      artifactId: 'art_gerber',
      eligibility: { eligible: false, kind: 'market', reasonCode: 'share.marketInstalled' },
    })
    expect(items[1]).toMatchObject({
      name: '@huaqiu/hardware-engineering',
      official: true,
      removable: false,
      sourceKind: 'bundled',
      eligibility: { eligible: false, kind: 'bundled', reasonCode: 'share.bundled' },
    })
  })
})

// ── Install / update / remove ───────────────────────────────────────────────
describe('install', () => {
  it('installs through the installer and forgets any cached update', async () => {
    const h = await harness({ installed: [artifact()], bundles: [bundle()] })
    h.client.checkUpdates.mockResolvedValueOnce([update()])
    await h.service.checkUpdates()
    expect((await h.service.status()).availableUpdates).toBe(1)

    const result = await h.service.install({ type: 'plugin', artifactId: 'art_1', version: '1.1.0' })
    expect(h.installer.install).toHaveBeenCalledWith({ type: 'plugin', artifactId: 'art_1', version: '1.1.0' })
    expect(result).toMatchObject({ type: 'plugin', id: 'art_1', version: '1.1.0' })
    expect((await h.service.status()).availableUpdates).toBe(0)
  })

  it('propagates installer failures', async () => {
    const h = await harness()
    h.installer.install.mockRejectedValueOnce(new InstallError('verify', 'digest mismatch'))
    await expect(h.service.install({ type: 'plugin', artifactId: 'art_1', version: '1.0.0' }))
      .rejects.toMatchObject({ stage: 'verify' })
  })
})

describe('update', () => {
  it('updates one artifact to the cached latest version', async () => {
    const h = await harness({ installed: [artifact()], bundles: [bundle()] })
    h.client.checkUpdates.mockResolvedValueOnce([update()])
    await h.service.checkUpdates()

    h.installer.install.mockImplementationOnce(async (input) => {
      await h.home.installed.replace({
        schemaVersion: 1,
        artifacts: [artifact({ version: input.version })],
      })
      return installResult(input)
    })

    const result = await h.service.update('plugin', '@fixture/plugin')
    expect(result).toEqual({
      type: 'plugin',
      name: '@fixture/plugin',
      status: 'succeeded',
      installedVersion: '1.1.0',
      targetVersion: '1.1.0',
    })
    expect(h.installer.install).toHaveBeenCalledWith({ type: 'plugin', artifactId: 'art_1', version: '1.1.0' })
    expect((await h.service.status()).availableUpdates).toBe(0)
  })

  it('returns a failed result instead of throwing when the installer fails', async () => {
    const h = await harness({ installed: [artifact()], bundles: [bundle()] })
    h.client.checkUpdates.mockResolvedValueOnce([update()])
    await h.service.checkUpdates()
    h.installer.install.mockRejectedValueOnce(new InstallError('verify', 'digest mismatch'))

    await expect(h.service.update('plugin', '@fixture/plugin')).resolves.toEqual({
      type: 'plugin',
      name: '@fixture/plugin',
      status: 'failed',
      installedVersion: '1.0.0',
      targetVersion: '1.1.0',
      error: { code: 'install_verify', message: 'digest mismatch' },
    })
  })

  it('includes the recovery outcome in a failed update result', async () => {
    const h = await harness({ installed: [artifact()], bundles: [bundle()] })
    h.client.checkUpdates.mockResolvedValueOnce([update()])
    await h.service.checkUpdates()
    h.installer.install.mockRejectedValueOnce(new InstallError('register', 'registration failed', 'restored 1.0.0', 'restored'))
    await expect(h.service.update('plugin', '@fixture/plugin')).resolves.toMatchObject({
      status: 'failed',
      installedVersion: '1.0.0',
      error: { code: 'install_register', params: { recovery: 'restored' } },
    })
    expect((await h.service.status()).availableUpdates).toBe(1)
  })

  it('refuses unknown artifacts and artifacts without an available update', async () => {
    const h = await harness({ installed: [artifact()], bundles: [bundle()] })
    await expect(h.service.update('plugin', '@fixture/missing')).rejects.toMatchObject({ code: 'not_installed' })

    h.client.checkUpdates.mockResolvedValueOnce([])
    await expect(h.service.update('plugin', '@fixture/plugin')).rejects.toMatchObject({ code: 'no_update' })
  })

  it('isolates failures inside updateAll', async () => {
    const h = await harness({
      installed: [
        artifact(),
        artifact({ type: 'skill', name: 'demo-skill', version: '0.2.0', artifactId: 'art_skill' }),
      ],
      bundles: [bundle()],
    })
    h.client.checkUpdates.mockResolvedValue([
      update(),
      update({ id: 'art_skill', type: 'skill', name: 'demo-skill', installedVersion: '0.2.0', latestVersion: '0.3.0' }),
    ])
    h.installer.install.mockImplementation(async (input) => {
      if (input.type === 'skill') throw new InstallError('download', 'artifact download failed')
      await h.home.installed.replace({
        schemaVersion: 1,
        artifacts: [
          artifact({ version: input.version }),
          artifact({ type: 'skill', name: 'demo-skill', version: '0.2.0', artifactId: 'art_skill' }),
        ],
      })
      return installResult(input)
    })

    const batch = await h.service.updateAll()
    expect(batch.results).toEqual([
      { type: 'plugin', name: '@fixture/plugin', status: 'succeeded', installedVersion: '1.1.0', targetVersion: '1.1.0' },
      {
        type: 'skill',
        name: 'demo-skill',
        status: 'failed',
        installedVersion: '0.2.0',
        targetVersion: '0.3.0',
        error: { code: 'install_download', message: 'artifact download failed' },
      },
    ])
    expect((await h.service.status()).availableUpdates).toBe(1)
  })

  it('returns an empty batch when everything is current', async () => {
    const h = await harness({ installed: [artifact()], bundles: [bundle()] })
    h.client.checkUpdates.mockResolvedValueOnce([])
    await expect(h.service.updateAll()).resolves.toEqual({ results: [] })
  })
})

describe('uninstall', () => {
  it('removes through the installer and forgets the cached update', async () => {
    const h = await harness({ installed: [artifact()], bundles: [bundle()] })
    h.client.checkUpdates.mockResolvedValueOnce([update()])
    await h.service.checkUpdates()

    const result = await h.service.uninstall('plugin', '@fixture/plugin')
    expect(h.installer.remove).toHaveBeenCalledWith('plugin', '@fixture/plugin')
    expect(result).toMatchObject({ type: 'plugin', name: '@fixture/plugin', removed: true })
    expect((await h.service.status()).availableUpdates).toBe(0)
  })

  it('propagates installer refusals', async () => {
    const h = await harness({ installed: [artifact()], bundles: [bundle()] })
    h.installer.remove.mockRejectedValueOnce(new InstallError('remove', 'not managed'))
    await expect(h.service.uninstall('plugin', '@fixture/plugin')).rejects.toMatchObject({ stage: 'remove' })
  })
})

describe('setEnabled', () => {
  it('toggles a bundle and reports whether a restart is required', async () => {
    const h = await harness({ bundles: [bundle({ enabled: true })] })
    await expect(h.service.setEnabled('@fixture/plugin', false)).resolves.toEqual({
      name: '@fixture/plugin',
      enabled: false,
      application: 'applied',
      restartRequired: false,
    })
    expect(h.manager.calls).toContain('enable:@fixture/plugin:false')

    h.lifecycle.setEnabled.mockResolvedValueOnce({ changed: true, application: 'restart-required' })
    await expect(h.service.setEnabled('@fixture/plugin', true)).resolves.toMatchObject({
      application: 'restart-required',
      restartRequired: true,
    })

    h.lifecycle.setEnabled.mockResolvedValueOnce({
      changed: false,
      application: 'failed',
      error: { code: 'lock-error' },
    })
    await expect(h.service.setEnabled('@fixture/plugin', true)).resolves.toMatchObject({
      application: 'failed',
      restartRequired: false,
      detail: 'lock-error',
    })
  })

  it('refuses an unknown bundle', async () => {
    const h = await harness()
    const error = await h.service.setEnabled('@fixture/ghost', true).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ServiceError)
    expect(error).toMatchObject({ code: 'not_installed', params: { name: '@fixture/ghost' } })
  })
})

// ── Updates check ───────────────────────────────────────────────────────────
describe('checkUpdates', () => {
  it('asks the marketplace only when explicitly invoked', async () => {
    const h = await harness({ installed: [artifact()], bundles: [bundle()] })
    await h.service.status()
    await h.service.installed()
    expect(h.client.checkUpdates).not.toHaveBeenCalled()

    h.client.checkUpdates.mockResolvedValueOnce([update()])
    const result = await h.service.checkUpdates()
    expect(h.client.checkUpdates).toHaveBeenCalledTimes(1)
    expect(h.client.checkUpdates).toHaveBeenCalledWith([
      'art_1',
    ])
    expect(result).toEqual({ count: 1, lastCheckedAt: CLOCK, updates: [update()] })

    const status = await h.service.status()
    expect(status).toMatchObject({ lastCheckedAt: CLOCK, availableUpdates: 1 })
  })

  it('filters out the latest version when it equals the locally installed version', async () => {
    const h = await harness({ installed: [artifact()], bundles: [bundle()] })
    h.client.checkUpdates.mockResolvedValueOnce([update({ latestVersion: '1.0.0' })])
    expect((await h.service.checkUpdates()).updates).toEqual([])
  })

  it('compares with the local version and keeps a different version even when its number is lower', async () => {
    const h = await harness({ installed: [artifact()], bundles: [bundle()] })
    h.client.checkUpdates.mockResolvedValueOnce([update({ installedVersion: 'ignored', latestVersion: '0.9.0' })])
    expect((await h.service.checkUpdates()).updates).toEqual([
      update({ installedVersion: '1.0.0', latestVersion: '0.9.0' }),
    ])
  })

  it('skips installed entries without a marketplace id', async () => {
    const h = await harness({ installed: [artifact({ artifactId: undefined })], bundles: [bundle()] })
    const result = await h.service.checkUpdates()
    expect(result.count).toBe(0)
    expect(h.client.checkUpdates).not.toHaveBeenCalled()
  })

})

// ── Share delegation ────────────────────────────────────────────────────────
describe('share', () => {
  it('reconciles before delegating candidates, preview and submit', async () => {
    const h = await harness()
    const candidate: ShareCandidate = {
      type: 'plugin',
      name: '@fixture/plugin',
      displayName: 'Fixture Plugin',
      version: '1.0.0',
      sourceKind: 'market',
      eligible: true,
      managed: true,
    }
    h.shares.candidates.mockResolvedValueOnce({ items: [candidate] })

    await expect(h.service.shareCandidates()).resolves.toEqual({ items: [candidate] })
    const preview: SharePreview = {
      type: 'plugin',
      name: '@fixture/plugin',
      version: '1.0.0',
      fileCount: 1,
      byteSize: 10,
      sha512: SHA,
      files: ['huaqiu-market.json'],
      excluded: [],
      warnings: [],
      market: {},
    }
    h.shares.preview.mockResolvedValueOnce(preview)
    await expect(h.service.sharePreview('plugin', '@fixture/plugin', '1.0.0')).resolves.toEqual(preview)
    expect(h.shares.preview).toHaveBeenCalledWith('plugin', '@fixture/plugin', '1.0.0')

    const input = {
      type: 'plugin' as const,
      name: '@fixture/plugin',
      version: '1.0.0',
      displayName: 'Fixture Plugin',
      shortDescription: 'fixture',
      categoryId: 'pcb',
      license: 'MIT',
    }
    const submitted: SubmissionResult = {
      submission: submission({ status: 'submitted' }),
      uploaded: true,
    }
    h.shares.submit.mockResolvedValueOnce(submitted)
    await expect(h.service.shareSubmit(input)).resolves.toEqual(submitted)
    expect(h.shares.submit).toHaveBeenCalledWith(input)
    expect(h.reconciler.reconcile).toHaveBeenCalledTimes(3)
  })

  it('keeps sharing working when local reconciliation fails', async () => {
    const h = await harness()
    h.reconciler.reconcile.mockRejectedValue(new Error('io'))
    await expect(h.service.shareCandidates()).resolves.toEqual({ items: [] })
  })
})

// ── Submissions ─────────────────────────────────────────────────────────────
describe('submissions', () => {
  it('normalizes the query and projects only actionable pending uploads', async () => {
    const h = await harness({
      pending: [
        pendingRecord({ id: 'pend_plain', createdAt: '2026-01-03T00:00:00.000Z', artifactUrl: 'https://www.eda.cn/secret.zip', sha512: SHA, size: 999 }),
        pendingRecord({ id: 'pend_failed', createdAt: '2026-01-04T00:00:00.000Z', submissionId: 'sub_2', lastError: 'boom' }),
        pendingRecord({
          id: 'pend_done',
          createdAt: '2026-01-05T00:00:00.000Z',
          submissionId: 'sub_3',
          submission: submission({ id: 'sub_3', status: 'approved' }),
        }),
        pendingRecord({
          id: 'pend_withdrawn',
          createdAt: '2026-01-06T00:00:00.000Z',
          submissionId: 'sub_4',
          submission: submission({ id: 'sub_4', status: 'withdrawn' }),
          lastError: 'withdrawn',
        }),
      ],
    })
    h.client.listMySubmissions.mockResolvedValueOnce({
      items: [submission()],
      page: 2,
      pageSize: 100,
      total: 1,
      totalPages: 1,
    })

    const result = await h.service.submissions({ page: 2, pageSize: 500, q: '  led ', status: 'rejected', type: 'skill' })
    expect(h.client.listMySubmissions).toHaveBeenCalledWith({
      page: 2,
      pageSize: 100,
      q: 'led',
      status: 'rejected',
      type: 'skill',
    })
    expect(result).toMatchObject({ page: 2, pageSize: 100, total: 1, totalPages: 1 })
    expect(result.items).toHaveLength(1)
    expect(result.pending.map((item) => item.id)).toEqual(['pend_failed', 'pend_plain'])
    const plain = result.pending[1] as unknown as Record<string, unknown>
    expect(plain).not.toHaveProperty('artifactUrl')
    expect(plain).not.toHaveProperty('sha512')
    expect(plain).not.toHaveProperty('size')
    expect(result.pending[0]).toMatchObject({ lastError: 'boom', submissionId: 'sub_2' })
  })

  it('refreshes one submission and records it against its pending upload', async () => {
    const h = await harness({
      pending: [pendingRecord({ id: 'pend_1', submissionId: 'sub_1', lastError: 'stale' })],
    })
    const fresh = submission({ id: 'sub_1', status: 'approved' })
    h.client.getMySubmission.mockResolvedValueOnce(fresh)

    await expect(h.service.submission('sub_1')).resolves.toEqual(fresh)
    const stored = await h.home.pending.find('pend_1')
    expect(stored).toMatchObject({ submissionId: 'sub_1', submission: fresh })
    expect(stored?.lastError).toBeUndefined()
  })

  it('resubmits a rejected submission through the marketplace and updates the pending record', async () => {
    const h = await harness({
      pending: [pendingRecord({ id: 'pend_1', submissionId: 'sub_1', uploadId: 'up_old', lastError: 'old' })],
    })
    const resubmitted = submission({ id: 'sub_1', status: 'submitted', uploadId: 'up_new' })
    h.client.resubmitSubmission.mockResolvedValueOnce(resubmitted)

    await expect(h.service.resubmitSubmission('sub_1', { uploadId: 'up_new', releaseNotes: 'fixed' }))
      .resolves.toEqual({ submission: resubmitted, uploaded: false })
    expect(h.client.resubmitSubmission).toHaveBeenCalledWith('sub_1', { uploadId: 'up_new', releaseNotes: 'fixed' })
    const stored = await h.home.pending.find('pend_1')
    expect(stored).toMatchObject({ uploadId: 'up_new', submissionId: 'sub_1', submission: resubmitted })
    expect(stored?.lastError).toBeUndefined()
  })

  it('validates the uploadId before resubmitting', async () => {
    const h = await harness()
    await expect(h.service.resubmitSubmission('sub_1', { uploadId: '  ' })).rejects.toMatchObject({
      code: 'invalid_input',
      params: { field: 'uploadId' },
    })
    expect(h.client.resubmitSubmission).not.toHaveBeenCalled()
  })
})

describe('retrySubmission', () => {
  it('rejects an unknown pending id', async () => {
    const h = await harness()
    await expect(h.service.retrySubmission('nope')).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('returns the current submission when it is no longer rejected', async () => {
    const h = await harness({
      pending: [pendingRecord({ id: 'pend_1', submissionId: 'sub_1', lastError: 'old' })],
    })
    const current = submission({ id: 'sub_1', status: 'under_review' })
    h.client.getMySubmission.mockResolvedValueOnce(current)

    await expect(h.service.retrySubmission('pend_1')).resolves.toEqual({ submission: current, uploaded: false })
    expect(h.client.resubmitSubmission).not.toHaveBeenCalled()
    const stored = await h.home.pending.find('pend_1')
    expect(stored?.lastError).toBeUndefined()
    expect(stored?.submission).toEqual(current)
  })

  it('resubmits a still-rejected submission with the stored upload', async () => {
    const h = await harness({
      pending: [pendingRecord({
        id: 'pend_1',
        submissionId: 'sub_1',
        metadata: { displayName: 'Fixture Plugin', shortDescription: 'fixture', categoryId: 'pcb', license: 'MIT', releaseNotes: 'notes' },
      })],
    })
    h.client.getMySubmission.mockResolvedValueOnce(submission({ id: 'sub_1', status: 'rejected' }))
    const accepted = submission({ id: 'sub_1', status: 'submitted' })
    h.client.resubmitSubmission.mockResolvedValueOnce(accepted)

    await expect(h.service.retrySubmission('pend_1')).resolves.toEqual({ submission: accepted, uploaded: false })
    expect(h.client.resubmitSubmission).toHaveBeenCalledWith('sub_1', { uploadId: 'up_1', releaseNotes: 'notes' })
    const stored = await h.home.pending.find('pend_1')
    expect(stored).toMatchObject({ submissionId: 'sub_1', submission: accepted })
    expect(stored?.lastError).toBeUndefined()
  })

  it('recovers from a submission_not_rejected conflict by fetching the current submission', async () => {
    const h = await harness({
      pending: [pendingRecord({ id: 'pend_1', submissionId: 'sub_1' })],
    })
    const approved = submission({ id: 'sub_1', status: 'approved' })
    h.client.getMySubmission
      .mockResolvedValueOnce(submission({ id: 'sub_1', status: 'rejected' }))
      .mockResolvedValueOnce(approved)
    h.client.resubmitSubmission.mockRejectedValueOnce(
      new MarketError('conflict', 'conflict', { status: 409, code: 'conflict', details: { reason: 'submission_not_rejected' } }),
    )

    await expect(h.service.retrySubmission('pend_1')).resolves.toEqual({ submission: approved, uploaded: false })
  })

  it('recreates the submission from a pending upload that never reached the marketplace', async () => {
    const h = await harness({
      pending: [pendingRecord({ id: 'pend_2', uploadId: 'up_2' })],
    })
    const created = submission({ id: 'sub_new', status: 'submitted', uploadId: 'up_2' })
    h.client.createArtifactSubmission.mockResolvedValueOnce(created)

    await expect(h.service.retrySubmission('pend_2')).resolves.toEqual({ submission: created, uploaded: false })
    expect(h.client.createArtifactSubmission).toHaveBeenCalledWith({
      uploadId: 'up_2',
      type: 'plugin',
      name: '@fixture/plugin',
      version: '1.0.0',
      displayName: 'Fixture Plugin',
      shortDescription: 'fixture plugin',
      categoryId: 'pcb',
      license: 'MIT',
      manifest: { name: '@fixture/plugin', version: '1.0.0' },
      compatibility: { dsh: '>=0.8.0' },
      source: { kind: 'local' },
    })
    const stored = await h.home.pending.find('pend_2')
    expect(stored).toMatchObject({ submissionId: 'sub_new', submission: created })
    expect(stored?.lastError).toBeUndefined()
  })

  it('recovers a version_pending conflict by resubmitting the rejected version', async () => {
    const h = await harness({ pending: [pendingRecord({ id: 'pend_3' })] })
    const rejected = submission({ id: 'sub_rej', status: 'rejected', version: '1.0.0' })
    h.client.createArtifactSubmission.mockRejectedValueOnce(
      new MarketError('conflict', 'pending', { status: 409, code: 'conflict', details: { reason: 'version_pending' } }),
    )
    h.client.listMySubmissions.mockResolvedValueOnce({
      items: [rejected], page: 1, pageSize: 50, total: 1, totalPages: 1,
    })
    const resubmitted = submission({ id: 'sub_rej', status: 'submitted' })
    h.client.resubmitSubmission.mockResolvedValueOnce(resubmitted)

    await expect(h.service.retrySubmission('pend_3')).resolves.toEqual({ submission: resubmitted, uploaded: false })
    expect(h.client.listMySubmissions).toHaveBeenCalledWith({ page: 1, pageSize: 50, status: 'rejected' })
    expect(h.client.resubmitSubmission).toHaveBeenCalledWith('sub_rej', { uploadId: 'up_1' })
  })

  it('recovers a version_pending conflict by returning the active submission', async () => {
    const h = await harness({ pending: [pendingRecord({ id: 'pend_4' })] })
    h.client.createArtifactSubmission.mockRejectedValueOnce(
      new MarketError('conflict', 'pending', { status: 409, code: 'conflict', details: { reason: 'version_pending' } }),
    )
    const active = submission({ id: 'sub_active', status: 'under_review' })
    h.client.listMySubmissions
      .mockResolvedValueOnce({ items: [], page: 1, pageSize: 50, total: 0, totalPages: 0 })
      .mockResolvedValueOnce({ items: [active], page: 1, pageSize: 50, total: 1, totalPages: 1 })

    await expect(h.service.retrySubmission('pend_4')).resolves.toEqual({ submission: active, uploaded: false })
  })

  it('stores the failure on the pending record and never invalidates the Host credential on 401', async () => {
    const h = await harness({ pending: [pendingRecord({ id: 'pend_5' })] })
    const unauthorized = new MarketError('unauthorized', 'sign in to Huaqiu', { status: 401, code: 'unauthorized' })
    h.client.createArtifactSubmission.mockRejectedValueOnce(unauthorized)

    await expect(h.service.retrySubmission('pend_5')).rejects.toBe(unauthorized)
    expect((await h.home.pending.find('pend_5'))?.lastError).toBe('sign in to Huaqiu')
    expect(h.auth.invalidate).not.toHaveBeenCalled()
    expect(await h.auth.isAuthenticated()).toBe(true)
  })

  it('wraps an unexpected transport error as submission_failed', async () => {
    const h = await harness({ pending: [pendingRecord({ id: 'pend_6' })] })
    h.client.createArtifactSubmission.mockRejectedValueOnce(new Error('socket closed'))

    await expect(h.service.retrySubmission('pend_6')).rejects.toMatchObject({
      code: 'submission_failed',
      message: 'socket closed',
    })
    expect((await h.home.pending.find('pend_6'))?.lastError).toBe('socket closed')
  })
})

// ── Add plugin delegation ───────────────────────────────────────────────────
describe('add plugin', () => {
  it('validates the spec and registry URL before asking the Host', async () => {
    const h = await harness()
    await expect(h.service.addInspect({ spec: '   ' })).rejects.toMatchObject({
      code: 'invalid_input',
      message: 'spec is required',
    })
    await expect(h.service.addInspect({ spec: 'pkg', registry: 'ftp://registry.example' }))
      .rejects.toMatchObject({ code: 'invalid_input', message: 'registry must be an http:// or https:// URL' })
    expect(h.add.inspect).not.toHaveBeenCalled()
  })

  it('delegates inspection, installation flags and registries', async () => {
    const h = await harness()
    await expect(h.service.addInspect({ spec: '  @fixture/added  ', registry: '  ' }))
      .resolves.toMatchObject({ status: 'accepted', name: '@fixture/added' })
    expect(h.add.inspect).toHaveBeenCalledWith('@fixture/added', undefined)

    await h.service.addInstall({ spec: '@fixture/added' })
    expect(h.add.install).toHaveBeenLastCalledWith('@fixture/added', undefined, { enable: false })

    await h.service.addInstall({
      spec: '@fixture/native',
      registry: 'https://registry.example/',
      enable: true,
      approvedBuilds: ['esbuild', 'sharp'],
    })
    expect(h.add.install).toHaveBeenLastCalledWith('@fixture/native', 'https://registry.example/', {
      enable: true,
      approvedBuilds: ['esbuild', 'sharp'],
    })

    await h.service.addInstall({ spec: '@fixture/added', approvedBuilds: [] })
    expect(h.add.install).toHaveBeenLastCalledWith('@fixture/added', undefined, { enable: false })

    await expect(h.service.addRegistries()).resolves.toEqual({ defaultUrl: null, urls: [] })
    expect(h.add.registries).toHaveBeenCalledTimes(1)
  })
})

// ── Bundle-contained plugin management ──────────────────────────────────────
describe('hierarchical bundle inventory and plugin-level enablement', () => {
  const row = (rowId: string, moduleName: string, entryId: string, meta?: Record<string, unknown>) => ({
    rowId, moduleName, entryId, ...(meta === undefined ? {} : { meta }),
  })
  const hardware = () => bundle({
    name: '@huaqiu/hardware-engineering',
    official: false,
    availability: 'installation',
    installed: true,
    enabled: true,
    removable: false,
    version: '0.4.0',
    rows: [
      row('pcb', '@huaqiu/hardware-pcb', 'include:hardware-pcb', {
        title: { zh: 'PCB 工作台', en: 'PCB Workbench' },
        description: { zh: '硬件工作台' },
      }),
      row('market', '@huaqiu/dsh-plugin-market', 'include:hardware-market'),
    ],
  })
  const fixture = () => bundle({
    name: '@fixture/plugin',
    official: false,
    rows: [row('plugin', '@fixture/plugin', 'include:fixture-plugin')],
  })
  const plugins = () => [
    pluginInfoOf('include:hardware-pcb', '@huaqiu/hardware-pcb', { enabled: false }),
    pluginInfoOf('include:hardware-market', '@huaqiu/dsh-plugin-market'),
    pluginInfoOf('include:fixture-plugin', '@fixture/plugin'),
  ]

  it('keeps one top-level record per bundle with nested children and official metadata', async () => {
    const h = await harness({ bundles: [hardware(), fixture()], plugins: plugins() })
    const bundles = await h.service.installedBundles()

    expect(bundles.map((item) => item.name)).toEqual(['@fixture/plugin', '@huaqiu/hardware-engineering'])
    const hw = bundles.find((item) => item.name === '@huaqiu/hardware-engineering')
    expect(hw).toMatchObject({ official: true, enabled: true, version: '0.4.0' })
    expect(hw?.plugins.map((plugin) => plugin.id)).toEqual(['include:hardware-pcb', 'include:hardware-market'])
    expect(hw?.plugins[0]).toMatchObject({
      name: '@huaqiu/hardware-pcb',
      displayName: 'PCB Workbench',
      description: '硬件工作台',
      enabled: false,
      capabilities: { enable: true, disable: true },
    })
    expect(hw?.plugins[0]?.readOnlyReason).toBeUndefined()
    expect(hw?.plugins[1]).toMatchObject({
      readOnlyReason: 'management-required',
      capabilities: { enable: false, disable: false },
    })

    // `/installed` carries the same nested children on the bundle item, no flat duplicates.
    const installed = await h.service.installed()
    const installedPlugins = installed.filter((item) => item.type === 'plugin')
    expect(installedPlugins.map((item) => item.name)).toEqual(['@fixture/plugin', '@huaqiu/hardware-engineering'])
    expect(installedPlugins.find((item) => item.name === '@huaqiu/hardware-engineering')?.plugins).toHaveLength(2)
  })

  it('enables and disables a child without touching its bundle or siblings', async () => {
    const h = await harness({ bundles: [hardware(), fixture()], plugins: plugins() })
    const enabled = await h.service.setPluginEnabled('include:hardware-pcb', true)
    expect(enabled).toEqual({ pluginId: 'include:hardware-pcb', enabled: true, applied: true })
    expect(h.manager.plugins.get('include:hardware-pcb')?.enabled).toBe(true)
    expect(h.manager.installed.get('@huaqiu/hardware-engineering')?.enabled).toBe(true)
    expect(h.manager.calls).toContain('plugin-enable:include:hardware-pcb:true')
    expect(h.manager.calls.some((call) => call.startsWith('enable:'))).toBe(false)

    const disabled = await h.service.setPluginEnabled('include:hardware-pcb', false)
    expect(disabled).toEqual({ pluginId: 'include:hardware-pcb', enabled: false, applied: true })
    expect(h.manager.plugins.get('include:hardware-pcb')?.enabled).toBe(false)
    expect(h.manager.installed.get('@huaqiu/hardware-engineering')?.enabled).toBe(true)

    // Siblings and the parent bundle stay untouched, and the profile records stay native.
    expect(h.manager.plugins.get('include:hardware-market')?.enabled).toBe(true)
    expect(await h.home.installed.list()).toEqual([])
  })

  it('reports native failures, overrides and restart requirements truthfully', async () => {
    const h = await harness({ bundles: [hardware(), fixture()], plugins: plugins() })
    h.manager.failPluginEnable('profile write failed')
    await expect(h.service.setPluginEnabled('include:hardware-pcb', true)).resolves.toMatchObject({
      pluginId: 'include:hardware-pcb',
      enabled: false,
      applied: false,
      reason: 'operation-error',
      diagnostic: 'profile write failed',
    })
    expect(h.manager.plugins.get('include:hardware-pcb')?.enabled).toBe(false)

    h.manager.failPluginEnable(null)
    h.manager.setPluginEnableResult({ changed: true, application: 'restart-required' })
    await expect(h.service.setPluginEnabled('include:hardware-pcb', true)).resolves.toEqual({
      pluginId: 'include:hardware-pcb',
      enabled: false,
      applied: true,
      restartRequired: true,
    })

    h.manager.setPluginEnableResult({ changed: true, application: 'overridden' })
    await expect(h.service.setPluginEnabled('include:hardware-pcb', true)).resolves.toEqual({
      pluginId: 'include:hardware-pcb',
      enabled: false,
      applied: true,
      overridden: true,
    })
  })

  it('rejects unknown, protected and standalone plugin ids', async () => {
    const h = await harness({ bundles: [hardware(), fixture()], plugins: plugins() })

    await expect(h.service.setPluginEnabled('missing-entry', true)).resolves.toMatchObject({
      pluginId: 'missing-entry',
      applied: false,
      reason: 'unknown-plugin',
    })
    await expect(h.service.setPluginEnabled('include:hardware-market', false)).resolves.toMatchObject({
      pluginId: 'include:hardware-market',
      enabled: true,
      applied: false,
      reason: 'management-required',
    })
    await expect(h.service.setPluginEnabled('include:fixture-plugin', false)).resolves.toMatchObject({
      pluginId: 'include:fixture-plugin',
      enabled: true,
      applied: false,
      reason: 'invalid-operation',
    })
    expect(h.manager.calls.filter((call) => call.startsWith('plugin-enable:'))).toEqual([])
    await expect(h.service.setPluginEnabled('   ', true)).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(h.service.setPluginEnabled('include:hardware-pcb', 'yes' as unknown as boolean))
      .rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('keeps children visible while disabled and preserves their configuration on re-enable', async () => {
    const h = await harness({ bundles: [hardware(), fixture()], plugins: plugins() })
    await expect(h.service.setEnabled('@huaqiu/hardware-engineering', false)).resolves.toMatchObject({
      application: 'applied',
    })
    const disabled = (await h.service.installedBundles())
      .find((item) => item.name === '@huaqiu/hardware-engineering')
    expect(disabled?.enabled).toBe(false)
    expect(disabled?.plugins).toHaveLength(2)
    expect(disabled?.plugins.every((plugin) =>
      !plugin.enabled && !plugin.capabilities.enable && !plugin.capabilities.disable)).toBe(true)

    await h.service.setEnabled('@huaqiu/hardware-engineering', true)
    const restored = (await h.service.installedBundles())
      .find((item) => item.name === '@huaqiu/hardware-engineering')
    expect(restored?.plugins.map((plugin) => [plugin.id, plugin.enabled])).toEqual([
      ['include:hardware-pcb', false],
      ['include:hardware-market', true],
    ])
  })

  it('reports native read-only reasons and leaves bundle children uninstallable', async () => {
    const h = await harness({
      bundles: [bundle({
        name: '@huaqiu/hardware-engineering',
        availability: 'installation',
        installed: true,
        enabled: true,
        rows: [row('locked', '@huaqiu/hardware-locked', 'include:hardware-locked')],
      })],
      plugins: [pluginInfoOf('include:hardware-locked', '@huaqiu/hardware-locked', {
        readOnlyReason: 'unaddressable',
        patchId: undefined,
      })],
    })
    const hw = (await h.service.installedBundles()).find((item) => item.name === '@huaqiu/hardware-engineering')
    expect(hw?.plugins[0]).toMatchObject({
      readOnlyReason: 'unaddressable',
      capabilities: { enable: false, disable: false },
    })
    await expect(h.service.setPluginEnabled('include:hardware-locked', true)).resolves.toMatchObject({
      applied: false,
      reason: 'unaddressable',
    })
    // Bundle-contained plugins have no standalone package lifecycle operations.
    await expect(h.service.update('plugin', 'include:hardware-locked')).rejects.toMatchObject({ code: 'not_installed' })
    expect(h.manager.calls.some((call) => call.startsWith('remove:'))).toBe(false)
  })

  it('handles arbitrary third-party bundles generically and hides DSH builtin rows', async () => {
    const thirdParty = bundle({
      name: 'acme-tools',
      official: false,
      availability: 'profile',
      rows: [
        row('acme-a', '@acme/tool-a', 'include:acme-a'),
        row('acme-b', '@acme/tool-b', 'include:acme-b'),
      ],
    })
    const base = bundle({
      name: '@deepseek-ai/dsh-base',
      availability: 'installation',
      installed: true,
      enabled: true,
      rows: [row('base-core', '@deepseek-ai/dsh-core', 'include:base-core')],
    })
    const h = await harness({
      bundles: [thirdParty, base, hardware()],
      plugins: [
        pluginInfoOf('include:acme-a', '@acme/tool-a', { enabled: false }),
        pluginInfoOf('include:acme-b', '@acme/tool-b'),
        pluginInfoOf('include:base-core', '@deepseek-ai/dsh-core'),
        pluginInfoOf('include:hardware-pcb', '@huaqiu/hardware-pcb'),
        pluginInfoOf('include:hardware-market', '@huaqiu/dsh-plugin-market'),
      ],
    })
    const bundles = await h.service.installedBundles()
    const acme = bundles.find((item) => item.name === 'acme-tools')
    expect(acme?.official).toBe(false)
    expect(acme?.plugins.map((plugin) => plugin.id)).toEqual(['include:acme-a', 'include:acme-b'])
    expect(acme?.plugins.every((plugin) => plugin.capabilities.enable && plugin.capabilities.disable)).toBe(true)
    expect(bundles.some((item) => item.name === '@deepseek-ai/dsh-base')).toBe(false)

    await expect(h.service.setPluginEnabled('include:acme-a', true)).resolves.toEqual({
      pluginId: 'include:acme-a',
      enabled: true,
      applied: true,
    })
    expect(h.manager.installed.get('acme-tools')?.enabled).toBe(true)
  })
})

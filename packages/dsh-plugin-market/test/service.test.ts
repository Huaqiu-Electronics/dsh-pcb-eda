import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AddPluginPort } from '../src/host/add-service'
import type { AuthBridge } from '../src/host/auth'
import type { ResolvedConfig } from '../src/host/config'
import type { BundleInfoLike, InstallService } from '../src/host/install-service'
import type { Lifecycle } from '../src/host/lifecycle'
import { MarketError, type CreateSubmissionInput, type MarketplaceClient } from '../src/host/marketplace-client'
import type { PackageService, PreparedShare } from '../src/host/package-service'
import { createPendingStore } from '../src/host/pending'
import { createPluginMarketService, ServiceError } from '../src/host/service'
import type { InstalledPlugin, MarketPluginList, MarketSubmission, MarketSubmissionList, MarketUpload } from '../src/shared/contracts'

let root: string
let pendingFile: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'hqpm-service-'))
  pendingFile = join(root, 'pending-submissions.json')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const config: ResolvedConfig = {
  marketBaseUrl: 'https://market.example.cn',
  artifactAllowedHosts: ['www.eda.cn'],
  allowHttp: false,
  requestTimeoutMs: 1_000,
  maxArtifactBytes: 1024,
  maxArchiveEntries: 10,
  maxExpandedBytes: 1024,
  maxCompressionRatio: 200,
}

const eligible: InstalledPlugin = {
  name: '@fixture/plugin',
  displayName: 'Fixture',
  version: '1.0.0',
  enabled: true,
  installed: true,
  official: false,
  removable: true,
  rowCount: 1,
  sourceKind: 'registry',
  eligibility: { eligible: true, kind: 'registry', reason: 'installed from a registry package' },
}

/** The bundle record `uninstall` needs: the manager side, not the marketplace view. */
const fixtureBundle: BundleInfoLike = {
  name: '@fixture/plugin',
  official: false,
  availability: 'profile',
  installed: true,
  enabled: true,
  removable: true,
  version: '1.0.0',
  rows: [],
}

const submission = (overrides: Partial<MarketSubmission> = {}): MarketSubmission => ({
  id: 's1',
  uploadId: '101',
  status: 'submitted',
  pluginName: '@fixture/plugin',
  version: '1.0.0',
  submitter: 'u1',
  artifact: { url: 'https://www.eda.cn/a.zip', sha512: 'a'.repeat(128), size: 10 },
  releaseNotes: null,
  submittedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  publishedAt: null,
  rejectionReason: null,
  reviews: [],
  ...overrides,
})

/** What the default upload reply reports: the prepared fixture's own digest and size. */
const defaultUpload = (): MarketUpload => ({
  uploadId: '101',
  fileName: 'fixture-plugin-1.0.0.zip',
  artifact: { url: 'https://www.eda.cn/datastream/x.zip', sha512: 'b'.repeat(128), size: 3 },
  createdAt: null,
})

function harness(options: {
  readonly plugin?: InstalledPlugin
  readonly token?: string | null
  readonly submit?: (input: CreateSubmissionInput) => Promise<MarketSubmission>
  readonly listSubmissions?: () => Promise<MarketSubmissionList>
  readonly resubmit?: (id: string, uploadId: string, releaseNotes: string | undefined) => Promise<MarketSubmission>
  readonly getSubmission?: (id: string) => Promise<MarketSubmission>
  readonly upload?: () => Promise<MarketUpload>
  readonly catalog?: () => Promise<MarketPluginList>
  readonly uninstallApplication?: 'applied' | 'restart-required' | 'failed' | 'cancelled'
  readonly bundle?: BundleInfoLike | null
  readonly add?: Partial<AddPluginPort>
} = {}) {
  const plugin = options.plugin ?? eligible
  const uploads: string[] = []
  const discarded: string[] = []
  let invalidations = 0
  const lifecycle: Lifecycle = {
    list: async () => [plugin],
    find: async (name) => (name === plugin.name ? plugin : null),
    bundle: async () => options.bundle === undefined ? null : options.bundle,
    setEnabled: async () => ({ changed: true, application: 'applied' }),
    uninstall: async () => ({ changed: true, application: options.uninstallApplication ?? 'applied' }),
  }
  const prepared: PreparedShare = {
    name: plugin.name,
    version: '1.0.0',
    manifest: { name: plugin.name, version: '1.0.0', description: 'fixture', engines: { dsh: '^0.2.2-rc.1' } },
    packageDir: '/tmp/fixture',
    entries: [],
    archive: new Uint8Array([1, 2, 3]),
    preview: {
      name: plugin.name,
      version: '1.0.0',
      fileCount: 1,
      byteSize: 3,
      sha512: 'b'.repeat(128),
      files: ['package.json'],
      excluded: [],
      warnings: [],
    },
  }
  const packages: PackageService = {
    prepare: async () => prepared,
  }
  const client = {
    listPlugins: options.catalog ?? (async () => ({ items: [], page: 1, pageSize: 24, total: 0, totalPages: 0 })),
    getPlugin: async () => {
      throw new MarketError('not-found', 'no such plugin')
    },
    listVersions: async () => [],
    getVersion: async () => {
      throw new MarketError('not-found', 'no such version')
    },
    uploadArchive: async () => {
      uploads.push('upload')
      return options.upload === undefined ? defaultUpload() : options.upload()
    },
    createSubmission: options.submit ?? (async () => submission()),
    getSubmission: options.getSubmission ?? (async () => submission()),
    listSubmissions: options.listSubmissions ?? (async () => ({ items: [], page: 1, pageSize: 50, total: 0, totalPages: 0 })),
    resubmitSubmission: async (id: string, input: { uploadId: string; releaseNotes?: string }) =>
      options.resubmit === undefined
        ? submission({ id, uploadId: input.uploadId })
        : options.resubmit(id, input.uploadId, input.releaseNotes),
  } as unknown as MarketplaceClient
  const auth: AuthBridge = {
    available: true,
    isAuthenticated: async () => options.token !== null,
    token: async () => options.token ?? null,
    user: async () => ({ id: 'u1', name: 'Fixture' }),
    invalidate() {
      invalidations += 1
    },
  }
  const installer = {
    metadata: async () => {
      throw new MarketError('not-found', 'no such version')
    },
    install: async () => {
      throw new Error('not used')
    },
    isStored: async () => false,
  } as unknown as InstallService

  const add: AddPluginPort = {
    inspect: options.add?.inspect ?? (async () => ({ status: 'refused', problem: 'unknown', reason: 'not stubbed' })),
    install: options.add?.install ?? (async () => ({ changed: false, application: 'failed' })),
    registries: options.add?.registries ?? (async () => ({ defaultUrl: null, urls: [] })),
  }

  const service = createPluginMarketService({
    config,
    client,
    auth,
    lifecycle,
    installer,
    add,
    packages,
    pending: createPendingStore(pendingFile),
    dshVersion: '0.2.2-rc.1',
    managerVersion: '0.7.32',
    platform: 'darwin',
    pluginHome: root,
    discardStoredArtifacts: async (name) => {
      discarded.push(name)
    },
  })
  return { service, uploads, discarded, invalidations: () => invalidations }
}

describe('shareSubmit', () => {
  it('uploads, submits, and records the submission locally', async () => {
    const { service, uploads } = harness({ token: 'sekret' })
    const result = await service.shareSubmit({ name: '@fixture/plugin', category: 'pcb' })
    expect(result).toMatchObject({ uploaded: true })
    expect(result.submission.id).toBe('s1')
    expect(uploads).toEqual(['upload'])

    const stored = JSON.parse(await readFile(pendingFile, 'utf8')) as { records: { submissionId?: string; sha512: string }[] }
    expect(stored.records[0]?.submissionId).toBe('s1')
    expect(stored.records[0]?.sha512).toBe('b'.repeat(128))
  })

  it('declares the artifact engines range as the submission compatibility', async () => {
    let submitted: CreateSubmissionInput | null = null
    const { service } = harness({
      token: 'sekret',
      submit: async (input) => {
        submitted = input
        return submission()
      },
    })
    await service.shareSubmit({ name: '@fixture/plugin' })
    expect(submitted).not.toBeNull()
    expect(submitted!.compatibility).toEqual({ dsh: '^0.2.2-rc.1' })
    expect(submitted!.source).toEqual({ kind: 'local' })
  })

  it('refuses before uploading when nobody is signed in', async () => {
    const { service, uploads } = harness({ token: null })
    await expect(service.shareSubmit({ name: '@fixture/plugin' })).rejects.toMatchObject({ kind: 'unauthorized' })
    expect(uploads).toEqual([])
  })

  it('refuses a plugin whose source is not shareable', async () => {
    const ineligible: InstalledPlugin = {
      ...eligible,
      sourceKind: 'link',
      eligibility: { eligible: false, kind: 'link', reason: 'this is a development checkout linked into the profile' },
    }
    const { service, uploads } = harness({ token: 'sekret', plugin: ineligible })
    await expect(service.shareSubmit({ name: '@fixture/plugin' })).rejects.toBeInstanceOf(ServiceError)
    expect(uploads).toEqual([])
  })

  it('refuses an unknown category', async () => {
    const { service } = harness({ token: 'sekret' })
    await expect(service.shareSubmit({ name: '@fixture/plugin', category: 'nope' }))
      .rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('keeps the uploaded artifact so a failed submission can be retried without re-uploading', async () => {
    let attempt = 0
    const { service, uploads } = harness({
      token: 'sekret',
      submit: async () => {
        attempt += 1
        if (attempt === 1) throw new MarketError('server', 'the marketplace failed with HTTP 503')
        return submission({ id: 's2' })
      },
    })

    await expect(service.shareSubmit({ name: '@fixture/plugin' })).rejects.toMatchObject({ kind: 'server' })
    expect(uploads).toHaveLength(1)

    const stored = JSON.parse(await readFile(pendingFile, 'utf8')) as {
      records: { artifactUrl: string; lastError?: string; id: string }[]
    }
    const record = stored.records[0]!
    expect(record.lastError).toMatch(/HTTP 503/)
    expect(record.artifactUrl).toMatch(/^https:\/\/www\.eda\.cn/)

    // The retry reuses the stored artifact: no second upload.
    const retried = await service.retrySubmission(record.id)
    expect(retried).toMatchObject({ uploaded: false })
    expect(retried.submission.id).toBe('s2')
    expect(uploads).toHaveLength(1)
  })

  it('re-submitting the same digest does not upload a second copy', async () => {
    let attempt = 0
    const { service, uploads } = harness({
      token: 'sekret',
      submit: async () => {
        attempt += 1
        if (attempt === 1) throw new MarketError('timeout', 'the marketplace did not answer')
        return submission({ id: 's3' })
      },
    })
    await expect(service.shareSubmit({ name: '@fixture/plugin' })).rejects.toMatchObject({ kind: 'timeout' })
    const second = await service.shareSubmit({ name: '@fixture/plugin' })
    expect(second).toMatchObject({ uploaded: false })
    expect(uploads).toHaveLength(1)
  })

  it('re-opens a rejected application of the same version with a fresh upload', async () => {
    const calls: { id: string; uploadId: string; releaseNotes: string | undefined }[] = []
    let uploadAttempt = 0
    const { service, uploads } = harness({
      token: 'sekret',
      getSubmission: async () => submission({ status: 'rejected', rejectionReason: 'bad manifest' }),
      upload: async () => {
        uploadAttempt += 1
        return uploadAttempt === 1
          ? defaultUpload()
          : { ...defaultUpload(), uploadId: '102' }
      },
      resubmit: async (id, uploadId, releaseNotes) => {
        calls.push({ id, uploadId, releaseNotes })
        return submission({ id, uploadId, status: 'submitted' })
      },
    })

    await service.shareSubmit({ name: '@fixture/plugin', releaseNotes: 'original notes' })
    const result = await service.shareSubmit({ name: '@fixture/plugin', releaseNotes: 'updated notes' })

    expect(result.uploaded).toBe(true)
    // The rejected application is re-opened, never duplicated, and its notes
    // are sent explicitly because omission would clear them.
    expect(calls).toEqual([{ id: 's1', uploadId: '102', releaseNotes: 'updated notes' }])
    expect(uploads).toHaveLength(2)
  })

  it('refuses an upload whose recorded digest or size differs from the bytes sent', async () => {
    let submitted = false
    const { service } = harness({
      token: 'sekret',
      upload: async () => ({
        ...defaultUpload(),
        artifact: { url: 'https://www.eda.cn/datastream/x.zip', sha512: 'c'.repeat(128), size: 3 },
      }),
      submit: async () => {
        submitted = true
        return submission()
      },
    })

    await expect(service.shareSubmit({ name: '@fixture/plugin' })).rejects.toMatchObject({ kind: 'contract' })
    expect(submitted).toBe(false)
  })

  it('returns an existing application for a version already under review', async () => {
    let created = 0
    const { service, uploads } = harness({
      token: 'sekret',
      getSubmission: async () => submission({ status: 'under_review' }),
      submit: async () => {
        created += 1
        return submission()
      },
    })
    await service.shareSubmit({ name: '@fixture/plugin' })
    const second = await service.shareSubmit({ name: '@fixture/plugin' })

    expect(second).toMatchObject({
      uploaded: false,
      submission: { id: 's1', status: 'under_review' },
    })
    expect(created).toBe(1)
    expect(uploads).toHaveLength(1)
  })

  it('recovers the server application when a duplicate submission is refused', async () => {
    const active = submission({ id: 's9', status: 'under_review' })
    const { service, uploads } = harness({
      token: 'sekret',
      submit: async () => {
        throw new MarketError('rejected', 'the marketplace refused the request: 该版本正在审核，请勿重复提交')
      },
      listSubmissions: async () => ({ items: [active], page: 1, pageSize: 50, total: 1, totalPages: 1 }),
    })

    const result = await service.shareSubmit({ name: '@fixture/plugin' })
    expect(result).toMatchObject({ uploaded: true, submission: { id: 's9', status: 'under_review' } })
    expect(uploads).toHaveLength(1)
  })
})

describe('local detail and installed rows', () => {
  it('opens detail for an installed plugin the public catalog does not list yet', async () => {
    const { service } = harness({ token: 'sekret' })
    await service.shareSubmit({ name: '@fixture/plugin', category: 'pcb', releaseNotes: 'notes' })

    // The harness' getPlugin always answers not-found, like the test env does
    // for a version still under review.
    const detail = await service.detail('@fixture/plugin')
    expect(detail).toMatchObject({
      name: '@fixture/plugin',
      displayName: 'Fixture',
      category: 'pcb',
      installedVersion: '1.0.0',
      installState: 'installed',
      submission: { id: 's1' },
    })
    expect(detail.versions.map((version) => version.version)).toEqual(['1.0.0'])
  })

  it('uses the installed bundle description for a local-only detail', async () => {
    const { service } = harness({ plugin: { ...eligible, description: 'Blinks an LED on GP0' } })
    // No submission exists yet: the public catalog has nothing to answer with,
    // so the detail view falls back to the installed row's own description.
    const detail = await service.detail('@fixture/plugin')
    expect(detail).toMatchObject({
      name: '@fixture/plugin',
      description: 'Blinks an LED on GP0',
      submission: null,
    })
  })

  it('attaches the last known application to installed rows', async () => {
    const { service } = harness({ token: 'sekret' })
    await service.shareSubmit({ name: '@fixture/plugin' })
    const installed = await service.installed()
    expect(installed[0]).toMatchObject({ name: '@fixture/plugin', submission: { id: 's1' } })
  })
})

describe('retrySubmission', () => {
  it('refreshes an existing submission instead of creating a second one', async () => {
    const { service } = harness({
      token: 'sekret',
      getSubmission: async () => submission({ status: 'approved', publishedAt: '2026-01-02T00:00:00.000Z' }),
    })
    const first = await service.shareSubmit({ name: '@fixture/plugin' })
    const refreshed = await service.retrySubmission(first.submission.id)
    expect(refreshed.submission.status).toBe('approved')
    expect(refreshed.uploaded).toBe(false)
  })

  it('refuses an id it does not know', async () => {
    const { service } = harness({ token: 'sekret' })
    await expect(service.retrySubmission('nope')).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('resends the stored upload when the server still holds the old rejected one', async () => {
    const resubmitted: { id: string; uploadId: string; releaseNotes: string | undefined }[] = []
    const { service, uploads } = harness({
      token: 'sekret',
      getSubmission: async () => submission({ status: 'rejected', uploadId: '99' }),
      resubmit: async (id, uploadId, releaseNotes) => {
        resubmitted.push({ id, uploadId, releaseNotes })
        return submission({ id, uploadId, status: 'submitted' })
      },
    })
    const first = await service.shareSubmit({ name: '@fixture/plugin' })
    const retried = await service.retrySubmission(first.submission.id)

    expect(retried).toMatchObject({ uploaded: false, submission: { status: 'submitted' } })
    expect(resubmitted).toEqual([{ id: 's1', uploadId: '101', releaseNotes: '' }])
    expect(uploads).toHaveLength(1)
  })
})

describe('discover', () => {
  it('survives a marketplace outage with a warning instead of an error', async () => {
    const { service } = harness({
      catalog: async () => {
        throw new MarketError('network', 'the marketplace is unreachable')
      },
    })
    const result = await service.discover({})
    expect(result.items).toEqual([])
    expect(result.warning).toMatch(/unreachable/)
  })

  it('marks an entry compatible or not from this Host’s own versions', async () => {
    const { service } = harness({
      catalog: async () => ({
        items: [
          {
            name: '@fixture/plugin',
            displayName: 'Fixture',
            description: 'd',
            category: 'pcb',
            iconUrl: null,
            publisher: { id: 'u', name: 'p' },
            latestVersion: '1.0.0',
            compatibility: { dsh: '^0.3.0' },
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ],
        page: 1,
        pageSize: 24,
        total: 1,
        totalPages: 1,
      }),
    })
    const result = await service.discover({})
    // Installed locally, so "installed" is the honest state even though the
    // catalog entry's requirement is not met by this Host.
    expect(result.items[0]).toMatchObject({ compatible: false, installState: 'installed' })
  })

  it('accepts a 0.2.x range on the shipped prerelease runtime', async () => {
    // The live combination that reported "no installable plugins in the market
    // yet": runtime 0.2.2-rc.1, plugin declaring >=0.2.0-rc.1 <0.3.0-0 and
    // pinning no manager. Every part of it must read as compatible.
    const { service } = harness({
      catalog: async () => ({
        items: [
          {
            name: 'dsh-theme-holo',
            displayName: 'Holo',
            description: 'd',
            category: 'other',
            iconUrl: null,
            publisher: { id: 'u', name: 'p' },
            latestVersion: '1.0.11',
            compatibility: { dsh: '>=0.2.0-rc.1 <0.3.0-0' },
            updatedAt: '2026-12-08T08:49:10.406Z',
          },
        ],
        page: 1,
        pageSize: 24,
        total: 1,
        totalPages: 1,
      }),
    })
    const result = await service.discover({})
    expect(result.items[0]).toMatchObject({ compatible: true, installState: 'not_installed' })
  })
})

describe('status', () => {
  it('reports reachability, versions and the store location', async () => {
    const { service } = harness({ token: 'sekret' })
    const status = await service.status()
    expect(status).toMatchObject({
      marketBaseUrl: 'https://market.example.cn',
      reachable: true,
      authenticated: true,
      dshVersion: '0.2.2-rc.1',
      pluginHome: root,
    })
  })
})

describe('uninstall', () => {
  it('removes the artifacts this plugin stored once the manager applied the removal', async () => {
    const { service, discarded } = harness({ bundle: fixtureBundle })
    const result = await service.uninstall('@fixture/plugin')
    expect(result).toMatchObject({ name: '@fixture/plugin', enabled: false, application: 'applied' })
    expect(discarded).toEqual(['@fixture/plugin'])
  })

  it('keeps the artifacts when the manager could not remove the package', async () => {
    const { service, discarded } = harness({ bundle: fixtureBundle, uninstallApplication: 'failed' })
    const result = await service.uninstall('@fixture/plugin')
    expect(result.application).toBe('failed')
    // The bytes are the retry's only copy, so a failed uninstall must not
    // delete them.
    expect(discarded).toEqual([])
  })

  it('refuses a package that is not part of the profile', async () => {
    const { service, discarded } = harness({ bundle: null })
    await expect(service.uninstall('@fixture/other')).rejects.toMatchObject({ code: 'not_installed' })
    expect(discarded).toEqual([])
  })
})

describe('a marketplace refusal is not a credential verdict', () => {
  it('does not sign the Host out of Huaqiu when the marketplace answers 401', async () => {
    const { service, invalidations } = harness({
      submit: async () => {
        throw new MarketError('unauthorized', 'sign in to Huaqiu to use /api/v1/submissions: authentication is required')
      },
    })
    await expect(
      service.shareSubmit({ name: '@fixture/plugin', displayName: 'Fixture', description: '', category: 'other' }),
    ).rejects.toBeInstanceOf(MarketError)
    // The marketplace is one consumer of the credential, not its authority: a
    // 401 there must not log the person out of every other Huaqiu surface
    // (ordering included). It is usually the marketplace's own config anyway.
    expect(invalidations()).toBe(0)
  })
})

describe('add plugin', () => {
  it('checks a trimmed spec with its registry through DSH plugin manager', async () => {
    const seen: unknown[][] = []
    const { service } = harness({
      add: {
        inspect: async (spec, registry) => {
          seen.push([spec, registry])
          return { status: 'accepted', kind: 'registry', name: '@fixture/added', version: '1.0.0' }
        },
      },
    })
    const result = await service.addInspect({ spec: '  @fixture/added  ', registry: '  https://registry.npmmirror.com/  ' })
    expect(result).toMatchObject({ status: 'accepted', name: '@fixture/added' })
    expect(seen).toEqual([['@fixture/added', 'https://registry.npmmirror.com/']])
  })

  it('refuses an empty spec and a registry that is not an http(s) URL', async () => {
    const { service } = harness()
    await expect(service.addInspect({ spec: '   ' })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(service.addInstall({ spec: '@fixture/added', registry: 'ftp://wrong.example' }))
      .rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('installs disabled by default, passes approvals through, and leaves enable explicit', async () => {
    const calls: unknown[] = []
    const { service } = harness({
      add: {
        install: async (spec, registry, options) => {
          calls.push([spec, registry, options])
          return { changed: true, application: 'applied', bundle: spec, enabled: options.enable }
        },
      },
    })
    const first = await service.addInstall({ spec: '@fixture/added' })
    expect(first.application).toBe('applied')
    expect(first.enabled).toBe(false)

    await service.addInstall({
      spec: '@fixture/added',
      registry: 'https://registry.npmjs.org/',
      enable: true,
      approvedBuilds: ['esbuild'],
    })
    expect(calls).toEqual([
      ['@fixture/added', undefined, { enable: false }],
      ['@fixture/added', 'https://registry.npmjs.org/', { enable: true, approvedBuilds: ['esbuild'] }],
    ])
  })

  it('reports the install sources DSH offers', async () => {
    const { service } = harness({
      add: { registries: async () => ({ defaultUrl: 'https://registry.npmjs.org/', urls: ['https://registry.npmmirror.com/'] }) },
    })
    await expect(service.addRegistries()).resolves.toEqual({
      defaultUrl: 'https://registry.npmjs.org/',
      urls: ['https://registry.npmmirror.com/'],
    })
  })
})

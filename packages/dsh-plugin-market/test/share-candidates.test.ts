import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BundleInfoLike } from '../src/host/install-service'
import type { InstalledPackage } from '../src/host/lifecycle'
import type { MarketplaceClient } from '../src/host/marketplace-client'
import type { PreparedShare } from '../src/host/package-service'
import { createPendingStore } from '../src/host/pending'
import { createShareService, type ShareServiceOptions } from '../src/host/share-service'
import type { SkillEntry } from '../src/host/skill-catalog'
import type { InstalledArtifact, SharePreview } from '../src/shared/contracts'

const SHA = 'a'.repeat(128)
const NOW = '2026-01-02T03:04:05.000Z'

let root: string
let homeRoot: string
let skillDir: string

async function writeSkill(directory: string, name: string, version?: string): Promise<void> {
  await mkdir(directory, { recursive: true })
  await writeFile(
    join(directory, 'SKILL.md'),
    `---\nname: ${name}\ndescription: Description of ${name}\n${version === undefined ? '' : `version: ${version}\n`}---\n\n# ${name}\n`,
  )
}

async function writeManagedSkill(name: string, version: string): Promise<void> {
  const directory = join(homeRoot, 'skills', name)
  await writeSkill(directory, name, version)
  await writeFile(join(directory, '.huaqiu-market.json'), JSON.stringify({
    schemaVersion: 1,
    name,
    version,
    managedBy: 'huaqiu-plugin-market',
  }))
}

function skillEntry(overrides: Partial<SkillEntry>): SkillEntry {
  return {
    name: 'find-skills',
    description: 'Find skills',
    source: 'user-agents',
    directory: '/Users/dev/.agents/skills/find-skills',
    version: null,
    valid: true,
    ...overrides,
  }
}

function plugin(overrides: Partial<InstalledPackage> = {}): InstalledPackage {
  return {
    name: 'dsh-plugin-whale-pet',
    displayName: 'Whale Pet',
    version: '0.2.9',
    enabled: true,
    installed: true,
    official: false,
    removable: true,
    rowCount: 1,
    description: 'A desktop pet',
    sourceKind: 'registry',
    eligibility: { eligible: true, kind: 'registry', reason: 'registry package', reasonCode: 'share.registry' },
    ...overrides,
  }
}

function bundle(overrides: Partial<BundleInfoLike>): BundleInfoLike {
  return {
    name: 'dsh-plugin-whale-pet',
    official: false,
    availability: 'profile',
    installed: true,
    enabled: true,
    removable: true,
    version: '0.2.9',
    source: 'dsh-plugin-whale-pet@^0.2.9',
    rows: [],
    ...overrides,
  }
}

function previewOf(type: 'plugin' | 'skill', name: string, version: string): SharePreview {
  return {
    type,
    name,
    version,
    fileCount: 2,
    byteSize: 64,
    sha512: SHA,
    files: ['huaqiu-market.json', type === 'plugin' ? 'package.json' : `${name}/SKILL.md`],
    excluded: [],
    warnings: [],
    market: { schemaVersion: 1, type, name, version },
  }
}

async function makeService(options: {
  readonly installed?: readonly InstalledArtifact[]
  readonly bundles?: readonly BundleInfoLike[]
  readonly localPlugins?: readonly InstalledPackage[]
  readonly skills?: readonly SkillEntry[]
  readonly previewFactory?: (type: 'plugin' | 'skill', name: string, version: string) => SharePreview
}) {
  const installed = options.installed ?? []
  const bundles = options.bundles ?? []
  const localPlugins = options.localPlugins ?? []
  const skills = options.skills ?? []
  const preview = vi.fn(async (type: 'plugin' | 'skill', name: string, version: string): Promise<PreparedShare> => {
    const result = (options.previewFactory ?? previewOf)(type, name, version)
    return {
      type,
      name,
      version,
      manifest: { name, version },
      compatibility: {},
      sourceDir: `/tmp/${name}`,
      entries: [],
      archive: new Uint8Array([1, 2, 3]),
      preview: result,
    }
  })
  const client = {
    uploadArtifact: vi.fn<MarketplaceClient['uploadArtifact']>(async () => ({
      id: 'up_1',
      fileName: 'package.zip',
      artifact: { url: 'https://www.eda.cn/u.zip', sha512: SHA, size: 64 },
      createdAt: NOW,
    })),
    createArtifactSubmission: vi.fn<MarketplaceClient['createArtifactSubmission']>(async (input) => ({
      id: 'sub_1',
      uploadId: input.uploadId,
      status: 'submitted',
      type: input.type,
      name: input.name,
      version: input.version,
      displayName: input.displayName,
      shortDescription: input.shortDescription,
      longDescription: input.longDescription ?? null,
      categoryId: input.categoryId,
      license: input.license,
      licenseName: input.licenseName ?? null,
      releaseNotes: input.releaseNotes ?? null,
      artifact: { url: 'https://www.eda.cn/u.zip', sha512: SHA, size: 64 },
      submittedAt: NOW,
      updatedAt: NOW,
      publishedAt: null,
      rejectionReason: null,
      reviews: [],
    })),
    resubmitSubmission: vi.fn<MarketplaceClient['resubmitSubmission']>(),
    getMySubmission: vi.fn<MarketplaceClient['getMySubmission']>(),
    listMySubmissions: vi.fn<MarketplaceClient['listMySubmissions']>(async () => ({
      items: [],
      page: 1,
      pageSize: 50,
      total: 0,
      totalPages: 0,
    })),
  }
  const pending = createPendingStore(join(root, 'pending-submissions.json'))
  const service = createShareService({
    installed: { list: async () => installed },
    lifecycle: {
      bundles: async () => bundles,
      list: async () => localPlugins,
      find: async (name: string) => localPlugins.find((item) => item.name === name) ?? null,
    } as unknown as ShareServiceOptions['lifecycle'],
    skills: { list: async () => skills },
    homeRoot,
    packages: { prepare: preview },
    client: client as unknown as MarketplaceClient,
    pending,
  })
  return { service, preview, client, pending }
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'hqpm-candidates-'))
  homeRoot = join(root, 'dsh')
  skillDir = join(root, 'agents', 'skills')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('share candidates', () => {
  it('lists managed artifacts, DSH-visible skills and local plugins with explicit refusals', async () => {
    await writeManagedSkill('managed-skill', '0.5.0')
    const h = await makeService({
      installed: [
        { type: 'plugin', name: '@fixture/plugin', version: '1.0.0', installedAt: NOW, artifactId: 'art_1' },
        { type: 'skill', name: 'managed-skill', version: '0.5.0', installedAt: NOW, artifactId: 'art_skill' },
      ],
      bundles: [
        bundle({ name: '@fixture/plugin', source: 'file:/tmp/market-cache', version: '1.0.0' }),
        bundle({ name: 'dsh-plugin-whale-pet', source: 'dsh-plugin-whale-pet@^0.2.9' }),
        bundle({ name: '@fixture/linked', source: 'link:/dev/linked', version: '0.3.0' }),
      ],
      localPlugins: [
        plugin(),
        plugin({
          name: '@fixture/linked',
          displayName: '@fixture/linked',
          version: '0.3.0',
          sourceKind: 'link',
          eligibility: { eligible: true, kind: 'link', reason: 'ready to be packaged and submitted for review', reasonCode: 'share.distributable' },
        }),
      ],
      skills: [
        skillEntry({ name: 'managed-skill', source: 'user-dsh', directory: join(homeRoot, 'skills', 'managed-skill') }),
        skillEntry({ name: 'find-skills' }),
        skillEntry({
          name: 'project-skill',
          source: 'project-dsh',
          directory: '/work/proj/.dsh/skills/project-skill',
        }),
        skillEntry({
          name: 'bundled-skill',
          source: 'bundled',
          directory: '/opt/dsh/bundled/bundled-skill',
        }),
        skillEntry({ name: 'flat-skill', directory: null }),
        skillEntry({ name: 'broken-skill', source: 'user-dsh', directory: '/Users/dev/.dsh/skills/broken-skill', valid: false }),
      ],
    })

    const result = await h.service.candidates()
    const keys = result.items.map((item) => `${item.type}:${item.name}`)
    expect(keys).toEqual([
      'plugin:@fixture/linked',
      'plugin:dsh-plugin-whale-pet',
      'skill:find-skills',
      'skill:project-skill',
      'plugin:@fixture/plugin',
      'skill:managed-skill',
      'skill:broken-skill',
      'skill:bundled-skill',
      'skill:flat-skill',
    ])

    const byKey = new Map(result.items.map((item) => [`${item.type}:${item.name}`, item]))

    expect(byKey.get('plugin:@fixture/plugin')).toMatchObject({
      managed: true,
      eligible: false,
      sourceKind: 'market',
      reasonCode: 'share.marketInstalled',
      version: '1.0.0',
      displayName: '@fixture/plugin',
    })
    expect(byKey.get('skill:managed-skill')).toMatchObject({
      managed: true,
      eligible: false,
      sourceKind: 'market',
      reasonCode: 'share.marketInstalled',
      version: '0.5.0',
      description: 'Description of managed-skill',
    })
    expect(byKey.get('plugin:dsh-plugin-whale-pet')).toMatchObject({
      managed: false,
      eligible: true,
      sourceKind: 'registry',
      version: '0.2.9',
      displayName: 'Whale Pet',
      description: 'A desktop pet',
    })
    expect(byKey.get('skill:find-skills')).toMatchObject({
      managed: false,
      eligible: true,
      sourceKind: 'local',
      version: null,
      displayName: 'find-skills',
      description: 'Find skills',
    })
    expect(byKey.get('plugin:@fixture/linked')).toMatchObject({
      eligible: true,
      sourceKind: 'link',
      reasonCode: 'share.distributable',
    })
    expect(byKey.get('skill:broken-skill')).toMatchObject({
      eligible: false,
      reasonCode: 'share.invalidFrontmatter',
    })
    expect(byKey.get('skill:bundled-skill')).toMatchObject({
      eligible: false,
      sourceKind: 'bundled',
      reasonCode: 'share.bundled',
    })
    expect(byKey.get('skill:flat-skill')).toMatchObject({
      eligible: false,
      reasonCode: 'share.unknown',
    })
    expect(byKey.get('skill:project-skill')).toMatchObject({
      eligible: true,
      sourceKind: 'project',
      reasonCode: 'share.registry',
    })
  })
})

describe('share preview and submit', () => {
  it('previews a DSH-visible skill from the agents root and defaults its version', async () => {
    await writeSkill(join(skillDir, 'find-skills'), 'find-skills')
    const h = await makeService({
      skills: [skillEntry({ name: 'find-skills', directory: join(skillDir, 'find-skills') })],
    })

    const preview = await h.service.preview('skill', 'find-skills')
    expect(preview).toMatchObject({ type: 'skill', name: 'find-skills', version: '0.1.0' })
    expect(h.preview).toHaveBeenCalledWith('skill', 'find-skills', '0.1.0')

    await h.service.preview('skill', 'find-skills', '2.0.0')
    expect(h.preview).toHaveBeenLastCalledWith('skill', 'find-skills', '2.0.0')
  })

  it('submits a locally visible skill as source kind local', async () => {
    await writeSkill(join(skillDir, 'find-skills'), 'find-skills')
    const h = await makeService({
      skills: [skillEntry({ name: 'find-skills', directory: join(skillDir, 'find-skills') })],
      previewFactory: (type, name, version) => previewOf(type, name, version),
    })

    const result = await h.service.submit({
      type: 'skill',
      name: 'find-skills',
      version: '0.1.0',
      displayName: 'Find Skills',
      shortDescription: 'Find skills for tasks',
      categoryId: 'other',
      license: 'MIT',
    })
    expect(result.uploaded).toBe(true)
    expect(result.submission).toMatchObject({ id: 'sub_1', status: 'submitted', name: 'find-skills' })
    expect(h.client.uploadArtifact).toHaveBeenCalledTimes(1)
    expect(h.client.uploadArtifact).toHaveBeenCalledWith(expect.objectContaining({
      type: 'skill', name: 'find-skills', version: '0.1.0', sha512: SHA,
      manifest: { name: 'find-skills', version: '0.1.0' }, compatibility: {},
    }))
    expect(h.client.createArtifactSubmission).toHaveBeenCalledWith(expect.objectContaining({
      uploadId: 'up_1',
      type: 'skill',
      name: 'find-skills',
      version: '0.1.0',
      source: { kind: 'local' },
      manifest: { name: 'find-skills', version: '0.1.0' },
    }))
  })

  it('refuses ineligible and unknown candidates before packaging', async () => {
    const h = await makeService({
      skills: [skillEntry({
        name: 'bundled-skill',
        source: 'bundled',
        directory: '/opt/dsh/bundled/bundled-skill',
      })],
    })
    await expect(h.service.preview('skill', 'bundled-skill')).rejects.toMatchObject({
      code: 'not_eligible',
      params: { name: 'bundled-skill', type: 'skill', reasonCode: 'share.bundled' },
    })
    await expect(h.service.preview('plugin', '@missing/plugin')).rejects.toMatchObject({
      code: 'not_installed',
    })
    const managed = await makeService({
      installed: [{ type: 'plugin', name: '@fixture/plugin', version: '1.0.0', installedAt: NOW, artifactId: 'art_1' }],
      bundles: [bundle({ name: '@fixture/plugin', source: 'file:/tmp/market-cache', version: '1.0.0' })],
    })
    await expect(managed.service.preview('plugin', '@fixture/plugin')).rejects.toMatchObject({
      code: 'not_eligible',
      params: { name: '@fixture/plugin', type: 'plugin', reasonCode: 'share.marketInstalled' },
    })
    await expect(managed.service.submit({
      type: 'plugin',
      name: '@fixture/plugin',
      version: '1.0.0',
      displayName: 'Fixture Plugin',
      shortDescription: 'Fixture plugin',
      categoryId: 'other',
      license: 'MIT',
    })).rejects.toMatchObject({ code: 'not_eligible' })
    expect(managed.preview).not.toHaveBeenCalled()
    expect(managed.client.uploadArtifact).not.toHaveBeenCalled()
    expect(h.preview).not.toHaveBeenCalled()
  })

  it('packages and submits a locally installed @huaqiu plugin', async () => {
    const h = await makeService({
      bundles: [bundle({ name: '@huaqiu/gerber-exporter', source: 'link:/dev/gerber-exporter', version: '0.9.0' })],
      localPlugins: [plugin({
        name: '@huaqiu/gerber-exporter',
        displayName: 'Gerber Exporter',
        version: '0.9.0',
        sourceKind: 'link',
        eligibility: {
          eligible: true,
          kind: 'link',
          reason: 'ready to be packaged and submitted for review',
          reasonCode: 'share.distributable',
        },
      })],
      previewFactory: (type, name, version) => previewOf(type, name, version),
    })

    const candidates = await h.service.candidates()
    expect(candidates.items.find((item) => item.name === '@huaqiu/gerber-exporter')).toMatchObject({
      eligible: true,
      sourceKind: 'link',
      reasonCode: 'share.distributable',
    })
    await expect(h.service.preview('plugin', '@huaqiu/gerber-exporter')).resolves.toMatchObject({
      name: '@huaqiu/gerber-exporter',
      version: '0.9.0',
    })
    const result = await h.service.submit({
      type: 'plugin',
      name: '@huaqiu/gerber-exporter',
      version: '0.9.0',
      displayName: 'Gerber Exporter',
      shortDescription: 'Exports Gerber files',
      categoryId: 'other',
      license: 'MIT',
    })
    expect(result.uploaded).toBe(true)
    expect(h.client.uploadArtifact).toHaveBeenCalledWith(expect.objectContaining({
      type: 'plugin',
      name: '@huaqiu/gerber-exporter',
      version: '0.9.0',
    }))
  })

  it('still refuses an installation-supplied @huaqiu bundle before packaging', async () => {
    const h = await makeService({
      bundles: [bundle({
        name: '@huaqiu/hardware-engineering',
        availability: 'installation',
        official: true,
        installed: false,
        source: undefined,
      })],
      localPlugins: [plugin({
        name: '@huaqiu/hardware-engineering',
        displayName: '@huaqiu/hardware-engineering',
        sourceKind: 'bundled',
        eligibility: { eligible: false, kind: 'bundled', reason: 'bundled', reasonCode: 'share.bundled' },
      })],
    })
    const candidates = await h.service.candidates()
    expect(candidates.items.find((item) => item.name === '@huaqiu/hardware-engineering')).toMatchObject({
      eligible: false,
      sourceKind: 'bundled',
      reasonCode: 'share.bundled',
    })
    await expect(h.service.preview('plugin', '@huaqiu/hardware-engineering')).rejects.toMatchObject({
      code: 'not_eligible',
      params: { reasonCode: 'share.bundled' },
    })
    expect(h.preview).not.toHaveBeenCalled()
  })
})

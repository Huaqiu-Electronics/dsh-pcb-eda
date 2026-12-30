import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  checkCompatibility,
  createInstallService,
  declaredDshRange,
  InstallError,
  verifyArtifact,
  type MetadataFetcher,
  type PluginManagerPort,
} from '../src/host/install-service'
import { readSkillMarker } from '../src/host/skill'
import { hasVersion, skillsRoot } from '../src/host/store'
import type { ArtifactType, MarketInstallationMetadata } from '../src/shared/contracts'
import { createTestHome, fakeFetch, fakePluginManager, pluginInfoOf, type TestHome } from './support/host'
import { pluginArtifact, rawZip, sha512Hex } from './support/zip'

let home: TestHome

const PLUGIN_URL = 'https://www.eda.cn/artifacts/fixture-1.0.0.zip'

beforeEach(async () => {
  home = await createTestHome()
})

afterEach(async () => {
  await home.cleanup()
})

async function expectStagingEmpty(): Promise<void> {
  const entries = await readdir(home.home.staging).catch(() => [] as string[])
  expect(entries).toEqual([])
}

function metadataFor(
  bytes: Buffer,
  overrides: Partial<MarketInstallationMetadata> & { readonly dsh?: string } = {},
): MarketInstallationMetadata {
  const { dsh, ...rest } = overrides
  return {
    id: 'art_plugin',
    type: 'plugin',
    name: '@fixture/plugin',
    displayName: 'Fixture Plugin',
    version: '1.0.0',
    description: 'fixture',
    artifact: { url: PLUGIN_URL, sha512: sha512Hex(bytes), size: bytes.length },
    compatibility: dsh === undefined ? {} : { dsh },
    manifest: { name: '@fixture/plugin', version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } } },
    market: { schemaVersion: 1 },
    publishedAt: '2026-01-01T00:00:00.000Z',
    ...rest,
  }
}

function skillBytes(name: string, version: string): Buffer {
  return rawZip([
    {
      name: 'huaqiu-market.json',
      data: JSON.stringify({ schemaVersion: 1, type: 'skill', name, version }),
    },
    {
      name: `${name}/SKILL.md`,
      data: `---\nname: ${name}\ndescription: Demo skill ${version}\n---\n\n# ${name} ${version}\n`,
    },
    { name: `${name}/README.md`, data: `# ${name} ${version}\n` },
  ])
}

function skillMetadata(
  name: string,
  version: string,
  bytes: Buffer,
  overrides: Partial<MarketInstallationMetadata> = {},
): MarketInstallationMetadata {
  return {
    id: 'art_skill',
    type: 'skill',
    name,
    displayName: 'Demo Skill',
    version,
    description: null,
    artifact: { url: `https://www.eda.cn/artifacts/${name}-${version}.zip`, sha512: sha512Hex(bytes), size: bytes.length },
    compatibility: {},
    manifest: { name, version },
    market: { schemaVersion: 1, type: 'skill', name, version },
    publishedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function installerFor(
  metadata: MarketInstallationMetadata | MetadataFetcher,
  manager: PluginManagerPort,
  fetchImpl: typeof fetch,
  options: { dshVersion?: string | null; platform?: string } = {},
) {
  const fetchMetadata: MetadataFetcher = typeof metadata === 'function' ? metadata : async () => metadata
  return createInstallService(
    {
      home: home.home,
      homeRoot: home.root,
      limits: {
        archive: { maxEntries: 50, maxExpandedBytes: 1024 * 1024, maxCompressionRatio: 200 },
        download: { maxBytes: 1024 * 1024, timeoutMs: 2_000, maxRedirects: 2 },
      },
      pluginManager: manager,
      installed: home.installed,
      dshVersion: options.dshVersion === undefined ? '0.2.2-rc.1' : options.dshVersion,
      managerVersion: '0.7.32',
      platform: options.platform ?? 'darwin',
      fetchImpl,
    },
    fetchMetadata,
  )
}

describe('checkCompatibility', () => {
  it('accepts a satisfied DSH range and refuses an unsatisfied one', () => {
    expect(() => checkCompatibility({ compatibility: { dsh: '^0.2.2-rc.1' } }, {
      dshVersion: '0.2.2-rc.1', managerVersion: '0.7.32',
    })).not.toThrow()
    expect(() => checkCompatibility({ compatibility: { dsh: '^0.3.0' } }, {
      dshVersion: '0.2.2-rc.1', managerVersion: '0.7.32',
    })).toThrow(InstallError)
  })

  it('refuses when the runtime version is unknown but a range is declared', () => {
    expect(() => checkCompatibility({ compatibility: { dsh: '^0.2.0' } }, {
      dshVersion: null, managerVersion: '0.7.32',
    })).toThrow(/could not be determined/)
  })

  it('refuses a manager older than the declared minimum', () => {
    expect(() => checkCompatibility({ compatibility: { minManagerVersion: '0.9.0' } }, {
      dshVersion: '0.2.2-rc.1', managerVersion: '0.7.32',
    })).toThrow(/Plugin Manager version/)
  })
})

describe('declaredDshRange', () => {
  it('reads engines.dsh only when it is a string', () => {
    expect(declaredDshRange({ engines: { dsh: '^0.2.0' } })).toBe('^0.2.0')
    expect(declaredDshRange({ engines: { dsh: 3 } })).toBeUndefined()
    expect(declaredDshRange({})).toBeUndefined()
  })
})

describe('verifyArtifact', () => {
  it('accepts matching bytes and refuses a digest or size mismatch', () => {
    const bytes = Buffer.from('artifact bytes')
    const metadata = { artifact: { sha512: sha512Hex(bytes), size: bytes.length } }
    expect(() => verifyArtifact(bytes, metadata)).not.toThrow()
    expect(() => verifyArtifact(bytes, { artifact: { ...metadata.artifact, sha512: 'a'.repeat(128) } }))
      .toThrowError(/does not match/)
    expect(() => verifyArtifact(bytes, { artifact: { ...metadata.artifact, size: bytes.length + 1 } }))
      .toThrowError(/bytes but the marketplace recorded/)
  })
})

async function previousPlugin(dir: string, version = '1.0.0'): Promise<string> {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({
    name: '@fixture/plugin', version, dsh: { bundle: { patch: './cordis.patch.yml' } },
  }))
  await writeFile(join(dir, 'cordis.patch.yml'), '- insert: []\n')
  return dir
}

describe('install plugin', () => {
  it('downloads, verifies, extracts and registers one version through the plugin manager', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    const manager = fakePluginManager()
    const installer = installerFor(metadataFor(bytes), manager, fakeFetch({ [PLUGIN_URL]: { body: bytes } }))
    const result = await installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.0' })

    expect(result).toMatchObject({
      type: 'plugin',
      id: 'art_plugin',
      name: '@fixture/plugin',
      version: '1.0.0',
      enabled: true,
      application: 'applied',
      restartRequired: false,
    })
    expect(await hasVersion(home.home, '@fixture/plugin', '1.0.0')).toBe(true)
    expect(manager.calls).toHaveLength(1)
    expect(manager.calls[0]).toMatch(/^install:file:.*fixture__plugin[\\/]1\.0\.0$/)
    expect(await home.installed.find('plugin', '@fixture/plugin')).toMatchObject({
      type: 'plugin',
      name: '@fixture/plugin',
      version: '1.0.0',
      artifactId: 'art_plugin',
    })
    await expectStagingEmpty()
  })

  it('refuses a digest mismatch before extracting anything', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    const metadata = metadataFor(bytes)
    const tampered: MarketInstallationMetadata = {
      ...metadata,
      artifact: { ...metadata.artifact, sha512: 'a'.repeat(128) },
    }
    const manager = fakePluginManager()
    const installer = installerFor(tampered, manager, fakeFetch({ [PLUGIN_URL]: { body: bytes } }))
    await expect(installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.0' }))
      .rejects.toMatchObject({ stage: 'verify' })
    expect(manager.calls).toEqual([])
    await expectStagingEmpty()
    expect(await home.installed.find('plugin', '@fixture/plugin')).toBeNull()
  })

  it('refuses a size mismatch', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    const metadata = metadataFor(bytes)
    const wrongSize: MarketInstallationMetadata = {
      ...metadata,
      artifact: { ...metadata.artifact, size: bytes.length + 1 },
    }
    const installer = installerFor(wrongSize, fakePluginManager(), fakeFetch({ [PLUGIN_URL]: { body: bytes } }))
    await expect(installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.0' }))
      .rejects.toMatchObject({ stage: 'verify' })
  })

  it('refuses an incompatible runtime before downloading', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    const fetchImpl = fakeFetch({ [PLUGIN_URL]: { body: bytes } })
    const installer = installerFor(metadataFor(bytes, { dsh: '^0.3.0' }), fakePluginManager(), fetchImpl)
    await expect(installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.0' }))
      .rejects.toMatchObject({ stage: 'compatibility' })
    expect(fetchImpl.asked).toEqual([])
  })

  it('refuses metadata whose type or version disagrees with the request', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    const installerVersion = installerFor(
      metadataFor(bytes, { version: '2.0.0' }),
      fakePluginManager(),
      fakeFetch({}),
    )
    await expect(installerVersion.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.0' }))
      .rejects.toMatchObject({ stage: 'metadata' })

    const installerType = installerFor(
      metadataFor(bytes, { type: 'skill' as ArtifactType }),
      fakePluginManager(),
      fakeFetch({}),
    )
    await expect(installerType.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.0' }))
      .rejects.toMatchObject({ stage: 'metadata' })
  })

  it('refuses an artifact whose manifest names another package', async () => {
    const bytes = pluginArtifact({ name: '@fixture/other', version: '1.0.0' })
    const manager = fakePluginManager()
    const installer = installerFor(metadataFor(bytes), manager, fakeFetch({ [PLUGIN_URL]: { body: bytes } }))
    await expect(installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.0' }))
      .rejects.toMatchObject({ stage: 'manifest' })
    expect(manager.calls).toEqual([])
    await expectStagingEmpty()
  })

  it('refuses an artifact whose manifest declares a different version', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.1' })
    const installer = installerFor(metadataFor(bytes), fakePluginManager(), fakeFetch({ [PLUGIN_URL]: { body: bytes } }))
    await expect(installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.0' }))
      .rejects.toMatchObject({ stage: 'manifest' })
  })

  it('refuses a traversal archive even when its digest matches', async () => {
    const bytes = rawZip([
      { name: 'package/package.json', data: '{"name":"@fixture/plugin","version":"1.0.0","dsh":{"bundle":{"patch":"./cordis.patch.yml"}}}' },
      { name: 'package/cordis.patch.yml', data: '- insert: []' },
      { name: '../escape.txt', data: 'x' },
    ])
    const manager = fakePluginManager()
    const installer = installerFor(metadataFor(bytes), manager, fakeFetch({ [PLUGIN_URL]: { body: bytes } }))
    await expect(installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.0' }))
      .rejects.toMatchObject({ stage: 'inspect' })
    expect(manager.calls).toEqual([])
  })

  it('rolls the artifact back when DSH refuses to register it', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    const manager = fakePluginManager()
    manager.failInstall('pnpm refused the link')
    const installer = installerFor(metadataFor(bytes), manager, fakeFetch({ [PLUGIN_URL]: { body: bytes } }))
    await expect(installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.0' }))
      .rejects.toMatchObject({ stage: 'register' })
    expect(await hasVersion(home.home, '@fixture/plugin', '1.0.0')).toBe(false)
    await expectStagingEmpty()
    expect(await home.installed.find('plugin', '@fixture/plugin')).toBeNull()
  })

  it('refuses an artifact that declares another platform before downloading', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0', platforms: ['win32'] })
    const fetchImpl = fakeFetch({ [PLUGIN_URL]: { body: bytes } })
    const metadata = metadataFor(bytes, {
      manifest: {
        name: '@fixture/plugin',
        version: '1.0.0',
        dsh: { bundle: { patch: './cordis.patch.yml', platforms: ['win32'] } },
      },
    })
    const installer = installerFor(metadata, fakePluginManager(), fetchImpl, { platform: 'linux' })
    await expect(installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.0' }))
      .rejects.toMatchObject({ stage: 'compatibility' })
    expect(fetchImpl.asked).toEqual([])
  })

  it('cleans up the staging directory when the download is truncated', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    const truncated = bytes.subarray(0, bytes.length - 10)
    const installer = installerFor(metadataFor(bytes), fakePluginManager(), fakeFetch({ [PLUGIN_URL]: { body: truncated } }))
    await expect(installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.0' }))
      .rejects.toMatchObject({ stage: 'verify' })
    await expectStagingEmpty()
  })

  it('replaces an installed plugin when DSH refuses the dependency as already installed (HMR)', async () => {
    const source = `file:${await previousPlugin(join(home.root, 'manual-old'))}`
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.1' })
    const manager = fakePluginManager([{
      name: '@fixture/plugin',
      official: false,
      availability: 'profile',
      installed: true,
      enabled: false,
      removable: true,
      version: '1.0.0',
      source,
      rows: [],
    }])
    manager.setHmrMode(true)
    const metadata = metadataFor(bytes, { version: '1.0.1' })
    const installer = installerFor(metadata, manager, fakeFetch({ [PLUGIN_URL]: { body: bytes } }))
    const result = await installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.1' })

    expect(result).toMatchObject({
      type: 'plugin',
      name: '@fixture/plugin',
      version: '1.0.1',
      enabled: false,
      application: 'applied',
    })
    expect(manager.calls).toEqual([
      expect.stringMatching(/^install:file:.*fixture__plugin[\\/]1\.0\.1$/),
      'remove:@fixture/plugin',
      expect.stringMatching(/^install:file:.*fixture__plugin[\\/]1\.0\.1$/),
    ])
    expect(manager.installed.get('@fixture/plugin')).toMatchObject({ version: '1.0.1', enabled: false })
    await expectStagingEmpty()
  })

  it('restores the previous version when the replacement is refused after removal', async () => {
    const previousDir = join(home.home.packages, 'fixture__plugin', '1.0.0')
    await previousPlugin(previousDir)
    await home.installed.upsert({
      type: 'plugin',
      name: '@fixture/plugin',
      version: '1.0.0',
      installedAt: '2026-01-01T00:00:00.000Z',
      artifactId: 'art_plugin',
    })
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.1' })
    const manager = fakePluginManager([{
      name: '@fixture/plugin',
      official: false,
      availability: 'profile',
      installed: true,
      enabled: true,
      removable: true,
      version: '1.0.0',
      source: `file:${previousDir}`,
      rows: [],
    }])
    manager.setHmrMode(true)
    manager.failInstallFor(/fixture__plugin[\\/]1\.0\.1$/, {
      changed: false,
      application: 'failed',
      error: { code: 'operation-error', diagnostic: 'pnpm refused the replacement' },
    })
    const metadata = metadataFor(bytes, { version: '1.0.1' })
    const installer = installerFor(metadata, manager, fakeFetch({ [PLUGIN_URL]: { body: bytes } }))

    await expect(installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.1' }))
      .rejects.toMatchObject({
        stage: 'register',
        message: 'DSH refused to register @fixture/plugin@1.0.1',
        detail: expect.stringContaining('restored 1.0.0'),
      })
    expect(manager.calls.at(-4)).toMatch(/fixture__plugin[\\/]1\.0\.1$/)
    expect(manager.calls.at(-3)).toBe('remove:@fixture/plugin')
    expect(manager.calls.at(-2)).toMatch(/fixture__plugin[\\/]1\.0\.1$/)
    expect(manager.calls.at(-1)).toMatch(/fixture__plugin[\\/]1\.0\.0$/)
    expect(manager.installed.get('@fixture/plugin')).toMatchObject({ version: '1.0.0', enabled: true })
    expect(await hasVersion(home.home, '@fixture/plugin', '1.0.1')).toBe(false)
    expect(await home.installed.find('plugin', '@fixture/plugin')).toMatchObject({ version: '1.0.0' })
    await expectStagingEmpty()
  })

  it('preserves the disabled state for a non-HMR update without removing the old dependency', async () => {
    const source = `file:${await previousPlugin(join(home.root, 'manual-old'))}`
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.1' })
    const manager = fakePluginManager([{
      name: '@fixture/plugin', official: false, availability: 'profile',
      installed: true, enabled: false, removable: true, version: '1.0.0', source, rows: [],
    }])
    const installer = installerFor(metadataFor(bytes, { version: '1.0.1' }), manager, fakeFetch({ [PLUGIN_URL]: { body: bytes } }))
    expect(await installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.1' }))
      .toMatchObject({ version: '1.0.1', enabled: false })
    expect(manager.calls).toHaveLength(1)
    expect(manager.installed.get('@fixture/plugin')).toMatchObject({ version: '1.0.1', enabled: false })
  })

  it('does not remove an old plugin whose local source no longer matches its installed version', async () => {
    const source = `file:${await previousPlugin(join(home.root, 'manual-old'), '0.9.0')}`
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.1' })
    const manager = fakePluginManager([{
      name: '@fixture/plugin', official: false, availability: 'profile',
      installed: true, enabled: true, removable: true, version: '1.0.0', source, rows: [],
    }])
    manager.setHmrMode(true)
    const installer = installerFor(metadataFor(bytes, { version: '1.0.1' }), manager, fakeFetch({ [PLUGIN_URL]: { body: bytes } }))
    await expect(installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.1' }))
      .rejects.toMatchObject({ recovery: 'preserved' })
    expect(manager.calls).toEqual([])
    expect(manager.installed.get('@fixture/plugin')).toMatchObject({ version: '1.0.0', enabled: true })
  })

  it('does not touch a manually installed registry plugin when no recoverable local source exists', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.1' })
    const manager = fakePluginManager([{
      name: '@fixture/plugin', official: false, availability: 'profile',
      installed: true, enabled: true, removable: true, version: '1.0.0',
      source: '@fixture/plugin@^1.0.0', rows: [],
    }])
    manager.setHmrMode(true)
    const installer = installerFor(metadataFor(bytes, { version: '1.0.1' }), manager, fakeFetch({ [PLUGIN_URL]: { body: bytes } }))
    await expect(installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.1' }))
      .rejects.toMatchObject({ stage: 'register', recovery: 'preserved', detail: expect.stringContaining('cannot verify') })
    expect(manager.calls).toEqual([])
    expect(manager.installed.get('@fixture/plugin')).toMatchObject({ version: '1.0.0', enabled: true, source: '@fixture/plugin@^1.0.0' })
    expect(await hasVersion(home.home, '@fixture/plugin', '1.0.1')).toBe(false)
    expect(await home.installed.find('plugin', '@fixture/plugin')).toBeNull()
  })

  it('restores a manually installed local plugin after the replacement throws, preserving the disabled state', async () => {
    const source = `file:${await previousPlugin(join(home.root, 'manual-old'))}`
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.1' })
    const manager = fakePluginManager([{
      name: '@fixture/plugin', official: false, availability: 'profile',
      installed: true, enabled: false, removable: true, version: '1.0.0', source, rows: [],
    }])
    manager.setHmrMode(true)
    const install = manager.installBundle.bind(manager)
    manager.installBundle = async (spec, options) => {
      if (!manager.installed.has('@fixture/plugin') && /1\.0\.1$/.test(spec)) {
        throw new Error('replacement installation threw')
      }
      return install(spec, options)
    }
    const installer = installerFor(metadataFor(bytes, { version: '1.0.1' }), manager, fakeFetch({ [PLUGIN_URL]: { body: bytes } }))
    await expect(installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.1' }))
      .rejects.toMatchObject({ stage: 'register', recovery: 'restored', detail: expect.stringContaining('replacement installation threw; restored 1.0.0') })
    expect(manager.calls).toContain('remove:@fixture/plugin')
    expect(manager.calls.at(-1)).toBe(`install:${source}`)
    expect(manager.installed.get('@fixture/plugin')).toMatchObject({ source, version: '1.0.0', enabled: false })
    expect(await home.installed.find('plugin', '@fixture/plugin')).toBeNull()
    expect(await hasVersion(home.home, '@fixture/plugin', '1.0.1')).toBe(false)
  })

  it('restores the old selection when removal refuses after disabling the plugin', async () => {
    const source = `file:${await previousPlugin(join(home.root, 'manual-old'))}`
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.1' })
    const manager = fakePluginManager([{
      name: '@fixture/plugin', official: false, availability: 'profile',
      installed: true, enabled: true, removable: true, version: '1.0.0', source, rows: [],
    }])
    manager.setHmrMode(true)
    manager.removeBundle = async (name) => {
      await manager.setBundleEnabled(name, false)
      return { changed: true, application: 'failed', error: { code: 'bundle-in-use' } }
    }
    const installer = installerFor(metadataFor(bytes, { version: '1.0.1' }), manager, fakeFetch({ [PLUGIN_URL]: { body: bytes } }))
    await expect(installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.1' }))
      .rejects.toMatchObject({ stage: 'register', recovery: 'restored', detail: expect.stringContaining('bundle-in-use') })
    expect(manager.installed.get('@fixture/plugin')).toMatchObject({ source, version: '1.0.0', enabled: true })
    expect(manager.calls.at(-1)).toBe('enable:@fixture/plugin:true')
  })

  it('removes a partially installed replacement before restoring the original source', async () => {
    const source = `file:${await previousPlugin(join(home.root, 'manual-old'))}`
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.1' })
    const manager = fakePluginManager([{
      name: '@fixture/plugin', official: false, availability: 'profile',
      installed: true, enabled: true, removable: true, version: '1.0.0', source, rows: [],
    }])
    manager.setHmrMode(true)
    const install = manager.installBundle.bind(manager)
    manager.installBundle = async (spec, options) => {
      const result = await install(spec, options)
      if (result.application === 'applied' && /1\.0\.1$/.test(spec)) {
        return { changed: true, application: 'failed', error: { code: 'operation-error', diagnostic: 'activation failed' } }
      }
      return result
    }
    const installer = installerFor(metadataFor(bytes, { version: '1.0.1' }), manager, fakeFetch({ [PLUGIN_URL]: { body: bytes } }))
    await expect(installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.1' }))
      .rejects.toMatchObject({ recovery: 'restored' })
    expect(manager.calls.filter(call => call === 'remove:@fixture/plugin')).toHaveLength(2)
    expect(manager.installed.get('@fixture/plugin')).toMatchObject({ source, version: '1.0.0', enabled: true })
    expect(await hasVersion(home.home, '@fixture/plugin', '1.0.1')).toBe(false)
  })

  it('preserves the replacement artifact if the failed activation leaves it installed and rollback fails', async () => {
    const source = `file:${await previousPlugin(join(home.root, 'manual-old'))}`
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.1' })
    const manager = fakePluginManager([{
      name: '@fixture/plugin', official: false, availability: 'profile',
      installed: true, enabled: true, removable: true, version: '1.0.0', source, rows: [],
    }])
    manager.setHmrMode(true)
    const remove = manager.removeBundle.bind(manager)
    manager.removeBundle = async (name) => manager.installed.get(name)?.version === '1.0.1'
      ? { changed: false, application: 'failed', error: { code: 'bundle-in-use' } }
      : remove(name)
    const install = manager.installBundle.bind(manager)
    manager.installBundle = async (spec, options) => {
      const result = await install(spec, options)
      if (result.application === 'applied' && /1\.0\.1$/.test(spec)) throw new Error('activation threw')
      return result
    }
    const installer = installerFor(metadataFor(bytes, { version: '1.0.1' }), manager, fakeFetch({ [PLUGIN_URL]: { body: bytes } }))
    await expect(installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.1' }))
      .rejects.toMatchObject({ recovery: 'failed', detail: expect.stringContaining('restoring 1.0.0 failed') })
    expect(manager.installed.get('@fixture/plugin')).toMatchObject({ version: '1.0.1' })
    expect(await hasVersion(home.home, '@fixture/plugin', '1.0.1')).toBe(true)
    expect(await readFile(join(source.slice(5), 'package.json'), 'utf8')).toContain('1.0.0')
  })

  it('does not remove an installed plugin the profile marks as not replaceable', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.1' })
    const manager = fakePluginManager([{
      name: '@fixture/plugin',
      official: false,
      availability: 'profile',
      installed: true,
      enabled: true,
      removable: false,
      readOnlyReason: 'management-required',
      version: '1.0.0',
      rows: [],
    }])
    manager.setHmrMode(true)
    const metadata = metadataFor(bytes, { version: '1.0.1' })
    const installer = installerFor(metadata, manager, fakeFetch({ [PLUGIN_URL]: { body: bytes } }))

    await expect(installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.1' }))
      .rejects.toMatchObject({ stage: 'register', detail: expect.stringContaining('already-installed') })
    expect(manager.calls.some((call) => call.startsWith('remove:'))).toBe(false)
    await expectStagingEmpty()
  })

  it('removes a previously installed plugin through the plugin manager', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    const manager = fakePluginManager()
    const installer = installerFor(metadataFor(bytes), manager, fakeFetch({ [PLUGIN_URL]: { body: bytes } }))
    await installer.install({ type: 'plugin', artifactId: 'art_plugin', version: '1.0.0' })

    const removed = await installer.remove('plugin', '@fixture/plugin')
    expect(removed).toMatchObject({ type: 'plugin', name: '@fixture/plugin', removed: true })
    expect(manager.calls.some((call) => call === 'remove:@fixture/plugin')).toBe(true)
    expect(manager.installed.has('@fixture/plugin')).toBe(false)
    expect(await home.installed.find('plugin', '@fixture/plugin')).toBeNull()
    expect(await hasVersion(home.home, '@fixture/plugin', '1.0.0')).toBe(false)

    await expect(installer.remove('plugin', '@fixture/plugin')).rejects.toMatchObject({ stage: 'remove' })
  })

  it('refuses to remove a bundle-contained plugin entry as a standalone package', async () => {
    const manager = fakePluginManager([], [
      pluginInfoOf('include:hw-a', '@huaqiu/hw-a'),
    ])
    const installer = installerFor(metadataFor(pluginArtifact({ name: '@huaqiu/hw-a', version: '1.0.0' })), manager, fakeFetch({}))
    await expect(installer.remove('plugin', 'include:hw-a')).rejects.toMatchObject({ stage: 'remove' })
    expect(manager.calls.some((call) => call.startsWith('remove:'))).toBe(false)
  })
})

describe('install skill', () => {
  const SKILL = 'demo-skill'

  it('extracts the skill under the user skills root with an ownership marker and records it', async () => {
    const bytes = skillBytes(SKILL, '0.1.0')
    const metadata = skillMetadata(SKILL, '0.1.0', bytes)
    const manager = fakePluginManager()
    const installer = installerFor(metadata, manager, fakeFetch({ [metadata.artifact.url]: { body: bytes } }))
    const result = await installer.install({ type: 'skill', artifactId: 'art_skill', version: '0.1.0' })

    expect(result).toMatchObject({
      type: 'skill',
      id: 'art_skill',
      name: SKILL,
      version: '0.1.0',
      enabled: true,
      application: 'applied',
      restartRequired: false,
    })
    expect(manager.calls).toEqual([])
    const target = join(skillsRoot(home.root), SKILL)
    expect(await readFile(join(target, 'SKILL.md'), 'utf8')).toMatch(/# demo-skill 0\.1\.0/)
    expect(await readSkillMarker(target)).toMatchObject({
      schemaVersion: 1,
      name: SKILL,
      version: '0.1.0',
      managedBy: 'huaqiu-plugin-market',
    })
    expect(await home.installed.find('skill', SKILL)).toMatchObject({
      type: 'skill',
      name: SKILL,
      version: '0.1.0',
      artifactId: 'art_skill',
    })
    expect(await readdir(skillsRoot(home.root))).toEqual([SKILL])
  })

  it('updates an existing managed skill atomically and keeps no staging leftovers', async () => {
    const first = skillBytes(SKILL, '0.1.0')
    const second = skillBytes(SKILL, '0.2.0')
    const table = {
      'https://www.eda.cn/artifacts/demo-skill-0.1.0.zip': { body: first },
      'https://www.eda.cn/artifacts/demo-skill-0.2.0.zip': { body: second },
    }
    const installer = installerFor(
      async (_id, version) => skillMetadata(SKILL, version, version === '0.1.0' ? first : second),
      fakePluginManager(),
      fakeFetch(table),
    )
    await installer.install({ type: 'skill', artifactId: 'art_skill', version: '0.1.0' })
    const result = await installer.install({ type: 'skill', artifactId: 'art_skill', version: '0.2.0' })

    expect(result).toMatchObject({ version: '0.2.0' })
    const target = join(skillsRoot(home.root), SKILL)
    expect(await readFile(join(target, 'SKILL.md'), 'utf8')).toMatch(/# demo-skill 0\.2\.0/)
    expect(await readSkillMarker(target)).toMatchObject({ name: SKILL, version: '0.2.0' })
    expect(await home.installed.find('skill', SKILL)).toMatchObject({ version: '0.2.0' })
    expect(await readdir(skillsRoot(home.root))).toEqual([SKILL])
  })

  it('refuses to replace a same-named directory it does not own', async () => {
    const target = join(skillsRoot(home.root), SKILL)
    await mkdir(target, { recursive: true })
    await writeFile(join(target, 'SKILL.md'), 'user owned\n')

    const bytes = skillBytes(SKILL, '0.1.0')
    const metadata = skillMetadata(SKILL, '0.1.0', bytes)
    const installer = installerFor(metadata, fakePluginManager(), fakeFetch({ [metadata.artifact.url]: { body: bytes } }))
    await expect(installer.install({ type: 'skill', artifactId: 'art_skill', version: '0.1.0' }))
      .rejects.toMatchObject({ stage: 'register' })
    expect(await readFile(join(target, 'SKILL.md'), 'utf8')).toBe('user owned\n')
    expect(await home.installed.find('skill', SKILL)).toBeNull()
  })

  it('refuses an archive whose skill identity disagrees with the metadata', async () => {
    const bytes = skillBytes('other-skill', '0.1.0')
    const metadata = skillMetadata(SKILL, '0.1.0', bytes)
    const installer = installerFor(metadata, fakePluginManager(), fakeFetch({ [metadata.artifact.url]: { body: bytes } }))
    await expect(installer.install({ type: 'skill', artifactId: 'art_skill', version: '0.1.0' }))
      .rejects.toMatchObject({ stage: 'manifest' })
  })

  it('removes a managed skill and refuses to remove an unowned directory', async () => {
    const bytes = skillBytes(SKILL, '0.1.0')
    const metadata = skillMetadata(SKILL, '0.1.0', bytes)
    const installer = installerFor(metadata, fakePluginManager(), fakeFetch({ [metadata.artifact.url]: { body: bytes } }))
    await installer.install({ type: 'skill', artifactId: 'art_skill', version: '0.1.0' })

    const removed = await installer.remove('skill', SKILL)
    expect(removed).toMatchObject({ type: 'skill', name: SKILL, removed: true })
    expect(await readdir(skillsRoot(home.root))).toEqual([])
    expect(await home.installed.find('skill', SKILL)).toBeNull()

    // A same-named directory without the marketplace marker is never deleted.
    const unowned = join(skillsRoot(home.root), SKILL)
    await mkdir(unowned, { recursive: true })
    await writeFile(join(unowned, 'SKILL.md'), 'keep me\n')
    await home.installed.upsert({
      type: 'skill',
      name: SKILL,
      version: '0.1.0',
      installedAt: new Date().toISOString(),
    })
    await expect(installer.remove('skill', SKILL)).rejects.toMatchObject({ stage: 'remove' })
    expect(await readFile(join(unowned, 'SKILL.md'), 'utf8')).toBe('keep me\n')
    await rm(unowned, { recursive: true, force: true })
  })
})

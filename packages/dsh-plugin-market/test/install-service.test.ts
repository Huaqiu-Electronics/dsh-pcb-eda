import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  checkCompatibility,
  createInstallService,
  declaredDshRange,
  InstallError,
  type PluginManagerPort,
} from '../src/host/install-service'
import type { MarketInstallationMetadata } from '../src/shared/contracts'
import { hasVersion } from '../src/host/store'
import { createTestHome, fakeFetch, fakePluginManager, type TestHome } from './support/host'
import { pluginArtifact, sha512Hex } from './support/zip'

const ARTIFACT_URL = 'https://www.eda.cn/artifacts/fixture-1.0.0.zip'

let home: TestHome

beforeEach(async () => {
  home = await createTestHome()
})

afterEach(async () => {
  await home.cleanup()
})

function metadataFor(
  bytes: Buffer,
  overrides: Partial<MarketInstallationMetadata> & { readonly dsh?: string } = {},
): MarketInstallationMetadata {
  const { dsh, ...rest } = overrides
  return {
    name: '@fixture/plugin',
    displayName: 'Fixture Plugin',
    version: '1.0.0',
    description: 'fixture',
    artifact: { url: ARTIFACT_URL, sha512: sha512Hex(bytes), size: bytes.length },
    compatibility: dsh === undefined ? {} : { dsh },
    manifest: { name: '@fixture/plugin', version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } } },
    publishedAt: '2026-01-01T00:00:00.000Z',
    ...rest,
  }
}

function installerFor(
  metadata: MarketInstallationMetadata,
  manager: PluginManagerPort,
  fetchImpl: typeof fetch,
  options: { dshVersion?: string | null; platform?: string } = {},
) {
  return createInstallService(
    {
      home: home.home,
      limits: {
        archive: { maxEntries: 50, maxExpandedBytes: 1024 * 1024, maxCompressionRatio: 200 },
        download: { allowedHosts: ['www.eda.cn'], maxBytes: 1024 * 1024, timeoutMs: 2_000, maxRedirects: 2 },
      },
      pluginManager: manager,
      dshVersion: options.dshVersion === undefined ? '0.2.2-rc.1' : options.dshVersion,
      managerVersion: '0.7.32',
      platform: options.platform ?? 'darwin',
      fetchImpl,
    },
    async () => metadata,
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

describe('install', () => {
  it('downloads, verifies, extracts and registers one version', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    const manager = fakePluginManager()
    const result = await installerFor(metadataFor(bytes), manager, fakeFetch({ [ARTIFACT_URL]: { body: bytes } }))
      .install({ name: '@fixture/plugin', version: '1.0.0' })

    expect(result).toMatchObject({ name: '@fixture/plugin', version: '1.0.0', enabled: true })
    expect(await hasVersion(home.home, '@fixture/plugin', '1.0.0')).toBe(true)
    expect(manager.calls[0]).toMatch(/^install:file:.*fixture__plugin\/1\.0\.0$/)
    expect(await readdir(home.home.staging)).toEqual([])
  })

  it('refuses a digest mismatch before extracting anything', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    const metadata = metadataFor(bytes)
    const tampered = { ...metadata, artifact: { ...metadata.artifact, sha512: 'a'.repeat(128) } }
    const manager = fakePluginManager()
    const installer = createInstallService(
      {
        home: home.home,
        limits: {
          archive: { maxEntries: 50, maxExpandedBytes: 1024 * 1024, maxCompressionRatio: 200 },
          download: { allowedHosts: ['www.eda.cn'], maxBytes: 1024 * 1024, timeoutMs: 2_000 },
        },
        pluginManager: manager,
        dshVersion: '0.2.2-rc.1',
        managerVersion: '0.7.32',
        platform: 'darwin',
        fetchImpl: fakeFetch({ [ARTIFACT_URL]: { body: bytes } }),
      },
      async () => tampered,
    )
    await expect(installer.install({ name: '@fixture/plugin', version: '1.0.0' })).rejects.toMatchObject({ stage: 'verify' })
    expect(manager.calls).toEqual([])
    expect(await readdir(home.home.staging)).toEqual([])
  })

  it('refuses a size mismatch', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    const metadata = metadataFor(bytes)
    const wrongSize = { ...metadata, artifact: { ...metadata.artifact, size: bytes.length + 1 } }
    const installer = createInstallService(
      {
        home: home.home,
        limits: {
          archive: { maxEntries: 50, maxExpandedBytes: 1024 * 1024, maxCompressionRatio: 200 },
          download: { allowedHosts: ['www.eda.cn'], maxBytes: 1024 * 1024, timeoutMs: 2_000 },
        },
        pluginManager: fakePluginManager(),
        dshVersion: '0.2.2-rc.1',
        managerVersion: '0.7.32',
        platform: 'darwin',
        fetchImpl: fakeFetch({ [ARTIFACT_URL]: { body: bytes } }),
      },
      async () => wrongSize,
    )
    await expect(installer.install({ name: '@fixture/plugin', version: '1.0.0' })).rejects.toMatchObject({ stage: 'verify' })
  })

  it('refuses an incompatible runtime before downloading', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    const fetchImpl = fakeFetch({ [ARTIFACT_URL]: { body: bytes } })
    const installer = installerFor(metadataFor(bytes, { dsh: '^0.3.0' }), fakePluginManager(), fetchImpl)
    await expect(installer.install({ name: '@fixture/plugin', version: '1.0.0' })).rejects.toMatchObject({ stage: 'compatibility' })
    expect(fetchImpl.asked).toEqual([])
  })

  it('refuses an artifact whose manifest names another package', async () => {
    const bytes = pluginArtifact({ name: '@fixture/other', version: '1.0.0' })
    const manager = fakePluginManager()
    const installer = installerFor(metadataFor(bytes), manager, fakeFetch({ [ARTIFACT_URL]: { body: bytes } }))
    await expect(installer.install({ name: '@fixture/plugin', version: '1.0.0' })).rejects.toMatchObject({ stage: 'manifest' })
    expect(manager.calls).toEqual([])
    expect(await readdir(home.home.staging)).toEqual([])
  })

  it('refuses an artifact whose manifest declares a different version', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.1' })
    const installer = installerFor(metadataFor(bytes), fakePluginManager(), fakeFetch({ [ARTIFACT_URL]: { body: bytes } }))
    await expect(installer.install({ name: '@fixture/plugin', version: '1.0.0' })).rejects.toMatchObject({ stage: 'manifest' })
  })

  it('refuses a traversal archive even when its digest matches', async () => {
    const bytes = Buffer.from(
      // A valid artifact plus an escaping entry: the digest is honest, the archive is not.
      (await import('./support/zip')).rawZip([
        { name: 'package/package.json', data: '{"name":"@fixture/plugin","version":"1.0.0","dsh":{"bundle":{"patch":"./cordis.patch.yml"}}}' },
        { name: 'package/cordis.patch.yml', data: '- insert: []' },
        { name: '../escape.txt', data: 'x' },
      ]),
    )
    const manager = fakePluginManager()
    const installer = installerFor(metadataFor(bytes), manager, fakeFetch({ [ARTIFACT_URL]: { body: bytes } }))
    await expect(installer.install({ name: '@fixture/plugin', version: '1.0.0' })).rejects.toMatchObject({ stage: 'inspect' })
    expect(manager.calls).toEqual([])
  })

  it('rolls the artifact back when DSH refuses to register it', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    const manager = fakePluginManager()
    manager.failInstall('pnpm refused the link')
    const installer = installerFor(metadataFor(bytes), manager, fakeFetch({ [ARTIFACT_URL]: { body: bytes } }))
    await expect(installer.install({ name: '@fixture/plugin', version: '1.0.0' })).rejects.toMatchObject({ stage: 'register' })
    expect(await hasVersion(home.home, '@fixture/plugin', '1.0.0')).toBe(false)
    expect(await readdir(home.home.staging)).toEqual([])
  })

  it('keeps the previous version and puts it back when an update fails', async () => {
    // A previous version is installed and stored.
    const previous = pluginArtifact({ name: '@fixture/plugin', version: '0.9.0' })
    const manager = fakePluginManager([
      {
        name: '@fixture/plugin',
        official: false,
        availability: 'profile',
        installed: true,
        enabled: true,
        removable: true,
        version: '0.9.0',
        source: 'file:/tmp/previous',
        rows: [],
      },
    ])
    const previousDir = join(home.home.packages, 'fixture__plugin', '0.9.0')
    await mkdir(previousDir, { recursive: true })
    await writeFile(join(previousDir, 'package.json'), JSON.stringify({ name: '@fixture/plugin', version: '0.9.0' }))

    const next = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    const fetchImpl = fakeFetch({ [ARTIFACT_URL]: { body: next } })
    const installer = installerFor(metadataFor(next), manager, fetchImpl)

    manager.failInstall('activation failed')
    await expect(installer.install({ name: '@fixture/plugin', version: '1.0.0' })).rejects.toMatchObject({ stage: 'register' })

    // The new artifact is gone, the old one survived, and the rollback tried
    // to re-register the previous directory.
    expect(await hasVersion(home.home, '@fixture/plugin', '1.0.0')).toBe(false)
    expect(await hasVersion(home.home, '@fixture/plugin', '0.9.0')).toBe(true)
    expect(manager.calls.some((call) => call.includes('0.9.0'))).toBe(true)
  })

  it('reuses an already stored artifact instead of downloading again, and still registers it', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    const stored = join(home.home.packages, 'fixture__plugin', '1.0.0')
    await mkdir(stored, { recursive: true })
    await writeFile(join(stored, 'package.json'), JSON.stringify({ name: '@fixture/plugin', version: '1.0.0' }))
    await writeFile(join(stored, 'cordis.patch.yml'), '- insert: []')

    const fetchImpl = fakeFetch({ [ARTIFACT_URL]: { body: bytes } })
    const manager = fakePluginManager()
    const result = await installerFor(metadataFor(bytes), manager, fetchImpl)
      .install({ name: '@fixture/plugin', version: '1.0.0' })
    expect(fetchImpl.asked).toEqual([])
    expect(result.warnings.join(' ')).toMatch(/already extracted/)
    // A stored directory is bytes on disk, not an installed plugin: skipping
    // the download must not skip the step that joins the profile.
    expect(manager.calls).toEqual([`install:file:${stored}`])
    expect(result).toMatchObject({ enabled: true, activated: true })
  })

  it('does not re-register a version the profile already runs', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    const stored = join(home.home.packages, 'fixture__plugin', '1.0.0')
    await mkdir(stored, { recursive: true })
    await writeFile(join(stored, 'package.json'), JSON.stringify({ name: '@fixture/plugin', version: '1.0.0' }))
    await writeFile(join(stored, 'cordis.patch.yml'), '- insert: []')

    const manager = fakePluginManager([{
      name: '@fixture/plugin',
      official: false,
      availability: 'profile',
      installed: true,
      enabled: true,
      removable: true,
      version: '1.0.0',
      rows: [],
    }])
    const fetchImpl = fakeFetch({ [ARTIFACT_URL]: { body: bytes } })
    const result = await installerFor(metadataFor(bytes), manager, fetchImpl)
      .install({ name: '@fixture/plugin', version: '1.0.0' })
    // DSH refuses `already-installed` under HMR, and the rollback after that
    // refusal would delete the bytes the live install runs from.
    expect(manager.calls).toEqual([])
    expect(result.warnings.join(' ')).toMatch(/already installed/)
    expect(await hasVersion(home.home, '@fixture/plugin', '1.0.0')).toBe(true)
  })

  it('refuses an artifact that declares another platform', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0', platforms: ['linux'] })
    const fetchImpl = fakeFetch({ [ARTIFACT_URL]: { body: bytes } })
    const installer = createInstallService(
      {
        home: home.home,
        limits: {
          archive: { maxEntries: 50, maxExpandedBytes: 1024 * 1024, maxCompressionRatio: 200 },
          download: { allowedHosts: ['www.eda.cn'], maxBytes: 1024 * 1024, timeoutMs: 2_000 },
        },
        pluginManager: fakePluginManager(),
        dshVersion: '0.2.2-rc.1',
        managerVersion: '0.7.32',
        platform: 'linux',
        fetchImpl,
      },
      async () => {
        const metadata = metadataFor(bytes)
        return {
          ...metadata,
          manifest: {
            name: '@fixture/plugin',
            version: '1.0.0',
            dsh: { bundle: { patch: './cordis.patch.yml', platforms: ['win32'] } },
          },
        }
      },
    )
    await expect(installer.install({ name: '@fixture/plugin', version: '1.0.0' })).rejects.toMatchObject({ stage: 'compatibility' })
    expect(fetchImpl.asked).toEqual([])
  })

  it('cleans up the staging directory when extraction is interrupted', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    // A truncated body: the declared length is honest but the stream ends early,
    // so the digest cannot match and nothing is extracted.
    const truncated = bytes.subarray(0, bytes.length - 10)
    const metadata = metadataFor(bytes)
    const installer = createInstallService(
      {
        home: home.home,
        limits: {
          archive: { maxEntries: 50, maxExpandedBytes: 1024 * 1024, maxCompressionRatio: 200 },
          download: { allowedHosts: ['www.eda.cn'], maxBytes: 1024 * 1024, timeoutMs: 2_000 },
        },
        pluginManager: fakePluginManager(),
        dshVersion: '0.2.2-rc.1',
        managerVersion: '0.7.32',
        platform: 'darwin',
        fetchImpl: fakeFetch({ [ARTIFACT_URL]: { body: truncated } }),
      },
      async () => metadata,
    )
    await expect(installer.install({ name: '@fixture/plugin', version: '1.0.0' })).rejects.toMatchObject({ stage: 'verify' })
    expect(await readdir(home.home.staging)).toEqual([])
  })

  it('reports a marketplace answer for another version as a metadata failure', async () => {
    const bytes = pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' })
    const installer = installerFor(metadataFor(bytes, { version: '2.0.0' }), fakePluginManager(), fakeFetch({}))
    await expect(installer.install({ name: '@fixture/plugin', version: '1.0.0' })).rejects.toMatchObject({ stage: 'metadata' })
  })
})

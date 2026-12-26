import assert from 'node:assert/strict'
import test from 'node:test'
import { applyManifestVersionStamp, applyReleaseManifestBump, validateVersionEntries } from '../bump.mjs'

test('bump aligns the canonical plugin catalog with the lockstep workspace version', () => {
  const catalog = {
    schemaVersion: 2,
    manifestPackageVersion: '1.0.0',
    pluginSetVersion: '0.6.29',
    release: { publishedAt: '2026-11-01T00:00:00.000Z', channel: 'stable' },
    plugins: {
      '@huaqiu/dsh-auth': { version: '0.6.29', hosts: ['all'] },
      '@huaqiu/dsh-kicad': { version: '0.6.29', hosts: ['kicad'] },
      '@huaqiu/dsh-tool-freerouting': '0.6.15',
    },
  }

  const changes = applyReleaseManifestBump(
    catalog,
    '0.6.30',
    ['@huaqiu/dsh-auth', '@huaqiu/dsh-kicad'],
    '2026-11-17T00:00:00.000Z',
  )

  assert.equal(catalog.pluginSetVersion, '0.6.30')
  assert.equal(catalog.plugins['@huaqiu/dsh-auth'].version, '0.6.30')
  assert.equal(catalog.plugins['@huaqiu/dsh-kicad'].version, '0.6.30')
  assert.equal(catalog.plugins['@huaqiu/dsh-tool-freerouting'], '0.6.15')
  assert.equal(catalog.manifestPackageVersion, '0.6.30')
  assert.deepEqual(changes.manifestPackageVersion, ['1.0.0', '0.6.30'])
  assert.deepEqual(changes['plugins.@huaqiu/dsh-kicad.version'], ['0.6.29', '0.6.30'])
})

test('bump is idempotent for an already-aligned catalog', () => {
  const catalog = {
    manifestPackageVersion: '0.6.30',
    pluginSetVersion: '0.6.30',
    plugins: { '@huaqiu/dsh-auth': { version: '0.6.30' } },
  }
  assert.deepEqual(applyReleaseManifestBump(catalog, '0.6.30', ['@huaqiu/dsh-auth']), {})
})

test('bump stamps the edge-headless catalog without changing its releases', () => {
  const catalog = {
    manifestPackageVersion: '1.0.0',
    releases: [{ version: '0.3.10' }],
  }
  const changes = applyManifestVersionStamp(catalog, '0.6.30')
  assert.equal(catalog.manifestPackageVersion, '0.6.30')
  assert.deepEqual(catalog.releases, [{ version: '0.3.10' }])
  assert.deepEqual(changes, { manifestPackageVersion: ['1.0.0', '0.6.30'] })
})

test('version validation accepts a fully aligned workspace including private packages', () => {
  const result = validateVersionEntries([
    { label: 'package.json', version: '0.8.28' },
    { label: 'packages/public/package.json', version: '0.8.28' },
    { label: 'packages/private/package.json', version: '0.8.28' },
    { label: 'release-manifest/package.json', version: '0.8.28' },
  ])
  assert.equal(result.ok, true)
  assert.equal(result.version, '0.8.28')
  assert.deepEqual(result.issues, [])
})

test('version validation reports any drifted workspace package or manifest stamp', () => {
  const result = validateVersionEntries([
    { label: 'package.json', version: '0.8.28' },
    { label: 'packages/public/package.json', version: '0.8.28' },
    { label: 'packages/private/package.json', version: '0.8.12' },
    { label: 'plugins-release-manifest.json#manifestPackageVersion', version: '0.8.27' },
  ])
  assert.equal(result.ok, false)
  assert.equal(result.issues.length, 2)
  assert.match(result.issues.join('\n'), /packages\/private.*0\.8\.12/)
  assert.match(result.issues.join('\n'), /manifestPackageVersion.*0\.8\.27/)
})

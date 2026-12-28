import { describe, expect, it } from 'vitest'
import {
  classifySource,
  evaluateShareEligibility,
  shareRefusal,
  skillEligibility,
  type EligibilityFacts,
} from '../src/host/eligibility'
import type { BundleInfoLike } from '../src/host/install-service'
import { installStateOf, toInstalledPlugin } from '../src/host/lifecycle'

function facts(overrides: Partial<EligibilityFacts> = {}): EligibilityFacts {
  return {
    name: '@fixture/plugin',
    official: false,
    availability: 'profile',
    installed: true,
    ...overrides,
  }
}

describe('classifySource', () => {
  it('reads the pnpm spec forms DSH records', () => {
    expect(classifySource('@fixture/plugin@1.2.3')).toBe('registry')
    expect(classifySource('@fixture/plugin@^1.2.3')).toBe('registry')
    expect(classifySource('fixture@latest')).toBe('registry')
    expect(classifySource('link:/Users/dev/plugin')).toBe('link')
    expect(classifySource('file:/Users/dev/plugin')).toBe('file')
    expect(classifySource('/Users/dev/plugin')).toBe('file')
    expect(classifySource('git+https://github.com/o/r.git')).toBe('git')
    expect(classifySource('github:owner/repo')).toBe('git')
    expect(classifySource('https://example.com/a/b.tgz')).toBe('git')
    expect(classifySource(undefined)).toBe('unknown')
    expect(classifySource('')).toBe('unknown')
  })
})

describe('evaluateShareEligibility', () => {
  it('allows a registry installation to proceed to packaging', () => {
    const eligibility = evaluateShareEligibility(facts({ source: '@fixture/plugin@1.0.0' }))
    expect(eligibility).toMatchObject({ eligible: true, kind: 'registry', reasonCode: 'share.distributable' })
    expect(eligibility.reason).toMatch(/packaged and submitted/)
  })

  it('allows local profile plugins from link, file and git sources, including the @huaqiu namespace', () => {
    const huaqiu = evaluateShareEligibility(facts({ name: '@huaqiu/gerber-exporter', source: 'link:/dev/gerber' }))
    expect(huaqiu).toMatchObject({ eligible: true, kind: 'link', reasonCode: 'share.distributable' })

    const file = evaluateShareEligibility(facts({ source: 'file:/dev/plugin' }))
    expect(file).toMatchObject({ eligible: true, kind: 'file', reasonCode: 'share.distributable' })

    const git = evaluateShareEligibility(facts({ source: 'git+ssh://git@example.com/o/r' }))
    expect(git).toMatchObject({ eligible: true, kind: 'git', reasonCode: 'share.distributable' })
  })

  it('refuses marketplace-managed artifacts so installed copies cannot be re-shared', () => {
    const eligibility = evaluateShareEligibility(facts({ managed: true, source: 'file:/tmp/whatever' }))
    expect(eligibility).toMatchObject({
      eligible: false,
      kind: 'market',
      reasonCode: 'share.marketInstalled',
    })
    expect(eligibility.reason).toBe('this plugin cannot be shared from its source')
  })

  it('does not use the Official badge or namespace as a publishing refusal', () => {
    const official = evaluateShareEligibility(facts({ official: true, source: 'link:/dev/plugin' }))
    expect(official).toMatchObject({ eligible: true, kind: 'link', reasonCode: 'share.distributable' })

    const unknown = evaluateShareEligibility(facts())
    expect(unknown).toMatchObject({ eligible: false, kind: 'unknown', reasonCode: 'share.unknown' })
  })

  it('never offers an installation-supplied bundle for sharing', () => {
    const shipped = evaluateShareEligibility(facts({ availability: 'installation', source: '@fixture/plugin@1.0.0' }))
    expect(shipped).toMatchObject({ eligible: false, kind: 'bundled', reasonCode: 'share.bundled' })

    // Desktop mode: an installation bundle is not a profile dependency, so DSH
    // reports `installed: false` and no source spec. It is still bundled.
    const desktopShipped = evaluateShareEligibility(facts({ availability: 'installation', installed: false }))
    expect(desktopShipped).toMatchObject({ eligible: false, kind: 'bundled', reasonCode: 'share.bundled' })

    const managedInstall = evaluateShareEligibility(facts({ availability: 'installation', managed: true }))
    expect(managedInstall).toMatchObject({ eligible: false, kind: 'bundled', reasonCode: 'share.bundled' })
  })

  it('reports a plugin that is not installed at all', () => {
    const missing = evaluateShareEligibility(facts({ installed: false }))
    expect(missing).toMatchObject({ eligible: false, reasonCode: 'share.notInstalled' })
    expect(missing.reason).toMatch(/not installed/)
  })
})

describe('skillEligibility', () => {
  it('distinguishes managed, user-level, project-level and invalid skills', () => {
    expect(skillEligibility({ managed: true, projectLevel: false, valid: true }))
      .toMatchObject({ eligible: false, kind: 'market', reasonCode: 'share.marketInstalled' })
    expect(skillEligibility({ managed: false, projectLevel: false, valid: true }))
      .toMatchObject({ eligible: true, kind: 'local', reasonCode: 'share.registry' })
    expect(skillEligibility({ managed: false, projectLevel: true, valid: true }))
      .toMatchObject({ eligible: true, kind: 'project', reasonCode: 'share.registry' })
    expect(skillEligibility({ managed: true, projectLevel: false, valid: false }))
      .toMatchObject({ eligible: false, reasonCode: 'share.invalidFrontmatter' })
  })

  it('refuses bundled skills and skills without a shareable directory bundle', () => {
    expect(skillEligibility({ managed: false, projectLevel: false, valid: true, bundled: true }))
      .toMatchObject({ eligible: false, kind: 'bundled', reasonCode: 'share.bundled' })
    expect(skillEligibility({ managed: false, projectLevel: false, valid: true, shareable: false }))
      .toMatchObject({ eligible: false, kind: 'unknown', reasonCode: 'share.unknown' })
  })
})

describe('shareRefusal', () => {
  it('builds a refusal carrying the given code and kind', () => {
    expect(shareRefusal('share.managedConflict', 'file')).toMatchObject({
      eligible: false,
      kind: 'file',
      reasonCode: 'share.managedConflict',
    })
  })
})

describe('toInstalledPlugin', () => {
  it('projects the bundle into the local shape without a path', () => {
    const bundle = {
      name: '@fixture/plugin',
      official: false,
      availability: 'profile',
      installed: true,
      enabled: false,
      removable: true,
      version: '2.0.0',
      source: '@fixture/plugin@2.0.0',
      meta: { title: { en: 'Fixture Plugin', zh: '夹具插件' } },
      rows: [{}, {}],
    } as unknown as BundleInfoLike
    const installed = toInstalledPlugin(bundle)
    expect(installed).toMatchObject({
      name: '@fixture/plugin',
      displayName: 'Fixture Plugin',
      version: '2.0.0',
      enabled: false,
      rowCount: 2,
      sourceKind: 'registry',
    })
    expect(installed.eligibility.eligible).toBe(true)
    expect(JSON.stringify(installed)).not.toMatch(/\/(?:Users|tmp)\//)

    const managed = toInstalledPlugin({ ...bundle, source: 'file:/tmp/x' }, true)
    expect(managed.eligibility).toMatchObject({ eligible: false, kind: 'market', reasonCode: 'share.marketInstalled' })
  })
})

describe('installStateOf', () => {
  it('distinguishes an update from a fresh install and an incompatible entry', () => {
    expect(installStateOf(null, { latestVersion: '1.0.0', compatible: true })).toBe('not_installed')
    expect(installStateOf(null, { latestVersion: '1.0.0', compatible: false })).toBe('incompatible')
    expect(installStateOf('1.0.0', { latestVersion: '1.0.0', compatible: true })).toBe('installed')
    expect(installStateOf('1.0.0', { latestVersion: '1.1.0', compatible: true })).toBe('update_available')
    expect(installStateOf('1.1.0', { latestVersion: '1.0.0', compatible: true })).toBe('installed')
    expect(installStateOf('1.0.0', { compatible: true })).toBe('installed')
    expect(installStateOf(null, { compatible: true })).toBe('not_installed')
  })
})

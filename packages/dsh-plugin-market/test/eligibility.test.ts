import { describe, expect, it } from 'vitest'
import { classifySource, evaluateShareEligibility } from '../src/host/eligibility'
import type { BundleInfoLike } from '../src/host/install-service'
import { factsOf, installStateOf, toInstalledPlugin } from '../src/host/lifecycle'

function facts(overrides: Partial<BundleInfoLike> = {}) {
  const bundle: BundleInfoLike = {
    name: '@fixture/plugin',
    official: false,
    availability: 'profile',
    installed: true,
    enabled: true,
    removable: true,
    version: '1.0.0',
    rows: [],
    ...overrides,
  }
  return factsOf(bundle)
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
    expect(eligibility).toMatchObject({ eligible: true, kind: 'registry' })
    expect(eligibility.reason).toMatch(/registry package/)
  })

  it('refuses every source the spec refuses, each with its own sentence', () => {
    const link = evaluateShareEligibility(facts({ source: 'link:/dev/plugin' }))
    expect(link.eligible).toBe(false)
    expect(link.kind).toBe('link')
    expect(link.reason).toMatch(/development checkout/)
    expect(link.reasonCode).toBe('eligibility.link')

    const file = evaluateShareEligibility(facts({ source: 'file:/dev/plugin' }))
    expect(file.kind).toBe('file')

    const git = evaluateShareEligibility(facts({ source: 'git+ssh://git@example.com/o/r' }))
    expect(git.kind).toBe('git')
    expect(git.reason).toMatch(/revision/)

    const unknown = evaluateShareEligibility(facts())
    expect(unknown).toMatchObject({ eligible: false, kind: 'unknown' })
  })

  it('never offers an installation-owned or optional bundle for sharing', () => {
    const shipped = evaluateShareEligibility(facts({ availability: 'installation', source: '@fixture/plugin@1.0.0' }))
    expect(shipped).toMatchObject({ eligible: false, kind: 'bundled' })

    const official = evaluateShareEligibility(facts({ official: true }))
    expect(official.kind).toBe('bundled')
  })

  it('reports a plugin that is not installed at all', () => {
    expect(evaluateShareEligibility(facts({ installed: false })).reason).toMatch(/not installed/)
  })
})

describe('toInstalledPlugin', () => {
  it('projects the bundle into the plugin-local wire shape without a path', () => {
    const installed = toInstalledPlugin({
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
    } as BundleInfoLike)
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
  })
})

describe('installStateOf', () => {
  it('distinguishes an update from a fresh install and an incompatible entry', () => {
    expect(installStateOf(null, { latestVersion: '1.0.0', compatible: true })).toBe('not_installed')
    expect(installStateOf(null, { latestVersion: '1.0.0', compatible: false })).toBe('incompatible')
    expect(installStateOf('1.0.0', { latestVersion: '1.0.0', compatible: true })).toBe('installed')
    expect(installStateOf('1.0.0', { latestVersion: '1.1.0', compatible: true })).toBe('update_available')
    expect(installStateOf('1.1.0', { latestVersion: '1.0.0', compatible: true })).toBe('installed')
  })
})

import { describe, expect, it } from 'vitest'
import type { BundleInfoLike } from '../src/host/install-service'
import { createLifecycle, descriptionOf, HIDDEN_BUNDLES, HUAQIU_BUILTIN_SCOPE, inProfile, isHuaqiuBuiltin, toInstalledPlugin } from '../src/host/lifecycle'
import { fakePluginManager } from './support/host'

function bundle(name: string, overrides: Partial<BundleInfoLike> = {}): BundleInfoLike {
  return {
    name,
    official: false,
    availability: 'installation',
    installed: false,
    enabled: false,
    removable: false,
    version: '1.0.0',
    rows: [],
    ...overrides,
  }
}

describe('inProfile', () => {
  it('accepts a bundle the profile runs, installed or declared', () => {
    expect(inProfile(bundle('a', { enabled: true }))).toBe(true)
    expect(inProfile(bundle('b', { installed: true }))).toBe(true)
    expect(inProfile(bundle('c', { availability: 'profile' }))).toBe(true)
  })

  it('rejects an optional bundle the profile never added', () => {
    // `listBundles()` answers with every bundle the installation ships; the
    // market panel must not offer Enable/Remove on those.
    expect(inProfile(bundle('@deepseek-ai/dsh-experimental-ralph-bundle'))).toBe(false)
  })

  it('rejects DSH builtin bundles even when the profile runs them', () => {
    // The official plugin manager hides these from its Installed list. A
    // profile runs dsh-base and dsh-web-app, but neither was installed by the
    // user, so neither belongs in this panel either.
    for (const name of HIDDEN_BUNDLES) {
      expect(HIDDEN_BUNDLES.has(name)).toBe(true)
      expect(inProfile(bundle(name, { enabled: true, availability: 'installation' }))).toBe(false)
    }
    expect(HIDDEN_BUNDLES.has('@deepseek-ai/dsh-base')).toBe(true)
    expect(HIDDEN_BUNDLES.has('@deepseek-ai/dsh-web-app')).toBe(true)
    expect(HIDDEN_BUNDLES.has('@huaqiu/hardware-engineering')).toBe(false)
  })

  it('recognises Huaqiu product builtins separately from DSH builtins', () => {
    expect(HUAQIU_BUILTIN_SCOPE).toBe('@huaqiu/')
    expect(isHuaqiuBuiltin('@huaqiu/hardware-engineering')).toBe(true)
    expect(isHuaqiuBuiltin('@huaqiu/dsh-engineering-workbench')).toBe(true)
    expect(isHuaqiuBuiltin('@deepseek-ai/dsh-base')).toBe(false)
    expect(isHuaqiuBuiltin('dsh-plugin-whale-pet')).toBe(false)
  })
})

describe('createLifecycle', () => {
  it('lists only the profile bundles, sorted, without duplicates, hiding builtins', async () => {
    const manager = fakePluginManager([
      bundle('@fixture/plugin', { enabled: true, installed: true, availability: 'profile' }),
      bundle('@deepseek-ai/dsh-experimental-unused'),
      bundle('@huaqiu/hardware-engineering', { enabled: true, installed: true, availability: 'installation' }),
      bundle('@huaqiu/hardware-engineering', { enabled: true, installed: true, availability: 'installation' }),
      bundle('@huaqiu/dsh-engineering-workbench', { enabled: true, installed: true, availability: 'profile' }),
    ])
    const lifecycle = createLifecycle({ pluginManager: manager })
    const listed = await lifecycle.list()
    expect(listed.map((item) => item.name)).toEqual(['@fixture/plugin'])
  })

  it('keeps a marketplace-managed plugin in the Huaqiu scope', async () => {
    const manager = fakePluginManager([
      bundle('@huaqiu/gerber-exporter', { enabled: true, installed: true, availability: 'profile' }),
      bundle('@huaqiu/dsh-engineering-workbench', { enabled: true, installed: true, availability: 'profile' }),
    ])
    const lifecycle = createLifecycle({
      pluginManager: manager,
      isManaged: async (name) => name === '@huaqiu/gerber-exporter',
    })
    const listed = await lifecycle.list()
    expect(listed.map((item) => item.name)).toEqual(['@huaqiu/gerber-exporter'])
    expect(listed[0]?.sourceKind).toBe('market')
  })

  it('omits DSH builtin bundles from the Installed list', async () => {
    const manager = fakePluginManager([
      bundle('@deepseek-ai/dsh-base', { enabled: true, availability: 'installation' }),
      bundle('@deepseek-ai/dsh-web-app', { enabled: true, availability: 'installation' }),
      bundle('@deepseek-ai/dsh-headless', { enabled: true, availability: 'installation' }),
      bundle('@fixture/plugin', { enabled: true, installed: true, availability: 'profile' }),
    ])
    const lifecycle = createLifecycle({ pluginManager: manager })
    expect((await lifecycle.list()).map((item) => item.name)).toEqual(['@fixture/plugin'])
  })

  it('still finds a bundle the profile does not own, so a detail view can explain it', async () => {
    const manager = fakePluginManager([bundle('@deepseek-ai/dsh-experimental-unused')])
    const lifecycle = createLifecycle({ pluginManager: manager })
    expect(await lifecycle.find('@deepseek-ai/dsh-experimental-unused')).not.toBeNull()
    expect(await lifecycle.bundle('@deepseek-ai/dsh-experimental-unused')).not.toBeNull()
  })

  it('still resolves a hidden builtin by name, as DSH keeps its detail addressable', async () => {
    const manager = fakePluginManager([
      bundle('@deepseek-ai/dsh-base', { enabled: true, availability: 'installation' }),
    ])
    const lifecycle = createLifecycle({ pluginManager: manager })
    expect(await lifecycle.list()).toEqual([])
    expect(await lifecycle.find('@deepseek-ai/dsh-base')).not.toBeNull()
    expect(await lifecycle.bundle('@deepseek-ai/dsh-base')).not.toBeNull()
  })
})

describe('descriptionOf and installed-row descriptions', () => {
  it("prefers DSH's localized meta.description over the raw package description", () => {
    const described = {
      ...bundle('@fixture/described', { description: 'raw package description' }),
      meta: { description: { zh: '中文描述', en: 'English description' } },
    }
    expect(descriptionOf(described)).toBe('English description')
    const chineseOnly = {
      ...bundle('@fixture/chinese', { description: 'raw package description' }),
      meta: { description: { zh: '中文描述' } },
    }
    expect(descriptionOf(chineseOnly)).toBe('中文描述')
  })

  it('falls back to a trimmed raw description and omits blank ones', () => {
    expect(descriptionOf(bundle('@fixture/raw', { description: '  raw text  ' }))).toBe('raw text')
    expect(descriptionOf(bundle('@fixture/blank', { description: '   ' }))).toBeUndefined()
    expect(descriptionOf(bundle('@fixture/none'))).toBeUndefined()
  })

  it('carries the description on the installed row only when there is one', () => {
    expect(toInstalledPlugin(bundle('@fixture/raw', { description: 'raw text' })).description).toBe('raw text')
    expect('description' in toInstalledPlugin(bundle('@fixture/none'))).toBe(false)
  })
})

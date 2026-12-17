import { describe, expect, it } from 'vitest'
import type { BundleInfoLike } from '../src/host/install-service'
import { createLifecycle, descriptionOf, inProfile, toInstalledPlugin } from '../src/host/lifecycle'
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
})

describe('createLifecycle', () => {
  it('lists only the profile bundles, sorted, without duplicates', async () => {
    const manager = fakePluginManager([
      bundle('@deepseek-ai/dsh-base', { enabled: true, availability: 'installation' }),
      bundle('@deepseek-ai/dsh-experimental-unused'),
      bundle('@huaqiu/hardware-engineering', { enabled: true, installed: true, availability: 'profile' }),
      bundle('@huaqiu/hardware-engineering', { enabled: true, installed: true, availability: 'profile' }),
    ])
    const lifecycle = createLifecycle({ pluginManager: manager })
    const listed = await lifecycle.list()
    expect(listed.map((item) => item.name)).toEqual(['@deepseek-ai/dsh-base', '@huaqiu/hardware-engineering'])
  })

  it('still finds a bundle the profile does not own, so a detail view can explain it', async () => {
    const manager = fakePluginManager([bundle('@deepseek-ai/dsh-experimental-unused')])
    const lifecycle = createLifecycle({ pluginManager: manager })
    expect(await lifecycle.find('@deepseek-ai/dsh-experimental-unused')).not.toBeNull()
    expect(await lifecycle.bundle('@deepseek-ai/dsh-experimental-unused')).not.toBeNull()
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

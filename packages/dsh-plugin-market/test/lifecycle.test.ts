import { describe, expect, it } from 'vitest'
import type { BundleInfoLike } from '../src/host/install-service'
import { createLifecycle, descriptionOf, HIDDEN_BUNDLES, HUAQIU_BUILTIN_SCOPE, inProfile, isHuaqiuBuiltin, toInstalledPlugin } from '../src/host/lifecycle'
import { fakePluginManager, pluginInfoOf } from './support/host'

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

function row(
  rowId: string,
  moduleName: string,
  entryId?: string,
  meta?: { readonly title?: string | Record<string, string>; readonly description?: string | Record<string, string> },
) {
  return {
    rowId,
    moduleName,
    ...(entryId === undefined ? {} : { entryId }),
    ...(meta === undefined ? {} : { meta }),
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
  it('lists only the profile bundles, sorted, without duplicates, hiding DSH builtins', async () => {
    const manager = fakePluginManager([
      bundle('@fixture/plugin', { enabled: true, installed: true, availability: 'profile' }),
      bundle('@deepseek-ai/dsh-experimental-unused'),
      bundle('@huaqiu/hardware-engineering', { enabled: true, installed: true, availability: 'installation' }),
      bundle('@huaqiu/hardware-engineering', { enabled: true, installed: true, availability: 'installation' }),
      bundle('@huaqiu/dsh-engineering-workbench', { enabled: true, installed: true, availability: 'profile' }),
    ])
    const lifecycle = createLifecycle({ pluginManager: manager })
    const listed = await lifecycle.list()
    expect(listed.map((item) => item.name)).toEqual([
      '@fixture/plugin',
      '@huaqiu/dsh-engineering-workbench',
      '@huaqiu/hardware-engineering',
    ])
  })

  it('keeps marketplace-managed plugins in the Huaqiu scope alongside official bundles', async () => {
    const manager = fakePluginManager([
      bundle('@huaqiu/gerber-exporter', { enabled: true, installed: true, availability: 'profile' }),
      bundle('@huaqiu/dsh-engineering-workbench', { enabled: true, installed: true, availability: 'profile' }),
    ])
    const lifecycle = createLifecycle({
      pluginManager: manager,
      isManaged: async (name) => name === '@huaqiu/gerber-exporter',
    })
    const listed = await lifecycle.list()
    expect(listed.map((item) => item.name)).toEqual(['@huaqiu/dsh-engineering-workbench', '@huaqiu/gerber-exporter'])
    expect(listed.find((item) => item.name === '@huaqiu/gerber-exporter')?.sourceKind).toBe('market')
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

  it('classifies an installation-shipped bundle as bundled when the profile does not declare it', async () => {
    // Desktop mode: @huaqiu/hardware-engineering is an installation dependency,
    // not a profile dependency, so DSH reports installed:false and no source.
    const manager = fakePluginManager([
      bundle('@huaqiu/hardware-engineering', { enabled: true, availability: 'installation', installed: false }),
    ])
    const lifecycle = createLifecycle({ pluginManager: manager })
    const listed = await lifecycle.list()
    expect(listed[0]).toMatchObject({
      name: '@huaqiu/hardware-engineering',
      sourceKind: 'bundled',
      eligibility: { eligible: false, kind: 'bundled', reasonCode: 'share.bundled' },
    })
    const bundles = await lifecycle.listInstalledBundles()
    expect(bundles[0]).toMatchObject({ name: '@huaqiu/hardware-engineering', sourceKind: 'bundled' })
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

describe('listInstalledBundles and listBundlePlugins', () => {
  const hardware = () => bundle('@huaqiu/hardware-engineering', {
    enabled: true,
    installed: true,
    availability: 'installation',
    rows: [
      row('pcb', '@huaqiu/hardware-pcb', 'include:hw-pcb', { title: { zh: 'PCB 工作台', en: 'PCB Workbench' }, description: { zh: 'PCB 工程工具' } }),
      row('schematic', '@huaqiu/hardware-schematic', 'include:hw-schematic', { title: { en: 'Schematic' } }),
    ],
  })

  it('projects one bundle record with nested children in native identity order', async () => {
    const manager = fakePluginManager(
      [
        hardware(),
        bundle('@fixture/plugin', {
          enabled: true,
          installed: true,
          availability: 'profile',
          removable: true,
          rows: [row('plugin', '@fixture/plugin', 'include:fixture')],
        }),
      ],
      [
        pluginInfoOf('include:hw-pcb', '@huaqiu/hardware-pcb', { enabled: false }),
        pluginInfoOf('include:hw-schematic', '@huaqiu/hardware-schematic'),
        pluginInfoOf('include:fixture', '@fixture/plugin'),
      ],
    )
    const lifecycle = createLifecycle({ pluginManager: manager })
    const inventory = await lifecycle.listInstalledBundles()

    expect(inventory.map((item) => item.name)).toEqual(['@fixture/plugin', '@huaqiu/hardware-engineering'])
    const hw = inventory.find((item) => item.name === '@huaqiu/hardware-engineering')
    expect(hw).toMatchObject({ official: true, enabled: true, version: '1.0.0' })
    expect(hw?.plugins.map((plugin) => plugin.id)).toEqual(['include:hw-pcb', 'include:hw-schematic'])
    expect(hw?.plugins[0]).toMatchObject({
      name: '@huaqiu/hardware-pcb',
      displayName: 'PCB Workbench',
      description: 'PCB 工程工具',
      enabled: false,
      capabilities: { enable: true, disable: true },
    })
    expect(hw?.plugins[0]?.readOnlyReason).toBeUndefined()
    expect(await lifecycle.listBundlePlugins('@huaqiu/hardware-engineering')).toEqual(hw?.plugins)
    expect(await lifecycle.listBundlePlugins('missing-bundle')).toEqual([])
  })

  it('keeps children visible while the bundle is disabled and restores their state on re-enable', async () => {
    const manager = fakePluginManager(
      [hardware()],
      [
        pluginInfoOf('include:hw-pcb', '@huaqiu/hardware-pcb', { enabled: false }),
        pluginInfoOf('include:hw-schematic', '@huaqiu/hardware-schematic'),
      ],
    )
    const lifecycle = createLifecycle({ pluginManager: manager })
    await expect(lifecycle.setEnabled('@huaqiu/hardware-engineering', false)).resolves.toMatchObject({
      application: 'applied',
    })
    const disabled = (await lifecycle.listInstalledBundles()).find((item) => item.name === '@huaqiu/hardware-engineering')
    expect(disabled).toMatchObject({ enabled: false })
    expect(disabled?.plugins).toHaveLength(2)
    expect(disabled?.plugins.every((plugin) =>
      plugin.enabled === false
      && plugin.capabilities.enable === false
      && plugin.capabilities.disable === false
      && plugin.readOnlyReason === 'bundle-disabled')).toBe(true)

    await lifecycle.setEnabled('@huaqiu/hardware-engineering', true)
    const restored = (await lifecycle.listInstalledBundles()).find((item) => item.name === '@huaqiu/hardware-engineering')
    expect(restored?.plugins.map((plugin) => [plugin.id, plugin.enabled])).toEqual([
      ['include:hw-pcb', false],
      ['include:hw-schematic', true],
    ])
  })

  it('protects the marketplace entrypoint and native read-only entries', async () => {
    const manager = fakePluginManager(
      [bundle('@huaqiu/hardware-engineering', {
        enabled: true,
        installed: true,
        availability: 'installation',
        rows: [
          row('market', '@huaqiu/dsh-plugin-market', 'include:market'),
          row('locked', '@huaqiu/locked', 'include:locked'),
        ],
      })],
      [
        pluginInfoOf('include:market', '@huaqiu/dsh-plugin-market'),
        pluginInfoOf('include:locked', '@huaqiu/locked', { readOnlyReason: 'unaddressable', patchId: undefined }),
      ],
    )
    const lifecycle = createLifecycle({ pluginManager: manager })
    const hw = (await lifecycle.listInstalledBundles()).find((item) => item.name === '@huaqiu/hardware-engineering')
    expect(hw?.plugins.find((plugin) => plugin.id === 'include:market')?.readOnlyReason).toBe('management-required')
    expect(hw?.plugins.find((plugin) => plugin.id === 'include:locked')?.readOnlyReason).toBe('unaddressable')
    expect(hw?.plugins.every((plugin) => !plugin.capabilities.enable && !plugin.capabilities.disable)).toBe(true)

    expect(await lifecycle.setPluginEnabled('include:market', false)).toMatchObject({
      application: 'failed',
      error: { code: 'management-required' },
    })
    expect(await lifecycle.setPluginEnabled('include:locked', true)).toMatchObject({
      application: 'failed',
      error: { code: 'unaddressable' },
    })
    expect(manager.calls).toEqual([])
  })

  it('delegates child enablement without touching the bundle or siblings and persists across lifecycles', async () => {
    const manager = fakePluginManager(
      [hardware()],
      [
        pluginInfoOf('include:hw-pcb', '@huaqiu/hardware-pcb', { enabled: false }),
        pluginInfoOf('include:hw-schematic', '@huaqiu/hardware-schematic'),
      ],
    )
    const first = createLifecycle({ pluginManager: manager })
    await expect(first.setPluginEnabled('include:hw-pcb', true)).resolves.toEqual({
      changed: true,
      application: 'applied',
    })
    expect(manager.calls).toEqual(['plugin-enable:include:hw-pcb:true'])
    expect(manager.installed.get('@huaqiu/hardware-engineering')?.enabled).toBe(true)
    expect(manager.plugins.get('include:hw-schematic')?.enabled).toBe(true)

    const restarted = createLifecycle({ pluginManager: manager })
    const hw = (await restarted.listInstalledBundles()).find((item) => item.name === '@huaqiu/hardware-engineering')
    expect(hw?.plugins.map((plugin) => [plugin.id, plugin.enabled])).toEqual([
      ['include:hw-pcb', true],
      ['include:hw-schematic', true],
    ])
  })

  it('never guesses ownership when two bundles claim the same live entry', async () => {
    const manager = fakePluginManager(
      [
        bundle('acme-a', { enabled: true, availability: 'profile', rows: [row('shared', '@acme/shared', 'include:shared')] }),
        bundle('acme-b', { enabled: true, availability: 'profile', rows: [row('shared', '@acme/shared', 'include:shared')] }),
      ],
      [pluginInfoOf('include:shared', '@acme/shared')],
    )
    const lifecycle = createLifecycle({ pluginManager: manager })
    const inventory = await lifecycle.listInstalledBundles()
    for (const name of ['acme-a', 'acme-b']) {
      const child = inventory.find((item) => item.name === name)?.plugins[0]
      expect(child?.id).toBe('shared')
      expect(child?.capabilities).toEqual({ enable: false, disable: false })
      expect(child?.readOnlyReason).toBe('unavailable')
    }
    expect(await lifecycle.setPluginEnabled('include:shared', false)).toMatchObject({
      application: 'failed',
      error: { code: 'unknown-plugin' },
    })
    expect(manager.calls).toEqual([])
  })

  it('omits DSH builtin bundles and their rows', async () => {
    const manager = fakePluginManager(
      [bundle('@deepseek-ai/dsh-base', {
        enabled: true,
        availability: 'installation',
        rows: [row('core', '@deepseek-ai/dsh-core', 'include:core')],
      })],
      [pluginInfoOf('include:core', '@deepseek-ai/dsh-core')],
    )
    const lifecycle = createLifecycle({ pluginManager: manager })
    expect(await lifecycle.listInstalledBundles()).toEqual([])
    expect(await lifecycle.listBundlePlugins('@deepseek-ai/dsh-base')).toEqual([])
  })

  it('rejects unknown entries, standalone plugin ids and disabled bundle children', async () => {
    const manager = fakePluginManager(
      [
        hardware(),
        bundle('@fixture/plugin', {
          enabled: true,
          installed: true,
          availability: 'profile',
          rows: [row('plugin', '@fixture/plugin', 'include:fixture')],
        }),
      ],
      [
        pluginInfoOf('include:fixture', '@fixture/plugin'),
        pluginInfoOf('include:hw-pcb', '@huaqiu/hardware-pcb'),
        pluginInfoOf('include:hw-schematic', '@huaqiu/hardware-schematic'),
      ],
    )
    const lifecycle = createLifecycle({ pluginManager: manager })
    expect(await lifecycle.setPluginEnabled('missing', true)).toMatchObject({
      application: 'failed',
      error: { code: 'unknown-plugin' },
    })
    expect(await lifecycle.setPluginEnabled('include:fixture', false)).toMatchObject({
      application: 'failed',
      error: { code: 'invalid-operation' },
    })
    expect(await lifecycle.setPluginEnabled('@fixture/plugin', false)).toMatchObject({
      application: 'failed',
      error: { code: 'invalid-operation' },
    })
    await lifecycle.setEnabled('@huaqiu/hardware-engineering', false)
    expect(await lifecycle.setPluginEnabled('include:hw-pcb', false)).toMatchObject({
      application: 'failed',
      error: { code: 'unknown-plugin' },
    })
    expect(manager.calls.filter((call) => call.startsWith('plugin-enable:'))).toEqual([])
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

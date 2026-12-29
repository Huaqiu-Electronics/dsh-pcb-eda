import { describe, expect, it } from 'vitest'
import { apply, inject, name } from '../src/index.js'

describe('@huaqiu/dsh-tool-part-search plugin', () => {
  it('exposes the expected plugin shape', () => {
    expect(name).toBe('@huaqiu/dsh-tool-part-search')
    expect(inject).toEqual(['tools'])
    expect(typeof apply).toBe('function')
  })

  it('registers the catalog and model tools when enabled', () => {
    process.env.DSH_ENABLE_EDA_SEARCH = '1'
    const registered: unknown[] = []
    const ctx = {
      inject() {},
      effect: (register: () => unknown) => register(),
      tools: {
        register: (def: unknown) => {
          registered.push(def)
          return () => undefined
        },
      },
    }
    const dispose = apply(ctx as never)
    expect(registered).toHaveLength(5)
    const names = registered.map((t) => (t as { name: string }).name)
    expect(names).toEqual([
      'search_hqsch_parts',
      'get_hqsch_part',
      'get_hqsch_supply_chain',
      'get_kicad_component_models',
      'get_kicad_datasheet',
    ])
    // disposer is a function (tool unregistration path)
    expect(typeof dispose).toBe('function')
  })

  it('throws loudly when the tools service is missing', () => {
    expect(() => apply({} as never)).toThrow(/requires the DSH/)
  })

  it('has no @hqedge dependency (import or manifest), only docstring mentions', async () => {
    const fs = await import('node:fs/promises')
    const [source, manifest] = await Promise.all([
      fs.readFile(new URL('../src/index.ts', import.meta.url), 'utf8'),
      fs.readFile(new URL('../package.json', import.meta.url), 'utf8'),
    ])
    // No import from @hqedge anywhere in the plugin source.
    expect(source).not.toMatch(/from\s+['"]@hqedge/)
    expect(source).not.toMatch(/import\s*\(['"]@hqedge/)
    // No @hqedge package in any dependency section of the manifest.
    const deps = {
      ...JSON.parse(manifest).dependencies,
      ...JSON.parse(manifest).peerDependencies,
      ...JSON.parse(manifest).devDependencies,
    }
    expect(Object.keys(deps).some((k) => k.startsWith('@hqedge'))).toBe(false)
  })
})

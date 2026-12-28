// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as react from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { afterEach, describe, expect, it } from 'vitest'

// Resolved from the URL *string*: under the jsdom environment the global `URL`
// is jsdom's own class, and neither it nor `fileURLToPath(urlObject)` resolves
// `file:` bases the way Node does — the path comes out as `/lib/client.js` and
// the whole file silently skips on a machine that has the bundle.
const BUNDLE = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'client.js')

interface LoaderSpec {
  id: string
  factory: (require: (name: string) => unknown) => { apply?: unknown, inject?: unknown }
}

/**
 * Load the built bundle the way the browser does.
 *
 * The wrapper (`banner` + `intro` + `footer` in the build config) is generated,
 * not authored, so nothing else here would notice it drifting out of the
 * Loader's contract — a mistake produces a `client.js` that parses fine and
 * mounts nothing. Everything the bundle asks `require` for is supplied here;
 * anything else would be a host package copied in by mistake.
 */
function loadBundle(): LoaderSpec {
  const provided: Record<string, unknown> = {
    'react': react,
    'react/jsx-runtime': jsxRuntime,
  }
  const specs: LoaderSpec[] = []
  const window = { __ModuleLoader__: { load: (spec: LoaderSpec) => { specs.push(spec) } } }
  // The bundle is a browser script: it writes to the global loader, not to a module.
  new Function('window', readFileSync(BUNDLE, 'utf8'))(window)

  expect(specs).toHaveLength(1)
  const spec = specs[0]!
  return {
    id: spec.id,
    factory: require => spec.factory(name => {
      if (!(name in provided)) throw new Error(`bundle required "${name}", which is neither React nor a host global`)
      return provided[name]
    }),
  }
}

describe.skipIf(!existsSync(BUNDLE))('built client bundle', () => {
  afterEach(() => {
    document.head.replaceChildren()
  })

  it('registers under its package name and exposes the plugin face', () => {
    const spec = loadBundle()
    expect(spec.id).toBe('@huaqiu/dsh-huaqiu-workbench-themes')

    const plugin = spec.factory(() => {}) as { apply: unknown, inject: readonly string[] }
    expect(plugin.apply).toBeTypeOf('function')
    expect([...plugin.inject]).toEqual(['theme', 'slots'])
  })

  it('applies against a minimal theme and slot seat', () => {
    const spec = loadBundle()
    const plugin = spec.factory(() => {}) as { apply: (ctx: unknown) => void }
    const registered: string[] = []
    let tokens: unknown
    plugin.apply({
      theme: { overrideTokens: (_source: string, dict: unknown) => { tokens = dict; return () => {} } },
      slots: {
        inject: (_key: string, callback: () => () => void) => callback(),
        register: (slot: { name: string }) => { registered.push(slot.name); return () => {} },
      },
      effect: (fn: () => (() => void) | void) => fn(),
    })

    expect(registered).toEqual([
      'sidebar.brand.mark',
      'conversation.hero.brand.mark',
      'sidebar.brand.name',
    ])
    expect(tokens).toBeTypeOf('object')
    const sheet = document.head.querySelector('style[data-hq-workbench-surfaces]')
    expect(sheet?.textContent?.includes('data:image/png;base64,')).toBe(true)
    expect(sheet?.textContent?.includes('data:image/svg+xml,')).toBe(true)
  })
})

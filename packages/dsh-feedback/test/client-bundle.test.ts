// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'

it('loads the built browser plugin using only DSH platform seeds and registers feedback navigation', () => {
  const require = createRequire(import.meta.url)
  const source = readFileSync(resolve(import.meta.dirname, '../lib/client.js'), 'utf8')
  const seeds = new Set(['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'])
  const registrations: Array<Record<string, unknown>> = []
  let plugin: { apply(ctx: unknown): () => void } | undefined
  document.documentElement.lang = 'zh-CN'
  runInNewContext(source, {
    document, MutationObserver, requestAnimationFrame: (fn: FrameRequestCallback) => { fn(0); return 1 },
    window: { __ModuleLoader__: { load(spec: { id: string; factory(resolve: (name: string) => unknown): unknown }) {
      expect(spec.id).toBe('@huaqiu/dsh-feedback')
      plugin = spec.factory((name) => {
        if (!seeds.has(name)) throw new Error(`Unregistered browser module: ${name}`)
        return require(name)
      }) as typeof plugin
    } } },
  })
  expect(plugin?.apply).toBeTypeOf('function')
  const dispose = plugin!.apply({ slots: {
    inject: (_key: string, callback: () => () => void) => callback(),
    register: (options: Record<string, unknown>) => { registrations.push(options); return () => {} },
  } })
  expect(registrations.some(r => r.name === 'sidebar.panellist')).toBe(false)
  expect(registrations.filter(r => r.name === 'tool.call.toolview')).toHaveLength(2)
  dispose()
})

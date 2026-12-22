// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { apply } from '../src/client'
import { pages } from '../src/pages'

/** Minimal host: records effect labels so the caption observer is observable. */
function mount(shell: 'desktop' | 'web' | undefined) {
  const labels: string[] = []
  const provided: string[] = []
  apply({
    effect: (fn, label) => { labels.push(label); void fn() },
    slots: { inject: () => () => {}, register: () => () => {} },
    sidebarRightTabs: { register: () => () => {} },
    sidebarRight: { mounted: { getSnapshot: () => undefined, subscribe: () => () => {} }, openTab: () => {} },
    sessions: { binding: () => ({}) },
    conversation: { input: { requestDraftInitialization: () => 'applied' } },
    get: name => name === 'hostShell' ? shell : undefined,
    provide: name => { provided.push(name) },
  })
  return { labels, provided }
}

it('installs the caption observer in the desktop shell and publishes the context', () => {
  const host = mount('desktop')
  expect(host.labels).toContain('engineering caption menu')
  expect(host.provided).toEqual(['host'])
})

it('skips the caption surface in a browser shell', () => {
  const host = mount('web')
  expect(host.labels).not.toContain('engineering caption menu')
  expect(host.provided).toEqual(['host'])
})

it('keeps the previous behaviour when no shell fact exists', () => {
  const host = mount(undefined)
  expect(host.labels).toContain('engineering caption menu')
  expect(host.provided).toEqual([])
})


it('registers the mech-order tab and injects an opener from the Mech toolbar', () => {
  const tabs = new Map<string, { spec: Record<string, unknown>; body: unknown }>()
  const opened: Array<{ kind: string; opts: Record<string, unknown> }> = []
  const ctx = {
    effect: (fn: () => void | (() => void)) => { void fn() },
    slots: {
      inject: (_name: string, callback: () => unknown) => { callback(); return () => {} },
      register: (spec: Record<string, unknown>, body: unknown) => {
        if (spec.name === 'sidebar.right.pane.tab') tabs.set(String(spec.key), { spec, body })
        return () => {}
      },
    },
    sidebarRightTabs: { register: () => () => {} },
    sidebarRight: {
      mounted: { getSnapshot: () => 'sess-1', subscribe: () => () => {} },
      openTab: (kind: string, opts: Record<string, unknown>) => { opened.push({ kind, opts }) },
    },
    remote: { workspaceFiles: { list: async () => ({ ok: true, value: { entries: [], truncated: false } }), readBytes: async () => ({ ok: true, value: { data: new Uint8Array(), eof: true } }) } },
    sessions: { binding: () => ({}) },
    conversation: { input: { requestDraftInitialization: () => 'applied' } },
    get: () => undefined,
    provide: () => {},
  }
  apply(ctx as never)

  const mechanical = tabs.get(pages.mechanical.id)
  const mechOrder = tabs.get(pages.mechOrder.id)
  expect(mechanical).toBeDefined()
  expect(mechOrder).toBeDefined()
  const injected = (mechanical!.spec.inject as () => Record<string, unknown>)()
  expect(typeof injected.openOrder).toBe('function')
  expect(injected.files).toBe(ctx.remote.workspaceFiles)
  const openOrder = injected.openOrder as (session: string, mode: string, model: { path: string; name: string }) => void
  openOrder('sess-1', 'cnc', { path: 'mechanical/bracket.step', name: 'bracket.step' })
  expect(opened).toEqual([{
    kind: pages.mechOrder.kind,
    opts: {
      params: { mode: 'cnc', session: 'sess-1', path: 'mechanical/bracket.step', name: 'bracket.step' },
      revealIfOpened: true,
    },
  }])
  expect((mechOrder!.spec.inject as () => Record<string, unknown>)().files).toBe(ctx.remote.workspaceFiles)
  expect((tabs.get(pages.manufacture.id)!.spec.inject as () => Record<string, unknown>)().files).toBe(ctx.remote.workspaceFiles)
})

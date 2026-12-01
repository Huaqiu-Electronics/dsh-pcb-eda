// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { apply } from '../src/client'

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

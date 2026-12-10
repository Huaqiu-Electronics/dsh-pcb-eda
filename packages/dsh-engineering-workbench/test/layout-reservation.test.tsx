// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { apply } from '../src/client'
import { ToolRail } from '../src/ToolRail'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

/** The fake host records the reservation and the disposer of every effect. */
function mountHost(layout: Parameters<typeof apply>[0]['layout'], omitLayout = false) {
  const labels: string[] = []
  const reserved: unknown[] = []
  const release = vi.fn()
  const disposers: (() => void)[] = []
  const ctx: Parameters<typeof apply>[0] = {
    ...(omitLayout ? {} : {
      layout: layout ?? {
        reserve: (reservation) => { reserved.push(reservation); return release },
        reservations: { getSnapshot: () => [], subscribe: () => () => {} },
      },
    }),
    effect: (fn, label) => {
      labels.push(label)
      const disposer = fn()
      if (disposer) disposers.push(disposer)
    },
    slots: { inject: () => () => {}, register: () => () => {} },
    sidebarRightTabs: { register: () => () => {} },
    sidebarRight: { mounted: { getSnapshot: () => undefined, subscribe: () => () => {} }, openTab: () => {} },
    sessions: { binding: () => ({}) },
    conversation: { input: { requestDraftInitialization: () => 'applied' } },
    get: (name: string) => name === 'hostShell' ? 'web' : undefined,
    provide: () => {},
  }
  apply(ctx)
  return { labels, reserved, release, disposers }
}

it('declares a right-side frame reservation and releases it on teardown', () => {
  const { labels, reserved, release, disposers } = mountHost(undefined)
  expect(reserved).toEqual([{ owner: 'engineering-workbench', edge: 'right', size: 54 }])
  expect(labels).toContain('engineering rail reservation')
  expect(release).not.toHaveBeenCalled()
  for (const dispose of disposers) dispose()
  expect(release).toHaveBeenCalledOnce()
})

it('keeps working when the host has no layout reservation service', () => {
  const { labels } = mountHost(undefined, true)
  expect(labels).toContain('engineering tool rail')
})

it('registers PCB navigation when an older layout service has no reservation API', () => {
  const { labels } = mountHost({})
  expect(labels).toContain('engineering tool rail')
  expect(labels).toContain('engineering tab: design')
  expect(labels).toContain('engineering tab: review')
})

it('draws the rail at the host-published width without mutating the frame', () => {
  const mounted = { getSnapshot: () => 'session-1', subscribe: () => () => {} }
  const app = render(<ToolRail mounted={mounted} activate={() => {}}
    reservation={{ getSnapshot: () => 68, subscribe: () => () => {} }} />)
  const rail = app.getByRole('navigation', { name: '工程工具栏' })
  expect(rail.style.width).toBe('68px')
  expect(rail.querySelector('style')?.textContent).not.toContain('margin-inline-end')
  expect(rail.querySelector('style')?.textContent).toContain('position:fixed')
})

it('falls back to 54px when no reservation is published', () => {
  const mounted = { getSnapshot: () => 'session-1', subscribe: () => () => {} }
  const app = render(<ToolRail mounted={mounted} activate={() => {}} />)
  expect(app.getByRole('navigation').style.width).toBe('54px')
})

it('offers the order list beside review and manufacture, outside the design group', () => {
  const mounted = { getSnapshot: () => 'session-1', subscribe: () => () => {} }
  const app = render(<ToolRail mounted={mounted} activate={() => {}} />)
  const rail = app.getByRole('navigation', { name: '工程工具栏' })
  const labels = Array.from(rail.querySelectorAll('button')).map(button => button.textContent)
  expect(labels.slice(-3)).toEqual(['评审', '制造', '订单'])
  // Orders is account-scoped, like review and manufacture: it is a page of its
  // own, not a way of looking at a design document.
  expect(rail.querySelector('.ew-tree')?.textContent).not.toContain('订单')
})

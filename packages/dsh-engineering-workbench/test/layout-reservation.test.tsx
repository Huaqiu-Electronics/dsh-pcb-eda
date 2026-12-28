// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { apply } from '../src/client'
import { ToolRail } from '../src/ToolRail'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

it('checks the visible active tab and follows changes inside the shared Design tab', async () => {
  const rightbar = document.createElement('div')
  rightbar.setAttribute('data-rightbar-col', '')
  rightbar.innerHTML = `
    <div data-sidebar-right-session="other" hidden>
      <section data-dockkit-content data-dockkit-pane-active><div class="ew" data-view="orders"></div></section>
    </div>
    <div data-sidebar-right-session="session-1">
      <section data-dockkit-content data-dockkit-pane-active aria-hidden="true"><div class="ew" data-view="review"></div></section>
      <section data-dockkit-content data-dockkit-pane-active><div class="ew" data-view="design">
        <div data-design-tool="schematic"></div>
      </div></section>
    </div>`
  document.body.append(rightbar)
  try {
    const mounted = { getSnapshot: () => 'session-1', subscribe: () => () => {} }
    const app = render(<ToolRail mounted={mounted} activate={() => {}} />)
    const checked = () => app.getAllByRole('button').filter(button => button.hasAttribute('aria-current'))
    expect(checked().map(button => button.dataset.railTool)).toEqual(['schematic'])
    await act(async () => { rightbar.querySelector('[data-design-tool]')!.setAttribute('data-design-tool', 'pcb') })
    expect(checked().map(button => button.dataset.railTool)).toEqual(['pcb'])
    fireEvent.click(app.getByRole('button', { expanded: true }))
    expect(checked()).toEqual([app.getByRole('button', { expanded: false })])

    const [review, design] = rightbar.querySelectorAll('[data-sidebar-right-session="session-1"] section')
    await act(async () => {
      design!.setAttribute('aria-hidden', 'true')
      review!.removeAttribute('aria-hidden')
    })
    expect(checked().map(button => button.dataset.railTool)).toEqual(['review'])
    await act(async () => { review!.setAttribute('aria-hidden', 'true') })
    expect(checked()).toEqual([])
  } finally {
    rightbar.remove()
  }
})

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

it('places DFM check before Fab when native embedding is available', () => {
  const mounted = { getSnapshot: () => 'session-1', subscribe: () => () => {} }
  const app = render(<ToolRail mounted={mounted} activate={() => {}} nativeEmbedding />)
  const rail = app.getByRole('navigation', { name: '工程工具栏' })
  const labels = Array.from(rail.querySelectorAll('button')).map(button => button.textContent)
  expect(labels.slice(-4)).toEqual(['评审', 'DFM', '制造', '订单'])
})

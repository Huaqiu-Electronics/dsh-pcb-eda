// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { apply } from '../src/client'
import { DFM_CHECK_TAB_KIND } from '../../dsh-hardware-ui/src/client/document/contract'
import { DFM_CHECK_TOOL } from '../src/dfm-check-navigation.mjs'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

interface OpenTab {
  readonly sessionId: string
  readonly tabId: string
  readonly kind: string
}

function mount() {
  let active = 'sess-1'
  let nextId = 1
  let tabs: OpenTab[] = []
  const opened: Array<{ kind: string; opts: Record<string, unknown> }> = []
  const closed: string[] = []
  let Header: any
  let headerProps: any
  const ctx = {
    effect: (fn: () => void | (() => void)) => { void fn() },
    get: (name: string) => name === 'hostShell' ? 'desktop' : name === 'nativeEmbedding' ? true : undefined,
    provide: () => {},
    slots: {
      inject: (_key: string, fn: () => unknown) => { fn(); return () => {} },
      register: (spec: Record<string, unknown>, component: unknown) => {
        if (spec.name === 'conversation.session.header.actions' && spec.id === 'engineering-workbench-dfm-check-navigation') {
          Header = component
          headerProps = (spec.inject as () => Record<string, unknown>)()
        }
        return () => {}
      },
    },
    sidebarRightTabs: { register: () => () => {} },
    sidebarRight: {
      mounted: { getSnapshot: () => active, subscribe: () => () => {} },
      openTabs: { getSnapshot: () => tabs },
      openTab: (kind: string, opts: Record<string, unknown>) => {
        opened.push({ kind, opts })
        const replaceTab = opts.replaceTab as string | undefined
        // Single-instance page: `replaceTab` (or the active pane's page) is
        // navigated in place, so the tab count never grows.
        const existing = tabs.find(tab => tab.sessionId === active
          && (replaceTab !== undefined ? tab.tabId === replaceTab : tab.kind === kind))
        if (existing !== undefined) return
        tabs = [...tabs, { sessionId: active, tabId: `tab-${nextId++}`, kind }]
      },
      close: (tabId: string) => { closed.push(tabId); tabs = tabs.filter(tab => tab.tabId !== tabId) },
    },
    sessions: { binding: () => ({}) },
  }
  apply(ctx as never)
  return {
    opened,
    closed,
    tabs: () => tabs,
    setTabs: (next: OpenTab[]) => { tabs = next },
    setActive: (session: string) => { active = session },
    header: (sessionId: string, nodes: unknown[]) =>
      <Header {...headerProps} sessionId={sessionId} useSession={(read: Function) => read({ nodes })} />,
  }
}

function check(overrides: Record<string, unknown> = {}) {
  const result = {
    ok: true,
    status: 'completed',
    source: 'gerber',
    inputPath: 'E:\\ball\\fab\\20261231-1057\\Luma.zip',
    requestId: 'req-1',
    issuedAt: 2000,
    ...overrides,
  }
  return { kind: 'tool-result', call: { name: DFM_CHECK_TOOL }, content: [{ type: 'text', text: JSON.stringify(result) }] }
}

it('opens the checked Gerber in the single embedded DFM tab and deduplicates', () => {
  vi.spyOn(Date, 'now').mockReturnValue(1000)
  const rig = mount()
  const app = render(rig.header('sess-1', []))
  expect(rig.opened).toHaveLength(0)

  // Historical result predating this view is ignored.
  app.rerender(rig.header('sess-1', [check({ issuedAt: 500 })]))
  expect(rig.opened).toHaveLength(0)

  vi.mocked(Date.now).mockReturnValue(3000)
  const first = check()
  app.rerender(rig.header('sess-1', [first]))
  expect(rig.opened).toEqual([{
    kind: DFM_CHECK_TAB_KIND,
    opts: {
      params: {
        path: 'E:\\ball\\fab\\20261231-1057\\Luma.zip',
        source: 'gerber',
        fromAgent: true,
        navigationRevision: 'req-1',
      },
      revealIfOpened: true,
    },
  }])
  // Two projections of the same check and a failed check do not open more tabs.
  app.rerender(rig.header('sess-1', [{ children: [first] }, first, check({ ok: false, requestId: 'req-fail', issuedAt: 3010 })]))
  expect(rig.opened).toHaveLength(1)

  vi.mocked(Date.now).mockReturnValue(4000)
  const second = check({ requestId: 'req-2', issuedAt: 4000, inputPath: 'E:/ball/other.zip' })
  app.rerender(rig.header('sess-1', [first, second]))
  expect(rig.opened).toHaveLength(2)
  expect(rig.opened[1]).toEqual({
    kind: DFM_CHECK_TAB_KIND,
    opts: {
      params: {
        path: 'E:/ball/other.zip',
        source: 'gerber',
        fromAgent: true,
        navigationRevision: 'req-2',
      },
      revealIfOpened: true,
      replaceTab: 'tab-1',
    },
  })
  expect(rig.tabs()).toEqual([{ sessionId: 'sess-1', tabId: 'tab-1', kind: DFM_CHECK_TAB_KIND }])
})

it('passes the published dataset through to the tab so it adopts Gerber without re-exporting', () => {
  vi.spyOn(Date, 'now').mockReturnValue(1000)
  const rig = mount()
  const app = render(rig.header('sess-1', []))
  vi.mocked(Date.now).mockReturnValue(2000)
  const dataset = { datasetId: 'dfm-abc-123', directory: 'C:/cache/dfm/dfm-abc-123' }
  app.rerender(rig.header('sess-1', [check({ issuedAt: 2000, dataset })]))
  expect(rig.opened).toEqual([{
    kind: DFM_CHECK_TAB_KIND,
    opts: {
      params: {
        path: 'E:\\ball\\fab\\20261231-1057\\Luma.zip',
        source: 'gerber',
        fromAgent: true,
        navigationRevision: 'req-1',
        datasetId: 'dfm-abc-123',
        gerberDirectory: 'C:/cache/dfm/dfm-abc-123',
      },
      revealIfOpened: true,
    },
  }])
})

it('closes extra DFM tabs left by an earlier multi-instance layout', () => {
  vi.spyOn(Date, 'now').mockReturnValue(1000)
  const rig = mount()
  rig.setTabs([
    { sessionId: 'sess-1', tabId: 'legacy-1', kind: DFM_CHECK_TAB_KIND },
    { sessionId: 'sess-1', tabId: 'legacy-2', kind: DFM_CHECK_TAB_KIND },
    { sessionId: 'sess-2', tabId: 'other-session', kind: DFM_CHECK_TAB_KIND },
  ])
  const app = render(rig.header('sess-1', []))
  vi.mocked(Date.now).mockReturnValue(2000)
  app.rerender(rig.header('sess-1', [check({ issuedAt: 2000 })]))
  expect(rig.closed).toEqual(['legacy-2'])
  expect(rig.opened[0]?.opts.replaceTab).toBe('legacy-1')
  expect(rig.tabs()).toEqual([
    { sessionId: 'sess-1', tabId: 'legacy-1', kind: DFM_CHECK_TAB_KIND },
    { sessionId: 'sess-2', tabId: 'other-session', kind: DFM_CHECK_TAB_KIND },
  ])
})

it('ignores results from sessions other than the mounted one', () => {
  vi.spyOn(Date, 'now').mockReturnValue(1000)
  const rig = mount()
  const app = render(rig.header('sess-1', []))
  vi.mocked(Date.now).mockReturnValue(2000)
  app.rerender(rig.header('sess-2', [check({ issuedAt: 2000 })]))
  expect(rig.opened).toHaveLength(0)
})

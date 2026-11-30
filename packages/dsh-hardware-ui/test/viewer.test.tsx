// @vitest-environment jsdom
/**
 * The panel as the user meets it: one page — the order form — with no tab strip
 * above it, and a placeholder that says what is missing when there is no board
 * to order.
 *
 * These are DOM assertions rather than screenshots: the shape of the panel is
 * the claim (no navigator, the order form filling the body, one centred
 * placeholder), and it is the part a later refactor would break silently.
 *
 * The order form itself is mocked to a labelled box: this file is about which
 * board the panel hands it and with what intent, not about the form's own
 * markup, which `order-panel.test.tsx` covers.
 */
import { describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

vi.mock('../src/client/order.js', async () => {
  const { createElement } = await import('react')
  return {
    OrderPanel: (props: {
      readonly boardPath: string
      readonly boardTitle: string
      readonly focus?: string
      readonly configured: boolean
    }) => createElement('div', {
      'data-hardware-order': true,
      'data-board': props.boardPath,
      'data-focus': props.focus ?? '',
      'data-configured': String(props.configured),
    }, props.boardTitle),
  }
})

// `act` warns loudly in 18.3 unless the environment opts in.
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { HardwareViewerBody, type HardwareProps } from '../src/client/components.js'
import { COPY } from '../src/client/copy.js'
import type { DiscoveryInfo, HardwareState, ViewerNavigationParams } from '../src/client/model.js'

const EMPTY_DISCOVERY: DiscoveryInfo = { cwd: '/w', projects: [] }

/** A project with a schematic and no board: there is nothing to order. */
const BOARD_LESS: DiscoveryInfo = {
  cwd: '/w',
  projects: [{
    path: '/w/a.kicad_pro', name: 'a',
    schematic: { id: 'schematic:/w/a.kicad_sch', kind: 'schematic', path: '/w/a.kicad_sch', title: 'a.kicad_sch' },
    sheets: [], boards: [], selectionRequired: false,
  }],
  selected: {
    path: '/w/a.kicad_pro', name: 'a',
    schematic: { id: 'schematic:/w/a.kicad_sch', kind: 'schematic', path: '/w/a.kicad_sch', title: 'a.kicad_sch' },
    sheets: [], boards: [], selectionRequired: false,
  },
}

/** A project holding exactly the boards named, with the first one default. */
function project(...paths: readonly string[]): DiscoveryInfo['selected'] {
  const boards = paths.map(path => ({
    id: `pcb:${path}`, kind: 'pcb', path, title: path.split('/').pop() ?? path,
  }))
  return {
    path: '/w/a.kicad_pro', name: 'a',
    schematic: { id: 'schematic:/w/a.kicad_sch', kind: 'schematic', path: '/w/a.kicad_sch', title: 'a.kicad_sch' },
    sheets: [], boards,
    defaultBoard: paths[0] ?? '',
    selectionRequired: false,
  }
}

const BOARD: DiscoveryInfo = { cwd: '/w', projects: [project('/w/a.kicad_pcb') as never], selected: project('/w/a.kicad_pcb') }

function props(state: HardwareState, params: ViewerNavigationParams, configured = false): HardwareProps {
  const noop = (): void => {}
  // The viewer reads the installation from its store, which the mount effect
  // fills; a test that needs a configured KiCad starts with it already there.
  const view: HardwareState = configured
    ? { ...state, installations: { kicad: { configured: true, version: '10.0.7' } } }
    : state
  // Stable snapshots: `useSyncExternalStore` re-renders whenever `getSnapshot`
  // returns a new object, so a fresh literal here would loop forever.
  const snapshot = { status: 'ready', value: { toolchainSetup: 'complete' as const } }
  const form = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    set: async () => true,
  }
  return {
    useStore: <S,>(selector: (snapshot: HardwareState) => S): S => selector(view),
    actions: {
      setActive: noop, setWorkspaceRoot: noop, setDiscovery: noop, selectProject: noop,
      selectArtifact: noop, applyNavigation: noop, setInstallations: noop, setNotice: noop, refresh: noop,
    },
    useTabInfo: () => ({ tab: { id: 'tab1', navigation: { params: params as unknown as Record<string, unknown>, revision: 1 } } }),
    sessionId: 's1',
    useSessions: (selector: (sessions: {
      readonly ids: readonly string[]
      readonly byId: Readonly<Record<string, { readonly cwd?: string }>>
    }) => string | undefined): string | undefined => selector({ ids: ['s1'], byId: { s1: { cwd: '/w' } } }),
    discover: async () => state.discovery ?? EMPTY_DISCOVERY,
    installations: async () => ({ kicad: { configured } }),
    saveInstallation: async () => {},
    configForm: () => form,
    openDestination: noop,
    placeOrder: () => false,
    orderProject: noop,
    openNative: async () => {},
  } as unknown as HardwareProps
}

/**
 * Render the body and return the panel root.
 * @param state - viewer state the fake store answers with.
 * @param params - the navigation the tab record carries.
 * @returns the mounted root and the panel element.
 */
async function mount(state: HardwareState, params: ViewerNavigationParams, configured = false): Promise<{ root: Root; panel: HTMLElement }> {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(<HardwareViewerBody {...props(state, params, configured)} />) })
  const panel = container.querySelector<HTMLElement>('[data-hardware-view="order"]')
  if (panel === null) throw new Error('the viewer body did not render the order page')
  return { root, panel }
}

describe('order page', () => {
  it('is the whole panel: no navigator, no destination tabs', async () => {
    const { root, panel } = await mount(
      { activeDestination: 'order', revision: 1, discovery: BOARD_LESS },
      { destination: 'order', navigationRevision: 1 },
    )
    // The five destinations are gone from the panel; only the order view remains.
    expect(panel.querySelectorAll('[data-destination]')).toHaveLength(0)
    expect(panel.hasAttribute('data-hardware-destinations')).toBe(false)
    // One child only: the body. No chrome row, because there is nothing to
    // choose here — no second project, no board, no notice.
    expect(panel.children).toHaveLength(1)
    expect(panel.firstElementChild?.firstElementChild?.hasAttribute('data-hardware-state')).toBe(true)
    await act(async () => { root.unmount() })
  })

  it('renders the order form for the discovered board, filling the tab', async () => {
    const { root, panel } = await mount(
      {
        activeDestination: 'order', revision: 1, discovery: BOARD,
        pcbPath: '/w/a.kicad_pcb', schematicPath: '/w/a.kicad_sch', workspaceRoot: '/w',
      },
      { destination: 'order', navigationRevision: 1 },
    )
    const order = panel.querySelector<HTMLElement>('[data-hardware-order]')
    expect(order).not.toBeNull()
    // The board being ordered is the page's only subject.
    expect(order?.getAttribute('data-board')).toBe('/w/a.kicad_pcb')
    expect(order?.textContent).toBe('a.kicad_pcb')
    await act(async () => { root.unmount() })
  })

  it('offers the board choice only when the project has more than one', async () => {
    const single = await mount(
      { activeDestination: 'order', revision: 1, discovery: BOARD, pcbPath: '/w/a.kicad_pcb' },
      { destination: 'order', navigationRevision: 1 },
    )
    expect(single.panel.querySelector('select')).toBeNull()
    await act(async () => { single.root.unmount() })

    const two = project('/w/a.kicad_pcb', '/w/b.kicad_pcb')
    const many = await mount(
      {
        activeDestination: 'order', revision: 1,
        discovery: { cwd: '/w', projects: [two as never], selected: two },
        pcbPath: '/w/b.kicad_pcb',
      },
      { destination: 'order', navigationRevision: 1 },
    )
    const select = many.panel.querySelector<HTMLSelectElement>('select')
    expect(select?.getAttribute('aria-label')).toBe(COPY.viewer.boardField)
    expect([...(select?.options ?? [])].map(node => node.value))
      .toEqual(['/w/a.kicad_pcb', '/w/b.kicad_pcb'])
    await act(async () => { many.root.unmount() })
  })

  it('does not carry a Place Order intent to a different board', async () => {
    // The Place Order view asked for PCBA of `a`; the user then picked `b` in
    // the select. Placing automatically now would upload a board nobody chose.
    const two = project('/w/a.kicad_pcb', '/w/b.kicad_pcb')
    const { root, panel } = await mount(
      {
        activeDestination: 'order', revision: 1,
        discovery: { cwd: '/w', projects: [two as never], selected: two },
        pcbPath: '/w/b.kicad_pcb',
      },
      { destination: 'order', path: '/w/a.kicad_pcb', orderKind: 'smt', navigationRevision: 1 },
    )
    const order = panel.querySelector<HTMLElement>('[data-hardware-order]')
    expect(order?.getAttribute('data-board')).toBe('/w/b.kicad_pcb')
    expect(order?.getAttribute('data-focus')).toBe('')
    await act(async () => { root.unmount() })
  })

  it('keeps the intent when the navigation and the page agree on the board', async () => {
    const { root, panel } = await mount(
      { activeDestination: 'order', revision: 1, discovery: BOARD, pcbPath: '/w/a.kicad_pcb' },
      { destination: 'order', path: '/w/a.kicad_pcb', orderKind: 'smt', navigationRevision: 1 },
    )
    expect(panel.querySelector<HTMLElement>('[data-hardware-order]')?.getAttribute('data-focus')).toBe('smt')
    await act(async () => { root.unmount() })
  })
})

describe('empty order page', () => {
  it('centres one placeholder that names what is missing and points at the agent', async () => {
    const { root, panel } = await mount(
      { activeDestination: 'order', revision: 1, discovery: BOARD_LESS },
      { destination: 'order', navigationRevision: 1 },
    )
    const card = panel.querySelector<HTMLElement>('[data-hardware-state="missing"]')
    expect(card).not.toBeNull()
    expect(card?.textContent).toContain(COPY.placeholder.title.order)
    expect(card?.textContent).toContain(COPY.discovery.noBoardToOrder)

    const guidance = card?.querySelector('[data-hardware-guidance]')
    expect(guidance?.textContent).toBe(COPY.placeholder.guide.order)

    // Centred on both axes, which is what the old BOM stage used to miss.
    expect(card?.style.alignItems).toBe('center')
    expect(card?.style.justifyContent).toBe('center')
    await act(async () => { root.unmount() })
  })

  it('tells the user to ask the agent for a project when the workspace has none', async () => {
    const { root, panel } = await mount(
      { activeDestination: 'order', revision: 1, discovery: EMPTY_DISCOVERY },
      { destination: 'order', navigationRevision: 1 },
    )
    const card = panel.querySelector<HTMLElement>('[data-hardware-state="missing"]')
    expect(card?.textContent).toContain(COPY.placeholder.noProject)
    expect(card?.textContent).toContain(COPY.placeholder.title.order)
    await act(async () => { root.unmount() })
  })
})

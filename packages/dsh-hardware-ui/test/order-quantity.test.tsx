// @vitest-environment jsdom
/**
 * The batch the Order page opens at when the Workbench hands the board over.
 *
 * `Quote and order ↗` in the Workbench carries the BOM's assembly quantity in the
 * navigation params. This covers the wiring between that param and the panel the
 * user actually sees: the viewer must hand the count through to the Order panel,
 * which starts its quantity select at it instead of the page's default of 20.
 */
import { describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

vi.mock('@huaqiu/ecad-renderer', () => ({
  renderSchematic: async () => ({ canvas: {}, viewer: {}, dispose: () => {} }),
  renderPcb: async () => ({ canvas: {}, viewer: {}, dispose: () => {} }),
}))
vi.mock('three', () => ({
  AmbientLight: class {}, DirectionalLight: class {}, Color: class {}, Scene: class {},
  Box3: class {}, LoadingManager: class {}, PerspectiveCamera: class {}, Vector3: class {}, WebGLRenderer: class {},
}))
vi.mock('three/addons/loaders/GLTFLoader.js', () => ({ GLTFLoader: class {} }))
vi.mock('three/addons/loaders/VRMLLoader.js', () => ({ VRMLLoader: class {} }))
vi.mock('../src/client/order-page.js', () => ({ openOrderPage: vi.fn() }))
vi.mock('../src/client/transport.js', () => ({
  loadOrderConfig: vi.fn(async () => ({ configured: true, baseUrl: 'https://www.eda.cn', hasToken: true, provider: 'huaqiu' })),
  prepareFabrication: vi.fn(async () => ({
    boardPath: '/w/a.kicad_pcb',
    revision: 'rev1',
    generatedAt: '2026-12-15T00:00:00Z',
    facts: { layers: 2, widthMm: 20, heightMm: 10, thicknessMm: 1.6, minTrackMm: 0.15, minViaDrillMm: 0.3, outerOz: 1 },
    archive: { zipName: 'a-fabrication.zip', zipBytes: 1024, files: [{ name: 'a-F_Cu.gbr', bytes: 512 }] },
    assembly: { positions: 12, bomLines: 7, positionsBytes: 900, bomBytes: 700 },
  })),
  placeOrder: vi.fn(),
  placeSmtOrder: vi.fn(),
  messageOf: (error: unknown): string => (error instanceof Error ? error.message : String(error)),
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { HardwareViewerBody, type HardwareProps } from '../src/client/components.js'
import type { DiscoveryInfo, HardwareState, ViewerNavigationParams } from '../src/client/model.js'

const BOARD = { id: 'pcb:/w/a.kicad_pcb', kind: 'pcb' as const, path: '/w/a.kicad_pcb', title: 'a.kicad_pcb' }
const SCHEMATIC = { id: 'schematic:/w/a.kicad_sch', kind: 'schematic' as const, path: '/w/a.kicad_sch', title: 'a.kicad_sch' }

const PROJECT = {
  path: '/w/a.kicad_pro', name: 'a', schematic: SCHEMATIC, sheets: [], boards: [BOARD], selectionRequired: false,
}
const DISCOVERY: DiscoveryInfo = { cwd: '/w', projects: [PROJECT], selected: PROJECT }

const CONFIGURED = { kicad: { configured: true, version: '10.0.7' } }

function viewerProps(params: ViewerNavigationParams): HardwareProps {
  const noop = (): void => {}
  const state = {
    activeDestination: 'order' as const,
    revision: 1,
    discovery: DISCOVERY,
    installations: CONFIGURED,
    pcbPath: BOARD.path,
    schematicPath: SCHEMATIC.path,
    workspaceRoot: '/w',
  } as unknown as HardwareState
  return {
    useStore: <S,>(selector: (snapshot: HardwareState) => S): S => selector(state),
    actions: {
      setActive: noop, setWorkspaceRoot: noop, setDiscovery: noop, selectProject: noop,
      selectArtifact: noop, applyNavigation: noop, setInstallations: noop, setInstallationsError: noop,
      setNotice: noop, refresh: noop,
    },
    useTabInfo: () => ({ tab: { id: 'tab1', navigation: { params: params as unknown as Record<string, unknown>, revision: 1 } } }),
    sessionId: 's1',
    useSessions: (selector: (sessions: {
      readonly ids: readonly string[]
      readonly byId: Readonly<Record<string, { readonly cwd?: string }>>
    }) => string | undefined): string | undefined => selector({ ids: ['s1'], byId: { s1: { cwd: '/w' } } }),
    discover: async () => DISCOVERY,
    installations: async () => CONFIGURED,
    saveInstallation: async () => {},
    configForm: () => undefined,
    openDestination: noop,
    openNative: async () => {},
  } as unknown as HardwareProps
}

async function mountOrder(params: ViewerNavigationParams): Promise<{ root: Root; panel: HTMLElement }> {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(<HardwareViewerBody {...viewerProps(params)} />) })
  // Settle the order config probe and the package preparation.
  await act(async () => { await Promise.resolve() })
  await act(async () => { await Promise.resolve() })
  const panel = container.querySelector<HTMLElement>('[data-hardware-order]')
  if (panel === null) throw new Error('the order panel did not render')
  return { root, panel }
}

describe('Order page quantity from the Workbench handover', () => {
  it('opens the Order panel at the assembly quantity the navigation carried', async () => {
    const { root, panel } = await mountOrder({ destination: 'order', path: BOARD.path, navigationRevision: 1, assemblyQty: 7 })
    const quantity = panel.querySelector<HTMLSelectElement>('[data-hardware-order-quantity]')!
    expect(quantity.value).toBe('7')
    expect(Array.from(quantity.options).map(option => option.value)).toEqual(['5', '7', '20', '100'])
    await act(async () => { root.unmount() })
  })

  it('keeps the stock default when the navigation carried no batch', async () => {
    const { root, panel } = await mountOrder({ destination: 'order', path: BOARD.path, navigationRevision: 1 })
    const quantity = panel.querySelector<HTMLSelectElement>('[data-hardware-order-quantity]')!
    expect(quantity.value).toBe('20')
    await act(async () => { root.unmount() })
  })
})
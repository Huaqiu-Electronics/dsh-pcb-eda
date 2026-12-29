// @vitest-environment jsdom
/**
 * The installation report is asynchronous: the viewer must keep "checking" and
 * "not configured" apart, so a fresh 3D tab does not flash a false KiCad
 * warning while the Host is still resolving the local installation.
 */
import { describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

vi.mock('../src/client/viewport/mountGlb.js', () => ({
  mountGlb: vi.fn(async () => ({ dispose: () => {} })),
}))
vi.mock('../src/client/transport.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/client/transport.js')>()
  return {
    ...actual,
    // Once KiCad is confirmed, the GLB export may stay pending; the test only
    // cares about the earlier checking/error states.
    prepareBoardGlb: vi.fn(() => new Promise(() => {})),
  }
})

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { HardwareViewerBody, type HardwareProps } from '../src/client/components.js'
import { COPY } from '../src/client/copy.js'
import type { HardwareState, InstallationsInfo, ViewerNavigationParams } from '../src/client/model.js'

const BOARD = { id: 'pcb:/w/a.kicad_pcb', kind: 'pcb', path: '/w/a.kicad_pcb', title: 'a.kicad_pcb' }

function initialState(): HardwareState {
  return {
    activeDestination: '3d',
    revision: 1,
    discovery: {
      cwd: '/w',
      projects: [{
        path: '/w/a.kicad_pro', name: 'a', boards: [BOARD], defaultBoard: BOARD.path, selectionRequired: false,
      }],
      selected: {
        path: '/w/a.kicad_pro', name: 'a', boards: [BOARD], defaultBoard: BOARD.path, selectionRequired: false,
      },
    },
    pcbPath: BOARD.path,
    workspaceRoot: '/w',
  }
}

interface Harness {
  readonly root: Root
  readonly panel: HTMLElement
  readonly resolveInstallations: (info: InstallationsInfo) => void
  readonly rejectInstallations: (error: Error) => void
  readonly rerender: () => Promise<void>
}

async function mountViewer(): Promise<Harness> {
  let state = initialState()
  let settle: { resolve: (info: InstallationsInfo) => void; reject: (error: Error) => void } | undefined
  const installations = (): Promise<InstallationsInfo> => new Promise((resolve, reject) => {
    settle = { resolve, reject }
  })
  const noop = (): void => {}
  const params: ViewerNavigationParams = { destination: '3d', path: BOARD.path, navigationRevision: 1 }
  const props = {
    useStore: <S,>(selector: (snapshot: HardwareState) => S): S => selector(state),
    actions: {
      setActive: noop,
      setWorkspaceRoot: (root: string) => { state = { ...state, workspaceRoot: root } },
      setDiscovery: noop,
      selectProject: noop,
      selectArtifact: noop,
      applyNavigation: noop,
      setInstallations: (info: InstallationsInfo) => { state = { ...state, installations: info } },
      setInstallationsError: (error?: string) => {
        const { installationsError: _previous, ...rest } = state
        state = error === undefined ? rest : { ...rest, installationsError: error }
      },
      setNotice: noop,
      refresh: noop,
    },
    useTabInfo: () => ({ tab: { id: 'tab1', navigation: { params: params as unknown as Record<string, unknown>, revision: 1 } } }),
    sessionId: 's1',
    useSessions: (selector: (sessions: {
      readonly ids: readonly string[]
      readonly byId: Readonly<Record<string, { readonly cwd?: string }>>
    }) => string | undefined): string | undefined => selector({ ids: ['s1'], byId: { s1: { cwd: '/w' } } }),
    discover: async () => state.discovery ?? { cwd: '/w', projects: [] },
    installations,
    saveInstallation: async () => {},
    configForm: () => undefined,
    openDestination: noop,
    openNative: async () => {},
  } as unknown as HardwareProps

  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const rerender = async (): Promise<void> => {
    await act(async () => { root.render(<HardwareViewerBody {...props} />) })
  }
  await rerender()
  const panel = container.querySelector<HTMLElement>('[data-hardware-destination]')
  if (panel === null) throw new Error('the viewer body did not render a panel')
  return {
    root,
    panel,
    resolveInstallations: (info) => { settle?.resolve(info) },
    rejectInstallations: (error) => { settle?.reject(error) },
    rerender,
  }
}

describe('asynchronous installation report', () => {
  it('shows checking instead of a false KiCad warning before the report arrives', async () => {
    const view = await mountViewer()
    expect(view.panel.textContent).toContain(COPY.viewer.kicadChecking)
    expect(view.panel.textContent).not.toContain(COPY.preview.kicadNotConfigured)
    expect(view.panel.textContent).not.toContain(COPY.viewer.kicadMissing)
    expect(view.panel.querySelector('[data-hardware-stage="error"]')).toBeNull()
    await act(async () => { view.root.unmount() })
  })

  it('starts exporting the GLB once the report confirms KiCad', async () => {
    const view = await mountViewer()
    await act(async () => {
      view.resolveInstallations({ kicad: { configured: true, version: '10.0.7' } })
      await Promise.resolve()
    })
    await view.rerender()
    expect(view.panel.textContent).toContain(COPY.viewer.kicadVersion('10.0.7'))
    expect(view.panel.textContent).toContain(COPY.preview.glbExporting)
    expect(view.panel.textContent).not.toContain(COPY.preview.kicadNotConfigured)
    await act(async () => { view.root.unmount() })
  })

  it('reports an explicit unconfigured installation only after the report says so', async () => {
    const view = await mountViewer()
    await act(async () => {
      view.resolveInstallations({ kicad: { configured: false } })
      await Promise.resolve()
    })
    await view.rerender()
    expect(view.panel.textContent).toContain(COPY.preview.kicadNotConfigured)
    expect(view.panel.textContent).toContain(COPY.viewer.kicadMissing)
    await act(async () => { view.root.unmount() })
  })

  it('surfaces a failed installation check rather than calling KiCad unconfigured', async () => {
    const view = await mountViewer()
    await act(async () => {
      view.rejectInstallations(new Error('host unavailable'))
      await Promise.resolve()
      await Promise.resolve()
    })
    await view.rerender()
    expect(view.panel.textContent).toContain(COPY.viewer.kicadCheckFailed)
    expect(view.panel.textContent).toContain(COPY.viewer.installationFailed('host unavailable'))
    expect(view.panel.textContent).not.toContain(COPY.preview.kicadNotConfigured)
    await act(async () => { view.root.unmount() })
  })
})
// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Dfm, type DfmProps } from '../src/Dfm'
import { dfmOwnership } from '../src/dfm-ownership'

interface BridgeMock {
  supported: boolean
  start: ReturnType<typeof vi.fn>
  openGerber: ReturnType<typeof vi.fn>
  setBounds: ReturnType<typeof vi.fn>
  setVisible: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
  status: ReturnType<typeof vi.fn>
}

let bridge: BridgeMock
let datasets: { datasetId: string; directory: string; revision: string }[]
let exportBodies: Record<string, unknown>[]
let releaseIds: string[]
let openResults: { ok: boolean; error?: string }[]
let contextCalls: string[]
let projectBoards: string[]
let selectionBoard: string | undefined

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect
}

function dataset(id: string) {
  const found = datasets.find(item => item.datasetId === id)
  if (found !== undefined) return found
  const created = { datasetId: id, directory: `C:/cache/dfm/${id}`, revision: `rev-${id}` }
  datasets.push(created)
  return created
}

function propsFor(overrides: Partial<DfmProps> & { params?: Record<string, unknown>; visible?: boolean } = {}) {
  const params = overrides.params
  const visible = overrides.visible ?? true
  return {
    sessionId: 's1',
    selectionFor: () => ({ board: selectionBoard }),
    useSessions: (read: (s: { byId: Record<string, { cwd?: string }> }) => string | undefined) =>
      read({ byId: { s1: { cwd: 'C:/ws' } } }),
    useTabInfo: () => ({ tab: { visible, navigation: { params } } }),
    ...overrides,
  } as DfmProps
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
    left: 10, top: 20, width: 800, height: 600, right: 810, bottom: 620, x: 10, y: 20, toJSON: () => ({}),
  }) as DOMRect)

  bridge = {
    supported: true,
    start: vi.fn(async () => ({ ok: true })),
    openGerber: vi.fn(async () => ({ ok: true })),
    setBounds: vi.fn(),
    setVisible: vi.fn(),
    stop: vi.fn(async () => {}),
    status: vi.fn(async () => ({ running: false })),
  }
  ;(window as unknown as { dshDesktop: unknown }).dshDesktop = { dfm: bridge }

  datasets = []
  exportBodies = []
  releaseIds = []
  openResults = []
  contextCalls = []
  projectBoards = ['C:/ws/board.kicad_pcb']
  selectionBoard = undefined

  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { body?: string }) => {
    const url = String(input)
    if (url.startsWith('/api/v1/engineering-workbench/project-context')) {
      contextCalls.push(url)
      return Response.json({
        status: 'ready',
        project: {
          path: 'C:/ws/board.kicad_pro',
          defaultBoard: projectBoards[0],
          boards: projectBoards.map(path => ({ path, name: path.split('/').pop() })),
          selectionRequired: false,
        },
      })
    }
    if (url === '/api/v1/hardware/dfm/export') {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      exportBodies.push(body)
      const inputPath = String(body.inputPath ?? body.path)
      const base = inputPath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? 'g'
      const id = `ds-${datasets.length + 1}-${base}`
      return Response.json({ ok: true, dataset: dataset(id) })
    }
    if (url === '/api/v1/hardware/dfm/release') {
      const body = JSON.parse(String(init?.body)) as { datasetId: string }
      releaseIds.push(body.datasetId)
      return Response.json({ ok: true, released: true })
    }
    throw new Error(`unexpected fetch: ${url}`)
  }))
})

afterEach(async () => {
  cleanup()
  await dfmOwnership.enqueue(async () => {})
  window.sessionStorage.removeItem('huaqiu.dfm.restartRequired')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (window as unknown as { dshDesktop?: unknown }).dshDesktop
})

describe('Dfm workbench view with bundled HQDFM', () => {
  it('shows unavailable without calling export or bridge start when native embedding is absent', async () => {
    delete (window as unknown as { dshDesktop?: unknown }).dshDesktop
    const { container } = render(<Dfm {...propsFor()} />)
    await waitFor(() => expect(container.querySelector('[data-hardware-dfm]')?.getAttribute('data-dfm-phase')).toBe('unavailable'))
    expect(exportBodies).toHaveLength(0)
  })

  it('exports a KiCad board and starts HQDFM with gerberPath and bounds only (no executable)', async () => {
    const { container } = render(<Dfm {...propsFor()} />)
    await waitFor(() => expect(container.querySelector('[data-hardware-dfm]')?.getAttribute('data-dfm-phase')).toBe('ready'))
    expect(exportBodies).toHaveLength(1)
    expect(exportBodies[0]).toMatchObject({ source: 'kicad', path: 'C:/ws/board.kicad_pcb', session: 's1' })
    expect(contextCalls).toHaveLength(1)
    expect(bridge.start).toHaveBeenCalledTimes(1)
    const startArg = bridge.start.mock.calls[0]![0] as Record<string, unknown>
    expect(startArg).toEqual({ gerberPath: datasets[0]!.directory, bounds: expect.any(Object) })
    expect('executable' in startArg).toBe(false)
    expect(bridge.setVisible).toHaveBeenCalledWith(true)
  })

  it('routes AD, Allegro and Gerber hints directly to their source exporters without KiCad board matching', async () => {
    const cases: { params: Record<string, unknown>; source: string }[] = [
      { params: { path: 'C:/ws/AdBoard.PcbDoc' }, source: 'altium' },
      { params: { path: 'C:/ws/allegro.brd' }, source: 'allegro' },
      { params: { path: 'C:/ws/gerber-folder' }, source: 'gerber' },
      { params: { path: 'C:/ws/archive.zip', source: 'gerber' }, source: 'gerber' },
    ]
    for (const item of cases) {
      const view = render(<Dfm {...propsFor({ params: item.params })} />)
      await waitFor(() => expect(view.container.querySelector('[data-hardware-dfm]')?.getAttribute('data-dfm-phase')).toBe('ready'))
      view.unmount()
      await waitFor(() => expect(bridge.stop).toHaveBeenCalledTimes(cases.indexOf(item) + 1))
    }
    expect(exportBodies.map(body => body.source)).toEqual(cases.map(c => c.source))
    expect(contextCalls).toHaveLength(0)
    await waitFor(() => expect(bridge.stop).toHaveBeenCalledTimes(4))
  })

  it('uses a non-KiCad selection when no navigation hint is present', async () => {
    selectionBoard = 'C:/ws/from-selection.brd'
    const { container } = render(<Dfm {...propsFor()} />)
    await waitFor(() => expect(container.querySelector('[data-hardware-dfm]')?.getAttribute('data-dfm-phase')).toBe('ready'))
    expect(exportBodies[0]?.source).toBe('allegro')
    expect(contextCalls).toHaveLength(0)
  })

  it('reloads a running HQDFM with a new dataset, releases the previous one on success and current one on unmount', async () => {
    const view = render(<Dfm {...propsFor({ params: { path: 'C:/ws/first.PcbDoc' } })} />)
    await waitFor(() => expect(view.container.querySelector('[data-hardware-dfm]')?.getAttribute('data-dfm-phase')).toBe('ready'))
    const firstId = datasets[0]!.datasetId

    bridge.status.mockResolvedValueOnce({ running: true })
    view.rerender(<Dfm {...propsFor({ params: { path: 'C:/ws/second.PcbDoc' } })} />)
    await waitFor(() => expect(bridge.openGerber).toHaveBeenCalledWith(datasets[1]?.directory))
    await waitFor(() => expect(releaseIds).toContain(firstId))
    expect(bridge.start).toHaveBeenCalledTimes(1)
    expect(releaseIds).toHaveLength(1)
    const secondId = datasets[1]!.datasetId
    expect(releaseIds).not.toContain(secondId)

    view.unmount()
    await waitFor(() => expect(bridge.stop).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(releaseIds).toContain(secondId))
    expect(releaseIds.filter(id => id === firstId)).toHaveLength(1)
    expect(releaseIds.filter(id => id === secondId)).toHaveLength(1)
  })

  it('hides the previous dataset and requires desktop restart when reload fails', async () => {
    const view = render(<Dfm {...propsFor({ params: { path: 'C:/ws/first.PcbDoc' } })} />)
    await waitFor(() => expect(view.container.querySelector('[data-hardware-dfm]')?.getAttribute('data-dfm-phase')).toBe('ready'))
    const firstId = datasets[0]!.datasetId

    bridge.status.mockResolvedValueOnce({ running: true })
    openResults.push({ ok: false, error: 'reload rejected' })
    bridge.openGerber.mockResolvedValueOnce({ ok: false, error: 'reload rejected' })
    view.rerender(<Dfm {...propsFor({ params: { path: 'C:/ws/second.PcbDoc' } })} />)

    await waitFor(() => expect(view.container.querySelector('[data-dfm-phase="error"]')).not.toBeNull())
    expect(view.container.querySelector('[role="alert"]')?.textContent).toMatch(/Restart the desktop application|重启桌面应用/)
    expect(view.container.querySelector('[data-dfm-retry]')).toBeNull()
    await waitFor(() => expect(releaseIds).toContain(datasets[1]!.datasetId))
    expect(bridge.setVisible).toHaveBeenLastCalledWith(false)
    expect(releaseIds).not.toContain(firstId)
    expect(bridge.stop).toHaveBeenCalledTimes(1)
    expect(bridge.openGerber).toHaveBeenCalledTimes(1)
    expect(bridge.start).toHaveBeenCalledTimes(1)

    view.unmount()
    await waitFor(() => expect(bridge.stop).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(releaseIds).toContain(firstId))
  })

  it('reports the resting bounds while the right sidebar is sliding open', async () => {
    const computed = window.getComputedStyle.bind(window)
    vi.spyOn(window, 'getComputedStyle').mockImplementation(el => {
      if (el instanceof HTMLElement && el.dataset.slide === 'opening') {
        return { transform: 'matrix(1, 0, 0, 1, 1173, 0)', translate: 'none',
          visibility: 'visible', display: 'block' } as CSSStyleDeclaration
      }
      return computed(el)
    })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.dataset.dfmArea !== undefined) {
        return rect(1406, 40, 1173, 800)
      }
      return rect(10, 20, 800, 600)
    })

    const { container } = render(<div data-slide="opening"><Dfm {...propsFor()} /></div>)
    await waitFor(() => expect(container.querySelector('[data-hardware-dfm]')?.getAttribute('data-dfm-phase')).toBe('ready'))
    const startArg = bridge.start.mock.calls[0]![0] as { bounds: Record<string, unknown> }
    expect(startArg.bounds).toMatchObject({ x: 233, y: 40, width: 1173, height: 800 })
    expect(bridge.setBounds).toHaveBeenCalledWith(expect.objectContaining({ x: 233, y: 40 }))
  })

  it('hides without stopping when switching away and releases on unmount', async () => {
    const view = render(<Dfm {...propsFor({ visible: true })} />)
    await waitFor(() => expect(view.container.querySelector('[data-hardware-dfm]')?.getAttribute('data-dfm-phase')).toBe('ready'))
    const id = datasets[0]!.datasetId

    view.rerender(<Dfm {...propsFor({ visible: false })} />)
    await waitFor(() => expect(bridge.setVisible).toHaveBeenLastCalledWith(false))
    expect(bridge.stop).not.toHaveBeenCalled()
    expect(releaseIds).toEqual([])

    view.unmount()
    await waitFor(() => expect(bridge.stop).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(releaseIds).toContain(id))
  })
})

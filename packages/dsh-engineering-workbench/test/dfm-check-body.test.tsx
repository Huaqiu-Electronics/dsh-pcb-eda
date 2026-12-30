// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DfmCheckBody, type DfmCheckBodyProps } from '../src/DfmCheckBody'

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
let exportBodies: Record<string, unknown>[]
let releaseIds: string[]

function propsFor(overrides: Partial<DfmCheckBodyProps> & {
  params?: Record<string, unknown>
  visible?: boolean
  revision?: number
} = {}) {
  const params = overrides.params
  const visible = overrides.visible ?? true
  const revision = overrides.revision ?? 1
  return {
    sessionId: 's1',
    selectionFor: () => ({ board: undefined }),
    useSessions: (read: (s: { byId: Record<string, { cwd?: string }> }) => string | undefined) =>
      read({ byId: { s1: { cwd: 'C:/ws' } } }),
    useTabInfo: () => ({ tab: { visible, navigation: { params, revision } } }),
    ...overrides,
  } as DfmCheckBodyProps
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect
}

function adoptedParams(id: string, path = 'C:/ws/board.kicad_pcb') {
  return {
    path,
    source: 'kicad',
    datasetId: id,
    gerberDirectory: `C:/cache/dfm/${id}`,
  }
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

  exportBodies = []
  releaseIds = []

  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { body?: string }) => {
    const url = String(input)
    if (url === '/api/v1/hardware/dfm/export') {
      exportBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return Response.json({ ok: true, dataset: { datasetId: 'ds-fallback', directory: 'C:/cache/dfm/ds-fallback' } })
    }
    if (url === '/api/v1/hardware/dfm/release') {
      const body = JSON.parse(String(init?.body)) as { datasetId: string }
      releaseIds.push(body.datasetId)
      return Response.json({ ok: true, released: true })
    }
    throw new Error(`unexpected fetch: ${url}`)
  }))
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (window as unknown as { dshDesktop?: unknown }).dshDesktop
})

describe('DfmCheckBody: per-board DFM check tab', () => {
  it('adopts an exported dataset without calling kicad-cli again and releases it on close', async () => {
    const view = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-adopted-1') })} />)
    await waitFor(() => expect(view.container.querySelector('[data-dfm-check-body]')?.getAttribute('data-dfm-phase')).toBe('ready'))
    expect(exportBodies).toHaveLength(0)
    expect(bridge.start).toHaveBeenCalledTimes(1)
    expect((bridge.start.mock.calls[0]![0] as Record<string, unknown>).gerberPath).toBe('C:/cache/dfm/ds-adopted-1')
    expect(releaseIds).toEqual([])

    view.unmount()
    await waitFor(() => expect(releaseIds).toEqual(['ds-adopted-1']))
    // HQDFM stays alive (hidden) for other DFM tabs; Electron main kills it on quit.
    expect(bridge.stop).not.toHaveBeenCalled()
    expect(bridge.setVisible).toHaveBeenCalledWith(false)
  })

  it('releases an adopted dataset when HQDFM rejects it', async () => {
    bridge.start.mockResolvedValueOnce({ ok: false, error: 'bad gerber' })
    const view = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-rejected') })} />)
    await waitFor(() => expect(view.container.querySelector('[data-dfm-check-body]')?.getAttribute('data-dfm-phase')).toBe('error'))
    await waitFor(() => expect(releaseIds).toEqual(['ds-rejected']))
    expect(exportBodies).toHaveLength(0)
  })

  it('reuses the running HQDFM process across multiple adopted DFM tabs', async () => {
    const tab = (id: string, visible: boolean) => <DfmCheckBody {...propsFor({
      visible,
      params: adoptedParams(`ds-${id}`, `C:/ws/${id}.kicad_pcb`),
    })} />
    const first = render(tab('a', true))
    await waitFor(() => expect(first.container.querySelector('[data-dfm-check-body]')?.getAttribute('data-dfm-phase')).toBe('ready'))
    bridge.status.mockResolvedValue({ running: true })
    const second = render(tab('b', true))
    await waitFor(() => expect(bridge.openGerber).toHaveBeenCalledWith('C:/cache/dfm/ds-b'))
    expect(exportBodies).toHaveLength(0)
    expect(bridge.start).toHaveBeenCalledTimes(1)
    expect(bridge.stop).not.toHaveBeenCalled()

    second.unmount()
    await waitFor(() => expect(releaseIds).toContain('ds-b'))
    expect(releaseIds).not.toContain('ds-a')
    expect(bridge.stop).not.toHaveBeenCalled()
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
      if (this.dataset.dfmArea !== undefined) return rect(1406, 40, 1173, 800)
      return rect(10, 20, 800, 600)
    })

    const { container } = render(<div data-slide="opening"><DfmCheckBody {...propsFor({ params: adoptedParams('ds-slide') })} /></div>)
    await waitFor(() => expect(container.querySelector('[data-dfm-check-body]')?.getAttribute('data-dfm-phase')).toBe('ready'))
    const startArg = bridge.start.mock.calls[0]![0] as { bounds: Record<string, unknown> }
    expect(startArg.bounds).toMatchObject({ x: 233, y: 40, width: 1173, height: 800 })
    expect(bridge.setBounds).toHaveBeenCalledWith(expect.objectContaining({ x: 233, y: 40 }))
  })

  it('hides on tab switch and reuses openGerber on re-entry instead of restarting HQDFM', async () => {
    const params = adoptedParams('ds-switch')
    const makeProps = (visible: boolean, revision: number) => propsFor({ params, visible, revision })
    const view = render(<DfmCheckBody {...makeProps(true, 1)} />)
    await waitFor(() => expect(view.container.querySelector('[data-dfm-check-body]')?.getAttribute('data-dfm-phase')).toBe('ready'))

    // Switching away (keepMounted keeps this body mounted, only `visible` flips).
    bridge.status.mockResolvedValue({ running: true })
    view.rerender(<DfmCheckBody {...makeProps(false, 1)} />)
    await waitFor(() => expect(bridge.setVisible).toHaveBeenCalledWith(false))
    expect(bridge.stop).not.toHaveBeenCalled()

    // Switching back: no new process, only `openGerber` on the existing one.
    view.rerender(<DfmCheckBody {...makeProps(true, 2)} />)
    await waitFor(() => expect(bridge.openGerber).toHaveBeenCalledWith('C:/cache/dfm/ds-switch'))
    expect(bridge.start).toHaveBeenCalledTimes(1)
    expect(bridge.stop).not.toHaveBeenCalled()
    expect(exportBodies).toHaveLength(0)
  })
})

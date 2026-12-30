// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DfmCheckBody, type DfmCheckBodyProps } from '../src/DfmCheckBody'
import { Dfm } from '../src/Dfm'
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

afterEach(async () => {
  cleanup()
  await dfmOwnership.enqueue(async () => {})
  window.sessionStorage.removeItem('huaqiu.dfm.restartRequired')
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

  it('reloads A before showing its window when visible check B closes; only the current owner moves the HWND', async () => {
    let current = ''
    let visible = false
    let aX = 10
    let bX = 400
    const shown: string[] = []
    const events: string[] = []
    bridge.start.mockImplementation(async ({ gerberPath }: { gerberPath: string }) => {
      current = gerberPath
      return { ok: true }
    })
    bridge.openGerber.mockImplementation(async (directory: string) => {
      expect(visible).toBe(false)
      events.push(`open:${directory}`)
      current = directory
      return { ok: true }
    })
    bridge.setVisible.mockImplementation((isVisible: boolean) => {
      visible = isVisible
      events.push(`visible:${isVisible}`)
      if (visible) shown.push(current)
    })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return rect(this.closest('[data-test-pane="b"]') ? bX : aX, 20, 300, 600)
    })
    const tab = (id: string) => <div data-test-pane={id}><DfmCheckBody {...propsFor({
      params: adoptedParams(`ds-${id}`, `C:/ws/${id}.kicad_pcb`),
    })} /></div>
    const first = render(tab('a'))
    await waitFor(() => expect(shown).toEqual(['C:/cache/dfm/ds-a']))
    bridge.status.mockResolvedValue({ running: true })
    const second = render(tab('b'))
    await waitFor(() => expect(shown).toEqual(['C:/cache/dfm/ds-a', 'C:/cache/dfm/ds-b']))

    // Both panels listen for transform transitionend, but only B owns the HWND.
    bridge.setBounds.mockClear()
    aX = 30
    bX = 450
    const event = new Event('transitionend')
    Object.defineProperty(event, 'propertyName', { value: 'transform' })
    document.dispatchEvent(event)
    expect(bridge.setBounds).toHaveBeenCalledTimes(1)
    expect(bridge.setBounds).toHaveBeenCalledWith(expect.objectContaining({ x: 450 }))

    let finishReload!: (value: { ok: boolean }) => void
    bridge.openGerber.mockImplementationOnce(async (directory: string) => {
      expect(visible).toBe(false)
      events.push(`open:${directory}`)
      const result = await new Promise<{ ok: boolean }>(resolve => { finishReload = resolve })
      if (result.ok) current = directory
      return result
    })
    second.unmount()
    await waitFor(() => expect(bridge.openGerber).toHaveBeenLastCalledWith('C:/cache/dfm/ds-a'))
    expect(visible).toBe(false)
    expect(shown).toEqual(['C:/cache/dfm/ds-a', 'C:/cache/dfm/ds-b'])
    await act(async () => finishReload({ ok: true }))
    await waitFor(() => expect(shown).toEqual(['C:/cache/dfm/ds-a', 'C:/cache/dfm/ds-b', 'C:/cache/dfm/ds-a']))
    expect(bridge.setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ x: 30 }))
    expect(events.lastIndexOf('open:C:/cache/dfm/ds-a')).toBeLessThan(events.lastIndexOf('visible:true'))
    expect(exportBodies).toHaveLength(0)
    expect(bridge.start).toHaveBeenCalledTimes(1)
    expect(bridge.stop).not.toHaveBeenCalled()
    await waitFor(() => expect(releaseIds).toContain('ds-b'))
    expect(releaseIds).not.toContain('ds-a')
    first.unmount()
    await waitFor(() => expect(releaseIds).toContain('ds-a'))
  })

  it('leaves the HWND hidden if the inherited dataset reload fails', async () => {
    const first = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-a') })} />)
    await waitFor(() => expect(first.container.querySelector('[data-dfm-phase="ready"]')).not.toBeNull())
    bridge.status.mockResolvedValue({ running: true })
    const second = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-b') })} />)
    await waitFor(() => expect(second.container.querySelector('[data-dfm-phase="ready"]')).not.toBeNull())
    bridge.openGerber.mockResolvedValueOnce({ ok: false, error: 'reclaim rejected' })
    bridge.setVisible.mockClear()
    second.unmount()
    await waitFor(() => expect(first.container.querySelector('[data-dfm-phase="error"]')).not.toBeNull())
    expect(bridge.openGerber).toHaveBeenLastCalledWith('C:/cache/dfm/ds-a')
    expect(bridge.setVisible).not.toHaveBeenCalledWith(true)
    expect(bridge.setVisible).toHaveBeenLastCalledWith(false)
  })

  it('serializes native loads when B closes during an in-flight open; stale B cannot show', async () => {
    const first = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-a') })} />)
    await waitFor(() => expect(first.container.querySelector('[data-dfm-phase="ready"]')).not.toBeNull())
    bridge.status.mockResolvedValue({ running: true })
    let finishB!: (value: { ok: boolean }) => void
    bridge.openGerber.mockImplementationOnce(() => new Promise<{ ok: boolean }>(resolve => { finishB = resolve }))
    const second = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-b') })} />)
    await waitFor(() => expect(bridge.openGerber).toHaveBeenCalledWith('C:/cache/dfm/ds-b'))
    bridge.setVisible.mockClear()
    second.unmount()
    expect(bridge.openGerber).toHaveBeenCalledTimes(1)
    expect(bridge.setVisible).not.toHaveBeenCalledWith(true)
    await act(async () => finishB({ ok: true }))
    await waitFor(() => expect(bridge.openGerber).toHaveBeenCalledWith('C:/cache/dfm/ds-a'))
    await waitFor(() => expect(bridge.setVisible).toHaveBeenLastCalledWith(true))
    expect(bridge.setVisible.mock.calls.filter(([visible]) => visible === true)).toHaveLength(1)
    expect(bridge.start).toHaveBeenCalledTimes(1)
  })

  it('waits for the failed host to stop and quarantines the queued owner after an uncorrelated timeout', async () => {
    const first = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-a') })} />)
    await waitFor(() => expect(first.container.querySelector('[data-dfm-phase="ready"]')).not.toBeNull())
    bridge.status.mockResolvedValue({ running: true })
    let finishB!: (result: { ok: boolean; error: string }) => void
    bridge.openGerber.mockImplementationOnce(() => new Promise(resolve => { finishB = resolve }))
    let finishStop!: () => void
    bridge.stop.mockImplementationOnce(async () => {
      await new Promise<void>(resolve => { finishStop = resolve })
      bridge.status.mockResolvedValue({ running: false })
    })
    const second = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-b') })} />)
    await waitFor(() => expect(bridge.openGerber).toHaveBeenCalledWith('C:/cache/dfm/ds-b'))
    second.unmount()
    bridge.setVisible.mockClear()
    await act(async () => finishB({ ok: false, error: "timed out after 1000ms waiting for HQDFM 'gerber-opened'" }))
    await waitFor(() => expect(bridge.stop).toHaveBeenCalledTimes(1))
    expect(bridge.openGerber).toHaveBeenCalledTimes(1)
    expect(bridge.start).toHaveBeenCalledTimes(1)
    expect(bridge.setVisible).not.toHaveBeenCalledWith(true)
    await act(async () => finishStop())
    await waitFor(() => expect(first.container.querySelector('[data-dfm-phase="error"]')).not.toBeNull())
    expect(first.container.querySelector('[role="alert"]')?.textContent).toMatch(/Restart the desktop application|重启桌面应用/)
    expect(first.container.querySelector('[data-dfm-retry]')).toBeNull()
    expect(bridge.openGerber).toHaveBeenCalledTimes(1)
    expect(bridge.start).toHaveBeenCalledTimes(1)
    expect(bridge.setVisible).not.toHaveBeenCalledWith(true)
  })

  it('quarantines a thrown transport failure even when stop fails, and blocks newly opened checks', async () => {
    const first = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-a') })} />)
    await waitFor(() => expect(first.container.querySelector('[data-dfm-phase="ready"]')).not.toBeNull())
    bridge.status.mockResolvedValue({ running: true })
    bridge.openGerber.mockRejectedValueOnce(new Error('IPC disconnected'))
    bridge.stop.mockRejectedValueOnce(new Error('IPC disconnected'))
    const second = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-b') })} />)
    await waitFor(() => expect(second.container.querySelector('[data-dfm-phase="error"]')).not.toBeNull())
    await waitFor(() => expect(first.container.querySelector('[data-dfm-phase="error"]')).not.toBeNull())
    const third = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-c') })} />)
    await waitFor(() => expect(third.container.querySelector('[data-dfm-phase="error"]')).not.toBeNull())
    expect(bridge.openGerber).toHaveBeenCalledTimes(1)
    expect(bridge.start).toHaveBeenCalledTimes(1)
    expect(bridge.stop).toHaveBeenCalledTimes(1)
    expect(bridge.setVisible).toHaveBeenLastCalledWith(false)
    expect(third.container.querySelector('[data-dfm-retry]')).toBeNull()
  })

  it('does not show a superseded but still-visible check when its native open resolves late', async () => {
    const first = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-a') })} />)
    await waitFor(() => expect(first.container.querySelector('[data-dfm-phase="ready"]')).not.toBeNull())
    bridge.status.mockResolvedValue({ running: true })
    let finishB!: (value: { ok: boolean }) => void
    bridge.openGerber.mockImplementationOnce(() => new Promise<{ ok: boolean }>(resolve => { finishB = resolve }))
    const second = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-b') })} />)
    await waitFor(() => expect(bridge.openGerber).toHaveBeenCalledWith('C:/cache/dfm/ds-b'))
    const third = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-c') })} />)
    expect(bridge.openGerber).toHaveBeenCalledTimes(1)
    bridge.setVisible.mockClear()
    await act(async () => finishB({ ok: true }))
    await waitFor(() => expect(third.container.querySelector('[data-dfm-phase="ready"]')).not.toBeNull())
    expect(bridge.openGerber).toHaveBeenLastCalledWith('C:/cache/dfm/ds-c')
    expect(bridge.setVisible.mock.calls.filter(([visible]) => visible === true)).toHaveLength(1)
    expect(second.container.querySelector('[data-dfm-phase="ready"]')).toBeNull()
    expect(releaseIds).not.toContain('ds-b')
  })

  it('releases a document-header adoption even when the check closes before its activation starts', async () => {
    const first = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-a') })} />)
    await waitFor(() => expect(first.container.querySelector('[data-dfm-phase="ready"]')).not.toBeNull())
    bridge.status.mockResolvedValue({ running: true })
    let finishB!: (value: { ok: boolean }) => void
    bridge.openGerber.mockImplementationOnce(() => new Promise<{ ok: boolean }>(resolve => { finishB = resolve }))
    const second = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-b') })} />)
    await waitFor(() => expect(bridge.openGerber).toHaveBeenCalledWith('C:/cache/dfm/ds-b'))
    const third = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-c') })} />)
    third.unmount()
    await act(async () => finishB({ ok: true }))
    await waitFor(() => expect(releaseIds).toContain('ds-c'))
    expect(releaseIds.filter(id => id === 'ds-c')).toHaveLength(1)
    expect(bridge.openGerber).not.toHaveBeenCalledWith('C:/cache/dfm/ds-c')
  })

  it('shares ownership between the workbench destination and a per-board check', async () => {
    const workbench = render(<Dfm {...propsFor({ params: { path: 'C:/ws/a.brd', source: 'allegro' } })} />)
    await waitFor(() => expect(workbench.container.querySelector('[data-dfm-phase="ready"]')).not.toBeNull())
    const workbenchOwner = dfmOwnership.activeOwner
    bridge.status.mockResolvedValue({ running: true })
    const check = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-b') })} />)
    await waitFor(() => expect(check.container.querySelector('[data-dfm-phase="ready"]')).not.toBeNull())
    expect(dfmOwnership.activeOwner).not.toBe(workbenchOwner)
    check.unmount()
    await waitFor(() => expect(bridge.openGerber).toHaveBeenLastCalledWith('C:/cache/dfm/ds-fallback'))
    await waitFor(() => expect(workbench.container.querySelector('[data-dfm-phase="ready"]')).not.toBeNull())
    expect(dfmOwnership.activeOwner).toBe(workbenchOwner)
    expect(exportBodies).toHaveLength(1)
    expect(bridge.stop).not.toHaveBeenCalled()
  })

  it('does not stop the shared process when closing the workbench while a check remains visible', async () => {
    const workbench = render(<Dfm {...propsFor({ params: { path: 'C:/ws/a.brd', source: 'allegro' } })} />)
    await waitFor(() => expect(workbench.container.querySelector('[data-dfm-phase="ready"]')).not.toBeNull())
    bridge.status.mockResolvedValue({ running: true })
    const check = render(<DfmCheckBody {...propsFor({ params: adoptedParams('ds-b') })} />)
    await waitFor(() => expect(check.container.querySelector('[data-dfm-phase="ready"]')).not.toBeNull())
    bridge.setVisible.mockClear()
    workbench.unmount()
    await waitFor(() => expect(releaseIds).toContain('ds-fallback'))
    expect(bridge.stop).not.toHaveBeenCalled()
    expect(bridge.setVisible).not.toHaveBeenCalled()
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

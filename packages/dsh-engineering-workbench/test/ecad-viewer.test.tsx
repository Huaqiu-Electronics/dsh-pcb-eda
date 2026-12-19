// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import * as renderer from '@huaqiu/ecad-renderer'
import { EcadViewer } from '@huaqiu/ecad-renderer'
const core = { pcb: vi.fn(), schematic: vi.fn() }

function viewer() {
  const layer = { name: 'F.Cu', visible: true, opacity: 1, color: { to_css: () => '#f00' } }
  const live = Object.assign(new EventTarget(), {
    layers: {
      in_ui_order: () => [layer], by_name: (name: string) => name === layer.name ? layer : undefined,
      is_any_layer_highlighted: () => false, highlight: vi.fn(),
    },
    painter: { filter_net: null, clear_interactive: vi.fn() },
    draw: vi.fn(), highlight_fp: vi.fn(),
    track_opacity: 1, via_opacity: 1, pad_opacity: 1, zone_opacity: 0.6,
    layer_visibility_ctrl: undefined as undefined | { visibilities: Map<string, boolean> },
  })
  return { live, layer, dispose: vi.fn() }
}

beforeEach(() => {
  core.pcb.mockReset()
  core.schematic.mockReset()
  vi.spyOn(renderer, 'renderPcb').mockImplementation(core.pcb)
  vi.spyOn(renderer, 'renderSchematic').mockImplementation(core.schematic)
  document.documentElement.lang = 'zh-CN'
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('owns canvas, layer controls, property tabs and selection wiring as one component', async () => {
  const board = viewer()
  core.pcb.mockResolvedValue({ viewer: board.live, dispose: board.dispose })
  const view = render(<EcadViewer kind="pcb" data={{}} />)
  await waitFor(() => expect(board.live.layer_visibility_ctrl).toBeDefined())
  fireEvent.click(view.container.querySelector('.ecad-drawer-toggle')!)
  expect(view.getByRole('tab', { name: '属性' })).toBeDefined()
  fireEvent.click(view.container.querySelector('.pcb-panel-eye')!)
  expect(board.layer.visible).toBe(false)
  const parent = { typeId: 'Footprint', reference: 'U1' }
  act(() => board.live.dispatchEvent(new CustomEvent('kicanvas:select', { detail: { item: { typeId: 'Pad', number: '1', parent } } })))
  expect(view.getByRole('tab', { name: '属性' }).getAttribute('aria-selected')).toBe('true')
  expect(view.container.textContent).toContain('Pad')
  expect(view.container.textContent).toContain('U1')
  expect(board.live.layer_visibility_ctrl?.visibilities.get('F.Cu')).toBe(false)
  fireEvent.click(view.getByTitle('这个图元属于该封装，点击查看封装属性'))
  expect(board.live.highlight_fp).toHaveBeenCalledWith(parent)
  view.unmount()
  expect(board.dispose).toHaveBeenCalledTimes(1)
  expect(board.live.layer_visibility_ctrl).toBeUndefined()
})

it('keeps complete viewer instances independent', async () => {
  const first = viewer(), second = viewer()
  core.pcb.mockResolvedValueOnce({ viewer: first.live, dispose: first.dispose })
    .mockResolvedValueOnce({ viewer: second.live, dispose: second.dispose })
  const firstData = {}, secondData = {}
  const view = render(<><EcadViewer kind="pcb" data={firstData} /></>)
  await waitFor(() => expect(first.live.layer_visibility_ctrl).toBeDefined())
  view.rerender(<><EcadViewer kind="pcb" data={firstData} /><EcadViewer kind="pcb" data={secondData} /></>)
  await waitFor(() => { expect(core.pcb).toHaveBeenCalledTimes(2); expect(first.live.layer_visibility_ctrl).toBeDefined(); expect(second.live.layer_visibility_ctrl).toBeDefined() })
  const scenes = view.container.querySelectorAll<HTMLElement>('.ecad-root')
  for (const scene of scenes) fireEvent.click(scene.querySelector('.ecad-drawer-toggle')!)
  fireEvent.click(scenes[0]!.querySelector('.pcb-panel-eye')!)
  act(() => first.live.dispatchEvent(new CustomEvent('kicanvas:select', { detail: { item: { typeId: 'Pad', number: '7' } } })))
  expect(first.layer.visible).toBe(false)
  expect(second.layer.visible).toBe(true)
  expect(within(scenes[0]!).getByRole('tab', { name: '属性' }).getAttribute('aria-selected')).toBe('true')
  expect(within(scenes[1]!).getAllByRole('tab', { name: '层' })[0]!.getAttribute('aria-selected')).toBe('true')
})

it('clears properties and disposes the old canvas when document content changes', async () => {
  const first = viewer(), second = viewer()
  core.pcb.mockResolvedValueOnce({ viewer: first.live, dispose: first.dispose })
    .mockResolvedValueOnce({ viewer: second.live, dispose: second.dispose })
  const view = render(<EcadViewer kind="pcb" data={{}} filePath="/board.kicad_pcb" />)
  await waitFor(() => expect(first.live.layer_visibility_ctrl).toBeDefined())
  fireEvent.click(view.container.querySelector('.ecad-drawer-toggle')!)
  act(() => first.live.dispatchEvent(new CustomEvent('kicanvas:select', { detail: { item: { typeId: 'Footprint', reference: 'OLD1' } } })))
  expect(view.container.textContent).toContain('OLD1')
  view.rerender(<EcadViewer kind="pcb" data={{}} filePath="/board.kicad_pcb" />)
  await waitFor(() => { expect(core.pcb).toHaveBeenCalledTimes(2); expect(second.live.layer_visibility_ctrl).toBeDefined() })
  expect(view.container.textContent).not.toContain('OLD1')
  expect(first.dispose).toHaveBeenCalledTimes(1)
})

it('preserves the source path for a standalone schematic without a project map', async () => {
  const board = viewer()
  core.schematic.mockResolvedValue({ viewer: board.live, dispose: board.dispose })
  render(<EcadViewer kind="schematic" data={{ uuid: 'root' }} filePath="/root.kicad_sch" />)
  await waitFor(() => expect(core.schematic).toHaveBeenCalled())
  expect(core.schematic.mock.calls[0]?.[1]).toMatchObject({ filePath: '/root.kicad_sch', sheetPath: '/root' })
})

it('resets the panel when a complete viewer changes between PCB and schematic', async () => {
  const board = viewer()
  const sheet = viewer()
  core.pcb.mockResolvedValue({ viewer: board.live, dispose: board.dispose })
  core.schematic.mockResolvedValue({ viewer: sheet.live, dispose: sheet.dispose })
  const view = render(<EcadViewer kind="pcb" data={{}} />)
  await waitFor(() => expect(board.live.layer_visibility_ctrl).toBeDefined())
  fireEvent.click(view.container.querySelector('.ecad-drawer-toggle')!)
  view.rerender(<EcadViewer kind="schematic" data={{ uuid: 'root' }} />)
  await waitFor(() => expect(core.schematic).toHaveBeenCalled())
  expect(view.getByRole('tab', { name: '层次' }).getAttribute('aria-selected')).toBe('true')
  expect(view.container.querySelector('.pcb-panel')).toBeNull()
  view.rerender(<EcadViewer kind="pcb" data={{}} />)
  await waitFor(() => expect(core.pcb).toHaveBeenCalledTimes(2))
  expect(view.getAllByRole('tab', { name: '层' })[0]!.getAttribute('aria-selected')).toBe('true')
  expect(view.queryByRole('tab', { name: '层次' })).toBeNull()
})

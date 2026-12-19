// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PcbLeftPanel, PropertiesPanel, HierarchyTree, type BoardViewerLike } from '@huaqiu/ecad-renderer'

afterEach(cleanup)

function board() {
  const layer = { name: 'F.Cu', visible: true, opacity: 1, color: { to_css: () => '#f00' } }
  const viewer = {
    painter: { filter_net: null },
    layers: {
      in_ui_order: () => [layer], by_name: (name: string) => name === layer.name ? layer : undefined,
      highlight: vi.fn(), is_any_layer_highlighted: () => false,
    },
    track_opacity: 1, via_opacity: 1, pad_opacity: 1, zone_opacity: 0.6,
    draw: vi.fn(), set_highlighted_track: vi.fn(),
  } as unknown as BoardViewerLike
  return { layer, viewer }
}

it('changes only the layer belonging to the current viewer instance', () => {
  const first = board()
  const second = board()
  const view = render(<><PcbLeftPanel viewer={first.viewer} nets={[]} /><PcbLeftPanel viewer={second.viewer} nets={[]} /></>)
  const eyes = view.container.querySelectorAll('.pcb-panel-eye')
  expect(eyes).toHaveLength(2)
  fireEvent.click(eyes[0]!)
  expect(first.layer.visible).toBe(false)
  expect(first.viewer.draw).toHaveBeenCalled()
  expect(second.layer.visible).toBe(true)
})

it('displays selected properties and lets the scene select the parent footprint', () => {
  const parent = { typeId: 'Footprint', reference: 'U1' }
  const onSelectRelated = vi.fn()
  const view = render(<PropertiesPanel selectedItem={{ typeId: 'Pad', number: '1', parent }} onSelectRelated={onSelectRelated} />)
  expect(view.container.textContent).toContain('Pad')
  const button = view.container.querySelector('button')!
  fireEvent.click(button)
  expect(onSelectRelated).toHaveBeenCalledWith(parent)
})

it('reports hierarchy navigation without fetching files or selecting missing sheets', () => {
  const onSelect = vi.fn()
  const ready = { sheetPath: '/root', name: 'Root', document: { uuid: 'root' }, missing: false, children: [] }
  const missing = { sheetPath: '/missing', name: 'Missing', missing: true, children: [] }
  const view = render(<HierarchyTree nodes={[ready, missing]} onSelect={onSelect} />)
  fireEvent.click(view.getByText('Root'))
  expect(onSelect).toHaveBeenCalledWith(ready)
  onSelect.mockClear()
  fireEvent.click(view.getByText('Missing'))
  expect(onSelect).not.toHaveBeenCalled()
})

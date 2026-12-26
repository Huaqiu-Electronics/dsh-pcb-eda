// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createPcbReviewHighlighter, type HighlightViewer } from '../src/ecad/pcb-review-highlight'
import { parseBoardText } from '@huaqiu/dsh-kicad-review-core/kicad-parse'

it('paints exact targets, resolves legacy track timestamps and restores the original renderer', () => {
  const board = parseBoardText('(kicad_pcb (version 20240108) (generator pcbnew))')
  const track = { typeId: 'LineSegment', tstamp: '55917F89', layer: 'F.Cu', start: { x: 1, y: 2 }, end: { x: 4, y: 2 } }
  const duplicate = { ...track, start: { x: 4, y: 9 }, end: { x: 8, y: 9 } }
  const via = { typeId: 'Via', uuid: '11111111-2222-3333-4444-555555555555', layers: ['F.Cu', 'B.Cu'] }
  const items = [track, duplicate, via]
  const graphics = { render: vi.fn(), dispose: vi.fn() }
  const baseDraw = vi.fn()
  const color = { r: 1, g: 1, b: 1, a: 1, copy() { return { ...this } } }
  const paintItem = vi.fn()
  const viewer: HighlightViewer = {
    board: { items: () => items, footprints: [], segments: [track, duplicate] },
    painter: { filter_net: 3, painter_for: () => true, paint_item: paintItem },
    renderer: { state: { push: vi.fn(), pop: vi.fn(), matrix: { translate_self: vi.fn(), rotate_self: vi.fn() } },
      start_layer: vi.fn(), end_layer: () => graphics, remove_layer: vi.fn(), line: vi.fn(), polygon: vi.fn() },
    layers: { overlay: { name: ':Overlay', color } }, viewport: { camera: { matrix: {} } }, on_draw: baseDraw,
  }
  const highlight = createPcbReviewHighlighter(viewer, board)!
  const result = highlight([
    { x: 1, y: 2, uuid: '00000000-0000-0000-0000-000055917f89', layer: 'F.Cu' },
    { x: 9, y: 9, uuid: '00000000-0000-0000-0000-000055917f89' },
    { x: 6, y: 4, uuid: via.uuid },
  ])!
  expect(paintItem.mock.calls.map(([, object]) => object)).toEqual([track, via])
  expect([...result.highlighted.keys()]).toEqual([0, 2])
  expect(viewer.painter?.filter_net).toBe(3)
  viewer.on_draw?.()
  expect(baseDraw).toHaveBeenCalledOnce()
  expect(graphics.render).toHaveBeenCalledOnce()
  result.clear()
  expect(viewer.on_draw).toBe(baseDraw)
  expect(graphics.dispose).toHaveBeenCalledOnce()
})

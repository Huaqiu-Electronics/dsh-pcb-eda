import { expect, it, vi } from 'vitest'
import { focusReviewTarget, reviewPage } from '../src/ecad/review-focus'
import type { HierarchyNode } from '../src/ecad/hierarchy'

const target = { uuid: 'part', sheetPath: '/root/two', pin: '37', revision: 'a'.repeat(64) }

it('chooses the exact sheet instance even when two instances use the same document', () => {
  const document = {}
  const node = (sheetPath: string): HierarchyNode => ({ name: sheetPath, sheetPath, document, children: [], missing: false })
  const first = node('/root/one')
  const second = node('/root/two')
  const nodes = [{ ...node('/root'), children: [first, second] }]
  expect(reviewPage(nodes, target, document)).toBe(second)
  expect(reviewPage(nodes, target, {})).toBeUndefined()
})

it('passes the physical pin to the renderer and handles component-only selection', () => {
  const viewer = { show_erc: vi.fn() }
  expect(focusReviewTarget(viewer, target)).toBe(true)
  expect(viewer.show_erc).toHaveBeenCalledWith('part', [{ pin_num: '37', severity: 'warning' }])
  expect(focusReviewTarget(viewer, { ...target, pin: undefined })).toBe(true)
  expect(viewer.show_erc).toHaveBeenLastCalledWith('part', [])
  expect(focusReviewTarget({ zoom_fit_item: vi.fn() }, target)).toBe(false)
})

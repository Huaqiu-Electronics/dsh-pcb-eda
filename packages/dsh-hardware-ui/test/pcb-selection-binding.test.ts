// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { BoardParser } from '@huaqiu/kicad-sexpr-parser'
import { openPcbSelection, type PcbSelectionItem, type PcbSelectionSnapshot } from '../src/client/pcb-selection-binding.js'
import { mountPcbLayerSelector } from '../src/client/pcb-layer-selector.js'
import { FOOTPRINT } from './fixtures/ecad.js'

it('applies a submitted PCB selection to both mounted canvases and stops updates after disposal', async () => {
  const data = new BoardParser().parse('(kicad_pcb (version 20240108) ' + FOOTPRINT + ')').footprints?.[0]
  if (data === undefined) {
    throw new Error('missing footprint in fixture')
  }
  const item: PcbSelectionItem = { kind: 'pcb-footprint', id: 'R1-uuid', reference: 'R1', value: '10k', data }
  const track = new BoardParser().parse(
    '(kicad_pcb (version 20240108) (segment (start 0 0) (end 2 2) (width 0.2) (layer "In1.Cu") (net 0)))',
  ).segments?.[0]
  if (track === undefined) {
    throw new Error('missing track in fixture')
  }
  const items: PcbSelectionItem[] = [item, { kind: 'pcb-track', id: 'track-1', data: track }]
  const scope = { sessionId: 'session-1', boardId: 'main-board' }
  let snapshot: PcbSelectionSnapshot = { scope, selectionRevision: 0, items: [] }
  const listeners = new Set<(next: PcbSelectionSnapshot) => void>()
  const close = vi.fn()
  const activate = vi.fn(async () => {})
  const registerPreview = vi.fn(async () => ({
    scope, activate, close,
    async commit() {
      snapshot = { scope, selectionRevision: 1, items }
      for (const listener of listeners) {
        listener(snapshot)
      }
      return snapshot
    },
    subscribe(listener: (next: PcbSelectionSnapshot) => void) {
      listeners.add(listener)
      listener(snapshot)
      return () => { listeners.delete(listener) }
    },
  }))
  const request = {
    binding: { registerPreview, appendSelectionDraft: vi.fn(async () => {}) },
    sessionId: scope.sessionId,
    resource: 'C:/project/main.kicad_pcb',
  }
  const firstAbort = new AbortController()
  const secondAbort = new AbortController()
  const first = await openPcbSelection(request, firstAbort.signal)
  const second = await openPcbSelection(request, secondAbort.signal)
  const canvas = document.createElement('canvas')
  const firstView = { applySelection: vi.fn(), listItems: () => [item] }
  const secondView = { applySelection: vi.fn(), listItems: () => [item] }
  first?.connect({ selection: firstView }, canvas)
  const mounted = second?.connect({ selection: secondView }, document.createElement('canvas'))
  expect(registerPreview).toHaveBeenCalledWith({ sessionId: scope.sessionId, resource: request.resource })
  canvas.dispatchEvent(new Event('pointerdown'))
  expect(activate).toHaveBeenCalledTimes(1)
  first?.renderOptions.onCommit({ mode: 'replace', items })
  expect(firstView.applySelection).toHaveBeenLastCalledWith(items)
  expect(secondView.applySelection).toHaveBeenLastCalledWith(items)
  expect(mounted?.getSnapshot()?.items[0]?.data).toEqual(data)
  secondAbort.abort()
  first?.renderOptions.onCommit({ mode: 'replace', items })
  expect(secondView.applySelection).toHaveBeenCalledTimes(2)
  expect(close).toHaveBeenCalledTimes(1)
  firstAbort.abort()
  canvas.dispatchEvent(new Event('pointerdown'))
  expect(activate).toHaveBeenCalledTimes(1)
  expect(close).toHaveBeenCalledTimes(2)
})


it('keeps layer visibility and box selection types independent', () => {
  const container = document.createElement('div')
  const setBoxSelectionKinds = vi.fn()
  let view = {
    center: { x: 0, y: 0 }, zoom: 1, rotation: 0,
    layers: new Map([['F.Cu', true], ['In1.Cu', true]]),
  }
  const restoreView = vi.fn((next: typeof view) => { view = next })
  const dispose = mountPcbLayerSelector(container, {
    routing: { setSnapshot: vi.fn(), captureView: () => view, restoreView },
    selection: { setBoxSelectionKinds },
  }, [])
  const toggle = (text: string) =>
    [...container.querySelectorAll('label')].find(label => label.textContent === text)?.querySelector('input')

  const change = (text: string, checked: boolean) => {
    const input = toggle(text)
    if (!input) {
      throw new Error('missing checkbox: ' + text)
    }
    input.checked = checked
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }

  expect(toggle('Footprints')?.checked).toBe(true)
  expect(toggle('Tracks')?.checked).toBe(false)
  change('Tracks', true)
  change('Footprints', false)
  expect(setBoxSelectionKinds).toHaveBeenLastCalledWith(['pcb-track'])
  expect(restoreView).not.toHaveBeenCalled()
  change('In1.Cu', false)
  expect(view.layers.get('In1.Cu')).toBe(false)
  expect(setBoxSelectionKinds).toHaveBeenCalledTimes(2)
  dispose?.()
  expect(container.children).toHaveLength(0)
})

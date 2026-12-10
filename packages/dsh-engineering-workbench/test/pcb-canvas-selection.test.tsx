// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BoardParser } from '@huaqiu/kicad-sexpr-parser'
import { KicadCanvas } from '../src/ecad/KicadCanvas'
import type { MountedPcbSelection, PcbSelectionBinding, PcbSelectionOperation } from '../../dsh-hardware-ui/src/client/pcb-selection-binding'

const { renderPcb } = vi.hoisted(() => ({ renderPcb: vi.fn() }))
vi.mock('@huaqiu/ecad-renderer', () => ({ renderPcb, renderSchematic: vi.fn() }))
vi.mock('../../dsh-hardware-ui/src/client/document/mount', () => ({ waitForLayout: vi.fn() }))
vi.mock('../src/ecad/pcb-picking-fix', () => ({ installPcbPickingFixes: vi.fn() }))
vi.mock('../src/ecad/net-filter', () => ({ installNetDblclickGuard: vi.fn() }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  renderPcb.mockReset()
})

it('registers the project-model PCB canvas for shared selection and releases it on close', async () => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  const setBoxSelectionKinds = vi.fn()
  const applySelection = vi.fn()
  const dispose = vi.fn()
  renderPcb.mockResolvedValue({
    viewer: new EventTarget(),
    selection: { setBoxSelectionKinds, applySelection, listItems: () => [] },
    dispose,
  })
  const scope = { sessionId: 'session', boardId: 'board' }
  const snapshot = { scope, selectionRevision: 1, items: [] }
  const close = vi.fn()
  const unsubscribe = vi.fn()
  const activate = vi.fn(async () => {})
  const commit = vi.fn(async (_operation: PcbSelectionOperation) => snapshot)
  const registerPreview = vi.fn<PcbSelectionBinding['registerPreview']>(async () => ({
    scope, activate, commit, close,
    subscribe(listener) {
      listener(snapshot)
      return unsubscribe
    },
  }))
  const data = new BoardParser().parse('(kicad_pcb (version 20240108))')
  const onPcbSelection = vi.fn<(selection: MountedPcbSelection | undefined) => void>()
  const { unmount } = render(
    <KicadCanvas
      kind="pcb"
      data={data}
      pcbSelection={{
        binding: { registerPreview, appendSelectionDraft: vi.fn() },
        sessionId: scope.sessionId,
        resource: '/lab/main.kicad_pcb',
      }}
      onPcbSelection={onPcbSelection}
      active
    />,
  )

  await waitFor(() => expect(onPcbSelection).toHaveBeenCalledWith(expect.objectContaining({
    getSnapshot: expect.any(Function),
    setBoxSelectionKinds: expect.any(Function),
  })))
  expect(registerPreview).toHaveBeenCalledWith({ sessionId: 'session', resource: '/lab/main.kicad_pcb' })
  expect(renderPcb).toHaveBeenCalledWith(data, expect.objectContaining({
    selection: { onCommit: expect.any(Function) },
  }))
  expect(activate).toHaveBeenCalledOnce()
  expect(applySelection).toHaveBeenCalledWith(snapshot.items)
  onPcbSelection.mock.lastCall?.[0]?.setBoxSelectionKinds?.(['pcb-track'])
  expect(setBoxSelectionKinds).toHaveBeenCalledWith(['pcb-track'])
  const operation = { mode: 'replace', items: [] }
  renderPcb.mock.lastCall?.[1].selection.onCommit(operation)
  expect(commit).toHaveBeenCalledWith(operation)

  unmount()
  expect(onPcbSelection).toHaveBeenLastCalledWith(undefined)
  expect(unsubscribe).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledOnce()
  expect(dispose).toHaveBeenCalledOnce()
})

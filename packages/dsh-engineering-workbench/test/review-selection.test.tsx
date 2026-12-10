// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { Workspace } from '../src/Workbench'
import { loadProjects } from '../../dsh-hardware-ui/src/client/transport'
import { parseEcadSource } from '../../dsh-hardware-ui/src/client/document/mount'
import { FOOTPRINT } from '../../dsh-hardware-ui/test/fixtures/ecad'
import type { MountedPcbSelection, PcbSelectionItem, PcbSelectionSnapshot } from '../../dsh-hardware-ui/src/client/pcb-selection-binding'

const { selection } = vi.hoisted(() => ({ selection: { value: undefined as MountedPcbSelection | undefined } }))
vi.mock('../src/ecad/useProjectModel', () => ({
  useProjectModel: () => ({ loading: false }),
}))
vi.mock('../src/ecad/EcadWorkspace', () => ({
  EcadWorkspace: ({ kind, onPcbSelection }: { kind: string; onPcbSelection?: (mounted?: MountedPcbSelection) => void }) => {
    useEffect(() => {
      if (kind === 'pcb') {
        onPcbSelection?.(selection.value)
      }
      return () => {
        onPcbSelection?.()
      }
    }, [kind, onPcbSelection])
    return null
  },
}))
vi.mock('../../dsh-hardware-ui/src/client/transport', () => ({ loadProjects: vi.fn(), messageOf: String }))
afterEach(cleanup)

it('uses the canvas selection for review changes and adds the complete snapshot to the draft', async () => {
  const board = { id: 'board', kind: 'pcb', title: 'Main', path: '/lab/main.kicad_pcb' }
  const sheet = { id: 'sheet', kind: 'schematic', title: 'Main', path: '/lab/main.kicad_sch' }
  vi.mocked(loadProjects).mockResolvedValue({ projects: [{ name: 'Main', path: '/lab/main.kicad_pro', boards: [board], rootSheet: sheet }] })
  const parsed = parseEcadSource('pcb', '(kicad_pcb (version 20240108) ' + FOOTPRINT + ')')
  const data = 'footprints' in parsed ? parsed.footprints?.[0] : undefined
  if (data === undefined) {
    throw new Error('missing footprint in fixture')
  }
  const item: PcbSelectionItem = { kind: 'pcb-footprint', id: 'u1', reference: 'U1', value: 'MCU', data }
  const snapshot: PcbSelectionSnapshot = { scope: { sessionId: 'session', boardId: 'logical-main' }, selectionRevision: 2, items: [item] }
  const commit = vi.fn()
  const unsubscribe = vi.fn()
  selection.value = {
    activate: vi.fn(),
    commit,
    listItems: () => [item],
    getSnapshot: () => snapshot,
    subscribe(listener) { listener(snapshot); return unsubscribe },
  }
  const draft = vi.fn()
  const appendSelectionDraft = vi.fn(async () => {})
  render(<Workspace
    view="review" session="session" cwd="/lab" selection={{}} open={vi.fn()} draft={draft}
    getPcbSelection={() => ({ registerPreview: vi.fn(), appendSelectionDraft })}
  />)
  const remove = await screen.findByRole('button', { name: '移除 U1' })
  fireEvent.click(remove)
  expect(commit).toHaveBeenCalledWith({ mode: 'remove', items: [{ kind: 'pcb-footprint', id: 'u1' }] })
  const markReviewed = screen.getByRole('button', { name: '将所选标记为已复核' }) as HTMLButtonElement
  fireEvent.click(markReviewed)
  expect(markReviewed.disabled).toBe(true)
  expect(remove.textContent).toContain('已复核')
  fireEvent.click(screen.getByRole('button', { name: '询问助手' }))
  await waitFor(() => expect(appendSelectionDraft).toHaveBeenCalledWith('session', expect.stringContaining('位号：U1'), snapshot))
  expect(draft).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '关闭PCB预览' }))
  expect(screen.queryByRole('button', { name: '移除 U1' })).toBeNull()
  expect(unsubscribe).toHaveBeenCalledOnce()
})

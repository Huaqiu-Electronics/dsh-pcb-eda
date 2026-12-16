// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Workspace } from '../src/Workbench'
import { loadProjectContext } from '../src/context/transport'
import type { ProjectModel } from '../src/ecad/adapters/project-model'
import type { EcadWorkspaceProps } from '../src/ecad/EcadWorkspace'
import { parseBoardText, parseSchematicText } from '../src/ecad/kicad-parse'
import { useProjectModel } from '../src/ecad/useProjectModel'

const factory = vi.hoisted(() => vi.fn(() => ({ clear: vi.fn(), dispose: vi.fn() })))
const pane = vi.hoisted(() => vi.fn(({ path }: EcadWorkspaceProps) => <div>{path}</div>))
vi.mock('@huaqiu/ecad-renderer', () => ({ createCrossProbeMediator: factory }))
vi.mock('../src/ecad/EcadWorkspace', () => ({ EcadWorkspace: pane }))
vi.mock('../src/ecad/useProjectModel', () => ({ useProjectModel: vi.fn() }))
vi.mock('../src/context/transport', async importOriginal => ({
  ...await importOriginal<typeof import('../src/context/transport')>(),
  loadProjectContext: vi.fn(),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const rootSheet = { id: 'sch', kind: 'schematic', title: 'Main', path: '/lab/main.kicad_sch' }
const boards = ['A', 'B'].map(id => ({ id, kind: 'pcb', title: id, path: '/lab/' + id + '.kicad_pcb' }))
const project = { name: 'Main', path: '/lab/main.kicad_pro', rootSheet, boards, defaultBoard: boards[0]!.path }

function setup(sheetFile = 'amp.kicad_sch', duplicate = false) {
  const root = parseSchematicText(`(kicad_sch (uuid "root")
    (sheet (uuid "left") (property "Sheetfile" "${sheetFile}"))
    (sheet (uuid "right") (property "Sheetfile" "${sheetFile}")))`)
  const child = parseSchematicText('(kicad_sch (uuid "amp"))')
  const schematics = new Map([[rootSheet.path, root], ['/lab/amp.kicad_sch', child]])
  if (duplicate) {
    schematics.set('/lab/b/amp.kicad_sch', parseSchematicText('(kicad_sch (uuid "other"))'))
  }
  const model: ProjectModel = {
    projectPath: project.path, name: project.name, entryPath: rootSheet.path, entryKind: 'schematic',
    rootSchPath: rootSheet.path,
    schematics,
    pcbs: new Map(boards.map(board => [board.path, parseBoardText('(kicad_pcb)')])),
    revisions: new Map(), failures: [],
  }
  vi.mocked(useProjectModel).mockReturnValue({ model, loading: false })
  vi.mocked(loadProjectContext).mockResolvedValue({
    sessionId: 's', cwd: '/lab', workspaceId: 'ws', source: 'single-project', status: 'ready',
    projects: [project], project, projectPath: project.path,
  })
  return { root, child }
}

function Tab({ design = false }) {
  return <div data-dockkit-host=""><div data-dockkit-content="">
    <Workspace cwd="/lab" session="s" view={design ? 'design' : 'review'} selection={{}} open={vi.fn()} draft={vi.fn()} />
  </div></div>
}

it('shares a probe between both panes and retains it across closing and reopening one pane', async () => {
  const { root, child } = setup()
  const app = render(<Tab />)
  await screen.findByText(boards[0]!.path)
  expect(factory).toHaveBeenCalledExactlyOnceWith({
    rootUuid: 'root', complete: true,
    sheets: [
      { sheetPath: '/root', document: root },
      { sheetPath: '/root/left', document: child },
      { sheetPath: '/root/right', document: child },
    ],
  })
  const first = factory.mock.results[0]!.value
  expect(pane.mock.calls.slice(-2).every(([props]) => props.crossProbe === first)).toBe(true)
  const left = screen.getByText(rootSheet.path)
  fireEvent.click(screen.getByRole('button', { name: '关闭PCB预览' }))
  fireEvent.click(screen.getByRole('button', { name: '打开PCB预览' }))
  expect(screen.getByText(rootSheet.path)).toBe(left)
  expect(factory).toHaveBeenCalledTimes(1)
  fireEvent.change(screen.getByLabelText('板文件'), { target: { value: boards[1]!.path } })
  expect(first.dispose).toHaveBeenCalledOnce()
  expect(factory).toHaveBeenCalledTimes(2)
  expect(screen.getByText(rootSheet.path)).not.toBe(left)
  app.unmount()
  expect(factory.mock.results[1]!.value.dispose).toHaveBeenCalledOnce()
})

it('isolates two tabs and clears a hidden tab even when it is shown again immediately', async () => {
  setup('missing.kicad_sch')
  const app = render(<><Tab /><Tab /><Tab design /></>)
  await waitFor(() => expect(factory).toHaveBeenCalledTimes(2))
  expect(factory).toHaveBeenCalledWith(expect.objectContaining({ complete: false }))
  const tab = app.container.querySelector<HTMLElement>('[data-dockkit-host]')!
  tab.hidden = true
  tab.hidden = false
  await waitFor(() => expect(factory.mock.results[0]!.value.clear).toHaveBeenCalledOnce())
  expect(factory.mock.results[1]!.value.clear).not.toHaveBeenCalled()
})

it.each(['missing/amp.kicad_sch', 'main.kicad_sch'])('does not invent sheet instances for ambiguous or circular references to %s', async file => {
  const { root } = setup(file, true)
  render(<Tab />)
  await screen.findByText(boards[0]!.path)
  expect(factory).toHaveBeenCalledExactlyOnceWith({
    rootUuid: 'root', complete: false, sheets: [{ sheetPath: '/root', document: root }],
  })
})

// @vitest-environment jsdom
/**
 * The Workbench's Open in KiCad request carries the active project context so
 * the Host can decide whether the packaged project-aware helper applies.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Workspace } from '../src/Workbench'
import type { ProjectContextView } from '../src/context/contract'
import { loadProjectContext } from '../src/context/transport'
import { openArtifact } from '../../dsh-hardware-ui/src/client/transport'

vi.mock('../src/ecad/EcadWorkspace', () => ({ EcadWorkspace: () => null }))
vi.mock('../src/ecad/useProjectModel', () => ({ useProjectModel: () => ({ loading: true }) }))
vi.mock('../src/ecad/useReviewProbe', () => ({
  useReviewProbe: () => ({ drawings: { current: null }, hierarchy: new Map(), crossProbe: vi.fn(), pending: true }),
}))
vi.mock('../../dsh-hardware-ui/src/client/transport', () => ({
  messageOf: (error: unknown) => error instanceof Error ? error.message : String(error),
  openArtifact: vi.fn(async () => undefined), loadArtifactSource: vi.fn(() => new Promise(() => {})),
}))
vi.mock('../src/context/transport', async importOriginal => ({
  ...await importOriginal<typeof import('../src/context/transport')>(),
  loadProjectContext: vi.fn(), selectProject: vi.fn(), locateProject: vi.fn(), browseProject: vi.fn(),
}))
afterEach(() => { cleanup(); vi.clearAllMocks() })

const projectPath = '/lab/controller/Controller.kicad_pro'
const rootSch = '/lab/controller/Controller.kicad_sch'
const childSch = '/lab/controller/power.kicad_sch'
const rootPcb = '/lab/controller/Controller.kicad_pcb'
const otherPcb = '/lab/controller/front-panel.kicad_pcb'

const project = {
  name: 'Controller', path: projectPath,
  rootSheet: { id: 'root', kind: 'schematic', title: 'root', path: rootSch },
  sheets: [
    { id: 'root', kind: 'schematic', title: 'root', path: rootSch },
    { id: 'child', kind: 'schematic', title: 'power', path: childSch },
  ],
  boards: [
    { id: 'root', kind: 'pcb', title: 'root', path: rootPcb },
    { id: 'other', kind: 'pcb', title: 'front-panel', path: otherPcb },
  ],
  defaultBoard: rootPcb,
}

function ready(): ProjectContextView {
  return {
    sessionId: 's', cwd: '/lab', source: 'session', status: 'ready',
    projects: [project], project: project as never, projectPath,
  }
}

function renderDesign(): void {
  vi.mocked(loadProjectContext).mockResolvedValue(ready())
  render(<Workspace cwd="/lab" session="s" view="design" selection={{ project: projectPath }} open={vi.fn()} draft={vi.fn()}/>)
}

function fileSelect(): HTMLSelectElement {
  const select = screen.getAllByRole('combobox').find(element => element.tagName === 'SELECT')
  if (select === undefined) throw new Error('file select not found')
  return select as HTMLSelectElement
}

it('keeps the active project path when a child schematic sheet is displayed', async () => {
  renderDesign()
  await screen.findAllByRole('combobox')
  fireEvent.change(fileSelect(), { target: { value: childSch } })
  fireEvent.click(screen.getByRole('button', { name: /在 KiCad 中打开|Open in KiCad/u }))
  await waitFor(() => expect(openArtifact).toHaveBeenCalledWith({
    application: 'kicad', artifactPath: childSch, projectPath, kind: 'schematic', session: 's',
  }))
})

it('passes the active project path and selected expected board from the PCB tab', async () => {
  renderDesign()
  await screen.findAllByRole('combobox')
  fireEvent.click(screen.getByRole('button', { name: 'PCB' }))
  fireEvent.click(screen.getByRole('button', { name: /在 KiCad 中打开|Open in KiCad/u }))
  await waitFor(() => expect(openArtifact).toHaveBeenCalledWith({
    application: 'kicad', artifactPath: rootPcb, projectPath, kind: 'pcb', session: 's',
  }))
})

it('passes an arbitrary selected board with project context so the Host can keep the direct open', async () => {
  renderDesign()
  await screen.findAllByRole('combobox')
  fireEvent.click(screen.getByRole('button', { name: 'PCB' }))
  fireEvent.change(fileSelect(), { target: { value: otherPcb } })
  fireEvent.click(screen.getByRole('button', { name: /在 KiCad 中打开|Open in KiCad/u }))
  await waitFor(() => expect(openArtifact).toHaveBeenCalledWith({
    application: 'kicad', artifactPath: otherPcb, projectPath, kind: 'pcb', session: 's',
  }))
})
// @vitest-environment jsdom
/**
 * The panel's project-context states (§7, §11.11–§11.21).
 *
 * These tests assert what the panel *shows* for each status the Host can answer
 * and what a click sends back — never which project it thinks is current: the
 * Host owns that.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Workspace } from '../src/Workbench'
import type { ProjectContextView } from '../src/context/contract'
import { loadProjectContext, locateProject, selectProject } from '../src/context/transport'

vi.mock('../src/ecad/EcadWorkspace', () => ({
  EcadWorkspace: ({path}: {path:string}) => <div data-testid="file">{path}</div>,
}))
vi.mock('../../dsh-hardware-ui/src/client/transport', () => ({
  messageOf: (error: unknown) => error instanceof Error ? error.message : String(error),
  loadArtifactSource: vi.fn(() => new Promise(() => {})),
}))
// 只替换网络层：`projectContextWarnings` 保留真实实现，这样“宿主告警 → 本地化句子”
// 的映射本身就是被测内容。
vi.mock('../src/context/transport', async importOriginal => ({
  ...await importOriginal<typeof import('../src/context/transport')>(),
  loadProjectContext: vi.fn(),
  selectProject: vi.fn(),
  locateProject: vi.fn(),
}))
afterEach(cleanup)

type ServerProject = {
  name:string; path:string; boards?:{id:string;kind:string;title:string;path:string}[]
  rootSheet?:{id:string;kind:string;title:string;path:string}
}
const alpha:ServerProject={name:'alpha',path:'/lab/alpha/alpha.kicad_pro',boards:[{id:'a',kind:'pcb',title:'a',path:'/lab/alpha/a.kicad_pcb'}]}
const beta:ServerProject={name:'beta',path:'/lab/beta/beta.kicad_pro',boards:[{id:'b',kind:'pcb',title:'b',path:'/lab/beta/b.kicad_pcb'}]}

function view(overrides:Partial<ProjectContextView>):ProjectContextView {
  return {
    sessionId:'s', cwd:'/lab', workspaceId:'ws', source:'none', status:'none', projects:[alpha],
    ...overrides,
  } as ProjectContextView
}

const panel=(selection:Record<string, unknown> = {}) =>
  <Workspace cwd="/lab" session="s" view="review" selection={selection} open={vi.fn()} draft={vi.fn()}/>

it('shows a deleted project by name and offers to locate it, never a blank selector', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'missing', reason:'projectNotFound', source:'session',
    rememberedPath:'/lab/alpha/gone.kicad_pro', projects:[alpha],
  }))
  render(panel())
  const name = await screen.findByText('gone')
  expect(name.getAttribute('title')).toBe('/lab/alpha/gone.kicad_pro')
  expect(screen.getByRole('button',{name:'定位工程…'})).toBeTruthy()
  expect(screen.getByRole('button',{name:'刷新'})).toBeTruthy()
  expect(screen.queryByLabelText('当前工程')).toBeNull()
  expect(screen.getByRole('status').textContent).toBe('上次使用的工程已不在当前工作区，原路径已保留，请定位或刷新。')
  // 没有任何工程操作被渲染出来——旧路径不会被执行。
  expect(screen.queryAllByTestId('file')).toHaveLength(0)
})

it('shows a renamed project as moved, with the same recovery actions', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'moved', reason:'projectMoved', source:'session',
    rememberedPath:'/lab/alpha/old/main.kicad_pro', projects:[alpha],
  }))
  render(panel())
  expect(await screen.findByRole('status')).toHaveProperty('textContent','上次使用的工程已移动或改名，原路径已保留，请定位或刷新。')
  expect(screen.getByRole('button',{name:'定位工程…'})).toBeTruthy()
})

it('binds a located project and renders it', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'missing', reason:'projectNotFound', source:'session', rememberedPath:'/lab/beta/beta.kicad_pro',
  }))
  vi.mocked(locateProject).mockResolvedValue(view({
    status:'ready', source:'session', project:beta, projectPath:beta.path, projects:[alpha,beta],
  }))
  render(panel())
  fireEvent.click(await screen.findByRole('button',{name:'定位工程…'}))
  expect(await screen.findByTestId('file')).toHaveProperty('textContent','/lab/beta/b.kicad_pcb')
  expect(locateProject).toHaveBeenCalledWith('s','/lab')
})

it('explains an empty workspace and an unreadable one differently', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({ status:'none', reason:'noProjects', projects:[] }))
  const empty=render(panel())
  expect(await screen.findByRole('status')).toHaveProperty('textContent','当前工作区没有可用的 KiCad 工程。')
  empty.unmount()

  vi.mocked(loadProjectContext).mockRejectedValue(new Error('工程发现失败'))
  render(panel())
  expect(await screen.findByRole('alert')).toHaveProperty('textContent','工程发现失败')
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.queryAllByTestId('file')).toHaveLength(0)
})

it('requires an explicit selection among several projects and clears the previous project state', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'ambiguous', reason:'selectionRequired', projects:[alpha,beta],
  }))
  const selection = { project:alpha.path, board:'/lab/alpha/a.kicad_pcb', sheet:'/lab/alpha/a.kicad_sch', reference:'J1', kind:'pcb' }
  vi.mocked(selectProject).mockResolvedValue(view({
    status:'ready', source:'session', project:beta, projectPath:beta.path, projects:[alpha,beta],
  }))
  render(panel(selection))
  const picker = await screen.findByLabelText('当前工程') as HTMLSelectElement
  expect(picker.value).toBe('')
  fireEvent.change(picker,{target:{value:beta.path}})
  expect(await screen.findByTestId('file')).toHaveProperty('textContent','/lab/beta/b.kicad_pcb')
  expect(selectProject).toHaveBeenCalledWith('s',beta.path,'/lab')
  // §4.2：上一个工程的板 / 图页 / 位号 / 模式都不能跟着过来。
  expect(selection).toEqual({ project:beta.path })
})

it('keeps the previous project when the Host refuses the selection', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'ready', source:'session', project:alpha, projectPath:alpha.path, projects:[alpha,beta],
  }))
  vi.mocked(selectProject).mockRejectedValue(new Error('未能保存工程选择，已保留原工程。'))
  const selection = { project:alpha.path }
  render(panel(selection))
  fireEvent.change(await screen.findByLabelText('当前工程'),{target:{value:beta.path}})
  expect(await screen.findByRole('alert')).toHaveProperty('textContent','未能保存工程选择，已保留原工程。')
  expect(screen.getByTestId('file')).toHaveProperty('textContent','/lab/alpha/a.kicad_pcb')
  expect(selection.project).toBe(alpha.path)
})

it('shows a separate notice when only the workspace default could not be written', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'ready', source:'session', project:alpha, projectPath:alpha.path,
    warnings:['the workspace project default was not updated'],
  }))
  render(panel())
  await waitFor(()=>expect(screen.getAllByRole('status').map(el=>el.textContent))
    .toContain('未能更新工作区默认工程（本次会话的选择仍然有效）。'))
  expect(screen.getByTestId('file')).toHaveProperty('textContent','/lab/alpha/a.kicad_pcb')
})

// @vitest-environment jsdom
/**
 * The panel's project-context states (§7, §11.11–§11.21).
 *
 * These tests assert what the panel *shows* for each status the Host can answer
 * and what a click sends back — never which project it thinks is current: the
 * Host owns that.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { projectMatches } from '../src/ProjectSwitcher'
import { Workspace } from '../src/Workbench'
import type { ProjectContextView } from '../src/context/contract'
import { browseProject, loadProjectContext, locateProject, selectProject } from '../src/context/transport'

it('omits projects in hidden directories even when the host lists them', () => {
  const projects = [
    { name: 'main', path: '/lab/main.kicad_pro' },
    { name: 'copy', path: '/lab/.archive/old/copy.kicad_pro' },
    { name: 'backup', path: 'C:\\lab\\.backup\\backup.kicad_pro' },
  ]
  expect(projectMatches(projects, '')).toEqual([projects[0]])
  expect(projectMatches(projects, 'backup')).toEqual([])
})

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
  browseProject: vi.fn(),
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
  <Workspace cwd="/lab" session="s" view="review" selection={selection} open={vi.fn()}/>

/** The browse glyph is the prototype's folder, hidden from assistive names. */
const folderGlyph = (element: Element | null) =>
  element?.querySelector('svg.ew-browse-icon[aria-hidden=true] path')?.getAttribute('d')
const FOLDER_PATH = 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z'

it('falls back to the available projects when the remembered project is missing', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'missing', reason:'projectNotFound', source:'session',
    rememberedPath:'/lab/alpha/gone.kicad_pro', projects:[alpha],
  }))
  vi.mocked(selectProject).mockResolvedValue(view({
    status:'ready', source:'session', project:alpha, projectPath:alpha.path, projects:[alpha],
  }))
  render(panel())
  expect(await screen.findByRole('status')).toHaveProperty('textContent','请选择要查看的工程。')
  const picker = screen.getByLabelText('当前工程') as HTMLInputElement
  expect(picker.value).toBe('')
  expect(picker.getAttribute('placeholder')).toBe('输入以筛选工程')
  expect(screen.queryAllByTestId('file')).toHaveLength(0)
  fireEvent.change(picker,{target:{value:'alpha'}})
  fireEvent.keyDown(picker,{key:'Enter'})
  expect(await screen.findByTestId('file')).toHaveProperty('textContent','/lab/alpha/a.kicad_pcb')
  expect(selectProject).toHaveBeenCalledWith('s',alpha.path,'/lab')
})

it('treats a moved project like any other unselected project', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'moved', reason:'projectMoved', source:'session',
    rememberedPath:'/lab/alpha/old/main.kicad_pro', projects:[alpha,beta],
  }))
  render(panel())
  expect(await screen.findByRole('status')).toHaveProperty('textContent','请选择要查看的工程。')
  expect(screen.getByLabelText('当前工程')).toBeTruthy()
  expect(screen.queryByRole('button',{name:'定位工程…'})).toBeNull()
})

it('reports no KiCad project when the remembered one vanished and none is available', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'missing', reason:'projectNotFound', source:'session',
    rememberedPath:'/lab/alpha/gone.kicad_pro', projects:[],
  }))
  render(panel())
  expect(await screen.findByRole('status')).toHaveProperty('textContent','当前工作区没有可用的 KiCad 工程。')
  expect(screen.getByLabelText('当前工程')).toBeTruthy()
  expect(screen.queryAllByTestId('file')).toHaveLength(0)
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
  // 顶部是可输入过滤的工程行编辑框：空值即“未选择”，输入后回车打开高亮项。
  const picker = await screen.findByLabelText('当前工程') as HTMLInputElement
  expect(picker.value).toBe('')
  expect(picker.getAttribute('placeholder')).toBe('输入以筛选工程')
  fireEvent.change(picker,{target:{value:'beta'}})
  fireEvent.keyDown(picker,{key:'Enter'})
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
  const picker = await screen.findByLabelText('当前工程')
  fireEvent.change(picker,{target:{value:'beta'}})
  fireEvent.keyDown(picker,{key:'Enter'})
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

it('filters projects as you type in the header and opens the highlighted one', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'ready', source:'session', project:alpha, projectPath:alpha.path, projects:[alpha,beta],
  }))
  vi.mocked(selectProject).mockResolvedValue(view({
    status:'ready', source:'session', project:beta, projectPath:beta.path, projects:[alpha,beta],
  }))
  render(panel({ project:alpha.path }))
  const field = await screen.findByLabelText('当前工程')
  // 空值时行编辑框以当前工程为提示，动作按钮就是“刷新”。
  expect(field.getAttribute('placeholder')).toBe('alpha · /lab/alpha/alpha.kicad_pro')
  expect(screen.getByRole('button',{name:'刷新'})).toBeTruthy()
  // 文件夹按钮与输入框共用同一个轮廓。
  const outline = field.parentElement!
  expect(outline.className).toBe('ew-project-field')
  expect(within(outline).getByRole('button',{name:'浏览 .kicad_pro…'})).toBeTruthy()

  fireEvent.change(field,{target:{value:'bet'}})
  const list = await screen.findByRole('listbox',{name:'匹配的工程'})
  expect(within(list).getAllByRole('option').map(option=>option.textContent)).toEqual(['beta/lab/beta/beta.kicad_pro'])
  expect(screen.getByRole('button',{name:'打开'})).toBeTruthy()

  fireEvent.mouseDown(within(list).getByRole('option'))
  fireEvent.click(within(list).getByRole('option'))
  // `alpha` is already on screen, so wait for the bound path to change rather
  // than for a file element to appear.
  await waitFor(()=>expect(screen.getByTestId('file')).toHaveProperty('textContent','/lab/beta/b.kicad_pcb'))
  expect(selectProject).toHaveBeenCalledWith('s',beta.path,'/lab')
  // 打开之后过滤文本清空，字段回到“显示当前工程 / 刷新”。
  expect((screen.getByLabelText('当前工程') as HTMLInputElement).value).toBe('')
  expect(await screen.findByRole('button',{name:'刷新'})).toBeTruthy()
  expect(screen.queryByRole('listbox')).toBeNull()
})

it('lists the workspace projects on focus alone, before anything is typed', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'ready', source:'session', project:alpha, projectPath:alpha.path, projects:[alpha,beta],
  }))
  render(panel({ project:alpha.path }))
  const field = await screen.findByLabelText('当前工程')
  await waitFor(()=>expect(screen.getByTestId('file')).toHaveProperty('textContent','/lab/alpha/a.kicad_pcb'))
  expect(screen.queryByRole('listbox')).toBeNull()

  fireEvent.focus(field)
  const list = await screen.findByRole('listbox',{name:'匹配的工程'})
  // 空值不是“没有可选项”，而是“把工作区里的工程都摆出来”。
  expect(within(list).getAllByRole('option').map(option=>option.textContent))
    .toEqual(['alpha/lab/alpha/alpha.kicad_pro','beta/lab/beta/beta.kicad_pro'])
  expect(field.getAttribute('aria-expanded')).toBe('true')
})

it('opens the option the press lands on even when the press drops the input focus first', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'ready', source:'session', project:alpha, projectPath:alpha.path, projects:[alpha,beta],
  }))
  vi.mocked(selectProject).mockResolvedValue(view({
    status:'ready', source:'session', project:beta, projectPath:beta.path, projects:[alpha,beta],
  }))
  render(panel({ project:alpha.path }))
  const field = await screen.findByLabelText('当前工程')
  fireEvent.focus(field)
  const list = await screen.findByRole('listbox',{name:'匹配的工程'})
  const option = within(list).getAllByRole('option')[1]!

  // Windows 上点击的顺序可能是“先失焦，再 click”：列表不能因为失焦就整个消失，
  // 否则 click 落在空处，回车却仍然能用——这正是报告的缺陷。
  fireEvent.mouseDown(option)
  fireEvent.blur(field,{ relatedTarget: document.body })
  fireEvent.click(option)

  await waitFor(()=>expect(screen.getByTestId('file')).toHaveProperty('textContent','/lab/beta/b.kicad_pcb'))
  expect(selectProject).toHaveBeenCalledWith('s',beta.path,'/lab')
  expect(screen.queryByRole('listbox')).toBeNull()
})

it('dismisses the completion list when the press lands outside the field', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'ready', source:'session', project:alpha, projectPath:alpha.path, projects:[alpha,beta],
  }))
  render(panel({ project:alpha.path }))
  vi.mocked(selectProject).mockClear()
  fireEvent.focus(await screen.findByLabelText('当前工程'))
  expect(await screen.findByRole('listbox',{name:'匹配的工程'})).toBeTruthy()

  fireEvent(document.body,new Event('pointerdown',{ bubbles:true }))
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(selectProject).not.toHaveBeenCalled()
})

it('opens the OS file chooser from the folder button in the field', async () => {
  vi.mocked(browseProject).mockClear()
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'ready', source:'session', project:alpha, projectPath:alpha.path, projects:[alpha,beta],
  }))
  vi.mocked(browseProject).mockResolvedValue(view({
    status:'ready', source:'session', project:beta, projectPath:beta.path, projects:[alpha,beta],
  }))
  render(panel({ project:alpha.path }))
  const field = await screen.findByLabelText('当前工程')
  const folder = within(field.parentElement!).getByRole('button',{name:'浏览 .kicad_pro…'})
  expect(folderGlyph(folder)).toBe(FOLDER_PATH)
  fireEvent.click(folder)
  await waitFor(()=>expect(screen.getByTestId('file')).toHaveProperty('textContent','/lab/beta/b.kicad_pcb'))
  expect(browseProject).toHaveBeenCalledWith('s','/lab')
  // The old dropdown dialog is gone: only the native chooser can appear.
  expect(screen.queryByRole('dialog')).toBeNull()
})

/**
 * 面板外面再包一层 shadow root（宿主或别的封装都可能这么做）时，document 层上的
 * `event.target` 会被重定向成 shadow host：用 `contains` 判断“这次按下在不在字段里”
 * 会对落在选项上的按下答“不在”，列表在 click 之前就被收起来，点击于是完全没有反应。
 * 判定必须走 `composedPath()`。
 */
it('picks an option even when the panel sits behind a shadow boundary', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'ready', source:'session', project:alpha, projectPath:alpha.path, projects:[alpha,beta],
  }))
  vi.mocked(selectProject).mockClear()
  vi.mocked(selectProject).mockResolvedValue(view({
    status:'ready', source:'session', project:beta, projectPath:beta.path, projects:[alpha,beta],
  }))
  const host = document.createElement('div')
  document.body.append(host)
  const shadow = host.attachShadow({ mode:'open' })
  const mount = document.createElement('div')
  shadow.append(mount)
  render(panel({ project:alpha.path }), { container:mount })
  const inside = within(shadow as unknown as HTMLElement)
  const field = await inside.findByLabelText('当前工程')
  fireEvent.focus(field)
  const list = await inside.findByRole('listbox',{ name:'匹配的工程' })
  const option = within(list).getAllByRole('option')[1]!

  // 按下本身不是“点在字段外面”，列表要活着等到 click。
  fireEvent(option,new Event('pointerdown',{ bubbles:true, composed:true }))
  expect(inside.queryByRole('listbox')).not.toBeNull()
  expect(selectProject).not.toHaveBeenCalled()
  fireEvent.mouseDown(option)
  fireEvent.click(option)

  // 只有 click 是选择：按下不选，一次物理按下仍然只开一次工程。
  await waitFor(()=>expect(selectProject).toHaveBeenCalledTimes(1))
  expect(selectProject).toHaveBeenCalledWith('s',beta.path,'/lab')
})

it('picks an option when the platform only delivers the click', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'ready', source:'session', project:alpha, projectPath:alpha.path, projects:[alpha,beta],
  }))
  vi.mocked(selectProject).mockClear()
  vi.mocked(selectProject).mockResolvedValue(view({
    status:'ready', source:'session', project:beta, projectPath:beta.path, projects:[alpha,beta],
  }))
  render(panel({ project:alpha.path }))
  const field = await screen.findByLabelText('当前工程')
  fireEvent.focus(field)
  const list = await screen.findByRole('listbox',{ name:'匹配的工程' })

  // Windows 上激活窗口的那次按下会被系统吃掉，只剩 click。
  fireEvent.click(within(list).getAllByRole('option')[1]!)

  await waitFor(()=>expect(selectProject).toHaveBeenCalledTimes(1))
  expect(selectProject).toHaveBeenCalledWith('s',beta.path,'/lab')
})

/**
 * 选项按下时不改动焦点，输入框因此一直持有焦点：`focus` 不会再来一次，
 * 只靠 `focus` 开列表的字段在选过一次之后就再也打不开，只能靠输入才会响应。
 * 打开必须挂在按下本身上，选择也不能被上一次的记忆挡住——否则“再选同一个工程”
 * 是一次没有任何请求、也没有任何提示的空点击。
 */
it('reopens the list on a press and selects the same project twice', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'ready', source:'session', project:alpha, projectPath:alpha.path, projects:[alpha,beta],
  }))
  vi.mocked(selectProject).mockClear()
  vi.mocked(selectProject).mockResolvedValue(view({
    status:'ready', source:'session', project:beta, projectPath:beta.path, projects:[alpha,beta],
  }))
  render(panel({ project:alpha.path }))
  const field = await screen.findByLabelText('当前工程')
  fireEvent.focus(field)
  let list = await screen.findByRole('listbox',{name:'匹配的工程'})
  fireEvent.click(within(list).getAllByRole('option')[1]!)
  await waitFor(()=>expect(selectProject).toHaveBeenCalledTimes(1))
  expect(screen.queryByRole('listbox')).toBeNull()

  // 没有 focus 事件，没有输入：这一下按下自己就是“打开”。
  fireEvent(field,new Event('pointerdown',{ bubbles:true }))
  list = await screen.findByRole('listbox',{name:'匹配的工程'})
  fireEvent.click(within(list).getAllByRole('option')[1]!)

  await waitFor(()=>expect(selectProject).toHaveBeenCalledTimes(2))
  expect(selectProject).toHaveBeenLastCalledWith('s',beta.path,'/lab')
  expect(screen.queryByRole('listbox')).toBeNull()
})

/**
 * 压在表头上方的面板（ECAD 舞台、宿主表面、抽屉）在表头的堆叠上下文之外，
 * 菜单只要还是表头的后代，就会被它整个盖住：菜单打开了、看起来也对，
 * 可落在选项上的按下其实落在压层上——按下判成“点在字段外面”，列表被收起，
 * 后面那个 click 什么也没碰到，于是没有任何请求。菜单必须挂在表头之外。
 */
it('keeps the list out of the header and un-dismissed when the press is on it', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'ready', source:'session', project:alpha, projectPath:alpha.path, projects:[alpha,beta],
  }))
  render(panel({ project:alpha.path }))
  const field = await screen.findByLabelText('当前工程')
  fireEvent.focus(field)
  const list = await screen.findByRole('listbox',{name:'匹配的工程'})
  // 不在字段里，也不在表头的堆叠上下文里。
  expect(list.parentNode).toBe(document.body)
  expect(field.parentElement!.contains(list)).toBe(false)

  // 菜单已经不在字段里了，“点在字段里”的判定必须把菜单本身也算进去，
  // 否则按下菜单就被当成“点了外面”，列表在 click 之前就没了。
  fireEvent(list,new Event('pointerdown',{ bubbles:true }))
  expect(screen.queryByRole('listbox')).not.toBeNull()
})

it('shows the list as a popover in the top layer, placed from the field', async () => {
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'ready', source:'session', project:alpha, projectPath:alpha.path, projects:[alpha,beta],
  }))
  const show = vi.fn()
  const hide = vi.fn()
  const proto = HTMLElement.prototype as unknown as { showPopover?: () => void; hidePopover?: () => void }
  proto.showPopover = show
  proto.hidePopover = hide
  try {
    render(panel({ project:alpha.path }))
    fireEvent.focus(await screen.findByLabelText('当前工程'))
    const list = await screen.findByRole('listbox',{ name:'匹配的工程' })
    // 顶层的显示与命中测试：菜单不再和面板里的任何层比 z-index。
    expect(list.getAttribute('popover')).toBe('manual')
    await waitFor(()=>expect(show).toHaveBeenCalledTimes(1))
    // 顶层里包含块是视口，所以位置必须由字段的矩形给出，而不是 CSS 百分比。
    expect(list.style.insetBlockStart).toMatch(/^-?\d+(\.\d+)?px$/)
    expect(list.style.insetInlineStart).toMatch(/^-?\d+(\.\d+)?px$/)
    cleanup()
    expect(hide).toHaveBeenCalled()
  } finally {
    proto.showPopover = undefined
    proto.hidePopover = undefined
  }
})

/** The OS file-explorer entrypoints of the project picker (prototype §3). */
it('offers a file-explorer entrypoint in the field and binds what the Host returns', async () => {
  vi.mocked(browseProject).mockClear()
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'ready', source:'session', project:alpha, projectPath:alpha.path, projects:[alpha,beta],
  }))
  vi.mocked(browseProject).mockResolvedValue(view({
    status:'ready', source:'session', project:beta, projectPath:beta.path, projects:[alpha,beta],
  }))
  render(panel({ project:alpha.path }))
  const folder = await screen.findByRole('button',{ name:'浏览 .kicad_pro…' })
  expect(folderGlyph(folder)).toBe(FOLDER_PATH)
  fireEvent.click(folder)
  await waitFor(()=>expect(screen.getByTestId('file')).toHaveProperty('textContent','/lab/beta/b.kicad_pcb'))
  expect(browseProject).toHaveBeenCalledWith('s','/lab')
})

it('places the entrypoint in the completion list and in the field', async () => {
  vi.mocked(browseProject).mockClear()
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'ready', source:'session', project:alpha, projectPath:alpha.path, projects:[alpha,beta],
  }))
  vi.mocked(browseProject).mockResolvedValue(view({
    status:'ready', source:'session', project:beta, projectPath:beta.path, projects:[alpha,beta],
  }))
  render(panel({ project:alpha.path }))
  const field = await screen.findByLabelText('当前工程')
  fireEvent.focus(field)
  const list = await screen.findByRole('listbox',{ name:'匹配的工程' })
  // The action is not one of the projects, so arrow-key navigation never lands on it.
  expect(within(list).getAllByRole('option')).toHaveLength(2)
  const option = within(list).getByText('在文件资源管理器中选择 .kicad_pro 文件…').closest('li')
  expect(folderGlyph(option)).toBe(FOLDER_PATH)
  fireEvent.click(within(list).getByText('在文件资源管理器中选择 .kicad_pro 文件…'))
  expect(browseProject).toHaveBeenCalledWith('s','/lab')
  expect(screen.queryByRole('listbox')).toBeNull()

  expect(folderGlyph(await screen.findByRole('button',{ name:'浏览 .kicad_pro…' }))).toBe(FOLDER_PATH)
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('reports a cancelled file dialog without changing the project', async () => {
  vi.mocked(browseProject).mockClear()
  vi.mocked(loadProjectContext).mockResolvedValue(view({
    status:'ready', source:'session', project:alpha, projectPath:alpha.path, projects:[alpha,beta],
  }))
  vi.mocked(browseProject).mockRejectedValue(new Error('未选择工程位置。'))
  render(panel({ project:alpha.path }))
  const field = await screen.findByLabelText('当前工程')
  fireEvent.click(within(field.parentElement!).getByRole('button',{ name:'浏览 .kicad_pro…' }))
  expect(await screen.findByRole('alert')).toHaveProperty('textContent','未选择工程位置。')
  expect(screen.getByTestId('file')).toHaveProperty('textContent','/lab/alpha/a.kicad_pcb')
})

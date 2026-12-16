// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Workspace } from '../src/Workbench'
import type { ProjectContextView } from '../src/context/contract'
import { loadProjectContext, locateProject, selectProject } from '../src/context/transport'
import { loadArtifactSource } from '../../dsh-hardware-ui/src/client/transport'
import type { SchematicFocusRequest } from '../src/ecad/review-focus'
import type { PcbFocusRequest } from '../src/ecad/pcb-review-focus'

// 画布本身换成只回显文件路径的桩：这一组测试验的是 Workbench 的选择 / 导航逻辑，
// 不涉及真实工程读取。原先这里桩的是 `Drawings`，现在画布是 `EcadWorkspace`。
vi.mock('../src/ecad/EcadWorkspace', () => ({
  EcadWorkspace: ({path, reviewFocus, pcbFocus}: {path:string; reviewFocus?:SchematicFocusRequest; pcbFocus?:PcbFocusRequest}) =>
    <div data-testid="file" data-focus={reviewFocus?.pin} data-points={pcbFocus?.points.length}>{path}</div>,
}))
vi.mock('../../dsh-hardware-ui/src/client/transport', () => ({
  messageOf: String,
  // `useProjectModel` 会用它拉工程文件；挂起即可，画布已经被上面的桩替换
  loadArtifactSource: vi.fn(() => new Promise(() => {})),
}))
// 工程上下文来自宿主（会话事件 + 工作区偏好），这里只桩掉网络层：面板拿到什么
// 就渲染什么，不自己决定哪个工程是当前的。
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
function contextOf(project:ServerProject, projects:ServerProject[] = [project], cwd = '/lab'):ProjectContextView {
  return {
    sessionId:'s', cwd, workspaceId:'ws', source:'single-project', status:'ready',
    projects, project, projectPath:project.path,
  }
}

it('locates a reviewed board and submits the currently selected PCB', async () => {
  const alpha={id:'a',kind:'pcb',title:'A',path:'/lab/a.kicad_pcb'}
  const beta={id:'b',kind:'pcb',title:'B',path:'/lab/b.kicad_pcb'}
  const project={name:'PCB',path:'/lab/main.kicad_pro',boards:[alpha,beta]}
  const revision='a'.repeat(64)
  vi.mocked(loadProjectContext).mockResolvedValue(contextOf(project))
  vi.mocked(loadArtifactSource).mockImplementation((path,options)=>options?.expectedRevision
    ? Promise.resolve({path,kind:'pcb',bytes:0,text:'',revision}) : new Promise(()=>{}))
  const sendPcbReview=vi.fn().mockResolvedValue(undefined)
  const props={ view:'review' as const, selection:{}, cwd:'/lab', session:'s', open:vi.fn(), draft:vi.fn(), sendPcbReview }
  const app=render(<Workspace {...props}/>)
  expect((await screen.findByRole<HTMLButtonElement>('button',{name:'PCB 评审'})).disabled).toBe(true)
  const nav={view:'review' as const,project:project.path,path:beta.path,requestId:'pcb-target',
    pcbFocus:{revision,points:[{x:15,y:26,layer:'F.Cu'}]}}
  app.rerender(<Workspace {...props} nav={nav}/>)
  await waitFor(()=>expect(screen.getByText(beta.path).getAttribute('data-points')).toBe('1'))
  fireEvent.click(screen.getByRole('button',{name:'PCB 评审'}))
  expect(sendPcbReview).toHaveBeenCalledExactlyOnceWith('s',beta.path,project.path)
  await screen.findByText('已发送到当前对话。')
  app.rerender(<Workspace {...props} nav={{...nav,requestId:'stale',pcbFocus:{...nav.pcbFocus,revision:'b'.repeat(64)}}}/>)
  await screen.findByText('PCB 版本与检查结果不一致，请重新检查后再定位。')
  expect(screen.getByText(beta.path).getAttribute('data-points')).toBe(null)
})

it('starts a review of the root sheet from a child sheet and lets a failed submission be retried', async () => {
  const rootSheet={id:'root',kind:'schematic',title:'Main',path:'/lab/main.kicad_sch'}
  const child={id:'child',kind:'schematic',title:'Child',path:'/lab/child.kicad_sch'}
  const project={name:'Main',path:'/lab/main.kicad_pro',rootSheet,sheets:[child]}
  vi.mocked(loadProjectContext).mockResolvedValue(contextOf(project))
  let rejectSubmission!: (error:Error)=>void
  const sendReview=vi.fn().mockImplementationOnce(()=>new Promise<void>((_,reject)=>{rejectSubmission=reject}))
    .mockResolvedValueOnce(undefined)
  render(<Workspace view="review" selection={{}} cwd="/lab" session="s" open={vi.fn()} draft={vi.fn()}
    sendReview={sendReview} nav={{view:'review',path:child.path,requestId:'select-child'}}/>)
  const start=screen.getByRole<HTMLButtonElement>('button',{name:'原理图评审'})
  expect(start.disabled).toBe(true)
  await screen.findByText(child.path)
  expect(start.disabled).toBe(false)
  expect(sendReview).not.toHaveBeenCalled()
  fireEvent.click(start)
  expect(screen.getByRole<HTMLButtonElement>('button',{name:'正在发送…'}).disabled).toBe(true)
  fireEvent.click(start)
  expect(sendReview).toHaveBeenCalledExactlyOnceWith('s',rootSheet.path)
  rejectSubmission(new Error('Host rejected the request'))
  expect((await screen.findByRole('alert')).textContent).toContain('Host rejected the request')
  fireEvent.click(start)
  await screen.findByText('已发送到当前对话。')
  expect(sendReview).toHaveBeenCalledTimes(2)
})

it('waits for the chosen board when a rail 3D request has no default board', async () => {
  const boards=['Main','Power'].map(name=>({id:name,kind:'pcb',title:name,path:'/lab/'+name+'.kicad_pcb'}))
  const project={name:'Robot',path:'/lab/Robot.kicad_pro',boards}
  vi.mocked(loadProjectContext).mockResolvedValue(contextOf(project))
  const open=vi.fn()
  render(<Workspace cwd="/lab" session="robot" view="design" selection={{}} open={open} draft={vi.fn()}
    nav={{view:'design',designTool:'3d',requestId:'open-board'}}/>)
  await screen.findByText('请选择要在 3D 中查看的板文件。')
  expect(open).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('板文件'),{target:{value:boards[1]!.path}})
  expect(open).toHaveBeenCalledExactlyOnceWith('robot','hardware-engineering',{
    destination:'3d',path:boards[1]!.path,projectPath:project.path,
  })
})

it('opens the schematic first, keeps board 3D navigation and navigates to the requested PCB', async () => {
  const board={id:'pcb',kind:'pcb',title:'Main',path:'/lab/main.kicad_pcb'}
  const sheet={id:'sch',kind:'schematic',title:'Main',path:'/lab/main.kicad_sch'}
  const project={name:'Main',path:'/lab/main.kicad_pro',boards:[board],rootSheet:sheet}
  vi.mocked(loadProjectContext).mockResolvedValue(contextOf(project))
  const props={view:'design' as const,selection:{},cwd:'/lab',session:'s',open:vi.fn(),draft:vi.fn()}
  const app=render(<Workspace {...props}/>)
  await screen.findByText(sheet.path)
  expect(Array.from(app.container.querySelectorAll('.ew-tools button')).slice(0,4).map(el=>el.textContent))
    .toEqual(['原理图','PCB','板级 3D ↗','在 KiCad 中打开 ↗'])
  fireEvent.click(screen.getByRole('button',{name:'板级 3D ↗'}))
  expect(props.open).toHaveBeenCalledWith('s','hardware-engineering',{destination:'3d',path:board.path,projectPath:project.path})
  expect(screen.queryByRole('button',{name:'结构件'})).toBeNull()
  app.rerender(<Workspace {...props} nav={{view:'design',path:board.path,requestId:'pcb'}}/>)
  await screen.findByText(board.path)
  expect(screen.queryByLabelText('选择模型')).toBeNull()
})

it('closes individual review drawings, releases both panes, and reopens only an explicitly requested file', async () => {
  const board={id:'board',kind:'pcb',title:'A',path:'/lab/A.kicad_pcb'}
  const sheet={id:'sheet',kind:'schematic',title:'A',path:'/lab/A.kicad_sch'}
  const project={name:'A',path:'/lab/A.kicad_pro',boards:[board],rootSheet:sheet}
  vi.mocked(loadProjectContext).mockResolvedValue(contextOf(project))
  const props={view:'review' as const,selection:{},cwd:'/lab',session:'s',open:vi.fn(),draft:vi.fn()}
  const app=render(<Workspace {...props}/>)
  const pcb=await screen.findByText(board.path)
  const schematic=screen.getByText(sheet.path)
  fireEvent.click(screen.getByRole('button',{name:'关闭PCB预览'}))
  expect(pcb.isConnected).toBe(false)
  expect(screen.getByText(sheet.path)).toBe(schematic)
  fireEvent.click(screen.getByRole('button',{name:'关闭原理图预览'}))
  expect(screen.queryAllByTestId('file')).toHaveLength(0)
  expect(app.container.querySelector('.ew-main')?.hasAttribute('hidden')).toBe(true)
  fireEvent.click(screen.getByRole('button',{name:'打开原理图预览'}))
  expect(screen.getByText(sheet.path)).not.toBe(schematic)
  fireEvent.click(screen.getByRole('button',{name:'关闭原理图预览'}))
  const nav={view:'review' as const,path:board.path,requestId:'new'}
  app.rerender(<Workspace {...props} nav={nav}/>)
  expect(await screen.findByText(board.path)).not.toBe(pcb)
  expect(screen.queryByText(sheet.path)).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'关闭PCB预览'}))
  app.rerender(<Workspace {...props} nav={{...nav}}/>)
  expect(screen.queryAllByTestId('file')).toHaveLength(0)
})

it('opens the named file and component inside the current project and keeps them after a missing target', async () => {
  function project(name:string) {
    const stem = '/lab/'+name+'/'
    const file = (kind:string, filename:string) => ({id:filename,kind,title:filename,path:stem+filename})
    return {name,path:stem+name+'.kicad_pro',boards:[file('pcb','main.kicad_pcb')],rootSheet:file('schematic','circuit.kicad_sch')}
  }
  const beta = project('beta')
  vi.mocked(loadProjectContext).mockResolvedValue(contextOf(beta,[project('alpha'),beta]))
  const props = {view:'review' as const,selection:{},cwd:'/lab',session:'session1',open:vi.fn(),draft:vi.fn()}
  const initial = {view:'review' as const, path:'beta/main.kicad_pcb',reference:'U3',requestId:'1'}
  const app = render(<Workspace {...props} nav={initial}/>)
  await waitFor(()=>expect(screen.getAllByTestId('file')).toHaveLength(2))
  expect(screen.getAllByTestId('file').map(el=>el.textContent)).toEqual(['/lab/beta/circuit.kicad_sch','/lab/beta/main.kicad_pcb'])
  expect((screen.getByLabelText('位号') as HTMLInputElement).value).toBe('U3')
  // 同一工程内的相对文件名没有歧义：工程已经确定，文件只能属于它。
  app.rerender(<Workspace {...props} nav={{view:'review',path:'main.kicad_pcb',requestId:'2'}}/>)
  await waitFor(()=>expect(screen.queryByRole('alert')).toBeNull())
  expect(screen.getAllByTestId('file')[1]!.textContent).toBe('/lab/beta/main.kicad_pcb')
  app.rerender(<Workspace {...props} nav={{view:'review',path:'missing.kicad_pcb',requestId:'3'}}/>)
  expect(await screen.findByRole('alert')).toHaveProperty('textContent','当前工作区未找到指定文件或工程。')
  expect(screen.getByRole('region',{name:'评审'})).toBeTruthy()
  expect(screen.getAllByTestId('file')[1]!.textContent).toBe('/lab/beta/main.kicad_pcb')
})

it('refuses a navigation request that belongs to another project instead of switching', async () => {
  const alpha={name:'alpha',path:'/lab/alpha/alpha.kicad_pro',boards:[{id:'a',kind:'pcb',title:'a',path:'/lab/alpha/a.kicad_pcb'}]}
  const beta={name:'beta',path:'/lab/beta/beta.kicad_pro',boards:[{id:'b',kind:'pcb',title:'b',path:'/lab/beta/b.kicad_pcb'}]}
  vi.mocked(loadProjectContext).mockResolvedValue(contextOf(alpha,[alpha,beta]))
  const props={view:'review' as const,selection:{},cwd:'/lab',session:'s',open:vi.fn(),draft:vi.fn()}
  render(<Workspace {...props} nav={{view:'review',project:beta.path,path:beta.boards[0]!.path,requestId:'x'}}/>)
  expect(await screen.findByRole('alert')).toHaveProperty('textContent','该请求属于另一个工程，请先在工程选择器中选择它。')
  // 选择仍停在原来的工程上。
  expect(screen.getAllByTestId('file').map(el=>el.textContent)).toEqual(['/lab/alpha/a.kicad_pcb'])
})

function crossProjectReview() {
  const sheet = (name: string) => ({ id:name, kind:'schematic', title:name, path:`C:/lab/${name}/${name}.kicad_sch` })
  const current = { name:'4324', path:'C:/lab/4324/4324.kicad_pro', rootSheet:sheet('4324') }
  const target = { name:'Thermal_Camera', path:'C:/lab/Thermal_Camera/Thermal_Camera.kicad_pro', rootSheet:sheet('Thermal_Camera') }
  const archived = { ...target, path:'C:/lab/archive/Thermal_Camera.kicad_pro', rootSheet:sheet('archive') }
  const projects = [current, archived, target]
  const revision = 'a'.repeat(64)
  const uuid = '11111111-2222-3333-4444-555555555555'
  const nav = {
    view:'review' as const, requestId:'review-1', reference:'SW7',
    project:target.path.toLowerCase().replaceAll('/', '\\'),
    path:target.rootSheet.path.toLowerCase().replaceAll('/', '\\'),
    schematicFocus:{ uuid, pin:'2', sheetPath:`/${uuid}`, revision, switchProject:true as const },
  }
  const props = { view:'review' as const, selection:{}, cwd:'C:/lab', session:'s', open:vi.fn(), draft:vi.fn() }
  vi.mocked(selectProject).mockReset()
  vi.mocked(loadArtifactSource).mockImplementation((path, options) => options?.expectedRevision
    ? Promise.resolve({ path, kind:'schematic', bytes:0, text:'', revision })
    : new Promise(() => {}))
  return { current, target, projects, nav, props }
}

it('switches to the exact reviewed project automatically and resumes the latest pin', async () => {
  const { current, target, projects, nav, props } = crossProjectReview()
  vi.mocked(loadProjectContext).mockResolvedValue(contextOf(current, projects, props.cwd))
  let finish!: (view:ProjectContextView)=>void
  vi.mocked(selectProject).mockImplementation(() => new Promise(resolve => { finish=resolve }))
  const app = render(<Workspace {...props} nav={nav}/>)
  await screen.findByText('正在切换到 Thermal_Camera 并定位…')
  expect(screen.getByTestId('file').textContent).toBe(current.rootSheet.path)
  expect(selectProject).toHaveBeenCalledExactlyOnceWith('s',target.path,props.cwd)
  expect(screen.queryByRole('button',{name:'切换到 Thermal_Camera 并定位'})).toBeNull()

  const latest = {...nav,requestId:'review-2',schematicFocus:{...nav.schematicFocus,pin:'3'}}
  app.rerender(<Workspace {...props} nav={latest}/>)
  finish(contextOf(target,projects,props.cwd))
  await waitFor(() => expect(screen.getByText(target.rootSheet.path).getAttribute('data-focus')).toBe('3'))
  expect(screen.queryByRole('button',{name:'切换到 Thermal_Camera 并定位'})).toBeNull()
  expect(selectProject).toHaveBeenCalledTimes(1)

  app.unmount()
  render(<Workspace {...props} nav={latest}/>)
  await screen.findByText(current.rootSheet.path)
  expect(selectProject).toHaveBeenCalledTimes(1)
})

it('offers a manual retry if an automatic ERC switch fails', async () => {
  const { current, target, projects, nav, props } = crossProjectReview()
  const projectList = contextOf(current,projects,props.cwd)
  vi.mocked(loadProjectContext).mockResolvedValue({
    ...projectList, status:'ambiguous', source:'none', project:undefined, projectPath:undefined,
  })
  vi.mocked(selectProject).mockRejectedValueOnce(new Error('Project selection failed'))
    .mockResolvedValueOnce(contextOf(target,projects,props.cwd))
  render(<Workspace {...props} nav={nav}/>)
  expect((await screen.findByRole('alert')).textContent).toContain('Project selection failed')
  expect(selectProject).toHaveBeenCalledTimes(1)
  expect(screen.queryByTestId('file')).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'切换到 Thermal_Camera 并定位'}))
  await waitFor(() => expect(screen.getByText(target.rootSheet.path).getAttribute('data-focus')).toBe('2'))
  expect(selectProject).toHaveBeenCalledTimes(2)
})

it('does not offer a project switch for a sheet outside the requested project', async () => {
  const { current, projects, nav, props } = crossProjectReview()
  vi.mocked(loadProjectContext).mockResolvedValue(contextOf(current,projects,props.cwd))
  render(<Workspace {...props} nav={{...nav,path:current.rootSheet.path}}/>)
  await screen.findByRole('alert')
  expect(screen.queryByRole('button',{name:/切换到/})).toBeNull()
  expect(selectProject).not.toHaveBeenCalled()
  expect(screen.getByTestId('file').textContent).toBe(current.rootSheet.path)
})

it.each(['review', 'design'] as const)('verifies the revision before focusing the target sheet in %s', async view => {
  const rootSheet = { id:'root', kind:'schematic', title:'Main', path:'/lab/main.kicad_sch' }
  const child = { id:'child', kind:'schematic', title:'Child', path:'/lab/child.kicad_sch' }
  const project = { name:'Main', path:'/lab/main.kicad_pro', rootSheet, sheets:[child] }
  vi.mocked(loadProjectContext).mockResolvedValue(contextOf(project))
  const revision = 'a'.repeat(64)
  const uuid = '11111111-2222-3333-4444-555555555555'
  vi.mocked(loadArtifactSource).mockImplementation((_path, options) => options?.expectedRevision
    ? Promise.resolve({ path: child.path, kind:'schematic', bytes:0, text:'', revision })
    : new Promise(() => {}))
  const nav = {
    view, ...(view === 'design' ? { designTool:'schematic' as const } : {}), project:project.path, path:child.path, requestId:'review-1',
    reference:'U2',
    schematicFocus:{ uuid, pin:'37', sheetPath:`/${uuid}/${uuid}`, revision },
  }
  const props = {view,selection:{},cwd:'/lab',session:'s',open:vi.fn(),draft:vi.fn()}
  const app = render(<Workspace {...props} nav={nav}/>)
  await waitFor(() => {
    expect(screen.getByText(child.path).getAttribute('data-focus')).toBe('37')
  })
  expect(loadArtifactSource).toHaveBeenCalledWith(child.path, expect.objectContaining({ expectedRevision:revision, session:'s' }))
  expect(screen.queryByText('当前已读 PCB 中未找到此位号。')).toBeNull()
  app.rerender(<Workspace {...props} nav={{...nav, requestId:'stale', schematicFocus:{...nav.schematicFocus, revision:'b'.repeat(64)}}}/>)
  await screen.findByText('原理图版本与检查结果不一致，请重新检查后再定位。')
  expect(screen.getByText(child.path).getAttribute('data-focus')).toBe(null)
})

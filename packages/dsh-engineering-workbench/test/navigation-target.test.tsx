// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Workspace } from '../src/Workbench'
import { loadProjects } from '../../dsh-hardware-ui/src/client/transport'

vi.mock('../src/Drawings', () => ({
  Drawing: ({path}: {path:string}) => <div data-testid="file">{path}</div>,
}))
vi.mock('../../dsh-hardware-ui/src/client/transport', () => ({
  loadProjects: vi.fn(), messageOf: String,
}))
afterEach(cleanup)

it('opens the schematic first, keeps board 3D navigation and returns from mechanical preview to the requested PCB', async () => {
  const board={id:'pcb',kind:'pcb',title:'Main',path:'/lab/main.kicad_pcb'}
  const sheet={id:'sch',kind:'schematic',title:'Main',path:'/lab/main.kicad_sch'}
  const project={name:'Main',path:'/lab/main.kicad_pro',boards:[board],rootSheet:sheet}
  vi.mocked(loadProjects).mockResolvedValue({projects:[project]})
  const props={view:'design' as const,selection:{},cwd:'/lab',session:'s',open:vi.fn(),draft:vi.fn()}
  const app=render(<Workspace {...props}/>)
  await screen.findByText(sheet.path)
  expect(Array.from(app.container.querySelectorAll('.ew-tools button')).slice(0,4).map(el=>el.textContent))
    .toEqual(['原理图','PCB','板级 3D ↗','结构件'])
  fireEvent.click(screen.getByRole('button',{name:'板级 3D ↗'}))
  expect(props.open).toHaveBeenCalledWith('s','hardware-engineering',{destination:'3d',path:board.path,projectPath:project.path})
  fireEvent.click(screen.getByRole('button',{name:'结构件'}))
  expect(screen.getByLabelText('选择模型').getAttribute('accept')).toContain('.stl')
  expect(screen.queryByRole('button',{name:'在 KiCad 中打开 ↗'})).toBeNull()
  app.rerender(<Workspace {...props} nav={{view:'design',path:board.path,requestId:'pcb'}}/>)
  await screen.findByText(board.path)
  expect(screen.queryByLabelText('选择模型')).toBeNull()
})

it('closes individual review drawings, releases both panes, and reopens only an explicitly requested file', async () => {
  const board={id:'board',kind:'pcb',title:'A',path:'/lab/A.kicad_pcb'}
  const sheet={id:'sheet',kind:'schematic',title:'A',path:'/lab/A.kicad_sch'}
  const project={name:'A',path:'/lab/A.kicad_pro',boards:[board],rootSheet:sheet}
  vi.mocked(loadProjects).mockResolvedValue({cwd:'/lab',projects:[project]})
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

it('opens the named project, file and component and retains them after an ambiguous or missing target', async () => {
  function project(name:string) {
    const stem = '/lab/'+name+'/'
    const file = (kind:string, filename:string) => ({id:filename,kind,title:filename,path:stem+filename})
    return {name,path:stem+name+'.kicad_pro',boards:[file('pcb','main.kicad_pcb')],rootSheet:file('schematic','circuit.kicad_sch')}
  }
  vi.mocked(loadProjects).mockResolvedValue({cwd:'/lab',projects:[project('alpha'),project('beta')]})
  const props = {view:'review' as const,selection:{},cwd:'/lab',session:'session1',open:vi.fn(),draft:vi.fn()}
  const initial = {view:'review' as const, path:'beta/main.kicad_pcb',reference:'U3',requestId:'1'}
  const app = render(<Workspace {...props} nav={initial}/>)
  await waitFor(()=>expect(screen.getAllByTestId('file')).toHaveLength(2))
  expect(screen.getAllByTestId('file').map(el=>el.textContent)).toEqual(['/lab/beta/circuit.kicad_sch','/lab/beta/main.kicad_pcb'])
  expect((screen.getByLabelText('位号') as HTMLInputElement).value).toBe('U3')
  app.rerender(<Workspace {...props} nav={{view:'review',path:'main.kicad_pcb',requestId:'2'}}/>)
  expect(await screen.findByRole('alert')).toHaveProperty('textContent','多个工程匹配，请指定完整路径。')
  app.rerender(<Workspace {...props} nav={{view:'review',path:'missing.kicad_pcb',requestId:'3'}}/>)
  expect(await screen.findByRole('alert')).toHaveProperty('textContent','当前工作区未找到指定文件或工程。')
  expect(screen.getByRole('region',{name:'评审'})).toBeTruthy()
  expect(screen.getAllByTestId('file')[1].textContent).toBe('/lab/beta/main.kicad_pcb')
})

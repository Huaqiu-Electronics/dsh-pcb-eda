// @vitest-environment jsdom
/**
 * 文档 body 的"工程还是单文件"判定。
 *
 * 这组用例锁两件事：候选路径怎么推、问谁、拿到什么算命中；命中之后是不是真的
 * 换成工程视图（以及文件不在工程里时退回去）。`data-ecad-project`/`data-ecad-view`
 * 是判定结果唯一的可观察面，画布本身由 EcadWorkspace 自己的用例负责。
 */
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const host = vi.hoisted(() => ({ loadProjects: vi.fn(), buildProjectModel: vi.fn() }))
const drawn: Record<string, unknown>[] = []

// 画布只在拿到 bytes 且容器有尺寸时才挂，这里给的是 text 内容，不会碰到渲染器；
// 仍然桩掉，免得为了一个判定测试把 WebGL 资源拉进来。
vi.mock('@huaqiu/ecad-renderer', async importOriginal => ({ ...await importOriginal<typeof import('@huaqiu/ecad-renderer')>(),
  renderSchematic: vi.fn(), renderPcb: vi.fn(), renderFootprint: vi.fn(), renderSymbol: vi.fn(),
}))
vi.mock('../../dsh-hardware-ui/src/client/transport', () => ({
  loadProjects: host.loadProjects,
  messageOf: String,
  loadArtifactSource: vi.fn(() => new Promise(() => {})),
}))
vi.mock('../src/ecad/adapters/project-model', () => ({ buildProjectModel: host.buildProjectModel }))
// 层次树与画布不是这个文件的契约，换成可记录的空实现。
vi.mock('../src/ecad/hierarchy', () => ({ buildHierarchy: () => [] }))
vi.mock('../src/ecad/EcadWorkspace', () => ({
  EcadWorkspace: (props: Record<string, unknown>) => { drawn.push(props); return null },
}))

import { EcadProjectBody, type EcadProjectBodyProps } from '../src/document/EcadProjectBody'

const SESSION = 'session-1'
const CONTROLLER = new AbortController()

function props(absolutePath: string | undefined): EcadProjectBodyProps {
  return {
    sessionId: SESSION,
    resourceAddress: 'dsh-resource://file/session/session-1/video.kicad_sch',
    content: { kind: 'text', text: '', pages: [], eof: true },
    wrap: false,
    scrollportRef: () => {},
    addResource: () => {},
    setResources: () => {},
    useTabInfo: () => ({ tab: { id: 'tab-1', signal: CONTROLLER.signal } }),
    useResource: () => ({ value: absolutePath === undefined ? {} : { absolutePath } }),
    kind: 'schematic',
  }
}

/** Host 的一个回答：命中的工程路径，或"没有这个工程"。 */
function answer(projectPath?: string) {
  return projectPath === undefined
    ? { cwd: '/lab', projects: [], issue: { code: 'missing-project', message: 'no such project' } }
    : { cwd: '/lab', projects: [{ path: projectPath, name: 'video' }] }
}

/** 一个只关心"哪些文件在模型里"的工程模型。 */
function model(files: readonly string[]) {
  return {
    projectPath: '/lab/video.kicad_pro',
    name: 'video',
    entryPath: files[0] ?? '',
    entryKind: 'schematic',
    rootSchPath: files[0],
    schematics: new Map(files.map(file => [file, {}])),
    pcbs: new Map<string, unknown>(),
    revisions: new Map<string, string>(),
    failures: [],
  }
}

function phase(element: HTMLElement): string | null {
  return element.querySelector('[data-ecad-project]')?.getAttribute('data-ecad-project') ?? null
}

function viewOf(element: HTMLElement): string | null {
  return element.querySelector('[data-ecad-view]')?.getAttribute('data-ecad-view') ?? null
}

beforeEach(() => {
  host.loadProjects.mockReset()
  host.buildProjectModel.mockReset()
  // 默认读不完：不显式给模型的用例都停在单文件预览上。
  host.buildProjectModel.mockReturnValue(new Promise(() => {}))
  drawn.length = 0
})

afterEach(cleanup)

it('asks the host only for the same-named sibling project', async () => {
  host.loadProjects.mockResolvedValue(answer('E:\\lab\\video.kicad_pro'))
  const view_ = render(<EcadProjectBody {...props('E:\\lab\\video.kicad_sch')} />)

  await waitFor(() => { expect(phase(view_.container)).toBe('project') })
  expect(host.loadProjects).toHaveBeenCalledTimes(1)
  expect(host.loadProjects).toHaveBeenCalledWith(undefined, 'E:\\lab\\video.kicad_pro', SESSION)
})

it('shows no preview while the answer is in flight, so no sheet note flashes', () => {
  host.loadProjects.mockReturnValue(new Promise(() => {}))
  const view_ = render(<EcadProjectBody {...props('/lab/video.kicad_sch')} />)

  expect(phase(view_.container)).toBe('checking')
  // 工程可能成立，这时挂扁平预览会让"本图引用 N 个子图…"闪一下才消失
  expect(viewOf(view_.container)).toBe('loading')
  expect(view_.container.querySelector('[data-ecad-preview]')).toBeNull()
  expect(host.buildProjectModel).not.toHaveBeenCalled()
})

it('also keeps the flat preview hidden while the project model is loading', async () => {
  host.loadProjects.mockResolvedValue(answer('/lab/video.kicad_pro'))
  const view_ = render(<EcadProjectBody {...props('/lab/video.kicad_sch')} />)

  await waitFor(() => { expect(host.buildProjectModel).toHaveBeenCalled() })
  expect(viewOf(view_.container)).toBe('loading')
  expect(view_.container.querySelector('[data-ecad-preview]')).toBeNull()
  expect(drawn).toHaveLength(0)
})

it('falls back when the host does not know that project', async () => {
  host.loadProjects.mockResolvedValue(answer())
  const view_ = render(<EcadProjectBody {...props('/lab/video.kicad_sch')} />)

  await waitFor(() => { expect(phase(view_.container)).toBe('none') })
  expect(viewOf(view_.container)).toBe('preview')
  expect(host.buildProjectModel).not.toHaveBeenCalled()
})

it('treats a project at another path as no project', async () => {
  // 同名文件的兄弟工程必须就是 Host 确认的那个；换了一个工程就不是"同名工程"
  host.loadProjects.mockResolvedValue(answer('/lab/other.kicad_pro'))
  const view_ = render(<EcadProjectBody {...props('/lab/video.kicad_sch')} />)

  await waitFor(() => { expect(phase(view_.container)).toBe('none') })
})

it('compares paths with the platform rules, not with string equality', async () => {
  // Host 回的是规范化过的全小写斜杠路径，文档 tab 拿到的是原始大小写反斜杠
  host.loadProjects.mockResolvedValue(answer('e:/lab/video.kicad_pro'))
  const view_ = render(<EcadProjectBody {...props('E:\\lab\\video.kicad_sch')} />)

  await waitFor(() => { expect(phase(view_.container)).toBe('project') })
})

it('switches to the project view once the model holds this document', async () => {
  host.loadProjects.mockResolvedValue(answer('/lab/video.kicad_pro'))
  host.buildProjectModel.mockResolvedValue(model(['/lab/video.kicad_sch', '/lab/power.kicad_sch']))
  const view_ = render(<EcadProjectBody {...props('/lab/video.kicad_sch')} />)

  await waitFor(() => { expect(viewOf(view_.container)).toBe('workspace') })
  // 入口是用户点开的那个文件，不是工程默认入口
  expect(host.buildProjectModel.mock.calls[0]?.[1]).toMatchObject({ session: SESSION, preferPath: '/lab/video.kicad_sch' })
  expect(drawn).toHaveLength(1)
  expect(drawn[0]).toMatchObject({ kind: 'schematic', path: '/lab/video.kicad_sch', hierarchy: [] })
})

it('finds the document when the model key and the tab path use different spellings', async () => {
  // 模型键是 Host 的原始写法（反斜杠、盘符大写）；直接拿规范化形式查表会一次都查不中，
  // 界面就退回单文件预览。这里锁住"按路径身份查找，再用模型里那把键渲染"。
  host.loadProjects.mockResolvedValue(answer('E:\\lab\\video.kicad_pro'))
  host.buildProjectModel.mockResolvedValue(model(['E:\\lab\\video.kicad_sch']))
  const view_ = render(<EcadProjectBody {...props('e:/lab/Video.kicad_sch')} />)

  await waitFor(() => { expect(viewOf(view_.container)).toBe('workspace') })
  expect(drawn[0]).toMatchObject({ path: 'E:\\lab\\video.kicad_sch' })
  // 入口也用原始路径：模型内部按 `schematics.has(preferPath)` 精确比较
  expect(host.buildProjectModel.mock.calls[0]?.[1]).toMatchObject({ preferPath: 'e:/lab/Video.kicad_sch' })
})

it('prefers the model key over the tab spelling when they differ only in case', async () => {
  host.loadProjects.mockResolvedValue(answer('E:\\lab\\video.kicad_pro'))
  host.buildProjectModel.mockResolvedValue(model(['e:/lab/video.kicad_sch']))
  const view_ = render(<EcadProjectBody {...props('E:\\lab\\video.kicad_sch')} />)

  await waitFor(() => { expect(viewOf(view_.container)).toBe('workspace') })
  expect(drawn[0]).toMatchObject({ path: 'e:/lab/video.kicad_sch' })
})

it('stays on the preview when the file is not part of that project', async () => {
  // 同名工程存在，但清单里没有这个 sheet：画工程视图会得到一棵不含当前页的树
  host.loadProjects.mockResolvedValue(answer('/lab/power.kicad_pro'))
  host.buildProjectModel.mockResolvedValue(model(['/lab/video.kicad_sch']))
  const view_ = render(<EcadProjectBody {...props('/lab/power.kicad_sch')} />)

  await waitFor(() => { expect(phase(view_.container)).toBe('project') })
  await waitFor(() => { expect(host.buildProjectModel).toHaveBeenCalled() })
  expect(viewOf(view_.container)).toBe('preview')
  expect(drawn).toHaveLength(0)
})

it('stays on the preview when the project cannot be read', async () => {
  host.loadProjects.mockResolvedValue(answer('/lab/video.kicad_pro'))
  host.buildProjectModel.mockRejectedValue(new Error('offline'))
  const view_ = render(<EcadProjectBody {...props('/lab/video.kicad_sch')} />)

  await waitFor(() => { expect(host.buildProjectModel).toHaveBeenCalled() })
  expect(viewOf(view_.container)).toBe('preview')
  expect(view_.container.querySelector('[data-ecad-preview]')).not.toBeNull()
})

it('never asks the host for a document that cannot have a sibling project', () => {
  const notebook = render(<EcadProjectBody {...props('/lab/notes.md')} />)
  expect(phase(notebook.container)).toBe('none')

  // 路径还没解析出来时不算"没有工程"：此时挂预览，同一个文件会被画两遍
  const unknown = render(<EcadProjectBody {...props(undefined)} />)
  expect(phase(unknown.container)).toBe('checking')
  expect(viewOf(unknown.container)).toBe('loading')
  expect(host.loadProjects).not.toHaveBeenCalled()
})

it('goes from an unresolved address straight to the project view, without painting the preview', async () => {
  host.loadProjects.mockResolvedValue(answer('/lab/video.kicad_pro'))
  host.buildProjectModel.mockResolvedValue(model(['/lab/video.kicad_sch']))

  const view_ = render(<EcadProjectBody {...props(undefined)} />)
  // 地址未到：空白，不能先画一帧单文件预览
  expect(viewOf(view_.container)).toBe('loading')
  expect(view_.container.querySelector('[data-ecad-preview]')).toBeNull()

  view_.rerender(<EcadProjectBody {...props('/lab/video.kicad_sch')} />)
  await waitFor(() => { expect(viewOf(view_.container)).toBe('workspace') })
})

it('keeps previewing when the host call fails', async () => {
  host.loadProjects.mockRejectedValue(new Error('offline'))
  const view_ = render(<EcadProjectBody {...props('/lab/video.kicad_sch')} />)

  await waitFor(() => { expect(phase(view_.container)).toBe('none') })
  expect(view_.container.querySelector('[data-ecad-preview]')).not.toBeNull()
})

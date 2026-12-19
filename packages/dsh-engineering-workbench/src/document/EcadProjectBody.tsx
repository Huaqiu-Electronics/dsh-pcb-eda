/**
 * `.kicad_sch` / `.kicad_pcb` 的文档渲染器：有同名工程就画工程视图，没有就退回单文件预览。
 *
 * DSH 从"文件"点开一个文件只有一个入口——文档预览 tab。这里决定用哪套视图画它：
 *
 * - 同目录存在同名 `.kicad_pro`（`video.kicad_sch` → `video.kicad_pro`）→ 工程视图
 *   （层次树 + 画布 + 属性/层面板，与工作台页面同一套 `EcadWorkspace`）；
 * - 否则 → `EcadBody` 解析单文件，再通过 renderDocument 使用包内完整查看器。
 *
 * "有没有同名工程"不由前端猜：候选路径只按命名约定推出来（`siblingProject`），
 * 是否真的是一个工程由 Host 的 `/projects?project=` 回答。路径比较统一走 `samePath`，
 * 否则 Windows 上 `e:` 与 `E:`、`\` 与 `/` 的差异会让同一个工程被判成两个。
 *
 * 判定成立之后还有一道成员校验：判出来的工程必须真的建出了这份文档。`ProjectModel`
 * 的键是 Host 给的原始写法，文档 tab 拿到的绝对路径不一定同一种大小写/分隔符，
 * 所以查表走 `documentKey`（先原样、再规范形式），并用模型里那把真实的键去渲染——
 * 直接把规范形式当键传下去，`EcadWorkspace` 会静默退回根节点。
 *
 * @module
 */

import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { useLocale } from '../use-locale'
import { t } from '../i18n'
import type { HardwareProjectInfo } from '../../../dsh-hardware-ui/src/client/model'
import type { DocumentBodyProps } from '../../../dsh-hardware-ui/src/client/document/contract'
import { EcadBody, type EcadBodyInjected, type EcadDocumentView } from '../../../dsh-hardware-ui/src/client/document/EcadBody'
import { loadProjects } from '../../../dsh-hardware-ui/src/client/transport'
import { samePath } from '../context/paths'
import { EcadWorkspace } from '../ecad/EcadWorkspace'
import { StandaloneEcadBody } from './StandaloneEcadBody'
import { buildHierarchy } from '../ecad/hierarchy'
import { canonicalPath, dirname, siblingProject } from '../ecad/paths'
import { useProjectModel } from '../ecad/useProjectModel'

/** 这个 body 只认领工程能描述的两类文档，库文件仍归 hardware-ui。 */
export type ProjectDocumentKind = 'schematic' | 'pcb'

/**
 * 文档 body 的标准 props，加上这次注册注入的类型与可选子图探针。
 *
 * `kind` 比 `EcadBodyInjected` 窄：`EcadBody` 一种 body 服务四种 ECAD 文档，
 * 而这里只会被 `.kicad_sch`/`.kicad_pcb` 两条注册调用。
 */
export type EcadProjectBodyProps = DocumentBodyProps & Omit<EcadBodyInjected, 'kind'> & {
  readonly kind: ProjectDocumentKind
}

/**
 * 判定结果。
 *
 * `undefined` 是"还在问 Host"：这时只给一块空白，任何一帧扁平预览都会在
 * 工程命中后被整块替换，看起来就是同一个文件被画了两次。
 */
type ProjectState = { readonly project: HardwareProjectInfo | undefined } | undefined

const STAGE: CSSProperties = {
  position: 'relative', width: '100%', height: '100%', minHeight: 0, overflow: 'hidden',
}

/** 等待期间的说明：大工程要读多份文件，空白面板会让人以为卡死。 */
const LOADING: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '24px',
  textAlign: 'center',
  fontSize: 13,
  lineHeight: 1.6,
  color: 'var(--dsw-text-secondary, #9aa4b2)',
  pointerEvents: 'none',
}

/** `data-ecad-project` 的取值：给测试和后续工程视图一个可观察的判定结果。 */
function phaseOf(state: ProjectState): 'checking' | 'none' | 'project' {
  if (state === undefined) return 'checking'
  return state.project === undefined ? 'none' : 'project'
}

/**
 * 在模型里找这份文档真正的那把键。
 *
 * `ProjectModel` 的键是 Host 给的原始写法（`E:\kicad\...`），而文档 tab 拿到的
 * 绝对路径不一定同一种大小写/分隔符。先按原样查，再按规范形式比——
 * 只用 `canonicalPath` 去查会一次都查不中，界面就会静默退回根节点或单文件预览。
 * @param documents - 模型里的原理图或板文件表。
 * @param path - 当前文档的绝对路径。
 * @returns 表里实际使用的键；不在表里时为 undefined。
 */
function documentKey<T>(documents: ReadonlyMap<string, T>, path: string): string | undefined {
  if (documents.has(path)) return path
  const wanted = canonicalPath(path)
  for (const key of documents.keys()) {
    if (canonicalPath(key) === wanted) return key
  }
  return undefined
}

function renderStandaloneDocument(document: EcadDocumentView): ReactNode {
  return <StandaloneEcadBody {...document} />
}

/**
 * 画一个 ECAD 文档。
 * @param props - 文档内容、资源地址、tab 生命周期，以及这次注册注入的类型与探针。
 * @returns 工程视图或单文件预览，外层带判定状态。
 */
export function EcadProjectBody(props: EcadProjectBodyProps): ReactNode {
  useLocale()
  const { tab } = props.useTabInfo()
  const absolutePath = props.useResource?.(props.resourceAddress)?.value?.absolutePath
  /**
   * 资源地址还没解析出绝对路径。
   *
   * `useResource` 是宿主提供的钩子：文件元数据到位之前它给不出 `absolutePath`
   * （返回空对象或空值）。这不是"这份文件没有工程"，此时挂扁平预览会让同一个文件
   * 先画一帧单文件视图，再被工程视图整块替换——那正是打开原理图时闪一下的原因。
   */
  const pathPending = props.useResource !== undefined && absolutePath === undefined
  const sibling = useMemo(
    () => (absolutePath === undefined ? undefined : siblingProject(absolutePath)),
    [absolutePath],
  )
  const [state, setState] = useState<ProjectState>(undefined)

  useEffect(() => {
    // 还不知道路径：保持空白，等宿主把文件元数据补上。
    if (pathPending) {
      setState(undefined)
      return
    }
    // 已知路径但推不出候选工程（不是 KiCad 文档）：直接单文件预览。
    if (sibling === undefined) {
      setState({ project: undefined })
      return
    }
    let live = true
    setState(undefined)
    void loadProjects(undefined, sibling, props.sessionId)
      .then((discovery) => {
        // tab 关掉了就不再落状态：一个迟到的回答不属于任何 tab。
        if (!live || tab.signal.aborted) return
        setState({ project: (discovery.projects ?? []).find(entry => samePath(entry.path, sibling)) })
      })
      .catch(() => {
        // 工程判定失败不是文档的问题：文件本身照常预览。
        if (live) setState({ project: undefined })
      })
    return () => { live = false }
  }, [pathPending, sibling, props.sessionId, tab.signal])

  const project = state?.project
  // 模型读的是 Host 的工程清单，入口与查找都用同一份原始路径，跨写法比较交给 documentKey。
  const model = useProjectModel(
    project,
    props.sessionId,
    absolutePath === undefined ? '' : dirname(absolutePath),
    absolutePath,
  )
  const hierarchy = useMemo(
    () => (model.model === undefined ? [] : buildHierarchy(model.model)),
    [model.model],
  )
  // 工程里必须真的有这份文档（同名工程只收录了根图的情况很常见）：
  // 查不到就交给单文件预览，而不是画一张不含当前页的层次树。
  const key = model.model === undefined || absolutePath === undefined
    ? undefined
    : documentKey(model.model.schematics, absolutePath) ?? documentKey(model.model.pcbs, absolutePath)
  const entry = model.model === undefined || key === undefined
    ? undefined
    : { model: model.model, path: key }

  // 只有确定"这份文件没有工程视图"才挂扁平预览：
  // 判定中/模型读取中先给一块空白，否则 EcadBody 底部那段子图说明会闪一下才消失。
  const showPreview = state !== undefined && entry === undefined && (
    state.project === undefined
    || model.error !== undefined
    || model.model !== undefined
  )

  return (
    <div
      data-ecad-project={phaseOf(state)}
      data-ecad-view={entry !== undefined ? 'workspace' : showPreview ? 'preview' : 'loading'}
      style={STAGE}
    >
      {entry !== undefined
        ? <EcadWorkspace
            model={entry.model}
            hierarchy={hierarchy}
            kind={props.kind}
            path={entry.path}
          />
        : showPreview ? <EcadBody {...props} renderDocument={renderStandaloneDocument} /> : <div style={LOADING}>{t('document.loading')}</div>}
    </div>
  )
}

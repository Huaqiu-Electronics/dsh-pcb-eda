/**
 * 渲染面的容器：画布 + 抽屉。
 *
 * 布局按方案 A：画布吃满整个 pane，面板做成浮在画布上的抽屉，不占列宽。
 * 抽屉里按文档类型给两组标签：
 *
 * - 原理图：层次 / 属性
 * - PCB：层 / 属性（PCB 没有 sheet 层次，硬放一棵树只会占地方）
 *
 * 选中图元时自动切到「属性」——这是唯一一个「不需要用户再点一次」的跳转，
 * 因为选中本身就意味着想看它的属性。
 *
 * 本组件不碰数据获取：模型由上层用 `useProjectModel` 建一次传进来
 * （双 pane 看的是同一个工程，解析不该做两遍）。
 *
 * 两个和 lite 一致、别随手改的细节：
 *
 * - `data` 传的是**当前页自己那份 proto**，不是根文档；`sheetPath` 用来告诉
 *   渲染器按哪个页码/实例路径解释这份文档，两者必须成对更新。
 * - 切换页时整块重画（KicadCanvas 的 effect 依赖 `data` 与 `sheetPath`），
 *   因为渲染器内部按 document 缓存，换页等于换文档。
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { t } from '../i18n'
import { useLocale } from '../use-locale'

import type { schematicProto } from '@huaqiu/kicad-sexpr-parser'

import { selectableNodes, type HierarchyNode } from './hierarchy'
import type { CrossProbeMediator } from '@huaqiu/ecad-renderer'
import { DrawerResizeHandle, useDrawerWidth } from './drawerWidth'
import { canonicalPath, isAbsolutePath } from './paths'
import { HierarchyTree } from './HierarchyTree'
import { KicadCanvas, type EcadCanvasKind } from './KicadCanvas'
import { applyNetFilter, currentNetFilter } from './net-filter'
import { PcbLeftPanel, type BoardViewerLike } from './PcbLeftPanel'
import { PropertiesPanel } from './PropertiesPanel'
import { ECAD_SCOPE_CLASS, ecadStyles } from './theme'
import type { ProjectModel } from './adapters/project-model'

export interface EcadWorkspaceProps {
  /** 由 `useProjectModel` 建好的工程模型；undefined 表示还没读完或读失败 */
  model?: ProjectModel
  hierarchy: HierarchyNode[]
  crossProbe?: CrossProbeMediator | undefined
  loading?: boolean
  error?: string
  kind: EcadCanvasKind
  /** 这个 pane 要显示的文件的绝对路径 */
  path: string
}

/**
 * 预览区域窄到这个宽度（含）就按移动端处理：层次面板和属性面板都不展示。
 *
 * 量的是 `.ecad-root` 容器自己的宽度，不是 window.innerWidth：dsh 里预览 pane
 * 可以分栏、侧栏也能收起，视口宽不等于画布实际拿到的宽。超过它才启用两块
 * 悬浮面板（层次恒显、属性仅在有选中信息时显）。
 *
 * 768 是常用的移动端/平板断点。注意实测 1280 / 1920 视口下这个预览 pane
 * 分别只有约 531 / 595px，都落在隐藏分支；要看到两块悬浮面板需要把预览区
 * 加宽（例如全屏）到 768px 以上。改断点只动这里。
 */
const COMPACT_BREAKPOINT = 768

/** 在层次树里找「对应这个文件」的节点；找不到就退回根节点 */
function nodeForFile(
  nodes: readonly HierarchyNode[],
  document: schematicProto.I_KicadSch | undefined,
): HierarchyNode | undefined {
  if (document === undefined) return nodes[0]
  const walk = (list: readonly HierarchyNode[]): HierarchyNode | undefined => {
    for (const node of list) {
      if (node.document === document) return node
      const found = walk(node.children)
      if (found !== undefined) return found
    }
    return undefined
  }
  return walk(nodes) ?? nodes[0]
}

/**
 * 「选中网络」也会以 select 事件的形式回来：`focus_net` 派发的 item 是
 * `{net: 网络名, ...}`，没有 typeId。它不是图元，不能走图元那套处理
 * （尤其不能 `clear_interactive()`——那正好把渲染器刚画进 selection_bg/fg
 * 的网络高亮擦掉，画面上就只剩「真实层已隐藏」的黑屏）。
 */
function isNetSelection(item: unknown): boolean {
  if (item === null || typeof item !== 'object') return false
  const raw = item as { net?: unknown; typeId?: unknown }
  return raw.net !== undefined && raw.typeId === undefined
}

/** 候选菜单里一行显示什么：类型名 + 能区分彼此的那个标识 */
function candidateInfo(candidate: unknown): { kind: string; name: string } {
  const raw = candidate as {
    item?: {
      typeId?: string
      reference?: string
      number?: string | number
      layer?: string
      layers?: string[]
      at?: { position?: { x: number; y: number } }
      parent?: { typeId?: string; reference?: string }
    }
  }
  const item = raw?.item ?? (candidate as typeof raw.item)
  const typeId = item?.typeId ?? ''

  switch (typeId) {
    case 'Pad': {
      const fp = item?.parent?.typeId === 'Footprint' ? item.parent.reference : undefined
      const pin = item?.number === undefined ? '' : String(item.number)
      return { kind: t('ecad.pad'), name: [fp, pin].filter(Boolean).join('-') || t('ecad.unlabeled2') }
    }
    case 'LineSegment':
      return { kind: t('ecad.track'), name: item?.layer ?? '' }
    case 'Via':
      return { kind: t('ecad.via'), name: (item?.layers ?? []).join('/') || '' }
    case 'Zone':
      return { kind: t('ecad.zone'), name: (item?.layers ?? []).join('/') || '' }
    case 'Footprint':
      return { kind: t('bom.footprint'), name: item?.reference ?? t('ecad.unlabeled2') }
    default: {
      const at = item?.at?.position
      return {
        kind: typeId || t('ecad.item'),
        name: at === undefined ? '' : `${at.x.toFixed(2)}, ${at.y.toFixed(2)}`,
      }
    }
  }
}

export function EcadWorkspace({ model, loading, error, kind, path, hierarchy, crossProbe }: EcadWorkspaceProps) {
  useLocale()


  const document = model?.schematics.get(path)
  const initialNode = useMemo(() => nodeForFile(hierarchy, document), [hierarchy, document])

  // 当前页：proto + 页路径必须成对保存，单独存任一个都会让两者错位
  const [page, setPage] = useState<{ document: schematicProto.I_KicadSch; sheetPath: string } | undefined>(
    initialNode?.document === undefined
      ? undefined
      : { document: initialNode.document, sheetPath: initialNode.sheetPath },
  )

  // 工程换了（模型重建）就把页重置到入口文件，避免停在上一份模型建的页路径上
  const [seenModel, setSeenModel] = useState(model)
  if (model !== seenModel) {
    setSeenModel(model)
    setPage(
      initialNode?.document === undefined
        ? undefined
        : { document: initialNode.document, sheetPath: initialNode.sheetPath },
    )
  }

  // 按预览区域自己的宽度切换移动端模式；同步取初值，避免窄屏首帧闪出面板
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [compact, setCompact] = useState(false)
  // 移动端层次面板默认收起，点左上角悬浮按钮才展开
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
  useLayoutEffect(() => {
    const root = rootRef.current
    if (root === null) return
    const update = (width: number) => {
      const nextCompact = width <= COMPACT_BREAKPOINT
      setCompact(nextCompact)
      // 回到宽屏就收回移动端临时展开的抽屉，免得下次变窄时它自己弹出来
      if (!nextCompact) setMobileDrawerOpen(false)
    }
    update(root.clientWidth)
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry !== undefined) update(entry.contentRect.width)
    })
    observer.observe(root)
    return () => observer.disconnect()
  }, [])

  // 原理图和 PCB 各记一套宽度：PCB 的层名比层次树的节点名长，分开更合用
  const drawer = useDrawerWidth(
    `ecad.drawer.width.${kind}`,
    kind === 'pcb' ? 300 : 268,
  )
  const propsPanel = useDrawerWidth(`ecad.propsPanel.width.${kind}`, 280, 220, 560)
  const [selectedItem, setSelectedItem] = useState<unknown>(null)
  // 重叠命中的候选菜单：坐标是相对画布容器的
  const [candidates, setCandidates] = useState<{
    items: unknown[]
    x: number
    y: number
  } | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  // 画布就绪后才拿得到 viewer；层面板和属性面板都要它
  const [viewer, setViewer] = useState<BoardViewerLike | null>(null)

  const [probeSheets, setProbeSheets] = useState<ReadonlyMap<string, number>>(() => new Map())
  const matchedPages = useMemo(() => {
    if (probeSheets.size < 2) {
      return []
    }
    return selectableNodes(hierarchy).filter(node => probeSheets.has(node.sheetPath))
  }, [hierarchy, probeSheets])

  const onSelectNode = useCallback((node: HierarchyNode) => {
    if (node.missing || node.document === undefined) return
    setPage({ document: node.document, sheetPath: node.sheetPath })
    setSelectedItem(null)
  }, [])

  // 双击原理图里的 sheet 符号：渲染器只给 sheetfile 和页路径，文档要自己找
  const onSheetChange = useCallback(
    (sheetfile: string, sheetPath: string) => {
      const node = selectableNodes(hierarchy).find(page => page.sheetPath === sheetPath)
      if (node) {
        onSelectNode(node)
        return
      }
      console.warn(t('ecad.theSubSheetCouldNot'), sheetfile)
    },
    [hierarchy, onSelectNode],
  )

  /**
   * 选中的图元在画布上高亮一下，**不动相机**。
   *
   * 早期版本会在选中时把视图居中放大到封装，结果「点一下东西就飞出视野」，
   * 反而找不到刚选的是什么。现在只做高亮：封装（或焊盘/走线所属的封装）
   * 走渲染器的 highlight_fp，其余图元清掉高亮。
   */
  const focusItem = useCallback(
    (item: unknown) => {
      const live = viewer
      if (live === null) return
      // 网络高亮由渲染器自己画在选区图层上，这里什么都别做
      if (isNetSelection(item)) return
      if (item === null) {
        live.painter?.clear_interactive?.()
        live.draw()
        return
      }

      const candidate = item as {
        typeId?: string
        parent?: { typeId?: string }
      }
      // 点在焊盘/走线上时也算「点这个封装」：高亮它所在的封装
      const footprint =
        candidate.typeId === 'Footprint'
          ? item
          : candidate.parent?.typeId === 'Footprint'
            ? candidate.parent
            : undefined

      if (footprint === undefined) {
        live.painter?.clear_interactive?.()
        live.draw()
        return
      }

      live.highlight_fp?.(footprint)
    },
    [viewer],
  )

  const onCanvasSelect = useCallback(
    (item: unknown) => {
      // 单选（含空白点击）一律关掉候选菜单，避免菜单留在屏幕上
      setCandidates(null)
      // 网络不是图元：由左面板自己维护 activeNet，属性面板也没有它的字段。
      // 不返回的话会切到「属性」标签，把刚点出网络高亮的层面板顶掉。
      if (isNetSelection(item)) return
      // 在画布上点任何地方（空白处、图元）都退出「只看某个网络」的过滤状态，
      // 否则用户会被困在灰底画面里、以为板子坏了。左面板行上也有「取消高亮」。
      if (kind === 'pcb') {
        const live = viewer
        if (live !== null && currentNetFilter(live) !== null) applyNetFilter(live, null)
      }
      setSelectedItem(item)
      // 右侧面板只在有选中信息时悬浮展示；空白点击 item=null 就隐藏
      // 画布上点中封装（或封装里的焊盘/走线）：只高亮，不动视图
      if (kind === 'pcb') focusItem(item)
    },
    [focusItem, kind, viewer],
  )

  /**
   * 重叠命中：同一点有多个图元时渲染器**先发 select(null) 把选中清掉**，再给候选列表。
   *
   * 所以这里不能只弹菜单：只弹菜单的话属性面板已经被清空了，看起来就是
   * 「明明点中了、却没数据」，换个单命中的焊盘又有数据。
   * 实测一块常规板子，焊盘正中心有 57% 的点会同时命中焊盘 + 下面进线的走线。
   *
   * 候选列表按 depth 排序（1 过孔 / 2 焊盘 / 3 走线），items[0] 就是最该选的那个，
   * 先拿它填面板，菜单留着当「我想选的其实是下面那根线」的出口。
   */
  const onCanvasMultiSelect = useCallback(
    (items: unknown[], position: { x: number; y: number }) => {
      const rect = hostRef.current?.getBoundingClientRect()
      if (rect === undefined) return

      const primary = (items[0] as { item?: unknown } | undefined)?.item ?? items[0]
      if (primary !== undefined && primary !== null) {
        // 渲染器在给候选列表前先发过一次 select(null)，这里补回真正的选中项
        setSelectedItem(primary)
        if (kind === 'pcb') focusItem(primary)
      }

      setCandidates({
        items,
        x: Math.max(8, Math.min(position.x - rect.left, rect.width - 226)),
        y: Math.max(8, Math.min(position.y - rect.top, rect.height - 96)),
      })
    },
    [focusItem, kind],
  )

  const chooseCandidate = useCallback((candidate: unknown) => {
    const item = (candidate as { item?: unknown }).item ?? candidate
    setCandidates(null)
    setSelectedItem(item)
  }, [])

  /** 属性面板里点「所属封装」/ 封装列表点一行：选中 + 画布跳过去 + 高亮 */
  const onSelectRelated = useCallback(
    (item: unknown) => {
      setSelectedItem(item)
      focusItem(item)
    },
    [focusItem],
  )

  const onCanvasReady = useCallback((live: unknown | null) => {
    setViewer(live as BoardViewerLike | null)
  }, [])

  /**
   * 层可见性控制器：PCB 画布的拾取函数开头就是
   * `if (!layer_visibility_ctrl) return []`，所以这个控制器必须一直挂着。
   *
   * 它原先由 PcbLeftPanel 在挂载时注册、卸载时置空，而选中图元会自动把抽屉
   * 切到「属性」，面板一卸载，之后点什么都命中不到（选中的 via、footprint 全
   * 点不中）。现在挂在这里，生命周期跟 viewer 走；数据直接读 viewer 自己的
   * 层集合，不依赖任何面板的 React 状态。
   */
  useEffect(() => {
    // 只有 PCB 需要这个控制器；原理图那边也没有 focus_net 这套逻辑
    if (viewer === null || kind !== 'pcb') return
    const live = viewer
    const ctrl = {
      clear_highlight() {
        if (live.layers.is_any_layer_highlighted()) live.layers.highlight(null)
      },
      get visibilities(): Map<string, boolean> {
        const map = new Map<string, boolean>()
        for (const layer of live.layers.in_ui_order()) map.set(layer.name, layer.visible)
        return map
      },
    }
    live.layer_visibility_ctrl = ctrl
    return () => {
      if (live.layer_visibility_ctrl === ctrl) live.layer_visibility_ctrl = undefined
    }
  }, [kind, viewer])

  const pcb = model?.pcbs.get(path)
  const canvasData = kind === 'schematic' ? page?.document : pcb
  // 这个文件自己读失败了（缺失、被 Host 拒绝、解析炸了）。以前这种失败只躺在
  // model.failures 里没人看，画布底下就一句「没有可显示的图元。」——大板被 32MB
  // 上限挡掉时，用户看到的就是「一直在加载，什么都没出来」。
  const failure = model?.failures.find((entry) => canonicalPath(entry.path) === canonicalPath(path))
  const status =
    error ??
    (loading
      ? t('ecad.readingTheProject')
      : failure !== undefined
        ? failure.message
        : canvasData === undefined
          ? t('ecad.thereAreNoDrawableItems')
          : '')

  const drawingPath = kind === 'schematic' && page !== undefined
    ? Array.from(model?.schematics ?? []).find(([, sheet]) => sheet === page.document)?.[0]
    : path

  return (
    <div className={ECAD_SCOPE_CLASS} ref={rootRef}>
      <style>{ecadStyles}</style>

      {/* 左侧：层次树 / 层列表。宽屏下恒显的浮层（不占列宽，画布尺寸不受影响）；
          移动端默认收起，点左上角悬浮按钮才展开 */}
      {(!compact || mobileDrawerOpen) && (
        <aside className="ecad-drawer" aria-label={t('ecad.ecadPanel')} style={{ width: drawer.width }}>
          <DrawerResizeHandle drawer={drawer} />
          <header className="ecad-drawer-head">
            {compact && (
              <button
                type="button"
                className="ecad-drawer-collapse"
                onClick={() => setMobileDrawerOpen(false)}
                title={t('ecad.collapsePanel')}
              >
                <span aria-hidden>‹</span>
              </button>
            )}
            <span className="ecad-drawer-title">{kind === 'schematic' ? t('workbench.schematic') : 'PCB'}</span>
          </header>

          <div className="ecad-drawer-body" data-flush={kind === 'pcb' ? 'true' : undefined}>
            {kind === 'schematic' ? (
              hierarchy.length > 0 ? (
                <HierarchyTree nodes={hierarchy} activePath={page?.sheetPath} onSelect={onSelectNode} />
              ) : (
                <div className="tree-empty">{t('ecad.thisProjectHasNoHierarchy')}</div>
              )
            ) : (
              <PcbLeftPanel viewer={viewer} nets={pcb?.nets ?? []} />
            )}
          </div>
        </aside>
      )}

      {/* 中间：canvas 主区（吃满剩余空间） */}
      <div className="ecad-root-canvas" ref={hostRef}>
        {canvasData !== undefined && (
          <KicadCanvas
            crossProbe={crossProbe}
            // 一个文档一个 canvas：换页/换板时整块换掉 DOM，旧渲染器一定已经被
            // dispose，不会出现两个 viewer 抢同一块画布、后画的又被旧 dispose 清掉
            key={`${kind}:${path}:${page?.sheetPath ?? ''}`}
            kind={kind}
            data={canvasData}
            {...(drawingPath !== undefined && isAbsolutePath(drawingPath) ? { filePath: drawingPath } : {})}
            {...(kind === 'schematic' && page !== undefined ? { sheetPath: page.sheetPath } : {})}
            {...(kind === 'schematic' ? { onSheetChange, onProbeSheets: setProbeSheets } : {})}
            onSelect={onCanvasSelect}
            onMultiSelect={onCanvasMultiSelect}
            onReady={onCanvasReady}
          />
        )}

        {kind === 'schematic' && crossProbe && matchedPages.length > 0 && (
          <div className="ecad-probe-pages" role="group" aria-label={t('ecad.selectedFootprintsByPage')}>
            {matchedPages.map(node => (
              <button
                key={node.sheetPath}
                type="button"
                title={node.name}
                aria-current={node.sheetPath === page?.sheetPath ? 'page' : undefined}
                onClick={() => onSelectNode(node)}
              >
                {node.pageNumber ? `P${node.pageNumber}` : node.name} · {probeSheets.get(node.sheetPath)}
              </button>
            ))}
          </div>
        )}

        {candidates !== null && (
          <div
            className="ecad-candidates"
            role="listbox"
            aria-label={t('ecad.overlappingItems2')}
            style={{ left: candidates.x, top: candidates.y }}
          >
            <div className="ecad-candidates-head">
              {t('ecad.thereAre')} {candidates.items.length} {t('ecad.overlappingItems')}
            </div>
            {candidates.items.map((candidate, index) => {
              const info = candidateInfo(candidate)
              return (
                <button
                  key={`${info.kind}:${info.name}:${index}`}
                  type="button"
                  role="option"
                  aria-selected={false}
                  className="ecad-candidate"
                  onClick={() => chooseCandidate(candidate)}
                >
                  <span className="ecad-candidate-kind">{info.kind}</span>
                  <span className="ecad-candidate-name">{info.name}</span>
                </button>
              )
            })}
          </div>
        )}
        {status !== '' && (
          <div
            className={failure !== undefined || error !== undefined ? 'ecad-status is-error' : 'ecad-status'}
            role="status"
          >
            {status}
          </div>
        )}

        {/* 移动端：层次面板收起时，左上角留一个悬浮入口把它叫回来 */}
        {compact && !mobileDrawerOpen && (
          <button
            type="button"
            className="home-button"
            onClick={() => setMobileDrawerOpen(true)}
            title={t('ecad.expandPanel')}
          >
            <span aria-hidden className="home-button-chevron">›</span>
            <span className="home-button-label">{kind === 'schematic' ? t('ecad.hierarchy') : t('ecad.layer')}</span>
          </button>
        )}
      </div>

      {/* 右侧：属性面板只在有选中信息（点了图元）时悬浮出现，不占列宽；
          点空白清掉选中即隐藏，移动端临界以下一律不展示 */}
      {!compact && selectedItem != null && (
        <aside className="ecad-props-panel" style={{ width: propsPanel.width }} aria-label={t('ecad.properties')}>
          <DrawerResizeHandle drawer={propsPanel} side="right" className="ecad-props-resize" />
          <header className="ecad-props-head">
            <span className="ecad-props-title">{t('ecad.properties')}</span>
          </header>
          <div className="ecad-props-body">
            <PropertiesPanel
              selectedItem={selectedItem}
              {...(kind === 'schematic' && page !== undefined ? { sheetPath: page.sheetPath } : {})}
              viewer={viewer}
              onSelectRelated={onSelectRelated}
            />
          </div>
        </aside>
      )}
    </div>
  )
}


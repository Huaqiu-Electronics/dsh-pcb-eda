/**
 * 把一份已解析的 KiCad 文档画到画布上，并把渲染器的事件翻译成 React 回调。
 *
 * 从 lite 的 `components/KicadCanvas.tsx` 搬过来，改动集中在三处：
 *
 * - **不再负责取数**。lite 版自己拉文件、自己 parse；这里只接收 P1 产出的
 *   已解析 proto，一个组件实例对应一个文档，换文档由父级换 `key`（`path@revision`）
 *   或换 `data` 触发。
 * - **回调走 ref**。lite 的 effect 依赖里直接列了 `onSelect` 等回调，父级一旦
 *   传内联箭头函数，每次渲染都会重建渲染器、丢掉用户的缩放平移。这里把回调
 *   收进 ref，effect 只依赖 `kind` / `data` / `sheetPath`。
 * - **等盒子有尺寸再画**。dsh 的 pane 可能折叠着、抽屉可能还没展开，
 *   挂载瞬间容器是 0×0，直接 render 会把视图 fit 到零。复用宿主自己的
 *   `waitForLayout`，并像宿主的文档 seat 一样在画完后补一次 `zoom_fit_top_item`。
 *
 * 事件协议保持与 lite 完全一致，因为下面的面板（层次树、属性面板、层控制）
 * 都按这套事件写：
 *
 * - `kicanvas:select` —— 点中图元；空白点击**不会**派发，由本组件反推后补 `onSelect(null)`
 * - `kicanvas:sheet:change` —— 双击原理图 sheet 符号进子图，`detail` 是 sheetfile
 * - `kicanvas:fitter-selection` —— PCB 重叠命中，`detail.items` 是候选列表
 */

import { useEffect, useRef, useState } from 'react'

import type { boardProto, schematicProto } from '@huaqiu/kicad-sexpr-parser'
import { renderPcb, renderSchematic, type CrossProbeMediator } from '@huaqiu/ecad-renderer'

import { waitForLayout } from '../../../dsh-hardware-ui/src/client/document/mount'
import { installNetDblclickGuard } from './net-filter'
import { installPcbPickingFixes } from './pcb-picking-fix'
import { prepareSchematic } from './schematic-prepare'

export type EcadCanvasKind = 'schematic' | 'pcb'

/**
 * 渲染器 viewer 的对外表面。
 *
 * renderer 把 `viewer` 声明成 `unknown`（它不想让调用方依赖内部类），
 * 这里只声明本组件真正会碰的成员，其余一概不碰——升级 renderer 时
 * 这份接口就是唯一的兼容面。
 */
interface EcadViewer extends EventTarget {
  zoom_fit_top_item?: () => void
  show_drawing_sheet?: boolean
  paint?: () => void
  draw?: () => void
  document?: {
    uuid?: string
    /** 运行时符号节点表，按 uuid 取；属性面板要的是节点而不是 proto。 */
    symbols?: Map<string, unknown>
  }
  load?: (document: unknown, sheetPath?: string) => Promise<void>
  sheet_path?: string
}

export interface KicadCanvasProps {
  kind: EcadCanvasKind
  /** 已解析好的 proto；同一份文档请保持引用稳定，引用变了就会整块重画 */
  data: schematicProto.I_KicadSch | boardProto.I_KicadPCB
  crossProbe?: CrossProbeMediator | undefined
  filePath?: string
  /** 层次原理图当前页的 sheet_path（仅 schematic 有效） */
  sheetPath?: string
  /** 选中变化；空白点击会收到 null */
  onSelect?: (item: unknown) => void
  /** 各原理图页面命中的封装数。 */
  onProbeSheets?: (counts: ReadonlyMap<string, number>) => void
  /** 进入子图或定位到联动目标页。 */
  onSheetChange?: (sheetfile: string, sheetPath: string) => void
  /** viewer 就绪 / 卸载（传 null），供面板直接操作 viewer */
  onReady?: (viewer: unknown | null) => void
  /** PCB 重叠命中多个图元时的候选列表，坐标是视口坐标 */
  onMultiSelect?: (items: unknown[], position: { x: number; y: number }) => void
}

export function KicadCanvas({
  kind,
  data,
  filePath,
  crossProbe,
  sheetPath,
  onSelect,
  onProbeSheets,
  onSheetChange,
  onReady,
  onMultiSelect,
}: KicadCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [error, setError] = useState<string | null>(null)
  /**
   * 「重新装一次」的计数器。
   *
   * dsh 的两个 pane 是一个 display:none 一个显示，切走再切回来时 canvas 元素
   * 从 0×0 变回正常尺寸。渲染器自己会在尺寸变化时重绘，但它的相机不会重新
   * fit。普通预览延续原来的重装行为，而支持保留视图的 PCB Viewer 在原位刷新。
   */
  const [epoch, setEpoch] = useState(0)
  /** 本轮的渲染是否真的完成过；没画过就谈不上「画歪了要重来」 */
  const renderedRef = useRef(false)
  const retainedViewerRef = useRef(false)

  // 回调总拿最新的一份：effect 不该因为父级重新渲染就重建渲染器
  const handlers = useRef({ onSelect, onProbeSheets, onSheetChange, onReady, onMultiSelect })
  handlers.current = { onSelect, onProbeSheets, onSheetChange, onReady, onMultiSelect }

  /**
   * 监听盒子「有没有尺寸」的翻转，从无到有时把 epoch 加一，让下面的 effect
   * 重新跑一遍。只关心翻转，尺寸的正常变化交给渲染器自己重绘 + 下面的 refit。
   */
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let visible = container.clientWidth > 0 && container.clientHeight > 0
    const observer = new ResizeObserver(() => {
      const now = container.clientWidth > 0 && container.clientHeight > 0
      if (now === visible) return
      visible = now
      // 只有「画完之后又被藏起来、再显示」才需要重装；首次显示由 run() 自己等
      if (now && renderedRef.current && !retainedViewerRef.current) {
        setEpoch((n) => n + 1)
      }
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const container = containerRef.current
    const canvas = canvasRef.current
    if (!container || !canvas) return

    const controller = new AbortController()
    const { signal } = controller
    /** 最近一次指针位置（视口坐标），用来给重叠候选弹窗定位 */
    const pointer: { x: number; y: number } = { x: 0, y: 0 }
    setError(null)
    renderedRef.current = false
    retainedViewerRef.current = false
    /** 用户自己平移/缩放过之后，就不再自动 fit，免得把视图抢回去 */
    let userMoved = false

    /**
     * 渲染器只在命中图元时派发 kicanvas:select，空白处点击什么都不发。
     * 用「这次点击有没有收到 select」反推空白点击：
     * - pointerdown（capture，早于渲染器自己的处理）重置标记
     * - click（渲染器的监听先注册，先于这里执行）检查标记
     * 不依赖任何延时，避免把刚选中的对象又立刻清掉。
     */
    let hitInGesture = false
    let downAt: { x: number; y: number; button: number } | null = null

    const cleanup: Array<() => void> = []
    let dispose: (() => void) | null = null

    const onSelectNow = (item: unknown) => handlers.current.onSelect?.(item)
    /**
     * 原理图显式走 renderer 的 selection 协议后，画布不再被全局
     * `ecad-viewer:selection-v1` 插件接管，但 renderer 的
     * SchematicSelectionViewer 也不再派发 kicanvas:select。onCommit 拿到的是
     * `{kind, id, data}` 形态的 SelectionItem，而下面的属性面板按渲染器文档
     * 对象（SchematicSymbol 等）分发，所以这里把它映回文档里的那个对象。
     */
    let schematicSymbols: Map<string, unknown> | undefined
    const legacySchematicItem = (item: unknown): unknown => {
      const raw = item as {
        kind?: string
        data?: { uuid?: string }
        sheetFile?: string
      } | null | undefined
      if (raw == null) return null
      if (raw.kind === 'sch-symbol') {
        const legacy = raw.data?.uuid === undefined ? undefined : schematicSymbols?.get(raw.data.uuid)
        if (legacy !== undefined) return legacy
      }
      // sheet 符号靠 sheetfile + uuid 进子图，老事件用的就是这两个字段
      if (raw.kind === 'sch-sheet' && raw.data?.uuid !== undefined) {
        return { uuid: raw.data.uuid, sheetfile: raw.sheetFile }
      }
      return item
    }

    /** kicanvas:select 和 selection.onCommit 共用的选中处理 */
    const selectSchematic = (item: unknown) => {
      const value = item as { sheetfile?: string; uuid?: string } | null | undefined
      if (value?.sheetfile !== undefined && value.uuid !== undefined) {
        const documentUuid = (data as schematicProto.I_KicadSch).uuid
        const parent = sheetPath ?? (documentUuid ? `/${documentUuid}` : undefined)
        if (parent !== undefined) {
          handlers.current.onSheetChange?.(value.sheetfile, `${parent}/${value.uuid}`)
          return
        }
      }
      if (value) hitInGesture = true
      onSelectNow(value ?? null)
    }

    const run = async () => {
      try {
        await waitForLayout(container, signal)
        if (signal.aborted) {
          return
        }

        const result =
          kind === 'schematic'
            ? await renderSchematic(
                // 0.2.6 的两个 proto 兼容问题都在这里补：同一个文件被多个 sheet 复用时
                // 位号要按当前实例取；标了 hide 的属性渲染器只认 effects.hide，不认
                // 属性节点上的 hide，所以得先同步过去。
                prepareSchematic(data as schematicProto.I_KicadSch, sheetPath),
                {
                  canvas,
                  interactive: true,
                  ...(crossProbe ? {
                    crossProbe,
                    onCrossProbeSheets(counts: ReadonlyMap<string, number>) {
                      handlers.current.onProbeSheets?.(counts)
                    },
                    onCrossProbeFocus(targetPath: string) {
                      if (signal.aborted) {
                        return
                      }
                      if (targetPath !== sheetPath) {
                        handlers.current.onSheetChange?.('', targetPath)
                        return
                      }
                      // Late layout fits must not undo the renderer's component focus.
                      userMoved = true
                    },
                  } : {}),
                  ...(filePath === undefined ? {} : { filePath }),
                  ...(sheetPath === undefined ? {} : { sheetPath }),
                  // 显式接管本画布的选中：不传的话 renderer 会发
                  // ecad-viewer:selection-v1 让全局选中插件接管，而新协议的
                  // SchematicSelectionViewer 不再派发 kicanvas:select，属性面板
                  // 就永远收不到点击的图元（点 MCU 没属性的那个问题）。
                  selection: {
                    onCommit(operation: { mode: string; items: readonly unknown[] }) {
                      if (operation.mode === 'remove') {
                        selectSchematic(null)
                        return
                      }
                      selectSchematic(legacySchematicItem(operation.items[0]))
                    },
                  },
                },
              )
            : await renderPcb(data as boardProto.I_KicadPCB, {
                canvas,
                container,
                interactive: true,
                ...(crossProbe ? { crossProbe } : {}),
                ...(filePath === undefined ? {} : { filePath }),
              })

        // 迟到的结果绝不画上屏，只负责把自己释放掉
        if (signal.aborted) {
          result.dispose()
          return
        }

        dispose = result.dispose
        const live = result.viewer as EcadViewer
        if (kind === 'schematic') schematicSymbols = live.document?.symbols

        // 图纸边框 / 标题栏：渲染器默认关闭（它只负责文件本身），
        // 这里按 KiCad 文档视图的观感打开，并重绘一次让图框层生效。
        // 必须在 onReady 之前做完，免得面板拿到一个还没重绘的 viewer。
        const needsDrawingSheet = live.show_drawing_sheet === false
        if (needsDrawingSheet) live.show_drawing_sheet = true

        // 层次原理图页码：兼容仍然按根页加载的旧渲染器，拿已建好的
        // document 再 load 一次把当前 sheet_path 带进去（符号的层次位号、
        // painter 的 instance 解析都依赖它）。路径没变时 load 是空操作，
        // 所以按「这次 load 会不会重绘」决定要不要补一次 paint/draw。
        let repaintedByLoad = false
        if (kind === 'schematic' && live.document && live.load) {
          const defaultPath = live.document.uuid ? `/${live.document.uuid}` : undefined
          repaintedByLoad = sheetPath !== undefined && sheetPath !== (live.sheet_path ?? defaultPath)
          await live.load(live.document, sheetPath)
        }
        if (signal.aborted) return

        // PCB 拾取表：0.2.6 里焊盘整类缺席、封装命中框又被双重变换放大。
        // 补丁必须在 onReady 之前打完，否则面板和用户点击拿到的还是坏表。
        if (kind === 'pcb') {
          await installPcbPickingFixes(live)
          if (signal.aborted) return
          // 接管双击高亮：渲染器自带的那套会把所有层藏起来（见 net-filter.ts）
          installNetDblclickGuard(live)
        }
        if (signal.aborted) return

        if (needsDrawingSheet && !repaintedByLoad && live.paint && live.draw) {
          live.paint()
          live.draw()
        }

        const onSelectEvent = (event: Event) => {
          const detail = (event as CustomEvent<{ item?: unknown }>).detail
          if (kind === 'schematic') {
            selectSchematic(detail?.item ?? null)
            return
          }
          if (detail?.item) hitInGesture = true
          onSelectNow(detail?.item ?? null)
        }
        live.addEventListener('kicanvas:select', onSelectEvent as EventListener)
        cleanup.push(() => live.removeEventListener('kicanvas:select', onSelectEvent as EventListener))

        if (kind === 'schematic') {
          // SheetChangeEvent.detail = sheetfile，sheet_path 挂在事件对象上
          const onSheetChangeEvent = (event: Event) => {
            const custom = event as CustomEvent<string> & { sheet_path?: string }
            const sheetfile = custom.detail
            if (sheetfile && custom.sheet_path) {
              handlers.current.onSheetChange?.(sheetfile, custom.sheet_path)
            }
          }
          live.addEventListener('kicanvas:sheet:change', onSheetChangeEvent as EventListener)
          cleanup.push(() =>
            live.removeEventListener('kicanvas:sheet:change', onSheetChangeEvent as EventListener),
          )
        }

        if (kind === 'pcb') {
          // PCB 重叠命中：viewer 先派发 item=null 的 select，再派发候选列表
          const onFitterEvent = (event: Event) => {
            const items = (event as CustomEvent<{ items?: unknown[] }>).detail?.items ?? []
            if (!items.length) return
            // 有候选就说明确实点到了图元（只是不止一个），同样是「这次点击命中了」。
            // 不置位的话，下面的空白点击反推会把刚选中的图元又清掉——表现就是
            // 「过孔/焊盘压着走线时，点了之后属性面板一片空白」。
            hitInGesture = true
            handlers.current.onMultiSelect?.(items, { ...pointer })
          }
          live.addEventListener('kicanvas:fitter-selection', onFitterEvent as EventListener)
          cleanup.push(() =>
            live.removeEventListener('kicanvas:fitter-selection', onFitterEvent as EventListener),
          )
        }

        const onPointerDown = (event: PointerEvent) => {
          pointer.x = event.clientX
          pointer.y = event.clientY
        }
        const onGestureDown = (event: PointerEvent) => {
          hitInGesture = false
          downAt = { x: event.clientX, y: event.clientY, button: event.button }
          // 只要按过画布（平移/框选/点选），就不再自动 fit
          userMoved = true
        }
        const onWheel = () => {
          userMoved = true
        }
        const onGestureClick = (event: MouseEvent) => {
          const start = downAt
          if (!start || start.button !== 0) return
          // 拖动画布平移不算点击
          if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return
          // 渲染器的 kicanvas:select 可能在同一个点击事件循环的稍后派发，
          // 延后两帧检查标志，确保渲染器事件已处理完毕且未命中图元时再清空选中
          window.setTimeout(() => {
            if (!hitInGesture) onSelectNow(null)
          }, 50)
        }
        canvas.addEventListener('pointerdown', onPointerDown)
        canvas.addEventListener('pointerdown', onGestureDown, true)
        canvas.addEventListener('click', onGestureClick)
        canvas.addEventListener('wheel', onWheel, { passive: true })
        cleanup.push(() => {
          canvas.removeEventListener('pointerdown', onPointerDown)
          canvas.removeEventListener('pointerdown', onGestureDown, true)
          canvas.removeEventListener('click', onGestureClick)
          canvas.removeEventListener('wheel', onWheel)
        })

        /**
         * 首屏视图。
         *
         * 渲染器在 `load` 期间就 fit 过一次，那时 pane 的盒子往往还不是最终尺寸
         * （dsh 的 pane 里有异步内容，高度会二次变大）。而渲染器自己的
         * ResizeObserver 只做 `#update_camera()` + 重绘，**不重新 fit**，
         * 结果就是图缩在左上角、下面留一大块黑。
         *
         * 所以这里不赌「等两帧就好」：先按几个时间点补 fit（布局可能分几批稳定），
         * 之后只要盒子尺寸还在变、用户又没自己平移缩放过，就继续跟着 fit。
         */
        const fit = () => {
          if (signal.aborted || userMoved) return
          try {
            live.zoom_fit_top_item?.()
          } catch {
            // 被自己中止的 load 弄 dispose 掉的 viewer 无法 fit，已画的那帧仍然有效
          }
        }
        const fitTimers = [0, 80, 250, 600].map((ms) => window.setTimeout(fit, ms))
        cleanup.push(() => fitTimers.forEach((id) => window.clearTimeout(id)))

        let lastWidth = container.clientWidth
        let lastHeight = container.clientHeight
        const sizeObserver = new ResizeObserver(() => {
          const width = container.clientWidth
          const height = container.clientHeight
          if (width <= 0 || height <= 0) {
            lastWidth = width
            lastHeight = height
            return
          }
          if (width === lastWidth && height === lastHeight) return
          lastWidth = width
          lastHeight = height
          fit()
        })
        sizeObserver.observe(container)
        cleanup.push(() => sizeObserver.disconnect())

        retainedViewerRef.current = 'selection' in result && result.selection !== undefined
        renderedRef.current = true
        handlers.current.onReady?.(live)
      } catch (cause) {
        if (signal.aborted) {
          return
        }
        console.error('[ecad] canvas render failed:', cause)
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    }

    void run()

    return () => {
      controller.abort()
      for (const off of cleanup) {
        off()
      }
      dispose?.()
      handlers.current.onReady?.(null)
    }
  }, [epoch, kind, data, filePath, sheetPath, crossProbe])

  return (
    <div className="ecad-canvas-stage" ref={containerRef}>
      {/* canvas 始终在树上：出错时也不能卸载，否则重试时 ref 为 null，effect 直接返回 */}
      <canvas className="ecad-canvas-surface" ref={canvasRef} />
      {error !== null && (
        <div className="ecad-canvas-error" role="alert">
          Canvas render failed: {error}
        </div>
      )}
    </div>
  )
}

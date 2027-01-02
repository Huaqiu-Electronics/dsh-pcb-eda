/**
 * 文档通道的注册：`.kicad_sch` / `.kicad_pcb` 交给工程感知的 body 画。
 *
 * DSH 的文档预览是"一个后缀 → 一个 body"。这两个后缀需要的是**工程**而不是一份文件
 * （层次树、属性面板、板文件归属都来自 `.kicad_pro`），所以由本包注册；
 * `@huaqiu/dsh-hardware-ui` 保留符号库、封装和 3D 模型，并继续提供单文件
 * `EcadBody` 作为"同目录没有同名工程"时的回退渲染器。
 *
 * 两边不能都注册同一个后缀：注册表的排序是 rank → 后缀长度 → 注册顺序，
 * 同 rank 同后缀时谁先加载谁赢，而加载顺序由 bundle 行序决定——那是一个隐式约定，
 * 不该成为"哪个视图生效"的理由。
 *
 * @module
 */

import type { ProbeSheetFile } from '../../../dsh-hardware-ui/src/client/document/EcadBody'
import {
  DOCUMENT_BODY_SLOT,
  type DocumentPreviewDefinition,
  type DocumentPreviewService,
  type SlotService,
} from '../../../dsh-hardware-ui/src/client/document/contract'
import { t } from '../i18n'
import { EcadProjectBody } from './EcadProjectBody'

/** 原理图文档 body 的实现标识；同时是文档 slot 的 key。 */
export const SCHEMATIC_DOCUMENT_ID = '@huaqiu/dsh-engineering-workbench/document/schematic'
/** PCB 文档 body 的实现标识；同时是文档 slot 的 key。 */
export const PCB_DOCUMENT_ID = '@huaqiu/dsh-engineering-workbench/document/pcb'

/** 一条注册：后缀、body 标识，以及 body 需要知道的文档类型。 */
interface ProjectDocument {
  readonly id: string
  readonly kind: 'schematic' | 'pcb'
  readonly extension: string
  readonly title: () => string
}

/** 两条注册的唯一定义处：判定的后缀与渲染的类型不能各写一遍。 */
function projectDocuments(): readonly ProjectDocument[] {
  return [
    { id: SCHEMATIC_DOCUMENT_ID, kind: 'schematic', extension: 'kicad_sch', title: () => t('workbench.schematic') },
    { id: PCB_DOCUMENT_ID, kind: 'pcb', extension: 'kicad_pcb', title: () => t('common.pcb') },
  ]
}

/** 工程文档 body 用到的两个座位；结构声明与 hardware-ui 的同一份契约一致。 */
export interface ProjectDocumentContext {
  readonly documentPreviews?: DocumentPreviewService
  readonly slots?: SlotService
  effect?(fn: () => (() => void) | void, label?: string): void
}

/**
 * "这个文件存在吗"只需要一次读取的成败。
 *
 * 用结构化声明而不是搬 `remote.workspaceFiles` 的完整类型：这里只调一个方法，
 * 调用点在 `client.tsx` 里做一次转换，其余知识仍归 DSH 的 remote 契约。
 */
export interface ProbeRemote {
  readBytes(
    session: string,
    path: string,
    options: { readonly range?: { readonly offset?: number; readonly length?: number } },
    signal?: AbortSignal,
    resourceAddress?: string,
  ): Promise<{ readonly ok: boolean }>
}

/**
 * 文档预览注册表要的定义，每次返回新对象（注册表拒绝重复 id，调用方不能共用）。
 * @returns 原理图与 PCB 两条定义。
 */
export function projectDocumentDefinitions(): readonly DocumentPreviewDefinition[] {
  return projectDocuments().map(definitionOf)
}

/** 一条注册对应的预览定义。 */
function definitionOf(document: ProjectDocument): DocumentPreviewDefinition {
  return {
    id: document.id,
    extensions: [document.extension],
    // `extension` 让图形视图排在内置纯文本视图之前；文本视图仍在"查看方式"里可选。
    priority: 'extension',
    title: document.title,
    loading: 'bytes-complete',
    wrap: false,
  }
}

/**
 * 子图存在性探针。
 *
 * 答案由 Host 给：经会话自己的工作区端点读一个字节，成功即可读，失败即不可读。
 * 前端不自己判断工作区里有什么。远端缺席时工厂返回 `undefined`，
 * body 把这种情况当作"列出引用但不断言存在"。
 * @param remote - 工作区读取座位；缺席时返回的工厂恒为 `undefined`。
 * @returns 每个会话一个探针工厂。
 */
function probeFactory(remote: ProbeRemote | undefined): (sessionId: string) => ProbeSheetFile | undefined {
  return (sessionId) => {
    if (remote === undefined) return undefined
    return async (path, signal, resourceAddress) => {
      try {
        const options = { range: { offset: 0, length: 1 } }
        const result = resourceAddress === undefined
          ? await remote.readBytes(sessionId, path, options, signal)
          : await remote.readBytes(sessionId, path, options, signal, resourceAddress)
        return result.ok
      } catch {
        return false
      }
    }
  }
}

/**
 * 把两条文档预览注册到宿主上。
 *
 * 每个座位都做了守卫：没有文档预览服务的宿主只是少这两种预览，工作台本身照常工作。
 * 注册包在 `ctx.effect` 里，插件卸载（或 HMR）时定义与 body 一起退休。
 * @param ctx - 带文档注册表与 slot 注册表的客户端上下文。
 * @param remote - 子图探针要用的工作区读取座位；缺席时探针缺席。
 */
export function installProjectDocumentViews(ctx: ProjectDocumentContext, remote?: ProbeRemote): void {
  const previews = ctx.documentPreviews
  const slots = ctx.slots
  if (previews === undefined || slots === undefined) return
  const effect = (fn: () => (() => void) | void, label: string): void => {
    if (ctx.effect !== undefined) ctx.effect(fn, label)
    else void fn()
  }
  const probeOf = probeFactory(remote)

  for (const document of projectDocuments()) {
    effect(() => previews.register(definitionOf(document)), `engineering-workbench: document ${document.kind}`)
    effect(() => slots.inject(DOCUMENT_BODY_SLOT, () => slots.register({
      name: DOCUMENT_BODY_SLOT,
      key: document.id,
      // 注入的切片就是 body 读的那几个字段；框架每次挂载调用一次，带上所在会话。
      inject: (sessionId: unknown) => {
        const probe = probeOf(String(sessionId))
        return { kind: document.kind, ...(probe === undefined ? {} : { probeSheet: probe }) }
      },
    }, EcadProjectBody)), `engineering-workbench: document body ${document.kind}`)
  }
}

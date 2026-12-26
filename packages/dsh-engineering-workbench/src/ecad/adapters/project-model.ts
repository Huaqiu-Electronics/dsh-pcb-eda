/**
 * 一个 KiCad 工程的完整模型。
 *
 * 取代 lite 的 `utils/kicad-project.ts`。解析、递归发现、容错策略都一样，
 * 只有数据来源换了：lite 先 `listKicadFiles(dir)` 枚举目录再逐个拉文件，
 * 而 Host 的 `/projects` 已经把工程的 sheets / boards 清单给出来了，
 * 于是这里直接用清单，再用 sheetfile 引用做一次兜底递归——
 * 清单来自 `.kicad_pro`，理论上完整，但 sheet 引用指向工程外的文件时仍需自己发现。
 *
 * 与 lite 的两个差异，都是为了贴合 dsh 的语义：
 *
 * - **Map 的 key 是绝对路径**，不是 lite 那种 `/ecc83/x.kicad_sch` 形式的 API 路径。
 *   因此子图匹配不能字符串相等，得按 basename 比（`findBySheetfile`），
 *   因为 sheetfile 字段里写的是相对文件名，可能带 `./` 或 `sub/` 前缀。
 * - **revisions 单独暴露**。dsh 的 pane 用 `path@revision` 当 React key，
 *   文件在磁盘上被改过时要换组件实例，这个信息只有读取层知道。
 */

import type { boardProto, schematicProto } from '@huaqiu/kicad-sexpr-parser'

import type { HardwareArtifactInfo, HardwareProjectInfo } from '../../../../dsh-hardware-ui/src/client/model'
import { FileSource, runLimited, type LoadFailure, type LoadScope } from './file-source'
import { basename, canonicalPath, dirname, extensionOf, resolvePath } from '../paths'
import { parseBoardText, parseSchematicText } from '@huaqiu/dsh-kicad-review-core/kicad-parse'

export type DocumentKind = 'schematic' | 'pcb'

export interface ProjectModel {
  /** 工程根（Host 给的工程路径，通常是 .kicad_pro 或其所在目录） */
  readonly projectPath: string
  readonly name: string
  /** 默认打开的入口文件 */
  readonly entryPath: string
  readonly entryKind: DocumentKind
  /** 根原理图路径；工程里没有原理图时为 undefined */
  readonly rootSchPath?: string
  readonly schematics: ReadonlyMap<string, schematicProto.I_KicadSch>
  readonly pcbs: ReadonlyMap<string, boardProto.I_KicadPCB>
  /** path → revision，供 pane 拼 React key */
  readonly revisions: ReadonlyMap<string, string>
  /** 读不出或解析不了的文件；不阻断整体 */
  readonly failures: readonly LoadFailure[]
}

export interface BuildOptions extends LoadScope {
  /** 用户当前选中的文件；在模型里存在时作为入口 */
  readonly preferPath?: string
}

const FILE_CONCURRENCY = 4
const SHEET_EXT = '.kicad_sch'
const BOARD_EXT = '.kicad_pcb'

function messageText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 按规范化路径去重，保留首次出现的顺序（工程清单里根图常被列两次） */
function dedupe(files: readonly HardwareArtifactInfo[]): HardwareArtifactInfo[] {
  const seen = new Set<string>()
  const out: HardwareArtifactInfo[] = []
  for (const file of files) {
    const key = canonicalPath(file.path)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(file)
  }
  return out
}

/** 工程清单里所有原理图，根图/入口图优先，保证它们排在最前面 */
export function sheetFilesOf(project: HardwareProjectInfo): HardwareArtifactInfo[] {
  return dedupe(
    [project.rootSheet, project.schematic, ...(project.sheets ?? [])].filter(
      (file): file is HardwareArtifactInfo => file !== undefined,
    ),
  )
}

/** 工程清单里所有板文件 */
export function boardFilesOf(project: HardwareProjectInfo): HardwareArtifactInfo[] {
  return dedupe(project.boards ?? [])
}

/** `.kicad_sch` 里声明的子图文件名；没有 sheetfile 字段时返回 undefined */
export function sheetfileOf(sheet: schematicProto.I_SchematicSheet): string | undefined {
  for (const property of sheet.properties ?? []) {
    const name = (property.name ?? '').toLowerCase()
    if (name === 'sheetfile' || name === 'sheet file') {
      const text = (property.text ?? '').trim()
      return text === '' ? undefined : text
    }
  }
  return undefined
}

/**
 * 在已加载的原理图里按 sheetfile 找对应文件。
 *
 * 不能直接用 `resolvePath` 的结果当 key：sheetfile 可能写 `ampli.kicad_sch`，
 * 而磁盘上的键是 `E:\proj\sub\ampli.kicad_sch`，两者的目录部分未必对得上
 * （KiCad 允许同一个子图被多个 sheet 共用）。所以先按 basename 比，
 * 再优先取与本文件同目录的那个。
 */
export function findBySheetfile(
  schematics: ReadonlyMap<string, unknown>,
  fromPath: string,
  declared: string,
): string | undefined {
  const target = basename(declared).toLowerCase()
  const sameDir = canonicalPath(dirname(fromPath))
  let fallback: string | undefined
  for (const path of schematics.keys()) {
    if (basename(path).toLowerCase() !== target) continue
    if (canonicalPath(dirname(path)) === sameDir) return path
    fallback ??= path
  }
  return fallback
}

/** 递归把 sheetfile 引用到的子图拉进来；已见过的路径不重复请求 */
async function discoverReferencedSheets(
  schematics: Map<string, schematicProto.I_KicadSch>,
  revisions: Map<string, string>,
  failures: LoadFailure[],
  source: FileSource,
): Promise<void> {
  const seen = new Set([...schematics.keys()].map(canonicalPath))
  for (;;) {
    const pending: string[] = []
    for (const [path, proto] of schematics) {
      for (const sheet of proto.sheets ?? []) {
        const declared = sheetfileOf(sheet)
        if (declared === undefined) continue
        const target = resolvePath(dirname(path), declared)
        if (extensionOf(target) !== SHEET_EXT) continue
        const key = canonicalPath(target)
        if (seen.has(key)) continue
        seen.add(key)
        pending.push(target)
      }
    }
    if (pending.length === 0) return

    await runLimited(FILE_CONCURRENCY, pending, async (target) => {
      const result = await source.result(target)
      if ('error' in result) {
        failures.push({ path: target, message: result.error })
        return
      }
      try {
        schematics.set(target, parseSchematicText(result.text))
        if (result.revision !== undefined) revisions.set(target, result.revision)
      } catch (error) {
        failures.push({ path: target, message: messageText(error) })
      }
    })
  }
}

/**
 * 读取并解析一个工程。
 *
 * 入口解析顺序：`preferPath`（用户当前选中且确实解析成功）→ 根原理图 → 任意原理图 → 任意板文件。
 * 全部失败时仍返回模型（schematics/pcbs 为空，failures 非空），由界面决定怎么提示，
 * 不在这里抛异常——一个坏工程不该让整个右侧面板崩掉。
 */
export async function buildProjectModel(
  project: HardwareProjectInfo,
  options: BuildOptions,
): Promise<ProjectModel> {
  const source = new FileSource(options)
  const schematics = new Map<string, schematicProto.I_KicadSch>()
  const pcbs = new Map<string, boardProto.I_KicadPCB>()
  const revisions = new Map<string, string>()
  const failures: LoadFailure[] = []

  await runLimited(FILE_CONCURRENCY, sheetFilesOf(project), async (file) => {
    const result = await source.result(file.path)
    if ('error' in result) {
      failures.push({ path: file.path, message: result.error })
      return
    }
    try {
      schematics.set(file.path, parseSchematicText(result.text))
      if (result.revision !== undefined) revisions.set(file.path, result.revision)
    } catch (error) {
      failures.push({ path: file.path, message: messageText(error) })
    }
  })

  await runLimited(FILE_CONCURRENCY, boardFilesOf(project), async (file) => {
    const result = await source.result(file.path)
    if ('error' in result) {
      failures.push({ path: file.path, message: result.error })
      return
    }
    try {
      pcbs.set(file.path, parseBoardText(result.text))
      if (result.revision !== undefined) revisions.set(file.path, result.revision)
    } catch (error) {
      failures.push({ path: file.path, message: messageText(error) })
    }
  })

  await discoverReferencedSheets(schematics, revisions, failures, source)

  const rootSchPath = project.rootSheet?.path ?? project.schematic?.path
  const preferred =
    options.preferPath !== undefined && schematics.has(options.preferPath) ? options.preferPath : undefined
  const entrySheet =
    preferred ??
    (rootSchPath !== undefined && schematics.has(rootSchPath) ? rootSchPath : undefined) ??
    schematics.keys().next().value
  const entryBoard =
    project.defaultBoard !== undefined && pcbs.has(project.defaultBoard)
      ? project.defaultBoard
      : pcbs.keys().next().value

  const entryPath = entrySheet ?? entryBoard ?? project.path
  const entryKind: DocumentKind = entrySheet !== undefined ? 'schematic' : 'pcb'

  return {
    projectPath: project.path,
    name: project.name,
    entryPath,
    entryKind,
    ...(rootSchPath === undefined ? {} : { rootSchPath }),
    schematics,
    pcbs,
    revisions,
    failures,
  }
}

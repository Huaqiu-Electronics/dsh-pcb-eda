/**
 * 原理图层次树：从已解析的工程模型里推出 sheet 层级。
 *
 * 层次关系来自 KiCad 的 sheet_path（形如 `/{rootUuid}/{sheetUuid}`），
 * 同一个 .kicad_sch 被多处引用时也能区分成不同节点。
 *
 * 与 lite 版（`utils/hierarchy.ts`）的差别只有一处，但很关键：
 * lite 的 schematics 键是 API URL，`rootDir + '/'` 前缀能直接剥出相对路径；
 * 这里键是**绝对路径**，剥相对路径必须先按分隔符对齐，再做忽略大小写的比较
 * （Windows 上 `E:\Proj\a.kicad_sch` 和 `sheetfile "a.kicad_sch"` 的目录部分未必同形）。
 * 匹配仍然按「相对根图目录的路径优先，basename 兜底」两级来，
 * 因为同一工程里不同子目录出现同名 sheet 文件是常见的。
 */

import type { schematicProto } from '@huaqiu/kicad-sexpr-parser'

import { sheetfileOf, type ProjectModel } from './adapters/project-model'
import { basename, canonicalPath, dirname, isAbsolutePath, resolvePath } from './paths'

export interface HierarchyNode {
  /** KiCad 的 sheet_path，形如 `/{rootUuid}/{sheetUuid}`；层次内唯一 */
  sheetPath: string
  /** 显示名：优先 sheetname 属性，退回文件名 */
  name: string
  /** 该页对应的 .kicad_sch 文件名（sheetfile 属性原文） */
  filename?: string
  pageNumber?: string
  /** 该页对应的已解析文档；undefined 表示层次里引用了但文件没读到 */
  document?: schematicProto.I_KicadSch
  /** 层次里引用了该 sheet，但对应文件不在已加载的集合里 */
  missing: boolean
  children: HierarchyNode[]
}

/** 取 sheet 的某个属性文本（属性名忽略大小写） */
function propertyOf(
  sheet: schematicProto.I_SchematicSheet,
  names: readonly string[],
): string | undefined {
  for (const property of sheet.properties ?? []) {
    const name = (property.name ?? '').toLowerCase()
    if (names.includes(name)) {
      const text = (property.text ?? '').trim()
      return text === '' ? undefined : text
    }
  }
  return undefined
}

/** 数字字符串比较：`2` < `10`；非数字退化成字典序 */
function comparePage(a: string, b: string): number {
  const na = Number(a)
  const nb = Number(b)
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb
  return a.localeCompare(b)
}

/** 有页码的按页码排，没有的沉底；递归处理子层 */
function sortByPage(nodes: HierarchyNode[]): void {
  const ranked = [...nodes].sort((a, b) => {
    if (a.pageNumber === undefined && b.pageNumber === undefined) return 0
    if (a.pageNumber === undefined) return 1
    if (b.pageNumber === undefined) return -1
    return comparePage(a.pageNumber, b.pageNumber)
  })
  nodes.length = 0
  nodes.push(...ranked)
  for (const node of nodes) sortByPage(node.children)
}

/**
 * 构建层次树。
 *
 * 返回数组而不是单根：工程里没有根原理图（纯 PCB 工程）时是空数组，
 * 调用方据此决定隐藏整棵树的入口。
 */
export function buildHierarchy(model: ProjectModel): HierarchyNode[] {
  const rootPath = model.rootSchPath
  if (rootPath === undefined) return []
  const rootSch = model.schematics.get(rootPath)
  if (rootSch === undefined) return []

  const byPath = new Map<string, string>()
  const byBasename = new Map<string, string[]>()
  for (const path of model.schematics.keys()) {
    byPath.set(canonicalPath(path), path)
    const name = basename(path).toLowerCase()
    const bucket = byBasename.get(name) ?? []
    bucket.push(path)
    byBasename.set(name, bucket)
  }

  // sheet_path → 页码。来源有两个：
  //   1. 顶层 sheet_instances（通常只有 root 的 "/" → "1"）
  //   2. 每个 sheet 块内部的 instances.projects[].paths[]，它的 path 只到父层，
  //      要拼上当前 sheet.uuid 才是完整路径
  const pageByPath = new Map<string, string>()
  for (const instance of rootSch.sheet_instances ?? []) {
    if (instance.path && instance.page) pageByPath.set(instance.path, instance.page)
  }
  for (const sheet of rootSch.sheets ?? []) {
    for (const project of sheet.instances?.projects ?? []) {
      for (const instance of project.paths ?? []) {
        if (instance.path && instance.page) {
          pageByPath.set(`${instance.path}/${sheet.uuid}`, instance.page)
        }
      }
    }
  }

  // Resolve against the containing sheet. A basename is safe only if it is unique.
  function findByReference(parent: string, reference: string | undefined) {
    if (!reference) {
      return
    }
    const path = isAbsolutePath(reference) ? reference : resolvePath(dirname(parent), reference)
    const exact = byPath.get(canonicalPath(path))
    if (exact) {
      return exact
    }
    const matches = byBasename.get(basename(reference).toLowerCase())
    return matches?.length === 1 ? matches[0] : undefined
  }

  const rootSheetPath = rootSch.uuid === undefined ? '/' : `/${rootSch.uuid}`

  // Reject cycles on this branch, but allow a sibling to reuse the same document.
  const ancestors = new Set<string>()
  const walk = (node: HierarchyNode, path: string): void => {
    const document = node.document
    if (document === undefined) {
      return
    }
    ancestors.add(path)
    for (const sheet of document.sheets ?? []) {
      const sheetPath = `${node.sheetPath}/${sheet.uuid}`
      const reference = sheetfileOf(sheet)
      const childPath = findByReference(path, reference)
      const child = childPath && !ancestors.has(childPath) ? model.schematics.get(childPath) : undefined
      const name = propertyOf(sheet, ['sheetname']) ?? reference ?? sheet.uuid.slice(0, 8)
      const childNode: HierarchyNode = {
        sheetPath,
        name,
        ...(reference === undefined ? {} : { filename: reference }),
        ...(pageByPath.has(sheetPath) ? { pageNumber: pageByPath.get(sheetPath)! } : {}),
        ...(child === undefined ? {} : { document: child }),
        missing: child === undefined,
        children: [],
      }
      node.children.push(childNode)
      if (childPath && child) {
        walk(childNode, childPath)
      }
    }
    ancestors.delete(path)
  }

  const root: HierarchyNode = {
    sheetPath: rootSheetPath,
    name: 'Root',
    filename: basename(rootPath),
    // 顶层 sheet_instances 里根页写的是 "/"，而 rootSheetPath 是 `/{uuid}`
    ...(pageByPath.has(rootSheetPath)
      ? { pageNumber: pageByPath.get(rootSheetPath)! }
      : pageByPath.has('/')
        ? { pageNumber: pageByPath.get('/')! }
        : {}),
    document: rootSch,
    missing: false,
    children: [],
  }
  walk(root, rootPath)
  sortByPage(root.children)
  return [root]
}

/**
 * 层次树里所有「可以打开」的页：有文档、不是缺失节点。
 *
 * 供后面的面板做「切换到某页」时的合法性判断，也便于宿主在没有选中页时
 * 挑一个默认页——根页未必是用户想看的那个。
 */
export function selectableNodes(nodes: readonly HierarchyNode[]): HierarchyNode[] {
  const out: HierarchyNode[] = []
  const walk = (list: readonly HierarchyNode[]): void => {
    for (const node of list) {
      if (!node.missing && node.document !== undefined) out.push(node)
      walk(node.children)
    }
  }
  walk(nodes)
  return out
}

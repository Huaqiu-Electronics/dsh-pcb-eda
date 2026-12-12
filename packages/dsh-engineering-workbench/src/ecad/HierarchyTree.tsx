/**
 * 原理图层次树。
 *
 * 交互沿用 lite（对齐原 ecad-viewer-app 的 SchHierarchyTreeElement）：
 *
 * - `expanded` 用 `Set<sheetPath>` 维护，首次渲染全展开（与 KiCad 默认一致）
 * - caret（▾/▸）单独可点：只切换展开/折叠，不切页
 * - 行可点：切换到该页
 * - 页码贴最右，等宽数字
 * - `activePath` 变化时自动展开所有祖先，保证高亮行可见
 *
 * 与 lite 的两处差别：
 *
 * - **配色改成按状态而不是按深度**。lite 在深色面板上用了一串亮青色（深度越深越暗），
 *   浅色底上那串青色会非常刺眼，也难以和 dsh 的墨绿文字共存。这里按「普通 / 选中 /
 *   缺失」三种状态给色，层级靠缩进和引导线表达——本来也是缩进在承担层级信息。
 * - **样式从内联搬进 CSS**（`theme.ts` 的 `.tree-row` 系列），层级引导线的颜色
 *   因此能跟着主题走，而不是写死 `rgba(255,255,255,.09)`。
 */

import { useCallback, useEffect, useState } from 'react'
import { t } from '../i18n'
import { useLocale } from '../use-locale'

import type { HierarchyNode } from './hierarchy'

export interface HierarchyTreeProps {
  nodes: readonly HierarchyNode[]
  activePath?: string
  onSelect: (node: HierarchyNode) => void
}

const INDENT = 14

/** 有子节点的路径，用于初始化「全展开」 */
function collectExpandable(nodes: readonly HierarchyNode[]): string[] {
  const paths: string[] = []
  const walk = (list: readonly HierarchyNode[]): void => {
    for (const node of list) {
      if (node.children.length > 0) paths.push(node.sheetPath)
      walk(node.children)
    }
  }
  walk(nodes)
  return paths
}

/** `/{a}/{b}/{c}` → [`/{a}/{b}`, `/{a}`]，由近及远 */
function ancestorPaths(sheetPath: string): string[] {
  const ancestors: string[] = []
  let current = sheetPath
  for (;;) {
    const index = current.lastIndexOf('/')
    if (index <= 0) break
    current = current.slice(0, index)
    ancestors.push(current)
  }
  return ancestors
}

export function HierarchyTree({ nodes, activePath, onSelect }: HierarchyTreeProps) {
  useLocale()
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(collectExpandable(nodes)))

  // 工程重建（nodes 换了一份）时把新出现的分支并进展开集合，
  // 但不覆盖用户已经折叠过的选择
  useEffect(() => {
    setExpanded((previous) => {
      const next = new Set(previous)
      for (const path of collectExpandable(nodes)) next.add(path)
      return next
    })
  }, [nodes])

  // 跳到某个深层页时（树里点、或者外部按文件打开）展开它的所有祖先
  useEffect(() => {
    if (activePath === undefined) return
    setExpanded((previous) => {
      const next = new Set(previous)
      for (const path of ancestorPaths(activePath)) next.add(path)
      return next
    })
  }, [activePath])

  const toggleExpanded = useCallback((sheetPath: string) => {
    setExpanded((previous) => {
      const next = new Set(previous)
      if (next.has(sheetPath)) next.delete(sheetPath)
      else next.add(sheetPath)
      return next
    })
  }, [])

  if (nodes.length === 0) {
    return <div className="tree-empty">{t('ecad.noHierarchyInformation')}</div>
  }

  return (
    <div role="tree" aria-label={t('ecad.schematicHierarchy')}>
      {nodes.map((node) => (
        <TreeNode
          key={node.sheetPath}
          node={node}
          depth={0}
          expanded={expanded}
          activePath={activePath}
          onToggleExpand={toggleExpanded}
          onSelect={onSelect}
        />
      ))}
    </div>
  )
}

interface TreeNodeProps {
  node: HierarchyNode
  depth: number
  expanded: ReadonlySet<string>
  activePath?: string
  onToggleExpand: (sheetPath: string) => void
  onSelect: (node: HierarchyNode) => void
}

function TreeNode({ node, depth, expanded, activePath, onToggleExpand, onSelect }: TreeNodeProps) {
  const hasChildren = node.children.length > 0
  const isExpanded = expanded.has(node.sheetPath)
  const isActive = node.sheetPath === activePath
  const clickable = !node.missing && node.document !== undefined

  return (
    <div role="treeitem" aria-expanded={hasChildren ? isExpanded : undefined} aria-selected={isActive}>
      <div
        className="tree-row"
        data-active={isActive}
        data-missing={node.missing}
        tabIndex={clickable ? 0 : -1}
        style={{ paddingLeft: depth * INDENT + 2 }}
        onClick={(event) => {
          if (!clickable) return
          // caret 自己 stopPropagation，这里只剩「整行点击」
          onSelect(node)
        }}
        onKeyDown={(event) => {
          if (!clickable) return
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            onSelect(node)
          }
        }}
        title={node.missing ? t('ecad.missingFile') + (node.filename ?? t('ecad.unknown')) : (node.filename ?? node.sheetPath)}
      >
        {/* 层级引导线：每层祖先一条极淡竖线，深一点的层级才看得出从属关系 */}
        {depth > 0 && (
          <div className="tree-guide" aria-hidden>
            {Array.from({ length: depth }, (_, index) => (
              <span key={index} style={{ left: 2 + index * INDENT + INDENT / 2 }} />
            ))}
          </div>
        )}
        <span
          className="tree-caret"
          onClick={(event) => {
            event.stopPropagation()
            if (hasChildren) onToggleExpand(node.sheetPath)
          }}
        >
          {hasChildren ? (isExpanded ? '▾' : '▸') : ''}
        </span>
        <span className="tree-label">{node.name}</span>
        {node.pageNumber !== undefined && <span className="tree-page">P{node.pageNumber}</span>}
      </div>
      {hasChildren && isExpanded && (
        <div role="group">
          {node.children.map((child) => (
            <TreeNode
              key={child.sheetPath}
              node={child}
              depth={depth + 1}
              expanded={expanded}
              activePath={activePath}
              onToggleExpand={onToggleExpand}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}
    </div>
  )
}

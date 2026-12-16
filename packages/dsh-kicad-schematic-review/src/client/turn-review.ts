import { REVIEW_TOOL, type ReviewResult } from '../review-result.js'

export interface ReviewTurn {
  turn: number
  status: string
  end?: { data: { reason: { kind: string } } }
}

export interface ReviewChat {
  locations: { getTurn(turn: number): readonly string[] }
  nodes: { get(key: string): unknown }
}

interface ToolBlock {
  kind?: string
  seq?: number
  call?: { name?: string }
  subCalls?: unknown[]
  content?: { type: string; text?: string }[]
  isError?: boolean
}

export function reviewForTurn(turn: ReviewTurn | undefined, chat: ReviewChat | undefined): ReviewResult | undefined {
  return resultForTurn<ReviewResult>(turn, chat, REVIEW_TOOL)
}

export function resultForTurn<T>(turn: ReviewTurn | undefined, chat: ReviewChat | undefined, tool: string,
  scope: 'last-tool' | 'last-publish' = 'last-tool'): T | undefined {
  if (turn?.status !== 'closed' || turn.end?.data.reason.kind !== 'completed' || !chat) return
  let last: ToolBlock | undefined
  const visited = new Set<unknown>()
  function walk(value: unknown) {
    if (!value || typeof value !== 'object' || visited.has(value)) return
    visited.add(value)
    const block = value as ToolBlock
    if (block.subCalls?.length) {
      block.subCalls.forEach(walk)
    } else if (block.kind === 'tool-result' && (scope === 'last-tool' || block.call?.name === tool)
      && typeof block.seq === 'number' && block.seq >= (last?.seq ?? -1)) {
      last = block
    }
  }
  for (const key of chat.locations.getTurn(turn.turn)) {
    const node = chat.nodes.get(key) as { kind?: string; data?: { root?: unknown } } | undefined
    if (node?.kind === 'tool-call') walk(node.data?.root)
  }
  if (last?.call?.name !== tool || last.isError) return
  const text = last.content?.find(block => block.type === 'text')?.text
  if (!text) return
  try {
    const result = JSON.parse(text)
    if (result?.ok === true && result.version === 1 && Array.isArray(result.findings)) return result
  } catch {
    // A malformed or failed result has no card.
  }
}

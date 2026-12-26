import { resultForTurn, type ReviewChat, type ReviewTurn } from '@huaqiu/dsh-kicad-review-core/client'
import { REVIEW_TOOL, type ReviewResult } from '../review-result.js'

export type { ReviewChat, ReviewTurn }
export { resultForTurn }

export function reviewForTurn(turn: ReviewTurn | undefined, chat: ReviewChat | undefined): ReviewResult | undefined {
  return resultForTurn<ReviewResult>(turn, chat, REVIEW_TOOL)
}

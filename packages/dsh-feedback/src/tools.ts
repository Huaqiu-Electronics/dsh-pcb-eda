import { defineTool } from '@deepseek-ai/dsh-tools'
import type { FeedbackService } from './service.js'

export const TOOL_NAMES = ['prepare_user_feedback', 'show_my_feedback'] as const
const output = {
  schema: { type: 'json' as const },
  render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }],
}
export function createFeedbackTools(service: FeedbackService) {
  return [
    defineTool({
      name: TOOL_NAMES[0],
      description: 'Prepare a DSH user-feedback draft after collecting the issue, expected/actual behavior and reproduction steps. Opens an interactive card where the user can edit it, verify their feedback email and explicitly confirm submission. This tool DOES NOT submit feedback. Do not ask for email verification codes, cookies or tokens in chat or pass them to tools. Do not claim submission until the user confirms a successful receipt. Avoid including credentials, private project files or logs without user consent. Tell the user to finish the feedback card.',
      parameters: {
        title: { type: 'string', required: true, description: 'Concise issue title, at most 100 UTF-8 bytes (about 33 Chinese characters).' },
        description: { type: 'string', required: true, description: 'User-reviewed factual issue description and reproduction steps. Do not fabricate context or attach logs automatically.' },
      },
      output,
      async execute(args) {
        const draft = service.prepare(args.title, args.description, 'submit')
        return { status: 'needs_user_action', requestId: draft.id, kind: 'submit', title: draft.title, description: draft.description }
      },
    }),
    defineTool({
      name: TOOL_NAMES[1],
      description: 'Open the current user’s feedback list card in DSH, including processing status and official responses. The user verifies their feedback email in the card if needed. Do not request email verification codes in chat. The actual list appears in the card, not this tool result; never invent feedback records or statuses.',
      parameters: {}, output,
      async execute() {
        const request = service.prepare('', '', 'list')
        return { status: 'needs_user_action', requestId: request.id, kind: 'list' }
      },
    }),
  ]
}

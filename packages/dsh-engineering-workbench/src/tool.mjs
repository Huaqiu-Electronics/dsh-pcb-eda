import { randomUUID } from 'node:crypto'
import { TOOL, MODES, validRequest } from './navigation.mjs'
import { t } from './i18n.ts'

export const name = '@huaqiu/dsh-engineering-workbench'
export const inject = ['tools']

export function apply(ctx) {
  ctx.effect(() => ctx.tools.register({
    name: TOOL,
    description: 'Open the engineering workbench in the current conversation’s right pane. Use only when the user asks to open, show, compare or locate an engineering artifact. Choose design for a schematic/PCB, mechanical for enclosure or part models, review for side-by-side, manufacture for BOM, orders for the account’s Huaqiu PCB/PCBA/3D-print order list. Never use for general questions. This is navigation only and does not place orders. Supply the project when multiple KiCad projects exist; orders needs no project.',
    parameters: { type: 'object', additionalProperties: false, required: ['view'], properties: {
      view: { type: 'string', enum: MODES },
      action: { type: 'string', enum: ['open','suggest'], description: 'open when explicitly requested; suggest displays a button that the engineer can choose.' },
      path: { type: 'string', description: 'Exact board or sheet path in this workspace, if known.' },
      project: { type: 'string', description: 'Exact KiCad project file, if known.' },
      reference: { type: 'string', description: 'Component reference to inspect or select, such as J1.' },
    }},
    output: { schema: {}, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(args) {
      if (args?.schematicFocus !== undefined || args?.pcbFocus !== undefined || !validRequest(args)) throw new Error(t('tool.selectAValidViewAnd'))
      return { ...args, requestId: randomUUID(), issuedAt: Date.now() }
    },
  }), 'workbench navigation tool')
}

import type { Context } from '@deepseek-ai/cordis'
import { registerSkill } from '@huaqiu/kicad-plugin-utils'
import { Config, type Input } from './config.ts'
import { apply as registerSearch } from './tools.ts'
import { apply as registerDownload } from './download-core/index.ts'
import { adaptTool, type HqEdge } from './kicad-download.ts'

export { Config }
export const name = '@huaqiu/dsh-tool-eda-module-search'
export const inject = ['tools', 'fs', 'sandboxPolicy', 'skills'] as const

/** Catalog queries are independent of the host. Resolve the active project only at download time. */
export function apply(ctx: Context, input: Input = {}): void {
  if (process.env.DSH_ENABLE_EDA_SEARCH !== '1') return
  const config = Config(input)
  registerSearch({ tools: { register: tool => ctx.effect(() => ctx.tools.register(tool)) } }, config.search)
  registerDownload({
    effect: callback => ctx.effect(callback),
    fs: ctx.fs,
    sandboxPolicy: ctx.sandboxPolicy,
    tools: { register: tool => ctx.tools.register(adaptTool(tool, () => ctx.get('hqEdge') as HqEdge | undefined)) },
  }, config.download)
  registerSkill(ctx, 'eda-module-search', new URL('../skills/eda-module-search/SKILL.md', import.meta.url))
}

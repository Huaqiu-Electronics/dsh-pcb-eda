import type { Context } from '@deepseek-ai/cordis'
import { registerSkill } from '@huaqiu/kicad-plugin-utils'
import { Config, validateConfig } from './config.ts'
import { createKicadLibraryTools } from './tools.ts'

export { Config }
export const name = '@huaqiu/dsh-tool-kicad-part-selection'
export const inject = ['tools', 'fs', 'sandboxPolicy', 'skills'] as const

/** Keep catalog search and supply chain tools in dsh-tool-part-search. */
export function apply(ctx: Context, input: Partial<Config> = {}): void {
  const config = Config(input)
  validateConfig(config)
  for (const tool of createKicadLibraryTools(ctx, config)) {
    ctx.effect(() => ctx.tools.register(tool))
  }
  registerSkill(ctx, 'kicad-part-selection', new URL('../skills/kicad-part-selection/SKILL.md', import.meta.url))
}

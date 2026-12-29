/** Shared catalog, datasheet and KiCad library tools. */
import { registerSkill } from '@huaqiu/kicad-plugin-utils'
import { Config, validateConfig } from './kicad/config.ts'
import { createKicadLibraryTools } from './kicad/tools.ts'
export { Config }

import type { Context } from '@deepseek-ai/cordis'
import { getLogger, type PluginLogger } from '@huaqiu/dsh-plugin-log'
import { createPartSearch } from './service.ts'
import { createPartSearchTools } from './tools.ts'

/** Plugin id — matches package.json. */
export const name = '@huaqiu/dsh-tool-part-search'

/** Cordis services this half depends on: the DSH node tool registry. */
export const inject = ['tools'] as const

/**
 * Lazy: a module-level `const log = getLogger(...)` would call `getLogger()` at
 * import time, which on bootstrap touches `dshHomePath('logs')` (transitively
 * via the unified-sink directory resolution). Tests that
 * `vi.mock('@deepseek-ai/dsh-home-paths', …)` get their TMP constant in scope
 * only after the mock factory, so defer the call until `apply()` runs.
 */
let _log: PluginLogger | null = null
function log(): PluginLogger {
  if (_log === null) _log = getLogger('dsh-part-search')
  return _log
}

export function apply(ctx: Context, input: Partial<Config> = {}): () => void {
  if (!ctx.tools || typeof ctx.tools.register !== 'function') {
    throw new Error('@huaqiu/dsh-tool-part-search requires the DSH `tools` service (ctx.tools.register).')
  }
  ctx.inject(['skills'], scoped => {
    registerSkill(scoped, 'kicad-part-selection', new URL('../skills/kicad-part-selection/SKILL.md', import.meta.url))
  })
  if (process.env.DSH_ENABLE_EDA_SEARCH !== '1') return () => {}

  const config = Config(input)
  validateConfig(config)
  const catalog = createPartSearchTools(createPartSearch())
  const { readOnly, createImport } = createKicadLibraryTools(config)
  const disposers = [...catalog, ...readOnly].map(tool => ctx.effect(() => ctx.tools.register(tool)))

  // Keep catalog access independent of optional host services and their startup order.
  ctx.inject(['fs', 'sandboxPolicy'], scoped => {
    scoped.effect(() => scoped.tools.register(createImport(scoped)))
  })
  log().info('registered read-only agent tools', { tools: disposers.length })

  return function dispose() {
    for (const disposeTool of disposers) {
      try {
        disposeTool()
      } catch {
        // One failing unregister must not hide the others.
      }
    }
  }
}

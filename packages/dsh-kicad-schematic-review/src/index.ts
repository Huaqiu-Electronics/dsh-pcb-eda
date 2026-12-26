import { readFileSync } from 'node:fs'
import { basename, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { createCircuitRulesTool } from './circuit-rules.js'
import { createDatasheetLookupTool } from './datasheet/lookup.js'
import { createPublishReviewTool } from './publish-review.js'
import { exportNativeNetlist, KiCadCliStartError, message, type Runtime } from './runner.js'
import { json, output, publisher, workspace, type ErcContext } from './tool-context.js'

export type { ErcContext } from './tool-context.js'

export const name = '@huaqiu/dsh-kicad-erc'
export const inject = ['tools', 'skills', 'fs', 'sandboxPolicy'] as const
const skillId = 'kicad-erc-review'
const skillDir = fileURLToPath(new URL('../skills/kicad-erc-review/', import.meta.url))

export interface ErcConfig {
  kicadCliPath?: string
  pythonPath?: string
  uvPath?: string
  timeoutMs?: number
}

function resolveRuntime(config: ErcConfig): Runtime {
  const timeoutMs = config.timeoutMs ?? 60_000
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 600_000) {
    throw new Error('timeoutMs must be an integer between 1 and 600000')
  }
  return {
    scriptsDir: join(skillDir, 'scripts'),
    kicadCli: config.kicadCliPath?.trim() || process.env.KICAD_CLI_PATH || 'kicad-cli',
    python: config.pythonPath?.trim() || process.env.DSH_KICAD_PYTHON || 'python',
    uv: config.uvPath?.trim() || 'uv',
    timeoutMs,
  }
}

export function createTools(ctx: ErcContext, runtime: Runtime) {
  const exportNetlist = defineTool({
    name: 'kicad_export_netlist',
    description: 'Export the native KiCad XML netlist for the saved root schematic. Returns the XML path, review input path and source hashes. '
      + 'Use the netlist to trace actual connections by reference and pin number.',
    parameters: {
      schematicPath: { type: 'string', required: true, description: 'Saved root .kicad_sch, relative to or inside the DSH workspace.' },
      kicadCliPath: { type: 'string', description: 'Recovery only: absolute local path to kicad-cli from get_eda_host_info installation.executables. Applies to this export.' },
    },
    output,
    async execute(args, exec) {
      try {
        const { root, cwd, session } = await workspace(ctx, exec)
        const target = await ctx.fs.resolve(args.schematicPath, { cwd, signal: exec.signal })
        if (!isAbsolute(target.displayPath) || !ctx.fs.contains(root, target)
          || !target.displayPath.toLowerCase().endsWith('.kicad_sch')
          || (await ctx.fs.stat(target, exec.signal))?.type !== 'file') {
          throw new Error('schematicPath must be an existing .kicad_sch inside the current workspace')
        }
        const kicadCliPath = args.kicadCliPath?.trim()
        if (args.kicadCliPath !== undefined && (!kicadCliPath || !isAbsolute(kicadCliPath)
          || !/^kicad-cli(?:\.exe)?$/i.test(basename(kicadCliPath))
          || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(kicadCliPath)))) {
          throw new Error('kicadCliPath must be an absolute local path to kicad-cli')
        }
        const exportRuntime = kicadCliPath ? { ...runtime, kicadCli: kicadCliPath } : runtime
        const publish = publisher(ctx, exec, root, session, 'netlist')
        return json(await exportNativeNetlist(exportRuntime, target.displayPath, root.displayPath, exec.signal, publish))
      } catch (error) {
        exec.signal.throwIfAborted()
        if (error instanceof KiCadCliStartError) {
          return json({ ok: false, code: 'CLI_START_FAILED', error: error.message })
        }
        return json({ ok: false, error: message(error) })
      }
    },
  })

  return [
    exportNetlist,
    createCircuitRulesTool(ctx, runtime),
    createDatasheetLookupTool(ctx, runtime),
    createPublishReviewTool(ctx, runtime),
  ]
}

export function apply(ctx: ErcContext, config: ErcConfig = {}) {
  const content = readFileSync(join(skillDir, 'SKILL.md'), 'utf8')
  const registry = ctx.skills.register({
    name: skillId,
    description: 'Review a saved KiCad schematic using its native netlist, selected circuit rules and datasheets.',
    content,
    source: 'runtime',
    resourceBase: { kind: 'directory', path: skillDir },
  })
  const tools = createTools(ctx, resolveRuntime(config)).map(tool => ctx.tools.register(tool))
  return () => {
    for (const dispose of tools.reverse()) dispose()
    registry()
  }
}

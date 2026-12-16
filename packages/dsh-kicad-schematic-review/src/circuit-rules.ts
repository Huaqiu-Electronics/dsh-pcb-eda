import { isAbsolute, join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { message, object, runCommand, type Runtime } from './runner.js'
import { json, output, publisher, workspace, type ErcContext } from './tool-context.js'

export function createCircuitRulesTool(ctx: ErcContext, runtime: Runtime) {
  return defineTool({
    name: 'kicad_check_circuit_rules',
    description: 'Run selected kicad-happy circuit rules on an existing native KiCad XML netlist. '
      + 'Returns a findings report and counts. A zero count only describes the selected rules and recognized circuits.',
    parameters: {
      netlistPath: { type: 'string', required: true, description: 'The files.netlist path from kicad_export_netlist in the current workspace.' },
      rules: { type: 'array', items: { type: 'string' }, description: 'Rule IDs. Omit to run SP-001 (bypassed two-pin parts) and PR-001 (I2C bus checks).' },
    },
    output,
    async execute(args, exec) {
      try {
        if (args.rules?.length === 0) throw new Error('rules must contain at least one rule ID when provided')
        const { root, cwd, session } = await workspace(ctx, exec)
        const target = await ctx.fs.resolve(args.netlistPath, { cwd, signal: exec.signal })
        if (!isAbsolute(target.displayPath) || !ctx.fs.contains(root, target)
          || !target.displayPath.toLowerCase().endsWith('.xml')
          || (await ctx.fs.stat(target, exec.signal))?.type !== 'file') {
          throw new Error('netlistPath must be an existing KiCad XML netlist inside the current workspace')
        }
        const { stdout } = await runCommand(runtime.python, [
          '-B', '-X', 'utf8', join(runtime.scriptsDir, 'circuit_rules.py'),
          ...[...new Set(args.rules ?? [])].map(rule => `--rule=${rule}`),
          target.displayPath,
        ], root.displayPath, runtime.timeoutMs, exec.signal)
        const report = object(JSON.parse(stdout))
        if (!Array.isArray(report.findings) || typeof report.netlistSha256 !== 'string') {
          throw new Error('Invalid circuit rules report')
        }
        const publish = publisher(ctx, exec, root, session, 'circuit-rules')
        const file = await publish('circuit-rules.json', stdout)
        return json({
          ok: true, netlistPath: target.displayPath, netlistSha256: report.netlistSha256,
          rules: report.rules, summary: report.summary, files: { circuitRules: file },
        })
      } catch (error) {
        exec.signal.throwIfAborted()
        return json({ ok: false, error: message(error) })
      }
    },
  })
}

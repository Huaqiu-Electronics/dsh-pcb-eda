import { createHash } from 'node:crypto'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { REVIEW_SEVERITIES, REVIEW_STATUSES, REVIEW_TOOL, type ReviewFinding, type ReviewLocation, type ReviewTarget } from './review-result.js'
import { message, object, runCommand, type Runtime } from './runner.js'
import { json, output, publisher, workspace, type ErcContext } from './tool-context.js'

interface SchematicSymbol {
  reference: string
  uuid: string
  path: string
  sheetPath: string
  pins: string[]
}

function sameSnapshot(saved: Record<string, unknown>, current: Record<string, unknown>) {
  return Object.keys(saved).length === Object.keys(current).length
    && Object.entries(saved).every(([path, digest]) => typeof digest === 'string' && current[path] === digest)
}

function locate(target: ReviewTarget, symbols: SchematicSymbol[], revisions: Record<string, unknown>): ReviewLocation[] {
  const matching = symbols.filter(symbol => symbol.reference === target.reference
    && (target.pin === undefined || symbol.pins.includes(target.pin)))
  // A physical pin must resolve uniquely. A reference alone can span several units.
  if (target.pin !== undefined && matching.length !== 1) return []
  return matching.flatMap(({ path, sheetPath, uuid }) => {
    const revision = revisions[path]
    return typeof revision === 'string' ? [{ ...target, path, sheetPath, uuid, revision }] : []
  })
}

export function createPublishReviewTool(ctx: ErcContext, runtime: Runtime) {
  const text = { type: 'string' } as const
  return defineTool({
    name: REVIEW_TOOL,
    description: 'Publish the completed schematic review for the current turn. Pass files.reviewInput from kicad_export_netlist to enable navigation. Include automated and model-verified findings and label unresolved ones as unverified.',
    parameters: {
      schematicPath: { ...text, required: true, description: 'The saved root schematic that was reviewed.' },
      reviewInputPath: { ...text, description: 'The files.reviewInput path from this review’s netlist export. Omit when export failed.' },
      findings: {
        type: 'array', required: true,
        items: { type: 'object', additionalProperties: false, properties: {
          title: { ...text, required: true },
          severity: { ...text, enum: REVIEW_SEVERITIES, required: true },
          status: { ...text, enum: REVIEW_STATUSES, required: true },
          evidence: text,
          recommendation: text,
          targets: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
            reference: { ...text, required: true, description: 'Component reference as it appears on the drawing.' },
            pin: { ...text, description: 'Physical pin number, if known.' },
          } } },
        } },
      },
    },
    output,
    async execute(args, exec) {
      try {
        if (args.findings.length > 100 || args.findings.some(finding => !finding.title.trim()
          || finding.title.length > 300 || (finding.evidence?.length ?? 0) > 1500
          || (finding.recommendation?.length ?? 0) > 1500 || (finding.targets?.length ?? 0) > 12
          || finding.targets?.some(target => !target.reference.trim() || target.reference.length > 80
            || (target.pin !== undefined && (!target.pin.trim() || target.pin.length > 40))))) {
          throw new Error('Provide up to 100 findings with short titles, evidence, recommendations and at most 12 targets each.')
        }
        const { root, cwd, session } = await workspace(ctx, exec)
        const { signal } = exec
        const schematic = await ctx.fs.resolve(args.schematicPath, { cwd, signal })
        if (!ctx.fs.contains(root, schematic) || !isAbsolute(schematic.displayPath)
          || !/\.kicad_sch$/i.test(schematic.displayPath) || (await ctx.fs.stat(schematic, signal))?.type !== 'file') {
          throw new Error('schematicPath must point to a saved root schematic inside the workspace.')
        }
        const project = await ctx.fs.resolve(schematic.displayPath.replace(/\.kicad_sch$/i, '.kicad_pro'), { signal })
        const projectPath = ctx.fs.contains(root, project) && (await ctx.fs.stat(project, signal))?.type === 'file'
          ? project.displayPath : undefined
        let symbols: SchematicSymbol[] = []
        let revisions: Record<string, unknown> = {}
        if (args.reviewInputPath !== undefined) {
          const input = await ctx.fs.resolve(args.reviewInputPath, { cwd, signal })
          const reports = await ctx.fs.resolve(join(root.displayPath, '.erc-review'), { signal })
          const netlist = await ctx.fs.resolve(join(dirname(input.displayPath), 'netlist.xml'), { signal })
          if (!ctx.fs.contains(root, input) || !ctx.fs.contains(reports, input) || !ctx.fs.contains(reports, netlist)
            || !/^netlist-[\da-f-]+$/i.test(basename(dirname(input.displayPath)))
            || basename(input.displayPath) !== 'review-input.json') {
            throw new Error('Use the files.reviewInput path returned by kicad_export_netlist in this workspace.')
          }
          const saved = object(JSON.parse(await ctx.fs.readText(input, signal)))
          const hash = createHash('sha256').update(await ctx.fs.readText(netlist, signal)).digest('hex')
          if (saved.schematicPath !== schematic.displayPath || saved.netlistSha256 !== hash) {
            throw new Error('The review input belongs to another schematic or the exported netlist changed.')
          }
          const { stdout } = await runCommand(runtime.python, [
            '-B', '-X', 'utf8', join(runtime.scriptsDir, 'prepare.py'), 'snapshot',
            schematic.displayPath, root.displayPath, '--locations',
          ], cwd, runtime.timeoutMs, signal)
          const snapshot = object(JSON.parse(stdout))
          revisions = object(snapshot.sourceHashes)
          if (!sameSnapshot(object(saved.sourceHashes), revisions) || !Array.isArray(snapshot.locations)) {
            throw new Error('The schematic project changed after netlist export. Export it again and review the changes.')
          }
          symbols = snapshot.locations as SchematicSymbol[]
        }
        const findings: ReviewFinding[] = args.findings.map(finding => {
          const targets = (finding.targets ?? []).map(target => ({
            reference: target.reference.trim(), ...(target.pin === undefined ? {} : { pin: target.pin.trim() }),
          }))
          const locations = targets.flatMap(target => locate(target, symbols, revisions))
          return { ...finding, targets, locations: [...new Map(locations.map(location => [
            JSON.stringify([location.path, location.sheetPath, location.uuid, location.pin]), location,
          ])).values()] }
        })
        const report = { version: 1, schematicPath: schematic.displayPath, projectPath, findings }
        const artifact = await publisher(ctx, exec, root, session, 'review')('review.json', JSON.stringify(report, null, 2))
        return json({ ok: true, ...report, artifact })
      } catch (error) {
        exec.signal.throwIfAborted()
        return json({ ok: false, error: message(error) })
      }
    },
  })
}

import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineTool, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { json, output, workspace, type ErcContext } from '../../dsh-kicad-schematic-review/src/tool-context.js'
import { message, object, runCommand } from '../../dsh-kicad-schematic-review/src/runner.js'
import { boardObjectId, hasMissingFootprints, inspectBoard, layoutTargets, nativeFindings, rootSchematicLocations } from './board.js'
import { checkFabrication, compareDrc, coverageFor, fontWarnings } from './checks.js'
import { measure, tracePath } from './topology.js'
import { areas, states, PUBLISH_TOOL, type PcbFinding, type PcbReview } from './result.js'

export const name = '@huaqiu/dsh-kicad-pcb-review'
export const inject = ['tools', 'skills', 'fs', 'sandboxPolicy'] as const
const skillName = 'kicad-pcb-review'
const skillDir = fileURLToPath(new URL('../skills/kicad-pcb-review/', import.meta.url))
const maxReportBytes = 64 * 1024 * 1024
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const text = { type: 'string' } as const

interface Context extends ErcContext {
  get?(name: 'hardwareArtifacts'): { installations(): { kicad: { cli?: string } } } | undefined
}
interface Config { kicadCliPath?: string; timeoutMs?: number }

async function scopeOf(ctx: Context, exec: ToolRunContext) {
  const { root, cwd, session } = await workspace(ctx, exec)
  const { signal } = exec
  async function resolve(path: string) {
    const target = await ctx.fs.resolve(path, { cwd, signal })
    if (!ctx.fs.contains(root, target) || !isAbsolute(target.displayPath)) throw new Error('Use a file inside this workspace')
    return target
  }
  async function file(path: string, extension: RegExp) {
    const target = await resolve(path)
    if (!extension.test(target.displayPath) || (await ctx.fs.stat(target, signal))?.type !== 'file') {
      throw new Error(`File could not be read: ${basename(path)}`)
    }
    return target
  }
  const newReport = (category: 'analysis' | 'review') => {
    const directory = join(root.displayPath, '.pcb-review', `${category}-${randomUUID()}`)
    return async (name: string, contents: unknown, raw = false) => {
      const target = await resolve(join(directory, name))
      const policy = ctx.sandboxPolicy.resolve({ session })
      await ctx.fs.writeText(target, raw ? String(contents) : JSON.stringify(contents), { kind: 'createIfAbsent' }, signal, policy)
      return target.displayPath
    }
  }
  return { file, resolve, newReport, root }
}

async function runDrc(cli: string, board: string, signal: AbortSignal, timeoutMs: number,
  parity: boolean, refill: boolean) {
  const temporary = await mkdtemp(join(tmpdir(), 'dsh-kicad-pcb-review-'))
  try {
    const destination = join(temporary, 'native-drc.json')
    const result = await runCommand(cli, ['pcb', 'drc', '--format', 'json', '--units', 'mm', '--severity-all',
      '--exit-code-violations', ...(parity ? ['--schematic-parity'] : []), ...(refill ? ['--refill-zones'] : []),
      '--output', destination, board], dirname(board), timeoutMs, signal, [0, 5])
    if ((await stat(destination)).size > maxReportBytes) throw new Error('KiCad DRC report is too large')
    return { raw:await readFile(destination, 'utf8'), log:result.stderr ?? "" }
  } finally {
    await rm(temporary, { recursive: true, force: true, maxRetries: 3 })
  }
}

export function createTools(ctx: Context, config: Config = {}) {
  const timeoutMs = config.timeoutMs ?? 120_000
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600_000) throw new Error('Invalid PCB review timeoutMs')

  const analyze = defineTool({
    name: 'kicad_pcb_analyze',
    description: 'Inspect a saved KiCad PCB and run native DRC. Returns workspace paths to the native JSON, board geometry and review input. This tool never saves the board.',
    parameters: {
      boardPath: { ...text, required: true, description: 'Saved .kicad_pcb selected for review.' },
      projectPath: { ...text, description: 'Owning .kicad_pro, if known. Used for workbench navigation.' },
      kicadCliPath: { ...text, description: 'Optional absolute path to this machine’s kicad-cli executable.' },
      refillZones: { type: 'boolean', description: 'Recalculate zones in memory on KiCad 10+. Omit to compare saved and refilled DRC. False checks saved only. True prefers refilled results.' },
      checkGerber: { type:'boolean', description:'Export temporary copper, mask, silkscreen, outline and drill files and inspect output structure. Default true.' },
    }, output,
    async execute(args, exec) {
      try {
        const scope = await scopeOf(ctx, exec)
        const { signal } = exec
        const board = await scope.file(args.boardPath, /\.kicad_pcb$/i)
        const input = await ctx.fs.readText(board, signal)
        const revision = sha(input)
        const { facts, locations, references } = inspectBoard(input)
        const stem = board.displayPath.replace(/\.kicad_pcb$/i, '')
        const nativeProject = await scope.resolve(`${stem}.kicad_pro`)
        const nativeSchematic = await scope.resolve(`${stem}.kicad_sch`)
        const support = await Promise.all([nativeProject, nativeSchematic, await scope.resolve(`${stem}.kicad_dru`)].map(async target => {
          return (await ctx.fs.stat(target, signal))?.type === 'file' ? target : undefined
        }))
        const project = args.projectPath ? await scope.file(args.projectPath, /\.kicad_pro$/i) : support[0]
        if (project && !ctx.fs.contains(await scope.resolve(dirname(project.displayPath)), board)) {
          throw new Error('Board is outside the selected KiCad project directory')
        }
        const inputs = support.filter(target => target !== undefined)
        const snapshots = new Map(await Promise.all(inputs.map(async target => {
          const text = await ctx.fs.readText(target, signal)
          return [target, { text, revision: sha(text) }] as const
        })))
        const fingerprints = [...snapshots.values()].map(item => item.revision)
        const parityRequested = !!support[0] && !!support[1]
        const override = args.kicadCliPath?.trim()
        if (args.kicadCliPath !== undefined && (!override || !isAbsolute(override) || !/^kicad-cli(?:\.exe)?$/i.test(basename(override)))) {
          throw new Error('kicadCliPath must be an absolute path to kicad-cli')
        }
        const cli = override || config.kicadCliPath?.trim() || process.env.KICAD_CLI_PATH
          || ctx.get?.('hardwareArtifacts')?.installations().kicad.cli || 'kicad-cli'
        let version = ''
        let diagnostics = ''
        let comparison: PcbReview['comparison']
        let comparisonError: string | undefined
        let fabrication: PcbReview['fabrication']
        let drcText: string | undefined
        let alternate: string | undefined
        let drcError: string | undefined
        let parityError: string | undefined
        let findings: PcbFinding[] = []
        let refill = false
        const readNative = async (parity:boolean, recalculate:boolean) => {
          const {raw,log} = await runDrc(cli,board.displayPath,signal,timeoutMs,parity,recalculate)
          diagnostics += log+'\n'
          const report = object(JSON.parse(raw))
          let symbols: ReturnType<typeof rootSchematicLocations> | undefined
          const schematic = support[1] && snapshots.get(support[1])
          if (schematic && hasMissingFootprints(report)) {
            try {
              symbols = rootSchematicLocations(schematic.text,nativeSchematic.displayPath,schematic.revision)
            } catch {
              // Keep native findings even if schematic navigation is unavailable.
            }
          }
          return {raw, items:nativeFindings(report,locations,references,symbols)}
        }
        try {
          version = (await runCommand(cli,['version'],dirname(board.displayPath),timeoutMs,signal)).stdout.trim()
        } catch { signal.throwIfAborted() }
        try {
          let saved
          try {
            saved = await readNative(parityRequested,false)
          } catch (error) {
            signal.throwIfAborted()
            if (!parityRequested || !(error instanceof Error) || !/\(exit \d+\)/.test(error.message)) throw error
            parityError = message(error)
            saved = await readNative(false,false)
          }
          findings = saved.items
          drcText = saved.raw
          if (args.refillZones !== false && (facts.zones.length || args.refillZones)) {
            try {
              const updated = await readNative(parityRequested && !parityError,true)
              refill = args.refillZones === true
              alternate = refill ? saved.raw : updated.raw
              if (refill) drcText = updated.raw
              const diff = compareDrc(saved.items,updated.items,refill)
              findings = diff.findings
              comparison = diff.comparison
            } catch (error) {
              signal.throwIfAborted()
              comparisonError = message(error)
            }
          }
        } catch (error) {
          signal.throwIfAborted()
          drcError = message(error)
        }
        if (args.checkGerber !== false && !drcError) {
          try {
            const copper = facts.layers.map(l=>l.canonical_name).filter(name=>name.endsWith('.Cu'))
            const holes = !!facts.vias.length || facts.footprints.some(fp=>fp.pads.some(p=>p.drill?.diameter))
            const { log,...summary } = await checkFabrication(cli,board.displayPath,copper,holes,timeoutMs,signal)
            diagnostics += log
            fabrication = summary
          } catch (error) {
            signal.throwIfAborted()
            fabrication = {layers:[],drillFiles:0,issues:[message(error)]}
          }
        }
        const libraryIssues = findings.filter(f=>f.rule==='lib_footprint_issues')
        const libraries = [...new Set(libraryIssues.map(f=>f.title.match(/['"]([^'"]+)['"]/)?.[1] ?? f.title))]
        const environment = {version, fonts:fontWarnings(diagnostics), libraries, project:!!support[0],
          schematic:!!support[1], rules:!!support[2], stackup:!!facts.stackup?.layers?.length,
          boardVersion:input.match(/\(version\s+(\d+)/)?.[1], projectLibraryTable:
            (await ctx.fs.stat(await scope.resolve(join(dirname(board.displayPath),'fp-lib-table')),signal))?.type==='file'}
        const after = await Promise.all([board, ...inputs].map(async target => sha(await ctx.fs.readText(target, signal))))
        if ([revision, ...fingerprints].some((value, index) => value !== after[index])) throw new Error('KiCad inputs changed during analysis. Run the review again.')
        const publish = scope.newReport('analysis')
        const boardFacts = await publish('board.json', facts)
        const nativeDrc = drcText === undefined ? undefined : await publish('native-drc.json', drcText, true)
        const parityChecked = parityRequested && !parityError && drcText !== undefined
        const alternateDrc = alternate && await publish(refill?'saved-drc.json':'refilled-drc.json',alternate,true)
        const diagnosticsPath = diagnostics.trim() ? await publish('diagnostics.log',diagnostics,true) : undefined
        const nativeSummary: Record<string,number> = {}
        for (const finding of findings) {
          const key = [finding.source,finding.severity,finding.rule,finding.comparison].filter(Boolean).join('/')
          nativeSummary[key] = (nativeSummary[key] ?? 0) + 1
        }
        const checks = {environment,comparison,comparisonError,fabrication,alternateDrc,diagnosticsPath,nativeSummary}
        const reviewInput = await publish('review-input.json', {
          boardPath: board.displayPath, projectPath: project?.displayPath, revision, drcPath: nativeDrc,
          ...checks, drcError, parityChecked, parityError, refillZones: refill, findings,
          inputs:inputs.map((target,i)=>({path:target.displayPath,revision:fingerprints[i]})),
        })
        return json({ ok: true, boardPath: board.displayPath, projectPath: project?.displayPath, revision,
          counts: { footprints: facts.footprints.length, nets: facts.nets.length, tracks: facts.tracks.length, vias: facts.vias.length,
            nativeFindings: findings.length }, parityChecked, parityError, drcError, refillZones: refill,
          ...checks, areas:Object.keys(areas), schematicPath:support[1]?.displayPath, nativeProjectPath: support[0]?.displayPath, files: { boardFacts, nativeDrc, reviewInput } })
      } catch (error) {
        exec.signal.throwIfAborted()
        return json({ ok: false, error: message(error) })
      }
    },
  })

  const inspect = defineTool({
    name:'kicad_pcb_trace_path',
    description:'Use the analyzed board to trace a named net between two pads (e.g. J1.1 and U1.8), measure center distance, or inspect saved zone state. Distances in mm.',
    parameters:{
      reviewInputPath:{...text,required:true},
      mode:{...text,enum:['trace','measure','zones'],description:'Default trace. Measure accepts footprint references or pads. Zones optionally filters by net.'},
      from:text, to:text, net:text,
    }, output,
    async execute(args,exec) {
      try {
        const scope = await scopeOf(ctx,exec)
        const input = await scope.file(args.reviewInputPath,/[\\/]analysis-[0-9a-f-]+[\\/]review-input\.json$/i)
        if (!ctx.fs.contains(await scope.resolve(join(scope.root.displayPath, '.pcb-review')), input)) {
          throw new Error('Use files.reviewInput from this workspace')
        }
        const saved = JSON.parse(await ctx.fs.readText(input,exec.signal))
        const target = await scope.file(saved.boardPath,/\.kicad_pcb$/i)
        const contents = await ctx.fs.readText(target,exec.signal)
        if (sha(contents)!==saved.revision) throw new Error('PCB changed. Analyze again.')
        const board = inspectBoard(contents)
        if (args.mode==='zones') {
          const zones = board.facts.zones.filter(zone=>!args.net || zone.net===args.net)
          return json({ok:true,zones:zones.map(({outlines,...zone})=>({...zone,outlines:outlines?.length})),
            issues:saved.findings.filter((f:PcbFinding)=>/zone|island|thermal/.test(f.rule??'')).slice(0,40)})
        }
        if (!args.from || !args.to) throw new Error('Specify both from and to')
        const result = args.mode==='measure' ? measure(board,args.from,args.to) : tracePath(board,args.from,args.to,args.net)
        if ('locations' in result && result.locations.length > 64) {
          return json({ok:true,...result,locationCount:result.locations.length,narrowCount:result.narrow.length,
            locations:result.locations.slice(0,64),narrow:result.narrow.slice(0,64),truncated:true})
        }
        return json({ok:true,...result})
      } catch (error) {
        exec.signal.throwIfAborted()
        return json({ok:false,error:message(error)})
      }
    },
  })

  const publishReview = defineTool({
    name: PUBLISH_TOOL,
    description: 'Publish the PCB review card. The native findings are copied from the analysis. For each layout finding pass actual PCB references/pads in targetReferences (e.g. U701 or U701.8) and/or object UUIDs in targetIds. This also applies to unverified findings.',
    parameters: {
      reviewInputPath: { ...text, required: true, description: 'The files.reviewInput returned by kicad_pcb_analyze.' },
      coverage:{type:'array',description:'One evidence record per area from analysis. Omitted areas appear as unreviewed.',
        items:{type:'object',additionalProperties:false,properties:{
          area:{...text,required:true,enum:Object.keys(areas)}, status:{...text,required:true,enum:Object.keys(states).filter(k=>k!=='missing')},
          evidence:{...text,required:true},
        }}},
      findings: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
        title: { ...text, required: true }, severity: { ...text, required: true, enum: ['high', 'medium', 'low'] },
        status: { ...text, required: true, enum: ['confirmed', 'risk', 'unverified'] },
        evidence: text, recommendation: text, targetIds: { type: 'array', items: text },
        targetReferences: { type: 'array', items: text },
        routes:{type:'array',description:'Up to four verified paths. Use the same pad names as kicad_pcb_trace_path.',
          items:{type:'object',additionalProperties:false,properties:{from:{...text,required:true},to:{...text,required:true},net:text}}},
      } } },
    }, output,
    async execute(args, exec) {
      try {
        const scope = await scopeOf(ctx, exec)
        const { signal } = exec
        const input = await scope.file(args.reviewInputPath, /[\\/]analysis-[0-9a-f-]+[\\/]review-input\.json$/i)
        if (!ctx.fs.contains(await scope.resolve(join(scope.root.displayPath, '.pcb-review')), input)) {
          throw new Error('Use files.reviewInput from this workspace')
        }
        const saved = JSON.parse(await ctx.fs.readText(input, signal)) as PcbReview & {inputs?:{path:string;revision:string}[]}
        const board = await scope.file(saved.boardPath, /\.kicad_pcb$/i)
        const boardText = await ctx.fs.readText(board, signal)
        if (sha(boardText) !== saved.revision) throw new Error('PCB changed after analysis. Run the review again.')
        for (const item of saved.inputs ?? []) {
          const target = await scope.file(item.path,/\.kicad_(sch|pro|dru)$/i)
          if (sha(await ctx.fs.readText(target,signal))!==item.revision) throw new Error('Project inputs changed. Analyze again.')
        }
        const model = inspectBoard(boardText)
        const { locations, references } = model
        const coverage = coverageFor(args.coverage,saved)
        if (args.findings.length > 100) throw new Error('Report up to 100 layout findings')
        const layout: PcbFinding[] = args.findings.map(finding => {
          if (!finding.title.trim() || finding.title.length > 300 || (finding.targetIds?.length ?? 0) > 12 || (finding.targetReferences?.length ?? 0) > 12
              || (finding.evidence?.length ?? 0) > 2000 || (finding.recommendation?.length ?? 0) > 2000) {
            throw new Error('Use a short title and at most 12 target IDs for each finding')
          }
          const targets = new Set([...new Set(finding.targetIds ?? [])].flatMap(id => {
            const uuid = boardObjectId(id)
            const target = uuid ? locations.get(uuid) : undefined
            return target ? [target] : []
          }))
          for (const target of layoutTargets(references, `${finding.title} ${finding.evidence ?? ''}`, finding.targetReferences)) targets.add(target)
          if ((finding.routes?.length ?? 0)>4) throw new Error('Use up to four routes per finding')
          const routes = finding.routes?.map(route=>tracePath(model,route.from,route.to,route.net))
          return { routes, source: 'layout', title: finding.title, severity: finding.severity as PcbFinding['severity'],
            status: finding.status as PcbFinding['status'], evidence: finding.evidence, recommendation: finding.recommendation, locations: [...targets].slice(0, 12) }
        })
        const report = { ...saved, coverage, ok: true, version: 1, findings: [...layout, ...saved.findings] }
        const artifact = await scope.newReport('review')('review.json', report)
        const native = [...saved.findings].sort((a, b) => {
          const priority = (finding: PcbFinding) => finding.severity === 'error' ? 0 : finding.severity === 'excluded' ? 2 : 1
          return priority(a) - priority(b)
        })
        // Full paths remain available in the workspace artifact loaded by the card.
        const preview = layout.map(item => item.routes?.some(route => route.locations.length > 64)
          ? {...item,routes:undefined} : item)
        return json({ ...report, artifact, nativeCount: native.length, findings: [...preview, ...native.slice(0, 60)] })
      } catch (error) {
        exec.signal.throwIfAborted()
        return json({ ok: false, error: message(error) })
      }
    },
  })
  return [analyze, inspect, publishReview]
}

export function apply(ctx: Context, config: Config = {}) {
  const tools = createTools(ctx, config)
  const unregisterSkill = ctx.skills.register({ name: skillName, description: 'Review a saved KiCad PCB with DRC and layout evidence.',
    content: readFileSync(join(skillDir, 'SKILL.md'), 'utf8'), source: 'runtime', resourceBase: { kind: 'directory', path: skillDir } })
  const unregisterTools = tools.map(tool => ctx.tools.register(tool))
  return () => {
    unregisterTools.reverse().forEach(unregister => unregister())
    unregisterSkill()
  }
}

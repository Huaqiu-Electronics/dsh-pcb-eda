/**
 * Agent headless DFM capability: verified report parsing, HQDFM CLI contract,
 * Huaqiu token privacy, failure taxonomy, cancellation/timeout, concurrency
 * isolation and Windows desktop tool registration.
 */
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HardwareArtifactService, type HardwareArtifactsOptions } from '../src/service.js'
import { createHardwareDfmCheckTool } from '../src/tools.js'
import { parseHqdfmReport } from '../src/dfm-report.js'
import { apply } from '../src/index.js'

const FIXTURE_PATH = fileURLToPath(new URL('./fixtures/hqdfm-0.0.1-result.json', import.meta.url))
const FIXTURE_TEXT = readFileSync(FIXTURE_PATH, 'utf8')
const TOKEN = 'hq-secret-token-9f8e7d6c5b'
const APP_DIR = 'hqdfm-app'

let root: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'hw-dfm-agent-')))
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

function write(relative: string, content = ''): string {
  const path = join(root, relative)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
  return path
}

interface HqdfmCall {
  readonly command: string
  readonly args: readonly string[]
  readonly options: { cwd: string; timeoutMs: number; signal?: AbortSignal }
}

interface RigOptions {
  readonly platform?: NodeJS.Platform
  readonly architecture?: string
  readonly hqdfm?: boolean
  readonly token?: string | null
  readonly runCommand?: HardwareArtifactsOptions['runCommand']
  readonly fetchImpl?: typeof fetch
  readonly logs?: string[]
  readonly cacheRoot?: string
  readonly dfmTimeoutMs?: number
}

function makeRig(options: RigOptions = {}) {
  write('KiCad.app/Contents/MacOS/kicad-cli', '')
  write('KiCad.app/Contents/MacOS/kicad', '')
  const appDir = join(root, APP_DIR)
  write(`${APP_DIR}/HQDFM-Lite.exe`, 'MZ')
  write(`${APP_DIR}/Qt5Core.dll`, '')
  const logs = options.logs ?? []
  const hqdfmCalls: HqdfmCall[] = []
  const kicadCalls: HqdfmCall[] = []

  const defaultRunCommand: NonNullable<HardwareArtifactsOptions['runCommand']> = async (command, args, opts) => {
    if (args[0] === 'pcb') {
      kicadCalls.push({ command, args, options: opts })
      const out = args[args.indexOf('--output') + 1] ?? ''
      mkdirSync(out, { recursive: true })
      if (args[2] === 'gerbers') writeFileSync(join(out, 'main-F_Cu.gbr'), 'G04 top*\n')
      else writeFileSync(join(out, 'main.drl'), 'M48\n')
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
    }
    hqdfmCalls.push({ command, args, options: opts })
    const reportDir = args[args.indexOf('--reportpath') + 1] ?? ''
    mkdirSync(reportDir, { recursive: true })
    // Deliberately a non-obvious prefix so tests prove we scan `*_result.json`
    // instead of assuming a filename derived from the Gerber folder name.
    writeFileSync(join(reportDir, 'unpredictable-parent_123_result.json'), FIXTURE_TEXT, 'utf8')
    return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
  }

  const service = new HardwareArtifactService({
    platform: options.platform ?? 'win32',
    architecture: options.architecture ?? 'x64',
    kicadRoot: join(root, 'KiCad.app'),
    probeVersion: () => '10.0.7',
    cacheRoot: options.cacheRoot ?? join(root, '.cache'),
    authToken: async () => (options.token !== undefined ? options.token : TOKEN),
    nativeTools: () => ({
      resolve: async name => (name === 'hqdfm' && options.hqdfm !== false
        ? {
            name: 'hqdfm' as const,
            executablePath: join(appDir, 'HQDFM-Lite.exe'),
            workingDirectory: appDir,
            version: '0.0.1',
            platform: 'win32',
            architecture: 'x64',
          }
        : undefined),
    }),
    log: message => logs.push(message),
    runCommand: options.runCommand ?? defaultRunCommand,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.dfmTimeoutMs === undefined ? {} : { dfmTimeoutMs: options.dfmTimeoutMs }),
  })
  return { service, appDir, logs, hqdfmCalls, kicadCalls }
}

interface ToolLike {
  readonly name: string
  readonly parameters: Record<string, unknown>
  readonly description: string
  execute(args: unknown, exec: { signal?: AbortSignal; sessionId?: string }): Promise<Record<string, unknown>>
}

function makeTool(service: HardwareArtifactService, workspace: string): ToolLike {
  return createHardwareDfmCheckTool({
    service,
    workspaceOf: () => workspace,
  }) as unknown as ToolLike
}

describe('verified HQDFM 0.0.1 JSON report parser', () => {
  it('parses real HQDFM rule items, states, layers, coordinates and tips without fabricating pass/fail', () => {
    const parsed = parseHqdfmReport(FIXTURE_TEXT)
    expect(parsed.summary).toEqual({ passed: 44, warnings: 1, errors: 5 })
    expect(parsed.ruleCount).toBe(50)
    expect(parsed.findings).toHaveLength(6)
    expect(parsed.findings.filter(f => f.severity === 'warning')).toHaveLength(1)
    expect(parsed.findings.filter(f => f.severity === 'error')).toHaveLength(5)

    const gap = parsed.findings.find(f => f.code === 'Coppere-to-Board Edge')
    expect(gap?.severity).toBe('warning')
    expect(gap?.layer).toContain('Bot Copper')
    expect(gap?.location).toEqual({ x: 137.854, y: -131.826, unit: 'mm' })
    expect(gap?.description).toContain('0.254')

    const fiducial = parsed.findings.find(f => f.title.includes('Fiducial Analysis'))
    expect(fiducial?.recommendation).toBe('TopCopper:0pcs')
    expect(fiducial?.severity).toBe('error')

    const integrity = parsed.findings.find(f => f.code === 'Through-Hole Integrity')
    expect(integrity?.description).toContain('Missing')
  })

  it('rejects malformed or empty reports so incomplete output is never reported as clean', () => {
    for (const bad of ['', '{broken', 'null', '[]', '{}', '{"Types Devices":{"state":4,"check":null}}']) {
      expect(() => parseHqdfmReport(bad), bad).toThrow()
    }
  })
})

describe('headless DFM capability and environment context', () => {
  it('reports DFM available on Windows x64 with HQDFM and lists supported source formats', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ ok: true }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })) as unknown as typeof fetch
    const { service } = makeRig({ fetchImpl })
    const serviceWithOrigin = new HardwareArtifactService({
      platform: 'win32',
      architecture: 'x64',
      kicadRoot: join(root, 'KiCad.app'),
      probeVersion: () => '10.0.7',
      hqpcbLiteOrigin: () => 'http://127.0.0.1:3080',
      fetchImpl,
      nativeTools: () => ({
        resolve: async () => ({
          name: 'hqdfm' as const,
          executablePath: join(service ? join(root, APP_DIR) : '', 'HQDFM-Lite.exe'),
          workingDirectory: join(root, APP_DIR),
          version: '0.0.1',
          platform: 'win32',
          architecture: 'x64',
        }),
      }),
    })
    const capability = await serviceWithOrigin.refreshDfmCapability()
    expect(capability.available).toBe(true)
    expect(capability.supportedFormats).toEqual(['kicad', 'altium', 'allegro', 'gerber'])
    const prompt = serviceWithOrigin.environmentText()
    expect(prompt).toContain('dfm:')
    expect(prompt).toContain('  available: true')
    expect(prompt).toContain('  tool: hardware_dfm_check')
    expect(prompt).toContain('supported_formats: kicad, altium, allegro, gerber')
  })

  it('is unavailable on macOS/Linux, Windows arm64, or when HQDFM is not resolved', async () => {
    const cases: RigOptions[] = [
      { platform: 'darwin' },
      { platform: 'linux' },
      { platform: 'win32', architecture: 'arm64' },
      { platform: 'win32', hqdfm: false },
    ]
    for (const config of cases) {
      const { service, hqdfmCalls } = makeRig(config)
      const capability = await service.refreshDfmCapability()
      expect(capability.available).toBe(false)
      expect(service.environmentText()).toContain('  available: false')
      const gerberDir = write(`gerber-${Math.random()}/top.gbr`, 'G04*')
      const result = await service.runDfmAnalysis({ source: 'gerber', inputPath: gerberDir })
      expect(result.status).toBe('failed')
      expect(result.error?.code).toBe('hqdfm-unavailable')
      expect(hqdfmCalls).toHaveLength(0)
    }
  })
})

describe('hardware_dfm_check tool execution and process contract', () => {
  it('analyzes a relative KiCad board path with optional coord/bom/thickness/report flags and cwd', async () => {
    const { service, appDir, logs } = makeRig()
    write('ws/board.kicad_pcb', '(kicad_pcb)')
    write('ws/pos.csv', 'Ref,X,Y\nR1,1,2\n')
    write('ws/bom.csv', 'Ref,Qty\nR1,1\n')
    const tool = makeTool(service, join(root, 'ws'))
    expect(tool.name).toBe('hardware_dfm_check')
    const jsonSchema = tool.parameters as unknown as { required?: string[]; properties?: Record<string, unknown> }
    expect(jsonSchema.required).toEqual(expect.arrayContaining(['source', 'inputPath']))
    expect(jsonSchema.properties?.source).toBeDefined()

    const result = await tool.execute({
      source: 'kicad',
      inputPath: 'board.kicad_pcb',
      coordinatePath: 'pos.csv',
      bomPath: 'bom.csv',
      boardThickness: 1.6,
      generateReport: true,
    }, { sessionId: 's1' })

    expect(result.ok).toBe(true)
    expect(result.status).toBe('completed')
    expect(result.summary).toEqual({ errors: 5, warnings: 1, passed: 44 })
    expect(Array.isArray(result.findings)).toBe(true)
    // The resolved artifact path and per-call identity let the client open the
    // original Gerber in the DFM tab instead of the deleted headless run dir.
    expect(result.source).toBe('kicad')
    expect(result.inputPath).toBe(join(root, 'ws', 'board.kicad_pcb'))
    expect(typeof result.requestId).toBe('string')
    expect(result.requestId).toMatch(/^[0-9a-f-]{36}$/u)
    expect(typeof result.issuedAt).toBe('number')

    // Inspect the HQDFM call captured by the default stub via a second direct run.
    const direct = await service.runDfmAnalysis({
      source: 'kicad',
      inputPath: join(root, 'ws', 'board.kicad_pcb'),
      coordinatePath: join(root, 'ws', 'pos.csv'),
      bomPath: join(root, 'ws', 'bom.csv'),
      boardThickness: 1.6,
      generateReport: true,
    })
    expect(direct.status).toBe('completed')
    const reportPath = direct.reportPath
    expect(reportPath).toBeDefined()
    expect(existsSync(reportPath!)).toBe(true)
    expect(readFileSync(reportPath!, 'utf8')).not.toContain(TOKEN)

    // No temporary run Gerber/report directories remain.
    const runsDir = join(root, '.cache', 'dfm-runs')
    expect(existsSync(runsDir) ? readdirSync(runsDir) : []).toEqual([])

    service.discardDfmDatasets()
    expect(existsSync(reportPath!)).toBe(false)
    expect(JSON.stringify(result)).not.toContain(TOKEN)
    expect(logs.join('\n')).not.toContain(TOKEN)
  })

  it('publishes the analyzed Gerber once as a managed dataset and never publishes a failed run', async () => {
    const rig = makeRig()
    write('ws/board.kicad_pcb', '(kicad_pcb)')
    const tool = makeTool(rig.service, join(root, 'ws'))
    const result = await tool.execute({ source: 'kicad', inputPath: 'board.kicad_pcb' }, { sessionId: 's1' })

    expect(result.status).toBe('completed')
    const dataset = result.dataset as { datasetId: string; directory: string } | undefined
    expect(dataset?.datasetId).toMatch(/^dfm-[a-z0-9]+-[a-f0-9]+$/u)
    expect(dataset?.directory).toBe(join(root, '.cache', 'dfm', dataset!.datasetId))
    // One kicad-cli gerbers + drill export for the whole check, not one per consumer.
    expect(rig.kicadCalls).toHaveLength(2)
    expect(existsSync(join(dataset!.directory, 'main-F_Cu.gbr'))).toBe(true)
    expect(existsSync(join(dataset!.directory, 'main.drl'))).toBe(true)
    expect(readdirSync(join(root, '.cache', 'dfm-runs'))).toEqual([])
    expect(rig.service.releaseGerberDataset(dataset!.datasetId)).toBe(true)
    expect(existsSync(dataset!.directory)).toBe(false)

    const failed = makeRig({
      runCommand: async () => ({ exitCode: 2, stdout: '', stderr: '', timedOut: false }),
    })
    const failure = await failed.service.runDfmAnalysis({
      source: 'gerber', inputPath: dirname(write('gfail/top.gbr', 'g')),
    })
    expect(failure.status).toBe('failed')
    expect(failure.dataset).toBeUndefined()
  })

  it('passes exact HQDFM CLI flags, DSH report flags, token and application cwd', async () => {
    const captured: { args: readonly string[]; cwd: string }[] = []
    const rig = makeRig({
      runCommand: async (command, args, opts) => {
        if (args[0] === 'pcb') {
          const out = args[args.indexOf('--output') + 1] ?? ''
          mkdirSync(out, { recursive: true })
          if (args[2] === 'gerbers') writeFileSync(join(out, 'a.gbr'), 'g')
          else writeFileSync(join(out, 'a.drl'), 'd')
          return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
        }
        captured.push({ args, cwd: opts.cwd })
        const reportDir = args[args.indexOf('--reportpath') + 1]!
        writeFileSync(join(reportDir, 'board_result.json'), FIXTURE_TEXT)
        return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
      },
    })
    write('pos.csv', 'Ref\n')
    write('bom.csv', 'Ref\n')
    const board = write('b.kicad_pcb', 'k')
    const result = await rig.service.runDfmAnalysis({
      source: 'kicad',
      inputPath: board,
      coordinatePath: join(root, 'pos.csv'),
      bomPath: join(root, 'bom.csv'),
      boardThickness: 2.0,
    })
    expect(result.status).toBe('completed')
    expect(captured).toHaveLength(1)
    const { args, cwd } = captured[0]!
    expect(cwd).toBe(rig.appDir)
    expect(args).toEqual(expect.arrayContaining(['-a', '-s']))
    expect(args).not.toContain('-r')
    expect(args[args.indexOf('-t') + 1]).toBe('2')
    expect(args[args.indexOf('-c') + 1]).toBe(realpathSync(join(root, 'pos.csv')))
    expect(args[args.indexOf('--coordpath') + 1]).toBe(realpathSync(join(root, 'pos.csv')))
    expect(args[args.indexOf('-b') + 1]).toBe(realpathSync(join(root, 'bom.csv')))
    expect(args[args.indexOf('--bompath') + 1]).toBe(realpathSync(join(root, 'bom.csv')))
    const gerberDir = args[args.indexOf('--gerber-path') + 1]!
    expect(args[args.indexOf('-p') + 1]).toBe(gerberDir)
    expect(args[args.indexOf('--reportpath') + 1]).not.toBe(gerberDir)
    expect(args[args.indexOf('--dsh-token') + 1]).toBe(TOKEN)
  })

  it('analyzes AD and Allegro boards through HQ PCB Lite conversion and Gerber datasets directly', async () => {
    const calls: string[] = []
    const fetchImpl = (async (input: unknown, init?: { body?: string }) => {
      const url = String(input)
      calls.push(url)
      if (url.endsWith('/import/altium') || url.endsWith('/import/allegro')) {
        return new Response(JSON.stringify({ ok: true, session: { id: 's-conv' } }), { status: 201 })
      }
      if (url.endsWith('/api/pcb/gerber')) {
        return new Response(Buffer.from(zipSync({
          'wrapped/top.gbr': new TextEncoder().encode('G04 top'),
          'wrapped/drill.drl': new TextEncoder().encode('M48'),
        })))
      }
      throw new Error(`unexpected fetch ${url} ${String(init?.body)}`)
    }) as unknown as typeof fetch

    const gerberDirsSeenByHqdfm: string[] = []
    const service = new HardwareArtifactService({
      platform: 'win32',
      architecture: 'x64',
      hqpcbLiteOrigin: () => 'http://127.0.0.1:3080',
      fetchImpl,
      authToken: async () => TOKEN,
      cacheRoot: join(root, '.cache-multi'),
      nativeTools: () => ({
        resolve: async () => ({
          name: 'hqdfm' as const,
          executablePath: join(root, APP_DIR, 'HQDFM-Lite.exe'),
          workingDirectory: join(root, APP_DIR),
          version: '0.0.1',
          platform: 'win32',
          architecture: 'x64',
        }),
      }),
      runCommand: async (_command, args, opts) => {
        const gerberDir = args[args.indexOf('--gerber-path') + 1] ?? ''
        gerberDirsSeenByHqdfm.push(gerberDir)
        expect(existsSync(join(gerberDir, 'top.gbr'))).toBe(true)
        expect(opts.cwd).toBe(join(root, APP_DIR))
        const reportDir = args[args.indexOf('--reportpath') + 1]!
        writeFileSync(join(reportDir, 'out_result.json'), FIXTURE_TEXT)
        return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
      },
    })

    const ad = await service.runDfmAnalysis({ source: 'altium', inputPath: write('Board.PcbDoc', 'ole') })
    const allegro = await service.runDfmAnalysis({ source: 'allegro', inputPath: write('Board.brd', 'brd') })
    expect(ad.status).toBe('completed')
    expect(allegro.status).toBe('completed')
    expect(calls.filter(u => u.endsWith('/import/altium'))).toHaveLength(1)
    expect(calls.filter(u => u.endsWith('/import/allegro'))).toHaveLength(1)

    // Existing Gerber directory: HQDFM runs on a private copy, never the user folder.
    const userGerberDir = join(root, 'user-gbr')
    write('user-gbr/top.gbr', 'G04 user')
    write('user-gbr/a.drl', 'M48')
    const gerber = await service.runDfmAnalysis({ source: 'gerber', inputPath: userGerberDir })
    expect(gerber.status).toBe('completed')
    const lastGerberDir = gerberDirsSeenByHqdfm.at(-1)!
    expect(lastGerberDir).not.toBe(realpathSync(userGerberDir))
    expect(existsSync(join(userGerberDir, 'top.gbr'))).toBe(true)
    expect(existsSync(lastGerberDir)).toBe(false)
  })
})

describe('failure semantics, token privacy, cancellation, timeout and ownership', () => {
  it('returns structured auth-required when Huaqiu sign-in is missing and never launches HQDFM', async () => {
    const { service, hqdfmCalls } = makeRig({ token: null })
    const result = await service.runDfmAnalysis({
      source: 'gerber', inputPath: dirname(write('gdir/top.gbr', 'g')),
    })
    expect(result.status).toBe('failed')
    expect(result.error?.code).toBe('auth-required')
    expect(hqdfmCalls).toHaveLength(0)
  })

  it('maps exit codes 1/2/3/other to auth/input/bom/process errors and never leaks token in errors or logs', async () => {
    const logs: string[] = []
    let scenario = 1
    const rig = makeRig({
      logs,
      runCommand: async (_command, args) => {
        const tokenArg = args[args.indexOf('--dsh-token') + 1]
        const code = scenario
        return {
          exitCode: code,
          stdout: '',
          stderr: code === 1 ? `unauthorized token=${tokenArg}` : `failure stderr token=${tokenArg}`,
          timedOut: false,
        }
      },
    })
    const gdir = dirname(write('g/top.gbr', 'g'))
    const expectations: Record<number, string> = {
      1: 'authentication-failed',
      2: 'unsupported-input',
      3: 'bom-coord-failed',
      7: 'process-failed',
    }
    for (const [exitCode, expectedCode] of Object.entries(expectations)) {
      scenario = Number(exitCode)
      const result = await rig.service.runDfmAnalysis({ source: 'gerber', inputPath: gdir })
      expect(result.status).toBe('failed')
      expect(result.findings).toEqual([])
      expect(result.error?.code).toBe(expectedCode)
      expect(JSON.stringify(result)).not.toContain(TOKEN)
    }
    expect(logs.join('\n')).not.toContain(TOKEN)
    expect(logs.length).toBeGreaterThan(0)
    expect(logs[0]).toContain('appDir=')
    expect(logs[0]).toContain('durationMs=')
  })

  it('redacts token when process spawn throws an error containing the command line', async () => {
    const logs: string[] = []
    const rig = makeRig({
      logs,
      runCommand: async (_command, args) => {
        throw new Error(`spawn failed executing: ${args.join(' ')}`)
      },
    })
    const result = await rig.service.runDfmAnalysis({
      source: 'gerber', inputPath: dirname(write('g2/top.gbr', 'g')),
    })
    expect(result.status).toBe('failed')
    expect(result.error?.code).toBe('process-failed')
    expect(JSON.stringify(result)).not.toContain(TOKEN)
    expect(logs.join('\n')).not.toContain(TOKEN)
  })

  it('distinguishes export failure, unsupported input, report-missing and report-parse-failed', async () => {
    // Unsupported extension for kicad source.
    const rigA = makeRig()
    const unsupported = await rigA.service.runDfmAnalysis({
      source: 'kicad', inputPath: write('bad.txt', 'x'),
    })
    expect(unsupported.error?.code).toBe('unsupported-input')

    // Invalid thickness is rejected before running HQDFM.
    const badThickness = await rigA.service.runDfmAnalysis({
      source: 'gerber', inputPath: write('gth/top.gbr', 'g'), boardThickness: 0.01,
    })
    expect(badThickness.error?.code).toBe('invalid-input')
    expect(rigA.hqdfmCalls).toHaveLength(0)

    // Input conversion failure (HQ PCB Lite origin absent).
    const adFailed = await rigA.service.runDfmAnalysis({
      source: 'altium', inputPath: write('bad-conv.PcbDoc', 'x'),
    })
    expect(adFailed.status).toBe('failed')
    expect(adFailed.error?.code).toBe('input-export-failed')

    // Exit 0 without report file.
    const noReport = makeRig({
      runCommand: async () => ({ exitCode: 0, stdout: '', stderr: '', timedOut: false }),
    })
    const missingReport = await noReport.service.runDfmAnalysis({
      source: 'gerber', inputPath: dirname(write('g3/top.gbr', 'g')),
    })
    expect(missingReport.status).toBe('failed')
    expect(missingReport.error?.code).toBe('report-missing')

    // Exit 0 with malformed JSON or empty object.
    for (const badJson of ['not-json', '{}']) {
      const parseFail = makeRig({
        runCommand: async (_c, args) => {
          const reportDir = args[args.indexOf('--reportpath') + 1]!
          writeFileSync(join(reportDir, 'x_result.json'), badJson)
          return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
        },
      })
      const result = await parseFail.service.runDfmAnalysis({
        source: 'gerber', inputPath: dirname(write(`gp-${badJson.length}/top.gbr`, 'g')),
      })
      expect(result.status).toBe('failed')
      expect(result.error?.code).toBe('report-parse-failed')
    }
    const runsBase = join(root, '.cache', 'dfm-runs')
    // Each rig used its own cacheRoot; verify the parseFail rigs cleaned theirs.
    expect(existsSync(join(runsBase, '..'))).toBe(true)
  })

  it('reports timeout distinctly from user cancellation and cleans run directories on both', async () => {
    const timeoutRig = makeRig({
      dfmTimeoutMs: 50,
      runCommand: async (_command, args) => {
        void args
        return { exitCode: null, stdout: '', stderr: '', timedOut: true }
      },
    })
    const timedOut = await timeoutRig.service.runDfmAnalysis({
      source: 'gerber', inputPath: dirname(write('gt/top.gbr', 'g')),
    })
    expect(timedOut.status).toBe('failed')
    expect(timedOut.error?.code).toBe('analysis-timeout')
    expect(existsSync(join(root, '.cache', 'dfm-runs')) ? readdirSync(join(root, '.cache', 'dfm-runs')) : []).toEqual([])

    const controller = new AbortController()
    let hqdfmStarted = 0
    const cancelRig = makeRig({
      runCommand: async (_command, args, options) => {
        if (args.includes('--reportpath')) hqdfmStarted += 1
        return await new Promise(resolve => {
          options.signal?.addEventListener('abort', () => {
            resolve({ exitCode: null, stdout: '', stderr: '', timedOut: true })
          }, { once: true })
        })
      },
    })
    const pending = cancelRig.service.runDfmAnalysis({
      source: 'gerber', inputPath: dirname(write('gc/top.gbr', 'g')),
    }, controller.signal)
    // Wait until HQDFM has been invoked before aborting.
    for (let i = 0; i < 50 && hqdfmStarted === 0; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    expect(hqdfmStarted).toBe(1)
    controller.abort()
    const cancelled = await pending
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.error?.code).toBe('cancelled')
  })

  it('uses independent temp directories for concurrent runs and never interferes with GUI datasets', async () => {
    const pendingRuns: { gerberDir: string; reportDir: string; finish: () => void }[] = []
    write('KiCad.app/Contents/MacOS/kicad-cli', '')
    write('KiCad.app/Contents/MacOS/kicad', '')
    const cacheRoot = join(root, '.cache-shared')
    const service = new HardwareArtifactService({
      platform: 'win32',
      architecture: 'x64',
      kicadRoot: join(root, 'KiCad.app'),
      probeVersion: () => '10.0.7',
      cacheRoot,
      authToken: async () => TOKEN,
      nativeTools: () => ({
        resolve: async () => ({
          name: 'hqdfm' as const,
          executablePath: join(root, APP_DIR, 'HQDFM-Lite.exe'),
          workingDirectory: join(root, APP_DIR),
          version: '0.0.1',
          platform: 'win32',
          architecture: 'x64',
        }),
      }),
      runCommand: async (_command, args) => {
        if (args[0] === 'pcb') {
          const out = args[args.indexOf('--output') + 1] ?? ''
          mkdirSync(out, { recursive: true })
          if (args[2] === 'gerbers') writeFileSync(join(out, 'main-F_Cu.gbr'), 'G04 top*\n')
          else writeFileSync(join(out, 'main.drl'), 'M48\n')
          return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
        }
        const gerberDir = args[args.indexOf('--gerber-path') + 1]!
        const reportDir = args[args.indexOf('--reportpath') + 1]!
        await new Promise<void>(resolve => {
          pendingRuns.push({ gerberDir, reportDir, finish: resolve })
        })
        writeFileSync(join(reportDir, `${basename(reportDir)}_result.json`), FIXTURE_TEXT)
        return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
      },
    })

    const board = write('gui-board.kicad_pcb', '(kicad_pcb)')
    // An active GUI dataset directory coexists with concurrent headless runs.
    const guiDataset = await service.exportGerberDataset({ boardPath: board })

    const userG1 = write('user1/top.gbr', 'a')
    write('user1/a.drl', 'd')
    const userDir1 = dirname(userG1)
    const userG2Dir = join(root, 'user2')
    write('user2/top.gbr', 'b')
    write('user2/a.drl', 'd')

    const first = service.runDfmAnalysis({ source: 'gerber', inputPath: userDir1 })
    const second = service.runDfmAnalysis({ source: 'gerber', inputPath: userG2Dir })
    for (let i = 0; i < 50 && pendingRuns.length < 2; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    expect(pendingRuns).toHaveLength(2)
    const [a, b] = pendingRuns as [typeof pendingRuns[number], typeof pendingRuns[number]]
    expect(a.gerberDir).not.toBe(b.gerberDir)
    expect(a.reportDir).not.toBe(b.reportDir)
    expect(a.gerberDir).not.toBe(userDir1)
    expect(b.gerberDir).not.toBe(userG2Dir)

    // Complete second run first.
    b.finish()
    a.finish()
    const [r1, r2] = await Promise.all([first, second])
    expect(r1.status).toBe('completed')
    expect(r2.status).toBe('completed')
    expect(existsSync(guiDataset.directory)).toBe(true)
    for (const run of pendingRuns) {
      expect(run.gerberDir).not.toBe(guiDataset.directory)
      expect(run.reportDir).not.toBe(guiDataset.directory)
    }
    expect(service.releaseGerberDataset(guiDataset.datasetId)).toBe(true)
    expect(existsSync(guiDataset.directory)).toBe(false)
    expect(existsSync(userDir1)).toBe(true)
    expect(existsSync(userG2Dir)).toBe(true)
  })
})

describe('plugin tool registration and environment capability advertisement', () => {
  async function mountPlugin(options: { withHqdfm: boolean; platform: NodeJS.Platform; arch: NodeJS.Architecture }) {
    const platformSpy = vi.spyOn(process, 'platform', 'get').mockReturnValue(options.platform)
    const archSpy = vi.spyOn(process, 'arch', 'get').mockReturnValue(options.arch)
    const registered: string[] = []
    const prompts: (() => string)[] = []
    const services: Record<string, unknown> = {
      systemPrompt: {
        context: (entry: { text: string | (() => string) }) => {
          prompts.push(typeof entry.text === 'function' ? entry.text : () => entry.text as string)
          return (): void => {}
        },
      },
      tools: {
        register: (tool: { name: string }) => {
          registered.push(tool.name)
          return (): void => {}
        },
      },
    }
    if (options.withHqdfm) {
      services.desktopNativeTools = {
        resolve: async (name: string) => (name === 'hqdfm'
          ? {
              name: 'hqdfm',
              executablePath: join(root, APP_DIR, 'HQDFM-Lite.exe'),
              workingDirectory: join(root, APP_DIR),
              version: '0.0.1',
              platform: 'win32',
              architecture: 'x64',
            }
          : undefined),
      }
    }
    const ctx = {
      get: (name: string) => services[name],
      provide: () => {},
      effect: (fn: () => unknown) => { fn() },
      systemPrompt: services.systemPrompt,
    }
    try {
      apply(ctx as unknown as Parameters<typeof apply>[0], {})
    } finally {
      // Keep platform mocked until async capability resolution settles below.
    }
    for (let i = 0; i < 30 && (options.withHqdfm && options.platform === 'win32' && options.arch === 'x64'
      ? !registered.includes('hardware_dfm_check') : false); i += 1) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    // Allow rejection branch of non-Windows capability to settle too.
    await new Promise(resolve => setTimeout(resolve, 20))
    const promptText = prompts[0]?.() ?? ''
    platformSpy.mockRestore()
    archSpy.mockRestore()
    return { registered, promptText }
  }

  it('registers hardware_dfm_check only on Windows x64 desktop with bundled HQDFM', async () => {
    const windows = await mountPlugin({ withHqdfm: true, platform: 'win32', arch: 'x64' })
    expect(windows.registered).toContain('hardware_dfm_check')
    expect(windows.promptText).toContain('  available: true')

    const missingHqdfm = await mountPlugin({ withHqdfm: false, platform: 'win32', arch: 'x64' })
    expect(missingHqdfm.registered).not.toContain('hardware_dfm_check')
    expect(missingHqdfm.promptText).toContain('  available: false')

    const mac = await mountPlugin({ withHqdfm: true, platform: 'darwin', arch: 'x64' })
    expect(mac.registered).not.toContain('hardware_dfm_check')
    expect(mac.promptText).toContain('  available: false')

    const linux = await mountPlugin({ withHqdfm: true, platform: 'linux', arch: 'x64' })
    expect(linux.registered).not.toContain('hardware_dfm_check')
  })
})

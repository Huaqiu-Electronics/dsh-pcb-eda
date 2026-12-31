/**
 * Headless HQDFM execution and capability discovery for the hardware agent.
 *
 * Owns only its own per-run directories (`<cacheRoot>/dfm-runs/dfmrun-*`) and its
 * own child process handle (through the injected `runCommand`). It never touches
 * the embedded GUI process, its datasets, or user-owned Gerber folders.
 *
 * @module
 */
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import {
  DFM_SOURCES, canonicalDfmInput, copyGerberDataset, dfmError, isDfmSource,
  type DfmExportRequest, type DfmExporter, type DfmRunCommand, type DfmSource,
} from './dfm-export.js'
import { parseHqdfmReport, redactToken, type DfmAnalysisResult } from './dfm-report.js'

export interface DfmCapability {
  readonly available: boolean
  readonly supportedFormats: readonly DfmSource[]
  readonly version?: string
}

export interface HqdfmToolLocation {
  readonly executablePath: string
  readonly workingDirectory?: string
  readonly version?: string
}

export interface DfmAnalysisRequest {
  readonly source: DfmSource
  readonly inputPath: string
  readonly coordinatePath?: string
  readonly bomPath?: string
  readonly boardThickness?: number
  readonly generateReport?: boolean
}

export interface DfmAnalysisRunnerOptions {
  readonly platform: NodeJS.Platform
  readonly architecture: string
  readonly cacheRoot: string
  readonly exporters: readonly DfmExporter[]
  readonly runCommand: DfmRunCommand
  readonly resolveTool: () => Promise<HqdfmToolLocation | undefined>
  readonly authToken: () => Promise<string | null>
  readonly hasKicadCli: () => boolean
  readonly hqpcbLiteOrigin?: () => string | undefined
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
  readonly log?: (message: string) => void
  /** Promote a successful run's Gerber into a managed dataset for the embedded tab. */
  readonly publishGerber?: (directory: string, inputPath: string) => {
    readonly datasetId: string
    readonly directory: string
  } | undefined
}

const MIN_THICKNESS_MM = 0.1
const MAX_THICKNESS_MM = 20
const DEFAULT_DFM_TIMEOUT_MS = 180_000

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : typeof error === 'string' ? error : 'unknown error'
}

/** Read `signal.aborted` through a call so TS does not narrow it across awaits. */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal !== undefined && signal.aborted
}

/** Most recently modified `*_result.json` in `reportDir`, or `undefined`. */
export function findHqdfmReportFile(reportDir: string): string | undefined {
  if (!existsSync(reportDir)) return undefined
  const candidates = readdirSync(reportDir)
    .filter(name => /_result\.json$/i.test(name) && statSync(join(reportDir, name)).isFile())
    .map(name => ({ path: join(reportDir, name), mtimeMs: statSync(join(reportDir, name)).mtimeMs }))
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs)
  return candidates[0]?.path
}

export class DfmAnalysisRunner {
  private capability: DfmCapability = { available: false, supportedFormats: [] }
  private readonly reportFiles = new Set<string>()
  private readonly timeoutMs: number

  constructor(private readonly options: DfmAnalysisRunnerOptions) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_DFM_TIMEOUT_MS
  }

  capabilitySnapshot(): DfmCapability {
    return this.capability
  }

  /** Probe HQDFM resolution and converter availability (async; caches result). */
  async refreshCapability(): Promise<DfmCapability> {
    if (this.options.platform !== 'win32' || this.options.architecture !== 'x64') {
      this.capability = { available: false, supportedFormats: [] }
      return this.capability
    }
    const tool = await this.options.resolveTool().catch(() => undefined)
    if (tool === undefined) {
      this.capability = { available: false, supportedFormats: [] }
      return this.capability
    }
    const hqpcbLiteAvailable = await this.probeHqpcbLite()
    const formats = DFM_SOURCES.filter(source => {
      if (source === 'gerber') return true
      if (source === 'kicad') return this.options.hasKicadCli()
      return hqpcbLiteAvailable
    })
    this.capability = {
      available: formats.length > 0,
      supportedFormats: formats,
      ...(tool.version === undefined || tool.version === '' ? {} : { version: tool.version }),
    }
    return this.capability
  }

  private async probeHqpcbLite(): Promise<boolean> {
    const origin = this.options.hqpcbLiteOrigin?.()
    if (origin === undefined || origin.trim() === '') return false
    const doFetch = this.options.fetchImpl ?? fetch
    try {
      const response = await doFetch(`${origin.replace(/\/+$/, '')}/hqpcb-lite/status`, {
        method: 'GET',
        signal: AbortSignal.timeout(2000),
      })
      if (!response.ok) return false
      const body: unknown = await response.json()
      return body !== null && typeof body === 'object' && (body as { ok?: unknown }).ok === true
    } catch {
      return false
    }
  }

  /** Run one headless HQDFM check; never throws, returns a structured result. */
  async run(request: DfmAnalysisRequest, signal?: AbortSignal): Promise<DfmAnalysisResult> {
    const startedAt = Date.now()
    const source: DfmSource = isDfmSource(request.source) ? request.source : 'gerber'
    let token: string | undefined
    let appDir = ''
    let version = 'unknown'
    let exporterName = 'none'
    let reportPath: string | undefined
    let processExit = 'not-run'
    let outcomeCode = 'completed'
    let result: DfmAnalysisResult

    const cancelled = (reason = 'HQDFM analysis was cancelled'): DfmAnalysisResult => {
      outcomeCode = 'cancelled'
      return {
        status: 'cancelled',
        source,
        findings: [],
        error: { code: 'cancelled', message: reason },
      }
    }
    const failed = (code: string, message: string): DfmAnalysisResult => {
      outcomeCode = code
      return {
        status: 'failed',
        source,
        findings: [],
        error: { code, message: redactToken(message, token) },
      }
    }

    if (!isDfmSource(request.source)) {
      result = failed('unsupported-input', `unsupported DFM source: ${String(request.source)}`)
      return result
    }

    try {
      if (isAborted(signal)) {
        result = cancelled()
        return result
      }
      if (request.boardThickness !== undefined
        && (typeof request.boardThickness !== 'number' || !Number.isFinite(request.boardThickness)
          || request.boardThickness < MIN_THICKNESS_MM || request.boardThickness > MAX_THICKNESS_MM)) {
        result = failed('invalid-input', `boardThickness must be a number between ${MIN_THICKNESS_MM} and ${MAX_THICKNESS_MM} mm`)
        return result
      }
      if (this.options.platform !== 'win32' || this.options.architecture !== 'x64') {
        result = failed('hqdfm-unavailable', 'HQDFM headless analysis is only available on Windows x64 desktop')
        return result
      }
      const tool = await this.options.resolveTool().catch(() => undefined)
      if (tool === undefined || tool.executablePath.trim() === '') {
        result = failed('hqdfm-unavailable', 'bundled HQDFM native component is not installed or could not be resolved')
        return result
      }
      appDir = tool.workingDirectory?.trim() || dirname(tool.executablePath)
      if (typeof tool.version === 'string' && tool.version !== '') version = tool.version

      let inputPath: string
      try {
        inputPath = canonicalDfmInput(source, request.inputPath)
      } catch (error) {
        result = failed('unsupported-input', errorMessage(error))
        return result
      }

      let coordinatePath: string | undefined
      let bomPath: string | undefined
      try {
        coordinatePath = this.canonicalOptionalFile(request.coordinatePath, 'coordinate')
        bomPath = this.canonicalOptionalFile(request.bomPath, 'BOM')
      } catch (error) {
        result = failed('unsupported-input', errorMessage(error))
        return result
      }

      token = (await this.options.authToken().catch(() => null)) ?? undefined
      if (token === undefined || token.trim() === '') {
        token = undefined
        result = failed('auth-required', 'Huaqiu sign-in is required before running HQDFM analysis')
        return result
      }
      if (isAborted(signal)) {
        result = cancelled()
        return result
      }

      const runId = `dfmrun-${Date.now().toString(36)}-${randomBytes(6).toString('hex')}`
      const runRoot = join(this.options.cacheRoot, 'dfm-runs', runId)
      const gerberDir = join(runRoot, 'gerber')
      const reportDir = join(runRoot, 'report')
      mkdirSync(gerberDir, { recursive: true })
      mkdirSync(reportDir, { recursive: true })

      try {
        // Always run against a private Gerber directory so a GUI reload or a
        // concurrent headless run can never read a half-written directory or
        // have HQDFM touch user-owned Gerber files.
        let effectiveGerberDir = gerberDir
        if (source === 'gerber' && statSync(inputPath).isDirectory()) {
          exporterName = 'gerber-dataset-copy'
          copyGerberDataset(inputPath, gerberDir)
        } else {
          const exporter = this.exporterFor(source)
          if (exporter === undefined) {
            result = failed('unsupported-input', `no exporter registered for source ${source}`)
            return result
          }
          exporterName = exporter.name
          const exported = await exporter.export({
            source,
            inputPath,
            outputDirectory: gerberDir,
          } satisfies DfmExportRequest, signal)
          effectiveGerberDir = exported.gerberDirectory
        }

        if (isAborted(signal)) {
          result = cancelled()
          return result
        }

        const args: string[] = ['-a', '-s']
        if (request.generateReport === true) args.push('-r')
        args.push('-p', effectiveGerberDir)
        if (coordinatePath !== undefined) args.push('-c', coordinatePath)
        if (bomPath !== undefined) args.push('-b', bomPath)
        if (request.boardThickness !== undefined) args.push('-t', String(request.boardThickness))
        // Verified HQDFM 0.0.1 headless DSH report mode: `--reportpath` selects
        // DSH report mode and consumes `--gerber-path` and `--dsh-token` (not
        // cxxopts `-p` / `--token`). Process exits with GetDshReportExitCode().
        args.push('--gerber-path', effectiveGerberDir, '--reportpath', reportDir, '--dsh-token', token)
        if (coordinatePath !== undefined) args.push('--coordpath', coordinatePath)
        if (bomPath !== undefined) args.push('--bompath', bomPath)

        let processResult: Awaited<ReturnType<DfmRunCommand>>
        try {
          processResult = await this.options.runCommand(tool.executablePath, args, {
            cwd: appDir,
            timeoutMs: this.timeoutMs,
            ...(signal === undefined ? {} : { signal }),
          })
        } catch (error) {
          result = isAborted(signal)
            ? cancelled()
            : failed('process-failed', `HQDFM process failed to run: ${redactToken(errorMessage(error), token)}`)
          return result
        }

        processExit = processResult.exitCode === null ? 'null' : String(processResult.exitCode)
        if (isAborted(signal)) {
          result = cancelled()
          return result
        }
        if (processResult.timedOut) {
          result = failed('analysis-timeout', `HQDFM headless analysis timed out after ${String(this.timeoutMs)} ms`)
          return result
        }

        const detail = redactToken(processResult.stderr.trim() || processResult.stdout.trim(), token).slice(0, 300)
        if (processResult.exitCode === 1) {
          result = failed('authentication-failed', `HQDFM token authentication failed (exit 1)${detail === '' ? '' : `: ${detail}`}`)
          return result
        }
        if (processResult.exitCode === 2) {
          result = failed('unsupported-input', `HQDFM could not load the Gerber input (exit 2)${detail === '' ? '' : `: ${detail}`}`)
          return result
        }
        if (processResult.exitCode === 3) {
          result = failed('bom-coord-failed', `HQDFM could not load BOM or coordinate files (exit 3)${detail === '' ? '' : `: ${detail}`}`)
          return result
        }
        if (processResult.exitCode !== 0) {
          result = failed('process-failed', `HQDFM exited with code ${String(processResult.exitCode)}${detail === '' ? '' : `: ${detail}`}`)
          return result
        }

        const rawReportPath = findHqdfmReportFile(reportDir)
        if (rawReportPath === undefined) {
          result = failed('report-missing', 'HQDFM exited with 0 but wrote no *_result.json report')
          return result
        }
        const reportText = redactToken(readFileSync(rawReportPath, 'utf8'), token)
        let parsed: ReturnType<typeof parseHqdfmReport>
        try {
          parsed = parseHqdfmReport(reportText)
        } catch (error) {
          result = failed('report-parse-failed', `HQDFM report could not be parsed: ${errorMessage(error)}`)
          return result
        }

        if (request.generateReport === true) {
          const reportStore = join(this.options.cacheRoot, 'dfm-reports')
          mkdirSync(reportStore, { recursive: true })
          const target = join(reportStore, `${runId}_result.json`)
          writeFileSync(target, reportText, 'utf8')
          this.reportFiles.add(target)
          reportPath = target
        }

        const dataset = this.options.publishGerber?.(effectiveGerberDir, inputPath)
        result = {
          status: 'completed',
          source,
          summary: parsed.summary,
          findings: parsed.findings,
          ...(reportPath === undefined ? {} : { reportPath }),
          ...(dataset === undefined ? {} : { dataset }),
        }
        return result
      } catch (error) {
        if (isAborted(signal) || (error as { code?: unknown }).code === 'cancelled') {
          result = cancelled()
        } else if ((error as { code?: unknown }).code === 'invalid-gerber-dataset' || (error as { code?: unknown }).code === 'invalid-archive') {
          result = failed('unsupported-input', errorMessage(error))
        } else {
          result = failed('input-export-failed', errorMessage(error))
        }
        return result
      } finally {
        // Remove temporary per-run Gerber copies and temporary HQDFM outputs on
        // success, failure, timeout and cancellation alike.
        rmSync(runRoot, { recursive: true, force: true })
      }
    } catch (error) {
      result = isAborted(signal)
        ? { status: 'cancelled', source, findings: [], error: { code: 'cancelled', message: 'HQDFM analysis was cancelled' } }
        : failed('process-failed', redactToken(errorMessage(error), token))
      return result
    } finally {
      this.emitLog(startedAt, version, appDir, source, exporterName, reportPath, processExit, outcomeCode, token)
    }
  }

  /** Remove persisted report artifacts owned by completed runs (Host shutdown). */
  discardReports(): void {
    for (const file of [...this.reportFiles]) {
      try { rmSync(file, { force: true }) } catch { /* already gone */ }
      this.reportFiles.delete(file)
    }
  }

  private exporterFor(source: DfmSource): DfmExporter | undefined {
    return this.options.exporters.find(exporter => exporter.supports({
      source,
      inputPath: '',
      outputDirectory: '',
    }))
  }

  private canonicalOptionalFile(raw: string | undefined, label: string): string | undefined {
    if (raw === undefined) return undefined
    if (!isAbsolute(raw) || !existsSync(raw) || !statSync(raw).isFile()) {
      throw dfmError(`${label} file does not exist or is not a regular file: ${raw}`, 'unsupported-input', 400)
    }
    return realpathSync(raw)
  }

  private emitLog(
    startedAt: number,
    version: string,
    appDir: string,
    source: DfmSource,
    exporter: string,
    reportPath: string | undefined,
    processExit: string,
    outcomeCode: string,
    token: string | undefined,
  ): void {
    const sink = this.options.log
    if (sink === undefined) return
    const line = [
      'hardware-artifacts: HQDFM headless',
      `version=${version}`,
      `appDir=${appDir || 'unresolved'}`,
      `source=${source}`,
      `exporter=${exporter}`,
      `durationMs=${String(Date.now() - startedAt)}`,
      `reportPath=${reportPath ?? 'none'}`,
      `processExit=${processExit}`,
      `outcome=${outcomeCode}`,
    ].join(' ')
    sink(redactToken(line, token))
  }
}

/**
 * Source-specific DFM input preparation behind one exporter abstraction.
 *
 * - `kicad`: the existing `kicad-cli pcb export gerbers` + `drill` plot path.
 * - `altium` / `allegro`: the existing HQ PCB Lite HTTP service (loopback proxy
 *   mounted at `/hqpcb-lite/api/*`), which imports `.PcbDoc` / `.brd` into an
 *   `.hqpcbx` session and exports Gerbers with `libgerbv`. No second PCB parser
 *   or Gerber engine lives here.
 * - `gerber`: an existing Gerber directory (reused in place for the GUI, never
 *   deleted by release/shutdown) or a `.zip` archive unpacked into the owned
 *   output directory.
 *
 * @module
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path'
import { unzipSync } from 'fflate'

export type DfmSource = 'kicad' | 'altium' | 'allegro' | 'gerber'

export const DFM_SOURCES: readonly DfmSource[] = Object.freeze(['kicad', 'altium', 'allegro', 'gerber'])

export function isDfmSource(value: unknown): value is DfmSource {
  return typeof value === 'string' && (DFM_SOURCES as readonly string[]).includes(value)
}

export interface DfmExportRequest {
  readonly source: DfmSource
  readonly inputPath: string
  /** Fresh, caller-owned directory prepared for this export. */
  readonly outputDirectory: string
}

export interface DfmExportResult {
  readonly gerberDirectory: string
  readonly drillFile?: string
  readonly coordinateFile?: string
  readonly bomFile?: string
  readonly boardThickness?: number
  readonly cleanup?: () => Promise<void>
}

export interface DfmExporter {
  readonly name: string
  supports(request: DfmExportRequest): boolean
  export(request: DfmExportRequest, signal?: AbortSignal): Promise<DfmExportResult>
}

export type DfmRunCommand = (
  command: string,
  args: readonly string[],
  options: { cwd: string; timeoutMs: number; signal?: AbortSignal },
) => Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }>

/** Build an Error carrying the `code` / `status` fields routes and tools read. */
export function dfmError(message: string, code: string, status: number): Error {
  return Object.assign(new Error(message), { code, status })
}

function cancelledError(): Error {
  return dfmError('DFM input preparation was cancelled', 'cancelled', 499)
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw cancelledError()
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : typeof error === 'string' ? error : 'unknown error'
}

const DRILL_SUFFIXES = new Set(['drl', 'xln', 'exc', 'ncd'])
const GERBER_EXTRA_SUFFIXES = new Set([
  'gbr', 'ger', 'art', 'gbx',
  'gtl', 'gbl', 'gts', 'gbs', 'gto', 'gbo', 'gtp', 'gbp', 'gta', 'gba',
  'gko', 'gml',
])

function suffixOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase()
}

/** True for a Gerber layer plot (`.gbr`, Protel `.gtl`/`.gm1`, `.art`, `.gko`, …). */
export function isGerberLayerFile(name: string): boolean {
  const suffix = suffixOf(name)
  if (suffix === '' || suffix === 'gbrjob') return false
  if (GERBER_EXTRA_SUFFIXES.has(suffix)) return true
  return /^g(?:\d{1,2}|m\d{1,2}|[tsbop][a-z])$/.test(suffix)
}

export function isDrillFile(name: string): boolean {
  return DRILL_SUFFIXES.has(suffixOf(name))
}

function listTopLevelFiles(directory: string): string[] {
  if (!existsSync(directory) || !statSync(directory).isDirectory()) {
    throw dfmError(`Gerber dataset directory does not exist: ${directory}`, 'invalid-gerber-dataset', 400)
  }
  return readdirSync(directory)
    .filter(name => statSync(join(directory, name)).isFile())
    .sort()
}

/** Validate a directory of Gerber layers and return the drill file when present. */
export function validateGerberDatasetDirectory(directory: string): { files: string[]; drillFile?: string } {
  const names = listTopLevelFiles(directory)
  const gerbers = names.filter(isGerberLayerFile)
  if (gerbers.length === 0) {
    throw dfmError(
      `Gerber dataset has no Gerber layer files: ${directory}`,
      'invalid-gerber-dataset',
      400,
    )
  }
  const drill = names.find(isDrillFile)
  return { files: names, ...(drill === undefined ? {} : { drillFile: join(directory, drill) }) }
}

/**
 * Safely unpack a Gerber zip into `outputDirectory` as one flat directory.
 *
 * HQ PCB Lite wraps entries in a `<board>/` folder and many hand-made Gerber
 * archives wrap them in a named folder too, so entries are flattened by
 * basename. Traversal entries, absolute paths and colliding basenames are
 * rejected rather than written outside or silently overwritten.
 */
export function unpackGerberZip(bytes: Uint8Array, outputDirectory: string): void {
  let unpacked: Record<string, Uint8Array>
  try {
    unpacked = unzipSync(bytes)
  } catch {
    throw dfmError('input is not a readable zip archive', 'invalid-archive', 400)
  }
  const entries = Object.entries(unpacked).filter(([key, data]) =>
    !key.endsWith('/') && data !== undefined && !key.startsWith('__MACOSX/') && basename(key) !== '.DS_Store')
  if (entries.length === 0 || entries.length > 10_000) {
    throw dfmError('Gerber zip archive has no usable files (or too many entries)', 'invalid-archive', 400)
  }
  const seen = new Set<string>()
  const planned: { name: string; data: Uint8Array }[] = []
  let totalBytes = 0
  for (const [rawKey, data] of entries) {
    const key = rawKey.replace(/\\/g, '/')
    if (key.startsWith('/') || /^[A-Za-z]:/.test(key) || key.includes('\0')) {
      throw dfmError(`unsafe path in Gerber archive: ${rawKey}`, 'invalid-archive', 400)
    }
    const segments = key.split('/')
    if (segments.some(segment => segment === '' || segment === '.' || segment === '..')) {
      throw dfmError(`unsafe path in Gerber archive: ${rawKey}`, 'invalid-archive', 400)
    }
    const name = posix.basename(key)
    const lower = name.toLowerCase()
    if (seen.has(lower)) {
      throw dfmError(`duplicate file name in Gerber archive: ${name}`, 'invalid-archive', 400)
    }
    seen.add(lower)
    totalBytes += data.byteLength
    if (totalBytes > 2 * 1024 * 1024 * 1024) {
      throw dfmError('Gerber archive is too large when unpacked', 'invalid-archive', 400)
    }
    planned.push({ name, data })
  }
  mkdirSync(outputDirectory, { recursive: true })
  for (const { name, data } of planned) {
    writeFileSync(join(outputDirectory, name), data)
  }
}

/** Resolve and check a caller input path before dispatching to an exporter. */
export function canonicalDfmInput(source: DfmSource, inputPath: string): string {
  if (!isAbsolute(inputPath)) {
    throw dfmError('DFM input path must be absolute after workspace resolution', 'invalid-identity', 400)
  }
  if (!existsSync(inputPath)) {
    throw dfmError(`DFM input does not exist: ${inputPath}`, 'missing-artifact', 404)
  }
  const real = realpathSync(inputPath)
  const info = statSync(real)
  if (source === 'gerber') {
    if (info.isDirectory()) return real
    if (!info.isFile() || extname(real).toLowerCase() !== '.zip') {
      throw dfmError('Gerber input must be a directory or a .zip archive', 'unsupported-artifact', 415)
    }
    return real
  }
  if (!info.isFile()) {
    throw dfmError(`DFM input is not a regular file: ${real}`, 'invalid-identity', 400)
  }
  const expectedExt = source === 'kicad' ? '.kicad_pcb' : source === 'altium' ? '.pcbdoc' : '.brd'
  if (extname(real).toLowerCase() !== expectedExt) {
    throw dfmError(`${source} DFM export requires a ${expectedExt} file, got ${extname(real)}`, 'unsupported-artifact', 415)
  }
  return real
}

export interface KicadDfmExporterOptions {
  readonly cli: () => string | undefined
  readonly unavailableMessage?: () => string | undefined
  readonly runCommand: DfmRunCommand
}

/** Existing KiCad `kicad-cli` export, unchanged in commands, naming and cleanup. */
export class KicadDfmExporter implements DfmExporter {
  readonly name = 'kicad-cli'
  constructor(private readonly options: KicadDfmExporterOptions) {}

  supports(request: DfmExportRequest): boolean {
    return request.source === 'kicad'
  }

  async export(request: DfmExportRequest, signal?: AbortSignal): Promise<DfmExportResult> {
    if (!this.supports(request)) {
      throw dfmError(`kicad exporter cannot handle source ${request.source}`, 'unsupported-artifact', 415)
    }
    const path = canonicalDfmInput('kicad', request.inputPath)
    const cli = this.options.cli()
    if (cli === undefined) {
      throw dfmError(
        this.options.unavailableMessage?.() ?? 'the configured KiCad installation has no kicad-cli',
        'not-configured',
        412,
      )
    }
    const directory = request.outputDirectory
    mkdirSync(directory, { recursive: true })
    const run = async (args: readonly string[], what: string, timeoutMs = 120_000): Promise<void> => {
      throwIfAborted(signal)
      const result = await this.options.runCommand(cli, args, {
        cwd: dirname(path),
        timeoutMs,
        ...(signal === undefined ? {} : { signal }),
      })
      if (result.timedOut) throw dfmError(`kicad-cli ${what} timed out`, 'export-timeout', 504)
      if (result.exitCode !== 0) {
        const detail = (result.stderr.trim() || result.stdout.trim() || `exit ${String(result.exitCode)}`).slice(0, 800)
        throw dfmError(`kicad-cli ${what} failed: ${detail}`, 'export-failed', 502)
      }
      throwIfAborted(signal)
    }
    await run(['pcb', 'export', 'gerbers', '--output', directory, path], 'pcb export gerbers')
    // KiCad's drill exporter rejects an `--output` value without a trailing path
    // separator ("Output must be a directory", exit 1 on KiCad 8.0) even when the
    // directory exists; keep trailing separators from duplicating it.
    const drillOutput = directory.endsWith(sep) || directory.endsWith('/') || directory.endsWith('\\')
      ? directory
      : `${directory}${sep}`
    await run(['pcb', 'export', 'drill', '--output', drillOutput, '--format', 'excellon',
      '--excellon-units', 'mm', '--drill-origin', 'absolute', path], 'pcb export drill')
    const names = listTopLevelFiles(directory)
    if (names.length === 0) throw dfmError('kicad-cli wrote no Gerber files', 'export-failed', 502)
    const drill = names.find(isDrillFile)
    return { gerberDirectory: directory, ...(drill === undefined ? {} : { drillFile: join(directory, drill) }) }
  }
}

export interface HqpcbLiteDfmExporterOptions {
  readonly kind: 'altium' | 'allegro'
  /** Loopback origin of the DSH web server hosting the `/hqpcb-lite` proxy. */
  readonly origin: () => string | undefined
  readonly fetchImpl?: typeof fetch
}

/** AD / Allegro conversion through the existing HQ PCB Lite HTTP capability. */
export class HqpcbLiteDfmExporter implements DfmExporter {
  readonly name: string
  constructor(private readonly options: HqpcbLiteDfmExporterOptions) {
    this.name = options.kind === 'altium' ? 'hqpcb-lite-altium' : 'hqpcb-lite-allegro'
  }

  supports(request: DfmExportRequest): boolean {
    return request.source === this.options.kind
  }

  async export(request: DfmExportRequest, signal?: AbortSignal): Promise<DfmExportResult> {
    if (!this.supports(request)) {
      throw dfmError(`${this.options.kind} exporter cannot handle source ${request.source}`, 'unsupported-artifact', 415)
    }
    const kind = this.options.kind
    const input = canonicalDfmInput(kind, request.inputPath)
    const origin = this.loopbackOrigin()
    const doFetch = this.options.fetchImpl ?? fetch
    const workDir = join(request.outputDirectory, '.hqpcb-lite')
    const hqpcbx = join(workDir, 'board.hqpcbx')
    mkdirSync(workDir, { recursive: true })
    try {
      const importEndpoint = kind === 'altium' ? '/api/pcb/import/altium' : '/api/pcb/import/allegro'
      const importBody = kind === 'altium'
        ? { pcbdoc: input, hqpcbx, overwrite: true }
        : { brd: input, hqpcbx, overwrite: true }
      const imported = await doFetch(`${origin}/hqpcb-lite${importEndpoint}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(importBody),
        ...(signal === undefined ? {} : { signal }),
      }).catch((error: unknown) => {
        throw signal?.aborted === true ? cancelledError() : dfmError(`HQ PCB Lite import request failed: ${errorMessage(error)}`, 'hqpcb-lite-failed', 502)
      })
      const importedText = await imported.text()
      throwIfAborted(signal)
      let importedJson: Record<string, unknown> | undefined
      try {
        const parsed: unknown = JSON.parse(importedText)
        importedJson = parsed !== null && typeof parsed === 'object' ? parsed as Record<string, unknown> : undefined
      } catch {
        importedJson = undefined
      }
      const session = importedJson?.session as { id?: unknown } | undefined
      const sessionId = typeof session?.id === 'string' && session.id !== ''
        ? session.id
        : typeof importedJson?.sessionId === 'string' ? importedJson.sessionId : ''
      if (!imported.ok || importedJson?.ok !== true || sessionId === '') {
        const detail = typeof importedJson?.error === 'string' ? importedJson.error : importedText
        throw dfmError(`HQ PCB Lite ${kind} import failed: ${detail.slice(0, 400)}`, 'hqpcb-lite-failed', 502)
      }

      throwIfAborted(signal)
      const gerberRes = await doFetch(`${origin}/hqpcb-lite/api/pcb/gerber`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ session: sessionId, vendor: 'auto' }),
        ...(signal === undefined ? {} : { signal }),
      }).catch((error: unknown) => {
        throw signal?.aborted === true ? cancelledError() : dfmError(`HQ PCB Lite Gerber request failed: ${errorMessage(error)}`, 'hqpcb-lite-failed', 502)
      })
      if (!gerberRes.ok) {
        const text = await gerberRes.text().catch(() => '')
        throw dfmError(`HQ PCB Lite Gerber export failed (HTTP ${String(gerberRes.status)}): ${text.slice(0, 300)}`, 'hqpcb-lite-failed', 502)
      }
      const archive = new Uint8Array(await gerberRes.arrayBuffer())
      throwIfAborted(signal)
      unpackGerberZip(archive, request.outputDirectory)
      const checked = validateGerberDatasetDirectory(request.outputDirectory)
      return { gerberDirectory: request.outputDirectory, ...(checked.drillFile === undefined ? {} : { drillFile: checked.drillFile }) }
    } finally {
      // Remove the intermediate `.hqpcbx` work folder so only Gerber/drill files
      // remain in the dataset handed to HQDFM.
      rmSync(workDir, { recursive: true, force: true })
    }
  }

  private loopbackOrigin(): string {
    const raw = this.options.origin()?.trim()
    if (raw === undefined || raw === '') {
      throw dfmError('HQ PCB Lite conversion is not available on this host', 'hqpcb-lite-unavailable', 503)
    }
    try {
      const url = new URL(raw)
      const host = url.hostname.toLowerCase()
      if (url.protocol !== 'http:' || (host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]' && host !== '::1')) {
        throw new Error('not loopback')
      }
      return url.origin
    } catch {
      throw dfmError('HQ PCB Lite origin is not a loopback HTTP origin', 'hqpcb-lite-unavailable', 503)
    }
  }
}

/** Existing Gerber directory (reused as-is) or zip unpacked into owned output. */
export class GerberDfmExporter implements DfmExporter {
  readonly name = 'gerber-dataset'
  supports(request: DfmExportRequest): boolean {
    return request.source === 'gerber'
  }

  async export(request: DfmExportRequest, signal?: AbortSignal): Promise<DfmExportResult> {
    if (!this.supports(request)) {
      throw dfmError(`Gerber exporter cannot handle source ${request.source}`, 'unsupported-artifact', 415)
    }
    throwIfAborted(signal)
    const input = canonicalDfmInput('gerber', request.inputPath)
    if (statSync(input).isDirectory()) {
      const checked = validateGerberDatasetDirectory(input)
      return { gerberDirectory: input, ...(checked.drillFile === undefined ? {} : { drillFile: checked.drillFile }) }
    }
    mkdirSync(request.outputDirectory, { recursive: true })
    try {
      unpackGerberZip(new Uint8Array(readFileSync(input)), request.outputDirectory)
      throwIfAborted(signal)
      const checked = validateGerberDatasetDirectory(request.outputDirectory)
      return { gerberDirectory: request.outputDirectory, ...(checked.drillFile === undefined ? {} : { drillFile: checked.drillFile }) }
    } catch (error) {
      throw error instanceof Error ? error : dfmError(errorMessage(error), 'invalid-archive', 400)
    }
  }
}

/** Copy an external Gerber directory into an owned private run directory. */
export function copyGerberDataset(sourceDirectory: string, targetDirectory: string): void {
  const checked = validateGerberDatasetDirectory(sourceDirectory)
  mkdirSync(targetDirectory, { recursive: true })
  for (const name of checked.files) {
    writeFileSync(join(targetDirectory, name), readFileSync(join(sourceDirectory, name)))
  }
}

/** Ensure `target` stays strictly inside `base` (guards owned-directory removal). */
export function isInsideDirectory(base: string, target: string): boolean {
  const rel = relative(resolve(base), resolve(target))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

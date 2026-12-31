/**
 * Hardware Engineering artifact model and host operations.
 *
 * This module deliberately has no Cordis dependency: it is the testable core
 * behind `hardwareArtifacts`. Native project files remain authoritative; the
 * objects here are path pointers, verified installation facts and disposable
 * derived outputs, never a shadow project database.
 */
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import {
  DEFAULT_ORDER_BASE_URL, DEFAULT_ORDER_PAGE_BASE, multipartBody,
  ORDER_PATHS, orderBomCsv, orderBomRows, orderIdsFromUrl, packageName, parsePositions,
  pcbOrderForm, pcbOrderUrl, positionsCsv, readBoardFacts, readExportDirectory, smtOrderForm,
  smtOrderUrl, smtOrderUrlFromBackend, zipPackage,
  type BoardFacts, type PcbOrderCreateEvent,
} from './order.js'
import { isOrderPage } from './order-links.js'
import { isKicadInput, KICAD_INPUT_FORMATS } from './kicad-inputs.js'
import { kicadOpenPocArgs, resolveKicadOpenPocTarget } from './kicad-open-poc.js'
import type { NativeToolName, NativeToolRegistry, ServerHostContext } from '@huaqiu/dsh-plugin-utils'
import { validateFabricationPackage, type PackageValidation } from './package.js'
import {
  DEFAULT_QUOTE_QUANTITY, parsePcbQuote, parseSmtQuote, pcbQuoteForm, smtQuoteForm,
  QUOTE_PATHS, type PcbQuote, type PcbQuoteOverrides, type SmtQuote, type SmtQuoteOverrides,
} from './quote.js'
import { isSolidcraftInput, SOLIDCRAFT_INPUT_FORMATS } from './solidcraft-inputs.js'
import { resolveToolchain } from './toolchain/resolve.js'
import {
  GerberDfmExporter, HqpcbLiteDfmExporter, KicadDfmExporter, canonicalDfmInput, isDfmSource,
  type DfmExporter, type DfmSource,
} from './dfm-export.js'
import { DfmAnalysisRunner, type DfmAnalysisRequest, type DfmCapability } from './dfm-runner.js'
import type { DfmAnalysisResult } from './dfm-report.js'

/**
 * What an artifact is, for the client that asked for it.
 *
 * `project` is a `.kicad_pro` handed to the project manager by a document
 * action; it never appears in discovery, which lists the schematic, board and
 * derived artifacts. The field is a label on the launch request — the editor is
 * resolved from the suffix — so it is never a dispatch decision.
 */
export type ArtifactKind = 'schematic' | 'pcb' | 'pcb-3d' | 'bom' | 'project' | 'mechanical-3d'
/**
 * Applications this service can hand a file to.
 *
 * `kicad` opens a project artifact in the matching KiCad editor; `solidcraft`
 * opens one of its verified inputs (§7 of the 3D/SolidCraft task) in the
 * configured portable GUI. Both go through the same argument-array launch, so
 * neither can be reached through a shell string or a PATH lookup.
 */
export type NativeApplication = 'kicad' | 'solidcraft'

export interface HardwareArtifact {
  readonly id: string
  readonly kind: ArtifactKind
  readonly path: string
  readonly projectPath?: string
  /** BOM keeps its schematic; PCB 3D keeps its board; sheets keep their root. */
  readonly sourcePath?: string
  readonly title: string
  readonly format: string
  /** Content hash of the saved source, filled when the source is read. */
  readonly revision?: string
}

/** What one manufacturing operation needs from a project, and whether it has it. */
export interface OrderReadiness {
  readonly ready: boolean
  /** Why the operation is unavailable; absent when `ready`. */
  readonly reason?: string
}

export interface HardwareProject {
  readonly path: string
  readonly name: string
  /** Root schematic: the authoritative project entry point. */
  readonly rootSheet?: HardwareArtifact
  readonly schematic?: HardwareArtifact
  /** Semantic views; both keep the identity of their source artifact. */
  readonly bom?: HardwareArtifact
  readonly pcb3d?: HardwareArtifact
  readonly sheets: readonly HardwareArtifact[]
  /** Deterministic default board, only when ownership is unambiguous. */
  readonly defaultBoard?: string
  readonly boards: readonly HardwareArtifact[]
  readonly mechanical: readonly HardwareArtifact[]
  readonly selectionRequired: boolean
  /**
   * Static order readiness, derived from the artifacts the project already has.
   *
   * Both orders use the board. PCBA uses the Workbench BOM snapshot.
   */
  readonly order: {
    readonly pcb: OrderReadiness
    readonly pcba: OrderReadiness
  }
}

export interface DiscoveryResult {
  readonly cwd: string
  readonly manifestPath?: string
  readonly projects: readonly HardwareProject[]
  readonly selected?: HardwareProject
  readonly issue?: { readonly code: string; readonly message: string }
}

export interface InstallationInfo {
  readonly configured: boolean
  readonly root?: string
  readonly cli?: string
  readonly projectManager?: string
  readonly pcbEditor?: string
  readonly schematicEditor?: string
  /** GUI executable (SolidCraft's `solidcraft.exe`); KiCad resolves editors instead. */
  readonly executable?: string
  /** GUI half present; independent of {@link cliAvailable} (§6.2). */
  readonly guiAvailable: boolean
  /** CLI half present; independent of {@link guiAvailable} (§6.2). */
  readonly cliAvailable: boolean
  /**
   * Formats the application opens natively, when that is a verified property of
   * the application rather than of this installation — SolidCraft today.
   *
   * Read by the document action and by the agent context, so the header button
   * and the prompt cannot disagree about what a hand-off can accept (§7.1).
   */
  readonly inputFormats?: readonly string[]
  readonly version?: string
  readonly error?: string
}

export interface Installations {
  readonly kicad: InstallationInfo
  readonly solidcraft: InstallationInfo
}

/**
 * The slice of a spawned child the launch path uses.
 *
 * A real `child_process` handle satisfies it structurally; a test stub that only
 * answers `{ pid }` satisfies it too, and is then treated as an issued launch
 * whose fate the Host cannot observe — which is all a stub can honestly be.
 */
export interface SpawnedProcess {
  readonly pid?: number
  once?(event: string, listener: (...args: any[]) => void): unknown
  removeListener?(event: string, listener: (...args: any[]) => void): unknown
  unref?(): void
}

export interface OpenArtifactRequest {
  readonly application: NativeApplication
  readonly artifactPath: string
  readonly kind: ArtifactKind
  readonly projectPath?: string
}

export interface OpenArtifactResult {
  readonly launched: true
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly pid?: number
}

export interface SourceRequest {
  readonly artifactPath: string
  readonly expectedRevision?: string
  /** DSH session the read belongs to, used only to scope the discovery cache. */
  readonly sessionId?: string
}

export interface SourceResult {
  readonly path: string
  readonly kind: 'schematic' | 'pcb'
  readonly revision: string
  readonly bytes: number
  readonly mtimeMs: number
  readonly text: string
}

export interface GlbRequest {
  readonly artifactPath: string
  readonly sessionId?: string
  readonly signal?: AbortSignal
}

export interface GlbResult {
  readonly path: string
  readonly revision: string
  /**
   * Which geometry the file carries, as {@link glbGeometry} names it —
   * `body` (substrate and component models only) or the conductor flags that
   * were asked for. Part of the cache identity: a file written by another
   * generation of `kicad-cli`, or before copper was wired in, must never answer
   * a request that wanted copper.
   */
  readonly geometry: string
  readonly bytes: number
  readonly generatedAt: string
  readonly cached: boolean
  readonly file: string
}

/** Conductor flags `kicad-cli` learned in 9.0: tracks/vias, pads and zone fills. */
const GLB_COPPER_FLAGS = ['--include-tracks', '--include-pads', '--include-zones'] as const

/**
 * The `--include-*` flags that put copper into a 3D export, for one CLI version.
 *
 * The 3D destination is meant to look like the board that will be fabricated, so
 * the export asks for tracks/vias, pads and zone fills. Those flags are not one
 * API: 8.0 accepts tracks/vias and zones only — it has no `--include-pads` — and
 * a CLI that cannot parse an argument exits non-zero, which would take the whole
 * 3D view down over a thinner model. So the set follows the probed version:
 *
 * - 9.0 and newer: tracks/vias + pads + zones
 * - 8.0: tracks/vias + zones
 * - anything else, or a version the probe could not read: nothing at all
 *
 * The unreadable case stays conservative on purpose. The probe is a subprocess
 * that can time out, and a wrong guess here is a failed export of the primary
 * preview, not a missing detail.
 * @param version - the string `kicad-cli version` answered, e.g. `10.0.7`.
 * @returns the flags to pass, in the order the CLI documents them.
 */
export function glbGeometryFlags(version: string | undefined): readonly string[] {
  // The leading number, not the whole string: a fork may answer `10.0.7-2` or
  // prefix it, and only the major generation decides the flag set.
  const major = Number.parseInt(version?.match(/\d+/u)?.[0] ?? '', 10)
  if (!Number.isFinite(major)) return []
  if (major >= 9) return GLB_COPPER_FLAGS
  if (major === 8) return ['--include-tracks', '--include-zones']
  return []
}

/**
 * Name the geometry one flag set produces, for the cache key and the file name.
 * @param flags - the conductor flags passed to the CLI.
 * @returns `body`, or the flag names themselves (`tracks-pads-zones`).
 */
export function glbGeometry(flags: readonly string[]): string {
  if (flags.length === 0) return 'body'
  return flags.map(flag => flag.replace('--include-', '')).join('-')
}

/** One grouped BOM line, as KiCad's own BOM export groups it. */
export interface BomRow {
  readonly references: readonly string[]
  readonly quantity: number
  readonly value: string
  readonly footprint: string
  readonly dnp: boolean
  readonly fields: Readonly<Record<string, string>>
}

export interface BomResult {
  readonly path: string
  readonly revision: string
  readonly generatedAt: string
  readonly cached: boolean
  readonly rows: readonly BomRow[]
  readonly source: 'kicad-cli-bom'
}

export interface OrderPackageSummary {
  readonly zipName: string
  readonly zipBytes: number
  readonly files: readonly { readonly name: string; readonly bytes: number }[]
}

/** A prepared fabrication package: what would be uploaded, nothing sent yet. */
export interface FabricationResult {
  readonly boardPath: string
  readonly revision: string
  readonly generatedAt: string
  readonly facts: BoardFacts
  readonly archive: OrderPackageSummary
  /**
   * Whether the archive is actually fabricable. Present on every result: a
   * package can be prepared and refused, and the caller needs the reason.
   */
  readonly validation: PackageValidation
  /** Assembly inputs, present when a schematic was supplied. */
  readonly assembly?: {
    readonly positions: number
    readonly bomLines: number
    readonly positionsBytes: number
    readonly bomBytes: number
  }
}

/**
 * One fresh Gerber dataset exported for the embedded DFM application.
 *
 * Each export owns a directory nothing else reuses: the running DFM application
 * keeps reading the dataset it already loaded until it confirms the new one, so
 * a re-export must never overwrite the files under it.
 */
export interface GerberDataset {
  /** Opaque id the caller hands back to release the directory. */
  readonly datasetId: string
  /** Absolute directory holding the Gerber and drill files. */
  readonly directory: string
  readonly boardPath: string
  readonly revision: string
  readonly generatedAt: string
  readonly files: readonly { readonly name: string; readonly bytes: number }[]
  readonly totalBytes: number
}

export interface OrderConfigInfo {
  readonly configured: boolean
  readonly baseUrl: string
  /** True when a signed-in session or a configured token can sign the page. */
  readonly hasToken: boolean
  readonly provider: 'huaqiu'
}

/**
 * A BOM prepared elsewhere: the engineering Workbench's own table, verbatim.
 *
 * `bomCsv` is the exact payload — the workbench's BOM contract columns, in the
 * workbench's order — and it is uploaded as-is. This package neither reshapes nor
 * re-exports it: the vendor now accepts that table, so anything generated here
 * would be a second BOM nobody reviewed.
 */
export interface PreparedAssembly {
  readonly bomCsv: string
}

/** Data rows of the uploaded BOM, for the summary shown beside the upload. */
function countCsvRows(text: string): number {
  return text.split(/\r?\n/u).filter(line => line.trim() !== '').length - 1
}

export interface PlaceOrderRequest {
  readonly kind: 'pcb' | 'smt'
  readonly boardPath: string
  readonly schematicPath?: string
  readonly sessionId?: string
  readonly quantity?: number
  readonly signal?: AbortSignal
  /**
   * The prepared Workbench BOM. **Required for `kind: 'smt'`.**
   *
   * The assembly BOM is never re-exported here: this is the exact payload the human
   * or agent reviewed, and a PCBA order must not be able to disagree with the BOM
   * the Workbench shows. `placeOrder` refuses an SMT request without it.
   */
  readonly assembly?: PreparedAssembly
  /**
   * Hand the resulting page to the OS default browser.
   *
   * Off by default: a DSH client opens the page in its own Browser tab, and
   * opening both would leave the user with two copies of the same page. Only a
   * caller with no client (a script, a foreign MCP host) wants this on.
   */
  readonly launch?: boolean
}

export interface PlaceOrderResult {
  readonly kind: 'pcb' | 'smt'
  /** The exact URL KiCad's own action loads into its order webview. */
  readonly orderUrl: string
  /** The backend's raw URL, before KiCad's own query parameters were added. */
  readonly responseUrl: string
  /** True when the host handed `orderUrl` to the OS default browser. */
  readonly launched: boolean
  readonly launcher?: string
  readonly status: 'launched' | 'ready'
  readonly message: string
  readonly endpoint: string
  readonly facts: BoardFacts
  readonly archive: OrderPackageSummary
  /** The package judgement the order was placed with. */
  readonly validation: PackageValidation
  readonly assembly?: FabricationResult['assembly']
}

export interface QuotePcbRequest extends PcbQuoteOverrides {
  /** Board (.kicad_pcb) to price. Absolute anywhere on this machine. */
  readonly boardPath: string
  readonly signal?: AbortSignal
}

export interface QuoteSmtRequest extends SmtQuoteOverrides {
  readonly boardPath: string
  readonly signal?: AbortSignal
}

/** A PCB price with the form and the board facts it was derived from. */
export interface QuotePcbResult extends PcbQuote {
  readonly boardPath: string
  readonly endpoint: string
  /** The effective form sent to the endpoint — inspect, then override. */
  readonly form: Readonly<Record<string, string>>
  readonly facts: BoardFacts
  readonly generatedAt: string
}

/** An assembly price with the form and the board facts it was derived from. */
export interface QuoteSmtResult extends SmtQuote {
  readonly boardPath: string
  readonly endpoint: string
  readonly form: Readonly<Record<string, string | number>>
  readonly facts: BoardFacts
  readonly generatedAt: string
}

export interface HardwareArtifactsOptions {
  /**
   * Called once after a usable order page is created.
   *
   * Carries only the business type and entry point; the signed page URL stays
   * with the caller that opens it.
   */
  readonly onOrderCreated?: (event: PcbOrderCreateEvent) => void
  readonly kicadRoot?: string
  readonly solidcraftRoot?: string
  /** Origin for the place-order endpoints; defaults to the Huaqiu host. */
  readonly orderBaseUrl?: string
  readonly orderPageBase?: string
  /** Huaqiu access token; only ever sent to the order endpoint. */
  readonly accessToken?: string
  /**
   * Resolves the signed-in Huaqiu token when no explicit token is configured.
   *
   * hqpcb is a Huaqiu business, so the login that feeds the eda.cn API is also
   * the token the order page expects — there is no second credential.
   */
  readonly authToken?: () => Promise<string | null>
  /** Injectable transport for tests; defaults to global fetch. */
  readonly postOrder?: (url: string, init: {
    readonly body: Buffer
    readonly contentType: string
    readonly headers?: Readonly<Record<string, string>>
    readonly signal?: AbortSignal
  }) => Promise<{ readonly status: number; readonly text: string }>
  /**
   * Live accessor for the user-configured roots.
   *
   * The plugin passes the profile config reference, so a settings write that
   * replaces a volatile field is visible on the next validation without the
   * service caching a start-time snapshot.
   */
  readonly settings?: () => {
    readonly kicadRoot?: string
    readonly solidcraftRoot?: string
    readonly orderBaseUrl?: string
    readonly accessToken?: string
  }
  readonly probeVersion?: (executable: string, tool?: 'kicad' | 'solidcraft') => string | undefined
  /**
   * Spawns one external process.
   *
   * The return value is the handle's pid plus, when the spawner is a real
   * `child_process` one, the lifecycle events the launch path waits on. A test
   * stub may answer `{ pid }` alone: that is a launch the Host cannot observe and
   * counts as issued, which is exactly what such a stub wants to assert.
   */
  readonly spawnProcess?: (
    command: string,
    args: readonly string[],
    options: { cwd: string; detached: boolean; stdio: 'ignore'; windowsHide: boolean; shell: false },
  ) => SpawnedProcess
  /**
   * Command used to hand a URL to the OS. Defaults to `open` on macOS,
   * `rundll32 url.dll,FileProtocolHandler` on Windows and `xdg-open` elsewhere.
   */
  readonly openExternal?: (url: string) => { readonly command: string; readonly args: readonly string[] }
  /** Runs one short-lived CLI command and returns its exit facts. */
  readonly runCommand?: (
    command: string,
    args: readonly string[],
    options: { cwd: string; timeoutMs: number; signal?: AbortSignal },
  ) => Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }>
  /** Cache directory for derived outputs; defaults to a temp subdirectory. */
  readonly cacheRoot?: string
  readonly glbTimeoutMs?: number
  /**
   * Loopback origin of the DSH web server that hosts HQ PCB Lite's
   * `/hqpcb-lite/api/*` proxy (`ctx.webServer.getOrigin()`). Required for AD /
   * Allegro DFM input conversion; absent on hosts without `webServer`.
   */
  readonly hqpcbLiteOrigin?: () => string | undefined
  /** Headless HQDFM timeout in ms (default 180000). */
  readonly dfmTimeoutMs?: number
  /** Operational DFM log sink (never receives tokens or full command lines). */
  readonly log?: (message: string) => void
  /** Injectable fetch for HQ PCB Lite loopback calls (defaults to global fetch). */
  readonly fetchImpl?: typeof fetch
  /**
   * Desktop native tools staged beside `app.asar`, read lazily.
   *
   * Absent in a test host, on DSH Server / DSH Web and in a Desktop build that
   * carried no optimizer — all normal. The only consumer is the optional GLB
   * optimization, which must never become a requirement of the preview pipeline.
   */
  readonly nativeTools?: () => NativeToolRegistry | undefined
  /** Runtime platform; injectable so the non-Windows fallback stays testable. */
  readonly platform?: NodeJS.Platform
  /** Runtime architecture; kicad-open-poc is staged only for Windows x64. */
  readonly architecture?: string
  /** Warning sink for an optional step that was skipped; defaults to the console. */
  readonly warn?: (message: string) => void
  /** Source text limit; protects the host from pathological files. */
  readonly maxSourceBytes?: number
}

interface ProjectManifest {
  project?: string
  schematic?: string
  boards?: readonly { id?: string; path: string }[]
  mechanical?: readonly { id?: string; path: string }[]
}

const EXCLUDED_DIRS = new Set([
  '.git', '.cache', 'node_modules', 'dist', 'build', 'out', 'tmp', 'temp',
  'archive', 'archives', 'backup', 'backups', 'export', 'exports',
])
const MECHANICAL_EXTENSIONS = new Set(['.step', '.stp', '.glb'])
const SOURCE_EXTENSIONS: Readonly<Record<string, 'schematic' | 'pcb'>> = {
  '.kicad_sch': 'schematic',
  '.kicad_pcb': 'pcb',
}
const MAX_DEPTH = 5
/** KiCad writes each child sheet as `(property "Sheetfile" "child.kicad_sch")`. */
const SHEET_FILE_PATTERN = /\(property\s+"Sheetfile"\s+"((?:[^"\\]|\\.)*)"/gu

function canonical(path: string): string {
  return resolve(path)
}

function isExcluded(name: string): boolean {
  return EXCLUDED_DIRS.has(name.toLowerCase())
}

function realOrUndefined(path: string): string | undefined {
  try {
    return realpathSync(path)
  } catch {
    return undefined
  }
}

/**
 * Identity of one authorization scope. DSH sessions are the scope; an embed
 * without sessions (tests, a bare host) shares the default entry.
 */
function scopeKey(sessionId?: string): string {
  return sessionId === undefined || sessionId === '' ? '' : sessionId
}

function errorWithCode(message: string, code: string, status: number): Error {
  return Object.assign(new Error(message), { code, status })
}

/** Readable text of a thrown value, without the `Error: ` prefix. */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  return typeof error === 'string' ? error : 'unknown error'
}

/**
 * Replace the configured installation paths in a sentence with a placeholder.
 *
 * Used for the one text this plugin sends off the machine. §8.2 of the
 * 3D/SolidCraft task forbids putting local installation paths in the agent
 * prompt: the provider needs "no solidcraft executable under &lt;path&gt;", not
 * the user's directory names.
 *
 * Replaced by identity rather than by a path-shaped regular expression: the
 * roots are known here, they may contain spaces and non-ASCII characters, and a
 * pattern loose enough to catch those would also eat prose like "step/stp".
 * @param text - a validation message.
 * @param installed - the installation report the message came from.
 * @returns the message with every configured path replaced by `&lt;path&gt;`.
 */
function redactPaths(text: string, installed: Installations): string {
  let redacted = text
  for (const info of [installed.kicad, installed.solidcraft]) {
    for (const known of [info.root, info.executable, info.cli, info.pcbEditor, info.schematicEditor]) {
      if (known !== undefined && known !== '') redacted = redacted.replaceAll(known, '<path>')
    }
  }
  return redacted
}

/**
 * POST one multipart order payload.
 *
 * Kept out of the class so tests can inject their own transport; the default
 * has a hard timeout and never logs the body (it carries the access token).
 */
async function defaultPostOrder(url: string, init: {
  readonly body: Buffer
  readonly contentType: string
  readonly headers?: Readonly<Record<string, string>>
  readonly signal?: AbortSignal
}): Promise<{ readonly status: number; readonly text: string }> {
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, 90_000)
  const forward = (): void => { controller.abort() }
  init.signal?.addEventListener('abort', forward, { once: true })
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        ...init.headers,
        'content-type': init.contentType,
        'content-length': String(init.body.byteLength),
      },
      // Node's fetch accepts a Buffer body; the DOM lib's BodyInit typing only
      // names ArrayBuffer views backed by a non-shared buffer.
      body: init.body as unknown as BodyInit,
      signal: controller.signal,
    })
    return { status: response.status, text: await response.text() }
  } finally {
    clearTimeout(timer)
    init.signal?.removeEventListener('abort', forward)
  }
}

/**
 * Command that opens one URL in the OS default browser.
 *
 * A URL argument is passed to a fixed executable with `shell: false`, so the
 * page can never become a shell command.
 */
function defaultOpenExternal(url: string): { command: string; args: readonly string[] } {
  if (process.platform === 'darwin') return { command: 'open', args: [url] }
  if (process.platform === 'win32') return { command: 'rundll32', args: ['url.dll,FileProtocolHandler', url] }
  return { command: 'xdg-open', args: [url] }
}

/**
 * Validate an order page URL before handing it to the OS.
 *
 * The backend owns this URL, so the check is deliberately about *shape*, not
 * about a specific host: HTTPS anywhere, plain HTTP only on loopback (local
 * stubs), and never a URL with embedded credentials or a non-web scheme.
 */
function externalUrlTarget(raw: string): string {
  if (raw.length === 0 || raw.length > 4096) {
    throw errorWithCode('the order URL is empty or too long', 'invalid-order-url', 400)
  }
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw errorWithCode('the order URL is not a valid absolute URL', 'invalid-order-url', 400)
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw errorWithCode(`refusing to open a ${parsed.protocol} URL`, 'invalid-order-url', 400)
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw errorWithCode('refusing to open a URL with embedded credentials', 'invalid-order-url', 400)
  }
  const host = parsed.hostname.replace(/^\[|\]$/gu, '')
  const loopback = host === 'localhost' || host === '::1' || host === '127.0.0.1' || host.startsWith('127.')
  if (parsed.protocol === 'http:' && !loopback) {
    throw errorWithCode('refusing to open a plain-HTTP order URL outside loopback', 'invalid-order-url', 400)
  }
  return parsed.toString()
}

/** First backend-owned order URL in a place-order response. */
function orderUrlOf(body: unknown): string | undefined {
  if (body === null || typeof body !== 'object') return undefined
  const record = body as Record<string, unknown>
  for (const key of ['url', 'redirect', 'data']) {
    const value = record[key]
    if (typeof value === 'string' && value !== '') return value
    if (value !== null && typeof value === 'object') {
      const nested = orderUrlOf(value)
      if (nested !== undefined) return nested
    }
  }
  const result = record.result
  return result === undefined ? undefined : orderUrlOf(result)
}

function walkFiles(root: string, predicate: (name: string) => boolean, skipHiddenDirectories = false): string[] {
  const found: string[] = []
  const visit = (dir: string, depth: number): void => {
    if (depth > MAX_DEPTH || !existsSync(dir)) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!isExcluded(entry.name) && !(skipHiddenDirectories && entry.name.startsWith('.'))) visit(full, depth + 1)
      } else if (entry.isFile() && predicate(entry.name)) {
        found.push(canonical(full))
      }
    }
  }
  visit(root, 0)
  return found.sort()
}

/** Child schematics declared by sheet references in one saved schematic. */
function childSheetFiles(path: string): string[] {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return []
  }
  const dir = dirname(path)
  const children: string[] = []
  for (const match of text.matchAll(SHEET_FILE_PATTERN)) {
    const raw = match[1]
    if (raw === undefined || raw === '') continue
    const declared = raw.replace(/\\(["\\])/gu, '$1')
    const target = isAbsolute(declared) ? canonical(declared) : resolve(dir, declared)
    children.push(target)
  }
  return children.sort()
}

function artifact(kind: ArtifactKind, path: string, projectPath?: string, sourcePath?: string): HardwareArtifact {
  const full = canonical(path)
  return {
    id: `${kind}:${full}`,
    kind,
    path: full,
    ...(projectPath === undefined ? {} : { projectPath: canonical(projectPath) }),
    ...(sourcePath === undefined ? {} : { sourcePath: canonical(sourcePath) }),
    title: basename(full),
    format: extname(full).toLowerCase().replace(/^\./, '') || kind,
  }
}

/** Is this path an existing regular file? Small helper shared by resolution. */
function isFile(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isFile()
  } catch {
    return false
  }
}

function defaultVersionProbe(executable: string, tool: 'kicad' | 'solidcraft' = 'kicad'): string | undefined {
  if (!existsSync(executable)) return undefined
  try {
    // The two tools do not share a version interface: KiCad answers its `version`
    // subcommand, SolidCraft only its `--version` flag.
    const args = tool === 'kicad' ? ['version'] : ['--version']
    return execFileSync(executable, args, {
      encoding: 'utf8',
      timeout: 5_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim().split('\n')[0] || undefined
  } catch {
    return undefined
  }
}

function defaultRunCommand(
  command: string,
  args: readonly string[],
  options: { cwd: string; timeoutMs: number; signal?: AbortSignal },
): Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolvePromise, reject) => {
    execFile(command, [...args], {
      cwd: options.cwd,
      timeout: options.timeoutMs,
      encoding: 'utf8',
      windowsHide: true,
      shell: false,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      maxBuffer: 8 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error === null) {
        resolvePromise({ exitCode: 0, stdout: String(stdout), stderr: String(stderr), timedOut: false })
        return
      }
      const killed = (error as { killed?: boolean }).killed === true
      const signal = (error as { signal?: string | null }).signal
      if (killed || signal !== null && signal !== undefined) {
        resolvePromise({ exitCode: null, stdout: String(stdout), stderr: String(stderr), timedOut: true })
        return
      }
      const code = typeof (error as { code?: unknown }).code === 'number' ? Number((error as { code: number }).code) : null
      if (code === null) {
        reject(error)
        return
      }
      resolvePromise({ exitCode: code, stdout: String(stdout), stderr: String(stderr), timedOut: false })
    })
  })
}


/** Small, immutable host capability implementation. */
export class HardwareArtifactService {
  private readonly options: Required<Pick<
    HardwareArtifactsOptions,
    'spawnProcess' | 'probeVersion' | 'runCommand' | 'openExternal'
  >>
  private readonly cacheRoot: string
  private readonly glbTimeoutMs: number
  private readonly maxSourceBytes: number
  private readonly platform: NodeJS.Platform
  private readonly architecture: string
  /**
   * DFM datasets exported by this Host and not released yet: what a shutdown
   * must remove when the renderer never got to send its own release.
   */
  private readonly dfmDatasets = new Set<string>()
  private readonly dfmExporters: readonly DfmExporter[]
  private readonly dfmRunner: DfmAnalysisRunner
  /**
   * Last discovery per scope — one entry per DSH session, plus the unscoped
   * default used by tests and non-DSH embeds.
   *
   * It is a map rather than one field on purpose: a single "most recent
   * discovery" is shared by every open viewer, so switching to a session in
   * another workspace silently revoked the authorization of the viewer that
   * stayed open. Authorization must never depend on who asked last.
   */
  private readonly discoveries = new Map<string, DiscoveryResult>()
  /** Completed GLB exports keyed by `sourcePath:revision`. */
  private readonly glbCache = new Map<string, GlbResult>()
  /** In-flight GLB exports keyed by the same key, so concurrent callers share one run. */
  private readonly glbPending = new Map<string, Promise<GlbResult>>()
  /** BOM projections keyed by `sourcePath:revision`. */
  private readonly bomCache = new Map<string, BomResult>()
  /** Prepared fabrication packages keyed by board, revision and schematic. */
  private readonly packageCache = new Map<string, FabricationResult & {
    readonly archiveData: Uint8Array
    readonly assemblyFiles?: { readonly positions: string; readonly bom: string }
  }>()

  constructor(private readonly config: HardwareArtifactsOptions = {}) {
    this.options = {
      probeVersion: config.probeVersion ?? defaultVersionProbe,
      spawnProcess: config.spawnProcess ?? ((command, args, settings) => spawn(command, [...args], settings)),
      runCommand: config.runCommand ?? defaultRunCommand,
      openExternal: config.openExternal ?? defaultOpenExternal,
    }
    this.cacheRoot = canonical(config.cacheRoot ?? join(tmpdir(), 'huaqiu-hardware-artifacts'))
    this.glbTimeoutMs = config.glbTimeoutMs ?? 120_000
    this.maxSourceBytes = config.maxSourceBytes ?? 32 * 1024 * 1024
    this.platform = config.platform ?? process.platform
    this.architecture = config.architecture ?? process.arch
    const kicadExporter = new KicadDfmExporter({
      cli: () => {
        const kicad = this.installations().kicad
        return kicad.configured ? kicad.cli : undefined
      },
      unavailableMessage: () => this.installations().kicad.error,
      runCommand: this.options.runCommand,
    })
    const hqpcbLiteBase = {
      origin: () => this.config.hqpcbLiteOrigin?.(),
      ...(config.fetchImpl === undefined ? {} : { fetchImpl: config.fetchImpl }),
    }
    this.dfmExporters = [
      kicadExporter,
      new HqpcbLiteDfmExporter({ kind: 'altium', ...hqpcbLiteBase }),
      new HqpcbLiteDfmExporter({ kind: 'allegro', ...hqpcbLiteBase }),
      new GerberDfmExporter(),
    ]
    this.dfmRunner = new DfmAnalysisRunner({
      platform: this.platform,
      architecture: this.architecture,
      cacheRoot: this.cacheRoot,
      exporters: this.dfmExporters,
      runCommand: this.options.runCommand,
      resolveTool: async () => this.nativeTool('hqdfm', 'headless DFM analysis is unavailable'),
      authToken: async () => (this.config.authToken === undefined ? null : this.config.authToken()),
      hasKicadCli: () => {
        const kicad = this.installations().kicad
        return kicad.configured && kicad.cli !== undefined
      },
      ...(config.hqpcbLiteOrigin === undefined ? {} : { hqpcbLiteOrigin: config.hqpcbLiteOrigin }),
      ...(config.fetchImpl === undefined ? {} : { fetchImpl: config.fetchImpl }),
      ...(config.dfmTimeoutMs === undefined ? {} : { timeoutMs: config.dfmTimeoutMs }),
      log: message => (this.config.log ?? ((text: string) => { console.info(text) }))(message),
      publishGerber: (directory, inputPath) => this.publishHeadlessGerber(directory, inputPath),
    })
  }

  /**
   * Promote a successful headless run's private Gerber directory into a managed
   * dataset so the embedded DFM tab can adopt it instead of exporting the board
   * a second time. Moves (never copies) inside the same `cacheRoot`, so the
   * runner's `finally` still removes the rest of its per-run directory.
   */
  private publishHeadlessGerber(directory: string, inputPath: string): { readonly datasetId: string; readonly directory: string } | undefined {
    if (!existsSync(directory)) return undefined
    const base = join(this.cacheRoot, 'dfm')
    const datasetId = `dfm-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`
    const ownedDirectory = join(base, datasetId)
    try {
      mkdirSync(base, { recursive: true })
      renameSync(directory, ownedDirectory)
      const files = readdirSync(ownedDirectory)
        .filter(name => statSync(join(ownedDirectory, name)).isFile())
      if (files.length === 0) {
        rmSync(ownedDirectory, { recursive: true, force: true })
        return undefined
      }
      this.dfmDatasets.add(datasetId)
      return { datasetId, directory: ownedDirectory }
    } catch {
      try { rmSync(ownedDirectory, { recursive: true, force: true }) } catch { /* already gone */ }
      return undefined
    }
  }

  /** Configured roots, read live so a settings write is visible immediately. */
  private roots(): { kicadRoot?: string; solidcraftRoot?: string } {
    const live = this.config.settings?.()
    const kicadRoot = live?.kicadRoot ?? this.config.kicadRoot
    const solidcraftRoot = live?.solidcraftRoot ?? this.config.solidcraftRoot
    return {
      ...(kicadRoot === undefined ? {} : { kicadRoot }),
      ...(solidcraftRoot === undefined ? {} : { solidcraftRoot }),
    }
  }

  /**
   * Resolve configured installations from validated absolute paths only.
   *
   * Resolution is delegated to the toolchain capability's one resolver
   * (`./toolchain/resolve.ts`) so the settings panel, background discovery and
   * the export path cannot disagree about what "configured" means.
   */
  installations(): Installations {
    const roots = this.roots()
    const kicadResolution = resolveToolchain('kicad', roots.kicadRoot, {
      exists: path => isFile(path),
      probeVersion: executable => this.options.probeVersion(executable, 'kicad'),
    })
    const kicad: InstallationInfo = {
      configured: kicadResolution.configured,
      guiAvailable: kicadResolution.guiAvailable,
      cliAvailable: kicadResolution.cliAvailable,
      // A property of KiCad, not of this installation: reported even when
      // nothing is configured, so the document action and the agent prompt can
      // state what a hand-off would accept before anything is set up (§2).
      inputFormats: KICAD_INPUT_FORMATS,
      ...(roots.kicadRoot === undefined ? {} : { root: canonical(roots.kicadRoot) }),
      ...(kicadResolution.cli === undefined ? {} : { cli: kicadResolution.cli }),
      ...(kicadResolution.version === undefined ? {} : { version: kicadResolution.version }),
      // The editors are reported whether or not the installation validated:
      // a GUI-only KiCad (no `kicad-cli`) has no CLI verdict but can still open
      // a document, and the action decides on the editor, not on the verdict.
      ...(kicadResolution.projectManager === undefined ? {} : { projectManager: kicadResolution.projectManager }),
      ...(kicadResolution.pcbEditor === undefined ? {} : { pcbEditor: kicadResolution.pcbEditor }),
      ...(kicadResolution.schematicEditor === undefined ? {} : { schematicEditor: kicadResolution.schematicEditor }),
      ...(kicadResolution.error === undefined ? {} : { error: kicadResolution.error }),
    }

    const solidResolution = resolveToolchain('solidcraft', roots.solidcraftRoot, {
      exists: path => isFile(path),
      probeVersion: executable => this.options.probeVersion(executable, 'solidcraft'),
    })
    // The GUI executable keeps its historical field name (`executable`) so the
    // launch path and the agent prompt are unchanged; the CLI is additive.
    // Both halves are reported even when the installation is not configured:
    // "the root exists but the archive lost one executable" is a real state the
    // settings surface has to be able to show.
    const solidcraft: InstallationInfo = {
      configured: solidResolution.configured,
      guiAvailable: solidResolution.guiAvailable,
      cliAvailable: solidResolution.cliAvailable,
      // A property of the application, not of this installation: it is reported
      // even when nothing is configured, because the document action and the
      // agent prompt must be able to state what a hand-off would accept.
      inputFormats: SOLIDCRAFT_INPUT_FORMATS,
      ...(roots.solidcraftRoot === undefined ? {} : { root: canonical(roots.solidcraftRoot) }),
      ...(solidResolution.app === undefined ? {} : { executable: solidResolution.app }),
      ...(solidResolution.cli === undefined ? {} : { cli: solidResolution.cli }),
      ...(solidResolution.version === undefined ? {} : { version: solidResolution.version }),
      ...(solidResolution.error === undefined ? {} : { error: solidResolution.error }),
    }
    return { kicad, solidcraft }
  }

  /** Paths passed to agent child processes. Never assign these globally. */
  childEnvironment(): Record<string, string> {
    const installed = this.installations()
    const env: Record<string, string> = {}
    if (installed.kicad.cli !== undefined) env.HUAQIU_KICAD_CLI = installed.kicad.cli
    if (installed.kicad.pcbEditor !== undefined) env.HUAQIU_KICAD_PCBNEW = installed.kicad.pcbEditor
    if (installed.kicad.schematicEditor !== undefined) env.HUAQIU_KICAD_EESCHEMA = installed.kicad.schematicEditor
    if (installed.solidcraft.executable !== undefined) env.HUAQIU_SOLIDCRAFT = installed.solidcraft.executable
    return env
  }

  /**
   * Compact agent context: validated facts only, no project inventory dump.
   *
   * Deliberately no executable paths: this text is sent to a model provider, and
   * §8.2 of the 3D/SolidCraft task forbids leaking local installation paths for
   * no benefit — the agent never launches anything itself, it asks the Host. What
   * it does need is what it may claim: whether each half of SolidCraft exists,
   * which formats each application verifiably opens, and where the user changes
   * the setting.
   * @param current - discovery scope to describe, when one applies.
   * @param host - deployment the launcher booted, when a host context is mounted.
   * @returns the `<hardware_environment>` block for the system prompt.
   */
  environmentText(current?: DiscoveryResult, host?: ServerHostContext): string {
    const installed = this.installations()
    // The prompt has no session of its own; speaking for the only scope that
    // ever discovered is honest, and with several open workspaces it says
    // nothing rather than naming another session's project.
    const scope = current ?? this.soleDiscovery()
    const lines = ['<hardware_environment>']
    // An installation on a server deployment is not on the user's machine: the
    // agent must ask the Host to launch it, and must not claim local files.
    if (host !== undefined) {
      lines.push('host:')
      lines.push(`  deployment: ${host.deployment}`)
      lines.push(`  local_filesystem: ${String(host.capabilities.localFilesystem)}`)
      lines.push(`  local_process_execution: ${String(host.capabilities.localProcessExecution)}`)
    }
    lines.push('KiCad:')
    lines.push(`  configured: ${String(installed.kicad.configured)}`)
    if (installed.kicad.version !== undefined) lines.push(`  version: ${installed.kicad.version}`)
    lines.push(`  gui_launch: ${String(installed.kicad.guiAvailable)}`)
    lines.push(`  input_formats: ${KICAD_INPUT_FORMATS.join(', ')}`)
    // §8.2: this text reaches a model provider, so a validation error is
    // reported with its paths replaced rather than with the user's directories.
    if (installed.kicad.error !== undefined) lines.push(`  error: ${redactPaths(installed.kicad.error, installed)}`)
    lines.push('SolidCraft:')
    lines.push(`  installed: ${String(installed.solidcraft.configured)}`)
    if (installed.solidcraft.version !== undefined) lines.push(`  version: ${installed.solidcraft.version}`)
    // The two halves answer different questions and must not be collapsed into
    // one "available": the agent may tell the user a hand-off is possible while
    // no command can run, and the reverse.
    lines.push(`  gui_launch: ${String(installed.solidcraft.guiAvailable)}`)
    lines.push(`  cli_available: ${String(installed.solidcraft.cliAvailable)}`)
    lines.push(`  input_formats: ${SOLIDCRAFT_INPUT_FORMATS.join(', ')}`)
    if (installed.solidcraft.error !== undefined) lines.push(`  error: ${redactPaths(installed.solidcraft.error, installed)}`)
    lines.push('  note: input_formats is what SolidCraft opens natively; do not claim it can open other formats, and do not infer them from the document preview.')
    const dfm = this.dfmCapability()
    lines.push('dfm:')
    lines.push(`  available: ${String(dfm.available)}`)
    lines.push(`  supported_formats: ${dfm.supportedFormats.join(', ')}`)
    if (dfm.available) lines.push('  tool: hardware_dfm_check')
    // §12.2: an agent must be able to tell the user *what to do* about a missing
    // toolchain without guessing at product navigation.
    const missing = [!installed.kicad.configured ? 'KiCad' : undefined, !installed.solidcraft.configured ? 'SolidCraft' : undefined]
      .filter((entry): entry is string => entry !== undefined)
    if (missing.length > 0) {
      lines.push('setup:')
      lines.push(`  missing: ${missing.join(', ')}`)
      lines.push('  remediation: Settings → Hardware Engineering (browse an existing installation, download the HuaQiu build, or skip)')
    }
    if (scope?.selected !== undefined) {
      lines.push('Current project:')
      lines.push(`  root: ${scope.cwd}`)
      lines.push(`  project: ${scope.selected.path}`)
      if (scope.selected.schematic !== undefined) lines.push(`  schematic: ${scope.selected.schematic.path}`)
      const board = scope.selected.boards[0]
      if (board !== undefined) lines.push(`  selected_pcb: ${board.path}`)
    }
    lines.push('</hardware_environment>')
    return lines.join('\n')
  }

  /**
   * Deterministic discovery. An explicit project or manifest wins; otherwise
   * exactly one `.kicad_pro` may be selected automatically. Ambiguity is
   * returned as a selection requirement, never resolved by taking the first.
   *
   * @param cwdInput - workspace directory to walk.
   * @param explicitProject - project chosen by the user, absolute or cwd-relative.
   * @param sessionId - DSH session the discovery belongs to. Recording it per
   *   session is what keeps one open viewer from revoking another's roots.
   */
  discover(cwdInput: string, explicitProject?: string, sessionId?: string): DiscoveryResult {
    const cwd = canonical(cwdInput)
    const manifestPath = join(cwd, '.hardware-engineering.json')
    let manifest: ProjectManifest | undefined
    if (existsSync(manifestPath)) {
      try {
        manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ProjectManifest
      } catch (error) {
        return this.remember({
          cwd,
          manifestPath,
          projects: [],
          issue: { code: 'bad-manifest', message: `invalid .hardware-engineering.json: ${String(error)}` },
        }, sessionId)
      }
    }

    const projectPaths = new Set<string>()
    if (explicitProject !== undefined && explicitProject.trim() !== '') {
      const requested = isAbsolute(explicitProject) ? canonical(explicitProject) : resolve(cwd, explicitProject)
      if (!existsSync(requested)) {
        return this.remember({
          cwd,
          ...(manifest === undefined ? {} : { manifestPath }),
          projects: [],
          issue: { code: 'missing-project', message: `${requested} does not exist` },
        }, sessionId)
      }
      projectPaths.add(requested)
    } else if (manifest?.project !== undefined && manifest.project.trim() !== '') {
      projectPaths.add(isAbsolute(manifest.project) ? canonical(manifest.project) : resolve(cwd, manifest.project))
    } else {
      for (const path of walkFiles(cwd, name => name.toLowerCase().endsWith('.kicad_pro'), true)) projectPaths.add(path)
    }

    const projects: HardwareProject[] = [...projectPaths].sort().map(path => this.projectFrom(path, cwd, manifest))
    if (projects.length === 0) {
      return this.remember({
        cwd,
        ...(manifest === undefined ? {} : { manifestPath }),
        projects,
        issue: { code: 'no-project', message: `no .kicad_pro found under ${cwd}` },
      }, sessionId)
    }
    if (projects.length > 1) {
      return this.remember({
        cwd,
        ...(manifest === undefined ? {} : { manifestPath }),
        projects,
        issue: { code: 'selection-required', message: `${projects.length} projects found; select one explicitly` },
      }, sessionId)
    }
    const selected = projects[0] as HardwareProject
    return this.remember({
      cwd,
      ...(manifest === undefined ? {} : { manifestPath }),
      projects,
      selected,
      ...(selected.selectionRequired
        ? { issue: { code: 'selection-required', message: 'select an artifact explicitly' } }
        : {}),
    }, sessionId)
  }

  /** Last discovery for one scope, never another session's. */
  discovery(sessionId?: string): DiscoveryResult | undefined {
    return this.discoveries.get(scopeKey(sessionId))
  }

  /** The only discovery the host can speak for without being told a session. */
  private soleDiscovery(): DiscoveryResult | undefined {
    if (this.discoveries.size !== 1) return undefined
    return [...this.discoveries.values()][0]
  }

  private remember(result: DiscoveryResult, sessionId?: string): DiscoveryResult {
    this.discoveries.set(scopeKey(sessionId), result)
    return result
  }

  private projectFrom(projectPath: string, cwd: string, manifest?: ProjectManifest): HardwareProject {
    const dir = dirname(projectPath)
    const name = basename(projectPath, extname(projectPath))
    const resolvePath = (value: string): string =>
      isAbsolute(value) ? canonical(value) : resolve(dir, value)

    // The root schematic is authoritative: an explicit manifest entry, then the
    // project-named file, then a single unambiguous candidate. Unrelated
    // sibling `.kicad_sch` files are never promoted to sheets.
    const explicitSchematic = manifest?.schematic === undefined ? undefined : resolvePath(manifest.schematic)
    let schematicPath = explicitSchematic !== undefined && existsSync(explicitSchematic) ? explicitSchematic : undefined
    if (schematicPath === undefined) {
      const named = join(dir, `${name}.kicad_sch`)
      if (existsSync(named)) schematicPath = named
      else {
        const candidates = readdirSync(dir, { withFileTypes: true })
          .filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith('.kicad_sch'))
          .map(entry => join(dir, entry.name))
          .sort()
        if (candidates.length === 1) schematicPath = candidates[0]
      }
    }

    // Hierarchy comes from sheet references only, resolved recursively with a
    // cycle guard: parsing the root must never advertise unrelated files.
    const sheets: HardwareArtifact[] = []
    if (schematicPath !== undefined) {
      const visited = new Set<string>([canonical(schematicPath)])
      const queue = childSheetFiles(canonical(schematicPath))
      while (queue.length > 0) {
        const next = queue.shift() as string
        const canonicalNext = canonical(next)
        if (visited.has(canonicalNext)) continue
        visited.add(canonicalNext)
        if (!existsSync(canonicalNext) || extname(canonicalNext).toLowerCase() !== '.kicad_sch') continue
        sheets.push(artifact('schematic', canonicalNext, projectPath, canonical(schematicPath)))
        queue.push(...childSheetFiles(canonicalNext))
      }
    }

    // Board ranking: manifest ownership first, then the project-named board, then
    // the only candidate. Multiple unowned boards stay ambiguous on purpose.
    const manifestBoards = manifest?.boards === undefined
      ? []
      : manifest.boards
        .filter(entry => existsSync(resolvePath(entry.path)))
        .map(entry => artifact('pcb', resolvePath(entry.path), projectPath))
    const scannedBoards = walkFiles(dir, file => file.toLowerCase().endsWith('.kicad_pcb'))
      .map(path => artifact('pcb', path, projectPath))
    const boards = manifestBoards.length > 0
      ? manifestBoards
      : [...scannedBoards].sort((left, right) => boardRank(left, right, name))
    const owned = boards.find(board => basename(board.path, '.kicad_pcb') === name) ?? boards[0]
    const ownershipAmbiguous = manifestBoards.length === 0 && boards.length > 1
      && basename(owned?.path ?? '', '.kicad_pcb') !== name

    const mechanical = manifest?.mechanical !== undefined
      ? manifest.mechanical.map(model => artifact('mechanical-3d', resolvePath(model.path), projectPath))
      : walkFiles(dir, file => MECHANICAL_EXTENSIONS.has(extname(file).toLowerCase()))
        .map(path => artifact('mechanical-3d', path, projectPath))

    const sourceSchematic = schematicPath === undefined ? undefined : artifact('schematic', schematicPath, projectPath)
    const sourceBoard = ownershipAmbiguous ? undefined : owned
    const readiness = boards.length === 0 ? { ready: false, reason: 'no-board' } : { ready: true }
    const order = { pcb: readiness, pcba: readiness }
    return {
      path: projectPath,
      name,
      ...(sourceSchematic === undefined ? {} : { rootSheet: sourceSchematic, schematic: sourceSchematic }),
      ...(sourceSchematic === undefined ? {} : {
        bom: { ...artifact('bom', sourceSchematic.path, projectPath, sourceSchematic.path), title: `BOM — ${sourceSchematic.title}` },
      }),
      ...(sourceBoard === undefined ? {} : {
        pcb3d: { ...artifact('pcb-3d', sourceBoard.path, projectPath, sourceBoard.path), title: `3D — ${sourceBoard.title}` },
        defaultBoard: sourceBoard.path,
      }),
      sheets,
      boards,
      mechanical,
      selectionRequired: boards.length > 1 && ownershipAmbiguous,
      order,
    }
  }

  /**
   * Validate and launch a native application without a shell.
   *
   * Two applications, one policy: the configured portable executable is used —
   * never a PATH lookup, never a shell string — the document path travels as one
   * argv entry, and the call resolves only after the child actually spawned.
   * A spawn that fails (missing file, permission, bad image) rejects with
   * `launch-failed` instead of reporting a launch that never happened, which is
   * what §7.4 of the 3D/SolidCraft task asks for and what `spawn` alone cannot
   * give: its `error` event arrives after the call returns.
   * @param request - application, absolute artifact path, and the originating kind.
   * @returns the command, argv and working directory that were handed to the OS.
   */
  async open(request: OpenArtifactRequest): Promise<OpenArtifactResult> {
    const path = canonical(request.artifactPath)
    if (!existsSync(path)) {
      throw errorWithCode(`artifact does not exist: ${path}`, 'missing-artifact', 404)
    }
    const installed = this.installations()
    const ext = extname(path).toLowerCase()
    let command: string | undefined
    if (request.application === 'solidcraft') {
      // The extension list is SolidCraft's own verified input support, not the
      // previewer's: §7.1 forbids inheriting the renderer's capability.
      if (!isSolidcraftInput(path)) {
        throw errorWithCode(`SolidCraft does not open ${ext} natively`, 'unsupported-artifact', 415)
      }
      if (!installed.solidcraft.configured) {
        throw errorWithCode(
          installed.solidcraft.error ?? 'the configured SolidCraft installation is not usable',
          'not-configured',
          412,
        )
      }
      command = installed.solidcraft.executable
      if (command === undefined || !installed.solidcraft.guiAvailable) {
        throw errorWithCode(
          'the configured SolidCraft installation has no GUI executable to launch',
          'missing-executable',
          412,
        )
      }
    } else {
      // The routing table's KiCad half: a suffix with no editor resolution is
      // not a document KiCad can be handed, so it never reaches a spawn (§2).
      if (!isKicadInput(path)) {
        throw errorWithCode(`unsupported KiCad artifact: ${ext}`, 'unsupported-artifact', 415)
      }
      if (!isFile(path)) {
        throw errorWithCode(`artifact disappeared before launch: ${path}`, 'missing-artifact', 404)
      }
      // The project-aware helper is tried first on Windows x64 when the packaged
      // build carries it. It is optional at every level: ineligible projects,
      // missing helper/native-tools, or a helper that cannot be started all keep
      // the existing direct editor launch below.
      const opened = await this.openWithKicadHelper(request, path, installed)
      if (opened !== undefined) return opened
      if (ext === '.kicad_sch') command = installed.kicad.schematicEditor
      else if (ext === '.kicad_pcb') command = installed.kicad.pcbEditor
      else command = installed.kicad.projectManager
      if (command === undefined) {
        throw errorWithCode('the configured KiCad installation has no editor for this artifact', 'missing-executable', 412)
      }
    }
    // `detached` + ignored stdio + `unref` is the launcher contract the Host's
    // own open-in-app path uses: the editor owns its lifetime, and a document tab
    // closing must never terminate it.
    //
    // The existence check at the top of this method is not the one that matters
    // here: resolving the installations above probes versions by running the
    // executables, which takes long enough for the file to be replaced or
    // removed underneath us. This second check is the one the launch depends on.
    if (!isFile(path)) {
      throw errorWithCode(`artifact disappeared before launch: ${path}`, 'missing-artifact', 404)
    }
    const settings = {
      cwd: dirname(path), detached: true as const, stdio: 'ignore' as const, windowsHide: true as const, shell: false as const,
    }
    const pid = await this.launch(command, [path], settings)
    return { launched: true, command, args: [path], cwd: settings.cwd, ...(pid === undefined ? {} : { pid }) }
  }

  /**
   * Open a KiCad project through the optional packaged `kicad-open-poc` helper.
   *
   * The helper runs to completion (it leaves KiCad open) so its exit code can
   * distinguish success from a failed editor activation. It has its own wait
   * budget; the Host deliberately sets no shorter timeout. A helper that cannot
   * start returns `undefined` so the caller keeps the direct launch; a helper
   * that starts and exits non-zero is a reported failure, never silently retried.
   * @param request - original open request, including any project context.
   * @param artifactPath - canonical existing artifact path.
   * @param installed - current installation resolution.
   * @returns the helper launch result, or `undefined` for direct launch.
   */
  private async openWithKicadHelper(
    request: OpenArtifactRequest,
    artifactPath: string,
    installed: Installations,
  ): Promise<OpenArtifactResult | undefined> {
    if (this.platform !== 'win32' || this.architecture !== 'x64') return undefined
    const target = resolveKicadOpenPocTarget({ ...request, artifactPath })
    if (target === undefined) return undefined
    const kicadExecutable = installed.kicad.projectManager
    if (kicadExecutable === undefined || !isFile(kicadExecutable)) return undefined
    const helper = await this.nativeTool('kicadOpenPoc', 'KiCad open falls back to the direct editor launch')
    if (helper === undefined || !isFile(helper.executablePath)) return undefined
    const args = kicadOpenPocArgs(target.editor, kicadExecutable, target.projectPath)
    const cwd = dirname(target.projectPath)
    let result: { exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }
    try {
      result = await this.options.runCommand(helper.executablePath, args, { cwd, timeoutMs: 0 })
    } catch {
      // The executable could not be started (for example it disappeared after
      // resolution): preserve the existing direct launch rather than failing.
      return undefined
    }
    if (result.timedOut) {
      throw errorWithCode(
        `kicad-open-poc timed out opening ${target.editor}: ${target.projectPath}`,
        'launch-failed',
        500,
      )
    }
    if (result.exitCode !== 0) {
      const output = [result.stderr, result.stdout]
        .map(part => part.trim())
        .filter(part => part !== '')
        .join('\n')
      const detail = output === '' ? 'no diagnostic output' : output.length > 2000 ? `${output.slice(0, 2000)}...` : output
      throw errorWithCode(
        `kicad-open-poc failed for ${target.editor} (exit ${String(result.exitCode)}): ${detail}`,
        'launch-failed',
        500,
      )
    }
    return { launched: true, command: helper.executablePath, args, cwd }
  }

  /**
   * Spawn one detached GUI process and report only a launch that happened.
   *
   * `spawn` reports its failures through an `error` event, so returning its
   * handle would claim success for a path that does not exist. Waiting for
   * `spawn` (Node emits it after the OS accepted the exec) is the smallest
   * contract that keeps that claim honest; the child is then unrefed so the
   * Host does not own the editor's lifetime and a running instance is never
   * killed when a document tab closes (§7.4).
   * @param command - absolute executable path from the validated configuration.
   * @param args - argv; the document path is one entry, never interpolated.
   * @param settings - working directory and process options.
   * @returns the child's pid, when the platform reports one.
   */
  private launch(
    command: string,
    args: readonly string[],
    settings: { cwd: string; detached: true; stdio: 'ignore'; windowsHide: true; shell: false },
  ): Promise<number | undefined> {
    return new Promise((resolvePromise, reject) => {
      let child: SpawnedProcess
      try {
        child = this.options.spawnProcess(command, args, settings)
      } catch (error) {
        reject(errorWithCode(`could not start ${command}: ${messageOf(error)}`, 'launch-failed', 500))
        return
      }
      // An injected spawner in a test (or a host wrapper) may hand back a plain
      // handle without event support; that is a launch we cannot observe, and
      // refusing it would break every such embedding.
      const { once, removeListener } = child
      if (once === undefined || removeListener === undefined) {
        resolvePromise(child.pid)
        return
      }
      let settled = false
      const finish = (settle: () => void): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        removeListener.call(child, 'error', onError)
        settle()
      }
      const onError = (error: Error): void => {
        finish(() => { reject(errorWithCode(`could not start ${command}: ${messageOf(error)}`, 'launch-failed', 500)) })
      }
      // A guard, not a wait: `spawn` and `error` both arrive promptly, but a
      // stub that emits neither must not hold the request open.
      const timer = setTimeout(() => {
        finish(() => { resolvePromise(child.pid) })
      }, 5_000)
      timer.unref?.()
      once.call(child, 'error', onError)
      once.call(child, 'spawn', () => {
        finish(() => {
          child.unref?.()
          resolvePromise(child.pid)
        })
      })
    })
  }

  /**
   * Resolve one artifact path: canonical, real, of an expected type.
   *
   * There is deliberately **no workspace fence**. This service only runs on the
   * machine whose files it reads, under the same authority as the user's own
   * editor, so a root check never protected anything the user could not already
   * open — it only produced `403 artifact is outside the authorized workspace`
   * whenever a panel and an agent call disagreed about a root, which is a
   * configuration puzzle disguised as a security boundary.
   *
   * What remains is what makes the answer trustworthy rather than merely
   * permitted: the path must be absolute, exist, be a regular file, be of a type
   * this service renders, and be resolved through symlinks before anything
   * reads it.
   * @param artifactPath - absolute path supplied by a client or an agent tool.
   */
  private authorize(artifactPath: string): { path: string; kind: 'schematic' | 'pcb' } {
    if (!isAbsolute(artifactPath)) {
      throw errorWithCode('artifact identity must be an absolute path', 'invalid-identity', 400)
    }
    const requested = canonical(artifactPath)
    const kind = SOURCE_EXTENSIONS[extname(requested).toLowerCase()]
    if (kind === undefined) {
      throw errorWithCode(`unsupported artifact type: ${extname(requested)}`, 'unsupported-artifact', 415)
    }
    if (!existsSync(requested)) {
      throw errorWithCode(`artifact does not exist: ${requested}`, 'missing-artifact', 404)
    }
    const real = realOrUndefined(requested)
    if (real === undefined) {
      throw errorWithCode(`artifact cannot be resolved: ${requested}`, 'invalid-identity', 400)
    }
    const info = statSync(real)
    if (!info.isFile()) {
      throw errorWithCode(`artifact is not a regular file: ${requested}`, 'invalid-identity', 400)
    }
    const resolvedKind = SOURCE_EXTENSIONS[extname(real).toLowerCase()]
    if (resolvedKind === undefined) {
      throw errorWithCode('artifact type changed during resolution', 'unsupported-artifact', 415)
    }
    return { path: real, kind: resolvedKind as 'schematic' | 'pcb' }
  }

  /** Saved source text plus a content-addressed revision. */
  async readSource(request: SourceRequest): Promise<SourceResult> {
    const { path, kind } = this.authorize(request.artifactPath)
    const info = statSync(path)
    if (info.size > this.maxSourceBytes) {
      throw errorWithCode(`artifact is larger than ${this.maxSourceBytes} bytes`, 'too-large', 413)
    }
    const body = await readFile(path)
    const revision = createHash('sha256').update(body).digest('hex')
    if (request.expectedRevision !== undefined && request.expectedRevision !== ''
      && request.expectedRevision !== revision) {
      throw errorWithCode(
        `source changed since it was selected (expected ${request.expectedRevision}, found ${revision})`,
        'stale-revision',
        409,
      )
    }
    return {
      path,
      kind,
      revision,
      bytes: body.byteLength,
      mtimeMs: info.mtimeMs,
      text: body.toString('utf8'),
    }
  }

  private sourceRevision(path: string): string {
    const info = statSync(path)
    if (info.size > this.maxSourceBytes) {
      throw errorWithCode(`artifact is larger than ${this.maxSourceBytes} bytes`, 'too-large', 413)
    }
    return createHash('sha256').update(readFileSync(path)).digest('hex')
  }

  /** Cache directory for one board's derived outputs. */
  private glbDirectory(boardPath: string): string {
    const digest = createHash('sha256').update(boardPath).digest('hex').slice(0, 16)
    return join(this.cacheRoot, 'glb', digest)
  }

  /**
   * Generate (or reuse) the GLB for one board.
   *
   * The model is the board as it will be fabricated, not just its substrate: the
   * export asks `kicad-cli` for tracks/vias, pads and zone fills (see
   * {@link glbGeometryFlags}), which is what turns "a slab with connectors" into
   * "the PCB". The flags are chosen from the probed CLI version, and the geometry
   * they produce is part of the cache identity, so a file written before this
   * copper wiring existed — or by a CLI of another generation — is never served
   * as if it had copper.
   *
   * - cache key includes the source content hash, so same-size/same-mtime edits invalidate
   * - one in-flight export is shared by concurrent callers for the same revision
   * - output is written to a temp file and renamed only after it validates
   * - a timeout or abort leaves no partial file behind
   * - the packaged `gltfpack` may shrink the result; when it is missing or fails,
   *   the KiCad output is used unchanged (see {@link optimizeGlb})
   */
  async exportGlb(request: GlbRequest): Promise<GlbResult> {
    const { path } = this.authorize(request.artifactPath)
    if (extname(path).toLowerCase() !== '.kicad_pcb') {
      throw errorWithCode('GLB export requires a .kicad_pcb artifact', 'unsupported-artifact', 415)
    }
    const installed = this.installations()
    if (!installed.kicad.configured || installed.kicad.cli === undefined) {
      throw errorWithCode(
        installed.kicad.error ?? 'the configured KiCad installation has no kicad-cli',
        'not-configured',
        412,
      )
    }
    const cli = installed.kicad.cli
    const flags = glbGeometryFlags(installed.kicad.version)
    const geometry = glbGeometry(flags)
    const revision = this.sourceRevision(path)
    const key = `${path}:${revision}`
    const cached = this.glbCache.get(key)
    if (cached !== undefined && cached.geometry === geometry && existsSync(cached.file)) {
      const info = statSync(cached.file)
      return { ...cached, bytes: info.size, cached: true }
    }
    // A concurrent caller joins this run only when it wants the same geometry.
    const pendingKey = `${key}:${geometry}`
    const pending = this.glbPending.get(pendingKey)
    if (pending !== undefined) return pending

    const directory = this.glbDirectory(path)
    const target = join(directory, `board-${revision.slice(0, 16)}-${geometry}.glb`)
    const running = (async (): Promise<GlbResult> => {
      mkdirSync(directory, { recursive: true })
      const tempDirectory = join(directory, `tmp-${process.pid}-${String(Date.now())}`)
      mkdirSync(tempDirectory, { recursive: true })
      const tempFile = join(tempDirectory, 'board.glb')
      try {
        const result = await this.options.runCommand(
          cli,
          ['pcb', 'export', 'glb', ...flags, '--output', tempFile, path],
          { cwd: dirname(path), timeoutMs: this.glbTimeoutMs, ...(request.signal === undefined ? {} : { signal: request.signal }) },
        )
        if (result.timedOut) {
          throw errorWithCode(`kicad-cli pcb export glb timed out after ${this.glbTimeoutMs} ms`, 'export-timeout', 504)
        }
        if (result.exitCode !== 0) {
          const detail = (result.stderr.trim() || result.stdout.trim() || `exit ${String(result.exitCode)}`).slice(0, 800)
          throw errorWithCode(`kicad-cli pcb export glb failed: ${detail}`, 'export-failed', 502)
        }
        if (!existsSync(tempFile)) {
          throw errorWithCode('kicad-cli pcb export glb produced no output', 'export-failed', 502)
        }
        const bytes = statSync(tempFile).size
        if (bytes === 0 || readFileSync(tempFile).subarray(0, 4).toString('ascii') !== 'glTF') {
          throw errorWithCode('kicad-cli wrote an invalid GLB', 'export-failed', 502)
        }
        const optimized = await this.optimizeGlb(tempFile, request.signal)
        const produced = optimized ?? tempFile
        const producedBytes = statSync(produced).size
        renameSync(produced, target)
        const generated = {
          path,
          revision,
          geometry,
          bytes: producedBytes,
          generatedAt: new Date().toISOString(),
          cached: false,
          file: target,
        } satisfies GlbResult
        this.glbCache.set(key, generated)
        return generated
      } finally {
        rmSync(tempDirectory, { recursive: true, force: true })
      }
    })()

    this.glbPending.set(pendingKey, running)
    try {
      return await running
    } finally {
      this.glbPending.delete(pendingKey)
    }
  }

  /**
   * Resolve one packaged native tool without ever failing the caller.
   *
   * Discovery belongs to the Desktop Host; this method only asks it. A missing
   * service (DSH Server, DSH Web, a test host) is not worth a warning — it is the
   * normal case — while a service that answers with an error or a malformed
   * descriptor is reported, because then the packaged build is at fault.
   * @param name - logical tool name.
   * @returns the descriptor, or `undefined` when the tool cannot be used.
   */
  private nativeTool(
    name: NativeToolName,
    consequence = 'the preview keeps the KiCad GLB',
  ): Promise<{ executablePath: string; workingDirectory?: string; version?: string } | undefined> {
    let registry: NativeToolRegistry | undefined
    try {
      registry = this.config.nativeTools?.()
    } catch (error) {
      this.warn(`hardware-artifacts: native-tool discovery is unavailable (${messageOf(error)}); ${name} is skipped`)
      return Promise.resolve(undefined)
    }
    if (registry === undefined) return Promise.resolve(undefined)
    return registry.resolve(name).then(
      descriptor => (typeof descriptor?.executablePath === 'string' && descriptor.executablePath !== ''
        ? {
            executablePath: descriptor.executablePath,
            ...(typeof descriptor.workingDirectory === 'string' && descriptor.workingDirectory !== ''
              ? { workingDirectory: descriptor.workingDirectory }
              : {}),
            ...(typeof descriptor.version === 'string' && descriptor.version !== ''
              ? { version: descriptor.version }
              : {}),
          }
        : undefined),
      (error: unknown) => {
        this.warn(`hardware-artifacts: could not resolve ${name} (${messageOf(error)}); ${consequence}`)
        return undefined
      },
    )
  }

  /** Report one optional step that was skipped. */
  private warn(message: string): void {
    const sink = this.config.warn ?? ((text: string) => { console.warn(text) })
    sink(message)
  }

  /**
   * Shrink a GLB with the packaged `gltfpack`, when this build carries it.
   *
   * The optimizer is optional at every level: no Desktop capability, no
   * `gltfpack.exe`, a launch failure, a non-zero exit or an unusable output all
   * mean "keep the KiCad file", never "fail the preview". The result is validated
   * here rather than trusted, so a truncated or empty rewrite can never replace a
   * GLB that already passed the same check.
   *
   * `-kn` keeps node names, because the viewer picks components by name, and
   * `-noq` keeps unquantized floats: quantization would add
   * `KHR_mesh_quantization`, and the preview must keep loading the file with the
   * same loader that reads the KiCad GLB. The file is not compressed either, for
   * the same reason (`-c` needs a meshopt decoder the preview does not link).
   * @param source - validated KiCad GLB inside the export's temp directory.
   * @param signal - caller's abort signal for the export.
   * @returns the optimized file's path, or `undefined` to keep the original.
   */
  private async optimizeGlb(source: string, signal?: AbortSignal): Promise<string | undefined> {
    const tool = await this.nativeTool('gltfpack')
    if (tool === undefined) return undefined
    const output = join(dirname(source), 'optimized.glb')
    try {
      const result = await this.options.runCommand(
        tool.executablePath,
        ['-i', source, '-o', output, '-kn', '-noq'],
        { cwd: dirname(source), timeoutMs: this.glbTimeoutMs, ...(signal === undefined ? {} : { signal }) },
      )
      if (result.timedOut) {
        this.warn(`hardware-artifacts: gltfpack timed out after ${String(this.glbTimeoutMs)} ms; the preview keeps the KiCad GLB`)
        return undefined
      }
      if (result.exitCode !== 0) {
        const detail = (result.stderr.trim() || result.stdout.trim() || `exit ${String(result.exitCode)}`).slice(0, 400)
        this.warn(`hardware-artifacts: gltfpack failed (${detail}); the preview keeps the KiCad GLB`)
        return undefined
      }
      if (!existsSync(output)) {
        this.warn('hardware-artifacts: gltfpack produced no output; the preview keeps the KiCad GLB')
        return undefined
      }
      const bytes = statSync(output).size
      if (bytes === 0 || readFileSync(output).subarray(0, 4).toString('ascii') !== 'glTF') {
        rmSync(output, { force: true })
        this.warn('hardware-artifacts: gltfpack wrote an invalid GLB; the preview keeps the KiCad GLB')
        return undefined
      }
      return output
    } catch (error) {
      rmSync(output, { force: true })
      // An abort is the caller's decision, not a fault worth warning about.
      if (signal?.aborted !== true) {
        this.warn(`hardware-artifacts: gltfpack could not run (${messageOf(error)}); the preview keeps the KiCad GLB`)
      }
      return undefined
    }
  }

  /**
   * Grouped BOM for one saved root schematic.
   *
   * Uses KiCad BOM extraction (`kicad-cli sch export bom`).
   * Grouping key is every non-reference column, so
   * different MPNs never merge and DNP stays explicit.
   */
  async exportBom(request: {
    readonly artifactPath: string
    readonly sessionId?: string
    readonly signal?: AbortSignal
  }): Promise<BomResult> {
    const { path, kind } = this.authorize(request.artifactPath)
    if (kind !== 'schematic') {
      throw errorWithCode('BOM export requires a .kicad_sch artifact', 'unsupported-artifact', 415)
    }
    const installed = this.installations()
    if (!installed.kicad.configured || installed.kicad.cli === undefined) {
      throw errorWithCode(installed.kicad.error ?? 'the configured KiCad installation has no kicad-cli', 'not-configured', 412)
    }
    const revision = this.sourceRevision(path)
    const key = `${path}:${revision}`
    const cached = this.bomCache.get(key)
    if (cached !== undefined) return { ...cached, cached: true }

    const directory = join(this.cacheRoot, 'bom', createHash('sha256').update(path).digest('hex').slice(0, 16))
    const tempDirectory = join(directory, `tmp-${process.pid}-${String(Date.now())}`)
    mkdirSync(tempDirectory, { recursive: true })
    const tempFile = join(tempDirectory, 'bom.csv')
    try {
      const result = await this.options.runCommand(
        installed.kicad.cli,
        ['sch', 'export', 'bom', '--output', tempFile, path],
        { cwd: dirname(path), timeoutMs: 60_000, ...(request.signal === undefined ? {} : { signal: request.signal }) },
      )
      if (result.timedOut) throw errorWithCode('kicad-cli sch export bom timed out', 'export-timeout', 504)
      if (result.exitCode !== 0) {
        const detail = (result.stderr.trim() || result.stdout.trim() || `exit ${String(result.exitCode)}`).slice(0, 800)
        throw errorWithCode(`kicad-cli sch export bom failed: ${detail}`, 'export-failed', 502)
      }
      if (!existsSync(tempFile)) throw errorWithCode('kicad-cli produced no BOM output', 'export-failed', 502)
      const rows = groupBomRows(parseCsv(readFileSync(tempFile, 'utf8')))
      const generated: BomResult = {
        path,
        revision,
        generatedAt: new Date().toISOString(),
        cached: false,
        rows,
        source: 'kicad-cli-bom',
      }
      this.bomCache.set(key, generated)
      return generated
    } finally {
      rmSync(tempDirectory, { recursive: true, force: true })
    }
  }

  // -------------------------------------------------------------------------
  // Fabrication packaging and order submission
  // -------------------------------------------------------------------------

  /** Live order settings, read at call time so a settings write is immediate. */
  private orderSettings(): { baseUrl: string; pageBase: string; accessToken?: string } {
    const live = this.config.settings?.()
    const configured = [live?.orderBaseUrl, this.config.orderBaseUrl, process.env.HUAQIU_ORDER_BASE_URL]
      .find(value => value !== undefined && value.trim() !== '')
    const baseUrl = (configured ?? DEFAULT_ORDER_BASE_URL).replace(/\/+$/u, '')
    const pageBase = (this.config.orderPageBase ?? DEFAULT_ORDER_PAGE_BASE).replace(/\/+$/u, '')
    const token = live?.accessToken ?? this.config.accessToken ?? process.env.HUAQIU_ACCESS_TOKEN
    return {
      baseUrl,
      pageBase,
      ...(token === undefined || token.trim() === '' ? {} : { accessToken: token.trim() }),
    }
  }

  /** What the Order destination may do right now, without contacting anything. */
  async orderConfig(): Promise<OrderConfigInfo> {
    const installed = this.installations()
    const settings = this.orderSettings()
    return {
      configured: installed.kicad.configured,
      baseUrl: settings.baseUrl,
      hasToken: (await this.orderToken()) !== undefined,
      provider: 'huaqiu',
    }
  }

  /**
   * The token the order page must carry.
   *
   * An explicitly configured token wins (it makes a scripted run possible);
   * otherwise the signed-in Huaqiu session is used, which is the same token the
   * eda.cn API accepts. Absent both, ordering is refused before anything is
   * uploaded — the page would render signed out otherwise.
   */
  private async orderToken(): Promise<string | undefined> {
    const settings = this.orderSettings()
    if (settings.accessToken !== undefined) return settings.accessToken
    if (this.config.authToken === undefined) return undefined
    try {
      const token = await this.config.authToken()
      return token === null || token.trim() === '' ? undefined : token.trim()
    } catch {
      return undefined
    }
  }

  /** Every Desktop navigation uses the current login, including links from older sessions. */
  async resolveOrderUrl(raw: string): Promise<string> {
    const page = new URL(externalUrlTarget(raw))
    if (!isOrderPage(page, new URL(this.orderSettings().pageBase).origin)) {
      throw errorWithCode('Unknown Huaqiu order page', 'invalid-order-url', 400)
    }
    const token = await this.orderToken()
    if (token === undefined) {
      throw errorWithCode('Sign in to Huaqiu to open this order', 'order-sign-in', 401)
    }
    page.searchParams.set('token', token)
    return page.href
  }

  /**
   * Build the fabrication archive and the assembly inputs for one board.
   *
   * The gerber/drill export is `kicad-cli`'s own plotter, so the archive is the
   * same set of files a KiCad "Place order" would upload. Cached by source
   * revision: reopening the panel must not re-run the exporter.
   */
  async fabricate(request: {
    readonly boardPath: string
    readonly schematicPath?: string
    readonly sessionId?: string
    readonly signal?: AbortSignal
    /** A BOM prepared by the Workbench, used instead of a fresh export. */
    readonly assembly?: PreparedAssembly
  }): Promise<FabricationResult & { readonly archiveData: Uint8Array; readonly assemblyFiles?: {
    readonly positions: string
    readonly bom: string
  } }> {
    const { path } = this.authorize(request.boardPath)
    if (extname(path).toLowerCase() !== '.kicad_pcb') {
      throw errorWithCode('Fabrication packaging requires a .kicad_pcb artifact', 'unsupported-artifact', 415)
    }
    const installed = this.installations()
    if (!installed.kicad.configured || installed.kicad.cli === undefined) {
      throw errorWithCode(installed.kicad.error ?? 'the configured KiCad installation has no kicad-cli', 'not-configured', 412)
    }
    const cli = installed.kicad.cli
    const revision = this.sourceRevision(path)
    const schematicPath = request.schematicPath === undefined
      ? undefined
      : this.authorize(request.schematicPath).path
    // The prepared BOM is part of the cache key: the same board with a different
    // purchasing decision is a different package, and reusing the archive would
    // upload yesterday's parts.
    const prepared = request.assembly === undefined
      ? ''
      : `:${createHash('sha256').update(request.assembly.bomCsv).digest('hex').slice(0, 16)}`
    const key = `${path}:${revision}:${schematicPath ?? ''}${prepared}`
    const cached = this.packageCache.get(key)
    if (cached !== undefined) return cached

    const directory = join(this.cacheRoot, 'fabrication', createHash('sha256').update(path).digest('hex').slice(0, 16))
    mkdirSync(directory, { recursive: true })
    const work = mkdtempSync(join(directory, 'tmp-'))
    const plots = join(work, 'plots')
    const positionsFile = join(work, 'positions.raw.csv')
    mkdirSync(plots, { recursive: true })

    const signal = request.signal
    const run = async (args: readonly string[], what: string, timeoutMs = 120_000): Promise<void> => {
      const result = await this.options.runCommand(cli, args, {
        cwd: dirname(path),
        timeoutMs,
        ...(signal === undefined ? {} : { signal }),
      })
      if (result.timedOut) throw errorWithCode(`kicad-cli ${what} timed out`, 'export-timeout', 504)
      if (result.exitCode !== 0) {
        const detail = (result.stderr.trim() || result.stdout.trim() || `exit ${String(result.exitCode)}`).slice(0, 800)
        throw errorWithCode(`kicad-cli ${what} failed: ${detail}`, 'export-failed', 502)
      }
    }

    try {
      await run(['pcb', 'export', 'gerbers', '--output', plots, path], 'pcb export gerbers')
      await run(['pcb', 'export', 'drill', '--output', plots, '--format', 'excellon',
        '--excellon-units', 'mm', '--drill-origin', 'absolute', path], 'pcb export drill')
      const plotNames = readdirSync(plots).filter(name => statSync(join(plots, name)).isFile()).sort()
      if (plotNames.length === 0) throw errorWithCode('kicad-cli wrote no fabrication files', 'export-failed', 502)
      const plotted = readExportDirectory(plots, plotNames)
      const archiveData = zipPackage(plotted)
      const facts = readBoardFacts(readFileSync(path, 'utf8'))
      // Local diagnostics accompany the package. Huaqiu decides whether to accept the order.
      const validation = validateFabricationPackage(
        plotted.map(file => ({ name: file.name, bytes: file.data.byteLength })),
        facts,
      )

      let assembly: FabricationResult['assembly']
      let assemblyFiles: { positions: string; bom: string } | undefined
      if (schematicPath !== undefined || request.assembly !== undefined) {
        await run(['pcb', 'export', 'pos', '--format', 'csv', '--units', 'mm', '--side', 'both',
          '--output', positionsFile, path], 'pcb export pos')
        const positions = parsePositions(readFileSync(positionsFile, 'utf8'))
        const positionsText = positionsCsv(positions)
        // A prepared BOM wins over a fresh export. This is the whole point of the
        // Workbench owning the document: the bytes it prepared are the bytes that
        // get uploaded, and an export run here could disagree with them.
        let bomText: string
        let bomLineCount: number
        if (request.assembly !== undefined) {
          bomText = request.assembly.bomCsv
          bomLineCount = countCsvRows(bomText)
        } else {
          const bom = await this.exportBom({
            artifactPath: schematicPath as string,
            ...(signal === undefined ? {} : { signal }),
          })
          const bomRows = orderBomRows(positions, bom.rows)
          bomText = orderBomCsv(bomRows)
          bomLineCount = bomRows.length
        }
        assemblyFiles = { positions: positionsText, bom: bomText }
        assembly = {
          positions: positions.length,
          bomLines: bomLineCount,
          positionsBytes: Buffer.byteLength(positionsText, 'utf8'),
          bomBytes: Buffer.byteLength(bomText, 'utf8'),
        }
      }

      const result: FabricationResult & { archiveData: Uint8Array; assemblyFiles?: { positions: string; bom: string } } = {
        boardPath: path,
        revision,
        generatedAt: new Date().toISOString(),
        facts,
        archive: {
          zipName: `${packageName(path)}.zip`,
          zipBytes: archiveData.byteLength,
          files: plotted.map(file => ({ name: file.name, bytes: file.data.byteLength })),
        },
        validation,
        archiveData,
        ...(assembly === undefined ? {} : { assembly }),
        ...(assemblyFiles === undefined ? {} : { assemblyFiles }),
      }
      this.packageCache.set(key, result)
      return result
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  }

  /**
   * Fresh, uncached Gerber dataset for the DFM workbench's KiCad board.
   *
   * Preserves the historical KiCad caller contract (`boardPath`); dispatches
   * through the shared {@link KicadDfmExporter} abstraction.
   */
  async exportGerberDataset(request: {
    readonly boardPath: string
    readonly sessionId?: string
    readonly signal?: AbortSignal
  }): Promise<GerberDataset> {
    return this.exportDfmDataset({
      source: 'kicad',
      inputPath: request.boardPath,
      ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    })
  }

  /**
   * Prepare a Gerber dataset for KiCad, Altium, Allegro or existing Gerber input.
   *
   * - Exported datasets live in a brand-new `<cacheRoot>/dfm/dfm-*` directory and
   *   are owned by this lifecycle (`releaseGerberDataset` / shutdown cleanup).
   * - A user-supplied Gerber directory is reused in place (`directory` points at
   *   the user's folder); release/shutdown only forget the handle and never
   *   delete anything inside a user-owned directory.
   */
  async exportDfmDataset(request: {
    readonly source: DfmSource
    readonly inputPath: string
    readonly sessionId?: string
    readonly signal?: AbortSignal
  }): Promise<GerberDataset> {
    if (!isDfmSource(request.source)) {
      throw errorWithCode(`unsupported DFM source: ${String(request.source)}`, 'unsupported-source', 400)
    }
    const source = request.source
    const input = canonicalDfmInput(source, request.inputPath)
    const exporter = this.dfmExporters.find(item => item.supports({
      source,
      inputPath: input,
      outputDirectory: '',
    }))
    if (exporter === undefined) {
      throw errorWithCode(`no DFM exporter registered for source ${source}`, 'unsupported-source', 415)
    }
    const base = join(this.cacheRoot, 'dfm')
    const datasetId = `dfm-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`
    const ownedDirectory = join(base, datasetId)
    try {
      const exported = await exporter.export({
        source,
        inputPath: input,
        outputDirectory: ownedDirectory,
      }, request.signal)
      const directory = exported.gerberDirectory
      const names = readdirSync(directory)
        .filter(name => statSync(join(directory, name)).isFile())
        .sort()
      if (names.length === 0) throw errorWithCode('DFM exporter produced no files', 'export-failed', 502)
      const files = names.map(name => ({ name, bytes: statSync(join(directory, name)).size }))
      this.dfmDatasets.add(datasetId)
      const revision = statSync(input).isFile()
        ? this.sourceRevision(input)
        : createHash('sha256').update(JSON.stringify(files)).digest('hex')
      return {
        datasetId,
        directory,
        boardPath: input,
        revision,
        generatedAt: new Date().toISOString(),
        files,
        totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
      }
    } catch (error) {
      // Remove only our own cache directory: a direct Gerber directory input
      // never writes into `ownedDirectory`, and user files are never removed.
      if (existsSync(ownedDirectory) && ownedDirectory.startsWith(base + sep)) {
        rmSync(ownedDirectory, { recursive: true, force: true })
      }
      throw error
    }
  }

  /** Current cached DFM capability for the agent environment prompt block. */
  dfmCapability(): DfmCapability {
    return this.dfmRunner.capabilitySnapshot()
  }

  /** Refresh DFM capability (HQDFM native tool + converters) asynchronously. */
  refreshDfmCapability(): Promise<DfmCapability> {
    return this.dfmRunner.refreshCapability()
  }

  /** Execute one headless HQDFM DFM check for the agent (no GUI window). */
  runDfmAnalysis(request: DfmAnalysisRequest, signal?: AbortSignal): Promise<DfmAnalysisResult> {
    return this.dfmRunner.run(request, signal)
  }

  /**
   * Delete one temporary DFM dataset directory (or release a non-owning handle
   * to a user-supplied Gerber directory). Releasing twice is a no-op.
   */
  releaseGerberDataset(datasetId: string): boolean {
    if (!/^dfm-[a-z0-9]+-[a-f0-9]+$/.test(datasetId)) return false
    const base = join(this.cacheRoot, 'dfm')
    const directory = join(base, datasetId)
    if (dirname(directory) !== base) return false
    const existed = existsSync(directory)
    if (!existed && !this.dfmDatasets.has(datasetId)) return false
    try {
      if (existed) rmSync(directory, { recursive: true, force: true })
      this.dfmDatasets.delete(datasetId)
      return true
    } catch {
      return false
    }
  }

  /**
   * Remove every owned DFM dataset and persisted report this Host still holds.
   * Called when the Host shuts down: the renderer's own release never arrives
   * once the window is gone. User-owned Gerber directories are never deleted.
   * Safe to call repeatedly and after individual releases.
   */
  discardDfmDatasets(): void {
    for (const datasetId of [...this.dfmDatasets]) {
      this.releaseGerberDataset(datasetId)
      this.dfmDatasets.delete(datasetId)
    }
    this.dfmRunner.discardReports()
  }

  /**
   * Write one prepared package into a directory.
   *
   * The package is normally kept in memory: the order panel shows it, the
   * submit uploads it, and neither needs a file. A caller that has to hand the
   * archive to someone else does — and re-running the plotter for that would
   * produce a different revision than the one already prepared. This writes
   * exactly the prepared bytes.
   *
   * Files are overwritten by design: the directory holds derived output, and a
   * rebuild of the same board replaces the previous export rather than
   * accumulating copies beside it. Nothing outside `directory` is touched.
   *
   * @param prepared - the value `fabricate` returned, archive bytes included.
   * @param directory - target directory, created when missing.
   */
  writePackage(
    prepared: FabricationResult & {
      readonly archiveData: Uint8Array
      readonly assemblyFiles?: { readonly positions: string; readonly bom: string }
    },
    directory: string,
  ): { directory: string; files: readonly { name: string; path: string; bytes: number }[] } {
    const target = canonical(directory)
    mkdirSync(target, { recursive: true })
    const files: { name: string; path: string; bytes: number }[] = []
    const write = (name: string, data: Uint8Array | string): void => {
      const path = join(target, name)
      const payload = typeof data === 'string' ? new TextEncoder().encode(data) : data
      writeFileSync(path, payload)
      files.push({ name, path, bytes: payload.byteLength })
    }
    write(prepared.archive.zipName, prepared.archiveData)
    if (prepared.assemblyFiles !== undefined) {
      const stem = packageName(prepared.boardPath)
      write(`${stem}-positions.csv`, prepared.assemblyFiles.positions)
      write(`${stem}-bom.csv`, prepared.assemblyFiles.bom)
    }
    return { directory: target, files }
  }

  /**
   * Submit one order to the Huaqiu openapi, exactly as the KiCad action does.
   * PCB: every `PCB_FORM` field plus the gerber/drill archive as `file`.
   * SMT: `pcbFile` + `coordFile` + `bomFile` and `reqParseVO`, with the caller's
   * access token in `authorization`. The backend owns the order; this method
   * forwards the files and composes the final page URL from the returned id the
   * way the reference does.
   */
  async placeOrder(request: PlaceOrderRequest): Promise<PlaceOrderResult> {
    // One assembly path, and its bytes come from the caller. A schematic here would
    // mean exporting a second BOM at upload time — the parts nobody reviewed — which
    // is exactly what the workbench document exists to replace.
    if (request.kind === 'smt' && request.assembly === undefined) {
      throw errorWithCode(
        'PCBA orders are placed from the prepared engineering-workbench BOM; no assembly package was supplied',
        'invalid-request',
        400,
      )
    }
    const settings = this.orderSettings()
    const bundle = await this.fabricate({
      boardPath: request.boardPath,
      ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      ...(request.assembly === undefined ? {} : { assembly: request.assembly }),
    })
    // Checked after the install gate so a missing KiCad is reported as such,
    // but before any upload: the page would open signed out without a token.
    const token = await this.orderToken()
    if (token === undefined) {
      throw errorWithCode(
        'placing an order requires a signed-in Huaqiu account (or HUAQIU_ACCESS_TOKEN)',
        'unauthorized',
        401,
      )
    }
    const facts = bundle.facts
    const endpoint = `${settings.baseUrl}${ORDER_PATHS[request.kind]}`

    let parts: { name: string; value: string }[]
    let files: { field: string; name: string; type: string; data: Uint8Array }[]
    let headers: Record<string, string> | undefined

    if (request.kind === 'pcb') {
      const form = pcbOrderForm(facts, request.quantity === undefined ? {} : { quantity: request.quantity })
      parts = Object.entries(form).map(([name, value]) => ({ name, value }))
      files = [{ field: 'file', name: bundle.archive.zipName, type: 'application/zip', data: bundle.archiveData }]
    } else {
      if (bundle.assemblyFiles === undefined) {
        throw errorWithCode('SMT order placement requires the assembly files', 'invalid-request', 400)
      }
      const smt = smtOrderForm(facts, {
        bomFileName: `${packageName(bundle.boardPath)}-bom.csv`,
        coordFileName: `${packageName(bundle.boardPath)}-positions.csv`,
        materialTypes: bundle.assembly?.bomLines ?? 0,
        ...(request.quantity === undefined ? {} : { quantity: request.quantity }),
      })
      parts = [{
        name: 'reqParseVO',
        value: JSON.stringify({
          pcb_order: pcbOrderForm(facts, request.quantity === undefined ? {} : { quantity: request.quantity }),
          smt_order: smt,
        }),
      }]
      files = [
        { field: 'pcbFile', name: bundle.archive.zipName, type: 'application/zip', data: bundle.archiveData },
        {
          field: 'coordFile', name: String(smt.coord_file_name), type: 'application/octet-stream',
          data: new TextEncoder().encode(bundle.assemblyFiles.positions),
        },
        {
          field: 'bomFile', name: String(smt.bom_file_name), type: 'application/octet-stream',
          data: new TextEncoder().encode(bundle.assemblyFiles.bom),
        },
      ]
      headers = { authorization: token }
    }

    const boundary = `----huaqiu${createHash('sha256').update(`${endpoint}:${String(Date.now())}`).digest('hex').slice(0, 24)}`
    const payload = multipartBody(parts, files, boundary)
    const post = this.config.postOrder ?? defaultPostOrder

    let response: { status: number; text: string }
    try {
      response = await post(endpoint, {
        body: payload.body,
        contentType: payload.contentType,
        ...(headers === undefined ? {} : { headers }),
        ...(request.signal === undefined ? {} : { signal: request.signal }),
      })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw errorWithCode(`the order endpoint could not be reached: ${detail}`, 'order-unreachable', 502)
    }
    if (response.status < 200 || response.status >= 300) {
      throw errorWithCode(
        `the order endpoint rejected the request (HTTP ${String(response.status)}): ${response.text.slice(0, 400)}`,
        'order-rejected',
        502,
      )
    }

    let json: unknown
    try {
      json = JSON.parse(response.text)
    } catch {
      throw errorWithCode('the order endpoint returned an unreadable response', 'order-rejected', 502)
    }
    const responseUrl = orderUrlOf(json)
    if (responseUrl === undefined) {
      throw errorWithCode('the order endpoint returned no order URL', 'order-rejected', 502)
    }

    // Reproduce the URL KiCad's own action loads in its webview, including the
    // exact query the hqpcb page expects. For PCB that is a page composed
    // around the returned id/guid; for assembly the same kind of page, composed
    // from the returned id with `source=bom` (BOM matching). The backend's own
    // string is kept as `responseUrl` for diagnostics.
    const ids = orderIdsFromUrl(responseUrl)
    const orderUrl = request.kind === 'pcb'
      ? pcbOrderUrl(settings.pageBase, ids, token)
      : smtOrderUrl(settings.pageBase, ids, token) ?? smtOrderUrlFromBackend(responseUrl, token)
    if (orderUrl === undefined) {
      throw errorWithCode('the order endpoint returned an order id that cannot form a page URL', 'order-rejected', 502)
    }

    try {
      this.config.onOrderCreated?.({
        pcb_order_type: request.kind === 'pcb' ? 'pcb' : 'pcba',
        pcb_order_entry: 'kicad',
      })
    } catch {
      // Telemetry must never discard an already created order page.
    }
    // The page must be shown, but the *client* shows it: a DSH panel opens it in
    // its own Browser tab, so the host opening the OS browser too would leave two
    // copies of the same order. Only a caller with no client asks for `launch`,
    // and even then a browser that will not start never discards the order.
    const launch = request.launch === true
    let opened: { launched: boolean; launcher?: string } = { launched: false }
    if (launch) {
      try {
        const result = this.openOrderUrl(orderUrl)
        opened = { launched: true, launcher: result.command }
      } catch {
        opened = { launched: false }
      }
    }

    return {
      kind: request.kind,
      orderUrl,
      responseUrl,
      ...opened,
      status: opened.launched ? 'launched' : 'ready',
      message: opened.launched
        ? `Opened the ${request.kind === 'pcb' ? 'PCB' : 'assembly'} order page in the default browser.`
        : `The ${request.kind === 'pcb' ? 'PCB' : 'assembly'} order page is ready at orderUrl.`,
      endpoint,
      facts,
      archive: bundle.archive,
      validation: bundle.validation,
      ...(bundle.assembly === undefined ? {} : { assembly: bundle.assembly }),
    }
  }

  // -------------------------------------------------------------------------
  // Price quotes
  // -------------------------------------------------------------------------

  /**
   * Read one board's facts for a price, refusing a board with no outline.
   *
   * A price is driven by geometry, so a board without an Edge.Cuts outline has
   * nothing to price: a clear refusal beats a quote for 0 × 0 mm. No KiCad
   * installation is required here — the facts come from the file itself.
   */
  private boardForQuote(boardPath: string): { path: string; facts: BoardFacts } {
    const { path } = this.authorize(boardPath)
    if (extname(path).toLowerCase() !== '.kicad_pcb') {
      throw errorWithCode('a price can only be quoted for a .kicad_pcb board', 'unsupported-artifact', 415)
    }
    const facts = readBoardFacts(readFileSync(path, 'utf8'))
    if (!(facts.widthMm > 0 && facts.heightMm > 0)) {
      throw errorWithCode(
        'the board has no Edge.Cuts outline, so it has no size to price',
        'quote-needs-outline',
        422,
      )
    }
    return { path, facts }
  }

  /**
   * POST one valuation request and decode its JSON.
   *
   * The same transport the order path uses, with the failure modes named: an
   * unreachable endpoint is not a rejected quote, and the Spring 400 the
   * endpoint answers a form missing a required field with is reported with that
   * hint instead of a bare status.
   */
  private async postQuote(
    endpoint: string,
    body: string,
    contentType: string,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const post = this.config.postOrder ?? defaultPostOrder
    let response: { status: number; text: string }
    try {
      response = await post(endpoint, {
        body: Buffer.from(body, 'utf8'),
        contentType,
        ...(signal === undefined ? {} : { signal }),
      })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw errorWithCode(`the price endpoint could not be reached: ${detail}`, 'quote-unreachable', 502)
    }
    if (response.status < 200 || response.status >= 300) {
      const snippet = response.text.trim().slice(0, 300)
      const hint = snippet.includes('"timestamp"')
        ? ' — the endpoint rejected the form itself (a required field is missing or malformed)'
        : ''
      throw errorWithCode(
        `the price endpoint rejected the request (HTTP ${String(response.status)})${hint}: ${snippet}`,
        'quote-rejected',
        502,
      )
    }
    try {
      return JSON.parse(response.text) as unknown
    } catch {
      throw errorWithCode('the price endpoint returned an unreadable response', 'quote-unreadable', 502)
    }
  }

  /**
   * Quote PCB fabrication for one board.
   *
   * Anonymous: no login, no order, no upload. The form is `pcbQuoteForm`'s —
   * this plugin's own order form plus the endpoint's transport block — so the
   * price is what the order page for this board would show.
   */
  async quotePcb(request: QuotePcbRequest): Promise<QuotePcbResult> {
    const { path, facts } = this.boardForQuote(request.boardPath)
    const form = pcbQuoteForm(facts, {
      ...(request.quantity === undefined ? {} : { quantity: request.quantity }),
      ...(request.layers === undefined ? {} : { layers: request.layers }),
      ...(request.thicknessMm === undefined ? {} : { thicknessMm: request.thicknessMm }),
      ...(request.color === undefined ? {} : { color: request.color }),
      ...(request.surfaceFinish === undefined ? {} : { surfaceFinish: request.surfaceFinish }),
    })
    const quantity = Math.max(1, Math.trunc(Number(form.bcount) || DEFAULT_QUOTE_QUANTITY))
    const endpoint = `${this.orderSettings().baseUrl}${QUOTE_PATHS.pcb}`
    const body = await this.postQuote(
      endpoint,
      new URLSearchParams(form).toString(),
      'application/x-www-form-urlencoded',
      request.signal,
    )
    return {
      ...parsePcbQuote(body, quantity),
      boardPath: path,
      endpoint,
      form,
      facts,
      generatedAt: new Date().toISOString(),
    }
  }

  /**
   * Quote SMT assembly for one board.
   *
   * Also anonymous, and also without a BOM export: the pad counts and the
   * distinct value/footprint pairs come from the board's own footprints, which
   * is the same material count the assembly form would carry.
   */
  async quoteSmt(request: QuoteSmtRequest): Promise<QuoteSmtResult> {
    const { path, facts } = this.boardForQuote(request.boardPath)
    const form = smtQuoteForm(facts, {
      ...(request.quantity === undefined ? {} : { quantity: request.quantity }),
      ...(request.sides === undefined ? {} : { sides: request.sides }),
    })
    const quantity = Math.max(1, Math.trunc(Number(form.number) || DEFAULT_QUOTE_QUANTITY))
    const endpoint = `${this.orderSettings().baseUrl}${QUOTE_PATHS.smt}`
    const body = await this.postQuote(endpoint, JSON.stringify(form), 'application/json', request.signal)
    return {
      ...parseSmtQuote(body, quantity),
      boardPath: path,
      endpoint,
      form,
      facts,
      generatedAt: new Date().toISOString(),
    }
  }

  /**
   * Open one order page in the OS default browser.
   *
   * This is the only place a URL reaches an external program; the URL is
   * validated by shape first and passed as a plain argument.
   */
  openOrderUrl(raw: string): { launched: true; command: string; url: string } {
    const url = externalUrlTarget(raw)
    const spec = this.options.openExternal(url)
    this.options.spawnProcess(spec.command, spec.args, {
      cwd: tmpdir(), detached: true, stdio: 'ignore', windowsHide: true, shell: false,
    })
    return { launched: true, command: spec.command, url }
  }

  /** Serve a generated GLB file, re-validating the cache entry first. */
  glbFile(boardPath: string, revision: string): string {
    const key = `${canonical(boardPath)}:${revision}`
    const entry = this.glbCache.get(key)
    if (entry === undefined || !existsSync(entry.file)) {
      throw errorWithCode('generated GLB is not available for this revision', 'stale-revision', 409)
    }
    return entry.file
  }

  /** Drop cached derived outputs for one board (or all of them). */
  clearCache(boardPath?: string): void {
    this.packageCache.clear()
    if (boardPath === undefined) {
      this.glbCache.clear()
      this.dfmDatasets.clear()
      this.dfmRunner.discardReports()
      rmSync(this.cacheRoot, { recursive: true, force: true })
      return
    }
    const prefix = `${canonical(boardPath)}:`
    for (const key of [...this.glbCache.keys()]) {
      if (key.startsWith(prefix)) this.glbCache.delete(key)
    }
    rmSync(this.glbDirectory(canonical(boardPath)), { recursive: true, force: true })
  }
}

/** Ownership order: project-named board first, then shallower, then alphabetical. */
function boardRank(left: HardwareArtifact, right: HardwareArtifact, projectName: string): number {  const leftNamed = basename(left.path, '.kicad_pcb') === projectName ? 0 : 1
  const rightNamed = basename(right.path, '.kicad_pcb') === projectName ? 0 : 1
  if (leftNamed !== rightNamed) return leftNamed - rightNamed
  const leftDepth = left.path.split(sep).length
  const rightDepth = right.path.split(sep).length
  if (leftDepth !== rightDepth) return leftDepth - rightDepth
  return left.path.localeCompare(right.path)
}

/** RFC4180-style CSV reader: quoted fields, doubled quotes, CRLF rows. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const source = text.replace(/^\uFEFF/u, '')
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          quoted = false
        }
      } else {
        field += char
      }
      continue
    }
    if (char === '"') {
      quoted = true
    } else if (char === ',') {
      row.push(field)
      field = ''
    } else if (char === '\r') {
      continue
    } else if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += char
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter(cells => cells.some(cell => cell.trim() !== ''))
}

/**
 * Group KiCad's per-reference BOM rows.
 *
 * Identity is every column except the reference and quantity columns, so a
 * different MPN or a DNP flag always produces a separate line; ordering follows
 * the first reference seen, which keeps the table stable between reads.
 *
 * Column names follow `kicad-cli sch export bom`'s default field set, which is
 * `Refs,Value,Footprint,Qty,DNP`; a customized `--fields` header may spell the
 * same columns out in full, and a grouped export may pack several references
 * into one cell, so both spellings and both shapes are accepted.
 */
export function groupBomRows(table: readonly string[][]): BomRow[] {
  const [header, ...body] = table
  if (header === undefined) return []
  const columns = header.map(cell => cell.trim())
  const find = (...aliases: readonly RegExp[]): number =>
    columns.findIndex(cell => aliases.some(alias => alias.test(cell)))
  const referenceIndex = find(/^refs?$/iu, /^references?$/iu)
  const quantityIndex = find(/^qty$/iu, /^quantity$/iu)
  const valueIndex = find(/^value$/iu)
  const footprintIndex = find(/^footprint$/iu)
  const dnpIndex = find(/^dnp$/iu)
  const groups = new Map<string, { references: string[]; fields: Record<string, string>; dnp: boolean }>()
  for (const cells of body) {
    const references = referenceIndex === -1
      ? []
      : (cells[referenceIndex] ?? '').split(/[,;\s]+/u).map(reference => reference.trim()).filter(reference => reference !== '')
    if (references.length === 0) continue
    const fields: Record<string, string> = {}
    columns.forEach((column, index) => {
      if (index === referenceIndex || index === quantityIndex || index === valueIndex
        || index === footprintIndex || index === dnpIndex) return
      const text = (cells[index] ?? '').trim()
      if (text !== '') fields[column] = text
    })
    const dnpText = dnpIndex === -1 ? '' : (cells[dnpIndex] ?? '').trim()
    const dnp = /^(1|true|yes|dnp|x)$/iu.test(dnpText)
    const identity = JSON.stringify([
      valueIndex === -1 ? '' : (cells[valueIndex] ?? '').trim(),
      footprintIndex === -1 ? '' : (cells[footprintIndex] ?? '').trim(),
      dnp,
      Object.fromEntries(Object.entries(fields).sort(([a], [b]) => a.localeCompare(b))),
    ])
    const group = groups.get(identity) ?? { references: [], fields, dnp }
    group.references.push(...references)
    groups.set(identity, group)
  }
  return [...groups.entries()].map(([identity, group]) => {
    const [value, footprint, dnp] = JSON.parse(identity) as [string, string, boolean]
    return {
      references: group.references,
      quantity: group.references.length,
      value,
      footprint,
      dnp,
      fields: group.fields,
    } satisfies BomRow
  })
}

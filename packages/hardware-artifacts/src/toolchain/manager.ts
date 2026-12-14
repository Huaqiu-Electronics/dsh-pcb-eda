/**
 * The toolchain capability: status, validation, discovery, download and
 * configuration for KiCad and SolidCraft.
 *
 * One object owns the whole lifecycle so the wizard, the Settings panel, the
 * installer and the agent prompt read the same facts (§10.5). It never writes
 * UI state and never invents a download: everything it reports comes from a
 * resolution of the configured path, a validated manifest entry, or a job it is
 * running right now.
 *
 * @module @huaqiu/hardware-artifacts/toolchain/manager
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pickFile, TOOLCHAIN_FILTERS, type PickFileResult } from './dialog.js'
import {
  candidateRoots, probeInstallation, validateCandidates,
  type DiscoveryInternals, type ToolDiscovery,
} from './discovery.js'
import type { NativeToolRegistry } from '@huaqiu/dsh-plugin-utils'
import { ToolchainInstaller, type InstallerOptions, type InstallJobSnapshot, type InstallOutcome } from './install.js'
import { fetchManifest, MANIFEST_URL, type ManifestEntry, type ManifestFailure, type ToolchainManifest } from './manifest.js'
import {
  remainingComponents, SetupRequestSource, setupRequestPath,
  type SetupRequestRead, type SetupRequestStatus,
} from './setup-request.js'
import { SOLIDCRAFT_INPUT_FORMATS } from '../solidcraft-inputs.js'
import {
  canonicalPath, installationRootOf, label, normalizeVersion, resolveToolchain,
  type ToolchainId, type ToolchainResolution, type ToolchainSource,
} from './resolve.js'

/** The fallback download pages offered when the HuaQiu manifest is unusable (§9.2). */
export const OFFICIAL_DOWNLOAD_PAGES: Readonly<Record<ToolchainId, string>> = Object.freeze({
  kicad: 'https://www.kicad.org/download/',
  solidcraft: 'https://github.com/tangency-labs/solidcraft/releases/',
})

/** Persisted configuration the manager reads; every field is user-owned. */
export interface ToolchainSettings {
  readonly kicadRoot?: string
  readonly solidcraftRoot?: string
  readonly kicadVersion?: string
  readonly kicadSource?: string
  readonly kicadValidatedAt?: number
  readonly solidcraftVersion?: string
  readonly solidcraftSource?: string
  readonly solidcraftValidatedAt?: number
}

/** The patch written back after a successful install or an in-app validation. */
export type ToolchainConfigPatch = Partial<Record<
  | 'kicadRoot' | 'solidcraftRoot'
  | 'kicadVersion' | 'kicadSource' | 'kicadValidatedAt'
  | 'solidcraftVersion' | 'solidcraftSource' | 'solidcraftValidatedAt',
  string | number
>>

/** One tool's status, as the UI renders it. */
export interface ToolStatus {
  readonly tool: ToolchainId
  /** `validating` covers the window before the first probe answers. */
  readonly state: 'unconfigured' | 'validating' | 'configured' | 'invalid'
  readonly installPath?: string
  readonly cliPath?: string
  readonly appPath?: string
  /** GUI half present, judged on its own (§6.2). */
  readonly guiAvailable: boolean
  /** CLI half present, judged on its own (§6.2). */
  readonly cliAvailable: boolean
  readonly version?: string
  readonly source?: ToolchainSource
  readonly validatedAt?: number
  readonly error?: string
  readonly discovery: ToolDiscovery
  /** Manifest entry this host could install, when one is available. */
  readonly download?: { readonly version: string; readonly url: string }
  /**
   * Suffixes this tool opens natively, when that is a verified fact rather than
   * an inference. Only SolidCraft publishes one (see `../solidcraft-inputs.ts`).
   */
  readonly inputFormats?: readonly string[]
}

/** Everything the settings/wizard surface needs, in one poll. */
export interface ToolchainStatus {
  readonly kicad: ToolStatus
  readonly solidcraft: ToolStatus
  /**
   * The Windows installer's hardware-environment request, when one is waiting
   * (§3 of `docs/tasks/more-robust-way.md`). Deliberately *not* installation
   * state: `remaining` is derived from the live availability above.
   */
  readonly setupRequest: SetupRequestStatus
  readonly manifest:
    | { readonly state: 'unknown' | 'loading' }
    | { readonly state: 'ready'; readonly schemaVersion: number; readonly url: string }
    | { readonly state: 'unavailable'; readonly code: string; readonly message: string }
  /** Platform/architecture the download flow targets (§7.3). */
  readonly target: { readonly platform: string; readonly arch: string; readonly downloadsSupported: boolean }
  /** Official pages offered when the download flow cannot be used (§9.3). */
  readonly official: Readonly<Record<ToolchainId, string>>
  /** The running or last finished jobs the caller asked about — one per tool. */
  readonly jobs?: readonly InstallJobSnapshot[]
  /** First of `jobs`, kept for callers that still ask about a single run. */
  readonly job?: InstallJobSnapshot
}

/** Result of "validate and save" for one path. */
export interface ValidationOutcome {
  readonly ok: boolean
  readonly installPath?: string
  readonly cliPath?: string
  readonly appPath?: string
  readonly version?: string
  readonly error?: string
}

/** Result of a native browse request. */
export interface BrowseOutcome {
  readonly kind: 'picked' | 'cancelled' | 'unsupported'
  readonly path?: string
  /** Which chooser answered: the plugin's file dialog or DSH's own seam. */
  readonly mechanism?: string
  readonly message?: string
}

/** Injectable boundaries of the capability. */
export interface ToolchainManagerOptions {
  /** Live read of the persisted configuration. */
  readonly settings: () => ToolchainSettings
  /** Persist a patch through the Host's own settings service. */
  readonly persist?: (patch: ToolchainConfigPatch) => Promise<boolean>
  /** Per-user toolchain root (`<DSH home>/toolchains`). */
  readonly managedRoot?: string
  readonly home?: string
  readonly platform?: NodeJS.Platform
  readonly arch?: string
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly fetchImpl?: typeof fetch
  readonly manifestUrl?: string
  /** Version probe for one executable, answering the tool's raw report. */
  readonly versionProbe?: (executable: string, tool: ToolchainId) => Promise<string | undefined>
  /** DSH's own native directory chooser, used when the file dialog is unavailable. */
  readonly pickFolder?: (title: string) => Promise<string | null>
  /** Plugin-level native file dialog (overridable for tests). */
  readonly pickFile?: (request: Parameters<typeof pickFile>[0], internals: { signal?: AbortSignal }) => Promise<PickFileResult>
  readonly discoveryInternals?: DiscoveryInternals
  /**
   * Handoff file the Windows installer writes. Defaults to the product home's
   * `toolchain-setup-request.json`; tests point it at a scratch directory.
   */
  readonly setupRequestPath?: string
  /** Watch the handoff directory for a request delivered to an already-running DSH. */
  readonly watchSetupRequest?: boolean
  readonly now?: () => number
  /**
   * Native tools the Desktop package stages beside `app.asar`.
   *
   * Used for exactly two things here: the packaged `aria2c.exe` that fetches a
   * vendor archive, and the `7za.exe` that unpacks it. Neither has a fallback.
   * Absent on DSH Server and DSH Web, where nothing is packaged, nothing is
   * guessed, and an installation reports that it cannot run.
   */
  readonly nativeTools?: () => NativeToolRegistry | undefined
  /**
   * Installer stages the tests drive instead of starting a real helper process.
   *
   * Production never sets this — `nativeTools` is the only route to aria2 and
   * 7-Zip — but a unit test needs a download it can hold open to observe a live
   * job, and spawning `aria2c.exe` to get one would test the network instead.
   */
  readonly installerSeams?: Pick<InstallerOptions, 'downloadWith' | 'extractWith7za' | 'resolveDownloader' | 'resolveExtractor'>
  /** Report a degraded installation path; defaults to `console.warn`. */
  readonly warn?: (message: string) => void
}

/** Version probes cost a process; cache them briefly per executable. */
const PROBE_CACHE_MS = 30_000

/** Dispatch one version command per tool — the interfaces are not identical (§5.3). */
function versionCommand(tool: ToolchainId, executable: string): { command: string; args: string[] } {
  return tool === 'kicad' ? { command: executable, args: ['version'] } : { command: executable, args: ['--version'] }
}

/** Default probe: one short-lived process, no shell. */
async function defaultVersionProbe(executable: string, tool: ToolchainId): Promise<string | undefined> {
  const { command, args } = versionCommand(tool, executable)
  return new Promise((resolvePromise) => {
    execFile(command, args, {
      timeout: 15_000,
      encoding: 'utf8',
      windowsHide: true,
      shell: false,
      maxBuffer: 4 * 1024 * 1024,
    }, (error, stdout) => {
      if (error !== null) {
        resolvePromise(undefined)
        return
      }
      resolvePromise(normalizeVersion(String(stdout)) ?? String(stdout).trim())
    })
  })
}

/** The per-user toolchain root, following the harness-home convention (§8.1). */
export function defaultManagedRoot(env: Readonly<Record<string, string | undefined>> = process.env): string {
  // `$DSH_HOME` wins; the fallback is this product's own root (`~/.huaqiu-eda`),
  // not the upstream `~/.dsh` — a machine that runs both must not mix them.
  const home = env.DSH_HOME !== undefined && env.DSH_HOME !== '' ? resolve(env.DSH_HOME) : join(homedir(), '.huaqiu-eda')
  return join(home, 'toolchains')
}

/**
 * Discovery is asynchronous by construction: `state: 'running'` is answered
 * immediately, and the verdicts arrive through {@link ToolchainManager.status}.
 */
export class ToolchainManager {
  private readonly installer: ToolchainInstaller
  private readonly managedRoot: string
  private readonly platform: NodeJS.Platform
  private readonly arch: string
  private readonly env: Readonly<Record<string, string | undefined>>
  private readonly home: string
  private readonly now: () => number
  /** The installer's handoff, watched for the life of the capability. */
  private readonly setupRequests: SetupRequestSource
  private readonly probeCache = new Map<string, { readonly at: number; readonly version?: string }>()
  private readonly discovery: Record<ToolchainId, ToolDiscovery>
  private readonly discovering = new Set<ToolchainId>()
  private manifestCache?: { readonly at: number; readonly result: Awaited<ReturnType<typeof fetchManifest>> }
  private manifestPending?: Promise<Awaited<ReturnType<typeof fetchManifest>>>

  constructor(private readonly options: ToolchainManagerOptions) {
    this.managedRoot = options.managedRoot ?? defaultManagedRoot(options.env ?? process.env)
    this.platform = options.platform ?? process.platform
    this.arch = options.arch ?? process.arch
    this.env = options.env ?? process.env
    this.home = options.home ?? homedir()
    this.now = options.now ?? (() => Date.now())
    this.installer = new ToolchainInstaller({
      root: this.managedRoot,
      now: this.now,
      ...(options.warn === undefined ? {} : { warn: options.warn }),
      // Both packaged helpers come from the same place, and neither is guessed:
      // a deployment without them reports an actionable error instead of
      // downloading or unpacking through some slower private path.
      ...(options.nativeTools === undefined ? {} : {
        resolveDownloader: () => this.nativeToolPath('aria2'),
        resolveExtractor: () => this.nativeToolPath('7za'),
      }),
      // Tests only; production leaves this unset so the packaged helpers are the
      // single route to the archive.
      ...(options.installerSeams ?? {}),
    })
    this.setupRequests = new SetupRequestSource({
      path: options.setupRequestPath ?? setupRequestPath(this.env, this.home),
      ...(options.watchSetupRequest === undefined ? {} : { watchFile: options.watchSetupRequest }),
    })
    this.discovery = {
      kicad: { tool: 'kicad', state: 'idle', candidates: [] },
      solidcraft: { tool: 'solidcraft', state: 'idle', candidates: [] },
    }
    // Delivery has to work for a second launch into an already-running DSH, so
    // the handoff is watched from mount time rather than read once at startup.
    this.setupRequests.start()
  }

  /** Release the handoff watcher (plugin unload). */
  dispose(): void {
    this.setupRequests.dispose()
  }

  /** The per-user root this capability installs into, for diagnostics. */
  get toolchainRoot(): string {
    return this.managedRoot
  }

  /**
   * Path of one packaged native helper, when this deployment has one.
   *
   * Resolved per stage rather than at mount: the Desktop Host publishes the
   * registry before this row, but a test host never does, and a missing tool must
   * stay a normal state instead of a startup failure.
   * @param tool - `aria2` for the downloader, `7za` for the extractor.
   * @returns the executable path, or `undefined` when this build does not carry it.
   */
  private async nativeToolPath(tool: 'aria2' | '7za'): Promise<string | undefined> {
    let registry: NativeToolRegistry | undefined
    try {
      registry = this.options.nativeTools?.()
    } catch {
      return undefined
    }
    if (registry === undefined) return undefined
    const descriptor = await registry.resolve(tool)
    const path = descriptor?.executablePath
    return typeof path === 'string' && path !== '' ? path : undefined
  }

  /** Probe one executable, memoised briefly; an install invalidates it. */
  private async versionOf(tool: ToolchainId, executable: string): Promise<string | undefined> {
    const key = `${tool}:${executable}`
    const cached = this.probeCache.get(key)
    if (cached !== undefined && this.now() - cached.at < PROBE_CACHE_MS) return cached.version
    const report = await (this.options.versionProbe ?? defaultVersionProbe)(executable, tool)
    const version = report === undefined ? undefined : normalizeVersion(report) ?? report
    this.probeCache.set(key, { at: this.now(), ...(version === undefined ? {} : { version }) })
    return version
  }

  /** Resolve one configured path into its executables and validated state. */
  private async resolve(tool: ToolchainId, root: string | undefined): Promise<ToolchainResolution> {
    if (root === undefined || root.trim() === '') {
      return resolveToolchain(tool, root)
    }
    // Probe only when the primary executable actually exists, then hand the
    // answer to the one shared resolver: the manager decides nothing itself.
    const layout = resolveToolchain(tool, root, { platform: this.platform })
    const executable = layout.cli ?? layout.app
    const version = executable === undefined ? undefined : await this.versionOf(tool, executable)
    return resolveToolchain(tool, root, {
      platform: this.platform,
      probeVersion: () => version,
    })
  }

  /** The persisted path for one tool, as the settings service holds it. */
  private roots(): ToolchainSettings {
    return this.options.settings()
  }

  /** Status of one tool, from its configured path. */
  private async toolStatus(tool: ToolchainId): Promise<ToolStatus> {
    const settings = this.roots()
    const root = tool === 'kicad' ? settings.kicadRoot : settings.solidcraftRoot
    const persistedVersion = tool === 'kicad' ? settings.kicadVersion : settings.solidcraftVersion
    const persistedSource = tool === 'kicad' ? settings.kicadSource : settings.solidcraftSource
    const validatedAt = tool === 'kicad' ? settings.kicadValidatedAt : settings.solidcraftValidatedAt
    const resolution = await this.resolve(tool, root)
    const source = persistedSource === 'manual' || persistedSource === 'browse' || persistedSource === 'download' || persistedSource === 'detected'
      ? persistedSource as ToolchainSource
      : undefined
    const entry = await this.selectedEntry(tool)
    const base = {
      tool,
      discovery: this.discovery[tool],
      guiAvailable: resolution.guiAvailable,
      cliAvailable: resolution.cliAvailable,
      // The input list belongs to the tool, not to its installation state: it is
      // a fact about the program, not about this machine.
      ...(tool === 'solidcraft' ? { inputFormats: SOLIDCRAFT_INPUT_FORMATS } : {}),
      ...(entry === undefined ? {} : { download: { version: entry.version, url: entry.url } }),
    }
    if (resolution.configured) {
      return {
        ...base,
        state: 'configured',
        installPath: resolution.installPath,
        ...(resolution.cli === undefined ? {} : { cliPath: resolution.cli }),
        ...(resolution.app === undefined ? {} : { appPath: resolution.app }),
        ...(resolution.version === undefined ? {} : { version: resolution.version }),
        ...(source === undefined ? {} : { source }),
        ...(validatedAt === undefined || validatedAt === 0 ? {} : { validatedAt }),
      }
    }
    if (root === undefined || root.trim() === '') {
      return { ...base, state: 'unconfigured' }
    }
    return {
      ...base,
      state: 'invalid',
      installPath: resolution.installPath,
      ...(resolution.cli === undefined ? {} : { cliPath: resolution.cli }),
      ...(resolution.app === undefined ? {} : { appPath: resolution.app }),
      ...(persistedVersion === undefined || persistedVersion === '' ? {} : { version: persistedVersion }),
      ...(source === undefined ? {} : { source }),
      ...(validatedAt === undefined || validatedAt === 0 ? {} : { validatedAt }),
      ...(resolution.error === undefined ? {} : { error: resolution.error }),
    }
  }

  /**
   * Full status for the settings/wizard surfaces.
   * @param jobIds - optional jobs whose progress the caller wants included. Both
   *   tools can be downloading at once, so this is a list: asking for one id at a
   *   time is exactly how the second download used to erase the first one's bar.
   *   Jobs still running are included whether or not they were asked about, so a
   *   window that did not start the run still draws its bar.
   * @returns both tools plus the manifest and target facts.
   */
  async status(jobIds?: readonly string[]): Promise<ToolchainStatus> {
    const [kicad, solidcraft] = await Promise.all([this.toolStatus('kicad'), this.toolStatus('solidcraft')])
    const manifest = await this.manifestState()
    const asked = (jobIds ?? [])
      .map(id => this.installer.snapshot(id))
      .filter((job): job is InstallJobSnapshot => job !== undefined)
    // Live runs are global state, not a per-caller detail: the dedicated setup
    // window polls this same Host without knowing the ids the workspace started,
    // so it would otherwise show "waiting" through a download it is meant to
    // report (`docs/tasks/dedicated-window.md` §7, progress across windows).
    const live = this.installer.active().filter(job => !asked.some(seen => seen.id === job.id))
    const jobs = [...asked, ...live]
    const downloadsSupported = this.platform === 'win32' || this.platform === 'darwin' || this.platform === 'linux'
    return {
      kicad,
      solidcraft,
      // The pending set is decided here, against the availability the same poll
      // reports: a component the Host already resolves never becomes "missing"
      // merely because the installer named it.
      setupRequest: this.setupRequestStatus({
        kicad: kicad.state === 'configured',
        solidcraft: solidcraft.state === 'configured',
      }),
      manifest,
      target: { platform: this.platform, arch: this.arch, downloadsSupported },
      official: OFFICIAL_DOWNLOAD_PAGES,
      ...(jobs.length === 0 ? {} : { jobs }),
      ...(jobs.length === 0 ? {} : { job: jobs[0] }),
    }
  }

  /**
   * The handoff as the client should see it.
   *
   * Re-read on every status poll (a stat, not a parse) so a request written by
   * the installer while the window is already open is picked up even if the
   * native watcher missed it.
   */
  private setupRequestStatus(available?: Readonly<Record<ToolchainId, boolean>>): SetupRequestStatus {
    this.setupRequests.refresh()
    const read: SetupRequestRead = this.setupRequests.current()
    if (read.state === 'none') return { state: 'none' }
    if (read.state === 'rejected') {
      return { state: 'rejected', error: { code: read.code, message: read.message } }
    }
    return {
      state: 'pending',
      components: read.request.components,
      // `remaining` costs a probe of both toolchains, so the cheap watch below
      // omits it; the client asks for the full status once it sees a request.
      ...(available === undefined ? {} : { remaining: remainingComponents(read.request, available) }),
      ...(read.request.requestedAt === undefined ? {} : { requestedAt: read.request.requestedAt }),
    }
  }

  /**
   * The handoff alone, without resolving either toolchain.
   *
   * This is what an idle window polls to learn that the installer asked for
   * something — a stat and a small JSON body, not two version probes. Deriving
   * `remaining` is the full status's job, which the client requests next.
   * @returns the request state, without `remaining`.
   */
  setupRequestOnly(): SetupRequestStatus {
    return this.setupRequestStatus()
  }

  /**
   * Consume the installer's request, once its page has accepted it (§3 step 6).
   * @returns true when a pending request was deleted.
   */
  acceptSetupRequest(): boolean {
    return this.setupRequests.accept()
  }

  /** Manifest projection for the status poll. */
  private async manifestState(): Promise<ToolchainStatus['manifest']> {
    if (this.manifestCache !== undefined && this.now() - this.manifestCache.at < 10 * 60_000) {
      return this.manifestProjection(this.manifestCache.result)
    }
    const pending = this.loadManifest()
    if (pending === undefined) return { state: 'unknown' }
    return this.manifestProjection(await pending)
  }

  private manifestProjection(result: Awaited<ReturnType<typeof fetchManifest>>): ToolchainStatus['manifest'] {
    if (result.ok) {
      return { state: 'ready', schemaVersion: result.manifest.schemaVersion, url: this.options.manifestUrl ?? MANIFEST_URL }
    }
    return { state: 'unavailable', code: result.code, message: result.message }
  }

  /** Fetch the manifest once; concurrent callers share one request. */
  loadManifest(force = false): Promise<Awaited<ReturnType<typeof fetchManifest>>> | undefined {
    if (!force && this.manifestCache !== undefined && this.now() - this.manifestCache.at < 10 * 60_000) {
      return Promise.resolve(this.manifestCache.result)
    }
    if (this.manifestPending !== undefined) return this.manifestPending
    if (this.platform !== 'win32' && this.platform !== 'darwin' && this.platform !== 'linux') return undefined
    this.manifestPending = fetchManifest({
      ...(this.options.manifestUrl === undefined ? {} : { url: this.options.manifestUrl }),
      ...(this.options.fetchImpl === undefined ? {} : { fetchImpl: this.options.fetchImpl }),
      platform: this.platform,
      arch: this.arch,
    }).then((result) => {
      this.manifestCache = { at: this.now(), result }
      this.manifestPending = undefined
      return result
    })
    return this.manifestPending
  }

  /** The validated manifest entry for one tool, when the manifest answered. */
  private async selectedEntry(tool: ToolchainId): Promise<ManifestEntry | undefined> {
    const result = await this.loadManifest()
    if (result === undefined || !result.ok) return undefined
    return result.manifest.selected[tool]
  }

  /** Validated manifest for the installer; a refusal keeps manual paths usable. */
  async manifest(): Promise<{ readonly ok: true; readonly manifest: ToolchainManifest } | ManifestFailure> {
    const result = await this.loadManifest(true)
    return result ?? { ok: false, code: 'network', message: 'the toolchain manifest is unavailable on this platform' }
  }

  /**
   * Validate one user-supplied path without persisting anything (§6.3).
   * @param tool - which toolchain.
   * @param input - installation root, `bin` directory or executable path.
   * @returns resolution verdict with the normalised root to persist on success.
   */
  async validate(tool: ToolchainId, input: string): Promise<ValidationOutcome> {
    const root = installationRootOf(tool, input)
    if (root === undefined) return { ok: false, error: 'a path is required' }
    const resolution = await this.resolve(tool, root)
    return {
      ok: resolution.configured,
      installPath: resolution.installPath,
      ...(resolution.cli === undefined ? {} : { cliPath: resolution.cli }),
      ...(resolution.app === undefined ? {} : { appPath: resolution.app }),
      ...(resolution.version === undefined ? {} : { version: resolution.version }),
      ...(resolution.error === undefined ? {} : { error: resolution.error }),
    }
  }

  /** Persist a validated configuration; the host settings service stays authoritative. */
  async save(tool: ToolchainId, input: string, source: ToolchainSource): Promise<ValidationOutcome> {
    const outcome = await this.validate(tool, input)
    if (!outcome.ok || outcome.installPath === undefined) return outcome
    const patch: ToolchainConfigPatch = tool === 'kicad'
      ? {
          kicadRoot: outcome.installPath,
          kicadVersion: outcome.version ?? '',
          kicadSource: source,
          kicadValidatedAt: this.now(),
        }
      : {
          solidcraftRoot: outcome.installPath,
          solidcraftVersion: outcome.version ?? '',
          solidcraftSource: source,
          solidcraftValidatedAt: this.now(),
        }
    const written = await this.options.persist?.(patch) ?? false
    if (!written) {
      return { ...outcome, ok: false, error: 'the Host refused the configuration write' }
    }
    this.probeCache.clear()
    return outcome
  }

  /**
   * Start background discovery for one tool (or both).
   *
   * Returns the current discovery state immediately: the run continues off-request
   * and the UI polls {@link ToolchainManager.status} (§4.2/§5.5).
   * @param tool - tool to discover; both when omitted.
   * @returns the discovery state at the moment the request was answered.
   */
  startDiscovery(tool?: ToolchainId): { kicad: ToolDiscovery; solidcraft: ToolDiscovery } {
    for (const candidate of tool === undefined ? (['kicad', 'solidcraft'] as const) : [tool]) {
      if (this.discovering.has(candidate)) continue
      this.discovering.add(candidate)
      this.discovery[candidate] = { ...this.discovery[candidate], state: 'running' }
      void this.runDiscovery(candidate)
    }
    return { kicad: this.discovery.kicad, solidcraft: this.discovery.solidcraft }
  }

  /** One bounded discovery run; a failure is recorded, never thrown at the UI. */
  private async runDiscovery(tool: ToolchainId): Promise<void> {
    try {
      const roots = candidateRoots(tool, {
        platform: this.platform,
        env: this.env,
        managedRoot: this.managedRoot,
        home: this.home,
      }, this.options.discoveryInternals ?? {})
      const validated = await this.validateDiscoveryCandidates(tool, roots)
      this.discovery[tool] = {
        tool,
        state: 'done',
        candidates: validated.candidates,
        ...(validated.selected === undefined ? {} : { selected: validated.selected }),
        finishedAt: this.now(),
      }
    } catch (error) {
      this.discovery[tool] = {
        tool,
        state: 'failed',
        candidates: [],
        error: error instanceof Error ? error.message : String(error),
        finishedAt: this.now(),
      }
    } finally {
      this.discovering.delete(tool)
    }
  }

  /**
   * Probe candidates asynchronously, then rank them with the shared policy.
   *
   * The ranking stays in {@link validateCandidates}; this method only supplies
   * the asynchronous probes it needs, keyed by the executable the resolver will
   * actually ask about, so discovery and manual validation cannot disagree about
   * what counts as valid.
   */
  private async validateDiscoveryCandidates(
    tool: ToolchainId,
    roots: readonly { path: string; origin: 'managed' | 'system' | 'user-local' }[],
  ): Promise<{ candidates: ToolDiscovery['candidates']; selected?: NonNullable<ToolDiscovery['selected']> }> {
    const versions = new Map<string, string | undefined>()
    for (const root of roots) {
      const layout = resolveToolchain(tool, root.path, { platform: this.platform })
      const executable = layout.cli ?? layout.app
      if (executable === undefined) continue
      versions.set(executable, await this.versionOf(tool, executable))
    }
    return validateCandidates(tool, roots, {
      ...(this.options.discoveryInternals ?? {}),
      probeVersion: (executable) => versions.get(executable),
    })
  }

  /** One directory probe for a diagnostics path (no version process). */
  probeDirectory(tool: ToolchainId, root: string): ReturnType<typeof probeInstallation> {
    return probeInstallation(tool, root, this.options.discoveryInternals ?? {})
  }

  /** Install the manifest entry for one tool; the job reports progress. */
  async install(tool: ToolchainId): Promise<{ readonly snapshot?: InstallJobSnapshot; readonly error?: ManifestFailure }> {
    const running = this.installer.activeFor(tool)
    if (running !== undefined) return { snapshot: running }
    const result = await this.manifest()
    if (!result.ok) return { error: result }
    const entry = result.manifest.selected[tool]
    if (entry === undefined) {
      return { error: { ok: false, code: 'no-entry', message: `the toolchain manifest offers no ${label(tool)} build for this platform` } }
    }
    // No validation callback: the promotion step only moves the tree into place,
    // and a fresh installation is judged by the resolver when it is asked — not by
    // a version probe on the install path (§6).
    const { snapshot, done } = this.installer.start(tool, entry, {
      onProgress: () => {},
    })
    void done.then(async (outcome) => {
      await this.afterInstall(tool, entry, outcome)
    })
    return { snapshot }
  }

  /**
   * Persist the completed installation and drop stale probes.
   *
   * The patch records the manifest's version and the promoted path, and nothing
   * else: a probe here would put a subprocess on the install path and would make
   * a successful installation depend on it starting. Stale probes are dropped so
   * the next `status` re-resolves the new root, which is where availability is
   * actually decided.
   */
  private async afterInstall(tool: ToolchainId, entry: ManifestEntry, outcome: InstallOutcome): Promise<void> {
    if (!outcome.ok || outcome.installPath === undefined) return
    this.probeCache.clear()
    const patch: ToolchainConfigPatch = tool === 'kicad'
      ? {
          kicadRoot: canonicalPath(outcome.installPath),
          kicadVersion: entry.version,
          kicadSource: 'download',
          kicadValidatedAt: this.now(),
        }
      : {
          solidcraftRoot: canonicalPath(outcome.installPath),
          solidcraftVersion: entry.version,
          solidcraftSource: 'download',
          solidcraftValidatedAt: this.now(),
        }
    await this.options.persist?.(patch)
  }

  /** One job's snapshot. */
  job(id: string): InstallJobSnapshot | undefined {
    return this.installer.snapshot(id)
  }

  /** Cancel one running job. */
  cancel(id: string): boolean {
    return this.installer.cancel(id)
  }

  /**
   * Open the native chooser for one tool.
   *
   * The plugin-owned file dialog answers first (it can filter to the expected
   * executable); when it is unavailable the Host's own native folder chooser
   * answers instead, so a native picker exists on every supported desktop.
   * @param tool - which toolchain the choice is for.
   * @param signal - request lifetime; abort dismisses the chooser.
   * @returns the picked path, a cancellation, or an unsupported notice.
   */
  async browse(tool: ToolchainId, signal?: AbortSignal): Promise<BrowseOutcome> {
    const request = {
      title: tool === 'kicad' ? 'Select kicad-cli' : 'Select SolidCraft',
      filters: TOOLCHAIN_FILTERS[tool],
    }
    const dialog = this.options.pickFile ?? pickFile
    const outcome = await dialog(request, {
      ...(signal === undefined ? {} : { signal }),
    })
    if (outcome.kind === 'picked') return { kind: 'picked', path: outcome.path, mechanism: outcome.mechanism }
    if (outcome.kind === 'cancelled') return { kind: 'cancelled', mechanism: outcome.mechanism }
    if (this.options.pickFolder !== undefined) {
      const folder = await this.options.pickFolder(request.title)
      if (folder !== null) return { kind: 'picked', path: folder, mechanism: 'dsh-directory-picker' }
      return { kind: 'cancelled', mechanism: 'dsh-directory-picker' }
    }
    return { kind: 'unsupported', message: outcome.message }
  }

  /**
   * Compact capability facts for the agent (§12.1 of the toolchain spec, §8 of
   * the 3D/SolidCraft task).
   *
   * Versions and availability only: an agent needs to know whether an export or
   * a hand-off is possible, not where the binary lives, and the tools resolve
   * the executable themselves from the same configuration. SolidCraft answers
   * per half — `guiLaunch` is "the document action can hand a file over",
   * `cliAvailable` is "a command can be run" — and lists the formats that are
   * verified inputs rather than the formats this product can preview.
   */
  async capabilities(): Promise<{
    readonly kicad: { readonly available: boolean; readonly version?: string }
    readonly solidcraft: {
      readonly available: boolean
      readonly version?: string
      /** GUI launch is possible: the executable is present in the configured root. */
      readonly guiLaunch: boolean
      /** The CLI is present and answered its version probe. */
      readonly cliAvailable: boolean
      /** Verified native inputs; never inferred from the document previewer. */
      readonly inputFormats: readonly string[]
    }
  }> {
    const [kicad, solidcraft] = await Promise.all([this.toolStatus('kicad'), this.toolStatus('solidcraft')])
    return {
      kicad: {
        available: kicad.state === 'configured',
        ...(kicad.version === undefined ? {} : { version: kicad.version }),
      },
      solidcraft: {
        available: solidcraft.state === 'configured',
        ...(solidcraft.version === undefined ? {} : { version: solidcraft.version }),
        guiLaunch: solidcraft.state === 'configured' && solidcraft.guiAvailable,
        cliAvailable: solidcraft.state === 'configured' && solidcraft.cliAvailable,
        inputFormats: SOLIDCRAFT_INPUT_FORMATS,
      },
    }
  }
}

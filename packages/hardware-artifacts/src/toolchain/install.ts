/**
 * Download → verify → extract → promote, as one cancellable job.
 *
 * Four stages, each with one authority: aria2c moves the bytes, SHA-256 decides
 * whether they are the published archive, 7-Zip decides whether the archive
 * unpacked, and the promotion step performs the one directory replacement.
 * Nothing is reported installed until all four agree, and every stage that
 * wrote something removes it again when a later one fails.
 *
 * Cancellation is a lifecycle, not a request. {@link ToolchainInstaller.cancel}
 * signals the job's `AbortSignal` and *leaves the job registered*; the run that
 * owns it keeps the registration until its own `finally` releases it, so a job
 * the user cancelled is never reported as finished while aria2 or 7-Zip is still
 * writing to disk, and a second install cannot start on top of the cleanup.
 *
 * @module @huaqiu/hardware-artifacts/toolchain/install
 */
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Aria2Error, controlFileOf, downloadArchive, partialArchivePath } from './aria2.js'
import type { ManifestEntry } from './manifest.js'
import { PromotionError, promoteInstallation, type PromotionDiagnostics } from './promote.js'
import { label, type ToolchainId } from './resolve.js'
import { commonDirectory, readZipDirectory, ZipError } from './zip.js'
import { SevenZipError, extractZipWith7za } from './sevenzip.js'

/** Stage a job is in; the first four are transient, the last three terminal. */
export type InstallPhase =
  | 'download'
  | 'verify'
  | 'extract'
  | 'promote'
  | 'done'
  | 'failed'
  | 'cancelled'

/** A stable error vocabulary for the UI, independent of Node's error text. */
export type InstallErrorCode =
  // The download stage (`toolchain/aria2.ts`): aria2 absent, or it exited
  // non-zero. Both are retryable — the partial archive is kept for the retry.
  | 'downloader-unavailable'
  | 'network'
  // The archive is not what the manifest published, or 7-Zip cannot unpack it.
  | 'checksum-mismatch'
  | 'invalid-zip'
  // The extraction stage (`toolchain/sevenzip.ts`): the packaged extractor is
  // missing, which is a packaging fault rather than a network problem.
  | 'extractor-unavailable'
  // The directory replacement step (`toolchain/promote.ts`): a destination held
  // open by another process, a concurrent install that won the race, or a lock
  // another process never released. All three are retryable by the user.
  | 'promotion-in-use'
  | 'promotion-conflict'
  | 'promotion-locked'
  | 'promotion-failed'
  | 'disk'
  | 'cancelled'
  | 'internal'

/** One job's observable state, as the UI polls it. */
export interface InstallJobSnapshot {
  readonly id: string
  readonly tool: ToolchainId
  readonly version: string
  readonly phase: InstallPhase
  /** Bytes received so far, when the stage reports bytes at all. */
  readonly received: number
  /** Total bytes when a reliable one is known. */
  readonly total?: number
  /** Whole-percent progress, as the downloader or extractor reported it. */
  readonly percent?: number
  /** Operator-facing line for the current stage. */
  readonly message: string
  readonly errorCode?: InstallErrorCode
  readonly error?: string
  /**
   * Structured detail for a failure the user may be able to clear themselves
   * (a directory held open, a concurrent install). Present for promotion
   * failures only.
   */
  readonly errorDetails?: PromotionDiagnostics
  /** Installation root the job registered, on success only. */
  readonly installPath?: string
  readonly startedAt: number
  readonly finishedAt?: number
}

/** How one job ended. */
export interface InstallOutcome {
  readonly ok: boolean
  /** Installation root promoted on success. */
  readonly installPath?: string
  /** Version the manifest asked for. */
  readonly version: string
  /**
   * Always false: an existing directory is replaced rather than reused, and the
   * toolchain resolver — not the installer — decides whether a configured tool
   * is usable. Kept so callers that read it keep compiling.
   */
  readonly reused: boolean
  readonly errorCode?: InstallErrorCode
  readonly error?: string
  /** Structured promotion detail, when the failure came from that step. */
  readonly errorDetails?: PromotionDiagnostics
}

/** What the manager supplies to one run. */
export interface InstallHooks {
  /** Receive each progress step (the manager fans it out to its status cache). */
  readonly onProgress?: (snapshot: InstallJobSnapshot) => void
}

/** Injectable boundaries, so the whole stage machine is testable. */
export interface InstallerOptions {
  /** Per-user toolchain root (`<DSH home>/toolchains`). */
  readonly root: string
  readonly now?: () => number
  /**
   * Resolve the packaged `aria2c.exe`.
   *
   * The Desktop package ships it beside `7za.exe`; a deployment without the
   * native-tool registry answers `undefined`, and an installation then fails
   * with an actionable error instead of downloading through some other route.
   */
  readonly resolveDownloader?: () => Promise<string | undefined>
  /**
   * Resolve the packaged 7-Zip console extractor (`7za.exe`).
   *
   * Extraction has no fallback: an installation without this executable reports
   * that, rather than silently switching to the slower built-in reader.
   */
  readonly resolveExtractor?: () => Promise<string | undefined>
  /** Report a degraded path (the downloader fell back to one connection). */
  readonly warn?: (message: string) => void
  /** Downloader implementation; injected by tests, defaults to {@link downloadArchive}. */
  readonly downloadWith?: typeof downloadArchive
  /** Extractor implementation; injected by tests, defaults to {@link extractZipWith7za}. */
  readonly extractWith7za?: typeof extractZipWith7za
  /** Stall budget for either helper process. */
  readonly stallTimeoutMs?: number
}

/** The stable vocabulary, as a runtime list so a thrown code can be recognised. */
const INSTALL_ERROR_CODES: readonly InstallErrorCode[] = [
  'downloader-unavailable', 'network', 'checksum-mismatch', 'invalid-zip', 'extractor-unavailable',
  'promotion-in-use', 'promotion-conflict', 'promotion-locked', 'promotion-failed',
  'disk', 'cancelled', 'internal',
]

/** Wrap a Node/helper failure into the job's stable vocabulary. */
function classify(error: unknown): { code: InstallErrorCode; message: string } {
  const message = error instanceof Error ? error.message : String(error)
  if (error instanceof Aria2Error) {
    if (error.code === 'cancelled') return { code: 'cancelled', message }
    if (error.code === 'unavailable') return { code: 'downloader-unavailable', message }
    return { code: 'network', message }
  }
  if (error instanceof SevenZipError) {
    if (error.code === 'cancelled') return { code: 'cancelled', message }
    if (error.code === 'unavailable') return { code: 'extractor-unavailable', message }
    return { code: 'invalid-zip', message }
  }
  if (error instanceof ZipError) return { code: 'invalid-zip', message }
  const declared = (error as { code?: unknown } | null)?.code
  if (typeof declared === 'string' && INSTALL_ERROR_CODES.includes(declared as InstallErrorCode)) {
    return { code: declared as InstallErrorCode, message }
  }
  if (declared === 'ENOSPC' || declared === 'EDQUOT') return { code: 'disk', message: 'not enough free disk space' }
  if (declared === 'ABORT_ERR') return { code: 'cancelled', message: 'the operation was cancelled' }
  return { code: 'internal', message }
}

/** The error a cancelled run throws, so every stage reports the same way. */
function cancellation(): Error {
  return Object.assign(new Error('the installation was cancelled'), { code: 'cancelled' })
}

/**
 * Runs one install at a time per tool, and reports it as a snapshot.
 *
 * Job identity is the tool: a second request while one is running joins the
 * running job instead of starting a competing one (§14.4).
 */
export class ToolchainInstaller {
  private readonly jobs = new Map<string, InstallJobSnapshot>()
  private readonly running = new Map<ToolchainId, { id: string; controller: AbortController }>()
  private readonly root: string
  private readonly now: () => number
  private sequence = 0

  constructor(private readonly options: InstallerOptions) {
    this.root = options.root
    this.now = options.now ?? (() => Date.now())
  }

  /** One job's current snapshot. */
  snapshot(id: string): InstallJobSnapshot | undefined {
    return this.jobs.get(id)
  }

  /** The job currently running for one tool, if any. */
  activeFor(tool: ToolchainId): InstallJobSnapshot | undefined {
    const entry = this.running.get(tool)
    return entry === undefined ? undefined : this.jobs.get(entry.id)
  }

  /**
   * Every job still doing work, whoever started it.
   *
   * The Host is the one owner of provisioning, but two renderers can watch it
   * (`docs/tasks/dedicated-window.md` §5): the workspace and the dedicated setup
   * window. A window that did not start a run has no id to ask about, so the
   * status poll includes these unconditionally — progress must not depend on
   * which window happens to own the download.
   * @returns snapshots of the running jobs, one per tool.
   */
  active(): readonly InstallJobSnapshot[] {
    return [...this.running.values()]
      .map(entry => this.jobs.get(entry.id))
      .filter((job): job is InstallJobSnapshot => job !== undefined)
  }

  /**
   * Ask one job to stop.
   *
   * The entry stays registered: the run that owns it removes it from `running`
   * once aria2 or 7-Zip has actually exited and the cleanup has finished. A
   * caller that cancels twice, or cancels a job that already terminated, gets
   * `false` — nothing is signalled, and nothing is deleted.
   * @param id - job to cancel.
   * @returns true when a running job was signalled.
   */
  cancel(id: string): boolean {
    for (const entry of this.running.values()) {
      if (entry.id !== id) continue
      entry.controller.abort()
      return true
    }
    return false
  }

  /**
   * Start (or join) the install of one manifest entry.
   * @param tool - which toolchain.
   * @param entry - validated manifest entry to install.
   * @param hooks - progress callback.
   * @returns the job's initial snapshot and the promise that settles it.
   */
  start(
    tool: ToolchainId,
    entry: ManifestEntry,
    hooks: InstallHooks,
  ): { readonly snapshot: InstallJobSnapshot; readonly done: Promise<InstallOutcome> } {
    const active = this.running.get(tool)
    if (active !== undefined) {
      const snapshot = this.jobs.get(active.id) as InstallJobSnapshot
      return { snapshot, done: Promise.resolve({ ok: false, version: snapshot.version, reused: false, errorCode: 'internal', error: 'another installation is already running' }) }
    }
    this.sequence += 1
    const id = `${tool}-${this.now()}-${this.sequence}`
    const controller = new AbortController()
    this.running.set(tool, { id, controller })
    const initial: InstallJobSnapshot = {
      id, tool, version: entry.version, phase: 'download', received: 0,
      message: `Downloading ${label(tool)} ${entry.version}`, startedAt: this.now(),
    }
    this.jobs.set(id, initial)
    const done = this.run(id, tool, entry, controller, hooks)
    return { snapshot: this.jobs.get(id) as InstallJobSnapshot, done }
  }

  /** Emit one snapshot and keep it as the job's latest state. */
  private publish(snapshot: InstallJobSnapshot, hooks: InstallHooks): void {
    this.jobs.set(snapshot.id, snapshot)
    hooks.onProgress?.(snapshot)
  }

  /**
   * Advance one job to a transient stage.
   *
   * Progress is only ever the number a helper printed: aria2's percentage while
   * it downloads, 7-Zip's while it extracts. `verify` and `promote` are
   * deliberately indeterminate — the UI shows a spinner, not a lie.
   */
  private stage(
    id: string,
    tool: ToolchainId,
    version: string,
    phase: InstallPhase,
    message: string,
    progress: { percent?: number } = {},
    hooks?: InstallHooks,
  ): InstallJobSnapshot {
    const startedAt = this.jobs.get(id)?.startedAt ?? this.now()
    const snapshot: InstallJobSnapshot = {
      id, tool, version, phase, received: 0, message, startedAt,
      ...(progress.percent === undefined ? {} : { percent: Math.max(0, Math.min(100, Math.round(progress.percent))) }),
    }
    this.jobs.set(id, snapshot)
    if (hooks !== undefined) hooks.onProgress?.(snapshot)
    return snapshot
  }

  /** Throw the cancellation error when the job's signal is down. */
  private throwIfCancelled(signal: AbortSignal): void {
    if (signal.aborted) throw cancellation()
  }

  /** The whole stage machine for one job. */
  private async run(
    id: string,
    tool: ToolchainId,
    entry: ManifestEntry,
    controller: AbortController,
    hooks: InstallHooks,
  ): Promise<InstallOutcome> {
    const { signal } = controller
    const tempRoot = join(this.root, '.tmp')
    const stagingRoot = join(this.root, '.staging')
    const trashRoot = join(this.root, '.trash')
    // Named per tool@version rather than per job: a promotion that failed because
    // a previous copy was still running keeps its verified archive, so the retry
    // the error asks for does not download 800 MB again (§6).
    const archivePath = join(tempRoot, `${tool}-${entry.version}.zip`)
    const partialPath = partialArchivePath(tempRoot, `${tool}-${entry.version}`, entry.sha256)
    const stagingPath = join(stagingRoot, `${tool}-${entry.version}`)
    const finalPath = join(this.root, tool, entry.version)
    let phase: InstallPhase = 'download'
    let keepStaging = false
    try {
      await mkdir(tempRoot, { recursive: true })
      await mkdir(stagingRoot, { recursive: true })
      await mkdir(join(this.root, tool), { recursive: true })

      await this.obtainArchive({
        id, tool, entry, archivePath, partialPath, signal, hooks,
        onPhase: (next) => { phase = next },
      })
      this.throwIfCancelled(signal)

      phase = 'extract'
      this.stage(id, tool, entry.version, 'extract', `Extracting ${label(tool)} ${entry.version}`, {}, hooks)
      await this.unpack(id, tool, entry.version, { archivePath, stagingPath, signal, hooks })
      this.throwIfCancelled(signal)

      phase = 'promote'
      this.stage(id, tool, entry.version, 'promote', 'Installing', {}, hooks)
      const promoted = await promoteInstallation({
        root: this.root,
        tool,
        version: entry.version,
        displayName: label(tool),
        stagingPath,
        finalPath,
        trashRoot,
        jobId: id,
        signal,
      })

      await rm(archivePath, { force: true }).catch(() => {})
      await rm(partialPath, { force: true }).catch(() => {})
      await rm(controlFileOf(partialPath), { force: true }).catch(() => {})
      await rm(stagingPath, { recursive: true, force: true }).catch(() => {})
      const installed: InstallJobSnapshot = {
        ...(this.jobs.get(id) as InstallJobSnapshot),
        phase: 'done',
        message: `${label(tool)} ${entry.version} installed`,
        installPath: promoted.installPath,
        received: 0,
        percent: 100,
      }
      this.publish(installed, hooks)
      return { ok: true, installPath: promoted.installPath, version: entry.version, reused: false }
    } catch (error) {
      const cancelled = signal.aborted || (error as { code?: unknown } | null)?.code === 'cancelled'
      const failure = classify(error)
      const details = error instanceof PromotionError ? error.diagnostics : undefined
      // A promotion blocked by a busy destination is not a bad archive: keep both
      // the extracted tree and the verified download for the retry (§6).
      keepStaging = error instanceof PromotionError && error.keepStaging
      await this.cleanUpAfterFailure({ phase, cancelled, partialPath, archivePath, stagingPath, keepStaging })
      const terminalPhase: InstallPhase = cancelled ? 'cancelled' : 'failed'
      const message = cancelled ? 'Installation cancelled' : `${label(tool)} could not be installed: ${failure.message}`
      const terminal: InstallJobSnapshot = {
        id, tool, version: entry.version, phase: terminalPhase, received: 0, message,
        errorCode: cancelled ? 'cancelled' : failure.code, error: message,
        ...(details === undefined ? {} : { errorDetails: details }),
        startedAt: this.jobs.get(id)?.startedAt ?? this.now(), finishedAt: this.now(),
      }
      this.publish(terminal, hooks)
      return {
        ok: false, version: entry.version, reused: false,
        errorCode: terminal.errorCode, error: message,
        ...(details === undefined ? {} : { errorDetails: details }),
      }
    } finally {
      // Only this run may release its own registration: an older job's `finally`
      // must never delete a newer job registered for the same tool.
      const current = this.running.get(tool)
      if (current?.id === id) this.running.delete(tool)
      const snapshot = this.jobs.get(id)
      if (snapshot !== undefined && (snapshot.phase === 'done' || snapshot.phase === 'failed' || snapshot.phase === 'cancelled')) {
        this.jobs.set(id, { ...snapshot, finishedAt: snapshot.finishedAt ?? this.now() })
      }
    }
  }

  /**
   * Remove what a failed run wrote, keeping exactly what a retry can use.
   *
   * The rules follow the stage that failed (§6, "retry preservation"):
   *   - a cancelled or failed **download** keeps the partial file and aria2's
   *     control file, so the retry resumes instead of restarting;
   *   - a rejected **download** (checksum) keeps nothing: those bytes are wrong;
   *   - a verified archive survives an extraction or promotion failure;
   *   - a staging tree survives only when the promotion said it should, because
   *     nothing else proves the extraction finished.
   */
  private async cleanUpAfterFailure(options: {
    readonly phase: InstallPhase
    readonly cancelled: boolean
    readonly partialPath: string
    readonly archivePath: string
    readonly stagingPath: string
    readonly keepStaging: boolean
  }): Promise<void> {
    const { phase, cancelled, partialPath, archivePath, stagingPath, keepStaging } = options
    const keepPartial = cancelled && phase === 'download'
    if (!keepPartial) {
      await rm(partialPath, { force: true }).catch(() => {})
      await rm(controlFileOf(partialPath), { force: true }).catch(() => {})
    }
    if (!keepStaging) await rm(stagingPath, { recursive: true, force: true }).catch(() => {})
  }

  /**
   * Produce the verified archive, downloading it only when that is necessary.
   *
   * A complete archive from an earlier run whose digest still matches the
   * manifest is reused; otherwise aria2 fills a partial file that carries the
   * digest in its name (so a changed release cannot resume onto stale bytes),
   * and Node streams the finished file through SHA-256 — no progress, just a
   * verdict. Only a verified archive is renamed into place, so nothing that
   * failed the check is ever visible under the name extraction reads.
   */
  private async obtainArchive(options: {
    readonly id: string
    readonly tool: ToolchainId
    readonly entry: ManifestEntry
    readonly archivePath: string
    readonly partialPath: string
    readonly signal: AbortSignal
    readonly hooks: InstallHooks
    readonly onPhase: (phase: InstallPhase) => void
  }): Promise<void> {
    const { id, tool, entry, archivePath, partialPath, signal, hooks, onPhase } = options
    const expected = entry.sha256.toLowerCase()
    onPhase('download')
    if (await this.matchesDigest(archivePath, expected, signal)) {
      // A retry after a failed extraction or a blocked promotion: the bytes were
      // already proven, so only the verdict is restated.
      onPhase('verify')
      this.stage(id, tool, entry.version, 'verify', 'Using the verified download', {}, hooks)
      return
    }
    const executable = await this.downloader()
    if (executable === undefined) {
      throw Object.assign(new Error(
        'the packaged aria2c downloader is not available in this build, so the archive cannot be fetched. '
        + 'Install a Desktop build that carries native tools, or configure the toolchain path manually.',
      ), { code: 'downloader-unavailable' })
    }
    const download = this.options.downloadWith ?? downloadArchive
    this.stage(id, tool, entry.version, 'download', `Downloading ${label(tool)} ${entry.version}`, {}, hooks)
    await download({
      executable,
      url: entry.url,
      destination: partialPath,
      signal,
      ...(this.options.stallTimeoutMs === undefined ? {} : { stallTimeoutMs: this.options.stallTimeoutMs }),
      onProgress: (percent) => {
        this.stage(id, tool, entry.version, 'download', `Downloading ${String(percent)}%`, { percent }, hooks)
      },
      onFallback: (reason) => {
        this.warn(`hardware-artifacts: ${label(tool)} ${entry.version} fell back to one connection (${reason})`)
      },
    })
    this.throwIfCancelled(signal)

    onPhase('verify')
    this.stage(id, tool, entry.version, 'verify', 'Verifying the download', {}, hooks)
    const digest = await this.digestArchive(partialPath, signal)
    this.throwIfCancelled(signal)
    if (digest !== expected) {
      await rm(partialPath, { force: true }).catch(() => {})
      await rm(controlFileOf(partialPath), { force: true }).catch(() => {})
      await rm(archivePath, { force: true }).catch(() => {})
      throw Object.assign(new Error('the download does not match the published SHA-256'), { code: 'checksum-mismatch' })
    }
    if ((await stat(partialPath)).size === 0) {
      await rm(partialPath, { force: true }).catch(() => {})
      throw Object.assign(new Error('the downloaded archive is empty'), { code: 'invalid-zip' })
    }
    // Rename last: extraction never sees a name that points at unverified bytes.
    await rm(archivePath, { force: true }).catch(() => {})
    await rename(partialPath, archivePath)
    await rm(controlFileOf(partialPath), { force: true }).catch(() => {})
  }

  /**
   * Unpack the verified archive into the staging directory.
   *
   * The archive reader is used for exactly one thing here — the wrapper
   * directory the vendor distributions carry — and the extraction itself is
   * 7-Zip's: its percentage is the progress, its exit code is the verdict, and
   * it validates CRC32 as it writes.
   */
  private async unpack(
    id: string,
    tool: ToolchainId,
    version: string,
    options: {
      readonly archivePath: string
      readonly stagingPath: string
      readonly signal: AbortSignal
      readonly hooks: InstallHooks
    },
  ): Promise<void> {
    const { archivePath, stagingPath, signal, hooks } = options
    const executable = await this.extractor()
    if (executable === undefined) {
      throw Object.assign(new Error(
        'the packaged 7-Zip extractor (7za.exe) is not available in this build, so the archive cannot be unpacked. '
        + 'Install a Desktop build that carries native tools, or configure the toolchain path manually.',
      ), { code: 'extractor-unavailable' })
    }
    this.throwIfCancelled(signal)
    const directory = await readZipDirectory(archivePath)
    const prefix = commonDirectory(directory)
    this.throwIfCancelled(signal)
    const extract = this.options.extractWith7za ?? extractZipWith7za
    await extract({
      executable,
      archivePath,
      targetDir: stagingPath,
      ...(prefix === undefined ? {} : { stripPrefix: prefix }),
      signal,
      ...(this.options.stallTimeoutMs === undefined ? {} : { stallTimeoutMs: this.options.stallTimeoutMs }),
      onProgress: (percent) => {
        this.stage(id, tool, version, 'extract', `Extracting ${String(percent)}%`, { percent }, hooks)
      },
    })
  }

  /** The packaged downloader, when this deployment has one. */
  private async downloader(): Promise<string | undefined> {
    return this.resolveTool(this.options.resolveDownloader, 'aria2c')
  }

  /** The packaged extractor, when this deployment has one. */
  private async extractor(): Promise<string | undefined> {
    return this.resolveTool(this.options.resolveExtractor, '7za')
  }

  /**
   * Ask the Host for one packaged executable.
   *
   * A resolver that throws is a Host fault, not a reason to guess a path: the
   * caller reports the tool as unavailable and the installation explains itself.
   */
  private async resolveTool(resolve: (() => Promise<string | undefined>) | undefined, name: string): Promise<string | undefined> {
    if (resolve === undefined) return undefined
    try {
      const path = await resolve()
      return typeof path === 'string' && path !== '' ? path : undefined
    } catch (error) {
      this.warn(`hardware-artifacts: ${name} discovery failed (${error instanceof Error ? error.message : String(error)})`)
      return undefined
    }
  }

  /** Report a degraded path; never a failure. */
  private warn(message: string): void {
    const sink = this.options.warn ?? ((text: string) => { console.warn(text) })
    sink(message)
  }

  /**
   * SHA-256 of a file, streamed and cancellable.
   *
   * One pass, fixed memory, and an abort destroys the read stream instead of
   * waiting out a 840 MB hash — the UI asked to stop, so it stops.
   */
  private async digestArchive(path: string, signal: AbortSignal): Promise<string> {
    this.throwIfCancelled(signal)
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    const abort = (): void => {
      stream.destroy(Object.assign(new Error('the checksum was cancelled'), { code: 'cancelled' }))
    }
    signal.addEventListener('abort', abort)
    try {
      for await (const chunk of stream) {
        this.throwIfCancelled(signal)
        hash.update(chunk as Buffer)
      }
    } finally {
      signal.removeEventListener('abort', abort)
      stream.destroy()
    }
    return hash.digest('hex')
  }

  /** Whether a file on disk is the archive the manifest describes. */
  private async matchesDigest(path: string, expected: string, signal: AbortSignal): Promise<boolean> {
    if (!existsSync(path)) return false
    try {
      return await this.digestArchive(path, signal) === expected
    } catch (error) {
      // A cancel is the caller's decision; a read error just means "not usable".
      if (signal.aborted) throw error
      return false
    }
  }
}
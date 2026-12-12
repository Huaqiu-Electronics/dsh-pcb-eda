/**
 * Download → verify → extract → validate → promote, as one cancellable job.
 *
 * The order of the stages *is* the safety property (§8.5): nothing is reported
 * installed until a checksum matched the manifest entry and the extracted
 * executables answered a version probe, and a failure at any stage removes what
 * that stage wrote. Every stage is host-side and asynchronous, so the browser
 * only ever polls progress (§7.5).
 *
 * @module @huaqiu/hardware-artifacts/toolchain/install
 */
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ManifestEntry } from './manifest.js'
import { PromotionError, promoteInstallation, type PromotionDiagnostics } from './promote.js'
import { label, type ToolchainId } from './resolve.js'
import { commonDirectory, extractZip, readZipDirectory, ZipError, type ZipDirectory } from './zip.js'
import { SevenZipError, extractZipWith7za } from './sevenzip.js'

/** Stage a job is in; the first five are transient, the last three terminal. */
export type InstallPhase =
  | 'download'
  | 'verify'
  | 'extract'
  | 'layout'
  | 'promote'
  | 'done'
  | 'failed'
  | 'cancelled'

/** A stable error vocabulary for the UI, independent of Node's error text. */
export type InstallErrorCode =
  | 'http'
  | 'network'
  | 'checksum-mismatch'
  | 'invalid-zip'
  | 'unsafe-entry'
  | 'archive-too-large'
  | 'unsupported-compression'
  | 'unsupported-zip64'
  | 'duplicate-entry'
  | 'layout'
  | 'validation'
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
  /** Bytes received so far (download), or written so far (extract). */
  readonly received: number
  /** Total bytes when the server or the archive declared a reliable one. */
  readonly total?: number
  /** Whole-percent progress, present only when `total` is known. */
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
  /** Installation root promoted (or reused) on success. */
  readonly installPath?: string
  /** Version the manifest asked for. */
  readonly version: string
  /** True when an already-installed, valid copy satisfied the request (§8.6). */
  readonly reused: boolean
  readonly errorCode?: InstallErrorCode
  readonly error?: string
  /** Structured promotion detail, when the failure came from that step. */
  readonly errorDetails?: PromotionDiagnostics
}

/** What the manager supplies to one run. */
export interface InstallHooks {
  /**
   * Validate the extracted/promoted installation before it may be registered.
   * @param installPath - candidate installation root.
   * @returns whether it is usable, with the reason when it is not.
   */
  readonly validate: (installPath: string) => Promise<{ readonly ok: boolean; readonly error?: string }>
  /** Receive each progress step (the manager fans it out to its status cache). */
  readonly onProgress?: (snapshot: InstallJobSnapshot) => void
}

/** Injectable boundaries, so the whole stage machine is testable. */
export interface InstallerOptions {
  /** Per-user toolchain root (`<DSH home>/toolchains`). */
  readonly root: string
  readonly fetchImpl?: typeof fetch
  /** Abort the download stage after this long without a byte. */
  readonly idleTimeoutMs?: number
  readonly now?: () => number
  readonly idPrefix?: string
  /**
   * Resolve the packaged 7-Zip console extractor.
   *
   * Windows is the supported platform and the Desktop package ships `7za.exe`
   * beside `app.asar`; when this returns a path the archive is unpacked by it and
   * the built-in ZIP reader stays the fallback (see `./sevenzip.ts`). A deployment
   * without the tool answers `undefined`, which is the normal state for DSH Server
   * and DSH Web rather than an error.
   */
  readonly resolveExtractor?: () => Promise<string | undefined>
  /** Report a degraded path (the fast extractor declined); defaults to `console.warn`. */
  readonly warn?: (message: string) => void
  /** Fast-path implementation; injected by tests, defaults to `extractZipWith7za`. */
  readonly extractWith7za?: typeof extractZipWith7za
}

/** The primary file an installation must contain, per distribution (§8.2/§8.3). */
export function expectedLayout(tool: ToolchainId, platform: NodeJS.Platform = process.platform): string[] {
  const exe = platform === 'win32' ? '.exe' : ''
  if (tool === 'kicad') {
    return platform === 'darwin'
      ? ['KiCad.app/Contents/MacOS/kicad-cli']
      : [join('bin', `kicad-cli${exe}`)]
  }
  return [`solidcraft${exe}`]
}

/** Marks a staging tree as fully extracted and layout-checked. */
const RESUME_MARKER = '.dsh-extract-complete'

/** The stable vocabulary, as a runtime list so a thrown code can be recognised. */
const INSTALL_ERROR_CODES: readonly InstallErrorCode[] = [
  'http', 'network', 'checksum-mismatch', 'invalid-zip', 'unsafe-entry', 'archive-too-large',
  'unsupported-compression', 'unsupported-zip64', 'duplicate-entry', 'layout', 'validation',
  'promotion-in-use', 'promotion-conflict', 'promotion-locked', 'promotion-failed',
  'disk', 'cancelled', 'internal',
]

/** Wrap a Node/unknown failure into the job's stable vocabulary. */
function classify(error: unknown): { code: InstallErrorCode; message: string } {
  const declared = (error as { code?: unknown } | null)?.code
  if (typeof declared === 'string' && INSTALL_ERROR_CODES.includes(declared as InstallErrorCode)) {
    return { code: declared as InstallErrorCode, message: error instanceof Error ? error.message : String(error) }
  }
  if (error instanceof ZipError) {
    return { code: 'invalid-zip', message: error.message }
  }
  if (typeof declared === 'string') {
    if (declared === 'ENOSPC' || declared === 'EDQUOT') return { code: 'disk', message: 'not enough free disk space' }
    if (declared === 'ABORT_ERR') return { code: 'cancelled', message: 'the download was cancelled' }
  }
  return { code: 'internal', message: error instanceof Error ? error.message : String(error) }
}

/**
 * Runs one download/install at a time per tool, and reports it as a snapshot.
 *
 * Job identity is the tool: a second request while one is running joins the
 * running job instead of starting a competing one (§14.4).
 */
export class ToolchainInstaller {
  private readonly jobs = new Map<string, InstallJobSnapshot>()
  private readonly running = new Map<ToolchainId, { id: string; controller: AbortController }>()
  private readonly root: string
  private readonly fetchImpl: typeof fetch
  private readonly idleTimeoutMs: number
  private readonly now: () => number
  private sequence = 0

  constructor(private readonly options: InstallerOptions) {
    this.root = options.root
    this.fetchImpl = options.fetchImpl ?? fetch
    this.idleTimeoutMs = options.idleTimeoutMs ?? 30_000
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
   * Cancel one job.
   * @param id - job to cancel.
   * @returns true when a running job was signalled.
   */
  cancel(id: string): boolean {
    for (const [tool, entry] of this.running) {
      if (entry.id !== id) continue
      entry.controller.abort()
      this.running.delete(tool)
      return true
    }
    return false
  }

  /**
   * Start (or join) the install of one manifest entry.
   * @param tool - which toolchain.
   * @param entry - validated manifest entry to install.
   * @param hooks - validation and progress callbacks.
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

  /** Advance one job to a transient stage. */
  private stage(
    id: string,
    tool: ToolchainId,
    version: string,
    phase: InstallPhase,
    message: string,
    progress: { received?: number; total?: number } = {},
    hooks?: InstallHooks,
  ): InstallJobSnapshot {
    const startedAt = this.jobs.get(id)?.startedAt ?? this.now()
    const received = progress.received ?? 0
    const total = progress.total
    const snapshot: InstallJobSnapshot = {
      id, tool, version, phase, received, message, startedAt,
      ...(total === undefined ? {} : { total, percent: total === 0 ? 100 : Math.min(100, Math.round((received / total) * 100)) }),
    }
    this.jobs.set(id, snapshot)
    if (hooks !== undefined) hooks.onProgress?.(snapshot)
    return snapshot
  }

  /** The whole stage machine for one job. */
  private async run(
    id: string,
    tool: ToolchainId,
    entry: ManifestEntry,
    controller: AbortController,
    hooks: InstallHooks,
  ): Promise<InstallOutcome> {
    const tempRoot = join(this.root, '.tmp')
    const stagingRoot = join(this.root, '.staging')
    const trashRoot = join(this.root, '.trash')
    // Named per tool@version rather than per job: a promotion that failed because
    // a previous copy was still running keeps its extracted tree and its verified
    // archive, so the retry the error asks for resumes instead of downloading
    // 800 MB again (§8.4, §8.5).
    const archivePath = join(tempRoot, `${tool}-${entry.version}.zip`)
    const stagingPath = join(stagingRoot, `${tool}-${entry.version}`)
    const resumeMarkerPath = join(stagingPath, RESUME_MARKER)
    const finalPath = join(this.root, tool, entry.version)
    let keepStaging = false
    try {
      await mkdir(tempRoot, { recursive: true })
      await mkdir(stagingRoot, { recursive: true })
      await mkdir(join(this.root, tool), { recursive: true })

      // §8.6: an already-installed, valid copy of the requested version is
      // reused rather than downloaded again.
      if (existsSync(finalPath) && (await hooks.validate(finalPath)).ok) {
        this.stage(id, tool, entry.version, 'done', `${label(tool)} ${entry.version} is already installed`, {}, hooks)
        this.jobs.set(id, { ...(this.jobs.get(id) as InstallJobSnapshot), installPath: finalPath })
        return { ok: true, installPath: finalPath, version: entry.version, reused: true }
      }

      const resumable = await this.resumeStaging(stagingPath, resumeMarkerPath, entry, tool)
      if (resumable) {
        // The previous run verified this archive and extracted it completely;
        // only the directory replacement failed.
        this.stage(id, tool, entry.version, 'extract', `Resuming the ${label(tool)} ${entry.version} installation`, { received: 1, total: 1 }, hooks)
      } else {
        this.stage(id, tool, entry.version, 'download', `Downloading ${label(tool)} ${entry.version}`, {}, hooks)
        const cached = await this.verifiedArchive(archivePath, entry.sha256)
        const digest = cached ?? await this.download(id, tool, entry, archivePath, controller, hooks)

        this.stage(id, tool, entry.version, 'verify', 'Verifying the download', {}, hooks)
        if (digest !== entry.sha256.toLowerCase()) {
          throw Object.assign(new Error('the download does not match the published SHA-256'), { code: 'checksum-mismatch' })
        }
        // The manifest's size is not declared, so the archive's own size is the
        // only "complete download" signal available (§7.5).
        const archiveBytes = (await stat(archivePath)).size
        if (archiveBytes === 0) throw Object.assign(new Error('the downloaded archive is empty'), { code: 'invalid-zip' })

        this.stage(id, tool, entry.version, 'extract', 'Extracting', { received: 0 }, hooks)
        const directory = await readZipDirectory(archivePath)
        const prefix = commonDirectory(directory)
        await this.unpack(id, tool, entry.version, {
          archivePath,
          stagingPath,
          directory,
          ...(prefix === undefined ? {} : { prefix }),
          signal: controller.signal,
          hooks,
        })

        this.stage(id, tool, entry.version, 'layout', 'Checking the installation layout', {}, hooks)
        for (const relative of expectedLayout(tool)) {
          if (!existsSync(join(stagingPath, relative))) {
            throw Object.assign(new Error(`the archive is missing ${relative}`), { code: 'layout' })
          }
        }
        // Only a fully extracted, layout-checked tree may be resumed, and only
        // for the archive whose digest produced it.
        await writeFile(resumeMarkerPath, JSON.stringify({ version: entry.version, sha256: entry.sha256.toLowerCase() }), 'utf8')
      }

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
        validate: hooks.validate,
        signal: controller.signal,
      })

      await rm(archivePath, { force: true }).catch(() => {})
      // A promotion that found a valid copy (`reused`) leaves the staging tree
      // behind, since it never renamed it.
      await rm(stagingPath, { recursive: true, force: true }).catch(() => {})
      this.jobs.set(id, { ...(this.jobs.get(id) as InstallJobSnapshot), phase: 'done', message: `${label(tool)} ${entry.version} installed`, installPath: promoted.installPath, received: 1, total: 1 })
      hooks.onProgress?.(this.jobs.get(id) as InstallJobSnapshot)
      return { ok: true, installPath: promoted.installPath, version: entry.version, reused: promoted.reused }
    } catch (error) {
      const cancelled = controller.signal.aborted || (error as { code?: unknown } | null)?.code === 'cancelled'
      const failure = classify(error)
      const details = error instanceof PromotionError ? error.diagnostics : undefined
      // A promotion blocked by a busy destination is not a bad archive: keep both
      // the extracted tree and the verified download for the retry (§8.4).
      keepStaging = error instanceof PromotionError && error.keepStaging
      if (!keepStaging) await rm(stagingPath, { recursive: true, force: true }).catch(() => {})
      if (!keepStaging) await rm(archivePath, { force: true, maxRetries: 2 }).catch(() => {})
      const phase: InstallPhase = cancelled ? 'cancelled' : 'failed'
      const message = cancelled ? 'Installation cancelled' : `${label(tool)} could not be installed: ${failure.message}`
      this.jobs.set(id, {
        id, tool, version: entry.version, phase, received: 0, message,
        errorCode: cancelled ? 'cancelled' : failure.code, error: message,
        ...(details === undefined ? {} : { errorDetails: details }),
        startedAt: this.jobs.get(id)?.startedAt ?? this.now(), finishedAt: this.now(),
      })
      hooks.onProgress?.(this.jobs.get(id) as InstallJobSnapshot)
      return {
        ok: false, version: entry.version, reused: false,
        errorCode: cancelled ? 'cancelled' : failure.code, error: message,
        ...(details === undefined ? {} : { errorDetails: details }),
      }
    } finally {
      this.running.delete(tool)
      const snapshot = this.jobs.get(id)
      if (snapshot !== undefined && (snapshot.phase === 'done' || snapshot.phase === 'failed' || snapshot.phase === 'cancelled')) {
        this.jobs.set(id, { ...snapshot, finishedAt: snapshot.finishedAt ?? this.now() })
      }
    }
  }

  /**
   * Unpack one verified archive into the staging directory.
   *
   * Two extractors, one contract: the packaged `7za.exe` when this deployment has
   * one (Windows Desktop), the built-in reader otherwise or whenever the fast path
   * declines. A decline is never fatal — `zip.ts` reads the same archive — but it
   * is reported, because the slow path is the one a user notices.
   * @param id - job id, for progress.
   * @param tool - toolchain being installed.
   * @param version - version being installed.
   * @param options - archive, staging directory, table of contents and cancel signal.
   */
  private async unpack(
    id: string,
    tool: ToolchainId,
    version: string,
    options: {
      readonly archivePath: string
      readonly stagingPath: string
      readonly directory: ZipDirectory
      readonly prefix?: string
      readonly signal: AbortSignal
      readonly hooks: InstallHooks
    },
  ): Promise<void> {
    const { archivePath, stagingPath, directory, prefix, signal, hooks } = options
    const total = directory.totalUncompressed
    const report = (message: string, received: number): void => {
      this.stage(id, tool, version, 'extract', message, { received, total }, hooks)
    }
    const executable = await this.extractor()
    if (executable !== undefined) {
      const extractWith7za = this.options.extractWith7za ?? extractZipWith7za
      try {
        await extractWith7za({
          executable,
          archivePath,
          targetDir: stagingPath,
          directory,
          ...(prefix === undefined ? {} : { stripPrefix: prefix }),
          signal,
          onProgress: (percent) => { report(`Extracting ${String(percent)}%`, Math.round((percent / 100) * total)) },
        })
        return
      } catch (error) {
        // A cancel is the caller's decision, not a reason to start a long second try.
        if (error instanceof SevenZipError && error.code === 'cancelled') throw error
        this.warn(`hardware-artifacts: 7za could not unpack ${label(tool)} ${version} `
          + `(${error instanceof Error ? error.message : String(error)}); using the built-in ZIP reader`)
        await rm(stagingPath, { recursive: true, force: true })
      }
    }
    await mkdir(stagingPath, { recursive: true })
    await extractZip(archivePath, stagingPath, {
      ...(prefix === undefined ? {} : { stripPrefix: prefix }),
      directory,
      signal,
      ...(hooks.onProgress === undefined ? {} : {
        onProgress: (progress) => {
          report(
            `Extracting ${String(progress.entries)}/${String(progress.totalEntries)} files`,
            progress.written,
          )
        },
      }),
    })
  }

  /** The packaged extractor, when this deployment has one. */
  private async extractor(): Promise<string | undefined> {
    if (this.options.resolveExtractor === undefined) return undefined
    try {
      const path = await this.options.resolveExtractor()
      return typeof path === 'string' && path !== '' ? path : undefined
    } catch (error) {
      this.warn('hardware-artifacts: 7za discovery failed '
        + `(${error instanceof Error ? error.message : String(error)}); using the built-in ZIP reader`)
      return undefined
    }
  }

  /** Report a degraded path; never a failure. */
  private warn(message: string): void {
    const sink = this.options.warn ?? ((text: string) => { console.warn(text) })
    sink(message)
  }

  /**
   * May this job skip the download and the extraction?
   *
   * Only when a previous run left a *complete* tree for exactly this archive:
   * the marker records the digest the extraction was verified against, and the
   * layout is re-checked so a half-deleted directory is never promoted.
   * @returns true when the existing staging tree can be promoted as it stands.
   */
  private async resumeStaging(
    stagingPath: string,
    markerPath: string,
    entry: ManifestEntry,
    tool: ToolchainId,
  ): Promise<boolean> {
    try {
      const marker: unknown = JSON.parse(await readFile(markerPath, 'utf8'))
      if (typeof marker !== 'object' || marker === null) return false
      const recorded = marker as { readonly version?: unknown; readonly sha256?: unknown }
      if (recorded.version !== entry.version || recorded.sha256 !== entry.sha256.toLowerCase()) return false
    } catch {
      return false
    }
    return expectedLayout(tool).every(relative => existsSync(join(stagingPath, relative)))
  }

  /**
   * The digest of an archive an earlier run already downloaded and verified.
   *
   * A retry after a blocked promotion must not re-download a vendor archive just
   * to reach the same checksum stage.
   * @returns the SHA-256 when the cached archive matches the manifest, else
   *   `undefined` so the caller downloads again.
   */
  private async verifiedArchive(archivePath: string, expected: string): Promise<string | undefined> {
    if (!existsSync(archivePath)) return undefined
    try {
      const hash = createHash('sha256')
      for await (const chunk of createReadStream(archivePath)) hash.update(chunk as Buffer)
      const digest = hash.digest('hex')
      return digest === expected.toLowerCase() ? digest : undefined
    } catch {
      return undefined
    }
  }

  /** Stream one archive to disk, hashing as it arrives. */
  private async download(
    id: string,
    tool: ToolchainId,
    entry: ManifestEntry,
    archivePath: string,
    controller: AbortController,
    hooks: InstallHooks,
  ): Promise<string> {
    const signal = controller.signal
    let response: Response
    try {
      response = await this.fetchImpl(entry.url, { signal, redirect: 'follow' })
    } catch (error) {
      throw Object.assign(new Error(`the download could not start: ${error instanceof Error ? error.message : String(error)}`), { code: 'network' })
    }
    if (!response.ok || response.body === null) {
      throw Object.assign(new Error(`the download answered HTTP ${String(response.status)}`), { code: 'http' })
    }
    const declared = Number(response.headers.get('content-length') ?? '')
    const total = Number.isFinite(declared) && declared > 0 ? declared : undefined
    const digest = createHash('sha256')
    let received = 0
    let lastEmit = 0
    let idle = setTimeout(() => { controller.abort() }, this.idleTimeoutMs)
    idle.unref?.()
    const counter = new Transform({
      transform: (chunk: Buffer, _encoding, callback) => {
        received += chunk.length
        digest.update(chunk)
        clearTimeout(idle)
        idle = setTimeout(() => { controller.abort() }, this.idleTimeoutMs)
        idle.unref?.()
        const now = this.now()
        // Progress is throttled: one snapshot per quarter second is enough for a
        // 840 MB transfer, and a per-chunk update would flood the poll.
        const percent = total === undefined ? 0 : Math.round((received / total) * 100)
        if (now - lastEmit >= 250 || percent === 100) {
          lastEmit = now
          this.stage(
            id, tool, entry.version, 'download',
            total === undefined ? `Downloading (${String(received)} bytes)` : `Downloading ${String(percent)}%`,
            { received, ...(total === undefined ? {} : { total }) },
            hooks,
          )
        }
        callback(null, chunk)
      },
    })
    const source = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0])
    const sink = createWriteStream(archivePath)
    try {
      await pipeline(source, counter, sink)
    } finally {
      clearTimeout(idle)
    }
    if (total !== undefined && received !== total) {
      throw Object.assign(
        new Error(`the download stopped at ${String(received)} of ${String(total)} bytes`),
        { code: 'network' },
      )
    }
    return digest.digest('hex')
  }
}

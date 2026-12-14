/**
 * Replace an installed toolchain directory — the step Windows refuses with `EPERM`.
 *
 * `rename(staging, final)` is the only interesting operation in the whole install:
 * everything before it is reversible, and everything after it trusts that the
 * directory is the one this job wrote. On Windows the rename fails for reasons
 * that have nothing to do with the install itself:
 *
 *   - a previous SolidCraft is still running and holds the directory open;
 *   - antivirus is scanning the freshly extracted executables;
 *   - a second application (or a second installer run) is promoting the same
 *     version and created the destination after our `exists` check.
 *
 * None of those are "the archive is bad", and none of them should destroy either
 * the previous installation or the extracted tree. So this module:
 *
 *   1. takes a **cross-process lock** for one `tool@version` before touching the
 *      destination, so two owners cannot interleave a check and a rename;
 *   2. retries the rename with bounded backoff for the transient codes;
 *   3. keeps the previous copy as a **rollback candidate** and puts it back when
 *      the replacement cannot be completed;
 *   4. never removes a destination it did not create;
 *   5. describes both directories when it gives up, so the error says what to do
 *      ("close the running application and retry") instead of "EPERM".
 *
 * What this module deliberately does **not** do is judge the tree it promoted.
 * It used to call back into the resolver (`validate`) before and after the
 * rename, which meant a version probe, a process start, and a recursive walk of
 * 90 000 files on the install path — and made a working installation depend on a
 * probe that the *reader* runs when someone asks whether the tool is available.
 * Promotion is a filesystem operation; whether the promoted KiCad can start is
 * the resolver's question, asked when it is asked.
 *
 * The commit boundary is the rename. Before it, a cancel changes nothing and the
 * extracted tree stays for a retry. After it, the installation exists: a late
 * cancel is not allowed to unpick a directory that is already in place.
 *
 * @module @huaqiu/hardware-artifacts/toolchain/promote
 */

import { open, readFile, readdir, rename, rm, stat, unlink, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ToolchainId } from './resolve.js'

/** Codes this step can end with; `install.ts` folds them into its own vocabulary. */
export type PromotionFailureCode =
  | 'promotion-in-use'
  | 'promotion-conflict'
  | 'promotion-locked'
  | 'promotion-failed'
  | 'cancelled'

/** What one path looked like when the step gave up. */
export interface PathState {
  readonly exists: boolean
  readonly kind?: 'directory' | 'file' | 'other'
  /** Entries, for a directory; `undefined` for a file. */
  readonly entries?: number
  readonly mtimeMs?: number
  /** Why the path could not be inspected (`EACCES`, …), when that is the answer. */
  readonly error?: string
}

/** Everything a failed promotion needs to explain itself and to be retried. */
export interface PromotionDiagnostics {
  readonly tool: ToolchainId
  readonly version: string
  readonly source: string
  readonly destination: string
  readonly sourceState: PathState
  readonly destinationState: PathState
  readonly attempts: number
  readonly errno?: string
  /** The previous copy, kept aside when one was replaced. */
  readonly previous?: string
  /** True when the extracted tree is still on disk for a retry. */
  readonly stagingKept: boolean
  readonly locked: boolean
}

/** Raised by every failure inside this module, with the diagnostics attached. */
export class PromotionError extends Error {
  constructor(
    readonly code: PromotionFailureCode,
    message: string,
    readonly diagnostics: PromotionDiagnostics,
    /** Whether `install.ts` must leave the extracted tree alone for a retry. */
    readonly keepStaging: boolean,
  ) {
    super(message)
    this.name = 'PromotionError'
  }
}

/** The filesystem surface this module needs, so tests can inject failures. */
export interface PromotionFileSystem {
  stat(path: string): Promise<{ isDirectory(): boolean; isFile(): boolean; mtimeMs: number }>
  readdir(path: string): Promise<readonly string[]>
  rename(source: string, destination: string): Promise<void>
  rm(path: string): Promise<void>
  mkdir(path: string): Promise<void>
  /** Create a file only when it does not exist; `EEXIST` otherwise. */
  createExclusive(path: string, contents: string): Promise<void>
  /** Lock file text plus its last-write time; `ENOENT` when it is gone. */
  readLock(path: string): Promise<{ readonly text: string; readonly mtimeMs: number }>
  unlink(path: string): Promise<void>
}

/** Node's own filesystem, as {@link PromotionFileSystem}. */
export const nodePromotionFileSystem: PromotionFileSystem = {
  stat: path => stat(path),
  readdir: path => readdir(path),
  rename: (source, destination) => rename(source, destination),
  rm: path => rm(path, { recursive: true, force: true }),
  mkdir: async (path) => { await mkdir(path, { recursive: true }) },
  createExclusive: async (path, contents) => {
    const handle = await open(path, 'wx')
    try { await handle.writeFile(contents, 'utf8') } finally { await handle.close() }
  },
  readLock: async (path) => {
    const [text, info] = await Promise.all([readFile(path, 'utf8'), stat(path)])
    return { text, mtimeMs: info.mtimeMs }
  },
  unlink: async (path) => { await unlink(path) },
}

/** Codes Windows reports while a directory is busy, being scanned, or just made. */
const RETRYABLE = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY', 'EEXIST', 'EAGAIN', 'EIO'])

/** Backoff between rename attempts: ~2.5 s in total, short enough for a UI. */
const DEFAULT_DELAYS: readonly number[] = [40, 80, 160, 320, 640, 1000]

/** How long one promotion may wait for another process's lock. */
const DEFAULT_LOCK_TIMEOUT_MS = 20_000

/** A lock older than this is a crash, not a slow install. */
const DEFAULT_LOCK_STALE_MS = 10 * 60_000

/** Poll interval while another process holds the lock. */
const DEFAULT_LOCK_POLL_MS = 100

/** Where one toolchain version's lock lives. */
export function promotionLockPath(root: string, tool: ToolchainId, version: string): string {
  return join(root, '.locks', `${tool}-${version}.lock`)
}

interface RetryOptions {
  readonly fs?: PromotionFileSystem
  readonly delays?: readonly number[]
  readonly sleep?: (ms: number) => Promise<void>
}

/** `setTimeout` as a promise; injected in tests so a backoff costs nothing. */
const realSleep = (ms: number): Promise<void> => new Promise(resolve => { setTimeout(resolve, ms) })

/**
 * Rename, retrying Windows' transient lock errors.
 *
 * @returns the attempt count and the last error when every attempt failed.
 */
export async function renameWithRetry(
  source: string,
  destination: string,
  options: RetryOptions = {},
): Promise<{ readonly ok: boolean; readonly attempts: number; readonly error?: NodeJS.ErrnoException }> {
  const fs = options.fs ?? nodePromotionFileSystem
  const delays = options.delays ?? DEFAULT_DELAYS
  const sleep = options.sleep ?? realSleep
  let last: NodeJS.ErrnoException | undefined
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      await fs.rename(source, destination)
      return { ok: true, attempts: attempt + 1 }
    } catch (error) {
      last = error as NodeJS.ErrnoException
      if (typeof last.code !== 'string' || !RETRYABLE.has(last.code)) {
        return { ok: false, attempts: attempt + 1, error: last }
      }
      if (attempt < delays.length) await sleep(delays[attempt] as number)
    }
  }
  return { ok: false, attempts: delays.length + 1, ...(last === undefined ? {} : { error: last }) }
}

/** One path's state, for diagnostics and for the under-lock re-check. */
export async function describePath(path: string, fs: PromotionFileSystem = nodePromotionFileSystem): Promise<PathState> {
  try {
    const info = await fs.stat(path)
    if (info.isDirectory()) {
      let entries: number | undefined
      try { entries = (await fs.readdir(path)).length } catch { entries = undefined }
      return { exists: true, kind: 'directory', mtimeMs: info.mtimeMs, ...(entries === undefined ? {} : { entries }) }
    }
    return { exists: true, kind: info.isFile() ? 'file' : 'other', mtimeMs: info.mtimeMs }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return { exists: false }
    return { exists: false, ...(code === undefined ? {} : { error: code }) }
  }
}

/** A held cross-process lock. Releasing it is never allowed to throw. */
export interface PromotionLockHandle {
  readonly path: string
  release(): Promise<void>
}

/**
 * Take the `tool@version` promotion lock, or fail with `promotion-locked`.
 *
 * The lock is a file created with `wx`: the create is atomic across processes,
 * and the contents name the owner so a human can tell a crashed run from a live
 * one. A lock older than `staleMs` is broken, because a process that died mid
 * promotion must not block the next install forever.
 */
export async function acquirePromotionLock(options: {
  readonly root: string
  readonly tool: ToolchainId
  readonly version: string
  readonly fs?: PromotionFileSystem
  readonly now?: () => number
  readonly sleep?: (ms: number) => Promise<void>
  readonly timeoutMs?: number
  readonly staleMs?: number
  readonly pollMs?: number
}): Promise<PromotionLockHandle> {
  const fs = options.fs ?? nodePromotionFileSystem
  const now = options.now ?? (() => Date.now())
  const sleep = options.sleep ?? realSleep
  const timeoutMs = options.timeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS
  const staleMs = options.staleMs ?? DEFAULT_LOCK_STALE_MS
  const pollMs = options.pollMs ?? DEFAULT_LOCK_POLL_MS
  const path = promotionLockPath(options.root, options.tool, options.version)
  await fs.mkdir(join(options.root, '.locks'))
  const deadline = now() + timeoutMs
  for (;;) {
    try {
      await fs.createExclusive(path, `${String(process.pid)} ${String(now())}\n`)
      return {
        path,
        release: async () => { await fs.unlink(path).catch(() => {}) },
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'EEXIST') throw error
    }
    // Held by someone else: a crash leaves the file behind, so age it out.
    try {
      const holder = await fs.readLock(path)
      if (now() - holder.mtimeMs > staleMs) {
        await fs.unlink(path).catch(() => {})
        continue
      }
    } catch (error) {
      // The holder released between our create and our read; try again at once.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      continue
    }
    if (now() >= deadline) {
      const error = new Error(`another installation of ${options.tool} ${options.version} is still being completed`)
      throw Object.assign(error, { code: 'promotion-locked', lockPath: path })
    }
    await sleep(pollMs)
  }
}

/** Everything {@link promoteInstallation} needs. */
export interface PromoteRequest {
  readonly root: string
  readonly tool: ToolchainId
  readonly version: string
  /** Display name used in the error text ("SolidCraft"). */
  readonly displayName: string
  readonly stagingPath: string
  readonly finalPath: string
  readonly trashRoot: string
  /** Distinguishes a job's rollback candidate from an older one. */
  readonly jobId: string
  readonly signal?: AbortSignal
  readonly fs?: PromotionFileSystem
  readonly now?: () => number
  readonly sleep?: (ms: number) => Promise<void>
  readonly delays?: readonly number[]
  readonly lockTimeoutMs?: number
  readonly lockStaleMs?: number
  /** Structured logging; defaults to `console.warn`. */
  readonly log?: (message: string, details: PromotionDiagnostics) => void
}

/** What a successful promotion did. */
export interface PromoteResult {
  readonly installPath: string
  /**
   * Always false. The step replaces what is there rather than adopting it: only
   * the resolver can say whether an existing copy is usable, and asking it here
   * would put a version probe on the install path.
   */
  readonly reused: boolean
  /** The previous copy, when one was replaced and kept for a rollback. */
  readonly previous?: string
}

/**
 * Put `stagingPath` at `finalPath`, safely, once.
 * @returns the installation root and the previous copy, when one was kept.
 * @throws PromotionError with diagnostics for every failure, including replay of
 *   the previous installation when that is safe.
 */
export async function promoteInstallation(request: PromoteRequest): Promise<PromoteResult> {
  const fs = request.fs ?? nodePromotionFileSystem
  const now = request.now ?? (() => Date.now())
  const sleep = request.sleep ?? realSleep
  const log = request.log ?? ((message, details) => { console.warn(message, details) })
  const { tool, version, stagingPath, finalPath, trashRoot, jobId } = request

  const fail = async (
    code: PromotionFailureCode,
    reason: string,
    extra: { attempts?: number; errno?: string; previous?: string; locked?: boolean; keepStaging?: boolean; source?: PathState; destination?: PathState } = {},
  ): Promise<never> => {
    const [sourceState, destinationState] = await Promise.all([
      extra.source === undefined ? describePath(stagingPath, fs) : Promise.resolve(extra.source),
      extra.destination === undefined ? describePath(finalPath, fs) : Promise.resolve(extra.destination),
    ])
    const diagnostics: PromotionDiagnostics = {
      tool, version, source: stagingPath, destination: finalPath, sourceState, destinationState,
      attempts: extra.attempts ?? 0,
      ...(extra.errno === undefined ? {} : { errno: extra.errno }),
      ...(extra.previous === undefined ? {} : { previous: extra.previous }),
      stagingKept: extra.keepStaging ?? true,
      locked: extra.locked ?? false,
    }
    log(`[toolchain] ${request.displayName} ${version} promotion failed (${code}): ${reason}`, diagnostics)
    throw new PromotionError(code, reason, diagnostics, diagnostics.stagingKept)
  }

  /** Move a previous, invalid copy aside; returns where it went. */
  const preserve = async (): Promise<string> => {
    await fs.mkdir(trashRoot)
    const destination = join(trashRoot, `${tool}-${version}-${jobId}-previous`)
    const moved = await renameWithRetry(finalPath, destination, { fs, ...(request.delays === undefined ? {} : { delays: request.delays }), sleep })
    if (!moved.ok) {
      await fail(
        'promotion-in-use',
        `${request.displayName} ${version} is installed but cannot be moved aside (${String(moved.error?.code ?? 'rename failed')}). Close any running ${request.displayName} window and retry.`,
        { attempts: moved.attempts, ...(moved.error?.code === undefined ? {} : { errno: moved.error.code }) },
      )
    }
    return destination
  }

  if (request.signal?.aborted === true) {
    await fail('cancelled', 'installation cancelled', { keepStaging: false })
  }

  let lock: PromotionLockHandle
  try {
    lock = await acquirePromotionLock({
      root: request.root, tool, version, fs, now, sleep,
      ...(request.lockTimeoutMs === undefined ? {} : { timeoutMs: request.lockTimeoutMs }),
      ...(request.lockStaleMs === undefined ? {} : { staleMs: request.lockStaleMs }),
    })
  } catch (error) {
    if ((error as { code?: unknown }).code === 'promotion-locked') {
      await fail('promotion-locked', `${request.displayName} ${version} is already being installed by another process; that installation did not finish in time. Retry once it completes.`, { locked: true })
    }
    throw error
  }

  let previous: string | undefined
  try {
    // A cancel that arrives while another process holds the lock still changes
    // nothing on disk: stop before the first destructive rename.
    if (request.signal?.aborted === true) {
      await fail('cancelled', 'installation cancelled', { keepStaging: false })
    }
    // Under the lock, the destination's state is the truth: a copy may have been
    // promoted by another process while this job was extracting. It is preserved,
    // not adopted — whether it works is the resolver's question, not ours.
    const before = await describePath(finalPath, fs)
    if (before.exists) previous = await preserve()

    const promotion = await renameWithRetry(stagingPath, finalPath, { fs, ...(request.delays === undefined ? {} : { delays: request.delays }), sleep })
    if (!promotion.ok) {
      // Never touch what appeared during our retries: if the destination exists
      // now, somebody else created it, and it is not ours to move or delete.
      const raced = await describePath(finalPath, fs)
      if (!raced.exists && previous !== undefined) {
        // Nothing replaced it, so putting the previous copy back is safe.
        const restored = await renameWithRetry(previous, finalPath, { fs, sleep })
        if (restored.ok) previous = undefined
      }
      await fail(
        'promotion-in-use',
        `${request.displayName} ${version} could not be moved into place (${String(promotion.error?.code ?? 'rename failed')} after ${String(promotion.attempts)} attempts). Close any running ${request.displayName} window and retry; the extracted files are kept.`,
        { attempts: promotion.attempts, ...(promotion.error?.code === undefined ? {} : { errno: promotion.error.code }), ...(previous === undefined ? {} : { previous }), destination: raced },
      )
    }

    // Past this line the installation exists. A cancel that arrives now is late,
    // and unpicking a directory that is already in place would be worse than
    // finishing: the caller reports success and the UI stops watching a job that
    // is, in fact, done.
    return { installPath: finalPath, reused: false, ...(previous === undefined ? {} : { previous }) }
  } finally {
    await lock.release()
  }
}

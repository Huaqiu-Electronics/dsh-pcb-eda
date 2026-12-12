/**
 * Extract a ZIP with the packaged 7-Zip console extender — the primary path.
 *
 * The installer's built-in reader (`./zip.ts`) exists because the archive family
 * it has to survive is hostile: 840 MB, ~99k entries, ZIP64, and LZMA-in-ZIP
 * entries. It reads the format itself, one streamed entry at a time, which is
 * correct and portable but costs Javascript per entry.
 *
 * Measured on the real KiCad archive (877 MB, 90 969 files, 2.97 GiB expanded),
 * extraction stage only: 251 s here against 356 s for the reader, so 1.4×, not
 * the order of magnitude one might expect — the bytes are deflate streams inside
 * one file, and both paths are bound by single-threaded inflate plus writing the
 * same 2.97 GiB to the same disk. 7-Zip wins on start-up cost and per-entry
 * overhead, and it validates CRC32 as it writes, so a successful exit is itself
 * evidence that the archive unpacked intact.
 *
 * So this module is the fast path and `zip.ts` stays the fallback: the Desktop
 * package ships `7za.exe` (see `apps/desktop/scripts/native-tools.mjs`), the
 * caller passes its path, and anything that goes wrong here — no executable, a
 * non-zero exit, a stalled process, a cancel — returns control to the reader
 * instead of failing the installation.
 *
 * Why 7za and not the vendored reader: 7za validates CRC32 while writing, so a
 * successful exit already proves the archive's integrity, and it needs no
 * per-entry work in JavaScript.
 *
 * @module @huaqiu/hardware-artifacts/toolchain/sevenzip
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ExtractionResult, ZipDirectory } from './zip.js'

/** Why the fast path declined; the caller falls back to the built-in reader. */
export class SevenZipError extends Error {
  constructor(readonly code: 'unavailable' | 'failed' | 'timed-out' | 'layout' | 'cancelled', message: string) {
    super(message)
    this.name = 'SevenZipError'
  }
}

/** What one run of the extractor produced. */
export interface SevenZipRun {
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
  readonly timedOut: boolean
}

/** Injectable process boundary, so the fast path is testable without 7za. */
export type SevenZipRunner = (options: {
  readonly executable: string
  readonly args: readonly string[]
  readonly signal?: AbortSignal
  readonly stallTimeoutMs: number
  readonly cwd: string
  /** Receives output as it arrives, so progress is live rather than post-hoc. */
  readonly onOutput?: (chunk: string) => void
}) => Promise<SevenZipRun>

/** Extraction inputs. */
export interface SevenZipExtractOptions {
  /** Absolute path of the packaged `7za.exe`. */
  readonly executable: string
  /** Archive to extract. */
  readonly archivePath: string
  /** Directory the extracted *contents* end up in (the wrapper is stripped). */
  readonly targetDir: string
  /** Table of contents, read once by the caller for counts and the prefix. */
  readonly directory: ZipDirectory
  /** Single wrapper directory to drop, from `commonDirectory`. */
  readonly stripPrefix?: string
  readonly signal?: AbortSignal
  /** Whole-percent progress, as the extractor reports it. */
  readonly onProgress?: (percent: number) => void
  /** Process runner; injected by tests. */
  readonly run?: SevenZipRunner
  /** Kill the extractor when it prints nothing for this long. */
  readonly stallTimeoutMs?: number
}

/** Accepted exits: 0 is success, 1 is "success with a warning" (`-y` renames). */
const SUCCESSFUL_EXITS = new Set([0, 1])

/**
 * Count what the table of contents says will be written.
 *
 * The counts come from the archive rather than from a walk of the result: 7za
 * reports only percentages, and the caller's layout check verifies the tree
 * afterwards anyway, so a second traversal of 99k entries would buy nothing.
 * @param directory - Table of contents.
 * @param prefix - Wrapper directory to exclude.
 * @returns file count, directory count and uncompressed bytes that will remain.
 */
function tally(directory: ZipDirectory, prefix: string): ExtractionResult {
  let files = 0
  let directories = 0
  let bytes = 0
  for (const entry of directory.entries) {
    if (prefix !== '' ? !entry.name.startsWith(prefix) : false) continue
    const relative = prefix !== '' ? entry.name.slice(prefix.length) : entry.name
    if (relative === '') continue
    if (entry.directory) directories += 1
    else {
      files += 1
      bytes += entry.uncompressedSize
    }
  }
  return { files, directories, bytes }
}

/**
 * Extract `archivePath` into `targetDir` using the packaged 7za.
 *
 * The archive is unpacked into a sibling scratch directory first, because the
 * wrapper directory has to be dropped before the tree becomes an installation
 * root. That is one directory rename on the same volume, not a per-file move.
 * @param options - executable, archive, destination and prefix.
 * @returns counts of what the archive contained below the wrapper.
 * @throws {SevenZipError} when the fast path cannot be used; the caller falls back.
 */
export async function extractZipWith7za(options: SevenZipExtractOptions): Promise<ExtractionResult> {
  // A closure, not a property read: the outer guard below narrows the property,
  // and the same expression after the child exits would be narrowed away.
  const cancelled = (): boolean => options.signal?.aborted === true
  if (!existsSync(options.executable)) {
    throw new SevenZipError('unavailable', `7za is not installed at ${options.executable}`)
  }
  if (cancelled()) throw new SevenZipError('cancelled', 'extraction was cancelled')
  const run = options.run ?? runProcess
  const scratch = `${options.targetDir}.raw-${String(process.pid)}-${String(Date.now())}`
  await mkdir(scratch, { recursive: true })
  // 7-Zip reports whole percentages, and only ever upward: a bar that went
  // backwards because a chunk boundary split a line would be a defect of ours.
  let reported = -1
  const reportPercentages = (text: string): void => {
    for (const match of text.matchAll(/(\d{1,3})\s*%/gu)) {
      const percent = Math.min(100, Number(match[1]))
      if (percent <= reported) continue
      reported = percent
      options.onProgress?.(percent)
    }
  }
  try {
    const result = await run({
      executable: options.executable,
      // `-bsp1` routes progress to stdout, so the percentage lines can be read
      // while the archive is being unpacked.
      args: ['x', options.archivePath, `-o${scratch}`, '-y', '-bsp1', '-bso0'],
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      stallTimeoutMs: options.stallTimeoutMs ?? 120_000,
      cwd: scratch,
      onOutput: reportPercentages,
    })
    if (result.timedOut) throw new SevenZipError('timed-out', '7za printed nothing and was stopped')
    if (cancelled()) throw new SevenZipError('cancelled', 'extraction was cancelled')
    if (result.exitCode === null || !SUCCESSFUL_EXITS.has(result.exitCode)) {
      const detail = (result.stderr.trim() || result.stdout.trim() || `exit ${String(result.exitCode)}`).slice(0, 400)
      throw new SevenZipError('failed', `7za exited ${String(result.exitCode)}: ${detail}`)
    }
    // A runner that collected output without streaming it still reports its end.
    reportPercentages(result.stdout)
    const prefix = options.stripPrefix ?? ''
    const source = prefix === '' ? scratch : join(scratch, ...prefix.split('/').filter(segment => segment !== ''))
    if (!existsSync(source)) {
      throw new SevenZipError('layout', `the archive has no ${prefix} directory after extraction`)
    }
    // The caller hands over a recreated, empty staging directory.
    await rm(options.targetDir, { recursive: true, force: true })
    await rename(source, options.targetDir)
    return tally(options.directory, prefix)
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Start the extractor and collect its output.
 *
 * `windowsHide` and no shell: the executable path is the Desktop package's own,
 * and a console window flashing on every install would be a defect. The stall
 * timer is reset by output, so a long extraction that is making progress is not
 * killed, while a frozen one is.
 * @param options - command, arguments, cancel signal and stall budget.
 * @returns exit code and whatever the process printed.
 */
const runProcess: SevenZipRunner = options => new Promise((resolvePromise, rejectPromise) => {
  const child = spawn(options.executable, [...options.args], { cwd: options.cwd, windowsHide: true })
  let stdout = ''
  let stderr = ''
  let timedOut = false
  let stall = setTimeout(() => {
    timedOut = true
    child.kill()
  }, options.stallTimeoutMs)
  stall.unref?.()
  const bump = (): void => {
    clearTimeout(stall)
    stall = setTimeout(() => {
      timedOut = true
      child.kill()
    }, options.stallTimeoutMs)
    stall.unref?.()
  }
  const abort = (): void => { child.kill() }
  options.signal?.addEventListener('abort', abort)
  child.stdout?.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8')
    stdout = `${stdout}${text}`.slice(-64_000)
    options.onOutput?.(text)
    bump()
  })
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr = `${stderr}${chunk.toString('utf8')}`.slice(-64_000)
    bump()
  })
  child.on('error', (error: Error) => {
    clearTimeout(stall)
    options.signal?.removeEventListener('abort', abort)
    rejectPromise(error)
  })
  child.on('close', (code: number | null) => {
    clearTimeout(stall)
    options.signal?.removeEventListener('abort', abort)
    resolvePromise({ exitCode: code, stdout, stderr, timedOut })
  })
})

/**
 * Extract a ZIP with the packaged 7-Zip console extender — the only path.
 *
 * The archive family this has to survive is hostile: 840 MB, ~99k entries,
 * ZIP64, and LZMA-in-ZIP entries. A JavaScript reader can do it — `zip.ts` still
 * does, for the other features that need one — but it costs JavaScript per
 * entry, and it has to be trusted about every byte it writes.
 *
 * 7-Zip validates CRC32 while it writes, so a successful exit already proves the
 * archive unpacked intact, and it reports its own percentage while it works.
 * That is the whole contract this module needs: **exit code 0 is success**,
 * anything else is a failure with 7-Zip's own diagnostics. There is no fallback,
 * no extracted-file inventory, no progress arithmetic and no directory walk
 * afterwards — if the packaged executable is missing, the installation reports
 * that instead of silently switching to a much slower reader.
 *
 * @module @huaqiu/hardware-artifacts/toolchain/sevenzip
 */
import { existsSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { runToolProcess, type ToolProcessResult, type ToolProcessRunner } from './process.js'

/** Why the extractor could not run, or did not finish. */
export class SevenZipError extends Error {
  constructor(readonly code: 'unavailable' | 'failed' | 'timed-out' | 'layout' | 'cancelled', message: string) {
    super(message)
    this.name = 'SevenZipError'
  }
}

/** What one run of the extractor produced. */
export type SevenZipRun = ToolProcessResult

/** Injectable process boundary, so the extractor is testable without 7za. */
export type SevenZipRunner = ToolProcessRunner

/** Extraction inputs. */
export interface SevenZipExtractOptions {
  /** Absolute path of the packaged `7za.exe`. */
  readonly executable: string
  /** Verified archive to extract. */
  readonly archivePath: string
  /** Directory the extracted *contents* end up in (the wrapper is stripped). */
  readonly targetDir: string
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

/** The only accepted exit: 7-Zip could not report a warning without failing. */
const SUCCESSFUL_EXIT = 0

/**
 * Extract `archivePath` into `targetDir` using the packaged 7za.
 *
 * The archive is unpacked into a sibling scratch directory first, because the
 * wrapper directory has to be dropped before the tree becomes an installation
 * root. That is one directory rename on the same volume, not a per-file move.
 * @param options - executable, archive, destination and prefix.
 * @returns nothing: a resolved promise is the success condition.
 * @throws {SevenZipError} when the executable is missing, the child is stopped,
 *   or 7-Zip exits non-zero.
 */
export async function extractZipWith7za(options: SevenZipExtractOptions): Promise<void> {
  // A closure, not a property read: the guard below narrows the property, and
  // the same expression after the child exits would be narrowed away.
  const cancelled = (): boolean => options.signal?.aborted === true
  if (!existsSync(options.executable)) {
    throw new SevenZipError('unavailable', `7z is not installed at ${options.executable}`)
  }
  if (cancelled()) throw new SevenZipError('cancelled', 'extraction was cancelled')
  const run = options.run ?? runToolProcess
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
    if (result.cancelled || cancelled()) throw new SevenZipError('cancelled', 'extraction was cancelled')
    if (result.timedOut) throw new SevenZipError('timed-out', '7z printed nothing and was stopped')
    if (result.exitCode !== SUCCESSFUL_EXIT) {
      const detail = (result.stderr.trim() || result.stdout.trim() || `exit ${String(result.exitCode)}`).slice(0, 400)
      throw new SevenZipError('failed', `7z exited ${String(result.exitCode)}: ${detail}`)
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
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => {})
  }
}

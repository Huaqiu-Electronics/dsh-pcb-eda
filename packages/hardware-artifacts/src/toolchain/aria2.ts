/**
 * Download a vendor archive with `aria2c` — the installer's downloader.
 *
 * The previous implementation streamed the archive through Node, hashed it in a
 * `Transform` and computed its own progress. That is three pieces of code to
 * keep correct for a problem aria2 already solves: segmented transfer, resume
 * from a partial file, its own retry policy, and a console readout that reports
 * the real percentage. What is left here is the part only this product knows:
 * *which* archive, where it goes, when to stop, and the conservative fallback
 * for a server that cannot serve ranges.
 *
 * Nothing in this module hashes anything — the caller verifies the completed
 * file — and nothing reports a simulated percentage: the number the UI shows is
 * the one aria2 printed.
 *
 * @module @huaqiu/hardware-artifacts/toolchain/aria2
 */
import { existsSync } from 'node:fs'
import { dirname, basename, join } from 'node:path'
import { runToolProcess, type ToolProcessRunner } from './process.js'

/** Why the download could not be completed. */
export class Aria2Error extends Error {
  constructor(readonly code: 'unavailable' | 'failed' | 'cancelled', message: string) {
    super(message)
    this.name = 'Aria2Error'
  }
}

/** One `aria2c` invocation's inputs. */
export interface Aria2DownloadOptions {
  /** Absolute path of the packaged `aria2c.exe`. */
  readonly executable: string
  /** Archive to fetch; the manifest's own validated URL. */
  readonly url: string
  /**
   * File the bytes land in.
   *
   * Its directory is aria2's `--dir`, its name its `--out`. aria2 keeps its
   * resume metadata beside it (`<name>.aria2`), which is what makes an
   * interrupted transfer resumable instead of wasted.
   */
  readonly destination: string
  readonly signal?: AbortSignal
  /** Whole-percent progress, as aria2 reports it. */
  readonly onProgress?: (percent: number) => void
  /** Process runner; injected by tests. */
  readonly run?: ToolProcessRunner
  /** Stop the downloader when it prints nothing for this long. */
  readonly stallTimeoutMs?: number
  /** Report the single-connection fallback, with the reason for it. */
  readonly onFallback?: (reason: string) => void
}

/** Transfer tuning, straight from the provisioning spec (§4.2). */
const PARALLEL_CONNECTIONS = 8
/** Split threshold: below this, extra connections cost more than they save. */
const MIN_SPLIT_SIZE = '8M'
const MAX_TRIES = 5
const RETRY_WAIT_SECONDS = 2
const CONNECT_TIMEOUT_SECONDS = 15
const TRANSFER_TIMEOUT_SECONDS = 30
/** Default stall budget; aria2's own `--timeout` is the first line of defence. */
const DEFAULT_STALL_MS = 180_000

/**
 * The arguments one attempt uses.
 *
 * Everything that shapes the transfer is explicit rather than left to
 * `aria2.conf` on the machine: this runs inside a packaged application, and a
 * user's global configuration must not change what an installation does.
 * @param options - what to fetch and where it goes.
 * @param connections - parallel connections per server; 1 is the fallback.
 * @returns the argument array, with no shell quoting anywhere.
 */
export function aria2Arguments(options: Aria2DownloadOptions, connections: number): string[] {
  return [
    `--dir=${dirname(options.destination)}`,
    `--out=${basename(options.destination)}`,
    options.url,
    '--continue=true',
    `--max-connection-per-server=${String(connections)}`,
    `--split=${String(connections)}`,
    `--min-split-size=${MIN_SPLIT_SIZE}`,
    `--max-tries=${String(MAX_TRIES)}`,
    `--retry-wait=${String(RETRY_WAIT_SECONDS)}`,
    `--connect-timeout=${String(CONNECT_TIMEOUT_SECONDS)}`,
    `--timeout=${String(TRANSFER_TIMEOUT_SECONDS)}`,
    // Cheap preallocation: a multi-hundred-megabyte sparse file costs time and
    // disk churn on Windows and buys nothing for a sequential download.
    '--file-allocation=none',
    // The caller names the file; a renamed `…zip.1` would never be verified.
    '--auto-file-renaming=false',
    '--allow-overwrite=true',
    '--show-console-readout=true',
    '--summary-interval=0',
  ]
}

/**
 * A reader for whatever aria2 printed, across chunk boundaries.
 *
 * The readout is `[#1 SIZE:12MiB/840MiB(1%) CN:8 DL:5.1MiB ETA:2m]`, redrawn
 * with a carriage return, and a pipe delivers it in whatever pieces it likes —
 * `…(1` and `4%)…` in two calls is entirely normal. So the tail since the last
 * terminator is kept and re-read with each chunk: a fragment without a `%` says
 * nothing, and once the percentage is whole the number is right. Values only
 * move forward, so re-reading the same text reports nothing new.
 * @param report - sink for each monotonic percentage.
 * @returns a sink for output chunks.
 */
function percentageReader(report: (percent: number) => void): (chunk: string) => void {
  let pending = ''
  const scan = (text: string): void => {
    for (const match of text.matchAll(/(\d{1,3})\s*%/gu)) {
      const percent = Math.min(100, Number(match[1]))
      if (Number.isFinite(percent)) report(percent)
    }
  }
  return (chunk) => {
    pending += chunk
    const parts = pending.split(/[\r\n]/u)
    const tail = parts.pop() ?? ''
    for (const part of parts) scan(part)
    scan(tail)
    // A helper that never terminates a line must not grow this without bound.
    pending = tail.length > 8_192 ? '' : tail
  }
}

/**
 * Fetch one archive into `options.destination`.
 *
 * A first attempt uses the parallel settings; when the server refuses ranges,
 * or the transfer fails for any other reason that is not a cancellation, one
 * conservative single-connection attempt follows. Bytes already on disk are
 * resumed by both, because `--continue` is set for either.
 * @param options - executable, URL, destination and cancel signal.
 * @returns the destination path, once aria2 has exited successfully.
 * @throws {Aria2Error} `unavailable` when the helper is missing, `cancelled` when
 *   the caller stopped it, `failed` for a non-zero exit.
 */
export async function downloadArchive(options: Aria2DownloadOptions): Promise<string> {
  if (!existsSync(options.executable)) {
    throw new Aria2Error('unavailable', `the downloader is not installed at ${options.executable}`)
  }
  if (options.signal?.aborted === true) throw new Aria2Error('cancelled', 'the download was cancelled')
  const run = options.run ?? runToolProcess
  const stallTimeoutMs = options.stallTimeoutMs ?? DEFAULT_STALL_MS
  let reported = -1
  const report = (percent: number): void => {
    if (percent <= reported) return
    reported = percent
    options.onProgress?.(percent)
  }
  const readOutput = percentageReader(report)
  const attempt = async (connections: number): Promise<void> => {
    const result = await run({
      executable: options.executable,
      args: aria2Arguments(options, connections),
      cwd: dirname(options.destination),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      stallTimeoutMs,
      onOutput: readOutput,
    })
    // A cancel is the caller's decision, never a reason for a second attempt.
    if (result.cancelled || options.signal?.aborted === true) {
      throw new Aria2Error('cancelled', 'the download was cancelled')
    }
    if (result.timedOut) {
      throw new Aria2Error('failed', `aria2 printed nothing for ${String(stallTimeoutMs)} ms and was stopped`)
    }
    if (result.exitCode !== 0) {
      const detail = (result.stderr.trim() || result.stdout.trim() || `exit ${String(result.exitCode)}`).slice(0, 400)
      throw new Aria2Error('failed', `aria2 exited ${String(result.exitCode)}: ${detail}`)
    }
  }

  try {
    await attempt(PARALLEL_CONNECTIONS)
  } catch (error) {
    if (error instanceof Aria2Error && error.code !== 'failed') throw error
    const reason = error instanceof Error ? error.message : String(error)
    // The common cause is a server without range support, where eight sockets
    // read overlapping bytes. One connection always works; retrying is cheap
    // because `--continue` keeps whatever the first attempt already stored.
    options.onFallback?.(reason)
    await attempt(1)
  }
  report(100)
  return options.destination
}

/**
 * Where aria2 keeps its resume metadata for a target file.
 * @param destination - the file aria2 writes.
 * @returns the control-file path, which callers remove only on rejection.
 */
export function controlFileOf(destination: string): string {
  return `${destination}.aria2`
}

/**
 * The partial file a run downloads into, named so a changed archive cannot
 * resume onto stale bytes.
 * @param directory - the toolchain's `.tmp` directory.
 * @param name - stable per tool and version (`kicad-10.0.7-2`).
 * @param sha256 - the manifest digest this name belongs to.
 * @returns `<directory>/<name>-<digest prefix>.zip.part`.
 */
export function partialArchivePath(directory: string, name: string, sha256: string): string {
  return join(directory, `${name}-${sha256.slice(0, 12).toLowerCase()}.zip.part`)
}
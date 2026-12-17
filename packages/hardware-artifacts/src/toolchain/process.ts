/**
 * Run one packaged helper executable, and wait until it has really exited.
 *
 * The installer starts two helpers — `aria2c.exe` to download a vendor archive
 * and `7za.exe` to unpack it — and both need the same three guarantees:
 *
 *   - **No shell.** The executable is the Desktop package's own path, arguments
 *     are passed as an array, and nothing is concatenated into a command line;
 *   - **A stall budget.** Output resets a timer, so a long transfer that is
 *     working is never killed while a frozen one is;
 *   - **Termination that is observed.** `kill()` returning only means the
 *     request was accepted. Cancellation therefore escalates to the process
 *     *tree* on Windows (`taskkill /T`), and the promise settles on the child's
 *     `close` event, so the caller's cleanup never races a process that is still
 *     writing to the disk.
 *
 * @module @huaqiu/hardware-artifacts/toolchain/process
 */
import { spawn, type ChildProcess } from 'node:child_process'

/** What one helper run produced. */
export interface ToolProcessResult {
  /** Exit code, `null` when the child was killed by a signal or never started. */
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
  /** The stall budget expired and this module stopped the child. */
  readonly timedOut: boolean
  /** The caller's signal aborted, and this module stopped the child. */
  readonly cancelled: boolean
}

/** One helper invocation. */
export interface ToolProcessOptions {
  /** Absolute path of the packaged executable. */
  readonly executable: string
  readonly args: readonly string[]
  /** Working directory; the extractor's scratch space. */
  readonly cwd: string
  readonly signal?: AbortSignal
  /** Stop the child when it prints nothing for this long. */
  readonly stallTimeoutMs: number
  /** Receives output as it arrives, so progress is live rather than post-hoc. */
  readonly onOutput?: (chunk: string) => void
}

/** Injectable process boundary, so both helpers are testable without a binary. */
export type ToolProcessRunner = (options: ToolProcessOptions) => Promise<ToolProcessResult>

/** How much output is kept for diagnostics; enough for a 7-Zip or aria2 error. */
const OUTPUT_LIMIT = 64_000

/** How long a terminated tree may take to exit before the promise settles anyway. */
const TERMINATE_GRACE_MS = 10_000

/**
 * Stop a child and anything it started.
 *
 * aria2 and 7-Zip do not spawn children today, but a helper that did would keep
 * the transferred bytes open after its parent died — the one failure mode that
 * makes the next install fail with a busy directory. So on Windows the tree is
 * terminated by pid, and `kill()` is still called as the portable path.
 * @param child - the running helper.
 */
function terminateTree(child: ChildProcess): void {
  if (child.pid === undefined) {
    child.kill()
    return
  }
  if (process.platform === 'win32') {
    // Detached, hidden, and its own failure ignored: the child is already gone
    // in the common case, and `taskkill` then exits non-zero.
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    killer.on('error', () => {})
    killer.unref()
  }
  child.kill()
}

/**
 * Start a helper and collect its output.
 * @param options - command, arguments, cancel signal and stall budget.
 * @returns exit code, output, and whether this module stopped the child.
 */
export const runToolProcess: ToolProcessRunner = options => new Promise((resolvePromise, rejectPromise) => {
  const child = spawn(options.executable, [...options.args], {
    cwd: options.cwd,
    windowsHide: true,
    // Explicit, because a shell would re-parse an archive path a user can name.
    shell: false,
  })
  let stdout = ''
  let stderr = ''
  let timedOut = false
  let cancelled = options.signal?.aborted === true
  let settled = false

  const stop = (reason: 'stall' | 'cancel'): void => {
    if (reason === 'stall') timedOut = true
    else cancelled = true
    terminateTree(child)
  }

  let stall = setTimeout(() => { stop('stall') }, options.stallTimeoutMs)
  stall.unref?.()
  // A tree that refuses to die must not hold the installer forever: the promise
  // settles on `close`, and this only bounds how long a wedged child can delay it.
  let grace: ReturnType<typeof setTimeout> | undefined

  const bump = (): void => {
    clearTimeout(stall)
    stall = setTimeout(() => { stop('stall') }, options.stallTimeoutMs)
    stall.unref?.()
  }

  const abort = (): void => { stop('cancel') }
  if (cancelled) stop('cancel')
  else options.signal?.addEventListener('abort', abort)

  const finish = (exitCode: number | null): void => {
    if (settled) return
    settled = true
    clearTimeout(stall)
    if (grace !== undefined) clearTimeout(grace)
    options.signal?.removeEventListener('abort', abort)
    resolvePromise({ exitCode, stdout, stderr, timedOut, cancelled })
  }

  child.stdout?.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8')
    stdout = `${stdout}${text}`.slice(-OUTPUT_LIMIT)
    options.onOutput?.(text)
    bump()
  })
  child.stderr?.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8')
    stderr = `${stderr}${text}`.slice(-OUTPUT_LIMIT)
    // aria2 draws its progress readout on stderr, so it counts as progress too.
    options.onOutput?.(text)
    bump()
  })
  child.on('error', (error: Error) => {
    if (settled) return
    settled = true
    clearTimeout(stall)
    if (grace !== undefined) clearTimeout(grace)
    options.signal?.removeEventListener('abort', abort)
    rejectPromise(error)
  })
  child.on('exit', () => {
    // The child is gone but its pipes may still hold the last progress line;
    // `close` follows `exit` once they drain, and that is the honest moment.
    grace ??= setTimeout(() => { finish(null) }, TERMINATE_GRACE_MS)
    grace.unref?.()
  })
  child.on('close', (code: number | null) => { finish(code) })
})
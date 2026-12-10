/**
 * The installer's hardware-environment request, as a small versioned handoff.
 *
 * The Windows installer no longer performs toolchain provisioning. It collects
 * a component selection and writes one file; the running application reads it,
 * validates it, re-discovers what is actually installed, and opens the existing
 * Hardware Environment page for whatever is still missing
 * (`docs/tasks/more-robust-way.md`, §3).
 *
 * Three properties matter here:
 *   - **A request is not state.** Nothing in this module is ever reported as
 *     "installed". The caller must ask {@link ToolchainManager} what is actually
 *     available; the request only says what the user asked for.
 *   - **The file is untrusted input.** It is written by a 32-bit installer into a
 *     user-writable directory, so it is size-capped, version-checked, and every
 *     component id is validated before it can influence a download.
 *   - **Delivery is deterministic.** The file is the whole channel: a first
 *     launch and a second launch into an already-running DSH (which quits and
 *     focuses the owner) are the same event for the application. A watcher, not
 *     a command line, is what makes that true (§3 "duplicate launches").
 *
 * @module @huaqiu/hardware-artifacts/toolchain/setup-request
 */
import { existsSync, renameSync, statSync, watch, type FSWatcher } from 'node:fs'
import { readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { ToolchainId } from './resolve.js'

/** Schema version the application accepts; a different one is refused, never guessed. */
export const SETUP_REQUEST_VERSION = 1

/** File name of the handoff, inside the product home. */
export const SETUP_REQUEST_FILENAME = 'toolchain-setup-request.json'

/** Suffix the rejected file is moved to, so one bad request does not repeat forever. */
export const SETUP_REQUEST_REJECTED_SUFFIX = '.rejected'

/** Directory the product owns under the OS home (mirrors `@deepseek-ai/dsh-home-paths`). */
export const PRODUCT_HOME_DIR_NAME = '.huaqiu-eda'

/** Largest handoff this reader will look at; the real document is under 200 bytes. */
export const SETUP_REQUEST_MAX_BYTES = 64 * 1024

/** The requested component set, as the installer wrote it. */
export interface SetupRequest {
  readonly version: typeof SETUP_REQUEST_VERSION
  readonly source: 'installer'
  /** Components the user left checked, in installer order, without duplicates. */
  readonly components: readonly ToolchainId[]
  /** ISO-8601 write time; informational only. */
  readonly requestedAt?: string
}

/** Why a handoff could not be accepted. */
export type SetupRequestRejection =
  | 'unsupported-version'
  | 'invalid-json'
  | 'invalid-shape'
  | 'not-installer'
  | 'unknown-component'
  | 'no-components'
  | 'unreadable'

/** Result of reading the handoff file. */
export type SetupRequestRead =
  | { readonly state: 'none' }
  | { readonly state: 'pending'; readonly request: SetupRequest; readonly path: string }
  | {
      readonly state: 'rejected'
      readonly code: SetupRequestRejection
      readonly message: string
      readonly path: string
    }

/**
 * The handoff as one status poll reports it.
 *
 * `remaining` is the only field the UI acts on, and it is computed from live
 * availability — a request never asserts that anything is installed.
 */
export interface SetupRequestStatus {
  readonly state: 'none' | 'pending' | 'rejected'
  /** Components the installer asked for, in its order. */
  readonly components?: readonly ToolchainId[]
  /** Requested components the Host does not resolve as available yet. */
  readonly remaining?: readonly ToolchainId[]
  readonly requestedAt?: string
  /** Why a handoff was refused; the file is quarantined beside the request. */
  readonly error?: { readonly code: SetupRequestRejection; readonly message: string }
}

/** The product home the handoff lives in: `$DSH_HOME`, else `<home>/.huaqiu-eda`. */
export function productHome(
  env: Readonly<Record<string, string | undefined>> = process.env,
  home: string = homedir(),
): string {
  const configured = env.DSH_HOME
  return resolve(configured !== undefined && configured.trim() !== '' ? configured : join(home, PRODUCT_HOME_DIR_NAME))
}

/**
 * Absolute path of the handoff for one environment.
 * @param env - environment mapping (`DSH_HOME` wins).
 * @param osHome - OS home directory, when the caller resolved one.
 * @returns the handoff path inside the product home.
 */
export function setupRequestPath(
  env: Readonly<Record<string, string | undefined>> = process.env,
  osHome?: string,
): string {
  return join(productHome(env, osHome), SETUP_REQUEST_FILENAME)
}

/**
 * Decode the handoff text, whatever encoding the installer used.
 *
 * NSIS is a Unicode executable, so its `FileWrite` produces UTF-16LE; a handoff
 * written by hand or by a script is usually UTF-8. A byte-order mark is the
 * normal signal, but a UTF-16LE ASCII document is also recognisable on its own
 * — every odd byte is NUL — and refusing it because the mark is missing would
 * lose an otherwise valid request.
 * @param bytes - file contents.
 * @returns the document text, without a leading byte-order mark.
 */
export function decodeSetupRequest(bytes: Buffer): string {
  const utf16 = (skip: number): string => bytes.subarray(skip).toString('utf16le')
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return utf16(2)
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return bytes.subarray(3).toString('utf8')
  if (bytes.length >= 2 && bytes.length % 2 === 0) {
    let zeros = 0
    for (let index = 1; index < Math.min(bytes.length, 64); index += 2) {
      if (bytes[index] === 0) zeros += 1
    }
    if (zeros >= 8) return utf16(0)
  }
  return bytes.toString('utf8')
}

/** Narrow an unknown component token to a supported id. */
function componentOf(value: unknown): ToolchainId | undefined {
  return value === 'kicad' || value === 'solidcraft' ? value : undefined
}

/**
 * Validate one handoff document.
 *
 * Everything is checked before any of it is used: a version the application does
 * not know is refused rather than parsed optimistically, because a newer
 * installer may mean something different by the same field names (§3 of the
 * revised design, and the versioned-contract requirement of the task).
 * @param text - decoded handoff text.
 * @returns the validated request, or the reason it was refused.
 */
export function parseSetupRequest(text: string):
  | { readonly ok: true; readonly request: SetupRequest }
  | { readonly ok: false; readonly code: SetupRequestRejection; readonly message: string } {
  let document: unknown
  try {
    document = JSON.parse(text)
  } catch {
    return { ok: false, code: 'invalid-json', message: 'the setup request is not valid JSON' }
  }
  if (typeof document !== 'object' || document === null || Array.isArray(document)) {
    return { ok: false, code: 'invalid-shape', message: 'the setup request is not an object' }
  }
  const record = document as Record<string, unknown>
  if (record.version !== SETUP_REQUEST_VERSION) {
    return {
      ok: false,
      code: 'unsupported-version',
      message: `the setup request has version ${String(record.version)}; this build accepts ${String(SETUP_REQUEST_VERSION)}`,
    }
  }
  if (record.source !== 'installer') {
    return { ok: false, code: 'not-installer', message: 'the setup request was not written by the installer' }
  }
  const raw = record.components
  if (!Array.isArray(raw)) {
    return { ok: false, code: 'invalid-shape', message: 'the setup request has no component list' }
  }
  const components: ToolchainId[] = []
  for (const entry of raw) {
    const tool = componentOf(entry)
    if (tool === undefined) {
      return { ok: false, code: 'unknown-component', message: `the setup request names an unknown component: ${String(entry)}` }
    }
    if (!components.includes(tool)) components.push(tool)
  }
  if (components.length === 0) {
    return { ok: false, code: 'no-components', message: 'the setup request names no components' }
  }
  const requestedAt = typeof record.requestedAt === 'string' && record.requestedAt !== '' ? record.requestedAt : undefined
  return {
    ok: true,
    request: {
      version: SETUP_REQUEST_VERSION,
      source: 'installer',
      components,
      ...(requestedAt === undefined ? {} : { requestedAt }),
    },
  }
}

/**
 * Read and validate the handoff in one step.
 * @param path - absolute handoff path.
 * @returns a pending request, "no request", or the reason it was refused.
 */
export function readSetupRequest(path: string): SetupRequestRead {
  let bytes: Buffer
  try {
    const stats = statSync(path)
    if (!stats.isFile()) return { state: 'none' }
    if (stats.size === 0 || stats.size > SETUP_REQUEST_MAX_BYTES) {
      return { state: 'rejected', code: 'invalid-shape', message: 'the setup request has an impossible size', path }
    }
    bytes = readFileSync(path)
  } catch {
    // A missing handoff is the normal state on every launch the installer did
    // not start; nothing here may look like a failure.
    return existsSync(path)
      ? { state: 'rejected', code: 'unreadable', message: 'the setup request could not be read', path }
      : { state: 'none' }
  }
  const parsed = parseSetupRequest(decodeSetupRequest(bytes))
  return parsed.ok
    ? { state: 'pending', request: parsed.request, path }
    : { state: 'rejected', code: parsed.code, message: parsed.message, path }
}

/**
 * Components still worth offering, after the actual installation state is known.
 *
 * This is where "do not reinstall what is already there" is decided for the
 * handoff path: a component the Host already resolves as configured is dropped
 * from the pending set, exactly as §3 step 4 of the revised design requires.
 * The request keeps the full list; only the pending set shrinks.
 * @param request - validated handoff.
 * @param available - live availability per component, from the Host.
 * @returns requested components that are not available yet, in request order.
 */
export function remainingComponents(
  request: SetupRequest,
  available: Readonly<Record<ToolchainId, boolean>>,
): ToolchainId[] {
  return request.components.filter(tool => !available[tool])
}

/** Injectable boundaries, so delivery is testable without a real installer. */
export interface SetupRequestSourceOptions {
  /** Absolute handoff path. */
  readonly path: string
  /** Watch the directory, not just read it (default true). */
  readonly watchFile?: boolean
  /** Poll interval used when a native watcher cannot be created; 0 disables it. */
  readonly pollMs?: number
}

const DEFAULT_POLL_MS = 15_000

/**
 * Owns the handoff: reads it, notices a new one, and consumes it once accepted.
 *
 * The source is deliberately tiny and side-effect-scoped: the only write it ever
 * performs is moving a malformed file aside and deleting an accepted one. A
 * rejected file is quarantined so a broken handoff cannot reopen the page on
 * every launch, and the rejection stays visible for this session so the user (or
 * support) can see what the installer wrote.
 */
export class SetupRequestSource {
  private state: SetupRequestRead = { state: 'none' }
  /** `mtime:size` of the document the current state was read from. */
  private stamp = ''
  private watcher?: FSWatcher
  private poller?: ReturnType<typeof setInterval>
  private debounce?: ReturnType<typeof setTimeout>
  private disposed = false

  constructor(private readonly options: SetupRequestSourceOptions) {}

  /** The handoff as last read. */
  current(): SetupRequestRead {
    return this.state
  }

  /** Start watching (idempotent). */
  start(): void {
    if (this.disposed || this.watcher !== undefined || this.poller !== undefined) return
    this.refresh()
    // Polling is the portable floor: a Host on a filesystem without change
    // notifications still sees the handoff, just later.
    if (this.pollMs > 0) {
      this.poller = setInterval(() => { this.readState() }, this.pollMs)
      this.poller.unref?.()
    }
    if (this.options.watchFile === false) return
    const directory = dirname(this.options.path)
    // The installer creates the directory when it writes the handoff. A reader
    // that does not find it has nothing to watch and must not create product
    // state of its own; `refresh()` (called from every status poll) covers the
    // case where it appears later.
    if (!existsSync(directory)) return
    try {
      const watcher = watch(directory, { persistent: false }, (_event, filename) => {
        // A directory watcher reports every sibling file; only the handoff's
        // own name, or a rename that could have replaced it, is interesting.
        if (filename !== null && filename !== undefined && String(filename) !== SETUP_REQUEST_FILENAME) return
        if (this.debounce !== undefined) clearTimeout(this.debounce)
        this.debounce = setTimeout(() => { this.debounce = undefined; this.readState() }, 150)
        this.debounce.unref?.()
      })
      watcher.on('error', () => { watcher.close(); this.watcher = undefined })
      this.watcher = watcher
    } catch {
      // Polling already covers it.
    }
  }

  private get pollMs(): number {
    return this.options.pollMs ?? DEFAULT_POLL_MS
  }

  /** Re-read only when the file actually changed; cheap enough for every status poll. */
  refresh(): void {
    if (this.disposed) return
    this.readState()
  }

  /** One read, with change detection and quarantine of a refused document. */
  private readState(): void {
    if (this.disposed) return
    let stamp: string
    try {
      const stats = statSync(this.options.path)
      stamp = `${String(stats.mtimeMs)}:${String(stats.size)}`
    } catch {
      // The file is gone: an accepted (or never written) request leaves nothing.
      this.stamp = ''
      if (this.state.state !== 'rejected') this.state = { state: 'none' }
      return
    }
    if (stamp === this.stamp) return
    this.stamp = stamp
    const read = readSetupRequest(this.options.path)
    if (read.state === 'rejected') {
      // Quarantine first, then keep reporting the reason: the file must not be
      // re-encountered on the next launch, but this session should still explain
      // itself instead of silently discarding the installer's intent.
      try {
        renameSync(read.path, `${read.path}${SETUP_REQUEST_REJECTED_SUFFIX}`)
        this.stamp = ''
      } catch {
        // A file we cannot move is still a rejection we must not retry forever.
      }
    }
    this.state = read
  }

  /**
   * Accept the pending request: delete the file and stop reporting it.
   *
   * Called only after the page has actually opened with the selection in hand
   * (§3 step 6), so a failed or refused handoff is never consumed.
   * @returns true when a pending request was consumed.
   */
  accept(): boolean {
    if (this.state.state !== 'pending') return false
    try {
      rmSync(this.state.path, { force: true })
    } catch {
      return false
    }
    this.state = { state: 'none' }
    this.stamp = ''
    return true
  }

  /** Stop watching; the plugin unload and every test rely on this being safe twice. */
  dispose(): void {
    this.disposed = true
    if (this.debounce !== undefined) clearTimeout(this.debounce)
    this.debounce = undefined
    this.watcher?.close()
    this.watcher = undefined
    if (this.poller !== undefined) clearInterval(this.poller)
    this.poller = undefined
  }
}

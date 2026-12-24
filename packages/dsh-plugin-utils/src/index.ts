/**
 * `@huaqiu/dsh-plugin-utils` — shared host context for DSH plugins.
 *
 * Two independent facts, never one flag:
 *
 * - **deployment** — where the DSH backend runs: `desktop` (inside the Electron
 *   application) or `server` (`dsh web` / any profile the Electron launcher did
 *   not boot). Server-side plugins read it from `ctx.host.deployment`.
 * - **shell** — which UI hosts the frontend: `desktop` (Electron renderer) or
 *   `web` (a browser). Client-side plugins read it from `ctx.host.shell`.
 *
 * Capabilities are derived from those facts and describe what the *current
 * execution environment* can actually do. They are never a security boundary:
 * the server still authorizes every privileged operation on its own.
 *
 * This root entrypoint is runtime-neutral: no Electron, no Node built-ins, no
 * browser globals. The `/server` and `/client` entries only add the one fact
 * each side can obtain from its own composition.
 *
 * @module @huaqiu/dsh-plugin-utils
 */

/** Where the DSH backend runs. */
export type HostDeployment = 'desktop' | 'server'

/** Which UI shell hosts the frontend. */
export type HostShell = 'desktop' | 'web'

/**
 * What the backend process can do.
 *
 * `serverFilesystem` is the backend's own disk — always true, and on a desktop
 * deployment that disk *is* the user's. `localFilesystem` says the files it can
 * reach belong to the user sitting at the shell; on a server deployment they do
 * not, so a plugin must not present them as the user's projects.
 */
export interface ServerCapabilities {
  /** The backend's disk is the user's own machine (desktop deployment). */
  readonly localFilesystem: boolean
  /** The backend can start applications on the user's machine (desktop deployment). */
  readonly localProcessExecution: boolean
  /** The backend can read and write its own filesystem (every deployment). */
  readonly serverFilesystem: boolean
  /** The backend can spawn its own child processes (every deployment). */
  readonly serverProcessExecution: boolean
}

/** What the frontend can reach beyond the DOM. */
export interface ClientCapabilities {
  /** The Electron preload product API (`window.dshDesktop`) is present. */
  readonly desktopBridge: boolean
  /** Native file/folder pickers are available through the shell. */
  readonly nativeFileDialogs: boolean
  /** Clipboard, notifications, fullscreen and other browser APIs exist. */
  readonly browserApis: boolean
  /**
   * The desktop host can embed a native application window inside the workspace
   * (Windows DSH desktop with its Win32 host addon). False in every browser and on
   * every non-Windows desktop host; features that need a native child window — the
   * DFM workbench destination, its setting row — are hidden when this is false.
   */
  readonly nativeEmbedding: boolean
}

/** Host facts for a server-side plugin. */
export interface ServerHostContext {
  readonly side: 'server'
  readonly deployment: HostDeployment
  readonly capabilities: ServerCapabilities
}

/** Host facts for a client-side plugin. */
export interface ClientHostContext {
  readonly side: 'client'
  readonly shell: HostShell
  /** Whether the host can embed a native window inside the workspace. */
  readonly nativeEmbedding: boolean
  readonly capabilities: ClientCapabilities
}

/** Either side's host context. */
export type HostContext = ServerHostContext | ClientHostContext

/** Cordis service key holding the host context. */
export const HOST_SERVICE = 'host'

/**
 * Launcher service the server side reads.
 *
 * `profile-boot` provides it before any row mounts, and the CLI refuses a
 * profile literally named `desktop` (`apps/cli/src/args.ts`), so that name is
 * the Electron launcher's alone.
 */
export const DEPLOYMENT_FACT = 'profileContext'

/** Name of the reserved profile the Electron launcher boots. */
export const DESKTOP_PROFILE = 'desktop'

/** Boot fact the client composition supplies about its shell. */
export const SHELL_FACT = 'hostShell'

/**
 * Boot fact the client composition supplies about native window embedding.
 *
 * Published next to {@link SHELL_FACT} before any client plugin mounts, by the
 * shell that owns the Electron preload (`dshDesktop.dfm.supported`). Absent means
 * false: a composition that never published it cannot embed native windows.
 */
export const NATIVE_EMBEDDING_FACT = 'nativeEmbedding'

/**
 * Service key the Desktop Host publishes for packaged native helpers.
 *
 * The programs themselves live beside `app.asar` (`resources/native-tools/`) and
 * are resolved by that Host, never by a plugin: an installation path derived
 * here would be a guess about Electron's layout, and on DSH Server / DSH Web
 * there is no such tree at all. A consumer therefore treats `undefined` — an
 * absent service or an absent descriptor — as "this build does not carry the
 * tool" and degrades, rather than searching the disk.
 */
export const NATIVE_TOOLS_SERVICE = 'desktopNativeTools'

/** Programs the Desktop package may install. */
export type NativeToolName = 'xiaoqiu' | 'gltfpack' | '7za' | 'aria2' | 'kicadOpenPoc' | 'hqdfm'

/** One installed program, as the Desktop Host describes it. */
export interface NativeToolDescriptor {
  readonly name: NativeToolName
  /** Absolute path of an executable that exists on this machine. */
  readonly executablePath: string
  /** Process working directory (the Qt application directory for HQDFM). */
  readonly workingDirectory?: string
  readonly version: string
  readonly platform: string
  readonly architecture: string
}

/** Desktop native-tool discovery; every deployment without it has none. */
export interface NativeToolRegistry {
  /**
   * Resolve one program.
   * @param name - logical tool name.
   * @returns the descriptor, or `undefined` when this build does not carry it.
   */
  resolve(name: NativeToolName): Promise<NativeToolDescriptor | undefined>
}

/** A host fact was missing or malformed; the caller must not guess a default. */
export class HostContextError extends Error {
  override readonly name = 'HostContextError'
}

/** The minimal Cordis context shape this package reads: no app dependency. */
export interface HostContextCarrier {
  get(name: string): unknown
  provide?(name: string, value: unknown): void
}

/** Whether a value is one of the two deployments. */
export function isDeployment(value: unknown): value is HostDeployment {
  return value === 'desktop' || value === 'server'
}

/** Whether a value is one of the two shells. */
export function isShell(value: unknown): value is HostShell {
  return value === 'desktop' || value === 'web'
}

/**
 * Capability table for a deployment.
 * @param deployment - where the backend runs.
 * @returns the capability flags; frozen so a consumer cannot widen them.
 */
export function serverCapabilities(deployment: HostDeployment): ServerCapabilities {
  if (!isDeployment(deployment)) {
    throw new HostContextError(`host: unknown deployment ${JSON.stringify(deployment)}`)
  }
  const local = deployment === 'desktop'
  return Object.freeze({
    localFilesystem: local,
    localProcessExecution: local,
    serverFilesystem: true,
    serverProcessExecution: true,
  })
}

/**
 * Capability table for a shell.
 * @param shell - which UI hosts the frontend.
 * @param nativeEmbedding - whether the desktop host can embed a native window (ignored outside desktop).
 * @returns the capability flags; frozen so a consumer cannot widen them.
 */
export function clientCapabilities(shell: HostShell, nativeEmbedding = false): ClientCapabilities {
  if (!isShell(shell)) throw new HostContextError(`host: unknown shell ${JSON.stringify(shell)}`)
  const desktop = shell === 'desktop'
  return Object.freeze({
    desktopBridge: desktop,
    nativeFileDialogs: desktop,
    browserApis: true,
    nativeEmbedding: desktop && nativeEmbedding === true,
  })
}

/**
 * Build a server host context.
 * @param deployment - where the backend runs.
 * @returns the frozen context.
 */
export function serverHostContext(deployment: HostDeployment): ServerHostContext {
  return Object.freeze({ side: 'server' as const, deployment, capabilities: serverCapabilities(deployment) })
}

/**
 * Build a client host context.
 * @param shell - which UI hosts the frontend.
 * @param nativeEmbedding - whether the desktop host can embed a native window (ignored outside desktop).
 * @returns the frozen context.
 */
export function clientHostContext(shell: HostShell, nativeEmbedding = false): ClientHostContext {
  const embedding = shell === 'desktop' && nativeEmbedding === true
  return Object.freeze({ side: 'client' as const, shell, nativeEmbedding: embedding, capabilities: clientCapabilities(shell, embedding) })
}

/** Whether a value carries a complete host context (shape and capability table). */
export function isHostContext(value: unknown): value is HostContext {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as { side?: unknown; deployment?: unknown; shell?: unknown; nativeEmbedding?: unknown; capabilities?: unknown }
  if (candidate.side === 'server') {
    return isDeployment(candidate.deployment) && capabilityTable('server', candidate.deployment, candidate.capabilities)
  }
  if (candidate.side === 'client') {
    if (!isShell(candidate.shell)) return false
    // A missing fact reads as false: only a context that explicitly says the host
    // embeds native windows may advertise the capability.
    return capabilityTable('client', candidate.shell, candidate.capabilities, candidate.nativeEmbedding === true)
  }
  return false
}

/** Whether a capability table is the one this package would derive for the fact. */
function capabilityTable(side: 'server' | 'client', fact: HostDeployment | HostShell, table: unknown, nativeEmbedding = false): boolean {
  if (typeof table !== 'object' || table === null) return false
  const expected = (side === 'server'
    ? serverCapabilities(fact as HostDeployment)
    : clientCapabilities(fact as HostShell, nativeEmbedding)) as unknown as Record<string, unknown>
  return Object.keys(expected).every(key => (table as Record<string, unknown>)[key] === expected[key])
}

/**
 * Read the host context a composition (or sibling plugin) registered.
 *
 * Fails with a named error instead of assuming a deployment: silently treating
 * an uninitialized host as Desktop is how desktop-only features leak into a
 * server deployment.
 *
 * @param ctx - Cordis context carrying the `host` service.
 * @returns the registered context.
 * @throws HostContextError when the service is absent or malformed.
 */
export function hostOf(ctx: HostContextCarrier): HostContext {
  const value = ctx.get(HOST_SERVICE)
  if (value === undefined) {
    throw new HostContextError(
      `host: no ${HOST_SERVICE} context is registered — the composition must provide it (server: provideServerHost, client: provideClientHost)`,
    )
  }
  if (!isHostContext(value)) {
    throw new HostContextError(`host: the ${HOST_SERVICE} service is not a valid host context`)
  }
  return value
}

/**
 * Read the host context when a consumer only needs an optional feature gate.
 * @param ctx - Cordis context.
 * @returns the context, or `undefined` when none was registered.
 * @throws HostContextError when a context exists but is malformed.
 */
export function optionalHostOf(ctx: HostContextCarrier): HostContext | undefined {
  const value = ctx.get(HOST_SERVICE)
  if (value === undefined) return undefined
  if (!isHostContext(value)) throw new HostContextError(`host: the ${HOST_SERVICE} service is not a valid host context`)
  return value
}

/**
 * Publish a host context under {@link HOST_SERVICE}, reusing one already there.
 *
 * Idempotent so several plugins can ask for it in their own `apply` without
 * coordinating: the first registration wins, and a conflicting second fact is
 * an error rather than a silent override.
 *
 * @param ctx - Cordis context.
 * @param context - the context this side derived.
 * @returns the context now registered.
 * @throws HostContextError when a different context already owns the service.
 */
export function provideHost(ctx: HostContextCarrier, context: HostContext): HostContext {
  const existing = ctx.get(HOST_SERVICE)
  if (existing !== undefined) {
    if (isHostContext(existing) && sameFact(existing, context)) return existing
    throw new HostContextError(`host: another plugin already registered a different ${HOST_SERVICE} context`)
  }
  if (typeof ctx.provide !== 'function') {
    throw new HostContextError(`host: this context cannot provide services (no provide())`)
  }
  ctx.provide(HOST_SERVICE, context)
  return context
}

/** Whether two contexts describe the same side and fact. */
export function sameFact(left: HostContext, right: HostContext): boolean {
  if (left.side !== right.side) return false
  return left.side === 'server'
    ? left.deployment === (right as ServerHostContext).deployment
    : left.shell === (right as ClientHostContext).shell
      && left.nativeEmbedding === (right as ClientHostContext).nativeEmbedding
}

/** Whether a value is a registry this package would accept. */
function isNativeToolRegistry(value: unknown): value is NativeToolRegistry {
  return typeof value === 'object' && value !== null
    && typeof (value as { resolve?: unknown }).resolve === 'function'
}

/**
 * Read the Desktop native-tool registry when this deployment has one.
 *
 * Absence is the normal case — DSH Server, DSH Web, a test host and a Desktop
 * build that carried no native tools — so this returns `undefined` instead of
 * throwing. A service that exists but cannot resolve is reported, because that is
 * a fault in the Host rather than a deployment without the capability.
 *
 * @param ctx - Cordis context.
 * @returns the registry, or `undefined` when none was published.
 * @throws HostContextError when the service exists but is malformed.
 */
export function optionalNativeTools(ctx: HostContextCarrier): NativeToolRegistry | undefined {
  const value = ctx.get(NATIVE_TOOLS_SERVICE)
  if (value === undefined) return undefined
  if (!isNativeToolRegistry(value)) {
    throw new HostContextError(`host: the ${NATIVE_TOOLS_SERVICE} service is not a native-tool registry`)
  }
  return value
}


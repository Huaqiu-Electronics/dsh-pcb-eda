/** Same-origin calls to the `@huaqiu/hardware-artifacts` Host routes. */
import { describeHostError } from './copy.js'
import { orderReference } from '../../../hardware-artifacts/src/order-links.js'
import type {
  DiscoveryInfo, HardwareProjectInfo, InstallationsInfo, NativeApplication,
} from './model.js'
import type {
  BrowseOutcome, InstallJob, SetupRequestView, ToolchainId, ToolchainStatus, ToolSource, ValidationOutcome,
} from './toolchain.js'

const PREFIX = '/api/v1/hardware'
/** The engineering workbench's BOM route: the one PCBA order entry point. */
const BOM_PREFIX = '/api/v1/engineering-workbench/bom'

interface Envelope<T> {
  readonly ok?: boolean
  readonly error?: { readonly code?: string; readonly message?: string }
  readonly data?: T
  readonly [key: string]: unknown
}

/**
 * One failed call → one `Error` whose message is already user-facing zh_CN.
 *
 * The route envelope carries a stable `code`, so the sentence is chosen here
 * instead of at every render site (the panel, the stages and the settings
 * section all show `error.message`). The code stays on the error object for
 * callers that branch on it. Host detail survives inside the message only when
 * {@link describeHostError} judges it technical rather than prose.
 */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${PREFIX}${path}`, init)
  const body = await response.json().catch(() => undefined) as Envelope<T> | undefined
  if (!response.ok || body?.ok === false) {
    const code = body?.error?.code
    const detail = body?.error?.message ?? `HTTP ${response.status}`
    const error = new Error(describeHostError(code, detail))
    throw code === undefined ? error : Object.assign(error, { code })
  }
  return body as T
}

/**
 * Readable text of a thrown value.
 *
 * `String(new Error('x'))` is `"Error: x"`, which is why every message the UI
 * renders goes through here instead of `String(error)`.
 */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function query(cwd: string | undefined, project?: string, session?: string): string {
  const params = new URLSearchParams()
  if (cwd !== undefined && cwd !== '') params.set('cwd', cwd)
  if (project !== undefined && project !== '') params.set('project', project)
  if (session !== undefined && session !== '') params.set('session', session)
  const text = params.toString()
  return text === '' ? '' : `?${text}`
}

export async function loadProjects(cwd?: string, project?: string, session?: string): Promise<DiscoveryInfo> {
  const body = await request<DiscoveryInfo>(`/projects${query(cwd, project, session)}`)
  const fallback: DiscoveryInfo = {
    cwd: body.cwd,
    projects: Array.isArray(body.projects) ? body.projects : [],
    ...(body.selected === undefined ? {} : { selected: body.selected as HardwareProjectInfo }),
    ...(body.issue === undefined ? {} : { issue: body.issue }),
  }
  return fallback
}

export async function loadInstallations(): Promise<InstallationsInfo> {
  return request<InstallationsInfo>('/installations')
}

export async function environment(): Promise<{ text?: string; childEnv?: Record<string, string> }> {
  return request<{ text?: string; childEnv?: Record<string, string> }>('/environment')
}

/**
 * Ask the Desktop shell to step back while another native application opens.
 *
 * Absent outside the Desktop application (and in browser tests); a shell that
 * cannot hide its window leaves the successful launch as it was.
 */
async function hideDesktopForExternalApp(): Promise<void> {
  const desktop = (globalThis as {
    readonly dshDesktop?: { readonly hideForExternalApp?: () => void | Promise<void> }
  }).dshDesktop
  try {
    await desktop?.hideForExternalApp?.()
  } catch {
    // Hiding is best-effort: the Host already confirmed the native launch.
  }
}

export async function openArtifact(requestBody: {
  application: NativeApplication
  artifactPath: string
  kind: string
  projectPath?: string
  session?: string
}): Promise<void> {
  await request('/open', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(requestBody),
  })
  await hideDesktopForExternalApp()
}

/** Saved text of one authorized `.kicad_sch` or `.kicad_pcb`. */
export interface ArtifactSource {
  readonly path: string
  readonly kind: 'schematic' | 'pcb'
  readonly revision: string
  readonly bytes: number
  readonly mtimeMs?: number
  readonly text: string
}

export async function loadArtifactSource(
  artifactPath: string,
  options: {
    readonly signal?: AbortSignal
    readonly expectedRevision?: string
    readonly session?: string
    /** Workspace root the panel already discovered; the host adds it to the session's own. */
    readonly cwd?: string
  } = {},
): Promise<ArtifactSource> {
  const params = new URLSearchParams({ path: artifactPath })
  if (options.expectedRevision !== undefined && options.expectedRevision !== '') {
    params.set('revision', options.expectedRevision)
  }
  if (options.session !== undefined && options.session !== '') params.set('session', options.session)
  if (options.cwd !== undefined && options.cwd !== '') params.set('cwd', options.cwd)
  return request<ArtifactSource>(`/source?${params.toString()}`, options.signal === undefined ? {} : { signal: options.signal })
}

/** Generated PCB GLB for one authorized `.kicad_pcb`. */
export interface GlbArtifact {
  readonly url: string
  readonly path: string
  readonly revision: string
  readonly bytes: number
  readonly generatedAt: string
  readonly cached: boolean
}

/** Grouped BOM rows produced by the host from the saved root schematic. */
export interface BomRecord {
  readonly references: readonly string[]
  readonly quantity: number
  readonly value: string
  readonly footprint: string
  readonly dnp: boolean
  readonly fields: Readonly<Record<string, string>>
}

export interface BomProjection {
  readonly path: string
  readonly revision: string
  readonly generatedAt: string
  readonly cached: boolean
  readonly rows: readonly BomRecord[]
  readonly source: string
}

export async function loadBom(
  artifactPath: string,
  options: { readonly session?: string; readonly cwd?: string; readonly signal?: AbortSignal } = {},
): Promise<BomProjection> {
  return request<BomProjection>('/bom', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      path: artifactPath,
      ...(options.session === undefined ? {} : { session: options.session }),
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  })
}

/** Prepare the GLB; the returned `url` is served by the same host route. */
export async function prepareBoardGlb(
  artifactPath: string,
  cwd?: string,
  signal?: AbortSignal,
  session?: string,
): Promise<GlbArtifact & { readonly url: string }> {
  return request<GlbArtifact & { readonly url: string }>('/glb', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      path: artifactPath,
      ...(cwd === undefined ? {} : { cwd }),
      ...(session === undefined ? {} : { session }),
    }),
    ...(signal === undefined ? {} : { signal }),
  })
}

/** What the Order destination may do, as the host sees it. */
export interface OrderConfigInfo {
  readonly configured: boolean
  readonly baseUrl: string
  /** A signed-in Huaqiu session or an explicitly configured token. */
  readonly hasToken: boolean
  readonly provider: string
}

export async function loadOrderConfig(): Promise<OrderConfigInfo> {
  return request<OrderConfigInfo>('/order')
}

export interface BoardFactsInfo {
  readonly layers: number
  readonly widthMm: number
  readonly heightMm: number
  readonly thicknessMm: number
  readonly minTrackMm?: number
  readonly minViaDrillMm?: number
  readonly outerOz?: number
  readonly innerOz?: number
}

export interface PackageInfo {
  readonly zipName: string
  readonly zipBytes: number
  readonly files: readonly { readonly name: string; readonly bytes: number }[]
}

/** A fabrication package prepared on the host; nothing has been uploaded. */
export interface FabricationProjection {
  readonly boardPath: string
  readonly revision: string
  readonly generatedAt: string
  readonly facts: BoardFactsInfo
  readonly archive: PackageInfo
  readonly assembly?: {
    readonly positions: number
    readonly bomLines: number
    readonly positionsBytes: number
    readonly bomBytes: number
  }
}

export async function prepareFabrication(
  boardPath: string,
  schematicPath?: string,
  cwd?: string,
  signal?: AbortSignal,
  session?: string,
): Promise<FabricationProjection> {
  return request<FabricationProjection>('/fabrication', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      path: boardPath,
      ...(schematicPath === undefined ? {} : { schematic: schematicPath }),
      ...(cwd === undefined ? {} : { cwd }),
      ...(session === undefined ? {} : { session }),
    }),
    ...(signal === undefined ? {} : { signal }),
  })
}

/** One fresh Gerber export for the embedded DFM application. */
export interface GerberDatasetInfo {
  readonly datasetId: string
  readonly directory: string
  readonly boardPath: string
  readonly revision: string
  readonly generatedAt: string
  readonly files: readonly { readonly name: string; readonly bytes: number }[]
  readonly totalBytes: number
}

/** Source PCB / Gerber input kinds the DFM export endpoint dispatches to. */
export type DfmExportSource = 'kicad' | 'altium' | 'allegro' | 'gerber'

/**
 * Prepare a Gerber dataset for HQDFM.
 *
 * Existing KiCad callers send `{ path }`; multi-source callers send `source`
 * plus `inputPath` (or `path`). Exported datasets are fresh directories, so a
 * failed reload leaves the previously loaded dataset untouched until release.
 */
export async function exportDfmGerber(requestBody: {
  readonly path?: string
  readonly inputPath?: string
  readonly source?: DfmExportSource
  readonly session?: string
}): Promise<GerberDatasetInfo> {
  const body = await request<{ readonly dataset: GerberDatasetInfo }>('/dfm/export', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(requestBody),
  })
  return body.dataset
}

/** Delete a temporary Gerber dataset once HQDFM no longer shows it. */
export async function releaseDfmGerber(datasetId: string): Promise<boolean> {
  const body = await request<{ readonly released?: boolean }>('/dfm/release', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ datasetId }),
  })
  return body.released === true
}

/** One placed order, as returned by the host after the backend answered. */
export interface PlacedOrder {
  readonly kind: 'pcb' | 'smt'
  /** The exact URL KiCad's own action loads in its order webview. */
  readonly orderUrl: string
  /** The backend's raw URL, before KiCad's query parameters were added. */
  readonly responseUrl: string
  readonly launched: boolean
  readonly launcher?: string
  readonly status: 'launched' | 'ready'
  readonly message: string
  readonly endpoint: string
  readonly archive: PackageInfo
  readonly assembly?: FabricationProjection['assembly']
  /** Set when the order was placed from a prepared Workbench BOM snapshot. */
  readonly snapshotId?: string
}

/**
 * Submit one order. The upload is the user's click on the order card, so there
 * is no confirmation flag to pass and no second dialog to satisfy: the panel
 * shows the exact package first, then posts it. The host never opens the page
 * by itself — the client shows `orderUrl` in its own Browser tab.
 */
export async function placeOrder(
  kind: 'pcb' | 'smt',
  requestBody: {
    path: string
    schematic?: string
    /** Workspace root of the panel's session; the base for a relative path. */
    cwd?: string
    session?: string
    quantity?: number
  },
  signal?: AbortSignal,
): Promise<PlacedOrder> {
  return request<PlacedOrder>(`/order/${kind}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(requestBody),
    ...(signal === undefined ? {} : { signal }),
  })
}

/**
 * One PCBA order, from the stored BOM document.
 *
 * There used to be a second endpoint for this (`/api/v1/hardware/order/smt`) that
 * re-exported the schematic's BOM at upload time, which meant the parts a person
 * had reviewed in the Workbench were not necessarily the parts that were bought.
 * Now the panel does what the agent tools do: prepare a snapshot of the document,
 * then submit that snapshot for Huaqiu to validate.
 */
export async function placeSmtOrder(
  requestBody: {
    readonly board: string
    readonly cwd?: string
    readonly session?: string
    readonly quantity?: number
  },
  signal?: AbortSignal,
): Promise<PlacedOrder> {
  const { quantity, ...fields } = requestBody
  const snapshot = await bomCall<{ snapshot: { snapshotId: string } }>('prepare-order', {
    ...fields,
    // The board quantity is what the quote is priced on, so it belongs to the
    // snapshot — the thing the person reviews — not to the submit that follows.
    ...(quantity === undefined ? {} : { assemblyQty: quantity }),
    ...(signal === undefined ? {} : { signal }),
  })
  return await bomCall<PlacedOrder>('submit-order', {
    ...(requestBody.cwd === undefined ? {} : { cwd: requestBody.cwd }),
    ...(requestBody.session === undefined ? {} : { session: requestBody.session }),
    snapshotId: snapshot.snapshot.snapshotId,
    ...(signal === undefined ? {} : { signal }),
  })
}

/**
 * The Workbench BOM route.
 *
 * Failures include a host error code and message.
 */
async function bomCall<T>(
  operation: string,
  body: Record<string, unknown> & { readonly signal?: AbortSignal },
): Promise<T> {
  const { signal, ...fields } = body
  const response = await fetch(BOM_PREFIX, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ operation, ...fields }),
    ...(signal === undefined ? {} : { signal }),
  })
  const payload = await response.json().catch(() => undefined) as
    { readonly error?: string; readonly code?: string } | undefined
  if (!response.ok) {
    const message = describeHostError(payload?.code, payload?.error ?? `HTTP ${response.status}`)
    throw Object.assign(new Error(message), { code: payload?.code })
  }
  return payload as T
}

/** Resolve a quote or order list against the current Desktop login on every open. */
export async function resolveOrderUrl(url: string): Promise<string> {
  const result = await request<{ url: string }>('/order/resolve', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: orderReference(url) }),
    cache: 'no-store',
  })
  if (!new URL(result.url).searchParams.get('token')) throw new Error(describeHostError('order-sign-in', ''))
  return result.url
}

/** Hand an already-created order page back to the OS default browser. */
export async function openOrderUrl(url: string): Promise<{ readonly launched: boolean; readonly command: string }> {
  return request<{ readonly launched: boolean; readonly command: string }>('/order/open', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url }),
  })
}

/**
 * Toolchain capability calls (`/api/v1/hardware/toolchain`).
 *
 * Every read is a poll: the Host owns the truth, including whether a job is
 * still running, so nothing here caches. `install` is the one call that answers
 * a *state* rather than a failure when a download is impossible (no manifest
 * entry for this platform) — that state is the UI's cue to offer the official
 * page instead (§9.2/§14.2), which is why it resolves to `undefined`.
 */
/** `?job=a,b` — the panel watches both tools' runs at once, so ids travel together. */
export async function loadToolchainStatus(jobIds?: readonly string[]): Promise<ToolchainStatus> {
  const ids = (jobIds ?? []).filter(id => id !== '')
  const suffix = ids.length === 0 ? '' : `?job=${encodeURIComponent(ids.join(','))}`
  return request<ToolchainStatus>(`/toolchain/status${suffix}`)
}

/** Validate one path without persisting it (the input's own verdict). */
export async function validateToolchain(tool: ToolchainId, path: string): Promise<ValidationOutcome> {
  return request<ValidationOutcome>('/toolchain/validate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tool, path }),
  })
}

/** Validate and persist one path; the Host settings service stays authoritative. */
export async function saveToolchain(
  tool: ToolchainId,
  path: string,
  source: ToolSource,
): Promise<ValidationOutcome> {
  return request<ValidationOutcome>('/toolchain/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tool, path, source }),
  })
}

/** Open the Host's native chooser for one tool; a cancellation is not an error. */
export async function browseToolchain(tool: ToolchainId): Promise<BrowseOutcome> {
  return request<BrowseOutcome>('/toolchain/browse', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tool }),
  })
}

/** Start the manifest download for one tool; `undefined` means "not offered here". */
export async function installToolchain(tool: ToolchainId): Promise<InstallJob | undefined> {
  const body = await request<{ readonly job?: InstallJob }>('/toolchain/install', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tool }),
  })
  return body.job
}

/**
 * Ask the Host to stop one running job.
 *
 * `true` means the request reached a job that was still running — **not** that it
 * has stopped: aria2 or 7-Zip may still be finishing, and the terminal phase only
 * arrives through the next status poll (`docs/tasks/simplify-hardware-toolchain.md`
 * §8.1). `false` means there was nothing left to signal.
 */
export async function cancelToolchain(id: string): Promise<boolean> {
  const body = await request<{ readonly cancelled?: boolean }>('/toolchain/cancel', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  return body.cancelled === true
}

/** Start background discovery (answers immediately, verdicts arrive by poll). */
export async function startToolchainDiscovery(tool?: ToolchainId): Promise<void> {
  await request('/toolchain/discover', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(tool === undefined ? {} : { tool }),
  })
}

/**
 * Read only the installer's handoff (`/toolchain/setup-request`).
 *
 * Cheap enough for an idle beat: the Host answers from one stat, without
 * resolving either toolchain. A pending answer is the client's cue to take the
 * full status (which is what derives `remaining`).
 */
export async function loadToolchainSetupRequest(): Promise<SetupRequestView> {
  const body = await request<{ readonly setupRequest: SetupRequestView }>('/toolchain/setup-request')
  return body.setupRequest
}

/**
 * Consume the installer's hardware-environment handoff.
 *
 * The request itself arrives inside the status poll, so this call carries no
 * payload: it is the acknowledgement that the page opened with that selection,
 * and the only write that deletes the file (§3 step 6).
 */
export async function acceptToolchainSetupRequest(): Promise<boolean> {
  const body = await request<{ readonly accepted?: boolean }>('/toolchain/setup-request/accept', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  })
  return body.accepted === true
}


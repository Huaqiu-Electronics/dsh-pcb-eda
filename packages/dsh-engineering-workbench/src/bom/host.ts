/**
 * Host half of the BOM: routes, agent tools, and the one store per host context.
 *
 * Everything a human can do to a BOM, an agent can do too — both call the same
 * `ProjectBomStore` methods through this file, and both end up in the same
 * revision-checked write queue. There is no approval path and no second writer.
 *
 * The routes are `POST` only and loopback only, for the same reason the
 * project-context routes are: they write a project's purchasing decisions, and a
 * page on another origin must not be able to post one.
 *
 * @module
 */

import { lstat, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { validSnapshot, type BomSnapshot } from '../bom-snapshot'
import { readProjectContext } from '../context/host'
import { samePath } from '../context/paths'
import { invalidateAgentContext } from '../context/agent-cache'
import type { HardwareProjectInfo } from '../../../dsh-hardware-ui/src/client/model'
import { KicadAdapter } from './adapters/kicad'
import { UnavailableAdapter } from './adapters/fixture'
import type { EdaAdapter } from './adapter'
import { rebuildGroups, type BomGroup } from './grouping'
import type { BomActor, BomDocument, CandidateRecord } from './model'
import { BomError, BOM_OPERATION_KINDS, parseOperations, type BomOperation } from './operations'
import { OrderBlockedError, type BoardPosition, type OrderSnapshot } from './order'
import type { BomPayload } from './payload'
import { searchCandidates, searchQueryOf } from './search'
import { ProjectBomStore, projectKeyOf, RevisionConflictError, type ProjectRef, type StorageFacility } from './store'
import { toView } from './view'

/** The single BOM endpoint; the operation is in the body, not the path. */
export const BOM_ROUTE = '/api/v1/engineering-workbench/bom'

/**
 * The same document, announced rather than polled.
 *
 * A write by either actor — the panel or an agent tool — commits through one store,
 * and this stream is that store's commit announcement. Without it the panel showed
 * whatever it had read when it mounted, so an agent's edit only appeared after a
 * manual refresh.
 */
export const BOM_EVENTS_ROUTE = `${BOM_ROUTE}/events`

interface HostContext {
  get?: (name: string) => unknown
  logger?: { warn?: (message: string) => void; info?: (message: string) => void }
}

/** The hardware service, as `hardware-artifacts` publishes it. */
interface HardwareService {
  installations(): { kicad?: { cli?: string } }
  placeOrder(request: Record<string, unknown>): Promise<{ orderUrl: string; status: string; message: string }>
}

interface ToolLike {
  execute(args: unknown, options?: { signal?: AbortSignal }): Promise<unknown>
}

interface RegistryLike {
  get(name: string): ToolLike | undefined
  register(tool: unknown): (() => void) | void
}

const service = <T>(ctx: HostContext, name: string): T | undefined => {
  const get = ctx.get
  return typeof get === 'function' ? (get.call(ctx, name) as T | undefined) : undefined
}

const log = (ctx: HostContext, message: string): void => {
  const warn = ctx.logger?.warn
  if (typeof warn === 'function') warn.call(ctx.logger, `engineering-workbench bom: ${message}`)
}

/** One store per host context: a second `open` of the same domain name rejects. */
const storeFor = new WeakMap<object, ProjectBomStore>()

export function bomStore(ctx: HostContext): ProjectBomStore {
  const existing = storeFor.get(ctx)
  if (existing !== undefined) return existing
  const store = new ProjectBomStore({
    facility: () => service<StorageFacility>(ctx, 'storageDomain'),
    warn: message => log(ctx, message),
  })
  void store.ready()
  storeFor.set(ctx, store)
  return store
}

/** Release the store this context opened. */
export async function closeBom(ctx: object): Promise<void> {
  const store = storeFor.get(ctx)
  storeFor.delete(ctx)
  await store?.close()
}

/** The adapter for this host: KiCad when it is installed, otherwise a refusal. */
function adapterFor(ctx: HostContext): EdaAdapter {
  const hardware = service<HardwareService>(ctx, 'hardwareArtifacts')
  if (hardware === undefined) {
    return new UnavailableAdapter('Enable the Hardware Engineering plugin to read the design BOM.')
  }
  if ((hardware.installations().kicad?.cli ?? '') === '') {
    return new UnavailableAdapter('Configure KiCad in Settings → Hardware to read the design BOM.')
  }
  return new KicadAdapter(hardware)
}

/** The project a request is about, or a refusal naming why there is none. */
async function resolveProject(
  ctx: HostContext,
  options: { session?: string; cwd?: string; project?: string },
): Promise<HardwareProjectInfo> {
  if ((options.session ?? '') === '' && (options.project ?? '') === '') {
    throw new BomError('invalid', 'A session or a project path is required.')
  }
  const sessionId = (options.session ?? '').trim()
  const wanted = (options.project ?? '').trim()
  if (sessionId === '' && wanted !== '') {
    // A bare project path with no session: the agent named the project itself.
    // The path is the file, so the discovery root is its own directory — asking
    // discovery to walk the file answered "no project" for every path.
    const discovery = service<{ discover(cwd: string, explicit?: string): { projects: HardwareProjectInfo[] } }>(ctx, 'hardwareArtifacts')
    const found = discovery?.discover(dirname(wanted), wanted)?.projects?.[0]
    if (found !== undefined) return found
    throw new BomError('not-found', `No project at ${wanted}.`)
  }
  const view = await readProjectContext(ctx, {
    sessionId,
    ...(options.cwd === undefined ? {} : { cwdHint: options.cwd }),
  })
  if (wanted !== '') {
    // An explicit path is a claim, not a hint: a path this Session cannot open is
    // refused instead of being swapped for the active project, because the caller
    // would then read, edit and order a different board than the one it named.
    const named = view.projects.find(candidate => samePath(candidate.path, wanted))
      ?? confirmProject(ctx, view, wanted)
    if (named === undefined) {
      throw new BomError('not-found', `${wanted} is not a project this session can open${view.projectPath === undefined ? '' : ` (active: ${view.projectPath})`}.`)
    }
    return named
  }
  const project = view.project
  if (project === undefined) {
    throw new BomError('not-found', view.message ?? `No KiCad project is resolved for this session (${view.status}).`)
  }
  return project
}

/**
 * Confirm an explicit project path that is not in the workspace's discovered list.
 *
 * A project the user located outside the workspace is still a project; discovery
 * accepts an absolute path on a scope of its own, so confirming one does not
 * rewrite the list the panel is showing.
 */
function confirmProject(
  ctx: HostContext,
  view: { cwd: string },
  wanted: string,
): HardwareProjectInfo | undefined {
  const discovery = service<{ discover(cwd: string, explicit?: string, sessionId?: string): { projects: HardwareProjectInfo[] } }>(ctx, 'hardwareArtifacts')
  if (discovery === undefined) return undefined
  try {
    return discovery.discover(view.cwd, wanted)?.projects?.[0]
  } catch {
    return undefined
  }
}

function refOf(project: HardwareProjectInfo): ProjectRef {
  return { projectId: projectKeyOf(project.path), projectPath: project.path }
}

/** What every read-like answer carries: the document, and its derived groups. */
export type { BomPayload }

function payloadOf(document: BomDocument, groups: BomGroup[], extra: { synced: boolean; warning?: string }): BomPayload {
  return {
    projectPath: document.projectPath,
    projectId: document.projectId,
    document,
    groups,
    synced: extra.synced,
    ...(extra.warning === undefined ? {} : { warning: extra.warning }),
  }
}

/** Read the stored document without touching the design. */
export async function bomRead(
  ctx: HostContext,
  options: { session?: string; cwd?: string; project?: string },
): Promise<BomPayload> {
  const project = await resolveProject(ctx, options)
  const store = bomStore(ctx)
  const ref = refOf(project)
  const document = await store.read(ref)
  return payloadOf(document, store.groups(document), { synced: false })
}

/**
 * Reconcile against the design and answer the result.
 *
 * This is the only path that creates or archives design components. A failure to
 * read the design is reported, not fatal: the stored BOM stays readable and
 * editable, which is the whole point of owning the document.
 */
export async function bomSync(
  ctx: HostContext,
  options: {
    session?: string
    cwd?: string
    project?: string
    signal?: AbortSignal
    importLegacy?: boolean
    actor?: BomActor
  },
): Promise<BomPayload> {
  const project = await resolveProject(ctx, options)
  const store = bomStore(ctx)
  const ref = refOf(project)
  const adapter = adapterFor(ctx)
  const extracted = await adapter.extractComponents(project, {
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  })
  let document = await store.reconcile(ref, extracted, options.actor ?? 'user')
  let warning: string | undefined
  if (options.importLegacy !== false && document.legacyImportedAt === undefined) {
    const snapshot = await readLegacySnapshot(project)
    if (snapshot !== undefined) {
      const imported = await store.importLegacy(ref, snapshot)
      document = imported.document
      if (imported.migrated > 0) {
        warning = `Recovered ${String(imported.migrated)} purchase decision(s) from the previous BOM file.`
      }
    }
  }
  // The revision moved, so the agent's cached summary is stale.
  invalidateAgentContext(ctx, options.session)
  return payloadOf(document, store.groups(document), {
    synced: true,
    ...(warning === undefined ? {} : { warning }),
  })
}

/** Apply a batch of operations on behalf of either actor. */
export async function bomApply(
  ctx: HostContext,
  options: {
    session?: string
    cwd?: string
    project?: string
    baseRevision?: number
    operations: unknown
    actor?: BomActor
  },
): Promise<BomPayload> {
  const project = await resolveProject(ctx, options)
  const store = bomStore(ctx)
  const ref = refOf(project)
  const document = await store.read(ref)
  const baseRevision = options.baseRevision ?? document.revision
  const operations = parseOperations(options.operations)
  const next = await store.applyOperations(ref, baseRevision, operations, options.actor ?? 'user')
  // A committed write moves the revision, so the agent's cached summary is stale.
  invalidateAgentContext(ctx, options.session)
  return payloadOf(next, store.groups(next), { synced: false })
}

/** Search the catalogue for one group, optionally recording the shortlist. */
export async function bomSearch(
  ctx: HostContext,
  options: {
    session?: string
    cwd?: string
    project?: string
    procurementItemId?: string
    query?: string
    baseRevision?: number
    signal?: AbortSignal
    actor?: BomActor
  },
): Promise<{ candidates: CandidateRecord[]; payload?: BomPayload }> {
  const project = await resolveProject(ctx, options)
  const store = bomStore(ctx)
  const ref = refOf(project)
  let document = await store.read(ref)
  const groups = store.groups(document)
  const item = options.procurementItemId === undefined
    ? undefined
    : document.procurementItems.find(candidate => candidate.procurementItemId === options.procurementItemId)
  const group = options.procurementItemId === undefined
    ? undefined
    : groups.find(candidate => candidate.procurementItemId === options.procurementItemId)
  if (options.procurementItemId !== undefined && (item === undefined || group === undefined)) {
    throw new BomError('not-found', `No procurement item ${options.procurementItemId}.`)
  }
  const query = (options.query ?? '').trim() !== ''
    ? (options.query as string).trim()
    : group === undefined
      ? ''
      : searchQueryOf({
        value: group.value,
        footprint: group.footprint,
        ...(group.mpn === undefined ? {} : { mpn: group.mpn }),
        ...(group.description === '' ? {} : { description: group.description }),
      })
  if (query === '') throw new BomError('invalid', 'A search query or a procurement item is required.')

  const tools = service<RegistryLike>(ctx, 'tools')
  if (tools === undefined || typeof tools.get !== 'function') {
    throw new BomError('unavailable', 'The Huaqiu catalogue tools are not available in this Host.')
  }
  const candidates = await searchCandidates(tools, query, options.signal)
  if (item === undefined || options.procurementItemId === undefined) return { candidates }

  // Recording the shortlist is a normal operation, so it goes through the same
  // revision check as every other write: two panels searching at once cannot
  // silently overwrite each other's list.
  document = await store.applyOperations(
    ref,
    options.baseRevision ?? document.revision,
    [{ kind: 'setCandidates', procurementItemId: options.procurementItemId, candidates }],
    options.actor ?? 'user',
  )
  invalidateAgentContext(ctx, options.session)
  // Answer with what the document now holds, not with what the catalogue sent: the
  // stored shortlist is the cleaned one (`null` fields dropped, numbers coerced), and
  // the agent must see exactly the list the panel renders and an order would carry.
  const stored = document.procurementItems.find(entry => entry.procurementItemId === options.procurementItemId)
  return { candidates: stored?.candidates ?? [], payload: payloadOf(document, store.groups(document), { synced: false }) }
}

/** Where board positions come from. */
async function positionsFor(
  ctx: HostContext,
  project: HardwareProjectInfo,
  board: string | undefined,
  signal: AbortSignal | undefined,
): Promise<BoardPosition[]> {
  const adapter = adapterFor(ctx)
  if (adapter.extractPositions === undefined) return []
  return await adapter.extractPositions(project, board, { ...(signal === undefined ? {} : { signal }) })
}

/** Validate and freeze the order payload. */
export async function bomPrepareOrder(
  ctx: HostContext,
  options: {
    session?: string
    cwd?: string
    project?: string
    board?: string
    assemblyQty?: number
    signal?: AbortSignal
  },
): Promise<{ snapshot: OrderSnapshot; blockers: never[] }> {
  const project = await resolveProject(ctx, options)
  const store = bomStore(ctx)
  const ref = refOf(project)
  const board = options.board ?? project.defaultBoard ?? project.boards?.[0]?.path
  const signal = options.signal ?? AbortSignal.timeout(120_000)
  const snapshot = await store.prepareOrder(
    ref,
    {
      ...(board === undefined ? {} : { board }),
      ...(options.assemblyQty === undefined ? {} : { assemblyQty: options.assemblyQty }),
    },
    { positions: async request => await positionsFor(ctx, project, request.board, signal) },
  )
  return { snapshot, blockers: [] }
}

/** Submit a prepared snapshot through the existing order flow. */
export async function bomSubmitOrder(
  ctx: HostContext,
  options: { session?: string; cwd?: string; project?: string; snapshotId: string; signal?: AbortSignal },
): Promise<{ orderUrl: string; status: string; message: string; snapshotId: string }> {
  const project = await resolveProject(ctx, options)
  const store = bomStore(ctx)
  const ref = refOf(project)
  const snapshot = await store.verifySnapshot(ref, options.snapshotId)
  const hardware = service<HardwareService>(ctx, 'hardwareArtifacts')
  if (hardware === undefined) throw new BomError('unavailable', 'The Hardware Engineering plugin is required to order.')
  const boardPath = snapshot.boardPath ?? project.defaultBoard ?? project.boards?.[0]?.path
  if (boardPath === undefined) throw new BomError('invalid', 'This project has no board to order.')
  const result = await hardware.placeOrder({
    kind: 'smt',
    boardPath,
    ...(project.schematic === undefined ? {} : { schematicPath: project.schematic.path }),
    quantity: snapshot.assemblyQty,
    // The prepared bytes, not a fresh export: this is the BOM table the human (or
    // the agent) reviewed, in the Workbench's own column set — what HQPCB accepts
    // from us now. `hardware-artifacts` uploads it verbatim and counts its rows.
    assembly: { bomCsv: snapshot.bomCsv },
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  })
  store.forgetSnapshot(options.snapshotId)
  return { ...result, snapshotId: options.snapshotId }
}

/** The old sibling snapshot, when the project still has one. */
async function readLegacySnapshot(project: HardwareProjectInfo): Promise<BomSnapshot | undefined> {
  const schematic = project.rootSheet?.path ?? project.schematic?.path
  if (schematic === undefined) return undefined
  const file = `${schematic}.hq-bom.json`
  try {
    const info = await lstat(file)
    if (!info.isFile() || info.size > 24 * 1024 * 1024) return undefined
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
    return validSnapshot(parsed) ? parsed : undefined
  } catch {
    // No file, no permission, or an old format this build cannot read: the new
    // document simply starts empty, which is the pre-existing behaviour.
    return undefined
  }
}

/** A compact description of the BOM for an agent: enough to act without a read loop. */
export function describeBom(document: BomDocument, groups: readonly BomGroup[]): unknown {
  const byId = new Map(document.components.map(component => [component.componentId, component] as const))
  const items = new Map(document.procurementItems.map(item => [item.procurementItemId, item] as const))
  return {
    projectPath: document.projectPath,
    revision: document.revision,
    assemblyQty: document.assemblyQty,
    // Every optional field below is emitted only when it has a value: a tool result
    // must be lossless JSON (`dsh-tools` re-serializes it and refuses an `undefined`
    // property), and an absent key and a `null` mean different things to the agent.
    ...(document.designUpdatedAt === undefined ? {} : { designUpdatedAt: document.designUpdatedAt }),
    unresolved: document.unresolved.map(change => ({
      extractedKey: change.extractedKey,
      designator: change.designator,
      value: change.value,
      footprint: change.footprint,
      reason: change.reason,
      detail: change.detail,
      candidates: change.candidateComponentIds.map(id => byId.get(id)?.attributes.designator).filter(Boolean),
    })),
    rows: groups.map(group => {
      const item = items.get(group.procurementItemId)
      const designators = group.componentIds
        .map(id => byId.get(id)?.attributes.designator)
        .filter((designator): designator is string => designator !== undefined)
      return {
        procurementItemId: group.procurementItemId,
        designators,
        value: group.value,
        footprint: group.footprint,
        ...(group.mpn === undefined ? {} : { mpn: group.mpn }),
        ...(group.manufacturer === undefined ? {} : { manufacturer: group.manufacturer }),
        dnp: group.dnp,
        qtyPerAssembly: group.qtyPerAssembly,
        requiredQty: group.demand,
        status: item?.status ?? 'Unquoted',
        confirmed: item?.purchase !== null && item?.purchase !== undefined && item.needsConfirmation !== true,
        purchase: item?.purchase ?? null,
        candidates: (item?.candidates ?? []).slice(0, 5).map(candidate => ({
          mpn: candidate.mpn,
          manufacturer: candidate.manufacturer,
          manufacturerId: candidate.manufacturerId,
          ...(candidate.huaqiuPn === undefined ? {} : { huaqiuPn: candidate.huaqiuPn }),
          offers: candidate.offers.length,
        })),
        ...(item?.note === undefined ? {} : { note: item.note }),
      }
    }),
  }
}

// ---------------------------------------------------------------------------
// Routes and tools
// ---------------------------------------------------------------------------

/**
 * Register the BOM route and the six agent tools.
 *
 * One route with an `operation` field, mirroring the manufacture route: the panel
 * sends the same bodies the tools build, so a disagreement between the two is a
 * bug in one payload shape rather than in two implementations.
 */
export function registerBom(ctx: HostContext & { inject: Function; effect: Function }): void {
  ctx.effect(() => () => { void closeBom(ctx) }, 'engineering workbench bom store')
  ctx.inject(['webServer'], (scope: { webServer: { register(route: unknown): unknown }; effect: Function }) =>
    scope.effect(() => scope.webServer.register({
      kind: 'exact',
      path: BOM_ROUTE,
      async handler(req: RequestLike, res: ResponseLike) {
        const json = (status: number, body: unknown): void => {
          if (res.destroyed) return
          res.statusCode = status
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify(body))
        }
        if (!trusted(req)) { json(403, { error: 'This endpoint is local only.' }); return }
        if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); res.end(); return }
        const controller = new AbortController()
        res.on('close', () => controller.abort())
        try {
          const body = await readBody(req)
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)])
          json(200, await runOperation(ctx, body, signal))
        } catch (error) {
          if (res.destroyed) return
          const status = httpStatusOf(error)
          json(status, {
            error: error instanceof Error ? error.message : String(error),
            ...(error instanceof BomError ? { code: error.code } : {}),
            ...(error instanceof OrderBlockedError ? { blockers: error.blockers } : {}),
            ...(error instanceof RevisionConflictError
              ? {
                revision: error.current.revision,
                document: error.current,
                groups: rebuildGroups(error.current.components, error.current.procurementItems, {
                  assemblyQty: error.current.assemblyQty,
                  now: error.current.updatedAt,
                  createItemId: prefixId('pending'),
                }).groups,
              }
              : {}),
          })
        }
      },
    }), 'engineering workbench bom'))
  registerBomEvents(ctx)
  registerTools(ctx)
}

/**
 * Announce commits as they happen, one event stream per open panel.
 *
 * Server-sent events rather than polling: the panel already knows the revision it
 * shows, so one line per commit is enough to keep it current, and an idle project
 * costs one keep-alive comment every 25 s instead of a request loop. The stream is
 * loopback only for the same reason the POST route is.
 */
function registerBomEvents(ctx: HostContext & { inject: Function }): void {
  ctx.inject(['webServer'], (scope: { webServer: { register(route: unknown): unknown }; effect: Function }) =>
    scope.effect(() => scope.webServer.register({
      kind: 'exact',
      path: BOM_EVENTS_ROUTE,
      async handler(req: RequestLike, res: StreamLike) {
        if (!trusted(req)) { res.writeHead(403); res.end(); return }
        if ((req.method ?? 'GET') !== 'GET') { res.writeHead(405, { allow: 'GET' }); res.end(); return }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store, no-transform',
          Connection: 'keep-alive',
          // A reverse proxy that buffers would hold every commit until the stream
          // closed, which is the same as no stream at all.
          'X-Accel-Buffering': 'no',
        })
        res.setTimeout?.(0)
        res.write(': ready\n\n')
        const stop = bomStore(ctx).subscribeCommits(commit => {
          if (res.destroyed === true) return
          res.write(`event: bom-commit\ndata: ${JSON.stringify(commit)}\n\n`)
        })
        const beat = setInterval(() => {
          if (res.destroyed === true) return
          res.write(': keep-alive\n\n')
        }, 25_000)
        beat.unref?.()
        let closed = false
        const close = (): void => {
          if (closed) return
          closed = true
          clearInterval(beat)
          stop()
        }
        res.on('close', close)
        req.on?.('close', close)
      },
    }), 'engineering workbench bom events'))
}

interface RequestLike {
  method?: string
  url?: string
  headers: Record<string, string | string[] | undefined>
  setEncoding(encoding: string): void
  on?(event: string, listener: () => void): void
  [Symbol.asyncIterator](): AsyncIterator<string>
}

interface ResponseLike {
  statusCode: number
  destroyed?: boolean
  setHeader(name: string, value: string): void
  writeHead(status: number, headers?: Record<string, string>): void
  end(body?: string): void
  on(event: string, listener: () => void): void
}

/** A response that stays open: the commit stream writes after its headers. */
interface StreamLike extends ResponseLike {
  write(chunk: string): boolean
  setTimeout?(milliseconds: number): void
}

/** Loopback only: a page on another origin must not write a purchasing decision. */
function trusted(req: RequestLike): boolean {
  const host = String(req.headers.host ?? '')
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/u.test(host)) return false
  const origin = req.headers.origin
  return origin === undefined || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/u.test(String(origin))
}

async function readBody(req: RequestLike): Promise<Record<string, unknown>> {
  req.setEncoding('utf8')
  let body = ''
  for await (const chunk of req) {
    body += chunk
    if (body.length > 1024 * 1024) throw Object.assign(new Error('The request is too large.'), { status: 413 })
  }
  if (body.trim() === '') return {}
  const parsed: unknown = JSON.parse(body)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new BomError('invalid', 'The request body must be an object.')
  }
  return parsed as Record<string, unknown>
}

/** Fresh ids for a throwaway rebuild (a conflict answer only needs the shape). */
function prefixId(prefix: string): () => string {
  let next = 0
  return () => `${prefix}-${String(next += 1)}`
}

function httpStatusOf(error: unknown): number {
  if (error instanceof OrderBlockedError) return 422
  if (error instanceof RevisionConflictError) return 409
  if (error instanceof BomError) {
    switch (error.code) {
      case 'not-found': return 404
      case 'invalid': return 400
      case 'conflict': return 409
      case 'blocked': return 422
      case 'unavailable': return 503
      default: return 500
    }
  }
  const status = (error as { status?: unknown })?.status
  return typeof status === 'number' ? status : 500
}

/** The operation dispatch shared by the route and, for reads, the tools. */
async function runOperation(
  ctx: HostContext,
  body: Record<string, unknown>,
  signal: AbortSignal,
): Promise<unknown> {
  const operation = typeof body.operation === 'string' ? body.operation : 'read'
  const session = typeof body.session === 'string' ? body.session : undefined
  const cwd = typeof body.cwd === 'string' ? body.cwd : undefined
  const project = typeof body.project === 'string' ? body.project : undefined
  const actor = body.actor === 'agent' || body.actor === 'user' ? body.actor : undefined
  const scope = { ...(session === undefined ? {} : { session }), ...(cwd === undefined ? {} : { cwd }), ...(project === undefined ? {} : { project }) }
  switch (operation) {
    case 'read':
      return await bomRead(ctx, scope)
    case 'sync':
      return await bomSync(ctx, { ...scope, signal, ...(actor === undefined ? {} : { actor }) })
    case 'apply':
      return await bomApply(ctx, {
        ...scope,
        ...(typeof body.baseRevision === 'number' ? { baseRevision: body.baseRevision } : {}),
        operations: body.operations,
        ...(actor === undefined ? {} : { actor }),
      })
    case 'search':
      return await bomSearch(ctx, {
        ...scope,
        ...(typeof body.procurementItemId === 'string' ? { procurementItemId: body.procurementItemId } : {}),
        ...(typeof body.query === 'string' ? { query: body.query } : {}),
        ...(typeof body.baseRevision === 'number' ? { baseRevision: body.baseRevision } : {}),
        signal,
        ...(actor === undefined ? {} : { actor }),
      })
    case 'prepare-order':
      return await bomPrepareOrder(ctx, {
        ...scope,
        ...(typeof body.board === 'string' ? { board: body.board } : {}),
        ...(typeof body.assemblyQty === 'number' ? { assemblyQty: body.assemblyQty } : {}),
        signal,
      })
    case 'submit-order':
      if (typeof body.snapshotId !== 'string') throw new BomError('invalid', 'A snapshot id is required.')
      return await bomSubmitOrder(ctx, { ...scope, snapshotId: body.snapshotId, signal })
    default:
      throw new BomError('invalid', `Unknown BOM operation ${operation}.`)
  }
}

/**
 * The DSH Session one tool execution belongs to.
 *
 * Read from `exec.agent.id`, which is where the tool contract actually puts it
 * (`ToolExecutionInput.agent: Agent`, `Agent.id: SessionId`). The older guesses —
 * `exec.sessionId`, `exec.session.id`, `exec.context.sessionId` — are kept as a
 * fallback for a Host that spells execution identity differently, because a wrong
 * guess here silently degrades every BOM tool to "no project": the execution has
 * no session, `resolveProject` refuses, and the agent is told to name a path the
 * conversation already had.
 */
export function sessionOfExec(exec: unknown): string | undefined {
  const scope = exec as {
    agent?: { id?: unknown }
    sessionId?: unknown
    session?: { id?: unknown }
    context?: { sessionId?: unknown }
  } | undefined
  const candidates = [scope?.agent?.id, scope?.sessionId, scope?.session?.id, scope?.context?.sessionId]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim() !== '') return candidate.trim()
  }
  return undefined
}

/** One tool per job, not one per field. */
function registerTools(ctx: HostContext & { tools?: RegistryLike; effect: Function }): void {
  const tools = ctx.tools
  if (tools === undefined || typeof tools.register !== 'function') return
  const sessionOf = sessionOfExec
  const text = (_args: unknown, value: unknown): { type: string; text: string }[] =>
    [{ type: 'text', text: JSON.stringify(value) }]

  ctx.effect(() => tools.register({
    name: 'bom_read',
    description: 'Read the engineering Workbench BOM: design attributes and designators, procurement status and selected part, candidates, assembly quantity and required quantity, unresolved component changes, revision and design extraction time. Read this before editing so the revision you send is current.',
    parameters: { type: 'object', additionalProperties: false, properties: {
      project: { type: 'string', description: 'Project path, when several projects exist.' },
    } },
    output: { schema: {}, render: text },
    async execute(args: { project?: string }, exec: unknown) {
      const session = sessionOf(exec)
      const payload = await bomRead(ctx, {
        ...(session === undefined ? {} : { session }),
        ...(args?.project === undefined ? {} : { project: args.project }),
      })
      return describeBom(payload.document, payload.groups)
    },
  }), 'bom read tool')

  ctx.effect(() => tools.register({
    name: 'bom_sync',
    description: 'Synchronize the persisted Workbench BOM with the project design: add newly drawn components, archive removed ones, and keep every existing purchase decision and manual component. The BOM stays readable and editable if the design cannot be read. Returns the updated BOM projection and revision.',
    parameters: { type: 'object', additionalProperties: false, properties: {
      project: { type: 'string' },
    } },
    output: { schema: {}, render: text },
    async execute(args: { project?: string }, exec: unknown) {
      const session = sessionOf(exec)
      const payload = await bomSync(ctx, {
        ...(session === undefined ? {} : { session }),
        ...(args?.project === undefined ? {} : { project: args.project }),
        actor: 'agent',
      })
      return describeBom(payload.document, payload.groups)
    },
  }), 'bom sync tool')

  ctx.effect(() => tools.register({
    name: 'bom_search',
    description: 'Search the Huaqiu catalogue for one procurement item of the BOM and record the candidates on it. Returns MPN, manufacturer, Huaqiu PN and offers. Use bom_apply to select and confirm a purchase afterwards.',
    parameters: { type: 'object', additionalProperties: false, required: ['procurementItemId'], properties: {
      procurementItemId: { type: 'string', description: 'Target item id from bom_read.' },
      query: { type: 'string', description: 'Search text; defaults to the item’s MPN or value.' },
      project: { type: 'string' },
    } },
    output: { schema: {}, render: text },
    async execute(args: { procurementItemId: string; query?: string; project?: string }, exec: unknown) {
      const session = sessionOf(exec)
      const result = await bomSearch(ctx, {
        ...(session === undefined ? {} : { session }),
        ...(args?.project === undefined ? {} : { project: args.project }),
        procurementItemId: args.procurementItemId,
        ...(args?.query === undefined ? {} : { query: args.query }),
        actor: 'agent',
      })
      return {
        candidates: result.candidates,
        ...(result.payload === undefined ? {} : { revision: result.payload.document.revision }),
      }
    },
  }), 'bom search tool')

  ctx.effect(() => tools.register({
    name: 'bom_apply',
    description: 'Apply BOM operations to the Workbench BOM — the same operations the panel uses. Every operation is an object whose discriminator is "kind" (not "type"), one operation per decision. Shapes: '
      + '{"kind":"setAssemblyQty","value":5} · '
      + '{"kind":"setPurchase","procurementItemId":"p_…","purchase":{"mpn":"…","manufacturer":"…","hqpn":"…"}} (choosing is not confirming) · '
      + '{"kind":"confirmPurchase","procurementItemId":"p_…"} (needs a purchase first) · '
      + '{"kind":"clearPurchase","procurementItemId":"p_…"} · '
      + '{"kind":"setCandidates","procurementItemId":"p_…","candidates":[{"mpn":"…","manufacturer":"…"}]} · '
      + '{"kind":"rejectCandidate","procurementItemId":"p_…","candidateId":"…"} · '
      + '{"kind":"setNote","procurementItemId":"p_…","note":"…"} · '
      + '{"kind":"addManualComponent","attributes":{"designator":"TP1","value":"…"}} · '
      + '{"kind":"editManualComponent","componentId":"c_…","attributes":{"designator":"TP1"}} · '
      + '{"kind":"archiveComponent","componentId":"c_…"} · '
      + '{"kind":"resolveComponent","extractedKey":"…"}. '
      + 'Send the revision from bom_read; a stale revision is refused with the current one. Leaving items unselected is allowed — a missing purchase does not block an order.',
    parameters: { type: 'object', additionalProperties: false, required: ['baseRevision', 'operations'], properties: {
      baseRevision: { type: 'number', description: 'Document revision this batch is based on.' },
      operations: { type: 'array', items: { type: 'object', properties: { kind: { type: 'string', enum: [...BOM_OPERATION_KINDS] } } }, description: 'BOM operations, in order; each carries its own "kind".' },
      project: { type: 'string' },
    } },
    output: { schema: {}, render: text },
    async execute(args: { baseRevision: number; operations: BomOperation[]; project?: string }, exec: unknown) {
      const session = sessionOf(exec)
      const payload = await bomApply(ctx, {
        ...(session === undefined ? {} : { session }),
        ...(args?.project === undefined ? {} : { project: args.project }),
        baseRevision: args.baseRevision,
        operations: args.operations,
        actor: 'agent',
      })
      return describeBom(payload.document, payload.groups)
    },
  }), 'bom apply tool')

  ctx.effect(() => tools.register({
    name: 'bom_prepare_order',
    description: 'Validate the BOM and freeze an immutable PCBA order snapshot from the persisted purchasing decisions. Missing purchase selections do not block: the vendor portal matches or skips those lines, so the snapshot carries the row as the BOM shows it. Returns blockers only for parts with no board position, or the snapshot id and the Workbench BOM CSV that will be uploaded. Pass the snapshot id to bom_submit_order.',
    parameters: { type: 'object', additionalProperties: false, properties: {
      assemblyQty: { type: 'number', description: 'Build quantity; sets the BOM assembly quantity.' },
      board: { type: 'string', description: 'Board path, when the project has several.' },
      project: { type: 'string' },
    } },
    output: { schema: {}, render: text },
    async execute(args: { assemblyQty?: number; board?: string; project?: string }, exec: unknown) {
      const session = sessionOf(exec)
      try {
        const result = await bomPrepareOrder(ctx, {
          ...(session === undefined ? {} : { session }),
          ...(args?.project === undefined ? {} : { project: args.project }),
          ...(args?.assemblyQty === undefined ? {} : { assemblyQty: args.assemblyQty }),
          ...(args?.board === undefined ? {} : { board: args.board }),
        })
        return {
          ready: true,
          snapshotId: result.snapshot.snapshotId,
          documentRevision: result.snapshot.documentRevision,
          assemblyQty: result.snapshot.assemblyQty,
          rows: result.snapshot.rows,
          positions: result.snapshot.positions.length,
          bomCsv: result.snapshot.bomCsv,
        }
      } catch (error) {
        if (error instanceof OrderBlockedError) {
          return { ready: false, blockers: error.blockers }
        }
        throw error
      }
    },
  }), 'bom prepare order tool')

  ctx.effect(() => tools.register({
    name: 'bom_submit_order',
    description: 'Submit a prepared PCBA order snapshot through the existing order flow. The snapshot must still match the current BOM revision; prepare again if it does not. This places a real order.',
    parameters: { type: 'object', additionalProperties: false, required: ['snapshotId'], properties: {
      snapshotId: { type: 'string', description: 'Snapshot id from bom_prepare_order.' },
      project: { type: 'string' },
    } },
    output: { schema: {}, render: text },
    async execute(args: { snapshotId: string; project?: string }, exec: unknown) {
      const session = sessionOf(exec)
      const result = await bomSubmitOrder(ctx, {
        ...(session === undefined ? {} : { session }),
        ...(args?.project === undefined ? {} : { project: args.project }),
        snapshotId: args.snapshotId,
      })
      return result
    },
  }), 'bom submit order tool')
}

export { toView }

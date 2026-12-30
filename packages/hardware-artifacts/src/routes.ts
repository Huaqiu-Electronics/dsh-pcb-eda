/** Read-only HTTP surface for the Hardware Engineering client. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import type { ArtifactKind, HardwareArtifactService, NativeApplication } from './service.js'
import { isDfmSource } from './dfm-export.js'
import type { ToolchainId, ToolchainManager } from './toolchain/index.js'

export const HARDWARE_ROUTE_PREFIX = '/api/v1/hardware'

/** Prefix owned by the toolchain capability, beside the artifact routes. */
export const TOOLCHAIN_ROUTE_PREFIX = `${HARDWARE_ROUTE_PREFIX}/toolchain`

/**
 * Resolve the workspace root of one DSH session, host-side.
 *
 * Supplied by the plugin from the `sessions` service, so the base for an
 * authorization check comes from the session header rather than from a value
 * the browser sent — and never from whichever session discovered last.
 */
export type WorkspaceResolver = (sessionId: string) => Promise<string | undefined> | string | undefined

export interface HardwareHandlerOptions {
  readonly resolveWorkspace?: WorkspaceResolver
  /** Toolchain status/validation/discovery/install surface, when mounted. */
  readonly toolchain?: ToolchainManager
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), ...headers })
  res.end(text)
}

function isTrustedRequest(req: IncomingMessage): boolean {
  const host = String(req.headers.host ?? '')
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) return false
  const origin = req.headers.origin
  return origin === undefined || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(String(origin))
}

async function readJson(req: IncomingMessage, maxBytes = 64 * 1024): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string)
    size += buffer.byteLength
    if (size > maxBytes) throw Object.assign(new Error('request body too large'), { status: 413 })
    chunks.push(buffer)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function failure(error: unknown): { status: number; body: unknown } {
  const code = typeof (error as { code?: unknown }).code === 'string' ? String((error as { code: string }).code) : 'internal'
  const status = typeof (error as { status?: unknown }).status === 'number' ? Number((error as { status: number }).status) : 500
  return { status, body: { ok: false, error: { code, message: error instanceof Error ? error.message : String(error) } } }
}

/** The DSH session a request belongs to: a query field for reads, a body field for writes. */
function sessionOf(url: URL, body?: unknown): string | undefined {
  const fromBody = body === null || typeof body !== 'object'
    ? undefined
    : asString((body as Record<string, unknown>).session)
  return fromBody ?? asString(url.searchParams.get('session') ?? undefined)
}

/**
 * Resolve the Host path a client named, before a route uses it as a file.
 *
 * The workbench discovers models through `workspaceFiles.list(session, ...)`,
 * which returns paths relative to the session's workspace. The Host process's
 * own cwd is unrelated to that workspace, so a relative path resolved there
 * fails with `missing-artifact` even though the file is present. Absolute paths
 * are passed through untouched — the service still canonicalizes and verifies
 * them, and there is deliberately no workspace fence here (see `authorize`).
 * @param artifactPath - an absolute path or one relative to the session workspace.
 * @param sessionId - the DSH session naming that workspace, when the client sent one.
 * @param resolveWorkspace - the Host's session → workspace resolver.
 * @returns an absolute path for the service to verify and launch.
 */
async function hostPathOf(
  artifactPath: string,
  sessionId: string | undefined,
  resolveWorkspace: WorkspaceResolver | undefined,
): Promise<string> {
  if (isAbsolute(artifactPath)) return artifactPath
  let workspace: string | undefined
  if (sessionId !== undefined && resolveWorkspace !== undefined) {
    try {
      workspace = await resolveWorkspace(sessionId)
    } catch {
      workspace = undefined
    }
  }
  return resolve(workspace ?? process.cwd(), artifactPath)
}

/** Narrow one request field to a toolchain id. */
function toolOf(value: unknown): ToolchainId | undefined {
  return value === 'kicad' || value === 'solidcraft' ? value : undefined
}

/** The source vocabulary the save route accepts (`detected` is written by discovery). */
function sourceOf(value: unknown): 'manual' | 'browse' | 'download' | 'detected' | undefined {
  return value === 'manual' || value === 'browse' || value === 'download' || value === 'detected' ? value : undefined
}

/**
 * The toolchain surface: status, validate, save, browse, install, cancel,
 * discover, capabilities.
 *
 * Every handler answers a JSON envelope the client can render without guessing,
 * and every failure keeps a stable `code` so the UI can localise it (the same
 * vocabulary the installer uses, §7.2/§17). Nothing here starts work the caller
 * did not ask for: discovery and install are explicit POSTs.
 * @returns true when the request was answered.
 */
async function handleToolchain(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  manager: ToolchainManager,
): Promise<boolean> {
  const path = url.pathname
  if (!path.startsWith(TOOLCHAIN_ROUTE_PREFIX)) return false
  const route = path.slice(TOOLCHAIN_ROUTE_PREFIX.length)
  const badRequest = (message: string): true => {
    sendJson(res, 400, { ok: false, error: { code: 'invalid-request', message } })
    return true
  }

  if (req.method === 'GET' && route === '/status') {
    // `?job=a,b` — both tools can install at once, so the poll carries every id
    // the caller is watching rather than a single "current" one.
    const jobIds = (url.searchParams.get('job') ?? '')
      .split(',')
      .map(entry => entry.trim())
      .filter(entry => entry !== '')
    sendJson(res, 200, { ok: true, ...await manager.status(jobIds.length === 0 ? undefined : jobIds) })
    return true
  }
  if (req.method === 'GET' && route === '/capabilities') {
    sendJson(res, 200, { ok: true, ...await manager.capabilities() })
    return true
  }
  if (req.method === 'GET' && route === '/setup-request') {
    // Cheap watch for an idle window: the installer writes the request while the
    // application is already running, and only a poll can carry that news.
    sendJson(res, 200, { ok: true, setupRequest: manager.setupRequestOnly() })
    return true
  }
  if (req.method === 'GET' && route === '/job') {
    const id = asString(url.searchParams.get('id') ?? undefined)
    const job = id === undefined ? undefined : manager.job(id)
    if (job === undefined) {
      sendJson(res, 404, { ok: false, error: { code: 'unknown-job', message: 'no such installation job' } })
      return true
    }
    sendJson(res, 200, { ok: true, job })
    return true
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: { code: 'method-not-allowed', message: 'method not allowed' } })
    return true
  }

  const body = await readJson(req) as Record<string, unknown>
  if (route === '/validate' || route === '/save') {
    const tool = toolOf(body.tool)
    const input = asString(body.path)
    if (tool === undefined) return badRequest('tool must be kicad or solidcraft')
    if (input === undefined) return badRequest('path is required')
    const source = sourceOf(body.source) ?? 'manual'
    const outcome = route === '/save'
      ? await manager.save(tool, input, source)
      : await manager.validate(tool, input)
    sendJson(res, 200, { tool, ...outcome })
    return true
  }
  if (route === '/browse') {
    const tool = toolOf(body.tool)
    if (tool === undefined) return badRequest('tool must be kicad or solidcraft')
    const abort = new AbortController()
    const timer = setTimeout(() => { abort.abort() }, 15 * 60_000)
    timer.unref?.()
    try {
      const outcome = await manager.browse(tool, abort.signal)
      sendJson(res, 200, { ok: true, tool, ...outcome })
    } finally {
      clearTimeout(timer)
    }
    return true
  }
  if (route === '/install') {
    const tool = toolOf(body.tool)
    if (tool === undefined) return badRequest('tool must be kicad or solidcraft')
    const started = await manager.install(tool)
    if (started.error !== undefined) {
      // A manifest this host cannot install from is a state, not a crash: the
      // UI falls back to manual configuration (§14.2).
      sendJson(res, 200, { ok: false, tool, error: started.error })
      return true
    }
    sendJson(res, 200, { ok: true, tool, job: started.snapshot })
    return true
  }
  if (route === '/cancel') {
    const id = asString(body.id)
    if (id === undefined) return badRequest('id is required')
    sendJson(res, 200, { ok: true, cancelled: manager.cancel(id) })
    return true
  }
  if (route === '/discover') {
    const tool = body.tool === undefined ? undefined : toolOf(body.tool)
    if (body.tool !== undefined && tool === undefined) return badRequest('tool must be kicad or solidcraft')
    sendJson(res, 200, { ok: true, ...manager.startDiscovery(tool) })
    return true
  }
  if (route === '/setup-request/accept') {
    // Consuming the installer's handoff is the client's acknowledgement that the
    // setup page opened with the requested selection (§3 step 6). The status poll
    // carries the request itself, so there is no GET counterpart to keep in sync.
    sendJson(res, 200, { ok: true, accepted: manager.acceptSetupRequest() })
    return true
  }
  badRequest(`unknown toolchain route ${route}`)
  return true
}

export function createHardwareHandler(
  service: HardwareArtifactService,
  options: HardwareHandlerOptions = {},
): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    if (!isTrustedRequest(req)) {
      sendJson(res, 403, { ok: false, error: { code: 'forbidden', message: 'forbidden' } })
      return
    }
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://dsh.internal')
        const p = url.pathname
        if (options.toolchain !== undefined && await handleToolchain(req, res, url, options.toolchain)) return
        if (req.method === 'GET' && p === `${HARDWARE_ROUTE_PREFIX}/projects`) {
          const sessionId = asString(url.searchParams.get('session') ?? undefined)
          let workspace = asString(url.searchParams.get('cwd') ?? undefined)
          if (workspace === undefined && sessionId !== undefined && options.resolveWorkspace !== undefined) {
            try {
              workspace = await options.resolveWorkspace(sessionId)
            } catch {
              workspace = undefined
            }
          }
          // The workspace the session declares is the default; `process.cwd()`
          // is only a last resort for an embed with no session at all.
          const result = service.discover(
            workspace ?? process.cwd(),
            asString(url.searchParams.get('project') ?? undefined),
            sessionId,
          )
          sendJson(res, 200, { ok: true, ...result })
          return
        }
        if (req.method === 'GET' && p === `${HARDWARE_ROUTE_PREFIX}/installations`) {
          sendJson(res, 200, { ok: true, ...service.installations() })
          return
        }
        if (req.method === 'GET' && p === `${HARDWARE_ROUTE_PREFIX}/environment`) {
          const sessionId = asString(url.searchParams.get('session') ?? undefined)
          sendJson(res, 200, {
            ok: true,
            text: service.environmentText(service.discovery(sessionId)),
            childEnv: service.childEnvironment(),
          })
          return
        }
        if (req.method === 'GET' && p === `${HARDWARE_ROUTE_PREFIX}/source`) {
          const artifactPath = asString(url.searchParams.get('path'))
          if (artifactPath === undefined) {
            sendJson(res, 400, { ok: false, error: { code: 'invalid-request', message: 'path is required' } })
            return
          }
          const revision = asString(url.searchParams.get('revision') ?? undefined)
          const sessionId = sessionOf(url)
          try {
            const source = await service.readSource({
              artifactPath,
              ...(revision === undefined ? {} : { expectedRevision: revision }),
              ...(sessionId === undefined ? {} : { sessionId }),
            })
            sendJson(res, 200, { ok: true, ...source })
          } catch (error) {
            const { status, body } = failure(error)
            sendJson(res, status, body)
          }
          return
        }
        if (req.method === 'GET' && p === `${HARDWARE_ROUTE_PREFIX}/order`) {
          sendJson(res, 200, { ok: true, ...await service.orderConfig() })
          return
        }
        if (req.method === 'POST' && p === `${HARDWARE_ROUTE_PREFIX}/fabrication`) {
          const body = await readJson(req) as Record<string, unknown>
          const artifactPath = asString(body.path)
          if (artifactPath === undefined) {
            sendJson(res, 400, { ok: false, error: { code: 'invalid-request', message: 'path is required' } })
            return
          }
          const schematic = asString(body.schematic)
          const sessionId = sessionOf(url, body)
          try {
            const prepared = await service.fabricate({
              boardPath: artifactPath,
              ...(schematic === undefined ? {} : { schematicPath: schematic }),
              ...(sessionId === undefined ? {} : { sessionId }),
            })
            sendJson(res, 200, {
              ok: true,
              boardPath: prepared.boardPath,
              revision: prepared.revision,
              generatedAt: prepared.generatedAt,
              facts: prepared.facts,
              archive: prepared.archive,
              validation: prepared.validation,
              ...(prepared.assembly === undefined ? {} : { assembly: prepared.assembly }),
            })
          } catch (error) {
            const { status, body: failureBody } = failure(error)
            sendJson(res, status, failureBody)
          }
          return
        }
        if (req.method === 'POST' && p === `${HARDWARE_ROUTE_PREFIX}/dfm/export`) {
          // One fresh Gerber dataset for HQDFM. Legacy KiCad callers send `{ path }`
          // (default source `kicad`); multi-source callers send `{ source, inputPath }`
          // (or `path`). Response keeps the `GerberDataset` shape.
          const body = await readJson(req) as Record<string, unknown>
          const artifactPath = asString(body.inputPath) ?? asString(body.path)
          if (artifactPath === undefined) {
            sendJson(res, 400, { ok: false, error: { code: 'invalid-request', message: 'inputPath or path is required' } })
            return
          }
          if (body.source !== undefined && !isDfmSource(body.source)) {
            sendJson(res, 400, { ok: false, error: { code: 'invalid-request', message: `unsupported DFM source: ${String(body.source)}` } })
            return
          }
          const source = body.source ?? 'kicad'
          const sessionId = sessionOf(url, body)
          try {
            const inputPath = await hostPathOf(artifactPath, sessionId, options.resolveWorkspace)
            const dataset = await service.exportDfmDataset({
              source,
              inputPath,
              ...(sessionId === undefined ? {} : { sessionId }),
            })
            sendJson(res, 200, { ok: true, dataset })
          } catch (error) {
            const { status, body: failureBody } = failure(error)
            sendJson(res, status, failureBody)
          }
          return
        }
        if (req.method === 'POST' && p === `${HARDWARE_ROUTE_PREFIX}/dfm/release`) {
          const body = await readJson(req) as Record<string, unknown>
          const datasetId = asString(body.datasetId)
          if (datasetId === undefined) {
            sendJson(res, 400, { ok: false, error: { code: 'invalid-request', message: 'datasetId is required' } })
            return
          }
          sendJson(res, 200, { ok: true, released: service.releaseGerberDataset(datasetId) })
          return
        }
        if (req.method === 'POST' && p === `${HARDWARE_ROUTE_PREFIX}/order/pcb`) {
          // No confirmation flag: the user's click on the order card is the
          // request, and the panel shows the package before it appears. The
          // agent's own tool keeps its `confirm` argument; that is a model
          // guard, not a second upload dialog.
          //
          // PCBA used to have a sibling route here. It does not any more: assembly
          // is ordered from the workbench's stored BOM, where the parts, the
          // quantities and the vendor file are one reviewed snapshot
          // (`/api/v1/engineering-workbench/bom`, `prepare-order` + `submit-order`).
          // Keeping a second upload path in this package meant a schematic could be
          // re-exported behind the reviewed BOM's back.
          const body = await readJson(req) as Record<string, unknown>
          const artifactPath = asString(body.path)
          if (artifactPath === undefined) {
            sendJson(res, 400, { ok: false, error: { code: 'invalid-request', message: 'path is required' } })
            return
          }
          const schematic = asString(body.schematic)
          const sessionId = sessionOf(url, body)
          try {
            const placed = await service.placeOrder({
              kind: 'pcb',
              boardPath: artifactPath,
              ...(schematic === undefined ? {} : { schematicPath: schematic }),
              ...(sessionId === undefined ? {} : { sessionId }),
              ...(typeof body.quantity === 'number' ? { quantity: body.quantity } : {}),
              ...(body.launch === true ? { launch: true } : {}),
            })
            sendJson(res, 200, { ok: true, ...placed })
          } catch (error) {
            const { status, body: failureBody } = failure(error)
            sendJson(res, status, failureBody)
          }
          return
        }
        if (req.method === 'POST' && (p === `${HARDWARE_ROUTE_PREFIX}/order/resolve` || p === `${HARDWARE_ROUTE_PREFIX}/order/open`)) {
          const body = await readJson(req) as Record<string, unknown>
          const orderUrl = asString(body.url)
          if (orderUrl === undefined) {
            sendJson(res, 400, { ok: false, error: { code: 'invalid-request', message: 'url is required' } })
            return
          }
          try {
            const target = await service.resolveOrderUrl(orderUrl)
            const headers = { 'cache-control': 'no-store' }
            if (p.endsWith('/resolve')) {
              sendJson(res, 200, { ok: true, url: target }, headers)
            } else {
              const opened = service.openOrderUrl(target)
              sendJson(res, 200, { ok: true, launched: opened.launched, command: opened.command }, headers)
            }
          } catch (error) {
            const { status, body: failureBody } = failure(error)
            sendJson(res, status, failureBody)
          }
          return
        }
        if (req.method === 'POST' && p === `${HARDWARE_ROUTE_PREFIX}/bom`) {
          const body = await readJson(req) as Record<string, unknown>
          const artifactPath = asString(body.path)
          if (artifactPath === undefined) {
            sendJson(res, 400, { ok: false, error: { code: 'invalid-request', message: 'path is required' } })
            return
          }
          const sessionId = sessionOf(url, body)
          try {
            const bom = await service.exportBom({
              artifactPath,
              ...(sessionId === undefined ? {} : { sessionId }),
            })
            sendJson(res, 200, { ok: true, ...bom })
          } catch (error) {
            const { status, body } = failure(error)
            sendJson(res, status, body)
          }
          return
        }
        if (req.method === 'POST' && p === `${HARDWARE_ROUTE_PREFIX}/glb`) {
          const body = await readJson(req) as Record<string, unknown>
          const artifactPath = asString(body.path)
          if (artifactPath === undefined) {
            sendJson(res, 400, { ok: false, error: { code: 'invalid-request', message: 'path is required' } })
            return
          }
          const sessionId = sessionOf(url, body)
          try {
            const glb = await service.exportGlb({
              artifactPath,
              ...(sessionId === undefined ? {} : { sessionId }),
            })
            const query = new URLSearchParams({ path: glb.path, revision: glb.revision })
            sendJson(res, 200, {
              ok: true,
              path: glb.path,
              revision: glb.revision,
              // What the model contains (`tracks-pads-zones`, or `body` for the
              // substrate alone): a caller that shows the model can say whether
              // copper is in it instead of guessing from the byte count.
              geometry: glb.geometry,
              bytes: glb.bytes,
              generatedAt: glb.generatedAt,
              cached: glb.cached,
              url: `/api/v1/hardware/glb-file?${query.toString()}`,
            })
          } catch (error) {
            const { status, body } = failure(error)
            sendJson(res, status, body)
          }
          return
        }
        if (req.method === 'GET' && p === `${HARDWARE_ROUTE_PREFIX}/glb-file`) {
          const artifactPath = asString(url.searchParams.get('path'))
          const revision = asString(url.searchParams.get('revision'))
          if (artifactPath === undefined || revision === undefined) {
            sendJson(res, 400, { ok: false, error: { code: 'invalid-request', message: 'path and revision are required' } })
            return
          }
          try {
            const file = service.glbFile(artifactPath, revision)
            const bytes = readFileSync(file)
            res.writeHead(200, {
              'content-type': 'model/gltf-binary',
              'content-length': bytes.byteLength,
              'cache-control': 'no-store',
              'x-huaqiu-source-revision': revision,
            })
            res.end(bytes)
          } catch (error) {
            const { status, body } = failure(error)
            sendJson(res, status, body)
          }
          return
        }
        if (req.method === 'POST' && p === `${HARDWARE_ROUTE_PREFIX}/open`) {
          const body = await readJson(req) as Record<string, unknown>
          const application = asString(body.application)
          const artifactPath = asString(body.artifactPath)
          const kind = asString(body.kind)
          if (application !== 'kicad' && application !== 'solidcraft') {
            sendJson(res, 400, { error: { code: 'invalid-application', message: 'application must be kicad or solidcraft' }, ok: false })
            return
          }
          if (artifactPath === undefined || kind === undefined) {
            sendJson(res, 400, { ok: false, error: { code: 'invalid-request', message: 'artifactPath and kind are required' } })
            return
          }
          try {
            // Which formats each application accepts is decided by the service,
            // from the same configuration everything else reads: this route is a
            // transport, never a second policy. A workbench model path is relative
            // to the session's workspace, not the Host process, so resolve it with
            // the same session authority the other routes use before launching.
            const sessionId = sessionOf(url, body)
            const requestedProject = asString(body.projectPath)
            const projectPath = requestedProject === undefined
              ? undefined
              : await hostPathOf(requestedProject, sessionId, options.resolveWorkspace)
            const opened = await service.open({
              application: application as NativeApplication,
              artifactPath: await hostPathOf(artifactPath, sessionId, options.resolveWorkspace),
              kind: kind as ArtifactKind,
              ...(projectPath === undefined ? {} : { projectPath }),
            })
            sendJson(res, 200, { ok: true, ...opened })
          } catch (error) {
            const { status, body } = failure(error)
            sendJson(res, status, body)
          }
          return
        }
        sendJson(res, 404, { ok: false, error: { code: 'not-found', message: 'unknown hardware route' } })
      } catch (error) {
        const { status, body } = failure(error)
        sendJson(res, status, body)
      }
    })()
  }
}

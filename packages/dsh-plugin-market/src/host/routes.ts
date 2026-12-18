/**
 * The plugin's same-origin HTTP surface.
 *
 * The browser half never calls the marketplace and never touches the
 * filesystem: every request lands on this prefix, and this module is the only
 * place that decides what a renderer is allowed to ask for.
 *
 * ```
 * GET  /status
 * GET  /discover?page&pageSize&q&category&sort&compatibleOnly
 * GET  /installed
 * GET  /plugins/<name>
 * GET  /plugins/<name>/versions/<version>        → installation metadata
 * POST /install          { name, version, enable? }
 * POST /add/inspect      { spec, registry? }
 * POST /add/install      { spec, registry?, enable?, approvedBuilds? }
 * GET  /add/registries
 * POST /enable           { name, enabled }
 * POST /uninstall        { name }
 * POST /share/preview    { name }
 * POST /share/submit     { name, … }
 * GET  /submissions/<id>
 * POST /submissions/<id>/retry
 * ```
 *
 * Package names are scoped (`@scope/name`), so paths are matched from the right
 * and every segment is decoded independently: `%2F` inside a segment and a
 * literal `/` between segments both resolve to the same package name.
 *
 * @module @huaqiu/dsh-plugin-market/host/routes
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { PLUGIN_MARKET_ROUTE_PREFIX } from '../shared/contracts'
import { InstallError } from './install-service'
import { MarketError } from './marketplace-client'
import { ShareError } from './package-service'
import { ServiceError, SUBMISSION_CATEGORIES, type PluginMarketService } from './service'
import { UnsafeArchiveError } from './zip'

/** Re-exported from the shared contract so both halves read one value. */
export const MARKET_ROUTE_PREFIX = PLUGIN_MARKET_ROUTE_PREFIX

/** A request body beyond this is refused before it is parsed. */
const MAX_BODY_BYTES = 256 * 1024

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

/** The `{ error: { code, message, params? } }` envelope every failure uses. */
export function sendError(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
  params?: Readonly<Record<string, string>>,
): void {
  sendJson(res, status, { error: { code, message, ...(params === undefined ? {} : { params }) } })
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const text = await new Promise<string>((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new ServiceError('invalid_input', `the request body exceeds ${MAX_BODY_BYTES} bytes`))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
  if (text.trim() === '') return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new ServiceError('invalid_input', 'the request body is not valid JSON')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ServiceError('invalid_input', 'the request body must be a JSON object')
  }
  return parsed as Record<string, unknown>
}

function text(value: unknown, field: string, options: { optional?: boolean } = {}): string | undefined {
  if (value === undefined || value === null) {
    if (options.optional === true) return undefined
    throw new ServiceError('invalid_input', `${field} is required`)
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ServiceError('invalid_input', `${field} must be a non-empty string`)
  }
  return value.trim()
}

function bool(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') throw new ServiceError('invalid_input', `${field} must be a boolean`)
  return value
}

function positiveInt(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new ServiceError('invalid_input', `${field} must be a positive integer`)
  }
  return parsed
}

/** Map any service failure onto a status and a wire code. */
export function statusForError(error: unknown): {
  status: number
  code: string
  message: string
  params?: Readonly<Record<string, string>>
} {
  if (error instanceof ServiceError) {
    const status = error.code === 'not_installed' ? 404
      : error.code === 'not_eligible' || error.code === 'not_shareable' ? 409
        : error.code === 'submission_failed' ? 502
          : error.code === 'manager_unavailable' ? 503
            : 400
    return { status, code: error.code, message: error.message, ...(error.params === undefined ? {} : { params: error.params }) }
  }
  if (error instanceof MarketError) {
    // A refused request keeps the upstream 4xx when it has one: a 400 (this
    // client sent something the marketplace could not accept) and a 409 (the
    // version already exists) are different answers, and the panel shows the
    // status next to the message.
    const rejected = error.status !== undefined && error.status >= 400 && error.status < 500 ? error.status : 409
    const status = error.kind === 'unauthorized' ? 401
      : error.kind === 'not-found' ? 404
        : error.kind === 'rate-limited' ? 429
          : error.kind === 'rejected' ? rejected
            : error.kind === 'contract' ? 502
              : error.kind === 'timeout' ? 504
                : 502
    return { status, code: error.kind, message: error.message }
  }
  if (error instanceof InstallError) {
    // A compatibility refusal is the user's problem to read; everything else is
    // the upstream artifact's.
    const status = error.stage === 'compatibility' ? 409 : error.stage === 'register' || error.stage === 'enable' ? 500 : 502
    return { status, code: `install_${error.stage}`, message: error.message }
  }
  if (error instanceof ShareError) {
    const status = error.kind === 'unresolved' ? 404 : error.kind === 'too-large' ? 413 : 409
    return { status, code: `share_${error.kind}`, message: error.message }
  }
  if (error instanceof UnsafeArchiveError) {
    return { status: 422, code: 'unsafe_archive', message: error.message }
  }
  return { status: 500, code: 'internal', message: error instanceof Error ? error.message : String(error) }
}

interface PathSegments {
  readonly raw: string
  /** Decoded segments; `name` segments were decoded separately so `%2F` survives. */
  readonly rest: readonly string[]
}

function subPathOf(req: IncomingMessage): PathSegments | null {
  const url = req.url ?? ''
  const query = url.indexOf('?')
  const pathname = query >= 0 ? url.slice(0, query) : url
  if (!pathname.startsWith(MARKET_ROUTE_PREFIX)) return null
  const rest = pathname.slice(MARKET_ROUTE_PREFIX.length)
  if (rest === '' || rest === '/') return { raw: '', rest: [] }
  return { raw: rest, rest: rest.split('/').slice(1).map(decodeSegment) }
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

function queryOf(req: IncomingMessage): URLSearchParams {
  const url = req.url ?? ''
  const index = url.indexOf('?')
  return new URLSearchParams(index >= 0 ? url.slice(index + 1) : '')
}

/** Join segments from `start` up to `end` (exclusive) back into one name. */
function joinSegments(segments: readonly string[], start: number, end: number): string {
  return segments.slice(start, end).join('/')
}

/** The index of the last exact segment match, or -1. */
function lastIndexOf(segments: readonly string[], needle: string): number {
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    if (segments[index] === needle) return index
  }
  return -1
}

const KNOWN_HEADS = new Set([
  '',
  'status',
  'discover',
  'installed',
  'plugins',
  'install',
  'add',
  'enable',
  'uninstall',
  'share',
  'submissions',
])

/**
 * Build the prefix-route handler.
 *
 * @param service - the plugin's service layer.
 */
export function createMarketHandler(
  service: PluginMarketService,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = subPathOf(req)
    if (path === null) {
      sendError(res, 404, 'not_found', 'not found')
      return
    }
    const method = req.method === 'HEAD' ? 'GET' : (req.method ?? '')
    const segments = path.rest
    const head = segments[0] ?? ''

    try {
      if (head === '' && method === 'GET') return sendJson(res, 200, await service.status())

      if (head === 'status' && segments.length === 1) {
        if (method !== 'GET') return methodNotAllowed(res, req.method, path.raw)
        return sendJson(res, 200, await service.status())
      }

      if (head === 'discover' && segments.length === 1) {
        if (method !== 'GET') return methodNotAllowed(res, req.method, path.raw)
        const query = queryOf(req)
        return sendJson(res, 200, await service.discover({
          ...(query.get('page') === null ? {} : { page: positiveInt(query.get('page'), 'page') }),
          ...(query.get('pageSize') === null ? {} : { pageSize: positiveInt(query.get('pageSize'), 'pageSize') }),
          ...(query.get('q') === null ? {} : { q: query.get('q') as string }),
          ...(query.get('category') === null ? {} : { category: query.get('category') as string }),
          ...(query.get('sort') === null ? {} : { sort: query.get('sort') as 'name' | 'updated' | 'created' }),
          compatibleOnly: query.get('compatibleOnly') === 'true',
        }))
      }

      if (head === 'installed' && segments.length === 1) {
        if (method !== 'GET') return methodNotAllowed(res, req.method, path.raw)
        return sendJson(res, 200, { items: await service.installed() })
      }

      // `/plugins/<name>` and `/plugins/<name>/versions/<version>`.
      if (head === 'plugins' && segments.length >= 2) {
        const versionsAt = lastIndexOf(segments, 'versions')
        if (versionsAt > 1 && segments.length === versionsAt + 2) {
          if (method !== 'GET') return methodNotAllowed(res, req.method, path.raw)
          const name = joinSegments(segments, 1, versionsAt)
          const version = segments[versionsAt + 1] as string
          return sendJson(res, 200, await service.metadata(name, version))
        }
        if (method !== 'GET') return methodNotAllowed(res, req.method, path.raw)
        return sendJson(res, 200, await service.detail(joinSegments(segments, 1, segments.length)))
      }

      if (head === 'install' && segments.length === 1) {
        if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
        const body = await readJsonBody(req)
        return sendJson(res, 200, await service.install({
          name: text(body.name, 'name') as string,
          version: text(body.version, 'version') as string,
          ...(bool(body.enable, 'enable') === undefined ? {} : { enable: bool(body.enable, 'enable') as boolean }),
        }))
      }

      if (head === 'add' && segments.length === 2) {
        const action = segments[1]
        if (action === 'registries') {
          if (method !== 'GET') return methodNotAllowed(res, req.method, path.raw)
          return sendJson(res, 200, await service.addRegistries())
        }
        if (action === 'inspect' || action === 'install') {
          if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
          const body = await readJsonBody(req)
          const spec = text(body.spec, 'spec') as string
          const registry = text(body.registry, 'registry', { optional: true })
          if (action === 'inspect') {
            return sendJson(res, 200, await service.addInspect({
              spec,
              ...(registry === undefined ? {} : { registry }),
            }))
          }
          const enable = bool(body.enable, 'enable')
          let approvedBuilds: string[] | undefined
          if (body.approvedBuilds !== undefined) {
            if (!Array.isArray(body.approvedBuilds) || body.approvedBuilds.some((item) => typeof item !== 'string' || item === '')) {
              throw new ServiceError('invalid_input', 'approvedBuilds must be a list of package names')
            }
            approvedBuilds = [...body.approvedBuilds] as string[]
          }
          return sendJson(res, 200, await service.addInstall({
            spec,
            ...(registry === undefined ? {} : { registry }),
            ...(enable === undefined ? {} : { enable }),
            ...(approvedBuilds === undefined ? {} : { approvedBuilds }),
          }))
        }
      }

      if (head === 'enable' && segments.length === 1) {
        if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
        const body = await readJsonBody(req)
        const enabled = bool(body.enabled, 'enabled')
        if (enabled === undefined) throw new ServiceError('invalid_input', 'enabled is required')
        return sendJson(res, 200, await service.setEnabled(text(body.name, 'name') as string, enabled))
      }

      if (head === 'uninstall' && segments.length === 1) {
        if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
        const body = await readJsonBody(req)
        return sendJson(res, 200, await service.uninstall(text(body.name, 'name') as string))
      }

      if (head === 'share' && segments.length === 2 && segments[1] === 'preview') {
        if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
        const body = await readJsonBody(req)
        return sendJson(res, 200, await service.sharePreview(text(body.name, 'name') as string))
      }

      if (head === 'share' && segments.length === 2 && segments[1] === 'submit') {
        if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
        const body = await readJsonBody(req)
        const category = text(body.category, 'category', { optional: true })
        if (category !== undefined && !SUBMISSION_CATEGORIES.includes(category)) {
          throw new ServiceError('invalid_input', `category must be one of ${SUBMISSION_CATEGORIES.join(', ')}`)
        }
        const displayName = text(body.displayName, 'displayName', { optional: true })
        const description = text(body.description, 'description', { optional: true })
        const releaseNotes = text(body.releaseNotes, 'releaseNotes', { optional: true })
        const reuseUpload = bool(body.reuseUpload, 'reuseUpload')
        return sendJson(res, 200, await service.shareSubmit({
          name: text(body.name, 'name') as string,
          ...(category === undefined ? {} : { category }),
          ...(displayName === undefined ? {} : { displayName }),
          ...(description === undefined ? {} : { description }),
          ...(releaseNotes === undefined ? {} : { releaseNotes }),
          ...(reuseUpload === undefined ? {} : { reuseUpload }),
        }))
      }

      // `/submissions/<id>` and `/submissions/<id>/retry`.
      if (head === 'submissions' && segments.length >= 2) {
        const id = segments[1] as string
        if (segments.length === 3 && segments[2] === 'retry') {
          if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
          return sendJson(res, 200, await service.retrySubmission(id))
        }
        if (segments.length === 2) {
          if (method !== 'GET') return methodNotAllowed(res, req.method, path.raw)
          return sendJson(res, 200, await service.submission(id))
        }
      }

      // A recognized head under an unhandled shape is a method error only when
      // the method is wrong; otherwise the path genuinely does not exist.
      if (KNOWN_HEADS.has(head)) {
        sendError(res, 404, 'not_found', `no route for ${path.raw || '/'}`)
        return
      }
      sendError(res, 404, 'not_found', 'not found')
    } catch (error) {
      const mapped = statusForError(error)
      sendError(res, mapped.status, mapped.code, mapped.message, mapped.params)
    }
  }
}

function methodNotAllowed(res: ServerResponse, method: string | undefined, path: string): void {
  sendError(res, 405, 'method_not_allowed', `${method ?? 'this method'} is not allowed on ${path}`)
}

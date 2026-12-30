/**
 * The plugin's same-origin HTTP surface (v2).
 *
 * The browser half never calls the marketplace and never touches the
 * filesystem: every request lands on this prefix, and this module is the only
 * place that decides what a renderer is allowed to ask for.
 *
 * ```
 * GET  /status
 * GET  /categories
 * GET  /discover?page&pageSize&type&q&category&sort&compatibleOnly
 * GET  /artifacts/<id>
 * GET  /artifacts/<id>/versions/<version>      installation metadata
 * GET  /installed
 * GET  /installed/bundles
 * POST /install            { type, artifactId, version }
 * POST /update             { type, name }
 * POST /update-all
 * POST /uninstall          { type, name }
 * POST /updates/check
 * GET  /share/candidates
 * POST /share/preview      { type, name, version? }
 * POST /share/submit       { type, name, version, …metadata }
 * GET  /submissions?page&pageSize&status&q&type
 * GET  /submissions/<id>
 * POST /submissions/<id>/resubmit   { uploadId, releaseNotes? }
 * POST /submissions/<id>/retry
 * GET  /add/registries
 * POST /add/inspect        { spec, registry? }
 * POST /add/install        { spec, registry?, enable?, approvedBuilds? }
 * POST /enable             { name, enabled }
 * POST /plugins/enable     { pluginId, enabled }
 * ```
 *
 * @module @huaqiu/dsh-plugin-market/host/routes
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type {
  ArtifactType,
  MarketSubmissionStatus,
} from '../shared/contracts'
import { PLUGIN_MARKET_ROUTE_PREFIX } from '../shared/contracts'
import { ServiceError } from './errors'
import { InstallError } from './install-service'
import { InstalledStoreError } from './installed-store'
import { MarketError } from './marketplace-client'
import { ShareError } from './package-service'
import type { DiscoverQuery, PluginMarketService, SubmissionQuery } from './service'
import { UnsafeArchiveError } from './zip'

/** Re-exported from the shared contract so both halves read one value. */
export const MARKET_ROUTE_PREFIX = PLUGIN_MARKET_ROUTE_PREFIX

/** A request body beyond this is refused before it is parsed. */
const MAX_BODY_BYTES = 256 * 1024

const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const SUBMISSION_STATUSES: ReadonlySet<string> = new Set([
  'submitted',
  'under_review',
  'approved',
  'rejected',
  'withdrawn',
])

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
    throw new ServiceError('invalid_input', `${field} is required`, { field })
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ServiceError('invalid_input', `${field} must be a non-empty string`, { field })
  }
  return value.trim()
}

function optionalTextValue(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new ServiceError('invalid_input', `${field} must be a string`, { field })
  return value
}

function typeOf(value: unknown, field = 'type'): ArtifactType {
  if (value === 'plugin' || value === 'skill') return value
  throw new ServiceError('invalid_input', `${field} must be "plugin" or "skill"`, { field })
}

function versionOf(value: unknown, field = 'version'): string {
  if (typeof value !== 'string' || !SEMVER_PATTERN.test(value.trim())) {
    throw new ServiceError('invalid_input', `${field} must be a SemVer version`, { field })
  }
  return value.trim()
}

function bool(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') throw new ServiceError('invalid_input', `${field} must be a boolean`, { field })
  return value
}

function positiveInt(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new ServiceError('invalid_input', `${field} must be a positive integer`, { field })
  }
  return parsed
}

function stringParams(details: Readonly<Record<string, unknown>> | undefined): Record<string, string> | undefined {
  if (details === undefined) return undefined
  const params: Record<string, string> = {}
  for (const [key, value] of Object.entries(details)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      params[key] = String(value)
    }
  }
  return Object.keys(params).length === 0 ? undefined : params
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
      : error.code === 'not_eligible' || error.code === 'not_shareable' || error.code === 'no_update' ? 409
        : error.code === 'submission_failed' ? 502
          : error.code === 'manager_unavailable' ? 503
            : 400
    return {
      status,
      code: error.code,
      message: error.message,
      ...(error.params === undefined ? {} : { params: error.params }),
    }
  }
  if (error instanceof MarketError) {
    const upstream = error.status !== undefined && error.status >= 400 && error.status < 500 ? error.status : 409
    const status = error.kind === 'unauthorized' ? 401
      : error.kind === 'forbidden' ? 403
        : error.kind === 'not-found' ? 404
          : error.kind === 'rate-limited' ? 429
            : error.kind === 'conflict' ? 409
              : error.kind === 'rejected' ? upstream
                : error.kind === 'contract' ? 502
                  : error.kind === 'timeout' ? 504
                    : error.kind === 'cancelled' ? 499
                      : 502
    const params = stringParams(error.details)
    return {
      status,
      code: error.code ?? error.kind,
      message: error.message,
      ...(params === undefined ? {} : { params }),
    }
  }
  if (error instanceof InstallError) {
    const status = error.stage === 'compatibility' ? 409
      : error.stage === 'register' || error.stage === 'enable' || error.stage === 'manifest' ? 500
        : 502
    return { status, code: `install_${error.stage}`, message: error.message, ...(error.recovery === undefined ? {} : { params: { recovery: error.recovery } }) }
  }
  if (error instanceof ShareError) {
    const status = error.kind === 'unresolved' ? 404 : error.kind === 'too-large' ? 413 : 409
    return {
      status,
      code: `share_${error.kind}`,
      message: error.message,
      ...(error.artifactType === undefined ? {} : { params: { type: error.artifactType } }),
    }
  }
  if (error instanceof UnsafeArchiveError) {
    return { status: 422, code: 'unsafe_archive', message: error.message }
  }
  if (error instanceof InstalledStoreError) {
    return {
      status: error.code === 'unsupported_schema' ? 503 : 500,
      code: `local_state_${error.code}`,
      message: error.message,
    }
  }
  return { status: 500, code: 'internal', message: error instanceof Error ? error.message : String(error) }
}

interface PathSegments {
  readonly raw: string
  readonly rest: readonly string[]
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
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

function queryOf(req: IncomingMessage): URLSearchParams {
  const url = req.url ?? ''
  const index = url.indexOf('?')
  return new URLSearchParams(index >= 0 ? url.slice(index + 1) : '')
}

function methodNotAllowed(res: ServerResponse, method: string | undefined, path: string): void {
  sendError(res, 405, 'method_not_allowed', `${method ?? 'this method'} is not allowed on ${path}`)
}

const KNOWN_HEADS = new Set([
  '',
  'status',
  'categories',
  'discover',
  'artifacts',
  'installed',
  'plugins',
  'install',
  'update',
  'update-all',
  'uninstall',
  'updates',
  'share',
  'submissions',
  'add',
  'enable',
])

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

      if (head === 'categories' && segments.length === 1) {
        if (method !== 'GET') return methodNotAllowed(res, req.method, path.raw)
        return sendJson(res, 200, await service.categories())
      }

      if (head === 'discover' && segments.length === 1) {
        if (method !== 'GET') return methodNotAllowed(res, req.method, path.raw)
        const query = queryOf(req)
        const typeParam = query.get('type')
        let type: DiscoverQuery['type']
        if (typeParam === null || typeParam === '' || typeParam === 'all') type = 'all'
        else if (typeParam === 'plugin' || typeParam === 'skill') type = typeParam
        else throw new ServiceError('invalid_input', 'type must be "all", "plugin" or "skill"', { field: 'type' })
        const sortParam = query.get('sort')
        let sort: DiscoverQuery['sort']
        if (sortParam === null || sortParam === '') sort = 'updated'
        else if (sortParam === 'name' || sortParam === 'updated' || sortParam === 'created') sort = sortParam
        else throw new ServiceError('invalid_input', 'sort must be "name", "updated" or "created"', { field: 'sort' })
        const page = query.get('page')
        const pageSize = query.get('pageSize')
        const q = query.get('q')
        const category = query.get('category')
        return sendJson(res, 200, await service.discover({
          ...(page === null ? {} : { page: positiveInt(page, 'page') as number }),
          ...(pageSize === null ? {} : { pageSize: positiveInt(pageSize, 'pageSize') as number }),
          type,
          ...(q === null || q === '' ? {} : { q }),
          ...(category === null || category === '' ? {} : { category }),
          sort,
          compatibleOnly: query.get('compatibleOnly') === 'true',
        }))
      }

      if (head === 'artifacts' && segments.length >= 2) {
        const id = segments[1] as string
        if (segments.length === 2) {
          if (method !== 'GET') return methodNotAllowed(res, req.method, path.raw)
          return sendJson(res, 200, await service.detail(id))
        }
        if (segments.length === 4 && segments[2] === 'versions') {
          if (method !== 'GET') return methodNotAllowed(res, req.method, path.raw)
          return sendJson(res, 200, await service.metadata(id, versionOf(segments[3], 'version')))
        }
      }

      if (head === 'installed' && segments.length === 1) {
        if (method !== 'GET') return methodNotAllowed(res, req.method, path.raw)
        return sendJson(res, 200, { items: await service.installed() })
      }

      if (head === 'installed' && segments.length === 2 && segments[1] === 'bundles') {
        if (method !== 'GET') return methodNotAllowed(res, req.method, path.raw)
        return sendJson(res, 200, { items: await service.installedBundles() })
      }

      if (head === 'install' && segments.length === 1) {
        if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
        const body = await readJsonBody(req)
        return sendJson(res, 200, await service.install({
          type: typeOf(body.type),
          artifactId: text(body.artifactId, 'artifactId') as string,
          version: versionOf(body.version),
        }))
      }

      if (head === 'update' && segments.length === 1) {
        if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
        const body = await readJsonBody(req)
        return sendJson(res, 200, await service.update(
          typeOf(body.type),
          text(body.name, 'name') as string,
        ))
      }

      if (head === 'update-all' && segments.length === 1) {
        if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
        return sendJson(res, 200, await service.updateAll())
      }

      if (head === 'uninstall' && segments.length === 1) {
        if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
        const body = await readJsonBody(req)
        return sendJson(res, 200, await service.uninstall(
          typeOf(body.type),
          text(body.name, 'name') as string,
        ))
      }

      if (head === 'updates' && segments.length === 2 && segments[1] === 'check') {
        if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
        return sendJson(res, 200, await service.checkUpdates())
      }

      if (head === 'share' && segments.length === 2) {
        const action = segments[1]
        if (action === 'candidates') {
          if (method !== 'GET') return methodNotAllowed(res, req.method, path.raw)
          return sendJson(res, 200, await service.shareCandidates())
        }
        if (action === 'preview') {
          if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
          const body = await readJsonBody(req)
          const version = body.version === undefined || body.version === null || body.version === ''
            ? undefined
            : versionOf(body.version)
          return sendJson(res, 200, await service.sharePreview(
            typeOf(body.type),
            text(body.name, 'name') as string,
            version,
          ))
        }
        if (action === 'submit') {
          if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
          const body = await readJsonBody(req)
          const longDescription = optionalTextValue(body.longDescription, 'longDescription')
          const licenseName = optionalTextValue(body.licenseName, 'licenseName')
          const repositoryUrl = optionalTextValue(body.repositoryUrl, 'repositoryUrl')
          const releaseNotes = optionalTextValue(body.releaseNotes, 'releaseNotes')
          const resubmitSubmissionId = text(body.resubmitSubmissionId, 'resubmitSubmissionId', { optional: true })
          return sendJson(res, 200, await service.shareSubmit({
            type: typeOf(body.type),
            name: text(body.name, 'name') as string,
            version: versionOf(body.version),
            displayName: text(body.displayName, 'displayName') as string,
            shortDescription: text(body.shortDescription, 'shortDescription') as string,
            categoryId: text(body.categoryId, 'categoryId') as string,
            license: text(body.license, 'license') as string,
            ...(longDescription === undefined ? {} : { longDescription }),
            ...(licenseName === undefined ? {} : { licenseName }),
            ...(repositoryUrl === undefined ? {} : { repositoryUrl }),
            ...(releaseNotes === undefined ? {} : { releaseNotes }),
            ...(resubmitSubmissionId === undefined ? {} : { resubmitSubmissionId }),
          }))
        }
      }

      if (head === 'submissions' && segments.length >= 2) {
        const id = segments[1] as string
        if (segments.length === 2) {
          if (method !== 'GET') return methodNotAllowed(res, req.method, path.raw)
          return sendJson(res, 200, await service.submission(id))
        }
        if (segments.length === 3 && segments[2] === 'resubmit') {
          if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
          const body = await readJsonBody(req)
          const releaseNotes = optionalTextValue(body.releaseNotes, 'releaseNotes')
          return sendJson(res, 200, await service.resubmitSubmission(id, {
            uploadId: text(body.uploadId, 'uploadId') as string,
            ...(releaseNotes === undefined ? {} : { releaseNotes }),
          }))
        }
        if (segments.length === 3 && segments[2] === 'retry') {
          if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
          return sendJson(res, 200, await service.retrySubmission(id))
        }
        if (segments.length === 3 && segments[2] === 'discard') {
          if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
          await service.discardPending(id)
          return sendJson(res, 200, { discarded: true })
        }
      }

      if (head === 'submissions' && segments.length === 1) {
        if (method !== 'GET') return methodNotAllowed(res, req.method, path.raw)
        const query = queryOf(req)
        const page = query.get('page')
        const pageSize = query.get('pageSize')
        const status = query.get('status')
        if (status !== null && status !== '' && !SUBMISSION_STATUSES.has(status)) {
          throw new ServiceError('invalid_input', 'status is not a known submission status', { field: 'status' })
        }
        const typeParam = query.get('type')
        if (typeParam !== null && typeParam !== '' && typeParam !== 'plugin' && typeParam !== 'skill') {
          throw new ServiceError('invalid_input', 'type must be "plugin" or "skill"', { field: 'type' })
        }
        const q = query.get('q')
        const request: SubmissionQuery = {
          ...(page === null ? {} : { page: positiveInt(page, 'page') as number }),
          ...(pageSize === null ? {} : { pageSize: positiveInt(pageSize, 'pageSize') as number }),
          ...(status === null || status === '' ? {} : { status: status as MarketSubmissionStatus }),
          ...(typeParam === null || typeParam === '' ? {} : { type: typeParam as ArtifactType }),
          ...(q === null || q === '' ? {} : { q }),
        }
        return sendJson(res, 200, await service.submissions(request))
      }

      if (head === 'enable' && segments.length === 1) {
        if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
        const body = await readJsonBody(req)
        const enabled = bool(body.enabled, 'enabled')
        if (enabled === undefined) throw new ServiceError('invalid_input', 'enabled is required', { field: 'enabled' })
        return sendJson(res, 200, await service.setEnabled(text(body.name, 'name') as string, enabled))
      }

      if (head === 'plugins' && segments.length === 2 && segments[1] === 'enable') {
        if (method !== 'POST') return methodNotAllowed(res, req.method, path.raw)
        const body = await readJsonBody(req)
        const enabled = bool(body.enabled, 'enabled')
        if (enabled === undefined) throw new ServiceError('invalid_input', 'enabled is required', { field: 'enabled' })
        return sendJson(res, 200, await service.setPluginEnabled(
          text(body.pluginId, 'pluginId') as string,
          enabled,
        ))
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
              throw new ServiceError('invalid_input', 'approvedBuilds must be a list of package names', { field: 'approvedBuilds' })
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

/**
 * Typed client for the plugin-market `/api/v1` API.
 *
 * Rules that shape this module:
 *
 * 1. **Nothing unvalidated crosses the boundary.** Every response runs through
 *    a decoder from `shared/validate` before a caller sees it.
 * 2. **Credentials never leave the Host.** The token is resolved per request
 *    through the Host auth bridge and attached as `X-Token` only to calls that
 *    need it.
 * 3. **Failure has a vocabulary.** `MarketError.kind` separates auth, conflict
 *    and transport failures; `code`, `details.reason` and `status` keep the
 *    backend's machine-readable answer.
 * 4. **A catalog listing is not installation authorization**: installers always
 *    fetch `/artifacts/:id/versions/:version`.
 *
 * @module @huaqiu/dsh-plugin-market/host/marketplace-client
 */
import { apiBaseUrlOf } from './config'
import type {
  ArtifactType,
  MarketArtifactDetail,
  MarketArtifactList,
  MarketAvailableUpdate,
  MarketCategoryList,
  MarketInstallationMetadata,
  MarketOwnedArtifactList,
  MarketSubmission,
  MarketSubmissionList,
  MarketSubmissionStatus,
  MarketUpload,
  MarketVersionList,
  Version,
} from '../shared/contracts'
import {
  ContractError,
  decodeApiFailure,
  decodeArtifactDetail,
  decodeArtifactList,
  decodeCategoryList,
  decodeCheckUpdates,
  decodeInstallationMetadata,
  decodeOwnedArtifactList,
  decodeSubmission,
  decodeSubmissionList,
  decodeUpload,
  decodeVersionList,
  type ApiFailure,
} from '../shared/validate'

export type MarketErrorKind =
  | 'unauthorized'
  | 'forbidden'
  | 'not-found'
  | 'rate-limited'
  | 'conflict'
  | 'rejected'
  | 'server'
  | 'network'
  | 'timeout'
  | 'cancelled'
  | 'contract'

export class MarketError extends Error {
  override readonly name = 'MarketError'
  readonly kind: MarketErrorKind
  readonly status: number | undefined
  readonly detail: string | undefined
  /** Backend error code (`conflict`, `unsupported_artifact`, …) when present. */
  readonly code: string | undefined
  /** Backend `details` (for conflicts, `reason`). */
  readonly details: Readonly<Record<string, unknown>> | undefined

  constructor(
    kind: MarketErrorKind,
    message: string,
    options: {
      status?: number
      detail?: string
      code?: string
      details?: Readonly<Record<string, unknown>>
    } = {},
  ) {
    super(message)
    this.kind = kind
    this.status = options.status
    this.detail = options.detail
    this.code = options.code
    this.details = options.details
  }
}

export interface ArtifactListQuery {
  readonly page?: number
  readonly pageSize?: number
  readonly type?: ArtifactType | 'all'
  readonly category?: string
  readonly q?: string
  readonly sort?: 'name' | 'updated' | 'created'
  readonly dsh?: string
  readonly manager?: string
}

export interface CreateArtifactSubmissionInput {
  readonly uploadId: string
  readonly type: ArtifactType
  readonly name: string
  readonly version: Version
  readonly displayName: string
  readonly shortDescription: string
  readonly longDescription?: string
  readonly categoryId: string
  readonly license: string
  readonly licenseName?: string
  readonly iconUrl?: string
  readonly repositoryUrl?: string
  readonly releaseNotes?: string
  readonly manifest?: Readonly<Record<string, unknown>>
  readonly compatibility?: { readonly dsh?: string; readonly minManagerVersion?: string }
  readonly source?: { readonly kind: 'registry' | 'git' | 'local' | 'unknown'; readonly reference?: string }
}

export interface CreateArtifactVersionInput {
  readonly uploadId: string
  readonly version: Version
  readonly releaseNotes?: string
  readonly manifest?: Readonly<Record<string, unknown>>
  readonly compatibility?: { readonly dsh?: string; readonly minManagerVersion?: string }
  readonly source?: { readonly kind: 'registry' | 'git' | 'local' | 'unknown'; readonly reference?: string }
}

export interface ResubmitSubmissionInput {
  readonly uploadId: string
  readonly releaseNotes?: string
}

export interface SubmissionListQuery {
  readonly page?: number
  readonly pageSize?: number
  readonly status?: MarketSubmissionStatus
  readonly q?: string
  readonly type?: ArtifactType
}

export interface PatchArtifactInput {
  readonly shortDescription?: string
  readonly longDescription?: string | null
  readonly categoryId?: string
  readonly license?: string
  readonly licenseName?: string | null
  readonly iconUrl?: string | null
  readonly repositoryUrl?: string | null
}

export interface UploadArtifactInput {
  readonly bytes: Uint8Array
  readonly filename: string
}

export interface CheckUpdatesInput {
  readonly type: ArtifactType
  readonly name: string
  readonly version: Version
}

export interface ReviewReasonInput {
  readonly reason?: string
}

export interface ApproveInput {
  readonly comment?: string
}

export type TokenResolver = () => Promise<string | null>

/** The user id (and optional nickname) the Host's credential belongs to. */
export type UserResolver = () => Promise<{ readonly id: string; readonly nickname?: string } | null>

export const DEFAULT_REQUEST_TIMEOUT_MS = 20_000
export const DEFAULT_UPLOAD_TIMEOUT_MS = 120_000

export interface MarketplaceClientOptions {
  readonly baseUrl: string
  readonly timeoutMs?: number
  readonly uploadTimeoutMs?: number
  readonly fetchImpl?: typeof fetch
  readonly token?: TokenResolver
  /**
   * Identity attestation sent next to `x-token` on authenticated requests.
   *
   * Deployments whose token validation only returns boolean need the caller to
   * state which user holds the token. The Host reads both from the same DSH
   * auth session, so a caller can never supply a mismatched pair from the
   * browser; deployments that resolve the user from the token ignore it.
   */
  readonly user?: UserResolver
  readonly userAgent?: string
}

export interface MarketplaceClient {
  listCategories(signal?: AbortSignal): Promise<MarketCategoryList>
  listArtifacts(query?: ArtifactListQuery, signal?: AbortSignal): Promise<MarketArtifactList>
  getArtifact(id: string, signal?: AbortSignal): Promise<MarketArtifactDetail>
  listVersions(id: string, signal?: AbortSignal): Promise<MarketVersionList>
  getInstallationMetadata(id: string, version: Version, signal?: AbortSignal): Promise<MarketInstallationMetadata>

  uploadArtifact(input: UploadArtifactInput, signal?: AbortSignal): Promise<MarketUpload>
  createArtifactSubmission(input: CreateArtifactSubmissionInput, signal?: AbortSignal): Promise<MarketSubmission>
  submitArtifactVersion(id: string, input: CreateArtifactVersionInput, signal?: AbortSignal): Promise<MarketSubmission>
  resubmitSubmission(id: string, input: ResubmitSubmissionInput, signal?: AbortSignal): Promise<MarketSubmission>

  listMyArtifacts(signal?: AbortSignal): Promise<MarketOwnedArtifactList>
  listMySubmissions(query?: SubmissionListQuery, signal?: AbortSignal): Promise<MarketSubmissionList>
  getMySubmission(id: string, signal?: AbortSignal): Promise<MarketSubmission>
  updateArtifactMetadata(id: string, input: PatchArtifactInput, signal?: AbortSignal): Promise<MarketArtifactDetail>

  checkUpdates(artifacts: readonly CheckUpdatesInput[], signal?: AbortSignal): Promise<readonly MarketAvailableUpdate[]>

  listAdminSubmissions(query?: SubmissionListQuery, signal?: AbortSignal): Promise<MarketSubmissionList>
  getAdminSubmission(id: string, signal?: AbortSignal): Promise<MarketSubmission>
  downloadAdminArtifact(id: string, signal?: AbortSignal): Promise<{ readonly bytes: Buffer; readonly sha512: string | null }>
  approveSubmission(id: string, input?: ApproveInput, signal?: AbortSignal): Promise<MarketSubmission>
  rejectSubmission(id: string, input: ReviewReasonInput, signal?: AbortSignal): Promise<MarketSubmission>
  withdrawArtifact(id: string, input?: ReviewReasonInput, signal?: AbortSignal): Promise<{ readonly id: string; readonly status: 'withdrawn' }>
  withdrawArtifactVersion(id: string, version: Version, input?: ReviewReasonInput, signal?: AbortSignal): Promise<{ readonly id: string; readonly version: string; readonly status: 'withdrawn' }>
}

interface RequestOptions {
  readonly method: 'GET' | 'POST' | 'PATCH'
  readonly path: string
  readonly query?: Readonly<Record<string, string | number | undefined>>
  readonly json?: unknown
  readonly form?: FormData
  readonly authenticated?: boolean
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
  readonly raw?: boolean
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export function createMarketplaceClient(options: MarketplaceClientOptions): MarketplaceClient {
  const apiBase = apiBaseUrlOf(options.baseUrl)
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  const uploadTimeoutMs = options.uploadTimeoutMs ?? Math.max(timeoutMs, DEFAULT_UPLOAD_TIMEOUT_MS)
  const doFetch = options.fetchImpl ?? globalThis.fetch
  const userAgent = options.userAgent ?? '@huaqiu/dsh-plugin-market'
  const resolveToken = options.token ?? (async () => null)
  const resolveUser = options.user ?? (async () => null)

  async function send(request: RequestOptions): Promise<Response> {
    const url = new URL(`${apiBase}${request.path}`)
    for (const [key, value] of Object.entries(request.query ?? {})) {
      if (value === undefined) continue
      const stringValue = String(value)
      if (stringValue === '') continue
      url.searchParams.set(key, stringValue)
    }

    const headers: Record<string, string> = { accept: 'application/json', 'user-agent': userAgent }
    if (request.json !== undefined) headers['content-type'] = 'application/json; charset=utf-8'
    if (request.authenticated === true) {
      const token = await resolveToken()
      if (token === null || token.trim() === '') {
        throw new MarketError('unauthorized', 'sign in to Huaqiu to continue')
      }
      headers['x-token'] = token
      const user = await resolveUser().catch(() => null)
      const id = user?.id.trim() ?? ''
      if (id !== '') {
        headers['x-huaqiu-user'] = id
        const nickname = user?.nickname?.trim() ?? ''
        if (nickname !== '') headers['x-huaqiu-nickname'] = encodeURIComponent(nickname)
      }
    }

    const deadlineMs = request.timeoutMs ?? timeoutMs
    const deadline = new AbortController()
    const timer = setTimeout(() => deadline.abort(), deadlineMs)
    const signal = request.signal === undefined ? deadline.signal : AbortSignal.any([request.signal, deadline.signal])

    try {
      return await doFetch(url.toString(), {
        method: request.method,
        headers,
        ...(request.form !== undefined
          ? { body: request.form }
          : request.json === undefined
            ? {}
            : { body: JSON.stringify(request.json) }),
        signal,
      })
    } catch (error) {
      if (request.signal?.aborted === true) throw new MarketError('cancelled', 'the request was cancelled')
      if (deadline.signal.aborted) {
        throw new MarketError('timeout', `the marketplace did not answer within ${deadlineMs}ms`)
      }
      throw new MarketError('network', `the marketplace is unreachable: ${messageOf(error)}`)
    } finally {
      clearTimeout(timer)
    }
  }

  async function request<T>(options: RequestOptions, decode: (value: unknown) => T): Promise<T> {
    const response = await send(options)
    const text = await response.text().catch(() => '')
    const payload = text === '' ? null : parseJson(text)

    if (!response.ok) {
      const failure = decodeApiFailure(payload)
      if (failure !== null) throw failureToMarketError(failure, response.status, options.path)
      throw new MarketError(
        response.status === 404 ? 'not-found' : response.status >= 500 ? 'server' : 'rejected',
        `the marketplace answered HTTP ${response.status} for ${options.path}`,
        { status: response.status },
      )
    }
    if (payload === null) {
      throw new MarketError('contract', `the marketplace returned an empty response for ${options.path}`, {
        status: response.status,
      })
    }
    try {
      return decode(payload)
    } catch (error) {
      if (error instanceof ContractError) {
        throw new MarketError(
          'contract',
          `the marketplace response does not match the published contract: ${error.message}`,
          { status: response.status },
        )
      }
      throw error
    }
  }

  return {
    listCategories(signal) {
      return request(
        { method: 'GET', path: '/categories', ...(signal === undefined ? {} : { signal }) },
        decodeCategoryList,
      )
    },

    listArtifacts(query = {}, signal) {
      return request(
        {
          method: 'GET',
          path: '/artifacts',
          query: {
            page: query.page,
            pageSize: query.pageSize,
            type: query.type,
            category: query.category,
            q: query.q,
            sort: query.sort,
            dsh: query.dsh,
            manager: query.manager,
          },
          ...(signal === undefined ? {} : { signal }),
        },
        decodeArtifactList,
      )
    },

    getArtifact(id, signal) {
      return request(
        { method: 'GET', path: `/artifacts/${encodeURIComponent(id)}`, ...(signal === undefined ? {} : { signal }) },
        decodeArtifactDetail,
      )
    },

    listVersions(id, signal) {
      return request(
        {
          method: 'GET',
          path: `/artifacts/${encodeURIComponent(id)}/versions`,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeVersionList,
      )
    },

    getInstallationMetadata(id, version, signal) {
      return request(
        {
          method: 'GET',
          path: `/artifacts/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}`,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeInstallationMetadata,
      )
    },

    uploadArtifact(input, signal) {
      const form = new FormData()
      form.append(
        'file',
        new Blob([input.bytes as unknown as BlobPart], { type: 'application/zip' }),
        input.filename,
      )
      return request(
        {
          method: 'POST',
          path: '/uploads',
          form,
          authenticated: true,
          timeoutMs: uploadTimeoutMs,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeUpload,
      )
    },

    createArtifactSubmission(input, signal) {
      return request(
        {
          method: 'POST',
          path: '/artifacts',
          json: submissionBody(input),
          authenticated: true,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeSubmission,
      )
    },

    submitArtifactVersion(id, input, signal) {
      return request(
        {
          method: 'POST',
          path: `/artifacts/${encodeURIComponent(id)}/versions`,
          json: {
            uploadId: input.uploadId,
            version: input.version,
            ...(input.releaseNotes === undefined ? {} : { releaseNotes: input.releaseNotes }),
            ...(input.manifest === undefined ? {} : { manifest: input.manifest }),
            ...(input.compatibility === undefined ? {} : { compatibility: input.compatibility }),
            ...(input.source === undefined ? {} : { source: input.source }),
          },
          authenticated: true,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeSubmission,
      )
    },

    resubmitSubmission(id, input, signal) {
      return request(
        {
          method: 'POST',
          path: `/submissions/${encodeURIComponent(id)}/resubmit`,
          json: {
            uploadId: input.uploadId,
            ...(input.releaseNotes === undefined ? {} : { releaseNotes: input.releaseNotes }),
          },
          authenticated: true,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeSubmission,
      )
    },

    listMyArtifacts(signal) {
      return request(
        { method: 'GET', path: '/me/artifacts', authenticated: true, ...(signal === undefined ? {} : { signal }) },
        decodeOwnedArtifactList,
      )
    },

    listMySubmissions(query = {}, signal) {
      return request(
        {
          method: 'GET',
          path: '/me/submissions',
          query: {
            page: query.page,
            pageSize: query.pageSize,
            status: query.status,
            q: query.q,
            type: query.type,
          },
          authenticated: true,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeSubmissionList,
      )
    },

    getMySubmission(id, signal) {
      return request(
        {
          method: 'GET',
          path: `/me/submissions/${encodeURIComponent(id)}`,
          authenticated: true,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeSubmission,
      )
    },

    updateArtifactMetadata(id, input, signal) {
      return request(
        {
          method: 'PATCH',
          path: `/artifacts/${encodeURIComponent(id)}`,
          json: input,
          authenticated: true,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeArtifactDetail,
      )
    },

    async checkUpdates(artifacts, signal) {
      const result = await request(
        {
          method: 'POST',
          path: '/artifacts/check-updates',
          json: {
            artifacts: artifacts.map((item) => ({ type: item.type, name: item.name, version: item.version })),
          },
          ...(signal === undefined ? {} : { signal }),
        },
        (value) => {
          const decoded = decodeCheckUpdates(value)
          return decoded
        },
      )
      return result.updates
    },

    listAdminSubmissions(query = {}, signal) {
      return request(
        {
          method: 'GET',
          path: '/admin/submissions',
          query: {
            page: query.page,
            pageSize: query.pageSize,
            status: query.status,
            q: query.q,
            type: query.type,
          },
          authenticated: true,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeSubmissionList,
      )
    },

    getAdminSubmission(id, signal) {
      return request(
        {
          method: 'GET',
          path: `/admin/submissions/${encodeURIComponent(id)}`,
          authenticated: true,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeSubmission,
      )
    },

    async downloadAdminArtifact(id, signal) {
      const response = await send({
        method: 'GET',
        path: `/admin/submissions/${encodeURIComponent(id)}/artifact`,
        authenticated: true,
        ...(signal === undefined ? {} : { signal }),
      })
      if (!response.ok) {
        const text = await response.text().catch(() => '')
        const failure = decodeApiFailure(text === '' ? null : parseJson(text))
        if (failure !== null) throw failureToMarketError(failure, response.status, `/admin/submissions/${id}/artifact`)
        throw new MarketError('server', `the marketplace answered HTTP ${response.status}`)
      }
      return {
        bytes: Buffer.from(await response.arrayBuffer()),
        sha512: response.headers.get('x-artifact-sha512'),
      }
    },

    approveSubmission(id, input = {}, signal) {
      return request(
        {
          method: 'POST',
          path: `/admin/submissions/${encodeURIComponent(id)}/approve`,
          json: input.comment === undefined ? {} : { comment: input.comment },
          authenticated: true,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeSubmission,
      )
    },

    rejectSubmission(id, input, signal) {
      return request(
        {
          method: 'POST',
          path: `/admin/submissions/${encodeURIComponent(id)}/reject`,
          json: { reason: input.reason ?? '' },
          authenticated: true,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeSubmission,
      )
    },

    withdrawArtifact(id, input = {}, signal) {
      return request(
        {
          method: 'POST',
          path: `/admin/artifacts/${encodeURIComponent(id)}/withdraw`,
          json: input.reason === undefined ? {} : { reason: input.reason },
          authenticated: true,
          ...(signal === undefined ? {} : { signal }),
        },
        (value) => {
          const source = value as Record<string, unknown>
          return {
            id: typeof source.id === 'string' ? source.id : id,
            status: 'withdrawn' as const,
          }
        },
      )
    },

    withdrawArtifactVersion(id, version, input = {}, signal) {
      return request(
        {
          method: 'POST',
          path: `/admin/artifacts/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}/withdraw`,
          json: input.reason === undefined ? {} : { reason: input.reason },
          authenticated: true,
          ...(signal === undefined ? {} : { signal }),
        },
        (value) => {
          const source = value as Record<string, unknown>
          return {
            id: typeof source.id === 'string' ? source.id : id,
            version: typeof source.version === 'string' ? source.version : version,
            status: 'withdrawn' as const,
          }
        },
      )
    },
  }
}

function submissionBody(input: CreateArtifactSubmissionInput): Record<string, unknown> {
  return {
    uploadId: input.uploadId,
    type: input.type,
    name: input.name,
    version: input.version,
    displayName: input.displayName,
    shortDescription: input.shortDescription,
    categoryId: input.categoryId,
    license: input.license,
    ...(input.longDescription === undefined ? {} : { longDescription: input.longDescription }),
    ...(input.licenseName === undefined ? {} : { licenseName: input.licenseName }),
    ...(input.iconUrl === undefined ? {} : { iconUrl: input.iconUrl }),
    ...(input.repositoryUrl === undefined ? {} : { repositoryUrl: input.repositoryUrl }),
    ...(input.releaseNotes === undefined ? {} : { releaseNotes: input.releaseNotes }),
    ...(input.manifest === undefined ? {} : { manifest: input.manifest }),
    ...(input.compatibility === undefined ? {} : { compatibility: input.compatibility }),
    ...(input.source === undefined ? {} : { source: input.source }),
  }
}

function failureToMarketError(failure: ApiFailure, status: number, path: string): MarketError {
  const suffix = `: ${failure.message}`
  const base = {
    status,
    detail: failure.message,
    code: failure.code,
    ...(failure.details === undefined ? {} : { details: failure.details }),
  }
  if (status === 401 || failure.code === 'unauthorized') {
    return new MarketError('unauthorized', `sign in to Huaqiu to use ${path}${suffix}`, base)
  }
  if (status === 403 || failure.code === 'forbidden') {
    return new MarketError('forbidden', `the marketplace refused ${path}${suffix}`, base)
  }
  if (status === 404 || failure.code === 'not_found') {
    return new MarketError('not-found', `the marketplace has no such entry${suffix}`, base)
  }
  if (status === 429 || failure.code === 'rate_limited') {
    return new MarketError('rate-limited', `the marketplace asked this client to slow down${suffix}`, base)
  }
  if (status === 409 || failure.code === 'conflict') {
    return new MarketError('conflict', `the marketplace reported a conflict${suffix}`, base)
  }
  if (status >= 500) {
    return new MarketError('server', `the marketplace failed with HTTP ${status}${suffix}`, base)
  }
  return new MarketError('rejected', `the marketplace refused the request${suffix}`, base)
}

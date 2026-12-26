/**
 * The browser half's HTTP client.
 *
 * Every call lands on this plugin's own same-origin prefix. The renderer never
 * learns the marketplace base URL, never holds a Huaqiu token, and never names
 * a filesystem path — it only ever sees the shapes in `shared/contracts`.
 *
 * @module @huaqiu/dsh-plugin-market/client/api
 */
import type {
  AddInspection,
  AddInstallResult,
  AddRegistries,
  ArtifactDetailView,
  ArtifactType,
  DiscoverResult,
  EnableResult,
  ErrorBody,
  InstallResult,
  InstalledBundle,
  InstalledItem,
  MarketCategoryList,
  MarketInstallationMetadata,
  MarketStatus,
  MarketSubmission,
  MarketSubmissionStatus,
  MySubmissionsResult,
  PluginManagementResult,
  RemoveResult,
  ShareCandidatesResult,
  SharePreview,
  SubmissionResult,
  UpdateArtifactResult,
  UpdateBatchResult,
  UpdateCheckResult,
  Version,
} from '../shared/contracts'
import { PLUGIN_MARKET_ROUTE_PREFIX } from '../shared/contracts'

/** A Host refusal, carrying the code the Host chose. */
export class ApiError extends Error {
  override readonly name = 'ApiError'
  readonly code: string
  readonly status: number

  constructor(
    status: number,
    code: string,
    message: string,
    readonly params?: Readonly<Record<string, string>>,
  ) {
    super(message)
    this.code = code
    this.status = status
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${PLUGIN_MARKET_ROUTE_PREFIX}${path}`, {
      ...init,
      headers: {
        accept: 'application/json',
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...init.headers,
      },
      credentials: 'same-origin',
    })
  } catch (error) {
    throw new ApiError(0, 'client_network', error instanceof Error ? error.message : String(error))
  }
  const text = await response.text().catch(() => '')
  let body: unknown = null
  try {
    body = text === '' ? null : JSON.parse(text)
  } catch {
    body = null
  }
  if (!response.ok) {
    const envelope = (body as ErrorBody | null)?.error
    throw new ApiError(
      response.status,
      typeof envelope?.code === 'string' ? envelope.code : 'http_error',
      typeof envelope?.message === 'string' ? envelope.message : `HTTP ${response.status}`,
      envelope?.params,
    )
  }
  return body as T
}

function post<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: 'POST', body: JSON.stringify(body) })
}

function queryString(query: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue
    const text = String(value)
    if (text === '') continue
    params.set(key, text)
  }
  const suffix = params.toString()
  return suffix === '' ? '' : `?${suffix}`
}

export interface DiscoverRequest {
  readonly page?: number
  readonly pageSize?: number
  readonly type?: ArtifactType | 'all'
  readonly q?: string
  readonly category?: string
  readonly sort?: 'name' | 'updated' | 'created'
  readonly compatibleOnly?: boolean
}

export interface SubmissionsRequest {
  readonly page?: number
  readonly pageSize?: number
  readonly status?: MarketSubmissionStatus
  readonly q?: string
  readonly type?: ArtifactType
}

export interface ShareSubmitRequest {
  readonly type: ArtifactType
  readonly name: string
  readonly version: Version
  readonly displayName: string
  readonly shortDescription: string
  readonly longDescription?: string
  readonly categoryId: string
  readonly license: string
  readonly licenseName?: string
  readonly repositoryUrl?: string
  readonly releaseNotes?: string
  readonly resubmitSubmissionId?: string
}

export const api = {
  status: () => request<MarketStatus>('/status'),

  categories: () => request<MarketCategoryList>('/categories'),

  discover(query: DiscoverRequest): Promise<DiscoverResult> {
    return request<DiscoverResult>(`/discover${queryString({
      page: query.page,
      pageSize: query.pageSize,
      type: query.type,
      q: query.q,
      category: query.category,
      sort: query.sort,
      compatibleOnly: query.compatibleOnly === true ? 'true' : undefined,
    })}`)
  },

  async installed(): Promise<InstalledItem[]> {
    const body = await request<{ items: InstalledItem[] }>('/installed')
    return body.items
  },

  async installedBundles(): Promise<InstalledBundle[]> {
    const body = await request<{ items: InstalledBundle[] }>('/installed/bundles')
    return body.items
  },

  detail: (id: string) => request<ArtifactDetailView>(`/artifacts/${encodeURIComponent(id)}`),

  metadata: (id: string, version: Version) =>
    request<MarketInstallationMetadata>(`/artifacts/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}`),

  install: (input: { type: ArtifactType; artifactId: string; version: Version }) =>
    post<InstallResult>('/install', input),

  update: (type: ArtifactType, name: string) => post<UpdateArtifactResult>('/update', { type, name }),

  updateAll: () => post<UpdateBatchResult>('/update-all', {}),

  uninstall: (type: ArtifactType, name: string) => post<RemoveResult>('/uninstall', { type, name }),

  checkUpdates: () => post<UpdateCheckResult>('/updates/check', {}),

  shareCandidates: () => request<ShareCandidatesResult>('/share/candidates'),

  sharePreview: (type: ArtifactType, name: string, version?: Version) =>
    post<SharePreview>('/share/preview', { type, name, ...(version === undefined ? {} : { version }) }),

  shareSubmit: (input: ShareSubmitRequest) => post<SubmissionResult>('/share/submit', input),

  submissions: (query: SubmissionsRequest = {}) =>
    request<MySubmissionsResult>(`/submissions${queryString({
      page: query.page,
      pageSize: query.pageSize,
      status: query.status,
      q: query.q,
      type: query.type,
    })}`),

  submission: (id: string) => request<MarketSubmission>(`/submissions/${encodeURIComponent(id)}`),

  resubmitSubmission: (id: string, input: { uploadId: string; releaseNotes?: string }) =>
    post<SubmissionResult>(`/submissions/${encodeURIComponent(id)}/resubmit`, input),

  retrySubmission: (id: string) =>
    post<SubmissionResult>(`/submissions/${encodeURIComponent(id)}/retry`, {}),

  discardPending: (id: string) =>
    post<{ readonly discarded: boolean }>(`/submissions/${encodeURIComponent(id)}/discard`, {}),

  addRegistries: () => request<AddRegistries>('/add/registries'),

  addInspect: (input: { spec: string; registry?: string }) =>
    post<AddInspection>('/add/inspect', input),

  addInstall: (input: {
    spec: string
    registry?: string
    enable?: boolean
    approvedBuilds?: readonly string[]
  }) => post<AddInstallResult>('/add/install', input),

  setEnabled: (name: string, enabled: boolean) =>
    post<EnableResult>('/enable', { name, enabled }),

  setPluginEnabled: (pluginId: string, enabled: boolean) =>
    post<PluginManagementResult>('/plugins/enable', { pluginId, enabled }),
}

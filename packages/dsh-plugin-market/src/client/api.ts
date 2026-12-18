/**
 * The browser half's HTTP client.
 *
 * Every call lands on this plugin's own same-origin prefix. The renderer never
 * learns the marketplace URL, never holds a Huaqiu token, and never names a
 * filesystem path — it only ever sees the shapes in `shared/contracts`
 * (spec §6, §9, §15).
 *
 * @module @huaqiu/dsh-plugin-market/client/api
 */
import type {
  AddInspection,
  AddInstallResult,
  AddRegistries,
  DiscoverResult,
  ErrorBody,
  InstallResult,
  InstalledPlugin,
  MarketInstallationMetadata,
  MarketStatus,
  MarketSubmission,
  PluginDetailView,
  SharePreview,
  SubmissionResult,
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

/** `@scope/name` stays one path segment. */
function encodeName(name: string): string {
  return encodeURIComponent(name)
}

export const api = {
  status: () => request<MarketStatus>('/status'),

  discover(query: {
    page?: number
    pageSize?: number
    q?: string
    category?: string
    sort?: string
    compatibleOnly?: boolean
  }): Promise<DiscoverResult> {
    const params = new URLSearchParams()
    if (query.page !== undefined) params.set('page', String(query.page))
    if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize))
    if (query.q !== undefined && query.q !== '') params.set('q', query.q)
    if (query.category !== undefined) params.set('category', query.category)
    if (query.sort !== undefined) params.set('sort', query.sort)
    if (query.compatibleOnly === true) params.set('compatibleOnly', 'true')
    const suffix = params.toString()
    return request<DiscoverResult>(`/discover${suffix === '' ? '' : `?${suffix}`}`)
  },

  async installed(): Promise<InstalledPlugin[]> {
    const body = await request<{ items: InstalledPlugin[] }>('/installed')
    return body.items
  },

  detail: (name: string) => request<PluginDetailView>(`/plugins/${encodeName(name)}`),

  metadata: (name: string, version: Version) =>
    request<MarketInstallationMetadata>(`/plugins/${encodeName(name)}/versions/${encodeURIComponent(version)}`),

  install: (name: string, version: Version, enable = true) =>
    post<InstallResult>('/install', { name, version, enable }),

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
    post<{ name: string; enabled: boolean; restartRequired: boolean; detail?: string }>('/enable', { name, enabled }),

  uninstall: (name: string) =>
    post<{ name: string; application: string; restartRequired: boolean; detail?: string }>('/uninstall', { name }),

  sharePreview: (name: string) => post<SharePreview>('/share/preview', { name }),

  shareSubmit: (input: {
    name: string
    category?: string
    displayName?: string
    description?: string
    releaseNotes?: string
  }) => post<SubmissionResult>('/share/submit', input),

  retrySubmission: (id: string) => post<SubmissionResult>(`/submissions/${encodeURIComponent(id)}/retry`, {}),

  submission: (id: string) => request<MarketSubmission>(`/submissions/${encodeURIComponent(id)}`),
}

/**
 * Wire contracts shared by the Host and browser halves.
 *
 * Two distinct groups live here and they must not be confused:
 *
 * - **Marketplace shapes** (`Market*`) mirror `huaqiu-plugin-market`'s OpenAPI
 *   contract. The Host validates every response into one of these before any of
 *   it reaches the renderer.
 * - **Plugin shapes** (`InstalledPlugin`, `DiscoverItem`, `SharePreview`, …) are
 *   this plugin's own HTTP surface. They carry no credential and no filesystem
 *   path: the renderer sees identities, states and human-readable reasons only.
 *
 * @module @huaqiu/dsh-plugin-market/shared
 */

/** SemVer-shaped version string; validated at the boundary, not here. */
export type Version = string

/**
 * The Host's same-origin route prefix.
 *
 * Shared rather than duplicated so the browser half cannot drift from the row
 * the Host actually registers — a mismatch would look like "the marketplace is
 * down" instead of "the URL is wrong".
 */
export const PLUGIN_MARKET_ROUTE_PREFIX = '/api/v1/huaqiu/plugin-market'

/**
 * Categories accepted by the marketplace API (see §6.1 of
 * `docs/reports/插件市场用户端接口文档.md`). Shared so no UI surface can offer
 * a category the server would reject on submission or never return on lookup.
 */
export const MARKET_CATEGORIES = Object.freeze([
  'pcb',
  'schematic',
  'library',
  'manufacturing',
  'workflow',
  'other',
] as const)

/**
 * A sentence written by this plugin, not by the marketplace or the package
 * manager. `text` stays the English fallback; `code` and `params` let the
 * renderer show the same sentence in the host language.
 */
export interface DisplayNotice {
  readonly code: string
  readonly text: string
  readonly params?: Readonly<Record<string, string>>
}

// ── Marketplace responses ────────────────────────────────────────────────────

export interface MarketPublisher {
  readonly id: string
  readonly name: string
}

export interface MarketCompatibility {
  readonly dsh?: string
  readonly minManagerVersion?: string
}

export interface MarketPluginSummary {
  readonly name: string
  readonly displayName: string
  readonly description: string
  readonly category: string
  readonly iconUrl: string | null
  readonly publisher: MarketPublisher
  readonly latestVersion?: Version
  readonly compatibility?: MarketCompatibility
  /** ISO string; the wire field `updateTime` is a millisecond timestamp. */
  readonly updatedAt: string | null
}

export interface MarketPluginList {
  readonly items: readonly MarketPluginSummary[]
  readonly page: number
  readonly pageSize: number
  readonly total: number
  readonly totalPages: number
}

export interface MarketVersionSummary {
  readonly version: Version
  readonly description: string | null
  readonly compatibility: MarketCompatibility
  readonly publishedAt: string | null
}

export interface MarketPluginDetail extends MarketPluginSummary {
  readonly repositoryUrl: string | null
  readonly createdAt: string | null
  readonly versions: readonly MarketVersionSummary[]
}

export interface MarketArtifact {
  readonly url: string
  readonly sha512: string
  readonly size: number
}

/**
 * A file uploaded to `POST /uploads`.
 *
 * `uploadId` is the upload record the submission references; it is a different
 * identifier from the artifact URL and from the submission id.
 */
export interface MarketUpload {
  readonly uploadId: string
  readonly fileName: string
  readonly artifact: MarketArtifact
  readonly createdAt: string | null
}

export interface MarketInstallationMetadata {
  readonly name: string
  readonly displayName: string
  readonly version: Version
  readonly description: string | null
  readonly artifact: MarketArtifact
  readonly compatibility: MarketCompatibility
  readonly manifest: Readonly<Record<string, unknown>>
  readonly publishedAt: string | null
}

export interface MarketReviewView {
  readonly decision: 'approve' | 'reject' | 'withdraw' | 'request_changes'
  readonly comment: string | null
  readonly reviewer: string | null
  readonly createdAt: string | null
}

export type MarketSubmissionStatus = 'submitted' | 'under_review' | 'approved' | 'rejected' | 'withdrawn'

export interface MarketSubmission {
  readonly id: string
  /** The upload record this submission currently references. */
  readonly uploadId: string
  readonly status: MarketSubmissionStatus
  readonly pluginName: string | null
  readonly version: Version
  readonly submitter: string | null
  readonly artifact: MarketArtifact
  readonly releaseNotes: string | null
  readonly submittedAt: string | null
  readonly updatedAt: string | null
  readonly publishedAt: string | null
  readonly rejectionReason: string | null
  readonly reviews: readonly MarketReviewView[]
}

/** One page of the signed-in user's applications (`GET /submissions`). */
export interface MarketSubmissionList {
  readonly items: readonly MarketSubmission[]
  readonly page: number
  readonly pageSize: number
  readonly total: number
  readonly totalPages: number
}

// ── Plugin-local wire ────────────────────────────────────────────────────────

/** How an installed bundle got here, as DSH's own source metadata reports it. */
export type BundleSourceKind = 'registry' | 'market' | 'file' | 'link' | 'git' | 'bundled' | 'unknown'

/**
 * Whether this installed plugin can be shared, and why not when it cannot.
 *
 * `kind` is the classification the decision was based on; `reason` is the one
 * sentence a user reads. A path never leaves the Host.
 */
export interface ShareEligibility {
  readonly eligible: boolean
  readonly kind: BundleSourceKind
  /** English fallback; kept for callers that predate localized reasons. */
  readonly reason: string
  readonly reasonCode?: string
}

export interface InstalledPlugin {
  readonly name: string
  readonly displayName: string
  readonly version: Version | null
  readonly enabled: boolean
  readonly installed: boolean
  readonly official: boolean
  readonly removable: boolean
  /** Rows the bundle's patch inserts, as a size hint for the detail view. */
  readonly rowCount: number
  /** Package description from DSH's bundle metadata, when one is available. */
  readonly description?: string | null
  readonly sourceKind: BundleSourceKind
  readonly eligibility: ShareEligibility
  /** Last known marketplace application for this package, when one exists. */
  readonly submission?: MarketSubmission | null
}

/** Install state of one catalog entry, as the Discover list shows it. */
export type InstallState = 'installed' | 'update_available' | 'not_installed' | 'incompatible'

export interface DiscoverItem extends MarketPluginSummary {
  readonly installState: InstallState
  readonly installedVersion: Version | null
  readonly compatible: boolean
  readonly eligibility: ShareEligibility | null
}

export interface DiscoverResult {
  readonly items: readonly DiscoverItem[]
  readonly page: number
  readonly pageSize: number
  readonly total: number
  readonly totalPages: number
  /** Present when the catalog could not be read; `warningCode` localizes it. */
  readonly warning?: string
  readonly warningCode?: string
}

export interface PluginDetailView extends MarketPluginDetail {
  readonly installedVersion: Version | null
  readonly installState: InstallState
  readonly eligibility: ShareEligibility | null
  readonly submission: MarketSubmission | null
  readonly compatibility: MarketCompatibility
}

/** Everything a share dialog shows before the user commits. */
export interface SharePreview {
  readonly name: string
  readonly version: Version
  readonly fileCount: number
  readonly byteSize: number
  readonly sha512: string
  readonly files: readonly string[]
  readonly excluded: readonly string[]
  readonly warnings: readonly string[]
  readonly notices?: readonly DisplayNotice[]
}

/**
 * Install/update progress. The Host streams nothing; it returns the settled
 * result, because a half-finished install has no state a UI may act on.
 */
export interface InstallResult {
  readonly name: string
  readonly version: Version
  readonly enabled: boolean
  readonly activated: boolean
  readonly warnings: readonly string[]
  readonly notices?: readonly DisplayNotice[]
}

export interface SubmissionResult {
  readonly submission: MarketSubmission
  /** True when the artifact was uploaded in this call; false on a retry. */
  readonly uploaded: boolean
}

// ── Add plugin: install an arbitrary spec through DSH's plugin manager ───────

/** Install sources DSH's plugin manager offers for the Add plugin dialog. */
export interface AddRegistries {
  /** The source asked first when the dialog names none; null when pnpm's own configuration decides. */
  readonly defaultUrl: string | null
  /** The other sources offered, deduplicated. */
  readonly urls: readonly string[]
}

/** What the Host read for one spec: the package it names, or why it was refused. */
export type AddInspection =
  | {
    readonly status: 'accepted'
    readonly kind: string
    readonly name?: string
    readonly version?: string
    readonly description?: string
    readonly host?: string
  }
  | {
    readonly status: 'refused'
    readonly problem: string
    readonly reason: string
    readonly reasonCode?: string
  }

/** One add-plugin install attempt settled by DSH's plugin manager. */
export interface AddInstallResult {
  readonly changed: boolean
  readonly application: 'applied' | 'restart-required' | 'overridden' | 'failed' | 'cancelled'
  /** The bundle a successful install added. */
  readonly bundle?: string
  readonly version?: string
  readonly enabled?: boolean
  readonly restartReason?: string
  readonly error?: {
    readonly code: string
    readonly diagnostic?: string
    /** Packages the running DSH version rejects (`name@version`), for an incompatibility. */
    readonly incompatible?: readonly string[]
  }
  /** Packages whose install scripts pnpm blocked and that await explicit approval. */
  readonly pendingBuilds?: readonly string[]
  /** Tail of the package manager output, for the failure details. */
  readonly output?: string
  readonly logPath?: string
}

export interface MarketStatus {
  readonly marketBaseUrl: string
  readonly reachable: boolean
  readonly dshVersion: string | null
  readonly managerVersion: string | null
  readonly authenticated: boolean
  readonly platform: string
  readonly pluginHome: string
  readonly warning?: string
  readonly warningCode?: string
}

/** Every Host response body is either a payload or this. */
export interface ErrorBody {
  readonly error: {
    readonly code: string
    readonly message: string
    readonly params?: Readonly<Record<string, string>>
  }
}

/**
 * Wire contracts shared by the Host and browser halves (v2).
 *
 * Two groups live here:
 *
 * - **Marketplace shapes** mirror `huaqiu-plugin-market`'s `/api/v1` OpenAPI
 *   contract. The Host validates every response before any of it reaches the
 *   renderer.
 * - **Plugin-local shapes** are this plugin's own Host HTTP surface. They carry
 *   no credentials, no backend base URLs and no filesystem paths.
 *
 * @module @huaqiu/dsh-plugin-market/shared
 */

/** SemVer-shaped version string; validated at the boundary, not here. */
export type Version = string

export type ArtifactType = 'plugin' | 'skill'

/** The Host's same-origin route prefix. */
export const PLUGIN_MARKET_ROUTE_PREFIX = '/api/v1/huaqiu/plugin-market'

export interface DisplayNotice {
  readonly code: string
  readonly text: string
  readonly params?: Readonly<Record<string, string>>
}

/** A normalized refusal shape used inside Host-local results. */
export interface HostError {
  readonly code: string
  readonly message: string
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

export interface MarketArtifactSummary {
  readonly id: string
  readonly type: ArtifactType
  readonly name: string
  readonly displayName: string
  readonly shortDescription: string
  readonly categoryId: string
  readonly license: string
  readonly licenseName?: string | null
  readonly iconUrl: string | null
  readonly publisher: MarketPublisher
  readonly latestVersion: Version | null
  readonly compatibility: MarketCompatibility
  readonly updatedAt: string
}

export interface MarketArtifactList {
  readonly items: readonly MarketArtifactSummary[]
  readonly page: number
  readonly pageSize: number
  readonly total: number
  readonly totalPages: number
}

export interface MarketVersionSummary {
  readonly version: Version
  readonly releaseNotes: string | null
  readonly publishedAt: string
  readonly size: number
  readonly compatibility: MarketCompatibility
}

export interface MarketArtifactDetail extends MarketArtifactSummary {
  readonly longDescription: string | null
  readonly repositoryUrl: string | null
  readonly createdAt: string
  readonly status: 'active'
  readonly versions: readonly MarketVersionSummary[]
}

export interface MarketVersionList {
  readonly items: readonly MarketVersionSummary[]
}

export interface MarketArtifactBytes {
  readonly url: string
  readonly sha512: string
  readonly size: number
}

export interface MarketInstallationMetadata {
  readonly id: string
  readonly type: ArtifactType
  readonly name: string
  readonly displayName: string
  readonly version: Version
  readonly description: string | null
  readonly artifact: MarketArtifactBytes
  readonly compatibility: MarketCompatibility
  readonly manifest: Readonly<Record<string, unknown>>
  readonly market: Readonly<Record<string, unknown>>
  readonly publishedAt: string
}

export interface MarketCategory {
  readonly id: string
  readonly name: string
  readonly description: string | null
  readonly sortOrder: number
  readonly enabled: boolean
}

export interface MarketCategoryList {
  readonly items: readonly MarketCategory[]
}

export interface MarketUpload {
  readonly id: string
  readonly fileName: string
  readonly artifact: MarketArtifactBytes
  readonly createdAt: string
}

export type MarketSubmissionStatus = 'submitted' | 'under_review' | 'approved' | 'rejected' | 'withdrawn'

export interface MarketReviewView {
  readonly decision: 'approve' | 'reject' | 'withdraw' | 'request_changes'
  readonly comment: string | null
  readonly reviewer: string | null
  readonly createdAt: string
}

export interface MarketSubmission {
  readonly id: string
  readonly uploadId: string
  readonly status: MarketSubmissionStatus
  readonly type: ArtifactType
  readonly name: string
  readonly version: Version
  readonly displayName: string
  readonly shortDescription: string
  readonly longDescription: string | null
  readonly categoryId: string
  readonly license: string
  readonly licenseName: string | null
  readonly releaseNotes: string | null
  readonly artifact: MarketArtifactBytes
  readonly submittedAt: string
  readonly updatedAt: string
  readonly publishedAt: string | null
  readonly rejectionReason: string | null
  readonly reviews: readonly MarketReviewView[]
}

export interface MarketSubmissionList {
  readonly items: readonly MarketSubmission[]
  readonly page: number
  readonly pageSize: number
  readonly total: number
  readonly totalPages: number
}

export interface MarketOwnedArtifact {
  readonly id: string
  readonly type: ArtifactType
  readonly name: string
  readonly displayName: string
  readonly shortDescription: string
  readonly longDescription: string | null
  readonly categoryId: string
  readonly license: string
  readonly licenseName: string | null
  readonly repositoryUrl: string | null
  readonly status: 'active' | 'withdrawn'
  readonly latestVersion: Version | null
  readonly createdAt: string
  readonly updatedAt: string
}

export interface MarketOwnedArtifactList {
  readonly items: readonly MarketOwnedArtifact[]
}

export interface MarketAvailableUpdate {
  readonly id: string
  readonly type: ArtifactType
  readonly name: string
  readonly installedVersion: Version
  readonly latestVersion: Version
  readonly releaseNotes: string | null
  readonly publishedAt: string
  readonly artifact: MarketArtifactBytes
  readonly compatibility: MarketCompatibility
}

export type MarketLatestVersion = Omit<MarketAvailableUpdate, 'installedVersion'>

// ── Host-local wire ──────────────────────────────────────────────────────────

export interface InstalledArtifact {
  readonly type: ArtifactType
  readonly name: string
  readonly version: Version
  readonly installedAt: string
  readonly artifactId?: string
}

export interface InstalledManifest {
  readonly schemaVersion: 1
  readonly artifacts: readonly InstalledArtifact[]
}

export interface MarketplaceSkillMarker {
  readonly schemaVersion: 1
  readonly artifactId?: string
  readonly name: string
  readonly version: Version
  readonly managedBy: 'huaqiu-plugin-market'
}

export type BundleSourceKind = 'registry' | 'market' | 'local' | 'file' | 'link' | 'git' | 'bundled' | 'project' | 'unknown'

export interface ShareEligibility {
  readonly eligible: boolean
  readonly kind: BundleSourceKind
  readonly reason: string
  readonly reasonCode: string
}

export type InstallState = 'installed' | 'update_available' | 'not_installed' | 'incompatible'

export interface InstalledItem {
  readonly type: ArtifactType
  readonly name: string
  readonly displayName: string
  /** Null when the local skill declares no version; never invented. */
  readonly version: Version | null
  /** Short description from the local manifest or SKILL.md, when available. */
  readonly description?: string | null
  /** Present for marketplace-managed artifacts; local installs have no recorded date. */
  readonly installedAt?: string
  readonly artifactId?: string
  readonly managed?: boolean
  readonly official?: boolean
  /** DSH skill source label (`user-dsh`, `user-agents`, `project-dsh`, `bundled`, …). */
  readonly skillSource?: string
  /** Host reason explaining why a plugin cannot be disabled or uninstalled. */
  readonly readOnlyReason?: string
  readonly enabled: boolean
  readonly removable: boolean
  readonly sourceKind: BundleSourceKind
  readonly eligibility: ShareEligibility
  readonly latestVersion: Version | null
  readonly updateAvailable: boolean
  readonly submission: MarketSubmission | null
  /** Runtime plugin entries for a plugin bundle; absent for skills and legacy records. */
  readonly plugins?: readonly InstalledBundlePlugin[]
}

// ── Normalized installed bundle inventory ───────────────────────────────────

export interface InstalledBundlePluginCapabilities {
  readonly enable: boolean
  readonly disable: boolean
}

/** One runtime plugin entry contained in an installed bundle. */
export interface InstalledBundlePlugin {
  /** Stable native runtime entry identity used by plugin-level management operations. */
  readonly id: string
  readonly name: string
  readonly displayName?: string
  readonly description?: string
  readonly enabled: boolean
  readonly capabilities: InstalledBundlePluginCapabilities
  readonly readOnlyReason?: string
  readonly fiberPhase?: string | null
  readonly diagnostic?: string
}

/** One installed bundle with its nested runtime plugin inventory. */
export interface InstalledBundle {
  readonly name: string
  readonly displayName?: string
  readonly description?: string
  readonly version?: Version
  readonly official?: boolean
  readonly enabled: boolean
  readonly managed?: boolean
  readonly installedAt?: string
  readonly artifactId?: string
  readonly latestVersion?: Version | null
  readonly updateAvailable?: boolean
  readonly submission?: MarketSubmission | null
  readonly readOnlyReason?: string
  readonly removable?: boolean
  readonly sourceKind?: BundleSourceKind
  readonly plugins: readonly InstalledBundlePlugin[]
}

/** Outcome of enabling or disabling one runtime plugin entry. */
export interface PluginManagementResult {
  readonly pluginId: string
  readonly enabled: boolean
  readonly applied: boolean
  readonly restartRequired?: boolean
  readonly overridden?: boolean
  readonly reason?: string
  readonly diagnostic?: string
}

export interface DiscoverItem extends MarketArtifactSummary {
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
  readonly lastCheckedAt?: string | null
  readonly warning?: string
  readonly warningCode?: string
}

export interface ArtifactDetailView extends MarketArtifactDetail {
  readonly installedVersion: Version | null
  readonly installState: InstallState
  readonly compatibility: MarketCompatibility
  readonly compatibilityError?: string
  readonly eligibility: ShareEligibility | null
  readonly submission: MarketSubmission | null
}

export interface InstallResult {
  readonly type: ArtifactType
  readonly id: string
  readonly name: string
  readonly version: Version
  readonly enabled: boolean
  readonly application: string
  readonly restartRequired: boolean
  readonly warnings: readonly string[]
  readonly notices?: readonly DisplayNotice[]
}

export interface RemoveResult {
  readonly type: ArtifactType
  readonly name: string
  readonly removed: boolean
  readonly application?: string
  readonly restartRequired?: boolean
}

export interface EnableResult {
  readonly name: string
  readonly enabled: boolean
  readonly application: string
  readonly restartRequired: boolean
  readonly detail?: string
}

export interface UpdateCheckResult {
  readonly count: number
  readonly lastCheckedAt: string
  readonly updates: readonly MarketAvailableUpdate[]
}

export interface UpdateArtifactResult {
  readonly type: ArtifactType
  readonly name: string
  readonly status: 'succeeded' | 'failed'
  readonly installedVersion: Version
  readonly targetVersion: Version
  readonly error?: HostError
}

export interface UpdateBatchResult {
  readonly results: readonly UpdateArtifactResult[]
}

export interface ShareCandidate {
  readonly type: ArtifactType
  readonly name: string
  readonly displayName: string
  readonly version: Version | null
  readonly sourceKind: BundleSourceKind
  readonly eligible: boolean
  readonly reason?: string
  readonly reasonCode?: string
  readonly description?: string | null
  readonly managed: boolean
}

export interface ShareCandidatesResult {
  readonly items: readonly ShareCandidate[]
}

/** Everything a share dialog shows before the user commits. */
export interface SharePreview {
  readonly type: ArtifactType
  readonly name: string
  readonly version: Version
  readonly fileCount: number
  readonly byteSize: number
  readonly sha512: string
  readonly files: readonly string[]
  readonly excluded: readonly string[]
  readonly warnings: readonly string[]
  readonly notices?: readonly DisplayNotice[]
  readonly market: Readonly<Record<string, unknown>>
}

export interface ShareMetadataInput {
  readonly displayName: string
  readonly shortDescription: string
  readonly longDescription?: string
  readonly categoryId: string
  readonly license: string
  readonly licenseName?: string
  readonly repositoryUrl?: string
  readonly releaseNotes?: string
}

export interface ShareSubmitInput extends ShareMetadataInput {
  readonly type: ArtifactType
  readonly name: string
  readonly version: Version
}

export interface SubmissionResult {
  readonly submission: MarketSubmission
  /** True when bytes were uploaded in this call; false on retry/recovery. */
  readonly uploaded: boolean
}

export interface PendingSubmissionView {
  readonly id: string
  readonly uploadId: string
  readonly type: ArtifactType
  readonly name: string
  readonly version: Version
  readonly displayName: string
  readonly shortDescription: string
  readonly createdAt: string
  readonly lastError?: string
  readonly submissionId?: string
}

export interface MySubmissionsResult {
  readonly items: readonly MarketSubmission[]
  readonly page: number
  readonly pageSize: number
  readonly total: number
  readonly totalPages: number
  readonly pending: readonly PendingSubmissionView[]
}

export interface MarketStatus {
  readonly reachable: boolean
  readonly dshVersion: string | null
  readonly managerVersion: string | null
  readonly authenticated: boolean
  readonly platform: string
  readonly pluginHome: string
  readonly lastCheckedAt: string | null
  readonly availableUpdates: number
  readonly warning?: string
  readonly warningCode?: string
}

// ── Add plugin (preserved from the previous integration) ────────────────────

export interface AddRegistries {
  readonly defaultUrl: string | null
  readonly urls: readonly string[]
}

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

export interface AddInstallResult {
  readonly changed: boolean
  readonly application: 'applied' | 'restart-required' | 'overridden' | 'failed' | 'cancelled'
  readonly bundle?: string
  readonly version?: string
  readonly enabled?: boolean
  readonly restartReason?: string
  readonly error?: {
    readonly code: string
    readonly diagnostic?: string
    readonly incompatible?: readonly string[]
  }
  readonly pendingBuilds?: readonly string[]
  readonly output?: string
  readonly logPath?: string
}

/** Every Host response body is either a payload or this. */
export interface ErrorBody {
  readonly error: {
    readonly code: string
    readonly message: string
    readonly params?: Readonly<Record<string, string>>
  }
}

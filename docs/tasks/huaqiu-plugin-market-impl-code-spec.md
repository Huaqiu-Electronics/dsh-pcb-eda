# Huaqiu Plugin Market — Implementation Code Specification

**Based on:** `docs/reports/huaqiu-plugin-market-prd.md` (v2)  
**Priority:** Behavior first, delivery first  
**Implementation mode:** Refactor existing code in place  
**Repositories:**
- Backend: `Huaqiu-Electronics/huaqiu-plugin-market`
- DSH client: `Huaqiu-Electronics/dsh-pcb-eda/packages/dsh-plugin-market`
- Shared utilities: `Huaqiu-Electronics/dsh-pcb-eda/packages/dsh-plugin-utils`
- Runtime reference: `Huaqiu-Electronics/deepseek-harness`

---

# 1. Implementation Objective

Implement the complete marketplace lifecycle for two first-class artifact types:

- DSH plugins.
- DSH skills.

The implementation must support:

1. Discovering public artifacts.
2. Viewing artifact details and versions.
3. Installing plugins through DSH `pluginManager`.
4. Installing skills through the native DSH skill filesystem.
5. Managing marketplace-installed artifacts.
6. Checking for updates and updating individual or multiple artifacts.
7. Sharing locally installed artifacts.
8. Publishing new artifacts and versions.
9. Reviewing, approving, and rejecting submissions.
10. Viewing submission history and rejection feedback.

The backend and client must implement the v2 contract defined in the PRD.

**Do not preserve the old API as a compatibility requirement.** Refactor existing code and remove obsolete plugin-only assumptions.

# 2. Repository Responsibilities

## 2.1 Backend — `huaqiu-plugin-market`

Owns:

- Authentication and identity resolution.
- Artifact identity and ownership.
- Artifact metadata and version records.
- ZIP upload and storage.
- Package verification.
- Publishing and submission lifecycle.
- Administrator review.
- Public catalog.
- Version distribution.
- Update-check endpoint.
- Audit history.

Keep the existing Next.js modular monolith.

Do not introduce microservices, a message broker, or another runtime.

## 2.2 DSH client — `packages/dsh-plugin-market`

Owns:

- DSH workspace and sidebar integration.
- Browser UI.
- Host-side API proxy.
- Plugin installation adapter.
- Skill installation adapter.
- Local installed-artifact manifest.
- Local packaging and ZIP preview.
- Submission retry state.
- Update coordination.
- User-facing errors and progress.

Keep the existing native DSH integration.

## 2.3 Shared utilities — `dsh-plugin-utils`

Reuse:

- ZIP creation.
- Deterministic archive generation.
- Plugin distributable-file selection.
- Existing Huaqiu upload utility where it fits the selected storage implementation.

Do not create another ZIP implementation without a demonstrated technical need.

# 3. Backend Implementation

## 3.1 Domain model

Replace the plugin-specific domain model with generic artifacts.

Required entities:

### Artifact

```ts
type ArtifactType = 'plugin' | 'skill'

interface Artifact {
  id: string
  type: ArtifactType
  name: string
  ownerId: string

  displayName: string
  shortDescription: string
  longDescription?: string

  categoryId: string
  license: string
  licenseName?: string

  iconUrl?: string
  repositoryUrl?: string

  status: 'active' | 'withdrawn'
  latestPublishedVersion?: string

  createdAt: string
  updatedAt: string
}
```

Unique constraint:

```text
UNIQUE(type, name)
```

### ArtifactVersion

```ts
interface ArtifactVersion {
  id: string
  artifactId: string
  version: string

  releaseNotes?: string

  uploadId: string
  artifactUrl: string
  packageSize: number
  sha512: string

  manifest: Record<string, unknown>
  compatibility?: {
    dsh?: string
    minManagerVersion?: string
  }

  source?: {
    kind: 'registry' | 'git' | 'local' | 'unknown'
    reference?: string
  }

  status: 'pending' | 'approved' | 'rejected' | 'withdrawn'

  submittedAt: string
  publishedAt?: string
}
```

Unique constraint:

```text
UNIQUE(artifactId, version)
```

### Upload

```ts
interface Upload {
  id: string
  ownerId: string
  fileName: string
  artifactUrl: string
  sha512: string
  size: number
  kind: 'package' | 'icon'
  createdAt: string
  submissionId?: string
}
```

### Submission

```ts
type SubmissionStatus =
  | 'submitted'
  | 'under_review'
  | 'approved'
  | 'rejected'
  | 'withdrawn'

interface Submission {
  id: string
  artifactId: string
  versionId: string
  submitterId: string
  uploadId: string
  status: SubmissionStatus

  metadata: Record<string, unknown>

  createdAt: string
  updatedAt: string
}
```

### Review

```ts
interface Review {
  id: string
  submissionId: string
  reviewerId: string
  decision: 'approve' | 'reject' | 'withdraw' | 'request_changes'
  comment?: string
  createdAt: string
}
```

Add or retain:

- `User`
- `Category`
- `AuditEvent`

The exact database structure may differ, but all specified behaviors must be supported.

## 3.2 Database changes

Modify:

- `prisma/schema.prisma`
- Database repository interfaces.
- Prisma repository implementation.
- File-backed adapter.
- In-memory adapter.
- Seed data.
- Database tests.

Replace the old plugin-only category enum with a category table.

Seed the initial categories from PRD §6.1.

Perform a clean reset over building unnecessary compatibility machinery since the previous version was not used.

All adapters must implement the same repository behavior.

## 3.3 Backend module structure

Keep route handlers thin. Business logic belongs in services.

Target organization:

```text
src/
├── app/
│   ├── api/v1/
│   │   ├── artifacts/
│   │   ├── uploads/
│   │   ├── submissions/
│   │   ├── categories/
│   │   ├── me/
│   │   └── admin/
│   └── admin/
│       └── submissions/
│
├── modules/
│   ├── identity/
│   ├── catalog/
│   ├── artifacts/
│   ├── uploads/
│   ├── submissions/
│   ├── review/
│   ├── distribution/
│   └── categories/
│
├── infrastructure/
│   ├── database/
│   └── storage/
│
└── lib/
    ├── auth/
    ├── errors/
    ├── semver/
    ├── validation/
    └── config/
```

Use the repository's existing conventions where they already provide equivalent boundaries. Do not reorganize unrelated modules just to match this illustrative tree.

## 3.4 Storage and upload service

Implement `POST /api/v1/uploads` as the only package upload boundary.

Responsibilities:

1. Authenticate the caller.
2. Accept multipart field `file`.
3. Enforce the 100 MB maximum.
4. Verify that the uploaded content is a supported ZIP.
5. Calculate SHA-512 and byte size.
6. Store the archive using the configured storage adapter.
7. Create an upload record bound to the authenticated user.
8. Return the generated `uploadId` and artifact metadata.

The storage adapter should hide the implementation detail of Huaqiu OSS/datastream or another configured object-storage provider.

Do not make the browser upload directly to the storage provider.

The backend must not trust a client-supplied URL, checksum, or file size when creating a submission.

### Upload response

```ts
interface UploadResponse {
  id: string
  fileName: string
  artifact: {
    url: string
    sha512: string
    size: number
  }
  createdAt: string
}
```

Use the existing Huaqiu upload implementation as a reference or reusable storage integration where appropriate. Keep the storage provider replaceable.

## 3.5 Artifact verification service

Implement a shared verification pipeline with type-specific validators.

```ts
interface ArtifactVerificationResult {
  type: ArtifactType
  name: string
  version: string
  manifest: Record<string, unknown>
  compatibility?: {
    dsh?: string
    minManagerVersion?: string
  }
}
```

Pipeline:

```text
Upload record
    ↓
Verify ownership and availability
    ↓
Fetch uploaded bytes
    ↓
Verify size and SHA-512
    ↓
Inspect ZIP central directory
    ↓
Validate huaqiu-market.json
    ↓
Dispatch by artifact type
    ├── Plugin validator
    └── Skill validator
    ↓
Compare extracted identity/version with submission claims
    ↓
Persist submission
```

Do not extract untrusted ZIP files to disk on the backend.

### Plugin validator

Validate:

- Root `package.json`.
- Valid JSON object.
- Package name and SemVer.
- `huaqiu-market.json`.
- Agreement between marketplace metadata and `package.json`.
- Declared `main` entry point exists.
- Declared `dsh.bundle.patch` exists.
- Valid `engines.dsh` when present.
- Forbidden files and directories are absent.
- Exactly one package root.

### Skill validator

Validate:

- Root `huaqiu-market.json`.
- Exactly one top-level skill directory.
- `SKILL.md` at that directory's root.
- Valid YAML frontmatter.
- Required `name` and `description`.
- Skill name agrees with the directory name and marketplace metadata.
- Marketplace version is valid.
- No additional top-level content other than the metadata file and skill directory.

Preserve all supporting resources.

### Archive safety

Enforce the PRD limits:

- Maximum archive size: 100 MB.
- Maximum entries: 2,000.
- Maximum expanded size: 400 MB.
- Maximum compression ratio: 200.
- Reject encrypted ZIPs and unsupported ZIP64/compression.
- Reject absolute paths, drive letters, traversal, duplicate normalized paths, symbolic links, and non-regular entries.

All limits must be configurable.

## 3.6 Publishing services

Implement:

```ts
createArtifactSubmission()
submitArtifactVersion()
resubmitRejectedSubmission()
updateArtifactMetadata()
getMyArtifacts()
getMySubmissions()
getMySubmission()
```

Rules:

- `uploadId` must belong to the authenticated caller.
- An upload cannot be reused for unrelated submissions.
- Artifact type and identity must match the verified ZIP.
- Existing identity owned by another user returns `403`.
- Initial pending submissions reserve `(type, name)`.
- Published identities remain permanently bound to their owner.
- New versions must be greater than the latest published version.
- Existing pending or published versions cannot be submitted again.
- Rejected submissions are corrected through resubmission.
- Resubmission preserves submission ID and review history.
- Metadata edits do not create a new artifact version.

Use database transactions for persistence of related artifact, version, submission, and reservation records.

Verification must complete before committing submission state.

## 3.7 Review service

Implement:

```ts
listReviewQueue()
getReviewSubmission()
approveSubmission()
rejectSubmission()
withdrawArtifact()
withdrawArtifactVersion()
releaseArtifactReservation()
```

Approval transaction:

1. Validate reviewer authorization.
2. Verify the submission is in an approvable state.
3. Mark the version approved.
4. Set `publishedAt`.
5. Mark the submission approved.
6. Update the artifact's latest published version.
7. Update artifact `updatedAt`.
8. Insert review history.
9. Insert audit event.

Rejection transaction:

1. Validate reviewer authorization.
2. Require a reason of 3–4,000 characters.
3. Mark submission rejected.
4. Keep the version unpublished.
5. Insert review history and audit event.

Withdrawal is administrator-only and non-destructive.

Historical withdrawn versions must not be offered for installation or updates.

## 3.8 Public catalog

Implement:

```ts
listArtifacts(query)
getArtifact(id)
listArtifactVersions(id)
getArtifactInstallationMetadata(id, version)
listCategories()
```

Only active artifacts with approved versions are visible.

Implement:

- Type filter.
- Category filter.
- Keyword search.
- Recently updated sorting.
- Pagination.
- Optional DSH and manager compatibility filters.

Return the exact response structures specified in PRD §8.4.

Do not expose pending, rejected, or withdrawn versions through public endpoints.

## 3.9 Update checking

Implement:

```ts
checkArtifactUpdates(artifacts)
```

Endpoint:

```http
POST /api/v1/artifacts/check-updates
```

Input:

```ts
interface InstalledArtifactInput {
  type: ArtifactType
  name: string
  version: string
}
```

Behavior:

- Maximum 500 entries.
- Compare against latest approved SemVer.
- Return only newer versions of active artifacts.
- Omit withdrawn and unpublished artifacts.
- Include immutable download metadata and release notes.
- Do not fetch ZIP files.
- Do not hash packages.
- Do not perform installation.

## 3.10 Authentication and authorization

Use `X-Token` consistently for the POC.

The DSH Host attaches the Huaqiu session token.

The backend must resolve the user identity from the validated token through the identity service wherever possible.

Do not treat a caller-supplied `X-Huaqiu-User` as authoritative merely because a token is valid. If an identity assertion is necessary, it must come through a trusted, verifiable mechanism.

Resolve contributor, reviewer, and administrator roles server-side.

Preserve the local development identity and admin login only for explicitly configured development environments. Do not ship default credentials as production configuration.

## 3.11 OpenAPI and backend tests

Update:

- `docs/api/openapi.yaml`
- `docs/architecture.md`
- `README.md`
- Prisma schema and migrations.
- Backend test suites.

Add tests for:

- Plugin and skill verification.
- Invalid marketplace metadata.
- ZIP traversal and malicious archive paths.
- Upload ownership.
- Upload reuse.
- Name reservation.
- Cross-user ownership rejection.
- SemVer ordering.
- Duplicate version rejection.
- Rejected submission resubmission.
- Review transaction behavior.
- Withdrawn artifact visibility.
- Metadata editing.
- Update-check filtering.
- Category listing.
- Identity and role authorization.

All database adapters must pass the same domain-level test cases.

# 4. DSH Host Implementation

## 4.1 Preserve the existing DSH plugin integration

Continue using:

- Native `main` slot.
- Native `sidebar.panellist` slot.
- Existing `pluginManager` service.
- Existing localization conventions.
- Existing Host route registration.
- Existing Add Plugin dialog.

Do not inject into DSH's native Plugins page.

Do not replace the native plugin manager.

## 4.2 Shared contracts

Refactor:

`src/shared/contracts.ts`

Replace plugin-only contracts with generic artifact contracts.

Required shared types:

```ts
type ArtifactType = 'plugin' | 'skill'

interface ArtifactSummary {
  id: string
  type: ArtifactType
  name: string
  displayName: string
  shortDescription: string
  categoryId: string
  license: string
  licenseName?: string
  iconUrl?: string
  publisher: {
    id: string
    name: string
  }
  latestVersion: string
  compatibility?: {
    dsh?: string
    minManagerVersion?: string
  }
  updatedAt: string
}

interface InstalledArtifact {
  type: ArtifactType
  name: string
  version: string
  installedAt: string
  artifactId?: string
}

interface AvailableUpdate {
  type: ArtifactType
  name: string
  installedVersion: string
  latestVersion: string
  releaseNotes?: string
  publishedAt: string
  artifact: {
    url: string
    sha512: string
    size: number
  }
}
```

Add Zod schemas for every Host request and response.

Do not allow renderer-supplied filesystem paths, package URLs, or authentication credentials.

## 4.3 Marketplace API client

Refactor:

`src/host/marketplace-client.ts`

Use:

```text
<marketBaseUrl>/api/v1
```

Implement typed methods:

```ts
listCategories()
listArtifacts(query)
getArtifact(id)
listVersions(id)
getInstallationMetadata(id, version)

uploadArtifact(file)
createArtifactSubmission(input)
submitArtifactVersion(id, input)
resubmitSubmission(id, input)

listMyArtifacts()
listMySubmissions(query)
getMySubmission(id)
updateArtifactMetadata(id, input)

checkUpdates(artifacts)

listAdminSubmissions(query)
getAdminSubmission(id)
downloadAdminArtifact(id)
approveSubmission(id, input)
rejectSubmission(id, input)
withdrawArtifact(id, input)
withdrawArtifactVersion(id, version, input)
```

Rules:

- Attach `X-Token` from the Host auth service.
- Validate every response.
- Normalize backend errors.
- Use ISO timestamps.
- Never expose tokens or backend base URLs to the renderer.
- A marketplace `401` must not sign the user out of DSH.

## 4.4 Local storage

Implement under:

```text
<DSH_HOME>/plugin-market/
├── installed.json
├── pending-submissions.json
├── packages/
├── staging/
└── downloads/
```

Use the existing DSH home resolution order:

1. Profile context home.
2. `DSH_HOME`.
3. `~/.dsh`.

### installed.json

```ts
interface InstalledManifest {
  schemaVersion: 1
  artifacts: Array<{
    type: ArtifactType
    name: string
    version: string
    installedAt: string
    artifactId?: string
  }>
}
```

Requirements:

- Atomic writes.
- Unique `(type, name)` entries.
- Preserve a backup on corruption.
- Do not destructively rewrite unknown schema versions.
- Record only after native installation succeeds.
- Remove only after confirmed native removal.

The Host should keep any absolute installation paths or ownership metadata private.

### Skill ownership marker

A marketplace manifest entry alone is not sufficient proof that a skill directory has not been replaced.

Implement a Host-managed marker containing:

```ts
interface MarketplaceSkillMarker {
  schemaVersion: 1
  artifactId?: string
  name: string
  version: string
  managedBy: 'huaqiu-plugin-market'
}
```

Store it inside the managed skill directory as a hidden marketplace metadata file, and exclude it from Share packaging.

The marker must not be required by DSH for skill discovery.

Before updating or removing a skill, verify the marker. If it is absent or inconsistent, refuse destructive operations and report a management conflict.

## 4.5 Marketplace installation service

Refactor the existing `install-service.ts` into type-aware orchestration.

Suggested interface:

```ts
interface ArtifactInstaller {
  install(input: InstallArtifactInput): Promise<InstallResult>
  update(input: InstallArtifactInput): Promise<InstallResult>
  remove(input: RemoveArtifactInput): Promise<RemoveResult>
}
```

Dispatch:

```text
plugin → PluginInstaller
skill  → SkillInstaller
```

Shared responsibilities:

- Fetch installation metadata.
- Check compatibility where declared.
- Download.
- Verify SHA-512 and size.
- Inspect ZIP safety.
- Validate marketplace metadata.
- Report stage-specific errors.

Never install from catalog metadata alone. Fetch the version-specific installation metadata endpoint.

### Plugin installer

Use DSH `pluginManager`:

```ts
pluginManager.installBundle(
  `file:${packageDirectory}`,
  { enabled: true, saveExact: false }
)
```

Use actual DSH `ChangeResult` semantics.

Success:

- `application === 'applied'`
- `application === 'restart-required'`

Report restart-required clearly.

Do not write DSH profile manifests or enabled state.

Preserve existing working versions where the native plugin manager supports it. If a failed installation cannot be proven to leave the previous version intact, report the actual outcome instead of claiming rollback.

### Skill installer

Install into:

```text
$DSH_HOME/skills/<skill-name>/
```

Pipeline:

1. Download and verify.
2. Inspect ZIP.
3. Validate skill shape and frontmatter.
4. Scan all DSH skill roots for name conflicts.
5. Refuse unmanaged or project-level collisions.
6. Extract to same-filesystem staging.
7. Add marketplace ownership marker.
8. Rename into target directory.
9. Verify final directory and frontmatter.
10. Update `installed.json`.

Do not copy `huaqiu-market.json` into the runtime skill directory.

### Atomic skill update

1. Extract the new version into staging.
2. Validate it.
3. Move the current directory to a backup path.
4. Move the new directory into place.
5. Verify the new installation.
6. Remove the backup only after success.
7. Update `installed.json`.

On failure, restore the backup. If restoration fails, preserve the backup and return a detailed failure result.

### Remove

Plugin:

- Call native `pluginManager.removeBundle(name)`.
- Confirm removal.
- Clean marketplace cache.
- Remove the manifest entry.

Skill:

- Confirm marketplace ownership marker.
- Delete only `$DSH_HOME/skills/<name>/`.
- Verify removal.
- Remove the manifest entry.

Never remove bundled, project-level, or unmanaged artifacts.

## 4.6 Reconciliation service

Implement a dedicated reconciliation service.

Inputs:

- `installed.json`
- `pluginManager.listBundles()`
- Marketplace-managed skill directories and ownership markers.

Behavior:

- Verify that each recorded plugin still exists in native DSH state.
- Verify that each recorded skill directory and marker still exists.
- Prune confirmed stale entries.
- Never claim marketplace ownership from a matching name alone.
- Preserve corrupt local state for recovery.
- Write repaired manifests atomically.

Reconciliation runs on:

- Workspace load.
- Installed tab load.
- Explicit Check updates.
- After install, update, and removal.

## 4.7 Update service

Implement:

```ts
checkUpdates()
updateArtifact(type, name)
updateAll()
```

`checkUpdates()`:

1. Reconcile local state.
2. Read installed manifest.
3. Send only `{type, name, version}`.
4. Receive available updates.
5. Update shared Host state.
6. Return the count and last-check time.

Update All must be orchestrated as independent per-artifact operations.

Do not abort the batch because one update fails.

Return:

```ts
interface UpdateBatchResult {
  results: Array<{
    type: ArtifactType
    name: string
    status: 'succeeded' | 'failed'
    installedVersion: string
    targetVersion: string
    error?: HostError
  }>
}
```

No background update timers.

## 4.8 Share candidate service

Implement:

```ts
listShareCandidates()
previewShareArtifact(type, name)
submitShareArtifact(input)
```

Candidates include:

- Marketplace-managed plugins.
- Validated local user plugins.
- Marketplace-managed skills.
- Valid user-level local skills.

Refuse:

- Development `link:` packages.
- Git installations.
- Bundled/official DSH packages.
- Unknown plugin sources.
- Project-level skills.
- Missing or invalid manifests.
- Skills with invalid frontmatter.

Return explicit reason codes and localized reason messages.

## 4.9 Packaging service

Refactor existing `package-service.ts`.

### Plugin packaging

Reuse:

`selectDistributablePluginFiles()`

Requirements:

- Resolve the actual installed package directory.
- Prune forbidden directories.
- Refuse symlinks escaping the package root.
- Refuse non-regular files.
- Preserve distributable package contents.
- Do not modify the local installation.

### Skill packaging

Package the complete skill directory:

```text
huaqiu-market.json
<skill-name>/
  SKILL.md
  scripts/
  references/
  assets/
```

Exclude the marketplace ownership marker.

### Shared packaging

Inject:

```json
{
  "schemaVersion": 1,
  "type": "plugin",
  "name": "@example/my-plugin",
  "version": "1.0.0"
}
```

or the equivalent skill metadata.

ZIP requirements:

- Deterministic ordering.
- Fixed timestamps.
- STORE compression.
- Safe relative paths.
- SHA-512 calculation.
- Byte-size calculation.
- Preview tree.
- Preview metadata.

Do not modify the installed artifact while packaging.

## 4.10 Submission retry

Implement `pending-submissions.json`.

Persist:

- Upload ID.
- Artifact identity.
- Version.
- Submission metadata.
- Non-sensitive retry information.

Never persist credentials.

If upload succeeds but submission creation fails:

- Preserve the upload ID.
- Allow retry using the same upload.
- Prevent duplicate submissions.
- Recover server-side submission status where possible.

## 4.11 Host routes

Refactor the existing `routes.ts`.

Keep the prefix:

```text
/api/v1/huaqiu/plugin-market
```

Required routes:

| Method | Route | Purpose |
|---|---|---|
| GET | `/status` | Host and marketplace status |
| GET | `/discover` | Catalog with local state |
| GET | `/artifacts/:id` | Artifact detail |
| GET | `/artifacts/:id/versions/:version` | Installation metadata |
| GET | `/installed` | Reconciled installed list |
| POST | `/install` | Install plugin or skill |
| POST | `/update` | Update one artifact |
| POST | `/update-all` | Update all eligible artifacts |
| POST | `/uninstall` | Remove managed artifact |
| POST | `/updates/check` | Reconcile and check updates |
| GET | `/share/candidates` | Shareable local artifacts |
| POST | `/share/preview` | Generate package preview |
| POST | `/share/submit` | Upload and submit |
| GET | `/submissions` | Own submission list |
| GET | `/submissions/:id` | Submission details |
| POST | `/submissions/:id/resubmit` | Resubmit rejected submission |
| POST | `/submissions/:id/retry` | Retry interrupted submission |

Retain the existing Add Plugin routes and behavior.

All routes must validate inputs and return typed `ErrorBody` responses.

# 5. DSH Browser UI Implementation

## 5.1 Workspace structure

Refactor:

- `src/client/app.tsx`
- `src/client/api.ts`
- `src/client/locales.ts`
- `src/client/styles.ts`
- `src/client/icons.tsx`
- `src/client/index.tsx`

Implement the V2 prototype structure:

```text
Plugin Market
├── Header
│   ├── Title
│   ├── Subtitle
│   ├── huaqiu-market
│   └── Submit artifact
│
├── Tabs
│   ├── Discover
│   ├── Installed (N)
│   ├── Share Artifact
│   └── My Submissions
│
├── Discover
│   ├── Search
│   ├── Type filter
│   ├── Category filters
│   ├── Artifact cards
│   └── Load more
│
├── Artifact Detail Modal
│
├── Installed
│   ├── Last checked
│   ├── Update All
│   └── Installed artifact cards
│
├── Share Artifact
│   ├── Local candidate selector
│   ├── Metadata form
│   └── ZIP preview
│
└── My Submissions
    ├── Pending
    ├── Approved
    ├── Rejected
    └── Resubmit
```

Follow the prototype's layout and copy.

Do not redesign the interface independently.

## 5.2 Discover

Implement:

- Search with debounce up to 300 ms.
- All / Plugins / Skills filter.
- Backend-driven category pills.
- Recently updated ordering.
- Pagination.
- Artifact cards.
- Install / Update / Installed states.
- Non-blocking catalog errors.

Use `(type, name)` to match local installed state.

## 5.3 Detail modal

Implement:

- Artifact metadata.
- Long description.
- Version selector.
- Version history.
- Release notes.
- Selected-version installation.
- Installed/update/downgrade states.
- Stage-specific feedback.
- Direct download/manual installation fallback.

Use the selected version for installation, not a hard-coded latest version.

## 5.4 Installed

Show marketplace-managed plugins and skills.

Include:

- Installed version.
- Installation datetime.
- Latest published version.
- Update action.
- Remove action.
- Last reconciliation/check time.
- Update All.

Progress and results must be visible per artifact.

## 5.5 Share Artifact

Implement:

- Candidate selection.
- Prefilled metadata.
- Version validation.
- Category and license selection.
- Release notes.
- Optional additional metadata.
- Live ZIP tree preview.
- `huaqiu-market.json` preview.
- Package & Submit for Review.

The user must explicitly confirm publishing.

## 5.6 My Submissions

Implement:

- Own submissions.
- Pending/approved/rejected/withdrawn statuses.
- Submission datetime.
- Version and metadata.
- Upload ID.
- Rejection feedback.
- Resubmit action for rejected submissions.

Do not allow editing or replacing a pending or approved version.

## 5.7 Sidebar badge

Use shared marketplace state.

Display available update count only.

Refresh after:

- Workspace load.
- Install.
- Update.
- Remove.
- Check updates.

No badge when zero.

## 5.8 Localization

Update `src/client/locales.ts`.

All user-visible strings must have Chinese and English translations.

Do not hard-code new copy in components.

Preserve the prototype's meaning and state distinctions.

# 6. Admin Portal

Implement or refactor the existing backend portal.

Required pages:

```text
/admin/submissions
/admin/submissions/:id
```

Queue:

- Pending submissions.
- Search and status filters.
- Publisher.
- Artifact type and name.
- Version.
- Description and category.
- License.
- Submission datetime.
- Download ZIP.
- Open detail.

Detail:

- Submission metadata.
- Package download.
- Verification information.
- Review history.
- Approve action.
- Reject action with required reason.

Only reviewer/admin roles can access review pages and actions.

Withdrawal is administrator-only.

Keep the admin portal separate from the DSH client.

# 7. Implementation Order

Implementation should be delivered in vertical slices.

## Phase 0 — Contract and baseline

- Read the current backend and client source before modifying code.
- Confirm the exact DSH `pluginManager` API and `ChangeResult` semantics.
- Confirm the skill filesystem roots and discovery behavior.
- Confirm the selected upload/storage provider.
- Agree the shared API schemas.
- Remove old plugin-only assumptions from shared contracts.
- Decide whether existing test data needs migration or can be reset.

**Exit:** Backend and client agree on one v2 API contract and one artifact model.

## Phase 1 — Public catalog and installation

Backend:
- Generic artifact model.
- Categories.
- Upload service.
- Package verification.
- Public catalog.
- Version metadata.

Client:
- v2 API adapter.
- Discover UI.
- Detail modal.
- Plugin installer.
- Skill installer.
- `installed.json`.
- Installed UI.
- Remove operations.

**Exit:** An approved plugin and skill can both be discovered, installed, displayed, and removed through DSH.

## Phase 2 — Publishing and review

Backend:
- Ownership.
- Upload binding.
- Submission creation.
- Version validation.
- Name reservation.
- Resubmission.
- Review and audit.
- Admin portal.

Client:
- Share candidates.
- Plugin packaging.
- Skill packaging.
- ZIP preview.
- Upload and submission.
- Pending retry.
- My Submissions.
- Rejected submission resubmit.

**Exit:** A user can share a plugin and a skill; an administrator can inspect, approve or reject them; approved artifacts become publicly discoverable.

## Phase 3 — Updates

Backend:
- Check-updates API.
- Latest-version resolution.
- Withdrawn artifact filtering.

Client:
- Reconciliation.
- Update indicators.
- Sidebar badge.
- Single update.
- Atomic skill update.
- Plugin update.
- Update All.

**Exit:** An approved new version becomes available to existing installations and can be updated individually or through Update All.

## Phase 4 — Stabilization

- Security and permission tests.
- Archive validation tests.
- Installation rollback tests.
- Local state recovery tests.
- Interrupted upload/retry tests.
- UI and localization tests.
- Full E2E verification.
- Build and bundle verification.

**Exit:** All PRD acceptance criteria pass.

# 8. Test Strategy

## 8.1 Backend

Use existing test infrastructure.

Required suites:

```text
identity
catalog
artifacts
uploads
distribution
submissions
review
update-checks
admin
```

Run domain tests against:

- In-memory adapter.
- File-backed adapter.
- PostgreSQL/Prisma adapter where configured.

Include malformed ZIP fixtures and both artifact types.

## 8.2 DSH Host

Test:

- Marketplace API client.
- Auth header handling.
- Host route validation.
- Plugin installation.
- Plugin installation failure.
- Skill installation.
- Skill conflict detection.
- Skill atomic update and restoration.
- Marketplace marker verification.
- Manifest atomic writes.
- Stale entry reconciliation.
- Share candidate eligibility.
- Plugin and skill packaging.
- Submission retry.
- Update All failure isolation.

Use stubs for DSH `pluginManager` where unit testing.

Add integration tests against the actual DSH service for important installation and removal semantics.

## 8.3 Browser

Test:

- Four tabs.
- Discover filters and search.
- Artifact detail modal.
- Version selection.
- Install feedback.
- Installed state.
- Update badges.
- Update All progress.
- Share form validation.
- ZIP preview.
- Submission status.
- Rejection feedback.
- Resubmission.
- Chinese and English localization.

## 8.4 End-to-end scenarios

At minimum, run these complete scenarios:

**Scenario A — Plugin publishing**

1. User shares a local plugin.
2. Backend accepts its upload.
3. Submission enters pending review.
4. Administrator downloads and approves.
5. Plugin appears in Discover.
6. Another user installs it through DSH `pluginManager`.

**Scenario B — Skill publishing**

1. User shares a local skill directory.
2. Supporting resources are included.
3. Backend validates the skill.
4. Administrator approves it.
5. Another user installs it under `$DSH_HOME/skills`.
6. DSH discovers the skill natively.

**Scenario C — Plugin update**

1. Publisher submits a higher version.
2. Administrator approves it.
3. Existing installation detects the update.
4. User updates the plugin.
5. Installed manifest records the new version.

**Scenario D — Skill update failure**

1. Publisher submits a higher skill version.
2. Administrator approves it.
3. User initiates update.
4. Simulate a failed atomic swap.
5. Verify that the previous skill is restored.
6. Verify that `installed.json` retains the old version.

**Scenario E — Update All**

1. Two or more updates are available.
2. One update succeeds.
3. Another update fails.
4. Verify that the successful update remains installed.
5. Verify that the failed update remains retryable.
6. Verify the final summary.

**Scenario F — Rejected submission**

1. Publisher submits an artifact.
2. Administrator rejects it with a reason.
3. Publisher sees the rejection feedback.
4. Publisher uploads a corrected ZIP.
5. Publisher resubmits.
6. Original submission ID and review history are preserved.

# 9. Build and Delivery Requirements

Backend:

- TypeScript checks pass.
- Prisma schema and migrations are valid.
- OpenAPI is updated.
- Tests pass.
- Production build passes.

DSH client:

- TypeScript checks pass.
- Existing and new tests pass.
- `tsdown` build passes.
- Rebuild `lib/client.js`.
- Rebuild `lib/index.mjs`.
- Verify the package manifest and DSH bundle metadata.
- Verify that renderer bundles contain no credentials or local filesystem paths.
- Verify that the built plugin loads in the target DSH fork.

Do not leave generated bundles stale after changing source code.

# 10. Delivery Rules

- Work in the existing repositories.
- Preserve working functionality unless the PRD explicitly replaces it.
- Do not rewrite unrelated modules.
- Do not create a second plugin manager or skill runtime.
- Do not add compatibility layers for the legacy marketplace API.
- Do not add npm or GitHub installation.
- Do not introduce new background update timers.
- Do not over-engineer the POC.
- Keep backend and client contracts synchronized.
- Add tests with each vertical slice.
- Verify actual DSH runtime behavior rather than assuming a mocked service proves it.

# 11. Definition of Done

The implementation is complete when:

1. Both artifact types are first-class in the backend.
2. Both artifact types can be published and approved.
3. Both artifact types can be discovered and installed in DSH.
4. Plugin installation uses native `pluginManager`.
5. Skill installation uses native skill filesystem discovery.
6. Marketplace-managed installations can be reconciled and removed safely.
7. Users can publish new versions and view review feedback.
8. Administrators can approve, reject, and withdraw artifacts.
9. Update checking and Update All work with failure isolation.
10. The client follows the V2 prototype structure and localization.
11. Backend and client tests pass.
12. Built DSH bundles load and function in the target runtime.

**Final architecture boundary: the marketplace owns publishing, discovery, distribution, approval, and update coordination. DSH owns native plugin management and skill discovery.**
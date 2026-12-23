Here is the complete, updated `huaqiu-plugin-market-prd-v2.md` incorporating all the review updates into the original specification.

```markdown
# Huaqiu Plugin Market — Product Requirements Document (v2)

**Project:** Huaqiu Plugin Market  
**Repository:** `Huaqiu-Electronics/huaqiu-plugin-market`  
**Client integration:** `Huaqiu-Electronics/dsh-pcb-eda/packages/dsh-plugin-market`  
**Status:** Updated POC Specification (v2)  
**Priority:** Behavior first, delivery first  
**Scope:** Full-stack marketplace for DSH plugins and DSH skills

---

## 1. Product Overview

Huaqiu Plugin Market is a lightweight marketplace integrated into DSH. It allows users to discover, install, update, publish, and manage reusable DSH extensions.

The marketplace supports two artifact types:

- **Plugins:** Standard DSH plugins that extend application capabilities through the existing DSH plugin mechanism.
- **Skills:** Standard DSH skills that extend agent knowledge and workflows through the DSH skill mechanism.

Users can share artifacts they have already installed or created locally. Published artifacts become available in the public marketplace after administrator approval.

The POC must provide a complete end-to-end workflow:

1. A user discovers an artifact.
2. The user views its details and available versions.
3. The user downloads and installs it.
4. DSH recognizes and manages the installed artifact through its native mechanisms.
5. The user can check for and install updates.
6. A user shares an existing local artifact.
7. The artifact owner submits a new version.
8. An administrator reviews and approves or rejects the submission.
9. Approved artifacts become available to other users.

The primary goal is to validate the marketplace experience and the integration between the backend and DSH client.

## 2. Product Principles

### 2.1 Behavior first

Define the expected user-visible behavior before selecting internal implementation details.

The implementation should prioritize complete, testable user journeys over generalized infrastructure or premature abstractions.

### 2.2 Two first-class artifact types

Plugins and skills are both marketplace artifacts.

They share:
- Ownership and publishing.
- Artifact identity and metadata.
- Version management.
- Upload and distribution.
- Submission and approval.
- Public discovery.
- Update checking.

They differ only where their native packaging, validation, installation, and lifecycle behavior requires it.

Do not implement skills as a secondary plugin feature or force skills into a plugin-specific package structure.

### 2.3 Native DSH behavior

The marketplace must reuse DSH's existing plugin installation and management mechanisms.

For skills, use the standard DSH skill format and discovery mechanism.

The marketplace must not introduce a separate plugin execution system, skill runtime, permission framework, or capability-management layer.

### 2.4 Delivery first

Keep the POC small and independently testable.

Avoid:
- npm registry integration.
- GitHub repository installation.
- Dependency resolution.
- Ratings and reviews.
- Social features.
- Complex recommendation algorithms.
- New execution sandboxes.
- A generalized extension framework beyond plugins and skills.

### 2.5 No legacy API compatibility requirement

The existing marketplace API is an internal testing implementation, not a compatibility contract.

The POC defines the target data model, API, and client behavior. The backend and DSH client can both be refactored.

Existing code and API implementations may be reused where useful, but historical route names, response formats, database schemas, and plugin-only assumptions must not constrain the new design.

---

# 3. User Roles

## 3.1 Marketplace User

A normal authenticated user can:

- Browse published plugins and skills.
- Search and filter artifacts.
- View artifact details and versions.
- Download and install artifacts.
- View installed marketplace artifacts.
- Check for updates.
- Update one artifact or all eligible artifacts.
- Share locally installed artifacts.
- Submit new artifacts or new versions.
- View their own publishing submissions and review status.

## 3.2 Artifact Publisher

A publisher is a normal user who owns one or more marketplace artifacts.

A publisher can:

- Create a new artifact.
- Upload a new version of an artifact they own.
- Edit permitted descriptive metadata.
- View submission history.
- View approval or rejection feedback.

Only the artifact owner can publish new versions of that artifact.

The marketplace must not allow a different user to take over an existing artifact simply by uploading a ZIP with the same identity.

## 3.3 Administrator

An administrator can:

- View pending submissions.
- Download submitted ZIP files.
- Inspect and manually verify artifact contents.
- Approve submissions.
- Reject submissions with a reason.
- Release abandoned initial name reservations when necessary.
- View review history.
- Withdraw or unpublish an artifact when necessary.

Administrator privileges are required for review operations. Normal users must not be able to access administrative actions.

---

# 4. Core User Behaviors

This section defines the primary product requirements.

## 4.1 Discover Marketplace Artifacts

The marketplace provides a public catalog of approved artifacts.

Users can:

1. Open the marketplace from the DSH sidebar.
2. Browse plugins and skills.
3. Switch between artifact types.
4. Search by artifact name or description.
5. Filter by category.
6. Open an artifact detail page.
7. See its latest published version and publisher information.

Only approved and published artifacts are visible in the public catalog.

Pending, rejected, and withdrawn submissions must not appear as installable public artifacts.

### Marketplace listing information

Each listing should show:

- Artifact name.
- Artifact type.
- Short description.
- Icon, when available.
- Category.
- Publisher.
- Latest published version.
- License.
- Last updated datetime.

The last updated datetime is generated by the backend when a version is published. It must not depend on a client-provided timestamp.

### Search and filtering

The POC should support:

- Keyword search.
- Artifact type filter: All / Plugins / Skills.
- Category filter.
- Basic pagination or incremental loading.

Sorting should include at least recently updated.

No advanced ranking or recommendation engine is required.

## 4.2 View Artifact Details

Selecting an artifact opens a detail view.

The detail view should include:

- Name and artifact type.
- Short description.
- Optional long description.
- Category.
- License.
- Publisher.
- Latest published version.
- Published datetime.
- Release notes.
- Available versions.
- Installation status on the current DSH instance.

The user can install the latest published version or select a specific available version if version selection is supported by the POC UI.

The detail page must clearly distinguish:
- Not installed.
- Installed.
- Update available.
- Installation failed.

## 4.3 Install a Plugin

When a user installs a plugin:

1. The marketplace downloads the selected published ZIP.
2. The downloaded artifact is checked against its expected integrity metadata.
3. The marketplace hands the plugin to the existing DSH plugin installation mechanism.
4. DSH remains responsible for plugin installation, registration, enablement, and runtime behavior.
5. The marketplace records the installed marketplace version and source.
6. The UI refreshes the installed state.

The marketplace must not implement a second plugin installation engine.

If the native DSH installation mechanism fails:

- Show the installation error.
- Provide a direct download link to the artifact ZIP.
- Explain that the user can install it manually using the normal DSH plugin installation process.
- Do not mark the artifact as successfully installed.

The marketplace must not silently report success when DSH has not confirmed installation.

## 4.4 Install a Skill

Skills must be treated as independently installable marketplace artifacts.

When a user installs a skill:

1. The marketplace downloads the selected skill ZIP.
2. The ZIP is validated and safely extracted.
3. Only the `<skill-name>/` directory is installed into the appropriate user-level DSH skill directory (`huaqiu-market.json` is not copied into the runtime skill directory).
4. DSH discovers the skill through its native skill discovery mechanism.
5. The marketplace records the installed version and marketplace ownership.
6. The UI refreshes the installed state.

The installation must not modify an unrelated project-level skill or overwrite a user-created skill.

If a skill with the same identity already exists:

- Detect the collision before installation.
- If it is already managed by the marketplace, allow an update.
- If it is a local or project-level skill not managed by the marketplace, do not silently overwrite it.
- Show a clear conflict message and require the user to resolve the conflict.

The marketplace must not introduce a custom skill execution or invocation mechanism.

## 4.5 Manage Installed Artifacts

The marketplace provides an Installed view.

Users can distinguish:

- Marketplace-managed plugins.
- Marketplace-managed skills.
- Other locally installed plugins or skills, if they are shown by the existing DSH management UI.

The marketplace is responsible for tracking the marketplace artifacts it installs.

The native DSH mechanisms remain responsible for actual plugin and skill availability.

The marketplace must not claim ownership of an artifact merely because it finds a matching local name.

For the POC, marketplace-managed artifacts must support:

- Viewing installed version.
- Viewing available marketplace version.
- Updating.
- Removing the marketplace-managed installation where supported by the native mechanism.

### Removal and drift reconciliation

For marketplace-managed artifacts, removal behaves by type:

- **Plugins:** Invoke the native DSH plugin uninstall mechanism, then remove the entry from `installed.json` only after DSH confirms removal. If the native mechanism does not support programmatic uninstall, direct the user to the native DSH plugin manager.
- **Skills:** Delete only the marketplace-managed skill directory under the user-level DSH skill location, verify removal, and then delete the entry from `installed.json`. Never delete project-level skills or directories not recorded as marketplace-managed.

**Reconciliation:** Whenever the `Installed` view loads or an update check runs, the client compares `installed.json` against the native DSH plugin list and user-level skill directories. If an entry exists in `installed.json` but is no longer present locally (e.g., manually removed outside the marketplace), mark it as stale and prune it from `installed.json` so it appears as **Not installed** and is excluded from update badges.

## 4.6 Check for Updates

The marketplace provides lightweight update checking.

The client maintains a local manifest of marketplace-managed installed artifacts.

Example:

```json
{
  "schemaVersion": 1,
  "artifacts": [
    {
      "type": "plugin",
      "name": "@example/my-plugin",
      "version": "1.0.0"
    },
    {
      "type": "skill",
      "name": "pcb-review",
      "version": "1.2.0"
    }
  ]
}

```

The manifest is a local record of marketplace installation state, not a replacement for DSH's own plugin or skill state.

Update checking must:

1. Reconcile and read the local manifest.
2. Send installed artifact identities and versions to the backend.
3. Compare them with the latest published versions.
4. Return artifacts with newer eligible versions.
5. Update the marketplace UI.

No file hashing, ZIP inspection, or full artifact download is required during an update check.

The backend should return only updates that are currently published and available to the user.

### Update indicators

* The marketplace sidebar button displays the number of available updates.
* The marketplace page displays the available updates.
* Each eligible artifact provides an Update action.
* The marketplace page provides an Update All action.

The update badge represents the number of available updates, not failed installations or pending submissions.

### Update behavior

For each update:

1. Download the new published version.
2. Verify its integrity.
3. Install it using the appropriate plugin or skill installation mechanism.
4. Update the local manifest only after successful installation.
5. Preserve the previous working installation if the update fails, where the native installation mechanism supports rollback.

For **skills**, the marketplace controls extraction directly and must perform updates atomically:

1. Extract and validate the new version into a temporary staging directory on the same filesystem.
2. Move the existing skill directory to a temporary backup path.
3. Rename the staged directory into the target skill path.
4. Delete the backup only after step 3 succeeds; if step 3 fails, restore the backup path.
5. Update `installed.json` only after the swap completes.

Update All processes artifacts independently.

One failed update must not prevent other artifacts from being updated.

The UI must report the final result for each artifact.

Do not introduce background auto-updates in the POC. Updates are user-initiated.

## 4.7 Share a Locally Installed Artifact

Users can share artifacts that are already installed locally.

The Share flow must support both:

* Installed DSH plugins.
* Installed DSH skills.

The user should not need to manually locate or prepare ZIP files.

### Plugin sharing

The client:

1. Reads the selected installed plugin.
2. Uses the existing DSH plugin packaging behavior where available.
3. Creates a ZIP containing the complete distributable plugin.
4. Extracts the plugin identity and version from its standard manifest.
5. Generates and injects `huaqiu-market.json` into the ZIP root (without modifying the local installation).
6. Opens the marketplace publishing form.

Reuse the existing packaging and OSS upload implementation where practical.

### Skill sharing

The client:

1. Reads the selected installed skill.
2. Packages the complete skill directory.
3. Preserves its directory structure and supporting resources.
4. Extracts the skill identity from its standard `SKILL.md` metadata.
5. Generates and injects `huaqiu-market.json` into the ZIP root alongside `<skill-name>/` (without modifying the local installation).
6. Opens the marketplace publishing form.

A skill ZIP must not contain only `SKILL.md` when the skill relies on scripts, references, assets, or other files.

### Sharing constraints

* Do not package unrelated files.
* Do not include runtime caches or generated temporary files unless they are part of the distributable artifact.
* Validate the package before upload.
* Clearly show the artifact identity and version being submitted.
* The user must confirm the publishing action.

## 4.8 Publish a New Artifact

The publishing form collects:

| Field | Required | Description |
| --- | --- | --- |
| Artifact type | Yes | Plugin or Skill |
| Name | Yes | Standard artifact identity |
| Version | Yes | Semantic version (`MAJOR.MINOR.PATCH`) |
| Short description | Yes | Brief marketplace summary |
| Long description | No | Markdown description |
| Category | Yes | Marketplace category |
| License | Yes | Selected from supported licenses |
| Icon | No | Optional artifact icon (PNG, WebP, or SVG, max 256 KB) |
| Release notes | No | Description of this version |
| Package ZIP | Yes | Complete distributable artifact |

The client should prefill fields from the local artifact wherever possible.

Users may edit descriptive metadata before submission.

The backend must not trust client-provided artifact identity, version, or package metadata without validating the uploaded archive.

### Publishing workflow

1. User selects a locally installed artifact.
2. Client prepares the ZIP and injects `huaqiu-market.json`.
3. Client validates the ZIP and extracts metadata.
4. User completes the publishing form.
5. Client uploads the ZIP to object storage through the backend and receives a server-generated `uploadId`.
6. Client creates an artifact or version submission referencing the `uploadId`.
7. Backend records the submission as pending review.
8. Client displays the submission status.

The UI must distinguish between:

* Uploading.
* Submitted for review.
* Approved.
* Rejected.

If upload or submission fails, show a useful error and allow the user to retry.

Avoid duplicate submissions caused by accidental repeated clicks.

## 4.9 Publish a New Version

Only the artifact owner can upload new versions.

The new version must:

* Follow strict Semantic Versioning (`MAJOR.MINOR.PATCH`).
* Be greater than the highest previously published version.
* Not replace an existing published version.
* Pass the relevant artifact validation rules.

For example, if the latest published version is `1.2.0`, the next submitted version must be greater than `1.2.0`.

A new version does not immediately replace the public version.

The current published version remains available while the new submission is pending review.

After approval, the new version becomes the latest published version.

A rejected version can be corrected and resubmitted. The rejection reason must be visible to the owner.

The same version must never be used to replace an already published immutable release.

## 4.10 View Publishing History

Users can access their own submissions.

Each submission displays:

* Artifact name and type.
* Submitted version.
* Submission datetime.
* Current status.
* Review feedback, if rejected.
* Relevant actions.

Possible states:

* Draft, if drafts are supported.
* Uploading.
* Pending review.
* Approved.
* Rejected.

The POC does not need a complex editorial workflow.

## 4.11 Administrator Review

Administrators have a review interface for pending submissions.

The review page should display:

* Artifact name and type.
* Publisher.
* Version.
* Description and category.
* License.
* Submission datetime.
* ZIP download link.
* Relevant validation results.

The administrator must be able to download the ZIP and manually inspect it.

### Review actions

**Approve**

* Marks the submission as approved.
* Publishes the version.
* Makes the artifact visible in the public marketplace.
* Updates the artifact's latest published version and update datetime.

**Reject**

* Marks the submission as rejected.
* Requires a rejection reason.
* Keeps it out of the public marketplace.
* Makes the reason visible to the publisher.

Review actions must be restricted to administrators and recorded in review history.

### Review philosophy

Manual inspection is sufficient for the POC.

Automated archive validation and integrity checks are required, but the marketplace does not need a new sandbox or execution-security framework.

Approval must not be described as a guarantee that an artifact is safe to execute.

## 4.12 Withdraw an Artifact

Administrators should be able to withdraw an artifact from public distribution.

A withdrawn artifact:

* Is no longer available for new installations.
* Is not offered as an update.
* Rejects download requests for historical versions.
* Remains visible in the owner's publishing history.
* Does not automatically delete existing user installations.

The POC does not need automated remote removal of already installed artifacts.

---

# 5. Artifact Formats and Identity

## 5.1 Plugin Format

Plugins must follow the standard DSH plugin package format.

The plugin's standard manifest is the source of truth for plugin identity and version.

The marketplace validator should verify the presence and basic validity of the expected manifest and entry-point metadata.

Do not invent a new plugin manifest format solely for the marketplace.

## 5.2 Skill Format

Skills must follow the standard DSH skill format.

A skill package should contain a skill directory with a `SKILL.md` file and any supporting resources required by the skill.

Example:

```text
pcb-review/
├── SKILL.md
├── scripts/
│   └── review.py
├── references/
│   └── checklist.md
└── assets/
    └── example.png

```

The `SKILL.md` frontmatter provides the standard skill identity and descriptive metadata.

The marketplace must preserve the complete directory structure during packaging, upload, download, and installation.

## 5.3 Marketplace Package Metadata

The marketplace needs a reliable way to identify the artifact type and marketplace version.

Use a small marketplace-specific metadata file inside the ZIP:

`huaqiu-market.json`

Example:

```json
{
  "schemaVersion": 1,
  "type": "skill",
  "name": "pcb-review",
  "version": "1.0.0"
}

```

For plugins, the marketplace metadata must agree with the plugin's standard manifest.

For skills, the marketplace metadata must agree with the skill identity in `SKILL.md`.

The marketplace metadata file does not replace the standard DSH plugin or skill manifest.

It exists to make artifact type, identity, and marketplace version explicit and consistently verifiable.

The backend should validate the metadata against the archive contents.

### Generation and ZIP layout

Users sharing a locally installed artifact are not required to author `huaqiu-market.json` manually. During the **Share** flow (Section 4.7), the client packaging step generates `huaqiu-market.json` from the validated local manifest (`plugin` manifest or `SKILL.md` frontmatter) and injects it into the upload ZIP without modifying the user's local installation.

Expected ZIP layout:

* **Plugin ZIP:** `huaqiu-market.json` sits at the archive root alongside the plugin's standard manifest and distributable files.
* **Skill ZIP:** `huaqiu-market.json` sits at the archive root alongside the single top-level `<skill-name>/` directory:

```text
pcb-review-1.0.0.zip
├── huaqiu-market.json
└── pcb-review/
    ├── SKILL.md
    ├── scripts/
    └── references/

```

On skill installation, only `<skill-name>/` is extracted into the user-level DSH skill directory. `huaqiu-market.json` is not copied into the runtime skill directory; marketplace ownership and version state are recorded in `<DSH_HOME>/plugin-market/installed.json`.

## 5.4 Artifact Identity

Each marketplace artifact has:

* An immutable internal artifact ID.
* An artifact type: `plugin` or `skill`.
* A type-specific artifact name.
* An owner.
* One or more immutable versions.

The business identity is:

`(artifact type, artifact name)`

A plugin and skill may use the same name because they are different artifact types.

An artifact name must be unique within its type.

The backend must enforce ownership and identity uniqueness.

### Name reservation rules

* A `(type, name)` identity is reserved as soon as an initial submission enters `pending` review.
* While an initial submission is `pending`, other users cannot submit a new artifact with the same `(type, name)` and receive an `ARTIFACT_NAME_RESERVED` error.
* If an initial submission (with no previously approved versions) is **rejected**, the submitting user may resubmit a corrected version. If the user abandons the submission (or an administrator explicitly releases it), the reservation expires after a configurable window (e.g., 7 days) so the name is not permanently squatted.
* Once an artifact has at least one approved version, its `(type, name)` identity is permanently bound to the owner, even if the artifact is later withdrawn.

---

# 6. Category and Metadata Requirements

## 6.1 Categories

The marketplace should support categories from the broader DSH ecosystem while providing relevant PCB EDA categories.

Initial category suggestions:

**General**

* Tools
* Development
* AI & Agents
* Browser & Search
* Memory & Context
* Automation
* Integration
* UI & Themes

**Hardware Engineering**

* PCB Design
* Schematic
* PCB Layout
* Component Management
* BOM
* Design Review
* DFM
* Manufacturing
* Other

Categories should be maintained centrally by the backend so that the client does not need a release to add or rename categories.

The same category list may be used for both plugins and skills.

The POC does not need a complicated category hierarchy.

## 6.2 License

The publishing form provides a predefined license selector.

At minimum, support commonly used open-source licenses such as:

* MIT
* Apache-2.0
* GPL-3.0
* BSD-2-Clause
* BSD-3-Clause
* LGPL-3.0
* MPL-2.0
* Proprietary
* Other

For `Other`, allow the publisher to provide a license name.

The selected license is descriptive metadata. The marketplace must not imply that it has independently verified the publisher's legal rights to distribute the artifact.

## 6.3 Descriptions

* Short description: required, plain text.
* Long description: optional, Markdown.
* Release notes: optional, associated with a specific version.

The UI should render Markdown safely and must not execute embedded HTML or scripts.

## 6.4 Automatically Managed Metadata

The backend owns:

* Artifact ID.
* Publisher identity.
* Submission status.
* Review history.
* Published version.
* Published datetime.
* Upload and download references.
* Integrity metadata.

The client must not be able to set or override server-managed publishing timestamps.

---

# 7. Functional UI Requirements

## 7.1 Sidebar Entry

Add a marketplace entry to the DSH sidebar.

It should:

* Open the marketplace.
* Display the number of available updates.
* Refresh the badge after installation or update operations.
* Avoid displaying a badge when there are no updates.

## 7.2 Marketplace Views

The POC should provide these primary views:

1. **Discover** — browse and search public artifacts.
2. **Installed** — view marketplace-managed local installations.
3. **Share** — publish an installed artifact.
4. **My Submissions** — view publishing status and review feedback.
5. **Admin Review** — visible only to administrators.

Artifact detail can be a dedicated page, dialog, or panel depending on the existing DSH UI conventions.

The UI should remain consistent with the existing DSH application.

## 7.3 Update All

The Discover or Installed view should provide an Update All action whenever updates are available.

During the operation:

* Show per-artifact progress.
* Disable duplicate update actions for the same artifact.
* Allow successful updates to remain successful when another artifact fails.
* Display a final success/failure summary.

## 7.4 Error Handling

All major actions must provide understandable feedback.

Examples:

* Authentication required.
* Upload failed.
* Invalid artifact package.
* Artifact already exists.
* Artifact name reserved (`ARTIFACT_NAME_RESERVED`).
* Version is not greater than the latest published version.
* Submission failed.
* Permission denied.
* Download failed.
* Integrity verification failed.
* Plugin installation failed.
* Skill installation conflict.
* Update failed.

Do not expose raw stack traces as the primary user-facing error message.

Technical details may be available in logs for debugging.

---

# 8. Backend Requirements

The backend is a standalone part of the POC and defines the target marketplace API.

It should support:

* User authentication and identity.
* Artifact catalog.
* Artifact ownership.
* Version management.
* ZIP uploads.
* Object storage distribution.
* Submission management.
* Administrator review.
* Categories and license metadata.
* Update checking.
* Download access.
* Artifact withdrawal.

The backend may reuse the existing authentication, OSS upload, and approval implementations where practical.

However, its database schema, API routes, DTOs, and response formats can be redesigned.

No backward compatibility with the existing internal testing API is required.

## 8.1 Suggested Domain Model

### Artifact

```text
Artifact
- id
- type                 plugin | skill
- name
- ownerId
- shortDescription
- longDescription
- categoryId
- license
- iconUrl
- status               active | withdrawn
- latestPublishedVersion
- createdAt
- updatedAt

```

### ArtifactVersion

```text
ArtifactVersion
- id
- artifactId
- version
- releaseNotes
- packageUrl
- packageSize
- sha512
- status               pending | approved | rejected
- submittedAt
- publishedAt
- createdAt

```

### Submission / Review

```text
Submission
- id
- artifactVersionId
- submitterId
- status
- reviewReason
- reviewedBy
- reviewedAt
- createdAt

```

The implementation may combine or separate submission and review records as appropriate. The required behavior and auditability matter more than the exact table structure.

### Category

```text
Category
- id
- name
- description
- sortOrder
- enabled

```

### User

The backend should use the existing or selected authentication provider's user identity and role information.

Do not create a second independent identity system if the POC already has a suitable one.

## 8.2 Suggested API Contract

The following routes are a proposed clean API surface, not a compatibility requirement. The backend team may adjust route naming while preserving the required behavior.

### Public catalog

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/artifacts` | Search and list published artifacts |
| GET | `/api/artifacts/:id` | Artifact details |
| GET | `/api/artifacts/:id/versions` | Published versions |
| GET | `/api/artifacts/:id/versions/:version` | Specific version details |
| GET | `/api/categories` | Available categories |

`GET /api/artifacts` supported query parameters: `type` (`all` | `plugin` | `skill`), `category` (category ID or slug), `q` (keyword search), `sort` (`updated_desc` default), `page` (1-indexed integer), and `limit` (default 20, max 100).

### Publishing

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/api/uploads` | Upload artifact ZIP (returns server-generated `uploadId`) |
| POST | `/api/artifacts` | Create a new artifact submission |
| PATCH | `/api/artifacts/:id` | Update permitted descriptive metadata without creating a new version |
| POST | `/api/artifacts/:id/versions` | Submit a new version |
| GET | `/api/me/artifacts` | List owned artifacts |
| GET | `/api/me/submissions` | List user's submissions |
| GET | `/api/me/submissions/:id` | Submission details |

`PATCH /api/artifacts/:id` accepts only `shortDescription`, `longDescription`, `categoryId`, `license`, and `iconUrl`. Metadata edits apply only to owned artifacts, do not change `latestPublishedVersion` or version history, and do not require re-approval in the POC.

### Administrator

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/admin/submissions` | List submissions awaiting review |
| GET | `/api/admin/submissions/:id` | Submission details |
| POST | `/api/admin/submissions/:id/approve` | Approve a submission |
| POST | `/api/admin/submissions/:id/reject` | Reject a submission |
| POST | `/api/admin/artifacts/:id/withdraw` | Withdraw an artifact |

### Update checking

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/api/artifacts/check-updates` | Compare installed versions with published versions |

The update endpoint accepts a list of installed artifact identities and versions and returns available updates.

Example request:

```json
{
  "artifacts": [
    {
      "type": "plugin",
      "name": "@example/my-plugin",
      "version": "1.0.0"
    },
    {
      "type": "skill",
      "name": "pcb-review",
      "version": "1.2.0"
    }
  ]
}

```

Example response:

```json
{
  "updates": [
    {
      "type": "plugin",
      "name": "@example/my-plugin",
      "installedVersion": "1.0.0",
      "latestVersion": "1.1.0",
      "downloadUrl": "[https://example.com/artifacts/my-plugin-1.1.0.zip](https://example.com/artifacts/my-plugin-1.1.0.zip)",
      "sha512": "..."
    }
  ]
}

```

The actual response schema should also support the metadata needed by the client to display update information and verify downloads.

## 8.3 API Design Rules

* Use consistent JSON response structures.
* Return actionable error codes and messages.
* Enforce authentication on publishing and user-specific endpoints.
* Enforce administrator authorization on review and withdrawal endpoints.
* Enforce artifact ownership on new-version submissions and metadata edits.
* Enforce immutable published versions.
* Do not expose pending or rejected artifacts through public catalog endpoints.
* Use server-generated timestamps.
* Use object storage for ZIP distribution rather than storing large archives directly in the application database.
* **Upload-to-submission binding:** `POST /api/uploads` returns a server-generated `uploadId` bound to the authenticated user. `POST /api/artifacts` and `POST /api/artifacts/:id/versions` accept only `uploadId` (never a client-supplied `packageUrl` or `sha512`). The backend verifies that the `uploadId` belongs to the caller before creating the submission.
* **Withdrawn artifact enforcement:** `GET /api/artifacts/:id/versions/:version` and download URL endpoints must reject requests for `withdrawn` artifacts. Object storage download URLs should be short-lived signed URLs rather than permanent public links.
* **SemVer rule:** For the POC, versions must follow strict `MAJOR.MINOR.PATCH` format (no pre-release tags or build metadata).
* **Icon handling:** Optional icons are limited to PNG, WebP, or SVG under 256 KB. If SVG is permitted, the client must render it via `<img src="...">` (never inline DOM injection).

---

# 9. Package Validation and Distribution

## 9.1 Upload Validation

The backend and/or client must validate uploaded archives.

At minimum:

* ZIP archive must be readable.
* Expected marketplace metadata (`huaqiu-market.json`) must exist at the archive root.
* Artifact type must be supported.
* Artifact identity and version must be valid.
* Standard DSH manifest must be present.
* Marketplace metadata must match the standard manifest.
* ZIP must not contain path traversal entries.
* ZIP must not contain unsafe symbolic links.
* Duplicate or conflicting archive paths must be rejected.
* Unreasonable archive size and expansion ratios must be rejected.

Validation must be type-specific where necessary.

Do not build a generalized plugin execution or security analysis engine.

## 9.2 Integrity

When an artifact is uploaded:

* Generate or calculate SHA-512.
* Store the checksum and package size in backend metadata.
* Return integrity information with download metadata.

When downloading:

* Verify the downloaded archive against the expected checksum.
* Do not install an artifact when integrity verification fails.

Update checking itself must not download or hash packages.

## 9.3 Version Immutability

Once published, a version is immutable.

A publisher cannot upload a different ZIP under the same published version.

A new release must use a higher SemVer version.

The backend should retain previous published versions so that the client can retrieve version details and, where supported, install a selected version (unless the artifact is withdrawn).

---

# 10. DSH Client Architecture

The DSH integration should be small and use existing application services.

Suggested responsibilities:

### Marketplace UI

Owns:

* Discover view.
* Artifact details.
* Installed view.
* Publishing form.
* Submission history.
* Administrator review UI.

### Marketplace API Client

Owns:

* Authentication integration.
* Catalog requests.
* Upload and submission requests.
* Version requests.
* Update checks.
* Error normalization.

### Plugin Adapter

Owns:

* Reading locally installed plugin metadata.
* Preparing plugin ZIP packages and injecting `huaqiu-market.json`.
* Calling the native DSH plugin installation/uninstall mechanism.
* Reporting installation results.

### Skill Adapter

Owns:

* Reading locally installed skill metadata.
* Preparing complete skill ZIP packages and injecting `huaqiu-market.json`.
* Atomically installing/updating skills into the appropriate user-level DSH skill location.
* Detecting local and project-level name conflicts.
* Removing marketplace-managed skills safely.
* Refreshing or relying on native DSH skill discovery.

### Marketplace Local State

Owns:

* Installed marketplace artifact manifest and drift reconciliation.
* Marketplace download cache, if needed.
* Submission retry state, if needed.
* Local update state.

The marketplace must not duplicate the native DSH plugin manager's installed/enabled state.

## 10.1 Local Storage

Use the existing DSH home directory.

A proposed structure:

```text
<DSH_HOME>/
└── plugin-market/
    ├── installed.json
    ├── downloads/
    └── pending-submissions.json

```

The exact location may follow existing DSH conventions.

`installed.json` tracks marketplace-managed artifact identities and versions.

`downloads/` is optional and may be used as a temporary or cached download location.

`pending-submissions.json` is optional. It may support retrying interrupted submissions without creating duplicate uploads or submissions.

Do not store the only copy of an installed plugin or skill inside the marketplace cache. The actual installation must be managed through the native DSH mechanisms or the appropriate skill directory.

---

# 11. Security and Permissions

The POC should implement practical security controls without building a new security platform.

Required:

* Authentication for publishing.
* Server-side ownership validation.
* Server-side `uploadId` ownership binding.
* Administrator role validation.
* ZIP path traversal protection.
* ZIP expansion limits.
* Integrity verification.
* Immutable published releases.
* Short-lived signed download URLs.
* Safe Markdown rendering.
* Safe icon rendering (`<img src="...">` only for SVG).
* Restricted access to unpublished and withdrawn artifacts.
* Safe handling of local artifact files during packaging and extraction.

The marketplace does not execute uploaded code during review.

The administrator's manual review is a publishing approval step, not a sandbox or runtime security guarantee.

The existing DSH runtime remains responsible for plugin and skill execution behavior.

---

# 12. Non-Functional Requirements

## 12.1 Simplicity

The POC should be straightforward to deploy and operate.

Prefer existing project infrastructure and dependencies.

Do not introduce microservices or unnecessary abstractions.

## 12.2 Reliability

* Failed uploads must not create published artifacts.
* Failed submissions must be retryable.
* Failed downloads must not corrupt installed artifacts.
* Skill updates must swap atomically and preserve backups on failure.
* Failed updates must not be recorded as successful.
* Update All must isolate failures per artifact.
* Published versions must remain immutable.

## 12.3 Performance

* Catalog browsing should use pagination.
* Update checks should send only artifact identities and versions.
* ZIPs should be distributed through object storage.
* No full package downloads or hashing during update checks.

## 12.4 Observability

Log important operations:

* Upload started/completed/failed.
* Submission created.
* Review approved/rejected.
* Artifact downloaded.
* Installation succeeded/failed.
* Update succeeded/failed.

Logs should contain useful artifact identifiers and operation context without unnecessarily exposing authentication tokens.

---

# 13. Out of Scope

The following are explicitly excluded from this POC:

* npm registry integration.
* GitHub repository installation.
* Git-based artifact synchronization.
* Dependency installation and dependency resolution.
* Plugin execution sandbox.
* Custom skill runtime.
* Ratings and reviews.
* Comments and discussions.
* Social sharing.
* Recommendation algorithms.
* Automated security scanning platform.
* Automated publisher verification.
* Complex analytics.
* Payment and monetization.
* Subscription management.
* Background automatic updates.
* Cross-device installation synchronization.
* Remote deletion of previously installed artifacts.
* Multi-stage enterprise approval workflows.
* Pre-release SemVer channels (alpha/beta/rc).

These features can be considered after the end-to-end marketplace behavior is validated.

---

# 14. Acceptance Criteria

The POC is complete when the following scenarios work end to end.

## A. Public discovery

* [ ] An authenticated user can open the marketplace.
* [ ] The user can browse published plugins.
* [ ] The user can browse published skills.
* [ ] The user can search by keyword.
* [ ] The user can filter by artifact type and category.
* [ ] Pending and rejected artifacts are not publicly visible.
* [ ] Artifact details display the required metadata and published versions.

## B. Plugin installation

* [ ] A user can download a published plugin.
* [ ] The package is integrity-checked.
* [ ] The plugin is installed through the native DSH plugin mechanism.
* [ ] The marketplace records the installed version.
* [ ] Installation errors are displayed.
* [ ] A manual download option is available when native installation fails.

## C. Skill installation

* [ ] A user can download a published skill.
* [ ] The ZIP preserves the complete skill directory.
* [ ] Only `<skill-name>/` is extracted into the user-level DSH skill location (`huaqiu-market.json` is excluded).
* [ ] DSH can discover the installed skill.
* [ ] A local or project-level skill collision does not cause silent overwrite.
* [ ] The marketplace records the installed version.
* [ ] Removing a marketplace-managed skill deletes only that directory and updates `installed.json`.

## D. Publishing

* [ ] A user can share a locally installed plugin.
* [ ] A user can share a locally installed skill.
* [ ] Client packaging automatically generates and injects `huaqiu-market.json` at the ZIP root.
* [ ] Plugin packaging includes its required manifest and distributable files.
* [ ] Skill packaging includes `<skill-name>/SKILL.md` and supporting resources.
* [ ] Publishing metadata can be entered or edited.
* [ ] The ZIP is uploaded and bound to the caller via `uploadId`.
* [ ] A submission is created with pending-review status.
* [ ] Only the owner can submit a new version or edit metadata.
* [ ] Initial pending submissions reserve `(type, name)` against other users.

## E. Version management

* [ ] The backend rejects invalid or non-`MAJOR.MINOR.PATCH` SemVer versions.
* [ ] The backend rejects a version that is not greater than the highest published version.
* [ ] A published version cannot be replaced.
* [ ] The current published version remains available while a new version is pending review.
* [ ] Rejected submissions show their rejection reason.
* [ ] A corrected submission can be resubmitted.

## F. Administrator review

* [ ] An administrator can view pending submissions.
* [ ] An administrator can download the submitted ZIP.
* [ ] An administrator can approve a submission.
* [ ] An administrator can reject a submission with a reason.
* [ ] Approved versions appear in the public catalog.
* [ ] Rejected versions remain unpublished.
* [ ] Non-administrators cannot access review actions.

## G. Update management

* [ ] The client reconciles and reads its local marketplace installation manifest.
* [ ] Stale entries removed outside the marketplace are pruned from `installed.json`.
* [ ] The client can check installed versions against the backend.
* [ ] The sidebar displays the available update count.
* [ ] A user can update one artifact.
* [ ] Skill updates swap atomically and restore the previous version on failure.
* [ ] A user can update all eligible artifacts.
* [ ] One failed update does not stop other updates.
* [ ] The manifest is updated only after successful installation.
* [ ] Integrity verification occurs before installation.
* [ ] Update checking does not download or hash artifact ZIPs.

## H. Artifact lifecycle

* [ ] A publisher can view their own artifacts and submissions.
* [ ] A publisher cannot modify another user's artifact.
* [ ] An administrator can withdraw an artifact.
* [ ] A withdrawn artifact cannot be newly installed, downloaded via historical version routes, or offered as an update.
* [ ] Existing installations are not silently deleted by withdrawal.

---

# 15. Recommended Implementation Order

Implementation should follow the user journeys rather than building all backend infrastructure first.

## Phase 1 — End-to-End Marketplace Foundation

Goal: make one artifact discoverable, downloadable, and installable.

* Define the unified artifact model.
* Implement authentication and public catalog APIs (with pagination/filter params).
* Implement ZIP upload (`uploadId`) and signed object storage distribution.
* Implement artifact detail and version APIs.
* Integrate plugin installation.
* Integrate skill installation (excluding `huaqiu-market.json` from extraction).
* Build basic Discover and Installed views with `installed.json` reconciliation.

**Exit condition:** An administrator-approved plugin and skill can both be discovered and installed from DSH.

## Phase 2 — Publishing and Review

Goal: let users contribute artifacts.

* Implement local plugin packaging with `huaqiu-market.json` injection.
* Implement local skill packaging with `huaqiu-market.json` injection.
* Implement publishing form and metadata edit endpoint (`PATCH /api/artifacts/:id`).
* Implement `uploadId`-bound upload and submission workflow.
* Implement owner, name-reservation, and strict SemVer validation.
* Implement administrator review.
* Implement submission history.

**Exit condition:** A user can publish a new plugin or skill, and an administrator can approve it so it appears in the public catalog.

## Phase 3 — Version Updates

Goal: complete the artifact lifecycle.

* Implement local installed manifest reconciliation.
* Implement update-check API.
* Add sidebar update badge.
* Add individual update (with atomic swap for skills).
* Add Update All.
* Add per-artifact result reporting.
* Handle failed updates and local installation conflicts.

**Exit condition:** A publisher can submit a newer version, get it approved, and an existing user can update the installed artifact from DSH.

## Phase 4 — Stabilization

Goal: make the POC reliable enough for integration testing.

* Verify ZIP validation.
* Verify ownership, `uploadId` binding, and permissions.
* Verify version immutability.
* Verify withdrawal behavior (including historical version downloads).
* Test interrupted uploads and downloads.
* Test plugin and skill installation conflicts and atomic skill rollback.
* Test update failures and retry behavior.
* Verify the complete E2E scenarios.

**Exit condition:** All acceptance criteria pass in a repeatable test environment.

---

# 16. Reference Implementations

The following repositories are references for implementation and behavior, not compatibility constraints.

### Marketplace POC

`https://github.com/Huaqiu-Electronics/huaqiu-plugin-market`

The primary repository for the self-contained full-stack marketplace.

### DSH client integration

`https://github.com/Huaqiu-Electronics/dsh-pcb-eda/tree/main/packages/dsh-plugin-market`

Reference for existing DSH integration, marketplace UI, packaging, upload, and plugin installation behavior.

### Existing upload utility

`https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/dsh-plugin-utils/src/huaqiu-upload.ts`

Reuse the existing OSS upload implementation where practical.

### DSH plugin and runtime implementation

`https://github.com/Huaqiu-Electronics/deepseek-harness`

Reference for native plugin management and DSH extension behavior.

### DSH community plugin categories

`https://github.com/awesome-dsh-plugin/awesome-dsh-plugin`

Reference for the initial category taxonomy and ecosystem conventions.

### DSH market reference

`https://github.com/dsh-market/dsh-market`

Reference for marketplace UX and artifact discovery behavior.

### DSH skills explorer

`https://github.com/zhu1090093659/dsh-web/tree/main/packages/dsh-skill-explorer`

Reference for standard DSH skill discovery and management UX.

---

# 17. Final Product Definition

The POC is successful when it demonstrates one unified marketplace experience for two standard DSH artifact types.

A user should be able to:

1. Discover a plugin or skill.
2. Install it into DSH.
3. Use it through the existing DSH mechanisms.
4. Share an installed artifact.
5. Submit a newer version.
6. Have an administrator approve it.
7. Update the installed artifact through the marketplace.

The backend and client are free to evolve together to achieve this behavior.

**The marketplace owns publishing, discovery, distribution, approval, and update coordination. DSH owns native plugin management and skill discovery.**

Keep that boundary clear, deliver the complete workflow, and avoid building infrastructure that the POC does not need.
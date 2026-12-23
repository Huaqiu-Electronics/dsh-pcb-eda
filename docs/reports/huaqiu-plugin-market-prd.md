# Huaqiu Plugin Market — Product Requirements Document (v2, Completed)

**Project:** Huaqiu Plugin Market
**Backend repository:** `Huaqiu-Electronics/huaqiu-plugin-market` (`/Users/admin/code/huaqiu-plugin-market`)
**Client integration:** `Huaqiu-Electronics/dsh-pcb-eda/packages/dsh-plugin-market` (`/Users/admin/code/dsh-pcb-eda/packages/dsh-plugin-market`)
**Reference prototype:** `huaqiu-plugin-market-prototype/app.tsx` (`/Users/admin/code/huaqiu-plugin-market-prototype`, branch `main`, commit `8f31016` "Update V2")
**Runtime reference:** DSH Harness (`/Users/admin/code/deepseek-harness`) and the ecosystem references under `/Users/admin/code/dsh-plugin`
**Status:** Completed POC Specification (v2) — implementation-ready
**Priority:** Behavior first, delivery first
**Scope:** Full-stack marketplace for DSH **plugins** and DSH **skills**; DSH client covers end-user workflows, the marketplace admin portal covers review and withdrawal

---

## 0. Document Control

### 0.1 Source-of-truth hierarchy

This document is the specification. Where a reference repository differs from it, the PRD governs and §17 records the delta that repository must implement.

| Concern | Authoritative source | Role in this PRD |
| --- | --- | --- |
| End-user UI layout, screens, states, copy | `huaqiu-plugin-market-prototype/app.tsx` (V2, "End-User Scope Only") | §4, §7 follow its behavior and copy; fixture data is illustrative, not an API contract |
| Server architecture, verification pipeline, identity, error model | `huaqiu-plugin-market/docs/architecture.md`, `docs/api/openapi.yaml`, `src/` | §8, §9, §11 build on these rules; §17.2 lists required v2 changes |
| DSH client boundary, native slots, host routes, packaging | `packages/dsh-plugin-market/src/`, its README, and DSH Harness `packages/boot/plugin-manager`, `packages/skill/skill-filesystem` | §10 defines the target client; §17.3 lists required v2 changes |
| DSH plugin/skill formats and lifecycle | DSH Harness source (`plugin-manager`, `skill-filesystem`, `home-paths`) | §5, §10 are written against the real DSH mechanisms |
| Ecosystem conventions and reference UX | `/Users/admin/code/dsh-plugin/*` (`awesome-dsh-plugin`, `dsh-market`, `dsh-plugin-manager`, `dsh-web/dsh-skill-explorer`, `dsh-plugin-hub`) | §6, §7, §16 record what was reused and what was deliberately not introduced |
| Wire API | §8 of this document | Supersedes both the legacy `/api/plugin` test-env API (`docs/reports/huaqiu-plugin-market-api.md`) and the v1 `/api/v1/plugins` routes of the reference backend; no compatibility obligation (§2.5) |

### 0.2 Reference revisions reviewed

| Resource | Revision / version reviewed | Notes |
| --- | --- | --- |
| `huaqiu-plugin-market-prototype` | commit `8f31016`, 2026-12-23 ("Update V2") | Single-file React + Tailwind prototype, 1,237 lines; end-user tabs only |
| `huaqiu-plugin-market` | commit `1a75995`; README states 152 unit/integration tests | Next.js modular monolith, Prisma/PostgreSQL with file-backed and in-memory adapters |
| `packages/dsh-plugin-market` | package version `0.8.26`; 149 tests; `lib/client.js` / `lib/index.mjs` built | DSH client plugin; `dsh.bundle.patch`, `dsh.client.inject` |
| DSH Harness | 0.2.x line (client package declares `engines.dsh: ^0.2.2-rc.1`) | `pluginManager` service, skill filesystem provider, native client slots |
| Legacy test-env user API | `docs/reports/huaqiu-plugin-market-api.md`, updated 2026-12-17 | `/api/plugin` API with `X-Token` and `{code, result}` envelopes; informational only |

### 0.3 Terminology

| Term | Meaning |
| --- | --- |
| **Artifact** | A distributable DSH extension; either a **plugin** (`type: "plugin"`) or a **skill** (`type: "skill"`). Identity is `(type, name)`. |
| **ArtifactVersion** | One immutable published or pending release of an artifact; identity `(artifactId, version)`. |
| **Submission** | A contributor's request to publish one version; carries status, upload reference, review history. |
| **Upload** | A ZIP stored by the marketplace's upload service and bound to the uploading user; identified by `uploadId`. |
| **Marketplace-managed** | An installed artifact recorded in the client's local `installed.json` manifest because the marketplace installed it. |
| **Stale entry** | An entry in `installed.json` whose plugin or skill no longer exists locally; pruned on reconciliation. |
| **DSH Host** | The Node.js side of a DSH installation. Holds the Huaqiu credential and filesystem access; the browser only talks to the Host's same-origin routes. |
| **DSH client** | The browser half of this plugin (`lib/client.js`) rendered into DSH's native `main` and `sidebar.panellist` slots. |
| **Native mechanism** | DSH's own `pluginManager` (plugin install/enable/remove) or skill filesystem discovery; never replaced by the marketplace. |

---

## 1. Product Overview

Huaqiu Plugin Market is a lightweight marketplace integrated into DSH. It lets users **discover, install, update, share, publish, and manage** reusable DSH extensions. It supports two first-class artifact types:

- **Plugins:** standard DSH plugin bundles that extend DSH through the existing plugin mechanism (`package.json` with `dsh.bundle.patch`; installed/enabled through the DSH Plugin Manager).
- **Skills:** standard DSH skills that extend agent knowledge and workflows through DSH skill discovery (`<name>/SKILL.md` directory bundles under DSH skill roots).

Users can also share artifacts they already have installed (plugins and skills). Submitted artifacts become visible in the public marketplace only after administrator approval.

The POC must demonstrate this complete end-to-end loop:

1. A user opens the Plugin Market from the DSH sidebar.
2. The user discovers an artifact (search, type, category), opens its detail, and selects an available version.
3. The user installs it; the marketplace downloads and verifies the ZIP, then hands it to DSH's native mechanism (plugin manager or skill directory).
4. DSH recognizes and manages the installed artifact through its native mechanisms; the marketplace records the installed version in `installed.json`.
5. The user checks for updates, updates one artifact or all eligible artifacts, and sees per-artifact results.
6. A user shares a locally installed artifact: the client packages it, injects `huaqiu-market.json`, uploads it, and files a submission.
7. A publisher submits a newer version; the published version remains available while the new one awaits review.
8. An administrator reviews the submission in the marketplace admin portal, downloads and inspects the ZIP, then approves or rejects with a reason.
9. Approved versions become available to all users and are offered as updates to existing installations.

The primary goal is to validate the marketplace experience and the integration between the backend and the DSH client.

### 1.1 UI scope boundary

The V2 prototype is **end-user scope only**. Accordingly:

- The DSH client Plugin Market workspace defines four tabs: **Discover**, **Installed**, **Share Artifact**, and **My Submissions**, plus the **Artifact Detail** modal and the sidebar entry with an update badge.
- **Administrator review** is delivered by the marketplace's admin portal (`/admin/submissions` in `huaqiu-plugin-market`), not as a tab inside the DSH client. The same administrator API (§8.7) is available for any future embedded review UI.
- Adding an arbitrary plugin by package spec (DSH's own "Add plugin" dialog equivalent) is a DSH plugin-manager capability already implemented in the client package; it is outside the marketplace's four tabs and routes through `pluginManager` (§10.10).

### 1.2 One marketplace, two native mechanisms

The marketplace owns publishing, discovery, distribution, approval, update coordination, and local ownership bookkeeping. DSH owns plugin installation/activation and skill discovery/invocation. The marketplace must never:

- implement a second plugin execution or installation engine;
- implement a custom skill runtime or invocation mechanism;
- keep a second source of truth for plugin enabled state (DSH's profile manifest remains authoritative);
- treat the marketplace's own records as proof that DSH installed or enabled something.

---

## 2. Product Principles

### 2.1 Behavior first

Define user-visible behavior before internal implementation details. Every requirement in §4 and §7 must be testable through a user journey; every API in §8 exists to serve one of those journeys.

### 2.2 Two first-class artifact types

Plugins and skills are both marketplace artifacts. They share ownership, identity, metadata, versioning, upload, submission, approval, public discovery, and update checking. They differ only where native packaging, validation, installation, and lifecycle require it. Do not implement skills as a secondary plugin feature or force skills into a plugin package structure.

### 2.3 Native DSH behavior

Plugins are installed, enabled, disabled, and removed through DSH's `pluginManager`; skills are installed as standard DSH skill directories under the user-level DSH skill root and discovered by DSH's own skill filesystem provider. The plugin manager service is present on the Host independently of whether DSH's native Plugins page is enabled; the marketplace must not depend on that page or hook its UI.

### 2.4 Delivery first

Keep the POC small and independently testable. Avoid npm registry integration, GitHub repository installation, dependency resolution, ratings/reviews, social features, recommendation algorithms, new execution sandboxes, and any generalized extension framework beyond plugins and skills.

### 2.5 No legacy API compatibility requirement

The existing `/api/plugin` test-env API and the reference backend's `/api/v1/plugins` routes are starting implementations, not compatibility contracts. The POC defines the target data model, API, and client behavior in this document; both backend and client will be refactored to it.

### 2.6 Prototype fidelity

The V2 prototype (`app.tsx`) is the visual and interaction contract for the end-user workspace: tab set, labels, card composition, detail modal structure, share form, ZIP preview, submission rows, toast tone, and update affordances. Deviations require a PRD change, not an implementation preference.

### 2.7 Single writer for each fact

| Fact | Owner |
| --- | --- |
| Which artifacts are approved and published | Marketplace backend |
| Which plugins are installed/enabled in the profile | DSH `pluginManager` / profile manifest |
| Which skills exist on disk | DSH skill filesystem roots |
| Which artifacts the marketplace installed and which versions it recorded | Client `installed.json` |
| Submission, review, publication, withdrawal, audit history | Marketplace backend |
| Uploaded bytes cache for retry | Client `pending-submissions.json` and `packages/` (artifact cache only) |

---

## 3. User Roles

### 3.1 Marketplace User

An authenticated or anonymous user can:

- Browse, search, filter, and view published plugins and skills (anonymous browsing allowed).
- View artifact details, release notes, and available versions.
- Download and install an artifact (install requires a configured DSH Host session; remote marketplace read is public).
- View and manage locally installed marketplace artifacts, remove them, and view update state.
- Check for updates; update one artifact or all eligible artifacts.
- Share a locally installed artifact and file a submission (requires authenticating to the marketplace with the Huaqiu session).
- View their own submissions, statuses, and rejection feedback; resubmit a corrected rejected submission.

### 3.2 Artifact Publisher

A publisher is a normal user who owns one or more marketplace artifacts.

- Publish a new artifact (`(type, name)` becomes owned on first submission and is bound permanently after approval).
- Submit a new version of an artifact they own.
- Edit permitted descriptive metadata without creating a new version.
- View submission history and approval/rejection feedback.
- Only the artifact owner can submit new versions or edit metadata. Another user cannot take over an existing identity by uploading a ZIP with the same `(type, name)`.

### 3.3 Administrator

An administrator (or reviewer, for review actions) can:

- View pending submissions and submission details including review history.
- Download the submitted ZIP and manually inspect its contents; the download re-verifies the digest.
- Approve a submission (publishes the version) or reject it with a required reason.
- Withdraw an artifact or a single version from public distribution.
- Release an abandoned initial name reservation when necessary.
- View review history and audit records.

Administrator privileges are required for withdrawal; reviewer or administrator privileges are required for review actions. Normal users must not be able to invoke these endpoints. Roles are resolved server-side on every request from persisted identity/bootstrap configuration; client-supplied roles are ignored.

### 3.4 DSH Host (trusted client boundary)

The DSH Host is not an end user but is a security boundary:

- It holds the Huaqiu credential obtained from the DSH session (`ctx.huaqiuAuth`) and attaches it to marketplace requests.
- It performs all filesystem access (download cache, packaging, extraction, skill root writes) and all calls to `pluginManager`.
- It serves the browser only through its own same-origin route prefix; the renderer never sees credentials, the marketplace base URL, or local paths.

---

## 4. Core User Behaviors

This section defines the required product behavior. UI copy quoted in backticks is the V2 prototype's English copy; the client localizes it (`zh`/`en`) while preserving meaning and state semantics.

### 4.1 Discover Marketplace Artifacts

**Entry and layout.** Selecting the sidebar entry `插件市场` (`Plugin Market`) opens the workspace on the Discover tab. The header shows the title `Plugin Market` with subtitle `Discover plugins and skills for DSH Desktop`, a right-side environment label `huaqiu-market`, and the link `Submit artifact ↗` (opens the Share Artifact tab). Below the header is a tab bar:

- `Discover`
- `Installed (N)` with an amber update badge `N upd` when updates exist (`N` = installed count, badge = available-update count)
- `Share Artifact`
- `My Submissions`
- On the far right: `Check updates`

**Search.** A search input with placeholder `Search plugins and skills, e.g. gerber, pcb-review, bom...` filters by keyword. The prototype matches against artifact name, short description, and publisher. The server-side `q` filter matches package/artifact name, display name, short description, and publisher display name, case-insensitively. Results are debounced (≤300 ms) and reset pagination to page 1.

**Type filter.** A segmented control: `All` | `Plugins` | `Skills`. Maps to API `type=all|plugin|skill`.

**Category filter.** A row of pills: `All` plus every enabled category from the backend (`GET /api/v1/categories`), in server order. Single selection. Selecting a pill filters to that category (`categoryId`). The prototype starter categories are listed in §6.1.

**Sort.** Default and required sort: recently updated first (`updatedAt` descending). Additional API sorts (`name`, `created`) may be exposed later; the POC UI does not need a sort control.

**Artifact cards.**

- Responsive grid: 3 columns on wide screens, 2 on medium, 1 on narrow.
- Each card shows:
  - Type glyph tile: blue `Package` glyph for plugins, emerald `Sparkles` glyph for skills. If `iconUrl` is present, render it as an `<img>` in the tile (SVG strictly via `<img src>`, never inline); the glyph is the fallback.
  - Artifact **name** (e.g. `@huaqiu/gerber-exporter`, `pcb-review`) as the title; secondary line `{publisher} · v{latestVersion}`.
  - Top-right action, based on the installed record for `(type, name)`:
    - not installed → `Install` (neutral button);
    - installed and `installedVersion < latestPublishedVersion` → `Update` (amber);
    - installed at the latest version → `Installed` label with a check icon (not a button).
  - Short description, clamped to 3 lines.
  - Footer: category tag, lowercase/capitalized type tag (`plugin` / `skill`), and license on the right.
- Clicking anywhere on the card opens the Artifact Detail modal for that artifact (latest version selected).
- Clicking `Install` or `Update` acts immediately on the latest published version **without** opening the detail view (stop event propagation). The card action reflects the result on completion (success → installed, failure → see §4.2/§4.3 feedback and toast).
- Installing from the card does not navigate away; the Discover list refreshes its installed state after the operation settles.

**Listing content rules.**

- Only active artifacts with at least one approved version appear. Pending, rejected, and withdrawn versions/artifacts must not appear, and a detail/list request for them answers as missing.
- The listing includes: name, type, short description, icon (when available), category, publisher, latest published version, license, and last-updated timestamp.
- `updatedAt` is generated by the backend when a version is published (or metadata changes if the backend so decides); it is never taken from a client timestamp.

**Empty and error states.**

- No matches for filters: centered muted text `No published artifacts match your filters.`
- Catalog unreachable: show a non-blocking warning with a retry affordance; existing installed list remains usable.
- Pagination: server paginates (`page`, `pageSize`, default 20, max 100). The UI uses incremental loading ("Load more") or numbered paging; the POC prefers a `Load more` control appended to the grid. Results are de-duplicated by artifact `id`.

### 4.2 View Artifact Details

Selecting an artifact opens a **detail modal** (not a separate route), preserving the Discover list state.

**Modal layout (prototype).**

- Backdrop: dimmed; clicking the backdrop closes the modal; clicking inside does not.
- Container: width up to ~36rem, max height 85vh, scrollable body.
- Header: artifact **name** as the heading; meta line `{type} · by {publisher} · {license} · {category}`; close `X` button.
- Body:
  1. Short description.
  2. **Installation control row** (bordered panel): label `Version:` with a select of available versions, each option `v{version} ({size})`, defaulting to the latest published version; plus the primary action button:
     - Not installed → `Install v{targetVersion}` (dark primary; label shows selected version);
     - Installed and selected version equals installed version → disabled emerald button `Installed v{targetVersion}`;
     - Installed and selected version is newer than installed → amber button `Update to v{targetVersion}`;
     - Installed and selected version is older/different (downgrade) → `Install v{targetVersion}` (explicit user choice; allowed).
  3. **Install feedback banner** after an install attempt: success shows `{name} v{version} installed via native DSH plugin manager.` for plugins or `{name} v{version} installed via atomic user-level skill swap.` for skills with a check icon; failure shows the error stage/message, and for plugin/skill install failures offers the direct artifact download link and manual-install explanation (§4.3).
  4. **Long description** (optional field from the API, stored as Markdown): rendered safely below the short description when present (sanitized Markdown; no HTML/script execution).
  5. **Version History** section: heading `Version History`; one row per published version, newest first: `v{version}` in monospace, release notes for that version, published date on the right.

**Installation status distinctions.** The detail view must clearly distinguish:

| State | Representation |
| --- | --- |
| Not installed | Primary `Install vX`; version selector still allows choosing any published version |
| Installed (same version) | Disabled emerald `Installed vX` |
| Update available (selected/latest > installed) | Amber `Update to vX`; the card and list also show `Update` |
| Installation failed | Error banner in the modal with stage-specific message; not marked installed; artifact remains `Install`/`Update` in lists; manual download link shown |
| Installed (other version selected) | If selected < installed, offer `Install vX` (explicit downgrade) |

**Version selection** is required for the POC detail view. Installing a non-latest published version fetches that version's installation metadata and applies the same verification pipeline; updates are only offered from the latest published version on list/card surfaces, while the detail modal allows installing any available published version.

**Cloning/refresh:** opening the modal fetches fresh detail metadata (`GET /api/v1/artifacts/{id}`), not stale list data; closing returns focus to the triggering card.

### 4.3 Install a Plugin

When the user installs a plugin version:

1. **Metadata.** The Host fetches installation metadata for the selected version from the market (`GET /api/v1/artifacts/{id}/versions/{version}`): name, version, description, artifact `{url, sha512, size}`, compatibility, manifest snapshot, publishedAt. A catalog listing is not installation authorization; the version endpoint is.
2. **Compatibility.** Before downloading, check the version's declared compatibility against this Host: `compatibility.dsh` against the running DSH version and `compatibility.minManagerVersion` against this plugin's manager version. A requirement the artifact does not declare is not a rejection. An incompatible version is refused with a clear compatibility message; nothing is downloaded or installed.
3. **Download.** Download the ZIP from the version's immutable artifact URL under the Host's URL policy and limits (timeouts, redirect re-validation, size cap). Verify byte length and SHA-512 against the metadata **before** any extraction.
4. **Local archive validation.** Inspect the ZIP before extraction: reject absolute paths, drive letters, `..`, duplicate names, symlinks and non-regular entries, too many entries, excessive expanded size, excessive compression ratio, unsupported compression/encryption/ZIP64. The marketplace's approval does not excuse local validation.
5. **Extract and validate.** Extract into a staging directory under `<DSH_HOME>/plugin-market/staging/<id>`. The archive must be a single plugin package root containing `package.json` and `huaqiu-market.json` at the package root; `huaqiu-market.json` must declare `type: "plugin"`, the agreed `name` and `version`; `package.json` must agree on `name` and `version`; the declared `dsh.bundle.patch` and `main` entry point must exist; the archive must not contain `node_modules/`, `.git/`, `.env*`, `.npmrc`, `.yarnrc`, `.netrc`, or `.plugin-manager/`. Move the extracted package atomically to `<DSH_HOME>/plugin-market/packages/<encoded-name>/<version>/`.
6. **Register with DSH.** Register the extracted package directory through DSH's plugin manager (`pluginManager.installBundle('file:<dir>', { enabled: true })` by default), then enable/apply per DSH's response. The marketplace must not write DSH's profile dependency or enabled state itself.
7. **Confirm outcome.** Only when DSH answers applied / restart-required (not failed/cancelled) is the install successful. `restart-required` is reported to the user as installed with a restart note; `applied` means rows are active. Do not report success before DSH confirms.
8. **Record.** Update `installed.json` with `{ type: "plugin", name, version, installedAt }` (plus source metadata per §6.5) only after the native registration is confirmed. Refresh installed/catalog state in the UI.
9. **Failure and rollback.** On any failure after extraction, remove the newly extracted artifact; if registration failed and DSH retains the previous version, the previous installation remains usable. Do not write `installed.json`. Report the failing stage and reason in the feedback banner and toast. Provide:
   - the direct artifact ZIP download link (immutable version URL, or a Host-proxied download if the URL requires the Host session);
   - an explanation that the user can install it manually using DSH's normal plugin installation process;
   - the artifact remains not installed in the marketplace UI.

The marketplace must not implement a second plugin installation engine and must not silently report success when DSH has not confirmed installation.

### 4.4 Install a Skill

Skills are independently installable marketplace artifacts; they do not go through `pluginManager`.

**DSH skill format and roots (authoritative).** DSH discovers skills one level deep under its scanned roots:

- Project roots: `<projectRoot>/.dsh/skills` and `<projectRoot>/.agents/skills`.
- User roots: `$DSH_HOME/skills` (default `~/.dsh/skills`) and `~/.agents/skills` (agents home), plus configured custom directories and bundled skills.
- A skill is a directory bundle `<root>/<name>/SKILL.md` (or a flat `<root>/<name>.md`, which the marketplace does not install). Nested `**/SKILL.md` is not discovered.
- `SKILL.md` starts with YAML frontmatter: required `name` (kebab-case) and `description`; optional `whenToUse`, `metadata`, `disable-model-invocation`, `user-invocable`.

**Install pipeline.**

1. Fetch version metadata; check declared compatibility if present (skills normally declare none).
2. Download the ZIP from the immutable artifact URL; verify size and SHA-512 before extraction.
3. Validate the archive locally (same ZIP safety checks as §4.3 step 4).
4. Validate skill package shape:
   - `huaqiu-market.json` at the ZIP root with `type: "skill"`;
   - exactly one top-level `<skill-name>/` directory containing `SKILL.md` at its root and any supporting resources (scripts, references, assets);
   - `huaqiu-market.json` `name` and `version` agree with the skill frontmatter `name` (`SKILL.md` carries no version; marketplace version is authoritative) and with the submission/catalog version;
   - frontmatter `name` is a valid kebab-case skill name and matches `<skill-name>`.
5. **Conflict detection before writing anything.** Inspect all DSH skill roots:
   - If a skill with the same name exists and is **not** recorded in `installed.json` (a user-created, project-level, other-agent, or otherwise unmanaged skill), refuse with a clear conflict message naming the location/source type and require the user to resolve it. Never overwrite, merge into, or delete it.
   - If it is recorded as marketplace-managed, allow update (atomic swap, §4.6).
   - A project-level skill (`<project>/.dsh/skills`, `.agents/skills`) is never overwritten by an update; a user-level install that collides with a project-level skill is refused with a conflict.
6. **Install into the user-level DSH skill root** (`$DSH_HOME/skills/<skill-name>/`): extract only `<skill-name>/` from the archive to a staging directory on the same filesystem (e.g. `<DSH_HOME>/skills/.plugin-market-staging-<uuid>/<skill-name>/`); validate frontmatter and the full resource tree; then rename the staged `<skill-name>/` into `$DSH_HOME/skills/<skill-name>/` (if no existing directory) or perform the atomic swap below. **Never copy `huaqiu-market.json` into the runtime skill directory.** Only `<skill-name>/` is installed.
7. DSH's own skill filesystem discovers the new directory (`<root>/<name>/SKILL.md`) without a marketplace-specific runtime. The marketplace does not register tools or add an invocation mechanism.
8. Update `installed.json` with `{ type: "skill", name, version, installedAt }` only after the directory and frontmatter are verified in place.
9. Refresh UI state; success message mirrors the prototype: `{name} v{version} installed via atomic user-level skill swap.`
10. **Failure:** remove staging and leave any previous version intact; do not write `installed.json`; report conflict/stage error.

### 4.5 Manage Installed Artifacts

The **Installed** tab shows marketplace-managed artifacts and local installation state.

**Data source.** Installed view data comes from `installed.json` after reconciliation against DSH's native state (plugin bundle list from `pluginManager`; skill directories under DSH roots). Marketplace-managed plugins and skills are both shown. The marketplace must not claim ownership of an artifact merely because a matching local name exists.

**Info banner.**

- Text: `Tracked in installed.json · Last checked: {time}` where `{time}` is the last reconciliation/check time (prototype displays local time; persist or reset on reload).
- When one or more updates are available, a right-aligned primary button `Update All (N)`; while running: `Updating All...` disabled.

**Installed cards (prototype).**

- Two-column responsive grid (single column on narrow screens).
- Each card:
  - Artifact **name** (semibold) and type tag (`PLUGIN` / `SKILL`, uppercase muted tag) on the right;
  - Meta line: monospace `v{installedVersion}` · `Installed {formattedDate}` (e.g. `Nov 15, 2026`);
  - Short description (up to 2 lines) when available from the catalog; if the artifact is not in the public catalog (e.g. pending/unpublished), show local manifest description when available, otherwise omit;
  - Footer row: left side shows either an amber `Update to v{latestVersion}` button (when a newer published version exists) or an emerald dot + `Up to date` label; right side shows `Remove` (trash icon).
- Clicking `Update to vX` installs the latest published version for that artifact (§4.3/§4.4), shows per-card progress state and disables duplicate actions for that artifact.
- Clicking `Remove` removes the marketplace-managed installation per type:
  - **Plugin:** remove the extracted artifact cache and call DSH's native plugin removal (`pluginManager.removeBundle(name)` / native uninstall). Delete the `installed.json` entry **only after** DSH confirms removal. If the native mechanism cannot remove it (e.g. read-only/bundled), keep the entry and direct the user to DSH's plugin manager with an explanation. Never delete a bundled or non-marketplace plugin.
  - **Skill:** delete only the marketplace-managed directory `$DSH_HOME/skills/<name>/` recorded in `installed.json`, verify it is gone, then delete the `installed.json` entry. Never delete project-level skills, other roots' skills, or directories not recorded as marketplace-managed.
  - Show the prototype's info toast (`Removed {name} and updated installed.json.`) or an error toast with the reason.

**Reconciliation (required on every Installed list load and every update check).**

- Compare `installed.json` entries against native state: plugins → the bundle exists in `pluginManager.listBundles()` (and is profile-installed/available, not missing); skills → `$DSH_HOME/skills/<name>/SKILL.md` exists and belongs to the marketplace-managed directory.
- If an entry is no longer present locally (manually removed outside the marketplace, or skill directory deleted), mark it **stale**, prune it from `installed.json`, and treat the artifact as **Not installed** in the catalog; exclude stale entries from update badges and update counts.
- If a local plugin/skill exists with a matching name but is not in `installed.json`, do not add it as marketplace-managed (except as an eligible Share candidate, §4.7).
- Reconciliation writes are atomic (temp file + rename); a corrupt/unreadable `installed.json` is treated carefully (preserve a backup copy `installed.json.bak` and rebuild from verified native state where possible; never destroy unknown data silently).

### 4.6 Check for Updates

**Local manifest.** The client maintains `<DSH_HOME>/plugin-market/installed.json` (§6.5), a local record of marketplace-managed artifact identities and versions. It is not a replacement for DSH's plugin or skill state.

**Update check flow.**

1. Reconcile and read `installed.json` (prune stale entries as in §4.5).
2. `POST /api/v1/artifacts/check-updates` with the list of installed `{ type, name, version }`.
3. Backend compares each against the latest published version of active, approved artifacts and returns only artifacts with a newer eligible published version. Withdrawn artifacts and unreleased versions are never returned. No file hashing, ZIP inspection, or artifact download occurs.
4. Client updates `availableUpdates`, sidebar badge, tab badge, card actions, Installed actions, and `Update All (N)`.
5. `Check updates` click refreshes `lastCheckTime` and shows a toast: `Reconciled installed.json — N update(s) available.` (tone info when N > 0, success when 0).

**Update indicators.**

- **Sidebar entry:** the Plugin Market sidebar row displays an amber count badge with the number of available updates. No badge when zero. The badge refreshes after any install/update/remove/check operation and on workspace load.
- **Workspace tabs:** `Installed (N)` shows the child badge `M upd` when M > 0.
- **Discover cards:** `Update` button for entries with an update.
- **Installed cards:** `Update to vX` button and `Update All (N)` banner button.
- **Detail modal:** `Update to vX` when the selected version is newer than installed (latest by default).
- Badge counts available updates only — never failed installations, pending submissions, or stale entries.

**Update behavior (single artifact).**

1. Re-fetch version installation metadata; verify integrity before installation.
2. Plugin: install the new version through the DSH plugin manager with the previous version retained until the new registration succeeds; if registration fails, the previous working installation remains (where DSH supports rollback; the marketplace reports failure and does not record the new version).
3. Skill: atomic swap (§4.6 "Atomic skill update" below).
4. Update `installed.json` only after successful installation.
5. Refresh UI and report the per-artifact result (success toast/banner, or failure stage/message). A failed update is never recorded as successful.

**Atomic skill update (required).**

1. Extract and validate the new version into a staging directory on the same filesystem as the target, e.g. `$DSH_HOME/skills/.plugin-market-staging-<uuid>/<name>/`.
2. Move the existing directory `$DSH_HOME/skills/<name>/` to a temporary backup path on the same filesystem, e.g. `$DSH_HOME/skills/.plugin-market-backup-<uuid>/<name>/`.
3. Rename the staged directory into `$DSH_HOME/skills/<name>/`.
4. Verify `SKILL.md` exists and frontmatter parses.
5. Delete the backup only after step 3–4 succeed. If step 3 fails, restore the backup to `$DSH_HOME/skills/<name>/`; if restoration itself fails, keep the backup and report both paths/reasons (no silent loss).
6. Update `installed.json` only after the swap completes. On any failure, the previous installation remains and `installed.json` retains the old version.

**Update All.**

- Processes each available update independently (sequentially or bounded concurrency), never aborting the batch on one failure.
- Shows per-artifact progress (updating → success/failed); disables duplicate update actions for the artifact being updated.
- Successful updates remain successful when another artifact fails; failures report their stage and reason and leave that artifact on its previous version.
- Final summary reports per-artifact success/failure and counts (e.g. `Updated X artifact(s); Y failed.`). The prototype's success toast `Updated N artifact(s) successfully.` applies when all succeed.
- Update All is available from the Installed tab banner whenever `availableUpdates.length > 0` and not already running.

**No background auto-update.** The POC performs updates only on user action (install, Update per artifact, Update All). No timers or background update checks are required.

### 4.7 Share a Locally Installed Artifact

Users can share installed artifacts (plugins and skills) without manually locating or preparing ZIP files. The **Share Artifact** tab (also reachable via `Submit artifact ↗`) contains the publishing form and live preview.

**Share candidates.** The candidate selector lists locally installed artifacts eligible for sharing, labeled `[{TYPE}] {name} (local v{version})` (prototype: `[PLUGIN] @me/spice-quick-plot (local v1.0.0)`, `[SKILL] emi-precheck (local v0.9.0)`). Candidates include:

- marketplace-managed artifacts (plugins from DSH bundles; skills from `$DSH_HOME/skills` recorded in `installed.json`);
- locally installed user plugins with a validated distributable package identity;
- user-level local skills (`$DSH_HOME/skills/<name>/SKILL.md`, `~/.agents/skills/<name>/`, custom roots) that are not project-specific.

Eligibility rules (each refusal shows a specific sentence, never a generic error):

| Source of installed artifact | Shareable | Reason if refused |
| --- | --- | --- |
| Marketplace-managed plugin or skill | Yes | — |
| Locally installed plugin package with valid `package.json` and DSH bundle identity (e.g. registry-installed or local package) | Yes, after package validation | — |
| Local user-level skill directory with valid `SKILL.md` | Yes | — |
| `link:` / development checkout | No | Development checkout linked into the profile, not a distributable package |
| Git install | No | Exact revision and redistribution permission cannot be verified here |
| Bundled / installation-owned / official DSH bundle | No | Supplied by the DSH installation; not shared by users |
| Unknown source, missing manifest, or project-level skill | No | No distributable identity / project-level skill is not shared |

**Form (prototype fields).**

| Field | Control | Required | Behavior |
| --- | --- | --- | --- |
| Select Locally Installed Artifact | Select over candidates | Yes | Choosing a candidate resets the form from its local metadata: version (local version), category, short description, license, release notes (`Release {version}` default) |
| Version (MAJOR.MINOR.PATCH) | Text input, monospace | Yes | Strict SemVer (`^\d+\.\d+\.\d+$` in the prototype; server enforces full SemVer per §8.10); prefilled with the local version |
| Category | Select from enabled categories | Yes | Prefilled from catalog metadata or default (`tools` in prototype) |
| Short Description | Text input | Yes | Prefilled from catalog/manifest; trimmed |
| License | Select from license list (§6.2) | Yes | Prefilled from catalog/manifest or default |
| Release Notes | Text input | No | Prefilled `Release {version}` |

Optional metadata (display name, long description, repository URL, icon) is prefilled from the local manifest and may be edited in an optional "More details" disclosure; it is not required for the POC share flow. The complete metadata model is in §4.8.

**Live ZIP preview panel** (right column on wide screens, below the form on narrow):

- Heading `Auto-Packaged ZIP Preview` with archive icon.
- Note: `` `huaqiu-market.json` is automatically injected at the ZIP root during packaging. ``
- Monospace tree block showing the ZIP filename (derived as `<name with @ and / flattened to ->-<version>.zip`) and entries, always starting with `huaqiu-market.json` at the ZIP root, followed by the packaged files:
  - Plugin: `package.json` plus the distributable files of the package (e.g. `dist/index.js`, `README.md`);
  - Skill: `<skill-name>/SKILL.md` plus supporting resources (`<skill-name>/scripts/...`, `<skill-name>/references/...`, assets).
- JSON block previewing `huaqiu-market.json`:
  ```json
  { "schemaVersion": 1, "type": "plugin", "name": "@me/spice-quick-plot", "version": "1.0.0" }
  ```
  It updates live as the candidate/version/type change.

**Packaging (Host-side, no modification of local installation).**

- **Plugin:** use the existing distributable packaging policy (`selectDistributablePluginFiles` from `@huaqiu/dsh-plugin-utils/huaqiu-upload`, shared with plugin-update tooling). Walk the resolved package directory, pruning `node_modules/`, `.git/`, `.plugin-manager/`; refuse a symlink that resolves outside the package root and refuse non-regular files. Ship the package as built (entry points, `src/`, tests, docs, media, lockfiles) minus credential files (`.env*`, `.npmrc`, `.yarnrc`, `.netrc`, etc. per policy). Do not package unrelated files, runtime caches, or generated temporary files unless they are part of the distributable artifact. Generate `huaqiu-market.json` from the validated `package.json` identity/version (plus form metadata version) and inject it at the ZIP root of the upload archive.
- **Skill:** package the complete `<skill-name>/` directory (never only `SKILL.md` when scripts/references/assets exist), preserving directory structure; generate `huaqiu-market.json` from the `SKILL.md` frontmatter identity and form version; place it at the ZIP root alongside `<skill-name>/`.
- **Deterministic ZIP:** STORE entries, fixed timestamps, sorted entry names, so the same package + version produces identical bytes and SHA-512. Archive filename as above.
- The local installation is never modified while packaging.

**Validation before upload.**

- Strict SemVer: invalid version shows error toast `Version must follow strict SemVer (MAJOR.MINOR.PATCH).` and does not submit.
- If a public artifact already exists for `(type, name)`: the submitted version must be strictly greater than its latest published version; otherwise error toast `Version must be > {latestPublishedVersion}.`
- Validate the package (manifest presence, identity/version agreement, resource completeness for skills, ZIP limits, no forbidden paths). Errors show a specific message and keep the form state.
- The user must confirm the publishing action via the submit button; identity and version being submitted are visible in the form and preview.

**Submit and states.**

1. `POST /api/v1/uploads` (multipart, field `file`) uploads the ZIP; response returns `uploadId` and artifact `{url, sha512, size}`. Upload is bound to the authenticated caller.
2. `POST /api/v1/artifacts` for a new artifact, or `POST /api/v1/artifacts/{id}/versions` for a new version, sends **only `uploadId`** (never a package URL or digest) plus the metadata and manifest snapshot.
3. Success response is a submission with status `submitted` (displayed as Pending). UI shows toast `Uploaded ({uploadId}) and submitted {name} v{version} for review.`, switches to **My Submissions**, and refreshes the list.
4. UI must distinguish: **Uploading** (button `Submitting...`, disabled, duplicate clicks ignored), **Submitted for review** (pending status), **Approved**, **Rejected** (reason visible).
5. Duplicate-submission protection: the submit button is disabled while busy; the server refuses duplicate submissions for a version already submitted/under review/approved (`409 conflict` with reason). A rejected submission is corrected using resubmit (`POST /api/v1/submissions/{id}/resubmit`) after a fresh upload, not by creating a second submission for the same version.
6. Failure after upload (submission call fails): keep non-sensitive retry context in `<DSH_HOME>/plugin-market/pending-submissions.json` (`uploadId`, artifact URL/digest/size, name/version/metadata — no credential) so retry re-posts the submission with the same `uploadId` without re-uploading or creating a duplicate submission. Where the Host already holds a submission id, `POST /submissions/{id}/retry` re-attempts its marketplace call. Show a useful error and allow retry.
7. Actions requiring a signed-in marketplace identity: if the Host session has no valid Huaqiu credential, show a sign-in-required error and do not upload.

### 4.8 Publish a New Artifact

The complete publishing metadata model (prototype fields plus optional metadata):

| Field | Required | Description / validation |
| --- | --- | --- |
| Artifact type | Yes | `plugin` or `skill`; derived from the selected local artifact in Share; cannot be changed after creation |
| Name | Yes | Standard artifact identity: plugins use npm-style package names (`@scope/name` allowed, lowercase URL-safe); skills use kebab-case names matching `SKILL.md` frontmatter `name`; unique per type; server re-validates against the ZIP |
| Version | Yes | Strict SemVer `MAJOR.MINOR.PATCH` (plus optional pre-release/build per §8.10); must be greater than the highest published version if the artifact is public |
| Short description | Yes | Plain text, trimmed, ≤2000 chars (`shortDescription`) |
| Long description | No | Markdown (`longDescription`), ≤ e.g. 20,000 chars; rendered safely |
| Display name | Yes for plugins; derived for skills | Trimmed display title, ≤120 chars (prototype card title uses artifact `name`, metadata still carries display name) |
| Category | Yes | One enabled category id from `GET /api/v1/categories` |
| License | Yes | One of the supported licenses (§6.2); `Other` may carry `licenseName` |
| Icon | No | PNG, WebP, or SVG ≤256 KB, stored via upload; rendered only as `<img src>` |
| Repository URL | No | `https://` URL to source repository |
| Release notes | No | Text ≤8000 chars for this version |
| Package ZIP | Yes | Complete distributable artifact built by the client (§4.7) |
| Compatibility | No | `{ dsh?: range, minManagerVersion?: semver }`; `dsh` defaults from the package's `engines.dsh` when omitted, and if both are present they must agree |
| Source | No | `{ kind: registry|git|local|unknown, reference? }` attribution only; never an installation source |

**Workflow.**

1. User selects a locally installed artifact in Share Artifact.
2. Client prepares the ZIP and injects `huaqiu-market.json` at the ZIP root.
3. Client validates the ZIP and extracts metadata; the form prefills editable fields.
4. User completes/edits metadata and confirms.
5. Client uploads the ZIP to the marketplace (`POST /api/v1/uploads`) and receives `uploadId`.
6. Client creates the submission (`POST /api/v1/artifacts`) referencing only `uploadId`.
7. Backend fetches the uploaded bytes, verifies digest/size, inspects the archive, checks `huaqiu-market.json` and the standard manifest (or `SKILL.md`), validates ownership/name/version rules, records the submission as pending (`submitted`).
8. Client displays status; the artifact is not public until approved.

The backend must not trust client-provided identity/version/package metadata without validating the uploaded archive. The UI must distinguish Uploading, Submitted for review, Approved, Rejected; failures show useful errors and allow retry; repeated clicks must not create duplicate submissions.

**Metadata edits.** The owner may `PATCH /api/v1/artifacts/{id}` to edit descriptive metadata (`shortDescription`, `longDescription`, `categoryId`, `license`, `licenseName`, `iconUrl`) without creating a new version. Metadata edits do not change `latestPublishedVersion` or version history and do not require re-approval in the POC.

### 4.9 Publish a New Version

Only the artifact owner can upload new versions. A new version must:

- follow strict SemVer;
- be strictly greater than the highest previously published version;
- not replace an existing published or pending version (immutable);
- pass the same artifact validation as a new artifact (type-specific package checks, `huaqiu-market.json` agreement);
- keep the same artifact identity `(type, name)` and type.

A new version does not immediately replace the public version. The current published version remains available and installable while the new submission is pending. After approval, the new version becomes the latest published version and is offered to installed clients as an update. Rejected versions keep the rejection reason visible to the owner and can be corrected and resubmitted; resubmission keeps the submission id, updates the `uploadId`, re-verifies bytes, returns status to `submitted`, and preserves prior review records. The same version can never be used to replace an already published immutable release.

### 4.10 View Publishing History (My Submissions)

The **My Submissions** tab lists the signed-in user's own submissions, newest first.

**Submission card (prototype).**

- Top row left: type tag (`PLUGIN` / `SKILL` uppercase muted), artifact name, monospace `v{version}`.
- Top row right: status pill with icon:
  - Pending (`submitted` / `under_review`) — amber pill with clock icon, label `Pending`;
  - Approved — emerald pill with check icon, label `Approved`;
  - Rejected — red pill with X icon, label `Rejected`;
  - Withdrawn — neutral/muted pill, label `Withdrawn`.
- Meta line: `Submitted {formattedDate} · {category} · {license} · uploadId: {uploadId}` (prototype shows the upload id in monospace; acceptable for publisher's own view).
- If rejected and a rejection reason exists: a red feedback box with warning icon: `**Review feedback:** {rejectionReason}`.
- Additional actions as needed: view details/review history; for a rejected submission, a corrected upload → resubmit action (§4.9). No editing of an approved or pending submission version.

**States to display:** draft is not required in the POC; Uploading (client-side progress before submission exists), Pending review (`submitted`/`under_review`), Approved, Rejected, Withdrawn. Only the authenticated user's submissions are returned; another user's submission id answers as missing.

### 4.11 Administrator Review

Administrators use the marketplace admin portal (`/admin/submissions` in `huaqiu-plugin-market`) — not a DSH client tab (§1.1). The portal is a server-rendered UI over the same service layer and admin API (§8.7).

**Queue.** Pending submissions list each with:

- artifact name and type;
- publisher (submitter);
- version;
- short/long description and category, license;
- submission datetime;
- ZIP download link (the artifact is fetched and served as `Content-Disposition: attachment`; bytes are re-checked against the recorded digest before serving);
- relevant validation results and submission status;
- review history / links to the detail decision page (`Open`).

The administrator must be able to download the ZIP and manually inspect it. Operators may filter the queue by status and keyword and page through results.

**Approve.** `POST /api/v1/admin/submissions/{id}/approve` (optional comment): one transaction marks the version `APPROVED` with `publishedAt`, marks the submission `APPROVED`, appends a review row and an audit event, and updates the artifact's latest published version / update timestamp. The version becomes visible in the public catalog and available as an update.

**Reject.** `POST /api/v1/admin/submissions/{id}/reject` with a required reason (min 3, max 4000 chars): marks the submission `REJECTED`, records the reason as the review comment, appends review/audit rows, keeps the version unpublished and out of the public catalog, and makes the reason visible to the publisher.

**Withdraw.** `POST /api/v1/admin/artifacts/{id}/withdraw` or `POST /api/v1/admin/artifacts/{id}/versions/{version}/withdraw` (optional reason): removes from public distribution per §4.12.

Review actions are restricted to reviewers and administrators, checked server-side on every request; all decisions are recorded in review history and audit records.

**Review philosophy.** Manual inspection is sufficient for the POC. Automated archive validation and integrity checks are required, but the marketplace does not build a new sandbox or execution-security framework and does not execute submitted code during review. Approval must not be described as a guarantee that an artifact is safe to execute.

### 4.12 Withdraw an Artifact

An administrator can withdraw an entire artifact or a single published version. Withdrawal is reversible (status transitions back is an admin operation) and non-destructive: no rows are deleted.

A withdrawn artifact/version:

- is no longer available for new installations and disappears from the public catalog (an artifact whose every version is withdrawn/pending/rejected leaves the catalog entirely);
- is not offered as an update by `check-updates`;
- rejects download requests for historical versions (`404 not_found` / `410`-style refusal; the API treats it as missing);
- remains visible in the owner's publishing history with the withdrawal status/reason;
- does **not** delete or disable existing user installations; the POC does not implement remote removal of installed artifacts.

---

## 5. Artifact Formats and Identity

### 5.1 Plugin Format

Plugins follow the standard DSH plugin package format; the plugin's `package.json` is the source of truth for plugin identity and version.

Requirements validated from the archive:

- `package.json` at the package root, valid UTF-8 JSON object, ≤256 KB.
- `name`: npm-style package name matching `^(?:@[a-z0-9][a-z0-9._~-]*/)?[a-z0-9][a-z0-9._~-]*$`, length ≤214.
- `version`: valid SemVer.
- `dsh.bundle.patch` (when declared): relative path to a YAML patch file that exists in the package.
- `main` (when declared): relative path to an entry file that exists in the package.
- `engines.dsh` (when declared): a valid semver range; used as the default compatibility requirement.
- `peerDependencies` (when declared): recorded in the manifest snapshot; not resolved or installed.
- No `node_modules/`, `.git/`, `.env*`, `.npmrc`, `.yarnrc`, `.netrc`, `.plugin-manager/` entries in the distributable archive.
- Exactly one package root; entries outside it are refused.

Do not invent a new plugin manifest format solely for the marketplace.

### 5.2 Skill Format

Skills follow the standard DSH skill format. A skill package contains one top-level `<skill-name>/` directory with `SKILL.md` and any supporting resources:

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

- `SKILL.md` begins with YAML frontmatter:
  - required `name`: kebab-case skill name, matching `<skill-name>` and the marketplace artifact `name`;
  - required `description`: non-empty string;
  - optional `whenToUse`, `metadata`, `disable-model-invocation`, `user-invocable` (booleans if present).
- The complete directory structure and resources must be preserved through packaging, upload, download, and installation.
- ZIP root also contains `huaqiu-market.json` (§5.3), which is **not** installed into the runtime skill directory.
- On installation, only `<skill-name>/` is extracted into the user-level DSH skill directory; the marketplace does not add a custom runtime or invocation mechanism.
- Project-level skills (`.dsh/skills`, `.agents/skills`) and other skill roots are never overwritten; name collision detection occurs before installation (§4.4).

### 5.3 Marketplace Package Metadata: `huaqiu-market.json`

To make artifact type and marketplace identity/version explicit and consistent, every uploaded ZIP contains a small metadata file at its **root**:

```json
{
  "schemaVersion": 1,
  "type": "skill",
  "name": "pcb-review",
  "version": "1.0.0"
}
```

- `schemaVersion`: integer, currently `1`.
- `type`: `"plugin"` or `"skill"`.
- `name` / `version`: the artifact identity and version being published; must agree with:
  - the plugin `package.json` (`name`, `version`) for plugins;
  - the skill `SKILL.md` frontmatter `name` (and the single top-level skill directory name) for skills.
- This file does not replace the standard DSH manifest (`package.json` / `SKILL.md`); it is generated automatically by the client during Share (§4.7) so publishers never author it manually. The backend validates it against the archive contents.

**ZIP layouts.**

Plugin ZIP:

```text
@me-spice-quick-plot-1.0.0.zip
├── huaqiu-market.json
├── package.json
├── dist/
│   └── index.js
└── README.md
```

Skill ZIP:

```text
pcb-review-1.0.0.zip
├── huaqiu-market.json
└── pcb-review/
    ├── SKILL.md
    ├── scripts/
    │   └── review.py
    └── references/
        └── checklist.md
```

On skill installation, only `<skill-name>/` is extracted into `$DSH_HOME/skills/`; `huaqiu-market.json` is not copied into the runtime directory. Ownership and version state are recorded in `<DSH_HOME>/plugin-market/installed.json` (§6.5).

### 5.4 Artifact Identity

Each marketplace artifact has:

- an immutable internal artifact `id` (opaque string);
- `type`: `plugin` or `skill`;
- a type-specific `name`;
- an owner (publisher);
- one or more immutable versions.

The business identity is `(type, name)`. A plugin and a skill may share the same name because they are different artifact types. A name must be unique within its type. The backend enforces ownership and identity uniqueness.

**Name reservation rules.**

- A `(type, name)` identity is reserved as soon as an initial submission enters pending review.
- While that initial submission is pending, another user who submits the same `(type, name)` receives `409 conflict` with reason `artifact_name_reserved`.
- If an initial submission (no previously approved versions) is rejected, the submitting user may resubmit a corrected version. If the user abandons it, or an administrator releases it, the reservation expires after a configurable window (e.g., 7 days) so the name is not squatted permanently.
- Once an artifact has at least one approved version, `(type, name)` is permanently bound to the owner, even if the artifact is later withdrawn.
- A different user cannot take over an artifact by uploading a ZIP with the same identity; ownership is checked before/independently of artifact verification.

---

## 6. Categories, License, and Metadata

### 6.1 Categories

Categories are maintained centrally by the backend and served by `GET /api/v1/categories` (`id`, `name`, `description?`, `sortOrder`, `enabled`) so the client does not need a release to add/rename categories. The same category list is used for plugins and skills. The POC does not need a category hierarchy.

The category filter and publishing category selector render enabled categories in server order. The V2 prototype defines the required POC starter set (display names; stable ids):

| Group | id | Display name |
| --- | --- | --- |
| Hardware Engineering | `pcb-design` | PCB Design |
| Hardware Engineering | `schematic` | Schematic |
| Hardware Engineering | `pcb-layout` | PCB Layout |
| Hardware Engineering | `component-mgmt` | Component Mgmt |
| Hardware Engineering | `bom` | BOM |
| Hardware Engineering | `design-review` | Design Review |
| Hardware Engineering | `dfm` | DFM |
| Hardware Engineering | `manufacturing` | Manufacturing |
| General | `tools` | Tools |
| General | `ai-agents` | AI & Agents |
| General | `automation` | Automation |
| General | `integration` | Integration |

Additional general categories suggested by the broader DSH ecosystem and PRD v1 (`development`, `browser-search`, `memory-context`, `ui-themes`, `other` — Development, Browser & Search, Memory & Context, UI & Themes, Other) may be enabled server-side without a client release; the prototype's filter renders whatever the API returns.

**Legacy mapping (reference backend currently stores a fixed 6-value enum):**

| Current backend value | v2 starter id |
| --- | --- |
| `pcb` | `pcb-design` |
| `schematic` | `schematic` |
| `library` | `component-mgmt` |
| `manufacturing` | `manufacturing` |
| `workflow` | `automation` |
| `other` | `other` (add as enabled category or map to `tools` when migrating) |

### 6.2 License

The publishing form provides a predefined license selector. Required POC values (matching the prototype's `LICENSES`):

- `MIT`
- `Apache-2.0`
- `GPL-3.0`
- `BSD-2-Clause`
- `BSD-3-Clause`
- `LGPL-3.0`
- `MPL-2.0`
- `Proprietary`
- `Other`

For `Other`, allow the publisher to provide a license name (`licenseName`). The selected license is descriptive metadata; the marketplace must not imply it independently verified the publisher's legal rights to distribute the artifact. API stores `license` (string id from this list, or `Other`) and optional `licenseName`.

### 6.3 Descriptions

- **Short description:** required, plain text, single-paragraph summary (`shortDescription`).
- **Long description:** optional, Markdown (`longDescription`).
- **Release notes:** optional, associated with a specific version.
- The UI renders Markdown safely: it must not execute embedded HTML or scripts, and links/icons must not inject DOM. If full Markdown rendering with raw HTML is not implemented, render Markdown as escaped text with basic formatting or sanitize strictly.

### 6.4 Automatically Managed Metadata

The backend owns and sets:

- artifact `id`;
- publisher identity (`ownerId`, published as `publisher {id, name}`);
- submission `status`;
- review history;
- `latestPublishedVersion` / latest version pointer;
- `publishedAt` / `updatedAt` timestamps;
- upload and download references (`uploadId`, `artifact.url`);
- integrity metadata (`artifact.sha512`, `artifact.size`);
- audit records.

The client must not be able to set or override server-managed publishing timestamps or ownership. Unspecified/invalid client timestamps are ignored or rejected.

### 6.5 Local Installed Manifest: `installed.json`

`<DSH_HOME>/plugin-market/installed.json` is the marketplace's local record of installations it performed. It is not a replacement for DSH's own plugin/skill state.

**Required schema (v2):**

```json
{
  "schemaVersion": 1,
  "artifacts": [
    {
      "type": "plugin",
      "name": "@huaqiu/gerber-exporter",
      "version": "1.2.0",
      "installedAt": "2026-11-15T10:00:00Z"
    },
    {
      "type": "skill",
      "name": "pcb-review",
      "version": "1.1.0",
      "installedAt": "2026-10-20T14:22:00Z"
    }
  ]
}
```

- `schemaVersion`: `1` (unknown versions are not destructively rewritten).
- `artifacts`: array of records, unique by `(type, name)`.
- Required record fields: `type` (`plugin`|`skill`), `name`, `version`, `installedAt` (ISO-8601 UTC). Optional additive fields allowed (e.g. `source`, `artifactId`) but must not duplicate DSH's enabled state.
- Writes are atomic (write temp file in the same directory, fsync/close, rename over the original). Keep a `.bak` or tolerate a corrupt file without deleting unknown user data.
- Prune stale entries on reconciliation (§4.5). Never record an installation before the native mechanism confirms success; never keep an entry after a confirmed removal.
- Entries are not proven by name alone: a record is only stale/valid based on reconciliation with DSH's native state (§4.5).

---

## 7. Functional UI Requirements

### 7.1 Sidebar Entry

- Add the marketplace entry to the DSH sidebar through the native `sidebar.panellist` slot (`id: "plugin-market"`, `order: 1`, label localized e.g. `插件市场` / `Plugin Market`, icon). The panel content is registered in the native `main` slot (`key: "plugin-market"`). The client does not inject into or depend on DSH's native Plugins page; that page is disabled by default in the fork release and all hooks into it were removed.
- The entry opens the Plugin Market workspace on the Discover tab (if the user was already in the workspace, returns to it).
- Displays the number of available updates as a count badge on the sidebar row (amber pill, count of `availableUpdates`). No badge when zero.
- The badge refreshes after installation, update, removal, share/submission changes, workspace load, and explicit `Check updates`.
- The active row check mark uses the existing narrow scoped stylesheet rule (`.hqpm-nav-icon`) so DSH retains ownership of row geometry, hover, pin, collapse rail, and `aria-current`.

### 7.2 Marketplace Views

| # | View | Where | Status |
| --- | --- | --- | --- |
| 1 | **Discover** | Workspace tab | Required (prototype) |
| 2 | **Artifact Detail** | Modal over workspace | Required (prototype) |
| 3 | **Installed** | Workspace tab, label `Installed (N)` | Required (prototype) |
| 4 | **Share Artifact** | Workspace tab | Required (prototype) |
| 5 | **My Submissions** | Workspace tab | Required (prototype) |
| 6 | **Admin Review** | Marketplace admin portal `/admin/submissions` | Required, separate portal (§4.11) |

**Workspace shell requirements.**

- Header: title `Plugin Market`, subtitle `Discover plugins and skills for DSH Desktop`, right meta `huaqiu-market` and `Submit artifact ↗` (activates Share Artifact tab).
- Tabs are keyboard accessible (`role="tablist"`, roving focus or buttons with `aria-selected`); active tab has a dark underline; inactive tabs are muted and hover-darken.
- Default tab on fresh open: `Discover`. Reopening the workspace keeps the last active tab when reasonable.
- `Check updates` sits at the right end of the tab bar row; it is an icon+label button (`RefreshCw` glyph).
- Toasts appear bottom-right, auto-dismiss (~3.2 s), with semantic tone: error (red with alert icon), success (emerald with check icon), info (white/neutral with info icon). No raw stack traces or credentials in toasts.
- Modals trap focus, close on `Escape` (unless busy), close on backdrop click, and restore focus.
- Layout width: content centered with maximum ~1040 px; tab bar spans the header width; responsive down to narrow panels (grid columns collapse to 1).

### 7.3 Update All UI

- Visible in the Installed tab banner whenever `availableUpdates.length > 0`: `Update All (N)` with an up-arrow-circle icon; disabled while running with label `Updating All...`.
- While running: show per-artifact status (updating / succeeded / failed) on each affected card or a compact progress region; duplicate actions for in-flight artifacts are disabled.
- On completion: each artifact shows its final state (`Up to date` or its version updated; failures show the error and remain at the old version and keep their `Update to vX` button enabled for retry). A final summary toast reports success/failure counts.

### 7.4 Copy Deck (Required English Copy from the V2 Prototype)

All strings must be localized (`zh` / `en`) and preserve state meaning; the following are the canonical English strings shown in the prototype:

| Surface | Key / Context | Copy |
| --- | --- | --- |
| Sidebar | entry label | `插件市场` (zh) / `Plugin Market` (en) |
| Header | title | `Plugin Market` |
| Header | subtitle | `Discover plugins and skills for DSH Desktop` |
| Header | environment label | `huaqiu-market` |
| Header | share link | `Submit artifact ↗` |
| Tab bar | tabs | `Discover` · `Installed` · `Share Artifact` · `My Submissions` |
| Tab bar | installed count | `Installed ({count})` |
| Tab bar | update badge | `{count} upd` |
| Tab bar | refresh action | `Check updates` |
| Discover | search placeholder | `Search plugins and skills, e.g. gerber, pcb-review, bom...` |
| Discover | type filter | `All` · `Plugins` · `Skills` |
| Discover | category first pill | `All` |
| Discover | card action | `Install` / `Update` / `Installed` |
| Discover | empty state | `No published artifacts match your filters.` |
| Detail | version label | `Version:` |
| Detail | install action | `Install v{version}` / `Update to v{version}` / `Installed v{version}` |
| Detail | install success | `{name} v{version} installed via native DSH plugin manager.` (plugin) / `{name} v{version} installed via atomic user-level skill swap.` (skill) |
| Detail | version history heading | `Version History` |
| Installed | manifest banner | `Tracked in installed.json · Last checked: {time}` |
| Installed | update all | `Update All ({count})` / `Updating All...` |
| Installed | card meta | `v{version} · Installed {date}` |
| Installed | card action | `Update to v{version}` / `Up to date` / `Remove` |
| Installed | remove toast | `Removed {name} and updated installed.json.` |
| Share | candidate label | `Select Locally Installed Artifact` |
| Share | candidate option | `[{TYPE}] {name} (local v{version})` |
| Share | fields | `Version (MAJOR.MINOR.PATCH)` · `Category` · `Short Description` · `License` · `Release Notes` |
| Share | submit button | `Package & Submit for Review` / `Submitting...` |
| Share | preview heading | `Auto-Packaged ZIP Preview` |
| Share | preview note | `` `huaqiu-market.json` is automatically injected at the ZIP root during packaging. `` |
| Share | validation errors | `Version must follow strict SemVer (MAJOR.MINOR.PATCH).` / `Version must be > {latest}.` |
| Share | submit toast | `Uploaded ({uploadId}) and submitted {name} v{version} for review.` |
| Submissions | meta line | `Submitted {date} · {category} · {license} · uploadId: {uploadId}` |
| Submissions | status labels | `Pending` / `Approved` / `Rejected` / `Withdrawn` |
| Submissions | rejection box | `Review feedback: {reason}` |
| Updates | check toast | `Reconciled installed.json — {count} update(s) available.` |
| Updates | update-all toast | `Updated {count} artifact(s) successfully.` |

The existing client's `src/client/locales.ts` holds the `zh`/`en` copy maps; new prototype strings must be added in both languages rather than hard-coded in components.

### 7.5 Error Handling

All major actions provide understandable, localized feedback. Technical details stay in logs (and may be shown in an expandable details area), never as raw stack traces.

| Condition | HTTP / code | User-facing message intent |
| --- | --- | --- |
| Authentication required / token invalid | `401 unauthorized` | Sign in required to publish/share; session expired — sign in again |
| Permission denied | `403 forbidden` | You cannot perform this action on this artifact |
| Artifact not found / withdrawn | `404 not_found` | This artifact/version is not available |
| Artifact name reserved for another publisher | `409 conflict` (`artifact_name_reserved`) | This name is already reserved or owned by another publisher |
| Version already submitted / under review | `409 conflict` (`version_pending`) | This version is already awaiting review; do not resubmit |
| Version already published | `409 conflict` (`version_published`) | This version is already published; submit a newer version |
| Version not greater than latest | `409 conflict` (`version_not_greater`) | Version must be greater than {latest} |
| Submission not rejected | `409 conflict` | Only rejected submissions can be resubmitted |
| Invalid package / unsafe archive | `422 unsupported_artifact` | The package is not a valid distributable artifact (details name the entry/field) |
| Manifest / metadata disagree | `422 artifact_mismatch` | Package identity/version/digest does not match the submission |
| Upload too large / invalid | `400 invalid_input` | File exceeds limit / invalid input |
| Rate limited | `429 rate_limited` | Too many requests; retry later |
| Unreachable marketplace / network failure | Host `503`, client `client_network` | Cannot reach the plugin market; retry |
| Download failed / integrity mismatch | Host install stage `download`/`verify` | Download or integrity verification failed; nothing was installed |
| Plugin compatibility failure | Host install stage `compatibility` | Requires DSH/manager version …; current is … |
| Plugin registration failed | Host install stage `register` | DSH could not register the plugin; previous version retained (if any) |
| Skill name conflict | Host skill install conflict | A skill with this name already exists locally and is not managed by the marketplace; resolve the conflict first |
| Skill swap failed | Host update stage | Update failed; the previous skill version was restored |
| Update failed | per-artifact result | Update failed for {name}: {reason}; other updates continue |
| Path traversal / symlink / duplicate entries | `422 unsupported_artifact` | Package contains unsafe paths or entries |
| Unauthenticated share attempt | Host `401`/`403` | 需要登录华秋账号才能提交插件 (sign-in required before sharing) |

### 7.6 Localization, Accessibility, Rendering

- Copy follows `<html lang>` (`zh`/`en` by default; re-render on host language change), as the existing client does.
- Icons are hand-written SVG glyphs or text; no dependency on private DSH client primitives is required for the marketplace UI.
- Controls have accessible names (labels/aria-labels), focus-visible styles, keyboard operation for tabs/modals/forms; status changes announced via `role="status"`/`aria-live` where practical.
- Markdown rendered safely; external links open in a new tab with `rel="noopener noreferrer"`.
- Respect `prefers-reduced-motion` (disable spinner/transition animations).

---

## 8. Backend Requirements

### 8.1 Runtime Shape and Module Boundaries

The backend remains a standalone modular monolith — one Next.js application, one PostgreSQL database, no message broker, no separate storage service. Keep the reference repository's structure and ownership split:

| Decision | Owner |
| --- | --- |
| What is approved and available | This service |
| What ships in a desktop installation | `hardware-engineering` DSH bundle |
| What is installed/enabled locally | DSH Plugin Manager / skill filesystem |

The marketplace stores metadata, workflow state, and audit — never artifact bytes in the application database, and never local DSH runtime state.

Module boundaries (service seam; routes import services, never repositories):

- `identity`: token → actor; roles resolved server-side from persisted user + bootstrap configuration.
- `catalog`: read model of approved artifacts and versions (public catalog).
- `submissions`: accept upload references, verify bytes, record submissions/resubmissions, owner submission reads.
- `review`: approve/reject/withdraw in transactions; audit trail.
- `distribution`: artifact URL policy, ZIP inspection, manifest/market-metadata validation.
- `infrastructure/database`: repository contract with Prisma (PostgreSQL) plus file-backed and in-memory adapters for development/tests.
- `infrastructure/datastream` (or object storage adapter): artifact upload/URL source seam.
- `lib`: config, errors, HTTP helpers, rate limits, semver, container.

### 8.2 Domain Model

The v2 model generalizes the reference repo's plugin-only schema to both artifact types. Names are indicative; behavior and auditability are required, exact table naming is flexible.

**Artifact**

```text
Artifact
- id                 immutable internal id
- type               plugin | skill
- name               artifact name (unique per type)
- ownerId            publisher user id
- displayName
- shortDescription
- longDescription?
- categoryId
- license            license id (MIT, Apache-2.0, ... Other)
- licenseName?       required when license = Other
- iconUrl?
- repositoryUrl?
- status             active | withdrawn
- latestPublishedVersion?
- createdAt
- updatedAt          updated when a version is published (server-generated)
UNIQUE (type, name)
```

**ArtifactVersion**

```text
ArtifactVersion
- id
- artifactId
- version            strict SemVer
- releaseNotes?
- packageUrl / artifactUrl (object storage URL; bound to upload record)
- packageSize
- sha512
- manifest           snapshot of package.json or skill frontmatter (+ market metadata)
- compatibility      { dsh?: string, minManagerVersion?: semver }
- source?            attribution snapshot
- status             pending | approved | rejected | withdrawn
- submittedAt
- publishedAt?
UNIQUE (artifactId, version)
```

**Upload**

```text
Upload
- id                 uploadId (server-generated, bound to ownerId)
- ownerId
- fileName
- artifactUrl
- sha512
- size
- kind               package | icon (if icons share the upload path)
- createdAt
```

**Submission / Review**

```text
Submission
- id
- artifactId? (null until linked/matched; initial submissions create the artifact row)
- versionId
- submitterId
- uploadId
- status             submitted | under_review | approved | rejected | withdrawn
- metadata           snapshot of displayName, descriptions, category, license, releaseNotes, compatibility, source
- createdAt / updatedAt

Review
- id
- submissionId
- reviewerId?
- decision           approve | reject | withdraw | request_changes
- comment?           rejection reason / review note
- createdAt
```

**Category**, **User**, **AuditEvent** follow the reference backend (`Category{id,name,description?,sortOrder,enabled}`, `User{externalId,displayName,...}`, `AuditEvent{actorId?,action,targetType,targetId,metadata?,createdAt}`). One user/identity system (the existing Huaqiu identity) — do not create a second independent identity system.

A pending initial submission reserves `(type, name)`; store the reservation with the submission/artifact draft so the rule in §5.4 can be enforced and expired/released.

### 8.3 API Conventions

- **Base path:** all routes live under `<marketBaseUrl>/api/v1` (the reference backend serves `/api/v1`; deployments set the public base URL; the legacy `/api/plugin` test-env API is not a compatibility target).
- **Format:** UTF-8 JSON; requests with bodies use `Content-Type: application/json` except uploads (`multipart/form-data`, file field `file`).
- **Authentication:** caller sends the Huaqiu session token in `X-Token` (or `Authorization: Bearer`? POC uses `X-Token`). The DSH Host attaches it; browser clients never talk to the marketplace directly. Because the platform token check may answer only "valid/invalid" without a user id, the Host may also send `X-Huaqiu-User` (user id from its own session) and optional `X-Huaqiu-Nickname`; the server must trust `X-Huaqiu-User` **only after** the token is validated, and must ignore it when an identity-resolving endpoint (`HUAQIU_IDENTITY_URL`) is configured. Browser admin portal may use an HttpOnly session cookie established at `/login`.
- **Authorization:** roles (contributor, reviewer, administrator) are computed server-side per request from persisted user/bootstrap config; client-supplied roles are ignored.
- **Success responses:** resource JSON directly (no wrapper envelope). `201` for creations; `200` otherwise.
- **Error responses:** non-2xx HTTP status with body
  ```json
  { "error": { "code": "invalid_input", "message": "human-readable sentence", "details": { "reason": "artifact_name_reserved" } } }
  ```
  Required `code` values: `invalid_input`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `unsupported_artifact`, `artifact_mismatch`, `rate_limited`, `internal`. `details.reason` carries a stable machine reason for conflicts (e.g. `artifact_name_reserved`, `version_pending`, `version_published`, `version_not_greater`, `submission_not_rejected`, `artifact_withdrawn`). Never expose stack traces or internal paths.
- **Timestamps:** ISO-8601 UTC strings (e.g. `2026-12-20T14:30:00.000Z`) on the v2 API; server-generated. (Legacy test-env APIs used millisecond integers; not part of v2.)
- **Pagination:** query `page` (1-based integer, default `1`) and `pageSize` (integer 1..100, default `20`); list responses `{ "items": [...], "page": 1, "pageSize": 20, "total": 0, "totalPages": 0 }`.
- **Path parameters:** artifact names are URL-encoded. For ID-addressed endpoints `{id}` is the opaque artifact id. (Where lookup by identity is convenient, `GET /api/v1/artifacts/by-name/{type}/{name}` may be offered; not required by the POC UI.)
- **Compatibility filters:** list query accepts `dsh` and `manager` semver values; a requirement the artifact does not declare is not a rejection; a prerelease runtime is admitted by a range that would accept its release. The listing summary includes the latest approved version's compatibility.

### 8.4 Public Catalog API

| Method | Endpoint | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/categories` | none | Enabled categories in display order |
| GET | `/api/v1/artifacts` | none | Search/list published artifacts |
| GET | `/api/v1/artifacts/{id}` | none | Artifact detail + published versions |
| GET | `/api/v1/artifacts/{id}/versions` | none | Published versions, newest first |
| GET | `/api/v1/artifacts/{id}/versions/{version}` | none | Installation metadata for one approved version |

`GET /api/v1/artifacts` query parameters:

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `type` | `all` \| `plugin` \| `skill` | `all` | Artifact type filter |
| `category` | category id | — | Category filter (enabled category id) |
| `q` | string ≤200 | — | Case-insensitive match on name, displayName, shortDescription, publisher name |
| `sort` | `updated` \| `name` \| `created` | `updated` | `updated` = recently updated first |
| `page` | integer ≥1 | 1 | Page number |
| `pageSize` | integer 1..100 | 20 | Page size |
| `dsh` | semver | — | Optional compatibility filter |
| `manager` | semver | — | Optional compatibility filter |

**ArtifactSummary** (`items[]`):

```json
{
  "id": "art_01J...",
  "type": "skill",
  "name": "pcb-review",
  "displayName": "PCB Design Review",
  "shortDescription": "Structured schematic & layout design review checklist with IPC-2221 rules.",
  "categoryId": "design-review",
  "license": "MIT",
  "iconUrl": null,
  "publisher": { "id": "u_1001", "name": "alex.chen" },
  "latestVersion": "1.2.0",
  "compatibility": { "dsh": ">=0.2.0", "minManagerVersion": "0.2.0" },
  "updatedAt": "2026-12-21T08:45:00.000Z"
}
```

**ArtifactDetail** (`GET /api/v1/artifacts/{id}`): all summary fields plus `longDescription`, `repositoryUrl`, `createdAt`, `status: "active"`, and `versions[]` where each version summary is:

```json
{
  "version": "1.2.0",
  "releaseNotes": "Added high-voltage creepage table and USB-C PD checks.",
  "publishedAt": "2026-12-21T08:45:00.000Z",
  "size": 430080,
  "compatibility": { "dsh": ">=0.2.0", "minManagerVersion": "0.2.0" }
}
```

Only approved versions of active artifacts are returned. Pending, rejected, and withdrawn versions are omitted; a withdrawn artifact or an artifact without any approved version answers `404 not_found`.

`GET /api/v1/artifacts/{id}/versions` returns `{ "id": "...", "type": "...", "name": "...", "items": [VersionSummary...] }` (the `items` shape matches above). `{version}` must be an exact approved version; otherwise `404 not_found`.

**InstallationMetadata** (`GET /api/v1/artifacts/{id}/versions/{version}`):

```json
{
  "id": "art_01J...",
  "type": "plugin",
  "name": "@huaqiu/gerber-exporter",
  "displayName": "Gerber Exporter",
  "version": "1.3.0",
  "description": "One-click Gerber, Excellon and IPC-2581 export.",
  "artifact": {
    "url": "https://file.eda.cn/artifacts/gerber-exporter-1.3.0.zip",
    "sha512": "<128 lowercase hex chars>",
    "size": 1887436
  },
  "compatibility": { "dsh": ">=0.2.0", "minManagerVersion": "0.2.0" },
  "manifest": { "name": "@huaqiu/gerber-exporter", "version": "1.3.0", "dsh": { "bundle": { "patch": "./cordis.patch.yml" } } },
  "market": { "schemaVersion": 1, "type": "plugin", "name": "@huaqiu/gerber-exporter", "version": "1.3.0" },
  "publishedAt": "2026-12-20T14:30:00.000Z"
}
```

`artifact.url` must be an immutable, version-specific URL; an unversioned "latest.zip" is never returned. This is the only response a client may install from.

### 8.5 Uploads and Publishing API

| Method | Endpoint | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/api/v1/uploads` | contributor | Upload artifact ZIP (multipart) → `uploadId` bound to caller |
| POST | `/api/v1/artifacts` | contributor | Create a new artifact submission |
| PATCH | `/api/v1/artifacts/{id}` | owner | Edit permitted descriptive metadata |
| POST | `/api/v1/artifacts/{id}/versions` | owner | Submit a new version |
| POST | `/api/v1/submissions/{id}/resubmit` | owner | Replace artifact of a rejected submission |
| GET | `/api/v1/me/artifacts` | contributor | List owned artifacts |
| GET | `/api/v1/me/submissions` | contributor | List own submissions |
| GET | `/api/v1/me/submissions/{id}` | owner/reviewer/admin | Submission detail + reviews |

**Upload** — `POST /api/v1/uploads`, multipart field `file` (ZIP), max 100 MB. Response `201`:

```json
{
  "id": "upl_01J...",
  "fileName": "pcb-review-1.2.0.zip",
  "artifact": { "url": "https://file.eda.cn/web1/upl_....zip", "sha512": "<hex>", "size": 430080 },
  "createdAt": "2026-12-22T16:40:00.000Z"
}
```

The response `id` is the `uploadId` used by submissions. Uploads are bound to the authenticated caller and can be referenced only by that caller (and only until bound to a submission/expired as configured). Upload history (`GET /api/v1/uploads?page=&pageSize=`) may be supported for the publisher; it is not required by the POC UI.

**Create submission** — `POST /api/v1/artifacts`:

```json
{
  "uploadId": "upl_01J...",
  "type": "skill",
  "name": "pcb-review",
  "version": "1.2.0",
  "displayName": "PCB Design Review",
  "shortDescription": "Structured schematic & layout design review checklist.",
  "longDescription": "### Overview\n...",
  "categoryId": "design-review",
  "license": "Apache-2.0",
  "repositoryUrl": "https://github.com/example/pcb-review",
  "releaseNotes": "Added high-voltage creepage table.",
  "manifest": { "name": "pcb-review", "description": "..." },
  "compatibility": { "dsh": ">=0.2.0" },
  "source": { "kind": "local", "reference": "pcb-review-1.2.0.zip" }
}
```

Rules:

- Accepts only `uploadId` for bytes — never `packageUrl`, `sha512`, or `artifactSize`. Backend looks up the upload, verifies it belongs to the caller and is unused (or is the one being resubmitted), re-fetches the artifact, recomputes SHA-512, checks size, inspects ZIP, validates `huaqiu-market.json` + `package.json`/`SKILL.md`, and checks `name`/`version`/`type` agreement with the submission.
- `manifest` is the client's snapshot claim; the backend compares it with what it reads from the archive and rejects disagreement. The archive is authoritative.
- Ownership: if `(type, name)` belongs to another user, `403 forbidden`; if reserved by another pending initial submission, `409 conflict` (`artifact_name_reserved`). If the artifact exists and is owned by the caller, a submission for a new version behaves as "publish new version" rules (`version` strictly greater than latest published).
- Ownership, state, and verification happen before persistence; a refused artifact leaves no rows behind.
- Response `201` is the **Submission** (§8.6 shape) with status `submitted`.

**PATCH metadata** — `PATCH /api/v1/artifacts/{id}` owner only; accepts only `shortDescription`, `longDescription`, `categoryId`, `license`, `licenseName`, `iconUrl`; does not change `latestPublishedVersion` or version history and needs no re-approval. Response is the updated artifact detail.

**New version** — `POST /api/v1/artifacts/{id}/versions`: body `{ uploadId, version, releaseNotes?, description?, manifest, compatibility?, source? }`. Owner only; same verification; `version` strict SemVer and strictly greater than the highest published version; refuses existing pending/approved version (`409` with `version_pending` / `version_published`) and non-greater version (`409` `version_not_greater`); public latest version remains unchanged until approval. Response `201` submission.

**Resubmit** — `POST /api/v1/submissions/{id}/resubmit`: only while submission status is `rejected` (else `409` `submission_not_rejected`); body `{ uploadId, releaseNotes? }` (new upload); identity/name/version must equal the original submission (resubmit cannot change name/version); re-verifies bytes; updates the submission's `uploadId`, returns status to `submitted`, preserves original `id` and prior reviews. Always pass `releaseNotes` explicitly on resubmit: absent leaves the existing submission release notes unchanged; an explicit empty string clears them. Response `200` submission.

### 8.6 Submission Views

Submission object returned by create/resubmit/get/list:

```json
{
  "id": "sub_01J...",
  "uploadId": "upl_01J...",
  "status": "submitted",
  "type": "plugin",
  "name": "@me/drc-badge",
  "version": "1.0.0",
  "shortDescription": "Shows live DRC error count in the DSH status bar.",
  "longDescription": null,
  "categoryId": "pcb-design",
  "license": "MIT",
  "licenseName": null,
  "releaseNotes": "First release.",
  "artifact": { "url": "https://file.eda.cn/...zip", "sha512": "<hex>", "size": 12345 },
  "submittedAt": "2026-12-18T11:10:00.000Z",
  "updatedAt": "2026-12-18T11:10:00.000Z",
  "publishedAt": null,
  "rejectionReason": "Missing usage instructions in README.",
  "reviews": [
    { "decision": "reject", "comment": "Missing usage instructions in README.", "reviewer": "admin", "createdAt": "2026-12-18T12:00:00.000Z" }
  ]
}
```

- `status` values: `submitted`, `under_review` (both displayed as Pending), `approved`, `rejected`, `withdrawn`. (Legacy prototype naming `pending` maps to `submitted`/`under_review`; UI groups them.)
- `rejectionReason` is the rejection reason when status is `rejected`, otherwise `null` (or last reason per backend policy; use the active rejection).
- `reviews[]` lists review history (`decision`: `approve|reject|withdraw|request_changes`, `comment`, `reviewer` name/null, `createdAt`).
- **`GET /api/v1/me/submissions`**: authenticated; query `status` (optional), `q` (optional; matches name/display name), `page`, `pageSize`; returns the caller's own submissions newest-first as a page of Submission objects.
- **`GET /api/v1/me/submissions/{id}`**: own submission, or any submission for reviewer/admin. Others' submissions answer `404`/`403`.
- **`GET /api/v1/me/artifacts`**: own artifacts list with latest version/status summaries (used by client to know which candidates belong to the user).

### 8.7 Administrator API

| Method | Endpoint | Role | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/admin/submissions` | reviewer/admin | Review queue; query `status`, `q`, `page`, `pageSize` |
| GET | `/api/v1/admin/submissions/{id}` | reviewer/admin | Submission detail + reviews |
| GET | `/api/v1/admin/submissions/{id}/artifact` | reviewer/admin | Download ZIP (attachment; digest re-verified before serving) |
| POST | `/api/v1/admin/submissions/{id}/approve` | reviewer/admin | Approve and publish (`{ comment? }`) |
| POST | `/api/v1/admin/submissions/{id}/reject` | reviewer/admin | Reject with required reason (`{ reason }`, 3..4000 chars) |
| POST | `/api/v1/admin/artifacts/{id}/withdraw` | admin | Withdraw artifact (`{ reason? }`) |
| POST | `/api/v1/admin/artifacts/{id}/versions/{version}/withdraw` | admin | Withdraw one version (`{ reason? }`) |
| POST | `/api/v1/admin/reservations/{type}/{name}/release` | admin | Release an abandoned initial name reservation (optional portal action) |

Approve in one transaction: version `APPROVED` with `publishedAt = now`, submission `APPROVED`, review row (`approve`, comment), audit row, artifact `latestPublishedVersion`/`updatedAt` updated; response submission. Reject: submission `REJECTED`, rejection reason stored as review comment, versions/submission remain unpublished; response submission. Both refuse invalid state transitions (`409`). Withdraw endpoints respond `{ name, type?, version?, status: "withdrawn" }` and are non-destructive.

### 8.8 Update Checking API

`POST /api/v1/artifacts/check-updates` (public or authenticated; no per-user data needed):

Request:

```json
{
  "artifacts": [
    { "type": "plugin", "name": "@huaqiu/gerber-exporter", "version": "1.2.0" },
    { "type": "skill", "name": "pcb-review", "version": "1.1.0" }
  ]
}
```

Response:

```json
{
  "updates": [
    {
      "type": "plugin",
      "name": "@huaqiu/gerber-exporter",
      "installedVersion": "1.2.0",
      "latestVersion": "1.3.0",
      "releaseNotes": "Added IPC-2581 Rev C export and improved drill sorting.",
      "publishedAt": "2026-12-20T14:30:00.000Z",
      "artifact": {
        "url": "https://file.eda.cn/artifacts/gerber-exporter-1.3.0.zip",
        "sha512": "<hex>",
        "size": 1887436
      },
      "compatibility": { "dsh": ">=0.2.0", "minManagerVersion": "0.2.0" }
    }
  ]
}
```

- Input limit: up to 500 artifacts per request (reject larger with `400 invalid_input`); malformed entries are ignored or rejected (`400`).
- Returns only entries whose latest **approved** version is strictly greater (SemVer) than the supplied installed version and whose artifact is **active** (not withdrawn). Unknown names, withdrawn artifacts, pending-only names, and incompatible versions are omitted (or flagged only if the API explicitly adds a reason; the POC returns only updates). No file download or hashing occurs.
- Bundling `artifact{url,sha512,size}` saves a detail call; clients still fetch installation metadata before install? Installation must use installation metadata (§8.4), but the check-updates response may serve list display; the client should re-fetch `GET /artifacts/{id}/versions/{latestVersion}` before installing to honor "a catalog listing is not installation authorization". The response may include `id` of the artifact for convenience.

### 8.9 Health

`GET /api/v1/health` (and the reference `/api/health`) reports service liveness and database reachability; `503` when a configured database is unreachable so a broken deployment cannot sit behind a healthy load balancer.

### 8.10 API Design Rules

- Consistent JSON structures; actionable error codes and messages; no stack traces on the wire.
- Authentication enforced on publishing, uploads, user-specific endpoints, and admin endpoints; administrator/reviewer authorization enforced on review and withdrawal endpoints; ownership enforced on version submission, resubmission, metadata edits, and artifact reads via `/me`.
- Immutable published versions: never update an `approved` version in place; version uniqueness is per `(artifactId, version)`.
- Pending/rejected/withdrawn artifacts/versions are invisible through public catalog endpoints.
- **Upload-to-submission binding:** `POST /api/v1/uploads` returns a server-generated `uploadId` bound to the authenticated user; `POST /api/v1/artifacts` and `POST /api/v1/artifacts/{id}/versions` accept only `uploadId` (never client-supplied `packageUrl`, `sha512`, or `artifactSize`). The backend verifies ownership and that the upload's artifact metadata agrees with the submission.
- **Withdrawn enforcement:** historical version metadata and downloads reject withdrawn artifacts/versions; short-lived signed download URLs rather than permanent public links where the storage supports it; admin artifact downloads re-verify the digest.
- **SemVer:** exact versions use SemVer 2.0.0; the POC publishing form requires `MAJOR.MINOR.PATCH` (the prototype's client validation is strict 3-part). The backend accepts exact SemVer including pre-release/build per the reference backend's parser, but UI publishing validation restricts to `MAJOR.MINOR.PATCH`; ranges are never accepted as versions. New versions must be strictly greater than the highest published version.
- **Icons:** optional; PNG, WebP, or SVG ≤256 KB. Render SVG only via `<img src="...">`, never inline DOM. Icon URLs must be served by the marketplace/storage or an allow-listed host.
- **URL policy for artifact retrieval** (server-side verification and client-side download) follows §9.5; no arbitrary URL fetching (SSRF guard).
- **Rate limiting:** token buckets by identity when authenticated and by client address otherwise; default submission limit 10/min and identity check 60/min (configurable); `429 rate_limited`.
- **Server-generated timestamps:** never trust client times.
- **No large archives in DB:** object storage holds ZIPs.

### 8.11 Permission Matrix

| Action | Anonymous | Contributor | Owner | Reviewer | Admin |
| --- | --- | --- | --- | --- | --- |
| List/view public catalog, categories, check updates | ✓ | ✓ | ✓ | ✓ | ✓ |
| Upload ZIP | — | ✓ | ✓ | ✓ | ✓ |
| Create artifact submission | — | ✓ | ✓ | ✓ | ✓ |
| Submit new version / resubmit / edit metadata | — | — | ✓ (own) | — | ✓* |
| Read own submissions | — | ✓ | ✓ | ✓ | ✓ |
| Read any submission / review queue | — | — | — | ✓ | ✓ |
| Approve / reject submission | — | — | — | ✓ | ✓ |
| Withdraw artifact / version | — | — | — | — | ✓ |
| Release abandoned reservation | — | — | — | — | ✓ |

`*` Administrators may be permitted administrative edits/overrides per backend policy; normal ownership rules apply otherwise.

### 8.12 Backend Configuration and Operations

Reference backend environment (from `src/lib/config.ts`; retained unless v2 adds fields):

| Variable | Default | Meaning |
| --- | --- | --- |
| `PUBLIC_BASE_URL` | `http://localhost:3090` | Public origin for absolute links |
| `DATABASE_URL` | — | PostgreSQL; when absent, file-backed store (`.data/marketplace-store.json`) or memory (`POC_STORE_FILE=off`) |
| `ARTIFACT_SOURCE` | `http` | `http` verifies submitted artifact URLs over network; `offline` refuses submissions |
| `ARTIFACT_ALLOWED_HOSTS` | `www.eda.cn,file.eda.cn,eda.cn` | Artifact host allow-list (`*.suffix` allowed) |
| `ARTIFACT_MAX_BYTES` | 100 MB | Max artifact size |
| `ARTIFACT_FETCH_TIMEOUT_MS` | 20000 | Fetch timeout |
| `ARCHIVE_MAX_ENTRIES` | 2000 | ZIP entry cap |
| `ARCHIVE_MAX_EXPANDED_BYTES` | 400 MB | Expanded size cap |
| `ARCHIVE_MAX_COMPRESSION_RATIO` | 200 | Per-entry compression ratio cap |
| `HUAQIU_VALIDATE_URL` | `https://www.eda.cn/api/token/validate` | Platform token validity check (`{code,result}`); HTTPS required in production |
| `HUAQIU_IDENTITY_URL` | — | Optional endpoint resolving token → user (`{userId, nickname?}`); preferred when present |
| `ALLOW_DEV_IDENTITY` | `0` | Local-only header/cookie identity fallback (`x-dev-user`); refused in production |
| `ADMIN_USER_IDS` / `REVIEWER_USER_IDS` | empty | Bootstrap role lists (comma-separated external user ids) |
| `POC_PASSWORD_LOGIN` | `1` | Demo portal account (`/login`, default `admin`/`huaqiu`); set `0` before any real exposure |
| `POC_ADMIN_USERNAME` / `POC_ADMIN_PASSWORD` | `admin`/`huaqiu` | POC sign-in credentials |
| `POC_STORE_FILE` | `.data/marketplace-store.json` | File-backed POC store when no database |
| `RATE_LIMIT_SUBMISSIONS_PER_MINUTE` / `RATE_LIMIT_IDENTITY_PER_MINUTE` | 10 / 60 | Rate limits |
| `LOG_LEVEL` | `info` | Log verbosity |

Operational notes from the reference architecture remain required:

- **Health** endpoint reports DB reachability; migrations run as a separate deploy step (`prisma migrate deploy`), never at boot.
- **Reverse proxy** supplies the public origin; `x-forwarded-for` is trusted only for rate-limit bucketing.
- **Identity fallback ordering:** token validation answers first; `ALLOW_DEV_IDENTITY` answers only when no token is present; a rejected token is never rescued by dev/cookie identity; production refuses plaintext `HUAQIU_VALIDATE_URL` and the dev flag.
- **Logs:** one JSON record per line with redaction of tokens, cookies, authorization headers, and digests; log upload start/complete/failure, submission creation, review decisions, downloads, install/update outcomes on client side, with artifact identifiers/context.

---

## 9. Package Validation and Distribution

### 9.1 Upload and Archive Validation

Validate uploaded archives server-side (and again client-side before extraction). At minimum:

- ZIP central directory parsed without extracting to disk on the server; archive readable; not encrypted; not ZIP64; supported compression methods only.
- `huaqiu-market.json` exists at archive root; `schemaVersion === 1`; `type` is `plugin` or `skill`; `name` and `version` valid.
- Standard manifest present: `package.json` for plugins; `<skill-name>/SKILL.md` for skills.
- Marketplace metadata agrees with the standard manifest (`package.json` name/version for plugin; `SKILL.md` frontmatter name and top-level directory for skill).
- Reject absolute paths, drive letters, `..` entries, path traversal, duplicate or conflicting normalized paths, unsafe symbolic links and other non-regular entries.
- Reject unreasonable archive size/expansion ratios, too many entries, or oversized expanded content (configurable limits; defaults in §8.12).
- Type-specific validation per §9.2.
- Plugin packages: exactly one package root established where `package.json` lives; entries outside it refused; declared bundle patch and entry point exist; forbidden content denied (`node_modules`, `.git`, `.env*`, `.npmrc`, `.yarnrc`, `.netrc`, `.plugin-manager`).
- Skill packages: exactly one top-level directory `<skill-name>/` containing `SKILL.md`; no extra top-level files/directories other than `huaqiu-market.json`; resources preserved; frontmatter `name` matches directory and `huaqiu-market.json`; `description` non-empty.
- ZIP path traversal and unsafe links must also be enforced during client extraction.

Validation must be type-specific where necessary. Do not build a generalized plugin execution or security analysis engine.

### 9.2 Integrity

- On upload/submission verification: compute and record SHA-512 and byte size in backend metadata; the client supplies a digest claim only as an assertion that the server checks against bytes; backend re-fetches the uploaded artifact and recomputes.
- Store checksum and size with version metadata; return them in download/installation metadata.
- On download (client): verify size and SHA-512 against expected values before extraction/installation. If verification fails, do not install and report integrity failure.
- Update checking itself must not download or hash packages.

### 9.3 Version Immutability

- Once published, a version is immutable: its artifact URL, SHA-512, size, and metadata snapshot never change; the database/service layer refuses in-place updates of an approved version (other than withdrawal) and enforces `(artifactId, version)` uniqueness.
- A publisher cannot upload a different ZIP under the same published version; a new release requires a strictly higher SemVer version.
- Retain previous published versions so clients can retrieve version details and install a selected previous version (unless withdrawn).
- A rejected or pending version is not public; the current published version remains available while a new version is pending.

### 9.4 Artifact URL and Distribution Policy

- Artifact URLs are HTTPS, default port, no embedded credentials, host on the configured allow-list (exact or `*.suffix`), resolving to a public address (SSRF guard; allow-list alone is not a guarantee). Loopback/http only in explicit local test configuration when the marketplace base itself is http.
- Every redirect hop is re-validated; at most 2 redirects; request timeouts and declared/streamed size caps enforced.
- Prefer short-lived signed URLs from object storage; never expose permanent public bucket links where signed URLs are available.
- The immutable URL identifies a version-specific artifact; an unversioned latest URL is never returned.

### 9.5 Administrator Download

Admin artifact download serves the exact verified bytes with `Content-Disposition: attachment`, re-checking the digest before streaming; only reviewers/admins may access it. Manual inspection is sufficient for the POC; approval is not a security guarantee.

---

## 10. DSH Client Architecture

The client is a DSH plugin with a Node Host half and a browser half; it stays small and uses DSH services. It currently exists as `packages/dsh-plugin-market` (`@huaqiu/dsh-plugin-market`, v0.8.26) and is evolved in place per §17.3.

### 10.1 Responsibilities and Boundaries

| Component | Owns | Must not |
| --- | --- | --- |
| **Marketplace UI** (browser) | Discover, Detail modal, Installed, Share Artifact, My Submissions; localization; toasts; update indicators; prototype layout | Touch filesystem, hold credentials/tokens, call the marketplace directly, know local paths or market base URL |
| **Host BFF routes** (Node) | Same-origin `/api/v1/huaqiu/plugin-market/*`; auth header attachment; validation of every response before renderer; orchestrating adapters | Make policy decisions that belong to DSH or the marketplace |
| **Marketplace API client** (Node) | Base URL configuration, `X-Token`/identity headers, catalog/detail/upload/submission/check-updates requests, error normalization | Expose the token or raw responses to the renderer |
| **Plugin adapter** (Node) | Reading plugin bundle metadata; packaging distributable plugins; calling `pluginManager` install/remove/enable; compatibility; reporting results | Write enabled state/profile manifests itself |
| **Skill adapter** (Node) | Reading skill dirs & frontmatter; packaging complete skill dirs; conflict detection across DSH skill roots; atomic install/update/remove; discovery is DSH's | Overwrite project/unmanaged skills; add a custom skill runtime |
| **Local state** (Node) | `<DSH_HOME>/plugin-market/installed.json`, artifact cache `packages/`, `staging/`, `pending-submissions.json`, optional `downloads/` | Duplicate DSH enabled state; store credentials; keep the only copy of an installed artifact |

### 10.2 DSH Integration Points

**Native slots.** The browser half registers exactly two DSH slots (no hooks into DSH's native Plugins page or `plugins.add.actions`; native Plugins page is disabled by default in the fork release):

- `main` keyed `plugin-market`: renders the Plugin Market workspace (header, tabs, active view).
- `sidebar.panellist` id `plugin-market`, `order: 1`: renders the sidebar row icon/label; DSH owns geometry/hover/pin/collapse/`aria-current`; the page CSS adds the active check mark scoped by `.hqpm-nav-icon`. The sidebar row also displays the update count badge (the client store shares `availableUpdates` with the sidebar component).
- Client injects: `@deepseek-ai/dsh-client-runtime`, `@deepseek-ai/dsh-client-ui-layout`, `@deepseek-ai/dsh-client-ui-sidebar` (informational prefetch edges). The Host uses structural ports (`PluginManagerPort`, etc.) so a different DSH build cannot break module loading.

**Plugin management.** The Host lazily obtains the DSH platform service `ctx.get('pluginManager')` (present on the Host regardless of native page availability). Methods used: `listBundles()`, `installBundle(spec, options)`, `removeBundle(name)`, `setBundleEnabled(name, enabled)`, and for the Add-plugin dialog `inspect(spec, options?)`, `registries()`. `ChangeResult` semantics: `application: 'applied' | 'restart-required' | 'overridden' | 'failed' | 'cancelled'`; failures carry `error.code`/`diagnostic` and possibly `incompatible`; `pendingBuilds` signals scripts blocked by pnpm that need explicit approval (`approvedBuilds` retry); `packageResult.output`/`logPath` carry details. Bundle `source` metadata (`registry`, `file:`, `link:`, git URL, etc.), `official`, `availability`, `installed`, `removable` inform eligibility and removal; `HIDDEN_BUNDLES` (DSH's own profile layers) are excluded from Installed lists. Installed plugin state (`enabled`, `installed`) is always read from DSH, never from `installed.json`.

**Skill filesystem.** DSH's skill provider scans roots one level deep: `$DSH_HOME/skills/<name>/SKILL.md`, `~/.agents/skills/<name>/SKILL.md`, project `.dsh/skills/<name>/SKILL.md` and `.agents/skills/<name>/SKILL.md`, plus custom directories and bundled skills. `DSH_HOME` defaults to `~/.dsh` (env `DSH_HOME`). `SKILL.md` requires YAML frontmatter with kebab-case `name` and `description` and optional fields (`whenToUse`, `metadata`, `disable-model-invocation`, `user-invocable`). The adapter writes only `$DSH_HOME/skills/<name>/` (and possibly migrates from own staging); DSH discovers changes (its provider watches roots and invalidates without restart). The client must inspect all roots/directories to detect conflicts before installing.

### 10.3 Host BFF Routes

All browser requests land on `PLUGIN_MARKET_ROUTE_PREFIX = /api/v1/huaqiu/plugin-market`; the Host registers a prefix route. Existing routes (v0.8.26):

| Method & path | Purpose |
| --- | --- |
| `GET /status` | Marketplace reachability, DSH/manager versions, auth status, home path summary |
| `GET /discover` | Catalog page decorated with `installState`, `installedVersion`, `compatible`, `eligibility`, warnings |
| `GET /installed` | Reconciliation-aware installed list from `pluginManager.listBundles()` + eligibility/submission info |
| `GET /plugins/{name}` | Detail joined with installed state/eligibility/submission |
| `GET /plugins/{name}/versions/{version}` | Installation metadata passthrough (validated) |
| `POST /install` | `{ name, version, enable? }` → verified install pipeline result |
| `POST /enable` | `{ name, enabled }` → `setBundleEnabled` result (`restartRequired`, detail) |
| `POST /uninstall` | `{ name }` → `removeBundle` + artifact cleanup |
| `GET /add/registries` | Install sources offered by `pluginManager.registries()` |
| `POST /add/inspect` | `{ spec, registry? }` → `pluginManager.inspect` summary/refusal |
| `POST /add/install` | `{ spec, registry?, enable?, approvedBuilds? }` → `pluginManager.installBundle` result |
| `POST /share/preview` | `{ name }` → Host-packaged artifact preview (files, excluded, digest, size) |
| `POST /share/submit` | `{ name, category?, displayName?, description?, releaseNotes?, reuseUpload? }` → upload (or pending reuse) + submission |
| `GET /submissions/{id}` | Own submission status |
| `POST /submissions/{id}/retry` | Retry pending submission with preserved upload context |

Required v2 additions (shapes per `src/shared/contracts.ts` concepts):

| Method & path | Purpose |
| --- | --- |
| `GET /updates` (or reuse `/discover` + check) | Run reconciliation + `POST /api/v1/artifacts/check-updates` → `{ updates: [...] }` |
| `GET /skills` / integrated into `GET /installed` | Include marketplace-managed skills (and local skill inventory for Share candidates) |
| `POST /install-skill` (or unified `POST /install` with `type`) | Skill download/verify/validate/conflict-check/atomic install |
| `POST /update` / `POST /update-all` | Server-orchestrated update pipeline? Or client calls install per artifact; expose per-artifact install/update results and a batch endpoint for per-artifact progress. The Host returns settled results; UI sequences Update All and collects per-artifact outcomes. |
| `POST /uninstall` extended for skill type | Removes marketplace-managed skill dir + entry |
| `POST /share/candidates` or `GET /share/candidates` | Eligible share candidates (managed + local artifacts) with reasons |
| `POST /share/preview` extended | Type-aware preview incl. `huaqiu-market.json` injection and skill layout |
| `GET /submissions` | Own submissions list (for My Submissions tab) |
| `POST /submissions/{id}/resubmit` | Corrected rejected submission upload + resubmit |

Every Host response is either a payload from `shared/contracts` or an `ErrorBody` `{ error: { code, message, params? } }`. The renderer sees identities, states, and human-readable reasons only — never paths, base URLs, or tokens.

### 10.4 Marketplace API Client and Configuration

- Configuration: `marketBaseUrl` (row config) / `HUAQIU_PLUGIN_MARKET_URL` env / default `https://www.eda.cn`. The API base is `<marketBaseUrl>/api/v1` (the existing client appends `/api/plugin` for the legacy test env; v2 changes the suffix to `/api/v1`). Accepting a base URL that already ends with `/api/v1` is recommended. Timeouts and archive/download limits are config per existing `config.ts` (`requestTimeoutMs`, `maxArtifactBytes`, `maxArchiveEntries`, `maxExpandedBytes`, `maxCompressionRatio`).
- Auth: the Host obtains the Huaqiu session token from the existing `ctx.huaqiuAuth` service; the token is attached to marketplace requests as `X-Token`; the Host supplies `X-Huaqiu-User`/`X-Huaqiu-Nickname` from the same session when the platform token check cannot resolve the user. No token is ever written to disk, logged, returned to the renderer, or embedded in manifests/URLs.
- Responses are validated against shared schemas before reaching the renderer; a drifted/unreachable marketplace fails at the boundary with a normalized `ApiError` and a localized warning.
- 401 from the marketplace (or missing session) is reported as sign-in-required; it must not sign the user out of DSH's Huaqiu session (the marketplace is one consumer, not the credential authority).

### 10.5 Local Storage Layout

All under `<DSH_HOME>` (resolved from profile context home → `DSH_HOME` → `~/.dsh`):

```text
<DSH_HOME>/
├── plugin-market/
│   ├── installed.json              # marketplace-managed artifacts (§6.5)
│   ├── pending-submissions.json    # uploaded-but-not-submitted retry state (no credentials)
│   ├── packages/<encoded-name>/<version>/   # immutable extracted plugin artifacts (cache)
│   ├── staging/<uuid>/             # extraction/staging during install (cleaned up)
│   └── downloads/                  # optional temporary/cached downloads
└── skills/
    ├── <skill-name>/               # user-level installed skills (marketplace- or user-managed)
    ├── .plugin-market-staging-<uuid>/   # skill install staging (same filesystem)
    └── .plugin-market-backup-<uuid>/    # skill update backup during atomic swap
```

- Do not store the only copy of an installed plugin or skill inside the marketplace cache; the actual installation lives through DSH (plugin bundle/dependency) or the skill directory. `packages/` is an artifact cache, safe to clean/redownload when DSH no longer references it.
- Encode package names to filesystem-safe directory names (`@scope/name` → `scope__name`); reject unusable names; validate version strings before path building.
- `pending-submissions.json` preserves `uploadId`, artifact URL/digest/size, name/version/metadata for retry; never tokens/cookies; written atomically; corrupt/absent treated as empty.
- Writes to `installed.json` and pending store are atomic (temp + rename).

### 10.6 Reconciliation and Update-Check Algorithm

```
on Installed tab load, workspace load, Check updates, and after any mutation:
  1. read installed.json (corrupt → treat as empty but preserve .bak)
  2. pluginList ← pluginManager.listBundles() (exclude HIDDEN_BUNDLES)
     skillDirs ← $DSH_HOME/skills entries (and managed records' existence)
  3. prune entries whose native artifact is missing:
       plugin: bundle absent or availability == 'missing'
       skill: directory or SKILL.md missing
     → remove from installed.json, record stale names (excluded from updates)
  4. installedIdentities = remaining installed.json entries (+ optionally local non-managed
     artifacts for display only if product chooses; not counted as updates)
  5. POST /api/v1/artifacts/check-updates { artifacts: [{type,name,version}...] }
  6. updates ← response.updates; set availableUpdates, lastCheckTime
  7. badge counts = updates.length; sidebar + tab + cards + Update All refresh
```

- Update checks send only identities and versions; never ZIP bytes or hashes.
- A stale entry is never offered an update; an artifact missing from the catalog (withdrawn/not public) is not offered an update and is shown as not installed/unknown in Discover.
- The catalog listing (`GET /discover`/`GET /artifacts`) and installed state are combined by `(type, name)` to derive each card's `Install`/`Update`/`Installed` state and `detail` state; the marketplace listing never overrides local installed facts.

### 10.7 Plugin Install / Update / Remove Pipeline (Host)

Pipeline (from `src/host/install-service.ts`, extended to v2):

```
metadata → compatibility → download → verify (size + SHA-512)
        → inspect (ZIP safety) → extract (staging) → validate manifest + huaqiu-market.json
        → register (pluginManager.installBundle file:<dir>) → enable/apply → record installed.json
```

- Each stage is separately reported (`InstallError.stage`) so the UI can say which step refused. Nothing extracts before the digest matches. Local validation repeats archive checks regardless of marketplace approval.
- Compatibility is judged against the running DSH version and this plugin's manager version, both from the version metadata and re-checked against `manifest.engines.dsh` inside the ZIP; a missing declaration imposes no requirement; a prerelease runtime is admitted by a range that would accept its release.
- Reuse of stored artifacts: bytes already on disk for the same immutable version may be reused to skip download/extraction, but a stored directory installs nothing until registration runs; requesting the already-installed version must not run the rollback that deletes its bytes (DSH answers `already-installed` / no-op). Roll back extracted artifact only when the registration attempt failed and the artifact is not the currently installed version.
- Registration is `pluginManager.installBundle('file:<extractedDir>', { enabled: true, saveExact: false })`; DSH handles profile dependency and enablement; `application: 'restart-required'` is surfaced as needing restart. On success write `installed.json` (type plugin, name, version, installedAt).
- Update is the same pipeline for the new version; DSH keeps the old version until the new registration applies; if registration fails, report failure and retain old record/version. Record `installed.json` only after success.
- Remove: `pluginManager.removeBundle(name)`; if refused (read-only/non-removable), keep record and explain; after confirmed removal, delete marketplace cache dir for that package and remove the `installed.json` entry. Never remove bundled/non-managed artifacts.
- Failures surface: error stage + message + detail in the response; UI shows failure banner and manual download link/instructions for plugin install failures (for the marketplace artifact URL).

### 10.8 Skill Install / Update / Remove Pipeline (Host)

- Install: download → verify → archive safety validation → skill shape/frontmatter validation → conflict scan across DSH roots → extract `<name>/` to same-filesystem staging → rename to `$DSH_HOME/skills/<name>/` → verify frontmatter at final path → record `installed.json`.
- Update: same download/validation; atomic swap: extract to staging → move existing `<name>/` to backup → rename staged into target → verify → delete backup on success; on failure restore backup (keep it if restore fails) and report; update `installed.json` only after success.
- Remove: only if recorded as marketplace-managed; delete `$DSH_HOME/skills/<name>/` only, verify removal, then remove `installed.json` entry. Never touch other roots or project skills.
- Conflict detection must run before extraction into the skill root and must not overwrite unmanaged skills; error shows the conflicting location/source type and how to resolve.
- DSH skill discovery happens natively after files land under a scanned root; no runtime registration call is needed.

### 10.9 Share Packaging Pipeline and Eligibility

- Candidates: computed by the Host from native inventory + `installed.json` + skill roots; each candidate carries `{ type, name, version, displayName?, shortDescription, categoryId, license, files?, eligible, reasonCode? }`. Renderer shows only labels/reasons, no paths.
- Plugin packaging (Host): resolve the bundle's package directory via DSH's installed package resolution; walk pruned trees; apply `selectDistributablePluginFiles` policy; refuse escaping symlinks/non-regular files; build deterministic ZIP; inject `huaqiu-market.json` at root; compute SHA-512 and size; return preview `{ name, type, version, files, excluded, warnings, sha512, byteSize, notices }`.
- Skill packaging (Host): resolve the skill directory (user-level root), include complete directory under `<name>/`, inject `huaqiu-market.json` at root, deterministic ZIP, digest.
- History/preview caching: preview can be regenerated; share submit uploads artifact bytes via `POST /api/v1/uploads` then creates/resubmits submission. On upload success but submission failure, persist `pending-submissions.json` (`uploadId`, artifact url/digest/size, metadata); retry posts the submission with the same `uploadId`/`reuseUpload` to avoid duplicates.
- Eligibility policy table is in §4.7; the existing strict "registry only" classification is relaxed in v2 for marketplace-managed and validated local packages/skills as specified there.
- Duplicate guard: if a version's last known submission is `submitted`, `under_review`, or `approved`, show status and do not re-upload/re-submit; if server still reports duplicate after local state loss, look up own submissions and recover status.

### 10.10 Add Plugin Dialog (Separate DSH Capability)

Per the fork release decision, the marketplace does **not** hook DSH's native Plugins page or its Add-plugin menu. The client package already provides an **Add plugin** dialog mirroring DSH's official dialog, backed by `pluginManager.inspect`/`registries`/`installBundle` via Host routes `/add/registries`, `/add/inspect`, `/add/install`:

- Form: package name / GitHub URL / local path; collapsible guide (`dsh-plugin-whale-pet` example); install-source picker (default registry, other configured registries, custom `http(s)://`); safety note; Enter submits, Esc closes when not busy.
- Inspect → accepted summary / refused problem under the field; install with `enable: false` → Installed screen with **Enable now** (`POST /enable`), or Failed screen with code-mapped message, output tail, and pending-build-scripts card ("Allow these scripts and retry" → `approvedBuilds`).
- This dialog is independent of the marketplace tabs and may remain in the header/action area; it uses only DSH's live `pluginManager` and does not depend on the native Plugins page being enabled.

---

## 11. Security and Permissions

Required controls for the POC (no generalized security platform):

- Authentication for uploads, publishing, submissions, and user-specific endpoints; the marketplace server validates the Huaqiu token and resolves identity (preferring `HUAQIU_IDENTITY_URL`; `X-Huaqiu-User` is trusted only after token validation where only a boolean check exists).
- Server-side ownership validation for versions, resubmissions, and metadata edits; name reservation enforced for pending initial submissions; permanent binding after approval.
- Server-side `uploadId` ownership binding; submissions accept no client URLs/digests; artifact bytes are fetched under the URL policy and re-verified.
- Administrator/reviewer role validation server-side on review/withdrawal; roles never accepted from clients; bootstrap lists configured via env.
- ZIP path traversal protection, symlink/non-regular rejection, duplicate/conflict path rejection, expansion limits, entry-count limits, encryption/ZIP64/compression restrictions; no extraction of untrusted archives on the server.
- Integrity verification of downloads before extraction/installation; immutable published releases.
- Short-lived signed download URLs where storage supports; allow-list + public-address DNS check + redirect re-validation for artifact URLs.
- Safe Markdown rendering; SVG icons rendered only via `<img src>` (never inline DOM/scripts).
- Restricted access to pending/rejected/withdrawn artifacts and other users' submissions.
- Local packaging/extraction safety: prune unrelated folders, refuse escaping symlinks/non-regular files, write only to marketplace-managed paths, never follow attacker-controlled paths out of the store/skill roots; atomic manifest writes.
- Credentials never appear in the renderer, logs, toasts, manifest files, installed.json, pending-submissions.json, or URLs.
- The existing DSH runtime remains responsible for plugin and skill execution behavior. The marketplace does not execute uploaded code during review. The administrator's manual review is a publishing approval step, not a sandbox or runtime security guarantee.

---

## 12. Non-Functional Requirements

### 12.1 Simplicity

The POC should be straightforward to deploy and operate. Prefer existing project infrastructure and dependencies (Next.js, Prisma/PostgreSQL or file-backed store, DSH plugin slots, existing upload/package utilities). No microservices or unnecessary abstractions.

### 12.2 Reliability

- Failed uploads must not create published artifacts.
- Failed submissions must be retryable without duplicate uploads/submissions (pending context, idempotent duplicate guards).
- Failed downloads or integrity mismatches must not corrupt installed artifacts.
- Skill installs/updates swap atomically and preserve backups on failure; plugin updates rely on DSH rollback and retain the previous working installation where supported.
- Failed updates must not be recorded as successful; Update All isolates failures per artifact.
- Published versions remain immutable; `installed.json` is only written after native confirmation and reconciled on load.
- Corrupt local state files are tolerated without destroying user data.

### 12.3 Performance

- Catalog browsing uses pagination (`page`/`pageSize`), server-side filtering, and debounced search.
- Update checks send only artifact identities/versions and perform no downloads/hashing.
- ZIPs are distributed through object storage; local packaging is deterministic and bounded by configured limits.
- Debounced search and non-blocking refresh keep the workspace responsive; long installs show progress/busy state and disable duplicate actions.

### 12.4 Observability

Log important operations with useful identifiers and without credentials:

- Upload started/completed/failed; submission created; resubmission; review approved/rejected; artifact/version withdrawn; artifact downloaded (admin and client); installation succeeded/failed (on Host); update check/update succeeded/failed (on client); reconciliation prune events.

Logs are JSON lines with redaction of tokens/cookies/authorization headers/digests (server); client toasts show human-readable errors, technical detail stays in logs/details areas.

---

## 13. Out of Scope

Explicitly excluded from this POC:

- npm registry integration, GitHub repository installation, Git-based artifact synchronization, dependency installation/resolution.
- Plugin execution sandbox, custom skill runtime, automated security scanning platform, automated publisher verification.
- Ratings, reviews, comments, discussions, social sharing, recommendation algorithms, complex analytics.
- Payment/monetization, subscription management, cross-device installation synchronization, remote deletion of installed artifacts.
- Background automatic updates (all updates are user-initiated).
- Multi-stage enterprise approval workflows; pre-release SemVer channels as a publishing feature (the underlying parser may accept exact SemVer, but the POC UI publishes `MAJOR.MINOR.PATCH` only).
- Embedding administrator review inside the DSH client (portal only for the POC).

These may be considered after the end-to-end marketplace behavior is validated.

---

## 14. Acceptance Criteria

The POC is complete when the following scenarios work end to end.

### A. Public discovery

- [ ] A user can open the Plugin Market from the DSH sidebar; the workspace opens on Discover.
- [ ] The user can browse published plugins and published skills, search by keyword (name/short description/publisher), filter by type (`All`/`Plugins`/`Skills`) and by category pills served by `GET /categories`.
- [ ] Cards show name, type glyph/icon, publisher, latest version, short description, category, license, and correct `Install`/`Update`/`Installed` state.
- [ ] Pending, rejected, and withdrawn artifacts/versions are not publicly visible; empty state copy matches the prototype.
- [ ] Artifact detail opens as a modal showing required metadata, long description, version selector, install/update control, feedback, and version history with release notes.
- [ ] Pagination/incremental loading works without duplicates; sorting defaults to recently updated.

### B. Plugin installation

- [ ] A user can install a published plugin (latest or selected version) from the card or detail view.
- [ ] The Host fetches installation metadata, checks compatibility, downloads, verifies SHA-512/size, validates ZIP safety and manifest/`huaqiu-market.json` agreement before extraction.
- [ ] The plugin is registered/enabled through DSH's native plugin manager; the marketplace does not write profile enabled state itself.
- [ ] `installed.json` records `{type:"plugin", name, version, installedAt}` only after DSH confirms (applied or restart-required).
- [ ] Installation errors show the failing stage/reason, do not mark the artifact installed, and provide the direct artifact download link and manual-install guidance. A `restart-required` result is reported clearly.
- [ ] Installing an already-installed version does not delete the active artifact bytes; rollback removes only newly extracted failed artifacts.

### C. Skill installation

- [ ] A user can install a published skill from the card or detail view.
- [ ] The ZIP is validated (single `<name>/SKILL.md`, resources, `huaqiu-market.json`) and preserves the complete skill directory.
- [ ] Only `<skill-name>/` is extracted into `$DSH_HOME/skills/<skill-name>/`; `huaqiu-market.json` is not copied into the runtime skill directory.
- [ ] DSH's native skill discovery sees the installed skill (`<root>/<name>/SKILL.md` with valid frontmatter `name`/`description`).
- [ ] A local or project-level skill with the same name is detected before installation and is never silently overwritten; the user sees a conflict message.
- [ ] `installed.json` records the skill version after verified installation.
- [ ] Removing a marketplace-managed skill deletes only its directory and updates `installed.json`; non-managed/project skills cannot be removed.

### D. Publishing

- [ ] A user can share a locally installed plugin and a locally installed skill via the Share Artifact tab; candidate selector lists eligible candidates and refuses ineligible ones with reasons.
- [ ] The client packages the complete artifact (plugin policy or full skill directory), injects `huaqiu-market.json` at the ZIP root without modifying the local installation, and shows the live ZIP/JSON preview.
- [ ] Form fields prefill from local metadata; strict SemVer and "version > latest published" validation prevent invalid submissions with the prototype's messages.
- [ ] The ZIP is uploaded (`POST /uploads`) and bound to the caller via `uploadId`; the submission references only `uploadId`.
- [ ] A submission is created with pending status (`submitted`); the UI switches to My Submissions and shows the new row; duplicate clicks/repeated submissions are prevented.
- [ ] Only the owner can submit a new version or edit metadata; initial pending submission reserves `(type, name)` against other users (`409` `artifact_name_reserved`).
- [ ] If upload succeeds but submission fails, retry context is preserved in `pending-submissions.json` (no credentials) and retry does not create duplicate uploads/submissions.

### E. Version management

- [ ] The backend rejects invalid SemVer and non-`MAJOR.MINOR.PATCH` UI submissions; versions not greater than the highest published version are rejected with a readable message.
- [ ] A published version cannot be replaced; immutable fields never change.
- [ ] The current published version remains available while a new version is pending.
- [ ] Rejected submissions display their rejection reason to the owner; a corrected upload can be resubmitted retaining the submission id and review history.
- [ ] Metadata edits via `PATCH /artifacts/{id}` update permitted fields without creating a version or changing `latestPublishedVersion`.

### F. Administrator review

- [ ] An administrator/reviewer can view the pending queue in the admin portal with all required fields and review history.
- [ ] An administrator can download the submitted ZIP (attachment; digest re-verified) and inspect it.
- [ ] An administrator can approve a submission, publishing the version transactionally with review/audit records; the version appears in the public catalog and as an available update.
- [ ] An administrator can reject a submission only with a reason; the version remains unpublished and the reason is visible to the publisher.
- [ ] Non-privileged users cannot call review/withdraw endpoints or access the admin portal queue (`403`).
- [ ] Withdrawing an artifact or version removes it from the catalog, update offers, and historical downloads while preserving rows; existing installations are not deleted.

### G. Update management

- [ ] The client reconciles and reads `installed.json` on Installed load and update checks.
- [ ] Stale entries (removed outside the marketplace) are pruned and excluded from update badges.
- [ ] `POST /artifacts/check-updates` sends only identities/versions, performs no downloads/hashing, and returns only newer eligible active versions.
- [ ] The sidebar and Installed tab display the available update count; no badge at zero; badges refresh after operations.
- [ ] A user can update one artifact; skill updates swap atomically and restore the previous version on failure; failed plugin updates retain the previous working installation and are not recorded.
- [ ] A user can Update All; failures are isolated per artifact with per-artifact progress and a final summary; successful updates remain successful; `installed.json` updates only after each success.
- [ ] No background auto-update occurs.

### H. Artifact lifecycle

- [ ] A publisher can view their own artifacts and submissions; other users' artifacts/submissions are not accessible.
- [ ] A publisher cannot modify another user's artifact or submit a version for it.
- [ ] An administrator can withdraw an artifact or one version; withdrawn artifacts cannot be installed, downloaded via historical version routes, or offered as updates.
- [ ] Existing installations are not silently deleted by withdrawal.

### I. Prototype fidelity and client UX

- [ ] The workspace implements the prototype's V2 end-user structure: header, four tabs (`Discover`, `Installed (N)`, `Share Artifact`, `My Submissions`), `Check updates`, `Submit artifact ↗`, sidebar entry with update badge, detail modal, toasts.
- [ ] Copy matches §7.4 in English (and equivalent `zh` copy), including empty states, validation errors, and per-state labels.
- [ ] The Add plugin dialog (separate DSH capability) still works through `pluginManager` and does not depend on DSH's native Plugins page.
- [ ] Existing client test suites and new v2 tests pass; `tsc`/build are clean; the rebuilt bundles load in DSH (renderer never receives credentials or paths).

---

## 15. Recommended Implementation Order

Implementation follows user journeys; do not build all backend infrastructure first.

### Phase 0 — Baseline reconciliation (small, prerequisite)

- Decide the v2 API base prefix `/api/v1` and update the client marketplace adapter from the legacy `/api/plugin` envelope (`X-Token`, `{code,result}`, ms timestamps) to the v2 plain-JSON API (`{error}` envelope, ISO timestamps) or a thin compatibility layer during transition.
- Convert the backend `Plugin`/`PluginVersion` model and routes to the generic artifact model (`type` in `{plugin,skill}`; `(type, name)` uniqueness) with a data migration for existing plugin rows; migrate categories to the v2 category table/list; add `GET /categories`.
- Add `POST /uploads` (bound uploads) and switch submission inputs to `uploadId`; add `huaqiu-market.json` validation (plugin + skill) alongside existing `package.json` checks; add `GET /me/submissions`, `GET /me/artifacts`, `PATCH /artifacts/{id}`, `resubmit`, `check-updates`, admin download endpoint as needed.
- Add skill packaging validation and review flows to the backend; keep existing archive/URL safety rules.

**Exit condition:** Both a plugin and a skill submission can be verified, reviewed, approved, and listed by the v2 API; existing plugin catalog/install flows still work.

### Phase 1 — End-to-End Marketplace Foundation

Goal: one artifact of each type discoverable, downloadable, and installable.

- Implement public catalog APIs (`/artifacts`, `/artifacts/{id}`, versions, installation metadata, `/categories`) with pagination/filters.
- Implement upload binding and signed/allow-listed artifact distribution.
- Client: v2 API adapter; Discover tab per prototype (search, type, category, cards, detail modal); install plugin via native pluginManager; install skill into `$DSH_HOME/skills` with conflict detection; `installed.json` recording and reconciliation.
- Client: Installed tab per prototype with Remove; `installed.json` pruning.

**Exit condition:** An approved plugin and an approved skill can both be discovered, inspected (detail), and installed from DSH, and appear in Installed; removal works per type.

### Phase 2 — Publishing and Review

Goal: let users contribute artifacts.

- Client: Share Artifact tab per prototype; share candidates/eligibility; deterministic packaging with `huaqiu-market.json` injection; preview; form validation; upload + submission; pending-submissions retry; My Submissions tab with statuses/rejection feedback/resubmit.
- Backend: ownership, strict SemVer, `huaqiu-market.json` + manifest/version checks, upload binding, duplicate/name-reservation rules, review approve/reject/resubmit transactions, metadata edit endpoint, admin portal queue/download/decision pages.
- Submission history and review/audit records.

**Exit condition:** A user can share a plugin and a skill, see pending status; an administrator can download, approve/reject, and an approved artifact appears in the public catalog.

### Phase 3 — Version Updates

Goal: complete the artifact lifecycle.

- Backend: `POST /artifacts/check-updates`; new-version submission rules.
- Client: update check + reconciliation; sidebar/tab/card/Installed update indicators; single update (plugin + atomic skill swap); Update All with per-artifact results; `Check updates` and last-checked display.
- Handle failed updates, conflicts, and rollback paths.

**Exit condition:** A publisher can submit a newer version, get it approved, and existing users can update the installed artifact individually or via Update All with per-artifact results.

### Phase 4 — Stabilization

- Verify ZIP validation, ownership, `uploadId` binding, permissions, version immutability, withdrawal behavior (including historical downloads).
- Test interrupted uploads/downloads, plugin/skill conflicts, atomic skill rollback/restore, update failures/retry, Update All isolation.
- Verify all §14 acceptance criteria in a repeatable test environment (backend unit/integration + client unit/jsdom tests with stubbed Host/marketplace; live test-env verification optional and separate).
- Review localization, accessibility, reduced motion, safe Markdown/icon rendering.

**Exit condition:** All acceptance criteria pass repeatably in the test environment.

---

## 16. Reference Implementations and Source Evidence

| Reference | Location | What this PRD takes from it |
| --- | --- | --- |
| V2 end-user prototype | `/Users/admin/code/huaqiu-plugin-market-prototype/app.tsx` (commit `8f31016`) | UI structure, copy, fixture relationships, state logic for cards/detail/installed/share/submissions/update badge |
| Marketplace backend | `/Users/admin/code/huaqiu-plugin-market` (`docs/architecture.md`, `docs/api/openapi.yaml`, `src/modules/*`, `prisma/schema.prisma`, `tests/*`) | Verification-before-persistence pipeline, ownership/state ordering, identity model (`x-user-token`, `x-huaqiu-user`, `HUAQIU_IDENTITY_URL`), archive/URL safety, transactional review/withdrawal, admin portal, error codes, config, testing adapters |
| DSH client plugin | `/Users/admin/code/dsh-pcb-eda/packages/dsh-plugin-market` (`README.md`, `src/client/*`, `src/host/*`, `src/shared/contracts.ts`, tests) | Native slot registrations, Host BFF route boundary, install pipeline/stages, deterministic packaging policy, share eligibility, pending submission retry, add-plugin dialog, localization approach |
| DSH Harness | `/Users/admin/code/deepseek-harness` (`packages/boot/plugin-manager`, `packages/skill/skill-filesystem`, `packages/util/home-paths`, `packages/client/ui-plugin-manager`, `packages/skill/skill`) | `pluginManager` Remote API and `ChangeResult`, plugin/skill formats, `DSH_HOME` default, skill roots and frontmatter rules, native slots and plugin page behavior |
| Awesome DSH Plugin | `/Users/admin/code/dsh-plugin/awesome-dsh-plugin` | Ecosystem category taxonomy (AGI architecture, UI, models/providers, memory, tools, workflow/automation, plugin markets, skills, etc.), `dsh plugin add` install convention, format-1 index precedent (out of scope to integrate) |
| DSH Market | `/Users/admin/code/dsh-plugin/dsh-market` | Discover/Installed/Updates UX baseline: one-click update/all, "What changed" release notes, update indicator on existing entries, automatic checks off by default |
| DSH Plugin Manager | `/Users/admin/code/dsh-plugin/dsh-plugin-manager` | Plugin list/toggle/notes management conventions; reinforces using official plugin manager for plugin lifecycle |
| DSH Web Skill Explorer | `/Users/admin/code/dsh-plugin/dsh-web/packages/dsh-skill-explorer` | Skill sources grouping (`system bundled / project .dsh/skills / project .agents/skills / custom / user ~/.dsh/skills / user ~/.agents/skills / runtime`), standard SKILL.md creation, pure GUI over DSH discovery (no skill runtime changes) |
| DSH Plugin Hub | `/Users/admin/code/dsh-plugin/dsh-plugin-hub` | Submission/discovery community portal precedent; not used as backend |
| Legacy test-env user API | `/Users/admin/code/dsh-pcb-eda/docs/reports/huaqiu-plugin-market-api.md` | Concrete evidence for upload-history/uploadId/resubmit semantics and field pitfalls; not a compatibility contract |
| Update UI/UX baseline | `/Users/admin/code/dsh-pcb-eda/docs/reports/plugin-update-ui-ux-baseline.md` | Lessons on update/badge clarity (avoid stale-count ambiguity, decision-first update UI) |
| Plugin management evaluation | `/Users/admin/code/dsh-pcb-eda/docs/reports/plugin-management-evaluation-huaqiu-dsh-desktop.md` | Confirms official Host `pluginManager` is available in Desktop while native Plugins page UI is disabled in the fork; client must not depend on the native page |

Links mirrored from the original PRD: `Huaqiu-Electronics/huaqiu-plugin-market`, `Huaqiu-Electronics/dsh-pcb-eda/tree/main/packages/dsh-plugin-market`, `Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/dsh-plugin-utils/src/huaqiu-upload.ts`, `Huaqiu-Electronics/deepseek-harness`, `awesome-dsh-plugin/awesome-dsh-plugin`, `dsh-market/dsh-market`, `zhu1090093659/dsh-web/tree/main/packages/dsh-skill-explorer`.

---

## 17. Current Baseline and Required Deltas

This section records exactly how the three reference repositories map to this PRD and what remains to implement.

### 17.1 Prototype baseline (`huaqiu-plugin-market-prototype`)

- Single-file React + Tailwind app (1,237 lines, Vite build) using `lucide-react` icons; fixtures: 6 artifacts (3 plugins, 3 skills), 3 installed records (2 with available updates → sidebar badge 2), 2 local unmanaged Share candidates, 3 submissions (pending/rejected/approved); categories list 12 ids; licenses 9.
- All behavior is in-memory with `setTimeout` simulations for install/update/share; no API calls. Treat fixture data and simulated delays as illustrative; the behaviors, layout, labels, and states are requirements (§4, §7).
- End-user scope only; no admin review UI in the prototype (admin is the backend portal per §1.1/§4.11).
- Fields to map when wiring to the API: prototype artifact `latestPublishedVersion` → API `latestVersion`; `publisher` string → API `publisher.name`; `versions[].size` → API `VersionSummary.size`; `categoryId` → API `categoryId`; prototype submission `artifactType`/`artifactName`/`reviewReason`/`status: pending` → API `type`/`name`/`rejectionReason`/`status: submitted|under_review`; prototype installed `{type,name,version,installedAt}` → `installed.json` artifacts (§6.5).
- `huaqiu-market.json` generation shown in the preview panel is the required client packaging behavior; the prototype's `.replace('@','').replace('/','-')` filename convention is illustrative of the flattening rule (`@scope/name` → `scope-name-<version>.zip`).

### 17.2 Backend baseline (`huaqiu-plugin-market`) and required changes

Current implementation (as reviewed):

- Next.js App Router modular monolith; Prisma schema with `Plugin`, `PluginVersion`, `Submission`, `Review`, `AuditEvent`, `User`; PostgreSQL with file-backed (`.data/marketplace-store.json`) and in-memory (`POC_STORE_FILE=off`) adapters when `DATABASE_URL` is absent.
- Routes under `/api/v1`: `GET /plugins` (query `page`, `pageSize`, `q`, `category` enum pcb/schematic/library/manufacturing/workflow/other, `sort`, `dsh`, `manager`), `GET /plugins/{name}`, `GET /plugins/{name}/versions`, `GET /plugins/{name}/versions/{version}`, `POST /submissions` (body includes `artifactUrl`, `sha512`, `artifactSize`, `manifest`, metadata), `GET /submissions/{id}`, `POST /submissions/{id}/resubmit`, `GET /admin/submissions`, `GET /admin/submissions/{id}`, `POST /admin/submissions/{id}/approve`, `POST /admin/submissions/{id}/reject`, `POST /admin/plugins/{name}/withdraw`, `POST /admin/plugins/{name}/versions/{version}/withdraw`, `GET /api/health`. Admin portal at `/admin/submissions` with POC login (`admin`/`huaqiu`).
- Identity: `x-user-token` validated against `HUAQIU_VALIDATE_URL` (`{code,result}` boolean) plus `x-huaqiu-user` assertion (or `HUAQIU_IDENTITY_URL` resolving user), roles resolved server-side from persisted user + `ADMIN_USER_IDS`/`REVIEWER_USER_IDS`.
- Verification: `artifactUrl` is fetched under URL policy (`ARTIFACT_ALLOWED_HOSTS`, HTTPS/public-address/DNS/redirect checks), digest+size verified, ZIP inspected without extraction, single package root, `package.json` re-read and compared with submission, forbidden entries denied; review approve/reject transactional; published versions immutable; withdrawal non-destructive. No skill support; no `huaqiu-market.json`; no uploads-binding endpoint; no check-updates endpoint; no `/me/*` endpoints; no `PATCH` metadata endpoint; no category table/API; no `installed.json` (client-side); tests: 152 per README.

Required v2 changes (delta):

| # | Change | Requirement |
| --- | --- | --- |
| B1 | Generalize artifact model | Artifact `type` (`plugin`|`skill`) with unique `(type,name)`; versions/submissions generic; migrate existing plugin rows; keep review/audit transactional semantics. |
| B2 | Skill validation | Accept skill packages: root `huaqiu-market.json` + single `<name>/SKILL.md` + resources; frontmatter validation; forbid extra roots; extract never on server; verify via ZIP inspection. |
| B3 | `huaqiu-market.json` | Validate presence, `schemaVersion`, `type`, `name`, `version`; agreement with `package.json` (plugin) or `SKILL.md` (skill) and with submission claims. |
| B4 | Upload binding | Add `POST /api/v1/uploads` (multipart `file`, 100 MB cap, bound to caller, stored object URL/digest/size, optional `GET /api/v1/uploads`); submissions accept `uploadId` only; resubmit accepts new `uploadId`. |
| B5 | API v2 routes | Rename/generalize to `/api/v1/artifacts...` per §8.4–§8.8; add `/categories`, `check-updates`, `/me/artifacts`, `/me/submissions`, `/me/submissions/{id}`, `PATCH /artifacts/{id}`, `/admin/submissions/{id}/artifact` download endpoint, `/admin/artifacts/.../withdraw`; keep `/api/v1/health` (and `/api/health` if convenient). |
| B6 | Categories | Replace fixed 6-value enum with category table/list and `GET /categories`; migrate legacy values per §6.1 mapping; allow skill/plugin shared categories; support `Other` license/`licenseName` fields. |
| B7 | Submission metadata | Replace `Plugin`-specific fields with artifact metadata per §8.5; support `shortDescription`/`longDescription`, `license`, `licenseName`, `repositoryUrl`, `iconUrl`, `displayName`, `releaseNotes`, compatibility defaulting from `engines.dsh`, source attribution. |
| B8 | Submission fields/names | Wire statuses `submitted|under_review|approved|rejected|withdrawn`; submission view fields per §8.6 (`type`, `name`, `uploadId`, `rejectionReason`, `reviews`); ensure prototype-facing names are available. |
| B9 | Name reservation | Enforce pending initial reservation against other users (`409` `artifact_name_reserved`), release/expiry window, permanent binding after first approval; keep ownership check before artifact verification. |
| B10 | Version rules | Strict SemVer versions; new version strictly greater than highest published; reject duplicates regardless of state with reason codes; resubmit preserves id/reviews. |
| B11 | Update checking | `POST /api/v1/artifacts/check-updates` per §8.8 returning only newer active approved versions; no fetch/hash. |
| B12 | Auth headers | Support `X-Token` (and/or existing `x-user-token`) plus `X-Huaqiu-User` fallback after token validation; keep `HUAQIU_IDENTITY_URL` preferred; keep role resolution server-side; keep dev/POC login behavior for local portal. |
| B13 | Error codes/reasons | Standard error envelope §8.3 with `details.reason` for conflict reasons; keep existing codes (`invalid_input`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `unsupported_artifact`, `artifact_mismatch`, `rate_limited`, `internal`). |
| B14 | OpenAPI/docs/tests | Update `docs/api/openapi.yaml`, architecture/README, add tests for skills, uploads, `huaqiu-market.json`, reservation, check-updates, metadata edit, resubmit, withdraw, and v2 naming. |

### 17.3 Client baseline (`packages/dsh-plugin-market`) and required changes

Current implementation (v0.8.26, 149 tests passing; rebuilt bundles per previous round):

- Browser: single workspace registered in `main` (`plugin-market`) and sidebar row `sidebar.panellist`; two tabs (`Installed`, `Discover`) + Share dialog + Add plugin dialog; `src/client/{app.tsx,add-dialog.tsx,api.ts,locales.ts,styles.ts,icons.tsx,index.tsx}`; locales `zh`/`en`; `zh`/`en` copy keys cover current v1 UI.
- Host: `src/index.ts` wires marketplace service with `marketplace-client.ts`, `install-service.ts` (staged pipeline + `pluginManager.installBundle` + store), `lifecycle.ts`, `eligibility.ts`, `package-service.ts` (deterministic packaging via `@huaqiu/dsh-plugin-utils/huaqiu-upload`), `share` logic, `pending.ts`, `store.ts` (home layout with `packages/`, `staging/`, `pending-submissions.json`), `add-service.ts` + `routes.ts` (current route table in §10.3), `auth.ts` (Huaqiu session token).
- Marketplace adapter (`marketplace-client.ts`) currently speaks the legacy test-env `/api/plugin` API: `{code, result}` envelope, `X-Token`, millisecond timestamps (`updateTime`, `createTime`, `submittedAt`), plugin-only `/plugins` catalog, `/uploads` and `/submissions` with `uploadId`, `/submissions/{id}/resubmit`. The client reasons in a plugin-only model (`InstalledPlugin`, `MarketPluginSummary`, `SharePreview`, `DiscoverItem`).
- Packaging/injection: deterministic ZIPs with `selectDistributablePluginFiles`; no `huaqiu-market.json` injection yet; share preview returns files/excluded/digest; share submit uploads via `/uploads` then submits with `uploadId`; pending retry preserved.
- Eligibility: plugin only, currently only `registry` source shareable; `link:`, `file:`, git, bundled/official, unknown refused with reason sentences.
- No `installed.json` yet (uses DSH `listBundles` only, plus last submission from marketplace); no update-check endpoint/state; no sidebar update badge; no skill support; no Share Artifact tab (has modal), no My Submissions tab.

Required v2 changes (delta):

| # | Change | Requirement |
| --- | --- | --- |
| C1 | Workspace layout per prototype | Tabs `Discover`, `Installed (N)`, `Share Artifact`, `My Submissions`; header with `Submit artifact ↗` and `Check updates`; Artifact Detail modal; sidebar update badge; copy/localization per §7.4. |
| C2 | Artifact model + API v2 | Extend shared contracts to artifacts (`type`, `latestVersion`, `publisher{id,name}`, versions with `size`, `artifact` metadata, submissions); switch adapter to `/api/v1` plain JSON/ISO timestamps; update Zod/structural validation. |
| C3 | Skills end-to-end | Skill catalog/detail/install/update/remove adapter; installed view includes skills; share candidates include skills; packaging includes `<name>/` + `huaqiu-market.json`; conflict detection & atomic swap; `installed.json` entries for skills. |
| C4 | `installed.json` + reconciliation | Implement §6.5 schema, atomic writes, prune stale entries, merge with DSH native state; Installed banner last-checked; reconcile on load/update check. |
| C5 | Update management | `check-updates` Host route + UI state; update count badge (sidebar + tab + cards); per-artifact Update/Update to vX + Update All (with per-artifact results, failure isolation); no background auto-update. |
| C6 | Packaging & preview | Inject `huaqiu-market.json` into plugin and skill share ZIPs; type-aware ZIP preview (tree + JSON) and upload; validate/agree version; extend `share/preview` and `share/submit` contracts. |
| C7 | My Submissions & resubmit | `GET /submissions` (own list) + detail/reviews; My Submissions tab per prototype with status pills, feedback box, uploadId meta; resubmit rejected; duplicate guards. |
| C8 | Share eligibility policy | Relax registry-only rule per §4.7 table (marketplace-managed, validated local packages, user-level local skills eligible; link/git/bundled/unknown/project skill refused with reasons); candidates endpoint. |
| C9 | Detail modal & status logic | Selected-version install/update/installed/downgrade states, feedback banner with manual download link on failure, version history, long description safe rendering. |
| C10 | Host route additions | `/updates`, `/share/candidates` (or `GET`), `/submissions`, `/submissions/{id}/resubmit`, skill install/uninstall/update routes; keep existing routes for Add plugin dialog; update renderer/host contracts. |
| C11 | Tests/docs | Update `test/client.test.tsx`, `service.test.ts`, `routes.test.ts`, `share`, `install-service`, `eligibility`, `add-service` suites; add skill/installed.json/update-check/share-preview-huaqiu-market/submissions tests; update README; rebuild `lib/client.js` and `lib/index.mjs`; restart DSH required. |

### 17.4 DSH harness facts the client must preserve

- `pluginManager` Host service methods and result semantics (§10.2); `ChangeResult.application` values; `pendingBuilds`/`approvedBuilds`; `ManagementFailure` error codes (`already-installed`, `incompatible-version`, `not-bundle`, etc.) mapped to failed results.
- `HIDDEN_BUNDLES` handling for Installed lists (`@deepseek-ai/dsh-base`, `dsh-web-app`, `dsh-headless`, `dsh-sdk-app`, `dsh-acp-app`, `dsh-sdk-minimal`, `dsh-experimental-terminal-bundle`, `dsh-experimental-tool-worktree`, etc. — mirror the harness list).
- `DSH_HOME` default `~/.dsh` (profile context home → `DSH_HOME` → `~/.dsh`); skills roots and one-level discovery; frontmatter parsing; skill watching/invalidation is DSH's own.
- Native slots: `main`, `sidebar.panellist`; client `inject` list (`dsh-client-runtime`, `dsh-client-ui-layout`, `dsh-client-ui-sidebar`); no native Plugins page hooks.
- DSH package/build conventions: `dsh.bundle.patch`, `dsh.client` (`platform: "web"`, `inject`), `exports` for `.` and `./client`, tsdown build outputs `lib/client.js` + `lib/index.mjs`.

### 17.5 Ecosystem references — what was adopted vs rejected

- **Adopted:** community category ideas (hardware + general groups; backend-driven category list); Discover/Installed/Updates separation with explicit release notes; one-click update/all with failure isolation and update indicators on the sidebar/tab; skill source grouping for conflict detection; the principle that skill management is a pure GUI over DSH's filesystem discovery (no new runtime).
- **Rejected for this POC:** npm registry installation and dependency resolution; Git/GitHub install sources in the marketplace (DSH's Add plugin dialog already accepts package specs separately); ratings/comments/social; AI search/recommendations; favorites/bookmarks; automatic background update checks; format-1 plugin index integration (a separate DSH capability, not this marketplace's catalog).
- **Boundary reminder:** DSH's own Discover/Plugins pages and plugin index are distinct surfaces; this marketplace owns its approved catalog, its own tabs, and the native plugin/skill lifecycle underneath.

### 17.6 Consolidated delta checklist

1. Backend: generic artifacts (plugin+skill), uploads binding, `huaqiu-market.json`, categories API, v2 routes, `/me/*`, check-updates, admin download, reservation, error reasons, docs/tests (§17.2 B1–B14).
2. Client Host: skills adapter/atomic swap, `installed.json` reconciliation, update-check/Update All, v2 API adapter, share candidates/packaging/preview with `huaqiu-market.json`, submissions list/resubmit, new routes/contracts (§17.3 C1–C11).
3. Client browser: prototype V2 four-tab workspace, detail modal, update badge, localization/copy, toasts (§17.3 C1, C9; §7).
4. Prototype: no functional changes required; it is the UI reference (fixtures only).
5. DSH: no harness changes required; reuse native `pluginManager` and skill discovery as-is.

---

## 18. Final Product Definition

The POC is successful when it demonstrates one unified marketplace experience for two standard DSH artifact types. A user should be able to:

1. Discover a plugin or skill (search, type, category) and view its details and versions.
2. Install it into DSH through DSH's native mechanism (plugin manager or skill directory).
3. Use it through the existing DSH mechanisms (no marketplace runtime).
4. See what is installed, remove it, check for updates, and update one or all artifacts.
5. Share an installed artifact (plugin or skill), with automatic packaging and `huaqiu-market.json` injection.
6. Submit a newer version and view their submission history and review feedback.
7. Have an administrator review, download, approve or reject the submission, and withdraw artifacts when needed.
8. Update installed artifacts through the marketplace after approval.

The backend and client are free to evolve together to achieve this behavior. **The marketplace owns publishing, discovery, distribution, approval, and update coordination. DSH owns native plugin management and skill discovery.** Keep that boundary clear, deliver the complete workflow, and avoid building infrastructure that the POC does not need.

---

## Appendix A. Field Mapping (Prototype ↔ API ↔ Local State)

| Prototype / UI concept | v2 API field | `installed.json` / local | Notes |
| --- | --- | --- | --- |
| artifact `id` | `ArtifactSummary.id` | optional `artifactId` | Opaque server id; UI key can use `(type,name)` |
| `type` (`plugin`/`skill`) | `type` | `type` | First-class artifact type |
| `name` | `name` | `name` | Business identity with `type` |
| display name (card uses `name`) | `displayName` | `displayName?` (product choice) | Metadata; prototype card title uses `name` |
| `shortDescription` | `shortDescription` | via catalog / manifest | Required on publish |
| `longDescription` | `longDescription` | — | Safe Markdown |
| `categoryId` | `categoryId` | — | Category id from `/categories` |
| `license` | `license` (+ `licenseName?`) | — | From fixed list; `Other` carries name |
| `publisher` (string) | `publisher.name` | — | API also carries `publisher.id` |
| `latestPublishedVersion` | `latestVersion` | compared to `version` | Latest approved version |
| `status` (`active`) | artifact status (public only) | — | Withdrawn invisible publicly |
| `updatedAt` | `updatedAt` | — | Server-generated |
| `versions[].version` | `versions[].version` | — | Published versions |
| `versions[].releaseNotes` | `versions[].releaseNotes` | — | Version release notes |
| `versions[].publishedAt` | `versions[].publishedAt` | — | ISO timestamp |
| `versions[].size` | `versions[].size` | — | Bytes; detail option `vX (size)` formatted |
| — | `versions[].compatibility` | — | `{dsh?, minManagerVersion?}` |
| installed `version` | — | `version` | From local manifest after reconcile |
| installed `installedAt` | — | `installedAt` | ISO timestamp |
| submission `id` | `Submission.id` | `pending-submissions.json` context | Server id |
| submission `uploadId` | `Submission.uploadId` | pending context `uploadId` | `POST /uploads` result `id` |
| submission `artifactType` | `Submission.type` | pending context | — |
| submission `artifactName` | `Submission.name` | pending context | — |
| submission `status` `pending` | `status: submitted` / `under_review` | pending context/submission | UI groups as Pending |
| submission `reviewReason` | `Submission.rejectionReason` (and latest reject review comment) | — | Shown in feedback box |
| submission `reviews[].createTime` | `reviews[].createdAt` | — | ISO timestamp |
| — | `reviews[].decision` (`approve`/`reject`/`withdraw`/`request_changes`) | — | History display |
| Share candidate files list | packaging preview `files` | — | From Host packaging policy |
| `huaqiu-market.json` | `market` in installation metadata; validated in archive | — | Root of uploaded ZIP; not installed for skills |
| update badge count | `check-updates.updates.length` | derived | Only newer active approved versions |
| `Check updates` last-checked time | — | computed client state | Displayed in Installed banner |

---

## Appendix B. Summary of Prototype Fixtures (for UI development)

- **Artifacts (6):** plugins `@huaqiu/gerber-exporter` (v1.3.0, manufacturing, Apache-2.0), `@community/bom-cost-sync` (v2.1.0, bom, MIT), `@dsh/impedance-calc` (v1.4.2, pcb-layout, MIT); skills `pcb-review` (v1.2.0, design-review, MIT), `dfm-checklist` (v1.0.0, dfm, BSD-3-Clause), `datasheet-extractor` (v1.1.0, component-mgmt, Apache-2.0). Versions carry `version`, `publishedAt`, `releaseNotes`, `size`; artifacts carry `longDescription` Markdown.
- **Installed (3):** `@huaqiu/gerber-exporter` v1.2.0, `pcb-review` v1.1.0, `@community/bom-cost-sync` v2.1.0 → two updates available (sidebar badge 2; Installed tab `2 upd`).
- **Local unmanaged share candidates (2):** plugin `@me/spice-quick-plot` v1.0.0 (schematic, MIT; files `package.json`, `dist/index.js`, `README.md`); skill `emi-precheck` v0.9.0 (design-review, Apache-2.0; files `emi-precheck/SKILL.md`, `emi-precheck/scripts/loop_check.py`, `emi-precheck/references/rules.md`).
- **Submissions (3):** `emi-precheck` skill v1.0.0 pending (`upl_8f92a1c4`); `@me/drc-badge` plugin v1.0.0 rejected with reason (`upl_2b44d9e1`); `@me/bom-diff-view` plugin v1.1.0 approved (`upl_4d19a0f8`).
- These fixture values are for demos/tests; the API contract uses opaque ids and server-generated timestamps.

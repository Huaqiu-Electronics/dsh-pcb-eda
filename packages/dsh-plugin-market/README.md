# @huaqiu/dsh-plugin-market

The Huaqiu Plugin Market for DSH: a panel inside the main workspace with a row
in DSH's own sidebar. It lets a person **discover** approved plugins and skills,
**install** them into DSH (plugins through the native `pluginManager`, skills
through DSH's native skill filesystem), manage and **update** what the
marketplace installed, and **share** local artifacts for review.

It is one bundle row in `@huaqiu/hardware-engineering`, so a desktop installation
ships it without any first-launch work.

## Workspace UI

The page lives in DSH's native slots rather than in an overlay:

- `main` keyed `plugin-market` renders the full page in the center column when
  the panel is selected. Discover, Installed, Share Artifact and My Submissions
  are views of one component tree sharing selection, query and busy state.
- `sidebar.panellist` id `plugin-market` contributes the sidebar row. DSH owns
  its geometry, hover, pin, collapse rail and `aria-current` state; the page's
  stylesheet only decorates the panel icon and adds the update count badge,
  which appears only when updates are available.
- **Add plugin** stays as this plugin's own dialog mirroring DSH's official one
  (package name, GitHub URL or local path → inspect → install → installed/failed,
  with the example guide, install source, script approval and **Enable now**).
  The Host drives it through DSH's live `pluginManager` service (`inspect`,
  `registries`, `installBundle`), so it behaves the same without depending on
  the native Plugins page.
- Copy follows `<html lang>` (`zh`/`en`) and re-renders on host language changes.
- The page is styled from `--dsw-alias-*` tokens with dark-theme overrides, so
  it follows DSH's light/dark theme and the `dsh-huaqiu-workbench-themes` palette.

### Tabs

- **Discover** searches the public catalog (300 ms debounce), filters by type
  (All / Plugins / Skills) and by backend-driven category pills, sorts by
  recently updated and paginates with *Load more*. Cards show Install / Update /
  Installed state matched by `(type, name)`. Catalog errors are non-blocking.
- **Artifact Detail Modal** shows metadata, long description, a version selector,
  version history and release notes. Installation uses the **selected version**,
  not a hard-coded latest, and a direct-download / manual-install fallback is
  offered alongside stage-specific feedback.
- **Installed (N)** lists every plugin and skill DSH reports for the profile:
  in-profile plugins (DSH and Huaqiu builtin bundles excluded) and the skills
  from DSH's skill registry, read through the default agent-preset scope so
  user-level filesystem skills are included. `installed.json` only enriches the
  artifacts the marketplace installed itself — installed version, install time,
  latest version/Update, Remove and pending submission; unmanaged local plugins
  and skills stay visible without those actions. Skills with no declared
  version show no version tag. A single-row toolbar holds the Plugins/Skills
  segmented control, search, a custom source dropdown, and a Grid/List view
  switcher; grid cards use an overflow menu plus an enable/disable switch, and
  clicking a card opens a slide-over details drawer. Remove always goes through
  a confirmation modal. "Last checked" sits inline next to Check updates and
  Update All rather than in a banner, and the panel shows last
  reconciliation/check time.
- **Share Artifact** lists local share candidates, prefills metadata, validates
  versions, collects category, license, release notes and optional metadata, and
  renders a live ZIP tree preview including the injected `huaqiu-market.json`.
  Nothing is uploaded until the user explicitly confirms publishing.
- **My Submissions** lists the user's own submissions with status (submitted,
  under review, approved, rejected, withdrawn), submission time, version,
  metadata, upload id and rejection feedback. Withdrawn and rejected submissions
  are read-only in the history (no retry/resubmit action); interrupted uploads
  can still be retried from `pending-submissions.json`. Pending or approved
  versions cannot be edited or replaced.

## What it owns — and what it does not

| decision | owner |
| --- | --- |
| what is approved and available | the Huaqiu marketplace (`huaqiu-plugin-market`) |
| what plugins are installed and enabled | DSH's plugin manager (the profile manifest) |
| what skills exist on disk | DSH's native skill filesystem (`$DSH_HOME/skills`) |
| what the marketplace installed and when | this plugin (`installed.json`) |

The plugin records only what it installed; it never writes DSH profile manifests
or enabled state, and it only treats a skill directory as managed when the
ownership marker it wrote is still present.

## Install

```powershell
dsh plugin --profile web add @huaqiu/dsh-plugin-market
```

Restart the Web profile. Remove it with:

```powershell
dsh plugin --profile web remove @huaqiu/dsh-plugin-market
```

## Configuration

| key | default | meaning |
| --- | --- | --- |
| `marketBaseUrl` | `http://www.fdatasheets.com` | the chiplet-rest origin; the API lives under `{origin}/api/v1` |
| `requestTimeoutMs` | `20000` | deadline per marketplace request and per download |
| `maxArtifactBytes` | `104857600` | largest artifact accepted (100 MB) |
| `maxArchiveEntries` | `2000` | entry-count ceiling for an archive |
| `maxExpandedBytes` | `419430400` | expanded-size ceiling (400 MB) |
| `maxCompressionRatio` | `200` | per-entry compression-ratio ceiling |

Environment fallback: `HUAQIU_PLUGIN_MARKET_URL`.

`marketBaseUrl` accepts either the origin or a URL that already ends in
`/api/v1`. There is no allow-list and no scheme restriction for the marketplace
or for artifact URLs: `http`, a foreign host, a loopback address or a bare IP are
all usable. The operator picks the deployment and the artifact location; DSH
does not refuse an artifact because of where its bytes come from. Size, timeout,
digest, manifest and archive-structure checks still apply.

## Local storage

```text
<DSH_HOME>/plugin-market/
├── installed.json             marketplace-managed artifacts (schemaVersion 1)
├── pending-submissions.json   uploads that have not become submissions yet
├── packages/<encoded>/<ver>/  verified extracted plugin packages
├── staging/<uuid>/            extraction staging and atomic skill swaps
└── downloads/                 transient download buffer
```

`DSH_HOME` resolves in order: profile context home, `DSH_HOME`, `~/.dsh`.

- `installed.json` is written atomically, keeps unique `(type, name)` entries,
  backs up corrupt files (`.corrupt-<timestamp>`) instead of discarding them, and
  never overwrites an unknown schema version. Entries are recorded only after a
  native installation succeeds and removed only after confirmed removal.
- Skills are installed under `$DSH_HOME/skills/<skill-name>/`. A Host-managed
  marker (`.huaqiu-market.json`) identifies marketplace ownership; the marker is
  excluded from share packaging and is not required by DSH for skill discovery.
  Before updating or removing a skill the marker is verified; if it is absent or
  inconsistent the operation is refused with a management conflict.

## Host routes

All browser traffic lands on the same-origin prefix
`/api/v1/huaqiu/plugin-market`; the renderer never calls the marketplace and
never touches the filesystem.

| Method | Route | Purpose |
|---|---|---|
| GET | `/status` | Host and marketplace status, update summary |
| GET | `/categories` | Backend category list |
| GET | `/discover` | Catalog page with local installed state |
| GET | `/artifacts/:id` | Artifact detail |
| GET | `/artifacts/:id/versions/:version` | Version-specific installation metadata |
| GET | `/installed` | Reconciled installed list |
| POST | `/install` | Install a plugin or skill version |
| POST | `/update` | Update one artifact |
| POST | `/update-all` | Update all eligible artifacts |
| POST | `/uninstall` | Remove a managed artifact |
| POST | `/updates/check` | Reconcile and check for updates |
| GET | `/share/candidates` | Shareable local artifacts with reason codes |
| POST | `/share/preview` | Build the deterministic package and preview |
| POST | `/share/submit` | Upload and submit (or resubmit rejected) |
| GET | `/submissions` | Own submission list |
| GET | `/submissions/:id` | Own submission detail |
| POST | `/submissions/:id/resubmit` | Resubmit a rejected submission |
| POST | `/submissions/:id/retry` | Retry an interrupted upload/submission |
| GET | `/add/registries` | Registries for the Add plugin dialog |
| POST | `/add/inspect` | Inspect an Add plugin spec |
| POST | `/add/install` | Install via the native plugin manager |
| POST | `/enable` | Enable/disable a plugin through the plugin manager |

Every request is validated against shared Zod schemas and failures return a
typed `ErrorBody`.

## Install pipeline

Installation never uses npm, Git or a plugin index. The source is the ZIP URL
the marketplace names for one **approved version** through the version-specific
installation-metadata endpoint; catalog metadata alone is never installed from.
Each step is reported separately so a failure says where it happened:

```
metadata → compatibility → download → verify → inspect → extract → validate → register
```

- **Nothing extracts before the digest matches.** A missing SHA-512 is a refusal,
  not a skip, and the size must match too.
- **Compatibility is judged on this Host's own versions** where the artifact
  declares `compatibility.dsh` / `minManagerVersion`; a silent requirement is
  not a refusal, and a prerelease runtime is admitted by a range that would
  accept its release.
- **Marketplace approval does not excuse local validation.** The archive is
  re-checked here: absolute paths, traversal, duplicate names, symlinks, roots,
  entry counts, expanded size and compression ratios. Marketplace metadata
  (`huaqiu-market.json`) must agree with the archive identity and version.

### Plugin installer

Plugins are installed through the native manager:

```ts
pluginManager.installBundle(`file:${packageDirectory}`, { enabled: true, saveExact: false })
```

`applied` and `restart-required` both count as success, and restart-required is
reported clearly. The plugin never writes DSH profile manifests or enabled
state. Where a failure cannot be proven to leave the previous version intact,
the actual outcome is reported rather than claiming a rollback.

### Safe plugin update

The community [dsh-market](https://github.com/dsh-market/dsh-market) prefers
the native Harness `updateBundle` for supported registry updates. The
Harness version used here accepts registry package versions only, while this
market installs digest-verified ZIP artifacts from local `file:` directories.
We therefore use the existing native install/remove APIs for this workflow,
with an explicit rollback preflight before changing an installed bundle.

- Read the current native package's source, exact version and enabled state;
  the marketplace ledger alone is not authoritative.
- Verify that the old local package and its bundle patch still exist and
  match that version. A manually installed local directory can be restored
  from its original source, even if the marketplace cache has no old version.
  If a local recovery source cannot be verified (for example a registry or
  Git install without a verified local source), leave the existing plugin
  unchanged and report the refusal instead of guessing a replacement. Use
  native registry updates for registry-to-registry upgrades.
- On the HMR `already-installed` refusal, remove the old bundle only after
  the recovery check. Preserve its enabled state in the replacement.
- If removal or installation refuses, is cancelled, or throws, inspect the
  actual native state. Recover the original selection or reinstall the old
  source, removing a known partially installed replacement first if necessary.
  Verify the restored version and enabled state. The market only records a
  new installed version on success; a failed update does not delete files
  that may still be referenced by the manager.
- Show whether the old plugin was preserved, restored, or recovery could
  not be confirmed. This handles returned and thrown operational failures;
  it is not a durable crash-recovery journal.

### Skill installer

Skills are installed into `$DSH_HOME/skills/<skill-name>/` only after:

1. Download and digest verification.
2. ZIP safety inspection.
3. Skill shape and `SKILL.md` frontmatter validation.
4. Scanning all DSH skill roots (user, project and agents roots) for name
   conflicts; unmanaged or project-level collisions are refused.
5. Extraction into same-filesystem staging.
6. Writing the marketplace ownership marker.
7. Renaming the directory into place and verifying the final directory and
   frontmatter.
8. Updating `installed.json`.

`huaqiu-market.json` is not copied into the runtime skill directory.

### Atomic skill update

The new version is extracted and validated in staging; the current directory is
moved to a backup path, the new directory moved into place, and the
installation verified before the backup is removed. On failure the backup is
restored; if restoration fails the backup is preserved and a detailed failure is
returned. `installed.json` keeps the old version on failure.

### Remove

- Plugins: call native `pluginManager.removeBundle(name)`, confirm removal, clean
  marketplace cache, remove the manifest entry.
- Skills: verify the ownership marker, delete only
  `$DSH_HOME/skills/<name>/`, verify removal, remove the manifest entry.

Bundled, project-level and unmanaged artifacts are never removed.

## Reconciliation and updates

Reconciliation compares `installed.json` with `pluginManager.listBundles()` and
the marketplace-marked skill directories. It prunes confirmed stale entries,
never claims ownership from a matching name alone, preserves corrupt local state
for recovery and writes repaired manifests atomically. It runs on workspace
load, Installed tab load, explicit update checks and after install, update and
removal.

`checkUpdates()` reconciles, sends the marketplace ID list for installed entries
with an ID, and compares the returned latest versions with local versions. Entries
without an ID are skipped. It updates shared Host state and returns the count and
last-check time. `updateAll()` runs independent per-artifact updates and never aborts the
batch because one fails. There are no background update timers.

## Share workflow

Candidates include marketplace-managed plugins, validated local user plugins,
marketplace-managed skills and valid user-level local skills. Skills come from
DSH's own skill catalog (the same scoped `ctx.skills.list()` the web UI reads),
so user-level roots (`$DSH_HOME/skills`, `~/.agents/skills`) are shareable while
project-level skills, DSH-bundled skills, host-configured custom roots and
plugin-registered runtime skills are inventoried but refused. Development
`link:` packages, Git installations, bundled/official packages, unknown plugin
sources, project-level skills and skills with invalid frontmatter are refused
with explicit reason codes and localized messages.

- **Plugin packaging** reuses `selectDistributablePluginFiles()` from
  `@huaqiu/dsh-plugin-utils`, prunes forbidden directories, refuses escaping
  symlinks and non-regular files, and never modifies the local installation.
- **Skill packaging** ships the complete skill directory plus the root
  `huaqiu-market.json`, excluding the ownership marker.
- **ZIP output is deterministic**: sorted names, fixed timestamps, STORE
  compression, safe relative paths, SHA-512 and byte size in the preview.
- **Upload** posts multipart `file` to `POST /api/v1/uploads`; the response's
  upload id is the only thing the backend accepts when creating a submission.
- **Submission** posts the upload id and metadata — never artifact URL, digest
  or size. A rejected version is resubmitted (fresh upload, same submission id
  and review history). A version with an active submission is returned instead
  of uploaded twice.
- **Interrupted submissions** keep the upload id and non-sensitive retry data in
  `pending-submissions.json` so retry does not upload a second copy. No
  credential is ever persisted.

## Credentials

The Host's existing Huaqiu session (`ctx.huaqiuAuth`) is the only source of a
token. It is attached to authenticated marketplace requests inside
`src/host/marketplace-client.ts` and appears in no response body, no log line, no
config file, no manifest and no built renderer bundle. There is no second login
system, and no token is sent to artifact storage.

An authenticated request carries the credential in the `X-Token` header; the
server derives the user from the token, so the client sends no user id. A `401`
from the marketplace is reported as-is and **does not invalidate the Huaqiu
session**: the marketplace is one consumer of the credential, not its authority,
and signing the person out of DSH would also drop ordering and every other
Huaqiu surface.

## Security posture

- The renderer never touches the filesystem: every request lands on
  `/api/v1/huaqiu/plugin-market/*` and is served by the Host. The built renderer
  bundle carries no credentials and no local filesystem paths.
- Artifact URLs are followed as given, and every redirect hop is resolved
  against the URL that produced it. Downloads still have a size cap, a deadline
  and a redirect budget, and the bytes still have to pass digest, manifest and
  archive checks.
- Responses are validated against the shared contracts before anything reads
  them, so a drifted marketplace fails at the boundary.
- A marketplace error is normalized into a typed Host error; it never signs the
  user out of DSH.

## Tests

`pnpm test` in this package runs 212 cases across 13 files: SemVer parity with
the marketplace, marketplace API client and contract validation, ZIP structure
refusals, plugin/skill download and verification, plugin installation and
rollback, skill installation, marker verification, conflict detection and atomic
update restoration, installed manifest atomic writes and corruption handling,
reconciliation of stale entries, share eligibility and packaging (plugin and
skill), pending submission retry, Host route validation, update service
isolation (Update All), and the browser UI (four tabs, filters/search, detail
modal and version selection, install feedback, update badges, Share form and
preview, submissions/resubmission, localization).

## Development loop

```bash
# from the repository root
pnpm dev:workbench      # builds the bundle and boots the web profile
```

The launcher repoints the dsh *installation*'s copy of
`@huaqiu/hardware-engineering` at this checkout before booting. Without that
step the boot composes the **published** bundle's patch and loads the published
copy of every row — a rebuilt `lib/` or an added row is silently ignored, because
`resolveBundleDir` resolves a profile bundle from the installation anchor before
the profile directory. `--keep-install-anchor` opts out; `pnpm install` in the
harness restores the pin.

Point the row at a local marketplace with `HUAQIU_PLUGIN_MARKET_URL=http://127.0.0.1:3090`
while `huaqiu-plugin-market` runs `pnpm dev`. The marketplace may serve
artifacts from any URL it names, including `http` on loopback or a bare IP;
the operator decides which deployment and artifact host to use.

## chiplet-rest user API integration

The Host uses the single `marketBaseUrl` configuration in `src/host/config.ts`.
Row configuration overrides `HUAQIU_PLUGIN_MARKET_URL`, which overrides the local
default `http://www.fdatasheets.com`. Browser routes continue to use the same-origin
Host API; artifact downloads use the URL returned by the backend.

The marketplace client maps local `page`/`q` to backend `pageNum`/`keyword` and
maps `Page.data/pageNum/pages` back to the UI's `items/page/totalPages`.
Categories, owned artifacts, versions and update checks return raw arrays.
Category `code` remains the UI category ID; flat `publisherId`/`publisherName`
become the existing UI publisher object. A missing latest version stays null.
Uploads send `file`, `type`, `name`, `version`, `sha512`, `manifest` and
`compatibility` as multipart fields. Initial releases and additional versions
both use `POST /artifacts`; resubmissions send `uploadId` and optional
`releaseNotes` as query parameters. HTTP 200 `code/message` failures are handled
before success decoding. Admin backend integration is outside this change.

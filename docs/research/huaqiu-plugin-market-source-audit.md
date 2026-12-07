# Huaqiu Plugin Market POC — DSH Source Code Evidence Audit

**Phase:** 0 — read-only source investigation (no implementation performed)
**Target repository:** `/Users/admin/code/deepseek-harness`
**Revision inspected:** `21a6febf5d` (`master`, "fix(ui): enable ui-plugin-manager by removing disabled flag", 2026-12-03)
**Fork baseline:** `upstream/master` remote `git@github.com:deepseek-ai/deepseek-harness.git`, merge base `fcc0ad4621` (2026-11-04); fork is 41 commits ahead, 4274 behind
**Working tree at inspection time:** clean (`git status --short` empty)

All paths below are relative to `/Users/admin/code/deepseek-harness` unless stated otherwise. Line ranges were read from the checked-out source, not from generated `lib/` output or documentation.

---

## 1. Executive summary

The DSH plugin subsystem is further along than the POC assumed, and the two proposed capabilities land on opposite sides of a clean line.

**What already exists and is directly reusable.**

- A complete, cross-process plugin manager: `PluginManager` (`packages/boot/plugin-manager/src/index.ts:312`) exposes install, remove, enable, disable, update, version listing and inspection as `@Remote` methods over Typert RPC. It owns the authoritative state (the profile directory), performs the actual `pnpm add` / `pnpm remove` calls, and applies changes through HMR or restart.
- A validated, versioned, static-JSON plugin **index format ("format 1")** with a single shared validator used by both readers and the reference generator (`packages/util/plugin-market-index/src/index.ts:299`). A Huaqiu index can be produced offline and served as one static file.
- A shipped Discover UI that consumes exactly that format, renders index-declared **categories, labels and sort keys** as filterable tags, annotates each entry with installed/update-available state, and installs through the plugin manager's own dialog (`packages/client/ui-plugin-market`).
- A **declared UI slot contract** (`packages/client/ui-plugin-manager/src/client/slot-contract.ts`) with `plugins.tab`, `plugins.detail.actions`, `plugins.detail.badge`, `plugins.detail.section`, `plugins.add.actions`. The existing Discover tab is itself an external contribution to `plugins.tab`, which proves the extension mechanism works without touching core plugin code.

**What does not exist and cannot be assumed.**

- No Remote API exposes an installed bundle's **package directory**. `BundleInfo` carries name, version, source spec, availability, rows — not a path (`packages/boot/plugin-manager/src/types.ts:73-114`). The Host can resolve it internally (`resolveBundleDir`, `packages/boot/app-boot/src/profile.ts:651-662`), the client cannot.
- No plugin-package **archive/pack** utility. The two ZIP writers in the tree serve other purposes: a Host-side streaming writer for session-log export (`packages/session-query/session-log-export/src/archive.ts`) and a renderer-side `zipSync` in the xlsx preview reader.
- The installed directory is frequently **not** the original distributable artifact. On this machine the profile's only third-party dependency is a `link:` into a pnpm workspace (`~/.dsh/profiles/web/package.json`), whose `node_modules/@huaqiu/hardware-engineering` is a symlink to a development checkout containing `src/`, `test/`, `tsconfig.json`, build scripts and a `workspace:*` dependency block.
- **No Huaqiu identity exists inside DSH.** There is a DeepSeek-Platform account seam (browser PKCE authorize + code exchange, token in `ctx.credentials`), but this fork explicitly disables its settings surface (`ui-settings-account: disabled: true`) with the comment "This fork uses API keys only". No Huaqiu login, token or user id is available to the plugin manager.
- The index is fetched with `redirect: 'error'`, no custom headers and no credentials (`packages/boot/plugin-market/src/index.ts:424-444`); an auth-gated catalog is impossible without a code change.
- The index format supports **npm (optionally against a custom registry) and git-at-a-commit only**. There is no arbitrary-artifact (`https://…/x.tgz`) source type (`packages/util/plugin-market-index/src/types.ts:44-58`).

**Bottom line.** *Discover/install* can be delivered as a pure extension: a Huaqiu-hosted static index plus one client package registering a tab — visible evidence that the seam is real. *Share* cannot: it needs new Host-plane code to resolve a package directory, decide what is distributable, archive it, and upload it, because no existing method does any of those four things.

---

## 2. Repository architecture and plugin subsystem map

### 2.1 Process and plane layout

| Plane | Where it runs | Code roots | Relevant to this POC |
|---|---|---|---|
| Electron shell | Desktop OS process | `apps/desktop/src` | Owns `~/.huaqiu-eda`, the `desktop` profile path, window lifecycle; loads the local Web UI in a `BrowserWindow` (`apps/desktop/src/main.ts:563-572`) |
| CLI carrier | Node (Electron-as-node in Desktop) | `apps/desktop-host/src/cli.ts`, `apps/cli/src` | Runs the ordinary `dsh` CLI with Desktop's bundled pnpm (`apps/desktop-host/src/cli.ts:21-33`) |
| Host (server) | Node child process, one Cordis service tree | `packages/boot/*`, `packages/host/*`, `packages/util/*` | Owns the profile, the Loader, packages, network |
| Client (renderer) | Browser context inside the Host's Web UI | `packages/client/*` | Mounts client plugins into layout slots; speaks Typert Remote |
| Static Web build | Served by the Host | `apps/web` | End-to-end test host for the plugin pages |

The Desktop window is not a bespoke UI: `navigateMain` loads a URL served by the local Host, so Desktop renders the same Web client as `dsh web`, against the `desktop` profile.

Evidence:

```text
File: apps/desktop/src/paths.ts
Symbol: resolveDesktopPaths
Lines: 10-24

Observed behavior:
- The Desktop profile is always `<dshHome>/profiles/desktop`.
- `dshHome` defaults to `resolveDshHome()`, which the Desktop entry point pins to `~/.huaqiu-eda`.

Relevance:
- Plugin installation state for the POC lives in one directory that both the Desktop and its CLI carrier already agree on.

Confidence:
- Confirmed
```

```text
File: packages/util/home-paths/src/index.ts
Symbol: HUAQIU_HOME_DIR_NAME, applyProductHome
Lines: 124-154

Observed behavior:
- Fork addition: `~/.huaqiu-eda` replaces upstream's `~/.dsh` for this product, with the stated reason that a machine running both products must not mix profiles, sessions, credentials or plugin installs.
- `applyProductHome` rewrites `DSH_HOME` in place before any path under the home is read; an explicit `DSH_HOME` still wins.

Relevance:
- Every path traced below (`profiles/desktop/...`) is inside a product-private home, which is what makes the plugin population deterministic for a POC.

Confidence:
- Confirmed
```

### 2.2 Which subsystem owns what

```mermaid
flowchart TB
  subgraph Renderer["Renderer (BrowserWindow / browser)"]
    PM["PluginManagerPage<br/>packages/client/ui-plugin-manager"]
    DISC["DiscoverSection<br/>packages/client/ui-plugin-market"]
    HK["(proposed) Huaqiu tab<br/>slots: plugins.tab + plugins.detail.actions"]
  end
  subgraph Host["Host process (Cordis)"]
    PMR["pluginManager (PluginManager)<br/>@Remote service"]
    MKT["pluginMarket<br/>@Remote service"]
    INV["pluginInventory<br/>@Remote service"]
    PROBE["pluginRegistryProbe<br/>@Remote service"]
    LOADER["cordis Loader + HMR"]
    BOOT["app-boot<br/>profile composition"]
  end
  subgraph Disk["Profile directory"]
    PKG["package.json<br/>dependencies + dsh.profile.bundles"]
    PATCH["cordis.patch.yml<br/>user layer (enable/disable)"]
    LOCK["pnpm-lock.yaml / pnpm-workspace.yaml"]
    NM["node_modules/ (nodeLinker: hoisted)"]
    LOGS[".plugin-manager/logs"]
  end
  PM -->|install / remove / enable / update| PMR
  DISC -->|search / listIndexes| MKT
  HK -.->|proposed| PMR
  HK -.->|proposed: resolve dir + archive + upload| PMR
  PMR --> BOOT
  PMR -->|runProfilePnpm: pnpm add / remove| LOCK
  PMR --> NM
  PMR --> PKG
  PMR --> PATCH
  PMR --> LOADER
  INV --> LOADER
  MKT -->|annotate installed state| PMR
  MKT -->|HTTP GET index JSON| IDX(("Huaqiu static index"))
  BOOT --> NM
```

Authoritative answers to the section-A questions:

| Question | Answer | Evidence |
|---|---|---|
| 1. Authoritative installed-plugin state | The **profile directory's `package.json`** (`dependencies` + `dsh.profile.bundles`), read through `readProfileManifest`; installation-carried dependencies are read from the installation anchor. There is no database. | `packages/boot/plugin-manager/src/index.ts:494-580` (`readBundles`), `packages/boot/app-boot/src/profile.ts:678-713` |
| 2. Enable/disable state | Two layers: **bundle selection** (`dsh.profile.bundles` in `package.json`) and **row enablement** (`cordis.patch.yml` in the profile, a YAML patch list). | `packages/boot/plugin-manager/src/index.ts:1168-1189` (`selectBundle`), `src/patch.ts:25-78` |
| 3. Actual package installation/removal | `PluginManager` only, by shelling out to **pnpm** in the profile (`pnpm add`, `pnpm remove`). Nothing else in the tree installs plugins. | `src/index.ts:941` (`runPnpm(['add', …])`), `src/index.ts:1071` (`runPnpm(['remove', …])`), `src/operations.ts:746+` (`runProfilePnpm`) |
| 4. Discovery of available plugins | Three unrelated sources: (a) installed bundles/rows (`listBundles`/`listPlugins`), (b) the **offline Official catalog** compiled into the build (`OFFICIAL_ON_DEMAND_CATALOG`), (c) user-configured **market indexes** (`pluginMarket`). | `packages/util/official-bundles/src/catalog.generated.ts:6`, `packages/boot/plugin-manager/src/index.ts:501-502`, `packages/boot/plugin-market/src/index.ts:386-397` |
| 5. Renderer-only / Host-only / shared | Renderer-only: cards, dialogs, tabs, install-progress rendering. Host-only: pnpm execution, file locks, patch writing, Loader reconciliation, index fetching/validation. Shared: registry *plan* logic is exported for both halves and the package notes it "runs in the browser too, through the package's `./registry` entry". | `src/registry.ts:1-8`, `src/index.ts:871-1011` |
| 6. Desktop only, or also Web/Server | **Not Desktop-specific.** The Host rows are gated on `!!ctx.get('profileContext')`, i.e. "launched with a profile" — Desktop, `dsh web` and the CLI all qualify. The Web client is the only UI and Desktop embeds it. | `packages/bundle/base/cordis.patch.yml:20-21`, `packages/bundle/web-app/cordis.patch.yml:328-330` |
| 7. Extension points for Huaqiu | (a) a composition row (`plugin-market` / a new Huaqiu Host plugin), (b) a client plugin registering into `plugins.tab` / `plugins.detail.*`, (c) `pluginManager` Remote calls for all lifecycle operations, (d) a user-configured index URL with no code change. | `slot-contract.ts:115-169`, `packages/boot/plugin-market/src/index.ts:180-252` |

### 2.3 Fork versus upstream (established from Git history)

A path-scoped diff between the merge base and `HEAD` shows the fork has **not modified any plugin subsystem source file**:

```bash
git diff --stat fcc0ad4621 HEAD -- \
  packages/boot/plugin-manager packages/boot/plugin-market packages/util/plugin-market-index \
  packages/util/plugin-detail packages/host/plugin-inventory packages/client/ui-plugin-manager \
  packages/client/ui-plugin-market packages/client/ui-settings-plugin-inventory \
  packages/experimental/plugin-market-bundle apps/plugin-market-generator
# (empty)
```

Only two files changed, and both are composition/metadata rather than plugin logic:

```text
File: packages/util/official-bundles/src/bundles.ts
Symbol: PROFILE_TEMPLATES.desktop, INSTALLATION_OWNED_PROFILE_TUPLES.desktop
Lines: 31-40, 61

Observed behavior:
- Fork adds a `desktop` profile template = dsh-base + dsh-web-app + @huaqiu/hardware-engineering.
- A pre-Huaqiu Desktop profile (base + web-app only) is upgraded in place to that template on next load.

Relevance:
- A Huaqiu Desktop installation carries exactly one third-party bundle whose location and shape the Share action must handle.
- `@huaqiu/hardware-engineering` is an *installation* dependency, so it is resolvable from the installation anchor and is deliberately not removable by the manager.

Confidence:
- Confirmed
```

```text
File: packages/bundle/web-app/cordis.patch.yml
Symbol: row `ui-plugin-manager`, row `ui-settings-account`, row `ui-schedule`
Lines: 137-145 (account), 317-330 (models + plugin manager), 416-424 (schedule)

Observed behavior:
- Fork had disabled the Plugins page (`disabled: true`), with the comment "This fork ships no plugin management"; HEAD re-enables it (`21a6febf5d`).
- Fork disables `ui-settings-account` ("This fork uses API keys only") and `ui-schedule` ("ships no automation").
- The `plugin-manager` and `plugin-inventory` Host rows stay enabled wherever a profile is launched.

Relevance:
- The Installed Plugins surface the POC wants to extend exists again as of HEAD; it was absent for most of this fork's history.
- `ui-settings-account` being disabled is direct evidence that no account/identity surface ships in this fork.

Confidence:
- Confirmed
```

> **Caveat:** the comment block above the re-enabled row still says the fork ships no plugin management. Comments are stale; the row is active. Do not treat that comment as behavior.

---

## 3. Plugin identity and manifest findings

### 3.1 The manifest is `package.json`, and `dsh` is its only DSH-specific namespace

```text
File: packages/util/package-manifest/src/types.ts
Symbol: DshPackageManifest, DshManifest, DshBundleManifest, DshClientManifest, DshProfileManifest
Lines: 7-100

Observed behavior:
- Identity = npm `name` + `version`; both described as "published npm package name/version".
- `dsh.manifestVersion?: 1`, `dsh.bundle?`, `dsh.profile?`, `dsh.client?`.
- `dsh.bundle` = { platforms?: string[], patch: string | string[], listedByDefault?: boolean } — `patch` is required.
- `dsh.client` = { platform: string, inject?: string[], immediately?: boolean, external?: string[] } — `platform` is required.
- `engines.dsh` is a SemVer range; `icon` is a package-relative image path.

Relevance:
- There is no separate plugin id, no author field, no marketplace field, no category field, no repository requirement.
- Anything market-facing must come from npm conventions (keywords/author/repository) plus the index.

Confidence:
- Confirmed
```

### 3.2 What uniquely identifies a plugin

Three different identifiers exist and they are not interchangeable:

| Identifier | Scope | Where it comes from | Stable across machines? |
|---|---|---|---|
| **Package name** (`@huaqiu/hardware-engineering`) | npm registry namespace | `package.json.name` | Yes — the only candidate marketplace identity |
| **Exact version** (`0.7.32`) | one release | `package.json.version` | Yes |
| **Entry id** (`plugin-manager`, `ui-plugin-market`) | one Cordis composition row inside one profile | `cordis.patch.yml` `insert[].id` | **No** — authored per composition, not published |

```text
File: packages/host/plugin-inventory/src/index.ts
Symbol: readPluginInventory
Lines: 82-121

Observed behavior:
- An inventory entry is { entryId, moduleName, enabled, fiberPhase, meta?, diagnostic? }.
- `moduleName` is the module the Loader entry names; `entryId` is the Loader's own entry id.
- Neither a version nor a directory nor an install source is attached.

Relevance:
- The Installed list is a list of *runtime entries*, not of packages. Several entries can come from one package; one package can be listed zero times if all its rows are disabled.
- A Share action phrased as "share this installed plugin" must therefore be anchored on a *bundle* (name@version), not on an inventory entry.

Confidence:
- Confirmed
```

`PluginInfo` = `PluginInventoryEntry & ({patchId} | {readOnlyReason})`, i.e. an entry plus whether the profile patch can address it (`packages/boot/plugin-manager/src/types.ts:55-58`). `BundleInfo` is the package-level record and is what carries `version` and `source`.

### 3.3 Required vs optional

For DSH to treat a package as installable and manageable:

- **Required:** `name`, `version` (must be valid SemVer for update eligibility — `updateRefusal` rejects a non-SemVer version, `src/index.ts:186`), `dsh.bundle.patch`.
- **Required by convention for a good listing, not enforced:** `description` (used as the card one-liner), `icon`, `./locale/*.json` (display metadata), `keywords` (index generator copies them).
- **Optional:** `dsh.bundle.platforms`, `dsh.bundle.listedByDefault`, `engines.dsh`, `dsh.client`, `repository`, `author`.

Version handling is single-sourced: the installed version comes from the resolved package's `package.json` via `bundleManifest(...)` (`src/index.ts:982, 987`), and the registry's published version comes from `pnpm view` (`src/versions.ts` via `askRegistries`). The index's own `versions[].version` is validated as exact SemVer and de-duplicated (`plugin-market-index/src/index.ts:240-266`).

### 3.4 Redistribution sufficiency — the important negative

A `package.json` inside an installed directory is **not** sufficient to redistribute, and the inspected install proves why:

```text
File: (inspected install) ~/.dsh/profiles/web/package.json
Observed behavior:
- The profile's only dependency is recorded as
  "@huaqiu/hardware-engineering": "link:/Users/admin/code/dsh-pcb-eda/packages/hardware-engineering"
- node_modules/@huaqiu/hardware-engineering is a symlink to ../../../../../code/dsh-pcb-eda/packages/hardware-engineering
- That target's package.json declares 13 dependencies, all as "workspace:*".

Relevance:
- The installed "package" is a development checkout: src/, test/, tsconfig.json, tsdown.config.ts and its own node_modules.
- `workspace:*` dependency values are unresolvable outside the pnpm workspace that produced them, so the tree cannot be installed elsewhere as-is.
- Archiving the installed directory would ship build scripts, tests, and a dependency graph that only exists on the publisher's machine.

Confidence:
- Confirmed (direct filesystem inspection of an install produced by this exact revision)
```

This is the single most consequential finding for the Share workflow and it is revisited in §4 and §10.

---

## 4. Installed plugin representation and source resolution

### 4.1 How installs are enumerated

`listBundles()` returns the union of four name sources, each tagged with where it can be read from (`readBundles`, `src/index.ts:494-580`):

1. names selected in `dsh.profile.bundles`,
2. keys of `package.json.dependencies`,
3. keys of the **installation's** own `dependencies` (read from `profile.installAnchor`),
4. names in the offline Official on-demand catalog.

Each resulting `BundleInfo` carries `availability: 'installation' | 'profile' | 'missing'`, `installed`, `enabled`, `optional`, `removable`, `updatable`, `version?`, `source?`, `rows[]`, `overrides[]`.

```text
File: packages/boot/plugin-manager/src/index.ts
Symbol: PluginManager.readBundles / listBundles
Lines: 488-580

Observed behavior:
- `source` is populated only for a profile-owned dependency the installation does not also supply:
  `source: dependencySpec(name, recorded[name], this.profile.dir, packageName)`.
- `dependencySpec` rewrites the recorded value into an installable spec: `file:`/`link:` paths become absolute,
  http(s) user-info is stripped, a registry range becomes `name@range`.
- `official` is true for `OPTIONAL_BUNDLES` members and catalog entries; those get `installTarget` from
  `officialBundleInstallTarget`, not from `source`.

Relevance:
- The manager *does* retain the original installation spec for third-party profile dependencies, but as written in
  package.json (a range like `^0.7.32`, or a `link:`/`git+…` value), not as the resolved artifact identity.
- For an installation-owned bundle (`@deepseek-ai/dsh-*`, `@huaqiu/hardware-engineering` on Desktop) there is no
  `source` at all: the package is simply present next to the app.

Confidence:
- Confirmed
```

```text
File: packages/boot/plugin-manager/src/index.ts
Symbol: PluginManager.installedFrom (field), set on install, read on remove
Lines: 333-337, 988, 1070

Observed behavior:
- The registry a package was last installed from is remembered **in a process-local Map**, with the comment that pnpm
  verifies lockfile tarball URLs against the default registry, so a later removal must name it again.
- The map is not persisted; after a restart, removal falls back to `configuredRegistries.registry`.

Relevance:
- "Which registry did this come from" is partially reconstructible only while the process lives. Any Share UI that
  wants to tell the user where a plugin came from must re-derive it from the lockfile or the index, not from this.

Confidence:
- Confirmed
```

### 4.2 Can the actual installed directory be resolved?

**Host-side: yes.** `resolveBundleDir(binName, packageName, installAnchor, profileDir)` probes Node's resolution paths from the installation anchor first, then the profile, and returns the first directory containing `package.json` (`packages/boot/app-boot/src/profile.ts:629-662`). It deliberately does not require the package to export `./package.json`, and `existsSync` follows the symlinks pnpm's layouts use.

**Client-side: no.** No `@Remote` method returns a path. The nearest thing is `readBundleDetail`, which reads a Markdown file *from* that directory and returns only text (`src/index.ts:404-407`), plus a Host HTTP route `/api/plugin-manager/detail-file` that serves *images named by the document* (`src/index.ts:92, 419-434`). Neither discloses the root.

```text
File: packages/boot/plugin-manager/src/index.ts
Symbol: DETAIL_FILE_PATH, serveDetailFile
Lines: 92, 415-434

Observed behavior:
- The route accepts bundle name + document path + destination path, and answers an image response.
- Paths are resolved inside the package by `readBundleImage`, which uses the containment-checked local file source.

Relevance:
- A precedent exists for "Host serves bytes from inside an installed package to the renderer" — but it is
  image-only, per-file, and never reveals or enumerates the directory.

Confidence:
- Confirmed
```

### 4.3 Are installed plugins complete directories or references?

Both, depending on origin. The profile's `pnpm-workspace.yaml` sets `nodeLinker: hoisted`, and `autoInstallPeers: false`:

```text
File: ~/.dsh/profiles/web/pnpm-workspace.yaml (written by the Host for this profile)
Observed behavior:
- packages: ['.'], nodeLinker: hoisted, autoInstallPeers: false
```

Consequences:

- A **registry** dependency materialises as a real directory under `profiles/<name>/node_modules/<pkg>` (hoisted, hard-linked to pnpm's store). It is archivable and contains published files only — but its flattened layout can differ from the published tarball, and it may lack nested dependencies that would be installed on a fresh machine.
- A **`link:`/`file:`** dependency is a symlink to an arbitrary directory (demonstrated in §3.4). Archiving "the directory" archives whatever the developer pointed at.
- An **installation-owned** bundle (`@deepseek-ai/dsh-*`, and `@huaqiu/hardware-engineering` on Desktop) lives inside the app's own `node_modules`, resolved from the installation anchor, and is not a profile dependency at all.

### 4.4 Sharing eligibility classification

| Plugin type | Can DSH locate it? | Can it be packaged? | Evidence / limitation |
|---|---|---|---|
| **npm-installed** (registry dependency) | Yes, Host-side via `resolveBundleDir`; no Remote exposes it | **Conditionally.** The hoisted directory is a real path and can be walked, but it is not the published artifact: layout is flattened, `node_modules/.bin` links and build output may be present, and a mid-upgrade state is indistinguishable from a clean one. The *correct* artifact is `name@version` fetched from the registry, which DSH already knows how to install. | `profile.ts:651-662`; `src/index.ts:1069-1071`; `~/.dsh/profiles/web/pnpm-workspace.yaml` (`nodeLinker: hoisted`) |
| **Git-installed** | Partially. The profile records the git spec, `dependencySpec` reproduces it, and the index model pins `commit` | **Best case.** A git source in the index is an immutable `url + 40-hex commit [+ path]` (`types.ts:50-58`); the artifact is reproducible without any local tree. Sharing can transmit `{url, commit, path}` and Huaqiu can fetch it itself. Note the installed tree is still a pnpm extraction, not the repository. | `install-spec.ts:111-123`; `plugin-market-index/src/types.ts:44-58`; `src/git-transport.ts` |
| **Local development** (`link:` / `file:`) | Yes (it resolves the symlink), but the target is outside the profile | **No.** Demonstrated: the target is a monorepo package with `src/`, `test/`, `tsconfig.json`, build scripts and `workspace:*` dependencies. Uploading it publishes the developer's working tree and an unresolvable dependency graph. | `~/.dsh/profiles/web/package.json`; §3.4 |
| **Bundled / installation-owned** (`@deepseek-ai/dsh-base`, `@huaqiu/hardware-engineering`) | Yes, from the installation anchor | **Should not be shared.** Not a third-party product; `official: true`, `readOnlyReason: 'management-required'` for some, and its identity belongs to the DSH release, not the user. `updateRefusal` already refuses anything `official` or without a `source`. | `src/index.ts:177-193`; `types.ts:73-114`; `official-install-target.ts:24-57` |
| **Remote-only / catalog entry** (`availability: 'missing'`) | Name only — no local files | **N/A.** Nothing is installed. It appears in `listBundles` so the UI can offer it; sharing has no subject. | `src/index.ts:519-529` |

> Do **not** equate "the installed directory exists" with "the original distributable source exists". Only the git case and the npm-already-published case have a reproducible artifact independent of the local disk, and in both cases the artifact is identified by `name@version` or `url@commit` — not by a directory.

---

## 5. Enable/disable lifecycle

### 5.1 Two independent mechanisms

```mermaid
flowchart LR
  A["Enable switch on a bundle card<br/>or detail page"] -->|setBundleEnabled(name, on)| B["selectBundle()"]
  B --> C{"dsh.profile.bundles"}
  C -->|write| D["package.json"]
  D --> E["reload() → HMR reconcileProfile<br/>or restart-required"]
  F["Row switch (a plugin inside a bundle)"] -->|setPluginEnabled(entryId, on)| G["writePluginEnabled()"]
  G --> H["cordis.patch.yml (profile user layer)"]
  H --> E
```

```text
File: packages/boot/plugin-manager/src/patch.ts
Symbol: writePluginEnabled
Lines: 25-78

Observed behavior:
- Reads the profile's cordis.patch.yml, parses it with the YAML document API so comments survive.
- Finds the last `{id, disabled}` override without an `insert`, and either edits `disabled`, deletes the override when the
  bundle layers already imply that value, or appends `{id, disabled}`.
- Writes atomically with mode 0600.

Relevance:
- Enable/disable of an individual plugin row is a *patch-file edit*, not a registry write and not an install.
- Any Huaqiu "enabled" notion must not be invented: this file is the single source of truth.

Confidence:
- Confirmed
```

```text
File: packages/boot/plugin-manager/src/index.ts
Symbol: PluginManager.selectBundle
Lines: 1168-1189

Observed behavior:
- Rewrites `manifest.dsh.profile.bundles` and saves the profile manifest; no-op when the list would not change.
- Enabling validates platform, compatibility and patch readability first.
- Disabling a bundle that carries the plugin manager itself throws `management-required`.
- Every enabled bundle is memoised into `managementBundles` so it stays protected even if its files break.

Relevance:
- Bundle-level "off" means "not selected", not "uninstalled" — the dependency stays in package.json and the files stay
  on disk. This is exactly the semantic a community-plugin "installed but disabled" state should reuse.

Confidence:
- Confirmed
```

### 5.2 Answers

| # | Question | Answer | Evidence |
|---|---|---|---|
| 1 | Persisted configuration change? | Yes. `package.json` for bundle selection, `cordis.patch.yml` for rows. Both written atomically under a file lock on `package.json`. | `src/index.ts:1259-1297` (`change()` → `withFileLock`), `src/patch.ts:76` |
| 2 | Does it install/uninstall? | No. | `setBundleEnabled`/`setPluginEnabled` call only `selectBundle`/`writePluginEnabled` |
| 3 | Immediate unload? | With HMR, yes: `hmr.reconcileProfile(requiredIds)` recomposes live. Without HMR, no. | `src/index.ts:1247-1257` |
| 4 | Restart required? | Only without HMR, or when the change reaches host modules, moves a package directory, or touches an unmanaged plugin. Reported as `application: 'restart-required'` + `restartReason`. | `types.ts:45-52`; `src/index.ts:1279-1284` |
| 5 | Are disabled plugins still discoverable? | Yes. The row's entry stays in the Loader tree with `enabled: false`; a deselected bundle stays in `dependencies` and is listed with `enabled: false`. | `plugin-inventory/src/index.ts:98`; `src/index.ts:506-508` |
| 6 | Per host/profile? | Per **profile**. State is inside the profile directory; a different `DSH_HOME` or profile name is a different world. Not per client. | `paths.ts:10-24`; `profile-context.ts:15-30` |
| 7 | Restrictions on bundled plugins? | Yes, two layers: `PROTECTED_PLUGINS` (management-required) and any bundle whose rows include one becomes read-only; installation-carried dependencies are not `removable`. | `official-bundles/src/plugin-manager.ts:8-22`; `src/index.ts:472-479, 531-535, 1198-1208` |
| 8 | Activation failure? | The row's `fiberPhase` becomes `'failed'` with the diagnostic; `listPlugins` still returns it, the detail page shows `problem`. Installation that fails to activate is reported as stage `enable` with an error and, with HMR, rolled back by removal. | `plugin-inventory/src/index.ts:92-102`; `src/index.ts:744-769` |

**Implication for Huaqiu:** an installed community plugin is enabled/disabled exactly like any other bundle. Introducing a Huaqiu-specific "enabled" flag would create a second truth and immediately desynchronise from HMR. Reuse `setBundleEnabled`.

---

## 6. Installation, update and uninstall mechanisms

### 6.1 The install path, end to end

```mermaid
sequenceDiagram
  participant U as User
  participant C as Client (dialog / tab)
  participant PM as pluginManager (Host)
  participant P as pnpm (profile dir)
  participant L as Loader/HMR
  U->>C: choose an entry (index entry, or typed spec)
  C->>PM: inspect(spec, options.registry)
  PM->>P: pnpm view "spec" name version description dsh --json
  P-->>PM: manifest fields
  PM-->>C: accepted, or refused with problem and reason
  C->>PM: installBundle(spec, options)
  PM->>PM: checkGithubConnection (git only, 5s default)
  PM->>PM: chooseGitTransport (git only; may switch http to ssh)
  PM->>P: pnpm add "spec" --save-exact? --registry=…
  P-->>PM: output streamed as plugin-manager/install-log chunks
  PM->>PM: diff package.json deps; require exactly one new dependency
  PM->>PM: require dsh.bundle; evaluatePluginCompatibility
  PM->>PM: loadOverlayPatches (every patch must parse)
  PM->>PM: selectBundle(name, true)
  PM->>L: reconcileProfile(requiredIds)
  L-->>PM: warnings, optional restartReason
  PM-->>C: ChangeResult (bundle, version, application, warnings, restartReason)
  Note over PM,P: on failure or cancel: restore package.json + pnpm-lock.yaml
```

```text
File: packages/boot/plugin-manager/src/index.ts
Symbol: PluginManager.installBundle
Lines: 872-1011

Observed behavior:
- Accepts any pnpm spec (`registry`, `path`, `tarball`, `git` — four kinds, see §6.2).
- With HMR, refuses to install a name already present (it removes first, so plugins stop before replacement).
- Takes a lock on the profile's package.json for the whole operation; snapshots and restores `package.json` +
  `pnpm-lock.yaml` on any error, cancellation, or "installed a package with no bundle patch".
- Runs `pnpm add <installSpec> [--save-exact] [--registry=<registry>]` — exact argv built at line 941.
- After success it identifies the single changed dependency; ambiguity is a hard error (`ambiguous-install`).
- Validates `dsh.bundle` presence, compatibility (`engines.dsh` or DSH peers), then every declared patch file parses.
- Then selects the bundle and reloads. Downloaded files are never deleted on rollback.

Relevance:
- This is the only installation protocol in the product, and it already accepts a tarball URL and a pinned git URL.
  A Huaqiu tab that supplies `spec` needs no new installer.
- The "exactly one changed dependency" rule means an install that also mutates another dependency fails.

Confidence:
- Confirmed
```

### 6.2 Supported spec forms

```text
File: packages/boot/plugin-manager/src/install-spec.ts
Symbol: parseInstallSpec, ParsedInstallSpec
Lines: 15-19, 69-92

Observed behavior:
- Four kinds: `registry` (name[@range]), `path` (absolute only; relative refused), `tarball` (*.tgz / *.tar.gz, local or
  http(s)), `git` (shorthand github:/gitlab:/bitbucket:/gist:, git+https, git@host:, or a hosted repo URL).
- A relative or `.`/`..` path is refused: "the browser's working directory means nothing to the person typing".

Relevance:
- `https://…/plugin.tgz` is a **valid install spec today**, even though the *index format* cannot express it (§7.1).
  So a Huaqiu-hosted artifact is installable; it just cannot be listed in an index.

Confidence:
- Confirmed
```

### 6.3 Registries, ranges and updates

| # | Question | Answer | Evidence |
|---|---|---|---|
| 1 | Which sources are supported | npm registry, local path, tarball URL, git (4 kinds) | `install-spec.ts:69-92` |
| 2 | Custom npm registries | Yes — `config.registry` + `config.fallbackRegistries` (default `[https://registry.npmmirror.com/]`) and per-call `options.registry` | `src/index.ts:314-330`, `src/registry.ts:17` |
| 3 | Can an index entry name a registry? | **Yes**, per version: `source: {type:'npm', registry?}` | `plugin-market-index/src/types.ts:44-49`; `marketInstallTarget` at `:325` |
| 4 | Exact versions or ranges? | The index always produces an **exact** spec: `name@version` or `git+url#commit[&path:/dir]`; `installBundle` adds `--save-exact` when the caller asks (the update path does) | `plugin-market-index/src/index.ts:318-330`; `src/index.ts:941, 746-748` |
| 5 | Can the index pin an immutable version? | npm: pin by exact version, resolved by the registry (immutability is the registry's guarantee, not DSH's). Git: pin by 40-hex commit — content-addressed, genuinely immutable. | `types.ts:44-58`; `index.ts:198-203` |
| 6 | Upstream version updated? | The index is static; a newer version appears only when Huaqiu regenerates it. The *installed* version stays until an update runs. | `plugin-market/src/index.ts:363-372` (document cached for `cacheTtlMs`) |
| 7 | Update availability | Computed per request by `installationOf()` comparing the listed default version with `BundleInfo.version`; `update-available` requires `semver.gt`. Update path checks the registry first, then removes + reinstalls under HMR with rollback. | `plugin-market/src/index.ts:497-507`; `src/index.ts:713-770` |
| 8 | Install without npm auth? | Only for git/tarball/path sources, or a registry that needs no token. `pnpm` owns registry auth; DSH passes no credentials. | `src/index.ts:941` (no token is supplied); `operations.ts:633-635` |
| 9 | Works in mainland China network? | Likely, by design: default fallback registry is npmmirror, proxy policy is installed process-wide, and failures are attributed to registry vs spec-host before falling through. Not verified end-to-end here. | `src/registry.ts:13-17, 54-97`; `packages/util/http-proxy/src/index.ts:1-16` |
| 10 | Can the installer handle Huaqiu-hosted artifacts unmodified? | **Yes for tarball/git/npm-compatible registry; no for a bare object-store URL as an index entry.** | §6.2, §7.1 |

```text
File: packages/boot/plugin-manager/src/registry.ts
Symbol: registryPlan, attributeFailure
Lines: 54-97

Observed behavior:
- Plan = [requested-or-configured first, then configured fallbacks, de-duplicated].
- A private/unknown registry named by pnpm's own config is asked **alone** — a public registry is never offered as a
  fallback into, or out of, a private one.
- After a `network|timeout|not-found|no-matching-version` failure, the next registry is tried only if the failure is
  attributed to the registry; a git/tarball host failure attributable to `spec-host` stops the loop.

Relevance:
- A Huaqiu-hosted npm registry would work, but because it would be "private/unknown" it would be asked alone: it must
  serve every plugin the index lists, including their transitive dependencies, or installs will fail rather than fall back.

Confidence:
- Confirmed
```

### 6.4 Uninstall

`removeBundle(name)` deselects (reloading), refuses when the bundle still has live entries or is `management-required`, then runs `pnpm remove <name>` with `--config.registry=<registry>` because pnpm's `remove` accepts no `--registry` (`src/index.ts:1046-1078`). Not removable: installation-owned packages, protected plugins, and anything the profile does not own.

---

## 7. Custom plugin index schema and behavior

### 7.1 The actual schema (format 1)

```text
File: packages/util/plugin-market-index/src/index.ts
Symbol: parseMarketIndex
Lines: 299-316

Observed behavior:
- Top level: { format: 1, title: LocalizedText, description?: LocalizedText, metadata?, plugins: MarketPlugin[] }
- `format` must be exactly 1; unknown members are dropped, not rejected.
- Duplicate plugin `name` within one index is an error; duplicate `version` within one plugin is an error.
- `versions` are sorted descending by SemVer precedence at parse time.
- Every `metadata.category` / `metadata.labels[]` / `metadata.sortKeys` id must be declared in `metadata`.

Relevance:
- This is the contract Huaqiu must satisfy. It is versioned (`format: 1`), strictly validated, and every consumer
  (Host reader, worker, reference generator, client types) shares this one function.

Confidence:
- Confirmed
```

The complete shape, from `packages/util/plugin-market-index/src/types.ts:8-110`:

```jsonc
{
  "format": 1,
  "title": { "en": "Huaqiu Plugin Market", "zh": "华秋插件市场" },
  "description": { "en": "…", "zh": "…" },
  "metadata": {
    "categories": { "eda": { "title": { "en": "EDA", "zh": "EDA" } } },
    "labels":     { "hq-verified": { "title": { "en": "Huaqiu Verified" } } },
    "sortKeys":   { "installs": { "title": { "en": "Installs" }, "order": "desc" } }
  },
  "plugins": [
    {
      "name": "@huaqiu/dsh-kicad",
      "title": { "en": "KiCad Bridge" },
      "description": { "en": "…" },
      "icon": "data:image/svg+xml;base64,…",       // ≤32 KiB decoded, or a URL on https / the index origin
      "author": "Huaqiu",
      "homepage": "https://…",
      "repository": { "url": "https://github.com/o/r", "directory": "packages/x" },  // display only, never an install source
      "metadata": { "category": "eda", "keywords": ["kicad"], "labels": ["hq-verified"], "sortKeys": { "installs": 1200 } },
      "versions": [
        {
          "version": "0.7.32",                      // exact SemVer, unique per plugin
          "publishTimestamp": 1767225600,           // Unix seconds, integer in [0, 1e11)
          "source": { "type": "npm", "registry": "https://registry.example.com/" },  // registry optional
          // or: { "type": "git", "url": "https://github.com/o/r", "commit": "<40 hex>", "path": "packages/x" }
          "engines": { "dsh": "^0.2.2-rc.1" }
        }
      ]
    }
  ]
}
```

Validation highlights worth designing against:

- `icon`: `data:` URLs limited to SVG/PNG/JPEG/WebP and **32 KiB decoded** (`MAX_INLINE_ICON_BYTES`, `index.ts:42`); a non-`data:` icon must resolve to `https:` or to the index's own origin (`index.ts:236`).
- `name`: npm package-name grammar, ≤214 chars (`index.ts:29-30`).
- git `url`: canonical https, at least two path segments, not a tarball URL, no credentials/query/fragment (`index.ts:167-173`).
- `path`/`directory`: relative POSIX, no `.`/`..` segments (`index.ts:175-182`).
- `engines.dsh`: must be a SemVer range and must not be a `workspace:` range (`index.ts:208-217`).
- Unknown members are silently dropped — a typo in a Huaqiu field fails *quietly* by disappearing.

### 7.2 Discovery, caching and failure behavior

```text
File: packages/boot/plugin-market/src/index.ts
Symbol: PluginMarket.sources / document / fetchShared / fetchIndex
Lines: 386-397, 363-372, 403-422, 424-444

Observed behavior:
- `config.indexes` is a **volatile string[]** written by Settings via `setIndexes`, default empty.
- Each configured URL is validated on every use (`normalizeIndexUrl` must be a fixed point); an unusable URL is listed
  with its error and never fetched.
- One fetch per URL is shared by concurrent readers; success is cached for `cacheTtlMs` (default 600 000 ms = 10 min);
  `refresh: true` bypasses the cache.
- Fetch: `fetch(url, { signal, redirect: 'error', headers: { accept: 'application/json' } })` — no credentials, no
  custom headers, redirects are fatal, body is capped (`maxBytes`, default 128 MiB).
- Validation runs in a worker thread (`parseIndexInWorker`); a failure surfaces as
  `plugin-market/invalid-index` with a JSON path.
- `loader/volatile-update` prunes cached documents for URLs no longer configured and emits `plugin-market/changed`.

Relevance:
- A Huaqiu index must be a public, unauthenticated, non-redirecting HTTPS URL serving one JSON document.
  Redirects (e.g. CDN vanity URLs) will fail; an auth-gated endpoint will fail.
- Index changes reach the UI without restart: `setIndexes` → settings update → volatile config → `plugin-market/changed`.

Confidence:
- Confirmed
```

### 7.3 Answers

| # | Question | Answer | Evidence |
|---|---|---|---|
| 1 | Exact schema | §7.1 | `plugin-market-index/src/index.ts:299` |
| 2 | Can Huaqiu publish a standalone static JSON index? | **Yes.** One document + optional icon files it references; the reference generator (`apps/plugin-market-generator`, private) produces exactly that and validates with the same parser before writing. | `apps/plugin-market-generator/src/generate.ts:1-80`; `sources.ts:22-47` |
| 3 | Editorial metadata through supported fields? | **Yes**: `title`, `description`, `icon`, `author`, `homepage`, `repository`, `metadata.category`, `metadata.labels`, `metadata.sortKeys`, and per-index declarations of categories/labels/sort keys. | `plugin-market-index/src/types.ts:8-102` |
| 4 | Distinguish Verified / Recommended / Community? | **Yes, as labels** — declared once in `metadata.labels`, applied per plugin, rendered as tags and as filters. This is *asserted by the index author*, never verified by DSH. | `ui-plugin-market/src/client/DiscoverSection.tsx:130, 202-205, 272-275, 481-491` |
| 5 | Duplicates across indexes | Not merged and not deduplicated. Each index is read and paged independently; a name may appear in any number of indexes. Inside one index, duplicates are a hard error. | `plugin-market/src/index.ts:229-252`; `plugin-market-index/src/index.ts:306-312` |
| 6 | Same plugin in multiple indexes | Yes — and each listing independently annotates its own `installation` status from the same profile. | `plugin-market/src/index.ts:375-379, 497-507` |
| 7 | Coexist with other indexes | Yes — an ordered list, user-editable; "Huaqiu" is just one entry. | `plugin-market/src/index.ts:180-215` |
| 8 | Can the UI distinguish Huaqiu's catalog? | **Partially.** The source list shows each index's own `title`/`description` and errors, and exactly one index is *selected* at a time — so Huaqiu's catalog is distinguishable by being the selected source, not by any badge on the page. There is no merged "all sources" view. | `market-store.ts:43-45, 295-310`; `DiscoverSection.tsx:282-326` (`SourcesDialog`) |
| 9 | Index unavailable | The URL is listed with its error string; Discover shows a source-failure state; nothing else in DSH breaks. Installed plugins are unaffected. | `plugin-market/src/index.ts:415-417`; `DiscoverSection.tsx:30-35, 54-62` |
| 10 | Update without restart | Yes — `setIndexes` writes settings, the config is volatile, cache is pruned, `plugin-market/changed` fires. A stale document otherwise lives ≤ `cacheTtlMs`. | `plugin-market/src/index.ts:159-215` |

**Important gap:** a **shipped default index** does not exist. `config.indexes` defaults to `[]`, so a fresh install shows an empty Discover tab that asks the user to paste a URL. Huaqiu can only preset this through a composition config row (a fork-side bundle patch), and because the field is volatile + Settings-owned, a shipped default is a *starting value*, not a guarantee.

---

## 8. Plugin Manager UI extension points

### 8.1 Structure

- Sidebar entry + main panel id `plugins` (`ui-plugin-manager/src/client/index.ts:83`), registered into `main` with nine declared child slots (`index.ts:132-148`).
- Page states: list ⇄ package detail ⇄ row detail; a `navigation-store` drives it; cross-plugin navigation is exposed as `ctx.pluginNavigation.openBundle(name)` / `.openList()` (`index.ts:153-164`).
- Tabs after Installed come from the `plugins.tab` slot — Discover is one such contribution.

```text
File: packages/client/ui-plugin-manager/src/client/slot-contract.ts
Symbol: SlotMap declarations
Lines: 115-169

Observed behavior (the extension surface, verbatim in intent):
- 'plugins.add.actions'      list: extra rows in the add-plugin menu (72px, title + 2-line description)
- 'plugins.tab'              list: tabs after Installed; owner props = { install(target), openPackage(name) }
- 'plugins.bundle.activation' keyed: guidance after enabling a bundle, by package name
- 'plugins.item'             list: official plugin cards (OCCUPIED by official settings pages)
- 'plugins.bundle.config'    keyed: a bundle's own config page
- 'plugins.row.config'       keyed: one row's config page, key `<pkg>#<rowId>`
- 'plugins.detail.actions'   list: controls at the head of a detail page, rendered with the subject
- 'plugins.detail.badge'     list: tags beside the detail title, after the page's own tags
- 'plugins.detail.section'   list: sections under the detail content

Relevance:
- 'plugins.tab' is exactly the Community Plugins entry point, and its owner props already expose a first-class
  "install this exact version" call that reuses the page's own confirmation + progress UI.
- 'plugins.detail.actions' is the only non-invasive place to put a Share button; it receives
  { kind:'bundle', pkg:{name, version?, installed, availability, official, enabled, rows} } — note: no directory.

Confidence:
- Confirmed
```

### 8.2 Proof that the mechanism works today

```text
File: packages/client/ui-plugin-market/src/client/index.ts
Symbol: apply → ctx.slots.inject('plugins.tab', …)
Lines: 32-58

Observed behavior:
- A separate client package injects ['slots','locale','remote','remote.pluginMarket','remote.pluginRegistryProbe'] and
  registers { name:'plugins.tab', id:'discover', label, locale, inject: () => face }.
- It owns its own i18n namespace and its own controller; it never imports the page at runtime.
- It reacts to 'plugin-market/changed', 'plugin-manager/changed' and 'connection/reset'.

Relevance:
- A Huaqiu tab is a copy of this pattern, not a modification of the Plugins page. This is the template to follow.

Confidence:
- Confirmed
```

### 8.3 Answers

| # | Question | Answer | Evidence |
|---|---|---|---|
| 1 | Can Installed expose a Share action? | **On the detail page, yes** (`plugins.detail.actions`). **On the list card, no** — a card's trailing region holds only the page's own `EnableSwitch`; there is no per-card slot. | `slot-contract.ts:151-156`; `PluginManagerPage.tsx:428-455, 567` |
| 2 | Community as another page or tab? | Yes — `plugins.tab`; Discover is precedent. | `ui-plugin-market/src/client/index.ts:55` |
| 3 | Reuse existing cards? | **Partly.** `DiscoverSection` has its own `EntryCard` (market-shaped: version, install state, labels). The Plugins page's `CardHead` is not exported to other packages. Reuse the *visual language* and the Tag/Tag primitives, not the components. | `DiscoverSection.tsx:111-145`; `PluginManagerPage.tsx:428-455` |
| 4 | Trust labels without changing the plugin model? | Yes — labels live entirely in the index (`metadata.labels`) and render as tags; `BundleInfo` is untouched. | `DiscoverSection.tsx:130, 272-275` |
| 5 | Reconcile installed vs community versions? | Yes, already implemented: `installationOf()` yields `not-installed` / `installed` / `update-available` / `different-version` / `provided`, computed live from `listBundles()` on every search call. | `plugin-market/src/index.ts:375-379, 497-507` |
| 6 | What to reuse for state? | `ctx.remote.$on(...)` for Host events; a controller class in the style of `DiscoverController` / `PluginManagerController`; `ctx.locale.register` + `ctx.locale.bind` for i18n; the page's install dialog via `install(target)` rather than calling `installBundle` from a tab. | `ui-plugin-market/src/client/index.ts:38-58`; `market-store.ts:153-310` |
| 7 | Shared components | `Tag`, `Pill`, `Menu`, `Modal`, `Tooltip`, `StateDot`, `PluginArtworkDefault`, `Button`, `Input` and the icon set all come from `@deepseek-ai/dsh-client-ui-primitives` (`DiscoverSection.tsx:3-6`); the `plugins.tab` owner contract is shared with every tab; `pluginNavigation` is shared app-wide. | `ui-plugin-market/package.json` devDeps (`ui-primitives`); `slot-contract.ts:94-107` |

---

## 9. Authentication and network capabilities

### 9.1 There is no Huaqiu identity in DSH

Findings, in order of strength:

1. `ui-settings-account` is disabled in this fork with the comment "This fork uses API keys only, so the Settings shell owns the launcher" (`packages/bundle/web-app/cordis.patch.yml:137-142`).
2. The only account implementation in the tree is DeepSeek Platform, not Huaqiu: `packages/credentials/deepseek-account-platform`, default origin `https://platform.deepseek.com` (`src/index.ts:53`), PKCE browser authorize + code exchange at `/auth-api/v0/dsh/*` (`src/protocol.ts:93-107`), token stored as `credentialKey('deepseek-account-platform','default')` (`src/index.ts:17-19`) and sent only as an `x-dsh-auth-token` header to that origin (`src/protocol.ts:147-149`).
3. Searches for Huaqiu-specific identity in the Host/renderer return only branding, home directory, URL scheme and navigation allow-lists — no login, no token, no user id (`apps/desktop/src/branding.ts:20-21`, `electron-identity.ts:14-21`, `embedded-navigation.ts:39`).
4. The only identity available without any sign-in is a per-home anonymous UUID stored in `$DSH_HOME/.anonymous-user-id` (`packages/identity/anonymous-user-id/src/index.ts:1-30`). It identifies a Harness home, not a person, and is explicitly not derived from hostname, network, git remote or anything identifying.

```text
File: packages/credentials/authorization/src/index.ts
Symbol: AuthorizationService / registerFlow
Lines: 1-40

Observed behavior:
- A capability seam for "obtain a credential that configuration cannot supply": a plugin registers a flow keyed by the
  CredentialKey it writes, and the flow talks to whatever surface started it through notices/prompts.
- The documented example is exactly a browser sign-in that commits through `ctx.credentials`.

Relevance:
- This is the sanctioned place to add "sign in to Huaqiu" **if** Huaqiu identity must exist. It is a seam, not a
  protocol: the flow itself is new code.
- It is not a substitute for a decision: shipping a second identity provider where the fork deliberately removed the first
  is a product call, not an engineering one.

Confidence:
- Confirmed (seam exists and is generic) / Unknown (whether Huaqiu wants to run its own flow here)
```

Answers:

| # | Question | Answer | Confidence / Evidence |
|---|---|---|---|
| 1 | Can the current Huaqiu user be identified from the plugin manager? | **No.** No user identity is reachable from the Host plugin tree; the account surface is disabled and belongs to another provider. | Confirmed |
| 2 | Can an existing token authorize a submission? | **No existing token.** The DeepSeek grant is a different issuer for a different API; it is bound to an `issuer` (`index.ts:19`) and is only ever sent to the configured platform origin. | Confirmed (`index.ts:17-19`; `protocol.ts:147-149`) |
| 3 | Where should authentication occur? | In the **Host plane**, via `ctx.authorization.registerFlow` + `ctx.credentials`, so the token never enters the renderer (the desktop account backend states the same rule: "no renderer receives credentials", `account-backend.ts:1`). | Inferred from the two existing patterns |
| 4 | Reusable multipart upload? | **Pattern only, not a shared facility.** Two multipart clients exist: the DeepSeek Files API upload (`packages/llm/llm-deepseek/src/files-api.ts:190-210`, 128 MiB cap) and the client connection's binary RPC. Neither is generic. | Confirmed |
| 5 | Large uploads | No chunking/resumable upload anywhere. The only bounded large-transfer precedents are the session-log ZIP stream (`session-log-export/src/archive.ts`, 64 KiB push budget) and the 128 MiB Files API cap. | Confirmed |
| 6 | Offline | Every likely operation fails cleanly: index fetch → `plugin-market/fetch-failed`; install → pnpm network failure classified as `network` and offered to the next registry; there is no offline queue or retry-after-reconnect. | Confirmed (`registry.ts:79-97`) |
| 7 | Restrictions from Web or Server | Non-owner peers (remote/SSH clients) are gated per method by `remoteAccess`; the local owner is unrestricted. No network egress policy exists beyond the process-wide proxy. | Confirmed (`packages/api/remote-access/src/index.ts:1-40`; `ui-plugin-manager/src/client/index.ts:106`) |

```text
File: packages/util/http-proxy/src/index.ts
Symbol: installProxyFromEnvironment (installed by the launcher)
Lines: 1-16; call site apps/cli/src/profile-boot.ts:283

Observed behavior:
- Node's fetch ignores HTTP_PROXY; the launcher resolves one proxy policy from the launch environment and installs it as
  undici's global dispatcher, which is what `fetch` resolves.
- Therefore LLM adapters, web search, MCP-over-HTTP and telemetry are all covered "without touching their code".

Relevance:
- Any Huaqiu API call made from the Host with plain `fetch` inherits corporate/campus proxy configuration for free.
  This is the one network facility that genuinely needs no work.

Confidence:
- Confirmed
```

---

## 10. Package-sharing security considerations

### 10.1 What is actually in an installed package directory

| Content | Present? | Evidence |
|---|---|---|
| Published files (`lib/`, `src/`, `cordis.patch.yml`, locale, README) | Yes | `@huaqiu/hardware-engineering/package.json` `files: ["lib","src","cordis.patch.yml","README.md"]`; directory listing shows `lib`, `src`, `README.md`, `cordis.patch.yml`, plus `node_modules`, `test`, `tsconfig.json`, `tsdown.config.ts` |
| Development-only files (`test/`, `tsconfig.json`, `tsdown.config.ts`) | **Yes, for a `link:` install** | Same listing |
| `node_modules` (symlinks into the publisher's workspace for a `link:` install) | **Yes** | `ls node_modules/@huaqiu/hardware-engineering` |
| Build scripts (`scripts.prepack: "pnpm build"`, `build: tsdown`) | Yes, in `package.json` | Same manifest |
| User credentials | No — credentials live in `ctx.credentials`, outside the package | `packages/credentials/credentials/src/index.ts:1-16` |
| User runtime data | No — sessions/storages live in `$DSH_HOME/{sessions,storages}`, market clones in `<profile>/.plugin-market/repositories`, install logs in `<profile>/.plugin-manager/logs` | `plugin-market/src/index.ts:60-61, 137-141`; `operations.ts:209, 302` |
| Environment-dependent files (`.env`, machine-specific config) | Not written by DSH; **cannot be ruled out** for third-party packages | Unknown |

### 10.2 Existing safety machinery, and what it does *not* cover

```text
File: packages/util/plugin-detail/src/files.ts
Symbol: localFiles
Lines: 115-168

Observed behavior:
- Every read resolves the package root through `realpath`, then `realpath`s the joined target, then requires
  `relative(base, file)` to stay inside the root; a symlink that escapes reads as "absent".
- Only regular files are read (`lstat().isFile()`); directories and special files are refused.
- Size is checked twice (before read and on the returned bytes).

Relevance:
- This is the correct containment discipline, and it is the model to copy for a Share walker: symlinks must be resolved
  and re-checked, never followed blindly, and anything outside the root silently excluded.
- It reads *individual named files*. It is not an archiver and provides no enumeration, no ignore rules, no manifest.

Confidence:
- Confirmed
```

```text
File: packages/session-query/session-log-export/src/archive.ts
Symbol: streaming Zip writer (fflate Zip/ZipDeflate)
Lines: 16-40, 300-340, 400-420

Observed behavior:
- A Host-side streaming ZIP with a bounded per-push budget, and a `safeSessionIdSegment` helper that sanitises an
  untrusted id into one safe path segment.

Relevance:
- The only **Host-plane** archive writer in the product, and it proves the pattern (streaming, bounded memory, sanitised
  entry names) a plugin archiver would need — but it is written for session logs and media, with a fixed entry layout,
  not for an arbitrary package tree.
- The only other ZIP writer is `zipSync` in the xlsx preview reader
  (`packages/client/ui-sidebar-documentpreview/src/client/excel/xlsx-archive.ts:2`), which runs in the renderer and exists
  to round-trip a spreadsheet, not to package a directory.

Confidence:
- Confirmed
```

Also relevant: the read side of archives is deliberately strict. A plugin market index cannot name a tarball at all; tarball installs go straight to pnpm, which has its own extraction; and the detail reader refuses cross-origin redirects (`files.ts:170-200`). But:

**Zip-slip / path traversal on extraction is entirely pnpm's business**, and this audit found no DSH-side validation of an extracted tree (no post-install file allow-list, no integrity check beyond pnpm's lockfile). That is a real boundary to state precisely rather than assume.

### 10.3 Integrity

| Mechanism | Exists? | Evidence |
|---|---|---|
| Content pinning for git sources | Yes — 40-hex commit, validated | `plugin-market-index/src/index.ts:198-203` |
| Content pinning for npm sources | Version only; integrity hashes live in the *installer's* lockfile (`pnpm-lock.yaml`), not in the index | `types.ts:44-49`; `~/.dsh/profiles/web/pnpm-lock.yaml` |
| Signature / publisher key | **No** | No signing code found in the plugin paths |
| Artifact checksum in the index | **No such field** — unknown members are silently dropped, so adding one would require a format change | `index.ts:299-316` |
| Review of "the exact artifact DSH will install" | **Not possible from the index alone** for npm: the index names `name@version` and trusts the registry. Possible for git: the commit is the artifact. | §7.1 |

### 10.4 Answers

| # | Question | Answer |
|---|---|---|
| 1 | Files to include in a distributable package | Exactly what the published tarball would contain: `lib/` (build output), `cordis.patch.yml`, `package.json`, `README`, locale JSON, icon. Nothing from `test/`, `tsconfig.json`, `tsdown.config.ts`, `.plugin-manager/`, `.git/`. |
| 2 | Must be excluded | `node_modules/` (symlinked or hard-linked, workspace-specific), any `.env`, install logs, source maps if not intended, the publisher's `src/` unless the package publishes it deliberately. |
| 3 | Existing packaging/archive utility? | No package archiver. A Host-side streaming ZIP writer exists for session logs (pattern only), plus a renderer-side `zipSync` in the xlsx preview. `fflate` and `tar` are already root dependencies, so no new dependency is needed to add one. |
| 4 | Symlinks handled safely? | On the **read** path, yes (`localFiles` realpath containment). On the **write** path there is nothing yet, so a naive `zip -r` of a `link:` install would follow symlinks into the publisher's workspace. |
| 5 | Can a malicious archive escape extraction dir? | **Unknown** from DSH source: extraction is pnpm's, and no DSH-side check was found. Must be established against the pnpm version the Desktop bundles. |
| 6 | Can a plugin contain credentials or user data? | Not by DSH design (credentials and runtime data live outside the package). Cannot be excluded for arbitrary third-party packages that write next to themselves. |
| 7 | Existing integrity verification? | Lockfile integrity for installed packages; commit pinning for git sources; **no signature, no index-level checksum**. |
| 8 | Can Huaqiu review the exact artifact? | For **git**: yes — the commit is the artifact. For **npm**: only by fetching `name@version` from the registry itself (or by running its own registry, which the index can name per version). For **uploaded tarballs**: not expressible in the index, so the reviewed artifact and the installed artifact would have to be bound by Huaqiu's own out-of-band means. |

---

## 11. Compatibility and testing infrastructure

### 11.1 Version compatibility

```text
File: packages/boot/app-boot/src/plugin-compatibility.ts
Symbol: getDshRuntimeVersion, evaluatePluginCompatibility
Lines: 44-60, 87+

Observed behavior:
- The runtime version is this app-boot package's own `package.json.version`, read from disk (not from an env var).
- A plugin declares `engines.dsh` (a SemVer range) or, absent that, DSH peer package names; an unmet requirement yields
  {name, version, runtimeVersion, requirements{}} unless an exact-pair exemption exists.

Relevance:
- Huaqiu can publish one package per DSH line (e.g. `^0.2.2-rc.1`) and list several versions in one index entry —
  the index carries `engines.dsh` per version and the client filters/annotates compatibility per version.

Confidence:
- Confirmed
```

- Enforcement happens at **install** (`src/index.ts:984-985`), at **selection** (`1168-1179`), at **startup** (`profile.ts:699-700`, incompatible bundles are skipped and listed in `skippedBundles`), and at **listing** (`src/index.ts:554-555` — listed with an `incompatible-version` error rather than hidden).
- Exemptions: a per-profile `compatibility` file with exact `name@version` → allowed runtime versions, writable through `setVersionExemption` (`src/index.ts:436-459`). Grants require an explicit `acceptRisk`.
- Platform: `dsh.bundle.platforms` is checked with `assertBundlePlatform` at install and at listing; a bundle for another OS is listed with `listedByDefault: false` and `unsupported-platform`.
- **Multiple DSH versions in one index entry:** yes — one entry, several `versions[]`, each with its own `engines.dsh`; the client picks a compatible default (`listingOf`, `plugin-market/src/index.ts:476-495`).

### 11.2 Tests that already cover the POC's dependencies

| Area | Tests |
|---|---|
| Manager operations, locks, rollback | `packages/boot/plugin-manager/tests/manager.spec.ts`, `operations.spec.ts`, `operations-process.spec.ts`, `operation-logs.spec.ts` |
| Install specs / registry plan / git | `install-spec.spec.ts`, `registry.spec.ts`, `git-transport.spec.ts`, `github-connection.spec.ts` |
| Compatibility / patches / versions | `versions.spec.ts`, `patch.spec.ts`, `bundle-detail.spec.ts`, `official-install-target.spec.ts`, `build-approval.spec.ts`, `diagnostic.spec.ts` |
| Index parsing/validation | `packages/util/plugin-market-index/tests/plugin-market-index.spec.ts` |
| Market service (fetch, cache, annotate) | `plugin-market/tests/market.spec.ts`, `configuration.spec.ts`, `parse-thread.spec.ts`, `parse-worker.spec.ts`, `market-parse-failure.spec.ts`, `detail-*.spec.ts`, `repository-cache.spec.ts` |
| Discover UI | `ui-plugin-market/tests/discover.client.spec.tsx`, `market-store.client.spec.ts`, `browser-plugin.client.spec.ts`, `presentation.client.spec.ts` |
| Plugins page UI | `ui-plugin-manager/tests/*.client.spec.tsx`, `registry-probe.host.spec.ts` |
| End-to-end (real Host + browser) | `apps/web/tests/plugin-install-registry.e2e.ts`, `plugin-install-cancel.e2e.ts`, `plugin-install-github.e2e.ts`, `plugin-install-approve.e2e.ts`, `plugin-manager.e2e.ts`, `plugin-market-toolbar.e2e.ts`, `plugin-hmr-lifecycle.e2e.ts` |

The e2e harness can mount the market bundle explicitly (`profile: { bundles: ['@deepseek-ai/dsh-experimental-plugin-market-bundle'] }`, `apps/web/tests/plugin-market-toolbar.e2e.ts:72`), which is the ready-made seam for testing a Huaqiu tab against a fixture index.

**Test seams for the sharing integration:** none exist yet for the Share half — there is no method to test. The natural seams are (a) a `plugin-manager`-style spec test over a temporary profile with a `link:` fixture (the pattern `manager.spec.ts` already uses), and (b) an e2e run asserting the Share button only appears for eligible bundles.

---

## 12. POC feasibility matrix

| Operation | Expected owner | Result | Precise reason |
|---|---|---|---|
| **Enumerate installed plugins** | Existing DSH | **Existing** | `listBundles()` / `listPlugins()` already return everything the UI shows, including `enabled`, `installed`, `version`, `source`, `official`, `removable`, `updatable` and per-row state. |
| **Resolve distributable package** | Existing DSH or adapter | **Extension** | The Host can resolve the directory (`resolveBundleDir`), but no Remote returns it and nothing decides what is distributable. Requires a new Host method in a Huaqiu plugin that resolves the bundle dir, applies include/exclude rules, and refuses `link:`/installation-owned subjects. No upstream change needed. |
| **Select plugin for sharing** | DSH UI | **Extension** | `plugins.detail.actions` gives a slot with the bundle subject; **no per-card action slot exists**, so the entry point is the bundle detail page, not the Installed row. |
| **Generate submission archive** | Huaqiu integration | **New** | No package archiver exists (only a Host-side session-log ZIP writer and a renderer-side `zipSync` for xlsx). Must be written; `fflate`/`tar` are already dependencies, so no new dependency. |
| **Authenticate submitter** | Existing Huaqiu auth | **New** | No Huaqiu identity or token exists in DSH; the account surface is disabled and points at another provider. The `authorization` + `credentials` seams are the correct home for a new flow, but the flow is new. |
| **Upload package** | Huaqiu API | **New** | No generic upload client. Two multipart clients exist (DeepSeek Files API; client binary RPC), neither reusable for a Huaqiu endpoint. Host `fetch` + proxy works, so this is straightforward but new. |
| **Review submission** | Huaqiu backend | **N/A (out of DSH)** | — |
| **Publish approved package** | Huaqiu distribution | **N/A (out of DSH)**, with a constraint: the index can only publish **npm (optionally a named registry)** or **git@commit**. An object-store tarball cannot be expressed in an index. |
| **Generate plugin index** | Huaqiu backend | **Extension** | The reference generator exists but is a private app (`"private": true`) that reads an npm/git source list and emits only `metadata.keywords`. Huaqiu needs its own generator for `categories`/`labels`/`sortKeys`; the validator it must satisfy is a public workspace package (`@deepseek-ai/dsh-plugin-market-index`). |
| **Discover approved plugins** | Existing DSH index mechanism | **Existing** | `pluginMarket.search(url, query)` + the Discover tab, with per-version compatibility and per-entry installation state. Constraint: index must be public HTTPS, no redirects, no auth. |
| **Install community plugin** | Existing DSH installer | **Existing** | `installBundle(spec)` accepts exactly what `marketInstallTarget` produces (`name@version` or `git+…#commit[&path]`); the tab's `install(target)` reuses the page dialog, confirmation, cancellation and progress. |
| **Enable/disable installed plugin** | Existing DSH manager | **Existing** | `setBundleEnabled` / `setPluginEnabled`, persisted in `package.json` / `cordis.patch.yml`, applied by HMR. No new state. |

**Score (12 operations):** 4 Existing · 3 Extension · 0 Modification · 3 New · 2 N/A (Huaqiu-side).

Modification count is zero, which is the headline: nothing in the POC requires changing a DSH behaviour. The three New items are all *additive* code in a Huaqiu-owned package, and two of them (archive, upload) are ordinary Node work.

---

## 13. Answers to the required questions

**Question 1 — Sharing.** *Can the existing Plugin Manager reliably package an installed plugin for submission, or must the sharing workflow retrieve its original source separately?*

**It cannot package; it must retrieve the source separately.** Three independent reasons, all confirmed:

1. No Remote API exposes the installed package directory (`types.ts:73-114`; `plugin-inventory/src/index.ts:82-121`). The Installed page never sees a path.
2. There is no archive utility for packages (§10.2).
3. The installed directory is not the distributable artifact in at least two of the four install kinds — proven on disk for the `link:` case (§3.4), and structurally true for the hoisted registry case.

The reliable path is to make sharing **identity-based, not file-based**: identify the bundle as `name@version` plus its recorded source (`BundleInfo.source` already carries the written spec), then have Huaqiu obtain the artifact from npm or git itself. That works for every plugin that can be redistributed at all, and fails loudly for the one category that cannot (local development).

**Question 2 — Installation.** *Can Huaqiu publish approved plugins through the existing custom index and package installer without modifying DSH's installation protocol?*

**Yes**, with one hard constraint. The index → Discover → `installBundle` path is complete and unchanged (`plugin-market-index/src/index.ts:318-330` → `plugin-market/src/index.ts:229-252` → `plugin-manager/src/index.ts:941`). The constraint: the index's `MarketSource` union has only `npm` and `git` (`types.ts:44-58`). So Huaqiu must publish into either

- an npm-compatible registry (public npm, or its own registry named per version via `source.registry` — noting that a private registry is then asked *alone*, `registry.ts:69-75`), or
- a git repository with pinned commits.

A plain object-store artifact URL cannot be listed. It *can* be installed (a `.tgz` URL is a valid install spec, `install-spec.ts:80-82`), but only outside the index — i.e. only by a bespoke tab that calls `installBundle` directly, which forfeits the version/compatibility/update machinery the index provides.

**Question 3 — Identity.** *Can the existing package name and version serve as the initial marketplace identity, without introducing a separate plugin ID?*

**Yes, and nothing else can.** `name` is the only cross-machine identity in the model; `version` is exact SemVer on both sides. The entry id is a profile-local composition id and must not be used. Two caveats that belong in the design:

- Within one index, a duplicate name is rejected (`index.ts:306-312`) — that is the entire uniqueness enforcement. Across indexes, nothing is enforced (§7.3 #5).
- DSH performs **no ownership verification** of a package name. Namespace control is entirely Huaqiu's review responsibility, and the only corroborating signal available is `author`/`repository` in the index, which is self-asserted.

**Question 4 — UI.** *What is the smallest change required for Share and Community?*

- **Community Plugins:** one client package registering into `plugins.tab` (mirroring `ui-plugin-market/src/client/index.ts:55`), plus one configured index URL. **Zero** changes to the Plugins page. If the tab is to be about *Huaqiu* rather than *any* index, it can also call `pluginMarket.search` directly against the Huaqiu URL instead of using the source picker.
- **Share plugin from Installed:** one client contribution into `plugins.detail.actions` for the Share button, plus **new Host code** (a Huaqiu service) to resolve the directory, build the archive, authenticate and upload. The button itself is trivial; the Host half is the work.

Nothing else is required. No modification to `PluginManagerPage`, no new plugin model field, no new enabled state.

**Question 5 — Integration boundary.**

| Belongs in the Huaqiu DSH fork (client/desktop) | Belongs in the Huaqiu backend |
|---|---|
| The Community tab client package (or reuse of the shipped Discover tab with a preset index) | Index generation, hosting, and its signing/review pipeline |
| The Share UI contribution (`plugins.detail.actions`) | Submission API, review workflow, editorial labels |
| A Host-plane Huaqiu service: package resolution, archive assembly, credential flow, upload client | Artifact storage; either an npm-compatible registry or a git mirror |
| Composition rows: one Huaqiu bundle patch (config for index URL, service, tab) | Account/identity provider if Huaqiu identity does not already exist server-side |
| — optionally — `EXTENSION_BUNDLES`/`PROTECTED_PLUGINS` membership so the bundle is discoverable/protected | Version catalogue and compatibility policy per DSH line |

**Question 6 — Upstream compatibility.**

- *Isolated extensions (no upstream conflict):* the tab, the detail-page action, the index URL config row, a new Host service package, a new client package. All are additive; the fork already ships an additive bundle (`@huaqiu/hardware-engineering`) in exactly this way.
- *Would require modifying DSH core:* adding a directory/archive method **to `PluginManager` itself** (upstream package — do not); changing the index format to add a tarball source or a checksum (upstream format, versioned); making the index fetch send credentials; adding a per-card action slot on the Installed list.
- *Fork-owned files already diverged:* `packages/util/official-bundles/src/bundles.ts` and `packages/bundle/web-app/cordis.patch.yml`. Editing these is cheap today but each edit is a future merge conflict — prefer a Huaqiu bundle patch over editing the web-app patch.

**Question 7 — POC risks (ranked).**

1. **Installed directory ≠ distributable artifact.** A naive "zip the install dir" ships a developer checkout (with `workspace:*` deps) or a pnpm-flattened tree. *Resolve by making sharing identity-based (`name@version` + source), and refusing `link:`/installation-owned subjects outright.*
2. **No artifact binding between review and install.** The index carries no checksum and no signature; for npm, the reviewable object is the registry's `name@version`; for an uploaded tarball it is not expressible at all. *Resolve before implementation: either commit to "artifacts live in a registry we control" or add out-of-band verification.*
3. **No submitter identity.** There is no Huaqiu user in DSH; the product deliberately removed the account surface. Every submission is currently anonymous (`anonymous-user-id` is a home-scoped UUID). *Resolve as a product decision: adopt the `authorization`/`credentials` seam, or accept unauthenticated submission with server-side review.*
4. **Index hosting constraints.** `redirect: 'error'`, no headers, no auth, 128 MiB cap, 10-minute cache (`plugin-market/src/index.ts:424-444`). A CDN that 302s, or an auth-gated catalog, fails. *Resolve by serving one canonical static HTTPS document.*
5. **Registry topology.** A Huaqiu-hosted registry is treated as private and asked *alone* (`registry.ts:69-75`), so it must mirror or proxy the full transitive dependency closure, or installs fail without falling back. *Resolve by proxying npm upstream rather than hosting only Huaqiu packages.*

*Operational note (not a risk, but easy to miss):* Discover is not on by default. The market lives in an optional bundle (`OPTIONAL_BUNDLES`, `bundles.ts:84-100`) that the `desktop` profile template does not select, and `config.indexes` defaults to `[]`. A fork-side bundle patch that selects the market row and presets the index URL closes this; because the field is volatile, a user edit replaces the preset.

---

## 14. Recommended implementation boundaries

These are boundaries, not a design. Each follows from an evidence item above.

1. **Do not add a plugin id, a marketplace field, or an "enabled" flag to the manifest.** Identity is `name@version` (§13 Q3); enablement is `dsh.profile.bundles` + `cordis.patch.yml` (§5).
2. **Do not extend `PluginManager`.** It is an upstream package this fork has not modified at all (§2.3). A Share capability belongs in a new Huaqiu Host service that *uses* `resolveBundleDir` and `pluginManager.installBundle`, not in a patched manager.
3. **Share is anchored on a bundle, not on an inventory entry.** The install list is entry-shaped; the shareable unit is package-shaped (§3.2).
4. **The Share entry point is the bundle detail page.** `plugins.detail.actions` exists and receives `{name, version, installed, availability, official, enabled, rows}`. There is no per-card slot; adding one is a core change (§8.3).
5. **Refuse to share `link:`, `file:`, and installation-owned bundles.** They are either not the publisher's artifact or not the publisher's product (§4.4).
6. **Prefer the shipped Discover tab over a new discovery UI** unless Huaqiu needs a catalog that is not a plugin index. The tab, the filter model, the version/installation reconciliation and the install dialog already exist (§7.3, §8.2).
7. **Keep discovery and installation on the existing protocol.** Publish `name@version` (npm) or `url#commit` (git). Do not invent a second install path for a tarball unless you accept losing compatibility, update and rollback semantics (§13 Q2).
8. **Put authentication in the Host plane** using `ctx.authorization.registerFlow` + `ctx.credentials`, never in the renderer (§9.1).
9. **Copy `localFiles`' containment discipline** into any directory walk: realpath, re-check containment, refuse symlink escapes, regular files only (§10.2).
10. **Ship the index URL as configuration in a Huaqiu bundle patch**, not by editing the upstream web-app patch (§13 Q6).

---

## 15. Missing evidence and unresolved questions

Explicitly unresolved — do not fill these with assumptions.

| # | Question | Why it is unresolved | How to resolve |
|---|---|---|---|
| 1 | Does pnpm refuse a malicious archive that escapes the extraction root? | Extraction is pnpm's; no DSH-side check exists. | Test against the exact pnpm bundled by the Desktop (`apps/desktop-host/src/cli.ts:25-33`) with a crafted tarball. |
| 2 | Are hoisted `node_modules/<pkg>` trees byte-identical to the published tarball? | Only reasoned from `nodeLinker: hoisted` and hard-link store semantics; not measured. | `pnpm pack` a known package, install it into a scratch profile, diff the extracted package dir against `node_modules/<pkg>`. |
| 3 | Does `@huaqiu/hardware-engineering` install cleanly from a registry (not `link:`) on a clean Desktop? | Not present on this machine — the local profile uses a `link:` to the dev checkout. | Inspect a real installed Desktop (or run the packaged installer) and read `~/.huaqiu-eda/profiles/desktop/package.json`. |
| 4 | Is there any Huaqiu account/token available to the Host from the Desktop shell? | The desktop account backend talks to DeepSeek Platform and the fork disables the account UI. Whether a Huaqiu-branded platform origin is deployed was not established from source. | Check the deployed Desktop's `platformOrigin` config and whether an account can be signed in at all in that build. |
| 5 | Can the index be served from a CDN that redirects? | `redirect: 'error'` makes any redirect fatal; not tested against a real CDN. | Attempt a fetch against the intended hosting URL and observe. |
| 6 | Is a `workspace:`-dependent package installable from a tarball at all? | pnpm's handling of `workspace:*` in a published tarball is pnpm behaviour, not DSH behaviour. | `pnpm pack` inside the workspace and install the tarball in a scratch dir. |
| 7 | Does the Discover tab behave correctly in the Desktop's embedded browser (locale, fonts, icon `data:` URLs)? | Not exercised; only the web e2e harness covers it. | Run the packaged Desktop with the market bundle selected. |
| 8 | Does `setIndexes` survive a portable/profile move? | Settings persist through `settings.update`, whose storage was not traced here. | Read `packages/settings` persistence and confirm the file location and schema. |
| 9 | What happens to `.plugin-market/repositories` clones on uninstall/cleanup? | `RepositoryCache` LRU limits were read but not its lifecycle on profile changes. | Read `plugin-market/src/repository-cache.ts` fully. |
| 10 | Is the `plugin_market` agent tool useful for a Huaqiu workflow (agent-initiated install)? | Only its read-only listing shape was inspected. | Read `plugin-market/src/tools.ts` end to end. |

Also note two documentation-vs-reality divergences worth not trusting:

- The comment above the re-enabled `ui-plugin-manager` row still claims the fork ships no plugin management (`packages/bundle/web-app/cordis.patch.yml:317-327`).
- `plugin-market-index/src/index.ts:3` references a "plugin market index format Agent Note" that does not exist under `docs/`. The validator is the only authority.

---

## 16. Appendix — key files, symbols and references

### 16.1 Host plane

| File | Symbols | Lines | Role |
|---|---|---|---|
| `packages/boot/plugin-manager/src/index.ts` | `PluginManager` (312), `Config` (314), `listPlugins` (465), `listBundles` (489), `readBundles` (494), `inspect` (602), `listVersions` (662), `updateBundle` (713), `setPluginEnabled` (832), `setBundleEnabled` (850), `installBundle` (872), `waitForInstall` (1019), `cancelInstall` (1029), `removeBundle` (1046), `runPnpm` (1114), `selectBundle` (1168), `protectsManager` (1198), `reload` (1247), `change` (1259) | 1356 total | The only install/enable/remove implementation |
| `packages/boot/plugin-manager/src/types.ts` | `BundleInfo` (73), `PluginInfo` (55), `ChangeResult` (160), `InstallBundleOptions` (195), `PluginSpecInspection` (230), `PluginVersionList` (281), event declarations (417-453) | 454 | Shared contract |
| `packages/boot/plugin-manager/src/install-spec.ts` | `ParsedInstallSpec` (15), `parseInstallSpec` (69), `dependencySpec` (111) | 123 | Spec grammar (4 kinds) |
| `packages/boot/plugin-manager/src/registry.ts` | `OFFICIAL_NPM_REGISTRY` (14), `NPMMIRROR_REGISTRY` (17), `registryPlan` (54), `attributeFailure` (92) | 98 | Registry ordering; runs in both planes |
| `packages/boot/plugin-manager/src/patch.ts` | `writePluginEnabled` (25), `flatten` (12) | 78 | Enable/disable persistence |
| `packages/boot/plugin-manager/src/operations.ts` | `runProfilePnpm` (302+), `registryArguments` (633), `viewProfilePackage`, `runRecordPath` (209) | — | pnpm execution, logs, locking |
| `packages/boot/plugin-manager/src/official-install-target.ts` | `officialBundleInstallTarget` (24) | 58 | Catalog/optional bundle install spec |
| `packages/boot/plugin-market/src/index.ts` | `PluginMarket` (108), `Config` (111), `listIndexes` (180), `setIndexes` (201), `search` (229), `entry` (263), `readEntryDetail` (286), `sources` (386), `fetchIndex` (424), `readBody` (447), `listingOf` (476), `installationOf` (497), `compatibilityOf` (509) | 516 | Index discovery |
| `packages/boot/plugin-market/src/search.ts` | `MarketSearch.select`, CJK-aware tokenisation | 70+ | Filter / sort / fuzzy text |
| `packages/boot/plugin-market/src/tools.ts` | `plugin_market` agent tool (read-only listing) | — | Agent surface |
| `packages/host/plugin-inventory/src/index.ts` | `PluginInventoryGateway` (51), `readPluginInventory` (82) | 121 | Runtime entry projection |
| `packages/util/plugin-market-index/src/index.ts` | `parseMarketIndex` (299), `marketInstallTarget` (325), limits (28-43) | 330 | **The index format authority** |
| `packages/util/plugin-market-index/src/types.ts` | `MarketSource` (44), `MarketVersion` (67), `MarketPlugin` (77), `MarketIndex` (95), `MarketInstallTarget` (105) | 110 | Format types |
| `packages/util/plugin-detail/src/files.ts` | `localFiles` (115), `fetchBody` (179) | 200+ | Containment-checked reads |
| `packages/util/package-manifest/src/types.ts` | `DshPackageManifest` (8), `DshBundleManifest` (71), `DshClientManifest` (87) | 100 | Manifest schema |
| `packages/boot/app-boot/src/profile.ts` | `resolveBundleDir` (651), `packageDirFromAnchor` (629), `loadProfileDirectory` (678), `bundlePatchPaths` (69) | 762 | Directory resolution, composition |
| `packages/boot/app-boot/src/plugin-compatibility.ts` | `getDshRuntimeVersion` (44), `evaluatePluginCompatibility` (87) | 120+ | Version gating |
| `packages/util/official-bundles/src/bundles.ts` | `PROFILE_TEMPLATES` (10), `desktop` (31), `INSTALLATION_OWNED_PROFILE_TUPLES` (53), `OPTIONAL_BUNDLES` (84), `ON_DEMAND_BUNDLES` (103) | — | **Fork-modified** |
| `packages/util/official-bundles/src/plugin-manager.ts` | `PROTECTED_PLUGINS` (8), `HIDDEN_BUNDLES`, `EXTENSION_BUNDLES`, `MORE_BUNDLES`, `EXPERIMENTAL_BUNDLES` | — | Protection + ordering |
| `packages/util/home-paths/src/index.ts` | `HUAQIU_HOME_DIR_NAME` (133), `applyProductHome` (146) | 230 | **Fork addition** |
| `packages/util/http-proxy/src/index.ts` | `installProxyFromEnvironment`, `createRouteDispatcher` | 28 | Process-wide proxy |
| `packages/credentials/authorization/src/index.ts` | `AuthorizationService.registerFlow` | 40+ | Credential-acquisition seam |
| `packages/credentials/credentials/src/index.ts` | `credentialKey`, `CredentialRef` | 70+ | Secret storage seam |
| `packages/identity/anonymous-user-id/src/index.ts` | `ANONYMOUS_USER_ID_FILE_NAME` (32) | 60+ | Home-scoped pseudo-identity |

### 16.2 Client plane

| File | Symbols | Lines | Role |
|---|---|---|---|
| `packages/client/ui-plugin-manager/src/client/index.ts` | `apply` (94), `PANEL_ID` (83), `inject` (86), slot registration (122-174) | 175 | Plugins page mount |
| `packages/client/ui-plugin-manager/src/client/slot-contract.ts` | `SlotMap` (115), `PluginTabProps` (95), `PluginTabInstall` (83), `PluginDetailProps` (68), `PluginPackageRef` (44) | 179 | **The UI extension contract** |
| `packages/client/ui-plugin-manager/src/client/PluginManagerPage.tsx` | `CardHead` (428), detail page actions (630/673/745), tab render (1732), uninstall (1510) | 1900 | Page implementation |
| `packages/client/ui-plugin-manager/src/client/manager-store.ts` | `PluginManagerController` | — | Host event handling + install progress |
| `packages/client/ui-plugin-market/src/client/index.ts` | `apply` (38), `plugins.tab` registration (55) | 58 | **Discover precedent for a new tab** |
| `packages/client/ui-plugin-market/src/client/DiscoverSection.tsx` | `EntryCard` (111), `EntryDetail` (187), `SourcesDialog` (282), `Browser` (397), `DiscoverSection` (562) | 608 | Discovery UI |
| `packages/client/ui-plugin-market/src/client/market-store.ts` | `DiscoverController` (153), `selected` (43), `setIndexes` (405) | — | Discover state |
| `packages/client/ui-plugin-manager/src/index.ts` | `PluginRegistryProbe.fastest` (50) | 86 | npm vs npmmirror latency probe |

### 16.3 Composition and packaging

| File | Lines | Relevance |
|---|---|---|
| `packages/bundle/base/cordis.patch.yml` | 16-24 | `plugin-manager` row gated on `profileContext` |
| `packages/bundle/web-app/cordis.patch.yml` | 113, 328-330, 137-145, 416-424 | `plugin-inventory`, re-enabled `ui-plugin-manager`, disabled account/schedule |
| `packages/experimental/plugin-market-bundle/cordis.patch.yml` | 1-10 | The reference "add a market bundle" patch (2 rows) |
| `packages/experimental/plugin-market-bundle/package.json` | — | A bundle package that carries no code, only rows |
| `apps/plugin-market-generator/src/{generate,sources,metadata}.ts` | — | Reference index generator (private; keywords only, no categories/labels) |

### 16.4 Installed state observed on this machine

```text
~/.dsh/profiles/web/package.json
  dependencies: { "@huaqiu/hardware-engineering": "link:/Users/admin/code/dsh-pcb-eda/packages/hardware-engineering" }
  dsh.profile.bundles: [dsh-base, dsh-web-app, @huaqiu/hardware-engineering, dsh-experimental-plugin-market-bundle]

~/.dsh/profiles/web/pnpm-workspace.yaml
  packages: ['.'] · nodeLinker: hoisted · autoInstallPeers: false

~/.dsh/profiles/web/node_modules/@huaqiu/hardware-engineering -> ../../../../../code/dsh-pcb-eda/packages/hardware-engineering
  (contains src/, test/, tsconfig.json, tsdown.config.ts, node_modules/; 13 "workspace:*" dependencies; engines.dsh ^0.2.2-rc.1)

~/.dsh/profiles/web/.plugin-manager/logs/operation-*/pnpm.log
  (per-operation pnpm log; NOT inside any plugin package)
```

### 16.5 Commands used (all read-only)

```bash
git status --short; git log --oneline -15; git remote -v
git rev-list --count upstream/master..master; git rev-list --count master..upstream/master
git diff --stat fcc0ad4621 HEAD -- <plugin subsystem paths>
git show --stat HEAD
grep / rg over packages/**/src, apps/*/src
ls / cat / head over ~/.dsh/profiles/web (installed state)
```

No file in the target repository was modified; no dependency was added; no destructive command was run.

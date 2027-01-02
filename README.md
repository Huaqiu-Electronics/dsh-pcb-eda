# Huaqiu PCB EDA for DeepSeek Harness (DSH)

Brings Huaqiu electronic-design capabilities into
[DeepSeek Harness (DSH)](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) as
standalone, published DSH plugins: Huaqiu part search, symbol/footprint generation,
schematic / system-design generation, and the **Hardware Engineering** product —
schematic / PCB / 3D / BOM viewing of a real KiCad project, native-app launch, and
PCB / SMT order placement on eda.cn — with an eda.cn login flow and a local
preview-artifact store.

The codebase is migrated out of the HQ Edge monorepo into self-contained DSH plugins,
each able to stand on its own and be published to npm. The products are composed by a
single bundle package; see [Product composition](#product-composition-one-bundle-many-plugins)
and [Branch topology](#branch-topology-product-mainline-and-harness-consumers).

## Packages

| Package | Shape | What it does | Status |
|---|---|---|---|
| `@huaqiu/dsh-auth` | dual-face | eda.cn login HIT (embedded `auth.eda.cn` iframe) + sidebar login; node `huaqiuAuth` credential cache | Phase 0A — working |
| `@huaqiu/dsh-feedback` | dual-face | Help & feedback, independent email verification, feedback history and agent drafts | Web and Desktop bundle, HQ Edge catalog |
| `@huaqiu/dsh-artifacts` | node + routes | filesystem artifact store + HTTP preview routes; `huaqiuArtifacts` service | Phase 0B — working |
| `@huaqiu/dsh-huaqiu-workbench-themes` | browser Catalog | EE Studio light and dark workbench themes | working |
| `@huaqiu/dsh-tool-part-search` | node only | 4 part-search tools wrapping the published `@huaqiu/part-search` library | Phase 1 — **published v0.1.0** |
| `@huaqiu/dsh-tool-symbol-footprint` | dual-face | symbol / footprint generation over `wss://www.eda.cn/componentV2/chat` + dimension-confirmation HIT card | working |
| `@huaqiu/dsh-tool-schematic-gen` | dual-face | schematic + system-design generation via gen.eda.cn CopilotKit SSE + zip export + ECAD preview card | working |
| `@huaqiu/dsh-kicad` | node + skills | 10 KiCad PCB tools over the official KiCad IPC API, bundled with the `kicad-ipc` and `hardware-design-brief` skills | working |
| `@huaqiu/hardware-artifacts` | node + routes | host capability: project/board discovery, CAD installation resolution, schematic/PCB/BOM/3D export and the eda.cn order flow | working |
| `@huaqiu/dsh-hardware-ui` | dual-face | engineering navigation (Schematic / PCB / 3D / BOM / Order) + right-panel artifact viewer + order confirmation panel | working |
| `@huaqiu/hardware-engineering` | bundle | **the product bundle** — composes the plugin rows a profile mounts; ships as one versioned unit | working |

## Architecture

### DSH plugin model

Every package is a DSH plugin composed into a profile's layer stack by its
`cordis.patch.yml` (`dsh.bundle.patch` in `package.json`):

```yaml
# e.g. packages/dsh-tool-schematic-gen/cordis.patch.yml
- insert:
    - id: huaqiu-tool-schematic-gen
      name: '@huaqiu/dsh-tool-schematic-gen'
      inject: ['tools']   # node services this half depends on
```

Three plugin shapes:

- **Node-only** (`inject: ['tools']`, no `dsh.client`) — part search. Returns JSON,
  never renders UI, so there is no browser bundle.
- **Dual-face** (`inject: ['tools', ...]` + `dsh.client.inject: ['@deepseek-ai/dsh-client-runtime']`) —
  auth, symbol/footprint, schematic-gen. A cordis node half registers tools/services/routes,
  and a browser half registers React `tool.call.toolview` cards for human-in-the-loop steps.
- **Node + bundled skills** (`inject: ['skills', 'tools']`) — `dsh-kicad`. Registers tools
  *and* every skill under the package's `skills/` in the same `apply()`, so installing the
  plugin makes the skills available with no second installation step. The `skills/` directory
  ships in `files[]` and is located at runtime relative to the loaded module:

  ```js
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills')
  const skillDir = join(root, 'kicad-ipc')          // one directory per skill id
  ctx.skills.register({
    name: 'kicad-ipc',
    description,                                     // from SKILL.md frontmatter
    content: readFileSync(join(skillDir, 'SKILL.md'), 'utf8'),
    resourceBase: { kind: 'directory', path: skillDir },
  })
  ```

  `resourceBase` is what lets the agent resolve the skill's `scripts/` and `references/`
  relative paths. See `packages/dsh-kicad/README.md`.

### Product composition: one bundle, many plugins

The Workbench profile selects **one** Huaqiu bundle:

```jsonc
// $DSH_HOME/profiles/<profile>/package.json
"dsh": { "profile": { "bundles": [
  "@deepseek-ai/dsh-base",
  "@deepseek-ai/dsh-web-app",
  "@huaqiu/hardware-engineering"      // mounts the Huaqiu product rows
] } }
```

`@huaqiu/hardware-engineering` is not a plugin. It is composition plus a version
ledger:

| Concern | Where |
|---|---|
| Which rows mount, in what order, with what `inject` | `packages/hardware-engineering/cordis.patch.yml` |
| The same list, machine-readable | `packages/hardware-engineering/src/index.ts` (`HARDWARE_ENGINEERING_PLUGINS`) |
| Exact plugin versions tested together | its `dependencies` (`workspace:*` for all bundled plugins) |

Two rules explain most boot failures:

- **A dependency installs a package; the patch row activates it.** Adding a plugin
  to `dependencies` without an `insert:` row is a silent no-op.
- **Row ids must be unique per profile.** Each plugin's own `cordis.patch.yml`
  uses the same id as the bundle row on purpose, so double-mounting (bundle *and*
  profile-local `plugin add`) fails loudly instead of running two copies.

Xiaoqiu, ECAD Selection and HQPCB Lite are deferred until their maintainers complete the DSH 0.4 migration.

### Branch topology: product mainline and Harness consumers

For the rc.2 migration candidate, see [Harness branch retention and publishing](docs/spec/DSH-fork-sync-boundaries-plan-and-anti-conflict-patterns.md#branch-retention-and-publishing), [Windows x64 clean build and unsigned packaging](docs/spec/DSH-Windows-x64-clean-build.md) and the [fork migration record](docs/spec/DSH-fork-sync-boundaries-plan-and-anti-conflict-patterns.md).

```
dsh-pcb-eda main
  plugin code + product composition
       │
       ▼
npm (@huaqiu/hardware-engineering x.y.z)
       │ pinned by
       ▼
deepseek-harness master ──► DSH Desktop (Electron)
       │
       └── Desktop packaging + activation/distribution verification

deepseek-harness edge-headless ──► HQ Edge headless runtime
       (separate consumer; no @huaqiu product bundle)
```

- **This repo's `main` is the product integration mainline.** Plugin features,
  browser UI, shared product capabilities, tests, and the
  `@huaqiu/hardware-engineering` composition belong here.
- **Harness `master` owns the DSH Desktop product.** It contains the Electron
  shell, Desktop packaging workflow, and the pinned Huaqiu bundle version in
  `apps/cli/package.json`. Harness changes required by the shipped Desktop
  product land on this branch.
- **Harness `edge-headless` is the HQ Edge consumer build.** It is a separate
  headless distribution line and does not mount the Huaqiu Desktop bundle.
  Do not treat it as a Desktop release branch.
- The former Harness `desktop` branch is deprecated. Do not target it for new
  development or release work.
- All `@huaqiu/*` packages are versioned and released as one coordinated unit
  (`scripts/bump.mjs`); the bundle is the consumer-facing release unit.

A product feature normally requires changes only in this repository. Work in
`deepseek-harness` when a Harness-owned capability is missing or when updating
the Desktop consumer pin / packaging integration. See [Workbench](#standalone-hardware-engineering-workbench)
for the normal product inner loop and the Desktop integration path.

### Node half (cordis plugin)

- Registers agent-visible tools via `ctx.tools.register` (`defineTool`), e.g.
  `generate_schematic_from_description`, `generate_system_module_graph`.
- Provides cross-plugin services via `ctx.provide`:
  - `huaqiuAuth` (`@huaqiu/dsh-auth`) — capability API `isAuthenticated()` /
    `getAccessToken()` / `getUserInfo()`; token is never baked in.
  - `huaqiuArtifacts` (`@huaqiu/dsh-artifacts`) — in-process artifact store; tools call it
    directly (no HTTP loopback).
- Mounts plugin-owned HTTP routes on `ctx.webServer` (the smallest supported extension
  point — DSH's `apiProxy` dispatch table is closed):
  - `/api/v1/huaqiu/auth` — browser→node credential channel.
  - `/api/v1/huaqiu/artifacts/<id>` + `/content` — preview metadata / raw bytes.

### Browser half (React HIT cards)

- Registers `tool.call.toolview` slot entries keyed by tool name, replacing the stock JSON
  fallback. Cards are rendered from the frozen `ToolCallBlock` via a pure projection, and
  human answers (e.g. "regenerate") are sent back to the agent through
  `sessions.binding(sessionId).session.prompt`.
- Reads the auth plugin's localStorage credential cache (`huaqiu.dsh.auth`) for display.
- Renders ECAD previews with the published `@huaqiu/ecad-renderer` (`renderSchematic` for a
  single sheet, `loadProjectZip` → root sheet for a project zip).

### Cross-plugin dependencies

```
@huaqiu/dsh-tool-symbol-footprint ──► huaqiuAuth, huaqiuArtifacts
@huaqiu/dsh-tool-schematic-gen   ──► huaqiuAuth, huaqiuArtifacts
@huaqiu/dsh-tool-part-search     ──► (none — public API only)
@huaqiu/dsh-hardware-ui          ──► hardware-artifacts HTTP routes (viewer/order data)
@huaqiu/hardware-engineering     ──► every product package (composition + version ledger)
```

Tools require the auth/artifacts services at runtime; a `needs_auth` result is returned
when the eda.cn login is missing (never a hard throw — it surfaces a login HIT instead).

## Dataflow

### Authentication (login HIT)

```
browser ──► auth.eda.cn iframe ──postMessage (category-1 envelope)──► parse (validate
envelope) ──► localStorage cache ──► POST /api/v1/huaqiu/auth/session
      ──► node InMemoryHuaqiuAuthService ──► tools read getAccessToken()/getUserInfo()
```

The origin gate is intentionally dropped (the harness runs fully offline on `127.0.0.1`),
but the envelope is still validated (`category: 1` + well-formed `token`/`userId`) so
unrelated window messages can never corrupt the cache. Envelope types:
`update_access_token`, `logout`, `close_dialog`.

### Part search (node only, no auth)

```
agent → tool → @huaqiu/part-search library → kiapi.eda.cn → JSON → agent
```

### Symbol & footprint (datasheet image → KiCad files)

```
agent → tool → resolve account (huaqiuAuth) → WebSocket wss://www.eda.cn/componentV2/chat
  → generated .kicad_sym / .kicad_mod → store in huaqiuArtifacts (in-process)
  → result JSON { artifact ids } → browser card fetches /content → renders via ecad-renderer
```

Footprint generation is **human-in-the-loop**: dimensions extracted from the image are
returned as a `needs_confirmation` result; the browser card shows a dimension editor, the
user confirms/corrects, and only then does the agent call
`generate_footprint_from_dimensions`.

### Schematic & system design (CopilotKit SSE + zip export)

```
agent → tool → resolve account → POST gen.eda.cn/api/copilotkit (SSE stream,
STATE_DELTA → STATE_SNAPSHOT) ──►
  schematic: extract inline .kicad_sch sheets → store each as 'schematic' artifact
  system:    extract module_graph → POST gen.eda.cn/api/modular_circuit/export-zip
             → store the KiCad project zip as 'zip' artifact (single source of truth)
→ result JSON { artifact ids } → browser card fetches /content (text for a sheet,
  ArrayBuffer for a zip) → renders the sheet (or the root sheet matching the
  .kicad_pro name) via ecad-renderer → download / regenerate / inspect
```

The backend design agents are slow (single runs routinely take 9–12+ minutes), so the
SSE/tool budget is **30 minutes** (`HTTP_TIMEOUT_MS = 1_800_000` in
`packages/dsh-tool-schematic-gen/src/sse.ts`).

### Artifacts

Filesystem-backed store under `~/.dsh/artifacts/dsh-artifacts` with `meta.json`,
atomic writes, TTL expiry, a `maxBytes` cap, and strict id validation (`^art_[0-9a-f]+$`).
The `/content` route returns **already-decoded bytes** (base64 is decoded at store time) —
clients must read it as an `ArrayBuffer`, never as text.

## Development

### Prerequisites

- Node ≥ 22, pnpm 11 (`pnpm-workspace.yaml` globs `packages/*`).
- The `dsh` CLI is on public npm as `@deepseek-ai/dsh` — run with `npx` to avoid a
  global install.

### Commands

```bash
pnpm install
pnpm -r typecheck      # tsc --noEmit per package
pnpm -r test           # vitest per package
pnpm -r build          # tsdown → lib/
pnpm -r pack --dry-run # confirm npm-packable output
pnpm run check:publish # pre-publish integrity gate (entry/client/patch/exports)
```

### Standalone Hardware Engineering (Workbench)

The Workbench dev loop runs the official DSH **web profile**. The isolated
`$DSH_HOME/profiles/web` profile links `@huaqiu/hardware-engineering` from this
checkout with `link:`, so the running server loads the locally built
`packages/*/lib` output. This exercises the same plugin rows, browser bundle,
and routes without rebuilding or reinstalling the Electron application.

DSH Desktop is developed from the Harness `master` checkout. Its official
development command is `pnpm run dev:desktop`; it builds the Harness Host,
Client bundles, Web frontend, and Electron shell, prepares a disposable Desktop
project and primary runtime, then launches Electron. Use
`pnpm run start:desktop` only when those build artifacts are already current.
This is the Harness desktop-shell development loop, **not** an automatic link to
the uncommitted `dsh-pcb-eda` workspace. By default, the Desktop dependency
closure uses the published Huaqiu bundle version pinned in Harness
`apps/cli/package.json`.

| Step | Web profile (product inner loop) | DSH Desktop (Harness loop) |
|---|---|---|
| Code under test | local product workspace via `link:` | Harness checkout + pinned bundle dependency |
| Build | product packages and linked clients (or none with `--no-build`) | Harness Host, Client, Web, Electron and runtime preparation |
| Install | profile `pnpm install`, only when dependencies/links change | disposable Desktop project prepared by the Harness script |
| Boot | `dsh web` at `127.0.0.1:3080` | Electron via `dev:desktop` / `start:desktop` |
| Feedback | reload the browser tab; restart server for Host changes | Electron reload/restart; these actions do not rebuild source |

```bash
pnpm dev:workbench             # build product packages and linked clients, reset the profile, boot
pnpm dev:workbench --no-build  # boot the current lib/ (host untouched, docs/tests)
pnpm dev:workbench --all       # rebuild every workspace package
pnpm dev:workbench --no-install  # skip the profile install (links already correct)
DSH_ECAD_SELECTION_DIR=/path/to/dsh-tool-catch/apps/dsh-tool-ecad-selection pnpm dev:workbench --ecad-selection --no-open
```

It requires the Harness repo as a **sibling** (`<code>/deepseek-harness`, normally
checked out on `master` and exposing `pnpm dsh`), then:

1. builds the product packages and linked client plugins;
2. selects `dsh-base`, `dsh-web-app` and `@huaqiu/hardware-engineering` in the
   web profile, removing stale individual Huaqiu bundle entries;
3. installs the profile links and points the Harness installation at this checkout;
4. starts `dsh web` at `http://127.0.0.1:3080`, using the dedicated
   `~/.dsh-workbench` home by default.

What to rebuild after a change:

| Change | Reaction |
|---|---|
| node half (`src/*.ts`, routes, export/order logic) | build that package, restart the server (rows compose at boot) |
| browser half (`src/client/*`) | build the package, reload the tab (assets are served `no-cache`; restart if the old bundle persists) |
| a `cordis.patch.yml` row, a new plugin, a new dependency | full `dev:workbench` (profile + lockfile change) |
| unit-level work | `pnpm --filter ./packages/<pkg> test`, no server |

### HQ Edge plugin development in local DSH

With the sibling `deepseek-harness` checkout ready, build the workspace plugins
and start the local web profile:

```bash
pnpm -r build
pnpm dev:edge-headless
```

The launcher runs `pnpm dsh plugin --profile web add` with local package paths
and starts `pnpm dsh web` at `http://127.0.0.1:3081`. It uses the same workspace allowlist
as the HQ Edge plugin catalog (`CATALOG_PLUGIN_NAMES` in `scripts/utils/packages.mjs`).
It includes plugins for both KiCad and HQ EDA. Standalone DSH skips entries
that require the `hqEdge` service, and the launcher only links workspace packages.
The HQ Edge checkout and distribution are unnecessary.

For `@huaqiu/dsh-feedback`, the launcher loads the plugin's own patch.
`pnpm dev:workbench` loads the product bundle's feedback row. HQ Edge packaging
uses the published `@huaqiu/dsh-plugin-release-manifest`, so a catalog change
reaches packaging when the new manifest version is published.

The default home is `~/.dsh-edge-headless`. Workbench and Edge can run
simultaneously:

| Launcher | Default `DSH_HOME` | Default URL |
|---|---|---|
| `pnpm dev:workbench` | `~/.dsh-workbench` | `http://127.0.0.1:3080` |
| `pnpm dev:edge-headless` | `~/.dsh-edge-headless` | `http://127.0.0.1:3081` |

Both use the `web` profile inside their own home. Override `DSH_HOME` and
`DSH_PORT` as needed, but never share a home between modes. Each launcher
rejects the other mode's profile before modifying it. If the port is occupied,
the launcher exits with a diagnostic; stop the old server manually or select
another port. No process is killed automatically. The previous Workbench
`~/.dsh` home is left untouched; explicitly select it only if it is dedicated
to Workbench. Rebuild the edited package and restart to pick up changes.
Use `--no-open` to skip opening a browser.

### Testing unreleased product code in DSH Desktop

The normal `dev:desktop` command does not automatically consume this repository's
uncommitted workspace packages. For a Desktop build that must include unreleased
Huaqiu code (for example, pre-release validation or an offline build), use the
dedicated procedure in
`.agents/skills/huaqiu-desktop-offline-bundle/SKILL.md`. It packs the product
dependency closure into local tarballs, applies explicit local overrides in the
Harness checkout, refreshes the lockfile and Desktop runtime package set, and
verifies package inclusion and plugin activation.

Do not substitute ad hoc `link:` dependencies or manual edits under
`node_modules`. For normal development, keep iterating in the Web profile; for
normal releases, publish the coordinated package set and update the bundle pin
on Harness `master` through the release procedure.

Per-package layout:

```
packages/<pkg>/
  src/index.ts        # cordis plugin entry: name, inject, apply()
  src/tools.ts        # agent tool bodies (defineTool)
  src/client/         # browser half: HIT cards (React), ecad helpers, theme
  skills/             # optional bundled skills (dsh-kicad) — must be in files[]
  cordis.patch.yml    # profile insert
  tsdown.config.ts    # build → lib/ (client bundle for dual-face packages)
  test/               # vitest
```

Smoke-test scratch space lives in `.smoke/` (a throwaway `DSH_HOME` so nothing touches the
real DSH home).

### Repository skills

`.agents/skills/` contains repo-scoped Codex skills for workflows that need
more detail than the root instructions. Read the relevant skill when doing that
work; there is no need to install or symlink them into a user-level skill store.

| Skill | Use it for |
|---|---|
| `dsh-product-bundle-integration` | Plugin package shape, bundle row/dependency/ledger parity, activation failure modes, and choosing the correct Harness branch |
| `dsh-web-profile-dev-loop` | Starting the local Web profile, deciding what to rebuild/restart, and validating product changes |
| `huaqiu-desktop-offline-bundle` | Testing unreleased Huaqiu packages inside a Desktop build using local tarballs |
| `eda-host-integration` | EDA host identity, authentication, and host integration boundaries |
| `dsh-prompt-authoring` | Prompt composition and agent context |

DSH runtime skills shipped inside plugin packages (for example,
`packages/dsh-kicad/skills/`) are product assets and are distinct from these
repository/Codex skills.

## Releasing to npm

Every Huaqiu-owned package under `packages/` shares one repository release
version — public and private/internal workspace packages alike (including
private plugins and internal libraries), plus the root marker and the
`release-manifest` package and catalog stamps. New packages are discovered
automatically and must not drift to an independent version. **Versioning is
repository-wide; publication stays selective**: only packages explicitly
classified as publishable (`publishablePackages()` — non-private packages)
enter npm publication, while private packages keep their shared version without
being published. Whether a package is user-visible in the release catalog is a
separate, explicit allowlist (`CATALOG_PLUGIN_NAMES` in
`scripts/utils/packages.mjs`). Publishing follows the community DSH-plugin
patterns (see `/Users/admin/code/dsh-plugin`): a Git tag `vX.Y.Z` triggers the
release pipeline, and the tag must equal every workspace package version.

### 1. Bump

```bash
node scripts/bump.mjs --check              # validate alignment only; no writes
node scripts/bump.mjs patch --dry-run      # preview the plan; no writes/lockfile
node scripts/bump.mjs patch                # or minor|major, or an explicit 0.7.14
```

`--check` exits non-zero if any workspace package, root manifest, release-manifest
package, or catalog version stamp disagrees with the shared version. `--dry-run`
prints the exact plan without mutating files or refreshing the lockfile.

`bump.mjs` keeps the root marker and **every** workspace package (private ones
included) on one version and rewrites the hardcoded in-workspace peer references
(`^0.0.0` → `^<new>`). It can force-resync an out-of-sync workspace by passing an
explicit version. Publishing eligibility is unaffected by version alignment.

### 2. Commit + tag

```bash
git add -A
git commit -m "chore: release v0.1.1"
git tag v0.1.1
git push origin main --tags
```

### 3. GitHub pipeline

- `.github/workflows/ci.yml` — on push/PR: install → typecheck → test → build →
  pack dry-run → `check:publish`.
- `.github/workflows/release.yml` — on tag `v*` (or manual dispatch with `version` /
  `publish` / `dry_run` inputs): validates every package version against the tag, runs the
  full gate (incl. `check:publish:release` which requires a clean tree), then publishes
  via `node scripts/publish.mjs --provenance`.

Publishing uses **npm Trusted Publishing (OIDC)** — no `NPM_TOKEN` secret needed (it is
only a fallback). One-time setup on npmjs.com for each `@huaqiu/*` package: Settings →
Publishing access → Add Trusted Publisher → GitHub Actions, org `Huaqiu-Electronics`,
repo `dsh-pcb-eda`, workflow `release.yml`.

### Local / manual checks

```bash
node scripts/check-publish.mjs              # entry/client/patch/exports integrity
node scripts/check-release-version.mjs 0.1.1 --tag v0.1.1
node scripts/publish.mjs --dry-run          # build + gate + pack, nothing published
node scripts/publish.mjs                    # live publish (auth via OIDC or NODE_AUTH_TOKEN)
```

Publishing is idempotent: a version already on npm is skipped, never re-published.
Packages publish in **topological** order (leaves first, so providers land before
consumers), computed from the workspace graph — `dsh-auth` / `dsh-artifacts` before
the tool packages, `hardware-artifacts` / `dsh-hardware-ui` before
`hardware-engineering`.

## How to use

### Install

Install **the bundle**, not the individual plugins — one dependency mounts every
Huaqiu row, and adding plugins separately duplicates row ids:

```bash
npx @deepseek-ai/dsh plugin --profile web add @huaqiu/hardware-engineering
npx @deepseek-ai/dsh web --no-open     # then open http://127.0.0.1:3080
```

From this checkout, use the launcher instead — it links the bundle with `link:` and
normalises the profile for you:

```bash
pnpm dev:workbench    # build + link + boot → http://127.0.0.1:3080
```

`dsh plugin add ./packages/<pkg>` still exists for isolating a single package, but a
profile containing both the bundle and a child plugin will fail boot on duplicate
row ids. See [Workbench](#standalone-hardware-engineering-workbench).

### Login (required for eda.cn-backed tools)

The generation tools require a Huaqiu EDA (eda.cn) account. Log in via the **华秋EDA AI**
button in the sidebar, or let the agent trigger a login HIT — a card with an embedded
`auth.eda.cn` iframe appears and the agent waits for you to finish before retrying.
Part search does not require login.

### Agent usage

Ask in natural language, e.g.:

- *"Find the eda models for `<part>`"* (part search)
- *"Convert /path/to/datasheet.png into a footprint"* (footprint — confirm the extracted
  BGA/QFP dimensions in the card)
- *"Generate a schematic for a minimal ESP32 dev board using the schematic gen tool"*
- *"Create a mini ESP32 design using the system design tool"* (system design → project zip
  preview)

### Hardware Engineering (project viewer + ordering)

Designate a KiCad installation in **Settings** (a KiCad root or a `kicad-cli` path),
then point the workspace at a KiCad project. The conversation header carries five
destinations — **Schematic / PCB / 3D / BOM / Order** — which drive the right panel;
the panel stays mounted when collapsed or expanded so switching destinations does not
re-read the project.

Ordering is two steps by design: preview (select board, quantity, review the package
summary) then **Submit PCB order** / assembly order behind an explicit confirmation.
The host exports gerbers/drill/positions, uploads multipart to the eda.cn order
endpoint, and hands the **final order page** to the OS browser (`Open in browser`
re-opens it later). Payment and address happen on that page — this plugin never
collects them.

Both order kinds need the Huaqiu login: hqpcb is a Huaqiu business, so the same
access token authenticates the API and signs the order page. Without a session (or
an explicit `HUAQIU_ACCESS_TOKEN`) placing is refused before anything is uploaded.
The final URLs are the ones the page itself uses —
`…/mycenter/orders/pcb/quote?type=PCB&id=…&guid=…&tid=354&token=…` and
`…/mycenter/orders/smt/quote?id=…&source=bom&token=…` — not the raw backend reply
(kept as `responseUrl` for diagnostics).

### Runtime configuration (env)

| Variable | Default | Used by |
|---|---|---|
| `HQ_EDA_COPILOTKIT_URL` | `https://gen.eda.cn/api/copilotkit` | schematic / system design |
| `HQ_EDA_EXPORT_ZIP_URL` | `https://gen.eda.cn/api/modular_circuit/export-zip` | system design zip export |
| `HQ_EDA_COMPONENT_WS_URL` | `wss://www.eda.cn/componentV2/chat` | symbol / footprint (whitelist-checked) |
| `HQ_EDA_COOKIE` | — | optional cookie for schematic backend |
| `HUAQIU_ORDER_BASE_URL` | `https://www.eda.cn` | PCB / SMT order upload endpoint (point it at a stub for e2e) |
| `HUAQIU_ACCESS_TOKEN` | — | optional order upload credential; used only when the logged-in session has none |

## Phase status

- **Phase 0A** `dsh-auth` — login HIT + node credential cache: working.
- **Phase 0B** `dsh-artifacts` — filesystem store + preview routes: working.
- **Phase 1** `dsh-tool-part-search` — first published plugin (`v0.1.0`): done.
- **Phases 2–3** `dsh-tool-symbol-footprint`, `dsh-tool-schematic-gen` — tools + React HIT
  cards + ECAD preview: implemented and exercised end-to-end; publishing tracked in
  `docs/tasks/` (see `phase0-implementation-spec.md` and `comment-on-migration-plan.md`
  for the exact contracts).
- **Hardware Engineering** `hardware-artifacts` + `dsh-hardware-ui` +
  `hardware-engineering` — project discovery, five-destination viewer, BOM / 3D export,
  native launch, PCB / SMT ordering: implemented; gate-by-gate evidence in
  `docs/m1/hardware-engineering-artifact-viewer-poc-impl-report.md`. Desktop
  distribution verification (Windows x64, 24/24 activation) is performed in the
  Harness `master` checkout.

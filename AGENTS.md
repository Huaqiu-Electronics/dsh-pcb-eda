# Repository instructions

These instructions apply to the entire `dsh-pcb-eda` repository. More specific `AGENTS.md` files may add rules for their subtrees.

## Repository purpose and ownership

This repository owns Huaqiu's DSH product code: independently packaged plugins, shared product capabilities, runtime skills, and product composition. The DSH platform, core runtime, Electron shell, and platform-owned APIs belong to `deepseek-harness`.

Keep a change in this repository when an existing DSH extension point can support it. Change the Harness only when the required behavior belongs to the Harness itself or an existing extension point is demonstrably insufficient. Before a cross-repository change, identify the missing contract, owning repository, target branch, and affected consumers.

Current branch topology:

- `dsh-pcb-eda` `main`: product/plugin integration mainline.
- `deepseek-harness` `master`: Desktop product, Electron shell, and desktop release line.
- `deepseek-harness` `edge-headless`: headless Harness build consumed by HQ Edge.
- The old Harness `desktop` branch is deprecated.

Do not infer current branch ownership from stale prose in older documentation. Prefer the current repository skills and the target Harness branch's development documentation; correct stale documentation when it is within the task scope.

## Read before changing

1. Read the root `README.md`, the owning package's README, relevant tests, and the skill/spec that owns the behavior.
2. Identify the owning package and boundary: Host/node, browser/client, shared service, runtime skill, product composition, or Harness integration.
3. Trace the existing execution path and locate the authoritative source of truth before adding a registry, schema, state store, prompt builder, configuration path, or abstraction.
4. Identify all affected consumers: DSH Web, DSH Desktop, HQ Edge/headless, standalone plugin installation, and published package consumers as applicable.
5. Check the owning package's scripts and current workspace toolchain before selecting commands. State assumptions when repository evidence is incomplete.

Useful repository skills (read the relevant one; do not load every skill for every task):

- `.agents/skills/dsh-web-profile-dev-loop/SKILL.md` — normal Huaqiu product inner loop.
- `.agents/skills/dsh-product-bundle-integration/SKILL.md` — plugin activation, bundle composition, and release boundary.
- `.agents/skills/dsh-fork-sync/SKILL.md` — resume the rc.2 Harness migration, verify the candidate branches and track release gates.
- `.agents/skills/huaqiu-desktop-offline-bundle/SKILL.md` — local tarball integration and Desktop offline bundle procedure.
- `.agents/skills/dsh-prompt-authoring/SKILL.md` — prompt composition and agent context.
- `.agents/skills/eda-host-integration/SKILL.md` — EDA host identity, authentication, and host integration.

## Development workflow: product versus Harness

### Huaqiu product development

The Standalone Hardware Engineering dev loop runs the official DSH Web profile from this repository.

```sh
pnpm dev:workbench
```

The bundled launcher builds the product packages and linked client plugins, configures the isolated Web profile to mount the local product bundle, installs profile dependencies when needed, and starts `dsh web` at `127.0.0.1:3080` with default `DSH_HOME=~/.dsh-workbench`.

Supported options:

- `--no-build`: reuse current package `lib/` output.
- `--all`: rebuild every workspace package.
- `--no-install`: skip profile installation when links/dependencies are already correct.

Use package-local tests for isolated changes. Rebuild the owning package before testing built output. A node/Host change generally needs a package build and server restart; a browser/client change needs a package build and browser reload (restart if stale assets remain); changes to bundle rows, dependencies, or new plugins require the full standalone launcher.

Use `pnpm dev:edge-headless` to test local HQ Edge catalog plugins individually in the sibling Harness web profile. It skips plugins requiring `hqEdge` and defaults to `~/.dsh-edge-headless` on port 3081. Both launchers support `DSH_HOME` and `DSH_PORT` overrides, reject the other mode's home, and fail safely if the port is occupied. Stop an old server manually; never kill another process by port.

### DSH Web and Desktop platform development

When changing Harness-owned code, work in the sibling `deepseek-harness` checkout and follow its own `AGENTS.md`, `docs/development.md`, and `apps/desktop/README.md`. The current Harness desktop development command is:

```sh
pnpm run dev:desktop
```

It builds the current Harness Host, Client bundles, Web frontend, and Electron shell; projects the built CLI and private Desktop Host packages plus their workspace dependencies into a disposable Desktop npm project; prepares the target primary runtime; and launches Electron from that development project. It does not rebuild when using the Desktop menu's Reload Page or Restart App and Host commands.

The Desktop development state is isolated under `apps/desktop/.desktop-build/development/` (home, disposable project, and Electron user data). An explicit `DSH_HOME` replaces the development home. Use `pnpm run start:desktop` only after the required build has already completed. First-time runtime preparation may download locked dependencies.

Harness Web commands are `pnpm run dev:web` and `pnpm run start:web`. `dev:web` also watches/rebuilds browser bundles; Desktop's `dev:desktop` builds and launches Electron but is not the plugin source inner loop.

### Integrating unreleased Huaqiu code into Desktop

Do not assume that running `dev:desktop` automatically consumes the current `dsh-pcb-eda` working tree. The normal Desktop consumer resolves the published Huaqiu bundle version pinned by the Harness checkout. The Web-profile loop is the supported fast path for local product code.

When a task specifically needs unreleased Huaqiu packages inside the Desktop dependency closure, follow `.agents/skills/huaqiu-desktop-offline-bundle/SKILL.md` and its scripts/references. That procedure packs the product dependency closure into local tarballs, wires explicit local overrides in the Harness checkout, refreshes the package set and lockfile, and verifies the installed runtime and activation rows. Treat this as an explicit integration/build procedure, not as an implicit side effect of the Desktop launcher. Do not replace it with ad hoc `link:` dependencies or hand-edited `node_modules`.

For normal releases, publish the coordinated Huaqiu package set and update the bundle pin on Harness `master` through the documented release procedure. Do not publish, bump versions, or change consumer pins during ordinary feature work.

## Architecture invariants

- Preserve DSH plugin conventions: package entrypoints, `apply()` lifecycle/disposer, Cordis injection declarations, `cordis.patch.yml`, exports, build output, and npm `files` must agree.
- A dependency installs a package; the product bundle's patch row activates it. Keep dependencies, patch rows, and the machine-readable package ledger in parity. Row IDs must remain unique within a profile.
- Keep Host/node and browser/client faces separate. Do not import browser-only dependencies into Host execution or Host-only modules into browser bundles.
- Treat cross-plugin services, tool schemas, and host capabilities as explicit contracts. Reuse the existing owner and typed result/error envelopes; do not create parallel APIs or duplicate authoritative state.
- The active EDA host is authoritative for live design state. Never fabricate host state or claim a mutation succeeded without host/tool confirmation. Preserve explicit confirmation and failure semantics for destructive operations.
- Keep DSH prompt contributions narrow: schemas own parameter constraints; tool descriptions own invocation guidance; skills own multi-step procedures; capability prompt sections own capability-specific invariants; only cross-domain invariants belong in the global prompt.
- Distinguish Codex/repository skills under `.agents/skills/` from DSH runtime skills shipped under package `skills/`. Runtime skills are product assets: preserve their registration, `resourceBase`, relative `scripts/` and `references/`, package `files`, and runtime paths.
- Preserve the product split between the Desktop bundle (`packages/hardware-engineering`) and HQ Edge/headless release manifest. A package intended only for HQ Edge must not be added to the Desktop bundle without an explicit product decision.
- Prefer neutral, EDA-independent contracts for shared capabilities. Keep host-specific adaptation at the host boundary; do not make the product model or service contract KiCad-shaped unless that is the explicit scope.

## Data and generated-file ownership

- Plugin installation/package directories are read-only sources for code, templates, and shipped resources. Never write runtime-generated project files, previews, reports, caches, or final deliverables into an installed plugin directory or derive a persistent data directory from `import.meta.url`.
- Project files, design scripts, build reports, intermediate artifacts, and previews belong in the active session's authorized workspace, organized by project. Final engineering deliverables belong in the workspace unless the user or an explicit product contract selects another destination.
- Use the system temporary directory only for short-lived internal operations; clean up temporary data after success, failure, or cancellation. Do not use it for persistent state.
- Put cross-session plugin state in the product/runtime's documented user-data location, using the supported home/path resolver and dynamically resolved user home. Do not hardcode usernames, OS-specific home paths, or assume the package installation directory is writable.
- Keep DSH-managed session/profile data under the configured `DSH_HOME`; do not repurpose it as an arbitrary plugin cache root. HQ Edge-specific persistent data may use its documented `HQ_EDGE_HOME` / `.hq-edge` contract only when the consuming runtime is HQ Edge. Do not apply HQ Edge storage conventions indiscriminately to Desktop.
- Do not add compatibility reads, fallback writes, or automatic migrations for obsolete package-installation data paths unless the task explicitly requires a migration. Update documentation and tests when storage ownership changes.

## Desktop Huaqiu order links

Desktop uses the `token` query parameter to synchronize its login with Huaqiu
order pages. This is an intentional product requirement for PCB, PCBA, 3D
printing and CNC quotes and order lists. Always include the current token in
the final vendor URL, including when opening an old order or using the system
browser. Keep this handoff enabled. If the login is missing, prompt the user
to sign in before opening the page.

The session stores the stable order reference in the tool result and the
agent's link. A user can sign in again or change accounts between visits.
Resolve the login on every open and replace any old `token` from a historical
link. Preserve the vendor order identifiers and other query parameters. Use
`HardwareArtifactService.resolveOrderUrl` for Desktop navigation and
`openHuaqiuOrders` for the workbench order-list handoff. Test token rotation
and verify that reopening an order never submits it again.

## Change and verification discipline

- Prefer the smallest complete change. Avoid unrelated cleanup, broad renames, speculative frameworks, and drive-by refactors.
- Preserve public behavior and compatibility unless the task explicitly authorizes a contract change. For contract changes, update known producers, consumers, tests, and documentation together.
- Keep source, package metadata, build configuration, tests, generated artifacts, and docs consistent. Use the documented generator/synchronization path instead of hand-editing generated output.
- Add focused regression tests for the changed behavior and relevant negative paths: invalid input, missing capability/asset, cancellation, stale state, partial failure, and packaging where applicable.
- Never claim a test, build, runtime check, or live EDA operation passed unless it was actually run and observed. Distinguish unit/stub verification from live Desktop, HQ Edge, KiCad, or HQ EDA verification.
- Technical documentation, architecture decisions, RFCs, and code specifications must be written in English unless the task explicitly requests another language.

## Workspace and package verification

The root manifest currently declares Node.js `>=22` and pnpm `11.7.0`. Respect `packageManager`, lockfiles, and package-specific requirements; do not upgrade tooling as incidental cleanup.

Discover available scripts before running checks. Prefer the narrowest relevant package checks first, then expand when a change crosses package boundaries. Common workspace checks, when applicable:

```sh
pnpm -r typecheck
pnpm -r test
pnpm -r build
pnpm -r pack --dry-run
pnpm run check:publish
pnpm run test:scripts
```

For bundle/publication changes, also verify package exports and `files`, built `lib/`, patch rows, dependency/ledger parity, runtime skill assets in packed artifacts, and the publish/release checks. Do not assume every command applies to every package; inspect the current scripts.

## Git and collaboration

- Keep `main` history linear. Rebase local commits onto the latest `main` when integrating changes.
- Make one atomic commit per independently reviewable change. Use imperative, scoped commit messages.
- Before committing, inspect `git diff` and `git status`; exclude generated noise, credentials, local environment files, and unrelated user changes.
- Never reset, clean, overwrite, or rewrite user changes. Do not force-push or amend shared history unless explicitly requested.
- Do not publish packages, bump release versions, update Harness pins, or modify release manifests unless the task explicitly includes release/integration work.
- Report changed files, commits, checks actually run, and remaining risks or unverified behavior.

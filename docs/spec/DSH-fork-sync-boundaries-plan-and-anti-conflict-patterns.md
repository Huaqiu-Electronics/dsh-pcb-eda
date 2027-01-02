# DSH fork sync: boundaries, plan and anti-conflict patterns

Prepared by Claude · 1 January 2027

## Recommendation

**Do not merge upstream into our branches. Start from the upstream tag `dsh-v0.4.0-rc.2` and bring our behaviors onto it one by one**, edge first, then desktop. Each behavior is proven by a test, and our old code is carried over only where upstream has no equivalent.

`v0.4.0-rc.2` is what npm tags `latest`. Upstream head is `0.4.1-alpha.1`, which is an alpha and not a good base for a product.

## Migration status

**Phase 3 is open.** The Windows x64 unsigned installer and its packaged Host passed smoke checks. The release gate requires signed installations on Windows and macOS. Keep the existing release branches until the upgrade, rollback and canary checks pass.

### Repositories and reproducible inputs

| Repository | Revision | Purpose |
| --- | --- | --- |
| `dsh-pcb-eda` | `main` at `1a32cf04` | [Plugin migration PR 89](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/pull/89) and release follow-ups. The owner published `0.9.11-rc.1` to npm. |
| `deepseek-harness` | `hq/pre-rc2-desktop` at `746778dd`, `hq/pre-rc2-edge` at `45c600b2`, `hq/pre-rc2-edge-local` at `866bc2c8` | Frozen release and local Edge references. The baseline branches hold the old behavior tests. Read `hq/sync/BEHAVIORS.md` on `hq/baseline-edge`. |
| `deepseek-harness` | `hq/core` and `hq/edge-headless` at `73f9969721` | Shared changes on `dsh-v0.4.0-rc.2` (`29eacede`). Edge tested `c3050d949f`. |
| `deepseek-harness` | `hq/desktop` at `a10a378632` | Desktop candidate built from the tested core. Windows artifact built at `9f3257dfb2`. |
| `hq-edge` | `hq/dsh-rc2-051` at `ce6df19` | Proposed HQ Edge `0.5.1` integration. `config/dsh.lock.yaml` pins the tested DSH commit. `config/hq-edge-build-manifest.json` pins the plugin manifest, runtime dependencies and separate search plugin. |

The three Harness candidates are on the Huaqiu fork's `origin`. The separate HQ Edge consumer candidate is in `C:\code\hq-edge-sync-051`. See the [branch retention and publishing policy](#branch-retention-and-publishing) before changing a branch or a build pin.

The commits after the tested Harness revisions only remove the upstream PR field from `PATCHES.yaml`. Keep the tested Edge pin until a new build verifies its replacement. Before using a different checkout, confirm that the build can resolve the pinned fork commit.

### Branch retention and publishing

**Keep `hq/core`, `hq/edge-headless` and `hq/desktop` on `origin`.** The remote already has all three at the revisions below. Keep the baseline branches locally during qualification. The HQDFM feature branch can be retired after confirming its commit is reachable from the current remote release branch.

| Harness branch | Purpose | Retention and remote action |
| --- | --- | --- |
| `feat/bundle-hqdfm` | Original HQDFM bundling and embedded DFM resolver on the old Desktop line. Commit `1a092e6a53` is already in `origin/master`. | No separate push. The remote release branch contains the entire feature history. Retire the local name after checking ancestry and worktree use. The rc.2 port lives on `hq/desktop`. |
| `hq/baseline-desktop` | Old Desktop reference at `5f081c736c`, based on `hq/pre-rc2-desktop`. Adds permission probes, browser authentication fixes, a DFM theme mock and product row checks. | Keep locally for old-versus-new comparisons and rollback rehearsal. Archive the branch with the other baseline before retiring it. |
| `hq/baseline-edge` | Old Edge reference at `9c11f2abd3`, based on `hq/pre-rc2-edge`. Holds browser authentication fixes, session probes, product overlays and the behavior checklist. | Keep locally throughout qualification. Preserve `hq/sync/BEHAVIORS.md` and the test history in the baseline archive. |
| `hq/core` | Shared rc.2 changes for permissions, credentials, model routing, sessions and Web behavior. | Keep and push reviewed shared changes to `origin/hq/core`. Use this as the starting point for subsequent fork syncs. |
| `hq/desktop` | Desktop candidate with the private Host, Hardware Engineering bundle, native tools, DFM, KiCad, branding, order flow and packaging. | Keep and push to `origin/hq/desktop`. Build the [Windows installer](DSH-Windows-x64-clean-build.md) here. |
| `hq/edge-headless` | Headless Harness candidate consumed by HQ Edge. It currently points to the same commit as `hq/core`. | Keep and push to `origin/hq/edge-headless`. Keep the separate name for Edge qualification and release tracking. Update the consumer's exact pin only after testing the new commit. |

The baseline branches contain test and authentication commits beyond the frozen tags. Keep them out of the normal release path. If another engineer needs the old tests, transfer a Git bundle containing both baselines and the frozen tags. The three `hq/pre-rc2-*` tags are local. Preserve them for rollback and publish the exact tags to the fork when the release owners need shared rollback references.

The candidate history currently looks like this.

```text
dsh-v0.4.0-rc.2 (29eacede)
  └─ shared core through c3050d949f
       ├─ 73f9969721  hq/core and hq/edge-headless
       └─ desktop changes through 9f3257dfb2
            └─ a10a378632  hq/desktop
```

Both lines removed the same ledger field in separate commits. The common ancestor is `c3050d949f`. A full comparison of `hq/core` and `hq/desktop` shows 147 changed files. For future shared changes, start on `hq/core`, advance the Edge candidate and integrate the shared change into Desktop. Rerun each product's checks. Keep the Desktop-specific changes on its own branch.

**Keep the existing release branches through cutover.** `origin/master` is the old Desktop line and `origin/edge-headless` is the old Edge line. The local `edge-headless` at `866bc2c8` was two commits behind `origin/edge-headless` at `45c600b2`. Use the remote release revision for the comparison. The `hq/edge-headless` candidate is a separate branch. Do not replace either release branch until signed installations, upgrade, rollback and canary checks pass.

#### Check before publishing or retiring a branch

Run these from a `deepseek-harness` checkout. `origin` is the Huaqiu fork. `upstream` is the source project.

```powershell
git remote get-url origin
git worktree list
git branch -vv
git ls-remote --heads origin 'refs/heads/hq/*' refs/heads/master refs/heads/edge-headless refs/heads/feat/bundle-hqdfm
git ls-remote --tags origin 'refs/tags/hq/pre-rc2-*'
git merge-base hq/core hq/desktop
git diff --shortstat hq/core hq/desktop
git rev-list --left-right --count origin/master...feat/bundle-hqdfm
```

The last command returned `25 0`. The zero on the right means the feature branch has no commits missing from `origin/master`. Refresh the remote-tracking references before repeating this check. A nonzero right-hand count means the branch needs review before removal.

In `git branch` output, `*` marks the branch checked out in the current worktree. `+` marks one checked out in another linked worktree. These markers say nothing about publication. Use `git worktree list` to locate each checkout and inspect its status before switching branches. In this workspace, `C:\code\deepseek-harness` holds `master`, `dsh-sync-edge` holds `hq/baseline-edge`, `dsh-sync-core` currently holds `hq/edge-headless` and `dsh-sync-desktop` holds `hq/desktop`.

For future candidate updates, preview the exact refs. Push only the reviewed branch names that changed. The current snapshot requires no push.

```powershell
git push --dry-run origin hq/core hq/edge-headless hq/desktop
```

For a portable backup before retiring the baselines, use a new bundle path outside the checkout.

```powershell
git bundle create C:\code\hq-rc2-baselines.bundle hq/baseline-desktop hq/baseline-edge refs/tags/hq/pre-rc2-desktop refs/tags/hq/pre-rc2-edge refs/tags/hq/pre-rc2-edge-local
git bundle verify C:\code\hq-rc2-baselines.bundle
git bundle list-heads C:\code\hq-rc2-baselines.bundle
```

### Completed work and evidence

- **Baseline and plugins.** Both old builds and fresh-session probes passed. The compatibility work updated SDK imports, version ranges and `engines.dsh`. The [plugin manifest](../../release-manifest/plugins-release-manifest.json) has 20 workspace entries at `0.9.11-rc.1` with `minHqEdge: ">=0.5.1"` and one independently versioned entry. The compatibility floor applies to the consumers of those plugins.
- **Product composition.** [Hardware Engineering](../../packages/hardware-engineering/package.json) has 16 direct dependencies. The Desktop runtime resolved 25 Huaqiu packages at the prerelease version, including transitive packages and the UI peers. The packaged runtime uses React 18.3.1, `component-gen-app` and OpenTelemetry API 1.9.1. The production peer check passed.
- **Deferred plugins.** Keep `@huaqiu/dsh-xiaoqiu`, `@huaqiu/dsh-tool-ecad-selection` and `@huaqiu/dsh-hqpcb-lite` out of the bundle until their owners publish compatible versions. The Windows archive check confirmed all three were absent. For each return, check the owner’s SDK range, host services, patch row and installed activation before restoring the dependency, row and ledger together.
- **Shared runtime.** Restored product permissions and UI settings, EDA guidance, volatile credentials, provider error attribution, retry admission and recovery budgets, scoped model degradation, editable text retry drafts and workspace-ID forks. The core build passed 11 gates and 543 focused tests with two skipped. The ledger covers 31 upstream files.
- **HQ Edge.** Staged 21 catalog plugins, a separate search plugin and 21 runtime dependencies. The Windows supervisor and HTTP client exercised browser authentication, fresh-session permissions, tool execution and a workspace fork. The provider was mocked. Packaging and resolver tests passed 190 checks and supervisor tests passed 86. The Windows run skipped a POSIX executable-bit assertion.
- **Desktop.** Restored native tools, the Win32 host, DFM integration, KiCad Python, product identity, the `.huaqiu-eda` default home, the order flow and browser customization. All 12 build gates passed. Desktop and publisher tests passed 2,536 checks with 85 skipped. The ledger covers 139 upstream files. The packaged Host loaded the base, Web, Desktop Host and Hardware Engineering layers with zero skipped bundles and created a session. Offline plugin operations, Office conversion and native helper checks passed.

The unsigned Windows artifact is `apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/huaqiu-electronic-design-agent-platform-0.4.0-rc.2-win-x64-unsigned.exe` in the Desktop worktree. Its SHA-256 is `3feea46778dba62e6ecdfb63cded9d39d97380d1c12602055d334a8b7ee9c38a`. The smoke test used the unpacked application. Record a fresh hash for every rebuild.

### Remaining work in order

1. **Close compatibility gaps.** Match the frozen behavior list to the candidate tests. Verify the complete catalog on a stock rc.2 host with the required services. Exercise concurrent credential writes, volatile credential expiry on restart, browser scheme isolation and API authority. Check the live provider failure and fallback paths, browser retry behavior and UI visibility. Review skipped tests on their supported platforms. Record any missing behavior and its owner.
2. **Qualify both products.** Build and run the full HQ Edge 0.5.1 candidate with its pinned runtime. Verify the shipped lock at boot, the actual plugin catalog, live service activation and update behavior. Use the Windows and macOS packaging workflows in `deepseek-harness` with their approved signing environments. Verify signatures and macOS notarization, install on clean machines and repeat the session permission probes. Exercise DFM with an authenticated session, KiCad and order reopening with token rotation. The unsigned build used an isolated .NET 10 SDK and a local NuGet feed restored against the locked packages. The Windows app-cast build needed `CL=/D_SILENCE_EXPERIMENTAL_COROUTINE_DEPRECATION_WARNINGS` with the installed MSVC toolchain.
3. **Rehearse migration and rollback.** After signed installation passes, back up a populated legacy profile and work on copies. Verify the existing home, custom `DSH_HOME`, sessions, workspace IDs, plugin state, credentials and schedules. Check file permissions and the schedule storage downgrade boundary. Reinstall the old product and restore the backup where needed. Confirm both products can reopen the data before starting a canary.
4. **Cut over after the canary.** Record the tested revisions, release hashes and rollback procedure. Confirm the release owners accept the results before switching `master`, `edge-headless` and consumer pins. Keep the frozen references available.
5. **Automate future syncs.** The current ledger workflow checks recorded paths. Add scheduled tag detection, patch replay, build and behavior checks, plugin compatibility checks and failure reporting. Track patch age and file counts for two upstream releases before closing the migration.

Use the [fork-sync skill](../../.agents/skills/dsh-fork-sync/SKILL.md) to resume this work. Update this section with each tested revision, the check that ran, the result and any remaining blocker.

## Original baseline

Snapshot: fork `master` 746778dd, `edge-headless` 45c600b2, upstream `master` c66d0951, plugins 0a60655c. Common base: fcc0ad46 (4 November 2026).

| Measure | `master` (desktop EE Studio) | `edge-headless` (HQ Edge) |
| --- | --- | --- |
| Our commits since base | 112 | 10 |
| Commits behind upstream head | 7,434 | 7,434 |
| Our diff | 327 files, +30,137 / −1,441 | 74 files, +4,217 / −229 |
| Conflicted files, trial merge with head | 99 | 31 |
| Conflicted files, trial merge with rc.2 | 96 | 29 |

Textual conflicts understate the work. A file can merge cleanly and still be wired to an API that no longer exists.

## Boundaries

The original release branches maintained shared behaviors twice through cherry-picks. The target layout after cutover is:

```
upstream tag
  └─ hq/core            shared behaviors (the only place core patches live)
       ├─ edge-headless   headless packaging and release
       └─ master          desktop shell, installer, brand, native tools
plugins (dsh-pcb-eda)     built against the published SDK only
```

| Capability | Layer | Upstream movement since base | What to do |
| --- | --- | --- | --- |
| Turn errors with provider attribution | core | `agent/request-error` was replaced by `agent/request-finish` | Rewrite on the new event |
| LLM retry admission and recovery budget | core | Same event change; retry package refactored | Rewrite as a listener or plugin |
| Model degrade and `X-Support-Degrade` | core | Patches global `fetch` from the CLI entry | Move to a plugin |
| Atomic-write locking and credential locking | core | Only 2 upstream commits in atomic-write source, yet 4 files conflict | Verify existing locking with competing writers and carry any missing behavior locally |
| Volatile credential methods | core | Credentials changed heavily (44 commits) | Check for an equivalent before porting |
| Session fork with `workspaceId` | core | Upstream reworked workspace identity and session fork | Re-specify against the new model |
| Chat retry draft and error UI | core | 125 upstream commits in ui-chat | Rebuild on current UI; do not hand-merge |
| Connection browser auth edits | core | File deleted; replaced by a connection auth provider | Use the provider |
| Hidden account, plugin manager and schedule UI | core config | Bundles keep changing | Put in our own profile patch layer |
| Native tools, KiCad Python, DFM host, Win32 addon | desktop | 101 upstream commits in desktop source | Keep as new files with small hooks |
| Brand, installer, order flow, UI customization | desktop | Upstream hard-codes the product name | Product descriptor file plus one upstream hook |
| Installer publishing scripts and tests | desktop | Partly moved to `apps/desktop-publisher`, partly removed | Follow upstream; drop dead tests |
| `@huaqiu` version pins | build | 45 of our commits touch `pnpm-workspace.yaml` | Move into one product bundle package we own |
| `scripts/m1-activation/out/*` logs | none | Generated output committed to `master` | Delete |

## Fixed requirement: permission default

**Our fork always keeps `danger-full-access` with approval `never`,** on both `edge-headless` and `master`. It is a deliberate difference from upstream, which defaults to `workspace-write` with approval, and no sync may revert it, including under the shortcut rules.

Carry it in our own profile patch layer and leave upstream’s base bundle untouched. Record it in the patch ledger. A behavior test must start a fresh session in each product and confirm both values. An explicit `DSH_PERMISSION_MODE` setting still overrides the default.

## Original plugin probe

I forced the `@deepseek-ai/dsh*` dependencies of `dsh-pcb-eda` 0.9.10 to `0.4.0-rc.2` in a scratch copy.

| Check | Result |
| --- | --- |
| Install (scripts skipped) and build | Pass |
| Typecheck | 8 errors, all in test files in 4 packages: `SkillService` is no longer a named export of `dsh-skill`, plus the follow-on implicit `any` |
| Tests | Exit code 0 |

This is encouraging but not proof of compatibility:

- No real host was booted, so plugin loading, UI slots and runtime events are untested.
- The lockfile still pulls some 0.1.x and 0.2.x SDK copies transitively. Trace and remove them.
- Declared ranges such as `^0.2.1-rc.2` **exclude 0.4.x**, so the published plugins need new ranges.

Upstream now lets `engines.dsh` decide plugin compatibility ahead of peer ranges. Declare it in each plugin, bounded to the minor line we have tested.

## Progressive plan

Each phase ends on a gate. Do not start the next one until it passes. Old branches stay releasable throughout.

| Phase | Work | Exit gate |
| --- | --- | --- |
| 0. Freeze and record | Tag both branches. Write the behavior list from the table above, with an owner for each. Add black-box tests for each on the old branches. | Tests pass on the old code |
| 1. Plugins | Fix the `SkillService` imports, widen ranges, add `engines.dsh`, publish as prerelease. | All plugins load on a stock rc.2 host |
| 2. Core and edge | Branch `hq/core` from rc.2. Port core behaviors one per pull request. Build `edge-headless` on it. | Behavior tests pass; HQ Edge end-to-end run |
| 3. Desktop | Build the new `master` on `hq/core`: native tools, then DFM and KiCad, then brand and installer. | Signed Windows and macOS builds install |
| 4. Migration and cutover | Test upgrade from an installed old build: profile, sessions, credentials, `HuaQiu` home directory. Canary, then switch default branches. | Upgrade and rollback both work |
| 5. Steady state | Turn on the routine below. | Two upstream releases absorbed |

**Shortcut rules for this sync only.** We may take upstream’s version of any conflicted file and restore our behavior afterwards. Every dropped behavior must be written down and accepted by its owner. Security, credential handling and user data migration are not eligible for the shortcut.

The plugin release uses `minHqEdge` as its compatibility gate. For an Edge runtime release, verify the actual download URLs, sizes and hashes against the runtime artifacts. The old notes URL field and the plugin publisher’s Edge archive check were removed.

## Patterns that prevent the next pile-up

**1. Choose the lowest rung that works.**

1. Configuration or our own profile patch layer.
2. A plugin or bundle we own.
3. A small, generic extension point maintained in our fork.
4. A carried core patch, as a last resort.

**2. Keep a patch ledger.** Each candidate branch carries `PATCHES.yaml` with the pinned base and entries for upstream edits and product profile patches. Each entry records `file`, `owner`, `reason`, `test` and `remove_when`. Our fork maintains these changes locally. Run `node hq/sync/check-patches.mjs` to detect upstream files changed without a ledger entry.

**3. Prefer new files.** Put product code in our own directories and packages with small hooks. When an existing contract, translation or test must change, record the file and the behavior that requires it in the ledger.

**4. One commit per capability.** No more squashed “structural updates” commits. A patch that cannot be explained alone cannot be re-applied or dropped alone.

**5. Sync on every upstream tag.** A scheduled job replays our patch stack onto the newest tag with `git rerere` enabled, builds, runs behavior tests and builds the plugins against that SDK. It opens an issue on failure. Alphas are early warning only; we ship from `rc` or stable.

**6. Read the upgrade guides.** Upstream records breaking changes under `docs/upgrade-guide/<version>/`. Make reviewing the new entries a required step of each sync.

**7. Set a budget.** Track the number of upstream files we modify and the age of each patch. The number should fall each release.

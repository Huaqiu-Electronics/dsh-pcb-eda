# DSH fork sync: boundaries, plan and anti-conflict patterns

Prepared by Claude · 1 January 2027

## Recommendation

**Do not merge upstream into our branches. Start from the upstream tag `dsh-v0.4.0-rc.2` and bring our behaviors onto it one by one**, edge first, then desktop. Each behavior is proven by a test, and our old code is carried over only where upstream has no equivalent.

`v0.4.0-rc.2` is what npm tags `latest`. Upstream head is `0.4.1-alpha.1`, which is an alpha and not a good base for a product.

## Where we stand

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

**Edge is effectively a subset of desktop.** Its three commits that are not in `master` by hash all have patch-equivalent commits there. We are maintaining one core twice by cherry-pick. The target layout is:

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
| Atomic-write locking and credential locking | core | Only 2 upstream commits in atomic-write source, yet 4 files conflict | Re-apply, then offer upstream |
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

## Plugin set: probe results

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

Before any release from the plugin repo, also check `release-manifest/`. The edge manifest contains an `example.invalid` notes URL, so confirm its URLs and hashes are real.

## Patterns that prevent the next pile-up

**1. Choose the lowest rung that works.**

1. Configuration or our own profile patch layer.
2. A plugin or bundle we own.
3. A small, generic extension point offered to upstream.
4. A carried core patch, as a last resort.

**2. Keep a patch ledger.** A `PATCHES.yaml` in `hq/core` lists each edit to an upstream file: owner, reason, behavior test, upstream PR and the condition for deleting it. CI fails when an upstream file differs from the pinned tag without a ledger entry.

**3. Add, do not edit.** Put our code in new files under our own directories and packages, with a one-line hook into upstream code. Do not edit upstream READMEs, translation metadata or existing test files.

**4. One commit per capability.** No more squashed “structural updates” commits. A patch that cannot be explained alone cannot be re-applied or dropped alone.

**5. Sync on every upstream tag.** A scheduled job replays our patch stack onto the newest tag with `git rerere` enabled, builds, runs behavior tests and builds the plugins against that SDK. It opens an issue on failure. Alphas are early warning only; we ship from `rc` or stable.

**6. Read the upgrade guides.** Upstream records breaking changes under `docs/upgrade-guide/<version>/`. Make reviewing the new entries a required step of each sync.

**7. Set a budget.** Track the number of upstream files we modify and the age of each patch. The number should fall each release.

## Next three actions

1. Write the behavior test for the full-access, never-approve default and add its ledger entry.
2. Tag both branches and write the behavior list and tests (phase 0).
3. Open the plugin compatibility pull request (phase 1); it can run alongside phase 0.

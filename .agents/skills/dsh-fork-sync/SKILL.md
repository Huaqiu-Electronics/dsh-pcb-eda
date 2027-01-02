---
name: dsh-fork-sync
description: Resume or refine the Huaqiu DSH fork migration, replay shared Harness changes onto a tagged release, review PATCHES.yaml, or qualify the Desktop and HQ Edge candidates. For ordinary plugin changes use dsh-product-bundle-integration.
---

# DSH fork sync

Read the [migration record](../../../docs/spec/DSH-fork-sync-boundaries-plan-and-anti-conflict-patterns.md)
for the last verified revisions, open gates and release owners. Check the actual
checkout before relying on the snapshot. Read each affected repository's `AGENTS.md`.
For a clean Windows x64 Desktop build or the unsigned installer, follow the
[Windows x64 clean build guide](../../../docs/spec/DSH-Windows-x64-clean-build.md).

## Locate the candidate

Run these in the Harness checkout. Inspect the candidate worktree's status
before editing it.

```powershell
git worktree list
git status -sb
git branch -vv --list "hq/*"
git show hq/baseline-edge:hq/sync/BEHAVIORS.md
```

Read the [branch retention and publishing policy](../../../docs/spec/DSH-fork-sync-boundaries-plan-and-anti-conflict-patterns.md#branch-retention-and-publishing).
Use `hq/core` for shared behavior, `hq/edge-headless` for the Edge runtime and
`hq/desktop` for the shell and installer. The migration record identifies the
tested commits. Check the actual Edge pin in `config/dsh.lock.yaml` before
building. Preserve the frozen tags and current release branches during qualification.
If the baseline branches are absent, obtain the baseline bundle from the migration
owner. Check the remote before assuming a local branch is published.

## Pick the owning workflow

| Work | Skill or source |
| --- | --- |
| Plugin dependency, activation row, release manifest or deferred plugin | [dsh-product-bundle-integration](../dsh-product-bundle-integration/SKILL.md) |
| Local Web UI or Host iteration | [dsh-web-profile-dev-loop](../dsh-web-profile-dev-loop/SKILL.md). Use the actual product for release checks. |
| EDA identity, auth and native integration | [eda-host-integration](../eda-host-integration/SKILL.md) and the relevant Harness Host tests |
| Prompt or EDA instructions | [dsh-prompt-authoring](../dsh-prompt-authoring/SKILL.md) |
| Legacy offline tarballs | [huaqiu-desktop-offline-bundle](../huaqiu-desktop-offline-bundle/SKILL.md). Revalidate its assumptions before using it on the candidate. |
| Clean Windows x64 Desktop build or unsigned installer | [Windows x64 clean build guide](../../../docs/spec/DSH-Windows-x64-clean-build.md), including the `.NET 10 SDK` prerequisite and helper-gate troubleshooting |
| Edge packaging or runtime diagnostics | Read the Edge lock, build manifest and supervisor. Use `hq-edge-development` and `dsh-runtime-diagnostics` when installed. |

## Verify the smallest change

1. For a new tag, read the upgrade guides, start from the tag and replay one
   capability at a time. Use the baseline test to decide whether the tagged
   version already provides the behavior. Maintain fork changes locally.
2. For each upstream file changed, record `file`, `owner`, `reason`, `test` and
   `remove_when` in `PATCHES.yaml`. Keep product settings in `profile_patches`.
   Run `node hq/sync/check-patches.mjs`, `git diff --check` and the named tests
   from the candidate root. The checker covers paths. Run the tests to verify behavior.
3. For plugin changes, run `pnpm --filter @huaqiu/hardware-engineering test`,
   `pnpm check:publish` and the affected package tests from this repository.
   Compare the installed bundle, patch rows and release manifest. Verify the
   consumer resolves the intended prerelease even when npm's default tag differs.
4. For permissions, run `node hq/sync/permissions.test.mjs` against the built
   candidate. Check fresh sessions in both products for `danger-full-access`
   and `never`, then check an explicit `DSH_PERMISSION_MODE` override. The
   probe uses `apps/cli/lib/bin.js` by default. Set `HQ_DSH_BIN` to the intended
   CLI entry and `HQ_PRODUCT_MODULES` to the installed product's `node_modules`
   when checking a separate build. Use
   `apps/desktop/tests/product-profile.spec.ts` for the Desktop Host.
5. For packaging, follow the [Windows x64 clean build guide](../../../docs/spec/DSH-Windows-x64-clean-build.md)
   on a clean Windows PC. Verify the host prerequisites there first: a runtime-only
   `dotnet` fails the `Computer Use helper` gate, so `dotnet --list-sdks` must show
   the .NET 10 SDK. Run `pnpm run build`, then
   `pnpm run package:desktop:win:x64:unsigned --check` before
   `pnpm run package:desktop:win:x64:unsigned`. Use the Harness checkout's Node
   and pnpm versions. Check the installed runtime and archive, the exact plugin
   versions, peer resolution and skipped bundles. Use the signed release
   workflows for the installation gate. Check the macOS signing and
   notarization environment on a macOS builder.

## Required product behavior qualification

For any tag replay or Desktop-facing change, use the Harness candidate's
`hq/sync/PRODUCT-QUALIFICATION.md` and `product-qualification.mjs`. Keep
the capability inventory independent of the upstream patch ledger. Even if an
upstream file is unchanged, removing an old capability or its registration is
a regression.

- Check explicit host identity/native capability at the real composition root;
  use an actual Desktop profile and an actual Edge-connected web profile.
- Test the typed SDK transport across the new runtime, not only mocked service
  methods; adapt incompatible payloads at one boundary.
- Exercise the actual Windows installer and installed UI: branding, toolchain
  handoff, required Huaqiu sign-in, generator and DFM action placement, Mech
  listing/read and upload consent, and right-rail layout. Check the paired
  Edge behavior and record the actual runtime/pin.
- Before moving release refs or publishing, generate the qualification record
  from the exact installer and matching committed checkouts, attach redacted
  evidence per case, and run the verifier. Have the release owner review it.
  Do not treat green build, package preflight, mock-provider or unpacked-app
  tests as installed-product qualification.

## Record the result

Update the migration record with branch, commit, artifact hash, platform,
commands, results, skipped checks and blockers. Distinguish mock provider
tests, unpacked application smoke tests and signed installations. Redact tokens
and omit raw logs. Keep upgrade and rollback work gated on signed installations.
Use disposable copies of user data and record the rollback result before cutover.

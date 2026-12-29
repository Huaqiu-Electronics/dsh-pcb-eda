---
name: repo-maintenance
description: "Maintain and contribute to the Huaqiu dsh-pcb-eda repository safely. Use when planning or implementing a feature/fix, changing a DSH plugin or shared package, modifying product bundle composition or packaging, updating runtime skills or prompts, adding tests, preparing commits, or deciding whether a change belongs in this repo or the DSH harness."
---

# Repository maintenance

Use this skill for repository-level engineering work. The root `AGENTS.md` is the always-on contract; this skill is the task workflow and decision guide. Read the root README and the owning package README before implementation.

## 1. Classify the requested change

Identify the primary change type and owner before editing:

| Change | First place to inspect |
|---|---|
| Plugin behavior / tools / services | `packages/<owner>/src/`, package README, tests |
| Browser UI / tool cards | package client entry, DSH client injection, UI tests |
| Cross-plugin shared behavior | existing provider package and consumer contracts |
| Product navigation / plugin activation | `packages/dsh-hardware-ui/`, `packages/hardware-engineering/`, patch rows |
| KiCad IPC behavior | `packages/dsh-kicad/`, its bundled `skills/kicad-ipc/`, scripts and references |
| HQSCH scenario workflow | `packages/dsh-hqsch/skills/hqsch-scenario-b/` and its documented upstream sync procedure |
| Prompt composition / capability guidance | `.agents/skills/dsh-prompt-authoring/SKILL.md` and its architecture reference |
| EDA host identity / login / onboarding | `.agents/skills/eda-host-integration/SKILL.md` |
| Desktop offline packaging / release | `.agents/skills/huaqiu-desktop-offline-bundle/SKILL.md` and harness `master` |
| Local product iteration | `.agents/skills/dsh-web-profile-dev-loop/SKILL.md` |
| Bundle membership / release integration | `.agents/skills/dsh-product-bundle-integration/SKILL.md` |

If a path or skill listed above has moved, search the repository and follow the current owner rather than creating a duplicate.

## 2. Resolve ownership and source of truth

Before coding, write down (in the task plan or PR description):

- the owning package and the public contract being changed;
- the authoritative source and any generated, mirrored, bundled, or published copies;
- all runtime consumers (desktop, HQ Edge/headless, standalone DSH, EDA-host embedded mode) affected by the change;
- compatibility constraints and observable success/failure behavior.

Use these repository-specific boundaries:

- `packages/hardware-engineering` is the product composition/version ledger; `cordis.patch.yml` controls activation/order/injects and `src/index.ts` mirrors the package list. Keep them in parity.
- A package dependency installs code; the bundle patch row activates it. Check both.
- The desktop product bundle and HQ Edge headless release manifest are separate compositions. Check the correct consumer; do not cross-add packages to solve a local boot issue.
- For DSH prompt changes, read the prompt-authoring skill first. Prefer schema/description/skill layers over always-on prompt text; preserve one authoritative prompt assembly path and test activation/lifecycle behavior.
- For host-dependent behavior, consume the authoritative EDA host capability. Do not guess host identity from environment variables or assume HQ EDA when KiCad may be active.
- For DSH runtime skills, preserve their package-local assets, registration, `resourceBase`, npm `files`, and packaged-runtime paths. A missing runtime skill must not be confused with a missing Codex skill.
- When an asset is mirrored from another repository, follow the owning README's exact sync/generation procedure and reapply documented local adaptations. Do not manually merge mirrored trees without understanding their source-of-truth policy.

## 3. Implement narrowly

1. Read the relevant design/spec and trace the current execution path from entrypoint to consumer.
2. Search for existing types, services, helpers, and tests before adding new ones.
3. Make the smallest coherent implementation; preserve established naming, module format, exports, and error envelopes.
4. Keep client/server boundaries explicit and avoid introducing a second representation of authoritative EDA state.
5. Update package docs when prerequisites, public behavior, configuration, packaging, or ownership changes.
6. Add focused regression tests. Cover both the expected path and the relevant negative path (missing capability/asset, invalid input, cancellation, stale state, or partial failure).

Do not expand a POC into a generalized framework unless the requested scope requires it. Avoid unrelated formatting and drive-by refactors.

## 4. Verify in increasing scope

- Inspect the package manifest and run the package's own typecheck/test/build scripts first.
- If a package is bundled or published, verify its exports, `files`, generated `lib/`, patch file, and any skill/script/reference assets in the packed artifact.
- If bundle composition changed, verify patch-row/dependency/registry parity and run the relevant product composition tests.
- Run root-level checks when changes span packages or affect release integrity. Use the scripts that exist in the current checkout; do not assume a command is available.
- For host/EDA integration, distinguish stubbed tests from live KiCad/HQ EDA verification. Never report a simulated test as a live hardware check.
- For runtime UI changes, use the documented web-profile loop where appropriate; do not pay the desktop packaging loop for ordinary inner-loop work.
- Record exact commands and outcomes. If a check was skipped, state why.

## 5. Commit and handoff

- Keep commits atomic, with one commit per independently reviewable change.
- Rebase local commits onto the latest `main` when integrating changes to keep history linear.
- Inspect the complete diff and working tree before each commit. Do not include user changes, local state, secrets, generated noise, or unrelated files.
- Do not publish packages, bump versions, modify harness pins, or change release manifests unless the task includes release/integration work.
- In the handoff, summarize the contract changed, affected packages/consumers, tests run, and remaining risks. Separate verified facts from assumptions.

## 6. When the change crosses repositories

This repository owns Huaqiu plugin/product code. The DSH harness owns core runtime, desktop-shell, and host-runtime implementation.

- Prefer solving plugin/product behavior through the existing DSH extension points and package boundaries.
- If a harness change is necessary, identify the exact missing extension point and owning harness branch before editing.
- Harness `master` is the desktop product/release line; harness `edge-headless` is the headless build HQ Edge consumes. The old `desktop` branch is deprecated.
- Keep the cross-repository change set explicit: do not silently copy harness internals into this repository or couple a plugin to a private implementation detail when a supported contract exists.

# `kicad-agent` → `dsh-kicad` migration

Spec: `/Users/admin/code/hq-edge/docs/tasks/dsh-kicad-skill-plugin.md`
Date: 2026-09-17 · `dsh-pcb-eda` @ `2f5ac21` · `kicad-agent` @ `29f1e2f`

## 1. What `kicad-agent` actually was

The first inspection result changed the shape of the task. `kicad-agent` is **not a code
repository**. It has no `package.json`, no build system, no TypeScript, no npm dependency
graph — the entire repository is one skill directory:

```
kicad-agent/
└── skills/kicad-ipc-pcb/
    ├── SKILL.md                          (58 lines)
    ├── agents/openai.yaml                (3 lines — display metadata only)
    ├── references/ipc-pcb-workflows.md   (145 lines)
    └── scripts/                          (11 python templates, stdlib + kipy)
```

So there was no "IPC client package" to migrate. The executable surface is the eleven
Python scripts; the knowledge surface is `SKILL.md` + the reference. Everything the spec
asks about "KiCad IPC client implementation / transport / schemas / build outputs"
resolves to *the scripts themselves*, which call `KiCad()` with no arguments and let
`kipy` resolve the endpoint from `KICAD_API_SOCKET` / `KICAD_API_TOKEN` injected by KiCad.

## 2. Migration map

```
kicad-agent component                     -> dsh-kicad destination                    -> decision -> reason
──────────────────────────────────────────────────────────────────────────────────────────────────────────
skills/kicad-ipc-pcb/SKILL.md             -> skills/kicad-ipc/SKILL.md                -> ADAPT    -> spec §7 canonical path; id kicad-ipc-pcb -> kicad-ipc
  ├─ basic boundaries / operating rules   -> preserved verbatim                        -> PRESERVE -> §8, §9: these are the agent's operating principles
  └─ (new) "本技能与工具的配合" section      -> added                                     -> ADAPT    -> §11: skill = reasoning, tools = executable interface
skills/kicad-ipc-pcb/references/…         -> skills/kicad-ipc/references/…             -> PRESERVE -> progressive disclosure; not duplicated into SKILL.md
skills/kicad-ipc-pcb/agents/openai.yaml   -> skills/kicad-ipc/agents/openai.yaml       -> PRESERVE -> host display metadata, zero behaviour
skills/kicad-ipc-pcb/scripts/*.py  (11)   -> skills/kicad-ipc/scripts/*.py             -> PRESERVE -> they ARE the IPC implementation; rewriting = redesign (§27)
scripts/__pycache__/*.pyc                 -> not migrated                              -> REMOVE   -> build junk
(no package.json / build / TS)            -> packages/dsh-kicad/{package.json,…}        -> ADD      -> must look native to dsh-pcb-eda (§4.2)
(no DSH tools)                            -> 10 defineTool tools in src/tools.ts        -> ADD      -> §10, §23: tools use DSH-native registration
(none)                                    -> src/ipc.ts (KiCad IPC adapter)             -> ADD      -> §13: DSH tool -> IPC adapter -> KiCad
(none)                                    -> cordis.patch.yml                           -> ADD      -> §14: bundle manifest row
(none)                                    -> test/ (46 tests)                           -> ADD      -> §23
```

Script → tool mapping is **1:1 preserve with rename** (no split, no merge, no invention):

```
diagnose_ipc_connection.py          -> kicad_ipc_diagnose
verify_live_ipc.py                  -> kicad_ipc_verify_live
create_track.py                     -> kicad_pcb_create_track
create_via.py                       -> kicad_pcb_create_via
create_copper_zone.py               -> kicad_pcb_create_copper_zone
add_footprint_from_board_template.py-> kicad_pcb_add_footprint_from_template
move_rotate_footprint.py            -> kicad_pcb_move_rotate_footprint
update_selected_track_width.py      -> kicad_pcb_update_selected_track_width
refill_zones.py                     -> kicad_pcb_refill_zones
remove_selected_items.py            -> kicad_pcb_remove_selected_items
```

`kipy_common.py` is not a tool — it is the shared helper the others import. It stays a
script resource.

## 3. Key mechanism: how a DSH plugin bundles a skill

Verified in `deepseek-harness`, not assumed:

- `dsh.bundle.patch` / `cordis.patch.yml` only inserts a **Cordis loader row**. It knows
  nothing about skills (`packages/boot/app-boot/src/profile.ts:784-793`).
- Plugin-bundled skills are registered **imperatively** at load time via
  `ctx.skills.register()` — `packages/skill/skill/src/index.ts:439`.
  Runtime-registered skills rank 250, ahead of user/bundled roots
  (`index.ts:25`, `:693-707`).
- Nothing copies skills out at install time; the plugin reads
  `node_modules/<pkg>/skills/...` at `apply()` time, so **`files[]` must include
  `skills`** or npm strips it.
  ⚠️ **This holds for DSH, not for HQ Edge.** HQ Edge does not install the
  package — it *re-materializes* it into `<DSH_HOME>/hq/builtin-plugins/<version>/`
  with its own copy step, which historically shipped only `package.json` + `lib/`.
  See §6; a plugin that ships assets must confirm that copy step carries them.
- Validation is `validateRuntimeSkill` (`index.ts:741`): name must match
  `/^[a-z0-9]+(?:-[a-z0-9]+)*$/`, `description` must be non-empty, `invocation` may be
  omitted. `resourceBase` is `{ kind: 'directory', path }` and is what lets the agent
  resolve the skill's `scripts/` and `references/` (`index.ts:185-195`).

`dsh-plugin-scout` is the reference for this exact pattern and was copied structurally
(package layout, `files[]`, `apply()` shape) — not its implementation.

## 4. Result

```
packages/dsh-kicad/
├── package.json          @huaqiu/dsh-kicad v0.4.1, files:[lib,src,skills,cordis.patch.yml]
├── cordis.patch.yml      inject: ['skills','tools']
├── tsconfig.json / tsconfig.build.json / tsdown.config.ts
├── src/
│   ├── index.ts          apply(): registers skill + tools, returns disposer
│   ├── tools.ts          10 defineTool definitions
│   ├── ipc.ts            KiCad IPC adapter: script runner + error classification
│   ├── scripts.ts        bundled script registry
│   ├── paths.ts          runtime skill-dir resolution
│   └── config.ts         python interpreter / timeouts
├── skills/kicad-ipc/     SKILL.md, references/, agents/, scripts/*.py
└── test/                 46 tests
```

No HQ Edge dependency of any kind (§3, §21): `inject` is `['skills','tools']`, and there
is no `@hqedge/*` import, no hq-edge port/config/service reference.

## 5. Verification report

Distinguished per spec §25. All commands run from `/Users/admin/code/dsh-pcb-eda`.

### Source-tree verification

| Check | Command | Result |
|---|---|---|
| Package typecheck | `pnpm --filter @huaqiu/dsh-kicad typecheck` | pass |
| Package tests | `pnpm --filter @huaqiu/dsh-kicad test` | **46 passed / 3 files** |
| Whole-repo tests | `pnpm test` | exit 0 (all packages) |
| Publish gate | `pnpm check:publish` | `dsh-kicad … entry/types/exports/patch/clean` OK |

Test coverage (§23): plugin loading (13), tool registration + execution (19), skill
discovery (in plugin.test.ts), bundling/packaging (14).

Execution is exercised against a **fake interpreter** (`test/helpers.ts`) that records
argv and exits with a chosen code. That makes argv construction, cwd, timeout handling
and exit-code → semantic-error mapping deterministic without KiCad.

### Build-artifact verification

| Check | Result |
|---|---|
| `pnpm --filter @huaqiu/dsh-kicad build` | `lib/index.mjs` 36.43 kB, `lib/index.d.mts` 11.07 kB |
| Load `lib/index.mjs` with a Cordis-shaped ctx | 1 skill (`kicad-ipc`) + 10 tools registered |
| Skill dir resolved from the **built** module | `…/packages/dsh-kicad/skills/kicad-ipc` ✓ |
| Skill body loaded | 4975 bytes, description from frontmatter ✓ |
| Tool names vs `kicadToolNames()` | exact match ✓ |
| Disposer | returns cleanly ✓ |
| No `/Users/admin/...` path embedded | ✓ (grep over `src/` and `skills/`) |

### Installed-runtime verification

`pnpm pack` → `huaqiu-dsh-kicad-0.4.1.tgz` (45 140 B), extracted to a scratch directory
with **no source checkout on the path**, dependencies linked as a real install would:

| Check | Result |
|---|---|
| Tarball contains `skills/kicad-ipc/SKILL.md` | ✓ |
| Tarball contains all 11 `.py` scripts | ✓ |
| Tarball contains `references/`, `agents/`, `lib/`, `cordis.patch.yml` | ✓ |
| Tarball contains no `__pycache__` / `.pyc` | ✓ |
| Tarball contains no `test/` | ✓ |
| Load from extraction + `apply()` | skill `kicad-ipc` + 10 tools ✓ |
| Skill dir resolved inside the installed package | `/…/package/skills/kicad-ipc` ✓ |
| `kicad_ipc_diagnose` with no `kipy` present | `ok:false`, `FAILED_PRECONDITION`, clear message — degrades, does not crash ✓ |

### Runtime verification against a live KiCad — NOT PERFORMED (at migration time)

No KiCad instance, no `kipy` (`python3 -c "import kipy"` → `ModuleNotFoundError`) and no
Full-Access DSH sandbox were available in this environment, so §25 items
"verify KiCad IPC connectivity", "perform at least one read operation" and "perform an
existing supported mutation" are **unverified by this migration**. What *was* verified is
that the tool degrades to a typed, actionable error rather than crashing — which is the
behaviour an agent sees on a machine without KiCad.

**Update (bundled KiCad Python runtime):** all three are now verified on Windows against
KiCad 10.0.7, using the desktop's bundled interpreter rather than a hand-picked path —
see `docs/reports/kicad-python-runtime-integration.md` §7. In DSH Desktop no environment
variable has to be set at all; the desktop publishes `DSH_KICAD_PYTHON` plus
`DSH_KICAD_PYTHON_SITE_PACKAGES` itself. For a host that is not DSH Desktop:

```bash
DSH_KICAD_PYTHON=/path/to/python-with-kipy \
DSH_KICAD_PYTHON_SITE_PACKAGES=/path/to/isolated/site-packages \  # only if kipy is not in the interpreter's own site-packages
  HQ_TARGET_HOST=kicad pnpm dev:edge-headless
# then: kicad_ipc_diagnose  ->  kicad_ipc_verify_live  ->  kicad_pcb_create_track
```

## 6. Startup incident: the bundled skill never reached the runtime

On first real startup HQ Edge failed to boot. From
`~/.hq-edge/logs/server/server.2026-09-18.log`:

```
Error: dsh: plugin tree failed to load: failed to apply loader entry include
(cordis:include): failed to apply loader entry huaqiu-dsh-kicad
(@huaqiu/dsh-kicad): @huaqiu/dsh-kicad: bundled skill missing at
/Users/admin/.hq-edge/1.8.9/dsh-home/hq/builtin-plugins/0.1.3-29-g0d3ac71/dsh-kicad/skills/kicad-ipc/SKILL.md
→ DSH exited unexpectedly (code 1)
```

**Root cause — not in this repo.** The tarball was correct (`pnpm pack` contained
`skills/`), and `files[]` was correct. HQ Edge's builtin-plugin staging,
`copyPluginVerbatim` in `apps/server/src/dsh/supervisor.ts`, copied only
`package.json` + `lib/`, so `skills/` never reached the bundle the loader reads.
`pluginSetVersion` is pinned by `dist/…/dsh-plugins/manifest.json`, so the
version and the overlay were both unchanged and the fast path happily re-served
the asset-less bundle.

Two fixes, one per side of the boundary:

| # | Where | Change |
|---|---|---|
| 1 | `hq-edge` `apps/server/src/dsh/supervisor.ts` | `PLUGIN_VERBATIM_DIRS = ["lib", "skills"]` — the copy step and the fingerprint now cover `skills/`, and a new `bundleHasPluginAssets()` guard makes the fast path re-materialize when a plugin gains an asset tree under a pinned version (existence checks, not hashing). |
| 2 | `dsh-pcb-eda` `packages/dsh-kicad/src/index.ts` | `apply()` no longer throws when the skill is missing. It logs at error level with the expected path and registers the 10 tools anyway — see below. |

**Why (2) as well as (1).** `apply()` runs inside the DSH plugin tree, so
throwing there aborted the entire loader and killed the DSH process — every
other plugin and the whole EDA session — over one missing asset. The correct
blast radius for "this plugin's skill is missing" is "this plugin is degraded":
the tools still register and fail per-call with a typed `FAILED_PRECONDITION`
naming the script they needed. `readBundledSkill()` stays fatal, so packaging
checks and tests still fail loudly.

Verified after rebuild. At the time of this migration plugin records landed in the
shared file `~/.hq-edge/logs/dsh-plugins/dsh-plugins.log`; since the log-isolation
work (see `docs/dsh-plugin-log-isolation-implementation.md`) the same records are
written per DSH process to
`~/.hq-edge/logs/instances/<edge-instance-id>/dsh/<dsh-instance-id>/dsh.<date>.log`.
Grep either location with `pluginId=dsh-kicad`:

```
applying dsh-kicad node half  skillDir=…/builtin-plugins/0.1.3-29-g0d3ac71/dsh-kicad/skills/kicad-ipc  skillPresent=true
dsh-kicad node half ready     skill=kicad-ipc  degraded=false  tools=10  expectedTools=10
[ DshSupervisor ] DSH ready
```

## 7. Known issues / follow-ups

1. **Pre-existing typecheck failure, not caused by this migration.**
   `pnpm typecheck` at the repo root fails in `packages/dsh-eda-host`:
   `test/netlist.test.ts(351,5): Property 'getPcbSelection' is missing … in type
   'EdaHostClient'`. That file is untouched by this migration (git status shows only
   `pnpm-lock.yaml` modified and `packages/dsh-kicad/` added). Left alone to keep the
   change scoped; it is a one-line fixture addition if you want it fixed.
2. **`/Users/admin/code/kicad-agent` still exists.** It is no longer *required* by
   anything — nothing in `dsh-pcb-eda` references it at build or run time — but the
   repository was not deleted. Deleting another checkout is a destructive action, so it
   is left for you to confirm.
3. **`kicad-python` is an undeclared host dependency.** The original repo had no
   `requirements.txt` or `pyproject.toml`, and adding one was out of scope: the interpreter
   that owns `kipy` is environment-specific (KiCad ships its own on some platforms).
   Documented in the package README instead.
4. **Schematic coverage is absent.** The migrated skill is PCB-only, matching the source.
   §7 permits this for a first version.

## 8. Acceptance criteria (spec §24)

| Criterion | Status |
|---|---|
| `dsh-kicad` exists inside `dsh-pcb-eda` | ✓ |
| `kicad-agent` no longer required; no runtime dependency on its path | ✓ |
| Loads as a normal DSH plugin, follows `dsh-plugin-scout` conventions | ✓ |
| Uses real DSH APIs (`ctx.skills.register`, `ctx.tools.register`, `defineTool`) | ✓ |
| No custom skill framework | ✓ |
| Skill bundled, auto-discovered, no separate install | ✓ |
| Built/published artifact contains the skill | ✓ (verified in the tarball) |
| Existing `kicad-agent` functionality still available | ✓ (all 11 scripts, 1:1 tools) |
| Tools use DSH-native registration, semantic descriptions | ✓ |
| KiCad IPC stays an implementation detail | ✓ (adapter + scripts) |
| KiCad remains authoritative for design state | ✓ (no second representation) |
| No HQ Edge runtime dependency | ✓ |
| Clean build from `dsh-pcb-eda`; artifact installs without the source checkout | ✓ |
| Live KiCad IPC read + mutation | ✗ **unverified** — no KiCad in this environment |

## 9. Subsequent sync — `hardware-design-brief` (2026-09-24)

`kicad-agent` @ `ecd27b1` *feat(skill): add MRD, hardware PRD, and PCB design requirements
workflow* added a **second** skill to the same repository, so this document's premise ("the
entire repository is one skill directory") now covers two:

```
kicad-agent/skills/
├── kicad-ipc-pcb/            -> skills/kicad-ipc/            (already migrated, §2)
└── hardware-design-brief/    -> skills/hardware-design-brief/ (this sync)
```

### What was synced

| Source | Destination | Transform |
|---|---|---|
| `skills/hardware-design-brief/SKILL.md` | `skills/hardware-design-brief/SKILL.md` | dsh wrapper section added |
| `references/{mrd,hardware-prd,design-brief}-guide.md` | same | verbatim |
| `agents/openai.yaml` | same | verbatim |

No scripts: this skill is knowledge-only (staged questioning + document structure), so
unlike `kicad-ipc` there was nothing to translate. The name needed no normalization — the
upstream id was already a valid DSH skill id, and the directory keeps it, so id and
directory agree by construction.

The dsh wrapper here is the section **`## 本技能与同包能力的配合`**, inserted after the
introduction. It states what upstream cannot know: that the skill ships inside
`@huaqiu/dsh-kicad` with no separate install, that it registers no tools, that
`kicad-ipc` + the `kicad_pcb_*` tools are the implementation half of the
`docs/03-design-brief.md` handoff, and that `references/` is read on demand. This mirrors
the `## 本技能与工具的配合` section added to `kicad-ipc` in the original migration.

### Wrapper refactor: one skill → a registry

`apply()` was hardcoded to a single skill (`KICAD_SKILL_NAME`, one `resolveSkillDir` call,
one `ctx.skills.register`). Adding a second skill to that shape would have meant a second
hardcoded branch, so the skill set became data:

- **`src/skills.ts`** (new) — the bundled-skill registry: id, catalogue fallback summary,
  and `ownsScripts`. It is the single source of truth for the ids, and the bundling tests
  assert registry ↔ disk in *both* directions (nothing registered is missing, nothing
  shipped is unregistered).
- **`src/paths.ts`** — `skillsRoot()` replaces the old skill-directory resolver;
  `resolveSkillDir(moduleUrl, skillId, override?)` now takes an id. The
  `skillsDir` / `$DSH_KICAD_SKILLS_DIR` override is redefined as the **skills root** (it
  used to be the `kicad-ipc` directory), so one override relocates the whole set.
- **`src/index.ts`** — `apply()` loops over the registry. `readBundledSkill()` /
  `tryReadBundledSkill()` take a skill id; the fallback description now comes from the
  registry entry instead of a module-level constant.
- Degradation is now **per skill** rather than all-or-nothing: a missing
  `hardware-design-brief` is logged and skipped while `kicad-ipc` and all ten tools still
  load. The tools keep resolving their scripts through the `kicad-ipc` directory
  (`KICAD_SCRIPT_SKILL_ID`) even when that skill fails to load, so a call still fails with a
  typed `FAILED_PRECONDITION` naming the exact script.

`KICAD_SKILL_NAME` is gone (replaced by `KICAD_SCRIPT_SKILL_ID` in the registry);
`src/scripts.ts` now only describes scripts.

### Verification

| Check | Result |
|---|---|
| Source copy fidelity | `diff -r` upstream vs synced → identical |
| `pnpm --filter @huaqiu/dsh-kicad test` | **58 passed / 3 files** (was 46) |
| `pnpm --filter @huaqiu/dsh-kicad typecheck` | 0 errors |
| Skill ↔ registry ↔ disk consistency | asserted both directions in `test/bundling.test.ts` |
| Per-skill degradation | asserted in `test/plugin.test.ts` |

Known limitation: `hardware-design-brief` is a requirements/design-input workflow — it has
no executable surface, so there are no tools to exercise end to end. The tests therefore
assert packaging, registration and content integrity, not behaviour.

## 10. Reverse sync — upstream adopts the package's canonical tree (2026-09-24)

Sections §2 and §9 both describe a one-way transformation: copy from `kicad-agent`, then
translate the Python scripts' user-facing strings zh → en, rename the IPC skill's directory,
and insert a dsh wrapper section into each `SKILL.md`. That works exactly once. The second
time upstream edits a script, the translated copy has to be re-merged by hand — the
translation is a *diff* against upstream, not a property of the package.

This section removes the divergence instead of re-deriving it. `kicad-agent` now carries
the package's version of both skills:

| Upstream change (`kicad-agent` @ `4286a2e`) | Reason |
|---|---|
| `skills/kicad-ipc-pcb/` → `skills/kicad-ipc/` (+ `name:` frontmatter) | directory, skill id and this package now agree; no rename to remember |
| 11 scripts: remaining user-facing strings zh → en | these strings are returned to the agent as tool output, so English is the correct language for them; comments and docstrings were already English upstream |
| `## 本技能与工具的配合` added to `kicad-ipc/SKILL.md` | upstream now owns the wrapper section §2 inserted below |
| `## 本技能与同包能力的配合` added to `hardware-design-brief/SKILL.md` | same, for the §9 sync |
| `__pycache__/kipy_common.cpython-314.pyc` untracked + `.gitignore` | it was committed junk, and the bundling test asserts it never ships |

Nothing was lost: both `SKILL.md` deltas were verified **purely additive** (the only removed
line was the old `name:`), and the script deltas were verified **string-only** — no changed
line outside a string literal in any of the 11 files.

### The sync is now a copy

```bash
# upstream -> this package; both trees are byte-identical, so this is a no-op
# until upstream actually changes something
cp -r /path/to/kicad-agent/skills/kicad-ipc/.            packages/dsh-kicad/skills/kicad-ipc/
cp -r /path/to/kicad-agent/skills/hardware-design-brief/. packages/dsh-kicad/skills/hardware-design-brief/
```

No translation, no rename, no wrapper re-insertion. A skill added upstream still needs one
registry entry in `src/skills.ts` — that is the only manual step left, and the guard below
fails until it is done.

### Drift guard

`test/bundling.test.ts` gained an `upstream lockstep` block:

- **Byte-identity** — `diff -r` of each bundled skill against the upstream checkout must be
  empty, with the failing message naming the skill and telling you to re-run the sync.
- **Coverage** — every upstream skill directory must exist downstream, so a newly added
  upstream skill cannot silently fail to ship.

It is `skipIf(!hasUpstream)` by necessity: CI clones `dsh-pcb-eda` alone
(`.github/workflows/ci.yml`), so there is nothing to compare against there. The checkout is
resolved from `$KICAD_AGENT_ROOT`, else a sibling `../kicad-agent` — the same convention
`scripts/generate-analytics-tools.mjs` uses for `$HQ_EDGE_ROOT`. This is a *local* alarm for
whoever runs `pnpm --filter @huaqiu/dsh-kicad test` after an upstream pull.

### Verification

| Check | Result |
|---|---|
| Upstream vs package, both skills | `diff -r` → **identical** (both directions) |
| Simulated future sync (`cp -r` upstream → package) | tree hash unchanged → **no-op** |
| Script deltas vs pre-sync `HEAD` | string-only, 0 non-string changed lines |
| `python3 -m py_compile` on all 11 scripts | all OK |
| `pnpm --filter @huaqiu/dsh-kicad test` | **60 passed** (58 + 2 lockstep) |
| Guard with no checkout (CI case) | 2 skipped, suite green |
| Guard against fabricated drift / undeployed skill | **fails** with a named message |
| `pnpm --filter @huaqiu/dsh-kicad typecheck` | 0 errors |

The upstream commit is local: `kicad-agent` has `origin` =
`github.com/Huaqiu-Electronics/kicad-agent.git` and **has not been pushed**.

Note that §9's statement "dsh wrapper section added" is now historical — upstream carries
those sections itself, so a future copy brings them along rather than needing them
re-inserted.

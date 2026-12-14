# Hardware-Engineering toolchain onboarding & download — implementation report

Spec: [`hardware-engineering-toolchain-onboarding-configration-and-download-spec.md`](./hardware-engineering-toolchain-onboarding-configration-and-download-spec.md)
Scope delivered: M1–M8 in this repository, verified through the DSH **web profile**.
**M9 (desktop packaging / Windows installer verification) is explicitly out of scope for this
pass — the user runs it manually.** Everything below that depends on a packaged build is
marked as such rather than claimed.

---

## 1. Where the work lives

Host (`@huaqiu/hardware-artifacts`):

| File | Role |
|---|---|
| `src/toolchain/resolve.ts` | **The only** path parser/validator (§10.5 forbids a second one) |
| `src/toolchain/manifest.ts` | `agent-toolchains.json` fetch + schema/entry validation |
| `src/toolchain/sevenzip.ts` | Primary extractor on Windows: drives the packaged `7za.exe`, strips the wrapper with one rename (§4.10) |
| `src/toolchain/zip.ts` | Streaming ZIP reader (EOCD scan, ZIP64, stored/deflate/LZMA, safety, limits) — the fallback |
| `src/toolchain/lzma.ts` | LZMA1 decoder for method 14 (8 of 10 of the real KiCad entries) |
| `src/toolchain/install.ts` | Download → verify → extract → layout → promote → validate, as a polled job |
| `src/toolchain/discovery.ts` | Bounded candidate roots, probing, deterministic ranking |
| `src/toolchain/dialog.ts` | Probe's own native file chooser (Win PowerShell/WinForms, macOS JXA, Linux zenity/kdialog) |
| `src/toolchain/manager.ts` | Single state source: status / save / validate / browse / install / cancel / capabilities |
| `src/routes.ts` | `/api/v1/hardware/toolchain/{status,capabilities,job,validate,save,browse,install,cancel,discover}` |
| `src/index.ts` | Volatile toolchain config fields, manager wiring, `hardwareToolchains` service |
| `src/service.ts` | `installations()` and `environmentText()` now resolve through the shared parser |

Browser (`@huaqiu/dsh-hardware-ui`):

| File | Role |
|---|---|
| `src/client/toolchain.ts` | `ToolchainController`: one shared state machine + snapshot + notices |
| `src/client/toolchain-view.tsx` | The install card in both prototype variants (`wizard` / `settings`), notice overlay, sidebar dot |
| `src/client/wizard.tsx` | First-run modal on `settings.onboarding`, `onboardingPhase` gate, `saveReady`, stable `useFormValue` |
| `src/client/components.tsx` | Settings section, now the two shared cards |
| `src/client/transport.ts` | Toolchain route calls, same error-envelope mapping as the rest |
| `src/client/copy.ts` · `src/client/locales.ts` | Prototype copy for both surfaces (cycle test forbids unreferenced keys) |

---

## 2. M1 — Source map (where each requirement hooked into DSH)

No host file was modified **except** the product plugin itself (`hardware-artifacts`,
`dsh-hardware-ui`). The harness was read, not changed.

| Need | DSH surface used | Why this one |
|---|---|---|
| Persisted configuration | `hostService('settings')` (`update(ns, patch)`), namespace `hardware-artifacts` | The product already persisted through it; a second store is a §18 prohibition |
| Client-side config form | `ctx.configForms.get(HARDWARE_CONFIG_ENTRY)` | Gives the wizard a `set()` + snapshot with a real sync status |
| Subprocess | `execFile` inside the plugin (version probe, dialog helper) | Probe already owned this; no new harness hook |
| Native file chooser | **plugin-owned** (`src/toolchain/dialog.ts`) | `ctx.directoryPicker` picks *directories* only; teaching it files needs koffi `SetFileTypes` marshalling — larger and riskier than a per-OS dialog in the plugin |
| Notifications | `shell.overlay` (root list slot), self-drawn toast | The seat exists for exactly this; the product's client bundle declares no primitives dependency |
| Sidebar status | `sidebar.footer.action` (list slot) | `sidebar.toggle.badge` is **single** and owned by `DesktopUpdateBadge`; competing for it would break an unrelated indicator |
| First-run wizard | `settings.onboarding` step (`id: hardware-engineering-toolchain`, `order: 12`) | The shell mounts exactly one ordered step on a blank first session and lets the step paint its own chrome; the previous panel drawer could not express "appears by itself" |
| Settings panel | `settings.section` (id `hardware-engineering`, order 85) | Unchanged seat, new body |
| Agent capability | `ctx.provide('hardwareToolchains')` + compact `capabilities()` | §12 wants no absolute paths in agent-facing text |
| Dev loop | `pnpm launch-dsh:standalone` (web profile) | Desktop packaging is the release artifact, not the inner loop |

Two deliberate **non**-changes: no `directory-picker-native` file support, no new client runtime
dependency (toast is drawn by the plugin).

---

## 3. Decisions worth knowing

1. **One controller, two surfaces (§10.5).** `ToolchainController` is created once in the client
   `apply()` and injected into the panel, the Settings section, the onboarding step, the overlay
   and the footer dot. It owns the poll, the drafts, the job mirror and the notices; every surface
   renders from its snapshot. Nothing decides "configured" locally.
2. **Green is earned.** A tool is `configured` only after the Host resolved an executable *and*
   it answered a version probe. Discovery results are evidence, never configuration.
3. **Skip ≠ complete, and one flag says which.** `toolchainSetup: 'deferred' | 'complete'` is the
   only record. Skipping writes `deferred` so the step stops interrupting while the sidebar dot and
   Settings keep saying setup is missing. The legacy `onboardingComplete` boolean was **dropped** —
   from the client's phase rule, from what the wizard writes, and from the Host config schema —
   because internal-test builds do not need that compatibility and two overlapping flags made the
   state harder to reason about than it was worth. A profile that only carries the old flag is
   treated as unanswered.
4. **Single page, two cards (§4.4).** No multi-step installer; both tools are visible at once.
   Manual input, native browse and download stay three independent routes on the same card.
5. **Discovery never blocks (§4.2).** The step opens on the first status read; discovery is
   started in the background and its verdicts arrive by poll. A discovery failure is a line of
   text, not a blocked wizard.
6. **No in-app download ⇒ official page (§9.2/§14.2).** When the manifest offers nothing for this
   platform the card shows the vendor page; it never renders a disabled button pretending to work.
7. **Failed installs clean up and never register.** Extraction goes to a staging directory, is
   validated, then promoted; on failure the staging tree and the download are removed.
8. **The wizard submits what was typed, and only then completes.** The prototype gives the card
   no validate control, so the footer button owns validation: each typed path is written through
   the Host first; a rejected path keeps the modal open with the Host's reason toasted, and only
   a clean round records `complete`. SolidCraft stays optional — one configured tool is enough
   to leave the wizard, and the sidebar dot keeps reporting the missing one.

---

## 4. Verification actually performed

Environment: Windows 11, Node 22.23.2, pnpm 11.28.5, real vendor archives supplied by the user
under `C:\hardware-toolchains`.

### 4.1 Unit / integration tests

| Package | Command | Result |
|---|---|---|
| `hardware-artifacts` | `pnpm --filter @huaqiu/hardware-artifacts exec vitest run` | **152 passed**, 4 skipped (12 files; the skips are the opt-in real-archive and speed tests) |
| `hardware-artifacts` | `… exec tsc --noEmit -p tsconfig.json` | clean |
| `dsh-hardware-ui` | `pnpm --filter @huaqiu/dsh-hardware-ui exec vitest run` | **298 passed** (25 files) |
| `dsh-hardware-ui` | `… exec tsc --noEmit -p tsconfig.json` | clean |

New coverage: `test/toolchain/decode.test.ts` (LZMA fixtures byte-for-byte, ZIP central
directory / entry / tree extraction, prefix stripping, traversal, entry budget, cancellation),
`test/toolchain/capability.test.ts` (manifest schema + selection + failure codes, discovery
ranking, path normalisation, manager state machine, compact capabilities),
`test/toolchain/install-real.test.ts` (whole pipeline on a real vendor archive, opt-in via
`HUAQIU_TOOLCHAIN_ZIP`), `packages/dsh-hardware-ui/test/toolchain.test.ts` (controller policy:
green legality, notice transitions, draft protection, browse/install/cancel), and
`packages/dsh-hardware-ui/test/client.test.ts` (onboarding gating + `saveReady`, the dead-end
regression of §4.5.3).

### 4.2 Real archives (`install-real.test.ts`)

| Archive | Result |
|---|---|
| `kicad-huaqiu-10.0.7-2-x86_64.zip` (836.9 MB, 99 460 entries, ZIP64, 83 548 LZMA) | **passed** — checksum → extract (all entries) → layout → promote → resolve; 252.4 s through the packaged `7za.exe`, 442.4 s through the built-in reader (§4.10) |
| `solidcraft-0.49.1-windows-x64-portable.zip` (214 MB, 7 deflate entries) | **passed** — same pipeline, 6.2 s |

Checksum in this test is computed from the archive itself, so a mismatch would fail rather than
pass silently. Entry-level decoding of the KiCad archive was independently verified byte-for-byte
against the on-disk extraction (601 sampled entries, 0 mismatches) during the LZMA work. Both
extractors produce the same 90 969 files from that archive.

### 4.3 Web profile, end to end

`pnpm launch-dsh:standalone --no-install` (builds `hardware-artifacts`, `dsh-hardware-ui`,
`hardware-engineering`, rewrites the profile bundle list, restarts `dsh web` on `127.0.0.1:3080`).

| Check | Observed |
|---|---|
| `GET /api/v1/hardware/toolchain/status` | `kicad`: 5 candidates, `C:\Program Files\KiCad\8.0` (v8.0.0) / `…\Local\Programs\KiCad\10.0` (v10.0.7) / `…\9.0` (v9.0.7) discovered and validated; `solidcraft`: `C:\Program Files\SolidCraft` v0.49.1; `manifest.state = ready`; `target win32/x64`, downloads supported |
| `POST /toolchain/save` (kicad) | `ok`, `version 10.0.7`, `cliPath …\bin\kicad-cli.exe` |
| `POST /toolchain/save` (solidcraft) | `ok`, `version 0.49.1`, `cliPath …\solidcraft-cli.exe` |
| `GET /toolchain/status` again | `kicad=configured v10.0.7`, `solidcraft=configured v0.49.1` |
| `GET /toolchain/capabilities` | `{available:true, version:"10.0.7"}`, `{available:true, version:"0.49.1", cliAvailable:true}` — **no paths** |
| Client bundle | rebuilt; contains the new card / onboarding / notice code |

### 4.4 Two real defects found by real data

1. **`installationRootOf` truncated a folder to its parent.** `C:\Program Files\SolidCraft`
   was read as an *executable* because its folder name matched the CLI stem, so a perfectly
   valid choice was saved as `C:\Program Files` and failed validation (`no solidcraft
   executable under C:\Program Files`). Fix: an existing directory is returned unchanged;
   stem stripping only applies to real executable paths. Regression test added; re-verified
   through the route (see 4.3).
2. **Zero-length entries aborted extraction.** The KiCad archive contains entries with
   `compressedSize === 0`; the streaming path asked Node for `{start, end: start - 1}` and the
   whole extraction died with an out-of-range error. Fix: write an empty file for those entries.

Both were invisible to synthetic fixtures and only appeared against the vendor archives — which
is the argument for keeping `install-real.test.ts`.

### 4.5 First launch froze the whole app — three defects behind one symptom

The user's report was "`rm -rf ~/.dsh`, launch clean, and the UI is completely frozen, even a
page reload does not help". A frozen *page* whose *server* is healthy is a client-side
starvation, and there were two independent ones plus one dead end found while walking it:

1. **`#root` was set `inert` while the onboarding step was open.** The step renders on
   `settings.onboarding`, which the shell paints *inside* `#root`
   (`ui-settings-general/src/client/SettingsRoot.tsx` → `renderSlot('settings.onboarding', …)`),
   so inerting the root inerted the modal together with the app: nothing was clickable and every
   reload reproduced it. Fix: never touch `#root`; the full-screen backdrop alone owns the
   pointer (`wizard.tsx`, and the rule is written into its module docs).
2. **`configForm.getSnapshot()` allocates a new object per call**, so passing it straight to
   `useSyncExternalStore` made React see a changed store on every render and re-render forever.
   Fix: `useFormValue` keeps a local copy and replaces it only when `kicadRoot`,
   `solidcraftRoot` or `toolchainSetup` actually moved.
3. **The modal's only submit button was permanently disabled.** The prototype's wizard card has
   no per-card *validate* control (that button is a Settings affordance), so `Save & Get Started`
   is the step's only way to persist a path — and it was gated on "both tools already
   configured", which a clean profile never is. Fix: `saveReady()` (exported, unit-tested) —
   enabled when something is worth saving, disabled only while a write is in flight — and
   `save()` now validates and writes each typed path through the Host before it records
   `toolchainSetup = 'complete'`, aborting on a rejected path instead of silently completing.

Measured on a genuinely clean `DSH_HOME` (`rm -rf ~/.dsh` equivalent, see §7):

| Observation | Value |
|---|---|
| Wizard on first paint | present, prototype layout, both cards, discovery lines already filled |
| Main-thread responsiveness | 32 `requestAnimationFrame` ticks in 500 ms (~60 fps, i.e. no render loop) |
| Console errors / exceptions | 0 |
| Reload with the wizard open | same as above — no freeze, no re-entrancy |
| `Save & Get Started` (both paths typed) | enabled; `KiCad v10.0.7 validated and saved.` + `SolidCraft v0.49.1 validated and saved.` toasts; modal dismissed |
| Persisted result | `cordis.patch.yml` gained `kicadRoot`, `solidcraftRoot`, both versions/sources/`validatedAt` and `toolchainSetup: complete` |
| Second launch | no wizard, no "setup needed" dot, composer usable |

### 4.6 UI follows the prototype, element for element

Both surfaces were rebuilt against
`docs/prototype/huaqiu_eda_hardware_toolchain_ux_prototype.html` (`toolchain-view.tsx` gained
`variant: 'wizard' | 'settings'`); the copy compiles down to the prototype's own strings
(`locales.ts` / `copy.ts`), so a reviewer can diff the running modal against the design.

| Prototype | Implementation |
|---|---|
| Header: brand mark, title, `First-Time Setup` pill, close button | same; the mark is `assets/huaqiu.svg` itself — byte-for-byte, inlined as a base64 data URI in `brand.ts` and pinned by `test/brand.test.ts`, not a redrawn `H` |
| Blue info callout | same |
| Card: `Ki`/`Sc` tile, name + `(kicad-cli)` + chip (`Required for PCB/Sch`, `Optional • MCAD`), blurb, amber `Not configured` pill | same |
| Path input with the prototype's example path as placeholder + `Select Local File...` (folder icon) | same |
| Bordered bar: `Don't have KiCad? v10.0.7-2 (Win x64)` + `Download from HuaQiu Server` (blue / amber) | same; click runs the plugin's download job, `href` stays as fallback |
| Inline progress bar (label + %, 1.5 px track) | same component, driven by the job's `percent` |
| Footer: gear, "…in Settings → Hardware Engineering", `Skip for Now`, `Save & Get Started` | same |
| Settings: title + long lead, version badge pill, blurb, `Browse...`, `Validate and save` + mono status/path, `Download KiCad (v10.0.7-2)` | same; the status slot shows the resolved CLI path when green, the prototype's wording when not, and `Not saved · click Validate and save` while the input holds an edit the Host has not seen |

Two corrections were made after the first visual pass, both raised by the user:

1. **No `Found …` line under the path row.** The discovery line ("Found `C:\Program Files\KiCad\8.0`")
   used to sit under each wizard card; the prototype has no such row and a duplicate path under a
   path field reads as noise. It is gone from the cards — `discoveryLine()` survives only inside the
   picker's empty state, where a *reason* is genuinely needed.
2. **`Browse`/`Select Local File` is not a raw OS dialog any more.** Clicking it now opens the
   prototype's simulated file-browser modal (`ExecutablePicker`): OS-style title bar
   (`Select kicad-cli Executable — System File Explorer` + `×`), mono breadcrumb, the blue underlined
   `Open Native OS Picker ↗` link in the breadcrumb bar, a row per detected executable (file tile, name,
   `System install` / `User install` chip, mono path, green version + verdict on the right), and a
   footer with the selected path (`No file selected` when empty) plus `Cancel` / `Open` (system blue,
   disabled until a row is chosen). Only the `Open Native OS Picker ↗` link reaches the real OS
   dialog — the same split the prototype makes.

   Rows that failed validation stay listed with their reason but are `aria-disabled`: the picker never
   offers a path the Host would reject. The list caps at 288 px (the mock's `max-h-60` with slightly
   taller rows) and scrolls.

   The picker is rendered **by the card that opened it**, not by `shell.overlay`: the shell's overlay
   layer paints below the settings modal, so a picker hosted there landed behind the very dialog asking
   for it. Observed in the first walk-through ("modal: true" but invisible), fixed by re-parenting, then
   re-observed with a stacking probe (`elementFromPoint` at the picker's centre hits the picker).

Verified live, on both surfaces:

| Walk | Result |
|---|---|
| Clean `DSH_HOME` → wizard → `Select Local File...` → row `C:\Program Files\KiCad\8.0` → `Open` | picker listed all 5 real candidates (3 invalid with reasons), input took the chosen path, picker closed (`.smoke/07`, `08`, `09`) |
| Settings → Hardware Engineering → `Browse…` → row → `Open` | same, painted above the settings modal, input updated, verdict switched to `Not saved` (`.smoke/10`, `11`, `12`) |

### 4.7 Two downloads at once — both progress bars must stay visible

Reported from use: starting KiCad and SolidCraft downloads one after the other left only **one**
progress bar in the UI, on both surfaces. Two independent defects, both found and fixed:

1. **One-job mirror in the client.** `ToolchainStatus` carried a single `job` (with a single `jobId`
   being polled). The second `/install` overwrote that field, so the first tool's bar disappeared even
   though its download was still running on the Host. Worse, the client only wrote the job into state
   when a status read already contained one, so the newly started job's own bar could be dropped.
2. **Zero-height track.** `PROGRESS_TRACK` used `flex: 1` inside a column flex container, so the track
   collapsed to 0 px — the percentage climbed with nothing visible behind it. The DOM agreed: the
   `role="progressbar"` element measured 0 px tall. Fixed to `flex: '0 0 auto'` plus `minHeight: 6`
   (the prototype's `w-1.5`), now a measured `530 × 6`.

Shape of the fix — the Host remains the single owner of job state, the client now mirrors a **map**:

| Layer | Change |
|---|---|
| Host `manager.status(jobIds?)` | returns `jobs: InstallJobSnapshot[]` (all requested jobs that exist) alongside `job` for older callers |
| Host `GET /status` | parses a comma-separated `?job=a,b` (the previous single-string parse is gone) |
| Client `transport` | `status(jobIds?)` → `?job=a,b` |
| Client controller | `snapshot.jobs: Partial<Record<ToolchainId, InstallJob>>`; per-tool `watched: Map<tool, jobId>` and `phases: Map<tool, phase>` (a toast fires once per tool per phase); `collectJobs()` merges the answer and **keeps the previous entry for any tool the Host did not answer with**, so a poll cannot blank the other bar; `install()` now records the job unconditionally; a watcher is dropped only when the job is known finished or replaced |
| Client view | each card reads `snapshot.jobs[id]` — no more "is this job mine" test, so both cards draw their own bar |

Verified live, both tools downloading at the same time on the Settings page: one `GET
/status?job=<kicad>,<solidcraft>` answered with both jobs (kicad `download 1 %`, solidcraft `done`), and
the DOM held two `role="progressbar"` nodes — kicad `31 %` blue, solidcraft `58 %` amber, both
`530 × 6` (`.smoke/14-both-downloads.png`, `.smoke/15-both-downloads-later.png`). Client suite grew two
tests: bars for both tools survive concurrent starts (and the poll carries both ids), and the phase toast
fires once per tool.

---

### 4.8 Follow-up round: own home, quiet save badge, toast layer, gated wizard, Windows command manager

Five items reported after the first pass, all fixed in this round.

**1. The fork got its own home directory.** `~/.huaqiu-eda` instead of `~/.dsh`. Changing the library
constant (`DSH_HOME_DIR_NAME`) turned out to be the wrong seam: the harness's own
`agent-instructions` specs embed display-path byte budgets (`~/.dsh/AGENTS.md` is 14 chars, the new name
is 23), so eight context-rendering tests started failing for a reason that has nothing to do with
hardware. Reverted, and the product now injects the home at its entrance instead:
`@deepseek-ai/dsh-home-paths` exports `HUAQIU_HOME_DIR_NAME` and `applyProductHome(env, home)` (explicit
`DSH_HOME` wins, blank counts as unset, result is `resolve()`d back into the env so children inherit it),
called from `apps/desktop/src/main.ts::main()` and `apps/desktop-host/src/cli.ts::runDesktopCli()` — which
covers both the Electron shell and the `dsh` command on `PATH`. The dev launcher
(`scripts/launch-dsh-standalone.mjs`) and the managed-download fallback default to `~/.huaqiu-eda` as
well. Verified in `home-paths.spec.ts` (18 passed, one new case covering explicit-override, blank
override, `~` expansion and the write-back). Existing `~/.dsh` data is left untouched — nothing migrates
it automatically.

**2. The settings card no longer lies after a successful save.** Root cause: `save()` stored the *root*
the Host resolved while the input still held the *executable path* the user pasted, so the draft never
matched and the verdict stayed on `Not saved · click Validate and save` forever — with the raw
`cliPath` printed in place of the verdict. Now the controller adopts the resolved root into both
`roots[tool]` and the input, patches the check state to `valid`, and raises a time-boxed confirmation
(`CONFIRM_MS = 6 s`): the card renders a green badge (`Saved v10.0.7`, or plain `Saved` when the Host
reports no version) with `role="status"` and `data-hardware-toolchain-confirmed`, and it disappears on
its own. Configured-and-in-sync cards show *nothing* — the resolved path is never printed. Typing into
the field now debounces a Host `validate` call (`CHECK_MS = 500`) with a sequence guard so a late answer
cannot overwrite a newer verdict (`pending` / `valid` / `invalid`, plus the error line).

**3. Toasts paint above the dimming overlay.** `ToolchainToastHost` was at `zIndex: 2100`, below the
settings overlay. Now `2400`. Covered by a jsdom test, not by eye (see the note below).

**4. The wizard cannot be entered without a validated tool.** `saveReady()` was "something is
configured"; it is now: not while saving, not while any tool's job is running (download, verify, extract,
layout, promote all count as busy), and only when at least one tool is `configured` or carries a
`valid` check. So with both downloads in flight, or with a blank/unchecked path, `Save & Get Started` is
greyed out. Unit-tested for each state; discovery pre-filling a found executable counts as valid, so the
button lights up without the user retyping anything.

**5. `Application → Manage dsh Command` failed on this PC.** The packaged worker was shipped as
`resources/runtime/cli/command-manager.js` in a directory with **no `package.json`**, so Node loaded the
ESM bundle as CommonJS and died on `Unexpected token 'export'`; the desktop side only saw an empty
stdout and reported `Command-manager process failed.` Reproduced by running the installed
`command-manager.js` with the bundled node (`v24.21.0`) and fixed by packaging it as
`command-manager.mjs` (`prepare-runtime.ts`, entry name in `command-management.ts`). Proven on the real
install: `node command-manager.mjs inspect` returned `{"state":{...ok:true}}` where the `.js` threw. The
worker's `EIO` message now also carries the first three stderr lines, so the next packaging mistake is
diagnosable instead of silent. **The installed app still contains the old build** — this needs a repack
(M9).

Verification for this round: client **156 passed** (147 from the first pass plus 9 DOM-level tests in
`toolchain-view.test.tsx`, which assert the save badge, the absent path, the
`data-hardware-toolchain-check` attribute, the wizard `Ready` badge states, the picker scrim's alpha
and the toast layer height in jsdom);
host `148` passed; harness `home-paths` 18 passed and the five desktop specs 29 passed/3 skipped; both
`tsc --noEmit` runs clean; `agent-instructions.spec.ts` back to its baseline (3 failed — Windows
symlink `EPERM`, environmental). One thing could not be shown live: the dev web server on `:3080`
kept serving a **frozen** 21 MB client bundle (byte-identical after injecting a `throw` into
`lib/client.js`, no `data-hardware-toolchain-check`, toast host still computing `2100`), so the badge,
the toast layer and the gated button were verified at the DOM level in jsdom rather than in a browser
session. The runtime source it serves from was not identified; a fresh install into a clean home,
cache clearing and cache-busted requests all returned the same bytes.

### 4.9 Wizard badge says "Ready", and the picker scrim is no longer a blackout

Two more points from use, both small and both about what the screen *says*.

**The wizard card's badge now reports readiness, not configuration.** The prototype reads
`✓ Ready (v10.0.7)` (`docs/prototype/…ux_prototype.html:721`); the card was reusing the Settings
pill, whose `configured` branch prints a bare version and whose default branch is `Not configured` —
so a machine with a perfectly usable KiCad could sit on `Not configured` for as long as the root was
not written. `wizardPill()` now lights up when **any** of three things hold: the Host reports
`configured` (version from it), the draft check says `valid` (a path the Host just accepted, saved or
not — version from the check), or discovery already validated an executable. A saved root that
already carries a resolved version also counts, even if the Host is momentarily reporting
`validating` or a stale `missing` — the case the report came from. Only then does the prototype's
amber `Not configured` remain, and an in-flight download or a failure still wins over `Ready`, so the
badge never claims readiness while a job is running. `statusPill()` is untouched for Settings.

**The executable picker's mask.** It was `rgba(0,0,0,0.75)` on top of the Settings modal's own
`rgba(0,0,0,0.75)`, i.e. ≈0.94 black behind a dialog that the prototype draws over the *page*, not
over another scrim. Reduced to `rgba(0,0,0,0.32)`: enough veil to separate the OS-style panel, without
turning the whole surface into a blackout in the dark theme. The wizard/settings backdrops keep the
prototype's 0.75 because nothing stacks on them.

DOM tests grew to 9 (four for the wizard badge: configured, check-valid-before-save, saved root with a
version while the Host is mid-flight, nothing usable; one for the picker scrim's alpha). Client suite:
**156 passed**; `tsc` clean; `lib/` rebuilt.

### 4.10 Extraction runs on the packaged 7-Zip, with the built-in reader as the fallback

**Why a second extractor.** `zip.ts` is a hand-written streaming reader: it walks the ZIP64 central
directory itself and decodes method 0 (store), 8 (deflate) and 14 (LZMA) in-process. That was the
only option for a Server/Web Host, which cannot start a PE at all. A Desktop install, on the other
hand, already ships `7za.exe` next to `gltfpack.exe` in `resources/native-tools/win32-x64/`, and that
is the extractor everyone else uses on these vendor archives — the ones we did not create, and
therefore the ones our reader is least entitled to be confident about. So on Windows the packaged
7-Zip is now the primary path and the reader is the fallback.

**Shape.** `toolchain/sevenzip.ts` is a sibling of `zip.ts`, with the same result contract
(`{files, directories, bytes}`) so the installer does not care which one ran:

- `extractZipWith7za` declines before spawning if the executable is missing or empty
  (`code: 'unavailable'`), so "no tool" costs one `stat`, not a failed child process.
- It extracts into `<target>.raw-<pid>-<timestamp>` with `x <archive> -o<scratch> -y -bsp1 -bso0`,
  parses `NN%` out of `-bsp1` stdout and reports it monotonically (never backwards, so a re-printed
  percentage cannot make the bar jump), and accepts both exit 0 and 1 — 7-Zip exits 1 on warnings
  while still producing the full tree.
- Vendor archives wrap everything in one directory, so the wrapper is stripped by a **single
  `rename`** of `<scratch>/<prefix>` onto the staging path, not by moving 90 k files one at a time.
  The declared tally then comes from the archive's own central directory, which keeps the progress
  numbers honest even though 7-Zip only tells us about bytes.
- A stalled child (no output for the stall window) is killed and reported as `'timed-out'`; an
  aborted signal is `'cancelled'`; a scratch tree without the expected wrapper is `'layout'`.

**Fallback, and what it is allowed to swallow.** `ToolchainInstaller` gained
`resolveExtractor?: () => Promise<string | undefined>`; `ToolchainManager` answers it by asking
`NativeToolRegistry` for `'7za'`. Anything other than a cancellation — unavailable executable,
non-zero exit, stall, wrong layout — beeps once into the Host log and drops to `extractZip` after
removing the half-written staging directory:

```
hardware-artifacts: 7za could not unpack KiCad 10.0.7 (7za exited 2: …); using the built-in ZIP reader
```

A cancellation is never downgraded to "try the slow one instead"; it propagates. On a Server/Web Host
`resolveExtractor` is undefined and the reader runs directly, with no warning, because that is not a
degradation.

**Measured, on one machine, on the real KiCad archive** (877 603 208 bytes, 99 460 entries, 90 969
files, 2.97 GiB expanded, ~83.5 k LZMA entries). `test/toolchain/extract-speed.test.ts` runs both
extractors over the same archive back to back:

| What ran | Time | Files |
|---|---|---|
| `extractZipWith7za` — extraction stage only | **251.1 s** | 90 969 |
| `extractZip` — extraction stage only, same archive, same run | **356.1 s** | 90 969 |
| `7za.exe x` typed at a shell, straight to disk (reference floor) | 232 s | — |
| full install (checksum → extract → validate → promote), 7za | **252.4 s** (KiCad), **6.2 s** (SolidCraft) |
| full install, built-in reader (control) | 442.4 s (KiCad) |

**1.4×, not the 3.6× this report first claimed.** An earlier draft compared a 252 s run against a
916 s run taken on a cold disk, on an archive that had just been written; re-measured on a warm cache
with identical inputs the gap is 1.4×. Worth stating plainly why it is not larger: the bulk of this
archive's bytes sit in a few thousand deflate streams inside one file, and both paths are bound by
single-threaded inflate plus writing 2.97 GiB to the same disk. 7-Zip wins on start-up cost,
per-entry overhead and on knowing the archive format cold — not on raw throughput. The obvious next
lever is `-mmt=on` (not passed yet: extraction of a non-solid ZIP gains little, and it costs a
re-measurement to prove either way).

Reliability is the part that does not show up in a stopwatch: on the archives that matter, 7-Zip is
the reference implementation rather than our transcription of the spec.

**Evidence.** `sevenzip.test.ts` (5): wrapper strip via one rename with the declared tally
`{files: 2, directories: 1, bytes: 5120}`, monotonic `[0, 100]` progress, no `.raw-*` residue; failed
exit rejects and leaves no staging tree; stall vs cancel codes; missing executable `'unavailable'`;
unexpected wrapper `'layout'`. `extractor-preference.test.ts` (3): the fast path is used and gets the
prefix; a `7za exited 2: Data Error` fallback warns and still installs through the reader; `undefined`
from `resolveExtractor` goes straight to the reader with no warning. `install-real.test.ts` and
`extract-speed.test.ts` are opt-in (`HUAQIU_TOOLCHAIN_ZIP`, `HUAQIU_7ZA_EXE`) because they take
minutes and need the vendor archives.

**The tool itself is pinned and reproducible.** `apps/desktop/scripts/native-tools.mjs` pins
`7z2606-extra.7z` by URL and SHA-256 (`396c180f…f5e104`), verifies it on first download, caches it
outside the repo, unpacks it with `7z-wasm` (the shipped extractor cannot unpack itself before it
exists), and stages only `x64/7za.exe` — 1 328 640 bytes — into `extraResources`, because a PE cannot
be started from inside `app.asar`. 7za is required (staging fails loudly with the cache path if
acquisition fails); gltfpack stays optional.

**What the packaged Windows build proves, and what it does not.** A `--dir --unsigned` rebuild
(`win-unpacked`, packaging run `2026-12-11T22-47-25.399Z-AVuKR8`, `success: true`, 507 s including the
packaged-runtime smoke) carries:

```
resources/native-tools/win32-x64/  7za.exe  1 328 640 B   ("7-Zip (a) 26.06 (x64)")
                                   Xiaoqiu.exe, gltfpack.exe, manifest.json { xiaoqiu, 7za, gltfpack }
```

That shipped binary, run with the exact flags `sevenzip.ts` passes (`x … -y -bsp1 -bso0`), extracts
the real `solidcraft-0.49.1` archive in 3 s — one wrapper directory, both executables present, 621 MB
on disk. So the parts that only a packaged build can settle are settled: the file ships where the
registry looks, the shipped PE runs, and the flags produce the layout the installer expects.

It does **not** prove the in-app install *through* the new path, because `resources/app.asar` in this
build carries `@huaqiu/hardware-artifacts` from the published npm 0.8 release, which predates
`sevenzip.ts`; the packaged app therefore still extracts with the reader. That last hop needs a
release that contains this change (or a patched `app.asar`, as §4.5 did for the UI), plus one real
install driven from the wizard.

### 4.11 aria2 downloads, 7-Zip is the only extractor, cancellation is a lifecycle

*Supersedes §4.10 and the "Cancellation" row of §5; the spec is
[`simplify-hardware-toolchain.md`](./simplify-hardware-toolchain.md).*

Four pieces of the old provisioning path were transcription work that a matured executable already
does better: the Node stream downloader, the `Transform`-based percentage, the extraction inventory
(`tally()`, file counts, uncompressed bytes) and the built-in ZIP reader as a silent fallback. All
four are gone. The stage machine is now
`download → verify → extract → promote → done`, with `cancelled` as the fourth terminal state and no
`layout` phase at all.

**Download: aria2, and only aria2.** `toolchain/aria2.ts` builds one argument array
(`--dir`, `--out`, `--continue=true`, 8 connections, `--min-split-size=8M`, `--max-tries=5`,
`--retry-wait=2`, `--connect-timeout=15`, `--timeout=30`, `--file-allocation=none`,
`--auto-file-renaming=false`, `--allow-overwrite=true`) and spawns it through the shared
`runToolProcess` (`shell: false`, argument arrays, a stall budget refreshed by output). A failure
that is not a cancellation is retried once with `--max-connection-per-server=1 --split=1`: that is
the conservative path for servers that do not honour ranges, and `--continue` makes the retry a
continuation rather than a second transfer. The percentage the UI shows is the number aria2 printed —
the reader keeps the unterminated tail of each chunk so `…(1` + `4%)…` still reads as 14%, and values
only move forward. Nothing in Node counts bytes for progress any more.

**Verify: one streaming hash, one verdict.** After aria2 exits, the completed `.part` file is hashed
with `createReadStream` + `createHash('sha256')` and compared with `entry.sha256`; an empty file is
rejected as `invalid-zip`, a mismatch deletes the archive, the `.part` and aria2's `.aria2` control
file, and only a matching file is renamed to `<tool>-<version>.zip`. A verified archive is reused by
later extraction or promotion retries, so a failed promotion does not download 800 MB again.

**Extract: 7-Zip's exit code is the whole verdict.** `extractZipWith7za` returns `Promise<void>`;
`exit 0` means the tree is there, anything else is a failure with the helper's own stderr. Removed
with the counts: `tally()`, `ExtractionResult`, the per-file enumeration, the layout check and the
built-in reader fallback. The archive's central directory is still read — only to learn the single
wrapper directory that is stripped with one `rename`. A missing `7za.exe` is now
`extractor-unavailable`, an actionable error, rather than a silent drop to a JavaScript inflate loop.
Cancellation propagates immediately and never triggers another attempt.

**Promote: commit or don't.** Promotion keeps its trash-based rollback and cross-process lock, and
lost two jobs it should never have had: `validate` (the resolver is the authority on whether a
configured tool works) and a version-probe subprocess. `hooks.validate` is gone from the installer's
contract, and the version written to config is the manifest's. Cancellation is checked inside the
lock, before the first destructive rename: past that rename the operation has committed, so a late
abort reports success rather than rolling back a finished install.

**Cancellation: a lifecycle, not a message.** `cancel(id)` only aborts; the entry stays in `running`
until `run()` settles, and `finally` deletes it only when `running.get(tool).id === id`, so an older
job can no longer evict a newer one. The terminal snapshot is published with
`phase: 'cancelled'`, `message: 'Installation cancelled'`, `errorCode: 'cancelled'` and `finishedAt`,
and stays readable afterwards. Cleanup follows the stage: a cancelled download keeps the `.part` and
the `.aria2` control file (the retry resumes), a cancelled extraction deletes the half-written
staging tree and keeps the verified archive, everything else removes both.

On Windows the child is killed as a tree (`taskkill /pid <pid> /T /F`) as well as through
`child.kill()`, and the promise settles on the child's `close` event, never on `kill()` returning.

**UI: wait for the Host.** `ToolchainSnapshot.cancelling` records jobs the user asked to stop.
`cancel()` adds the id, sends the request, and — this is the fix — keeps polling: an accepted request
keeps the job watched and relabels its bar `Cancelling…` with the button disabled, while a refused one
(`false`: nothing was running) drops the relabel and re-reads that job so the row shows the phase it
actually ended in. `jobCancelling()` and the new `'cancelled'` setup state make a stopped run a
retryable row (`已取消` + Retry) instead of a spinning card, and the page outcome counts it as
terminal. Progress is by stage, not by the presence of a number: `runningPill()` labels
`download 42%` / `extract 61%` where a helper printed a percentage and names `verify` and `promote`
themselves, and the card's readout degrades to `…` with an empty track instead of a `0%` that reads
like a stalled download.

**Measured on this machine (Windows 11, 2026-12-14), with the real helpers and the real mirror.**

| What ran | Result |
|---|---|
| `aria2c.exe` staged from the pinned 1.37.0 zip | 5 649 408 B, archive sha256 `67d01530…9b288` |
| `7za.exe` staged from the pinned `7z2606-extra.7z` | 1 328 640 B, archive sha256 `396c180f…f5e104` |
| real download, `solidcraft-0.49.1` (224 556 439 B) | **21.4 s**, monotonic percents to 100, digest `1bf84ea1…90f` matched |
| interrupted at ≥3 %, then resumed | remainder in **21.5 s**, `.part` + `.aria2` kept in between, digest matched |
| cancel during that download | aria2 gone in **≈1.2 s**, terminal `cancelled`, `.part` + `.aria2` kept, second `cancel()` `false`, nothing promoted |
| full install, real KiCad archive (877 603 208 B) | **324.2 s**, `bin/kicad-cli.exe` promoted |
| full install, real SolidCraft archive | **18.3 s** |
| both archives into one root | **313.7 s** |
| replace an existing install, old copy kept as rollback | **598.6 s** |

**Evidence.** `aria2.test.ts` (11): fixed argument array, single-connection fallback arguments, the
percentage reader across chunk boundaries, fallback after failure, no fallback after a cancel, stall
→ `failed`, `unavailable` for a missing helper, `.part` naming per digest prefix. `cancel.test.ts`
(7): the entry survives `cancel()` until it settles, a cancelled download keeps `.part`, a cancelled
extraction keeps the verified archive and drops staging, snapshot-vs-disk agreement under a race,
`false` for a finished job, an unknown id changes nothing. `sevenzip.test.ts` (6) and
`extractor-preference.test.ts` (5) pin "the packaged helpers are the only route".
`install-real.test.ts` and the new `aria2-real.test.ts` are opt-in
(`HUAQIU_TOOLCHAIN_ZIP`, `HUAQIU_7ZA_EXE`, `HUAQIU_ARIA2_EXE`, `HUAQIU_ARIA2_URL`); the numbers above
come from them, not from mocks.

**Packaging.** `apps/desktop/scripts/native-tools.mjs` (in `deepseek-harness`) now pins aria2 the way
it pins 7-Zip: URL, SHA-256, an archive cache outside the repo, a verified extraction that stages only
`aria2c.exe`, and `manifest.json` carrying `{available, executable, version, source, sha256}`. aria2
is **required** for a desktop build, like 7za — a missing archive fails the build with the expected
cache path instead of shipping an installer that cannot download.

**What is still not proven.** §12's packaged-app walk: these numbers come from the packages' own
suites, not from a built installer driving the wizard. `install-real.test.ts` stubs the transfer with a
local copy, because the segmented download is covered by `aria2-real.test.ts` and pointing both at an
877 MB mirror in one run is redundant; the packaged build should still be walked once by hand.

---

## 5. Acceptance matrix (§16)

Legend: **✅** verified in this pass (test or live route) · **🟡** implemented, needs a human
visual pass · **⏸️** belongs to M9 (desktop packaging, user-run).

> The rows below record the pass they were written for. Where §4.11 changed the answer —
> the downloader, the extraction fallback, "promoted only after validation" and the cancellation
> behaviour — §4.11 is the current description; this table is kept as the record of that pass.

### First launch
| Criterion | State |
|---|---|
| Wizard appears automatically on first eligible launch | ✅ observed on a clean `DSH_HOME` (§4.5) |
| Appears without waiting for discovery | ✅ `onboardingPhase` returns `open` on the first status read; `waiting` renders nothing |
| Discovery asynchronous | ✅ route answers immediately, verdicts arrive by poll (observed) |
| Discovery failure cannot block | ✅ failure is a card line; phase logic unaffected |
| Manual input / native browse / download usable immediately | ✅ card renders all three; `Browse` opens the prototype's list picker (§4.6), its `Open Native OS Picker ↗` link reaches the OS dialog (🟡 interactive) |
| Skip/close dismisses | ✅ writes `deferred` + legacy flag, then `complete()` |
| Skip does not reopen every start | ✅ `onboardingPhase` → `dismissed` (unit-tested, and observed on the second launch) |
| Skip produces a non-blocking notification | ✅ `shell.overlay` toast |
| Sidebar indicator when incomplete | ✅ footer dot while any tool is unconfigured |
| The app stays interactive while the modal is open | ✅ no `#root` inert, 60 fps, 0 console errors (§4.5) |
| The primary button can actually submit | ✅ `saveReady()` + validate-then-write (§4.5, unit-tested) |
| UI matches the prototype | ✅ element-by-element (§4.6, screenshots in `.smoke/03…06`, picker in `07…12`) |

### Discovery
| Criterion | State |
|---|---|
| Detects system / user-local KiCad, SolidCraft | ✅ observed on this machine (see 4.3) |
| Validates executables, shows versions | ✅ |
| Never overwrites explicit valid configuration | ✅ discovery is evidence only; only `save` writes |
| Deterministic on multiple installations | ✅ managed > version > order (unit-tested) |
| No unbounded scan | ✅ fixed candidate list, one `readdir` per known prefix |

### Manual configuration
| Criterion | State |
|---|---|
| Root / `bin` / direct executable accepted (KiCad, SolidCraft) | ✅ `installationRootOf` + regression test |
| Native browse opens the OS picker | 🟡 the in-app list picker is verified (§4.6); the `Open Native OS Picker ↗` link only has unit tests — opening a real dialog would block the automated walk |
| Invalid paths not saved as valid | ✅ refused write leaves state `unconfigured` |
| Previous valid configuration survives a failure | ✅ refused save does not clear the stored root |

### Download
| Criterion | State |
|---|---|
| Fetches and validates the manifest, selects Windows x64 | ✅ live `manifest.state = ready`, version shown on the card |
| Real progress when measurable | ✅ byte counter + `percent`; inline bar measured `530 × 6` on screen |
| Two tools downloading at once both stay visible | ✅ per-tool job map; two bars observed side by side (§4.7) |
| Cancellation | ✅ abort wired; controller cancel → status re-read |
| SHA-256 verification | ✅ enforced (real archives verified end to end) |
| Rejects invalid/corrupted archives | ✅ checksum-mismatch / invalid-zip paths; failed staging removed |
| No elevation required | ✅ installs under `<DSH home>/toolchains` |

### Installation
| Criterion | State |
|---|---|
| KiCad extracted with its complete layout | ✅ full 99 460-entry tree promoted (4.2), 90 969 files |
| KiCad CLI resolves | ✅ route + install validation |
| SolidCraft both executables / paths resolve | ✅ CLI + app resolved |
| Extraction cannot escape the target | ✅ segment validation, absolute/device/traversal tests (both extractors) |
| Promoted only after validation | ✅ staging → validate → promote |
| Extraction uses the packaged 7-Zip on Windows | ✅ `nativeTools.resolve('7za')` → `extractZipWith7za`, fallback to the reader (§4.10) |
| Previous valid installations preserved | ✅ per-version managed directories |
| Configuration auto-populated after install | ✅ manager persists the promoted root on success |

### Settings
| Criterion | State |
|---|---|
| Available after dismissal | ✅ `settings.section` always registered |
| Both cards show path + status | ✅ shared card body (`variant: 'settings'`, §4.6) |
| Browse / download / inline progress / version badges | ✅ implemented; cards seen on screen (`06-settings-cards.png`), `Browse…` walk in `10…12`, two concurrent bars in `14…15` |
| Sidebar reflects real configuration | ✅ dot only while incomplete |
| Wizard and Settings share state | ✅ one controller (unit-tested) |

### Agent
| Criterion | State |
|---|---|
| Can determine KiCad / SolidCraft availability | ✅ `capabilities()` |
| Missing CLI gives a structured error | ✅ stable error codes through the route envelope (`not-configured`, `no-entry`, `invalid-path`, `checksum-mismatch`, …) |
| Missing SolidCraft does not block KiCad work | ✅ independent per-tool state |
| No silent PATH substitution | ✅ resolution only from the configured root |

### Packaging (M9 — user-run)
| Criterion | State |
|---|---|
| Windows x64 installer contains the plugin code | ⏸️ |
| Helper binaries ship beside the app, not inside `app.asar` | ✅ `resources/native-tools/win32-x64/{Xiaoqiu,gltfpack,7za}.exe` + `manifest.json` in the unpacked build (§4.10) |
| No dev-only local links / no Python / no Docker / no HQ Edge | ⏸️ (nothing introduced in this pass) |
| Downloads and extraction work in the packaged app | ⏸️ (identical code path, but still needs the packaged run) |
| Existing settings and navigation intact | ⏸️ |

---

## 6. Known limitations

- **Packaged-app verification is not done** (M9) — by the user's instruction.
- **Native chooser not exercised interactively.** The per-OS implementation is written and
  wired, and it is now reached only through the picker's `Open Native OS Picker ↗` link
  (the `Browse`/`Select Local File` buttons stay in-app). A real dialog blocks an automated walk;
  treat it as untested until someone clicks that one link on Windows, macOS and Linux.
- **The stale-tab hazard is real, not hypothetical.** During this pass a leftover tab of the
  earlier session wrote `toolchainSetup: deferred` into the live
  `~/.dsh/profiles/web/cordis.patch.yml`, dropping `kicadRoot`/`solidcraftRoot`. The file was
  restored from `.smoke/cordis.patch.configured.yml`; check that file's `config:` block if the
  cards ever come up "Not configured" on a machine that was configured.
- **KiCad extraction is slow** (~4.2 min of the install through the packaged `7za.exe`, ~5.9–7.4 min
  through the built-in reader, for 90 969 files out of 99 460 entries on this machine). Progress is
  reported throughout; the work never runs on the UI thread. §4.10 has the measured numbers and the
  reason the gap is only 1.4×.
- **`sidebar.footer.action` renders a dot, not a link.** The plugin has no seat that can open
  Settings, so the dot is intentionally inert (tooltip says what is missing) rather than a
  button that promises navigation it cannot perform.
- **`onboardingComplete` is gone, so a legacy-only profile is asked again.** The key was removed
  from the client rule, from the wizard's writes and from the Host schema; `toolchainSetup` is the
  single source of truth. A profile that carries only the old boolean shows the wizard once, and
  the answer is recorded the new way.
- **The download button was pressed, but never to the end of the chain.** Both cards' `Download` was
  clicked on a real server against the real mirrors and the bars ran (§4.7); the observed job that
  finished was short-circuited by the reuse rule (an identical managed copy already existed), so
  "download → extract → promote" through the UI is still proven only by the real-archive tests
  (§4.2). Cancel per card is wired; there is no "cancel all" button, which the prototype does not
  have either.
- **A dev loop artifact, not a defect:** the launcher opens the default browser each boot, and an
  older tab still pointing at `127.0.0.1:3080` reconnects to the new server and replays its own
  pending settings writes. That is how `toolchainSetup: complete` can reappear in
  `cordis.patch.yml` right after someone strips it; use a scratch `DSH_HOME` (below) for
  destructive walks and close stale tabs.

---

## 7. Reproducing

```powershell
$env:PATH = "C:\code\deepseek-harness\node_modules\.bin;" + $env:PATH
cd C:\code\dsh-pcb-eda

# unit + integration
pnpm --filter @huaqiu/hardware-artifacts exec vitest run     # 172 passed, 6 skipped
pnpm --filter @huaqiu/dsh-hardware-ui exec vitest run        # 305 passed (one pre-existing failure, §4.11 note)

# real archives (opt-in, minutes) — HUAQIU_7ZA_EXE is required, both tools need a real archive
$env:HUAQIU_TOOLCHAIN_ZIP = "kicad=C:\hardware-toolchains\kicad-huaqiu-10.0.7-2-x86_64.zip,solidcraft=C:\hardware-toolchains\solidcraft-0.49.1-windows-x64-portable.zip"
$env:HUAQIU_7ZA_EXE = "<staged>\7za.exe"
$env:HUAQIU_ARIA2_EXE = "<staged>\aria2c.exe"
pnpm --filter @huaqiu/hardware-artifacts exec vitest run test/toolchain/install-real.test.ts

# the downloader itself, against the real mirror: transfer, resume, and cancel-during-download
$env:HUAQIU_ARIA2_URL = "https://down.eda.cn/data/solidcraft-release/solidcraft-0.49.1-windows-x64-portable.zip"
$env:HUAQIU_ARIA2_SHA256 = "1bf84ea12c8e98949441b7aea2ce97305aeafb4b1b82795797bd4012bbd3b90f"
pnpm --filter @huaqiu/hardware-artifacts exec vitest run test/toolchain/aria2-real.test.ts

# where a staged helper comes from: the pinned archives in the desktop build cache
C:\Users\<you>\AppData\Local\huaqiu-dsh-desktop\build-cache\native-tools\{7za\v26.06,aria2\v1.37.0}\win32-x64
# the extraction stage alone, 7-Zip vs the built-in reader (still used by other features)
pnpm --filter @huaqiu/hardware-artifacts exec vitest run test/toolchain/extract-speed.test.ts

# web profile (dev loop)
node scripts/launch-dsh-standalone.mjs --no-install   # http://127.0.0.1:3080

# the clean first launch the freeze was reported on, without touching ~/.dsh
$env:DSH_HOME = "C:\code\dsh-pcb-eda\.smoke\dsh-home"
Remove-Item -Recurse -Force $env:DSH_HOME -ErrorAction SilentlyContinue
node scripts/launch-dsh-standalone.mjs --no-build      # installs the profile fresh, then boots

# wizard on the real profile without destroying its config: swap the hardware-artifacts
# block to "{}" (fresh), walk, then put the configured copy back
Copy-Item .smoke\cordis.patch.fresh.yml    C:\Users\yihuo\.dsh\profiles\web\cordis.patch.yml -Force
Copy-Item .smoke\cordis.patch.configured.yml C:\Users\yihuo\.dsh\profiles\web\cordis.patch.yml -Force
```

Port hygiene matters more than it looks: a leftover `pnpm dsh web` / `bin.ts web` from an earlier
launcher keeps the port and the next boot dies with `EADDRINUSE` dressed up as "2 required plugins
did not activate". Kill the launcher, the `pnpm dsh web` and the `bin.ts web` children before
starting again.

Then, by hand: open the app on a fresh profile, walk the wizard, press the picker's
`Open Native OS Picker ↗` once per card (the one step automation cannot take), start a download and
watch the inline progress, and finally run the M9 desktop build.

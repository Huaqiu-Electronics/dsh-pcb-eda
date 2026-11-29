# Implementation report — toolchain-aware Open in External Application actions

Task: `docs/tasks/toolchain-aware-open-in-app.md`.
Revision: plugin `fa78b30` + working tree; harness `5d830fc` (unmodified).
Predecessor: `docs/reports/3d-model-and-solidcraft-implementation.md` (the
SolidCraft hand-off this task generalises).

## 1. Delivered capabilities

1. **One document action, two targets.** `Open in KiCad` and `Open in SolidCraft`
   are the same component registered twice on DSH's existing
   `sidebar.right.tab.document.actions` seat. There is no second action system,
   no second toast channel, no selector and no new navigation.
2. **Verified routing, not inference.** A suffix is offered only when the Host's
   own capability report claims it: `.kicad_sch`, `.kicad_pcb`, `.kicad_pro` for
   KiCad; `.step`, `.stp`, `.sc` for SolidCraft. STL, 3MF, OBJ, glTF, GLB, PLY and
   AMF preview in DSH and correctly offer nothing, because the previewer's list
   is not evidence of what an external editor opens.
3. **The configured GUI is the only thing launched.** The Host resolves the
   executable from the saved installation root, passes the document as one argv
   entry with `shell: false`, `detached: true`, ignored stdio and `unref`, and
   resolves the request only after the OS accepted the exec. No PATH lookup, no
   registry, no file association, no invented flags.
4. **KiCad is decided per editor.** A `.kicad_sch` needs `eeschema`, a
   `.kicad_pcb` needs `pcbnew`, a `.kicad_pro` needs `kicad`. The button appears
   when that editor resolved — not when `kicad-cli` did — so a CLI-only package
   offers nothing and a GUI-only package still offers the hand-off.
5. **Live configuration.** Both actions re-read the Host's installation report
   when the toolchain configuration changes while DSH runs. No restart, no stale
   executable, and no running process is touched by a configuration change.
6. **Failures are sentences.** An unavailable action is drawn muted, explains
   itself in its tooltip *and* in the existing notice channel on click, and points
   at Settings → Hardware Engineering. A launch the OS refused reports the reason.

## 2. The routing table and its evidence

| Suffix | Target | Evidence for "opens it" |
|---|---|---|
| `.kicad_sch` | KiCad `eeschema` | editor resolution in `service.open()`, exercised by the launch tests |
| `.kicad_pcb` | KiCad `pcbnew` | same |
| `.kicad_pro` | KiCad `kicad` (project manager) | same, and it is the suffix discovery already treats as a project |
| `.kicad_wks` | — withheld | KiCad ships a page-layout editor that can open one, but this product resolves no worksheet editor and has no launch path for it. §2 enables a format only after its support is verified, so it is not offered. |
| `.step`, `.stp`, `.sc` | SolidCraft GUI | `solidcraft-inputs.ts`: read from the installed distribution's own CLI surface (0.49.1, `7b2bd2be`) |
| `.stl`, `.3mf`, `.obj`, `.gltf`, `.glb`, `.ply`, `.amf` | — withheld | SolidCraft treats these as export targets; other formats need a per-machine importer plugin, which a document action cannot promise |

The two lists live in `packages/hardware-artifacts/src/{kicad,solidcraft}-inputs.ts`
and travel to the client in the same `installations()` report the agent prompt
reads, so a header button and a model-provider sentence cannot disagree.

## 3. How one click resolves

1. The document owner renders the action slot with the previewed file's absolute
   path — only once the Host path is known, so no path is derived or guessed.
2. `applicationGate(application, path, installed)` compares the suffix with the
   Host's verified list for that application, then asks about the executable the
   launch will use (KiCad per editor, SolidCraft the GUI half only).
3. `Open` posts to the existing `/hardware-artifacts/open` route with
   `{ application, artifactPath, kind }`. The route canonicalizes the path,
   re-checks that the file still exists, resolves the executable from live
   settings and spawns it.
4. The response is the resolved `{ command, args, cwd, pid }`; the action reports
   the Host's confirmation, never the click.

`routeDocument(path, installed)` is the same decision expressed once for both
applications, and is what the tests use to assert the whole §2 table — including
that the two lists are disjoint, so no document ever offers two editors.

## 4. Changed files

### `packages/hardware-artifacts` (host)

| File | Change |
|---|---|
| `src/kicad-inputs.ts` | new: `KICAD_INPUT_EXTENSIONS`, `KICAD_INPUT_FORMATS`, `isKicadInput` — the verified KiCad half of the table, with the `.kicad_wks` exclusion documented |
| `src/service.ts` | `installations()` reports `inputFormats` and the three editors for KiCad in one shape whether or not it validated; `open()` gates on `isKicadInput` before resolving an editor; the agent text gained KiCad's `input_formats`; `ArtifactKind` gained `project` |
| `src/index.ts` | exports the new module |

### `packages/dsh-hardware-ui` (plugin client)

| File | Change |
|---|---|
| `src/client/document/OpenInApplicationAction.tsx` | new: `applicationName`, `applicationGate`, `routeDocument`, `OpenInApplicationAction` — replaces `OpenInSolidCraftAction.tsx` |
| `src/client/document/copy.ts`, `src/client/locales.ts` | the seven SolidCraft-only strings became eight application-neutral ones (`{app}` is `KiCad` or `SolidCraft`), in both languages |
| `src/client/index.ts` | `KICAD_ACTION_ID`, and one loop registering the two actions with the shared component |
| `src/client/model.ts` | `InstallationsInfo.kicad` gained `projectManager` and `inputFormats` |
| `src/client/toolchain.ts` | `onCapabilityChange` — a configuration-only signal (root, verdict, resolved executables), so the action does not re-probe on every toast |

The previous report names `OpenInSolidCraftAction.tsx`; that module no longer
exists. Its gate moved into `applicationGate`, and its behaviour is unchanged for
SolidCraft.

## 5. Configuration lifecycle (§5)

- Settings are read through a thunk (`settings: () => …`) in the Host plugin, so
  every `open()` resolves against the current saved root. A cached executable
  cannot be used because none is cached.
- The client does not poll the installation report. `ToolchainController` fires
  `onCapabilityChange` only when the stored root, verdict or resolved executables
  of either tool move — drafts, notices, pickers and job progress do not. A
  mounted action re-reads on that signal and re-gates in place.
- A removed or invalidated installation takes the action away and leaves a
  reason; the Host rejects the route with `not-configured`/`missing-executable`
  rather than substituting another installation.
- Nothing terminates a running external application: the launch detaches and
  `unref`s the child, and there is no kill path anywhere in the product.

## 6. Document state (§6)

The existing policy is "save unsaved changes before launching, and never open a
stale file". The first half has nothing to call: DSH's workspace-files service
exposes read operations only, a document tab carries no dirty flag, and the
document bodies this product registers are read-only renderers of what is already
on disk. There is no unsaved buffer to flush and no silent staleness to hide.

The implementable half is in place and tested: the Host canonicalizes the path,
then re-checks existence immediately before spawning — after installation
resolution, which runs the executables and takes long enough for a file to be
replaced — and refuses with `missing-artifact` instead of launching a path that
no longer exists. The DOM path never blocks: the click starts an async request and
the tab keeps painting.

## 7. Tests

| Suite | Result |
|---|---|
| `packages/hardware-artifacts` | **166 passed**, 8 files (+1 skipped: the real-install probe) |
| `packages/dsh-hardware-ui` | **245 passed**, 20 files |
| `tsc --noEmit` both packages | clean |
| `tsdown` both packages | builds |

New and extended coverage, by §7 item:

- **`.kicad_sch` / `.kicad_pcb` / `.kicad_pro`** — routing and gate for each
  suffix; a project launches `kicad`, not `pcbnew` or `eeschema`.
- **Additional KiCad formats only when verified** — `.kicad_wks` is absent from
  the report, not routed by the client, and refused by the route with 415 with no
  spawn attempted.
- **KiCad configured and validated** — ready button per suffix.
- **KiCad missing / invalid / removed** — nothing configured reports
  `not-configured`; CLI-only (no editors) reports "no editor for this file";
  removing the root between two launches rejects the second and spawns nothing.
- **GUI-only KiCad** — still offered, because the editor resolved even though the
  CLI-anchored verdict calls the toolchain unconfigured.
- **Configuration changed while DSH runs** — the controller fires only on real
  configuration changes; a mounted action flips unavailable → ready → unavailable
  without a remount; the next launch uses the newly configured executable.
- **SolidCraft configured / missing / invalid / removed** — unchanged behaviour,
  re-expressed through the shared gate; a removed installation no longer falls
  back to PATH or an association.
- **Spaces and non-ASCII paths** — `/w/结构 外壳/左 支架.kicad_pcb` reaches `open`
  verbatim and the Host receives `args: [path]`.
- **Unsaved document behaviour** — the half the API supports: a document deleted
  during installation resolution is refused before the spawn.
- **Launch failures** — a synchronous `spawn` throw and an asynchronous `error`
  event both become `launch-failed` with the OS reason; the client reports it and
  stays retryable.
- **No PATH or system-association fallback** — the command is exactly the
  configured path, and the spawn stub is never reached when nothing is configured.
- **Both actions, one infrastructure** — two registrations on the one seat, same
  injected face shape, distinct ids and orders (`kicad` 90, `solidcraft` 100).

## 8. Acceptance criteria

| Criterion | Status |
|---|---|
| KiCad design files expose `Open in KiCad` | met — `.kicad_sch`, `.kicad_pcb`, `.kicad_pro` |
| The action launches the explicitly configured KiCad GUI | met — the resolved editor from the saved root, one argv entry, no shell |
| SolidCraft-supported models expose `Open in SolidCraft` | met — `.step`, `.stp`, `.sc` |
| The action launches the explicitly configured portable SolidCraft GUI | met (verified end-to-end by the operator on a real portable install) |
| Both actions use the same seat and shared launch infrastructure | met — one component, one `/open` route, one notice channel |
| Format support is verified rather than inferred | met — two Host-owned lists with their evidence recorded; everything else withheld |
| Configuration changes take effect without restarting DSH | met — live settings on the Host, `onCapabilityChange` on the client |
| Neither action uses PATH or associations as fallback | met — structural: only configured absolute paths are spawned |
| Existing MDI document state and save behaviour are preserved | met — the action never touches the tab; no save API exists to call, and the launch refuses a vanished file |

## 9. Deliberate limits

- **`.kicad_wks` is not offered.** KiCad's distribution includes a page-layout
  editor that opens worksheet files, but enabling the action means adding an
  editor resolution and a test — not a string. Doing so from the executable name
  alone would be the kind of assumption §3 rules out.
- **A model format SolidCraft imports through a plugin is not offered.** Importer
  presence is per machine, so no document action can promise it.
- **`kind` is a label.** The `/open` route resolves the editor from the suffix;
  the request's `kind` exists for logging and never selects an executable.
- **No instance-reuse flags were invented.** KiCad and SolidCraft are launched
  with the document only; whether a second instance appears is the application's
  decision, and §6 explicitly forbids forcing reuse.

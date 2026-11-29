# Implementation report — 3D model MDI expansion and SolidCraft desktop integration

Task: `docs/tasks/3d-model-mdi-expansion-and-solidcraft-integration.md`.
Source audit: `docs/reports/3d-model-and-solidcraft-source-audit.md` (M0).
Revision: plugin `e16cda5` + working tree; harness `5d830fc` (unmodified).

> Superseded in part by `docs/reports/toolchain-aware-open-in-app.md`: the
> SolidCraft header action was generalised into `OpenInApplicationAction.tsx` so
> it could be shared with `Open in KiCad`. File names in §2 below describe the
> state at this revision, not the current tree.

## 1. Delivered capabilities

1. **The existing 3D document previewer covers seven formats**: STEP/STP
   (unchanged) plus six mesh formats — STL (binary and ASCII), 3MF,
   OBJ + MTL + textures, glTF + GLB, PLY and AMF. Any of them opens from the DSH
   explorer or a document link with no KiCad project, no manifest and no extra
   configuration.
2. **One scene, one viewer, one disposal path.** The STEP body's own scene rig
   was lifted into `model/viewer.ts` and is now used by both bodies; adding a
   format is adding an adapter, not a renderer.
3. **Honest units.** A model whose unit is known — declared by the file, or fixed
   by its specification — is scaled by exactly one factor on its container and
   says which unit that was. A model whose format carries no unit, or declares
   one the loader cannot convert, says "unit unknown" and is *not* scaled to
   millimetres. Nothing is ever rewritten per-vertex.
4. **`Open in SolidCraft`** on the document header, through DSH's existing
   `sidebar.right.tab.document.actions` seat: visible only for formats SolidCraft
   verifiably opens, only when the portable GUI has been validated, launching
   with the document's absolute path as one argv entry and no shell.
5. **Agent capability awareness** from the same validated configuration:
   installed / GUI-launchable / CLI-available / verified input formats, with no
   local path in the prompt text.
6. **Evidence-based capability reporting**: SolidCraft's verified native inputs
   are `.step`, `.stp`, `.sc` — *not* the previewer's list. STL, 3MF, OBJ and
   glTF preview fine and correctly do **not** offer the hand-off.

What was deliberately not built: no new sidebar, tab, viewer, daemon, registry,
artifact database, file server, toolchain store, save manager or onboarding
flow. No DSH source change.

## 2. Changed packages and source files

### `packages/dsh-hardware-ui` (plugin client)

New:

| File | Content |
|---|---|
| `src/client/document/model/types.ts` | `ModelFormatAdapter`, `ModelLoadResult`, `ModelMetadata`, `CompanionReader`, `MAX_MODEL_BYTES` |
| `src/client/document/model/units.ts` | `normalizeUnit`, `millimetresPerUnit`, `viewerScale` |
| `src/client/document/model/mesh.ts` | `toArrayBuffer`, `importedMaterial`, `disposerFor`, `summarize`, `hasGeometry`, `singleMeshGroup` |
| `src/client/document/model/companions.ts` | `createCompanions` (authorized reads + `blob:` publishing + URL blocking), `resolveCompanionPath`, `whenIdle`, OBJ/MTL/glTF reference scanners |
| `src/client/document/model/viewer.ts` | `mountModelView` — the shared scene, camera rig, controls and teardown |
| `src/client/document/model/adapters/stl.ts` | `STLLoader`, binary + ASCII |
| `src/client/document/model/adapters/threemf.ts` | `ThreeMFLoader` + unit read from the model part |
| `src/client/document/model/adapters/obj.ts` | `OBJLoader` + `MTLLoader` + published textures |
| `src/client/document/model/adapters/gltf.ts` | `GLTFLoader`, GLB and external-buffer glTF |
| `src/client/document/model/adapters/ply.ts` | `PLYLoader`, vertex colours |
| `src/client/document/model/adapters/amf.ts` | `AMFLoader` + declared-unit reader |
| `src/client/document/model/index.ts` | `MODEL_ADAPTERS`, `MODEL_EXTENSIONS`, `modelAdapterFor`, `mountModelDocument` |
| `src/client/document/ModelBody.tsx` | the mesh document body: loading, ready (status line), in-document error |
| `src/client/document/OpenInSolidCraftAction.tsx` | `solidCraftGate` (pure) + the header action |

Modified:

| File | Change |
|---|---|
| `src/client/document/step.ts` | the scene/camera/controls block was replaced by `mountModelView`; the OCCT reader, tessellation, materials, error and disposal behaviour are untouched (−92/+12 lines net inside one function) |
| `src/client/document/index.ts` | fourth registry definition (`MODEL_BODY_ID`, extensions derived from the adapters), fourth body registration, `DocumentPreviewOptions.readCompanion` |
| `src/client/index.ts` | `companionReaderFactory`, `SOLIDCRAFT_ACTION_ID`, the action registration on the document-action slot |
| `src/client/document/contract.ts` | `DOCUMENT_ACTION_SLOT`, `DocumentActionOwner`, `SlotSpec` corrected to declare `id`/`order` for list seats |
| `src/client/document/mount.ts` | `DocumentRenderError.reason` gains `'missing-companion'` |
| `src/client/document/copy.ts`, `src/client/copy.ts`, `src/client/locales.ts` | model status segments, model loading/invalid/missing, action copy, `launch-failed` |
| `src/client/model.ts` | `NativeApplication = 'kicad' \| 'solidcraft'`, `guiAvailable`/`cliAvailable`/`inputFormats` on the installation report |

Tests: `test/document-models.test.ts` (new, 35), `test/document-model-body.test.tsx`
(new, 8), `test/document-solidcraft-action.test.tsx` (new, 11),
`test/fixtures/models.ts` (new byte-level fixtures), `test/document-registry.test.ts`,
`test/client.test.ts`.

### `packages/hardware-artifacts` (plugin host)

| File | Change |
|---|---|
| `src/solidcraft-inputs.ts` **(new)** | `SOLIDCRAFT_INPUT_EXTENSIONS = ['step','stp','sc']`, `SOLIDCRAFT_INPUT_FORMATS`, `isSolidcraftInput` — one source for launch, capability and agent text |
| `src/service.ts` | `NativeApplication` widened; `InstallationInfo.guiAvailable`/`cliAvailable`/`inputFormats`; `installations()` reports the format list always; `open()` accepts `solidcraft`, refuses a non-input suffix (415), a missing GUI (412), and re-checks the file after resolving the installation (404); `environmentText()` reports both halves plus `input_formats` and redacts configured paths |
| `src/routes.ts` | `/open` accepts `solidcraft` (transport only — the service owns the policy) |
| `src/index.ts` | the prompt context already re-reads `environmentText()` per assembly (a thunk), which is what makes a settings change visible without a restart |
| `src/toolchain/resolve.ts`, `src/toolchain/manager.ts` | independent GUI/CLI validation of the portable distribution |
| `test/service.test.ts` | +5 cases: the launch argv/cwd, the format list, an STL refusal, a CLI-only extraction, the pre-spawn re-check, the agent text, path redaction, live settings |

## 3. Extension points used (all pre-existing)

| Need | Seat | Where |
|---|---|---|
| File-type → previewer | `documentPreviews.register(DocumentPreviewDefinition)` | `document/index.ts` |
| Previewer body | keyed slot `sidebar.right.tab.document` (`key` = definition id) | same |
| Document-header action | list slot `sidebar.right.tab.document.actions` (`id` + `order`, owner `{ absolutePath }`) | `client/index.ts` |
| Reading companion files | `remote.workspaceFiles.readBytes(sessionId, path, { baseFile }, signal)` | `ModelBody` → `companions.ts` |
| Launching an application | the Host's own `open` route → `service.open` → `launch` | `routes.ts`, `service.ts` |
| Agent context | `prompt.context({ text: () => service.environmentText() })` | `hardware-artifacts/src/index.ts` |
| Toolchain configuration | the existing volatile profile config (`kicadRoot`, `solidcraftRoot`, …) | `service.roots()` |

## 4. Format support matrix

| Format | Loader | Unit handling | Known limitations |
|---|---|---|---|
| `.step`, `.stp` | `occt-import-js` 0.0.23 (unchanged) | OCCT's own mm tessellation | unchanged from before this task; no B-rep metadata surfaced |
| `.stl` | `STLLoader` | none in the format → **unknown**, unscaled | no colour (per-vertex colour in binary STL is a vendor convention); no units |
| `.3mf` | `ThreeMFLoader` | `<model unit>` normalised (`millimeter`→mm, `inch`→25.4, `micron`→0.001, …); an unrecognised spelling → **unknown**, unscaled | core spec only: `multiproperties` and `compositematerials` are not implemented by the loader; no production/slice/beam-lattice extensions; texture paths inside a package are not resolved |
| `.obj` + `.mtl` | `OBJLoader` + `MTLLoader` | none → **unknown**, unscaled | a missing MTL or texture is a warning on a model that still renders; OBJ cannot express a file name with a space in `mtllib`, so such a library is reported missing |
| `.glb`, `.gltf` | `GLTFLoader` | metres by specification → scaled ×1000 | a missing external **buffer** is a failed document (there is no geometry to keep), reported by name; a missing external *image* is a warning; remote `https://` resources are never fetched |
| `.ply` | `PLYLoader` | none → **unknown**, unscaled | vertex colours are kept; a pure point cloud is drawn as the loader produces it |
| `.amf` | `AMFLoader` | the root `unit` is compared with the loader's own conversion table (`millimeter`, `inch`, `feet`, `meter`, `micron`); only then is the result millimetres. A legal AMF unit outside that table (`centimeter`) and a differently-cased spelling both leave the geometry unscaled, so they are reported **unknown** | the loader's table bounds this; AMF is P2 and effectively legacy |

No format loads anything from a CDN. The one runtime asset the product fetches
is the STEP reader's `.wasm`, from the plugin's own same-origin route
(`shared/occt-asset.ts`); the mesh formats need no wasm at all.

## 5. 3MF implementation choice and coverage

`ThreeMFLoader` from the already-installed `three@0.185.1`, behind the adapter
boundary so `lib3mf` can replace it without touching the MDI integration.

Covered (verified by test, not by assumption): build items, their components and
component transforms, several objects in one package, `basematerials` colours,
`[Content_Types].xml` + `_rels/.rels` package structure, and the model part's
`unit` — which the loader parses and then ignores, so the adapter reads it from
the package itself and applies one scale on the container
(`readModelDeclaration`).

Not covered, and stated in `threemf.ts`: implicit functions beyond data parsing,
`multiproperties`/`compositematerials`, and any extension that needs a slicer.
lib3mf was **not** added: the task says a maintained loader in a dependency we
already ship wins, and no customer model has shown a gap that would justify a
second 3 MB wasm.

## 6. STEP regression

- `step.ts` keeps its OCCT reader, wasm route, tessellation loop, per-mesh
  materials and error vocabulary. What moved out is the *rendering* block.
- The moved code is character-for-character the same rig: same light intensities
  and positions, same `PerspectiveCamera(45, …)`, same fit factor, same
  `far = distance * 20`, same `pixelRatio` clamp, same `screenSpacePanning`, same
  single deferred frame, same teardown order (`model/viewer.ts:64-160`).
- `test/document-step.test.ts` (8 cases) passes unchanged, and
  `test/document-registry.test.ts` still asserts STEP/STP keep their own
  definition and body rather than being folded into the mesh one.

## 7. SolidCraft portable installation and launch behaviour

- Configuration: the existing toolchain store. `resolveToolchain('solidcraft', …)`
  looks for `SolidCraft.exe`/`solidcraft.exe` (and `bin/`) plus
  `solidcraft-cli.exe` (and `bin/`) at the installation root, and reports
  `guiAvailable` and `cliAvailable` separately.
- Launch: `service.open({ application: 'solidcraft', artifactPath, kind })`
  canonicalizes the path, refuses one it cannot see (`missing-artifact` 404),
  refuses a suffix outside `SOLIDCRAFT_INPUT_EXTENSIONS` (415), refuses a
  missing GUI (`missing-executable` 412), re-checks the file, then spawns
  `[path]` with `{ detached: true, stdio: 'ignore', windowsHide: true,
  shell: false, cwd: dirname(path) }`, waits for `'spawn'` or `'error'`, and
  `unref()`s. No shell string, no PATH lookup, no registry, no elevation.
- The child is detached and never killed: closing the document tab does not
  touch a running SolidCraft (§7.4).
- Success is reported only after the OS accepted the exec; a failed exec
  (`ENOENT`, `EACCES`, bad image) arrives as `launch-failed` with the OS reason
  and the action says so.

### Unsaved document policy (§7.3), implemented as far as DSH allows

The task's preferred policy is "save, then launch; if it cannot be saved, do not
launch against a stale file". DSH offers neither half of the precondition:

- `packages/api/workspace-files` has **no mutation operation** — the service is
  read-only (its README and `types.ts` say so), so there is no save call to make.
- A previewed document in this MDI is the file's bytes as read from disk; the
  previewer never edits them, and DSH exposes no dirty flag on a document tab
  (searched: no `dirty`/`unsaved` state in `ui-sidebar-documentpreview` or the
  workspace-files API).

So "this document has unsaved changes" cannot arise, and a "stale file" cannot
be newer than the disk. What is implemented instead is the part that *can*
happen and was cheap to make honest:

1. The action never launches a path it derived or cached — it passes the
   absolute path the header owner supplied, at click time.
2. The Host re-validates that path immediately before spawning, after the
   installation probe (which is slow enough for a file to disappear); a vanished
   file is a 404 notice, not a launch.
3. SolidCraft is handed the file, not a copy: whatever the user saved is what
   the editor opens.

If DSH later grows a write API or a dirty flag, the policy belongs in
`OpenInSolidCraftAction.launch` (save-or-refuse) and needs no other change.

## 8. GUI/CLI validation and agent capability behaviour

- GUI and CLI are validated independently by one resolver; `configured` is their
  union, so a CLI-only extraction still reports "SolidCraft present" — and still
  refuses a document hand-off, because `guiAvailable` is false. Tested both ways.
- The agent context (`<hardware_environment>`) states `installed`,
  `gui_launch`, `cli_available`, `input_formats`, the version when known, the
  validation error when not, and — for a missing tool — `missing:` plus the
  Settings path to fix it. It is built from `installations()` on every prompt
  assembly, so a settings write is visible on the next turn (tested).
- No local executable path reaches the prompt: the two validation errors are
  passed through `redactPaths`, which replaces every configured root and
  executable with `<path>` by identity (so a root containing spaces or non-ASCII
  characters is redacted whole, and prose containing slashes is untouched).
- `input_formats` is accompanied by the instruction not to infer further formats
  from the previewer, which is the failure mode §7.1/§8.2 warn about.
- No new agent tool was added: no existing hardware workflow needs SolidCraft's
  CLI, and §8.3 permits capability reporting alone.

## 9. Test fixtures and results

Fixtures are generated byte by byte (`test/fixtures/models.ts`), never trivial
empty meshes: binary and ASCII STL, a zipped 3MF package with two objects, a
build transform, a base material and an `inch` unit, an OBJ with an MTL and a
named texture, a glTF whose positions live in an external 36-byte buffer, a GLB
with its buffer embedded, an ASCII PLY with four vertex colours, and an AMF with
two objects and a declared unit. The 3MF archive writer is hand-written (stored
entries, real CRC-32, fixed timestamps) precisely so the fixture and the reader
cannot agree with each other while disagreeing with the format.

| Suite | Result |
|---|---|
| `packages/dsh-hardware-ui` | **233 passed**, 20 files |
| `packages/hardware-artifacts` | **159 passed**, 8 files, 1 skipped (`test/toolchain/install-real.test.ts`, needs a real archive) |
| `npx tsc --noEmit` (both changed packages) | clean |
| `tsdown` build (both changed packages) | complete |

Coverage worth naming, mapped to §10:

- **Formats**: every adapter loads real bytes and asserts geometry *and* the
  reported unit; 3MF additionally asserts object count, transform survival and
  the inch→25.4 scale; unknown units are asserted *not* to be scaled.
- **Lifecycle (§10.2)**: repeated load/dispose leaves no extra resources; a tab
  closed mid-load aborts, revokes what it published and draws no canvas; a
  document with no adapter, an empty file, and one over the cap are refused;
  paths with spaces and non-ASCII characters work for both detection and
  companion resolution.
- **SolidCraft (§10.3/§10.4)**: the gate is tested for supported/unsupported
  suffixes, a missing format list, configured-but-no-GUI and CLI-only; the
  component for the pending, ready, launched, failed and unavailable states; the
  host for argv/cwd/no-shell, the suffix refusal, the missing GUI and the
  pre-spawn re-check.
- **Agent (§10.5)**: both halves independently, formats, no paths, and a
  settings change propagating without a restart.

State of the whole workspace, measured rather than assumed:

- `pnpm -r typecheck` fails in two packages this task does not touch.
  `@huaqiu/dsh-ui-theme-huaqiu` cannot resolve its own module augmentation
  (`@deepseek-ai/dsh-client-ui-slots` is linked at the published `0.1.5-rc.2`
  while the local harness is `0.2.2-rc.1`, so `brand.huaqiu` and `Context.huaqiuAuth`
  do not exist in that copy), and `@huaqiu/dsh-tool-symbol-footprint` fails on the
  same `huaqiuAuth` surface. Neither declares any `@huaqiu/*` dependency, so no
  change in this task can reach them.
- `pnpm -r test` stops at `@huaqiu/dsh-huaqiu-about`, whose `test` script runs
  `vitest` with no test files (exit 1). Without that package,
  `@huaqiu/dsh-plugin-log` reports 5 failures in `test/rotation.test.ts`
  (archive naming and dates); it likewise depends on no `@huaqiu/*` package and
  was not modified here.
- The two packages this task changes are clean under `tsc --noEmit`, their own
  suites, and `tsdown`.

## 10. Packaging and build verification

- `packages/dsh-hardware-ui`: `tsdown` produces `lib/index.mjs` (host half) and
  `lib/client.js` (5.7 MB CJS bundle). `three` and its addons are inlined —
  the DSH client ModuleLoader can only `require` its own modules, so a loader
  left external would fail at runtime; nothing is fetched from a CDN.
- `packages/hardware-artifacts`: `tsdown` emits `lib/index.mjs`, `lib/routes.mjs`
  and declarations, 283 kB total.
- The STEP reader's `.wasm` keeps its existing packaging path (served from the
  installed `occt-import-js` package through the plugin's own route), so
  `pnpm pack` content is unchanged by this task.
- Windows x64 is the target platform for the SolidCraft hand-off
  (`solidcraft.exe`, `windowsHide`), and the launch path was exercised through
  the real spawn contract (argv array, detached, `unref`) with an injected
  spawner; an end-to-end launch against a real installation is §11.1.

## 11. Deferred items, with the reason

1. **A real SolidCraft launch was not exercised.** No SolidCraft installation
   exists on the development machine (`<DSH home>/toolchains` is empty), and no
   source in either repository records whether `solidcraft.exe` opens a file
   given as `argv[1]`. The launch contract is the one §7.4 asks for; confirming
   that this build honours it needs one run with a 0.49.1 installation. If it
   does not, the failure is a launched GUI, not a wrong or destructive action.
2. **Second-instance behaviour** (new window vs. forwarding) is unverified for
   the same reason, and harmless either way: the child is detached and never
   killed.
3. **3MF production extensions, `multiproperties`, `compositematerials`** — the
   selected loader implements none of them. lib3mf is the documented escape
   hatch (§5.3) and stays un-added until a real customer model needs it.
4. **PLY point clouds** are drawn as the loader returns them; a shaded viewer is
   the wrong tool for a scan, but the format is P2 and refusing them would be a
   worse answer than drawing them.
5. **STL colour conventions** are not interpreted (they are vendor-specific);
   binary STL colour attributes are ignored rather than guessed.
6. **A save-then-launch policy** is unimplementable today for lack of a write API
   (§7 above). The refusal half is in place where it can happen: a file that
   vanished between click and spawn is reported, not launched.

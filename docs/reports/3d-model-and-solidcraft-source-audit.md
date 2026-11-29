# Source audit — 3D model MDI expansion and SolidCraft desktop integration

Phase 0 of `docs/tasks/3d-model-mdi-expansion-and-solidcraft-integration.md` (§4.6).

Every claim below was read from source in one of the two repositories, or was
recorded by an earlier phase of this product and is cited as such. Anything that
could **not** be verified is listed in §8 rather than asserted here.

## 1. Repositories

| Repository | Path | Revision at audit time |
|---|---|---|
| Harness (DSH Desktop, read-only for this task) | `C:\code\deepseek-harness` | `5d830fc6f3e68ace0d7170dad5c115416f8624c7` (`master`, 2026-11-19) |
| Plugin | `C:\code\dsh-pcb-eda` | `e16cda5509e978f9d9a1bab34ca2764d8f42e7eb` (`main`, 2026-11-29) |

No harness source was modified (§4, "No DSH source modifications are allowed
during this audit phase"). Every contract below was transcribed into a
structural type inside the plugin, as the sibling plugin packages already do —
see the module doc of `packages/dsh-hardware-ui/src/client/document/contract.ts:1-24`
for why the DSH client packages are not imported directly.

## 2. Document preview seat (MDI)

### 2.1 Renderer registration

- Contract: `deepseek-harness/packages/client/ui-sidebar-documentpreview/src/client/document/registry.ts:7-35`
  — `DocumentPreviewDefinition { id, extensions, binaryExtensions?, priority?, title(), loading, wrap?, sourceLines? }`.
  `priority: 'extension'` is what lets a plugin implementation outrank the product's
  plain-text view; the owner keeps every matching definition as a candidate, so
  the text view stays selectable in the viewer menu.
- Matching is on the *final suffix*, case-insensitive, and accepts compound
  suffixes (`registry.ts` + `suffix.ts`: `normalizeSuffix`, `matchedSuffixLength`).
- Body dispatch is a **keyed** slot, not part of the definition:
  `sidebar.right.tab.document` with `key` = definition id
  (`ui-sidebar-documentpreview/src/client/document/contract.ts:48-60`).
- Content delivery: `loading: 'bytes-complete'` hands the body one `Uint8Array`
  (`DocumentContent.kind === 'bytes'`, `contract.ts:17-98` of the same package).
  This is why no new file-access layer was needed for the model formats: the
  bytes the previewer already reads are the bytes a parser needs.

### 2.2 STEP/STP today (the implementation to preserve, §3.2)

- Registration: `packages/dsh-hardware-ui/src/client/document/index.ts` —
  `STEP_BODY_ID`, `STEP_EXTENSIONS = ['step', 'stp']`.
- Reader: `packages/dsh-hardware-ui/src/client/document/step.ts` — `occt-import-js`
  0.0.23, WASM at `/hardware-ui/assets/occt-import-js.wasm`, tessellation in the
  worker-free `ReadStepFile` call, one `Mesh` per `OcctMesh`, bundled material.
- Renderer: `step.ts` owned a `Scene`, four lights, a fitted `PerspectiveCamera`,
  `OrbitControls`, a single deferred `requestAnimationFrame` draw, a
  `ResizeObserver`, and a disposal path that released geometries, materials,
  renderer and canvas.
- This scene rig was **lifted out verbatim** into
  `src/client/document/model/viewer.ts` (`mountModelView`) so a second format
  reuses it instead of adding a second renderer (§3.3). The numeric values in
  `viewer.ts:64-160` match the pre-change `step.ts` line for line: ambient 0.55,
  hemisphere 1.1 over `0x30343c`, key directional 2.1 at `(1, 1.6, 1.1)`, fill
  0.9 at `(-1.2, -0.8, -0.7)`, `PerspectiveCamera(45, …)`, fit distance factor
  `1.15` along `(0.9, 0.65, 1)`, `far = distance * 20`, `pixelRatio = min(dpr, 2)`,
  `screenSpacePanning = true`, damping off.

### 2.3 File access for companion files (OBJ/MTL/textures, glTF buffers)

- `deepseek-harness/packages/api/workspace-files/src/types.ts` +
  `README.md`: `readBytes(sessionId, path, { range?, baseFile? }, signal)` →
  `WorkspaceFileBytes { absolutePath, version, offset, data, eof }`. `baseFile`
  resolves a relative target against another file's directory **on the Host**.
- The service exposes **no mutation operation** — there is no write path a save
  policy could use (see §7.3 of the task and §8 below).
- Client call shape: `remote.workspaceFiles.readBytes(...)` returns
  `RemoteResult<unknown>`; the plugin declares only this slice
  (`src/client/document/contract.ts:133-152`, `WorkspaceFilesRemote`).
- Consequence for the adapters: every companion file is read through this one
  call and served to the loader from memory. §5.4's "no duplicate HTTP file
  server" is satisfied by construction — the plugin has no server of its own.

### 2.4 Document lifecycle

- The tab's `AbortSignal` (`useTabInfo().tab.signal`) is the document lifetime;
  it is aborted when the tab record ends.
- `mountEcadDocument` (`src/client/document/mount.ts`) already encodes the three
  lifecycle rules the task asks for: an abort check after every asynchronous
  step, a deadline that disposes a late result, and a `dispose()` that removes
  the canvas the module created.
- `DocumentRenderError.reason` is the error vocabulary the bodies render:
  `'parse' | 'render' | 'timeout' | 'aborted' | 'toolarge'`, extended by this
  task with `'missing-companion'`.

## 3. Document action seat (`sidebar.right.tab.document.actions`)

Contract: `ui-sidebar-documentpreview/src/client/document/contract.ts:66-73`

```ts
'sidebar.right.tab.document.actions': {
  kind: 'list'
  scope: 'session'
  owner: {
    /** Absolute path in the file's execution environment; native actions must verify a Host mapping. */
    readonly absolutePath: string
  }
}
```

- Registration: `slots.inject(name, () => slots.register({ name, id, order, locale, inject }, Component))`
  — a **list** entry takes `id` + `order`, unlike the keyed body slot above.
- Owner reach: the owner renders the slot from its preview header *only once the
  file's Host path is known* (`ui-sidebar-documentpreview/src/client/TextPreview.tsx`,
  `renderSlot(..., fileOwner)`). So an action cannot run without a path, and the
  plugin never derives one.
- The owner's doc comment adds the obligation: "native actions must verify a
  Host mapping". The plugin's verification is on the Host: `POST /hardware/open`
  canonicalizes the path, refuses one it cannot see (`missing-artifact`, 404),
  and only then spawns.
- Existing contributor and the conventions to follow:
  `ui-open-in-app/src/client/OpenPathAction.tsx` — same slot, same
  `{ absolutePath }` owner prop, `InjectFace` for its Host face, renders `null`
  when there is nothing to offer. Its icon/tooltip/ordering conventions are the
  reference for §7.2, and its desktop-availability gate is discussed in §8.

## 4. Subprocess seat

- Host side: `packages/hardware-artifacts/src/service.ts` — `open(request)`
  resolves the configured portable executable, verifies the artifact, and
  `launch(command, args, settings)` spawns with
  `{ detached: true, stdio: 'ignore', windowsHide: true, shell: false, cwd: dirname(path) }`,
  waits for Node's `'spawn'` (or `'error'`) event, then `unref()`s.
- Why that shape: `spawn` reports failure through an event *after* returning, so
  returning the handle would claim a launch that never happened (§7.4 "do not
  claim success merely because the action was clicked").
- Argument passing: the document path is one entry in the argv array; no shell
  string exists anywhere in the path, so spaces and non-ASCII characters need no
  quoting and cannot be reinterpreted.
- The route is `POST <prefix>/open` (`src/hardware-artifacts/src/routes.ts:436-460`),
  which forwards `application`/`artifactPath`/`kind` to the service and turns a
  thrown `{ code, status }` error into the transport envelope.
- Client side: `packages/dsh-hardware-ui/src/client/transport.ts` — `openArtifact`
  POSTs the request and lets `request` map a Host `code` to a sentence.

## 5. Toolchain configuration seat

- One store, already existing: the plugin's volatile profile config
  (`kicadRoot`, `solidcraftRoot`, sources and versions), read live through
  `HardwareArtifactsOptions.settings()` (`service.ts:304-313`) so a settings write
  is visible on the next validation without a restart.
- One resolver: `src/toolchain/resolve.ts` (`resolveToolchain`) returns
  `{ configured, installPath?, cli?, version?, app?, guiAvailable, cliAvailable }`.
  `configured` is the union of the two halves; `guiAvailable` and `cliAvailable`
  are answered independently (§6.2). On Windows it looks for
  `root/SolidCraft.exe`, `root/solidcraft.exe`, `root/bin/…`, and
  `root/solidcraft-cli.exe`, `root/bin/solidcraft-cli.exe`.
- Agent context: `service.environmentText()` (`service.ts:744-800`) renders the
  `<hardware_environment>` block; it is registered as a *thunk*
  (`src/index.ts:308-315`, `prompt.context({ text: () => service.environmentText() })`)
  so it is recomputed whenever a prompt is assembled.
- Nothing in the plugin caches capability at start-up; there is no second
  capability database to keep in sync.

## 6. SolidCraft distribution and launch behaviour

Recorded by the toolchain phase of this product
(`docs/tasks/hardware-engineering-toolchain-onboarding-configration-and-download-spec.md:605-630`)
and by the CLI surface read for this task
(`packages/hardware-artifacts/src/solidcraft-inputs.ts:1-19`):

- Archive: `solidcraft-0.49.1-windows-x64-portable.zip`, extracted to a versioned
  per-user directory (`<DSH home>/toolchains/solidcraft/<version>`).
- Layout: `solidcraft.exe` (GUI), `solidcraft-cli.exe` (CLI), plus licence and
  notice files. Both executables sit at the installation root.
- No registry entry, no PATH entry, no file association, no administrator
  privilege is required or used.
- CLI surface (SolidCraft 0.49.1, `7b2bd2be`): `solidcraft-cli --help` and
  `solidcraft-cli commands export` take `<design.sc|part.step>` positionally or
  after `--in`; `.stl`, `.obj`, `.3mf`, `.glb` are `file.export*` **outputs**.
  Other formats reach a design only through an installed importer plugin
  (`file.import`, `plugin.list importers`), which is per-machine and therefore
  cannot be promised by a document action.
- Therefore the verified native inputs are **`.step`, `.stp`, `.sc`**, and that
  is the list `SOLIDCRAFT_INPUT_FORMATS` reports.

## 7. Recommended (and taken) implementation locations

| Concern | Location | Why |
|---|---|---|
| Format registry + mount | `packages/dsh-hardware-ui/src/client/document/model/index.ts` | one adapter table, one mount, one scene; the MDI and the renderer stay untouched |
| Adapters | `…/document/model/adapters/{stl,threemf,obj,gltf,ply,amf}.ts` | replaceable behind `ModelFormatAdapter` (§5.6), including a future `lib3mf` swap |
| Shared scene | `…/document/model/viewer.ts` (`mountModelView`) | the pre-existing STEP rig, unchanged, used by both bodies (§3.3) |
| Mesh document body | `…/document/ModelBody.tsx` | one body for all mesh formats; status line, loading and error states |
| Document action | `…/document/OpenInSolidCraftAction.tsx` | the existing header action slot; the gate is a pure function, so it is testable |
| Verified input list | `packages/hardware-artifacts/src/solidcraft-inputs.ts` | single source for the launch path, the capability report and the agent text |
| Launch | `packages/hardware-artifacts/src/service.ts` (`open`, `launch`) | the Host already owned process launching; no second spawn path |
| Capability text | `service.environmentText()` | the existing prompt context, no new tool |

## 8. Confirmed constraints and unresolved questions

Confirmed:

1. **No DSH change was required.** Every seat the task needed (document
   registry, keyed body slot, header action list, workspace byte read, prompt
   context) already exists and is reachable from a plugin.
2. **No file-write API exists** in the workspace-files service, so §7.3's
   save-then-launch path cannot be implemented as written. See the
   implementation report, "Unsaved document policy".
3. **The previewer's format list is not SolidCraft's.** STL, 3MF, OBJ and glTF
   are previewable and *not* verified SolidCraft inputs; the action's visibility
   follows `SOLIDCRAFT_INPUT_FORMATS`, not `MODEL_EXTENSIONS`.
4. **Three.js version is 0.185.1** (`node_modules/.pnpm/three@0.185.1`). The
   loader facts the implementation depends on were read from that copy, not
   assumed:
   - `AMFLoader.parse` takes an `ArrayBuffer` and only converts the five unit
     spellings it knows (`loadDocumentScale`).
   - `ThreeMFLoader` requires `_rels/.rels` and never applies `modelData.unit`
     itself — the adapter scales from the model part's `unit` attribute.
   - `MTLLoader.preload()` starts texture loads that settle asynchronously;
     `LoadingManager.setURLModifier` is the one seam where a reference becomes a
     `blob:` URL.
   - `PLYLoader.parse` branches on `data instanceof ArrayBuffer`
     (`PLYLoader.js:908-925`); given anything else it takes the text path and
     returns an *empty geometry* rather than failing.
   - `OBJLoader` returns a `Points` object for a file with vertices and no `f`
     lines — a successful parse of an undrawable document.
5. **`instanceof ArrayBuffer` is realm-sensitive.** A `Uint8Array` created by
   another realm (a test environment's, an iframe's) yields a buffer that fails
   the check above, which is how an empty-geometry "success" can appear from
   nowhere. `toArrayBuffer` now copies into this realm's buffer.
6. **Chrome caps live WebGL contexts (~16).** Every mount must dispose; the
   shared viewer calls back into the adapter's disposer exactly once.

Unresolved, with the mitigation actually shipped:

1. **Does `solidcraft.exe` open a file given as `argv[1]`?** No SolidCraft
   installation exists on the audit machine (`<DSH home>/toolchains` is empty),
   and no document in either repository records the GUI's command line. The
   action passes the path as one argv entry, which is the contract §7.4 asks for;
   if this SolidCraft build ignores it, the result is a launched GUI with the
   user's document on disk — not a failed or destructive operation. Verifying
   this needs one run against a real 0.49.1 installation (see the implementation
   report, "Deferred items").
2. **Second-instance behaviour** (second window vs. forwarding to the running
   instance) is likewise unverified for the same reason. The launch is detached
   and never kills an existing instance (§7.4), so either behaviour is safe.
3. **Required working directory.** The launch uses `dirname(document)`, matching
   the plugin's existing KiCad launch. A portable distribution resolves its own
   resources relative to the executable, so the CWD is a convenience rather than
   a requirement; if a future SolidCraft build needs the installation root, that
   is one line in `service.open`.
4. **`redactPaths` covers the paths the Host itself reports** (root, executables).
   A path that appeared in an error from some other source would not be
   redacted; the agent text is built only from `installations()`, so this holds
   today.

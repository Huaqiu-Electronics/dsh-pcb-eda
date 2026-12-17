# Windows One-Click KiCad Launch — DSH Integration Specification

**Target repositories**
- `Huaqiu-Electronics/dsh-pcb-eda`
- `Huaqiu-Electronics/deepseek-harness`

**External helper:** `Huaqiu-Electronics/kicad-open-poc`  
**Pinned release:** `0.2.0`

## 1. Objective

Integrate the standalone `kicad-open-poc` executable into the existing DSH Hardware Engineering workflow.

On Windows, when a user chooses **Open in KiCad** from the Workbench's Schematic or PCB tab, DSH should:

1. Resolve the active KiCad project.
2. Open the project in KiCad Project Manager.
3. Open the requested editor through the Project Manager's native command.
4. Leave the Project Manager and requested editor open.

The same capability should be available when opening root KiCad design files from DSH's File Explorer preview.

This is an optional Windows enhancement. It must not change existing behavior on macOS or Linux, and it must not make opening a document dependent on the helper being installed.

## 2. Implementation principles

- Reuse the existing Desktop native-tools packaging and cache mechanism.
- Pin the helper release and SHA-256; do not consume a mutable `latest` release.
- Download only when a valid local build-cache copy is unavailable.
- Bundle the executable in the Windows x64 DSH Desktop release.
- Do not introduce a separate toolchain setting, installer, daemon, or runtime download workflow.
- Do not change existing KiCad/SolidCraft installation configuration.
- Keep the current direct KiCad launch behavior as the fallback.
- Keep the helper invocation in the Host, not in browser-side React code.
- Preserve all existing non-Windows behavior.

## 3. Helper release and packaging

### 3.1 Pinned release

Use:

- Release URL: `https://github.com/Huaqiu-Electronics/kicad-open-poc/releases/download/0.2.0/kicad-open-poc.exe`
- Version: `0.2.0`
- Platform: `win32`
- Architecture: `x64`
- Executable: `kicad-open-poc.exe`
- SHA-256: `7931f4fd7b75f134dcb93ca413e40e94fb06d49ce6e98a770735b6647e3202cf`

### 3.2 Reuse the existing native-tools build cache

Inspect and extend the existing implementation:

- `apps/desktop/scripts/native-tools.mjs`
- `apps/desktop/scripts/prepare-native-tools.ts`
- `apps/desktop-host/src/native-tools.ts`
- `apps/desktop-host/tests/native-tools.spec.ts`

Use the existing `nativeToolsCacheRoot()` convention:

`%LOCALAPPDATA%\huaqiu-dsh-desktop\build-cache`

Add a versioned cache entry for the helper, keyed by version and target platform, for example:

`native-tools/kicad-open-poc/v0.2.0/win32-x64/kicad-open-poc.exe`

Required behavior:

1. If the cached executable exists and its SHA-256 matches the pinned digest, reuse it without downloading.
2. If it is missing, download the pinned release asset.
3. Verify the downloaded executable against the pinned SHA-256 before accepting it.
4. If a cached copy is corrupt, reacquire it.
5. Never stage an unverified executable.
6. Copy a verified executable into the existing native-tools staging directory.

Use the existing download/cache helpers where possible. Do not introduce a second generic downloader.

### 3.3 Optional packaging behavior

Unlike the required `7za` and `aria2` helpers, `kicad-open-poc` is an optional enhancement.

If the helper cannot be downloaded and no valid cache copy exists:

- Continue the DSH Desktop build.
- Omit the helper from the staged native-tools manifest, or mark it unavailable using the existing manifest convention.
- Log a clear warning.
- Do not fail the entire Desktop release.

The application must remain usable without this executable.

### 3.4 Runtime registry

Extend the existing native-tools registry with one logical tool name:

`kicadOpenPoc`

The registry must return its executable path only when the manifest declares it available and the executable exists.

Do not expose its path through a remote API or browser configuration.

Non-Windows builds must not stage this executable.

## 4. Host-side launch integration

Target the existing `packages/hardware-artifacts` capability.

Relevant existing code:

- `packages/hardware-artifacts/src/service.ts`
- `packages/hardware-artifacts/src/index.ts`
- `packages/hardware-artifacts/src/routes.ts`
- `packages/dsh-hardware-ui/src/client/transport.ts`

Extend the existing KiCad open operation rather than creating another independent document-launch system.

### 4.1 When to use the helper

Use the helper only when all of the following are true:

- Runtime platform is Windows.
- The native-tools registry resolves `kicadOpenPoc`.
- A valid KiCad Project Manager executable is resolved from the existing configured KiCad installation.
- The requested operation has a valid project path and the required same-stem design file exists.

The existing `projectManager` installation resolution is the source of the `kicad.exe` path. Pass it to the helper using `--kicad`.

Do not resolve KiCad through PATH, the registry, or file associations.

### 4.2 CLI invocation

Schematic:

`kicad-open-poc.exe --editor schematic --kicad "<configured-kicad.exe>" "<project>.kicad_pro"`

PCB:

`kicad-open-poc.exe --editor pcb --kicad "<configured-kicad.exe>" "<project>.kicad_pro"`

Pass every argument as an individual argv entry. Never construct a shell command string.

### 4.3 Helper process lifecycle

The Host must await the helper's completion so it can distinguish a successful launch from a failed invocation.

- Do not run the helper as an untracked detached process.
- Do not block the UI thread.
- Keep the process invocation asynchronous.
- Capture enough output to report a meaningful failure.
- Respect the helper's own timeout behavior.

A successful helper exit means the requested editor was detected and the Project Manager remains open.

### 4.4 Fallback behavior

Fallback is deliberately narrow.

If the helper is unavailable, missing from the registry, missing on disk, or cannot be started because the executable disappeared, use the existing direct KiCad launch implementation.

If the helper starts successfully but reports an error or exits unsuccessfully, report that error through the existing Host error/notice path. Do not automatically launch the direct editor afterward: the helper may already have opened KiCad or partially completed its work, and another launch could create duplicate windows or project-lock warnings.

If the helper is unavailable, the user should still be able to use the existing Open in KiCad action.

## 5. Workbench entry point

Target:

`packages/dsh-engineering-workbench/src/Workbench.tsx`

The existing Workbench already has:

- An active `HardwareProjectInfo`.
- The project `.kicad_pro` path.
- Root schematic information.
- Board and sheet collections.
- A Schematic/PCB tab selection.
- An existing `openArtifact()` Host operation.

Reuse this context. Do not create another project selector or project-discovery mechanism.

### 5.1 Schematic tab

When the user clicks Open in KiCad from the Schematic tab:

- Pass the active project's `.kicad_pro` path.
- Request `--editor schematic`.
- Use the project's root schematic as the project design identity.
- Do not pass the currently displayed child sheet as though it were the project root.

The helper opens the project in Project Manager, then invokes the native Schematic Editor action. KiCad opens the project root schematic.

### 5.2 PCB tab

When the user clicks Open in KiCad from the PCB tab:

- Pass the active project's `.kicad_pro` path.
- Request `--editor pcb`.
- Validate the project's expected root board file.
- Do not assume an arbitrary selected `.kicad_pcb` is the project's root board.

If the project does not satisfy the expected KiCad naming convention, preserve the existing direct-open behavior rather than passing a misleading project/editor combination to the helper.

### 5.3 Existing Workbench behavior

- Do not change the current preview model or its selection state.
- Do not close or replace the DSH MDI tab.
- Do not require the user to switch projects again in KiCad.
- Keep the existing action available when the helper is absent.

## 6. KiCad project naming and root-file rules

This is important because the helper opens a project, not an arbitrary design file.

For a normal KiCad project named `Controller`, the expected files are:

- `Controller.kicad_pro`
- `Controller.kicad_sch` — root schematic
- `Controller.kicad_pcb` — project board

These three files share the project basename.

Schematic child sheets are different. For example:

- `Controller.kicad_sch` — root schematic
- `power.kicad_sch` — child sheet
- `interfaces.kicad_sch` — child sheet
- `Controller.kicad_pcb` — project board

Child sheets must not be mistaken for the root schematic merely because they have the `.kicad_sch` extension.

Use the project's existing root-sheet metadata where available. For File Explorer, use the same-directory, same-basename `.kicad_pro` relationship to identify a root project file.

Do not scan arbitrary sibling files and guess which one is the project root.

The helper itself validates the requested same-stem design file. DSH should perform the eligibility check before invoking it so unsupported cases can retain the existing launch path.

## 7. File Explorer preview entry point

Target the existing document-action integration:

- `packages/dsh-hardware-ui/src/client/document/OpenInApplicationAction.tsx`
- `packages/dsh-hardware-ui/src/client/index.ts`
- `packages/hardware-artifacts/src/service.ts`

The existing `Open in KiCad` document action must continue to work.

### 7.1 Root schematic

When the previewed `.kicad_sch` is the project's root schematic — its basename matches a same-directory `.kicad_pro` — the Host may use the helper with `--editor schematic`.

The helper opens the project first and then its root schematic.

### 7.2 Child schematic sheet

When the previewed `.kicad_sch` is a child sheet and has no matching same-stem project file:

- Do not try to discover or launch its parent project.
- Do not force the user through the Workbench project selector.
- Use the existing direct KiCad schematic-editor launch behavior.
- Preserve the selected child-sheet path exactly.

This is intentional: opening a child sheet from File Explorer is a document-level operation, not a request to open its entire project first.

### 7.3 PCB preview

When the previewed `.kicad_pcb` has a same-directory, same-stem `.kicad_pro`, use the helper with `--editor pcb`.

If no matching project exists, preserve the existing direct-open behavior.

### 7.4 Project file preview

A `.kicad_pro` document continues to use the existing Project Manager launch behavior. It does not need an editor selection.

## 8. Platform compatibility

The helper is Windows x64 only.

| Environment | Behavior |
|---|---|
| Windows x64, helper available | Use one-click helper when project eligibility is satisfied |
| Windows x64, helper missing | Existing direct KiCad launch |
| Windows x64, helper cannot start | Existing direct KiCad launch |
| Windows x64, helper starts but reports failure | Report failure; do not launch a second editor |
| macOS | Existing direct KiCad launch, unchanged |
| Linux | Existing direct KiCad launch, unchanged |
| Unsupported Windows architecture | Existing direct KiCad launch, unchanged |

Do not gate the existing KiCad document action, Workbench, or preview initialization on helper availability.

No platform other than Windows should attempt to resolve or execute the helper.

## 9. Testing

### 9.1 Native-tools packaging tests

- Valid local cache: no network download.
- Missing cache: download and verify the pinned executable.
- Corrupt cache: reacquire.
- Incorrect downloaded digest: reject the executable.
- Download unavailable and no valid cache: build continues, helper unavailable.
- Verified executable is staged under `resources/native-tools/win32-x64`.
- Non-Windows target does not stage or download the helper.

### 9.2 Host tests

- Windows + helper available + valid project: correct helper argv and success.
- Schematic operation selects `--editor schematic`.
- PCB operation selects `--editor pcb`.
- Configured `kicad.exe` is passed through `--kicad`.
- Spaces and Unicode in project paths are preserved.
- Missing helper falls back to the current direct launch.
- Helper disappears between resolution and process start: direct fallback.
- Helper process returns a non-zero exit code: report failure without a second launch.
- macOS/Linux never invoke the helper.
- Existing SolidCraft launch behavior is unaffected.

### 9.3 Workbench tests

- Schematic tab opens the active project root schematic through the helper.
- PCB tab opens the active project's board through the helper.
- Selecting a child schematic sheet in the Workbench does not make it the project root.
- A non-matching board filename does not get passed as the project's expected board.
- Missing helper preserves the current Workbench Open in KiCad behavior.
- Project switching and editor selection remain independent.
- Existing preview and cross-probing behavior is unchanged.

### 9.4 File Explorer tests

- Root schematic preview uses the project-aware helper.
- Child schematic preview uses the existing direct editor launch.
- PCB preview uses the helper only when the same-stem project exists.
- A project file continues to open in Project Manager.
- Missing helper preserves existing document-action behavior.
- Paths containing spaces and Chinese characters work.

## 10. Acceptance criteria

- [ ] DSH Windows x64 release packages the pinned `kicad-open-poc` 0.2.0 executable when available.
- [ ] Build cache prevents repeated downloads of a valid executable.
- [ ] SHA-256 is checked before staging.
- [ ] Failure to obtain the optional helper does not block the Desktop build.
- [ ] The Host resolves the helper only through the existing native-tools registry.
- [ ] Workbench Schematic tab opens the active project's root schematic through Project Manager.
- [ ] Workbench PCB tab opens the active project's board through Project Manager.
- [ ] KiCad root project naming rules are respected.
- [ ] File Explorer root schematic and PCB previews can use the helper.
- [ ] File Explorer child schematic previews continue to open directly, without requiring a project launch.
- [ ] Missing helper falls back to the current direct KiCad launch.
- [ ] A helper execution failure does not cause a second, potentially duplicate launch.
- [ ] macOS and Linux retain their existing behavior.
- [ ] Existing document preview, project switching, and Workbench behavior are not regressed.

## 11. Out of scope

- Changing the `kicad-open-poc` implementation.
- Supporting macOS or Linux with this helper.
- A new KiCad installation wizard or configuration field.
- Runtime downloading of the helper.
- Automatic helper self-updating.
- Changing the existing direct KiCad launch implementation.
- Automatically resolving arbitrary parent projects for child schematic sheets.
- Changing KiCad project files or renaming users' design files.
- DSH MDI tab or preview lifecycle changes.

**Implementation outcome:** a small optional Windows launch enhancement that reuses DSH's native-tools cache and packaging, integrates with the existing Host launch operation, and leaves every existing fallback path intact.
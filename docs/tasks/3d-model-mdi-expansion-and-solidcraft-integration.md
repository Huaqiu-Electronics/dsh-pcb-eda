# Hardware Engineering — 3D Model MDI Expansion and SolidCraft Desktop Integration

## 1. Objective

Extend the existing Hardware Engineering integration in the Huaqiu DSH Desktop fork with two related capabilities:

1. Expand the existing 3D document MDI previewer beyond STEP/STP to support mainstream 3D printing and interchange formats.
2. Integrate the portable SolidCraft installation into DSH Desktop, including agent capability awareness and a contextual **Open in SolidCraft** action for supported documents.

This is an implementation task, not a proposal or a greenfield architecture exercise.

The implementation must reuse existing DSH document, MDI, toolchain configuration, filesystem, subprocess and plugin extension points wherever possible.

### Product expectations

Users should be able to:

- Open supported 3D files directly from the existing DSH file explorer.
- Preview those files in the existing document MDI.
- Open supported files in the installed SolidCraft desktop application using a document action.
- Let the agent understand whether SolidCraft is installed and which verified capabilities are available.
- Continue using the MDI previewer when SolidCraft is not installed.

The application must not require SolidCraft to preview a model.

## 2. Scope and priorities

### 2.1 3D document format support

Preserve the existing STEP/STP implementation and add the following formats.

| Priority | Extension | Requirement |
|---|---|---|
| P0 | `.step`, `.stp` | Preserve existing implementation and behavior |
| P0 | `.stl` | Support binary and ASCII STL |
| P0 | `.3mf` | Support 3MF model import, including multiple objects and basic materials/colors |
| P1 | `.obj` + `.mtl` | Support OBJ geometry and associated material files |
| P1 | `.glb`, `.gltf` | Support glTF 2.0, including embedded and relative assets where feasible |
| P2 | `.ply` | Support polygon mesh and available vertex colors |
| P2 | `.amf` | Evaluate and implement if a suitable maintained loader is practical |

Do not expand scope to G-code, FBX, USD, VRML or arbitrary formats without evidence of a concrete product requirement.

G-code is printer instruction output, not an ordinary 3D model format. It is explicitly outside this task.

### 2.2 SolidCraft integration

- Use the existing SolidCraft portable toolchain installation.
- Configure both `solidcraft.exe` and `solidcraft-cli.exe`.
- Expose validated SolidCraft capabilities to the agent.
- Register **Open in SolidCraft** through the existing `sidebar.right.tab.document.actions` extension point.
- Launch the configured portable GUI executable using the active document's absolute file path.
- Preserve the current DSH MDI tab and document state.
- Do not embed SolidCraft into DSH.
- Do not add a new SolidCraft sidebar, navigation tab, dedicated viewer or project manager.

## 3. Mandatory architecture constraints

### 3.1 Existing DSH document architecture remains authoritative

DSH owns:

- Workspace roots and file explorer.
- Document identity and authorized file access.
- Document opening and MDI tabs.
- Document lifecycle and renderer lifecycle.
- Document actions and their registration.
- Desktop subprocess lifecycle and process launching.
- Toolchain settings persistence and application configuration.

Hardware Engineering owns:

- 3D format-specific import adapters.
- STEP/mesh rendering integration.
- Model-specific metadata interpretation.
- SolidCraft capability integration.
- Hardware-specific agent tools and capability descriptions.

Do not introduce:

- A new workspace or project registry.
- A new artifact database.
- A second MDI or document viewer.
- A second right sidebar.
- A new SolidCraft integration daemon or supervisor.
- A new HQ Edge runtime dependency.
- A separate filesystem service or duplicate document HTTP server.
- A new toolchain configuration store when the existing DSH configuration can be extended.

### 3.2 Preserve the existing STEP implementation

The current STEP/STP preview already uses Three.js and OCCT.js.

Do not rewrite it merely to introduce a common interface.

Inspect and retain its existing:

- STEP import behavior.
- OCCT.js initialization and WASM loading.
- Tessellation and mesh generation.
- Scene initialization.
- Camera and interaction behavior.
- MDI integration.
- Resource disposal and error handling.

Refactoring is permitted only where required to integrate the additional formats into the shared MDI lifecycle.

### 3.3 Shared Three.js scene

All formats should ultimately be presented through the existing 3D MDI viewer and shared Three.js scene.

Use format-specific importers behind a small internal adapter boundary.

Do not introduce another renderer or another Three.js instance unless the existing implementation demonstrably requires it.

Do not use the existing STEP OCCT.js importer as a universal mesh importer.

## 4. Phase 0 — Source audit and implementation mapping

Before modifying code, inspect the current target branches and produce a concise source-backed implementation map.

Do not invent APIs, method names, configuration paths or callback payloads.

### 4.1 MDI and 3D renderer audit

Inspect:

1. Existing STEP/STP document renderer registration.
2. Existing file-extension matching and document-opening flow.
3. Three.js and OCCT.js initialization and bundling.
4. Existing scene, renderer, camera and controls ownership.
5. Current MDI document lifecycle and disposal callbacks.
6. Existing renderer cancellation and pending asynchronous work handling.
7. Existing file access APIs and how local files are read.
8. Existing document identity and active-document information.
9. Existing error presentation and loading states.
10. Current build and package configuration for Three.js loaders and WASM assets.

Identify the smallest integration point that allows the new format adapters to use the existing MDI renderer.

### 4.2 Document action audit

Inspect the actual implementation of:

`sidebar.right.tab.document.actions`

Determine:

- Registration API and owner.
- Extension/package that currently contributes document actions.
- Action visibility and applicability rules.
- How the active document is supplied to an action.
- How to retrieve its absolute filesystem path.
- How action errors are surfaced.
- Whether actions can be enabled or disabled dynamically.
- Whether the extension point already supports an icon, label and tooltip.

Reuse this exact extension point.

Do not assume its registration signature or callback contract.

### 4.3 Subprocess audit

Inspect the actual DSH Desktop subprocess API, including:

- Executable path handling on Windows.
- Argument passing without shell interpolation.
- Working-directory support.
- Environment handling.
- Process start failure reporting.
- Process lifetime and exit reporting.
- Unicode and spaces in executable/document paths.
- Whether a GUI process can be launched without waiting for it to exit.

Prefer the existing host-side subprocess API.

Do not use browser-side `window.open`, shell command strings or arbitrary executable paths supplied by the agent.

### 4.4 Toolchain configuration audit

Inspect the current SolidCraft configuration produced by the existing toolchain onboarding implementation.

Verify:

- Where installation records are persisted.
- How portable installation directories are resolved.
- Whether both GUI and CLI executable paths are already stored.
- How version and validation status are represented.
- How configuration changes propagate to the agent.
- Whether an installation can be updated while the GUI process is running.

Extend the existing configuration model instead of creating another independent settings store.

### 4.5 SolidCraft distribution audit

Inspect the actual portable SolidCraft archive and installed layout.

Verify:

- `solidcraft.exe` exists.
- `solidcraft-cli.exe` exists.
- Their relative locations.
- Required adjacent libraries, resources and runtime dependencies.
- Whether the GUI accepts a file path as an argument.
- Actual supported CLI commands and arguments.
- Supported input formats and any format-specific limitations.
- Required working directory.
- Whether launching the GUI while another instance is running opens a second window, forwards to an existing instance or behaves differently.

Do not invent command-line flags.

### 4.6 Audit deliverable

Produce:

`docs/reports/3d-model-and-solidcraft-source-audit.md`

Include:

- Repository and branch/commit information.
- Exact source file paths and relevant symbols.
- Existing extension-point contracts.
- Existing renderer lifecycle.
- Actual SolidCraft executable layout and launch behavior.
- Recommended implementation locations.
- Confirmed constraints and unresolved questions.

No DSH source modifications are allowed during this audit phase.

After the audit, proceed with implementation if the existing contracts are sufficient. If a necessary API is missing, document the smallest required change before implementing it.

## 5. Phase 1 — Expand the existing 3D MDI previewer

### 5.1 Format detection

Extend the existing document preview registration to recognize the required file extensions.

Requirements:

- Match extensions case-insensitively.
- Preserve existing STEP/STP matching.
- Avoid intercepting unrelated file types.
- Use the existing DSH document-opening flow.
- Support standalone model files without requiring a KiCad project or project manifest.
- Preserve existing Markdown, image, code and other document preview behavior.

A file should be independently previewable when opened from the DSH explorer or an existing document link.

### 5.2 Format adapters

Implement format-specific adapters using the project's existing Three.js dependency and bundling conventions.

Candidate implementations to evaluate:

| Format | Candidate loader |
|---|---|
| STL | Three.js `STLLoader` |
| 3MF | Three.js `3MFLoader` / `ThreeMFLoader` (verify the exact exported name in the installed Three.js version) |
| OBJ | Three.js `OBJLoader` |
| MTL | Three.js `MTLLoader` |
| GLB/GLTF | Three.js `GLTFLoader` |
| PLY | Three.js `PLYLoader` |
| AMF | Evaluate maintained compatible implementations |

These are implementation candidates, not permission to assume a specific loader version or API. Verify the installed Three.js version and its actual exports before implementation.

Keep dependencies aligned with the existing package manager and repository conventions.

Do not load JavaScript, WASM, textures or decoders from a public CDN at runtime. Bundle or package required runtime assets locally.

### 5.3 3MF-specific requirements

3MF is a P0 format because it is directly relevant to additive manufacturing.

The implementation must:

- Open standard 3MF model packages.
- Preserve multiple objects when supported by the selected importer.
- Preserve object/component transforms.
- Preserve basic base-material/color information where supported.
- Handle model units correctly when the importer exposes them.
- Display useful errors for unsupported or malformed packages.

Evaluate the Three.js 3MF loader first.

Its known feature limitations must be documented. Do not claim complete 3MF extension support when the selected importer only supports a subset.

If representative customer models demonstrate that the Three.js loader is insufficient, evaluate the 3MF Consortium's `lib3mf` JavaScript/WASM implementation as a possible replacement or supplementary importer.

Do not add lib3mf pre-emptively if the initial loader satisfies the product's required files.

Keep the importer behind the same format adapter boundary so it can be replaced without changing MDI integration.

### 5.4 OBJ and companion files

OBJ may reference external MTL and texture files.

The importer must:

- Resolve companion paths relative to the OBJ document.
- Use DSH-authorized filesystem/document APIs.
- Avoid assuming all dependencies are embedded.
- Handle missing MTL and texture files gracefully.
- Avoid introducing unrestricted filesystem access or a duplicate HTTP file server.

When a dependency cannot be resolved, retain the available geometry and provide a non-blocking warning where practical.

### 5.5 glTF and GLB

Support:

- GLB with embedded resources.
- glTF JSON with external buffer and texture resources.
- Local relative dependency resolution through authorized DSH file access.
- Standard material and texture rendering supported by the selected Three.js version.

Do not fetch arbitrary external URLs referenced by a document without an explicit, existing security policy permitting it.

### 5.6 Internal adapter boundary

Use a minimal internal abstraction that fits the existing renderer architecture.

An illustrative shape:

```ts
interface ModelLoadResult {
  scene: THREE.Object3D;
  format: string;
  metadata?: {
    units?: string;
    title?: string;
    objectCount?: number;
    materials?: number;
  };
  dispose?: () => void;
}

interface ModelFormatAdapter {
  extensions: string[];
  load(
    source: DocumentSource,
    options: ModelLoadOptions,
  ): Promise<ModelLoadResult>;
}
```

This is not a mandatory public API. Adapt it to existing source conventions.

Do not create a new public package solely to hold these interfaces.

### 5.7 Units and coordinate systems

This is a critical correctness requirement.

- STEP and 3MF may provide explicit units.
- STL and OBJ generally do not provide reliable unit metadata.
- glTF uses metres as its standard linear unit.
- Other formats must follow their actual format specifications and importer behavior.

Requirements:

1. Normalize the viewer's internal display/measurement convention to millimetres where reliable source units are available.
2. Do not silently assume unknown-unit files are millimetres.
3. Preserve the source model's geometry and coordinate semantics.
4. Apply display orientation consistently without destructively modifying the source model.
5. Indicate unknown units where relevant.
6. Do not report manufacturing dimensions as authoritative when source units are unknown.

Avoid unnecessary geometry transformations that could introduce numerical precision errors.

### 5.8 Shared scene presentation

Reuse existing viewer functionality where available:

- Camera and orbit controls.
- Model centering and framing.
- Lighting.
- Background.
- Grid and axes.
- Object visibility.
- Material display.
- Loading and error states.

The viewer should handle:

- Empty or invalid models.
- Large models.
- Multiple objects.
- Missing dependencies.
- Unsupported materials.
- Import failures.
- Tab closure during loading.

Do not add manufacturing validation to the loader.

A successful visual import does not establish that a model is printable, watertight or manifold.

### 5.9 Renderer lifecycle

All format adapters must participate in the existing DSH MDI lifecycle.

Requirements:

- Dispose of Three.js geometries, materials and textures owned by the document.
- Dispose of renderer and controls resources according to existing ownership rules.
- Cancel or invalidate pending imports when the tab closes.
- Prevent a late asynchronous import from attaching to a disposed tab.
- Avoid duplicate rendering loops.
- Avoid leaking object URLs, workers or WASM resources.
- Ensure opening and closing the same document repeatedly does not accumulate resources.

Do not dispose shared resources owned by other MDI tabs.

### 5.10 Performance

- Keep expensive imports off the UI-blocking path where possible.
- Show a loading state for long imports.
- Support cancellation where the underlying loader permits it.
- Do not add workers without measuring the actual performance bottleneck.
- Do not use the existing ECAD renderer worker unless its implementation is verified to support the required 3D workload.
- Avoid preloading all format loaders at application startup if lazy loading fits the current build architecture.

## 6. Phase 2 — SolidCraft toolchain integration

### 6.1 Reuse existing portable installation

The existing toolchain onboarding and Settings UI should remain the single source of truth for SolidCraft installation configuration.

Do not create a separate SolidCraft installer or independent settings screen.

The existing portable installation must preserve its full distribution layout.

At minimum, configuration must be able to resolve:

- Installation root.
- GUI executable path (`solidcraft.exe`).
- CLI executable path (`solidcraft-cli.exe`).
- Installed version.
- Validation status.

Reuse the current configuration structure where possible. Add only missing fields required by actual implementation.

### 6.2 Installation validation

The SolidCraft installation is considered available for GUI launch only when:

- The configured installation root exists.
- The configured GUI executable exists and is a valid executable.
- Required adjacent distribution files are present.
- The executable can be launched successfully or passes the existing validation contract.

CLI availability is independent:

- The CLI executable must exist.
- Its version/capability probe must use verified CLI arguments.
- Failure to validate the CLI must not automatically disable GUI launch.

Represent GUI and CLI capability independently.

Do not assume that one executable's existence proves the other is functional.

### 6.3 Portable path stability

The implementation must work without:

- Global SolidCraft installation.
- Registry registration.
- PATH modification.
- System-wide file associations.
- Administrator privileges.

Do not hardcode a Windows installation path.

Use the actual versioned per-user toolchain installation directory already established by the onboarding implementation.

Keep the working directory consistent with the verified portable distribution requirements.

### 6.4 Installation update behavior

- Do not overwrite an installation that is currently in use.
- Do not remove older versions automatically.
- Preserve the existing download verification and safe extraction behavior.
- Do not persist a new configuration until installation and validation succeed.
- Ensure an update does not invalidate a previously working installation on failure.

## 7. Phase 3 — Open in SolidCraft document action

### 7.1 Registration

Register a contextual document action through:

`sidebar.right.tab.document.actions`

Do not create a new sidebar or a global navigation entry.

The action should appear only when:

- The active document is a supported SolidCraft input.
- The active document has a valid local filesystem path.
- The SolidCraft GUI executable is configured and validated.

The supported extension list must be based on SolidCraft's verified input support, not the list of formats that the DSH previewer happens to support.

Do not assume SolidCraft supports every format that Three.js can preview.

### 7.2 User-facing action

Label:

`Open in SolidCraft`

Use the existing document action UI conventions for icon, tooltip and ordering.

Behavior:

1. Resolve the active document from the actual action callback context.
2. Obtain its absolute filesystem path through DSH's authorized document API.
3. Validate that the file still exists.
4. Check the document's dirty/unsaved state.
5. Apply the save policy described below.
6. Launch the configured SolidCraft GUI executable through the DSH Desktop subprocess API.
7. Pass the file path as a separate process argument.
8. Keep the existing MDI tab open and unchanged.

Do not use shell command concatenation or interpolate the document path into a shell string.

### 7.3 Unsaved document policy

Never launch SolidCraft against a stale on-disk file without making that behavior explicit.

Inspect the existing DSH document save APIs and implement the smallest compatible policy:

- If the document has unsaved changes and can be saved through the existing document API, save it before launching.
- If the document cannot be saved or saving fails, do not launch against a stale file.
- Surface a useful error or prompt using existing DSH UI conventions.

Do not introduce a new global save manager.

### 7.4 Process launching

Use the verified portable executable path.

Requirements:

- Use argument-array process launching.
- Pass the document path as one argument.
- Set the verified working directory if required by SolidCraft.
- Do not block the MDI UI while the GUI process runs.
- Handle missing executable, permission errors, invalid paths and process-start failures.
- Do not claim success merely because the action was clicked.
- Surface process-start errors through existing DSH notifications/error handling.

Do not terminate an already-running SolidCraft instance when a document tab closes.

The document action launches an external editor; it does not own the editor's lifetime.

### 7.5 Missing installation behavior

If SolidCraft is not installed or validated:

- Do not display a misleading enabled action.
- Use the existing Settings/toolchain affordance to direct the user to configuration.
- Do not automatically open an external browser.
- Do not introduce a second onboarding flow.

If the current extension point cannot express a disabled action with an explanation, follow existing DSH conventions for unavailable document actions rather than inventing a new UI system.

## 8. Phase 4 — Agent capability awareness

### 8.1 Capability source

The agent must receive SolidCraft availability from the same validated configuration owned by DSH Desktop.

Do not use a static prompt claim such as "SolidCraft is installed".

The capability state must reflect current configuration and validation status.

An illustrative internal shape:

```ts
interface SolidCraftCapability {
  installed: boolean;
  version?: string;
  executablePath?: string;
  cliExecutablePath?: string;
  capabilities: {
    guiLaunch: boolean;
    cliAvailable: boolean;
  };
  supportedInputFormats?: string[];
}
```

Adapt this to the existing DSH toolchain and agent context contracts.

Do not introduce another independent capability database.

### 8.2 Agent behavior

The agent should know:

- Whether SolidCraft is installed.
- Whether GUI launch is available.
- Whether CLI execution is available.
- Which input formats are verified as supported.
- Where the existing toolchain Settings configuration can be changed.

The agent must not:

- Claim SolidCraft is available when it has not been validated.
- Invent CLI flags or capabilities.
- Assume the MDI previewer's format support implies SolidCraft support.
- Launch arbitrary executables.
- Expose local executable paths unnecessarily to external model providers.
- Claim an operation completed before the host confirms its result.

### 8.3 CLI integration

This task requires registering verified SolidCraft CLI availability in the agent capability context.

Do not invent new CLI workflows or expose unverified CLI commands.

If an existing Hardware Engineering tool requires SolidCraft CLI functionality, integrate only after confirming the actual CLI interface and its useful operations.

Any new agent-facing tool must:

- Use the existing DSH tool registration conventions.
- Execute through the trusted desktop host.
- Use the configured executable, never PATH fallback.
- Validate arguments and paths.
- Return structured execution results and actionable errors.
- Respect cancellation where the host API supports it.

If no current workflow requires CLI operations, capability reporting is sufficient for this task.

## 9. Phase 5 — Error handling and observability

Provide useful, non-technical user-facing errors for:

- Unsupported format.
- Invalid or corrupt model.
- Missing companion file.
- Missing texture.
- Unsupported 3MF feature.
- Unknown model units.
- SolidCraft not configured.
- Invalid SolidCraft installation.
- Missing document path.
- Unsaved document.
- SolidCraft process launch failure.
- CLI unavailable.

Log diagnostic details using existing DSH logging conventions.

Do not log authentication tokens, sensitive environment values or unnecessary full filesystem contents.

Avoid repeated toast notifications for the same underlying failure.

## 10. Testing requirements

### 10.1 3D format fixtures

Use real, representative fixtures.

| Format | Required cases |
|---|---|
| STEP/STP | Existing regression fixtures; assembly and single solid |
| STL | Binary and ASCII; small and large mesh |
| 3MF | Multiple objects, component transforms, units and base materials/colors |
| OBJ/MTL | Separate MTL and texture files; missing companion file |
| GLB | Embedded geometry, materials and textures |
| GLTF | External buffers and textures |
| PLY | Geometry and vertex colors if supported |
| AMF | Representative file if implemented |

Do not create fixtures that only demonstrate a trivial empty mesh.

### 10.2 MDI lifecycle

Test:

- Open from file explorer.
- Open a standalone model without a KiCad project.
- Open multiple different 3D files in separate tabs.
- Switch between tabs.
- Close a tab during loading.
- Reopen the same file.
- Close all tabs and return to normal DSH operation.
- Invalid and unsupported files.
- Repeated open/close cycles.
- Missing external dependencies.
- Non-ASCII paths and paths containing spaces.

Verify that existing document renderers and DSH document actions remain unaffected.

### 10.3 SolidCraft installation tests

Test:

- Portable installation.
- GUI executable present and valid.
- CLI executable present and valid.
- GUI present but CLI missing.
- CLI present but GUI missing.
- Installation path containing spaces.
- Installation path containing non-ASCII characters.
- Missing adjacent runtime dependencies.
- Invalid or removed installation.
- Configuration update while SolidCraft is running.
- Previous version remains usable if an update fails.

### 10.4 Document action tests

Test:

- Action appears for supported document types.
- Action does not appear for unsupported types.
- Action is unavailable when SolidCraft is not configured.
- Action uses the portable executable rather than PATH.
- Document path is passed as a separate argument.
- Correct working directory is used.
- Existing MDI tab remains open.
- Unsaved document follows the save policy.
- Missing file and process launch failure produce useful errors.
- Launching multiple documents does not corrupt MDI state.

### 10.5 Agent capability tests

Test:

- SolidCraft installed and validated.
- GUI only.
- CLI only.
- Neither executable available.
- Configuration changed after application startup.
- Agent receives updated capability state.
- Agent does not claim unsupported format or CLI capabilities.
- Agent does not attempt to launch an arbitrary executable.

## 11. Implementation sequence

Implement in this order:

### M0 — Source audit
- Complete the audit report.
- Verify all extension-point and host API contracts.
- Confirm actual SolidCraft portable distribution and input support.

### M1 — Shared 3D MDI integration
- Preserve existing STEP renderer.
- Add the minimal internal format adapter boundary.
- Add STL support.
- Add 3MF support.
- Complete MDI lifecycle and disposal integration.

### M2 — Additional formats
- Add OBJ/MTL.
- Add GLB/GLTF.
- Add PLY if practical.
- Evaluate and optionally implement AMF.
- Document unsupported format features.

### M3 — SolidCraft configuration
- Reuse the existing portable toolchain installation.
- Validate GUI and CLI independently.
- Expose their capability state through the existing configuration flow.

### M4 — Document action
- Register Open in SolidCraft.
- Implement save handling.
- Launch the portable GUI executable through DSH Desktop.

### M5 — Agent awareness
- Synchronize validated capability information.
- Verify the agent's toolchain decisions.
- Add CLI tools only if a verified existing workflow requires them.

### M6 — Regression and packaging
- Run all required tests.
- Verify packaged application behavior on Windows x64.
- Confirm local runtime assets and dependencies.
- Produce implementation report.

## 12. Acceptance criteria

The task is complete only when all applicable criteria are met.

### MDI and formats

- [ ] Existing STEP/STP preview works without regression.
- [ ] Binary and ASCII STL files preview correctly.
- [ ] Representative 3MF files preview with multiple objects and supported colors/materials preserved.
- [ ] OBJ files work with external MTL and texture dependencies where available.
- [ ] GLB and representative glTF files preview.
- [ ] PLY is supported or explicitly deferred with technical evidence.
- [ ] AMF is supported or explicitly deferred with technical evidence.
- [ ] Standalone model files open without project discovery.
- [ ] Model units are handled honestly and consistently.
- [ ] Renderer resources are released on tab close.
- [ ] Existing DSH document previews remain functional.

### SolidCraft

- [ ] Existing portable SolidCraft installation is reused.
- [ ] GUI and CLI paths are independently validated.
- [ ] Open in SolidCraft appears through the existing document action extension point.
- [ ] Action visibility follows verified SolidCraft input support.
- [ ] The action launches the configured portable GUI executable.
- [ ] Document paths with spaces and non-ASCII characters work.
- [ ] Unsaved document handling prevents stale-file launches.
- [ ] DSH MDI state remains intact.
- [ ] Missing installation and process failures are handled cleanly.

### Agent integration

- [ ] Agent capability state comes from validated toolchain configuration.
- [ ] GUI and CLI availability are independent.
- [ ] Supported formats/capabilities are evidence-based.
- [ ] Configuration changes propagate correctly.
- [ ] No arbitrary executable launch or PATH fallback is introduced.

### Architecture

- [ ] No new workspace/project/artifact registry.
- [ ] No new MDI or viewer architecture.
- [ ] No new sidebar or global SolidCraft navigation.
- [ ] No new HQ Edge dependency or runtime service.
- [ ] No duplicate filesystem/document-serving layer.
- [ ] Existing DSH extension points and lifecycle are reused.

## 13. Explicit non-goals

Do not implement:

- SolidCraft UI embedding.
- A second CAD application shell.
- A new hardware-specific project manager.
- A dedicated 3D navigation tab.
- A new order-placement UI.
- Slicing or printer-control functionality.
- G-code preview.
- Manufacturing validation as part of model loading.
- Automatic modification or repair of source models.
- New SolidCraft CLI commands based on guessed arguments.
- A generic arbitrary-format conversion framework.
- Unnecessary DSH shell refactoring.

## 14. Final implementation report

Produce:

`docs/reports/3d-model-and-solidcraft-implementation.md`

Include:

1. Summary of delivered capabilities.
2. Exact changed packages and source files.
3. New and reused extension points.
4. Format support matrix, including known limitations.
5. 3MF implementation choice and its feature coverage.
6. STEP regression results.
7. SolidCraft portable installation and launch behavior.
8. GUI/CLI validation and agent capability behavior.
9. Test fixtures and test results.
10. Packaging/build verification.
11. Deferred items and source-backed reasons.

All implementation decisions that depend on DSH APIs or SolidCraft behavior must be backed by inspected source or reproducible tests.

The implementation should favor the smallest change that delivers the complete user-facing behavior while preserving existing DSH architecture and behavior.
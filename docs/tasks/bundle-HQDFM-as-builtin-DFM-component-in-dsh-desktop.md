# Code Specification: Bundle HQDFM as a Built-in DFM Component in DSH Desktop

**Status:** Ready for implementation  
**Target:** `Huaqiu-Electronics/deepseek-harness` and `Huaqiu-Electronics/dsh-pcb-eda`  
**Initial release:** HQDFM Lite `0.0.1`  
**Platform:** Windows x64  
**Distribution:** DSH Desktop installer

---

## 1. Objective

Integrate HQDFM Lite into DSH Desktop as a built-in Windows component.

The packaged DSH Desktop application must provide DFM functionality without requiring users to:

- Download HQDFM separately.
- Configure an HQDFM executable path.
- Add HQDFM as a Toolchain entry.
- Manually install or configure Qt runtime dependencies.

The integration must support:

1. Opening HQDFM inside the existing DSH DFM workbench.
2. Running DFM analysis through the hardware engineering agent.
3. Analyzing KiCad, Altium Designer (AD), and Allegro PCB designs.
4. Analyzing existing Gerber datasets where applicable.
5. Reusing existing PCB conversion and Gerber export capabilities rather than introducing another EDA conversion pipeline.

HQDFM is a built-in native component, not a user-configurable toolchain.

## 2. Verified Integration Baseline

The HQDFM GUI integration has already been manually verified and works as demonstrated by the POC mini demo.

**Do not redesign or replace the existing native embedding integration.**

The following behavior is considered proven and must be preserved:

- HQDFM process launch.
- Existing command-line arguments and environment variables used by the POC.
- Existing stdin/stdout communication protocol, if used by the POC.
- Native HWND discovery and attachment.
- Window visibility and activation.
- Window resizing and layout synchronization.
- Process reuse.
- Reload behavior.
- Process shutdown and cleanup.

The implementation must reuse the existing DFM host and native embedding mechanism. The only intended integration changes are executable discovery, bundled application directory resolution, and the working directory required by the packaged application.

The POC mini demo is the regression baseline. Do not introduce a new IPC protocol, embedding mechanism, or process lifecycle unless an independently demonstrated defect requires it.

### 2.1 Two Separate Execution Scenarios

Keep these responsibilities separate:

| Scenario | Execution mode | Purpose |
|---|---|---|
| DFM Workbench | GUI + native embedding | Interactive DFM analysis |
| Hardware Agent | Headless CLI | Automated DFM analysis and result reporting |

The verified GUI integration does not automatically establish that HQDFM's headless CLI provides a usable machine-readable result contract. That remains a separate implementation prerequisite for agent analysis.

## 3. HQDFM Release Information

### 3.1 Pinned Release

| Property | Value |
|---|---|
| Product | HQDFM Lite |
| Version | `0.0.1` |
| Platform | Windows x64 |
| Release repository | `Huaqiu-Electronics/HQDFM` |
| Release URL | `https://github.com/Huaqiu-Electronics/HQDFM/releases/download/0.0.1/HQDFM.zip` |
| Archive | `HQDFM.zip` |
| Main executable | `HQDFM-Lite.exe` |
| SHA-256 | `0772c215c6612b9b9520af24514f1928cc655cda59450e18cb36266705fa749a` |
| Official website | `https://dfm.hqpcb.com/` |

The ZIP archive contains the complete Qt application distribution.

**The entire application directory must be retained.** Do not extract only `HQDFM-Lite.exe`.

Qt DLLs, platform plugins, resources, and other runtime dependencies must remain available in their original relative layout.

### 3.2 CLI Interface

The currently documented CLI options are:

| Option | Description |
|---|---|
| `-p, --path` | PCB/Gerber input file path |
| `-c, --coordpath` | Coordinate file path |
| `-b, --bompath` | BOM file path |
| `-a, --analyze` | Execute DFM analysis |
| `-s, --silent` | Run without DFM UI |
| `-r, --report` | Generate and export report |
| `-t, --thickness` | Board thickness in mm |
| `-o, --odb` | Output ODB file |
| `--token` | Huaqiu token |
| `-h, --help` | Show help |

Example command shape:

```powershell
HQDFM-Lite.exe `
  -p "C:\design\board.zip" `
  -a `
  -s `
  -r `
  --token "<token>"
```

This is an interface reference, not a guarantee that the current CLI produces machine-readable findings.

Before implementing the agent result parser, verify the actual report output location, report format, exit-code semantics, and whether a structured output format is supported.

Do not build a production agent around undocumented console text.

---

# Part I — deepseek-harness

## 4. Native Tool Packaging

### 4.1 Reuse Existing Native Tool Infrastructure

Extend the existing native-tool packaging system rather than introducing a separate HQDFM downloader or installer.

Relevant existing files:

```text
apps/desktop/
  scripts/
    native-tools.mjs
    prepare-native-tools.ts
    desktop-package-environment.mjs
    electron-builder-config.mjs
    package-target.ts

apps/desktop-host/
  src/
    native-tools.ts
```

Preserve the existing responsibilities:

- `native-tools.mjs`: pinned native-tool metadata and archive handling.
- `prepare-native-tools.ts`: prepare native tools for desktop packaging.
- `desktop-package-environment.mjs`: packaging environment setup.
- `electron-builder-config.mjs`: Electron resource packaging.
- `package-target.ts`: target-specific packaging orchestration.
- `desktop-host/src/native-tools.ts`: runtime native-tool resolution.

Do not duplicate archive downloading, SHA verification, cache management, or extraction logic.

### 4.2 HQDFM Release Constants

Add HQDFM as a pinned native tool.

Suggested metadata:

```ts
const HQDFM_VERSION = '0.0.1';

const HQDFM_RELEASE_URL =
  'https://github.com/Huaqiu-Electronics/HQDFM/releases/download/0.0.1/HQDFM.zip';

const HQDFM_SHA256 =
  '0772c215c6612b9b9520af24514f1928cc655cda59450e18cb36266705fa749a';

const HQDFM_ARCHIVE_NAME = 'HQDFM.zip';

const HQDFM_EXECUTABLE = 'HQDFM-Lite.exe';
```

Use the existing metadata conventions if the current implementation uses a different constant structure.

Do not introduce a second source of truth for the release version or checksum.

### 4.3 Archive Cache

Reuse the existing native-tool archive cache.

Expected cache layout:

```text
%LOCALAPPDATA%/
  huaqiu-dsh-desktop/
    build-cache/
      native-tools/
        hqdfm/
          v0.0.1/
            win32-x64/
              HQDFM.zip
```

Respect the existing override:

```text
DSH_DESKTOP_NATIVE_TOOLS_CACHE_DIR
```

Required behavior:

1. Check whether the pinned archive already exists in the cache.
2. Calculate its SHA-256.
3. Reuse it only when the checksum matches.
4. If absent or invalid, download the pinned release.
5. Download to a temporary file.
6. Verify the downloaded archive checksum.
7. Atomically move the verified archive into the cache.
8. Extract into a fresh staging directory.
9. Verify that `HQDFM-Lite.exe` exists.
10. Verify that the required application directory is complete enough to launch.

Never trust a previously cached archive without checksum validation.

### 4.4 Local Archive Override

Support an optional local archive source for development and CI troubleshooting:

```text
DSH_DESKTOP_HQDFM_ARCHIVE_SOURCE=C:\Users\yihuo\Downloads\HQDFM.zip
```

This is a development convenience only.

The local archive must pass the exact same SHA-256 verification as the remote archive. An invalid local archive must fail with a clear error rather than silently bypassing validation.

### 4.5 Extraction and Staging

Preserve the complete application distribution.

Suggested staging layout:

```text
native-tools/
  win32-x64/
    manifest.json

    7za.exe
    aria2c.exe
    ...

    hqdfm/
      HQDFM-Lite.exe
      *.dll
      platforms/
      resources/
      ...
```

The actual directory names must follow the release ZIP layout. Do not invent or flatten Qt subdirectories.

Requirements:

- Extract the complete archive.
- Preserve relative paths.
- Do not copy only the main executable.
- Do not move Qt plugins independently unless the release explicitly requires it.
- Verify the executable and required runtime files after extraction.
- Clean temporary extraction directories on failure.
- Do not overwrite unrelated native tools.

Use the existing extraction implementation and pinned `7za.exe` infrastructure.

### 4.6 Native Tool Manifest

Add an HQDFM entry to the existing manifest.

Example:

```json
{
  "hqdfm": {
    "available": true,
    "executable": "HQDFM-Lite.exe",
    "directory": "hqdfm",
    "version": "0.0.1",
    "source": "https://github.com/Huaqiu-Electronics/HQDFM/releases/download/0.0.1/HQDFM.zip",
    "sha256": "0772c215c6612b9b9520af24514f1928cc655cda59450e18cb362362362"
  }
}
```

Use the exact SHA-256 constant defined in Section 4.2; the manifest must not contain a different value.

The `directory` property identifies the application root relative to the native-tools root.

If the existing manifest schema uses another naming convention, adapt the example to the actual schema.

### 4.7 Runtime Native Tool Resolver

Extend the existing native tool registry.

Add:

```ts
type NativeToolName =
  | ...
  | 'hqdfm';
```

Resolve HQDFM to:

```text
<resourcesPath>/native-tools/win32-x64/hqdfm/HQDFM-Lite.exe
```

The resolver must also expose the application directory:

```ts
interface NativeToolResolution {
  executablePath: string;
  workingDirectory: string;
  version?: string;
}
```

The exact interface should follow existing conventions.

If the existing manifest resolver assumes the executable is located directly under the native-tools root, extend it with a safe relative `directory` field.

Path resolution requirements:

- Resolve paths relative to the trusted native-tools root.
- Reject path traversal.
- Verify the executable exists.
- Verify the resolved application directory exists.
- Do not accept arbitrary executable paths from renderer input.
- Return a clear unavailable result when HQDFM is not installed.

Avoid introducing a separate registry if the current registry can be extended cleanly.

### 4.8 Electron Packaging

Reuse the existing `extraResources` configuration.

The existing Windows packaging pipeline already copies the native-tools staging directory into:

```text
resources/native-tools/
```

HQDFM should be included automatically through the existing staging tree.

Do not add a separate HQDFM-specific Electron Builder copy rule unless the existing packaging structure genuinely requires it.

Platform behavior:

| Target | Expected behavior |
|---|---|
| Windows x64 | HQDFM required and bundled |
| macOS | HQDFM skipped |
| Linux | HQDFM skipped |

A Windows release must fail during native-tool preparation if HQDFM cannot be downloaded, verified, extracted, or resolved.

A Windows installer must never be produced with a silently missing HQDFM component.

Non-Windows builds must retain their existing behavior and must not attempt to download HQDFM.

---

## 5. DFM Host Integration

### 5.1 Existing Host

Relevant files:

```text
apps/desktop/src/dfm-host.ts
apps/desktop/src/main.ts
```

The DFM host is managed by the Electron main process.

The native-tool registry in `desktop-host` runs in a different process context. Do not assume the Electron main process can directly access a Cordis service or runtime object owned by the DSH Host child process.

Use a validated native-tools manifest resolver accessible from the main process, or extract the shared manifest-resolution logic into an appropriate shared module.

Do not introduce a renderer-controlled executable path.

### 5.2 Executable Discovery

The DFM host must resolve HQDFM internally from the packaged native-tools manifest.

Expected resolution:

```text
process.resourcesPath/
  native-tools/
    win32-x64/
      manifest.json
      hqdfm/
        HQDFM-Lite.exe
```

Development mode may resolve from the prepared development native-tools directory using existing project conventions.

The host should fail clearly if:

- The manifest is missing.
- HQDFM is marked unavailable.
- The executable is missing.
- The application directory is missing.

### 5.3 Working Directory

Launch HQDFM with its application directory as the working directory.

This is important for Qt runtime and plugin discovery.

Do not change the verified POC launch arguments, environment variables, or embedding protocol merely to accommodate packaging.

### 5.4 Preserve Existing Process Lifecycle

Keep the current DFM host implementation and modify only the executable resolution inputs.

Preserve:

- Existing process creation and ownership.
- Existing HWND discovery.
- Existing native window attachment.
- Existing resize and visibility synchronization.
- Existing IPC behavior.
- Existing process reuse.
- Existing reload handling.
- Existing process exit and cleanup behavior.

Do not create a second independent HQDFM host.

### 5.5 Security and Process Handling

- Never accept executable paths from the renderer.
- Never use shell command concatenation for process launch.
- Pass arguments as an array.
- Keep token handling out of renderer-visible state.
- Do not log authentication tokens.
- Ensure shutdown terminates only the DFM process owned by the current host.
- Preserve existing process cleanup and recovery behavior.

---

## 6. Remove Manual HQDFM Configuration

HQDFM is now built into the Windows desktop distribution.

Remove the old executable-path configuration throughout the DSH application.

Relevant files:

```text
packages/dsh-engineering-workbench/src/Dfm.tsx

packages/dsh-hardware-ui/src/client/hqdfm-card.tsx
packages/dsh-hardware-ui/src/client/components.tsx

packages/dsh-engineering-workbench/src/client.tsx

packages/hardware-artifacts/src/index.ts
packages/hardware-artifacts/src/service.ts
```

The actual files may have changed since the initial repository inspection. Follow current ownership and dependency boundaries.

### 6.1 Remove the Settings Card

Remove:

```text
hqdfm-card.tsx
```

Remove its registration from:

```text
components.tsx
```

Do not replace it with another HQDFM configuration row.

### 6.2 Remove the Executable Setting

Remove `hqdfmExecutable` from:

- Configuration schemas.
- Configuration defaults.
- Runtime configuration interfaces.
- Client configuration lookup.
- DFM workbench props.
- IPC payloads.
- Related tests.
- Documentation and settings descriptions.

Search both repositories for:

```text
hqdfmExecutable
HQDFM executable
HQDFM path
hqdfm-card
```

Remove obsolete references rather than leaving dead compatibility configuration.

### 6.3 Keep Other Toolchains Unchanged

Do not add HQDFM to `ToolchainId`.

Do not change the existing configuration behavior of KiCad, SolidCraft, or other user-configurable toolchains.

HQDFM must be treated as an internal native component, not as another optional toolchain.

### 6.4 DFM Workbench

`Dfm.tsx` should continue using the existing DFM bridge and lifecycle.

It must no longer require an executable path.

The workbench should ask the desktop host to open DFM through the existing native integration.

The host resolves HQDFM from the packaged native-tools manifest.

On unsupported platforms, preserve the existing non-Windows behavior and present an appropriate unavailable state if DFM is not supported there.

---

# Part II — dsh-pcb-eda

## 7. Generalize DFM Input Preparation

### 7.1 Existing Behavior

The current DFM workflow uses:

```text
packages/dsh-engineering-workbench/src/Dfm.tsx
packages/hardware-artifacts/src/service.ts
```

The current `exportGerberDataset()` implementation is KiCad-oriented and uses `kicad-cli` to export Gerber and drill data.

The DFM workbench already has a dataset lifecycle:

1. Prepare a Gerber dataset.
2. Start or reuse HQDFM.
3. Load the dataset.
4. Refresh/reload the dataset when necessary.
5. Release old temporary data.

Preserve this lifecycle.

Do not rewrite the DFM view or duplicate its existing temporary-file handling.

### 7.2 Introduce an Exporter Abstraction

Generalize DFM input preparation behind a source-specific exporter abstraction.

Suggested interface:

```ts
export interface DfmExportRequest {
  source: DfmSource;
  inputPath: string;
  outputDirectory: string;
}

export interface DfmExportResult {
  gerberDirectory: string;
  drillFile?: string;
  coordinateFile?: string;
  bomFile?: string;
  boardThickness?: number;
  cleanup?: () => Promise<void>;
}

export interface DfmExporter {
  supports(request: DfmExportRequest): boolean;

  export(
    request: DfmExportRequest,
    signal?: AbortSignal,
  ): Promise<DfmExportResult>;
}
```

The final names and types should follow the existing `hardware-artifacts` conventions.

The abstraction must:

- Isolate EDA-specific input preparation.
- Return a consistent Gerber dataset.
- Preserve temporary-directory ownership.
- Support cancellation.
- Allow additional exporters without changing the HQDFM integration.

Do not introduce a new general-purpose PCB IR or duplicate an existing conversion layer.

### 7.3 KiCad Exporter

Keep the existing KiCad export implementation.

Move or adapt it behind the new abstraction without changing its actual export behavior.

Requirements:

- Continue using the current `kicad-cli` export path.
- Preserve existing Gerber and drill generation.
- Preserve current output naming and directory conventions.
- Preserve cleanup and error behavior.
- Do not regress existing KiCad DFM functionality.

### 7.4 AD and Allegro Exporters

AD and Allegro should reuse the existing HQ PCB Lite capabilities.

The current HQ PCB Lite integration already supports PCB preview and Gerber export for these formats.

Do not implement another AD or Allegro parser/exporter in `hardware-artifacts`.

Expected flow:

```text
AD / Allegro PCB
       |
       v
Existing HQ PCB Lite conversion/export capability
       |
       v
Gerber dataset
       |
       v
HQDFM
```

The adapter should call the existing export capability through its supported API or service boundary.

Do not:

- Duplicate AD/Allegro parsing.
- Reimplement their Gerber generation.
- Add a second PCB conversion engine.
- Make HQDFM depend directly on KiCad project files.
- Assume AD or Allegro has KiCad project naming conventions.

### 7.5 Existing Gerber Input

Allow an existing Gerber dataset to be passed directly to HQDFM where its input format is supported.

Do not regenerate an existing valid Gerber dataset unnecessarily.

The input adapter should distinguish between:

- A source PCB file requiring export.
- An already exported Gerber dataset.
- An unsupported or incomplete input.

Validate the required dataset files before starting HQDFM.

### 7.6 Unified DFM Dataset Lifecycle

Regardless of source format, the workbench should consume one consistent result:

```text
DfmExportResult
       |
       v
DFM dataset lifecycle
       |
       v
HQDFM GUI
```

The existing lifecycle must remain responsible for:

- Temporary dataset creation.
- Dataset handoff.
- Reloading.
- Releasing previous datasets.
- Error cleanup.

The source-specific adapter must not independently manage the HQDFM process.

---

## 8. DFM API and Source Routing

The existing route:

```text
/api/v1/hardware/dfm/export
```

is currently source-specific.

Generalize the request contract so that it can dispatch to the correct exporter.

Suggested request:

```ts
interface DfmExportApiRequest {
  source: 'kicad' | 'altium' | 'allegro' | 'gerber';
  inputPath: string;
}
```

The API should:

1. Validate the source and input path.
2. Resolve the appropriate exporter.
3. Export or reuse the Gerber dataset.
4. Return the existing dataset response shape where possible.
5. Preserve cleanup ownership and error handling.

Avoid introducing a new endpoint if the current endpoint can be extended without breaking existing consumers.

If an API contract change is necessary, update all internal callers together.

### 8.1 Backward Compatibility

Existing KiCad callers should continue to work.

Do not silently reinterpret existing request fields.

Keep existing response fields stable unless there is a clear reason to change them.

Update tests for both the old KiCad behavior and the new source dispatch.

---

# Part III — Hardware Engineering Agent

## 9. Add Agent DFM Capability

The agent should be able to perform DFM analysis without opening the embedded GUI.

Implement the capability within the existing `hardware-artifacts` plugin.

Do not create another plugin solely for HQDFM.

Relevant ownership:

```text
packages/hardware-artifacts/
```

The tool should reuse the same exporter abstraction as the DFM workbench.

### 9.1 Tool Registration

Add a tool with a clear name, for example:

```text
hardware_dfm_check
```

The tool should be available only when:

- Running in the Windows desktop environment.
- HQDFM is present and successfully resolved.
- The required source conversion/export capability is available.

Do not advertise this capability in environments where it cannot execute.

### 9.2 Environment Capability

Extend the existing hardware environment context so the agent knows whether DFM is available.

Suggested context:

```ts
interface HardwareEnvironment {
  dfm: {
    available: boolean;
    supportedFormats: Array<'kicad' | 'altium' | 'allegro' | 'gerber'>;
  };
}
```

Adapt this to the existing environment schema rather than adding a parallel environment model.

The agent must not assume that HQDFM is installed merely because the plugin is present.

### 9.3 Tool Input

Suggested input:

```ts
interface HardwareDfmCheckInput {
  source: 'kicad' | 'altium' | 'allegro' | 'gerber';

  inputPath: string;

  coordinatePath?: string;
  bomPath?: string;

  boardThickness?: number;

  generateReport?: boolean;
}
```

Use Zod schemas consistent with existing hardware-artifacts tools.

Validate:

- Source type.
- Input path.
- Optional file paths.
- Board thickness range and units.
- File existence and accessibility.
- Whether the requested source format is supported.

Do not allow arbitrary executable paths or command-line fragments.

### 9.4 Execution Flow

Expected flow:

```text
Agent request
    |
    v
Validate input and source
    |
    v
Resolve HQDFM native tool
    |
    v
Prepare source dataset
    |
    +--> KiCad exporter
    |
    +--> Existing HQ PCB Lite AD exporter
    |
    +--> Existing HQ PCB Lite Allegro exporter
    |
    +--> Existing Gerber dataset
    |
    v
Resolve Huaqiu authentication
    |
    v
Run HQDFM headless CLI
    |
    v
Collect structured report
    |
    v
Normalize DFM findings
    |
    v
Return result to agent
```

The agent must not launch the GUI embedding host.

### 9.5 Process Execution

Use Node's process execution APIs with argument arrays.

Requirements:

- No shell command concatenation.
- Set `windowsHide: true`.
- Use the HQDFM application directory as `cwd`.
- Pass `-a` and `-s` for headless analysis.
- Pass `-r` when report generation is requested.
- Pass `-p` with the prepared input path.
- Pass optional `-c`, `-b`, and `-t` only when supplied.
- Pass the Huaqiu token only through the supported HQDFM CLI interface.
- Do not expose the token to the model.
- Do not include the token in logs or returned errors.
- Support cancellation and timeout.
- Terminate the owned child process on cancellation.
- Clean up temporary datasets and report files according to ownership rules.

Do not use a global process-kill operation that could terminate unrelated HQDFM sessions.

### 9.6 Authentication

Use the existing Huaqiu authentication source.

Do not ask the agent to provide a Huaqiu token.

Do not store a duplicate token in hardware-artifacts configuration.

Do not write tokens into generated reports or logs.

If authentication is unavailable, return a structured authentication error and let the existing login flow handle user interaction where appropriate.

Non-Huaqiu model-provider credentials must not be treated as Huaqiu authentication.

---

## 10. Machine-Readable DFM Result Contract

This is the main remaining integration dependency for headless agent analysis.

The documented HQDFM CLI describes report generation but does not establish a stable machine-readable findings interface.

Before implementing a parser, verify the actual HQDFM `0.0.1` behavior.

Confirm:

1. Does `-r` generate a report file?
2. What is the report output directory?
3. What is the report format?
4. Can the report be generated at a caller-specified path?
5. Does the CLI expose JSON or another structured output format?
6. What do the exit codes mean?
7. Does `-s` reliably prevent UI creation?
8. Does the process wait until analysis and report generation are complete?

### 10.1 Normalized Result

Define an internal result contract independent of HQDFM's report format.

Suggested model:

```ts
export interface DfmAnalysisResult {
  status: 'completed' | 'failed' | 'cancelled';

  source: 'kicad' | 'altium' | 'allegro' | 'gerber';

  summary?: {
    errors: number;
    warnings: number;
    passed: number;
  };

  findings: DfmFinding[];

  reportPath?: string;

  outputOdbPath?: string;

  error?: {
    code: string;
    message: string;
  };
}

export interface DfmFinding {
  code?: string;
  severity: 'error' | 'warning' | 'info';

  title: string;
  description?: string;

  designator?: string;
  layer?: string;

  location?: {
    x?: number;
    y?: number;
    unit?: string;
  };

  recommendation?: string;
}
```

Adapt field names and severity categories to the actual report semantics.

Do not fabricate findings or infer pass/fail from incomplete output.

### 10.2 Report Parsing

Use a parser based on the verified report format.

If HQDFM supports JSON, prefer that.

If it produces XML or another structured format, implement a dedicated parser with fixture-based tests.

If the only available output is a human-readable PDF or HTML report, do not claim that a reliable structured findings interface exists. Either:

- Return a report artifact with a clearly limited summary; or
- Defer full agent findings until a supported structured output contract is available.

Do not parse undocumented console messages with fragile regular expressions.

### 10.3 Failure Semantics

Distinguish:

- HQDFM unavailable.
- Input export failure.
- Unsupported input.
- Authentication failure.
- Analysis timeout.
- User cancellation.
- HQDFM process failure.
- Report generation failure.
- Report parsing failure.

A nonzero exit code must not automatically be interpreted as a DFM design failure. It may indicate a runtime or execution error.

---

# Part IV — Cross-Cutting Requirements

## 11. Platform Behavior

| Capability | Windows x64 | macOS | Linux |
|---|---:|---:|---:|
| Bundle HQDFM | Yes | No | No |
| Resolve HQDFM native executable | Yes | No | No |
| Embedded HQDFM GUI | Yes | No | No |
| Headless HQDFM agent analysis | Yes | No | No |
| Existing non-HQDFM workbench behavior | Preserve | Preserve | Preserve |

Do not block or alter existing macOS/Linux DSH workflows.

The plugin must report unavailable DFM capability on unsupported platforms rather than attempting to launch a Windows executable.

## 12. Logging and Diagnostics

Log useful operational information:

- HQDFM version.
- Resolved application directory.
- Input source type.
- Exporter selected.
- Analysis duration.
- Report output path.
- Process exit status.

Never log:

- Huaqiu authentication tokens.
- Sensitive authentication headers.
- Full environment dumps.
- Unredacted command lines containing credentials.

Errors should identify the failing stage without leaking secrets.

## 13. Resource Ownership

Maintain clear ownership:

| Resource | Owner |
|---|---|
| HQDFM installation directory | Desktop native-tools package |
| HQDFM GUI process | Electron DFM host |
| Headless HQDFM process | Agent DFM execution |
| Temporary Gerber dataset | DFM export lifecycle |
| Temporary report | Calling DFM operation |
| Huaqiu authentication token | Existing authentication subsystem |

GUI and headless operations must not accidentally share mutable temporary directories.

Concurrent headless analyses should use independent working directories.

The GUI host must not terminate a headless process owned by an agent operation, and vice versa.

---

# Part V — Testing and Acceptance Criteria

## 14. deepseek-harness Tests

### 14.1 Native Tool Packaging

- [ ] HQDFM version, URL, and SHA-256 are pinned.
- [ ] Remote archive downloads successfully.
- [ ] Cached archive is reused only after SHA verification.
- [ ] Invalid cached archive is replaced.
- [ ] Local archive override works.
- [ ] Invalid local archive fails SHA verification.
- [ ] Extraction retains the complete Qt application directory.
- [ ] Main executable exists after extraction.
- [ ] Manifest contains the HQDFM entry.
- [ ] Resolver returns the correct executable path.
- [ ] Resolver returns the correct working directory.
- [ ] Path traversal in manifest values is rejected.
- [ ] Missing executable causes a clear failure.
- [ ] Windows packaging fails if HQDFM cannot be staged.
- [ ] macOS/Linux packaging skips HQDFM.

### 14.2 Desktop Packaging

- [ ] HQDFM is present in the installed Windows package.
- [ ] HQDFM files are outside `app.asar`.
- [ ] The installed executable path resolves correctly.
- [ ] Qt dependencies load from the packaged directory.
- [ ] No separate HQDFM installer is required.
- [ ] Existing native tools remain packaged correctly.

### 14.3 GUI Integration

Use the POC mini demo as the behavioral regression baseline.

- [ ] Installed DSH can launch HQDFM.
- [ ] Native HWND embedding works.
- [ ] HQDFM appears in the existing DFM workbench.
- [ ] Window resizing works.
- [ ] Visibility and activation work.
- [ ] Process reuse works.
- [ ] Reload behavior works.
- [ ] Closing DSH cleans up its owned HQDFM process.
- [ ] Missing HQDFM produces a useful error.
- [ ] Existing POC launch and communication behavior remains unchanged.

Do not accept a development-only test as sufficient. Verify the installed package.

## 15. dsh-pcb-eda Tests

### 15.1 Configuration Removal

- [ ] No `hqdfmExecutable` setting remains.
- [ ] No HQDFM executable settings card remains.
- [ ] No HQDFM path is required by DFM workbench props.
- [ ] HQDFM is not added to `ToolchainId`.
- [ ] KiCad and SolidCraft settings still work.
- [ ] No obsolete configuration references remain.

### 15.2 Exporter Tests

- [ ] Existing KiCad Gerber export still works.
- [ ] KiCad drill output is preserved.
- [ ] AD PCB export uses the existing HQ PCB Lite capability.
- [ ] Allegro PCB export uses the existing HQ PCB Lite capability.
- [ ] Existing Gerber datasets can be consumed directly.
- [ ] Invalid or incomplete Gerber datasets fail validation.
- [ ] Temporary files are cleaned up.
- [ ] Cancellation cleans up temporary files.
- [ ] Existing DFM dataset reload behavior remains unchanged.

### 15.3 Workbench Tests

- [ ] KiCad PCB can open in the DFM workbench.
- [ ] AD PCB preview can open in the DFM workbench.
- [ ] Allegro PCB preview can open in the DFM workbench.
- [ ] Source-specific exporters are selected correctly.
- [ ] HQDFM process lifecycle is unchanged.
- [ ] Dataset reload works after a new export.
- [ ] Previous temporary datasets are released.

## 16. Agent Tests

- [ ] Agent can discover DFM capability on Windows desktop.
- [ ] DFM capability is unavailable on unsupported platforms.
- [ ] Agent can analyze a KiCad PCB.
- [ ] Agent can analyze an AD PCB through existing conversion.
- [ ] Agent can analyze an Allegro PCB through existing conversion.
- [ ] Agent can analyze an existing Gerber dataset.
- [ ] Optional coordinate and BOM files are passed correctly.
- [ ] Board thickness is passed correctly.
- [ ] Headless execution does not open a GUI window.
- [ ] Authentication is obtained from the existing Huaqiu auth source.
- [ ] Token is never exposed to the model or logs.
- [ ] Cancellation terminates the owned process.
- [ ] Timeout is reported distinctly.
- [ ] Concurrent runs use independent temporary directories.
- [ ] Structured findings are parsed from verified report output.
- [ ] Report parsing failures are not silently treated as successful DFM analysis.
- [ ] GUI and agent process ownership do not interfere with each other.

---

# Part VI — Implementation Plan

## 17. Recommended Work Breakdown

### Phase 1 — Bundle HQDFM

Repository: `deepseek-harness`

1. Add pinned HQDFM release metadata.
2. Reuse native archive cache/download/SHA verification.
3. Add local archive override.
4. Extract the complete Qt application.
5. Add the HQDFM manifest entry.
6. Extend the native-tool resolver.
7. Include HQDFM through existing Windows `extraResources`.
8. Verify the installed package contains a launchable HQDFM distribution.

**Deliverable:** Windows DSH package contains HQDFM and resolves its executable without user configuration.

### Phase 2 — Replace Manual Executable Discovery

Repository: `deepseek-harness`

1. Add validated manifest resolution to the Electron main process.
2. Update `dfm-host.ts` to resolve HQDFM internally.
3. Set the correct application working directory.
4. Preserve the POC launch arguments and native embedding behavior.
5. Remove renderer-supplied executable paths.
6. Test the installed package against the POC baseline.

**Deliverable:** DFM workbench launches the bundled HQDFM with no executable setting.

### Phase 3 — Remove HQDFM Settings

Repository: `dsh-pcb-eda`

1. Remove `hqdfm-card.tsx`.
2. Remove its registration.
3. Remove `hqdfmExecutable` from schemas and configuration.
4. Remove client-side executable lookup.
5. Remove executable-path props and IPC fields.
6. Clean up tests and documentation.

**Deliverable:** HQDFM is no longer exposed as a configurable toolchain.

### Phase 4 — Generalize DFM Export

Repository: `dsh-pcb-eda`

1. Introduce the DFM exporter abstraction.
2. Move the existing KiCad export implementation behind it.
3. Add AD adapter using the existing HQ PCB Lite export capability.
4. Add Allegro adapter using the existing HQ PCB Lite export capability.
5. Add direct existing-Gerber input support.
6. Generalize the existing DFM export route.
7. Preserve the current dataset lifecycle.

**Deliverable:** The DFM workbench can consume KiCad, AD, Allegro, and existing Gerber datasets.

### Phase 5 — Agent DFM Capability

Repository: `dsh-pcb-eda`

1. Verify the HQDFM CLI report contract.
2. Define the normalized DFM result model.
3. Implement report parsing for the verified format.
4. Add `hardware_dfm_check`.
5. Reuse the common exporter abstraction.
6. Integrate the existing Huaqiu authentication source.
7. Add cancellation, timeout, cleanup, and error handling.
8. Extend hardware environment capability context.

**Deliverable:** The hardware engineering agent can run headless DFM analysis and return reliable findings.

---

# Part VII — Scope Boundaries

## 18. Explicitly In Scope

- Bundling HQDFM Lite `0.0.1` in Windows x64 DSH Desktop.
- Native-tools cache and SHA-verified release download.
- Complete Qt application packaging.
- Runtime native executable resolution.
- Existing DFM host integration using the verified POC.
- Removing manual HQDFM executable configuration.
- Reusing existing KiCad export behavior.
- Reusing existing HQ PCB Lite AD/Allegro export capabilities.
- Existing Gerber dataset input.
- Agent-facing headless DFM capability, subject to verified report output.

## 19. Explicitly Out of Scope

- Rewriting HQDFM or its Qt application.
- Replacing the verified native embedding protocol.
- Creating a new native window embedding system.
- Making HQDFM a configurable Toolchain entry.
- Bundling HQDFM on macOS or Linux.
- Implementing another AD/Allegro PCB parser.
- Creating a second Gerber generation pipeline.
- Introducing a new general-purpose PCB IR.
- Rewriting the DFM workbench.
- Replacing the existing Huaqiu authentication system.
- Parsing undocumented HQDFM console output.
- Changing unrelated KiCad, SolidCraft, or other native-tool packaging behavior.

---

## 20. Definition of Done

The implementation is complete when:

1. A clean Windows x64 DSH Desktop build downloads and verifies the pinned HQDFM release.
2. The complete Qt application is bundled outside `app.asar`.
3. An installed DSH application launches and embeds HQDFM using the already verified POC integration.
4. Users do not need to configure an HQDFM executable path.
5. Existing KiCad DFM behavior remains functional.
6. AD and Allegro DFM inputs reuse the existing HQ PCB Lite conversion/export capabilities.
7. Existing Gerber datasets can be analyzed directly.
8. The agent can execute headless DFM analysis and return findings based on a verified report contract.
9. Authentication tokens remain private.
10. Cancellation, cleanup, process ownership, and unsupported-platform behavior are tested.
11. Existing macOS/Linux behavior and unrelated native-tool workflows are not regressed.

**Implementation priority:** Complete Phases 1–4 independently of the headless report investigation. Phase 5 can proceed once the actual HQDFM CLI report contract is verified. This keeps the already proven GUI integration and Windows packaging work moving without making them dependent on the separate agent-output question.
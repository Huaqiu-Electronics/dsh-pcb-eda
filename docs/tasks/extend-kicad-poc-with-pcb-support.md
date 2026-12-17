# Code Spec: Extend KiCad Open POC with PCB Support and Release Distribution

Repository: https://github.com/Huaqiu-Electronics/kicad-open-poc

## 1. Objective

Extend the existing Windows C++17 POC to support one-click opening of both KiCad Schematic Editor and PCB Editor.

The POC must:

1. Open the corresponding `.kicad_pro` in KiCad Project Manager.
2. Identify and verify the correct Project Manager instance.
3. Invoke the requested editor through Project Manager's native menu command.
4. Wait until the requested editor window appears.
5. Keep Project Manager and the editor open.

After implementation and validation, produce a standalone Windows x64 release executable that can be uploaded to GitHub Releases.

This executable will subsequently be consumed by the DSH desktop release flow. Do not integrate it into DSH in this task.

## 2. Supported Operations

| Operation | Required project files | Project Manager action |
|---|---|---|
| Open schematic | `.kicad_pro` + `.kicad_sch` | Schematic Editor |
| Open PCB | `.kicad_pro` + `.kicad_pcb` | PCB Editor |

Both operations must share the same launch, project detection, process reuse, and diagnostic infrastructure.

## 3. Command-Line Interface

Introduce an explicit editor selection option:

```powershell
# Open Schematic Editor
kicad-open-poc.exe --editor schematic "C:\Projects\Test\Test.kicad_pro"

# Open PCB Editor
kicad-open-poc.exe --editor pcb "C:\Projects\Test\Test.kicad_pro"
```

For backward compatibility, invoking the executable without `--editor` must continue to open the Schematic Editor:

```powershell
kicad-open-poc.exe "C:\Projects\Test\Test.kicad_pro"
```

Retain existing options:

- `--kicad <path>`
- `--timeout-ms <ms>`
- `-h`, `--help`

Invalid editor values must produce an actionable usage error.

## 4. Project Resolution

Generalize the existing project resolver.

Input:

- Absolute or relative `.kicad_pro` path.
- Requested editor type.

Resolve and validate:

**Schematic operation**

- `.kicad_pro` exists.
- Same-stem root `.kicad_sch` exists.

**PCB operation**

- `.kicad_pro` exists.
- Same-stem `.kicad_pcb` exists.

Requirements:

- Preserve existing Unicode and space handling.
- Resolve canonical absolute paths.
- Do not modify or create project files.
- Do not require the other editor's design file to exist.

A missing requested design file must fail before launching KiCad.

## 5. Generalize Native Editor Invocation

The existing `editor_invoker.cpp` is schematic-specific.

Replace the schematic-specific implementation with a generic editor command resolver.

Suggested interface:

```cpp
enum class EditorType
{
    Schematic,
    Pcb
};

struct EditorCommand
{
    bool found = false;
    bool enabled = false;
    UINT commandId = 0;
    std::wstring label;
    std::wstring accelerator;
    std::wstring menuText;
    std::wstring error;
};

EditorCommand findEditorCommand(HWND projectManager, EditorType type);
```

### Command discovery

Discover the command dynamically from the Project Manager's native `HMENU`.

| Editor | Preferred accelerator | Label fallback |
|---|---|---|
| Schematic | Ctrl+E | Schematic Editor |
| PCB | Ctrl+P | PCB Editor |

Support the existing English and Simplified Chinese environment.

The menu command ID must always be discovered at runtime. Do not hard-code KiCad menu IDs.

Requirements:

1. Traverse the native menu.
2. Identify the requested editor action.
3. Prefer the matching accelerator.
4. Use localized menu labels as fallback.
5. Verify the command is enabled.
6. Invoke using `PostMessageW(WM_COMMAND, ...)`.

Do not use simulated keyboard input or foreground-window-dependent automation.

Keep the existing native Win32 implementation approach.

## 6. Generalize Editor Window Detection

The existing `findSchematicWindow()` must become a generic editor-window detector.

Suggested interface:

```cpp
EditorWindowMatch findEditorWindow(
    DWORD pid,
    HWND projectManager,
    const std::wstring& projectStem,
    const std::wstring& editorLabel);
```

The detector must identify the requested editor window using:

- Same KiCad process ID as Project Manager.
- Expected editor window class.
- Project filename stem.
- Editor-specific localized window title.

Do not accidentally accept another editor window belonging to the same project.

Reinvoking the same operation should raise the existing editor window rather than create duplicates.

Running PCB and schematic operations independently must remain supported.

## 7. Shared Launch Workflow

Keep the existing workflow:

```text
Resolve project
    |
    v
Find existing Project Manager for project
    |
    +---- Found: reuse
    |
    +---- Not found: launch kicad.exe
    |
    v
Verify Project Manager identity through status bar
    |
    v
Resolve requested native editor command
    |
    v
Post WM_COMMAND
    |
    v
Detect requested editor window
    |
    v
Exit successfully
```

Do not introduce separate PCB and schematic launch implementations.

Preserve:

- Multiple KiCad project support.
- Existing Project Manager reuse.
- Status-bar-based project identity verification.
- Process and window ownership checks.
- 100 ms event polling with configurable timeout.
- Existing diagnostic behavior.

No arbitrary fixed startup sleeps.

## 8. CLI Exit Codes

Preserve the existing exit-code contract:

| Exit code | Meaning |
|---|---|
| 0 | Requested editor is ready |
| 2 | Invalid command-line usage |
| 3 | Project or requested design file resolution failed |
| 4 | COM/UI Automation initialization or KiCad launch failed |
| 5 | Project Manager was not detected or a blocking dialog prevented opening |
| 6 | Requested editor command was not found, disabled, or invocation failed |
| 7 | Requested editor window was not detected |

Error messages must identify whether the requested operation was schematic or PCB.

Do not unnecessarily introduce a new exit-code scheme.

## 9. Testing

Run the existing schematic tests as regression tests and add equivalent PCB tests.

### Test A: Fresh startup

- Open a schematic project.
- Open a PCB project.
- Verify both Project Manager and requested editor remain open.

### Test B: Existing KiCad instances

- Start another KiCad project manually.
- Open a different schematic project through the POC.
- Open a different PCB project through the POC.
- Verify correct Project Manager identification.

### Test C: Existing project reuse

- Open the same project through the POC repeatedly.
- Verify the corresponding editor window is reused.
- Verify no duplicate editor windows appear.

### Test D: Cross-editor operation

For a project containing both design files:

1. Run schematic operation.
2. Run PCB operation.
3. Verify both editors can remain open simultaneously.
4. Verify they belong to the same project context.

### Test E: Path compatibility

Retain the existing fixtures and test both editor operations with:

- Paths containing spaces.
- Chinese project paths.

### Test F: Negative cases

- Missing `.kicad_pro`.
- Missing `.kicad_sch` for schematic operation.
- Missing `.kicad_pcb` for PCB operation.
- Invalid editor argument.
- KiCad startup timeout.
- Editor command unavailable or disabled.

Do not report success when the requested editor has not appeared.

## 10. Release Executable

The POC must produce a standalone Windows x64 executable suitable for consumption by another application.

### Build requirements

- Release configuration.
- Windows x64.
- C++17.
- No Qt, Electron, Node.js or additional runtime service.
- No dependency on a developer's build directory.
- Prefer static MSVC runtime linkage (`/MT`) so the executable does not require a separately installed MSVC runtime.
- Verify that all remaining dependencies are Windows system libraries.

The resulting executable must work on a clean Windows machine with a supported KiCad installation.

### Release artifact

Suggested filename:

```text
kicad-open-poc-0.2.0-windows-x64.exe
```

Also produce:

```text
kicad-open-poc-0.2.0-windows-x64.exe.sha256
```

The SHA-256 file must contain the checksum of the exact release executable.

Do not package KiCad itself.

### Release validation

Before declaring the executable ready:

1. Build from a clean Release configuration.
2. Verify the executable's architecture.
3. Verify both `--editor schematic` and `--editor pcb`.
4. Verify the backward-compatible default operation.
5. Verify the executable runs outside the build directory.
6. Verify the executable does not require developer-only DLLs or runtime installations.
7. Calculate and verify its SHA-256.
8. Record the tested KiCad version and Windows version.

## 11. GitHub Release Preparation

Prepare the release assets for manual upload to:

https://github.com/Huaqiu-Electronics/kicad-open-poc/releases

Suggested initial dual-editor release version: `v0.2.0`.

Release assets:

- `kicad-open-poc-0.2.0-windows-x64.exe`
- `kicad-open-poc-0.2.0-windows-x64.exe.sha256`

The GitHub source archive and release notes should make the supported CLI contract clear.

Document:

- Supported Windows architecture.
- Tested KiCad versions.
- Supported editor operations.
- Command-line usage.
- Exit-code contract.
- Known limitations.

The executable and checksum must be generated from the same tested source revision.

Do not introduce automatic DSH downloads or a DSH-specific dependency in this repository.

## 12. Acceptance Criteria

| ID | Acceptance criterion |
|---|---|
| AC-01 | Existing schematic operation continues working. |
| AC-02 | PCB operation opens the correct project PCB in PCB Editor. |
| AC-03 | Both operations open the project through Project Manager first. |
| AC-04 | Both operations use native Project Manager commands. |
| AC-05 | Both editors share the same launch and detection infrastructure. |
| AC-06 | Existing KiCad process and Project Manager reuse continues working. |
| AC-07 | Both editors can be open simultaneously for the same project. |
| AC-08 | Unicode and space-containing paths work. |
| AC-09 | Existing CLI invocations remain backward compatible. |
| AC-10 | Invalid inputs and timeouts report meaningful failures. |
| AC-11 | Release executable works outside the development environment. |
| AC-12 | Release executable supports both editor operations. |
| AC-13 | SHA-256 checksum is generated and verified. |
| AC-14 | Release assets and documentation are ready for GitHub upload. |

## 13. Out of Scope

- DSH workbench integration.
- DSH release pipeline changes.
- Automatic download/update of the executable.
- Automatic GitHub Release publishing.
- KiCad installation or version management.
- macOS/Linux support.
- A resident background service.
- Generic automation framework development.

## 14. Completion Deliverables

1. Updated C++ source code.
2. Updated README with both operations.
3. Updated test fixtures and test results.
4. Release-mode Windows x64 executable.
5. SHA-256 checksum.
6. Release notes.
7. Updated POC report with schematic and PCB experiment results.

The task is complete when both operations pass the acceptance criteria and the release executable is ready for manual upload to GitHub Releases.

Keep the implementation narrow. Generalize the existing working implementation instead of introducing unnecessary abstractions or duplicating the launch logic.
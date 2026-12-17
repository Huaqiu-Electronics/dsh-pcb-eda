# POC: One-Click KiCad Project and Schematic Launch on Windows

## 1. Objective

Build a minimal, self-contained Windows POC to validate a one-click workflow that:

1. Opens a KiCad project (`.kicad_pro`) in KiCad Project Manager.
2. Automatically launches the corresponding root schematic (`.kicad_sch`) in Schematic Editor.
3. Keeps Project Manager open.
4. Ensures Schematic Editor operates in the correct project context.

This POC is intended to validate the feasibility and reliability of the launch mechanism before integrating it into the DSH fork.

## 2. Scope

### In scope

- Windows 10/11.
- KiCad 10.0 (C:\Users\yihuo\AppData\Local\Programs\KiCad\10.0\bin) as the primary test target.
- Existing KiCad installation.
- Existing KiCad project containing:
  - `.kicad_pro`
  - `.kicad_sch`
- Project paths containing spaces and Chinese characters.
- Both fresh KiCad startup and an already-running KiCad instance.
- Automatic transition from Project Manager to Schematic Editor.

### Out of scope

- DSH workbench integration.
- KiCad installation discovery and installation management.
- Cross-platform support.
- PCB Editor launching.
- Project creation or modification.
- Persistent background processes or Windows services.
- Production-grade packaging.

## 3. Expected User Experience

The POC should expose one command or executable invocation:

```powershell
kicad-open-poc.exe "C:\Projects\Test\Test.kicad_pro"
```

Expected behavior:

```text
User
 |
 | Execute once
 v
POC Launcher
 |
 | Launch/open project
 v
KiCad Project Manager
 |
 | Detect correct project window
 | Invoke native Schematic Editor action
 v
KiCad Schematic Editor
 |
 v
Correct root schematic opened
```

Both KiCad windows should remain available.

## 4. Implementation Requirements

### 4.1 Project Resolution

Given a `.kicad_pro` path:

- Resolve its absolute path.
- Verify the project file exists.
- Resolve the corresponding root `.kicad_sch` using the same filename stem.
- Verify the schematic exists.
- Preserve Unicode paths and spaces.
- Do not modify project files.

Reject invalid inputs with a useful error message.

### 4.2 KiCad Launch

Launch KiCad Project Manager using the project file:

```powershell
kicad.exe "C:\Projects\Test\Test.kicad_pro"
```

Use process creation APIs with properly separated executable and arguments. Do not construct a shell command string.

If KiCad is already running, investigate how the existing Project Manager handles opening another project.

Do not assume that launching another `kicad.exe` process necessarily creates another Project Manager window or that the process exits when the request is forwarded to an existing instance.

### 4.3 Project Manager Detection

Identify the Project Manager window corresponding to the requested project.

Requirements:

- Do not use whichever window happens to have foreground focus.
- Do not assume the first window belonging to `kicad.exe` is the correct one.
- Account for the possibility of multiple open KiCad projects.
- Verify the project identity before invoking the editor action.

Investigate available Windows mechanisms:

- Win32 window enumeration.
- Window process ownership.
- Window title and project identity.
- Windows UI Automation.

Prefer the simplest reliable mechanism.

### 4.4 Schematic Editor Invocation

Once the correct Project Manager window is identified:

- Invoke its native Schematic Editor command.
- Prefer Windows UI Automation if the relevant menu item or command is exposed.
- Alternatively, investigate sending the native keyboard shortcut (`Ctrl+E`) to the verified Project Manager window.

Do not blindly send keyboard input to the foreground window.

The operation must not independently launch `eeschema.exe` as a substitute for the Project Manager action.

### 4.5 Completion Detection

Verify that the Schematic Editor actually opens.

The POC should distinguish:

- Project Manager opened successfully.
- Correct project identified.
- Schematic Editor launched.
- Schematic Editor window appeared.

A timeout should produce a diagnostic error rather than silently reporting success.

## 5. Technical Approach

Keep the implementation deliberately small.

Preferred implementation:

- C++17 or later.
- Native Win32 APIs.
- Windows UI Automation only where needed.
- No Electron.
- No Qt.
- No Node.js.
- No external service.
- No third-party automation framework unless the native APIs prove insufficient.

Suggested components:

```text
kicad-open-poc/
├── CMakeLists.txt
├── README.md
├── src/
│   ├── main.cpp
│   ├── project_resolver.h
│   ├── project_resolver.cpp
│   ├── kicad_launcher.h
│   ├── kicad_launcher.cpp
│   ├── window_detector.h
│   ├── window_detector.cpp
│   ├── editor_invoker.h
│   └── editor_invoker.cpp
└── test-data/
    └── README.md
```

This is a suggested separation, not a requirement to introduce abstractions that do not add value.

## 6. Experiment Strategy

Implement and validate in the following order.

### Experiment A: Project Manager launch

- Open a project through `kicad.exe`.
- Verify that Project Manager displays the correct project.
- Verify that the project remains open.

### Experiment B: Native editor invocation

- Manually inspect how the Project Manager exposes its Schematic Editor action.
- Determine whether UI Automation can identify and invoke the action.
- If not, investigate the native keyboard shortcut.
- Confirm that the editor opens in the correct project context.

### Experiment C: Existing KiCad instance

- Start KiCad manually.
- Open a different project.
- Run the POC against the target project.
- Verify that the POC identifies the correct Project Manager window.
- Verify that the correct schematic opens.

### Experiment D: Path compatibility

Test:

```text
C:\Projects\Test\Test.kicad_pro

C:\Projects\My Design\My Design.kicad_pro

C:\Projects\中文项目\测试板\测试板.kicad_pro
```

### Experiment E: Repeatability

- Run the POC repeatedly against the same project.
- Verify that duplicate schematic windows are not unintentionally created.
- Verify that existing KiCad windows remain usable.
- Check behavior when the project is already open.

## 7. Acceptance Criteria

| ID | Acceptance criterion |
|---|---|
| AC-01 | One invocation opens the requested KiCad project. |
| AC-02 | Project Manager remains open. |
| AC-03 | Schematic Editor opens automatically. |
| AC-04 | The correct root schematic is opened. |
| AC-05 | Schematic Editor uses the correct project context. |
| AC-06 | Works when KiCad is not running. |
| AC-07 | Works when another KiCad project is already open. |
| AC-08 | Handles paths containing spaces and Chinese characters. |
| AC-09 | Does not rely on arbitrary fixed startup delays. |
| AC-10 | Does not independently launch Eeschema as a replacement for the native Project Manager workflow. |
| AC-11 | Reports failures with actionable diagnostics. |

## 8. Deliverables

1. Standalone Windows POC source code.
2. CMake build configuration.
3. README with build and execution instructions.
4. Test results covering fresh startup and existing-instance scenarios.
5. Short technical conclusion explaining:
   - Whether the approach works.
   - Which Windows integration mechanism was used.
   - Any remaining reliability limitations.
   - Whether the approach is suitable for integration into DSH.

## 9. Completion Rule

Do not integrate this POC into DSH.

The task is complete when the one-click workflow is demonstrated reliably on KiCad 10.0.7 and the implementation approach is understood.

If Windows UI Automation cannot reliably invoke the native Project Manager action, document the limitation and investigate alternatives before adding complexity.

Keep the POC minimal. The objective is to validate the behavior, not to build a reusable Windows automation framework.
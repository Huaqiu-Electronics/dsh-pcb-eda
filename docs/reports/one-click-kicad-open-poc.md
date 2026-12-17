# POC Report: One-Click KiCad Project and Schematic Launch on Windows

Date: 2026-12-17
Task: `docs/tasks/one-click-kicad-project-and-schematic-launch-on-windows.md`

## Verdict

The one-click workflow is feasible on KiCad 10.0.7 and was demonstrated end to end with a
minimal C++17/Win32 executable (`poc/kicad-open-poc/build/kicad-open-poc.exe`). A single
invocation opens the requested project in KiCad Project Manager, verifies the project by
reading the Project Manager status bar, invokes the native Schematic Editor command through
the window's `HMENU` / `WM_COMMAND`, and waits for the Schematic Editor window in the same
KiCad process. Both windows remain open. The POC never launches `eeschema.exe` and is not
integrated into DSH.

## Environment

- OS: Microsoft Windows NT 10.0.26300.0 (Windows 11 x64)
- KiCad: 10.0.7 (`FileVersion 10.0.7.52205`, `C:\Users\yihuo\AppData\Local\Programs\KiCad\10.0\bin\kicad.exe`)
- KiCad UI language: Simplified Chinese
- Compiler: MSVC cl 19.51.36252.0, C++17 (`/W4 /utf-8 /permissive-`)
- CMake 3.31.5, Ninja
- Test fixtures: `poc/kicad-open-poc/test-data/{Test,My Design,中文项目/测试板}`

## Implementation summary

Files added under `poc/kicad-open-poc/`:

- `CMakeLists.txt` — standalone C++17 executable, links `user32`, `ole32`, `oleaut32`, `uuid`.
- `src/main.cpp` — argument parsing, staged workflow, 100 ms polling with configurable timeout, diagnostics, exit codes.
- `src/project_resolver.{h,cpp}` — canonical absolute path, `.kicad_pro` validation, same-stem `.kicad_sch` validation, Unicode/space preservation.
- `src/kicad_launcher.{h,cpp}` — default KiCad path resolution, `CreateProcessW` with quoted arguments, restricted handle inheritance (`PROC_THREAD_ATTRIBUTE_HANDLE_LIST`) and stdio redirected to `NUL`.
- `src/window_detector.{h,cpp}` — visible top-level window enumeration, `kicad.exe` image-name filtering, Project Manager detection via standard status bar text read across processes, Schematic Editor window matching by PID/title, UIA dialog-text diagnostics.
- `src/editor_invoker.{h,cpp}` — native `HMENU` traversal, dynamic command discovery by `Ctrl+E` accelerator or `Schematic Editor` / `原理图编辑器` label, enabled-state check, `PostMessageW(WM_COMMAND, ...)`.
- `src/console.{h,cpp}` — UTF-8 console output and Win32 error formatting.
- `README.md`, `test-data/README.md`, `.gitignore`.
- Fixtures: `test-data/Test/*`, `test-data/My Design/*`, `test-data/中文项目/测试板/*`.

Key mechanism findings during implementation:

- KiCad 10 allows multiple `kicad.exe` processes (one Project Manager per project); launching a different project creates a new process instead of forwarding to an existing one. Launching `kicad.exe` for a project already open in another process triggers a `#32770` "文件打开警告" dialog, so the POC first searches existing Project Managers by project path and reuses them.
- A live Project Manager's UI Automation tree contained 36 descendants, all `ControlType.Pane`, with zero `InvokePattern`-capable elements and no `MenuBar`, `MenuItem`, or `Button`; UIA cannot invoke the editor command. UIA is used only to read dialog text for diagnostics.
- The wxWidgets status bar is a standard `msctls_statusbar32` child window. Native `IUIAutomation` in the C++ client returned an empty `CurrentName` for it, while a .NET UIA client returns the path. The POC reads status bar text directly with `SB_GETTEXTLENGTHW` / `SB_GETTEXTW` using a remote buffer allocated in the KiCad process (`VirtualAllocEx` + `ReadProcessMemory`), which reliably yields `工程: <canonical .kicad_pro path>`.
- The Project Manager native menu contains `原理图编辑器\tCtrl+E` (observed ID 20010, discovered dynamically, not hard-coded). Posting `WM_COMMAND` with this ID opens Schematic Editor in the same `kicad.exe` PID without launching `eeschema.exe`. Repeated invocation raises the existing Schematic window instead of creating a duplicate.

## Experiment results

All runs used `kicad-open-poc.exe` built from this tree. Test processes were terminated and
generated lock/cache files and `C:\Projects` fixtures were removed after the runs.

### Experiment A — Project Manager launch (fresh KiCad)

Command: `kicad-open-poc.exe --timeout-ms 20000 "...\test-data\Test\Test.kicad_pro"`

- Exit code 0.
- Launched `kicad.exe` pid 16492; Project Manager opened: hwnd `0x130C7C`, title `Test — KiCad 10.0`.
- Status bar: `工程: C:\code\dsh-pcb-eda\poc\kicad-open-poc\test-data\Test\Test.kicad_pro`.
- Native menu command found dynamically (id 20010, `原理图编辑器	Ctrl+E`) and invoked via `WM_COMMAND`.
- Schematic Editor appeared: hwnd `0x110C60`, title `Test — 原理图编辑器`, same pid 16492.
- After the POC exited, pid 16492 remained alive with both visible windows and was responding.

Result: **PASS**.

### Experiment B — Native editor invocation / UIA inspection

- UI Automation inspection of the live Project Manager: 36 descendants, all `ControlType.Pane`, `invokeCapable=0`.
- Native menu traversal found `原理图编辑器	Ctrl+E`; command ID was read from the menu, not hard-coded.
- `WM_COMMAND` opened the Schematic Editor in the same process; its title was `My Design — 原理图编辑器` / `Test — 原理图编辑器` in tests.
- Posting the command again kept one Schematic window per process.

Result: **PASS** (UIA cannot invoke; native `HMENU` + `WM_COMMAND` works).

### Experiment C — Existing KiCad instance

1. Started KiCad manually with `My Design` (pid 36584, PM title `My Design — KiCad 10.0`).
2. Ran POC against `Test` while `My Design` was open:
   - POC launched a new `kicad.exe` pid 45492 for `Test` (KiCad 10 multi-instance behavior).
   - Verified `Test` PM by status bar path; opened `Test — 原理图编辑器` (hwnd `0x80CF4`) in pid 45492.
   - `My Design` PM (pid 36584, hwnd `0xA0CB4`) was untouched.
3. Ran POC against `My Design`:
   - Reused existing Project Manager: hwnd `0xA0CB4`, pid 36584, title `My Design — KiCad 10.0`.
   - Opened `My Design — 原理图编辑器` (hwnd `0xC04D4`) in pid 36584.
   - `Test` PM and Schematic remained open.

Result: **PASS**. The POC distinguished two Project Managers by project path, not foreground or first-window order.

### Experiment D — Path compatibility

Fixtures copied to `C:\Projects\Test`, `C:\Projects\My Design`, `C:\Projects\中文项目\测试板`.
Run sequentially, leaving earlier projects open:

| Invocation | PID | Project Manager title | Schematic Editor title | Exit |
|---|---|---|---|---|
| `C:\Projects\Test\Test.kicad_pro` | 14120 | `Test — KiCad 10.0` | `Test — 原理图编辑器` | 0 |
| `C:\Projects\My Design\My Design.kicad_pro` | 4548 | `My Design — KiCad 10.0` | `My Design — 原理图编辑器` | 0 |
| `C:\Projects\中文项目\测试板\测试板.kicad_pro` | 11548 | `测试板 — KiCad 10.0` | `测试板 — 原理图编辑器` | 0 |

All three processes remained alive with both windows each; status bar paths matched the
Unicode/space paths exactly.

Result: **PASS**.

### Experiment E — Repeatability

Ran POC three more times against `C:\Projects\Test\Test.kicad_pro` while all three Experiment D
projects were open:

- Each run exited 0.
- Each run reused hwnd `0x60D3E`, pid 14120 (`reusing existing Project Manager`).
- Each run detected the existing Schematic Editor hwnd `0x220B22` (`already present`) and posted the command to raise it.
- Window count and process PID set (`4548,11548,14120`) were unchanged after all runs; no duplicate Schematic window appeared; all processes reported `Responding=True`.

Result: **PASS**.

### Negative and timeout diagnostics

| Case | Observed result |
|---|---|
| No arguments | Exit 2, usage plus `[error] missing project path` |
| Unknown option `--bogus` | Exit 2, `[error] unknown option: --bogus` |
| Missing `.kicad_pro` | Exit 3, `project file does not exist: ...` |
| Wrong extension (`.txt`) | Exit 3, `expected a .kicad_pro project file, got ...` |
| Same-stem `.kicad_sch` missing | Exit 3, `root schematic does not exist (expected same-stem file): ...` |
| `--timeout-ms 150` on a fresh project | Exit 5, `timed out after 150 ms waiting for a Project Manager whose status bar shows '...'. Visible windows of pid ...: <no visible top-level windows>` |

Result: **PASS** (actionable diagnostics; no false success).

### Acceptance criteria mapping

| ID | Result | Evidence |
|---|---|---|
| AC-01 | Pass | Experiment A/D |
| AC-02 | Pass | Experiment A/C/D/E: Project Manager windows remained after POC exit |
| AC-03 | Pass | Experiments A/C/D/E: Schematic Editor window appeared automatically |
| AC-04 | Pass | Root schematic resolved by same stem; window titled `<stem> — 原理图编辑器` after native PM command |
| AC-05 | Pass | Schematic Editor shared the exact `kicad.exe` PID and PM identity was verified by canonical path |
| AC-06 | Pass | Experiment A |
| AC-07 | Pass | Experiment C (manual `My Design` + POC `Test`), Experiment D (three concurrent projects) |
| AC-08 | Pass | Experiment D (`My Design`, `中文项目\测试板`) |
| AC-09 | Pass | Event polling every 100 ms with deadline; no fixed startup sleep |
| AC-10 | Pass | Only `kicad.exe` is launched and PM's native editor command is used |
| AC-11 | Pass | Negative/timeout tests above; dialog text and visible-window diagnostics |

## Technical conclusion

- **Does the approach work?** Yes, reliably for the tested KiCad 10.0.7 scenarios: fresh
  launch, another project already open, same project already open, paths with spaces and
  Chinese characters, and repeated runs.
- **Windows integration mechanism used:** Win32 window enumeration + process image-name
  filtering (`kicad.exe`) + cross-process status bar text via standard `msctls_statusbar32`
  messages (`SB_GETTEXTLENGTHW` / `SB_GETTEXTW` with remote buffer) for project identity;
  native `HMENU` traversal + `PostMessageW(WM_COMMAND)` for the Schematic Editor command;
  title/PID matching for completion; UI Automation only for reading dialog text in
  diagnostics. No foreground-focus dependency, no keyboard simulation, no `eeschema.exe`
  launch.
- **Remaining reliability limitations:** identity depends on KiCad's status bar continuing to
  show the project file path; command discovery depends on `Ctrl+E` or English/Chinese menu
  labels; Schematic title matching depends on the ` — ` title format and localized editor
  label; only KiCad 10.0.7 with Simplified Chinese UI was tested; a pre-existing file lock
  owned by another user/machine produces KiCad's "file opening warning" dialog, which the POC
  reports (exit 5) rather than auto-confirming; older single-instance KiCad forwarding behavior
  is untested.
- **Suitable for integration into DSH?** Yes as a narrow Windows-only helper executable
  invoked by DSH on demand; the approach is minimal and does not require a persistent
  background service. Before product integration, add coverage for other KiCad 10.x patch
  versions and UI locales, decide whether to support the file-opening-warning flow, and keep
  timeout/exit diagnostics as a stable contract. No DSH integration was performed here, per
  task scope.

## Changed files

- Added `poc/kicad-open-poc/CMakeLists.txt`
- Added `poc/kicad-open-poc/README.md`
- Added `poc/kicad-open-poc/.gitignore`
- Added `poc/kicad-open-poc/src/` (10 source/header files listed above)
- Added `poc/kicad-open-poc/test-data/README.md` and three minimal project fixtures
- Added `docs/reports/one-click-kicad-open-poc.md`

## Checks actually run

- CMake/Ninja Release build with MSVC (clean compile, no warnings after final fix).
- Experiments A, B, C, D, E against KiCad 10.0.7 (outputs and window/process state verified).
- Negative tests for argument/project/schematic errors and a forced timeout.
- Verified no `kicad.exe` processes remained and removed generated `~*.lck` / `.hq` files and
  temporary `C:\Projects` fixtures before final status check.
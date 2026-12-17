# POC Report: One-Click KiCad Schematic and PCB Launch on Windows

Date: 2026-12-17
Task: `docs/tasks/extend-kicad-poc-with-pcb-support.md`
Standalone repository: `C:\code\kicad-open-poc` (source revision `beef77b93233efd93b1cc292ca445171ff3ffce1`)

## Verdict

The dual-editor workflow is demonstrated on KiCad 10.0.7. A single command opens the
requested project in KiCad Project Manager, verifies the Project Manager by reading its
status bar, discovers the native Schematic or PCB editor menu command at runtime, posts
`WM_COMMAND`, and waits for the requested editor window in the same `kicad.exe` process.
Project Manager and the requested editor remain open. Schematic Editor and PCB Editor can
remain open simultaneously for the same project.

The standalone release executable and checksum were generated from the committed source
revision after a clean Release build and validated outside the build directory.

## Environment

- OS: Windows 11 x64 (`Microsoft Windows NT 10.0.26300.0`)
- KiCad: 10.0.7 (`FileVersion 10.0.7.52205`, `C:\Users\yihuo\AppData\Local\Programs\KiCad\10.0\bin\kicad.exe`)
- KiCad UI language: Simplified Chinese
- Compiler: MSVC 19.51.36252.0, C++17 (`/W4 /utf-8 /permissive-`)
- CMake 3.31.5, Ninja, Release configuration
- Test fixtures: `C:\code\kicad-open-poc\test-data`

## Implementation summary

All changes are in the standalone `kicad-open-poc` repository:

- `src/editor.h` — shared `EditorType` (`Schematic`, `Pcb`), CLI/display names, design-file extension, preferred accelerator (`Ctrl+E` / `Ctrl+P`).
- `src/project_resolver.{h,cpp}` — resolves canonical `.kicad_pro` plus requested same-stem design file only; does not require the other editor's file; rejects missing files before launch.
- `src/editor_invoker.{h,cpp}` — generic `findEditorCommand(HWND, EditorType)` traverses native `HMENU`, prefers the editor's accelerator, falls back to English/Simplified Chinese localized labels, checks enabled state, and posts `WM_COMMAND`. Menu IDs are discovered at runtime (observed schematic 20010, PCB 20012 on this build; never hard-coded).
- `src/window_detector.{h,cpp}` — generic `findEditorWindow(pid, projectManager, projectStem, editorLabel)` matches same PID, class `wxWindowNR`, and `<stem> — <localized editor label>` title suffix so another editor window of the same project is not accepted. Existing Project Manager status-bar identity detection and reuse are preserved.
- `src/main.cpp` — adds `--editor schematic|pcb` (default `schematic` for backward compatibility), shared workflow for both editors, operation-specific log/error prefixes, existing polling and timeout diagnostics, existing exit-code contract.
- `CMakeLists.txt` — project version 0.2.0, MSVC static runtime (`MultiThreaded` / `/MT`).
- `README.md`, `RELEASE_NOTES.md`, `test-data/README.md` — dual-editor CLI, exit codes, release contract, limitations, fixtures.
- Fixtures — added `.kicad_pcb` to `Test`, `My Design`, `中文项目/测试板`; added `PCB Only` (no `.kicad_sch`) and `Schematic Only` (no `.kicad_pcb`).

No DSH integration or DSH-specific dependency was introduced.

## Test results

### Test A — Fresh startup (schematic and PCB)

- Schematic (default CLI, no `--editor`), `Test.kicad_pro`:
  - Exit 0; launched pid 19052.
  - Project Manager hwnd `0x80FC8`, title `Test — KiCad 10.0`.
  - Command: native HMENU id 20010 (`原理图编辑器	Ctrl+E`) via `WM_COMMAND`.
  - Schematic Editor hwnd `0xB0EE8`, title `Test — 原理图编辑器`, same pid.
  - Both windows remained after launcher exit.
- PCB (`--editor pcb`), `Test.kicad_pro`:
  - Exit 0; launched pid 36968.
  - Project Manager hwnd `0xF0BD6`, title `Test — KiCad 10.0`.
  - Command: native HMENU id 20012 (`PCB 编辑器	Ctrl+P`) via `WM_COMMAND`.
  - PCB Editor hwnd `0x60DF4`, title `Test — PCB 编辑器`, same pid.
  - Both windows remained after launcher exit.

Result: **PASS**.

### Test B — Existing KiCad instances

- Manually started `Schematic Only` project: pid 4808, PM hwnd `0x60E56`, title `Schematic Only — KiCad 10.0`.
- POC schematic on different `Test` project: launched new pid 17232, identified `Test` PM hwnd `0xD0C62` by status-bar path, opened `Test — 原理图编辑器` (hwnd `0x100EA8`); manual PM untouched.
- POC PCB on different `中文项目\测试板` project: launched new pid 27464, identified `测试板` PM hwnd `0x2C0BBA`, opened `测试板 — PCB 编辑器` (hwnd `0xA0FDC`).
- All three Project Manager windows remained open in separate `kicad.exe` processes (4808, 17232, 27464), confirming selection by project path rather than foreground/first window.

Result: **PASS**.

### Test C — Existing project reuse / repeatability

While all three projects above were open:

- Ran schematic operation twice against `Test`: both exits 0, reused PM hwnd `0xD0C62` pid 17232 and existing schematic hwnd `0x100EA8` (`already present`).
- Ran PCB operation twice against `中文项目\测试板`: both exits 0, reused PM hwnd `0x2C0BBA` pid 27464 and existing PCB hwnd `0xA0FDC` (`already present`).
- PID set remained `4808,17232,27464`; window list unchanged; no duplicate editor windows appeared; all processes responded.

Result: **PASS**.

### Test D — Cross-editor operation

On `My Design` project containing both design files (space in path):

1. Ran `--editor schematic`: exit 0, pid 10784, PM `My Design — KiCad 10.0` hwnd `0xF0C30`, Schematic `My Design — 原理图编辑器` hwnd `0x100D36`.
2. Ran `--editor pcb`: exit 0, reused same PM/pid, opened PCB `My Design — PCB 编辑器` hwnd `0x60F58`.
3. All three windows (PM, Schematic, PCB) remained open in pid 10784; both editors shared project stem/title and same `kicad.exe` process context.

Also verified on `Test` (PCB first, then schematic) and `中文项目\测试板` (PCB then schematic): both editors coexisted in the same PID without either operation mistaking the other editor's window for its target.

Result: **PASS**.

### Test E — Path compatibility

- Space-containing path (`My Design`, both editors): verified in Test D.
- Chinese path (`中文项目\测试板`):
  - PCB operation exit 0, title `测试板 — PCB 编辑器` (hwnd `0xA0FDC`, pid 27464).
  - Schematic operation exit 0, reused pid 27464, title `测试板 — 原理图编辑器` (hwnd `0x120FF0`).
  - Status-bar identity text matched `...\中文项目\测试板\测试板.kicad_pro`.

Result: **PASS**.

### Test F — Negative cases

| Case | Observed result |
|---|---|
| Missing `.kicad_pro` | Exit 3; `[error] schematic project resolution: project file does not exist: ...` |
| Missing `.kicad_sch` for schematic op (`PCB Only`) | Exit 3; `[error] schematic project resolution: root schematic does not exist (expected same-stem .kicad_sch): ...`; no new KiCad process launched |
| Missing `.kicad_pcb` for PCB op (`Schematic Only`) | Exit 3; `[error] pcb project resolution: PCB file does not exist (expected same-stem .kicad_pcb): ...`; no new KiCad process launched |
| Invalid `--editor foo` | Exit 2; `invalid editor value 'foo'; expected 'schematic' or 'pcb'` plus usage |
| Missing `--editor` value | Exit 2; `--editor requires a value (schematic or pcb)` |
| Unknown option / missing path | Exit 2; actionable usage errors |
| KiCad startup timeout (`--editor pcb --timeout-ms 150`) | Exit 5; `[error] pcb Project Manager: timed out after 150 ms ... Visible windows of pid ...: <no visible top-level windows>` |
| Editor command unavailable | Synthetic `kicad.exe` test window without menu item: exit 6; `[error] pcb editor invocation: could not find the PCB Editor menu item (Ctrl+P) in the Project Manager menu bar` |
| Editor command disabled | Synthetic `kicad.exe` test window with grayed `PCB 编辑器 Ctrl+P`: exit 6; `[error] pcb editor invocation: PCB Editor menu item is disabled in the Project Manager (menu text: 'PCB 编辑器	Ctrl+P')` |

Also verified independence: `PCB Only` succeeds with `--editor pcb` without `.kicad_sch`; `Schematic Only` succeeds with default schematic without `.kicad_pcb`. The unavailable/disabled command branches were exercised through a temporary synthetic Win32 `kicad.exe` window harness (not a live KiCad UI state); no failure was reported as success.

Result: **PASS**.

## Release validation

- Source revision: `beef77b93233efd93b1cc292ca445171ff3ffce1` (`feat: add PCB editor support and release 0.2.0`).
- Clean Release configure/build from that revision with MSVC 19.51.36252.0 / Ninja.
- Architecture: PE machine `8664` (x64).
- Runtime linkage: static MSVC runtime (`/MT`); PE dependencies are only `USER32.dll`, `ole32.dll`, `OLEAUT32.dll`, `KERNEL32.dll` (Windows system libraries).
- Release assets produced under `C:\code\kicad-open-poc\dist\`:
  - `kicad-open-poc-0.2.0-windows-x64.exe` (253,952 bytes)
  - `kicad-open-poc-0.2.0-windows-x64.exe.sha256`
- SHA-256: `7931f4fd7b75f134dcb93ca413e40e94fb06d49ce6e98a770735b6647e3202cf`
- Checksum file content verified against the exact release executable with `Get-FileHash`: match.
- External smoke test: copied release executable to `%TEMP%\kicad-release-smoke\`, ran with working directory outside the build tree and `PATH=C:\Windows\System32;C:\Windows`:
  - `--editor schematic` on `Test`: exit 0, PM + Schematic Editor opened (pid 38736).
  - `--editor pcb` on same project: exit 0, reused PM and opened PCB Editor; both editors remained open simultaneously.
  - No `--editor` (default) on `My Design`: exit 0, launched new pid 32352 and opened Schematic Editor.
- No developer-only DLLs or runtime installations were required.

## Acceptance criteria

| ID | Result | Evidence |
|---|---|---|
| AC-01 | Pass | Test A1 schematic fresh and Test C repeat |
| AC-02 | Pass | Test A2 PCB fresh, title `Test — PCB 编辑器` |
| AC-03 | Pass | Both operations first detect/reuse Project Manager and verify status-bar path |
| AC-04 | Pass | Native HMENU discovery + `WM_COMMAND` for both editors; no keyboard simulation |
| AC-05 | Pass | Shared main workflow/resolver/editor command/window detector; single `findEditorCommand`/`findEditorWindow` path |
| AC-06 | Pass | Test B/C existing PM reuse and multiple instances |
| AC-07 | Pass | Test D both editors open simultaneously in same PID |
| AC-08 | Pass | Test D/E space and Chinese paths for both operations |
| AC-09 | Pass | Default no-`--editor` invocation opens Schematic Editor (Test A1, release smoke) |
| AC-10 | Pass | Negative tests and exit codes 2/3/5/6/7 diagnostics identify operation |
| AC-11 | Pass | Release smoke from temp directory with restricted PATH; only system DLL dependencies |
| AC-12 | Pass | Release executable tested with `--editor schematic`, `--editor pcb`, and default |
| AC-13 | Pass | `.sha256` generated from exact release executable and verified |
| AC-14 | Pass | `README.md`, `RELEASE_NOTES.md`, test-data README, release assets in `dist/` ready for manual upload |

## Technical conclusion

- **Works:** Both schematic and PCB one-click operations work reliably on KiCad 10.0.7 with
  the shared workflow, including fresh launch, existing instances, reuse/repeat runs,
  cross-editor coexistence, spaces, Chinese paths, and negative diagnostics.
- **Mechanism:** Win32 window enumeration + process image filtering + cross-process status-bar
  text via `msctls_statusbar32` messages for identity; native `HMENU` traversal + accelerator
  preference (`Ctrl+E` / `Ctrl+P`) with English/Chinese label fallback + `PostMessageW(WM_COMMAND)`
  for invocation; same-PID `wxWindowNR` title suffix matching for completion. UI Automation is
  limited to dialog-text diagnostics.
- **Limitations:** Status-bar path identity, menu accelerator/label assumptions, localized
  ` — ` title format, KiCad 10 multi-process behavior, and untested English UI/other KiCad
  versions/locales remain the main reliability boundaries. A pre-existing remote file lock
  warning is reported (exit 5) rather than auto-confirmed.
- **DSH suitability:** Suitable as a narrow standalone Windows helper for later DSH desktop
  release consumption; no DSH integration or automatic download logic was added in this task.

## Files changed

Standalone repository `C:\code\kicad-open-poc` (commit `beef77b`):

- Modified `.gitignore`, `CMakeLists.txt`, `README.md`, `test-data/README.md`
- Added `RELEASE_NOTES.md`, `src/editor.h`
- Modified `src/editor_invoker.{h,cpp}`, `src/main.cpp`, `src/project_resolver.{h,cpp}`, `src/window_detector.{h,cpp}`
- Added `.kicad_pcb` fixtures for `Test`, `My Design`, `中文项目/测试板`
- Added `test-data/PCB Only/{PCB Only.kicad_pro,PCB Only.kicad_pcb}`
- Added `test-data/Schematic Only/{Schematic Only.kicad_pro,Schematic Only.kicad_sch}`
- Generated ignored release assets under `dist/` (executable + `.sha256`)

Task repository `C:\code\dsh-pcb-eda`:

- Updated `docs/reports/one-click-kicad-open-poc.md`

## Checks actually run

- Clean MSVC/Ninja Release build from committed revision; PE architecture and dependency inspection.
- Live KiCad 10.0.7 experiments A–F for both editors, including repeated runs, multiple Project Managers, cross-editor coexistence, space/Chinese paths, and negative/timeout cases.
- Synthetic Win32 harness for unavailable/disabled editor command branches (exit 6).
- Release external smoke tests from `%TEMP%` with restricted PATH; SHA-256 file recomputation verification.
- Cleaned test KiCad processes and generated `~*.lck`/`.hq` files after testing.
# Windows Native Application Embedding — Standalone Demo Specification

## 1. Objective

Build a self-contained, runnable Windows demo that demonstrates embedding an independently running Qt desktop application into an Electron application's workspace.

The demo must validate the complete native-window integration lifecycle, not just a minimal `SetParent()` experiment.

### Primary goals

1. Embed a Qt Widgets application inside an Electron workspace.
2. Keep Qt running in a separate process with its own Qt event loop.
3. Support workspace resizing, tab switching, focus, and keyboard/mouse interaction.
4. Support detaching the Qt application and restoring its standalone window.
5. Handle application crashes, unexpected exits, and orderly shutdown.
6. Demonstrate Windows DPI scaling and multi-monitor behavior.
7. Provide a simple, understandable architecture that can later be extracted into a reusable DSH native application hosting package.

### Non-goals

- Cross-platform support (Windows only).
- Embedding Qt into Chromium through WebView or browser plugins.
- Rewriting Qt UI using React.
- Sharing a Qt event loop with Electron.
- Integrating the demo into the actual DSH codebase.
- Implementing a generic plugin or application marketplace.

## 2. Technology choices

Use the following stack:

| Component | Technology |
| --- | --- |
| Desktop shell | Electron |
| Frontend | React + TypeScript |
| Native integration | C++ Node-API addon |
| Native window management | Win32 User32 API |
| Embedded application | Qt 6 Widgets + C++ |
| Build system | CMake for Qt/native addon |
| Package management | pnpm workspace |
| Application communication | Electron IPC + stdin/stdout JSON Lines |
| Process management | Node.js child_process |

Use x64 Windows builds for the initial demo.

Keep the native integration small. Do not introduce an unnecessary cross-platform abstraction layer or a large framework.

## 3. Repository structure

Create an independent repository with this structure:

```text
windows-native-embed-demo/
├── README.md
├── package.json
├── pnpm-workspace.yaml
├── pnpm-lock.yaml
├── .gitignore
│
├── apps/
│   ├── electron-shell/
│   │   ├── package.json
│   │   ├── electron-builder.yml
│   │   ├── src/
│   │   │   ├── main/
│   │   │   │   ├── index.ts
│   │   │   │   ├── window-manager.ts
│   │   │   │   ├── qt-process.ts
│   │   │   │   ├── ipc.ts
│   │   │   │   └── lifecycle.ts
│   │   │   ├── preload/
│   │   │   │   └── index.ts
│   │   │   └── renderer/
│   │   │       ├── App.tsx
│   │   │       ├── components/
│   │   │       │   ├── Workspace.tsx
│   │   │       │   ├── NativeView.tsx
│   │   │       │   ├── DemoToolbar.tsx
│   │   │       │   ├── StatusPanel.tsx
│   │   │       │   └── EventLog.tsx
│   │   │       └── styles/
│   │   └── index.html
│   │
│   └── qt-demo/
│       ├── CMakeLists.txt
│       ├── CMakePresets.json
│       ├── src/
│       │   ├── main.cpp
│       │   ├── main-window.cpp
│       │   ├── main-window.h
│       │   ├── native-embedding.cpp
│       │   ├── native-embedding.h
│       │   └── control-channel.cpp
│       └── resources/
│
├── packages/
│   └── win32-host/
│       ├── package.json
│       ├── binding.gyp
│       ├── index.ts
│       ├── index.d.ts
│       └── native/
│           ├── addon.cc
│           ├── host-window.cc
│           ├── host-window.h
│           └── win32-utils.h
│
├── scripts/
│   ├── build.ps1
│   ├── dev.ps1
│   ├── clean.ps1
│   └── doctor.ps1
│
└── artifacts/
    └── .gitkeep
```

Keep generated binaries and build output out of source control.

## 4. Architecture

Use a three-layer native-window hierarchy:

```text
Electron Main Window
    |
    | HWND from BrowserWindow.getNativeWindowHandle()
    |
    +-- Native Workspace Host HWND
            |
            | Win32 SetParent()
            |
            +-- Qt MainWindow HWND
```

### Ownership

**Electron main process**

- Owns the Electron BrowserWindow.
- Creates and destroys the native workspace host.
- Launches and terminates the Qt process.
- Coordinates workspace bounds and visibility.
- Handles native process lifecycle.

**Native addon**

- Creates a native Win32 child window.
- Maintains the native host HWND.
- Resizes the embedded child window.
- Handles visibility and focus.
- Validates HWNDs and parent-child relationships.
- Cleans up native resources.

**Qt application**

- Owns its own UI and event loop.
- Creates its main window.
- Performs native reparenting when requested.
- Reports its HWND and attachment status.
- Supports attach, detach, and shutdown commands.
- Remains independently executable.

The Qt process must not depend on Electron libraries or JavaScript.

## 5. Electron shell UI

Build a realistic mini desktop application rather than a blank Electron window.

### Main layout

```text
+------------------------------------------------------+
| Native Embed Demo                    [_] [ ] [X]     |
+------------------------------------------------------+
| [Home] [Qt Workspace] [Another Tab]                  |
+------------------------------------------------------+
|                                                      |
|  Workspace                                           |
|  +------------------------------------------------+  |
|  |                                                |  |
|  |           Embedded Qt Application              |  |
|  |                                                |  |
|  |                                                |  |
|  +------------------------------------------------+  |
|                                                      |
+------------------------------------------------------+
| Status: Attached | PID: 1234 | HWND: 0x123456       |
+------------------------------------------------------+
| Event log                                            |
| 09:30:01 Host created                                |
| 09:30:02 Qt process launched                         |
| 09:30:03 Qt window attached                          |
+------------------------------------------------------+
```

Implement three tabs:

1. Home: demo overview and environment information.
2. Qt Workspace: native embedded Qt application.
3. Another Tab: ordinary React UI to demonstrate tab switching.

The native workspace must occupy a clearly defined rectangular area inside the Electron content window.

Use a frameless Electron window with a React-rendered title bar for the initial demo. This simplifies the relationship between renderer coordinates and the native host's client area.

### Toolbar controls

Provide the following actions:

- Launch Qt.
- Attach Qt.
- Detach Qt.
- Show Qt.
- Hide Qt.
- Focus Qt.
- Restart Qt.
- Terminate Qt (force kill, for crash testing).

Disable operations that are invalid for the current lifecycle state.

Display:

- Qt PID.
- Qt HWND.
- Host HWND.
- Current attachment state.
- Current workspace dimensions.
- Current DPI.
- Last native operation result.

## 6. Win32 native host implementation

Implement the native host as a Node-API C++ addon.

### Native host creation

Accept the Electron BrowserWindow HWND and create a dedicated child HWND using:

- `CreateWindowExW`
- `WS_CHILD`
- `WS_CLIPCHILDREN`
- `WS_CLIPSIBLINGS`

Do not use `WS_POPUP` for the native host.

Register a dedicated window class and implement its window procedure.

The host window must:

- Be a child of the Electron BrowserWindow.
- Occupy only the requested workspace bounds.
- Support resize and visibility changes.
- Maintain a reference to the embedded Qt HWND.
- Resize the Qt child whenever its own client dimensions change.
- Handle destruction safely.

### Native API

Expose the following API:

```typescript
interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface NativeHostInfo {
  hostHwnd: string;
  dpi: number;
}

interface Win32Host {
  create(parentHwnd: string, bounds: Rect): NativeHostInfo;

  resize(hostHwnd: string, bounds: Rect): void;

  registerChild(
    hostHwnd: string,
    childHwnd: string
  ): void;

  unregisterChild(hostHwnd: string): void;

  setVisible(hostHwnd: string, visible: boolean): void;

  focus(hostHwnd: string): void;

  getInfo(hostHwnd: string): NativeHostInfo;

  destroy(hostHwnd: string): void;
}
```

Use hexadecimal strings for HWND values across JavaScript and process boundaries. Never use JavaScript `number` for native pointer values.

Internally, use `HWND`, `LONG_PTR`, and pointer-safe conversions.

### Child window resizing

When the host receives `WM_SIZE`, resize the registered Qt child:

```cpp
SetWindowPos(
    childHwnd,
    nullptr,
    0,
    0,
    width,
    height,
    SWP_NOZORDER |
    SWP_NOACTIVATE
);
```

Validate that the registered child is still a valid window and that `GetParent(childHwnd)` matches the expected host.

Avoid unnecessary native operations when the bounds have not changed.

### Native safety

- Validate all incoming handles with `IsWindow`.
- Do not assume a destroyed HWND remains valid.
- Check Win32 API return values.
- Capture `GetLastError()` immediately after failures.
- Avoid blocking the Electron main thread.
- Ensure all native handles are released exactly once.
- Never retain JavaScript callbacks inside a native window procedure without proper N-API lifetime management.

## 7. Qt application

Build a Qt Widgets application with a visible demonstration UI.

### UI requirements

The Qt window should contain:

- A title and description.
- A live clock.
- A counter with increment/decrement buttons.
- A text input.
- A multiline text editor.
- A list of generated demo events.
- A button that triggers a Qt-owned dialog.
- A button to detach the application.
- A button to close the application.

These controls demonstrate that the application is a genuine independent Qt application, not a screenshot or WebView.

### Startup arguments

Support:

```text
qt-demo.exe
qt-demo.exe --parent-hwnd 0x12345678
```

Without a parent HWND, start as a normal standalone application.

With a parent HWND, prepare for embedding.

### Native reparenting

Use the following sequence:

1. Create and show the Qt main window.
2. Obtain its native HWND through `QWidget::winId()`.
3. Record the original window styles.
4. Remove incompatible top-level window styles.
5. Set the child-window style.
6. Call Win32 `SetParent()`.
7. Apply `SetWindowPos()` with `SWP_FRAMECHANGED`.
8. Verify `GetParent()` returns the requested host HWND.
9. Report the HWND and attachment status to Electron.

Illustrative code:

```cpp
HWND child = reinterpret_cast<HWND>(
    mainWindow->winId()
);

LONG_PTR style = GetWindowLongPtrW(
    child,
    GWL_STYLE
);

style &= ~WS_POPUP;
style |= WS_CHILD;

SetLastError(ERROR_SUCCESS);

LONG_PTR previous = SetWindowLongPtrW(
    child,
    GWL_STYLE,
    style
);

// Check the API result and GetLastError.

if (!SetParent(child, parentHwnd)) {
    // Report native error.
    return false;
}

SetWindowPos(
    child,
    nullptr,
    0,
    0,
    width,
    height,
    SWP_NOZORDER |
    SWP_NOACTIVATE |
    SWP_FRAMECHANGED
);
```

The actual implementation must also:

- Handle `SetWindowLongPtrW` failure correctly, including its ambiguous zero return value.
- Check the return value of `SetParent`.
- Preserve enough original style information to support detachment.
- Handle failed attachment without leaving the Qt application in a partially modified state.
- Synchronize UI state between parent and child.
- Ensure Qt does not inadvertently recreate or overwrite its native window styles.

Do not use `QWindow::fromWinId()` as a substitute for reparenting the Qt application's own top-level window.

### Detachment

Implement the reverse operation:

1. Hide the Qt window.
2. Restore its standalone window styles.
3. Call `SetParent(child, nullptr)`.
4. Apply `SWP_FRAMECHANGED`.
5. Restore a suitable standalone size and position.
6. Show the Qt window.
7. Notify Electron that detachment completed.

Test that the Qt application continues working normally after detachment.

## 8. Process communication

Use newline-delimited JSON over the Qt process's stdin/stdout pipes.

This is intentionally simple and sufficient for a mini demo.

### Qt to Electron events

```json
{"type":"ready","pid":1234,"hwnd":"0x12345678"}
{"type":"attached","hwnd":"0x12345678"}
{"type":"detached","hwnd":"0x12345678"}
{"type":"error","code":"ATTACH_FAILED","message":"..."}
{"type":"closed"}
```

### Electron to Qt commands

```json
{"type":"attach","parentHwnd":"0x12345678"}
{"type":"detach"}
{"type":"ping"}
{"type":"quit"}
```

Requirements:

- One JSON object per line.
- UTF-8 encoding.
- Flush stdout after every event.
- Handle malformed messages without crashing.
- Do not write diagnostic logs to stdout.
- Use stderr for diagnostic output.
- Handle EOF and broken pipes.
- Process commands on the Qt GUI thread.
- Use a dedicated worker thread for reading stdin so the Qt event loop never blocks.

Electron must parse messages incrementally because a pipe read can contain partial or multiple lines.

## 9. Electron lifecycle management

Implement an explicit state machine.

```text
STOPPED
   |
   | launch
   v
STARTING
   |
   | Qt ready
   v
READY
   |
   | attach
   v
ATTACHING
   |
   | attached
   v
ATTACHED
   |
   | detach
   v
DETACHING
   |
   | detached
   v
READY
```

Additional transitions:

- Any running state → EXITED when the process terminates.
- Any native operation → ERROR when the operation fails.
- Any state → STOPPED after orderly shutdown.

Do not infer attachment success merely because the process started.

Require explicit confirmation from Qt and verify the native parent-child relationship.

### Crash handling

Test the following:

- Qt exits normally.
- Qt crashes unexpectedly.
- Qt is forcefully terminated.
- Electron closes while Qt is embedded.
- Electron closes while Qt is detached.
- The native host is destroyed unexpectedly.

On Qt process exit:

1. Unregister the child HWND.
2. Update the UI.
3. Release process resources.
4. Keep Electron operational.
5. Allow a new launch.

Prevent stale HWND references from being reused.

On Electron shutdown, ensure the Qt process is terminated or cleanly detached according to the selected shutdown policy. Do not leave orphaned Qt processes.

## 10. Workspace synchronization

The React renderer owns the layout.

Use `ResizeObserver` on the native workspace element.

Send its current bounds to Electron whenever:

- The workspace is resized.
- The active tab changes.
- The window is maximized or restored.
- The workspace layout changes.
- The Qt application is attached after initial layout.

Use a single bounds synchronization path.

### Coordinate handling

Renderer coordinates are CSS pixels; native window coordinates must be consistent with the Win32 host's DPI context.

Pass:

```typescript
interface WorkspaceBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  devicePixelRatio: number;
}
```

Centralize coordinate conversion in the native integration layer.

Use the host HWND's DPI information and validate the conversion against the Electron renderer's device scale factor.

Do not scatter DPI conversion calculations throughout React components.

### DPI requirements

Test at:

- 100%.
- 125%.
- 150%.
- 200%.

Test moving the Electron window between monitors with different scaling factors.

The Electron and Qt processes must use compatible DPI awareness modes for the HWND parent-child hierarchy.

Investigate the actual process manifests and runtime DPI contexts instead of assuming that setting `PerMonitorV2` on one process is sufficient.

Do not silently accept Windows resetting the child process's DPI awareness during cross-process reparenting.

## 11. Keyboard and focus integration

The Qt application must receive normal keyboard and mouse interaction when embedded.

Test:

- Tab navigation.
- Text input.
- Enter and Escape.
- Ctrl+C / Ctrl+V.
- Keyboard shortcuts.
- Mouse wheel.
- Right-click context menus.
- Focus switching between React controls and Qt controls.

Implement explicit focus management:

- Clicking the Qt workspace should focus the native child.
- Switching to another Electron tab should hide the native host.
- Returning to the Qt tab should show it and restore focus only when appropriate.
- Clicking Electron toolbar controls should not leave keyboard focus trapped in Qt.

Do not install a global keyboard hook for the initial demo.

## 12. Modal dialogs and native window behavior

Demonstrate a Qt-owned dialog.

Test:

- Dialog positioning.
- Dialog ownership.
- Dialog focus.
- Closing the dialog.
- Behavior when Electron changes tabs while the dialog is open.

Document any limitations.

Do not attempt to force every Qt dialog into the embedded workspace. Native modal dialogs may need to remain separate top-level windows.

Also document the expected behavior of:

- Qt context menus.
- File dialogs.
- Native tooltips.
- Drag-and-drop.
- Window activation.
- Alt+Tab.

## 13. Electron security

Keep Electron security defaults enabled:

```typescript
webPreferences: {
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  preload: preloadPath
}
```

Expose only the required native host operations through preload.

Do not expose arbitrary native addon methods to the renderer.

Validate all IPC requests in the main process:

- Bounds must be finite and within reasonable limits.
- HWND values must be valid hexadecimal strings.
- The renderer cannot supply an arbitrary Qt executable path.
- Only the main process launches or terminates Qt.
- The native host must only accept the expected BrowserWindow parent.

The demo should launch a known Qt binary from its own application directory.

## 14. Build and developer experience

Provide a one-command setup and development workflow.

Expected commands:

```powershell
pnpm install

pnpm build

pnpm dev

pnpm clean

pnpm doctor
```

`pnpm dev` should:

1. Check the Windows build environment.
2. Build the native Node-API addon.
3. Build the Qt application.
4. Launch the Electron development shell.
5. Make the Qt executable available to Electron.

`pnpm build` should produce a complete runnable demo.

### Environment checks

The doctor script should report:

- Windows version and architecture.
- Node.js and pnpm versions.
- C++ compiler availability.
- CMake availability.
- Qt 6 installation.
- Qt Widgets availability.
- Native addon build status.

Do not require Docker.

Do not require users to manually copy Qt DLLs.

Package the necessary Qt runtime dependencies alongside the demo executable, using `windeployqt` or an equivalent supported deployment procedure.

Provide clear instructions for configuring `Qt6_DIR` when Qt is installed in a non-default location.

## 15. Acceptance criteria

The POC is complete only when all of the following can be demonstrated.

| ID | Acceptance criterion |
| --- | --- |
| AC-01 | Electron starts independently. |
| AC-02 | Qt starts as a separate process. |
| AC-03 | Qt can run standalone without Electron. |
| AC-04 | Qt is embedded inside the Electron workspace. |
| AC-05 | The Qt HWND is a real child of the native host HWND. |
| AC-06 | Resizing Electron resizes Qt correctly. |
| AC-07 | Switching tabs hides Qt without terminating it. |
| AC-08 | Returning to the Qt tab restores its visibility. |
| AC-09 | Qt receives mouse and keyboard input. |
| AC-10 | Qt controls remain functional after embedding. |
| AC-11 | Qt can detach and return to standalone mode. |
| AC-12 | Qt can be reattached after detachment. |
| AC-13 | Qt can be restarted after termination. |
| AC-14 | Unexpected Qt termination does not crash Electron. |
| AC-15 | Electron shutdown does not leave orphaned Qt processes. |
| AC-16 | DPI scaling works at 100%, 125%, 150%, and 200%. |
| AC-17 | Moving between differently scaled monitors is handled. |
| AC-18 | Native operations report meaningful errors. |
| AC-19 | Modal dialogs and context menus are tested and documented. |
| AC-20 | The complete demo can be built and run using the documented commands. |

## 16. Deliverables

The implementation must include:

1. Complete source code for the Electron application.
2. Complete source code for the Qt application.
3. Complete C++ Node-API native addon source.
4. Build scripts and dependency configuration.
5. A working development workflow.
6. A production-style packaged demo.
7. README with prerequisites, installation, build, and troubleshooting.
8. A short architecture document explaining HWND ownership and lifecycle.
9. A test report covering all acceptance criteria, including known limitations.

Include screenshots demonstrating:

- Standalone Qt application.
- Qt embedded in Electron.
- Electron tab switching.
- Qt detach and reattach.
- Different DPI scaling configurations.

## 17. Implementation sequence

Work incrementally. Each stage must produce a runnable result.

### Stage 1 — Basic native embedding

- Create Electron shell.
- Create Qt Widgets demo.
- Build native host addon.
- Launch Qt and obtain its HWND.
- Implement `SetParent`.
- Display Qt inside Electron.

**Milestone:** A working Qt window embedded inside an Electron workspace.

### Stage 2 — Workspace behavior

- Implement bounds synchronization.
- Implement resize.
- Implement show/hide.
- Implement focus.
- Implement tab switching.

**Milestone:** Qt behaves like a native workspace tab.

### Stage 3 — Lifecycle

- Implement detach.
- Implement reattach.
- Implement process termination.
- Implement restart.
- Implement shutdown and cleanup.

**Milestone:** Complete application lifecycle.

### Stage 4 — Windows integration

- Implement DPI handling.
- Test multi-monitor scenarios.
- Test keyboard and mouse focus.
- Test modal dialogs and native context menus.

**Milestone:** Reliable behavior across common Windows desktop configurations.

### Stage 5 — Packaging

- Package Qt runtime dependencies.
- Package the native addon.
- Produce a distributable Electron application.
- Validate the demo on a clean Windows environment.

**Milestone:** A self-contained demo that does not depend on the developer's Qt installation at runtime.

## 18. Engineering constraints

- Prefer the simplest implementation that proves the required behavior.
- Keep the native addon small and focused on Win32 window management.
- Keep Qt completely independent of Electron.
- Do not implement unnecessary abstractions for hypothetical future platforms.
- Do not use screenshots, WebView overlays, or simulated embedding.
- Do not use `SetForegroundWindow` as a substitute for proper focus handling.
- Do not use `GWLP_HWNDPARENT` to reparent child windows; use `SetParent`.
- Do not assume a successful process launch means successful embedding.
- Do not silently swallow native API failures.
- Do not introduce a complex IPC framework for this demo.

The resulting implementation should be sufficiently clean to serve as a reference implementation for a future DSH Desktop native application hosting package.

## 19. Final engineering question

The primary output of this POC is an evidence-based answer to:

**Can DSH Desktop host independently running Windows engineering applications, such as Qt-based tools and potentially SolidCraft, as first-class workspace tabs without rewriting those applications?**

The demo should make that answer demonstrable rather than relying on a theoretical architecture.

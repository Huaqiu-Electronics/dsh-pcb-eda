# Code Specification: Integrate HQDFM as a Native DFM Workbench Tab

## 1. Objective

Port the reusable Electron shell and Win32 host implementation from `windows-native-embed-demo` into the Huaqiu DSH fork and integrate HQDFM as a native DFM destination in `dsh-engineering-workbench`.

The result shall provide a hardware-engineering workflow:

1. The user opens the DFM tab.
2. DSH exports the active board to Gerber.
3. DSH launches HQDFM if it is not already running.
4. HQDFM is embedded into the DFM workbench area.
5. The first launch receives the Huaqiu authentication context and Gerber directory.
6. Subsequent DFM activations reuse the existing HQDFM process and send it the new Gerber directory.
7. Closing the DFM tab terminates HQDFM and releases the native resources.

This is a Windows-only feature. Non-Windows builds and existing destinations must remain unaffected.

## 2. Repository ownership

### 2.1 `deepseek-harness` — Electron and native host

Own all operating-system-specific functionality:

- Port the reusable `electron-shell` integration.
- Port the `win32-host` native addon and its build/package integration.
- Create and manage the HQDFM child process.
- Attach the HQDFM window to the Electron workbench host window.
- Maintain native window bounds, visibility, focus and z-order.
- Implement the DFM session IPC bridge.
- Handle process termination and native resource cleanup.
- Apply the required Electron compositor configuration.
- Ensure non-Windows builds do not load or require the native addon.

Do not put workbench-specific Gerber export logic into this repository.

### 2.2 `dsh-pcb-eda` — Workbench and hardware workflow

Own all hardware-engineering behavior:

- Add DFM as a workbench destination.
- Add the HQDFM executable picker to Hardware Toolchain settings.
- Export the active board to Gerber when DFM is activated.
- Coordinate HQDFM startup and subsequent Gerber reloads.
- Pass the authentication context through the desktop host API.
- Handle destination visibility and DFM closure.
- Hide DFM UI and configuration on unsupported platforms.

Do not duplicate Win32 implementation or directly import native addon internals.

## 3. HQDFM executable configuration

Add a separate HQDFM executable setting.

The Hardware Toolchain configuration shall display a third application row:

- KiCad
- SolidCraft
- HQDFM

The HQDFM row provides a file picker for `HQDFM.exe`.

**Important:** HQDFM is not a validated hardware toolchain.

Do not add it to the existing KiCad/SolidCraft toolchain resolution and validation state machine. In particular:

- Do not execute `--version` or `--help`.
- Do not validate CLI support.
- Do not require the executable to pass a health check.
- Do not block saving the selected path.
- Do not introduce installation or provisioning requirements.

The selected path is simply persisted and supplied to the DFM host when needed.

If no path is configured, opening DFM should direct the user to the HQDFM executable setting rather than attempting to launch an unknown executable.

## 4. Windows-only capability

The feature shall be exposed only when the desktop host supports Windows native embedding.

On Windows:

- Register the DFM host capability.
- Load the native Win32 host.
- Show the HQDFM configuration row.
- Show the DFM destination.

On macOS and Linux:

- Do not load the native addon.
- Do not register the DFM host capability.
- Hide the HQDFM configuration row.
- Hide the DFM destination.
- Keep all existing workbench destinations and plugins functional.

Use the host capability as the source of truth. Do not scatter platform checks throughout workbench components.

## 5. Electron and Win32 host integration

Port the relevant implementation from `windows-native-embed-demo`, preserving its proven behavior instead of introducing a new embedding mechanism.

The host shall provide a small application-facing API:

```ts
interface DfmHost {
  readonly supported: boolean;

  start(options: {
    executable: string;
    token: string;
    userId: string;
    gerberPath: string;
    bounds: WindowBounds;
  }): Promise<void>;

  openGerber(path: string): Promise<void>;

  setBounds(bounds: WindowBounds): void;

  setVisible(visible: boolean): void;

  stop(): Promise<void>;
}
```

The API is a boundary between the workbench and Electron. The workbench must not know about HWND values, native addon methods, Win32 messages or process handles.

The Electron implementation owns:

- Child-process creation and monitoring.
- Host HWND acquisition.
- Native window attachment.
- Window positioning and resizing.
- Visibility and focus management.
- Session IPC.
- Process termination.
- Native resource release.

`stop()` must be idempotent.

### 5.1 Window behavior

Preserve the POC's native embedding behavior, including:

- Correct parent/child HWND relationship.
- Resizing to the available DFM content area.
- Visibility synchronization with the workbench.
- Z-order handling between Chromium and the embedded native window.
- Focus transfer and keyboard input.
- Chinese IME behavior.
- Correct cleanup after process exit.

Do not disable GPU globally.

Apply the POC's required Electron switches before `app.whenReady()`:

```ts
app.commandLine.appendSwitch('disable-direct-composition');
app.commandLine.appendSwitch('disable-gpu-compositing');
```

Verify that these switches do not regress the existing workbench, especially 3D rendering.

## 6. DFM session protocol

Reuse the POC session protocol rather than inventing a second protocol.

For an already-running HQDFM process, send:

```json
{
  "type": "open-gerber",
  "path": "C:\\path\\to\\gerber"
}
```

Wait for the corresponding `gerber-opened` response.

- `ok: true`: the new Gerber dataset is loaded.
- `ok: false`: report the failure and retain the previously loaded dataset.

Do not launch a second HQDFM process simply because the user activates DFM again.

The first launch shall receive:

- Huaqiu token.
- Huaqiu user ID.
- Initial Gerber directory.
- Parent HWND.

Use the POC's actual argument and session contract. Do not independently rename or reinterpret its protocol fields.

Authentication secrets must remain in the Electron main process. Do not expose tokens to renderer components or log them.

## 7. Gerber export workflow

Use the existing `hardware-artifacts` service and its existing board/project resolution behavior.

Do not implement another Gerber exporter in the workbench or Electron shell.

On DFM activation:

1. Resolve the active project and board.
2. Export a fresh Gerber dataset.
3. If HQDFM is not running, start and embed it with the exported directory.
4. Otherwise, send `open-gerber` to the running process.
5. Show the DFM destination once the host is ready.

Each export shall use a distinct output directory so that HQDFM is not reading files that are being overwritten.

Keep the previous dataset available until HQDFM confirms that the new dataset has loaded. Remove obsolete temporary datasets when they are no longer in use.

## 8. Workbench behavior

Add DFM as a first-class workbench destination alongside the existing hardware destinations.

The DFM view shall occupy the normal workbench content area. It is not a browser iframe and not a generic artifact preview.

When the user activates DFM:

- Export the active board.
- Start HQDFM or reload the existing process.
- Display the embedded HQDFM window.

When the user switches away from DFM:

- Hide the embedded native window.
- Preserve the running process while the DFM destination remains open.

When the user closes the DFM destination or the workbench is destroyed:

- Stop HQDFM.
- Release the HWND attachment.
- Release native resources.
- Remove temporary Gerber data no longer needed.

If the current workbench navigation does not have a closeable destination abstraction, implement the smallest lifecycle hook needed to represent DFM closure. Do not treat ordinary destination switching as tab closure.

## 9. Lifecycle and failure behavior

Keep lifecycle management simple:

```text
Idle
  -> Exporting
  -> Starting
  -> Attaching
  -> Ready
  -> Stopping
  -> Idle
```

An error returns the feature to a usable state and presents a meaningful error to the user.

Required behavior:

- One HQDFM process per DSH desktop instance.
- Repeated DFM activation reuses the process.
- Repeated `stop()` calls are safe.
- Unexpected HQDFM exit resets the host state.
- Failed startup does not leave an orphan process.
- Closing DFM terminates HQDFM even if graceful shutdown fails.
- DSH shutdown terminates the child process and releases native resources.
- A failed Gerber reload does not destroy the currently loaded dataset.

Force termination is acceptable for this integration. Do not introduce a complicated graceful-shutdown protocol unless HQDFM already provides one.

## 10. Suggested implementation boundaries

### `deepseek-harness`

Port and adapt the POC's:

- Electron main-process integration.
- Preload/IPC bridge.
- Win32 native host.
- Window manager.
- Child-process/session manager.
- Windows-only build and packaging configuration.

Expose a DFM host capability through the existing desktop integration mechanism.

### `dsh-pcb-eda`

Integrate with:

- `packages/hardware-artifacts`: Gerber export and dataset lifecycle.
- `packages/dsh-hardware-ui`: DFM destination model and platform capability.
- `packages/dsh-engineering-workbench`: DFM view, activation and closure behavior.
- Existing Hardware Toolchain settings: HQDFM executable picker.

Keep the native host implementation out of these packages.

## 11. Acceptance criteria

### Configuration

- [ ] Windows shows the HQDFM executable picker as the third application row.
- [ ] Saving an HQDFM path does not invoke CLI validation.
- [ ] HQDFM does not affect KiCad or SolidCraft toolchain detection.
- [ ] Non-Windows hides the HQDFM row.

### Workbench

- [ ] Windows shows DFM as a workbench destination.
- [ ] Activating DFM exports the active board to Gerber.
- [ ] The embedded HQDFM window fills the DFM content area.
- [ ] Switching destinations hides HQDFM without terminating it.
- [ ] Returning to DFM reloads the latest Gerber dataset.
- [ ] Closing DFM terminates HQDFM and releases native resources.

### Session and process

- [ ] First activation launches one HQDFM process.
- [ ] First launch receives the authentication context and Gerber directory.
- [ ] Subsequent activations use `open-gerber`.
- [ ] A failed reload retains the previous dataset.
- [ ] Repeated activation never creates duplicate HQDFM processes.
- [ ] Unexpected process exit resets the DFM host state.
- [ ] DSH shutdown does not leave HQDFM running.

### Native embedding

- [ ] Resize, visibility and z-order work correctly.
- [ ] Keyboard focus and IME work correctly.
- [ ] Minimize/restore does not leave a stale or blank native surface.
- [ ] Existing workbench and 3D rendering remain functional.

### Cross-platform regression

- [ ] Windows packaged build includes the native host.
- [ ] macOS and Linux do not load the native addon.
- [ ] Existing destinations and plugins remain unaffected.

## 12. Implementation order

1. Port and package the POC Electron/Win32 host into `deepseek-harness`.
2. Expose the DFM host API to the renderer through the existing desktop bridge.
3. Add the unvalidated HQDFM executable setting in `dsh-pcb-eda`.
4. Integrate Gerber export and the HQDFM session lifecycle.
5. Add the DFM destination and closure behavior.
6. Run the packaged Windows E2E test using:

   `C:\code\windows-native-embed-demo\artifacts\packaged\win-unpacked\resources\qt-demo\HQDFM.exe`

7. Verify non-Windows builds and existing workbench functionality.

## 13. Out of scope

- HQDFM Qt-side implementation changes.
- HQDFM CLI development or validation.
- HQDFM installation/provisioning.
- A generic native-window embedding framework.
- A second Gerber export implementation.
- Changes to existing non-DFM workbench destinations.

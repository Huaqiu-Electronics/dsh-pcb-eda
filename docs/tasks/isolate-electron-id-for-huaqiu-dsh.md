# Code Specification: Isolate Electron Desktop Identity for Huaqiu DSH

Implementation specification · Windows-first · Internal testing release

## **1. Objective**

Fix the side-by-side launch conflict between the official DeepSeek Harness and Huaqiu Electronic Design Agent Platform.

Both applications currently use the same Electron `userData` directory:

```
%APPDATA%\@deepseek-ai\dsh-desktop
```

Electron's `requestSingleInstanceLock()` consequently treats them as instances of the same application. The second application exits before creating its main window.

**Required outcome:** Both applications must be independently launchable and runnable simultaneously, with independent Electron shell state and single-instance lifecycle.

The solution must preserve upstream package compatibility and existing Huaqiu Harness home separation.

## **2. Confirmed product identities**

Use the following identities:

| Identity               | Official DSH                         | Huaqiu DSH                        |
| ---------------------- | ------------------------------------ | --------------------------------- |
| npm package name       | `@deepseek-ai/dsh-desktop`           | `@deepseek-ai/dsh-desktop`        |
| Electron `userData`    | `%APPDATA%\@deepseek-ai\dsh-desktop` | `%APPDATA%\@huaqiu\dsh-desktop`   |
| Electron `sessionData` | Default/upstream                     | `%APPDATA%\@huaqiu\dsh-desktop`   |
| `dshDesktopAppId`      | `com.deepseek.dsh`                   | `com.huaqiu.hardware-engineering` |
| Protocol scheme        | `dsh://`                             | `huaqiu://`                       |
| Harness home           | `~/.dsh`                             | `~/.huaqiu-eda`                   |

Do not change:

- The npm package name.
- The in-app `dsh-app` document scheme.
- The official DSH home directory.
- The Huaqiu DSH home directory.
- Existing protocol registrations.
- The existing product branding and application IDs.

The npm package name is deliberately retained for compatibility with existing Huaqiu profiles and upstream integration.

## **3. Implementation requirements**

### **3.1 Establish product-specific Electron paths**

Introduce a dedicated early bootstrap mechanism for the Huaqiu build.

Recommended Huaqiu paths:

```
Windows:
%APPDATA%\@huaqiu\dsh-desktop

macOS:
~/Library/Application Support/@huaqiu/dsh-desktop

Linux:
~/.config/@huaqiu/dsh-desktop
```

The implementation must derive paths from Electron's `app.getPath('appData')`, rather than hardcoding platform-specific directories.

Example:

```
import { app } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const userDataPath = join(
  app.getPath('appData'),
  '@huaqiu',
  'dsh-desktop',
)

mkdirSync(userDataPath, { recursive: true })

app.setPath('userData', userDataPath)
app.setPath('sessionData', userDataPath)
```

This logic must execute before any Electron subsystem initializes using the default paths.

### **3.2 Bootstrap ordering**

Audit `apps/desktop/src/main.ts` and its transitive imports.

Establish the following initialization order:

```
Electron process starts
        |
        v
Product identity bootstrap
        |
        v
Resolve product-specific userData
        |
        v
Set userData and sessionData
        |
        v
Initialize Electron-dependent subsystems
        |
        v
Claim single-instance lock
        |
        v
app.whenReady()
        |
        v
Initialize main application
```

Important constraints:

1. Product identity initialization must happen before `requestSingleInstanceLock()`.
2. It must also happen before Electron initializes its default session or other subsystems that depend on `userData`.
3. Do not rely on placing initialization statements near the beginning of `main.ts` if static imports have already initialized dependent modules.
4. Prefer a dedicated bootstrap entrypoint or an explicit first-stage module with a verified dependency boundary.
5. Do not introduce a second competing single-instance mechanism.

### **3.3 Preserve single-instance behavior**

Keep the existing `claimDesktopSingleInstance()` implementation and its semantics.

Expected behavior:

| Scenario                                    | Expected result                         |
| ------------------------------------------- | --------------------------------------- |
| Launch official DSH                         | Official DSH starts                     |
| Launch Huaqiu DSH                           | Huaqiu DSH starts                       |
| Official DSH already running, launch Huaqiu | Huaqiu starts independently             |
| Huaqiu already running, launch official DSH | Official DSH starts independently       |
| Launch Huaqiu twice                         | Existing Huaqiu window receives focus   |
| Launch official DSH twice                   | Existing official window receives focus |

Do not remove or weaken `requestSingleInstanceLock()`.

The fix must be achieved through identity isolation, not by allowing multiple instances to share the same Electron profile.

## **4. Migration policy**

No migration required

Huaqiu is still in internal testing. There is no requirement to migrate existing Electron shell state from the shared upstream directory.

Requirements:

- Do not copy settings.
- Do not copy keybindings.
- Do not copy Chromium session or cache data.
- Do not copy plugin operation journals.
- Do not implement migration markers.
- Do not delete or modify the existing `%APPDATA%\@deepseek-ai\dsh-desktop` directory.

The new Huaqiu profile can start cleanly.

This does not affect the existing `~/.huaqiu-eda` Harness home.

## **5. Installer and uninstaller isolation**

Audit:

```
apps/desktop/installer/uninstall.nsh
```

The current uninstaller potentially removes both the product-specific directory and the package-derived directory.

Because both builds retain the same package name, verify the actual generated NSIS definitions rather than assuming the uninstall macros resolve safely.

Required behavior:

- Huaqiu uninstallation must never delete `%APPDATA%\@deepseek-ai\dsh-desktop`.
- Huaqiu uninstallation must never delete `~/.dsh`.
- Huaqiu uninstallation must not remove the official application's Electron profile.
- Official DSH installation and uninstallation must remain unaffected.
- Huaqiu-specific cleanup must target only its own application-owned data.

Inspect the generated installer definitions under:

```
apps/desktop/.desktop-build/targets/win-x64/installer-ui
```

Modify the Huaqiu installer configuration or uninstall logic as necessary.

Do not introduce broad cleanup of user data unrelated to the Huaqiu application.

## **6. Development and build identity**

The identity isolation must be applied to the packaged Huaqiu desktop application without breaking the existing upstream development workflow.

In particular:

- Official DSH development must continue using `~/.dsh`.
- Huaqiu packaged desktop must continue using `~/.huaqiu-eda`.
- Do not change the standalone development launcher to use `~/.huaqiu-eda`.
- Do not change the existing development port-3080 process-management behavior.
- Do not attempt to override packaged built-in plugins with locally linked development plugins.
- Do not rename the upstream package to `@huaqiu/dsh-desktop`.

If the implementation introduces environment-specific identity configuration, make the packaged Huaqiu identity explicit and ensure the official upstream build retains its original defaults.

## **7. Testing requirements**

### **7.1 Unit tests**

Add tests covering:

- Huaqiu path resolution from `app.getPath('appData')`.
- Correct `userData` and `sessionData` configuration.
- Bootstrap execution before single-instance lock acquisition.
- Official identity retaining its original default behavior.

### **7.2 Integration tests**

Release acceptance criteria

| Test | Procedure                                  | Expected result                         |
| ---- | ------------------------------------------ | --------------------------------------- |
| A    | Start Huaqiu DSH                           | Starts successfully                     |
| B    | Start official DSH while Huaqiu is running | Both applications remain running        |
| C    | Start Huaqiu while official DSH is running | Both applications remain running        |
| D    | Launch Huaqiu again                        | Existing Huaqiu window receives focus   |
| E    | Launch official DSH again                  | Existing official window receives focus |
| F    | Modify Huaqiu desktop settings             | Only Huaqiu settings change             |
| G    | Modify official desktop settings           | Only official settings change           |
| H    | Uninstall Huaqiu                           | Official DSH remains operational        |
| I    | Inspect both processes                     | Different `--user-data-dir` arguments   |

For Windows process inspection, use:

```
Get-CimInstance Win32_Process |
  Where-Object {
    $_.Name -match 'DeepSeek|Huaqiu'
  } |
  Select-Object Name, ProcessId, CommandLine
```

Expected process arguments:

```
Official:
--user-data-dir=C:\Users\<user>\AppData\Roaming\@deepseek-ai\dsh-desktop

Huaqiu:
--user-data-dir=C:\Users\<user>\AppData\Roaming\@huaqiu\dsh-desktop
```

### **7.3 Regression testing**

Verify:

- `dsh://` still opens official DSH.
- `huaqiu://` still opens Huaqiu DSH.
- Huaqiu continues loading its own built-in plugins.
- Huaqiu credentials and Harness configuration remain under `~/.huaqiu-eda`.
- Existing updater behavior is unaffected.
- Existing Huaqiu desktop settings continue functioning.

## **8. Out of scope**

Explicitly exclude the following work:

1. Package renaming.
2. Harness home directory restructuring.
3. Migration of existing Electron profile data.
4. Changes to the single-instance lock semantics.
5. Multiple simultaneous instances of the same product.
6. Development launcher port-management changes.
7. Development launcher `DSH_HOME` changes.
8. Built-in plugin loading or local plugin override redesign.
9. Protocol scheme redesign.
10. General Electron startup performance optimization.

## **9. Deliverables**

The implementation agent must provide:

1. Source changes implementing early Electron identity isolation.
2. Tests for bootstrap ordering and path isolation.
3. Huaqiu installer/uninstaller ownership fixes, if required by the audit.
4. A Windows side-by-side execution test report.
5. A concise list of modified files and any remaining limitations.

Do not merely provide a proposed patch. Implement the changes directly in the existing Huaqiu fork.

## **10. Definition of Done**

The task is complete when:

- Official DSH and Huaqiu DSH can run simultaneously.
- Each application has an independent Electron `userData` directory.
- Each application retains its own single-instance behavior.
- Huaqiu uses `~/.huaqiu-eda`.
- Official DSH continues using `~/.dsh`.
- No migration is implemented.
- Uninstalling Huaqiu cannot delete official DSH user data.
- Existing protocol handlers and built-in plugin behavior remain intact.
- Windows side-by-side tests pass.

**Implementation principle:** Fix the Electron application identity boundary at the desktop bootstrap layer. Do not solve an Electron shell identity conflict by changing Harness-level profile management or weakening process isolation.
# Why only one of "DeepSeek Harness" and "Huaqiu Electronic Design Agent Platform" can launch

**Investigation date:** 2026-11-30
**Scope:** Installed Windows desktop applications at

- `C:\Users\yihuo\AppData\Local\Programs\DeepSeek Harness`
- `C:\Users\yihuo\AppData\Local\Programs\Huaqiu Electronic Design Agent Platform`

Sources inspected: both installed `app.asar` bundles, live Windows process/command-line state, registry entries, and the source trees in `C:\code\deepseek-harness` and `C:\code\dsh-pcb-eda`.

---

## 1. Executive summary

**Root cause:** both products ship the same Electron application name (`@deepseek-ai/dsh-desktop`) and neither overrides Electron's `userData` path in the packaged build. Therefore both applications use the **same** `userData` directory:

```
C:\Users\yihuo\AppData\Roaming\@deepseek-ai\dsh-desktop
```

Electron's `requestSingleInstanceLock()` is scoped to that `userData` directory, not to the executable path or `appId`. The Desktop shell acquires that lock unconditionally at module load and **calls `app.quit()` immediately when the lock is already held**. Consequently, whichever product starts first owns the lock; launching the other product silently exits before any window is created. Later launches are routed to the existing owner's window via the `second-instance` handler, which reinforces the "either/or" appearance.

This is a **packaging identity conflict**, not a profile-data, protocol, port, or install-location conflict. The fork's `DSH_HOME` separation (`~/.huaqiu-eda` vs `~/.dsh`) is already correct but does not affect the Electron instance lock.

**Recommended fix:** give the Huaqiu build its own `userData` path via `app.setPath('userData', ...)` (and `sessionData`) in an early bootstrap before the lock is claimed, with a one-time migration of existing local settings. See §6, Option A.

---

## 2. Observed state on this machine

| Item | Official DeepSeek Harness | Huaqiu Electronic Design Agent Platform |
|---|---|---|
| Installed version | `0.2.2-rc.5` | `0.2.2-rc.1` |
| Install directory | `...\Programs\DeepSeek Harness` | `...\Programs\Huaqiu Electronic Design Agent Platform` |
| Uninstall registry key | `1bf39983-50d0-5fe0-9ef4-cece76f67c5e` | `55704b7f-3636-5c25-b62e-6c98d80598ae` |
| `package.json` `name` in `app.asar` | `@deepseek-ai/dsh-desktop` | `@deepseek-ai/dsh-desktop` **(same)** |
| `dshDesktopAppId` | `com.deepseek.dsh` | `com.huaqiu.hardware-engineering` |
| OS protocol handler | `dsh://` → official exe | `huaqiu://` → Huaqiu exe |
| Harness home (`DSH_HOME`) | upstream default `~/.dsh` (no `applyProductHome` in installed build) | `~/.huaqiu-eda` |
| Electron `userData` | `%APPDATA%\@deepseek-ai\dsh-desktop` | `%APPDATA%\@deepseek-ai\dsh-desktop` **(same)** |

Live process evidence while the Huaqiu app was running (7 processes, one Electron app instance):

```
--user-data-dir="C:\Users\yihuo\AppData\Roaming\@deepseek-ai\dsh-desktop"
```

The shared directory contains the expected Electron/shell state, including `desktop\settings.json`, `keybindings.json` (if customized), `desktop\locale-cache`, `plugin-operations`, `background-close-confirmed`, `lockfile`, caches, and `logs`. Its creation timestamp (2026-11-30 16:31) matches the first Huaqiu launch after installation, not a separate official profile.

---

## 3. Root cause, step by step

1. **Both bundles keep the upstream package name.**
   Extracted from each installed `resources\app.asar`:

   ```json
   "name": "@deepseek-ai/dsh-desktop",
   "main": "lib/main.js"
   ```

   The fork does this deliberately. `C:\code\deepseek-harness\apps\desktop\src\branding.ts:9-11`:

   ```ts
   * Keep the package name (`@deepseek-ai/dsh-desktop`) and the in-app document
   * scheme (`dsh-app`, `ipc.ts`) unchanged: Electron derives `userData` from the
   * package name, so renaming it would strand every existing Huaqiu profile.
   ```

2. **The packaged fork never relocates `userData`.**
   No production call to `app.setPath('userData', ...)` or `app.setName(...)` exists in `apps\desktop\src` or in the installed `lib\main.js`. The only mechanisms that do relocate it are:
   - `scripts\installed-update-identity.mjs:22-23` (qualification/update-test builds only),
   - `scripts\dev.ts:67,88` (`--user-data-dir` for the development launcher only).

   The project's own documentation confirms the default: `apps\desktop\README.md:293` — `%APPDATA%\@deepseek-ai\dsh-desktop\desktop\settings.json` on Windows, and "`DSH_HOME` does not relocate this file."

3. **Electron scopes the single-instance lock to `userData`.**
   `C:\code\deepseek-harness\apps\desktop\src\single-instance.ts:16-26`:

   ```ts
   export function claimDesktopSingleInstance(application, focusOwner): boolean {
     if (!application.requestSingleInstanceLock()) {
       application.quit()
       return false
     }
     application.on('second-instance', focusOwner)
     return true
   }
   ```

   `C:\code\deepseek-harness\apps\desktop\src\main.ts:1514-1516`:

   ```ts
   const ownsDesktopInstance = claimDesktopSingleInstance(app, () => { focusPrimaryWindow() })

   if (ownsDesktopInstance) void app.whenReady().then(main).catch(...)
   ```

   The claim is unconditional, happens at module load, and `app.whenReady().then(main)` is gated on it. A losing process quits **before** `main()` runs — no fatal dialog, no window, no useful log message.

4. **Both installed builds contain the identical lock implementation.**
   The extracted `lib\main.js` of both `app.asar` files contains the same `claimDesktopSingleInstance()` body (`if (!application.requestSingleInstanceLock()) { application.quit(); return false; }`).

5. **The `second-instance` handler hides the failure further.**
   `apps\desktop\src\main.ts:1383-1397,1399-1404` routes later launches to `focusPrimaryWindow()` (and also handles `huaqiu://open` / legacy `dsh://open`). If a user clicks the other product's icon while one app is running, the OS-level launch may appear to do nothing except bring the existing window forward, or exit with no visible trace.

**Conclusion:** first starter wins the shared `userData` lock; the other product is terminated by its own startup guard. That is exactly the reported "only either one" behavior.

---

## 4. Alternatives considered and ruled out

| Candidate cause | Verdict | Evidence |
|---|---|---|
| Different `appId` (`com.deepseek.dsh` vs `com.huaqiu.hardware-engineering`) | Not the cause | Electron's instance lock on Windows is keyed by `userData`, not Windows app ID; the appIds are in fact different in both manifests. |
| Protocol handler hijacking | Not the cause here | Registry shows `dsh\shell\open\command` → official exe and `huaqiu\shell\open\command` → Huaqiu exe. The fork still *answers* legacy `dsh://open` internally (`branding.ts:24`, `main.ts:1403`), but that only focuses a window; it does not gate startup. |
| Shared `DSH_HOME` / profiles | Not the cause | Fork calls `applyProductHome(process.env, app.getPath('home'))` at `main.ts:381-385`, resolving to `~/.huaqiu-eda`; installed official build has no such call and uses `~/.dsh`. Live state confirms `~/.huaqiu-eda` exists and `~/.dsh` does not. Separate profile locks would not block the Electron shell. |
| Fixed TCP port collision | Not the cause for the desktop apps | Packaged Host is started with `--port 0` (ephemeral) in `apps\desktop-host\src\index.ts:31-36`. The `3080` force-kill is in the **dev** launchers only (see §5). |
| Same install directory / uninstall key | Not the cause | Distinct install directories and distinct per-user uninstall registry keys were confirmed. |
| Executable file lock / antivirus | Not indicated | Both exes are readable files; the loser exits before `main()` rather than failing to start. |

---

## 5. Secondary conflicts worth fixing in the same decision

These do not cause the either/or launch, but they affect coexistence and should be included in the fix scope:

1. **Shared shell preferences.** `settings.json`, `keybindings.json`, locale cache, plugin-operation journals, update state, and Chromium session/cache under the shared `userData` are written by both products. Even with separate installers, one product can read or overwrite the other's preferences and update state.

2. **Uninstaller data deletion risk.** `apps\desktop\installer\uninstall.nsh:26-33` removes `$APPDATA\${PRODUCT_FILENAME}` and, when defined, `$APPDATA\${APP_PACKAGE_NAME}`. Because the fork keeps the upstream package name, the generated defines must be verified: if `APP_PACKAGE_NAME` resolves to `@deepseek-ai\dsh-desktop`, uninstalling either product can delete state belonging to both. Confirm the generated NSH defines in `apps\desktop\.desktop-build\targets\win-x64\installer-ui` before release.

3. **Development launcher kills port 3080.** `C:\code\dsh-pcb-eda\scripts\launch-dsh.mjs:28,77-107,182-183` and `launch-dsh-standalone.mjs:36,72-101,228-229` run `taskkill /F /PID` against any listener on port 3080. This can kill an unrelated official `dsh web` dev server; it is not a packaged-app conflict.

4. **Dev-loop home inconsistency.** `launch-dsh-standalone.mjs:118-122` defaults to `~/.dsh`, while the packaged product intentionally uses `~/.huaqiu-eda`. A developer running the standalone launcher can pollute the official home with `@huaqiu/*` linked plugins. Git history shows commit `e16cda5` reverted the `.huaqiu-eda` default.

5. **CLI command name collision.** Both products register a `dsh` command in the user PATH (`apps\desktop\README.md:61-67`); whichever is installed last owns the name. Consumers can mitigate by invoking the full path, but a product-specific command name would be cleaner.

---

## 6. Fix options and recommendation

### Option A — Isolate the Huaqiu Electron profile via `app.setPath` (recommended)

**Change:** in the packaged Huaqiu build, set a product-specific `userData` root before anything reads it and before the lock claim:

```ts
// bootstrap, imported as the first static import of apps/desktop/src/main.ts
const root = join(app.getPath('appData'), '@huaqiu', 'dsh-desktop')
app.setPath('userData', root)
app.setPath('sessionData', root)
```

Suggested path: `%APPDATA%\@huaqiu\dsh-desktop` (Windows) / `~/Library/Application Support/@huaqiu/dsh-desktop` (macOS). Following the existing pattern in `scripts\installed-update-identity.mjs:19-25`, `mkdirSync(root, { recursive: true })` before setting the paths.

Implementation constraints:

- Must execute **before** `main.ts:1514` claims the lock. ESM static imports execute before the importing module's body, so put this in a dedicated bootstrap module imported first; do not rely on statements placed after other imports in `main.ts`.
- Keep the in-app `dsh-app` scheme (`src\ipc.ts:123-124`) unchanged; it is unrelated to `userData`.
- One-time migration for existing users: copy `desktop/settings.json`, `keybindings.json`, `desktop/locale-cache`, `plugin-operations`, and `background-close-confirmed` from the old `@deepseek-ai\dsh-desktop` root into the new root, guarded by a marker file. **Do not delete the old directory** — it belongs to the official app. Decide explicitly whether to carry over Chromium caches/session data (usually no) and update preferences (usually yes).
- Update `installer\uninstall.nsh` so the Huaqiu uninstaller removes only the Huaqiu `userData` directory, and verify the generated `APP_PACKAGE_NAME` / `PRODUCT_FILENAME` defines.
- Add tests: (a) two packaged identities with different `userData` roots both start; (b) two launches of the *same* identity still collapse to one owner and focus its window; (c) one-time migration preserves settings and runs once.

**Pros:** smallest blast radius; preserves the deliberate package-name decision and its rationale; no changes to protocol handlers, updater feeds, or profile format; makes true side-by-side running possible.
**Cons:** requires a one-time migration and a fresh release; cached UI/session state is not carried over unless explicitly copied.

### Option B — Rename the package to `@huaqiu/dsh-desktop`

Electron would then derive a different `userData` root automatically.

**Pros:** no explicit `setPath` bootstrap; the identity is visible in the manifest.
**Cons:** directly contradicts `branding.ts:9-11` ("renaming it would strand every existing Huaqiu profile"); requires auditing updater cache naming, snapshots, tests, release gates, and any code that assumes the upstream package name. Same migration problem as Option A, with a wider change surface. Not recommended unless a clean-break release is acceptable.

### Option C — Remove or weaken the single-instance lock in the Huaqiu build

**Pros:** both products could open windows even with a shared profile.
**Cons:** unsafe on its own: both instances would write the same settings, locale cache, plugin-operation journals, and update state; profile operations use a PID lock under `DSH_HOME` (`src\project-manager.ts:98-135`) that was designed for one shell. It also changes intended product behavior (later launch should focus the owner). Only consider **in combination with Option A** if multiple simultaneous Huaqiu windows are a product requirement.

### Option D — User-side workaround only

Launch one product with `--user-data-dir=<different path>` (the dev launcher already does this via `DSH_DESKTOP_USER_DATA_DIR`, `scripts\dev.ts:67,88`). Useful for immediate validation, not a shippable fix for installed applications.

### Recommendation

Approve **Option A**. If the requirement is merely "uninstall one and install the other", the same `userData` isolation is still needed to avoid cross-product preference writes and uninstaller data loss. Option C alone should be rejected.

---

## 7. Verification plan after the fix

1. Install both products side by side; confirm distinct uninstall keys and protocol handlers remain.
2. Start the Huaqiu app, then start the official app. Both must remain running with two independent windows.
3. Inspect `Get-CimInstance Win32_Process` command lines: each product's child processes must show a different `--user-data-dir`.
4. Start the Huaqiu app a second time: the existing Huaqiu window must be focused, and no second Huaqiu main process must remain.
5. Change a setting in each product independently; confirm each `userData\desktop\settings.json` changes only in its own directory.
6. Uninstall the Huaqiu app; confirm the official app's `%APPDATA%\@deepseek-ai\dsh-desktop` contents are untouched.

---

## 8. Evidence appendix

### Extracted installed manifests (abridged)

```text
official app.asar package.json:
  name                    @deepseek-ai/dsh-desktop
  version                 0.2.2-rc.5
  author                  Hangzhou DeepSeek Artificial Intelligence Co., Ltd.
  dshDesktopAppId         com.deepseek.dsh

fork app.asar package.json:
  name                    @deepseek-ai/dsh-desktop
  version                 0.2.2-rc.1
  author                  Huaqiu Electronics
  dshDesktopAppId         com.huaqiu.hardware-engineering
```

### Installed `lib\main.js` patterns

```text
official:  requestSingleInstanceLock()) { ... application.quit(); ... }
official:  setAsDefaultProtocolClient("dsh")
fork:      requestSingleInstanceLock()) { ... application.quit(); ... }
fork:      DESKTOP_PROTOCOL_SCHEME = "huaqiu";
fork:      applyProductHome(process.env, app.getPath("home"));
```

### Source references

- `C:\code\deepseek-harness\apps\desktop\src\single-instance.ts:16-26` — lock claim and quit.
- `C:\code\deepseek-harness\apps\desktop\src\main.ts:1514-1516` — unconditional claim at module load.
- `C:\code\deepseek-harness\apps\desktop\src\main.ts:1383-1404` — `second-instance` focus and protocol handling.
- `C:\code\deepseek-harness\apps\desktop\src\branding.ts:9-24` — reason the package name was kept; `huaqiu` and legacy `dsh` schemes.
- `C:\code\deepseek-harness\apps\desktop\README.md:293` — default `userData` path; `DSH_HOME` does not relocate it.
- `C:\code\deepseek-harness\apps\desktop\docs\diagnostics\README.md:46` — single-instance lock is isolated by `userData`.
- `C:\code\deepseek-harness\apps\desktop\scripts\installed-update-identity.mjs:19-25` — existing precedent for isolating identity via `app.setPath`.
- `C:\code\deepseek-harness\apps\desktop\scripts\dev.ts:67,88` — dev-only `--user-data-dir`.
- `C:\code\deepseek-harness\packages\util\home-paths\src\index.ts:124-154` — `~/.huaqiu-eda` separation.
- `C:\code\dsh-pcb-eda\scripts\launch-dsh.mjs:28,77-107` and `launch-dsh-standalone.mjs:36,72-101,118-122` — dev-loop port kill and home inconsistency.

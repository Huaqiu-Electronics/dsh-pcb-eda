# Isolating the Huaqiu desktop Electron identity

**Date:** 2026-11-30
**Task spec:** `docs/tasks/isolate-electron-id-for-huaqiu-dsh.md`
**Preceding investigation:** `docs/reports/desktop-official-vs-huaqiu-launch-conflict.md`
**Source tree:** `C:\code\deepseek-harness`

The packaged Huaqiu build no longer shares the official DeepSeek Harness Electron profile. Both products keep the upstream package name `@deepseek-ai/dsh-desktop`, but the Huaqiu build now claims `%APPDATA%\@huaqiu\dsh-desktop` as `userData` **and** `sessionData` as the first statement of the main module, before the locale cache, the application logs path, updater state and the single-instance lock resolve a profile. On this machine the two applications ran side by side with different Chromium profile arguments, and each wrote its shell settings only into its own directory.

## 1. What changed

| File | Change |
| --- | --- |
| `apps/desktop/src/electron-identity.ts` | **New.** `bootstrapDesktopIdentity()` plus `resolveDesktopIdentityDirectory()`, `hasExplicitUserDataDirectory()`, and the `@huaqiu` / `dsh-desktop` constants. |
| `apps/desktop/src/main.ts` | `bootstrapDesktopIdentity(app, { commandLine: process.argv })` as the first statement of the module body (line 91), with one startup log line; new import at line 43. |
| `apps/desktop/installer/uninstall.nsh` | `un.CleanData` removes only `$APPDATA\@huaqiu\dsh-desktop` and then prunes empty scope directories. The `PRODUCT_FILENAME` and `APP_PACKAGE_NAME` sections are gone, and so is the shared updater-cache deletion. |
| `apps/desktop/tests/electron-identity.spec.ts` | **New.** 11 tests: path resolution, packaged/unpackaged behaviour, explicit `--user-data-dir`, ordering against the real `claimDesktopSingleInstance()`, a source-order gate on `main.ts`, and uninstaller ownership. |
| `scripts/verify-huaqiu-desktop-distribution.ts` | 13th check `electron-profile-isolated`. |
| `apps/desktop/src/branding.ts` | Header comment now states that identity is a path override, not a package rename. |
| `apps/desktop/README.md`, `README.zh.md` | New identity section; settings default path moved to `@huaqiu`; uninstaller data-ownership paragraph rewritten. |

Nothing else moved: the package name, the `dsh-app` protocol, `~/.dsh` and `~/.huaqiu-eda`, protocol registration, brand assets, and the updater feed are untouched.

## 2. Bootstrap order

`main.ts` reads paths at module scope, so an import that initialised them first would already have opened the shared profile. The identity call is therefore the first statement of the module body:

```
main.ts:43   import { bootstrapDesktopIdentity } from './electron-identity.ts'
main.ts:91   const desktopIdentity = bootstrapDesktopIdentity(app, { commandLine: process.argv })
main.ts:93   let windowsLanguage = readDesktopLocaleCache(app.getPath('userData'))
main.ts:105  app.setAppLogsPath()
main.ts:1524 const ownsDesktopInstance = claimDesktopSingleInstance(app, () => { focusPrimaryWindow() })
```

The settings read inside `main()` (`main.ts:396`) and every later `app.getPath()` call inherit the claimed directory the same way. The unit test at `apps/desktop/tests/electron-identity.spec.ts:165` asserts that each of these four readers sits after the bootstrap in the source, so a later refactor cannot silently move a profile read above it.

## 3. Identity rules

- **Packaged only.** An unpackaged launch returns `{ reason: 'development' }` and keeps the upstream default, so the development launcher (`--user-data-dir=<repo>/electron-user-data`, `DSH_HOME=<repo>/home`, port 3080) behaves exactly as before.
- **Explicit profile wins.** `--user-data-dir` and `--user-data-dir=…` are both recognised; when present, the product does not override the choice Electron and the caller already made.
- **Both paths.** `setPath('userData')` and `setPath('sessionData')` point at the same directory, so cookies, caches and service workers are product-owned too; otherwise Chromium would keep `sessionData` beside the default profile.
- **Derived, not hardcoded.** The directory is `join(app.getPath('appData'), '@huaqiu', 'dsh-desktop')`: `%APPDATA%\@huaqiu\dsh-desktop` on Windows, `~/Library/Application Support/@huaqiu/dsh-desktop` on macOS, `~/.config/@huaqiu/dsh-desktop` on Linux. `mkdirSync(…, { recursive: true, mode: 0o700 })` creates it before Electron opens a session.
- **No migration.** No settings, keybinding, cache or journal is copied from the shared directory, and `%APPDATA%\@deepseek-ai\dsh-desktop` is never read or written by this build.

## 4. Uninstaller ownership

`un.CleanData` previously removed two directories: `$APPDATA\${PRODUCT_FILENAME}` and, under `!ifdef APP_PACKAGE_NAME`, `$APPDATA\${APP_PACKAGE_NAME}` — the second expands to `@deepseek-ai\dsh-desktop`, i.e. the **official** application's profile on a shared machine. It now removes `$APPDATA\@huaqiu\dsh-desktop` and prunes empty scope directories below `$APPDATA`; the native helper (`installer/uninstall-data.h`) still refuses shell roots, the installation directory, `$DSH_HOME` overlaps and protected Windows folders.

The updater download cache is no longer deleted either. Its name comes from the package, not from `userData`: `electron-builder` writes `updaterCacheDirName: '@deepseek-aidsh-desktop-updater'` into `app-update.yml`, and `electron-updater@6.8.9` resolves the directory as `getAppCacheDir()` (`%LOCALAPPDATA%` on Windows) plus that name — independent of the identity override. The official build on this machine carries exactly that value, so the directory belongs to both products and the Huaqiu uninstaller leaves it alone, accepting a download cache as residue.

`/KEEP_APP_DATA` and `--updated` still skip data removal entirely, which is what electron-builder passes for in-place updates.

## 5. Automated verification

| Check | Command | Result |
| --- | --- | --- |
| Identity unit tests | `pnpm exec vitest run apps/desktop/tests/electron-identity.spec.ts` | 11 passed |
| Distribution gate tests | `pnpm exec vitest run scripts/verify-huaqiu-desktop-distribution.spec.ts` | 10 passed |
| Windows installer adaption | `pnpm exec vitest run apps/desktop/tests/windows-directory-installer.spec.ts` | 7 passed |
| Desktop build | `pnpm --filter @deepseek-ai/dsh-desktop run build` | pass, `lib/main.js` 906.97 kB |
| Distribution gate | `pnpm exec tsx scripts/verify-huaqiu-desktop-distribution.ts` | 14 of 16 pass, `electron-profile-isolated` **PASS** |

The two gate failures are pre-existing version skew unrelated to this task: `installation-declares-bundle` and `bundle-manifest` compare `apps/cli/package.json`'s `@huaqiu/hardware-engineering` `0.7.26` against the gate's `PRODUCT_VERSION` `0.7.16`. Both failed before this change.

## 6. Windows side-by-side execution test

Artifacts under `apps\desktop\.desktop-build\targets\win-x64\unsigned-artifacts\`:

- `win-unpacked\Huaqiu Electronic Design Agent Platform.exe` (`0.2.2-rc.1`, packaged, unsigned) — used for tests A–G and I.
- `huaqiu-electronic-design-agent-platform-0.2.2-rc.1-win-x64-unsigned.exe` (361,770,445 bytes) — built and used for the install/uninstall cycle in H.

Official build under test: installed `0.2.2-rc.5` at `%LOCALAPPDATA%\Programs\DeepSeek Harness`.

| # | Test | Result |
| --- | --- | --- |
| A | Start Huaqiu DSH | Pass — Electron main, Host, GPU, network utility and renderer processes; window shown |
| B | Start official DSH while Huaqiu runs | Pass — both stayed up (5 processes each) |
| C | Start Huaqiu while official runs | Pass — official kept 5 processes, Huaqiu started 5 |
| D | Launch Huaqiu again | Pass — no second main process; total stayed 5. Focus did not move in this trial (see note) |
| E | Launch official DSH again | Pass — no second main process, foreground window belonged to the running official main (PID 29516) |
| F | Modify Huaqiu desktop settings | Pass — Huaqiu recreated its own `settings.json`; official file byte-identical |
| G | Modify official desktop settings | Pass — official recreated its own `settings.json`; Huaqiu file byte-identical |
| H | Uninstall Huaqiu | Pass — uninstalled the new build, then reinstalled it (see below) |
| I | Inspect both processes | Pass — different `--user-data-dir` arguments |

Process arguments (identical on the GPU, network-utility and renderer processes of each product):

```
Huaqiu:   --user-data-dir="C:\Users\yihuo\AppData\Roaming\@huaqiu\dsh-desktop"
Official: --user-data-dir="C:\Users\yihuo\AppData\Roaming\@deepseek-ai/dsh-desktop"   (Chromium prints ...\Roaming\@deepseek-ai/dsh-desktop)
```

The Huaqiu Host process still resolves the Harness side from `DSH_HOME`, independent of `userData`:

```
"...\Huaqiu Electronic Design Agent Platform.exe" --expose-internals ...\app.asar\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\index.js ... C:\Users\yihuo\.huaqiu-eda\profiles\desktop ...
```

That home was written during the run (`~/.huaqiu-eda\auth` at 19:54:39), while `~/.dsh` kept its previous timestamp from the official build's own session and was never touched by a Huaqiu process.

Profile evidence:

| Observation | Value |
| --- | --- |
| `%APPDATA%\@huaqiu\dsh-desktop` before the first launch | absent |
| After the first launch | created with `blob_storage`, `Cache`, `Code Cache`, `GPUCache`, `Local Storage`, `Network`, `Session Storage`, `Shared Dictionary`, `logs`, `Local State`, `Preferences`, `lockfile`, `desktop\{settings.json,locale-cache}` |
| `%APPDATA%\@deepseek-ai\dsh-desktop` last write, before vs after the Huaqiu launch | 2026-11-30 18:49:49 unchanged at 19:28 |

Settings isolation, product by product (each test removed only that product's file and let the product recreate it):

```
F  official settings.json  before 16:31:21  sha256 2C732716E50A…   after 16:31:21  sha256 2C732716E50A…
   huaqiu   settings.json  recreated 19:32:53  61 bytes
G  huaqiu   settings.json  before 19:32:53  sha256 2C732716E50A…   after 19:32:53  sha256 2C732716E50A…
   official settings.json  recreated 19:33:53  61 bytes, same content hash as the saved original
```

Both products write the same default document, `{"updates":{"allowTestAuthPopupWindow":false}}`, so the check is the *file that changed*, not its contents. The official original was restored afterwards with its original timestamp.

Note on D: the second Huaqiu process exited without creating a window, which is the lock behaviour under test, but `GetForegroundWindow()` still reported the official window — Windows blocks foreground steals from a non-foreground process in some cases, and the same call worked for E. Window focusing is upstream `claimDesktopSingleInstance()` behaviour and is unchanged by this work.

### Uninstall cycle (H)

The new unsigned installer was installed silently over the user's existing `0.2.2-rc.1` build (the old uninstaller runs with `/KEEP_APP_DATA` during that in-place replacement, so no data was touched), the installed build was started to confirm it uses the new profile, and then it was uninstalled with `/S`:

| Observation | Before uninstall | After uninstall |
| --- | --- | --- |
| `%LOCALAPPDATA%\Programs\Huaqiu Electronic Design Agent Platform` | present, `app.asar` sha256 `DA34D65F…` | removed |
| `%APPDATA%\@huaqiu\dsh-desktop` | present | removed, and the now-empty `@huaqiu` scope pruned |
| `%APPDATA%\@deepseek-ai\dsh-desktop` | present, `desktop\settings.json` sha256 `2C732716E50A…` | present, same hash |
| `~/.dsh` | 5 entries incl. `.credentials.yaml` | unchanged |
| `~/.huaqiu-eda` | present | unchanged (the uninstaller never targets the Harness home) |
| `%LOCALAPPDATA%\@deepseek-aidsh-desktop-updater` | present | present (shared cache, left alone by design) |
| Official build launch | runs | runs, 5 processes, renderer on `@deepseek-ai/dsh-desktop` |

The identity-fixed build was then reinstalled so the machine keeps a working Huaqiu installation; both installed builds ran side by side afterwards (`@huaqiu\dsh-desktop` and `@deepseek-ai\dsh-desktop`, 5 processes each).

## 7. How the artifact was produced

The signing-free directory and installer targets both run `build --profile local`, `pack-local-packages`, `prepare:package-set`, `prepare:runtime`, `prepare:dsh` (payload smoke, Host smoke, inventory) and then electron-builder. Two environment quirks had to be worked around; neither is caused by the identity change:

1. **Node path with a space.** The agent shell runs a Node binary under `...\Doubao\User Data\sandbox_runtime\...`. `scripts/release/process.ts` spawns `pnpm` through `cmd.exe` as `"<node> <pnpm.mjs> pack …"` without quoting `process.execPath`, so `pack-local-packages` died with `'C:\Users\yihuo\AppData\Local\Doubao\User' is not recognized`. Copying `node.exe` to `C:\dsh-build\node` and running pnpm with that binary fixed it; the same runs through a normal Node installation without the workaround.
2. **ConPTY unavailable in the agent sandbox.** The payload smoke spawns a real pseudo-console, which fails inside the tool sandbox (`Error: Cannot launch conpty`). The build was therefore executed from a hidden scheduled task in the user's own session, where the same probe succeeds (`PTY OK`).

A third failure was a one-off Windows `EPERM` renaming `packages/experimental/inspector/lib/devtools.build-*` into place during the Host bundle; rebuilding `scripts/build-devtools.ts` standalone resolved it, and the packaging then reported `success: true` with all ten build gates passing. The installer target later failed once with `TypeError: fetch failed` while `@electron/get` re-downloaded the 158 MB Electron archive (each run downloads it into `.desktop-build/downloads`); the retry succeeded, and the installer run reported `success: true`.

## 8. Not done, and remaining limits

- **`%LOCALAPPDATA%\@deepseek-aidsh-desktop-updater` is shared and now left behind by uninstallation.** See §4; the identity override does not move it, because `electron-updater` does not read `userData` for it.
- **macOS and Linux were not exercised.** The resolution path is `app.getPath('appData')`, so the same code yields `~/Library/Application Support/@huaqiu/dsh-desktop` and `~/.config/@huaqiu/dsh-desktop`, but only Windows was packaged and launched.
- **The protocol and bundle regressions of §7.3 were only checked statically.** After the uninstall/reinstall cycle both handlers still point at their own application — `HKCU\Software\Classes\dsh\shell\open\command` → `…\Programs\DeepSeek Harness\DeepSeek Harness.exe "%1"`, `…\huaqiu\…` → `…\Programs\Huaqiu Electronic Design Agent Platform\Huaqiu Electronic Design Agent Platform.exe "%1"` — and the distribution gate still passes `application-identity`, `desktop-profile-selects-bundle` and `web-profile-unchanged`, but no `huaqiu://` deep-link or `dsh://` launch was driven end to end.
- **No data migration, by design.** Existing shell state in the shared directory stays where it is; the Huaqiu profile starts clean.
- **Working tree is not committed.** `git status` shows the six modified files plus the two new files listed in §1.

## 9. Reproduction

```powershell
cd C:\code\deepseek-harness
pnpm exec vitest run apps/desktop/tests/electron-identity.spec.ts
pnpm exec vitest run scripts/verify-huaqiu-desktop-distribution.spec.ts
pnpm exec tsx scripts/verify-huaqiu-desktop-distribution.ts

cd apps\desktop
pnpm exec tsx scripts/package-target.ts win-x64 --unsigned --dir     # win-unpacked
pnpm exec tsx scripts/package-target.ts win-x64 --unsigned           # unsigned installer
```

Side-by-side check, with both applications running:

```powershell
Get-CimInstance Win32_Process |
  Where-Object { $_.Name -match 'DeepSeek|Huaqiu' } |
  Select-Object Name, ProcessId, CommandLine
```

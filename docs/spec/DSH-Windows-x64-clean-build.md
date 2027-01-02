# Build DSH Desktop on a clean Windows x64 PC

Use this guide for the Huaqiu fork's `hq/desktop` candidate. Run both commands from the **Harness repository root**. The `dsh-pcb-eda` checkout owns the plugins and this guide. Its pnpm version and build scripts are different.

- `pnpm run build` compiles the Harness workspace and builds the Windows Computer Use helpers. Stop after step 4 if you only need source output.
- `pnpm run package:desktop:win:x64:unsigned` runs a complete local build, assembles the private Desktop Host and npm dependencies, builds the installer and smokes the packaged runtime. Follow steps 1–6 for the installer.

This procedure targets `dsh-v0.4.0-rc.2` with `@huaqiu/hardware-engineering@0.9.11-rc.1`. The [migration plan](DSH-fork-sync-boundaries-plan-and-anti-conflict-patterns.md) tracks the tested commits and remaining release checks. A local unsigned installer needs no signing token, publication credentials, cloud API key or separate plugin checkout.

## 1. Prepare the PC

Use native Windows x64 and PowerShell 7. Keep the checkout and caches on a local NTFS drive. Use short paths such as `C:\code\dsh` and `C:\code\dsh-cache`. Avoid synchronized folders, a WSL checkout and a workspace copied with `node_modules`. Allow several tens of GB for the checkout, npm stores, build outputs, temporary directories and the installer.

| Install | What to select |
| --- | --- |
| Git for Windows | Git 2.26 or newer, with Git on PATH. Windows `tar.exe` must also be available. |
| PowerShell | PowerShell 7.4 or newer with `pwsh.exe` and `Get-AuthenticodeSignature`. Use a new terminal after installation. |
| Node.js | Windows x64 **24.22.3** with npm. Keep TypeScript stripping enabled. The Harness also supports newer 24.x and 26.13.1 or newer. Use the tested version for this procedure. |
| pnpm | **11.28.5** from the Harness root `packageManager`. Use Corepack if available or the local npm installation below. |
| .NET | **.NET 10 SDK** x64. The tested SDK was 10.0.405. The Windows helpers target .NET Framework 4.8 and restore reference assemblies from NuGet. |
| Visual Studio | Visual Studio Community or Build Tools with **Desktop development with C++**, MSVC x64/x86 tools, a Windows SDK and `vswhere.exe`. The installer compiles an x86 DLL even for x64. The tested machine used VS 2026 Community with MSVC 14.51. |
| Python | Python 3 x64 on PATH for node-gyp. The tested host used Python 3.13.11. The installer separately downloads its own pinned Python and KiCad packages. |

The first run needs HTTPS access to npm, NuGet, nodejs.org, GitHub Releases and release assets, and the Python package sources used by `scripts/primary-runtime/`. A corporate mirror must serve the pinned prereleases and exact archive bytes. Check the proxy and trust configuration for **Node, .NET and Git** separately. A successful browser download alone does not verify those clients.

Open `pwsh` and check the tools. Run the command blocks in order in the same session. The native command error setting stops the sequence when a command returns a nonzero exit code.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
New-Item -ItemType Directory -Path C:\code -Force | Out-Null
Set-Location C:\code
Get-Command git,tar,pwsh,node,npm,python,dotnet | Select-Object Name,Source
git --version
$PSVersionTable.PSVersion
Get-Command Get-AuthenticodeSignature
node -p "process.version + ' ' + process.platform + ' ' + process.arch"
python --version
dotnet --list-sdks
dotnet --version
dotnet nuget list source --format short
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
& $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
```

Expect `v24.22.3 win32 x64`, a 10.x SDK, an enabled NuGet source and a Visual Studio installation path. If `python` resolves to a Store alias, install CPython and set `$env:PYTHON` to the absolute path to `python.exe`. If `dotnet --list-sdks` prints nothing or `dotnet --version` reports `No .NET SDKs were found`, the machine has only the .NET runtime; install the SDK machine-wide as described in [The host has only the .NET runtime](#the-host-has-only-the-net-runtime). A runtime alone cannot compile the helpers. If the NuGet source list is empty and your network permits the public feed, run `dotnet nuget add source https://api.nuget.org/v3/index.json -n nuget.org`.

## 2. Obtain the exact Harness source

The Huaqiu fork now has `hq/desktop`. Check the [branch policy](DSH-fork-sync-boundaries-plan-and-anti-conflict-patterns.md#branch-retention-and-publishing) and use a new, empty destination. With access to the fork, set `$source` to `git@github.com:Huaqiu-Electronics/deepseek-harness.git` and run `git ls-remote --heads $source refs/heads/hq/desktop` before cloning. A Git bundle also works for a machine without GitHub access.

**From a machine that already has the candidate**, create a portable Git bundle. The source checkout can be on another branch because the command names `hq/desktop` explicitly.

```powershell
git -C C:\code\deepseek-harness rev-parse hq/desktop
git -C C:\code\deepseek-harness bundle create C:\code\hq-desktop.bundle hq/desktop
git -C C:\code\deepseek-harness bundle verify C:\code\hq-desktop.bundle
```

Transfer the bundle to the clean PC if using one. Set `$source` to the chosen source. The example uses the bundle path.

```powershell
$source = 'C:\code\hq-desktop.bundle'
git clone -c core.longpaths=true --single-branch --branch hq/desktop $source C:\code\dsh
Set-Location C:\code\dsh
git status -sb
git rev-parse HEAD
node -p "require('./package.json').packageManager"
node -p "require('./apps/desktop/package.json').devDependencies['@huaqiu/hardware-engineering']"
```

The guide was checked against `a10a378632bd140a2c5c7b168cead8b58cc729a4`. The previous unsigned installer used `9f3257dfb2`. Only `PATCHES.yaml` changed between those revisions. For a later revision, check the new pins before using this guide. If the scripts are missing, confirm the checkout and branch first.

## 3. Select pnpm and prepare a clean shell

Use one pnpm installation. With Corepack available, run `corepack enable` and `pnpm --version` in the Harness checkout. Alternatively install the pinned CLI into a separate tool directory with npm. If PowerShell blocks the npm-generated `pnpm.ps1` shim, use `pnpm.cmd` in the commands below.

```powershell
$tools = 'C:\code\dsh-tools'
npm install --prefix $tools --no-save pnpm@11.28.5
$env:Path = (Join-Path $tools 'node_modules\.bin') + ';' + $env:Path
```

In the same PowerShell session, check the effective versions and set the build limits. Keep these settings for the rest of the run. Reapply them in a new terminal.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location C:\code\dsh
Get-Command node,pnpm -All | Select-Object Name,Source
if ((node -p 'process.version') -ne 'v24.22.3') { throw 'Select Node 24.22.3' }
if ((pnpm --version) -ne '11.28.5') { throw 'Select pnpm 11.28.5' }
if ((dotnet --version) -notmatch '^10\.') { throw 'Select the .NET 10 SDK' }
$env:DSH_GATE_CONCURRENCY = '2'
$env:DSH_DESKTOP_PACKAGE_CACHE_DIR = 'C:\code\dsh-cache'
$env:electron_config_cache = Join-Path $env:DSH_DESKTOP_PACKAGE_CACHE_DIR 'downloads'
$logs = 'C:\code\dsh-logs'
New-Item -ItemType Directory -Path $logs,$env:electron_config_cache -Force | Out-Null
pnpm store path
npm view '@huaqiu/hardware-engineering@0.9.11-rc.1' version --registry=https://registry.npmjs.org/
```

Use the exact prerelease. The npm default tag may resolve a different version. The workspace store printed by `pnpm store path` and the Desktop runtime store under `dsh-cache\pnpm-store` serve different installs. Keep the cache outside the checkout. The package builder also uses `downloads` for Electron and the primary runtime.

For the tested VS 2026 toolchain, add the following **in this shell**. It addresses `STL1011` in the C++17 app-cast helper. On other toolchains use it only if that diagnostic appears.

```powershell
$env:CL = '/D_SILENCE_EXPERIMENTAL_COROUTINE_DEPRECATION_WARNINGS'
```

## 4. Install and build

Use the committed lockfile and workspace allowlist. Keep the default lifecycle scripts enabled. Do not set `DSH_SKIP_CUA_HELPER_BUILD`, `NODE_OPTIONS=--no-experimental-strip-types` or an official build profile for this run.

```powershell
pnpm install --frozen-lockfile *> "$logs\install.log"
Get-Content "$logs\install.log" -Tail 6
pnpm run build *> "$logs\build.log"
Get-Content "$logs\build.log" -Tail 10
git status -sb
```

For live progress, use `Get-Content C:\code\dsh-logs\build.log -Tail 20 -Wait` in another terminal. The tested run ended with `12 passed, 0 failed, 0 skipped` and staged the CLI documentation. Warnings about incompatible macOS or Linux packages on Windows are expected. If a command fails, inspect its log before proceeding. The [troubleshooting section](#troubleshooting) covers the common failures.

## 5. Configure unsigned Windows packaging

The Windows packager requires an application ID and a mandatory update policy even in unsigned mode. Use a **test preset** outside the checkout. Obtain the real test policy origin and permitted login origin from the product owner. Each must be an HTTPS origin with no path, query, fragment or credentials. The packager validates the configuration's shape. A working service is required to exercise policy and login in the installed app.

```powershell
$env:DSH_PACKAGING_CONFIG_DIR = 'C:\code\dsh-config'
$env:DSH_PACKAGING_PRESET = 'test'
$presets = Join-Path $env:DSH_PACKAGING_CONFIG_DIR 'presets'
New-Item -ItemType Directory -Path $presets -Force | Out-Null
$policy = Read-Host 'Test policy HTTPS origin'
$login = Read-Host 'Allowed login HTTPS origin'
$settings = @{ allowedAuthOrigins = @($login) } | ConvertTo-Json -Compress
@"
DSH_DESKTOP_APP_ID=com.huaqiu.hardware-engineering
DSH_DESKTOP_AUTO_UPDATE_ENV=test
DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN=$policy
DSH_DESKTOP_MANDATORY_UPDATE_CONFIG='$settings'
DSH_DESKTOP_NPM_REGISTRY=https://registry.npmjs.org/
"@ | Set-Content -LiteralPath (Join-Path $presets 'test.env') -Encoding utf8NoBOM
```

When `DSH_PACKAGING_PRESET` is unset, the packager reads `apps/desktop/.env.windows` instead. Use one source of settings. The preset above needs only those five public values. Do not copy a signing file or add token credentials. If using an approved npm mirror, set `DSH_DESKTOP_NPM_REGISTRY` to its HTTPS origin. The runtime installer uses its own npm configuration.

## 6. Preflight, package and verify

Run preflight first. It checks the file settings, archive tooling, PowerShell and Visual Studio. It does not restore NuGet packages, compile the helpers or download the runtime.

```powershell
pnpm run package:desktop:win:x64:unsigned --check
pnpm run package:desktop:win:x64:unsigned *> "$logs\package.log"
Get-Content "$logs\package.log" -Tail 12
```

Allow time for the cold dependency install, Electron, Python, LibreOffice and native downloads, and NSIS compression. The packaging command rebuilds with the local profile, packs the DSH and Desktop Host tarballs, resolves the production lock and runs smoke checks before and after Electron assembly. Keep the terminal open until the command exits successfully. An EXE can exist before the final smoke checks finish.

```powershell
$target = 'apps\desktop\.desktop-build\targets\win-x64'
$out = Join-Path $target 'unsigned-artifacts'
$installer = Join-Path $out 'huaqiu-electronic-design-agent-platform-0.4.0-rc.2-win-x64-unsigned.exe'
Get-Item -LiteralPath $installer | Select-Object FullName,Length
Get-FileHash -LiteralPath $installer -Algorithm SHA256
Get-Content "$target\runtime\versions.json"
Get-Content "$target\native-tools\win32-x64\manifest.json"
Get-ChildItem "$out\win-unpacked\resources\native\win32-host"
Select-String -Path "$logs\package.log" -Pattern 'run-gates: .*passed|desktop runtime: .*passed|desktop native tools: staged'
```

Expect the Win32 addon, the native tools manifest, a blockmap beside the unsigned EXE, and passing offline plugin and Office conversion checks. The reference build used Electron 44.11.5, bundled Python 3.12.14 and KiCad Python 0.9.2. Record the new SHA-256 with the commit and tool versions. The [migration record](DSH-fork-sync-boundaries-plan-and-anti-conflict-patterns.md) contains the prior artifact hash, which is specific to that build.

## Troubleshooting

Start with the **first failed stage**. `ELIFECYCLE` usually reports an earlier failure. The package log names the run directory after `DESKTOP_PACKAGING_RECORD`. Inspect its stage logs under `apps/desktop/.desktop-build/packaging-runs/`. Redact session URLs, cookies and tokens before sharing logs.

| Symptom | Recovery |
| --- | --- |
| Missing script, engine error, wrong pnpm or TypeScript stripping disabled | Check `git rev-parse HEAD`, `Get-Command node,pnpm -All` and `node -p process.execPath`. Run from the Harness root with the pinned tools. Remove conflicting build variables in a new terminal. |
| Lockfile mismatch or missing npm prerelease | Confirm `pnpm-lock.yaml` and `pnpm-workspace.yaml` came from the same commit. Check the registry serves `0.9.11-rc.1`. Reinstall with `--frozen-lockfile`. Avoid hand-editing `node_modules` or replacing prereleases with `latest`. |
| `NU1100`, `NU1101` or `NU1301` | Check `dotnet nuget list source --format short`. Use the approved NuGet source or the locked local feed below. A TLS error requires fixing the .NET client's network or trust configuration. |
| `vswhere`, `vcvarsall`, `cl.exe`, `MSB8020` or missing Windows SDK | Modify Visual Studio to include C++ x86/x64 tools and the Windows SDK. Reopen PowerShell and rerun `--check`. The packager locates MSVC automatically. |
| `STL1011` in `windows:app-cast-helper` | Apply the session-local `CL` setting from step 3 and rerun packaging. |
| `node-gyp` cannot find Python or download headers | Verify `python --version` and `$env:PYTHON`. Check access to `https://nodejs.org/download/release/v24.22.3/`. The addon compiles against the host Node headers. |
| `cannot read .env.windows`, invalid JSON or `allowedAuthOrigins` | Reapply both preset variables in the current shell. Check `C:\code\dsh-config\presets\test.env` and the quoting in step 5. |
| Electron binary missing, timeout or checksum error | Use the pinned archive procedure below. Verify the archive before seeding the cache. |
| HQDFM download fails | Obtain the exact `HQDFM.zip` pinned by `apps/desktop/scripts/native-tools.mjs`. Set `$env:DSH_DESKTOP_HQDFM_ARCHIVE_SOURCE` to its absolute path. The packager verifies SHA-256. Check the required 7za and aria2c archives as well. |
| `Computer Use helper` gate fails with `No .NET SDKs were found` (exit `2147516571`), and the build warned that it was skipping the Computer Use animator | The `dotnet` on `PATH` is a runtime-only install. Install the .NET 10 SDK machine-wide or put a complete SDK directory ahead of `C:\Program Files\dotnet` in the build shell's `PATH`; see [The host has only the .NET runtime](#the-host-has-only-the-net-runtime). Do not use `DSH_SKIP_CUA_HELPER_BUILD` for this procedure. |
| File in use, access denied or pathname too long | Close the app and helper processes from this build. Use a short local checkout and cache path. Check free space in the checkout and `$env:TEMP`. Retry the failed command. |

### The host has only the .NET runtime

`pnpm run build` adds a `Computer Use helper` gate unconditionally on Windows x64. The gate runs `pnpm run build:native-cua` (`tsx scripts/build-native-cua.ts`), which runs `dotnet publish` on `packages/computer-use/cua-windows/native/entry/CuaWindows.csproj`. A host with only the .NET runtime — `C:\Program Files\dotnet` contains `host` and `shared` but no `sdk` directory — fails this gate before compilation with `No .NET SDKs were found` and exit code `2147516571`, and the build stops there.

The `Computer Use animator` gate behaves differently: the build probes `dotnet --version`, prints `skipping the Computer Use animator: ... the .NET SDK is not installed` when the probe fails, and continues. That warning is a symptom, not the failure; only the helper gate has no fallback. Once the SDK is on `PATH`, the animator gate runs too and the build runs its full 12 gates.

Two details make the failure easy to misread:

- The Program Files muxer resolves the SDK only next to itself. Setting `DOTNET_ROOT` to another directory does not make `C:\Program Files\dotnet\dotnet.exe` discover an SDK.
- Machine `PATH` is searched before user `PATH`, and `C:\Program Files\dotnet\` is a machine entry. Adding a per-user SDK directory (for example from `dotnet-install.ps1` with its default location) to the user `PATH` therefore does not override the runtime-only muxer.

Consequently the SDK must either live under `C:\Program Files\dotnet`, or be the first `dotnet` on the `PATH` of the shell that runs the build.

**Approach 1 — install the SDK machine-wide (permanent).** From an elevated PowerShell, install the .NET 10 SDK x64, for example:

```powershell
winget install --id Microsoft.DotNet.SDK.10 --exact --source winget
```

The official .NET 10 SDK x64 installer works as well. Open a new shell and verify before building:

```powershell
(Get-Command dotnet).Source
dotnet --list-sdks
dotnet --version
Set-Location C:\code\dsh-sync-desktop
pnpm run build
```

Expect `C:\Program Files\dotnet\dotnet.exe`, a `10.0.x [C:\Program Files\dotnet\sdk]` line, a 10.x version (not `No .NET SDKs were found`), and a build ending with `12 passed, 0 failed, 0 skipped`. After a successful build, `packages/computer-use/cua-windows/native/.build/prepared/x64/selection.json` contains `{"variant":"dev","generation":"<sha256>"}` beside the matching generation directory, not `{"variant":"skipped"}`.

**Approach 2 — prepend an existing SDK for the session (no admin, not persistent).** If a complete SDK was already extracted elsewhere (a directory containing `dotnet.exe` and `sdk\10.x`), put it first on the session `PATH`:

```powershell
$sdk = '<sdk-directory>'
$env:Path = "$sdk;$env:Path"
(Get-Command dotnet).Source
dotnet --list-sdks
Set-Location C:\code\dsh-sync-desktop
pnpm run build
```

`(Get-Command dotnet).Source` must print the SDK's `dotnet.exe`, not `C:\Program Files\dotnet\dotnet.exe`. Repeat these lines in every new terminal, or add them to the PowerShell profile. Do not move or delete the SDK directory while the build depends on it. If the host rejects the public NuGet feed, keep a complete local feed or follow [Restore Windows helpers from a local NuGet feed](#restore-windows-helpers-from-a-local-nuget-feed), because this approach alone does not change NuGet sources.

**Approach 3 — skip the helper (not for this procedure).** `DSH_SKIP_CUA_HELPER_BUILD=1` makes the helper gate record `{"variant":"skipped"}` and lets the build continue, but Computer Use then has no helper and any previously built helper selection is invalidated. Packaging expects a built helper, so use this only to build non-Computer-Use artifacts deliberately.

### Restore Windows helpers from a local NuGet feed

For a connected machine, the normal build restores automatically. If .NET cannot access the service index, use a trusted local feed of `.nupkg` files. The feed must cover the resolved versions in all three lockfiles. Check both the helper and animator, since their dependencies differ.

```powershell
$locks = @(
  'packages/computer-use/cua-windows/native/entry/packages.lock.json'
  'packages/computer-use/cua-windows/native/protocol/packages.lock.json'
  'packages/computer-use/cua-animations/native/windows/animator/packages.lock.json'
)
$packages = foreach ($file in $locks) {
  $lock = Get-Content $file -Raw | ConvertFrom-Json -AsHashtable
  foreach ($group in $lock.dependencies.Values) {
    foreach ($entry in $group.GetEnumerator()) {
      if ($entry.Value.contentHash) {
        $id = $entry.Key.ToLowerInvariant()
        $version = $entry.Value.resolved.ToLowerInvariant()
        "$id/$version/$id.$version.nupkg"
      }
    }
  }
}
$feed = 'C:\code\dsh-nuget'
New-Item -ItemType Directory -Path $feed -Force | Out-Null
foreach ($item in ($packages | Sort-Object -Unique)) {
  $dest = Join-Path $feed (Split-Path $item -Leaf)
  if (Test-Path $dest) { continue }
  curl.exe --fail --location --retry 2 --max-time 600 -o "$dest.part" "https://api.nuget.org/v3-flatcontainer/$item"
  Move-Item -LiteralPath "$dest.part" -Destination $dest
}
```

The tested revision resolves 34 distinct packages across the three lockfiles. If the PC cannot reach NuGet, run the download block on a connected checkout of the same commit and copy the feed. The remaining build still requires the other sources from step 1. Use the NuGet client to verify the lockfile content hashes. A raw SHA-512 of a signed archive can differ from the NuGet content hash.

```powershell
$feed = 'C:\code\dsh-nuget'
$env:RestoreSources = $feed
$env:NuGetAudit = 'false'
dotnet restore packages/computer-use/cua-windows/native/entry/CuaWindows.csproj --locked-mode -p:EnableWindowsTargeting=true
dotnet restore packages/computer-use/cua-animations/native/windows/animator/CuaAnimator.csproj --locked-mode -p:EnableWindowsTargeting=true
```

Keep these variables scoped to this offline build shell. The locked restore covers the protocol project through the entry project. Use the declared runtime identifiers for restore and leave the architecture-specific publish to the build scripts. If the feed is incomplete, add the missing locked package before retrying step 4.

### Seed the pinned Electron archive

After `pnpm install`, obtain `electron-v44.11.5-win32-x64.zip` from the [matching Electron release](https://github.com/electron/electron/releases/tag/v44.11.5) or an approved mirror. The workspace Electron install and Desktop preparation both use the download cache selected in step 3. For a slow link that supports HTTP ranges, download in parts and verify the assembled ZIP before use.

```powershell
$archive='C:\code\inputs\electron-v44.11.5-win32-x64.zip'
$electron = 'apps/desktop/node_modules/electron'
$checksums = Get-Content "$electron/checksums.json" -Raw | ConvertFrom-Json
$name = Split-Path $archive -Leaf
if (-not $checksums.$name -or (Get-FileHash $archive -Algorithm SHA256).Hash -ne $checksums.$name) {
    throw 'Electron SHA-256 mismatch'
}
$base = 'https://github.com/electron/electron/releases/download/v44.11.5'
$key = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData(
    [Text.Encoding]::UTF8.GetBytes($base))).ToLowerInvariant()
$cache = Join-Path $env:electron_config_cache $key
New-Item -ItemType Directory -Path $cache -Force | Out-Null
Copy-Item -LiteralPath $archive -Destination (Join-Path $cache $name)
node "$electron/install.js"
Get-Content "$electron/dist/version"
```

Expect `44.11.5`. Keep `electron_config_cache` and `DSH_DESKTOP_PACKAGE_CACHE_DIR` set while rerunning the package command. The cached archive must match the exact Electron release and architecture. A different version requires its own filename, release URL and checksum.

## Verification scope

The Windows x64 build at `9f3257dfb2` completed unsigned packaging and the packaged runtime smoke tests. A fresh clone at `a10a378632` passed `pnpm install --frozen-lockfile`, all 12 gates in `pnpm run build` and the unsigned `--check` preflight. The clone reused the machine's installed toolchain and dependency caches. That 12-gate run resolved a portable .NET 10 SDK prepended to the session `PATH`, not a machine-wide SDK; on the same host, a new terminal resolved the runtime-only `C:\Program Files\dotnet` and failed the Computer Use helper gate. Install the SDK under `C:\Program Files\dotnet` or apply the session `PATH` prepend in every build shell ([The host has only the .NET runtime](#the-host-has-only-the-net-runtime)). The locked NuGet restores and Electron cache procedure also passed. A separate clean PC and signed installation remain unverified. For the next migration steps use [dsh-fork-sync](../../.agents/skills/dsh-fork-sync/SKILL.md).

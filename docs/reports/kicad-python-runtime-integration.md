# Bundled KiCad Python IPC Runtime — Integration Report

**Scope:** `C:\code\dsh-pcb-eda` (Huaqiu DSH plugins) and `C:\code\deepseek-harness` (desktop fork, branch `desktop`)
**Task:** `docs/tasks/bundled-kicad-python-ipc-runtime.md`
**Date:** 2026-11-30
**Host:** Windows 11 x64, KiCad 10.0.7 (`C:\Users\yihuo\AppData\Local\Programs\KiCad\10.0\bin\pcbnew.exe`)

The interpreter that runs KiCad IPC is no longer something a plugin has to find. DSH Desktop now ships
`kicad-python` inside the existing bundled Python payload, proves on every start that the payload really
imports it, and publishes the result as environment (`DSH_KICAD_PYTHON` + an isolated site-packages +
a JSON capability record) before the DSH Host — and therefore before any plugin — is spawned.
`@huaqiu/dsh-kicad` was rewritten from "discover an interpreter" to "read the decision the desktop made".

Nothing is installed at runtime, no python on `PATH` is used, and `%PATH%`, the user site-packages and the
KiCad app itself are untouched.

Two corrections to the task document's assumptions, both discovered by measurement, not reading:

1. The import name is **`kipy`**, not `kicad`. `kicad-python` 0.9.2 ships exactly one top-level package
   (`kipy/`) and no `kicad` module (§10 checklist item "`import kicad` succeeds" is fulfilled by
   `import kipy`; see §2.4).
2. `kicad-python` 0.9.2 is generated against the **KiCad 10** API. It is not a version-agnostic client:
   the binding is pinned to KiCad 10, and it is deliberately *not* swapped when Toolchain Settings selects
   another KiCad version (§7.3).

The first packaged install then surfaced a **third** problem that has nothing to do with Python: the
plugin's skill scripts were packed inside `app.asar`, where no child process can run them. It is
root-caused, fixed and covered by tests in §8.5.

---

## 0. Verdict

| Task §10 area | Result |
|---|---|
| Runtime packaging: imports, pinned version, native deps, no system Python, spaces / non-ASCII paths | **PASS** on the real built payload (§8.2, §8.3) |
| Registration + injection: ordering, value, child env, invalid path never injected, missing runtime non-fatal | **PASS** (§4, §5) |
| IPC integration: connect, existing operations, no fabricated socket/token | **PASS** live against KiCad 10.0.7 (§7) |
| Compatibility: no PATH change, no runtime pip, no per-plugin discovery, no Office-payload regression | **PASS** (§6, §9) |
| Installer-level run of the Windows x64 package | **RAN** by the user. The bundled runtime resolved and injected correctly; the **plugin skill scripts were packed inside `app.asar`**, which broke script execution. Root-caused, fixed and unit-verified (§8.5); a repack ships it, and `DSH_KICAD_SKILLS_DIR` unblocks an existing install |
| Multiple simultaneous KiCad instances | **NOT EXERCISED** — no selection logic existed before and none was added (§7.4) |

---

## 1. Existing Python runtime packaging analysis (task §2)

Everything here was measured on the payload produced by the current build, not inferred from the lock file.

| Question (task §2) | Answer | Evidence |
|---|---|---|
| Python version / distribution type | **3.12.14**, a **full** CPython install (not embeddable): `Lib/site-packages` exists, `pip` works, there is no `pyvenv.cfg` | `dependencies/python/python.exe -V` → `Python 3.12.14`; `-m pip --version` → `pip 26.2.1 … (python 3.12)` |
| Where it comes from | `astral-sh/python-build-standalone`, release `20260901`, target `x86_64-pc-windows-msvc`, unpacked from the locked tar | `lock.json` → `pythonVersion`, `pythonRelease`, `targets['win-x64'].pythonTarget` |
| site-packages configuration | `<payload>/dependencies/python/Lib/site-packages`, containing the Office set (numpy 2.3.5, pandas 3.0.1, Pillow 12.3.0, lxml 6.1.3, openpyxl, python-docx, python-pptx, XlsxWriter, typing_extensions …) | `runtime.json.pythonPackages`; directory listing |
| pip available | Yes, `26.2.1`. The build never calls it — wheels are unpacked by the build script itself | `prepare.ts:146` `unpackPrimaryRuntimeWheel` |
| How native deps are bundled | Per-target locked wheels (`cp312` ABI), unpacked into the same site-packages; no compilation, no download at run time | `lock.json` → `targets[*].wheels` |
| How resources are located | Packaged: `join(process.resourcesPath, 'runtime', 'primary-runtime')`; development: `developmentPrimaryRuntime()` | `apps/desktop/src/main.ts:381-383`; fallback default in `host-process.ts:218` |
| Size | interpreter dir **144.4 MB / 5 674 files**; whole payload **263.7 MB** | `Get-ChildItem -Recurse -File` measured |

**Chosen isolation approach (task §2, option 1 — dedicated site-packages, not a venv).**
A venv was rejected on Windows: `pyvenv.cfg` records absolute paths, so a venv built on the build host does
not survive being moved into `resources/`. Instead the KiCad closure lives in its **own** directory,
`dependencies/python-kicad/site-packages`, and the desktop puts it on `PYTHONPATH` for KiCad subprocesses only.

The isolation is real, and it is load-bearing:

```
$ python.exe -c "import kipy"                       # no PYTHONPATH
ModuleNotFoundError: No module named 'kipy'
$ Get-ChildItem dependencies\python\Lib\site-packages -Filter kipy*   # (empty)
$ PYTHONPATH=<payload>\dependencies\python-kicad\site-packages python.exe -c "import kipy"
kipy 0.9.2  →  …\dependencies\python-kicad\site-packages\kipy\__init__.py
```

That keeps `protobuf` 5.29.6 (needed by `kipy`) away from the Office payload, which ships its own
`typing_extensions` and must never acquire a protobuf/pynng ABI by accident.

## 2. Selected dependency versions and lock information (task §1)

### 2.1 Real published metadata, not the task document's guess

`kicad-python==0.9.2` from PyPI: `requires_python >= 3.9`; requires
`jsonschema>=4.23,<5`, `protobuf>=5.29.6,<6`, `pynng>=0.9.0,<0.10.0`, `zstandard>=0.25,<0.26`,
`typing_extensions>=4.13.2`. Resolving that closure against Python 3.12 on win-x64 gives **13 distributions**:

| Distribution | Version | Wheel |
|---|---|---|
| `kicad-python` | **0.9.2** | `kicad_python-0.9.2-py3-none-any.whl` |
| `protobuf` | 5.29.6 | `protobuf-5.29.6-cp310-abi3-win_amd64.whl` |
| `pynng` | 0.9.0 | `pynng-0.9.0-cp312-cp312-win_amd64.whl` |
| `zstandard` | 0.25.0 | `zstandard-0.25.0-cp312-cp312-win_amd64.whl` |
| `jsonschema` | 4.26.0 | pure python |
| `jsonschema-specifications` | 2025.9.1 | pure python |
| `referencing` | 0.37.0 | pure python |
| `rpds-py` | 2026.9.1 | `rpds_py-2026.9.1-cp312-cp312-win_amd64.whl` |
| `attrs` | 26.1.0 | pure python |
| `cffi` | 2.1.1 | `cffi-2.1.1-cp312-cp312-win_amd64.whl` |
| `pycparser` | 3.12 | pure python |
| `sniffio` | 1.3.1 | pure python |
| `typing-extensions` | 4.16.0 | pure python |

### 2.2 Lock shape

`scripts/primary-runtime/lock.json` gained one top-level `kicad` section next to the existing keys —
the Office payload's own `wheels` / `pythonPackages` are untouched, so the two closures cannot cancel
each other out:

```
kicad: {
  version: "0.9.2",
  packages: { …the 13 rows above… },
  wheels: [ 8 pure-python wheels ],              // shared by every target
  targets: { win-x64 | mac-arm64 | mac-x64 | linux-x64 | linux-arm64:
             { kicadWheels: [ 5 native wheels ] } }
}
```

Every wheel entry is `{ url, sha256 }`; the download path verifies SHA-256 before unpacking and deletes a
mismatch (`prepare.ts:31-51`) — the same convention the Office wheels already use. macOS `mac-x64` needed
two platform tags for `cffi` (`macosx_10_13_x86_64` **and** `macosx_10_15_x86_64`) when the closure was
resolved, which is recorded in the wheel names, not in a comment.

### 2.3 Payload identity

`primaryRuntimePayloadDigest` (`prepare.ts:127-138`) mixes the KiCad section into the payload hash —
`{ kicad: { version, wheels, artifact } }` — and the digest `format` was bumped **8 → 9**, so an
installation built before this change can never look identical to one built after it. Three new specs pin
that behaviour (`prepare.spec.ts`): every KiCad wheel matches its declared version, no KiCad distribution
name collides with an Office one, and changing either `kicad.version` or a single wheel hash changes the
digest.

### 2.4 What 0.9.2 actually exposes at import time

```
>>> import kipy; importlib.metadata.version("kicad-python")   → '0.9.2'
>>> from kipy.kicad_api_version import KICAD_API_VERSION      → '10.0.8-0-ge432beac26'
```

There is no `kicad` module to import. The probe the desktop runs checks `kipy`, `google.protobuf`, `pynng`,
`zstandard` and `jsonschema`, then asserts `metadata.version("kicad-python") == '0.9.2'` and reports
`KICAD_API_VERSION`.

## 3. Bundled runtime layout (task §2, §4)

```
<resources>/runtime/
├── primary-runtime/                 # ← the payload root the desktop resolves
│   ├── runtime.json                 # existing Office payload manifest (unchanged shape)
│   ├── kicad-python.json            # NEW — written by the build, read by the desktop
│   └── dependencies/
│       ├── python/                  # existing interpreter, 144.4 MB, 5 674 files
│       │   ├── python.exe
│       │   └── Lib/site-packages/   # Office closure only — never kipy
│       ├── python-kicad/            # NEW — isolated, 9.46 MB, 437 files
│       │   └── site-packages/       # kipy, google/protobuf, pynng, zstandard, jsonschema, rpds, cffi…
│       ├── node/  └── pnpm/         # existing, untouched
└── office-skills/                   # existing, untouched (sibling of primary-runtime)
```

`kicad-python.json` (real output of the build):

```json
{
  "kicadPython": "0.9.2",
  "python": "3.12.14",
  "executable": "dependencies/python/python.exe",
  "sitePackages": "dependencies/python-kicad/site-packages",
  "packages": { "attrs": "26.1.0", "cffi": "2.1.1", "jsonschema": "4.26.0", … }
}
```

Paths are `/`-separated and **relative to the payload root**, so the payload stays relocatable (the desktop
splits on `/` and joins — `resolveKiCadPythonPayload`, `kicad-python-runtime.ts:135`). The manifest is
written before `runtime.json` and before the payload is copied to its destination, so a half-built payload
can never advertise a KiCad runtime it does not have.

Native binaries that must load in the packaged app (all inside `python-kicad/site-packages`):
`_nng.pyd` 1.14 MB, `_message.pyd` 0.68 MB, `_cffi.pyd` 0.64 MB, `rpds.cp312-win_amd64.pyd` 0.53 MB,
`backend_c.cp312-win_amd64.pyd` 0.50 MB, `_cffi_backend.cp312-win_amd64.pyd` 0.17 MB — 6 PE files, all
`cp312` ABI, none dependent on a system Python (`pynng` bundles its own `mbedtls` inside `_nng.pyd`).

## 4. Startup initialization and registration flow (task §4)

All of it is in the Electron **main** process; the renderer and the plugins only read the result.

| # | Task step | Implementation |
|---|---|---|
| 1 | Resolve the bundled executable from packaged resources | `main.ts:381-383` → `loadKiCadPythonRuntime(primaryRuntime, process.env)` |
| 2 | Verify it exists | `readKiCadPythonPayload` reads `kicad-python.json`; `validateKiCadPython` `stat`s **both** the interpreter and the site-packages before spawning (`:292-298`) |
| 3 | Lightweight version probe | one `execFile(interpreter, ['-B','-c', PROBE])`, `timeout 8 s`, `windowsHide`, no shell, `maxBuffer 1 MiB` (`:299-331`) |
| 4 | Verify `kipy` imports | probe imports `kipy` (the binding's real import name) |
| 5 | Verify required dependencies import | probe imports `google.protobuf`, `pynng`, `zstandard`, `jsonschema`; each failure is reported by name |
| 6 | Retrieve the installed package version | `importlib.metadata.version("kicad-python")`, compared to the **locked** version; a drift is `available:false` with `bundled kicad-python is X, expected 0.9.2` |
| 7 | Register with the plugin host / service container | there is no separate container to feed: the capability is injected as process environment into the Host child (`main.ts:401-412`), which *is* how this architecture propagates services to plugins |
| 8 | Availability before dependent plugin init | `prepareHostEnvironment()` is awaited by `backend.start(...)` before the Host is spawned (`main.ts:657`, `:691`), so the variables exist before any plugin module loads |

Failure behaviour, verbatim:

- The probe reports per-import errors and the interpreter version, so a half-installed payload says **why**
  (`bundled KiCad Python cannot import kipy (kipy: ModuleNotFoundError: …)`).
- `execFile` throwing synchronously (Windows `spawn EFTYPE` on a non-PE file), a non-zero exit, a timeout,
  unparsable JSON and a missing directory all degrade to `{ available: false, failure: … }` — the function
  never rejects, and `main.ts` never awaits it in a way that can fail startup.
- An unavailable capability injects **nothing** (`applyKiCadPythonRuntime` returns `base` unchanged), so a
  broken payload cannot hand a bad path to a plugin.
- Logged at most once per host start, and at different severities: `console.log` when ready,
  `console.warn` when not — e.g.

```
desktop KiCad Python runtime ready: kicad-python 0.9.2 (KiCad API 10.0.8-0-ge432beac26) on Python 3.12.14 at C:\…\dependencies\python\python.exe
desktop KiCad Python runtime unavailable: no kicad-python.json in C:\…
```

**Startup cost:** the probe is a cold `python.exe` import of five packages — measured **384 ms cold /
325 ms warm** on this host, against an 8 s deadline. It runs concurrently with the existing login-shell
environment read (`loginShell`), not after it, so the added wall-clock cost is the difference between the
two, not their sum.

## 5. Environment injection ownership and timing (task §5, §6, §7)

### 5.1 Ownership

| Concern | Owner |
|---|---|
| Which interpreter | Desktop main (`loadKiCadPythonRuntime`) — the *only* place that resolves it |
| Which extra site-packages | Desktop main, from the manifest it read |
| Validating `kipy` | Desktop main, at startup |
| Reporting versions | Desktop main → `DSH_KICAD_PYTHON_RUNTIME` (JSON) + shell log |
| Injecting into children | Desktop main → Host child env → plugin's own `spawn` |
| KiCad socket / token | **KiCad + `kipy`**. Neither the desktop nor the plugin writes `KICAD_API_SOCKET` / `KICAD_API_TOKEN` (`applyKiCadPythonRuntime` builds three keys, never those two; a spec asserts their absence) |

### 5.2 The three variables

| Variable | Value | Consumer |
|---|---|---|
| `DSH_KICAD_PYTHON` | absolute bundled interpreter | `resolveKicadConfig()` (unchanged contract) |
| `DSH_KICAD_PYTHON_SITE_PACKAGES` | absolute isolated site-packages | `resolveKicadConfig()` → `kicadPythonChildEnvironment()` |
| `DSH_KICAD_PYTHON_RUNTIME` | JSON `{ available, source, executablePath, sitePackages, version, kicadPythonVersion, apiVersion, capabilities }` | `readKiCadPythonRuntime()` (versions, logging, no re-probe) |

### 5.3 Timing

```
Electron main boot
  ├── primaryRuntime = <resources>/runtime/primary-runtime        (sync)
  ├── loginShell   = readDesktopLoginShellEnvironment(...)        (async, existing)
  ├── kicadPython  = loadKiCadPythonRuntime(primaryRuntime, env)  (async, NEW — parallel with loginShell)
  └── backend.start(prepareHostEnvironment)                       (awaits BOTH, then spawns Host)
            └── hostEnvironment = applyKiCadPythonRuntime(runtime, loginShellEnvironment)
                  └── DesktopHostProcess(…, environment: hostEnvironment)   (host-process.ts:196)
                        └── DSH Host process  →  plugin `apply()`  →  tool call  →  spawn(interpreter, …)
```

Scope, stated explicitly because the task asks for it: the injection is **process-level**, into the DSH
Host child and everything it spawns. It is *not* applied to the Electron main process itself, and it is
*not* pushed into an already-running KiCad — KiCad's own environment is KiCad's business, and `kipy` reads
the socket from the environment KiCad injected or from its documented default path.

An explicitly supplied `DSH_KICAD_PYTHON` (operator, launcher, or KiCad-as-EDA-host) wins: `base[KICAD_PYTHON_ENV]`
non-empty → the desktop returns the environment untouched and reports `source: 'inherited'`. This is what
preserves the HQ-Edge path where KiCad launches `hq-edge` with its own interpreter preset.

### 5.4 Consumer side (`@huaqiu/dsh-kicad`)

`src/runtime.ts` (new, read-only) parses the record, rejects anything malformed, and never probes, searches
or installs. `src/config.ts:77-97`:

```
pythonPath  = input.pythonPath ?? $DSH_KICAD_PYTHON ?? record.executablePath ?? 'python3'
sitePackages = input.sitePackages ?? (pythonPath === record.executablePath ? record.sitePackages : undefined)
```

The second line is the subtle one: the isolated site-packages is **only** attached when the interpreter is
the exact one it was validated against. Attaching it to a different interpreter would resolve `kipy`'s
`cp312` native extensions against another ABI and fail in a confusing place. `src/tools.ts:142` builds the
child environment once per `createKicadTools()` and `src/ipc.ts:118` passes it to `spawn` — no shell, no
`PYTHONPATH` mutation of `process.env`.

## 6. Every `DSH_KICAD_PYTHON` consumer and its migration result (task §9)

The audit covered both repositories (`grep -rn DSH_KICAD_PYTHON`, plus a search for `kicad-python` imports,
`pip install`, and Python version checks).

| # | Consumer | Runs in | Reads the variable | Migration |
|---|---|---|---|---|
| 1 | `dsh-kicad` `src/config.ts:77` `resolveKicadConfig` | DSH Host process (plugin `apply()`) | at `apply()` and on each tool call, via `readKiCadPythonRuntime(process.env)` | **Migrated.** Reads the desktop record; keeps the bare variable as fallback |
| 2 | `dsh-kicad` `src/tools.ts:142` `createKicadTools` | DSH Host process | indirectly, from the resolved config | **Migrated.** Now also forwards `PYTHONPATH`/`PYTHONNOUSERSITE` to the child |
| 3 | `dsh-kicad` `src/ipc.ts:104` `runKicadScript` | DSH Host process → child | n/a (receives `pythonPath` + optional `env`) | **Changed:** `RunScriptOptions.env` added; `spawn` receives it verbatim |
| 4 | `dsh-kicad` `src/ipc.ts:221/246/281` failure hints | DSH Host | message text only | **Updated** to name the desktop-owned runtime and `DSH_KICAD_PYTHON_SITE_PACKAGES` alongside `pythonPath` |
| 5 | `dsh-kicad` `src/index.ts:284` apply-time log | DSH Host | at `apply()` | **Extended** with `pythonSource` and a `pythonRuntime` block |
| 6 | `dsh-eda-host` `src/index.ts:137` env snapshot log | DSH Host | at `apply()` (diagnostics only) | **Extended** to also log `DSH_KICAD_PYTHON_SITE_PACKAGES` and `DSH_KICAD_PYTHON_RUNTIME`; still never prints `KICAD_API_TOKEN` |
| 7 | `skills/kicad-ipc/scripts/*.py` (11 templates) | child process | through `kipy` (`KICAD_API_SOCKET` / `KICAD_API_TOKEN` when KiCad sets them) | **Unchanged** — no rewrite, no path assumptions |
| 8 | Desktop main + `kicad-python-runtime.ts` | Electron main | **writes** | **New** — the only writer |
| 9 | README / migration docs | — | — | **Updated** (§6.2) |

None of the consumers executes an independent Python version check, a `pip install`, or a PATH search —
verified by grep across both trees. The one remaining literal, `DEFAULT_PYTHON_PATH = 'python3'`, is a last
resort for a standalone DSH with no desktop and no environment variable, and it is documented as such; it is
not a discovery mechanism (no `which`, no filesystem scan, no candidate list).

### 6.1 Behaviour matrix after migration

| Setup | `pythonPath` | `sitePackages` | Logged `pythonSource` |
|---|---|---|---|
| DSH Desktop, bundled payload valid | bundled `python.exe` | bundled `python-kicad/site-packages` | `desktop` |
| DSH Desktop, `DSH_KICAD_PYTHON` preset in the environment | that value (desktop does not overwrite) | only if it also set `DSH_KICAD_PYTHON_SITE_PACKAGES` | `environment` |
| DSH Desktop, payload broken/absent | unchanged env (no injection) | — | `environment` or `default` |
| Plugin config `pythonPath` | config value | config `sitePackages` only | `config` |
| HQ Edge / CI / bare shell, nothing set | `python3` | none | `default` |

### 6.2 Documentation

- `packages/dsh-kicad/README.md` — runtime requirements rewritten: KiCad 10, `kipy` import name, the
  four-row source/precedence table, the site-packages pairing rule, the three variables, the apply-time log.
- `docs/dsh-kicad-migration.md` — the "runtime verification NOT PERFORMED" section keeps its history and
  gains the resolution plus the corrected launch recipe.
- `src/runtime.ts` / `src/config.ts` carry the ownership and pairing rationale in their doc comments.

## 7. KiCad IPC compatibility results (task §7, §8)

### 7.1 Live, against a running KiCad 10.0.7

Board: `packages/dsh-tool-pcb-viewer/test/fixtures/simple_led.kicad_pcb`, opened in
`KiCad\10.0\bin\pcbnew.exe`. The API server was already enabled
(`%APPDATA%\kicad\10.0\kicad_common.json` → `api.enable_server: true`); on Windows it exposes the socket as
a **named pipe**, which is why `%TEMP%\kicad\` looks empty while the pipe exists:

```
> Get-ChildItem \\.\pipe\ | ? Name -match kicad
C:\Users\yihuo\AppData\Local\Temp\kicad\api.sock
```

Through the plugin's own tool path (`createKicadTools()` → `kicad_ipc_diagnose`), with only the three
desktop variables set and **no** `KICAD_API_SOCKET` / `KICAD_API_TOKEN` in the environment:

```json
runtime: { "available": true, "source": "desktop",
           "executablePath": "…\\dependencies\\python\\python.exe",
           "sitePackages": "…\\dependencies\\python-kicad\\site-packages",
           "kicadPythonVersion": "0.9.2", "apiVersion": "10.0.8-0-ge432beac26", "ipcClient": true }
config:  { "pythonPath": "…\\dependencies\\python\\python.exe", "pythonSource": "desktop",
           "sitePackages": "…\\dependencies\\python-kicad\\site-packages" }
diagnose:{ "ok": true, "script": "diagnose_ipc_connection", "effect": "read",
           "output": "Connected to KiCad 10.0.7 (10.0.7-12-gf96ae31c6e).\r\nCurrent PCB: simple_led.kicad_pcb" }
```

Then the mutation round-trip the plugin already ships (`verify_live_ipc.py`: create track → update → clone
footprint → create copper zone → delete, inside one unpushed commit that is dropped, never `save()`):

```
IPC live smoke test passed; all temporary changes were dropped and not saved.   exit=0
```

Both runs used the bundled `python.exe` with the isolated site-packages only, and the board was closed and
the fixture directory removed afterwards.

### 7.2 Socket / token ownership (task §7)

- Neither variable was present in the successful run; `kipy` resolved
  `ipc://<tempdir>\kicad\api.sock` on its own (`kipy/kicad.py:47-60`).
- The desktop's injection builds exactly three keys; a spec asserts `KICAD_API_SOCKET` and
  `KICAD_API_TOKEN` are absent from the result.
- The plugin's child environment adds only `PYTHONPATH` / `PYTHONNOUSERSITE` to the inherited environment.
- Interpreter discovery and IPC session discovery are therefore separate, as required: one is a file path
  the desktop proved, the other is whatever KiCad published.

### 7.3 Version binding (task §8)

| Pair | Result |
|---|---|
| `kicad-python` 0.9.2 (`KICAD_API_VERSION = 10.0.8-0-ge432beac26`) ↔ **KiCad 10.0.7** | **Works.** Connect, read, create, update, zone, delete all pass. The bindings are *newer* than the running editor, which `kipy.check_version()` permits |
| same package ↔ KiCad 9.0 (installed here) | **Not supported and not claimed.** The package is generated from KiCad 10's API; on this machine KiCad 9 also has `api.enable_server: false` and publishes no `%TEMP%\kicad\api.sock`, so there is nothing to bind to |
| Toolchain-selected KiCad version → package choice | **No coupling.** The package version comes from `lock.json`, never from the Toolchain setting; no upgrade or swap logic exists |

`kipy`'s own guard is asymmetric, which is why the report states the binding rather than hoping: it raises
`FutureVersionError` only when the *connected* KiCad is newer than the bindings. An older editor is not
rejected up front — it fails deeper, when a message it cannot parse arrives. The pair shipped here
(`0.9.2` / KiCad 10) is the one that was measured; anything else is a validation task, not an assumption.

### 7.4 Multiple instances (task §7)

No instance-selection logic existed in the integration before this change and none was added: the scripts
construct `KiCad(timeout_ms=…)`, which honours `KICAD_API_SOCKET` if set and otherwise uses KiCad's default
endpoint. That is the "established handling", preserved verbatim — this task changed *which Python* runs the
scripts, not *which KiCad* they talk to. Selecting among simultaneous instances remains the open limitation
in §9.

## 8. Windows x64 packaged application test results (task §10, §11.8)

### 8.1 What was and was not run

| Scenario | Status |
|---|---|
| Real payload build (`prepare.ts --target win-x64`) including the new KiCad smoke | **RUN**, passes |
| Desktop module (`loadKiCadPythonRuntime`) against that real payload | **RUN**, `ready` |
| Same payload relocated to a path with **spaces and non-ASCII** characters | **RUN**, `ready` |
| Live IPC through the plugin chain | **RUN**, §7.1 |
| `pnpm --filter @deepseek-ai/dsh-desktop run package:win:x64:unsigned` → install → launch | **RAN OUTSIDE THIS ENVIRONMENT** — the user installed the build at `%LOCALAPPDATA%\Programs\Huaqiu Electronic Design Agent Platform` and ran a real session. The bundled runtime resolved and injected correctly; the **plugin script packaging** was broken and is fixed in §8.5. A repack is still required to ship the fix |
| `sign-primary-runtime.ts` enumerating every PE (now including 6 new `.pyd`) | **NOT RUN** — depends on the packaging step; the enumeration is generic (`windowsRuntimeCode()` walks the payload), so the new `.pyd` files enter it automatically |

### 8.2 Build evidence

```
pnpm exec tsx scripts/primary-runtime/prepare.ts --target win-x64 \
  --output .tmp-kicad-payload --cache .tmp-kicad-cache
→ payload built: kicad-python.json + dependencies/python-kicad/site-packages (9.46 MB, 437 files)
→ built-in smoke: numpy/pandas, Office distributions, `pip check`, then the new kicad smoke
  (import kipy, google.protobuf, pynng, zstandard + assert metadata.version("kicad-python") == "0.9.2")
→ PASS
```

The smoke is chained into `smokePrimaryRuntime` right after `pip check` (`prepare.ts:361`), and it *skips*
when `kicad-python.json` is absent — so an older payload still smoke-tests exactly as before instead of
failing on a file it never had.

### 8.3 No system Python, no PATH (task §10 "compatibility")

Run with `PATH` emptied, `PYTHONPATH` emptied, `PYTHONNOUSERSITE=1` — i.e. a machine with no Python at all:

```
> $env:PATH=''; $env:PYTHONPATH=''; python.exe -c "import kipy"
ModuleNotFoundError: No module named 'kipy'                    exit=1     (interpreter itself runs: absolute path)
> $env:PATH=''; $env:PYTHONPATH='…\python-kicad\site-packages' python.exe -c "import kipy, google.protobuf, pynng, zstandard, jsonschema…"
kipy 0.9.2                                                     exit=0
```

Relocation to `C:\code\deepseek-harness\.tmp path 中文\runtime\primary-runtime` (space + Chinese) leaves the
capability `ready`: nothing in the manifest, the probe or the child environment assumes an ASCII path. The
full resident installation path (`%LOCALAPPDATA%\Programs\…`) also contains spaces, which is the same class
of bug.

```
# validate-real-payload.ts run against the relocated copy, through the real desktop module
desktop KiCad Python runtime ready: kicad-python 0.9.2 (KiCad API 10.0.8-0-ge432beac26) on Python 3.12.14
  at C:\code\deepseek-harness\.tmp path 中文\runtime\primary-runtime\dependencies\python\python.exe
{
  "DSH_KICAD_PYTHON": "…\.tmp path 中文\…\dependencies\python\python.exe",
  "DSH_KICAD_PYTHON_SITE_PACKAGES": "…\.tmp path 中文\…\dependencies\python-kicad\site-packages",
  "KICAD_API_SOCKET": null,
  "KICAD_API_TOKEN": null
}
```

### 8.4 Test suites

| Suite | Result |
|---|---|
| `apps/desktop/tests/kicad-python-runtime.spec.ts` (new) | **22 / 22 pass** — manifest parse/reject, `/`-path resolution, probe description, version drift, missing file → `unavailable`, sync spawn failure (`EFTYPE`) → `unavailable`, no overwrite of an explicit `DSH_KICAD_PYTHON`, socket/token never injected, log wording |
| `scripts/primary-runtime/prepare.spec.ts` (+3 new cases) | **27 pass, 1 skipped** (`skipIf(win32)`, pre-existing) — KiCad lock ↔ packages consistency, digest sensitivity, smoke skip when the manifest is absent |
| `apps/desktop/tests/primary-runtime-preparation.spec.ts` | **pass** (unchanged) |
| `packages/dsh-kicad/test/runtime.test.ts` (new) | **17 / 17 pass** — record parsing, precedence, site-packages pairing, child environment, no socket/token |
| `packages/dsh-kicad/test/paths.test.ts` (new, §8.5) | **5 / 5 pass** — archive detection, twin redirection, packed-layout resolution, refusal before spawn |
| `packages/dsh-kicad` full suite | **15 failed / 66 passed / 2 skipped** — the same 15 failures as the pre-change Windows baseline (44 passed there; the 22 new tests account for the difference). All 15 are POSIX-only fixtures: a `#!/bin/sh` fake interpreter and `find`-based bundling assertions |
| `apps/desktop/tests/macos-signature.spec.ts` + `windows-asar-unpack.spec.ts` | **38 pass / 3 skipped** — includes the new `@huaqiu/dsh-kicad` unpack assertion |
| `tsc -b tsconfig.host.json` (harness host) | **pass** |
| `pnpm build` (eda monorepo, all packages) | **pass**, exit 0 |
| eda client suites (unchanged by this task) | baseline unchanged |

### 8.5 Packaged application — the first real run, and the defect it exposed

The installed build (`%LOCALAPPDATA%\Programs\Huaqiu Electronic Design Agent Platform`, 2026-11-30 11:53)
resolved the bundled runtime correctly — `kicad-python.json`, `dependencies/python-kicad/site-packages` and
`python.exe` are all present, and the plugin received the injected environment — yet the first tool call
failed:

```json
{"ok":false,"script":"diagnose_ipc_connection","effect":"read","error":{"kind":"FAILED_PRECONDITION",
 "message":"Could not start the Python interpreter for KiCad IPC. … KiCad said: spawn
  C:\\Users\\…\\resources\\runtime\\primary-runtime\\dependencies\\python\\python.exe ENOENT"}}
```

The interpreter was not missing. **The plugin's Python scripts were packed inside `app.asar`.**
`@huaqiu/dsh-kicad` ships no `.exe`/`.dll`, so the existing `asarUnpack` patterns
(`**/*.{node,dylib,dll,so,exe}`) never matched it: `skills/kicad-ipc/scripts/*.py` exist only inside
`resources\app.asar`. `runKicadScript` spawns with `cwd = <skill>/scripts`, and `CreateProcess` cannot enter
an archive — Windows reports the failure against the executable, which is why it read as a missing Python:

```
spawn(<bundled python.exe>, ["-B", "…"], { cwd: "…\app.asar\dsh\node_modules\@huaqiu\dsh-kicad\skills\kicad-ipc\scripts" })
  → ERROR ENOENT | spawn …\dependencies\python\python.exe ENOENT

spawn(<bundled python.exe>, ["-B", "…"], { cwd: "…\primary-runtime" })
  → OUT hello from bundled python / exit 0        # same executable, real cwd
```

Independently, a native interpreter cannot open a script that only exists inside the archive — so fixing the
`cwd` alone would only move the failure:

```
> python.exe "…\app.asar\…\scripts\diagnose_ipc_connection.py"
…python.exe: can't open file '…\app.asar\…\diagnose_ipc_connection.py': [Errno 2] No such file or directory
exit=2
```

Electron's patched `fs` hides this for *reading*, which is exactly why the skill text loaded and only
execution failed.

**Fix — three parts, both repositories**

| Where | Change |
|---|---|
| `deepseek-harness` `apps/desktop/scripts/electron-builder-config.mjs` | `asarUnpack` gained `**/node_modules/@huaqiu/dsh-kicad/**/*`, so the package and its `skills/` are written to `app.asar.unpacked` on every platform |
| `dsh-pcb-eda` `packages/dsh-kicad/src/paths.ts` | `skillsRoot()` passes through new `unpackedPath()`: a path crossing `app.asar` is redirected to its `app.asar.unpacked` twin **when that twin exists**. `isPackedArchivePath()` / `unpackedPath()` are exported |
| `dsh-pcb-eda` `packages/dsh-kicad/src/ipc.ts` | if the scripts are still inside an archive (package packed flat), `runKicadScript` refuses before spawning (`startFailure: 'packed-archive'`) and `classifyRun` returns a `FAILED_PRECONDITION` naming the archive and the two fixes — unpack, or point `skillsDir` / `$DSH_KICAD_SKILLS_DIR` at an unpacked copy — instead of blaming the interpreter |

**Verification** — built plugin, simulated packed layout, the *installed* payload and a live KiCad 10.0.7:

```
module url       : file:///…/resources/app.asar/dsh/node_modules/@huaqiu/dsh-kicad/lib/index.mjs
skills root      : …\resources\app.asar.unpacked\dsh\node_modules\@huaqiu\dsh-kicad\skills
scripts on disk? : true
diagnose exit    : 0 | startFailure: none
diagnose output  : Connected to KiCad 10.0.7 (10.0.7-12-gf96ae31c6e). / Current PCB: simple_led.kicad_pcb
packed control   : packed-archive | FAILED_PRECONDITION
```

**Unblocking an installation built before this fix** (no repack needed) — the documented override, pointed at
a real directory:

```powershell
Copy-Item <repo>\packages\dsh-kicad\skills "$env:LOCALAPPDATA\HuaqiuEDA\kicad-skills" -Recurse -Force
[Environment]::SetEnvironmentVariable('DSH_KICAD_SKILLS_DIR', "$env:LOCALAPPDATA\HuaqiuEDA\kicad-skills", 'User')
# restart the application, then: kicad_ipc_diagnose
```

Verified with the installed payload and the same live KiCad:

```
> python.exe diagnose_ipc_connection.py   (cwd = …\HuaqiuEDA\kicad-skills\kicad-ipc\scripts)
Connected to KiCad 10.0.7 (10.0.7-12-gf96ae31c6e).
Current PCB: …

> python.exe verify_live_ipc.py
IPC live smoke test passed; all temporary changes were dropped and not saved.   exit=0
```

## 9. Remaining limitations (task §11.9)

1. **The installed package still carries the pre-fix plugin.** The user's install ran and exposed the
   archived-scripts defect (§8.5); the fix is in the working trees but reaches an installed application only
   after a repack. Until then the documented `DSH_KICAD_SKILLS_DIR` override is the way to unlock an
   existing installation (§8.5).
2. **Code signing of the new binaries.** `sign-primary-runtime.ts` enumerates PE files generically, so the
   six added `.pyd` files will be signed, but that path has not been executed.
3. **KiCad compatibility is bounded by the binding.** `kicad-python` 0.9.2 targets KiCad 10. KiCad 9 was
   not exercised (its API server is off here and the binding is not generated for it). A future KiCad 11 or
   a deliberate KiCad 9 support line requires a new lock entry, not a runtime decision — the pin is the
   contract.
4. **Multiple simultaneous KiCad instances** still resolve through `kipy`'s single default endpoint (or an
   explicit `KICAD_API_SOCKET`). No instance picker was added, by design.
5. **No UI surface.** The capability is visible in the Desktop shell log and in the `dsh-kicad` /
   `dsh-eda-host` plugin logs, not in Wizard / Toolchain Settings. The task allows "existing
   logging/settings mechanisms"; a settings row would be a UI change with its own review.
6. **Payload size grew by ~9.5 MB** (437 files, 6 native `.pyd`). No attempt was made to strip
   `jsonschema`'s test data — `prune-python-tests.ts` still covers only numpy and pandas.
7. **The plugin still ships `python3` as its last-resort default.** On a standalone host without the
   desktop and without `DSH_KICAD_PYTHON`, the failure is a typed `UNAVAILABLE` at the first tool call, not
   a startup error. That is intentional (KiCad is optional) but it means a misconfigured standalone host
   is silent until a tool runs.
8. **Task document wording.** §4 step 4 and the §10 checklist say `import kicad`; the package's import name
   is `kipy`. The checklist is satisfied by `kipy`, and the report states it so the next reader does not
   re-derive it.

---

## Appendix — commands used

```powershell
# build the payload (includes the new KiCad smoke)
cd C:\code\deepseek-harness
pnpm exec tsx scripts/primary-runtime/prepare.ts --target win-x64 --output .tmp-kicad-payload --cache .tmp-kicad-cache

# prove the plugin chain against the built payload (script kept in the agent workspace)
$env:DSH_KICAD_PYTHON           = '…\primary-runtime\dependencies\python\python.exe'
$env:DSH_KICAD_PYTHON_SITE_PACKAGES = '…\primary-runtime\dependencies\python-kicad\site-packages'
$env:DSH_KICAD_PYTHON_RUNTIME   = '{"available":true,"source":"desktop",…}'
cd C:\code\dsh-pcb-eda; pnpm exec tsx prove-plugin-chain.ts

# live KiCad (pipe is visible only through the pipe namespace on Windows)
& 'C:\Users\yihuo\AppData\Local\Programs\KiCad\10.0\bin\pcbnew.exe' '…\simple_led.kicad_pcb'
Get-ChildItem \\.\pipe\ | Where-Object Name -match kicad

# suites
cd C:\code\deepseek-harness; npx vitest run apps/desktop/tests/kicad-python-runtime.spec.ts scripts/primary-runtime/prepare.spec.ts
pnpm exec tsc -b tsconfig.host.json
cd C:\code\dsh-pcb-eda\packages\dsh-kicad; npx vitest run test/runtime.test.ts
cd C:\code\dsh-pcb-eda; pnpm build
```

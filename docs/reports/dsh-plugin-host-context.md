# DSH Plugin Host Context & Shared Utilities — Audit and Implementation

Status: implemented. Package `@huaqiu/dsh-plugin-utils`; one minimal change in the
DSH fork (`deepseek-harness`); three consumers in this workspace.

## 1. What the DSH source actually does

### 1.1 One backend, two launchers

Desktop does not have a second backend. `apps/desktop` (Electron main) spawns
`apps/desktop-host` as a plain Node process, and that process boots the *same*
profile machinery the CLI uses:

```ts
// apps/desktop-host/src/index.ts
const application = runProfile({
  environment: loadLayeredEnv('dsh'),
  profile: 'desktop',
  resolvedProfile: { profile, installAnchor },
  args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
})
```

`dsh web` reaches the same function through `apps/cli/src/bin.ts` with
`profile: 'web'`. Both get `profileContext` and the launch environment provided
on the root context before any row mounts (`apps/cli/src/profile-boot.ts:325`).
So the *backend* distinction is exactly one fact: the reserved `desktop`
profile. `apps/cli/src/args.ts:84` refuses to boot that name from the CLI
(*profile "desktop" is managed exclusively by the Electron application*), which
makes it the launcher's alone rather than a user-chosen label.

### 1.2 One frontend, two shells

`apps/web` is the only browser entry. It reads the preload handshake:

```ts
// apps/web/src/main.ts
const desktop = (globalThis as DesktopBootGlobal).dshDesktopBoot
```

and then runs `new AppWebEntry(el)` — `packages/client/web/src/boot.ts`, the
same class the liveshare viewer page and the boot tests use. The Electron
renderer loads this same bundle over the app protocol; a browser loads it from
the host webserver. Nothing in the document, URL or `navigator` distinguishes
them; only `apps/web` knows, because only it was handed `dshDesktopBoot`.

`AppWebEntry` owns the client root context (`new Context()`), which is the last
point that can provide a service before the plugin rows activate.

### 1.3 Existing detection: three one-offs, no service

A repo-wide search for `isDesktop`, `isWeb`, `process.versions.electron`,
`window.dshDesktop` found:

| site | what it does |
|---|---|
| `apps/desktop/src/main.ts:168` | reports `process.versions.electron` to the account backend |
| `packages/skill/skill-office/src/index.ts:49` | treats Electron as "packaged", to pick a bundled engine |
| `packages/fs/tool-fs-search/src/search-core.ts:179` | treats a non-Electron process as able to walk more of the disk |
| `dsh-pcb-eda/packages/dsh-hardware-ui/src/client/index.ts:351` | probes `window.dshDesktop` before registering the Place Order handle |

There is no `ctx.host`, no `isDesktop` service, and no profile-level "target
host" configuration. `html[data-platform]` (`preload-platform.ts`) carries the
OS, not the shell: the Web e2e suite sets it to simulate desktop CSS. The
preload's `dshDesktopBoot` is the only authoritative shell handshake, and the
launcher's `profileContext.name` is the only authoritative deployment fact.

### 1.4 Authoritative injection points

| fact | owner | seat |
|---|---|---|
| deployment | `profile-boot` (CLI and desktop-host) | `ctx.get('profileContext').name`, provided before rows mount |
| shell | `apps/web` | `AppWebEntry` root context, provided before rows mount |

Both are composition-owned and already existed; only the shell *value* had to be
handed from `apps/web` into `AppWebEntry`, which is the one core change below.

## 2. The package

`packages/dsh-plugin-utils` → `@huaqiu/dsh-plugin-utils`, three entrypoints:

```text
@huaqiu/dsh-plugin-utils          types, capability tables, hostOf/provideHost
@huaqiu/dsh-plugin-utils/server   serverHostOf, provideServerHost, readDeployment
@huaqiu/dsh-plugin-utils/client   clientHostOf, provideClientHost, readShell
```

The root is runtime-neutral: no Electron, no Node built-ins, no browser globals,
no `@deepseek-ai/*` import (three boundary tests read the sources to keep it
that way). It takes a structural carrier (`get`/`provide`) rather than a Cordis
type, so it can be consumed by any plugin without adding an application
dependency.

### 2.1 Three concepts, not one flag

```ts
type HostDeployment = 'desktop' | 'server'   // where the backend runs
type HostShell      = 'desktop' | 'web'      // which UI draws the frontend

serverHostContext('desktop') // capabilities: localFilesystem, localProcessExecution, serverFilesystem, serverProcessExecution
clientHostContext('web')     // capabilities: desktopBridge, nativeFileDialogs, browserApis
```

On a desktop deployment the backend's disk and processes are the user's; on a
server deployment they are not, and `localFilesystem`/`localProcessExecution`
say so. Capabilities are advisory — they never authorize a privileged server
operation; the server still decides.

### 2.2 Failure is explicit

`hostOf`, `serverHostOf` and `clientHostOf` throw `HostContextError` when the
fact is missing or malformed. Registration is idempotent (`provide*Host`), and a
second, *different* fact is an error instead of an override. `optional*HostOf`
returns `undefined` only for an absent fact, never for a malformed one — that is
the form a plugin uses when it merely gates an optional feature.

## 3. Core change (deepseek-harness)

Three source files plus one test, all in composition code:

| file | change |
|---|---|
| `packages/client/web/src/boot.ts` | `AppWebEntry(container, seams?, shell = 'web')`; provides `hostShell` on the root context before `bootClient` |
| `packages/client/web/src/index.ts` | exports `WebShell` and `HOST_SHELL_SERVICE` |
| `apps/web/src/main.ts` | passes `'desktop'` when `dshDesktopBoot` exists, else `'web'` |
| `packages/client/web/tests/boot.client.spec.ts` | asserts the fact reaches a plugin in both shells |

No new protocol, no new IPC, no change to plugin loading. The default preserves
every other embedder (liveshare viewer, tests). Deployment identity needed no
core change at all: `profileContext` already exists and the `desktop` profile
name is already reserved by the launcher.

## 4. Consumers in `dsh-pcb-eda`

| consumer | side | fact | behaviour |
|---|---|---|---|
| `hardware-artifacts` | server | `deployment` + `localFilesystem`/`localProcessExecution` | publishes `ctx.host`; the `<hardware_environment>` block now says `deployment: …`, `local_filesystem: …`, `local_process_execution: …` so the agent knows whether an installation is on the user's machine |
| `dsh-engineering-workbench` | client | `shell` | installs the Windows caption observer only when not positively `web`; publishes `ctx.host` for later rows |
| `dsh-hardware-ui` | client | `capabilities.desktopBridge` | registers the Place Order handle only in a desktop shell, instead of probing `window.dshDesktop` to decide whether the bridge should exist |

The hardware-ui client bundle now inlines the helper (`alwaysBundle`): the DSH
ModuleLoader can only `require` its own platform modules, so a workspace package
left external would fail at runtime.

## 5. Validation

| scenario | deployment | shell | covered by |
|---|---|---|---|
| DSH Desktop backend | `desktop` | N/A | `server.test.ts` (profile `desktop`), `hardware-artifacts/test/plugin.test.ts` |
| DSH Desktop renderer | N/A | `desktop` | `boot.client.spec.ts` (shell fact), `dsh-engineering-workbench/test/client-host.test.ts`, `place-order.test.tsx` |
| DSH Server backend | `server` | N/A | `server.test.ts` (`web`, `tui`, custom profiles) |
| DSH Web frontend | N/A | `web` | `boot.client.spec.ts`, `client-host.test.ts`, `place-order.test.tsx` (no registration) |

What was not run here: a live Electron launch and a live browser session. Both
composition boundaries are covered by tests at the seed itself — the launcher's
`profileContext` value and `AppWebEntry`'s `hostShell` — and the client fact is
exercised through the very class the renderer and the browser both run, so the
remaining risk is wiring, not inference.

- `@huaqiu/dsh-plugin-utils`: 33/33 tests, `tsc --noEmit` clean, `tsdown` emits
  `index/client/server` `.mjs` + `.d.mts`, `check:publish` OK.
- `packages/client/web`: 14/14 boot tests; `apps/web` typecheck clean.
- `hardware-artifacts`: plugin wiring 6/6 (including both deployments and the
  unknown-host fallback); `dsh-hardware-ui` 260/260; `dsh-engineering-workbench`
  36/36.
- Full workspace `pnpm -r test`: the packages above pass. Pre-existing failures
  unrelated to this change: `dsh-plugin-log` (multi-process isolation on this
  machine), `dsh-kicad` (upstream skill byte-compare), `dsh-auth` (provider
  fixture), `dsh-pcb-initial-placement` (hardcoded lockstep `0.7.17`),
  `dsh-analytics`, `dsh-tool-symbol-footprint`, and the SolidCraft fixture group
  in `hardware-artifacts/service.test.ts` (temp-dir executable not detected).
  `dsh-ui-theme-huaqiu` typecheck cannot resolve the published
  `dsh-client-ui-slots` types — also pre-existing.

## 6. Limitations and follow-ups

1. **TUI / headless client** — `dsh tui` has no web client, so it has no client
   host context. Only `desktop` and `web` shells are modelled, as specified.
2. **Paired build required** — the client fact arrives with the DSH build that
   seeds `hostShell`. On an older host the helpers report the fact as absent;
   `dsh-engineering-workbench` then keeps its previous behaviour, and
   `dsh-hardware-ui` offers no desktop handshake rather than assuming one.
3. **Capabilities are not authorization** — a client capability never permits a
   privileged server operation. If a future feature needs enforcement, it
   belongs on the server, not in this table.
4. **Remote backends** — a headless/edge host is still `server`; if it ever
   needs a third deployment value (e.g. `edge`), add it to `HostDeployment` and
   the capability table in one place.
5. **`profileContext.name`** is a launcher fact, not a security boundary. It is
   authoritative because the CLI refuses the reserved name; a fork that lets
   users boot a profile called `desktop` would have to revisit that.

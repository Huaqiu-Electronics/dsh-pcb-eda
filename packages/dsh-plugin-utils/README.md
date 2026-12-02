# @huaqiu/dsh-plugin-utils

Host context for DSH plugins: **which process am I, and what can it do?**

A plugin should not sniff `process.env`, `process.versions.electron`, `window`,
or a localhost URL to find out where it is running. DSH already knows; this
package is the one place that turns those facts into a typed contract.

```ts
// server half of a plugin
ctx.host.deployment            // 'desktop' | 'server'
ctx.host.capabilities.localProcessExecution

// client half of a plugin
ctx.host.shell                 // 'desktop' | 'web'
ctx.host.capabilities.desktopBridge
```

## Three ideas, never one flag

| Idea | Values | Answers |
|---|---|---|
| `deployment` | `desktop`, `server` | Where does the **backend** run? |
| `shell` | `desktop`, `web` | Which UI hosts the **frontend**? |
| `capabilities` | derived flags | What can **this process** actually do? |

They are independent: DSH Desktop is a desktop deployment *and* a desktop
shell; `dsh web` in a browser is a server deployment *and* a web shell.

Capabilities are a convenience, **not** an authorization boundary. A client's
claim never authorizes a privileged server operation; the server still decides.

### Server capabilities

| flag | desktop | server |
|---|---|---|
| `localFilesystem` | ✅ | ❌ |
| `localProcessExecution` | ✅ | ❌ |
| `serverFilesystem` | ✅ | ✅ |
| `serverProcessExecution` | ✅ | ✅ |

On a desktop deployment the backend *is* on the user's machine. On a server
deployment it can read its own disk and spawn its own children, but those are
not the user's KiCad projects — do not present them as if they were.

### Client capabilities

| flag | desktop shell | web shell |
|---|---|---|
| `desktopBridge` | ✅ | ❌ |
| `nativeFileDialogs` | ✅ | ❌ |
| `browserApis` | ✅ | ✅ |

## Exports

```jsonc
"@huaqiu/dsh-plugin-utils"         // types, capability tables, hostOf/provideHost
"@huaqiu/dsh-plugin-utils/server"  // serverHostOf, provideServerHost, readDeployment
"@huaqiu/dsh-plugin-utils/client"  // clientHostOf, provideClientHost, readShell
```

The root entry is runtime-neutral: no Electron, no Node built-ins, no browser
globals, no dependency on the DSH application. The `server` and `client` entries
add only the one fact each side can obtain from its own composition.

## Where the facts come from

Neither side is inferred by this package.

- **Server deployment** — `profile-boot` provides `profileContext` before any
  row mounts, and the Electron launcher boots the profile literally named
  `desktop`. The CLI refuses that name (`apps/cli/src/args.ts`: *profile
  "desktop" is managed exclusively by the Electron application*), so the name
  is the launcher's alone. Everything else is `server`.
- **Client shell** — DSH Web and the Electron renderer run the *same* bundle
  (`AppWebEntry`). `apps/web` passes `desktop` when the Electron preload
  exposed `dshDesktopBoot`, and `AppWebEntry` registers it as the `hostShell`
  fact before any client plugin mounts.

If a composition supplies neither, the helpers **throw** instead of assuming
Desktop. A silent default is how desktop-only features leak into a deployment
that cannot honour them.

## Usage

### Server plugin

```ts
import { provideServerHost, optionalServerHostOf } from '@huaqiu/dsh-plugin-utils/server'

export function apply(ctx: Context): void {
  const host = provideServerHost(ctx)        // idempotent; also serves other rows
  if (host.capabilities.localProcessExecution) registerLaunchTool(ctx)
  else registerDownloadTool(ctx)
}
```

The plugin need not register the service itself. Both calls are idempotent, so
any number of rows can call `provideServerHost` and the first one wins:

```ts
import { hostOf } from '@huaqiu/dsh-plugin-utils'
const host = hostOf(ctx)                     // throws HostContextError if unset
```

### Client plugin

```ts
import { provideClientHost } from '@huaqiu/dsh-plugin-utils/client'

export function apply(ctx: ClientContext): void {
  const host = provideClientHost(ctx)
  if (host.capabilities.desktopBridge) installNativeOrderHandshake()
}
```

A plugin that only gates an optional feature can degrade instead of failing
boot — and must then pick the *safe* branch, i.e. the one that does not claim a
desktop integration:

```ts
import { optionalClientHostOf } from '@huaqiu/dsh-plugin-utils/client'

const desktop = optionalClientHostOf(ctx)?.capabilities.desktopBridge ?? false
```

### Failure modes

`hostOf`, `serverHostOf` and `clientHostOf` throw `HostContextError` when the
fact is missing or malformed. `optionalHostOf`, `optionalServerHostOf` and
`optionalClientHostOf` return `undefined` for a missing fact but still throw for
a malformed one. Registering a *different* fact twice is an error rather than a
silent override.

## Desktop native tools

Programs the Windows Desktop package installs outside `app.asar` — the Xiaoqiu
window and the optional `gltfpack` GLB optimizer — are resolved by the Desktop
Host, which publishes them as the `desktopNativeTools` Cordis service before any
row mounts. A plugin reads that service instead of deriving an Electron
installation path:

```ts
import { optionalNativeTools } from '@huaqiu/dsh-plugin-utils'

const gltfpack = await optionalNativeTools(ctx)?.resolve('gltfpack')
if (gltfpack !== undefined) optimizeWith(gltfpack.executablePath)
```

| Situation | `optionalNativeTools(ctx)` |
|---|---|
| DSH Desktop with the tool staged | registry; `resolve` answers a descriptor |
| DSH Desktop without that tool | registry; `resolve` answers `undefined` |
| DSH Server / DSH Web | `undefined` (no such capability exists) |
| Service present but not a registry | throws `HostContextError` |

Absence is the normal case and belongs in a `??` fallback, never in a disk
search: an installation path guessed inside a plugin is exactly what this
contract removes. The descriptor carries `executablePath`, `version`, `platform`
and `architecture`; the path stays inside the backend process and is never
returned by an HTTP route.

## Install

```bash
pnpm add @huaqiu/dsh-plugin-utils
```

No peer dependencies, no build step for consumers. Requires a DSH whose client
composition supplies `hostShell` (seeded in `AppWebEntry`); the server side only
needs `profileContext`, which every `dsh` profile launch provides.

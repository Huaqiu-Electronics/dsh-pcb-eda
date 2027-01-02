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
"@huaqiu/dsh-plugin-utils"             // types, capability tables, hostOf/provideHost
"@huaqiu/dsh-plugin-utils/server"      // serverHostOf, provideServerHost, readDeployment
"@huaqiu/dsh-plugin-utils/client"      // clientHostOf, provideClientHost, readShell
"@huaqiu/dsh-plugin-utils/huaqiu-upload" // HQ datastream upload + plugin archive policy
"@huaqiu/dsh-plugin-utils/workspace-files" // RC.2 SDK workspace coordinate adapter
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
window, the optional `gltfpack` GLB optimizer, and the optional Windows x64
`kicadOpenPoc` one-click KiCad launch helper — are resolved by the Desktop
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

## Huaqiu datastream upload (Host side)

`src/huaqiu-upload.ts` is a dependency-free client for
`POST https://www.eda.cn/openapi/datastream/upload`, the endpoint HQ EDA uses to
host KiCad project archives. It is a **Host/backend** facility: build or upload
the ZIP from a server-side plugin and hand the returned URL to the client, the
same way `hq-eda-ai`'s `sch_sub_gen/upload_zip` route does.

```ts
import { uploadZip, selectDistributablePluginFiles } from '@huaqiu/dsh-plugin-utils/huaqiu-upload'

const files = selectDistributablePluginFiles(candidateFiles) // audit §10.4 policy
const { url } = await uploadZip(files, { filename: 'my-plugin.zip' })
```

Or bring your own ZIP bytes (fflate, JSZip, a streamed archive):

```ts
import { uploadArchive } from '@huaqiu/dsh-plugin-utils/huaqiu-upload'

await uploadArchive(zipBytes, { filename: 'my-plugin.zip', signal })
```

### Wire contract (observed, not assumed)

| Aspect | Value |
|---|---|
| Method / endpoint | `POST` to `https://www.eda.cn/openapi/datastream/upload` (GET returns 405) |
| Body | `multipart/form-data`, one part named `file` |
| Part filename / type | conventionally `<name>.zip` / `application/zip` |
| Success | HTTP 200 **and** `{ code: 200000, result: { url } }` |
| Business failure | HTTP 200 with `{ code: 500000, message, result: null }` — checking `response.ok` alone is not enough |
| Malformed request | HTTP 400 with a plain Spring error document (`timestamp`, `status`, `error`, `path`) |
| Unsupported suffix | HTTP 200 with `{code:50000, message:"上传文件返回失败: 不支持的文件类型"}` |

`uploadArchive`/`uploadZip` throw `HuaqiuUploadError` with `code`, `status` and
`raw` attached for every failure mode. The endpoint, multipart field name,
filename, content type, headers, abort signal and `fetch` implementation are all
overridable, so the same client works in tests and behind a proxy.

### Accepted artifact types (verified with live uploads)

The service filters by **filename suffix**, case-insensitively, using the last
suffix of a multi-dot name. It ignores the MIME type and the bytes: plain text
named `.zip` is accepted, while a real ZIP named `.js` is rejected. Identical
bytes are deduplicated, so the suffix on the returned URL reflects the first
upload of that content.

| Accepted | Rejected |
|---|---|
| `.zip`, `.gz`, `.tar.gz`, `.7z`, `.rar` | `.tgz`, `.tar` (npm tarballs) |
| `.json` | `.yml`, `.yaml` |
| `.png`, `.jpg`, `.jpeg`, `.gif` | `.svg`, `.webp`, `.ico`, `.bmp` |
| `.txt`, `.csv`, `.pdf`, `.docx`, `.xlsx`, `.mp4` | `.js`, `.mjs`, `.cjs`, `.d.mts`, `.md`, `.html`, `.css`, `.wasm`, `.map`, no suffix |

**Consequence for plugin sharing:** a DSH plugin must be uploaded as one `.zip`.
Its internal `.js`/`.mjs`/`.d.mts`/`cordis.patch.yml` files are *entries inside
the ZIP* and are fine; individual plugin source files and npm `.tgz` artifacts
are not accepted by this endpoint. A real `pnpm pack` tarball
(`huaqiu-dsh-plugin-utils-0.7.32.tgz`) was uploaded and rejected with code
`50000`. A static market index (`.json`) and PNG/JPEG icons can be uploaded
directly. This is an observed allow-list, not a server guarantee —
`isAcceptedHuaqiuUploadFilename` is a UI preflight helper only; the server
remains authoritative.

### What goes into a plugin archive

The endpoint accepts any ZIP; the *content policy* comes from
`docs/research/huaqiu-plugin-market-source-audit.md` §10.4, and
`selectDistributablePluginFiles` implements it as "ship the package as it is":

- **Include:** everything in the package directory — entry points wherever the
  manifest puts them, `lib/**`, `src/**`, `docs/**`, `assets/**`, media, tests,
  lockfiles, `tsconfig.json`, source maps, `README`, `LICENSE`.
- **Exclude:** only what is never artifact content — `node_modules/`, `.git/`,
  `.plugin-manager/` — plus credential files (`.env*`, `.npmrc`, `.yarnrc`,
  `.netrc`), which the marketplace refuses and which must not be uploaded.
- **Safety:** entry paths must be relative POSIX paths; absolute paths, drive
  letters and `..` segments are rejected before a ZIP is built.

Earlier versions guessed what a plugin needs at runtime (an allow-list of
`lib/**` and images, then a deny-list that still dropped `src/`). Every guess
dropped something a publisher meant to ship and the marketplace refused the
artifact for it, so the policy is now the publisher's answer rather than ours.

`include`/`exclude` predicates override the default policy for callers with a
different publishing contract. The default ZIP writer uses STORE (no
compression) for deterministic bytes; pass prebuilt bytes to `uploadArchive`
when deflate matters.

`test/huaqiu-upload.test.ts` records the wire contract with a stubbed `fetch`.
`test/huaqiu-upload.live.test.ts` contains read-only live probes and an opt-in
artifact-type matrix that performs real uploads; neither touches the network
unless explicitly enabled (see the comments in that file).

## Install

```bash
pnpm add @huaqiu/dsh-plugin-utils
```

No peer dependencies, no build step for consumers. Requires a DSH whose client
composition supplies `hostShell` (seeded in `AppWebEntry`); the server side only
needs `profileContext`, which every `dsh` profile launch provides.

## Workspace files (RC.2 browser boundary)

Use `workspaceFilesFor` for a mounted workspace's model/listing operations and
`workspaceReaderFor` for a read-only consumer. Both capture the named session,
working directory and optional non-local `hostId` by value. Keep relative paths
inside domain components and send only an SDK `WorkspaceLocation` across the
Gateway: use the absolute path on the intended host, or a relative read target
with a verified absolute `options.baseFile`. The Host still decides file access,
canonical paths and byte limits. No browser filesystem access or HTTP fallback.

For documents `documentWorkspaceScope` parses the SDK resource address and uses
its own explicit host (not a later active execution host). Only resolve relative
paths against a captured directory on the same host. A session mismatch, missing
root for a relative path, or invalid base-file coordinate returns a failed result
before dispatch; a Host rejection must remain a rejection. Standalone PCB review
report paths are already absolute local Host paths and do not follow the agent's
remote execution selection.

The SDK Remote types and strict generated codec tests are pinned to the candidate
version. The browser-safe SDK path helper is bundled into this utility entry;
never make the Desktop module loader resolve arbitrary npm dependencies.

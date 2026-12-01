# The three workbench plugins, built from source here

## The problem

`packages/` had three plugins with a `package.json`, a `cordis.patch.yml` and a
`lib/` — and no `src/`:

| package | `lib/` came from |
|---|---|
| `@huaqiu/dsh-engineering-workbench` | a tarball published from another repo |
| `@huaqiu/dsh-green-workbench` | the same |
| `@huaqiu/dsh-xiaoqiu` | the same |

They were placeholders. Nothing in this repo could rebuild them, nothing could
review a change to them, and the release lane had to carry an exception so the
publish gate would not notice they were not really part of it:

```js
// scripts/check-publish.mjs, before
const EXTERNAL_PREBUILT_PACKAGES = new Set([
  'dsh-engineering-workbench', 'dsh-green-workbench', 'dsh-xiaoqiu',
])
```

Their versions were whatever the foreign repo had published (`0.6.1`, `0.1.3`,
`1.1.0`) while every package here is lockstep `0.7.29`, so `pnpm bump` skipped
them, `pnpm -r build` had nothing to do for them, and `pnpm -r test` had nothing
to run. Two sources of truth, one of them invisible to `git log`.

## What was done

The standalone repositories (`~/code/dsh-engineering-workbench`,
`~/code/green-workbench`, `~/code/xiaoqiu`) were moved in, whole:

| package | source now in repo | build |
|---|---|---|
| `dsh-engineering-workbench` | `src/` (24 files), `test/` (8 files) | `tsdown` — host `.mjs` + browser `client.js` |
| `dsh-green-workbench` | `src/index.ts` + `src/client.js` (compiled since, see below) | `tsdown` — node seat + browser half |
| `dsh-xiaoqiu` | `src/` (DesktopPet.cs, atlas, client, host, manifest) | `build.mjs` — C# on Windows, copy + portrait inline everywhere |

Each now has the same four scripts as every other package here
(`typecheck`, `build`, `test`, `prepack`) and is version-bumped by `pnpm bump`.

### The green skin is compiled too (follow-up)

`dsh-green-workbench` was moved in as a hand-authored
`window.__ModuleLoader__.load({...})` script that `tsdown` copied byte for byte.
That kept the source in one 194-line factory function: no types, no component
boundaries, and a `package.json` reaching into `src/` to describe its own
output. It is now written the way `@huaqiu/dsh-ui-theme-huaqiu` is:

- `src/client/index.ts` declares `inject = ['theme', 'slots']` and `apply(ctx)`;
  the token dictionary, the two brand components and the stylesheet each moved
  to their own module. The script's single `require("react")` becomes ordinary
  imports (the build also picks up `react/jsx-runtime`, which the Loader
  provides to every client module).
- `tsdown` compiles the client as CJS and supplies the loader wrapper through
  `banner`/`intro`/`footer`, so the id is generated from the build config
  instead of being typed by hand in a script nobody compiles.
- The two rules that styled the panel's destination strip are deleted: the panel
  opens one destination per tab and no longer renders `[data-hardware-destinations]`,
  so both blocks had been matching nothing.

### The gate exception is gone

`EXTERNAL_PREBUILT_PACKAGES` is deleted. The three are discovered, versioned,
built, packed and published exactly like the rest, and the lockstep check now
covers all 27 publishable packages instead of excluding 3.

Dropping the exception exposed one real assumption in the gate: it required
`lib/index.d.mts` of every plugin. That is right for a package that exposes an
importable API, and meaningless for a plugin whose Host half *is* its entry
point — `lib/host.mjs`, called by the Loader, imported by nobody. The rule now
says what the contract actually is: a declared `types` path must exist, and a
package whose entry is a runtime `.mjs` is not asked to invent one.

### The workbench had to be re-attached to the product

The standalone `dsh-engineering-workbench` was moved out of
`dsh-pcb-eda-poc/packages/`, so its imports still pointed at sibling *sources*
by relative path:

```ts
import { mountModel } from '../../dsh-hardware-ui/src/client/glb'
import { parseMeshFile } from '../../dsh-hardware-ui/src/client/mesh-file'
```

`mesh-file.ts` no longer exists here, and `glb.ts` lost `mountModel` when the
`.stl`/`.obj` document renderer took over that job. Rather than restore two
helpers as a second renderer path, the panel now mounts through the same
document renderer the file gets in a tab:

```ts
const mounted = await mountModelDocument({
  bytes: new Uint8Array(buffer), path: model.path || model.name, container: host.current!, signal,
})
```

Same parsers, same unit conversion, same light rig, same disposal order — the
panel keeps only what actually differs, which is *which* file the user picked.
The five remaining relative imports (`transport`, `model`, `document/mount`,
`document/mount` for ECAD, `hardware-artifacts/src/order.ts`) resolve unchanged;
the workbench compiles and bundles those sources as it always did.

### The one artifact that needs Windows

`dsh-xiaoqiu`'s `lib/Xiaoqiu.exe` is C# compiled by Windows' own `csc.exe`. A
build on macOS or Linux cannot produce it, and a plugin whose window is missing
is not a smaller build of the plugin — it is a broken one. So the binary is
checked in at `packages/dsh-xiaoqiu/prebuilt/Xiaoqiu.exe`:

- `pnpm build` **on Windows** recompiles it from `src/DesktopPet.cs` and
  refreshes `prebuilt/` — the checked-in copy is a fallback, never the input;
- `pnpm build` **anywhere else** copies it into `lib/` and says so;
- with neither compiler nor prebuilt, the build warns instead of failing: the
  two scripts still ship, and a missing window is stated rather than hidden.

The assembly version is stamped from `package.json` during that compile, in a
temporary copy of the source, so a released exe cannot claim a release the
package does not have. `src/` (which holds the 2 MiB atlas, already embedded in
the exe) is the only package here not shipped in its own tarball.

## Verification

| Check | Result |
|---|---|
| `pnpm install` | lockfile unchanged — the three declare only what was already hoisted |
| `pnpm -r build` | 28 projects, all `Done`; `client.js` = 5.46 MB (EW), 9.7 kB (green, compiled), 12.6 kB + inlined portrait (xiaoqiu) |
| `pnpm -r typecheck` | the three pass; `dsh-ui-theme-huaqiu` fails as it did before this change (module augmentation, unrelated) |
| package tests | EW 27/27, green 21/21, xiaoqiu 6/6 |
| neighbourhood | `hardware-engineering` 16/16, `dsh-hardware-ui` 258/259, `hardware-artifacts` 177/191, `dsh-analytics` 19/20 — the failures are identical on a stashed clean tree |
| `pnpm check:publish` | **all 27 packages OK**, `all workspace DSH plugins classified (16 user-visible, 6 internal-only)` |
| `npm pack --dry-run` | xiaoqiu 2.2 MB / 6 files (exe included), green 4 kB / 8 files, EW 5.5 MB (client bundle) |
| bundle identity | built `client.js` in each package carries its own ModuleLoader id; xiaoqiu's portrait placeholder is gone from `lib/` |

Not verified here: the Windows compile path and `test/desktop_smoke.py` (needs
a Windows desktop, the installed DSH product and a real pointer). Both are
unchanged logic moved verbatim; the compile command, references, manifest and
resource name are asserted by `dsh-xiaoqiu/test/packaging.test.ts`.

## What this changes for the release

`pnpm bump` now moves all three with everything else, `pnpm publish:local`
builds them from this tree, and the manifest's internal-only set still keeps
them out of the plugin-update panel — they are bundle members, not products a
user installs on their own.

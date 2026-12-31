# @huaqiu/hardware-engineering

The Huaqiu Hardware Engineering **product bundle** for DeepSeek Harness.

It is not a plugin. It is the package a DSH profile selects so that the
Huaqiu plugins ship with the installation and activate on first launch, offline,
without HQ Edge. The Huaqiu theme and engineering workbench plugins, the plugin-market
panel and the Xiaoqiu desktop companion are bundled here too;
`@huaqiu/dsh-huaqiu-workbench-themes` is also offered as an end-user
catalog theme plugin for standalone profiles.

The local design workflow uses `hardware-design-workflow`, `eda-module-search`
and `kicad-part-selection` to prepare design inputs. The
`kicad-schematic-generation` skill can delegate drawing through
`generate_kicad_schematic`. The legacy generator has been retired.

The unfinished ERC and PCB review plugins are not part of this product
bundle. They remain standalone packages for explicit testing; the workbench
review surface and its finding navigation remain available to installed
review plugins.

This integration uses local workspace dependencies. The workflow, generation
and review packages are published to npm and listed as standalone plugins in
the release catalog.

Two bundled plugins are maintained outside this repository and consumed from
the registry at exact versions:

| Package | Pinned version | Mounted row |
|---|---|---|
| `@huaqiu/dsh-tool-ecad-selection` | `0.4.1` | `ecad-selection` |
| `@huaqiu/dsh-hqpcb-lite` | `0.1.0-20261215.3` | `huaqiu-dsh-hqpcb-lite` |

Every other bundled plugin is a workspace package. When bumping one of the
externally maintained plugins, update the dependency, its patch row (if its
`inject` changed) and the ledger together.

```jsonc
// $DSH_HOME/profiles/<profile>/package.json
{
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "@huaqiu/hardware-engineering"
      ]
    }
  }
}
```

## User feedback

The bundled `@huaqiu/dsh-feedback` adds an in-app feedback editor, My feedback,
and AI confirmation cards. It uses Fider email verification independently of
DSH sign-in. See `../dsh-feedback/README.md` for configuration, session scope
and safe handling of ambiguous submission results.

## What it owns

| Concern | Where |
|---|---|
| Product-level composition and activation order | `cordis.patch.yml` |
| The machine-readable copy of that composition | `src/index.ts` (`HARDWARE_ENGINEERING_PLUGINS`) |
| Exact plugin versions tested together | `package.json` `dependencies` |
| The DSH runtime compatibility gate | `package.json` `engines.dsh` |

Everything else — tools, services, client halves, host capability boundaries —
belongs to the individual plugin packages. This package must never import them.

## Why one row per plugin lives here

DSH resolves a loader row's module name from the runtime resolution table, which
is built by walking the **installation** dependency graph: `apps/cli` →
`@huaqiu/hardware-engineering` → this package's `dependencies`. That is why the
plugins are reachable from the installation anchor with no profile-local install
and no network access at boot.

Declaring a dependency installs a package. It does not activate it. The patch is
what inserts the rows.

## Row order

Row order carries no load semantics in DSH: activation is service-availability
driven, so a consumer waits in `pending` until its provider provides the service.
Providers are nevertheless written first so the file reads in dependency order.

The edges that matter:

- `huaqiu-tool-symbol-footprint` → `huaqiuAuth`, `huaqiuArtifacts`, `webServer`
- `huaqiu-plugin-market` → `webServer`, `pluginManager`
- all capability rows → `tools` / `skills` / `fs` / `webServer`

## Deliberately excluded

| Package | Why |
|---|---|
| `@huaqiu/dsh-eda-host` | Its 11 tools read an HQ Edge HTTP bridge that does not exist in the target runtime. |
| `@huaqiu/dsh-tool-plugin-update` | Update discovery/install is HQ Edge-owned business logic with no DSH-native equivalent. |
| `@huaqiu/dsh-hqsch` | Teaches TypeScript against HQ EDA; outside this product's workflow. |
| `@huaqiu/dsh-pcb-initial-placement` | Standalone skill plugin: HQ Edge bundles it from the release catalog, while this desktop bundle leaves it opt-in. |
| `@huaqiu/dsh-kicad-erc`, `@huaqiu/dsh-kicad-pcb-review` | Not ready for the product bundle; standalone packages remain available for testing. |

## Verification

```bash
pnpm --filter @huaqiu/hardware-engineering test    # patch ↔ ledger contract
pnpm --filter @huaqiu/hardware-engineering build
pnpm pack --filter @huaqiu/hardware-engineering    # then inspect the tarball
```

The contract test does not prove activation. That needs a real DSH boot; see
`M1-hardware-engineering-poc-report.md`.

产品包 build 会从 canonical release-manifest/plugins-release-manifest.json 的 pluginSetVersion 为反馈行盖章；用于没有 HQ Edge 安装记录的 Desktop / Web 反馈版本附注。该标识随实际加载的产品包传给反馈插件，不以 hardware-engineering 的 npm version 替代。

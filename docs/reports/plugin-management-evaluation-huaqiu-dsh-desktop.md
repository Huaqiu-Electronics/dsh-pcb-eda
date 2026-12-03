# Plugin management for Huaqiu DSH Desktop — evaluation

Revisions inspected:

| Repository | Revision |
| --- | --- |
| `deepseek-harness` | `7e62cc20365b6d4a32e5dff5e907962616572058` (2026-12-02, version `0.2.2-rc.1`) |
| `dsh-plugin/dsh-market` | `b13dfa1bbec8c0827ffe082989468ce8dd63afb7` (`dshmarket` 1.86.0) |
| `dsh-plugin/dsh-plugin-manager` | `df0a23258ed3761bcce12ad20958ba2c2a647a4c` (`@txc2768651338/dsh-plugin-manager` 0.9.0) |
| `dsh-plugin/awesome-dsh-plugin` | `a559f226bba4ad161b621c3b455a5aece871fee1` |
| `dsh-pcb-eda` | `c69d6a3797652f4590c445239d23d89d22bf0d55` |

## Executive summary

**Recommendation: option 1 — use the official DSH Plugins page and official profile lifecycle. Do not bundle `dsh-market` or `dsh-plugin-manager`.**

The official Host-side plugin manager is already present and active in the Desktop profile; only its browser-side Plugins page is switched off in this fork. Two Huaqiu-owned changes are needed:

1. Re-enable the official `ui-plugin-manager` row from `@huaqiu/hardware-engineering`'s bundle patch (the profile bundles are `dsh-base → dsh-web-app → @huaqiu/hardware-engineering`, so the product bundle patch is the last layer and can override the web-app row). This is not a DSH source edit and survives Desktop recovery, which only sanitizes the profile patch.
2. Remove `listedByDefault: false` from `@huaqiu/hardware-engineering/package.json` (`dsh.bundle`). With that flag, the product bundle disappears from both list and "More" after being switched off, so users cannot switch it back on from the UI.

No new plugin, no new installation/activation path, no HQ Edge dependency.

## 1. Official DSH implementation (source trace)

### UI → Host → Loader

- Browser page: `packages/client/ui-plugin-manager/src/client/index.ts:94-175`. It registers the `plugins` sidebar entry and main panel inside `ctx.remoteAccess.whenAccess('pluginManager/listBundles', …)`. Without the Remote grant the entry does not render.
- Installed view and filtering: `packages/client/ui-plugin-manager/src/client/PluginManagerPage.tsx:1571-1601`. It joins `listBundles` + `listPlugins` into cards; `HIDDEN_BUNDLES` are excluded; `listedByDefault: false` bundles are listed only when selected, profile-installed, or a row is running.
- Store/actions: `packages/client/ui-plugin-manager/src/client/manager-store.ts:555-588` (`packageView` joins rows to live Loader entries), `:813-823` (`setBundleEnabled`), `:855-861` (`setPluginEnabled`).
- Host Remote: `packages/boot/plugin-manager/src/index.ts:312` (`PluginManager extends TypertRemoteService`), Remote methods `listPlugins` `:464-481`, `listBundles` `:488-580`, `setPluginEnabled` `:831-842`, `setBundleEnabled` `:849-855`.
- Agent surface uses the same service: `packages/boot/plugin-manager/src/tools.ts:122-146` (`plugin_manager` list/set actions).

### Enumeration and persistence

- `listPlugins()` flattens `readProfilePatches('dsh', profileContext)`, intersects with `readPluginInventory()` (which reads `ctx.loader.entries()` directly — `packages/host/plugin-inventory/src/index.ts:82-103`), and attaches a stable `patchId` only when there is a unique, name-matching, addressable row under the root `include` tree. Otherwise `readOnlyReason` is `unaddressable` or `management-required`.
- `listBundles()` enumerates the union of selected bundles, profile dependencies, installation dependencies (`profile.installAnchor`), and the official on-demand catalog. `availability` distinguishes `profile` / `installation` / `missing`; installation-carried bundles have `removable: false` but remain switchable.
- A **row** toggle writes to the **profile** patch: `packages/boot/plugin-manager/src/patch.ts:25-78` (`writePluginEnabled`) appends/replaces a YAML override `{ id, disabled: !enabled }` in `<profile>/cordis.patch.yml`, preserving comments and using atomic writes.
- A **bundle** toggle writes `dsh.profile.bundles` in the profile `package.json` (`selectBundle`, `packages/boot/plugin-manager/src/index.ts:1168-1189`), retaining the installed dependency.
- Patch order is bundle layers → profile patch → `$DSH_HOME/cordis.patch.yml` → launch overlays: `packages/boot/app-boot/src/profile-context.ts:74-84`. The profile patch is therefore the official per-user layer; the global home patch is a higher layer.

### Application / lifecycle

- Every mutation runs under a file lock (`change`, `index.ts:1259-1297`) and `hmr.runExclusive` when HMR exists (`configure`, `:1210-1214`).
- With HMR: `reload()` calls `hmr.reconcileProfile(requiredIds)` (`index.ts:1247-1257`), which recomposes from the current patch files, evicts changed modules, stops/mounts affected rows, and publishes the runtime resolution (`packages/boot/hmr/src/index.ts:917-990`; `packages/boot/app-boot/src/index.ts:305-431`). **No restart is required.**
- Without HMR: the saved files still compose at startup and the result is `restart-required` (`index.ts:1247-1253`, `tools.ts:42-49`).
- Failures during recomposition are contained: rows stopped before a failed apply are restored (`app-boot/src/index.ts:409-430`). A newly enabled row that fails to start fails the operation and leaves the disable persisted; the user can still switch it off.

### Protection and built-ins

- `PROTECTED_PLUGINS` (`packages/util/official-bundles/src/plugin-manager.ts:8-18`) covers loader, include, HMR, API gateway, webserver, plugin inventory, manager UI, tools, etc. A row in the set receives `readOnlyReason: 'management-required'`; a bundle containing one is also protected (`index.ts:1198-1208`). The manager's own entry is always protected.
- `HIDDEN_BUNDLES` (`:24-33`) includes `dsh-base` and `dsh-web-app`. Their cards/detail pages are intentionally absent from the Plugins page; Settings keeps a read-only Plugin list (`ui-settings-plugin-inventory`). Core rows are therefore not per-row UI-toggleable, which is appropriate for recovery-critical components.
- `@huaqiu/hardware-engineering` is **not** hidden or protected. Its patch declares 13 ordinary rows (`dsh-pcb-eda/packages/hardware-engineering/cordis.patch.yml`), with no `!!js` guards, so all 13 are addressable by `setPluginEnabled`. Its manifest currently sets `dsh.bundle.listedByDefault: false` (`packages/hardware-engineering/package.json`).

### Desktop specifics

- Product home: `applyProductHome(process.env, …)` sets `DSH_HOME` to `~/.huaqiu-eda` unless explicitly overridden (`apps/desktop/src/main.ts:413`, `apps/desktop-host/src/cli.ts:19`; `packages/util/home-paths/src/index.ts:124-169`). Default upstream home is `~/.dsh`.
- Desktop profile directory: `resolveDesktopPaths()` → `$DSH_HOME/profiles/desktop` (`apps/desktop/src/paths.ts:17-21`); the host boots `profile: 'desktop'` with that resolved profile (`apps/desktop-host/src/index.ts:29-37`).
- Desktop template bundles: `dsh-base`, `dsh-web-app`, `@huaqiu/hardware-engineering` (`packages/util/official-bundles/src/bundles.ts:31-37`). The product bundle is an installation dependency of `@deepseek-ai/dsh`, so it is resolvable without profile-local install.
- Host `plugin-manager` row is enabled for profile-backed hosts and `hmr` is enabled (`packages/bundle/base/cordis.patch.yml:20-30`).
- **Gap:** `packages/bundle/web-app/cordis.patch.yml:323-330` sets `ui-plugin-manager` to `disabled: true` ("This fork ships no plugin management"). The Host API is live, but no sidebar Plugins entry opens. `ui-settings-plugin-inventory` remains enabled at `:332-336` (read-only).
- Startup recovery: `DesktopFatalRecovery` calls `DesktopProjectManager.disableAllPlugins()` (`apps/desktop/src/main.ts:116-124`), which invokes `sanitizeProfile` (`apps/desktop/src/project-manager.ts:81-83`; `packages/boot/app-boot/src/profile-sanitize.ts:18-34`): it backs up and removes the **profile** patch and rewrites the bundle list to the desktop template. The **global home patch is explicitly left unchanged**. Any enablement written only into the profile patch would be lost by recovery; an override in the Huaqiu bundle patch would not.

## 2. `dsh-market` (reject)

- `package.json`: package `dshmarket` 1.86.0; `dsh.bundle.patch = ./cordis.patch.yml` (single row `dsh-market`, name `dshmarket`); host/client split; runtime deps `js-yaml`, `undici`; peer ranges include `dsh-settings ^0.2.2-rc.1`, so the version range matches this DSH revision. Shipped client bundle `client/client.js` is ~1.3 MB (repo 82 MB with tests/site/assets).
- Its own enable/disable path is not the official Remote: `src/routes.ts:1286-1371` writes its own durable state in `.dsh-market/state.json`, calls `themes.setEntryDisabled` / `hotMount` / `hotUnmount`, and edits loader entries and the profile patch itself (`src/themes.ts:242-314`). HMR is integrated by structural detection and `hmr.reconcileProfile()` (`src/self-reload.ts:13-19, 41-65, 231-246`). This creates a second source of truth alongside `pluginManager`.
- Its UI is a **tab inside the official Plugins page**: `src/client/index.ts:274-305` registers `plugins.tab`; `:521-524` registers `plugins.add.actions`. With the fork's `ui-plugin-manager` row disabled, the slot never exists and the market's primary UI is unreachable. Its README install instructions also assume the official page's **Add plugin** dialog.
- External dependencies are substantial: catalog `https://awesome-dsh-plugin.com/plugins.json` (`src/regions.ts:103`), telemetry `https://t.dshmarket.com/v1/ping` (`src/telemetry.ts:21`), GitHub API/raw and GitHub proxies (`src/discovery-compatibility.ts:128-137`, `src/regions.ts:85-86`), npm registries, giscus script injection, WebDAV backup, sponsor links.
- It is a complete marketplace (install/update/uninstall/backup/channels/sponsors), not a minimal enable/disable control. It provides nothing necessary beyond the official page for this requirement, and depends on that page being enabled.

## 3. `dsh-plugin-manager` (reference only, do not bundle)

- `package.json`: `@txc2768651338/dsh-plugin-manager` 0.9.0; engines `dsh >=0.1.0-rc.0 <0.3.0-0`; only `js-yaml` runtime dependency; shipped `lib/` ~604 KB. Its hand-written Typert artifact includes `model: { services: [], events: [], objects: [] }` (`src/typert-host.ts:177`), matching DSH 0.2.2's loader validation (`packages/typert/loader/src/index.ts:90-148`), so a wiring smoke test is still required but the shape is plausible.
- Enable/disable writes the **global** patch: `src/index.ts:530-581` calls `setRowDisabled()` on `$DSH_HOME/cordis.patch.yml` (`dshHome()` `:63-78`, `globalPatchPath()` `:75-78`), relying on the HMR watcher rather than `pluginManager`/`reconcileProfile`. It keeps its own backups and `.dsh-market`-style state under `$DSH_HOME/plugin-manager/`.
- Because the home patch is applied above the profile patch (`profile-context.ts:74-84`) and Desktop recovery deliberately leaves it untouched, a disable/enable written here can override official profile toggles and can survive recovery in a state the user cannot see in the official page.
- Protection is a static local list: `SYSTEM_MODULES` and `SYSTEM_ROW_IDS` (`src/catalog.ts:290-354`) cover the bootstrap/plugin-manager rows; `toggleGuard` (`src/index.ts:414-432`) also refuses `!!js`-guarded rows. This list does not track official `PROTECTED_PLUGINS`; e.g. `@deepseek-ai/dsh-client-ui-plugin-manager` is not protected there. Its own row id `dsh-plugin-manager` is protected, so a direct self-disable is refused, but bundle-level removal through another surface still removes the UI.
- It has no bundle-layer concept: it toggles individual Loader rows only. It cannot switch `@huaqiu/hardware-engineering` on/off as a unit or update `dsh.profile.bundles`.
- Its backup import writes profile `dependencies` and `dsh.profile.bundles` directly and then prints `dsh plugin … install` (`src/index.ts:680-739`), i.e. a second installation/activation mechanism, which the task constraints exclude.
- UI: registered only as `settings.plugins.tab` (`src/client/index.ts:111-119`) and still available in this DSH revision (`packages/client/ui-settings-plugins/src/client/index.ts:83`), but it has no Remote access gate.
- Useful as an implementation reference for comment-preserving YAML edits and guard handling; unsafe to bundle as-is.

## 4. `awesome-dsh-plugin` candidates

The checked-out repo contains catalog metadata only (`data/plugins/*.yml`), not source. Entries whose primary function is installed-plugin enable/disable:

- `runcat-tommy/dsh-plugin-runcat-inventory` — table of installed plugins, HMR enable/disable, uninstall and update reminders.
- `MutaLucem/dsh-plugin-integration` — installed-plugin discovery, tags, one-click enable/disable, failure diagnosis.
- `AnJiaqi0926/dsh-plugin-switchboard` — sidebar toggles grouped by origin, restart-needed flags, plus a Discover tab.
- `LTao96/dsh-plugin-overview` — local overview and toggles, explicitly no installer.
- `Eveneve-night/dsh-plugin-steward` — installed-plugin list/global toggles with per-conversation tool hiding and AI labels.
- `xingzhen199186/dsh-insight-tree` — Loader-tree observability with enable/disable/update/uninstall and an out-of-host failure page.
- `nonentity303/dsh-drydock` — grouped enable/disable plus an out-of-engine rescue server on port 3081; the out-of-engine activation/rescue layer conflicts with the constraints.
- `Starfie1d1272/dsh-builtin-toggles` is not a plugin manager: it controls nine reviewed DSH Web UI leaves.

None is checked out, none has been verified against revision `7e62cc2`, and several explicitly add their own patch-writing, installers, or external rescue services. No reason to prefer any of them over the official page.

## 5. Options compared

| Option | Verdict |
| --- | --- |
| 1. Official Plugins page only | **Recommended.** Official persistence, official HMR, protected core, recovery-compatible; two small Huaqiu-owned manifest/patch changes make it reachable and reversible. |
| 2. Bundle `dsh-market` | Reject. Depends on the official page's slot, duplicate enable/disable state, external catalog/telemetry/GitHub dependencies, ~1.3 MB client, full marketplace beyond scope. |
| 3. Bundle `dsh-plugin-manager` | Reject. Writes global patch, bypasses official Remote/lifecycle, incompatible protection model, no bundle-level control, backup import adds an activation mechanism, can strand users without UI. |
| 4. Small Huaqiu-specific manager | Unnecessary for the stated requirement. Only justified if the product must hide installation or expose toggles for `dsh-base`/`dsh-web-app` rows; it must then use `pluginManager` Remote and profile patch only. |

## 6. Recommended solution and minimum changes

All changes are in `dsh-pcb-eda`, not in DSH source:

1. `packages/hardware-engineering/cordis.patch.yml` — add a row that re-enables the official page, e.g. `- id: ui-plugin-manager` / `disabled: false` (the file already overrides `ui-brand-official` from another bundle, so this is the established pattern). The product bundle is applied after `dsh-web-app` and the override survives `sanitizeProfile`.
2. `packages/hardware-engineering/package.json` — remove `dsh.bundle.listedByDefault: false` so the bundle remains on **Installed plugins** after the user disables it and can be re-enabled from the UI.
3. No changes to `deepseek-harness`, no bundled third-party manager, no HQ Edge dependency, no global-patch writes, no new installer.

Optional non-blocking follow-up: keep the read-only Settings → Plugins → Plugin list tab enabled (already is) so users can inspect hidden built-in rows.

## 7. Focused E2E acceptance plan

1. **Visible and reachable.** Fresh Desktop profile under `$DSH_HOME/profiles/desktop`: sidebar **Plugins** entry opens; **Installed plugins** shows `@huaqiu/hardware-engineering` with its 13 rows active. No manager plugin is installed.
2. **Row toggle live.** Disable `huaqiu-xiaoqiu` → `<profile>/cordis.patch.yml` gains `{ id: huaqiu-xiaoqiu, disabled: true }`; its fiber unmounts without restart and the row shows off. Re-enable → override removed/reset, fiber active.
3. **Bundle toggle live.** Disable the whole `@huaqiu/hardware-engineering` bundle → `dsh.profile.bundles` drops it, rows stop, the card is still visible; re-enable → bundle list restored and rows start. Profile `dependencies` unchanged.
4. **Persistence.** Disable one row and the bundle; restart Desktop; both states persist. Re-enable both from the UI.
5. **Protection.** Attempt to disable the official `plugin-manager`, `hmr`, or UI plugin-manager row → refused with `management-required`; no patch write. Built-in `dsh-base` / `dsh-web-app` cards remain absent but are visible in Settings' read-only inventory.
6. **Recovery.** Inject a startup-failing third-party row; use Desktop's fatal recovery **Disable plugins**. Verify the profile patch is backed up to `cordis.patch.yml.bak-*`, the desktop bundle list is restored, the Plugins entry is still visible, and the Huaqiu bundle can be re-enabled from the page.
7. **No side effects.** During 1–6 no `$DSH_HOME/cordis.patch.yml`, `.dsh-market/state.json`, or `plugin-manager/catalog.json` is created/modified, and no external management catalog/telemetry endpoint is contacted.

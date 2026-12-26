# Code Spec: Unified Management of Bundle-Contained Plugins in Huaqiu Plugin Market

## 1. Objective

Extend `@huaqiu/dsh-plugin-market` to manage individual plugins contained within DSH bundles through the existing **Installed** view.

The marketplace must be the single user-facing entrypoint for plugin management.

Users must be able to enable or disable an individual plugin without disabling, uninstalling, or modifying its parent bundle.

This capability must work for **arbitrary DSH bundles**, including:

- Huaqiu official bundles, such as `hardware-engineering`.
- Third-party bundles.
- Future bundles with independently manageable plugin entries.
- Bundles containing a mixture of protected and independently manageable plugins.

### 1.1 Design principles

1. Reuse the existing Installed UI. Do not introduce a dedicated Built-in Components section or page.
2. Reuse the existing `Official` tag and item presentation conventions.
3. Treat bundle-contained plugins as normal installed plugin entries from the UI's perspective.
4. Preserve the distinction between package management and runtime plugin management.
5. Delegate plugin enablement to the native DSH plugin manager.
6. Do not modify bundle manifests or shipped bundle composition to persist user enablement choices.
7. Do not introduce special handling for `hardware-engineering`.
8. Preserve existing standalone plugin installation, update, uninstall, and enablement behavior.
9. Avoid duplicating DSH runtime inventory or plugin metadata in marketplace-specific registries.

## 2. Existing implementation to preserve

The current DSH plugin manager already exposes the fundamental operations:

```ts
pluginManager.listBundles();
pluginManager.setBundleEnabled(name, enabled);

pluginManager.listPlugins();
pluginManager.setPluginEnabled(entryId, enabled);
```

`setBundleEnabled()` changes bundle selection in the DSH profile.

`setPluginEnabled()` changes an individual plugin entry's enabled state through the native profile patch mechanism.

The latter already handles:

- Finding the plugin entry.
- Rejecting unknown or read-only entries.
- Persisting enablement overrides in the user profile.
- Reloading the affected plugin.
- Returning change outcomes, including overridden state where applicable.

**Do not reimplement these mechanisms in the marketplace.**

The existing marketplace lifecycle and service currently manage packages and bundles, but do not yet expose generic individual-plugin management.

Relevant implementation areas:

- `packages/dsh-plugin-market/src/host/install-service.ts`
- `packages/dsh-plugin-market/src/host/lifecycle.ts`
- `packages/dsh-plugin-market/src/host/service.ts`
- `packages/dsh-plugin-market/src/shared/contracts.ts`
- `packages/dsh-plugin-market/src/host/routes.ts`
- `packages/dsh-plugin-market/src/client/api.ts`
- `packages/dsh-plugin-market/src/client/app.tsx`

The implementation should extend these existing paths rather than introduce a parallel management subsystem.

## 3. Terminology and ownership model

The implementation must distinguish three concepts.

| Concept | Responsibility |
|---|---|
| Package | Distribution, installation, update, and removal |
| Bundle | A collection of plugins selected and loaded by DSH |
| Plugin entry | An individual runtime plugin that can potentially be enabled or disabled |

A plugin may be installed as part of a bundle without being an independently installed package.

For example:

```text
hardware-engineering
├── provider plugin
├── part-search plugin
├── schematic capability
├── PCB capability
└── presentation plugin
```

The bundle remains the distribution unit. Its individual plugin entries become independently manageable where the DSH runtime permits it.

The marketplace must never mistake an individual runtime plugin entry for an independently installed npm package.

### 3.1 Management ownership

| Operation | Standalone plugin | Bundle-contained plugin | Parent bundle |
|---|---:|---:|---:|
| Enable | Yes | Yes, if manageable | Yes |
| Disable | Yes | Yes, if manageable | Yes |
| Install | Yes | No | Yes |
| Update | Yes | No | Yes |
| Uninstall | Yes | No | Yes |
| Share/publish | Existing behavior | No independent package action | Existing behavior |

The marketplace must derive these capabilities from ownership and runtime restrictions rather than relying on UI assumptions.

## 4. Normalized installed-plugin inventory

Introduce a unified inventory contract for the Installed view.

The contract should normalize standalone and bundle-contained plugin entries without hiding their ownership differences.

Use the existing shared types where possible. The following is the intended semantic shape, not a requirement to duplicate existing types.

```ts
type PluginSource = 'standalone' | 'bundle';

interface InstalledPlugin {
  id: string;
  name: string;

  enabled: boolean;

  source: PluginSource;

  bundle?: {
    name: string;
    displayName?: string;
  };

  official?: boolean;
  version?: string;

  capabilities: {
    enable: boolean;
    disable: boolean;
    update: boolean;
    uninstall: boolean;
  };

  readOnlyReason?: string;
}
```

### 4.1 Identity requirements

`id` must be stable enough to identify the same runtime plugin entry across inventory refreshes and management operations.

For bundle-contained entries, use the native DSH plugin entry identity.

Do not use the plugin display name as the primary identity.

Do not assume that two entries with the same module name are necessarily the same entry.

If the existing DSH `PluginInfo` does not expose sufficient ownership or identity information, extend the generic Harness inventory contract.

Do not introduce a `hardware-engineering`-specific identity mapping.

### 4.2 Capability semantics

Capabilities must describe what the host can actually perform.

For a normal bundle-contained plugin:

```ts
{
  enable: true,
  disable: true,
  update: false,
  uninstall: false
}
```

For a protected or unaddressable plugin:

```ts
{
  enable: false,
  disable: false,
  update: false,
  uninstall: false
}
```

For a standalone marketplace-managed plugin, preserve the existing capabilities and lifecycle behavior.

The UI must not infer capabilities from `source`, `official`, or the presence of a bundle name.

### 4.3 Official metadata

The `Official` tag remains existing marketplace metadata.

It must not be used to determine:

- Whether an entry belongs to a bundle.
- Whether an entry is enabled.
- Whether an entry is protected.
- Whether an entry can be disabled.

Official status and management capabilities are independent properties.

Do not introduce a second `Built-in` tag or another special classification solely for bundle-contained plugins.

## 5. DSH adapter changes

### 5.1 Extend PluginManagerPort

Extend the existing native manager abstraction in:

`packages/dsh-plugin-market/src/host/install-service.ts`

Conceptually:

```ts
interface PluginManagerPort {
  listBundles(): Promise<BundleInfo[]>;

  setBundleEnabled(
    name: string,
    enabled: boolean,
  ): Promise<ChangeResult>;

  listPlugins(): Promise<PluginInfoLike[]>;

  setPluginEnabled(
    entryId: PluginEntryId,
    enabled: boolean,
  ): Promise<ChangeResult>;
}
```

Use the actual DSH types wherever they are available.

Avoid maintaining marketplace-specific copies of native types unless required by a package boundary.

### 5.2 PluginInfoLike

The marketplace adapter needs at least:

```ts
interface PluginInfoLike {
  entryId: PluginEntryId;
  moduleName: string;
  enabled: boolean;

  patchId?: string;
  readOnlyReason?: string;

  // Ownership information, if exposed by the runtime.
  bundleName?: string;
}
```

This is a conceptual minimum. Keep compatibility with the actual native return type.

### 5.3 Bundle ownership resolution

The marketplace must associate each runtime plugin entry with its owning bundle.

Preferred order:

1. Use explicit ownership metadata supplied by the DSH runtime.
2. If the runtime does not expose ownership, extend the generic Harness inventory to provide it.
3. Only use an existing stable and documented loader/profile relationship if it unambiguously identifies the owning bundle.

Do not infer ownership from:

- Package names.
- Plugin display names.
- Huaqiu-specific package conventions.
- Hardcoded lists of bundle members.
- The `Official` tag.

If ownership cannot be resolved reliably, return an explicit unresolved/unsupported state rather than assigning an incorrect parent bundle.

### 5.4 Disabled plugin discovery

`listPlugins()` must expose disabled entries as well as enabled entries.

The marketplace must not treat an absent entry as disabled.

The inventory must provide enough information to distinguish:

- Enabled and manageable.
- Disabled and manageable.
- Enabled but read-only.
- Disabled but read-only.
- Missing or unresolved runtime entries.

If the current native inventory cannot reliably expose disabled entries or stable entry IDs, fix that at the Harness layer.

## 6. Generic lifecycle implementation

Extend:

`packages/dsh-plugin-market/src/host/lifecycle.ts`

The lifecycle should expose normalized installed plugin inventory and individual plugin enablement.

Conceptually:

```ts
interface Lifecycle {
  // Existing methods remain unchanged.
  list(): Promise<InstalledItem[]>;
  find(name: string): Promise<InstalledItem | undefined>;
  bundle(name: string): Promise<BundleInfo | undefined>;
  bundles(): Promise<BundleInfo[]>;

  setEnabled(
    name: string,
    enabled: boolean,
  ): Promise<ChangeResult>;

  // New generic plugin operations.
  listInstalledPlugins(): Promise<InstalledPlugin[]>;

  setPluginEnabled(
    pluginId: PluginEntryId,
    enabled: boolean,
  ): Promise<ChangeResult>;
}
```

Do not overload the existing `setEnabled(name, enabled)` method.

Its existing meaning is bundle-level enablement. Keep that behavior intact.

### 6.1 Inventory composition

`listInstalledPlugins()` should:

1. Read the current DSH bundle inventory.
2. Read the current DSH plugin inventory.
3. Resolve each plugin entry's ownership.
4. Retrieve marketplace metadata where available.
5. Merge standalone plugin records with bundle-contained runtime entries.
6. Calculate actual management capabilities.
7. Return a normalized inventory.

The output must not contain duplicate entries for the same runtime plugin.

### 6.2 Standalone plugin compatibility

Existing standalone marketplace installation behavior must remain unchanged.

Do not force standalone plugins through bundle-specific management.

Do not change the meaning of existing package installation records or `installed.json`.

Continue using the existing marketplace artifact inventory for package operations.

The new runtime inventory complements that artifact inventory; it does not replace package ownership records.

### 6.3 Bundle-contained plugin handling

For a bundle-contained plugin:

- Use the DSH runtime entry identity.
- Use `pluginManager.setPluginEnabled()`.
- Do not create a standalone installation record.
- Do not modify `installed.json`.
- Do not change the parent bundle's selected state.
- Do not alter the bundle's shipped manifest.
- Do not directly edit `cordis.patch.yml`.

User enablement overrides belong in the DSH user profile, managed by the native plugin manager.

## 7. Host service API

Extend:

`packages/dsh-plugin-market/src/host/service.ts`

Add generic methods:

```ts
interface PluginMarketService {
  // Existing methods remain unchanged.

  installedPlugins(): Promise<InstalledPlugin[]>;

  setPluginEnabled(
    pluginId: PluginEntryId,
    enabled: boolean,
  ): Promise<PluginManagementResult>;
}
```

The names should follow existing project conventions if equivalent methods already exist.

### 7.1 Enable/disable flow

The host operation must:

1. Validate the plugin ID.
2. Resolve the plugin from the current runtime inventory.
3. Reject unknown entries.
4. Verify that the entry is bundle-contained or otherwise eligible for this operation.
5. Verify that the requested operation is permitted.
6. Apply protected-plugin and management-entrypoint restrictions.
7. Call the native `setPluginEnabled()`.
8. Refresh the runtime inventory.
9. Return the actual resulting state and native change outcome.

The host must enforce these restrictions independently of the client UI.

### 7.2 Result contract

Use the existing `ChangeResult` and marketplace result conventions where possible.

The semantic result should distinguish:

```ts
interface PluginManagementResult {
  pluginId: PluginEntryId;
  enabled: boolean;

  applied: boolean;
  restartRequired?: boolean;
  overridden?: boolean;

  reason?: string;
}
```

Do not claim that a plugin was enabled or disabled before the native operation succeeds.

If the native runtime reports an overridden state, expose it rather than silently reporting success.

If a restart is required, report it explicitly.

Do not invent a restart requirement if the native operation does not report one.

### 7.3 Error handling

Handle at least:

- `unknown-plugin`
- `management-required`
- `unaddressable`
- Unsupported ownership.
- Invalid operation for a bundle-contained entry.
- Native plugin manager failure.
- Conflicting or stale inventory.
- Protected management entrypoint.

Preserve existing error mapping conventions.

## 8. Host routes and client API

Extend:

- `packages/dsh-plugin-market/src/host/routes.ts`
- `packages/dsh-plugin-market/src/client/api.ts`

Add operations equivalent to:

```ts
installedPlugins(): Promise<InstalledPlugin[]>;

setPluginEnabled(
  pluginId: PluginEntryId,
  enabled: boolean,
): Promise<PluginManagementResult>;
```

Requirements:

1. Use the existing marketplace transport and validation conventions.
2. Validate request parameters at the host boundary.
3. Do not expose direct DSH profile patch editing through the client API.
4. Do not expose arbitrary package or filesystem paths.
5. Keep bundle-level operations separate from plugin-level operations.
6. Preserve backward compatibility with existing clients where practical.

If the project uses Zod for shared contracts, define request and response schemas there and reuse them on both sides.

## 9. Installed UI changes

Modify the existing Installed view in:

`packages/dsh-plugin-market/src/client/app.tsx`

Do not create a separate tab, page, section, or component hierarchy solely for bundle-contained plugins.

### 9.1 Unified presentation

Standalone and bundle-contained plugins should use the same installed-item presentation.

For bundle-contained plugins:

- Show the existing plugin name and metadata.
- Preserve the `Official` tag when applicable.
- Optionally show the parent bundle name as secondary metadata.
- Show the existing enabled/disabled state.
- Reuse the existing enable/disable interaction.

The user should not need to understand DSH bundle internals to manage an individual plugin.

### 9.2 Available actions

The UI should derive actions from `capabilities`.

| Capability | UI behavior |
|---|---|
| `enable` | Show enable action |
| `disable` | Show disable action |
| `update` | Show existing update action |
| `uninstall` | Show existing uninstall action |

For bundle-contained entries, update and uninstall should normally be unavailable.

Do not display misleading actions and then reject them only after a user clicks.

### 9.3 State handling

The UI must handle:

- Loading inventory.
- Empty inventory.
- Enabled state.
- Disabled state.
- Enable/disable in progress.
- Successful state refresh.
- Restart required.
- Overridden result.
- Read-only entry.
- Operation failure.

On a successful mutation, refresh the affected inventory entry from the host.

Do not optimistically update the state without reconciling the native result.

Prevent duplicate requests while an operation is in progress.

### 9.4 Filtering and search

Preserve existing Installed search and filters.

Bundle-contained entries must participate in the same filtering and search behavior as other installed entries.

Do not make `Official` a proxy for bundle membership.

## 10. Protection and dependency policy

### 10.1 Management entrypoint protection

The marketplace must not allow a user to disable the plugin-management entrypoint through its own UI or host API.

The protection must be enforced on the host side.

The implementation must not assume that every marketplace installation is automatically protected by the generic Harness `PROTECTED_PLUGINS` list.

Use the native runtime protection state where applicable and add a marketplace host policy for its own management entrypoint if required.

The parent bundle must also not be accidentally disabled through an individual plugin action.

### 10.2 Other protected plugins

Respect the native `readOnlyReason` and existing DSH protection rules.

A read-only plugin must not be made manageable simply because it appears in the marketplace inventory.

### 10.3 Dependencies

Bundles may contain providers and dependent capabilities.

Disabling a provider can leave dependent plugins unable to initialize or operate.

The first implementation should:

- Respect native plugin manager restrictions.
- Avoid disabling protected management infrastructure.
- Preserve existing plugin dependency behavior.
- Provide a warning where dependency information is available and reliable.

Do not introduce a new dependency resolver in the marketplace.

Do not duplicate bundle dependency metadata in a second marketplace registry.

If dependency metadata is needed for reliable warnings or prevention, expose it through the generic DSH runtime contract.

For the initial implementation, do not block every provider disablement based on guessed dependencies.

## 11. Arbitrary bundle support

This requirement is mandatory.

The implementation must not contain special-case logic such as:

```ts
if (bundleName === 'hardware-engineering') {
  // Special plugin discovery or management.
}
```

It must work with any bundle whose runtime entries are discoverable and manageable through the DSH plugin manager.

Test at least:

1. A Huaqiu bundle.
2. A third-party bundle.
3. A bundle with multiple independently manageable entries.
4. A bundle containing a protected entry.
5. A bundle containing a mixture of manageable and read-only entries.

The marketplace must not need to know the internal plugin composition of a bundle.

## 12. Harness changes: only when necessary

The existing DSH row-level enablement API should be reused.

Do not expand the Harness plugin manager unnecessarily.

First verify whether the current inventory can provide:

- Stable plugin entry identity.
- Enabled and disabled entries.
- Module identity.
- Read-only reason.
- Bundle ownership.

If any of these are missing or ambiguous, add the smallest generic extension to:

`deepseek-harness/packages/boot/plugin-manager/`

The extension should provide runtime metadata, not Huaqiu-specific policy.

Potential generic metadata:

```ts
interface PluginInfo {
  entryId: PluginEntryId;
  moduleName: string;
  enabled: boolean;

  patchId?: string;
  readOnlyReason?: string;

  bundleName?: string;
}
```

Only add fields that cannot already be derived reliably from existing runtime data.

Do not introduce a second plugin manager or duplicate the profile patch persistence mechanism.

## 13. Testing requirements

Add tests under:

`packages/dsh-plugin-market/test/`

Extend existing tests rather than duplicating test infrastructure.

### 13.1 Inventory tests

- Standalone plugin appears in the normalized inventory.
- Bundle-contained plugin appears in the same inventory.
- Bundle ownership is resolved correctly.
- Disabled bundle-contained plugin remains visible.
- Enabled state matches native runtime state.
- Official metadata is preserved.
- Duplicate runtime entries are not returned.
- Unknown ownership is not guessed.
- Read-only entries expose no unsupported actions.

### 13.2 Enable/disable tests

- Enable a disabled bundle-contained plugin.
- Disable an enabled bundle-contained plugin.
- Sibling plugins remain unchanged.
- Parent bundle remains enabled.
- Re-enable after disable without reinstalling the bundle.
- State persists after runtime restart.
- Native errors are propagated correctly.
- Overridden outcomes are represented correctly.
- Restart-required outcomes are represented correctly when returned by the native manager.

### 13.3 Arbitrary bundle tests

- Manage a plugin inside `hardware-engineering`.
- Manage a plugin inside a third-party bundle.
- Manage multiple plugins from different bundles.
- Manage a plugin in a bundle that is not known to the marketplace at build time.
- Confirm there is no bundle-name-specific implementation dependency.

### 13.4 Protection tests

- Protected plugins cannot be disabled.
- Unaddressable plugins cannot be disabled.
- Marketplace management entrypoint cannot be disabled through the host API.
- Invalid plugin IDs are rejected.
- A bundle-contained plugin cannot be uninstalled independently.
- A bundle-contained plugin cannot be updated independently.
- An individual plugin action cannot change parent bundle selection.

### 13.5 Regression tests

Verify existing behavior remains unchanged:

- Standalone install.
- Standalone update.
- Standalone uninstall.
- Standalone enable/disable.
- Bundle install.
- Bundle update.
- Bundle uninstall.
- Bundle-level enable/disable.
- Existing Installed filtering and `Official` tag behavior.

### 13.6 Profile persistence tests

Verify:

- Enablement is persisted through the native DSH profile mechanism.
- Repeated operations do not create redundant overrides.
- Existing profile patch content is preserved.
- Marketplace code does not directly modify bundle YAML.
- Bundle updates do not silently discard user-level plugin enablement overrides.

## 14. Implementation sequence

Implement in this order.

### Phase 1 — Runtime contract verification

Inspect the existing Harness implementation and tests.

Confirm whether `listPlugins()` already provides enough information for stable entry identity, disabled-entry discovery, and bundle ownership.

If not, implement the smallest generic Harness enhancement first.

**Deliverable:** a reliable native plugin inventory and row-level management contract.

### Phase 2 — Marketplace host integration

Extend:

- `install-service.ts`
- `lifecycle.ts`
- `service.ts`
- `contracts.ts`
- `routes.ts`

Implement generic normalized inventory and plugin-level enablement.

**Deliverable:** host-side API that supports standalone and bundle-contained plugin entries without confusing package and runtime ownership.

### Phase 3 — Client API and Installed UI

Extend:

- `client/api.ts`
- `client/app.tsx`

Reuse the existing Installed item and action patterns.

Preserve the `Official` tag.

**Deliverable:** one unified Installed experience.

### Phase 4 — Integration and regression tests

Test actual DSH runtime behavior, profile persistence, arbitrary bundle support, protected entries, and standalone lifecycle regression.

**Deliverable:** verified end-to-end implementation.

## 15. Non-goals

Do not implement:

- A separate Built-in Components tab or section.
- A separate bundle plugin manager UI.
- A special `hardware-engineering` integration.
- A marketplace-owned plugin enablement database.
- Direct modification of `cordis.patch.yml`.
- Direct modification of DSH profile patch files.
- Independent installation of bundle-contained plugins.
- Independent update or uninstall of bundle-contained plugins.
- A new plugin dependency resolver.
- A replacement for the existing DSH plugin manager.
- A new marketplace package ownership model.

## 16. Definition of done

The implementation is complete when:

1. All installed plugins are represented consistently in the existing Installed view.
2. Bundle-contained plugins can be enabled and disabled individually.
3. The existing `Official` tag is preserved.
4. Bundle membership is generic and not hardcoded.
5. Any supported DSH bundle can expose individually manageable plugins.
6. Individual plugin changes do not affect sibling plugins or parent bundle selection.
7. User choices persist through the native DSH profile mechanism.
8. Bundle-contained plugins cannot be independently uninstalled or updated.
9. Protected entries and the marketplace management entrypoint cannot be disabled through the marketplace.
10. Existing standalone plugin and bundle package lifecycle behavior passes regression tests.

**Final architectural constraint:** Huaqiu Plugin Market owns the user-facing management experience and marketplace package lifecycle. DeepSeek Harness owns runtime plugin identity, bundle composition, enablement persistence, and plugin loading. The marketplace integrates with those native capabilities; it must not become a second implementation of the DSH plugin manager.
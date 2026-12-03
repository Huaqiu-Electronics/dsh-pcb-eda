# Task: Evaluate Plugin Management for Huaqiu DSH Desktop

## Objective

Determine whether Huaqiu DSH Desktop needs an additional plugin-management plugin or can use the official DSH Plugins page.

Primary requirement: users must be able to independently enable and disable installed plugins, including Huaqiu built-in plugins.

Repositories:

- `dsh-plugin/awesome-dsh-plugin`
- `deepseek-harness`
- Candidate: `dsh-market/dsh-market`
- Candidate: `2768651338/dsh-plugin-manager`

## Investigation

### 1. Audit the official DSH implementation

Inspect the checked-out `deepseek-harness` revision.

Identify:

- The native Plugins page and its Installed view.
- How installed plugins are enumerated.
- Whether individual plugins can be enabled and disabled.
- The underlying persistence mechanism.
- How changes are applied: HMR, reload, or application restart.
- How system/built-in plugins are protected.
- Whether bundled plugins support the same lifecycle as user-installed plugins.
- How Desktop resolves its active profile and DSH_HOME.

Trace the implementation from UI through Host APIs to the Loader. Do not rely exclusively on README documentation.

### 2. Evaluate dsh-market

Inspect:

- `package.json` and `dsh.bundle`.
- Host/client architecture.
- Plugin enable/disable implementation.
- Profile patch modification.
- HMR integration.
- Desktop-specific behavior.
- External network dependencies.
- Runtime dependencies and package size.
- Compatibility with our exact DSH revision.

Determine whether it provides anything necessary beyond the official Plugins page.

### 3. Evaluate dsh-plugin-manager

Inspect:

- `package.json` and bundle manifest.
- Enable/disable implementation.
- Global patch file handling.
- Plugin protection rules.
- Settings UI integration.
- DSH API and dependency compatibility.
- Whether it can safely manage built-in bundles.
- Whether its own disable operation can leave users without a management UI.

Determine whether it is suitable for direct bundling or only useful as an implementation reference.

### 4. Inspect awesome-dsh-plugin

Identify other plugin-management candidates, but prioritize projects whose primary functionality is installed-plugin enable/disable rather than a complete marketplace.

### 5. Deliver a recommendation

Compare:

1. Official DSH Plugins page only.
2. Bundle dsh-market.
3. Bundle dsh-plugin-manager.
4. Implement a small Huaqiu-specific manager if neither candidate is suitable.

## Constraints

- Do not implement anything.
- Do not modify DSH source.
- Do not introduce HQ Edge as a dependency.
- Do not introduce another plugin installation or activation mechanism.
- Prefer official DSH lifecycle and profile persistence.
- Keep built-in plugins independently enableable/disablable.
- Preserve the ability to recover when a plugin fails during startup.

## Deliverables

A concise technical report containing:

- Exact source paths and relevant implementation references.
- Actual enable/disable lifecycle.
- Desktop-specific compatibility findings.
- Candidate comparison.
- Recommended solution and minimum required changes.
- A focused E2E acceptance test plan.
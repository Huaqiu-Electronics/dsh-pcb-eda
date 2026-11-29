# DSH Desktop — Bundled KiCad Python IPC Runtime

## Objective

Bundle the official KiCad `kicad-python` IPC bindings into DSH Desktop's existing bundled Python runtime and establish a centrally owned runtime registration and environment-injection mechanism.

Existing Hardware Engineering/KiCad integration plugins currently rely on `DSH_KICAD_PYTHON` to locate the Python interpreter used for KiCad IPC operations.

The goal is to make that interpreter a guaranteed, validated DSH Desktop capability rather than a plugin-specific discovery responsibility.

## 1. Version and dependencies

Initial target:

- `kicad-python==0.9.2`
- Python >= 3.9
- Compatible pinned `protobuf` dependency.
- Compatible pinned `pynng` dependency.
- Any additional transitive dependencies required by the actual package release.

Do not dynamically install or upgrade packages at application startup.

Verify the actual published package metadata and dependency constraints before locking versions.

Commit the complete dependency lock information and package hashes according to existing DSH build conventions.

Do not use the obsolete community `kicad-python` implementation. Use the official KiCad-maintained IPC bindings.

## 2. Runtime packaging

Inspect the existing DSH bundled Python installation under:

`resources/runtime/primary-runtime/dependencies/python/`

Determine:

- Python version and distribution type.
- Whether the runtime is an embeddable distribution or full installation.
- Existing site-packages configuration.
- Whether pip is available.
- How native Python dependencies are bundled.
- How Python resources are located in packaged and development builds.

Prefer reusing the existing interpreter.

Keep KiCad IPC dependencies isolated from unrelated DSH Python dependencies.

Possible approaches:

1. Dedicated site-packages directory used only by the KiCad IPC runtime.
2. Dedicated virtual environment created from the bundled interpreter.

Choose the smallest approach compatible with the existing runtime distribution.

Do not download Python at runtime.

Do not depend on a globally installed Python.

Do not modify the user's PATH.

Do not require administrator privileges.

Verify that all native dependencies and DLLs needed by pynng work in the packaged Windows x64 application.

## 3. Central runtime ownership

DSH Desktop main process owns:

- Runtime path resolution.
- Runtime validation.
- Version reporting.
- Runtime capability registration.
- Environment propagation to DSH-managed child processes.

Existing KiCad integration plugins consume the registered runtime.

Do not make individual plugins independently search for Python or install dependencies.

Do not make the agent responsible for runtime injection.

## 4. Startup initialization and registration

Initialize the KiCad Python runtime during DSH Desktop startup.

The initialization must complete before activating plugins that depend on `DSH_KICAD_PYTHON`.

Required sequence:

1. Resolve the bundled Python executable from the packaged application resources.
2. Verify that the executable exists.
3. Run a lightweight Python version probe.
4. Verify that `kicad` can be imported.
5. Verify that required dependencies can be imported.
6. Retrieve the installed `kicad-python` package version.
7. Register the validated runtime with the DSH plugin host/application service container.
8. Make the runtime available to dependent plugin initialization.

Do not block unrelated application startup on an optional KiCad capability failure.

If runtime validation fails:

- Mark the capability unavailable.
- Log the actual failure.
- Avoid injecting an invalid executable path.
- Keep unrelated DSH features operational.
- Surface a useful diagnostic in the existing application logging/settings mechanisms.

## 5. Environment compatibility

Preserve the existing `DSH_KICAD_PYTHON` environment variable contract.

Audit every current consumer before changing its semantics.

For DSH-managed child processes that execute KiCad IPC Python code:

- Inject `DSH_KICAD_PYTHON` through the existing subprocess environment mechanism.
- Use the validated bundled interpreter path.
- Preserve unrelated inherited environment variables.
- Do not construct shell commands.
- Do not overwrite an explicitly supplied value without understanding the existing compatibility contract.

For plugins that read `process.env.DSH_KICAD_PYTHON` during module initialization, determine whether they run in the DSH process or a separate process.

If compatibility requires process-level environment initialization, establish it before plugin modules are loaded and document the scope. Prefer a scoped plugin environment or injected runtime service when the actual architecture supports it.

Do not assume environment changes in DSH propagate to an already-running KiCad process.

## 6. Runtime capability contract

Expose a typed capability through the existing DSH plugin/service architecture.

Illustrative shape:

```ts
interface KiCadPythonRuntime {
  available: boolean;
  executablePath?: string;
  version?: string;
  kicadPythonVersion?: string;
  capabilities: {
    ipcClient: boolean;
  };
}
```

Adapt this to the existing DSH architecture.

The runtime capability must be read-only for consuming plugins.

Plugins must not register competing Python runtime paths.

Do not introduce a separate runtime configuration database.

## 7. IPC connection ownership

Keep Python runtime discovery separate from KiCad IPC session discovery.

`DSH_KICAD_PYTHON` identifies the Python interpreter.

It must not be used as a substitute for:

- KiCad IPC socket discovery.
- IPC session/token discovery.
- Active KiCad instance selection.
- Connection lifecycle management.

Audit the existing KiCad IPC integration and preserve its established handling of multiple KiCad instances.

The Python runtime must not invent or inject `KICAD_API_SOCKET` or `KICAD_API_TOKEN` values.

Use the actual KiCad session information supplied by the existing integration.

## 8. KiCad version compatibility

The bundled Python package must not be tied to the version of KiCad selected in Toolchain Settings.

Validate the actual interoperability of:

- Bundled `kicad-python` version.
- Configured KiCad version.
- IPC features required by existing plugins.

Do not assume every API exposed by the Python package is implemented by every KiCad version.

Where necessary, expose version/capability checks to plugins.

Do not introduce automatic package upgrades based on the configured KiCad version.

## 9. Existing plugin migration

Search the entire DSH/plugin source tree for:

- `DSH_KICAD_PYTHON`
- Python executable discovery.
- `kicad-python` imports.
- Direct pip installations.
- Python subprocess launches used by KiCad IPC.
- Independent Python version checks.

For every consumer, document:

- Current runtime source.
- Whether it executes in-process or in a child process.
- When it reads the environment variable.
- Whether it can use the centrally registered runtime.
- Required migration or compatibility changes.

Migrate consumers to the central capability where practical.

Retain `DSH_KICAD_PYTHON` compatibility for existing integrations.

Do not rewrite unrelated Python scripts or tools.

## 10. Testing

### Runtime packaging

- [ ] Bundled Python starts in the packaged DSH application.
- [ ] `import kicad` succeeds.
- [ ] `protobuf` and `pynng` imports succeed.
- [ ] Installed package version is exactly the pinned version.
- [ ] Native dependencies load without a system Python installation.
- [ ] Runtime works from an installation path containing spaces.
- [ ] Runtime works from a path containing non-ASCII characters.

### Registration and injection

- [ ] Runtime registration completes before dependent plugin initialization.
- [ ] `DSH_KICAD_PYTHON` resolves to the bundled executable.
- [ ] DSH-managed Python child processes receive the correct environment.
- [ ] Existing consumers continue working.
- [ ] Invalid runtime paths are not injected.
- [ ] Missing optional runtime does not prevent unrelated DSH startup.

### IPC integration

- [ ] Connect to a supported running KiCad instance.
- [ ] Existing PCB IPC operations continue working.
- [ ] Multiple KiCad instances retain correct session selection.
- [ ] Unsupported API features fail with useful diagnostics.
- [ ] No fabricated IPC socket or token values are introduced.

### Compatibility

- [ ] No system Python dependency.
- [ ] No PATH modification.
- [ ] No runtime pip installation.
- [ ] No independent plugin Python discovery.
- [ ] No regression in existing DSH Python consumers.

## 11. Deliverables

Produce:

`docs/reports/kicad-python-runtime-integration.md`

Include:

1. Existing Python runtime packaging analysis.
2. Selected dependency versions and lock information.
3. Bundled runtime layout.
4. Startup initialization and registration flow.
5. Environment injection ownership and timing.
6. All existing `DSH_KICAD_PYTHON` consumers and migration results.
7. KiCad IPC compatibility results.
8. Windows x64 packaged application test results.
9. Remaining limitations.

## 12. Non-goals

Do not:

- Replace DSH's entire Python runtime.
- Install a separate system Python.
- Automatically upgrade Python dependencies at runtime.
- Make plugins download their own `kicad-python`.
- Make the agent manage Python installation.
- Confuse Python interpreter discovery with KiCad IPC session discovery.
- Replace KiCad IPC with direct access to KiCad internal Python modules.
- Introduce another runtime supervisor or HQ Edge dependency.
# DSH PCB EDA — Integrate Desktop-Packaged Native Tools

## 1. Objective

Integrate the native executables packaged by DSH Desktop into their existing consumers:

1. `packages/hardware-artifacts/src/service.ts`
   - Resolve and invoke the packaged `gltfpack.exe` in the GLB conversion pipeline.
   - Treat gltfpack as an optional optimization. Its absence or failure must never block the existing KiCad CLI PCB-to-GLB preview pipeline.

2. `packages/dsh-xiaoqiu/src/host.mjs`
   - Resolve and launch the packaged `Xiaoqiu.exe`.
   - Remove the assumption that the executable must be shipped inside the `dsh-xiaoqiu` npm package.

The desktop application owns native-tool packaging and discovery. Plugins own their respective execution behavior.

## 2. Runtime capability contract

Before implementation, inspect the desktop host's native-tool registry and the existing plugin host/capability APIs.

Reuse the native-tool discovery capability introduced by the desktop packaging task. Do not introduce another independent executable-path discovery mechanism.

The logical tool names are:

- `gltfpack`
- `xiaoqiu`

The consumer should receive a descriptor containing at least:

```ts
interface NativeToolDescriptor {
  name: 'gltfpack' | 'xiaoqiu';
  executablePath: string;
  version: string;
  platform: string;
  architecture: string;
}
```

Expected resolution behavior:

- Desktop runtime: return a descriptor when the executable is packaged and available.
- Desktop runtime with optional gltfpack missing: return `undefined`.
- DSH Server / DSH Web: return `undefined` unless a separately supported native-tool capability explicitly exists.
- Never construct a path from guessed Electron installation directories inside a plugin.
- Never expose desktop absolute paths to remote clients.

Follow the existing host API's error-handling and capability conventions. If the desktop capability is asynchronous, consumers must await resolution.

## 3. `hardware-artifacts/src/service.ts` — optional gltfpack integration

### Required behavior

Inspect the complete current GLB conversion pipeline before modifying it. Preserve the existing KiCad CLI conversion as the primary and independently functional path.

The intended pipeline is:

1. Convert PCB to GLB using the existing KiCad CLI implementation.
2. If the native-tool capability is available, resolve `gltfpack`.
3. If available, invoke it on the generated GLB using the existing optimization arguments and output conventions, after verifying the current implementation's expected arguments.
4. If optimization succeeds, use the optimized GLB as the final artifact.
5. If gltfpack is unavailable or optimization fails, retain and return the original KiCad-generated GLB.

### Failure handling

The following conditions must not fail preview generation:

- Running in DSH Server or DSH Web without desktop native tools.
- `gltfpack.exe` is not present in the desktop package.
- Native-tool discovery is unsupported or returns no result.
- The executable cannot be launched.
- The optimizer exits with a non-zero status.
- The optimizer produces no valid output.

Log a useful warning for optimization failures, without turning an optional optimization failure into a pipeline failure.

Do not silently replace a valid original GLB with a missing, empty, or invalid optimized file.

### Compatibility requirements

- Preserve the existing KiCad CLI conversion behavior.
- Preserve the current GLB output path and public service API.
- Do not require gltfpack to be installed on the user's machine.
- Do not download or extract gltfpack at runtime.
- Do not add a second gltfpack version or checksum configuration to this package.
- Do not make the preview pipeline depend on the desktop runtime.

If the current implementation already has an optimizer abstraction, integrate through it rather than adding another conversion layer.

## 4. `dsh-xiaoqiu/src/host.mjs` — packaged Xiaoqiu executable

### Required behavior

Inspect the existing Xiaoqiu host implementation, including process startup, arguments, environment variables, shutdown, restart, and error handling.

Replace the package-local executable lookup with native-tool resolution through the desktop host capability.

Expected behavior:

1. Resolve `xiaoqiu` from the host capability.
2. If available, launch the returned `executablePath`.
3. Preserve the current command-line arguments, working directory, environment, process lifecycle, and user-visible behavior.
4. Preserve existing handling for startup failures, process exit, and shutdown.
5. If unavailable, report a clear and actionable diagnostic rather than attempting to launch a guessed path.

The desktop host remains responsible for the executable's distribution. `dsh-xiaoqiu` remains responsible for launching and managing its process.

### Package compatibility

- Remove the assumption that `Xiaoqiu.exe` must be included in the npm package.
- Do not duplicate or download the executable from the plugin.
- Preserve the existing source and build workflow in `packages/dsh-xiaoqiu`.
- Preserve package functionality in development environments where a locally built executable is intentionally provided, if that is an existing supported workflow.
- Do not silently fall back to an outdated committed binary in production desktop installations.

If development requires a local executable fallback, make it explicit and development-only. Packaged desktop runtime must use the host-provided executable.

## 5. Testing

### `hardware-artifacts`

Verify:

- KiCad CLI conversion succeeds when native-tool discovery returns `undefined`.
- KiCad CLI conversion succeeds when gltfpack is unavailable.
- Successful optimization selects the optimized GLB.
- Optimizer launch failure retains the original GLB.
- Non-zero exit retains the original GLB.
- Missing, empty, or invalid optimizer output retains the original GLB.
- Existing output path and service API remain unchanged.

Use a mocked native-tool capability and process runner where practical.

### `dsh-xiaoqiu`

Verify:

- Desktop host resolves and launches the packaged executable.
- The existing launch arguments and environment are preserved.
- Missing native-tool capability produces a clear diagnostic.
- Startup failure and process shutdown behavior remain correct.
- Development fallback, if retained, is not used in packaged production runtime.
- The plugin does not derive paths from Electron internals or download the executable.

### Integration

Verify against an unpacked DSH Desktop Windows build:

- `resources/native-tools/win32-x64/gltfpack.exe` is resolved by `hardware-artifacts`.
- `resources/native-tools/win32-x64/Xiaoqiu.exe` is resolved by `dsh-xiaoqiu`.
- Both consumers work without either executable being included in their npm package.
- Removing `gltfpack.exe` does not break PCB preview generation.
- Running the plugins in DSH Server + DSH Web does not expose or depend on desktop installation paths.

## 6. Scope boundaries

Do not:

- Change the native-tools download, checksum, cache, or packaging workflow.
- Introduce runtime downloads or extraction.
- Make gltfpack mandatory.
- Refactor the KiCad CLI conversion pipeline unnecessarily.
- Introduce plugin-specific Electron path discovery.
- Duplicate the native-tool registry in either package.
- Change Xiaoqiu's existing user-facing behavior or process lifecycle without a demonstrated need.
- Add unrelated native tools or cross-platform support.

## 7. Implementation approach and deliverables

Inspect the existing host capability implementation and both consumers first. Confirm the exact current API before changing call sites.

Deliver:

1. Native-tool capability integration in `hardware-artifacts`.
2. Native-tool capability integration in `dsh-xiaoqiu`.
3. Tests covering availability, absence, and process failures.
4. Any minimal host capability wiring required to make the existing registry accessible to both plugins.
5. Updated package documentation where executable ownership or runtime requirements have changed.

Keep changes focused and backward-compatible. Create an atomic commit for the integration.
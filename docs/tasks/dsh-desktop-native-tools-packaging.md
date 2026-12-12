# DSH Desktop — Native Tools Packaging

## 1. Objective

Introduce a centralized native-tools packaging workflow for Huaqiu DSH Desktop on Windows.

The workflow shall package native helper executables outside `app.asar`, under Electron's `resources/native-tools/` directory.

Initial tools:

| Tool | Source | Required |
|---|---|---|
| Xiaoqiu | `packages/dsh-xiaoqiu/src/DesktopPet.cs` | Yes, for Windows desktop distribution |
| 7za | ip7z/7zip `26.06` (`7z2606-extra.7z`, sha256 `396c180f…f5e104`) | Yes, for Windows desktop distribution — the toolchain installer's primary ZIP extractor |
| gltfpack | meshoptimizer v1.3 | No, optional |

This implementation is Windows-only. Do not introduce cross-platform binary packaging or a generalized native package management system.

## 2. Target Installed Layout

Use Electron Builder's `extraResources` mechanism.

Expected Windows installation layout:

```text
Huaqiu Electronic Design Agent Platform/
└── resources/
    ├── app.asar
    └── native-tools/
        └── win32-x64/
            ├── Xiaoqiu.exe
            ├── 7za.exe
            ├── gltfpack.exe
            └── manifest.json
```

The runtime root shall be resolved using:

```js
process.resourcesPath
```

Do not put these executables inside `app.asar`.

Do not extract binaries into temporary directories or the user data directory during application startup.

## 3. Build Workflow

Introduce a native-tools staging workflow into the existing DSH Desktop Windows packaging pipeline.

Suggested responsibilities:

1. Prepare the native-tools staging directory.
2. Build Xiaoqiu.exe.
3. Download or reuse the cached 7za archive, verify its SHA-256, and extract `x64/7za.exe`.
4. Download or reuse the cached gltfpack archive.
5. Verify the archive SHA-256.
6. Extract gltfpack.exe.
7. Generate the native-tools manifest.
8. Validate staged files.
9. Invoke the existing Electron packaging workflow.

Use the existing repository's build conventions and scripts where possible. Inspect the current packaging implementation before introducing new scripts or changing build commands.

Suggested staging directory:

```text
artifacts/native-tools/win32-x64/
```

The staging directory must be recreated or cleaned deterministically to prevent stale binaries from previous builds.

### 3.1 Xiaoqiu

Source ownership remains in:

```text
packages/dsh-xiaoqiu/
```

Use the existing Xiaoqiu build implementation rather than duplicating its C# source or compiler logic.

Requirements:

- Build using the existing Windows .NET Framework 4 compiler workflow.
- Preserve package-version-to-assembly-version synchronization.
- Stage the resulting executable as `Xiaoqiu.exe`.
- Treat a failed Xiaoqiu build as a packaging failure for Windows desktop distributions.

Do not make the desktop repository a second source of truth for Xiaoqiu.

### 3.2 7za

Use the following pinned upstream release:

- Project: https://github.com/ip7z/7zip
- Version: `26.06`
- Download URL:

  https://github.com/ip7z/7zip/releases/download/26.06/7z2606-extra.7z

- Expected SHA-256:

  ```text
  396c180f12d2247c24b0b1fcd482c6fc2a2700f61211ffede1061dd971f5e104
  ```

Requirements:

- Pin the download URL and SHA-256 in the build implementation.
- Verify SHA-256 before extraction, including when reusing a cached archive.
- The archive is a `.7z`, so it cannot be unpacked by the extractor it contains. Unpack it at build
  time (the implementation uses `7z-wasm`, a dev dependency) and extract only `x64/7za.exe` — the
  `x86` build and the DLLs are not shipped.
- Validate that `7za.exe` exists and is non-empty, and that the manifest entry matches it.

**Required dependency behavior:**

7za is required for Windows desktop distribution: it is the toolchain installer's primary ZIP
extractor (`@huaqiu/hardware-artifacts/toolchain/sevenzip.ts`), with the built-in reader as the
fallback. A failed acquisition must fail packaging loudly, naming the cache path, rather than produce
a build that silently extracts 840 MB archives in JavaScript.

### 3.3 gltfpack

Use the following pinned upstream release:

- Project: https://github.com/zeux/meshoptimizer
- Version: `v1.3`
- Download URL:

  https://github.com/zeux/meshoptimizer/releases/download/v1.3/gltfpack-windows.zip

- Expected SHA-256:

  ```text
  f6e9c09d66af23da3da71b86f0652d2413e81c734e0aecd1cd3d0e6e6e8645c0
  ```

Requirements:

- Pin the download URL and SHA-256 in the build implementation.
- Download only when the corresponding valid archive is not already cached.
- Verify SHA-256 before extraction, including when reusing a cached archive.
- Reject a checksum mismatch. Never extract or stage an unverified archive.
- Extract `gltfpack.exe` into the staging directory.
- Validate that the expected executable exists and is non-empty.
- Do not silently substitute another version or download source.

**Optional dependency behavior:**

gltfpack is optional.

If the download fails, the network is unavailable, or the archive cannot be validated:

- Emit a clear warning identifying gltfpack as unavailable.
- Continue the Windows desktop packaging workflow.
- Omit gltfpack from the staged native-tools directory and manifest.
- Do not leave a stale gltfpack.exe from a previous build.

A checksum mismatch must never be treated as a valid cached artifact or bypassed. It should be reported as a failed optional-tool acquisition, without blocking packaging.

The PCB preview pipeline must continue to work without gltfpack.

In particular, the existing KiCad CLI conversion path from PCB to GLB must remain available and must not become dependent on gltfpack.

Do not modify the PCB preview conversion pipeline beyond what is necessary to preserve its current optional-tool behavior.

## 4. Download Cache

The gltfpack download must use a persistent cache outside the repository's generated staging directory.

Requirements:

- Reuse the cached ZIP across local builds.
- Reuse the cache across CI runs when the CI environment supports persistent caching.
- Never redownload a valid cached archive unnecessarily.
- Always verify the SHA-256 of cached archives before use.
- Use a deterministic cache key incorporating the tool name, version, platform, and architecture.

Suggested cache structure:

```text
<build-cache>/
└── native-tools/
    ├── gltfpack/
    │   └── v1.3/
    │       └── win32-x64/
    │           └── gltfpack-windows.zip
    └── 7za/
        └── v26.06/
            └── win32-x64/
                └── 7z2606-extra.7z
```

The cache root should follow existing DSH Desktop build-cache conventions if available.

If no suitable convention exists, introduce a configurable cache root with a sensible default under the user's local cache directory. Do not put the persistent download cache inside the repository.

For concurrent builds, avoid exposing partially downloaded archives as valid cache entries. Download to a temporary file, verify it, then atomically move it into the cache.

Do not cache extracted staging directories as the source of truth. The verified archive is the reusable cache artifact.

## 5. Native Tools Manifest

Generate a `manifest.json` alongside the staged executables.

Suggested structure:

```json
{
  "platform": "win32",
  "architecture": "x64",
  "tools": {
    "xiaoqiu": {
      "available": true,
      "executable": "Xiaoqiu.exe",
      "version": "<package-version>"
    },
    "7za": {
      "available": true,
      "executable": "7za.exe",
      "version": "26.06",
      "source": "https://github.com/ip7z/7zip/releases/download/26.06/7z2606-extra.7z",
      "sha256": "396c180f12d2247c24b0b1fcd482c6fc2a2700f61211ffede1061dd971f5e104"
    },
    "gltfpack": {
      "available": true,
      "executable": "gltfpack.exe",
      "version": "1.3",
      "source": "https://github.com/zeux/meshoptimizer/releases/download/v1.3/gltfpack-windows.zip",
      "sha256": "f6e9c09d66af23da3da71b86f0652d2413e81c734e0aecd1cd3d0e6e6e8645c0"
    }
  }
}
```

When gltfpack is unavailable, omit its entry from `tools` rather than advertising an unusable executable.

The manifest is build metadata, not a runtime installation or package-management database.

## 6. Electron Builder Integration

Integrate the staging directory through `extraResources`.

Conceptually:

```yaml
extraResources:
  - from: artifacts/native-tools
    to: native-tools
    filter:
      - "**/*"
```

Adapt this to the existing Electron Builder configuration and ensure it applies to the Windows distribution.

Do not introduce a second packaging configuration or bypass the existing installer pipeline.

## 7. Runtime Discovery

The desktop host shall expose a native-tools discovery capability.

Do not let individual plugins independently derive Electron installation paths.

Suggested interface:

```ts
type NativeToolName = 'xiaoqiu' | 'gltfpack';

interface NativeToolDescriptor {
  name: NativeToolName;
  executablePath: string;
  version: string;
  platform: string;
  architecture: string;
}

interface NativeToolRegistry {
  resolve(
    name: NativeToolName,
  ): Promise<NativeToolDescriptor | undefined>;
}
```

Implementation requirements:

- Resolve the native-tools directory relative to `process.resourcesPath`.
- Read the manifest.
- Validate the requested tool entry and executable existence.
- Return `undefined` when the tool is not packaged or unavailable.
- Never return a path to a missing executable.
- Do not expose absolute desktop installation paths to remote DSH Server or DSH Web clients.

Xiaoqiu process lifecycle remains owned by the desktop host.

gltfpack process execution remains owned by the consuming feature/plugin, using the resolved executable descriptor.

If an existing DSH host capability mechanism already supports this, extend it rather than introducing a parallel IPC or plugin API.

## 8. Validation and Testing

### Build tests

- Windows build successfully compiles Xiaoqiu.
- gltfpack is downloaded and SHA-256 verified.
- A second build reuses the cached archive.
- A corrupted cached archive is rejected and reacquired.
- An unavailable download does not block packaging.
- A checksum mismatch never results in gltfpack being staged.
- A previous build's gltfpack.exe is not retained when the current build cannot acquire it.
- Missing or failed Xiaoqiu compilation blocks Windows packaging.

### Packaging tests

Inspect the generated Windows installer/unpacked application:

- `resources/native-tools/win32-x64/Xiaoqiu.exe` exists.
- `resources/native-tools/win32-x64/manifest.json` exists.
- `gltfpack.exe` exists only when successfully acquired and verified.
- Neither executable is embedded in `app.asar`.

### Runtime tests

- Xiaoqiu starts and shuts down with the DSH Desktop host.
- gltfpack can be resolved when packaged.
- gltfpack resolves to unavailable when omitted.
- Remote DSH Server/Web contexts do not advertise desktop-local executable paths.

### PCB preview regression tests

- PCB-to-GLB conversion using the existing KiCad CLI path still works without gltfpack.
- Missing gltfpack does not prevent PCB preview generation.
- Do not introduce gltfpack as a mandatory dependency in the PCB preview pipeline.

## 9. Scope Restrictions

- Windows desktop distribution only.
- No separate npm package for native binaries.
- No runtime binary downloads.
- No startup-time extraction.
- No automatic native-tool updates independent of desktop releases.
- No cross-platform packaging implementation.
- No unnecessary refactoring of the existing PCB preview pipeline.
- No duplicated Xiaoqiu source or build implementation.

## 10. Deliverables

1. Native-tools staging/build scripts.
2. Pinned gltfpack download and SHA-256 verification with persistent cache.
3. Xiaoqiu integration using its existing source and build workflow.
4. Electron Builder `extraResources` integration.
5. Desktop-host native-tools discovery capability, integrated with existing host architecture.
6. Build, packaging, and optional-tool regression tests.
7. Updated developer documentation describing the build and cache behavior.

Before implementation, inspect the existing DSH Desktop packaging scripts, Xiaoqiu package build scripts, host/plugin capability APIs, and PCB preview conversion path. Prefer minimal changes that fit the existing architecture.

Create an atomic commit for the completed implementation, following the repository's existing contribution conventions.
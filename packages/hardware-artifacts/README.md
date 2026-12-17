# @huaqiu/hardware-artifacts

Hardware Engineering host capability. It is a local Cordis plugin, not a daemon and not an HQ Edge dependency.

- Deterministically discovers one selected `.kicad_pro`, its schematic hierarchy, boards and mechanical models. Multiple projects/boards require explicit selection; the package never silently takes the first match.
- Resolves configured KiCad and SolidCraft installations from user-scoped settings. KiCad CLI and GUI editors are resolved from one installation root; SolidCraft stays disabled when unconfigured.
- Launches the exact displayed artifact with explicit `argv`, the artifact's parent as cwd, no shell, and a detached process.
- Exposes a compact `<hardware_environment>` prompt context and `HUAQIU_*` child-process environment values without mutating global `process.env`.
- Serves read-only same-origin routes under `/api/v1/hardware`.
- Exports a board to GLB with `kicad-cli`. When the Desktop package carries the optional `gltfpack.exe` (resolved through the Host's `desktopNativeTools` service, `-kn` so node names survive for component picking), the KiCad output is optimized first; a missing tool, a launch failure, a non-zero exit or an unusable result is reported as a warning and the KiCad GLB is served unchanged. The optimizer is never required and is never downloaded at runtime.
- Opens KiCad projects through the optional Windows x64 `kicad-open-poc.exe` helper (resolved only through `desktopNativeTools.resolve('kicadOpenPoc')`) when the configured Project Manager executable and same-stem project/design files are valid: the Host awaits `--editor schematic|pcb --kicad <configured kicad.exe> <project>.kicad_pro`, reports a non-zero helper exit without a second launch, and keeps the existing direct editor launch whenever the helper is unavailable, ineligible, or cannot start. Non-Windows platforms never resolve or invoke it.
- Publishes the plugin-owned native file chooser as `@huaqiu/hardware-artifacts/dialog` (`pickFile` and its typed request/result/filter types), so another Huaqiu plugin can open a real OS file dialog with a filter instead of duplicating platform scripts. The Host's `directoryPicker` remains directory-only.

Native KiCad files remain authoritative. The service stores path pointers only.

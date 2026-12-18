# @huaqiu/dsh-hardware-design-workflow

This standalone DSH plugin contributes one Chinese-language skill,
`hardware-design-workflow`. It coordinates work across requirements, architecture,
module reuse, part selection, circuit connections, local libraries and KiCad
schematic drawing. It stops at the requested deliverable or at stage 07.

## Activation

The package is private to this workspace. Build it and install the local
tarball in a DSH profile that provides `skills`, then select it as a bundle.
Its Cordis patch mounts a single Node plugin. The skill is discoverable by
both users and models. The host receives the description during discovery and
the instructions on invocation. No additional tools, UI or global prompt are
registered. Installing this package alone does not change the default Desktop
bundle or release catalog.

Enable `hardware-design-brief` from `@huaqiu/dsh-kicad` for requirements.
At 03, use `@huaqiu/dsh-tool-eda-module-search` for reference designs.
At 04 and 06, use `@huaqiu/dsh-tool-part-search` for catalog data and
`@huaqiu/dsh-tool-kicad-part-selection` for selection and local libraries.
At 05, the model records a [per-reference BOM and pin-level netlist](skills/hardware-design-workflow/references/connectivity.md).
At 06, check the actual symbol and footprint mappings against that revision.
At 07, `kicad-schematic-drawing` guides the model through editing a copy
with general file tools or a project script and checking the exported results.

## Checks

Run `pnpm typecheck`, `pnpm test`, `pnpm build` and `pnpm pack --dry-run` in
this package. The lifecycle test uses Cordis with a test skill registry.

For a live session, check these cases with the specialist skills enabled.

- A new project waits for a real requirements reply before writing files.
- A request ending at component selection leaves the KiCad project untouched.
- A BOM alone does not establish connectivity. A fixed netlist preserves pin groups.
- A layout-only change reuses the circuit. Schematic delivery ends the workflow.

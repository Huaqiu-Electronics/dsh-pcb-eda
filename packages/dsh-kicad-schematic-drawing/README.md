# @huaqiu/dsh-kicad-schematic-drawing

This private DSH plugin registers the Chinese-language
[`kicad-schematic-drawing`](skills/kicad-schematic-drawing/SKILL.md) skill for
both direct and model invocation. It guides page planning, component placement,
wire and label routing, and readability fixes on a working copy. The
[KiCad reference](skills/kicad-schematic-drawing/references/kicad.md) is a
checklist for working on a copy of a KiCad project.

## Activation and scope

Install the local tarball and select it as a bundle in a DSH profile with
the `skills` service. The plugin registers no tools, UI or global prompt.
The skill has no built-in editing engine or preview renderer.

- Use this skill with a fixed netlist, a checked connection table or an
  existing schematic. A BOM alone does not define the wiring.
- Use the editing and preview capabilities available in the session. If
  editing is unavailable, provide a layout proposal and report missing inputs.
- When available, `hardware-design-workflow` uses the skill at stage 07.
  The drawing task ends at the candidate. Report which checks actually ran.

## Verification

Run `pnpm typecheck`, `pnpm test`, `pnpm build` and `pnpm pack --dry-run`
from this package. The lifecycle test uses Cordis with a test skill registry.

For a live test, rearrange a copy of a schematic with a series resistor and
a remote branch. Confirm the resistor still separates two networks, the
remote branch is traceable, and the source file is unchanged. Report
connectivity as unverified unless it was actually compared.

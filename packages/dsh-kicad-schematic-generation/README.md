# @huaqiu/dsh-kicad-schematic-generation

Standalone DSH skill for KiCad schematic generation. Install alongside the
updated hardware workflow or use independently. The skill is loaded on demand.
The main agent follows the [drawing instructions](skills/kicad-schematic-generation/references/drawing-prompt.md)
and creates the schematic directly. This test branch registers only the skill.

Optional helpers in the skill's `scripts/` directory retain their own formats.
`prepare_inputs.py` creates a portable snapshot from compatible CSV, JSON
and KiCad libraries. `compare_netlist.py` compares a flat JSON target against
a KiCad XML export.

## Checks

Run `pnpm typecheck`, `pnpm test`, `pnpm build` and `pnpm pack --dry-run` in
this package. The lifecycle test uses Cordis with a test skill registry.

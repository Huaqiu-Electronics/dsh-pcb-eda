# @huaqiu/dsh-kicad-schematic-generation

Standalone DSH skill for KiCad schematic generation. Install alongside the
updated hardware workflow or use independently. The skill is loaded on demand.
The tool is available to root agents with filesystem, tools and spawn access.

The root agent can call `generate_kicad_schematic` with
`{"inputDir":"design","outputDir":"candidate"}`. Supply an existing workspace
directory with a BOM, netlist and symbols, or an existing schematic for edits.
Choose a separate, unused output directory in the workspace.

The dispatcher checks paths and task ownership. The [drawing agent](skills/kicad-schematic-generation/references/drawing-prompt.md)
interprets the files and reports missing or ambiguous connections. Its ability
to read a particular format depends on the available tools.

Optional helpers in the skill's `scripts/` directory retain their own formats.
`prepare_inputs.py` creates a portable snapshot from compatible CSV, JSON
and KiCad libraries. `compare_netlist.py` compares a flat JSON target against
a KiCad XML export. Neither helper is required for delegation.

The dispatcher starts one DSH spawn activation with parent delivery. The result contains
a child ID. While the task runs, retries in the same parent return
`in_progress` with the original output path. A different version under
`.inputs/schematic[-vN]` returns `revision_not_started`. It is not queued.
Coordinate changes with the active child and verify the revision used.
End the turn when only waiting remains. Parent delivery resumes the session.
After notification, verify the returned
files against the original inputs. The candidate directory is a task instruction,
not a new OS sandbox. Existing host permissions apply.

The tool requires native subagent access. It does not force a model to
invoke it. Check the session trace for a successful call, a child completion
and actual files before attributing a drawing to a child.

## Checks

Run `pnpm typecheck`, `pnpm test`, `pnpm build` and `pnpm pack --dry-run` in
this package. The lifecycle test uses Cordis with a test skill registry.

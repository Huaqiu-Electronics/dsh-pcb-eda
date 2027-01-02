# KiCad PCB review

This plugin adds the `kicad-pcb-review` skill and a PCB review card. The engineering workbench's Review tab starts an analysis of the selected board. A finding opens its board and highlights the matching copper or footprint objects. A coordinate marker is used when the saved target cannot be matched to a board object.

| Tool | Purpose |
|---|---|
| `kicad_pcb_analyze` | Reads the saved board, records its revision, exports board facts and runs KiCad DRC. A same-stem `.kicad_pro` and `.kicad_sch` enable native schematic parity checking. |
| `kicad_pcb_trace_path` | Takes reviewInputPath and mode trace, measure or zones. Use from and to for pad pairs. |
| `kicad_pcb_publish_review` | Checks the board revision and publishes native findings plus verified or pending layout observations. |

The reports are saved in `.pcb-review` under the conversation workspace. The card loads the complete saved report and provides location buttons and category filters. Layout findings can supply `targetReferences` (for example `U701` or `U701.8`) or `targetIds` from the board facts. When KiCad reports a missing footprint and identifies a symbol on the root schematic, the card can open that symbol. Set `kicadCliPath` on the plugin or `KICAD_CLI_PATH`, or use the workbench's configured KiCad installation. Boards with zones default to saved and in-memory refilled DRC on supported KiCad versions. Set `refillZones: false` for saved only or true to prefer refilled output. The card combines both runs, retaining single-run records. The comparison uses rule, title, severity and sorted target descriptions and positions to accommodate regenerated IDs.

Temporary Gerber and drill checks inspect file structure, copper count, profile drawing and drill output. Set `checkGerber: false` to skip. The exports are discarded. Path measurements follow explicit track endpoints and layer changes, excluding plane conduction and vertical length. Supply verified pad pairs in findings[].routes and evidence records in coverage as described in the skill. DRC uses the saved board and never writes changes to it.

On the desktop, install this package together with a build of `@huaqiu/dsh-engineering-workbench` that supports PCB review and restart the application. Standalone sessions can call the tools or use the skill with a board path.

The card reads reports through the shared RC.2 workspace-file adapter. Its report producer writes absolute local Host paths, so a selected remote execution host must not redirect those reads. The Session's Gateway still authorizes each path.

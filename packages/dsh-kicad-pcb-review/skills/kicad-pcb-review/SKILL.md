---
name: kicad-pcb-review
description: Review a saved KiCad PCB with native DRC, schematic parity, routed measurements and an interactive evidence card.
---

# KiCad PCB review

## 1. Establish scope and environment

Resolve the selected saved board and owning project, using hardware_projects for ambiguity. Keep the design read-only. Call kicad_pcb_analyze with boardPath and the known projectPath. Keep files.reviewInput for subsequent calls. Use the default dual DRC and temporary manufacturing exports unless the user restricts the scope. For missing CLI, try get_eda_host_info or hardware_projects and retry with a verified kicadCliPath. Continue available checks if the CLI fails.

Inspect environment, diagnosticsPath and files.boardFacts. Distinguish missing library access from an absent footprint. A substituted font can change copper text geometry. Flag affected results for reproduction with the design fonts. Identify available project constraints, stackup, intended system and missing inputs.

## 2. Verify native evidence

Use nativeSummary to prioritize groups. Review files.nativeDrc, alternateDrc and files.reviewInput. Separate short circuits, unconnected objects, parity, other geometry, library and excluded records. Investigate persistent errors first. For savedOnly and refilledOnly, identify the affected zones and nets. Report the difference without declaring the design fixed. Preserve counts of both runs. Inspect mode zones with kicad_pcb_trace_path. Check unassigned copper, keepouts, reference planes and thermals individually.

When schematicPath and the companion tool are available, use kicad_export_netlist with schematicPath to check relevant pin, pad and net assignments and DNP exceptions. Report parityChecked separately from any manual comparisons.

## 3. Review the actual circuits

Read [coverage](references/coverage.md) and [layout checks](references/layout-checks.md). Use [power and drives](references/power.md) and [signals and interfaces](references/signals.md) for applicable circuits. Inspect [manufacturing](references/manufacturing.md). Where a limit depends on the part, use kicad_erc_lookup_datasheet with exact mpn when available. Verify manufacturer, package, section and conditions. Record missing data, timeout or ambiguous matches. Use supplied manufacturer documentation if available.

Use kicad_pcb_trace_path with reviewInputPath, from and to. Use mode trace with numbered pads and optionally net for routed measurements. Use mode measure for center distance. Inspect calculated layers, branches and narrow segments. A failed trace can involve pours or pad overlaps. Check native connectivity before claiming an open.

## 4. Publish

Call kicad_pcb_publish_review with reviewInputPath, coverage and findings, even for zero layout findings. On revision change rerun analysis. Include one coverage record per area. Native findings are already included. For additional findings provide title, severity (high, medium, low), status (confirmed for proven defects, risk for supported concerns, unverified for missing conditions), evidence and recommendation. Give targetReferences for actual references or pads and targetIds for verified object IDs, including pending issues. Use routes for up to four successful traces per finding, e.g. [{"from":"J1.1","to":"U1.8","net":"+5V"}]. Never guess targets.

Summarize confirmed problems, design risks, pending checks, missing evidence and environmental limitations separately. Link the review artifact and native reports. Keep repeated items grouped while preserving individual locations.

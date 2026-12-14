---
name: hardware-workspace
description: Load before creating, organizing or delivering hardware files, including requirements, EDA projects, mechanical parts and 3D models in the active workspace.
---

# Hardware workspace

Use the active session's authorized workspace as the project root. Resolve paths against it even when a tool runs elsewhere. Follow explicit user destinations within authorized bounds. Preserve existing projects and references in place. Ask only when the target is ambiguous.

- Put EDA project and design files directly in the workspace root. Keep `<name>.kicad_pro`, `<name>.kicad_sch`, `<name>.kicad_pcb` and library tables together. Use a stable basename per board and preserve relative sheet paths.
- Use `docs/` for requirements, design briefs, interface specifications and user-facing reports.
- Use `mechanical/` for structural parts, enclosures, assemblies and 3D models (STEP, STL, WRL). Use project-relative model references.
- Use `libraries/` for local symbols, footprints and mappings. Preserve tool-managed dependencies.
- Keep downloaded originals in `.inputs/sources/` and editable copies in `.inputs/work/` to exclude both from schematic archives. Use `scripts/` for design programs, `previews/` for previews and `.candidate/<run-id>/` for isolated builds. Keep placement intermediates in the board-relative `placement/` directory.

Create directories on demand. Treat installed plugins, skills and templates as read-only. Check for collisions and unsaved edits before publishing. Replace only verified outputs owned by this design. Never clear the workspace or deliver a candidate as the final project. Verify paths and references before reporting delivery.

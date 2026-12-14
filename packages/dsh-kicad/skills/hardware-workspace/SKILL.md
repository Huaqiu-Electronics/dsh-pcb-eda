---
name: hardware-workspace
description: Load before creating, organizing, versioning or delivering hardware files. Manage design revisions with Git in the active workspace.
---

# Hardware workspace

Use the active session's authorized workspace as the project root. Resolve paths against it even when a tool runs elsewhere. Follow explicit user destinations within authorized bounds. Preserve existing projects and references in place. Ask only when the target is ambiguous.

- Put EDA project and design files directly in the workspace root. Keep `<name>.kicad_pro`, `<name>.kicad_sch`, `<name>.kicad_pcb` and library tables together. Use a stable basename per board and preserve relative sheet paths.
- Use `docs/` for requirements, design briefs, interface specifications and user-facing reports.
- Use `mechanical/` for structural parts, enclosures, assemblies and 3D models (STEP, STL, WRL). Use project-relative model references.
- Use `libraries/` for local symbols, footprints and mappings. Preserve tool-managed dependencies.
- Keep downloaded originals in `.inputs/sources/` and editable copies in `.inputs/work/` to exclude both from schematic archives. Use `scripts/` for design programs, `previews/` for previews and `.candidate/<run-id>/` for isolated builds. Keep placement intermediates in the board-relative `placement/` directory.

Create directories on demand. Treat installed plugins, skills and templates as read-only. Check for collisions and unsaved edits before publishing. Replace only verified outputs owned by this design. Never clear the workspace or deliver a candidate as the final project. Verify paths and references before reporting delivery.

## Workspace handoff for schematic design

Before editing, confirm the active project and check for unsaved editor changes. Resolve the design brief, script entry point, input paths, preview destination and official project directory (`projectDir`) once. Use a stable ASCII project name for new KiCad boards. Resolve script references relative to the script location. Preserve relative imports when copying examples.

- Create download and preview destinations before use. Keep source files unchanged and edit copies. Allocate a fresh absolute candidate path per build. For tools that create `schematic/` themselves, pass its existing parent as `targetDir`. For runners requiring a nonexistent output directory, leave the final path uncreated.
- Keep symbols in `libraries/symbols/`, footprints in `libraries/footprints/*.pretty/` and mappings in `libraries/mappings/`. Register paths relative to `${KIPRJMOD}` in the root library tables. Resolve conflicting table entries explicitly. Never duplicate libraries at the root.
- After schematic checks pass, publish the candidate's project configuration and root sheet to `projectDir`. Include every declared child sheet with its relative hierarchy intact. Use the generated output list and preserve unrelated files, libraries and sources. Verify the published files before removing only the current run's candidate.
- Finish workspace changes, including the Git milestone below, before the final delivery preview. Deliver the official project path. Only create a separate historical project on explicit request and explain that KiCad integration may treat it as another workspace.

## Design revisions

Use Git commits to track design revisions. Keep one working project at stable paths. Avoid numbered project copies such as `rev2/` or `history/`.

1. Before editing, run `git rev-parse --show-toplevel` and inspect `git status --short`. Reuse the enclosing repository. For a new standalone design outside any repository, run `git init` in the workspace root. Never initialize a nested repository.
2. At each verified design milestone, review the diff and commit only the files changed for that milestone. Include the EDA files, local libraries, design scripts and required inputs, documentation and mechanical models needed to reproduce it. Exclude temporary candidates, previews, caches, lock files and editor backups.
3. Preserve unrelated edits and staged changes. Use explicit paths and a descriptive commit message. If changes overlap and cannot be separated safely, leave them uncommitted and explain why. Never rewrite history or push to a remote without explicit authorization.
4. Verify the commit with `git log -1 --oneline` and report its ID. If Git is unavailable or a commit fails, preserve the files and report that the revision was not recorded.

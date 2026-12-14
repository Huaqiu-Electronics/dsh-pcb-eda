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

## Design revisions

Use Git commits to track design revisions. Keep one working project at stable paths. Avoid numbered project copies such as `rev2/` or `history/`.

1. Before editing, run `git rev-parse --show-toplevel` and inspect `git status --short`. Reuse the enclosing repository. For a new standalone design outside any repository, run `git init` in the workspace root. Never initialize a nested repository.
2. At each verified design milestone, review the diff and commit only the files changed for that milestone. Include the EDA files, local libraries, design scripts and required inputs, documentation and mechanical models needed to reproduce it. Exclude temporary candidates, previews, caches, lock files and editor backups.
3. Preserve unrelated edits and staged changes. Use explicit paths and a descriptive commit message. If changes overlap and cannot be separated safely, leave them uncommitted and explain why. Never rewrite history or push to a remote without explicit authorization.
4. Verify the commit with `git log -1 --oneline` and report its ID. If Git is unavailable or a commit fails, preserve the files and report that the revision was not recorded.

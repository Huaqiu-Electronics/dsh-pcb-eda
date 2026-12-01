# dsh-pcb-eda — Temporary POC Coding Guidelines

**Scope:** Temporary guidelines for the current two-day POC development phase.

These rules apply to all contributors, including human developers and AI coding agents (Codex). The primary objective is to keep development organized, commits traceable, and plugin implementations independently maintainable while allowing multiple contributors to work in parallel.

These guidelines are intentionally lightweight. Do not introduce unnecessary engineering processes or infrastructure during the POC.

## 1. Git Commit Discipline

- Every completed functional milestone MUST result in a Git commit.
- Keep commits as atomic as reasonably possible. Each commit should represent one logical change or a small, independently understandable set of changes.
- Do not accumulate multiple unrelated features or fixes into a single commit.
- Commit messages should clearly describe the change.
- Before starting work, inspect `git status` and recent commit history.
- Never overwrite, discard, reset, or amend another contributor's work without explicit authorization.
- Do not commit unfinished or unrelated changes belonging to another contributor.
- When multiple contributors share the same working tree, coordinate before modifying overlapping files or committing shared changes.
- Synchronize with the latest changes in the repository before starting work.

## 2. Single Source of Truth

The following Git repository and its single local clone are the **ONLY source of truth** for all Huaqiu DSH plugin source code, development, and release activities:

https://github.com/Huaqiu-Electronics/dsh-pcb-eda.git

Strict requirements:

- All plugin source code MUST reside within this repository.
- Do NOT create alternative source directories, duplicate repositories, temporary plugin projects, or independent development copies elsewhere on the local filesystem.
- Do NOT scatter plugin implementations across unrelated directories or existing DSH runtime directories.
- Every new plugin MUST have its own dedicated directory directly under `packages/`.
- Build, development, and release workflows MUST be based on this repository.
- Temporary experiments should also stay inside the repository and must not become unmanaged external source copies.

Expected structure:

```text
dsh-pcb-eda/
├── packages/
│   ├── plugin-a/
│   ├── plugin-b/
│   └── plugin-c/
├── package.json
├── pnpm-workspace.yaml
└── ...
```

Follow the existing repository conventions wherever possible. Do not introduce a new workspace structure without a concrete requirement.

## 3. Plugin Independence and Encapsulation

Each plugin SHOULD be as self-contained and independently maintainable as reasonably possible.

- Prefer keeping plugin-specific implementation, configuration, dependencies, and supporting utilities inside its own `packages/<plugin-name>/` directory.
- Avoid unnecessary cross-plugin dependencies.
- Do not introduce shared abstractions or common packages merely to eliminate a small amount of duplicated code.
- Code duplication between plugins is acceptable when it helps preserve plugin independence.
- A plugin should not require knowledge of another plugin's internal implementation to function.
- Cross-plugin integration should happen through explicit interfaces or existing DSH extension mechanisms.
- Shared infrastructure is acceptable when it is genuinely necessary and has a clear ownership boundary.

**Priority: Plugin independence over premature code reuse.**

## 4. Existing Codebase and Change Scope

- Inspect the existing implementation before introducing new abstractions or modifying existing behavior.
- Prefer reusing existing repository conventions, dependencies, APIs, and utilities.
- Avoid unnecessary refactoring, renaming, restructuring, or formatting changes unrelated to the current task.
- Do not fix one issue by introducing unrelated regressions.
- Keep changes focused on the requested POC functionality.
- Do not introduce additional frameworks, dependencies, or infrastructure unless they are necessary.

## 5. Codex Collaboration Rules

All AI coding agents MUST follow these guidelines.

Before implementing a task:

1. Inspect the repository structure and relevant existing code.
2. Check the current Git working tree and recent commits.
3. Identify the plugin and files owned by the current task.
4. Avoid interfering with other contributors' ongoing changes.

After implementing a task:

1. Run the relevant build, type-check, or tests when available.
2. Review the Git diff to ensure changes are within scope.
3. Report any incomplete functionality, known limitations, or unverified behavior.
4. Create a focused commit for the completed milestone.

Do not assume that files outside the current task are safe to modify.

## 6. POC-First Development

This is a short-term POC, not a production hardening or large-scale architecture refactoring phase.

- Prioritize demonstrable end-to-end functionality.
- Prefer straightforward implementations over elaborate abstractions.
- Avoid speculative features and premature optimization.
- Failure is acceptable during the POC as long as the failure boundary and known limitations are explicit.
- Do not compromise repository organization, commit traceability, or plugin isolation for short-term convenience.

---

**Final Principle**

Keep the repository clean, commits traceable, and plugins independent.

Optimize for collaborative development speed and a working POC, not architectural perfection.
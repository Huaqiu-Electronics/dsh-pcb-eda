# Engineering Workbench: Workspace and Session Project Context

## 1. Objective

Implement reliable KiCad project selection and restoration in `dsh-engineering-workbench`.

The current implementation keeps project selection in a process-local `WeakMap` keyed by session binding. This provides limited per-session isolation but loses the selection when DSH restarts.

The implementation must support:

1. Restoring the last explicitly selected KiCad project when reopening a session.
2. Remembering the last active KiCad project independently for each DSH workspace.
3. Initializing project selection correctly for a new session or a new workspace.
4. Detecting deleted, moved, renamed, or inaccessible projects without silently selecting a different project.
5. Preserving existing workbench navigation, project discovery, rendering, and engineering operations.

### Scope

Repository: `Huaqiu-Electronics/dsh-pcb-eda`

Primary package: `packages/dsh-engineering-workbench`

Related packages:

- `packages/dsh-hardware-ui`
- Existing DSH session and workspace integration in `deepseek-harness`

This is a focused state-management enhancement. Do not redesign the workbench UI or project discovery mechanism.

---

## 2. Ownership and persistence

Three separate responsibilities must remain distinct.

| State | Owner | Lifetime |
|---|---|---|
| Workspace identity and session membership | DSH `WorkspaceRegistry` | Persistent |
| Last active KiCad project in a workspace | Engineering Workbench | Persistent, workspace-scoped |
| Explicitly selected KiCad project in a session | Engineering Workbench | Persistent, session-scoped |
| Current board, schematic, reference, and design mode | Existing Workbench selection state | Session-scoped |

### 2.1 Workspace identity

Use DSH's existing `WorkspaceId` as the workspace preference key.

Resolve workspace membership through the existing DSH workspace integration. Do not use workspace title, directory basename, or raw path as the identity.

Do not create another workspace registry or derive workspace membership independently from `SessionHeader.cwd`.

The DSH registry already owns canonical workspace paths and session membership. Its public API is documented in `docs/subsystems/workspace.md`.

### 2.2 Session project binding

Persist the explicitly selected project as session-owned state, in the
workbench's **own** storage domain — never in the DSH Session log.

```ts
interface SessionProjectRecord {
  sessionId: string                 // stored, not inferred from the key
  projectPath: string
  projectPathRelativeToCwd?: string
  selectedAt: number
}
```

Requirements:

- Store one record per Session in the package-owned domain (§2.3), table
  `session`, keyed by a SHA-256 digest of the Session id (the per-record medium
  turns keys into path segments; a client-supplied id is not path-safe).
- Validate the record on read. A record that does not validate, or whose
  `sessionId` disagrees with the Session being read, is treated as absent with a
  logged warning — never applied to the wrong Session, and never fatal.
- Keep the domain name (`engineering_project_context`) and the existing
  `preference` table name frozen; the `session` table is additive.
- Do not modify immutable `SessionHeader` fields.
- Do not cache the binding in the client; a selection the Host did not store
  must not be shown as durable.

#### Why the Session log is off limits (revised 2026-12-13)

This section originally required a production DSH Session event
(`engineering/project-selected`, declared in the harness `SessionEventMap`). That
was wrong, and it broke real Sessions:

- A Session log is read by whatever harness build the user runs, and its
  `SessionEventMap` is fixed at release time. The desktop product consumes
  *published* harness packages, so an event declared only in a local harness fork
  never reaches it.
- A build that meets an event type outside its own catalogue **refuses to
  interpret the whole log** unless the record carries `ignorable: true`
  ("contains event type … unknown to this harness and not marked ignorable;
  refusing to interpret the log"). One business event therefore made the Session
  permanently unopenable — the failure this revision fixes.
- The production `Session.append()` cannot stamp `ignorable`; only the
  experimental `appendPluginRecord()` can, and that API does not exist in the
  released build. So a plugin has **no** supported way to persist a custom,
  required Session event that survives across harness builds.
- DSH must not carry engineering vocabulary at all: the Session log is the
  harness's format, and a KiCad project choice is not part of it.

Consequence: any log already carrying the old event is repaired by
`scripts/repair-session-log.mjs`, which stamps those records `ignorable: true` so
every build — one that knows the type and one that does not — reads the log
again. New logs never contain the type.

### 2.3 Workspace last-active preference

Persist a separate preference keyed by `WorkspaceId`.

Suggested record:

```ts
interface WorkspaceProjectPreference {
  workspaceId: WorkspaceId
  lastActiveProjectPath: string
  lastActiveProjectPathRelativeToWorkspace?: string
  updatedAt: number
}
```

Use the existing DSH `storageDomain` capability and a package-owned domain specification. Keep the schema and persistence implementation inside the engineering workbench's Host-side integration.

Do not extend `WorkspaceRegistry` with engineering-specific fields.

Do not store this preference in:

- `localStorage` or `sessionStorage`
- A `WeakMap`
- A global unscoped last-active-project setting
- `SessionHeader.cwd`
- A separate SQLite database created solely for this feature

Serialize preference updates through one owner-side write path. A resolved write must be durable.

---

## 3. Project resolution rules

Project resolution must distinguish restored sessions from newly created sessions.

### 3.1 Restored session

Apply this precedence:

1. Latest valid project binding stored for this Session (§2.2).
2. Workspace last-active project preference, if no session binding exists and the project is discoverable in this workspace.
3. Automatically select the only discovered project, if exactly one exists.
4. Otherwise require explicit user selection.

An existing session binding always takes precedence over the workspace preference.

Example:

- Session A selected Project A.
- Session B selected Project B.
- Workspace preference currently points to Project B.
- DSH restarts and restores Session A.

Expected result: Session A opens Project A. The workspace preference remains Project B.

### 3.2 New session in an existing workspace

Apply this precedence:

1. Workspace last-active project, if valid in the new session's workspace.
2. The only discovered project, if exactly one exists.
3. Otherwise require explicit selection.

Do not copy the previous session's project binding into the new session.

Once a project is automatically selected, persist the new session's initial binding.

### 3.3 First session in a new workspace

A new workspace must never inherit another workspace's project selection.

| Discovery result | Behavior |
|---|---|
| Exactly one project | Automatically select it |
| Multiple projects | Require explicit selection |
| No projects | Show the empty state |
| Discovery failure | Show an actionable error; do not persist a selection |

A newly created workspace has no preference until a project is successfully selected.

### 3.4 Workspace identity unavailable

If the current session cannot be associated with a DSH workspace:

- Do not read or write a workspace preference.
- Continue using a valid session-specific binding if available.
- Otherwise apply single-project auto-selection or require explicit selection.

Never guess a workspace ID from its directory name.

---

## 4. Project selection lifecycle

Implement one project-context resolver shared by initial loading, session restoration, workspace switching, and explicit project selection.

Suggested logical interface:

```ts
interface ProjectContext {
  workspaceId?: WorkspaceId
  sessionId: string
  cwd: string

  projectPath?: string
  projectPathRelativeToCwd?: string

  source:
    | 'session'
    | 'workspace'
    | 'single-project'
    | 'none'

  status:
    | 'ready'
    | 'missing'
    | 'moved'
    | 'ambiguous'
    | 'unavailable'
    | 'none'
}
```

The actual implementation may split this into smaller types. Avoid duplicating project-selection state across components.

### 4.1 Explicit selection

When the user selects a project:

1. Resolve the selected path against the discovered project list.
2. Canonicalize the path.
3. Validate that it is still a recognized KiCad project.
4. Store the Session project binding (§2.2).
5. Update the workspace preference, if a workspace ID is available.
6. Update the in-memory selection.
7. Reset project-dependent state that belongs to the previous project.
8. Refresh project-dependent views.

Do not update the in-memory UI as though the selection is durable before the required persistence operations succeed.

If persistence fails, report the error and retain the previous active project.

For a workspace preference write failure after the Session binding was stored, keep the binding authoritative and report the workspace preference failure separately. Do not roll back a valid session selection.

### 4.2 Project-dependent state

When changing projects, reset or revalidate:

- Selected board
- Selected schematic sheet
- Selected component reference
- Current design mode
- Project-specific pending navigation
- Parsed project models and cached artifacts

Never carry a board or schematic path from Project A into Project B merely because the filenames match.

Preserve unrelated conversation history and session state.

---

## 5. Filesystem validation and recovery

Persist the canonical absolute project path as the primary identity.

Optionally persist a relative path when the project is inside the session workspace. The relative path is a recovery aid, not the primary identity.

### 5.1 Restore validation

On session restoration:

1. Load the stored session binding.
2. Run the existing project discovery for the current session workspace.
3. Match the stored path against discovered projects using platform-correct canonical path comparison.
4. Confirm the project is still recognized by the discovery implementation.
5. Only then mark the context as ready.

Do not validate solely by checking whether a `.kicad_pro` file exists.

Use the existing `HardwareProjectInfo` and discovery contract as the source of truth.

### 5.2 Moved project recovery

If the absolute path no longer matches:

1. If a relative path was persisted, resolve it against the current workspace root.
2. Check whether the resolved path is a recognized discovered project.
3. If exactly one valid match exists, recover the binding.
4. Persist the recovered canonical path.
5. Otherwise mark the binding unavailable and request user action.

Do not silently select another project with the same basename.

### 5.3 Deleted or inaccessible project

If the project is missing, deleted, or inaccessible:

- Preserve the stored binding.
- Mark the project unavailable.
- Do not overwrite the workspace preference with an arbitrary replacement.
- Do not fall back to the first discovered project.
- Require explicit reselection or location recovery.

If the workspace directory itself is missing, retain the session and workspace records. Do not modify `SessionHeader.cwd`.

### 5.4 Platform path handling

Path comparison must account for:

- Windows case-insensitive path semantics.
- Canonical separators and trailing separators.
- `.` and `..` normalization.
- Symlink resolution where supported.
- Filesystem access errors and races between discovery and use.

Use the existing repository path utilities where possible. Avoid introducing a second path-normalization implementation.

---

## 6. Filesystem change awareness

Project discovery must be refreshed when the user requests it and when the current project becomes invalid.

Minimum requirements:

- Keep the existing Refresh action.
- Revalidate the active project before starting project-dependent operations.
- Refresh discovery after an explicit project switch.
- Reconcile the active selection after a discovery refresh.
- If the project disappears, transition to the unavailable state rather than choosing a replacement.

A filesystem watcher may be added only if the existing workspace-files infrastructure exposes a reliable subscription mechanism. Do not introduce a permanent recursive watcher solely for this feature.

A watcher is an optimization; correctness must not depend on receiving filesystem notifications.

---

## 7. Workbench UI behavior

Keep the existing project selector and layout.

### Ready

- Show the selected project name.
- Keep the current project-switching behavior.
- Display the full path as secondary information or a tooltip.

### Multiple projects without a selection

- Show the existing project selector.
- Require explicit selection.
- Do not automatically choose the first item.

### Missing or moved project

Show:

- The previously selected project name/path.
- A visible unavailable state.
- A `Locate project` action.
- The existing `Refresh` action.

Do not render a blank selector that makes the previous binding disappear.

### No project available

Show the existing no-project state with an explanation that the current workspace contains no discoverable KiCad project.

### Operation safety

Until a valid project is selected:

- Disable project-dependent SCH, PCB, 3D, review, and manufacturing operations.
- Do not issue project operations using a stale path.
- Do not let the agent silently switch to another project.

Mechanical and order pages that do not depend on the selected KiCad project should retain their existing behavior.

---

## 8. Integration changes

### 8.1 `packages/dsh-engineering-workbench/src/client.tsx`

Replace the process-local-only selection lifecycle.

Current implementation:

```ts
const selections = new WeakMap<object, Selection>()
```

Keep an in-memory cache only as a runtime optimization.

Requirements:

- Initialize session selection from persisted session state.
- Resolve the DSH workspace identity for the session.
- Pass the resolved context to the workbench.
- Keep session isolation.
- Invalidate or update cached context after project selection and session restoration.
- Avoid treating the WeakMap as the source of truth.

Do not assume a session binding object remains stable across DSH restarts.

### 8.2 `packages/dsh-engineering-workbench/src/Workbench.tsx`

Replace direct initialization:

```ts
const [projectPath, setProjectPath] = useState(selection.project ?? '')
```

with an explicit asynchronous project-context initialization lifecycle.

The current `active` fallback:

```ts
const active =
  projects.find(p => p.path === projectPath) ??
  data?.selected ??
  (projects.length === 1 ? projects[0] : undefined)
```

must not override an existing persisted binding that is missing or invalid.

Separate these concepts:

- Persisted selection
- Resolved selection
- Current discovered project
- Active project

The discovery result's `selected` field may remain useful for initial discovery, but it must not silently override an existing session binding.

### 8.3 `packages/dsh-hardware-ui/src/client/transport`

Extend the existing transport layer with the minimum operations needed to:

- Resolve the current project context.
- Persist an explicit session project selection.
- Read or update the workspace last-active project preference.
- Validate and recover a stored project path.

Reuse the current `loadProjects` discovery mechanism. Do not introduce a second project discovery implementation.

The Host must validate the session/workspace relationship before accepting workspace preference updates.

### 8.4 Host-side persistence

Implement the storage domain integration in the appropriate Host-side package.

The Host owns:

- Workspace ID resolution through DSH.
- The package-owned domain: one record per Session and one per workspace.
- Session binding reads and writes (never a Session-log event, §2.2).
- Workspace preference reads and writes.
- Runtime payload validation.
- Canonical path validation.
- Per-session and per-workspace write ordering.

The Client owns presentation and transient React state only.

---

## 9. Concurrency and failure handling

The implementation must handle:

- Two sessions in the same workspace selecting different projects concurrently.
- Two sessions restoring while a workspace preference is being updated.
- A project disappearing between discovery and operation.
- DSH restarting during a preference write.
- A session being restored before its workbench tab mounts.
- A workspace being deleted while a session remains available.
- A project directory being moved or renamed.

Rules:

1. Session binding is authoritative for an existing session.
2. Workspace preference is only a default for sessions without their own binding.
3. A stale workspace preference must not invalidate a valid session binding.
4. Failed preference writes must not corrupt existing records.
5. A deleted workspace must not make its sessions or conversation history unreadable.
6. Unknown or malformed persisted records must be ignored safely and reported through logging.

Both record kinds are written through one owner-side path and serialized per row
(table + key), on top of the domain's own write chain.

---

## 10. Migration and compatibility

The feature itself writes nothing into Session logs. One repair is nevertheless
required, and only for logs that the abandoned design damaged:

- A log written while the old `engineering/project-selected` event existed holds
  records the released harness refuses to read. `scripts/repair-session-log.mjs`
  stamps those records `ignorable: true` (nothing else changes: order, sequence
  numbers, payloads, encoding and the header frame stay as they were). Run it once
  per affected `sessions` root.
- A repaired record is preserved by every build — one that knows the type reads
  it, one that does not skips it — so the history comes back.
- Sessions that never recorded a project selection need no repair at all.
- Existing sessions without a stored binding use the normal resolution precedence.
- First successful automatic or explicit selection establishes a session binding.
- Existing `SessionHeader` records remain unchanged.
- Existing DSH workspace records remain unchanged.
- Existing workbench navigation parameters remain supported.
- Existing projects and artifacts remain readable.
- Removing the engineering workbench must not prevent DSH from restoring the session or its unrelated history.

Do not reintroduce an event type into a DSH persistence catalog. A catalogue is
fixed per harness release, and an unknown required record makes old readers
refuse the whole log (§2.2).

---

## 11. Regression tests

### Session and workspace resolution

1. New workspace with one project: auto-select and persist the session binding.
2. New workspace with multiple projects: require explicit selection.
3. New workspace with no projects: show empty state.
4. New workspace B must not inherit workspace A's preference.
5. New session in workspace A restores A's last-active project.
6. Session A selects Project A and Session B selects Project B: bindings remain independent.
7. Restart and restore Session A: Project A is restored.
8. Restart and restore Session B: Project B is restored.
9. Change Session A to Project C: only Session A's binding changes.
10. Workspace preference updates to the last successfully selected project.

### Filesystem behavior

11. Delete the selected project before restart: show unavailable state.
12. Move the project within the workspace: recover through the relative path when unambiguous.
13. Move the project outside the workspace: do not silently substitute another project.
14. Rename a project directory: recover only if discovery confirms an unambiguous match.
15. Make the project inaccessible: preserve the stored binding and report the error.
16. Delete the workspace directory: preserve session history and show workspace/project unavailability.

### Safety and compatibility

17. A stale workspace preference must not override a valid session binding.
18. A discovery refresh must not replace a missing persisted project with the first discovered project.
19. A failed persistence operation must not make the UI report an uncommitted selection.
20. Project switching must clear stale board, sheet, reference, and model state.
21. Mechanical and order pages must remain usable without a KiCad project.
22. Removing or disabling the engineering plugin must not corrupt or prevent restoration of unrelated DSH session history.
23. A stored binding that does not validate, or that belongs to another Session, reads as no binding with a logged warning.
24. A Session log repaired by `scripts/repair-session-log.mjs` keeps its records, its order, its encoding and its header frame, and no longer carries a required record any build must understand.

---

## 12. Acceptance criteria

The implementation is complete when:

- Session project selection survives a full DSH restart.
- Different sessions can retain different projects in the same workspace.
- Different workspaces retain independent last-active project preferences.
- A new workspace never inherits a project from another workspace.
- A new session uses the workspace preference only as its initial default.
- Missing projects are visibly unavailable and never silently replaced.
- Project operations cannot execute against an invalid or stale project.
- Existing engineering pages, navigation, and rendering behavior remain intact.
- Persistence and recovery tests pass on Windows and macOS.

## 13. Non-goals

Do not:

- Change DSH workspace creation or deletion behavior.
- Change `SessionHeader.cwd`.
- Introduce a second workspace registry.
- Create a generic project-management framework.
- Redesign the engineering workbench.
- Replace the existing KiCad discovery or rendering architecture.
- Add a recursive filesystem watcher as a correctness dependency.
- Persist every transient UI interaction as a session event.
- Automatically choose a different project when the remembered project is unavailable.

The goal is predictable project-context restoration with minimal changes to the existing workbench architecture.
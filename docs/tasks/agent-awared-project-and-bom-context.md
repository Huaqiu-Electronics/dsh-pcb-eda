# Engineering Workbench: Agent Project Context and BOM Integration

## 1. Objective

Make the DSH agent a first-class participant in the Engineering Workbench.

The agent MUST:

1. Automatically know the current active KiCad project in the Workbench.
2. Have access to the current Workbench BOM without requiring the user to identify the project again.
3. Read, synchronize, search, edit and manage the same persistent BOM document used by the human-facing Workbench.
4. Respond to project switching and BOM changes.
5. Support the complete hardware engineering lifecycle, including BOM preparation and PCBA ordering.

The human and agent are peers operating on the same project and persistent BOM.

### Core invariants

- One active project context per DSH session.
- One canonical BOM document per project.
- One set of BOM operations shared by human and agent.
- One revision and persistence mechanism.
- No separate agent-side BOM or procurement state.
- No unnecessary project rediscovery when the active project is already known.
- No artificial restrictions on agent BOM operations.

## 2. Existing Architecture

Reuse the existing implementation in:

`packages/dsh-engineering-workbench/src/`

| Module | Responsibility |
|---|---|
| `context/` | Session and project context resolution |
| `bom/host.ts` | BOM host services, routes and agent tools |
| `bom/store.ts` | Persistent project-scoped BOM |
| `bom/model.ts` | BOM document and component models |
| `bom/operations.ts` | Shared BOM mutation operations |
| `bom/reconcile.ts` | Design-to-BOM reconciliation |
| `bom/grouping.ts` | Procurement item grouping |
| `bom/order.ts` | Immutable PCBA order snapshots |

Do not introduce another project registry, context manager, BOM database or mutation API.

## 3. Active Project Context

### 3.1 Single source of truth

Use the existing `readProjectContext()` from `context/host.ts`.

The project resolver already implements the intended precedence:

1. Current DSH session's explicit project binding.
2. Workspace's last-active project, when the session has no binding.
3. The single discovered project.
4. Ask the user to select a project.

Preserve these rules.

In particular, a missing or moved previously selected project must never silently resolve to another project.

### 3.2 Agent context integration

Make the resolved Workbench context available to the agent before it decides which tools to call.

The context should contain a compact summary:

```ts
interface AgentWorkbenchContext {
  project: {
    // The resolver's own vocabulary: `ambiguous` (several projects, none chosen)
    // and `none` (empty workspace) need different sentences from `unavailable`
    // (the Host could not look). Collapsing them would tell the model to retry
    // when it should ask.
    status: 'ready' | 'missing' | 'moved' | 'ambiguous' | 'none' | 'unavailable'
    name?: string
    path?: string
    schematic?: string
    activeBoard?: string
    boards: string[]
    /** Resolver code for a non-ready status. */
    reason?: string
    /** The stored path a missing/moved project lost. */
    rememberedPath?: string
    /** Host prose for a failure with no code. */
    message?: string
    /** Discovered projects, only when a choice is needed. */
    discovered?: string[]
  }

  bom?: {
    projectId: string
    revision: number
    assemblyQty: number
    componentCount: number
    procurementItemCount: number
    unresolvedCount: number
    designUpdatedAt?: string
  }
}
```

This is a contextual projection, not a new persistent data model.

Implementation requirements:

- Resolve the context using the actual DSH session ID.
- Reuse `readProjectContext()`.
- Obtain the BOM summary from `bomStore()` and `describeBom()` or an equivalent lightweight projection.
- Do not invoke KiCad extraction merely to construct the context.
- Do not enumerate every project when a valid active project binding exists.
- Do not inject the entire BOM into every conversation message. Inject a compact summary and let `bom_read` retrieve the full document.

The active project context must be refreshed when the session's project selection changes.

The BOM summary must reflect the latest committed BOM revision when the context is refreshed.

### 3.3 Session identity

`sessionOf(exec)` in `bom/host.ts` assumed the tool execution object exposes one of:

```ts
exec.sessionId
exec.session.id
exec.context.sessionId
```

**Verified — none of them exist.** The tool contract is
`execute(args, exec: ToolRunContext)`, `ToolRunContext extends ToolExecutionInput`,
which carries `agent?: Agent`, and `Agent.id` is the `SessionId`. So the identity is
`exec.agent.id`, and every BOM tool was resolving with no session at all — which is
why they answered "A session or a project path is required" for a conversation that
already had a project. `sessionOfExec()` now reads `exec.agent.id` first and keeps
the three older spellings only as a fallback for a Host that spells execution
identity differently; an empty or blank id is never accepted.

Do not fall back to `process.cwd()` or workspace-wide project discovery when the session identity is unavailable.

If the agent has no resolvable Workbench context, return an actionable error instead of guessing.

## 4. BOM Context and Lifecycle

### 4.1 Shared document

The agent must operate on the same `ProjectBomStore` used by the Workbench UI.

Project identity must continue to be derived from the canonical project path through `projectKeyOf()`.

The following operations must all resolve to the same project-scoped document:

- Workbench BOM panel reads.
- Workbench BOM panel edits.
- Agent BOM reads.
- Agent BOM edits.
- Agent catalogue searches.
- BOM synchronization.
- PCBA order preparation.

### 4.2 Agent BOM awareness

The agent should understand:

- Component designators.
- Component values and footprints.
- MPN and manufacturer.
- Procurement grouping.
- Required quantities.
- Selected purchase parts.
- Catalogue candidates.
- Purchase confirmation state.
- Unresolved design changes.
- BOM revision and synchronization status.

Use `describeBom()` as the common agent-facing projection.

Do not create a second representation of BOM business logic.

### 4.3 Synchronization

The BOM document is persistent and independent of the lifetime of the Manufacture panel.

`bom_read` reads the persisted BOM without extracting the design.

`bom_sync` explicitly synchronizes the persisted BOM against the current project design.

Synchronization must:

1. Extract components from the active project.
2. Reconcile them against the existing BOM document.
3. Preserve existing component identities and procurement decisions.
4. Record newly discovered and removed components.
5. Preserve manual components.
6. Return the resulting document and revision.

Do not overwrite procurement decisions simply because the schematic has changed.

The agent must be able to read and edit the persisted BOM even when KiCad extraction is unavailable.

## 5. Agent BOM Tools

Keep one tool per meaningful job rather than creating a separate tool for every field.

### 5.1 `bom_read`

Read the current Workbench BOM.

Input:

```ts
{
  project?: string
}
```

Behavior:

- Default to the current active project.
- Return the full `describeBom()` projection.
- Include revision, assembly quantity, designators, procurement decisions, candidates and unresolved changes.
- Do not automatically extract the schematic.

### 5.2 `bom_sync`

Expose the existing `bomSync()` implementation as an agent tool.

Input:

```ts
{
  project?: string
}
```

Behavior:

- Synchronize against the active project's current design.
- Preserve existing procurement decisions.
- Return the updated BOM projection and revision.
- Attribute reconciliation to the agent.
- Report extraction failures without making the persisted BOM inaccessible.

This tool should be callable whenever the agent needs to verify that the BOM reflects the latest design.

### 5.3 `bom_search`

Search Huaqiu's catalogue for a procurement item.

Input:

```ts
{
  procurementItemId: string
  query?: string
  project?: string
}
```

Behavior:

- Resolve the target item from the active project's BOM.
- Default the search query from its MPN, value and footprint.
- Reuse the existing `searchCandidates()` implementation.
- Persist the returned candidates through the shared BOM operations.
- Return the stored candidates and resulting revision.

Catalogue searches and candidate updates initiated by the agent must be attributed to `agent`.

### 5.4 `bom_apply`

The universal BOM mutation tool.

Input:

```ts
{
  baseRevision: number
  operations: BomOperation[]
  project?: string
}
```

Reuse the existing `BomOperation` schema without creating a parallel operation vocabulary.

Supported operations:

- `setAssemblyQty`
- `setPurchase`
- `clearPurchase`
- `setCandidates`
- `confirmPurchase`
- `rejectCandidate`
- `setNote`
- `addManualComponent`
- `editManualComponent`
- `archiveComponent`
- `resolveComponent`

Behavior:

- Apply operations in order.
- Validate through `parseOperations()`.
- Use the same `ProjectBomStore.applyOperations()` path as the human UI.
- Set actor to `agent`.
- Return the resulting BOM projection and revision.
- Reject stale revisions with the current revision and document.

The agent is allowed to perform all operations above, including manual component creation, editing, archiving, purchase selection and purchase confirmation.

Do not introduce an additional human-approval gate.

### 5.5 `bom_prepare_order`

Prepare a PCBA order using the persisted Workbench BOM.

Input:

```ts
{
  assemblyQty?: number
  board?: string
  project?: string
}
```

Behavior:

- Reuse `bomPrepareOrder()`.
- Use the selected project's board.
- Apply the requested assembly quantity to the shared BOM when supplied.
- Validate board positions.
- Freeze an immutable order snapshot.
- Return blockers or the snapshot ID and order summary.

The order snapshot must contain the actual Workbench BOM, including the human and agent procurement decisions.

### 5.6 `bom_submit_order`

Submit a previously prepared snapshot.

Input:

```ts
{
  snapshotId: string
  project?: string
}
```

Behavior:

- Verify the snapshot against the current project and BOM revision.
- Reuse the existing `hardware.placeOrder()` flow.
- Submit the prepared BOM rather than independently exporting another BOM.
- Return the actual order result.

This operation places a real order. Do not silently submit an outdated snapshot.

## 6. Shared Human-Agent Editing

The Workbench UI and agent must use the same mutation implementation.

Expected behavior:

1. The agent reads BOM revision N.
2. The human changes a purchase selection.
3. The BOM revision advances.
4. The agent's write against revision N is rejected.
5. The agent reads the latest document and retries its intended operation.

The reverse direction must work identically.

The UI must observe committed document changes and refresh its displayed BOM.

Use the existing revision mechanism and persistence notifications where available. Do not introduce a second synchronization protocol.

The agent must never overwrite another participant's changes by silently applying an old document.

## 7. Project Switching

When the user switches the active project in the Workbench:

- Update the existing session project binding.
- Refresh the agent's project context.
- Ensure subsequent BOM operations resolve against the newly active project.
- Keep each project's persisted BOM independent.
- Do not carry procurement decisions or component IDs across projects.

An already-running operation must remain associated with the project it resolved when the operation began. It must not accidentally switch projects halfway through execution.

An explicitly supplied project path may be used for intentional cross-project work, but it must resolve successfully. An invalid explicit path must not silently fall back to the active project.

## 8. Implementation Changes

### 8.1 `context/host.ts`

- Reuse the existing session-aware resolver.
- Expose a lightweight agent-facing context projection.
- Refresh it on project selection changes.
- Keep the existing selection precedence and missing-project behavior.

### 8.2 `bom/host.ts`

- Verify and fix `sessionOf(exec)`.
- Add `bom_sync` to agent tool registration.
- Ensure all tools resolve the active project by default.
- Reject invalid explicit project overrides instead of silently falling back.
- Pass `actor: 'agent'` for agent-triggered reconciliation and catalogue candidate persistence.
- Keep the existing shared store and operations.

### 8.3 Agent context registration

Use the existing DSH plugin/session context integration.

Expose the project and BOM summary as contextual information, not as another tool call the agent must remember to make.

Keep the full BOM retrieval on demand through `bom_read`.

Registered on `system-prompt/assemble` — the Host's own waterfall, awaited per
request — rather than as a static section, because resolving a project reads the
filesystem and a section's `text` provider is synchronous. The waterfall awaits one
resolution (deduped, reused for 5 s) and appends a single
`engineering-workbench:project` context entry with `interpolate: false`, so a path
containing braces cannot be mistaken for a prompt variable. Selection changes and
committed BOM writes invalidate the memo, so the next turn describes the state the
panel just committed instead of a cache-window-old one. `context/agent-cache.ts`
holds the memo and imports nothing, which is what lets both `context/host.ts` and
`bom/host.ts` invalidate without depending on the resolver or the store.

### 8.4 Workbench UI

- Continue using the existing BOM endpoint and shared operations.
- Refresh the displayed BOM when committed changes from the agent become available.
- Preserve the existing human editing behavior.
- Display the latest revision and synchronization state.

### 8.5 Tests

Extend existing tests rather than introducing a separate test framework.

Covered by `test/bom-host.test.ts` (Session identity from `exec.agent.id`, the six
registered tools, agent-stamped writes and candidate persistence, stale-revision
retry, explicit-project refusal, cross-project read) and
`test/agent-context.test.ts` (the projection, its rendering per status, one context
entry per assembly, a switch visible on the next assembly, one resolution per
window, and a Host that cannot resolve a workspace).

## 9. Acceptance Tests

### Project context

1. Open a Workbench project and ask the agent to identify the current project. It answers correctly without asking for a path.
2. Open a workspace containing multiple KiCad projects. The agent uses the selected project rather than rediscovering all projects.
3. Switch to another project. Subsequent agent operations use the new project.
4. Open a session without a selected project and with multiple discovered projects. The agent asks the user to select one.
5. A missing or moved project is reported without silently substituting another project.
6. A tool invocation without a valid session context fails clearly.

### BOM operations

1. Ask the agent to summarize the current BOM. It reads the persisted Workbench BOM.
2. Ask it to find alternatives for a specific designator. It searches the corresponding procurement item.
3. Ask it to select and confirm a purchase part. The Workbench displays the same selection.
4. Ask it to add or edit a manual component. The change persists.
5. Change the schematic and ask the agent to synchronize. Existing procurement decisions remain intact where component identity is preserved.
6. Modify the BOM manually while the agent is working. Stale agent writes are rejected.
7. Restart the application and reopen the project. Both human and agent see the persisted BOM.

### Ordering

1. Ask the agent to prepare a PCBA order.
2. Verify that the snapshot contains the current Workbench BOM.
3. Change the BOM after preparation. Submission of the stale snapshot is rejected.
4. Prepare a new snapshot and submit it through the existing order flow.

## 10. Out of Scope

- Replacing `ProjectBomStore`.
- Introducing another BOM database or file format.
- Rewriting the KiCad adapter.
- Replacing the existing Huaqiu catalogue integration.
- Introducing a separate agent procurement model.
- Adding a human approval workflow for ordinary BOM operations.
- Introducing a new project-selection UI.
- Database migrations or legacy BOM migration projects.
- Rewriting the entire DSH conversation context architecture.

## 11. Completion Criteria

The implementation is complete when the agent behaves as though it is working alongside the engineer in the same Workbench:

- It knows which project is open.
- It knows which BOM is being edited.
- It sees human changes.
- Human users see agent changes.
- Both share the same persistent BOM and revision.
- The agent can perform the full BOM lifecycle, including ordering.

Prefer the smallest changes that establish these behaviors. Preserve existing working functionality and avoid unrelated refactoring.
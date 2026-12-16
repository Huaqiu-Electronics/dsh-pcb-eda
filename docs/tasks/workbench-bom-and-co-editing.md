# Workbench BOM and Human–Agent Co-Editing — Code Specification

**Status:** Implementation specification
**Primary repository:** `dsh-pcb-eda`
**Related repository:** `hq-edge`
**Scope:** Persistent EDA-neutral BOM, design reconciliation, shared human/agent editing, and unified PCBA order preparation.

## 1. Implementation principles

Keep the existing Workbench and procurement UI where possible. Change the ownership and lifecycle of BOM data, not the entire application architecture.

The implementation must follow these rules:

1. **One canonical BOM per project.** The Workbench owns the persisted BOM and its procurement decisions.
2. **EDA-neutral domain.** KiCad is an adapter. The BOM model must not depend on symbol UUIDs, sheet paths, library IDs, or KiCad file extensions.
3. **Persistent component identity.** The Workbench assigns component IDs. Design attributes are used to recognize components after re-extraction, not as permanent IDs.
4. **Procurement belongs to a group of components.** Individual components are the reconciliation unit; procurement decisions belong to their current grouped purchasing requirement.
5. **Human and agent are peers.** Both can perform every BOM operation, including component resolution, part selection, purchase confirmation, and procurement changes. No human-only BOM approval gate.
6. **One order path.** Both human and agent prepare and submit orders from the same persisted BOM.
7. **Prefer understandable behavior.** Automatically preserve decisions when the match is clear. Surface genuinely ambiguous changes rather than silently buying the wrong part.

Do not introduce a general workflow engine, event-sourcing platform, distributed locking, or a new database service for this feature.

## 2. Target architecture

```text
EDA project
    |
    v
EdaAdapter
    |
    v
ExtractedComponent[]
    |
    v
BomReconciler <------ persisted BomDocument
    |
    v
BomStore
    |
    +------ Workbench BOM UI
    |
    +------ Agent BOM tools
    |
    +------ BOM CSV / JSON export
    |
    v
prepareOrder()
    |
    v
OrderSnapshot
    |
    v
submitOrder()
    |
    v
Existing Huaqiu order submission
```

Responsibilities:

| Component         | Responsibility                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------- |
| EDA adapter       | Read the design and return neutral component and board-position data.                                   |
| BomReconciler     | Compare extracted components with persisted components and preserve their IDs where the match is clear. |
| BomStore          | Own the document, persistence, revision, and mutation operations.                                       |
| Workbench UI      | Display and edit the shared BOM.                                                                        |
| Agent tools       | Read and mutate the same BOM through the same store.                                                    |
| Order preparation | Validate the BOM and create the exact order payload to be submitted.                                    |

Keep the existing schematic/PCB viewer and KiCad-specific packaging code unchanged unless a direct dependency prevents this implementation.

## 3. Data model

Add or consolidate the BOM domain under:

`packages/dsh-engineering-workbench/src/bom/`

Suggested files:

```text
bom/
  model.ts
  store.ts
  operations.ts
  reconcile.ts
  grouping.ts
  order.ts
  adapters/
    kicad.ts
```

### 3.1 Component model

One `BomComponent` represents one physical design component, identified by its designator.

```ts
export type ComponentId = string;
export type ProcurementItemId = string;

export interface DesignAttributes {
  designator: string;
  value: string;
  footprint: string;
  description: string;
  mpn?: string;
  manufacturer?: string;
  datasheet?: string;
  properties: Record<string, string>;
  dnp: boolean;
  qtyPerAssembly: number;
}

export interface BomComponent {
  componentId: ComponentId;
  attributes: DesignAttributes;

  // Optional information retained for diagnostics or adapter-specific use.
  adapterMetadata?: {
    adapter: string;
    identity?: Record<string, string>;
  };

  // Manual parts do not disappear during design reconciliation.
  source: 'design' | 'manual';

  archived?: boolean;
}
```

Rules:

- Mint `componentId` once. Never derive it from a designator, value, footprint, UUID, or path.
- A designator rename does not automatically create a new component if reconciliation can clearly recognize the existing one.
- A value or footprint change does not automatically create a new component either.
- `adapterMetadata` is optional. Removing it must not break BOM reading, editing, matching, or ordering.
- Manual components are first-class BOM records and survive re-extraction.
- DNP components remain visible but contribute zero procurement quantity.
- Components excluded from the design BOM are not extracted.

`qtyPerAssembly` is normally `1`. The adapter is responsible for collapsing multi-unit symbols into one physical component.

### 3.2 Procurement model

Procurement decisions should not be copied onto every component.

```ts
export interface PurchaseSelection {
  manufacturerId?: string;
  manufacturer?: string;
  mpn: string;
  hqpn?: string;
  supplier?: string;
  supplierPn?: string;
  unitPrice?: number;
  currency?: string;
  moq?: number;
}

export interface ProcurementItem {
  procurementItemId: ProcurementItemId;

  // Components currently purchased as one item.
  componentIds: ComponentId[];

  candidates: CandidateRecord[];
  purchase: PurchaseSelection | null;
  status: ProcurementStatus;

  note?: string;
  updatedAt: string;
  updatedBy?: BomActor;
}
```

Use the existing `Candidate`/`Offer` structures and procurement status vocabulary where possible. Do not create a second catalogue or matching model.

A procurement item represents one purchasing decision for a group of equivalent components. Its identity is persistent and independent of the grouping key.

### 3.3 BOM document

```ts
export interface BomDocument {
  schemaVersion: number;
  projectId: string;
  projectPath: string;

  revision: number;
  assemblyQty: number;

  designFingerprint?: string;
  designUpdatedAt?: string;

  components: BomComponent[];
  procurementItems: ProcurementItem[];

  updatedAt: string;
}
```

The document is self-contained. It must remain readable and editable when the EDA application or original design files are unavailable.

Keep the current project-context resolution mechanism. Use a project-root-based key rather than a schematic-file path.

A project directory rename may require the user to select or adopt the existing BOM. Do not attempt filesystem-wide discovery to guess which document belongs to a moved project.

## 4. EDA adapter

Introduce a small interface. Do not build a complicated adapter registry yet.

```ts
export interface ExtractedComponent {
  attributes: DesignAttributes;
  adapterMetadata?: BomComponent['adapterMetadata'];
}

export interface ExtractResult {
  components: ExtractedComponent[];
  designFingerprint: string;
  extractedAt: string;
  complete: boolean;
}

export interface EdaAdapter {
  readonly id: string;

  extractComponents(project: HardwareProjectInfo): Promise<ExtractResult>;

  extractPositions?(
    project: HardwareProjectInfo,
    board?: string,
  ): Promise<BoardPosition[]>;
}

export interface BoardPosition {
  designator: string;
  x: number;
  y: number;
  rotation: number;
  side?: string;
}
```

### KiCad implementation

Implement `KicadAdapter` using the existing parser and CLI code.

- Reuse `buildProjectModel()` and the existing parser where they provide the required component properties.
- Keep KiCad property-name mapping inside the adapter.
- Reuse `kicad-cli` for board positions and any extraction behavior that is more reliable than the parser.
- Collapse multi-unit symbols into one physical component.
- Respect `in_bom`, exclude-from-BOM, and DNP semantics.
- Preserve raw property values. Do not normalize component values such as `10K`, `10 kΩ`, or `10000` into one representation.
- Keep native UUID and sheet information in optional adapter metadata only.

Do not change the viewer's `ProjectModel` just to make it generic. Add the adapter boundary alongside it.

A fixture adapter should be added for unit tests. It only needs to load a JSON fixture and return neutral components. There is no need to implement another real EDA adapter in this task.

## 5. Component reconciliation

This is the most important behavior. Keep it deterministic and easy to explain.

On project open or explicit refresh:

1. Extract the current design components.
2. Compare them with persisted, non-archived components.
3. Preserve existing component IDs for clear matches.
4. Create new IDs for new components.
5. Archive components that have disappeared from a complete extraction.
6. Update design-owned attributes.
7. Rebuild procurement groups.
8. Keep existing procurement decisions wherever group membership remains compatible.

### 5.1 Matching order

Use the following matching order:

| Priority | Evidence                                                | Behavior                                   |
| -------- | ------------------------------------------------------- | ------------------------------------------ |
| 1        | Exact designator and compatible attributes              | Reuse existing component ID.               |
| 2        | Same designator, but value or footprint changed         | Reuse the ID; update design attributes.    |
| 3        | Designator changed, but one clear semantic match exists | Reuse the ID.                              |
| 4        | Multiple possible matches                               | Keep it as a new component; no resolution queue is shown. |
| 5        | No plausible match                                      | Create a new component.                    |

A native adapter ID may help find a candidate, but it must never override contradictory design attributes or independently establish identity.

### 5.2 Important practical cases

**Reference rename**

If `R1` becomes `R10` and there is one clear matching component, preserve its `componentId` and procurement decision.

If there are multiple plausible matches, the extraction is kept as a new component and the persisted one is left alone: the Workbench has no resolution queue, and asking a developer to adjudicate component history before they can order a board is friction without an upside. `resolveComponent` stays in the operation vocabulary for the agent, which may still use design context to merge two records when it has evidence.

**Value or footprint change**

Keep the component identity when the designator is unchanged. Update the attributes and mark its procurement decision as needing confirmation if the selected part may no longer satisfy the design.

Do not automatically discard the previous candidate list or purchase history.

**New component**

Create a new component ID and a new procurement requirement.

**Deleted component**

Archive the component. Keep its procurement history; do not silently delete a previous purchase decision.

**Ambiguous matching**

Expose a resolution operation to both the human UI and agent. The agent may resolve the ambiguity when it has sufficient context. Do not impose a human-only resolution rule.

### 5.3 Reconciliation limitations

Two physically indistinguishable components cannot always be distinguished from design data alone. If the available evidence cannot identify which component continued, surface the ambiguity and let the agent or human resolve it with additional context.

Do not pretend that a semantic fingerprint can solve an inherently ambiguous case.

## 6. Procurement grouping

Grouping is derived from component attributes. It is not component identity.

Initially, retain the existing grouping behavior as much as possible. Use the procurement-relevant attributes, including:

- Value
- Footprint
- MPN
- Manufacturer
- Description
- Relevant custom properties
- DNP state

Do not use UUID, sheet path, or adapter metadata in the grouping key.

The group view should be rebuilt from current components. Each group is associated with a persistent `ProcurementItem`.

### 6.1 Preserve decisions when groups change

Use simple membership-based rules:

- If a new group has exactly the same component membership as an existing procurement item, reuse it.
- If one old group splits, the new group with the largest overlap keeps the old procurement item. Other groups get new procurement items without an inherited confirmed purchase.
- If multiple old groups merge, retain a purchase only when there is one unambiguous compatible purchase decision. Otherwise set the new item to `PendingConfirmation`.
- If a group changes value, footprint, MPN, or other important purchasing attributes, retain the previous purchase as history but require confirmation before ordering.

Do not build a general-purpose lineage graph. The current membership list and a small amount of inheritance metadata are sufficient.

A confirmed purchase is valid for the membership and design requirements against which it was confirmed. A split, merge, or material design change must not silently make it valid for a different requirement.

## 7. Persistence and store

Replace the current signature-based restore behavior with the persistent BOM document.

The existing sibling JSON file can be used as a migration source, but it must no longer be the long-term storage design.

Use the existing plugin `storageDomain` facility for the canonical document, scoped by project.

`BomStore` is the only writer:

```ts
export interface BomStore {
  read(projectId: string): Promise<BomDocument>;

  reconcile(
    projectId: string,
    extracted: ExtractResult,
  ): Promise<BomDocument>;

  applyOperations(
    projectId: string,
    baseRevision: number,
    operations: BomOperation[],
    actor: BomActor,
  ): Promise<BomDocument>;

  prepareOrder(
    projectId: string,
    request: PrepareOrderRequest,
  ): Promise<OrderSnapshot>;
}
```

Use the existing host-side service and persistence facilities. Do not add a separate server or database.

### 7.1 Revision handling

Every mutation includes `baseRevision`.

If the stored revision differs:

- Reject the write with a conflict.
- Return the current document/revision.
- Let the caller reload and retry deliberately.

Serialize writes for the same project in the existing host process. Use the existing atomic persistence pattern.

No CRDT, operational transform, distributed lock, or automatic field-level merge is needed.

### 7.2 Save behavior

Persist each accepted operation through `BomStore`. The UI should not need a separate Save BOM button to make agent and human edits visible to one another.

The UI may still show a save indicator, but successful operations should be durable.

## 8. Human–agent co-editing

The human UI and agent tools must call the same operations.

```ts
export type BomActor = 'user' | 'agent';

export type BomOperation =
  | { kind: 'setAssemblyQty'; value: number }
  | { kind: 'setPurchase'; procurementItemId: string; purchase: PurchaseSelection }
  | { kind: 'clearPurchase'; procurementItemId: string }
  | { kind: 'setCandidates'; procurementItemId: string; candidates: CandidateRecord[] }
  | { kind: 'confirmPurchase'; procurementItemId: string }
  | { kind: 'rejectCandidate'; procurementItemId: string; candidateId: string }
  | { kind: 'setNote'; procurementItemId: string; note: string }
  | { kind: 'addManualComponent'; attributes: DesignAttributes }
  | { kind: 'editManualComponent'; componentId: string; attributes: DesignAttributes }
  | { kind: 'archiveComponent'; componentId: string }
  | { kind: 'resolveComponent'; extractedKey: string; componentId?: string };
```

Use the actual existing candidate and purchase types where possible. The above is the operation vocabulary, not a requirement to duplicate existing types.

### 8.1 Agent tools

Register a small set of tools:

| Tool                | Purpose                                                                        |
| ------------------- | ------------------------------------------------------------------------------ |
| `bom_read`          | Read current BOM, groups, unresolved items, and revision.                      |
| `bom_search`        | Search Huaqiu catalogue for a procurement item.                                |
| `bom_apply`         | Apply supported BOM operations, including purchase selection and confirmation. |
| `bom_prepare_order` | Validate and prepare an order snapshot.                                        |
| `bom_submit_order`  | Submit a prepared snapshot through the existing order flow.                    |

Avoid a tool per field or per UI action.

`bom_read` should include enough context for the agent to understand:

- Design attributes and designators.
- Procurement candidates and current selection.
- Procurement status.
- Assembly quantity and required quantity.
- Unresolved component changes.
- Current BOM revision and design extraction timestamp.

### 8.2 Equal BOM capabilities

There are no human-only BOM operations.

Both human and agent can:

- Read and search the BOM.
- Search the catalogue and compare candidate parts.
- Add, edit, and archive components.
- Resolve ambiguous component changes.
- Add, remove, and replace procurement candidates.
- Select or change manufacturer, MPN, Huaqiu PN, and supplier.
- Confirm or clear purchase selections.
- Change procurement status and notes.
- Change assembly quantity and purchasing quantities.
- Prepare order data.

The agent must be able to carry a BOM from an initial design idea through component selection and procurement preparation without requiring a human to repeat routine BOM operations.

Record `updatedBy` and timestamps as lightweight provenance. Provenance is for visibility and debugging, not authorization.

Use the same operation validation for both actors. Do not add role-based restrictions to BOM mutations.

### 8.3 Agent and human conflicts

Use optimistic revision checks.

Example:

1. Agent reads revision 12.
2. Human edits a purchase, producing revision 13.
3. Agent submits an operation based on revision 12.
4. Store rejects it and returns revision 13.
5. Agent rereads and decides whether to reapply.

This is preferable to silently overwriting the human's change. It does not prevent the agent from making the same operation against the latest revision.

### 8.4 The panel follows the document

An open panel must show the document as it is, whoever wrote it last. Two things make that true:

- **One write point, one announcement.** Every mutation — panel or agent tool — commits through `ProjectBomStore.persist()`, which is also where the commit is announced (`subscribeCommits`). The announcement happens after the in-memory copy is authoritative, so a listener that refetches inside its callback reads exactly the revision it was told about.
- **A stream, not a poll.** `GET /api/v1/engineering-workbench/bom/events` streams `event: bom-commit` with `{projectPath, revision}`. The panel opens it while mounted and reads the document when a commit names its project at a revision it does not show; another project's commits, and revisions it already has — including the one its own write adopted from the response — are ignored. The read is quiet: no spinner, no banner, because nothing the user did caused it. `EventSource` reconnects on its own, and one read on `visibilitychange` covers a laptop that slept through a commit.

Without this the panel showed whatever it read at mount: a chat that said "revision 8" sat next to a grid still labelled revision 2 until the user pressed 刷新.

### 8.5 Refusals an agent can act on

A tool error is prompt text, so it has to answer the caller's next question: which operation, which field, what arrived, and what to send instead. The raw schema text does none of that — a live run produced `Invalid discriminator value. Expected 'setAssemblyQty' | …` (the agent had written `type` for `kind`), then `0.purchase.mpn: Invalid input, expected string, received undefined` (every field of its purchase was `null`, and the cleaner had already dropped them).

`parseOperations` therefore translates the first issue into one sentence that names the operation index, quotes the value the caller actually sent, and includes the shape to copy. The rules:

- A batch that spells the discriminator `type` is told the field is `kind`, and gets one literal example.
- A `purchase` with no selectable `mpn` is told that a `null` field means "absent" and that an all-null purchase selects nothing.
- `confirmPurchase` on an item with no purchase says which candidates it could pick instead, or that the item has none and ordering does not need one.
- A missing item or component id says the id may be stale and points at `bom_read` for the current revision.

## 9. Matching behavior

Reuse the current Huaqiu catalogue search and `hq-edge` matching capabilities.

Keep design reconciliation separate from commercial part matching.

The commercial matcher receives neutral procurement attributes:

```ts
export interface MatchRequestLine {
  groupId: string;
  value: string;
  footprint: string;
  description: string;
  mpn?: string;
  manufacturer?: string;
  quantity: number;
  dnp: boolean;
}
```

Do not send component IDs, sheet paths, symbol UUIDs, or adapter metadata to the catalogue matcher.

The existing matching flow should populate candidates on the relevant `ProcurementItem`. The agent or human can then choose a candidate and confirm the purchase selection through the same operation.

A design change should mark the affected purchase as `PendingConfirmation`, not erase the previous selection. Either actor can review the new requirements and confirm an appropriate selection.

## 10. Unified PCBA order preparation

This is a required part of the implementation, not a later cleanup.

Today, the Workbench BOM and the PCBA order path can produce different BOMs. Remove that split.

The Workbench and agent must use the same `prepareOrder()` and `submitOrder()` path.

### 10.1 Prepare order

```ts
export interface PrepareOrderRequest {
  board?: string;
  assemblyQty?: number;
}

export interface OrderSnapshot {
  snapshotId: string;
  projectId: string;
  documentRevision: number;
  designFingerprint?: string;
  boardRevision?: string;
  createdAt: string;

  // Table rows carried by `bomCsv`, header excluded.
  rows: number;
  positions: BoardPosition[];

  // Exact upload payload: the Workbench BOM table, verbatim.
  bomCsv: string;
}
```

`prepareOrder()` must:

1. Read the current persisted BOM.
2. Reconcile against the latest available design extraction.
3. Calculate required quantities from per-assembly quantity and assembly quantity.
4. Exclude DNP components from procurement quantities.
5. Reuse the recorded purchase where there is one, and fall back to the design value where there is not.
6. Obtain board positions from the adapter.
7. Serialize the Workbench BOM table from the persisted purchasing decisions — the same projection the panel renders (`toView`) through the same formatter its export button uses (`bomCsv`), so the uploaded columns are the BOM contract's headers and every row of the table is carried, DNP rows included.
8. Persist or retain the immutable snapshot for submission.

Procurement never blocks preparation. A line with no purchase selection, or one whose selection predates a design change, is still ordered: the vendor portal matches it against its own catalogue or the line is skipped there, and refusing in the Workbench only strands an order the user already decided to place. The only blockers are the ones the vendor cannot work around — a part with no position on the board, or a board with no positions at all — reported by designator.

If the board or positions have changed since the cached position data was produced, refresh them before preparing the order.

### 10.2 Submit order

`submitOrder()` accepts a prepared snapshot, not a fresh BOM export request.

It must:

- Submit the exact BOM bytes contained in the snapshot.
- Avoid re-exporting a new BOM from `kicad-cli`.
- Avoid reshaping the payload into a second, vendor-specific column set: HQPCB now accepts the Workbench BOM table as it is.
- Avoid changing the snapshot after it has been submitted.
- Return the existing order result.

Order submission is a separate external action, not a BOM permission. The agent should be able to prepare and execute the existing order flow when the connected execution context and user authorization permit it. Do not use a human-only BOM confirmation step as a prerequisite for agent procurement work.

If the BOM changes after preparation, require a new snapshot.

The order UI and agent tool must not have separate BOM-building logic.

### 10.3 Existing code integration

Refactor the current `hardware-artifacts` order flow rather than building a second ordering system.

- Keep existing PCB/PCBA packaging and upload logic.
- Replace the independent `exportBom()` call used for PCBA procurement with the prepared Workbench BOM.
- Continue using the existing position-export mechanism where appropriate.
- Upload the Workbench BOM table unchanged. The old 7-column vendor sheet (`序号,型号,规格参数,封装,品牌,位号,单机用量`) is retired: it re-derived its own rows, dropped the manufacturer and every procurement decision, and the vendor no longer wants it.
- Route every PCBA order — the Workbench order UI, the hardware-engineering order panel, and the agent — through the same prepared-snapshot submission.

Do not change the separate KiCad-native quote/order path unless it is actually used by the Workbench PCBA flow being replaced.

**Converged entry points (implemented).** Both plugins are built into this desktop fork and have no other consumers, so a duplicate assembly path is dead weight with a live risk: an order could upload a BOM re-exported from the schematic instead of the parts that were reviewed. There is therefore exactly one PCBA path:

| Layer | The only PCBA entry | Removed |
| --- | --- | --- |
| Route | `POST /api/v1/engineering-workbench/bom` with `prepare-order`, then `submit-order` | `POST /api/v1/hardware/order/smt` |
| Agent tool | `bom_prepare_order`, `bom_submit_order` | `hardware_place_smt_order` |
| UI | The hardware-engineering order tab's PCBA card, which the Workbench's *quote and order* button opens at `destination: order` — the card calls prepare, then submit | the panel's previous direct `placeOrder('smt', …)` |

`service.placeOrder({ kind: 'smt' })` now requires the prepared `assembly` and answers `400 invalid-request` without it, so "export a BOM at upload time" cannot come back through a new caller. Bare PCB ordering (`hardware_place_pcb_order`, `POST /order/pcb`) is unchanged: a bare board has no BOM to reconcile. `hardware_fabricate` and `POST /fabrication` still export a BOM, because that is a download preview and never an upload.

## 11. UI changes

Keep the existing BOM grid and dialogs. Make only the changes needed to expose the new behavior.

Required:

- Display current BOM data from `BomStore`.
- Show when the BOM was last reconciled with the design.
- Show a concise indicator when the design changed after a purchase was matched or confirmed.
- Show the design-reconciliation timestamp, and keep unattributable changes out of the user's way (they are kept as new parts).
- Allow both agent and human to resolve an ambiguous component.
- Show whether a procurement item is confirmed and ready for ordering.
- Reflect agent changes in the same grid without reopening the panel.
- Keep manual components editable.
- Show order-preparation validation errors against the affected designators (board positions only; procurement never blocks).
- `Quote and order ↗` carries the BOM's assembly quantity (`assemblyQty`) in the navigation params, so the Order page opens at the Workbench's 生产套数 rather than its own default — PCBA placement must not rewrite the BOM's quantity to a different batch. The Order page's select still lets the user change it.
- While a price query runs, name the BOM row being matched and count it (`3/12`), and mark that one row `Matching` — the queue behind it is unsearched, not `NoMatch`.

Do not introduce a separate agent activity center, elaborate approval workflow, or new BOM screen.

## 12. Implementation phases

Implement in this order. Each phase should leave the application usable.

### Phase 1 — Canonical BOM and adapter

- Add the neutral component and document types.
- Implement `KicadAdapter`.
- Add fixture adapter and basic tests.
- Replace direct BOM extraction dependencies with the adapter boundary.

**Exit:** Workbench can load a neutral component list from the current KiCad project.

### Phase 2 — Persistence and reconciliation

- Implement `BomStore`.
- Add persistent component IDs.
- Implement the simple reconciliation rules.
- Add procurement grouping and decision preservation.
- Migrate the legacy BOM document.

**Exit:** Reopening a project or refreshing the design preserves valid procurement decisions and surfaces ambiguous changes.

### Phase 3 — Shared human and agent editing

- Route existing UI mutations through `BomStore`.
- Add `bom_read`, `bom_search`, and `bom_apply`.
- Add revision checks and actor provenance.
- Remove agent-side independent BOM state.
- Expose all BOM operations to the agent, including purchase selection and confirmation.

**Exit:** A human and agent can perform the same BOM operations on the same persisted document and see each other's changes.

### Phase 4 — Unified order flow

- Implement `prepareOrder()` and `submitOrder()`.
- Use the canonical BOM for PCBA order CSV generation.
- Route the Workbench and agent order tools through the same service.
- Remove the independent PCBA BOM export path.

**Exit:** The BOM reviewed and prepared in the Workbench is the BOM used for the PCBA order, whether the work was performed by a human, an agent, or both.

## 13. Acceptance tests

Prioritize real hardware-engineering behavior over framework-level tests.

### Project and persistence

- Open a project and load its BOM.
- Close and reopen the Workbench; procurement selections remain.
- Switch projects; each project retains its own BOM.
- Open a project with no existing BOM; initialize it from the design.
- Open the BOM without an available EDA adapter; existing data remains readable and editable.

### Design reconciliation

- Add a component; it appears in the BOM.
- Delete a component; it is archived and its procurement history remains.
- Rename a designator; preserve the component ID when the match is clear.
- Change a value or footprint; preserve component identity and require purchase confirmation when appropriate.
- Change several components at once; unaffected procurement decisions remain.
- Introduce ambiguous duplicate components; show a review item instead of guessing.
- Change the adapter metadata while keeping semantic data unchanged; procurement decisions remain usable.
- Remove adapter metadata; the BOM remains readable and orderable.

### Grouping and procurement

- Equivalent components share a procurement item.
- A group split does not duplicate a confirmed purchase across both resulting groups.
- A group merge with conflicting purchases requires confirmation.
- DNP components contribute zero procurement quantity.
- Manual components survive design refresh.
- Candidate search and selection work through the shared procurement item.
- Agent can select, replace, confirm, and clear a purchase selection.
- Agent can update procurement status and quantities.
- Agent can resolve a component reconciliation item.

### Human–agent co-editing

- Agent reads the same data shown in the Workbench.
- Agent edits a note or selects a candidate; the open panel shows the new revision without being refreshed by hand.
- Human changes a purchase; a stale agent write is rejected.
- Agent rereads and can apply its intended change against the latest revision.
- A refused batch names the operation, the field, the value that arrived, and the shape to send instead.
- Neither actor has a BOM-operation permission advantage over the other.

### Ordering

- Workbench order preparation uses the persisted BOM.
- Agent order preparation uses the same service.
- Required quantities reflect assembly quantity.
- DNP parts are excluded.
- Unconfirmed or missing purchases do **not** block order preparation; they are visible in the grid and left to the vendor portal to match or skip.
- The agent can resolve the missing purchase decisions and prepare again.
- A placed component with no position on the board is reported by designator and blocks preparation.
- The generated order BOM is the Workbench table itself: the BOM contract's columns, every row of the table (DNP rows marked `Unquoted` with a not-assembled note), and the selected Huaqiu purchase in `PurchasePN`/`Manufacturer`/`HQPN`.
- Changing the BOM after preparation requires a new snapshot.
- Submission sends the exact prepared snapshot and does not export another BOM.

## 14. Explicit non-goals

Do not implement these as part of this task:

- A generic multi-EDA plugin marketplace or adapter discovery framework.
- A new collaboration server or real-time CRDT system.
- Automatic conflict merging between concurrent writers.
- Numerical identity confidence scores and configurable thresholds.
- A general-purpose identity lineage graph.
- An elaborate event-sourcing or audit platform.
- A new catalogue or commercial matching engine.
- A new PCBA order submission backend.
- A neutral schematic/PCB viewer.
- A requirement to access the EDA application for normal BOM editing and procurement.

**Final implementation criterion:** a hardware engineer and an agent can take a project from initial design through component selection, BOM reconciliation, procurement preparation, and board ordering using one shared Workbench state. The agent is a capable engineering participant, not a read-only assistant or a tool that must hand every BOM decision back to a human.

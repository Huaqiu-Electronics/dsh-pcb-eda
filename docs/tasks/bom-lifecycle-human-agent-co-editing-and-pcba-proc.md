# Research Task: BOM Lifecycle, Human-Agent Co-Editing, and Unified PCBA Procurement

## 1. Objective

Conduct a comprehensive, code-first architectural investigation of the existing BOM implementation in `dsh-pcb-eda` and the existing BOM matching workflow in `hq-edge`.

The goal is to produce an implementation-oriented technical research report for introducing a persistent, human-agent co-editable BOM within `dsh-engineering-workbench`.

The research must establish how the BOM should be initialized, maintained, synchronized with the underlying KiCad schematic, matched against procurement catalogs, persisted across application sessions, and consumed by both human-operated and agent-operated PCBA ordering workflows.

This task is **research and specification only**. Do not implement the proposed architecture or modify existing application behavior.

## 2. Repositories and Investigation Scope

### Primary repository

`/Users/admin/code/dsh-pcb-eda`

Investigate:

- Existing BOM POC implementation.
- `dsh-engineering-workbench` architecture and lifecycle.
- Active project discovery and project switching.
- KiCad project and schematic integration.
- BOM initialization and data extraction.
- BOM UI, editing, and state management.
- Existing agent tools and agent-visible BOM operations.
- PCBA ordering workflow.
- Project persistence and restoration mechanisms.
- Existing plugin/backend communication and IPC boundaries.

### Reference repository

`/Users/admin/code/hq-edge`

Investigate the existing BOM matching implementation, particularly:

- `hq.fab.v1.EdaBom`
- `hq.fab.v1.EdaBomRow`
- `hq.fab.v1.MatchedBom`
- `hq.fab.v1.MatchedBomRow`
- `hq.fab.v1.PartMatch`
- `hq.fab.v1.MatchError`
- `hq.fab.v1.MatchStatus`
- `hq.fab.v1.BomMatchService`
- `MatchBomRequest`
- `MatchBomResponse`

Trace the actual request/response implementation, service registration, data transformation, and integration with the existing Huaqiu procurement services.

Do not assume that the protobuf definitions represent the complete current business workflow. Inspect their actual consumers and implementations.

## 3. Research Questions

### 3.1 Existing BOM lifecycle in dsh-pcb-eda

Reconstruct the complete BOM lifecycle from the moment a user opens or switches to a KiCad project.

Answer the following:

1. How is the active KiCad project identified?
2. At what point is the BOM initialized?
3. Is BOM extraction performed through `kicad-cli`, direct schematic parsing, an existing plugin API, or another mechanism?
4. Which schematic files contribute to BOM generation?
5. How are references, values, footprints, manufacturer properties, MPNs, and other component attributes extracted?
6. How are grouped components represented?
7. What is the current grouping key?
8. How are excluded components, DNP components, and multi-unit symbols handled?
9. Is the BOM regenerated when the project changes?
10. How are manual edits currently represented and persisted?
11. Does the current implementation distinguish design data from procurement data?
12. What happens when switching projects, reopening a project, or closing the application?

Produce an actual lifecycle diagram based on the implementation.

Identify the precise source files, classes, functions, hooks, services, stores, and IPC/API interfaces involved.

### 3.2 BOM data model and canonical representation

Evaluate the current BOM POC against the following canonical CSV headers:

| Field | Identifier |
|---|---|
| Reference designator | `Ref` |
| Design part number | `PN` |
| Footprint | `Footprint` |
| Manufacturer part number | `MPN` |
| Quantity per assembly | `QtyPerAssembly` |
| Assembly quantity | `AssemblyQty` |
| Required quantity | `RequiredQty` |
| Procurement status | `ProcurementStatus` |
| Purchase part number | `PurchasePN` |
| Manufacturer | `Manufacturer` |
| Huaqiu part number | `HQPN` |
| Supplier | `Supplier` |
| Supplier part number | `SupplierPN` |
| Available stock | `StockQty` |
| Minimum order quantity | `MOQ` |
| Unit price | `UnitPriceCNY` |
| Consolidated purchase quantity | `ConsolidatedQty` |
| Consolidated purchase amount | `ConsolidatedAmountCNY` |
| Candidate part number | `CandidatePN` |
| Quote timestamp | `QuoteTimestamp` |
| Search notes | `SearchNotes` |
| Required description | `RequiredDescription` |
| Matched description | `MatchedDescription` |

Evaluate the proposed `ProcurementStatus` enumeration:

- `Unquoted`
- `Matched`
- `PendingConfirmation`
- `Quoted`
- `Purchased`
- `OutOfStock`
- `NoMatch`

Determine:

1. Which fields are design-derived and should be synchronized with KiCad?
2. Which fields are procurement-derived?
3. Which fields are user-editable?
4. Which fields are agent-editable?
5. Which fields are calculated and should never be independently edited?
6. Which fields need provenance and modification timestamps?
7. Which fields need to survive schematic regeneration?
8. How should component grouping and row identity work when references change?

Do not blindly adopt the CSV schema as the internal data model. Propose a canonical typed domain model that can support UI rendering, agent operations, persistence, synchronization, matching, and export.

The canonical model must avoid maintaining separate, independently mutable BOM representations for the UI and the agent.

### 3.3 Synchronization with KiCad schematic

This is a critical investigation.

Establish the correct relationship between the Workbench BOM and the underlying `kicad_sch`.

KiCad should remain authoritative for schematic design properties, while the Workbench should own the procurement-enriched BOM.

Investigate the following scenarios:

1. Initial BOM generation from the active schematic.
2. Adding a component in the schematic.
3. Removing a component.
4. Changing a component value.
5. Changing its footprint.
6. Changing its manufacturer or MPN properties.
7. Moving references between grouped BOM rows.
8. Changing the assembly quantity.
9. Manually changing procurement information in the Workbench.
10. An agent modifying BOM matching results.
11. A schematic modification while procurement matching is in progress.
12. Reopening the project after manual BOM edits.
13. External modification of `kicad_sch` while the Workbench remains open.

Determine:

- Whether synchronization should be full regeneration, incremental reconciliation, or a hybrid.
- How to identify components reliably across schematic revisions.
- How to detect design-field changes versus procurement-field changes.
- How to preserve manual and agent-generated procurement decisions.
- How to handle deleted or newly introduced components.
- How to handle conflicts between user edits, agent edits, and schematic updates.
- Whether the Workbench should support explicit refresh/reconcile operations.
- How unsaved schematic modifications should be handled.

Do not assume that reference designators or `(value, footprint)` are sufficient persistent identities.

Propose a reconciliation strategy with explicit conflict policies.

The research must distinguish:
- KiCad design state.
- Workbench BOM state.
- Procurement matching state.
- User/agent modifications.

### 3.4 Human-agent co-editing

Investigate the current BOM UI and agent integration.

The target experience is that humans and agents collaborate on the same BOM, rather than maintaining separate agent-generated and user-maintained results.

Research the following capabilities:

**Human operations**

- Edit procurement-related fields.
- Select or replace candidate parts.
- Confirm or reject matching results.
- Change purchase quantities.
- Override manufacturer or supplier selections.
- Accept or reject agent proposals.
- Review changes and their provenance.

**Agent operations**

- Read the current BOM.
- Search for matching components.
- Propose candidate MPNs and purchase parts.
- Update procurement matching results.
- Explain ambiguous matches.
- Request human confirmation when necessary.
- Recalculate quantities and consolidated purchasing information.
- Prepare PCBA procurement orders.

Determine how the agent can observe changes made by humans and how humans can observe changes made by the agent.

Investigate:

- Shared state ownership.
- Mutation APIs.
- Optimistic concurrency control.
- Revision/version handling.
- Change notifications.
- Operation-level provenance.
- Conflict detection and resolution.
- Approval requirements for consequential operations.

The agent must always operate on the current persisted project BOM, not on a stale BOM snapshot extracted independently from KiCad.

Propose the minimum viable co-editing architecture without introducing unnecessary distributed collaboration infrastructure.

### 3.5 BOM persistence and restoration

The Workbench BOM must survive application restarts and project reopening.

Research existing project storage conventions and determine the most appropriate persistence location.

Compare:

- Project-local BOM metadata.
- A dedicated project BOM file.
- Application-level databases keyed by project identity.
- Existing DSH project/workspace storage mechanisms.

The recommended design must address:

1. Stable project identification.
2. Initial BOM creation.
3. BOM persistence after every successful mutation.
4. Restoration when reopening a project.
5. Restoration when switching between projects.
6. Recovery from interrupted writes.
7. Schema migration.
8. BOM versioning.
9. Schematic revision tracking.
10. Concurrent UI and agent operations.
11. Recovery from externally modified schematic files.
12. Backup and corruption handling.

Evaluate atomic persistence and transactional updates.

The BOM shown in the UI and the BOM read or modified by the agent must always resolve to the same persisted project state.

Clarify whether the persisted BOM is a snapshot, an event-sourced model, or a hybrid. Justify the choice based on the actual DSH architecture and expected project scale.

### 3.6 Fix the PCBA ordering BOM inconsistency

This is a mandatory investigation and architectural requirement.

There is currently a critical integration gap:

- The Workbench has its own BOM and BOM matching results.
- The existing PCBA ordering flow in `dsh-pcb-eda` still obtains its BOM from `kicad-cli`.

This means procurement decisions and manual edits made in the Workbench may not be reflected in the actual PCBA order.

Investigate the entire existing ordering path.

Identify:

1. The UI entrypoint for PCBA ordering.
2. The functions that generate or retrieve the BOM.
3. The `kicad-cli` invocation and its purpose.
4. The BOM transformation and validation steps.
5. The order creation API.
6. Any intermediate BOM export or upload.
7. Any agent-accessible order placement tools.
8. Any differences between human-operated and agent-operated order creation.

Propose a unified ordering architecture with the following invariant:

**The persisted Workbench BOM is the sole source of truth for PCBA procurement, regardless of whether an order is initiated by a human through the UI or by an agent.**

The expected flow should be conceptually equivalent to:

Human UI ─────────┐
                  ├──> Workbench BOM Service ──> Validation ──> Procurement Adapter ──> PCBA Order
Agent Tool ───────┘

Both entrypoints must:

- Resolve the same active project.
- Read the same canonical persisted BOM.
- Use the same procurement matching results.
- Apply the same quantity calculations.
- Apply the same confirmation and validation rules.
- Use the same order preparation and submission logic.
- Record the resulting order operation against the project BOM.

Investigate whether `kicad-cli` still has a legitimate role in the ordering workflow.

It may remain useful for design extraction, but it must not independently regenerate or override the procurement BOM during order preparation.

Define how to handle:
- Unmatched components.
- Ambiguous matches.
- Pending human confirmations.
- Out-of-stock components.
- Unquoted components.
- Invalid purchase quantities.
- MOQ constraints.
- Consolidated purchasing.
- BOM modifications after order preparation.
- Duplicate order submissions.
- Agent requests for order placement without sufficient user authorization.

Clearly distinguish preparing an order from submitting an order.

The final design must eliminate the possibility that the human and agent order entrypoints submit different BOM contents for the same project revision.

### 3.7 Integration with existing hq-edge BOM matching

Review the existing protobuf and service implementation.

Evaluate how the existing matching workflow should integrate with the new Workbench BOM domain model.

Pay particular attention to the differences between:

Existing matching model:
- `EdaBom`
- `EdaBomRow`
- `MatchedBom`
- `MatchedBomRow`
- `PartMatch`
- `MatchError`
- `MatchStatus`

Workbench procurement model:
- `PN`
- `MPN`
- `PurchasePN`
- `HQPN`
- `SupplierPN`
- `CandidatePN`
- `ProcurementStatus`
- `StockQty`
- `MOQ`
- `UnitPriceCNY`
- `ConsolidatedQty`
- `ConsolidatedAmountCNY`

Determine:

1. Whether the existing protobuf contracts can be reused.
2. Which fields are missing for the procurement workflow.
3. Whether matching should be synchronous or asynchronous.
4. Whether partial matching results should be persisted incrementally.
5. How to correlate matching results with persistent Workbench BOM rows.
6. How to preserve manual overrides when matching is repeated.
7. How to represent multiple candidates and human confirmation.
8. How to handle retries and stale matching results.
9. How the matching service should interact with the canonical BOM persistence layer.

Avoid introducing duplicate domain models or unnecessary protocol layers.

Respect the existing `hq-edge` architecture and its established protocol boundaries. If changes to protobuf contracts are necessary, explain their compatibility and migration implications.

## 4. Target Architecture

Based on the findings, propose a coherent target architecture with clearly defined responsibilities.

At minimum, evaluate these logical components:

1. **BOM Initializer**
   - Extracts the initial design BOM from the active KiCad project.

2. **BOM Domain / Store**
   - Owns the canonical project BOM.
   - Provides typed read and mutation operations.
   - Maintains revisions and provenance.

3. **Schematic Reconciler**
   - Detects schematic changes.
   - Reconciles design-derived fields without destroying procurement decisions.

4. **Procurement Matcher**
   - Integrates with existing hq-edge BOM matching services.
   - Updates matching information through the canonical BOM interface.

5. **BOM Collaboration Interface**
   - Exposes consistent operations to the human UI and AI agent.

6. **BOM Persistence**
   - Restores and persists project-specific BOM state.

7. **PCBA Order Adapter**
   - Converts a validated Workbench BOM snapshot into the existing procurement/order API format.

These are logical responsibilities, not mandatory new packages or services. Prefer reusing existing modules and established architecture over introducing unnecessary abstractions.

Include a component diagram and sequence diagrams for the important workflows.

## 5. Required Workflow Specifications

Provide detailed workflows for:

### Workflow A: First project opening

- Resolve the active project.
- Load existing persisted BOM if present.
- Otherwise extract the initial BOM from KiCad.
- Initialize procurement fields.
- Persist the initial BOM.
- Expose the same BOM to the UI and agent.

### Workflow B: Project reopening

- Resolve project identity.
- Restore persisted BOM.
- Check schematic revision/fingerprint.
- Reconcile changes if necessary.
- Restore procurement decisions and manual overrides.
- Publish the resulting BOM to the UI and agent.

### Workflow C: Human-agent BOM matching

- Agent reads the current BOM.
- Agent identifies unmatched components.
- Agent proposes matching candidates.
- Matching results are persisted.
- Human reviews ambiguous results.
- Human confirms or rejects candidates.
- Agent observes the updated BOM.
- The BOM revision advances consistently.

### Workflow D: Schematic changes

- Detect changed schematic.
- Extract updated design information.
- Compare with the existing BOM.
- Reconcile additions, deletions, and modifications.
- Preserve compatible procurement information.
- Flag conflicts requiring human attention.
- Persist and notify both UI and agent.

### Workflow E: Human PCBA order placement

- Human initiates ordering.
- Resolve the active project's canonical BOM.
- Validate procurement completeness.
- Prepare an immutable order snapshot.
- Show a review/confirmation UI.
- Submit through the shared procurement adapter.
- Record the result.

### Workflow F: Agent PCBA order placement

- Agent reads the same canonical BOM.
- Agent checks procurement readiness.
- Agent prepares the order using the shared ordering path.
- Agent requests human confirmation when required.
- Submit using the same procurement adapter.
- Record the order result.

## 6. Technical Decisions to Make

The report must explicitly recommend solutions for:

| Concern | Required decision |
|---|---|
| Project identity | Stable project key |
| BOM identity | Stable row/component identity |
| Initialization | Initial extraction mechanism |
| Canonical state | Single shared BOM representation |
| Persistence | Project-scoped storage |
| Versioning | BOM revision strategy |
| Synchronization | KiCad-to-Workbench reconciliation |
| Co-editing | Shared mutation interface |
| Concurrency | Conflict detection and resolution |
| Provenance | Human/agent/system attribution |
| Matching | Existing hq-edge integration |
| Candidate selection | Human confirmation policy |
| Quantity calculation | Canonical calculation rules |
| Ordering | Shared order preparation and submission |
| Recovery | Restore and interrupted-write handling |
| Migration | Compatibility with existing POC data |

For each decision, document:
- Current implementation.
- Identified problem.
- Proposed solution.
- Alternatives considered.
- Trade-offs.
- Relevant source locations.

## 7. Implementation Roadmap

Conclude with a practical phased implementation plan.

Prioritize:

**Phase 1 — Canonical BOM and Persistence**
- Establish the canonical domain model.
- Introduce project-scoped persistence.
- Restore BOM state on project reopening.
- Ensure UI and agent share the same BOM state.

**Phase 2 — Schematic Reconciliation**
- Introduce schematic change detection.
- Reconcile design-derived fields.
- Preserve procurement metadata and manual decisions.
- Implement conflict handling.

**Phase 3 — Human-Agent Co-Editing**
- Expose consistent read/mutation APIs.
- Integrate the existing matching workflow.
- Add candidate selection and human confirmation.
- Implement provenance and revision handling.

**Phase 4 — Unified PCBA Ordering**
- Replace the independent `kicad-cli` procurement BOM generation path.
- Route UI and agent ordering through the same canonical BOM.
- Share validation, snapshot generation, and procurement submission.
- Add end-to-end regression tests.

Adjust these phases based on actual repository dependencies and implementation complexity.

For each phase, specify:
- Modules and files affected.
- New or modified interfaces.
- Dependencies.
- Test requirements.
- Acceptance criteria.
- Risks and migration considerations.

## 8. Testing and Acceptance Criteria

The report must define concrete tests covering:

- New project initialization.
- Existing project restoration.
- Project switching.
- Schematic additions and deletions.
- Value and footprint changes.
- Reference changes.
- Procurement metadata preservation.
- Concurrent human and agent edits.
- Repeated matching requests.
- Stale matching responses.
- Manual candidate confirmation.
- BOM persistence after restart.
- Recovery from interrupted persistence.
- UI versus agent BOM consistency.
- UI versus agent PCBA order payload equivalence.
- Schematic changes after order preparation.
- Duplicate submission prevention.

A particularly important invariant must be tested:

For the same project and BOM revision, human UI ordering and agent ordering must produce equivalent procurement input after applying the same validation and order-preparation rules.

The actual order submission must use an immutable, validated snapshot of the canonical BOM.

## 9. Research Methodology and Evidence Requirements

This is a codebase investigation, not a conceptual architecture exercise.

Requirements:

1. Read the relevant implementation before proposing changes.
2. Trace actual runtime call chains rather than relying on filenames.
3. Identify the source of truth for every important piece of state.
4. Follow both human UI and agent tool execution paths.
5. Inspect existing persistence and project lifecycle mechanisms.
6. Inspect existing tests and identify missing coverage.
7. Reuse existing architectural patterns where appropriate.
8. Distinguish verified implementation facts from assumptions and recommendations.
9. Do not invent APIs, modules, or capabilities.
10. Record exact source file paths and relevant symbol names for every major finding.

When documenting existing behavior, provide source references in the form:

`path/to/file.ts` — `ClassName.functionName()`

Include line numbers where practical.

When a behavior cannot be verified from the code, explicitly mark it as an open question.

Do not implement speculative abstractions simply because they appear architecturally attractive.

## 10. Deliverable

Create the following research report:

`/Users/admin/code/dsh-pcb-eda/docs/research/workbench-bom-lifecycle-and-human-agent-co-editing.md`

The document must be written in English.

Recommended structure:

1. Executive Summary
2. Existing Architecture and Implementation Inventory
3. Current BOM Lifecycle
4. Current BOM Data Model Assessment
5. KiCad Schematic Synchronization Analysis
6. Human-Agent Co-Editing Requirements
7. Persistence and Restoration Design
8. Existing hq-edge BOM Matching Integration
9. Current PCBA Ordering Workflow and Identified Gap
10. Proposed Canonical BOM Architecture
11. Detailed Workflow and Sequence Diagrams
12. Data Model and API Recommendations
13. Concurrency, Provenance, and Conflict Resolution
14. PCBA Order Preparation and Submission
15. Testing Strategy and Acceptance Criteria
16. Migration and Implementation Roadmap
17. Risks, Open Questions, and Unverified Assumptions
18. Final Architectural Recommendations

Use Mermaid diagrams where appropriate.

The report must be detailed enough that another coding LLM or an engineer can implement the architecture without repeating the entire investigation.

## 11. Non-Goals and Constraints

- Do not implement the architecture.
- Do not rewrite the existing BOM POC.
- Do not replace the existing hq-edge matching service without demonstrating why it cannot be reused.
- Do not introduce a second independent BOM store for the agent.
- Do not let the agent maintain an isolated BOM snapshot as its working state.
- Do not let PCBA ordering independently regenerate its procurement BOM from `kicad-cli`.
- Do not introduce an event-sourcing or distributed collaboration framework without a demonstrated requirement.
- Do not break existing KiCad project workflows.
- Do not change unrelated DSH architecture or plugin boundaries.

## 12. Final Architectural Invariant

The research must validate and formalize the following target:

**One active project → One canonical persisted Workbench BOM → One shared human-agent editing interface → One procurement validation and order-preparation pipeline → One PCBA ordering source of truth.**

KiCad owns the original schematic design data.

The Workbench owns the enriched, persistent procurement BOM derived from that design.

The agent and human UI are two interfaces to the same BOM domain, not two separate BOM implementations.

Every PCBA order, regardless of its entrypoint, must be prepared from the same validated Workbench BOM snapshot.

The report should conclude with a clear recommended architecture, explicit implementation boundaries, and a prioritized plan for closing the current gaps.
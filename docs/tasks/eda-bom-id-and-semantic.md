## EDA-Agnostic BOM Identity and Semantic Reconciliation

### Architectural Principle

The Workbench BOM domain model MUST be independent of any particular PCB EDA's internal file format or component identification mechanism.

The architecture should target general PCB EDA interoperability rather than treating KiCad as the canonical data model.

KiCad is one supported EDA integration, not the owner of the Workbench BOM identity system.

The following must NOT be mandatory inputs to BOM identity, matching, persistence, or procurement:

- KiCad symbol UUID.
- KiCad sheet UUID or hierarchical sheet path.
- KiCad-specific internal component identifiers.
- KiCad-specific library identifiers.
- Any other EDA-vendor-specific identity mechanism.

EDA-specific identifiers may be retained as optional adapter metadata for diagnostics or integration purposes, but the canonical BOM must remain fully functional without them.

### 1. Semantic Component Attributes

Use generally available PCB EDA component attributes:

- Designator / Reference.
- Value.
- Footprint / Package.
- Description.

Optional attributes include:

- Manufacturer.
- MPN.
- Datasheet.
- Other manufacturer or procurement properties.

Normalize these attributes into an EDA-neutral component representation.

Different EDA adapters should produce equivalent canonical representations for equivalent design data.

### 2. Workbench-Owned Identity

Introduce persistent Workbench-owned identities for individual BOM components and procurement items.

The persistent identity must survive:

- Application restart.
- Project reopening.
- BOM regeneration.
- Schematic changes.
- Designator changes.
- Footprint and value modifications.
- BOM grouping and ungrouping.

Do not derive persistent IDs directly from mutable component attributes.

### 3. Semantic Fingerprint

Define a semantic fingerprint using:

- Normalized designator set.
- Value.
- Footprint.
- Description.

The fingerprint is a reconciliation aid, not an immutable identity.

Investigate normalization rules, including:

- Case normalization.
- Whitespace normalization.
- Designator ordering.
- Duplicate references.
- Empty or missing descriptions.
- Equivalent footprint naming conventions.
- EDA-specific attribute mapping.

Avoid aggressive normalization that could merge electrically or commercially different components.

### 4. Duck-Typed Reconciliation

When a new BOM is extracted, reconcile it against the existing persisted BOM using semantic attribute comparison.

Investigate a confidence-based matching strategy:

1. Exact designator set, value, footprint, and description.
2. Exact designator set, value, and footprint.
3. Designator overlap, value, and footprint.
4. Designator overlap and value.
5. Value, footprint, and description.
6. Value and footprint.

These comparisons should generate candidate identity associations with confidence and explanatory evidence.

They must not automatically establish identity when multiple plausible candidates exist.

Handle:

- One-to-one matches.
- One-to-many splits.
- Many-to-one merges.
- Deleted components.
- Newly added components.
- Changed designators.
- Changed component attributes.
- Identical components with indistinguishable semantic attributes.

Where continuity cannot be established reliably, retain the existing records and require reconciliation or human review rather than silently transferring procurement data.

### 5. Individual Component Identity vs. Procurement Group Identity

Investigate a two-level domain model:

**Component identity**

Represents one individual design component, with a persistent Workbench-owned ID.

**Procurement grouping**

Represents one or more components grouped for procurement purposes.

Grouping may use compatible attributes such as:

- Value.
- Footprint.
- Manufacturer/MPN requirements.
- Procurement equivalence.

A grouping is not the identity of its member components.

Reconstruct procurement groups after individual component reconciliation.

This must support group splitting and merging without losing procurement history or manual matching decisions.

### 6. EDA Adapter Boundary

Define an EDA-neutral extraction interface.

Conceptually:

- KiCad adapter: extracts from `kicad_sch`.
- Other EDA adapters: map their respective design representations into the same canonical component model.

The BOM domain, persistence, procurement matching, human-agent co-editing, and PCBA ordering layers must not depend on KiCad-specific types or identifiers.

Investigate whether the current architecture already has suitable EDA adapter boundaries and reuse them.

### 7. Procurement Matching Independence

Distinguish two separate matching problems:

**Design identity reconciliation**

Determines whether an extracted component corresponds to an existing Workbench component.

**Procurement part matching**

Determines which commercially available manufacturer or supplier part satisfies the design requirement.

The existing `hq-edge` BOM matching workflow belongs to the second problem.

It must operate on the canonical EDA-neutral BOM and must not use KiCad-specific identity information as a prerequisite.

### 8. Required Acceptance Tests

Test the same BOM lifecycle using different EDA extraction representations.

At minimum:

- Equivalent BOMs from different EDA adapters produce equivalent canonical representations.
- Different native UUIDs do not affect identity reconciliation.
- Different sheet paths do not affect identity reconciliation.
- Description changes preserve established identity where possible.
- Designator changes do not automatically destroy established identity.
- Identical components do not cause ambiguous procurement decisions to be silently merged.
- Group splitting and merging preserve component identity.
- Procurement decisions survive schematic regeneration.
- The Workbench BOM can be restored and operated without access to the original EDA-specific identifiers.

The final architecture must demonstrate that KiCad is an adapter implementation rather than a foundational dependency of the BOM domain.
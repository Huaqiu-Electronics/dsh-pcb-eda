# EDA-Agnostic BOM Identity and Semantic Reconciliation

**Status:** research and specification only. Nothing here is implemented.
**Supersedes:** the component-identity decision in `docs/research/workbench-bom-lifecycle-and-human-agent-co-editing.md` §5.3 (see §2 for the exact delta).
**Repositories:** `/Users/admin/code/dsh-pcb-eda` (primary), `/Users/admin/code/hq-edge` (contract precedent).
**Audience:** an implementer who must make the Workbench BOM domain independent of KiCad without losing a single procurement decision.

---

## Evidence conventions

| Marker | Meaning |
|---|---|
| **[V]** | Verified in source; the cited symbol was read. |
| **[I]** | Inference from verified code plus a documented platform behaviour. |
| **[?]** | Open question, collected in §15. |

Paths are relative to `/Users/admin/code/dsh-pcb-eda` unless prefixed `hq-edge/`. Citations are `path:line` — `symbol()`.

---

## 1. Executive Summary

**The principle is not only achievable — most of it already exists in the product, just not where the BOM is.**

Three verified facts decide the whole design:

1. **An EDA-neutral component contract already ships.** `packages/dsh-eda-host/src/types.ts:32-39` defines `SchematicComponent { referenceDesignators[], value, manufacturerPartNumber, footprint, description, pins[] }`, described in its own header as a "self-contained structural mirror of `hq.ir.schematic.v1` (the hq-edge-owned semantic protobuf contract)" (`:5-7`). The host-type enum is explicitly extensible — `EdaHostType` carries `EDA_HOST_TYPE_KICAD` **and** `EDA_HOST_TYPE_HQ_EDA`, with the comment "a new host adds a value here rather than introducing host-specific messages or tools" (`:241-244`). The product already treats KiCad as one host behind a semantic boundary.
2. **The BOM *screen* is already neutral; only extraction is KiCad-bound.** `Manufacture.tsx`, `BomGrid.tsx`, `BomDialogs.tsx`, `bom-rows.ts`, `bom-contract.ts` import no KiCad type at all; the KiCad protos appear in exactly six files and four of them are the schematic/PCB viewer (`EcadWorkspace.tsx`, `KicadCanvas.tsx`, `PcbLeftPanel.tsx`, `hierarchy.ts`). **[V]** The domain model does not need a rewrite; it needs an identity model and one boundary change.
3. **The leak is one file wide.** `ecad/adapters/project-model.ts:37-38` exposes `schematics: Map<string, schematicProto.I_KicadSch>` and `pcbs: Map<string, boardProto.I_KicadPCB>` — any BOM extraction written today must import KiCad types to read them. The directory is even called `adapters/`, but contains a KiCad-only model (`:1-17` describes it as "一个 KiCad 工程的完整模型"). **[V]**

The architecture proposed here:

> **`BomComponent` (one per designator) with a Workbench-minted `componentId` → semantic fingerprint used only for reconciliation → confidence-tiered binding with evidence and an explicit no-auto-bind rule → `ProcurementItem` that owns candidates, purchase and history → grouping as a *derived* view bound to procurement items. EDA identifiers may ride along as optional `adapterMetadata` and may act as an accelerator, never as a requirement, never as authority.**

The single most consequential rule, and the one that keeps this honest:

> **A native identifier may *propose* a binding; only semantic attributes may *establish* one.** If a native id claims continuity but the semantic attributes contradict it, the semantic evidence wins and the conflict is recorded.

That inverts the previous report's decision (which made `symbolUuid` the identity) without losing its benefit: where a native id exists it still gives a fast, cheap path — it just cannot be the thing procurement history hangs on, because then the BOM would be un-restorable without that EDA, which §8 of the task forbids.

The recommended shape of the work is four moves, in this order: (a) neutralise `ProjectModel` behind an `EdaAdapter` interface that yields `ExtractedComponent[]`; (b) add `componentId`/`procurementItemId` and the fingerprint; (c) implement the tiered reconciler with a review queue; (d) rebuild groups from components and rebind procurement items with inheritance. Ordering, persistence, concurrency and human–agent co-editing from the previous report survive unchanged apart from the identity type.

---

## 2. Relationship to the Previous Report

The earlier report (`workbench-bom-lifecycle-and-human-agent-co-editing.md`) remains valid for lifecycle, persistence, concurrency, co-editing and ordering. Exactly one of its decisions is now wrong, and one acceptance test changes meaning.

| Earlier § | Decision there | Status now | Replacement here |
|---|---|---|---|
| §4.4 | `ComponentRef { symbolUuid, sheetPath, reference, unit }` | **superseded** | `BomComponent { componentId, designator, attributes, adapterMetadata? }` (§4) |
| §5.3 | "Component identity = `symbolUuid` (+ `sheetPath`)" | **superseded** | identity is Workbench-minted; semantics reconcile (§6) |
| §5.3 | "Multi-unit: quantity = distinct references" | survives, restated neutrally | quantity is per-component after extraction; the adapter collapses units (§8.3) |
| §5.3.1 | "`(sheetPath, symbolUuid)` is the component key for a reused subsheet" | **superseded** | a reused subsheet is a *duplicate-designator* problem, handled by the ambiguity rule (§6.6) |
| §5.4 | reconcile by uuid set difference | survives in shape | reconcile by binding table (§6.4) |
| §7 | `projectKey = sha256(canonical .kicad_pro)` | survives | keep, but see §10.2 (a neutral project key is needed for a second EDA) |
| §12.3 | `assemblyBom` injection into `hardware-artifacts` | survives unchanged | — |
| §15 T-2 | "reference rename preserves purchase" | weakens | no longer guaranteed automatically; it becomes a *scored* outcome with a review path when ambiguous (§6.5) |
| §15 T-5 | multi-unit `qtyPerAssembly = 1` | survives | moves into the adapter contract (§8.3) |

Anyone implementing from the earlier document should read §4-§8 here first. The earlier §5.3 must be treated as withdrawn.

---

## 3. Current State: an EDA-Neutrality Audit

### 3.1 Coupling inventory

Every place the BOM path touches a KiCad-specific concept, with a verdict. "Must change" means the domain cannot be called EDA-neutral while it stands.

| # | Location | Coupling | Verdict |
|---|---|---|---|
| C1 | `ecad/adapters/project-model.ts:37-38` | `ProjectModel.schematics/pcbs` typed as KiCad protos; `rootSchPath`, `entryKind`, `.kicad_sch`/`.kicad_pcb` extensions (`:51-52`) | **must change** — the single domain-level leak |
| C2 | `ecad/adapters/project-model.ts:122-159` | `discoverReferencedSheets()` walks KiCad `sheetfile` properties and `.kicad_sch` suffixes | **must move** into the KiCad adapter |
| C3 | `ecad/kicad-parse.ts:134,140` | `parseBoardText`/`parseSchematicText` are the only parse entry points | **stays**, becomes `KiCadFileAdapter` internals |
| C4 | `manufacturing-host.mjs:66-80` | BOM extraction is a `kicad-cli sch export bom` subprocess with KiCad column names | **stays as one adapter**; must stop being the only one |
| C5 | `hardware-artifacts/src/service.ts:460-462` | `SOURCE_EXTENSIONS = {'.kicad_sch','.kicad_pcb'}`; `authorize()` rejects everything else (`:1265-1289`) | **must change** if a second EDA's files are ever authorized; harmless if the second adapter delivers *project-relative* paths through the same extension check… which it cannot. Needs a `format`-aware mapping |
| C6 | `hardware-artifacts/src/service.ts:973,1029-1075` | `discover()` walks `.kicad_pro`, derives `sheets`/`boards`/`defaultBoard` | **must change** for multi-EDA discovery; can stay KiCad-only in phase 1 if the adapter supplies its own discovery |
| C7 | `hardware-artifacts/src/service.ts:1542,1654` | BOM/GLB export assert `.kicad_sch`/`.kicad_pcb` | **stays** (those *are* KiCad commands) |
| C8 | `dsh-hardware-ui/src/client/model.ts:54-71` | `HardwareProjectInfo { rootSheet, sheets, boards, defaultBoard, pcb3d }` | **must change** (or be wrapped) — it is the neutral project shape today and it is KiCad-shaped |
| C9 | `src/bom-csv.ts:60,85` | `groupBomRows()` understands `DNP`/`QUANTITY` columns and KiCad's grouping | **must not** be the grouping authority; see §7 |
| C10 | `src/manufacturing-host.mjs:27` | field alias list hard-codes KiCad property names (`MPN`, `制造商料号`, `华秋料号`…) | **stays** as the KiCad adapter's property mapping |
| C11 | `src/Manufacture.tsx`, `BomGrid.tsx`, `bom-rows.ts`, `bom-contract.ts` | none — no KiCad import | **already neutral**; keep it that way with a lint rule (§8.7) |
| C12 | `ecad/EcadWorkspace.tsx`, `KicadCanvas.tsx`, `PcbLeftPanel.tsx`, `hierarchy.ts` | deep KiCad proto usage | **allowed to stay** — this is the viewer, not the BOM (§8.4) |

### 3.2 What is already neutral, and must not be reinvented

| Asset | Where | Why it matters |
|---|---|---|
| `SchematicComponent` | `dsh-eda-host/src/types.ts:32-39` | the closest existing neutral component shape: multi-designator, value, MPN, footprint, description |
| `SchematicNetlist`, `PinDefinition` | `:26-55` | optional extra evidence for future matching (pin count compatibility) |
| `EdaHostType`, `EdaHostCapability` | `:241-265` | the extensibility pattern: add an enum value, not a message; unknown values must be treated as "not supported" |
| `EdaHostCapability.EDA_HOST_CAPABILITY_BOM` | `:263` | a host may provide a BOM directly — a first-class adapter source, not a hack |
| `EdaBom`, `EdaBomRow`, `MatchedBom` | `hq-edge/platform/proto/hq/fab/v1/eda_bom.proto`, `matched_bom.proto` | the *existing* neutral BOM wire contract; procurement matching already consumes neutral fields |
| `Manufacture.tsx` BOM UI | `src/Manufacture.tsx` | has never seen a KiCad type; the neutrality target is already met above the extraction line |

**Consequence for the design:** the canonical model here should be a *superset* of `SchematicComponent`, field-compatible, so an adapter that maps to `SchematicComponent` already satisfies 90% of it. Divergence must be justified field by field (§4.1).

### 3.3 The one structural problem: `ProjectModel`

```ts
// today — ecad/adapters/project-model.ts:28-43
export interface ProjectModel {
  readonly projectPath: string
  readonly name: string
  readonly entryPath: string
  readonly entryKind: DocumentKind          // 'schematic' | 'pcb'
  readonly rootSchPath?: string             // KiCad concept
  readonly schematics: ReadonlyMap<string, schematicProto.I_KicadSch>   // ← leak
  readonly pcbs: ReadonlyMap<string, boardProto.I_KicadPCB>             // ← leak
  readonly revisions: ReadonlyMap<string, string>
  readonly failures: readonly LoadFailure[]
}
```

Any BOM extractor must import `@huaqiu/kicad-sexpr-parser` to iterate `schematics`, which is precisely the dependency the task forbids in the BOM domain. The fix is not to rewrite `ProjectModel` (the viewer needs it) but to **stop making it the only way in**: introduce `EdaAdapter` (§8) whose `extract()` returns neutral components, and let the KiCad adapter internally build `ProjectModel`.

Note also: `revisions` (a per-file content hash map) is already the neutral fingerprint input the previous report needed; it survives, expressed as a set of opaque `(documentId, revision)` pairs rather than KiCad paths.

### 3.4 What "neutral" must not mean

Over-correcting is a real risk. Two boundaries are worth stating before the design, because they prevent months of pointless work:

* **The viewer may stay KiCad-specific.** Rendering a `.kicad_sch`, picking net segments (`pcb-picking-fix.ts`), computing sheet extents (`footprint-extent.ts`) — none of this is BOM. A neutral canvas abstraction would be a separate product decision.
* **The packaging path may stay KiCad-specific.** Gerbers, drills, positions, GLB export are `kicad-cli` features (`service.ts:1542,1654`). The order layer needs *a* positions source, not a neutral one.

The neutral requirement applies to exactly four layers, as the task states: BOM identity, BOM persistence, procurement matching, PCBA ordering payload.

---

## 4. Canonical EDA-Neutral BOM Model

### 4.1 `BomComponent` — one per design unit

```ts
// packages/dsh-engineering-workbench/src/bom/model.ts  (proposed)

/** Attribute values as they appear in the design, plus their normalized forms. */
export interface DesignAttributes {
  /** Canonical designator for this component, e.g. "R12". */
  readonly designator: string;
  /** All designators this component answers to (multi-unit parts, alternate references). */
  readonly designators: readonly string[];
  readonly value: string;
  readonly footprint: string;
  readonly description: string;
  /** Optional in the design, required for procurement by some suppliers. */
  readonly mpn?: string;
  readonly manufacturer?: string;
  readonly datasheet?: string;
  /** Everything else the adapter could read, keyed by the design's own property name. */
  readonly properties: Readonly<Record<string, string>>;
  /** Not assembled. Affects procurement, never identity. */
  readonly dnp: boolean;
  /** Not in the BOM at all (adapter already filtered these out when it can). */
  readonly inBom: boolean;
  /** Assembly quantity contribution: 1 for a normal part, N for a part whose design
   *  representation counts once but is placed N times (adapter's responsibility). */
  readonly qtyPerAssembly: number;
}

/** Everything an adapter must produce. No EDA identifier appears anywhere. */
export interface ExtractedComponent {
  readonly attributes: DesignAttributes;
}

export interface BomComponent {
  /** Workbench-owned. Minted once, never derived from any attribute. */
  readonly componentId: string;
  readonly attributes: DesignAttributes;
  /** Optional, opaque, adapter-namespaced. Never required, never authority. */
  readonly adapterMetadata?: AdapterMetadata;
  /** Per-attribute provenance, so a human edit and a re-extraction can coexist. */
  readonly overrides: Readonly<Record<keyof DesignAttributes, FieldOrigin>>;
  readonly firstSeenAt: string;
  readonly lastSeenRevision: number;
  readonly archived: boolean;
}
```

Field-by-field justification against `SchematicComponent` (`dsh-eda-host/src/types.ts:32-39`):

| Canonical field | `SchematicComponent` | Why the difference |
|---|---|---|
| `designator` | `referenceDesignators[]` | reconciliation needs a single comparable token; the array is kept as `designators` for multi-unit and alternate-reference designs |
| `value`, `footprint`, `description` | same | identical semantics |
| `mpn`, `manufacturer` | `manufacturerPartNumber` | `manufacturer` is split out because the vendor CSV needs 品牌 and matching needs it; `mpn` stays the free-form string |
| `datasheet`, `properties` | absent | needed for procurement; `properties` is the escape hatch that keeps the model *neutral* (any EDA's custom fields land here without schema change) |
| `dnp`, `inBom` | absent | required for correct quantity; both are universally available concepts (Altium "DNI", Eagle "populate=no") |
| `qtyPerAssembly` | implicit in `referenceDesignators.length` | makes multi-unit handling explicit and adapter-owned instead of silent |
| `pins` | present | dropped from the canonical BOM; retained as *optional matching evidence* if an adapter can supply it (§6.3) |

`pins` being dropped is deliberate: it is electrical data, not procurement data, and no current consumer needs it.

### 4.2 Adapter metadata — optional, namespaced, non-authoritative

```ts
export interface AdapterMetadata {
  /** Identifies the adapter that produced this component, e.g. "kicad.cli", "kicad.proto", "edahost". */
  readonly adapter: string;
  /** Native identity as strings, namespaced by kind. Opaque to the domain. */
  readonly identity?: Readonly<Record<string, string>>;   // {symbolUuid, sheetPath, unit} for KiCad
  /** Native document the component came from (for diagnostics). */
  readonly document?: string;
  /** Which extraction revision produced it. */
  readonly revision?: string;
  /** Free-form, adapter-specific extras for support cases. */
  readonly extras?: Readonly<Record<string, unknown>>;
}
```

Rules, each enforced by a test:

1. `adapterMetadata` is **write-only for the domain**: no code outside the adapter reads it except (a) the fast-path hint in §6.6, (b) diagnostics, (c) the adapter itself on the next run.
2. Removing `adapterMetadata` entirely must leave a fully functional BOM (§14 T-9). Therefore nothing in the fingerprint, the grouping key, the persistence key, the order payload, or the matching request may reference it.
3. It is never accepted from the agent as an input; only adapters write it.

### 4.3 Workbench-owned identity

```ts
export type ComponentId = string;         // uuid v4, minted by the Workbench
export type ProcurementItemId = string;   // uuid v4
export type ProjectId = string;           // see §10.2
```

| Rule | Reason | Test |
|---|---|---|
| ids are v4 UUIDs, minted on first extraction | "Do not derive persistent IDs directly from mutable component attributes" | T-5 |
| an id is never recomputed from any attribute, hash, or path | a value edit must not re-mint | T-5 |
| an id is never reused after archival | prevents a resurrected id carrying a stranger's purchase | T-6 |
| an id survives restart, reopen, regeneration, designator change, value/footprint change, grouping changes | the task's list, verbatim | T-2, T-3, T-7 |
| an id exists even when the component is not in the current design (archived) | procurement history must outlive deletion | T-6 |

### 4.4 Two levels: component and procurement item

```ts
export interface BomComponent { /* §4.1 */ }

/** A purchasable decision. Persistent; survives grouping changes. */
export interface ProcurementItem {
  readonly procurementItemId: ProcurementItemId;
  /** Current members (component ids). Derived from grouping, stored for audit. */
  readonly memberComponentIds: readonly ComponentId[];
  /** The part we intend to buy, if any. */
  readonly purchase: PurchaseSelection | null;
  /** Candidates from the last procurement search. */
  readonly candidates: readonly CandidateRecord[];
  /** Quote facts frozen when the selection was priced. */
  readonly quote: QuoteFacts | null;
  /** Status vocabulary reused verbatim from bom-contract.ts:42-50. */
  readonly status: ProcurementStatus;
  /** Lineage: where this item came from when a group split or merged. */
  readonly inheritedFrom?: readonly ProcurementItemId[];
  /** Append-only, small: created / split / merged / rebound / confirmed / purchased. */
  readonly history: readonly ProcurementEvent[];
  readonly provenance: Readonly<Record<'purchase' | 'candidates' | 'status', Provenance>>;
  readonly createdAt: string;
  readonly updatedAt: string;
}
```

Why a separate persistent entity instead of storing purchase on the group or on the component:

| Alternative | Fails because |
|---|---|
| purchase on the **component** | 50 resistors each carry a copy of the same decision; a price update touches 50 records; grouping becomes a rendering detail with 50 diverging states |
| purchase on the **group**, group identified by its key | the key mutates (value edit), so the history detaches exactly when it matters |
| purchase on the **group**, group identified by a minted id, re-minted on any membership change | a split loses the parent's decision with no lineage |
| **procurement item, persistent, with lineage and derived membership** | — (chosen) |

The invariant that makes this safe:

> **A procurement item's `purchase` is only ever *confirmed* against a specific member-set. If the member set changes by splitting or merging, the item's purchase becomes `unconfirmed` on the new item and the old item is retained as a historical record of what was confirmed for what.**

```mermaid
graph TB
    D[BomDocument schema 3]
    D --> C1[componentId c-1<br/>R1 10k 0603]
    D --> C2[componentId c-2<br/>R2 10k 0603]
    D --> C3[componentId c-3<br/>C7 100nF 0603]
    D --> G1[ProcurementGroup<br/>10k / 0603 / -]
    D --> G2[ProcurementGroup<br/>100nF / 0603 / -]
    C1 -. member .-> G1
    C2 -. member .-> G1
    C3 -. member .-> G2
    G1 --> P1[ProcurementItem p-1<br/>RC0603FR-0710KL]
    G2 --> P2[ProcurementItem p-2<br/>CL10B104KB8NNNC]
    P1 --> H1[purchase + candidates + quote + history + provenance]
    P2 --> H2[purchase + candidates + quote + history + provenance]
    D --> U[unresolved binding queue]
    U -. blocks ordering when placed .-> D
```

### 4.5 The document

```ts
export interface BomDocument {
  readonly schema: 3;
  readonly projectId: ProjectId;
  readonly projectPath: string;          // for humans and move detection; never a storage key
  readonly revision: number;             // monotonic; every write increments
  readonly assemblyQty: number;
  readonly components: readonly BomComponent[];
  readonly procurementItems: readonly ProcurementItem[];
  /** Group → item bindings, recomputed each reconcile but persisted for stable reporting. */
  readonly groups: readonly ProcurementGroup[];
  /** Bindings that need human/agent review. Persisted so a restart does not hide them. */
  readonly unresolved: readonly UnresolvedBinding[];
  /** Which documents and revisions this BOM reflects. Adapter-neutral. */
  readonly extracted: {
    readonly adapter: string;
    readonly documents: readonly { readonly id: string; readonly revision: string }[];
    readonly at: string;
  } | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Derived view, recomputed from components after reconciliation. */
export interface ProcurementGroup {
  readonly groupId: string;                    // stable while membership is stable
  readonly key: GroupKey;                      // §7.1
  readonly memberComponentIds: readonly ComponentId[];
  readonly procurementItemId: ProcurementItemId;
  readonly qtyPerAssembly: number;             // sum of members' qtyPerAssembly
  readonly dnp: boolean;
}
```

`unresolved` is the heart of the "no silent transfer" requirement: a binding that could not be established is *data*, not an exception, and both the UI and the agent must see it.

---

## 5. Semantic Fingerprint

The fingerprint is a **reconciliation aid**. It never appears in persistence keys, never in the order payload, and never as an identity.

### 5.1 Normalization rules

The governing rule is: **normalize representation, never meaning.** Anything that could make two electrically or commercially different parts compare equal is forbidden, even when it looks cosmetic.

| Field | Normalization | Stored as | Forbidden |
|---|---|---|---|
| designator | trim; uppercase; split on `,` `;` whitespace; drop empties; dedupe; **compare as a set** | original string + normalized set | zero-padding (`R1` ≠ `R01`), numeric sorting into a joined string (separator off-by-one bugs) |
| value | trim; collapse internal whitespace runs to one space; **preserve case**; unify Unicode minus `−`/full-width digits to ASCII | original | **case folding** — `1M` (mega) vs `1m` (milli) would merge; SI-prefix conversion (`0.1uF` ↔ `100nF`) — see §5.3 |
| footprint | trim; if it contains `:`, take the segment after the **last** `:`; strip surrounding quotes; **compare case-insensitively** | original | stripping dimension suffixes (`0603_1608Metric` → `0603`), unit conversion, dropping `_`/`-` in the *strong* comparison (allowed only in the weak one) |
| description | trim; collapse whitespace; empty → `null` | original | treating empty as equal evidence; truncation; case folding for equality |
| mpn | trim; remove internal whitespace; uppercase | original | removing separators (`-`, `/`) — `LM317` vs `LM-317` are different orderables |
| manufacturer | trim; collapse whitespace; compare case-insensitively | original | abbreviation expansion (`TI` ↔ `Texas Instruments`) — a*policy* mapping, not normalization (§5.3) |

Two of these deserve emphasis because they are the classic way this feature gets built wrong:

* **Value case is semantic.** `4k7` is four-point-seven kilo; `4K7` is the same part in most libraries, but `1M` vs `1m` is a factor of 10⁹. Case folding is therefore off the table for values. Case-insensitive comparison of values is only ever a **weak** signal within tier 5/6, and even then it must not be the deciding factor when a strong comparison is available.
* **Empty description is unknown, not equal.** KiCad's `--fields` list frequently yields an empty `Description`; the current pipeline already sees empty descriptions (`bom-csv.ts:78-83`). Treating `null == null` as evidence would bind unrelated parts on the sole basis that nobody described either.

### 5.2 Two keys, not one

```ts
/** Strong key: everything except description. Used for tier 1/2 and for grouping. */
export interface StrongKey {
  readonly designators: readonly string[];   // normalized set, sorted deterministically
  readonly value: string;
  readonly footprint: string;                // normalized, last segment, case-folded
}

/** Weak key: no designator. Used only as a fallback signal, never alone. */
export interface WeakKey {
  readonly value: string;
  readonly footprint: string;
  readonly description: string | null;
}
```

A single "fingerprint" string is a trap: it invites using it as a key (`Map<fingerprint, component>`), which silently merges identical parts. Two typed keys force the caller to state which evidence it is using.

Deterministic serialization for logging/comparison: `JSON.stringify` over a fixed field order, designators sorted with a natural comparator (`R2` before `R10`) — used for *display and test vectors*, never as a map key.

### 5.3 Equivalence traps that normalization must not resolve

| Trap | Example | Rule |
|---|---|---|
| Unit re-expression | `100nF` vs `0.1uF` vs `104` | never auto-equal; if a **procurement** decision exists on one, the other is a tier-5 candidate with evidence, not a match |
| Package naming conventions | `0603` vs `R_0603` vs `R_0603_1608Metric` vs `RESC1608X60N` | weak comparison may strip separators and compare case-insensitively; strong comparison does not; crossing conventions caps confidence at 0.85 |
| Manufacturer aliases | `TI` vs `Texas Instruments` vs `TexasInstruments` | a curated alias table may exist as **policy**, applied only in procurement matching, never in design reconciliation |
| Same value, different tolerance/voltage | `100nF 50V` vs `100nF 16V` when the difference lives in a property, not the value | if the differing property is in `properties`, the two components have equal strong keys — the ambiguity rule (§6.6) must catch it via `properties` intersection, not silently merge |
| DNP | `DNP` toggled | never part of the fingerprint; identity persists, procurement must be revisited (`designChanged` evidence) |

### 5.4 Description semantics

| Situation | Interpretation |
|---|---|
| both non-empty and equal (after normalization) | positive evidence, +0.03 |
| both non-empty and different | **negative** evidence, −0.10 — descriptions are usually library-authored, so a different one usually means a different part |
| one empty | neutral, no weight; never penalise (most KiCad exports are empty) |
| both empty | neutral; explicitly **not** evidence of sameness |

### 5.5 Duplicate references

Some EDAs annotate per sheet, so `R1` can exist twice in one project. The design must not paper over this:

* extraction yields two components with the same normalized designator;
* the strong key is then not unique, so **every** candidate involving them is ambiguous by construction;
* both are kept, both go to `unresolved`, and the UI groups them under a "duplicate designator" banner with an explicit resolution action;
* resolution options: (a) accept by position/property evidence if the adapter supplies any, (b) merge them into one component with `qtyPerAssembly = 2`, (c) keep separate and let the user assign.

Quantities are never silently summed. KiCad's project-wide annotation means this case is rare *today*, which is exactly why it will be discovered in production on someone else's EDA. **[I]**

---

## 6. Reconciliation: Design Identity

### 6.1 The architectural move

**Reconcile per component; group afterwards.**

Almost every hard case in the task (§4: one-to-many splits, many-to-one merges, grouping changes) is an artifact of reconciling *rows*. Rows exist because BOMs are displayed and bought as groups. If identity is per designator, then:

* a row that splits into two is "two groups over the same components" — no identity question at all;
* a merge is the reverse;
* a designator change is the only genuinely hard case, and it must be resolved by attributes and evidence.

This is why §5 of the task insists that "a grouping is not the identity of its member components" — and it is the single most important structural decision in this report.

### 6.2 The binding table

```ts
export interface UnresolvedBinding {
  readonly extractedKey: string;             // stable reference to the extracted component in this run
  readonly reason:
    | 'no-candidate'
    | 'ambiguous'
    | 'conflicting-evidence'
    | 'duplicate-designator'
    | 'cross-convention';
  readonly candidates: readonly {
    readonly componentId: ComponentId;
    readonly confidence: number;
    readonly evidence: readonly EvidenceItem[];
  }[];
  readonly proposed?: { readonly componentId: ComponentId; readonly confidence: number };
  readonly detectedAt: string;
}

export interface EvidenceItem {
  readonly kind:
    | 'designator-exact' | 'designator-overlap'
    | 'value-exact' | 'value-case-only'
    | 'footprint-exact' | 'footprint-weak'
    | 'description-exact' | 'description-differs' | 'description-missing'
    | 'property-equal' | 'property-conflict'
    | 'native-id-equal' | 'native-id-conflict'
    | 'qty-compatible';
  /** Human-readable, e.g. "footprint 0603 vs R_0603_1608Metric (weak match)". */
  readonly detail: string;
  /** Signed contribution to the score. */
  readonly weight: number;
}
```

Evidence is an array, not a single score, because the task requires "confidence **and explanatory evidence**", and because a review UI that cannot say *why* is useless.

### 6.3 The tier ladder and its scores

The task's six tiers, expressed as exact predicates. Scores are starting points for calibration against real projects (§14 T-12).

> **A gap in the specified ladder, and how to close it.** The six tiers have no rung for "the same designator, the same footprint, but a different value" — tier 1/2 require the value to be equal, tier 3 requires it too, and tiers 5/6 require *no* designator overlap. Yet this is one of the most common real edits: `R12` changes from `10k` to `4k7`. Without a rung for it, every value edit becomes an unresolved review item, and users will learn to click through the queue without reading it. Tier **2b** exists to absorb exactly this case at a deliberately low score: it never auto-binds (0.65 < 0.95), so it produces a *proposal* with a clear reason, not a binding.

| Tier | Predicate | Base score | Notes |
|---|---|---|---|
| **1** | same normalized designator set **and** value **and** footprint **and** description | 1.00 | description must be non-empty for this tier |
| **2** | same designator set **and** value **and** footprint | 0.97 | the workhorse; description missing or different by library version |
| **2b** | same designator set **and** footprint, value differs | 0.65 | **not in the task's ladder — see below** |
| **2c** | same designator set, both value and footprint differ | 0.58 | **not in the task's ladder**; a re-specced slot |
| **3** | designator overlap ≥ 1 **and** value **and** footprint | 0.80 + 0.10 × overlapRatio | overlapRatio = |∩| / max(|A|,|B|) |
| **4** | designator overlap ≥ 1 **and** value (footprint differs or unknown) | 0.70 + 0.05 × overlapRatio | footprint change is common (library migration) |
| **5** | value **and** footprint **and** non-empty equal description, no designator overlap | 0.60 | weakest useful tier; still needs a unique candidate |
| **6** | value **and** footprint, no designator overlap | 0.55 | pure attribute identity; **never auto-binds** |

Modifiers (applied after the base score, clamped to `[0,1]`):

| Modifier | Weight | Applies to |
|---|---|---|
| description equal (non-empty) | +0.03 | tiers 2-6 |
| description differs (both non-empty) | −0.10 | all |
| footprint strong-equal but different library prefix | 0.00 | informational (the strong key already ignores the prefix) |
| footprint compared across naming conventions (`_`/`-`/space stripped) | cap at 0.85 | tiers 2-6 |
| `properties` intersection non-empty and consistent (same tolerance/voltage/etc.) | +0.04 | tiers 3-6 |
| `properties` conflict (same key, different value) | −0.15 | all |
| `native-id-equal` (adapter metadata) | jump to max(score, 0.98) | §6.6 |
| `native-id-conflict` (native id says same, semantics say different) | −0.30 and force review | §6.6 |
| `qty-compatible` (component counts and DNP flags agree) | +0.02 | tiers 3-6 |
| pin-count equality, if an adapter supplies pins | +0.03 | tiers 5-6 only |

### 6.4 Acceptance policy and assignment

```ts
export const ACCEPT = { auto: 0.95, review: 0.80, min: 0.55 } as const;
```

Per extracted component, over the persisted candidates:

1. Compute all candidate scores (only pairs sharing at least one positive evidence item; the rest are discarded without scoring, to keep this O(n·k)).
2. Sort by score desc, then `firstSeenAt` asc, then `componentId` asc — **fully deterministic**.
3. **Auto-bind** iff: top ≥ `ACCEPT.auto` **and** (runner-up is absent or top − runner-up ≥ 0.08) **and** the binding is mutually best (see 4) **and** no `native-id-conflict` **and** the designator sets are unique on both sides.
4. **Mutual best**: run a single pass of mutual-best assignment over all extracted components (each picks its top, an extracted component and a persisted component bind only if each is the other's top). This resolves the "two extracted components both want the same persisted component" case without a full Hungarian solver, and it is stable under insertion order.
5. Anything in `[ACCEPT.review, ACCEPT.auto)` that survives the mutual-best pass becomes a **proposal** in `unresolved` with `proposed` set.
6. Anything `< ACCEPT.review` becomes `unresolved` without a proposal.
7. **No extracted component is ever bound to more than one persisted component, and vice versa.** One-to-many and many-to-one are expressed as *unbound* + review, never as a fan-out.

```mermaid
flowchart TB
    A[score candidates<br/>tiers 1, 2, 2b, 2c, 3, 4, 5, 6 + modifiers] --> B[mutual-best pass]
    B --> C{mutually best with a<br/>unique persisted component?}
    C -- no --> R[unresolved: ambiguous]
    C -- yes --> D{score >= 0.95<br/>gap >= 0.08<br/>unique designators<br/>no native-id conflict}
    D -- yes --> E[auto-bind<br/>purchase preserved]
    D -- no --> F{score >= 0.80}
    F -- yes --> G[proposal<br/>review queue]
    F -- no --> H[review queue<br/>no proposal]
    G --> I[human or agent decides]
    H --> I
    R --> I
    I --> J[bindComponent / acceptNewComponent / dismiss]
```

Why not a full optimal assignment (Hungarian)? Because the cost matrix is sparse, the decisions are usually obvious, and a globally optimal assignment is *harder* to explain in a review UI than "this one is ambiguous". Explainability beats optimality here, and the task's requirement is evidence, not optimality. **[I]**

### 6.5 Outcomes for each case in the task's list

| Case | Detection | Outcome | Purchase data |
|---|---|---|---|
| one-to-one, strong | tier 1/2, unique | bind | preserved |
| one-to-one, attribute-only | tier 5/6 | proposal → review | preserved **only after** confirmation |
| one row splits into two | row-level event; at component level it is not a case | two groups over the same component ids | item inheritance (§7.3) |
| two rows merge into one | as above | one group, two items' history linked | §7.3 |
| component deleted | extracted set lacks an id that the document has | component `archived = true` (never deleted) | retained on its item |
| component added | no candidate ≥ `min` | new `componentId` minted, `firstSeenAt = now` | none; status `Unquoted` |
| designator changed | no designator overlap with any persisted component → tiers 5/6 (value+footprint, ±description) | attribute-only → proposal, and **usually** review: with many identical parts there is no unique candidate | preserved after confirmation; never silent |
| value changed, footprint same | designator exact, footprint exact, value differs → **tier 2b** (0.65) | proposal → review | preserved after confirmation, flagged `designChanged` |
| footprint changed, value same | designator exact, value exact → **tier 4** with overlap 1 (0.75) | proposal → review | preserved after confirmation, flagged `libraryMigration` |
| value **and** footprint changed | designator exact only → **tier 2c** (0.58) | review, no auto-proposal | preserved after confirmation |
| identical indistinguishable components | two extracted components with the same strong key, or two persisted ones | both unresolved, `duplicate-designator` / `ambiguous` | **never** transferred |

The designator-change row is the one that will surprise users. A rename removes the only cheap, reliable evidence there is, so twenty `10k 0603` resistors become twenty price-identical candidates, mutual-best cannot separate them, and all twenty land in the review queue. **That is the correct outcome** — and it is exactly why the earlier report's claim that "a reference rename preserves the purchase" had to be withdrawn: it was only true because a native id made it trivially true. The review queue plus a bulk action is how this stays usable without pretending certainty.

Mitigations that are allowed (and one that is not):

* **Allowed:** a batch review action "all of these are the same part, apply the same purchase per line" — the user affirms twenty decisions at once.
* **Allowed:** adapter hints (§6.6) narrow the candidate set cheaply.
* **Not allowed:** positional/index heuristics on extraction order, or "it was the only 10k left" as a tiebreak. Both produce confident nonsense.

### 6.6 Native identifiers as an accelerator, never as authority

```ts
function scoreWithHint(extracted: ExtractedComponent, persisted: BomComponent, sem: number): number {
  const a = extracted.adapterMetadata;
  const b = persisted.adapterMetadata;
  if (a?.identity === undefined || b?.identity === undefined) return sem;
  if (a.adapter !== b.adapter) return sem;               // never correlate across adapters
  const keys = Object.keys(a.identity);
  if (keys.length === 0) return sem;                     // adapter reported no identity
  const same = keys.every(k => a.identity![k] === b.identity![k]);
  return same ? Math.max(sem, 0.98) : Math.min(sem - 0.30, 0.60);   // conflict is punished
}
```

Three rules make this safe:

1. **Namespacing.** `identity` is keyed by adapter (`kicad.symbolUuid`, `altium.designItemGuid`, …). A component re-extracted by a *different* adapter never matches on identity, only on semantics — which is exactly what §14 T-1/T-2 test.
2. **Asymmetric trust.** Equality is strong evidence (0.98); inequality is punished, not ignored. A native id that contradicts the attributes means one of them is stale, and a stale id must never move a purchase.
3. **No requirement.** With no metadata at all, scores come from tiers 1-6 only, and everything still works. This is the property T-9 asserts by stripping `adapterMetadata` and re-running the whole suite.

### 6.7 Review queue as first-class state

`unresolved[]` is persisted, so:

* restarting does not hide it;
* the agent can read it and propose resolutions (`bom_apply` with `bindComponent` ops) but cannot confirm them;
* the UI renders it as a banner with per-item evidence, plus a bulk action;
* it never blocks reading, exporting or (when nothing unresolved is *placed*) ordering — see §9.3 for the ordering gate.

`unresolved` entries expire when: their extracted component matches the document after a human resolution; or their extracted component disappears from the design for two consecutive reconciles (recorded in history, then dropped).

---

## 7. Procurement Grouping

### 7.1 Group key

```ts
export interface GroupKey {
  readonly value: string;          // normalized per §5.1
  readonly footprint: string;      // normalized, last segment, case-folded
  readonly requirement: string;    // purchase requirement: mpn if confirmed, else '' 
  readonly dnp: boolean;
}
```

Deliberately **excluded** from the key: description (a library field that changes with no procurement meaning), designator (identity, not equivalence), `properties` (too noisy to group on), assembly quantity (project-level), and `adapterMetadata`.

The task allows manufacturer/MPN requirements in grouping; using the *confirmed purchase's* MPN as part of the key means "two groups that we decided to buy as different parts" never re-merge, which is what a user expects after deliberately splitting them.

### 7.2 Rebuilding groups after reconciliation

```
rebuildGroups(doc):
  groups = []
  for each component c in doc.components where !c.archived and c.attributes.inBom:
     key = groupKey(c)
     push c into bucket[key]
  for each bucket:
     item = bindItem(bucket)
     groups.push({groupId: mint or reuse, key, members, item, qty: sum, dnp})
```

**Group id reuse** (so that UI selection, notes and URLs survive):

* if the bucket's member set equals a previous group's member set → reuse that `groupId`;
* else if the bucket is a strict subset/superset of exactly one previous group → reuse its `groupId` (the group changed, but it is recognisably the same decision);
* else mint a new `groupId`.

### 7.3 Procurement item binding and inheritance

`bindItem(bucket)`:

| Situation | Action |
|---|---|
| member set equals the member set of an existing item | reuse that item as-is (no status change) |
| bucket ⊆ one item's members, or bucket ⊇ one item's members | **inherit**: create a new item, copy candidates/quote, copy `purchase` with `confirmed = false`, set `inheritedFrom = [parentId]`, emit `split`/`merge` history event on both |
| bucket overlaps two or more items | **inherit from the best**: choose by (confirmed purchase first, then largest overlap), link the others in `inheritedFrom`, and record `merge` |
| no overlap | new empty item, `status: 'Unquoted'` |
| exactly one member and that member is archived | n/a (archived components do not form buckets) |

The `confirmed = false` on inheritance is the crux: a confirmed purchase is a statement about *a specific set of designators*, and a split changes that set. The user re-confirms (one click, with the parent's selection pre-filled) — and the audit trail shows exactly what was confirmed before.

### 7.4 Invariants (each a test)

1. Every non-archived, in-BOM component belongs to exactly one group. (§14 T-7)
2. Every group references exactly one existing procurement item. (T-7)
3. Merging then splitting the same components returns the original component ids and the original item lineage. (T-8)
4. No confirmed purchase is ever silently transferred to a different member set. (T-8)
5. Group membership is recomputable from components alone; `groups` in the document is a cache, and deleting it and recomputing yields identical membership and item ids. (T-7)
6. Deleting a component and re-adding an identical one yields a new `componentId` and does not resurrect the old item's purchase. (T-6)

---

## 8. The EDA Adapter Boundary

### 8.1 Interface

```ts
// packages/dsh-engineering-workbench/src/bom/adapter.ts  (proposed)

/** What an adapter can do. Mirrors the hq.host.v1 philosophy: advertise only what works. */
export interface AdapterCapabilities {
  readonly extractComponents: boolean;
  readonly extractPositions: boolean;      // for the order payload
  readonly multiUnitCollapse: boolean;     // does it merge units into one designator?
  readonly unitIsolation: boolean;         // can it list units separately (diagnostics only)?
  readonly dnp: boolean;
  readonly excludeFromBom: boolean;
  readonly customProperties: boolean;
  readonly nativeIdentity: boolean;        // may populate adapterMetadata.identity
}

export interface ExtractRequest {
  /** Opaque project handle resolved by the adapter's own discovery. */
  readonly project: ProjectRef;
  readonly cwd: string;
  readonly session: string;
  readonly signal?: AbortSignal;
  /** Documents the caller already knows about; an adapter may ignore it. */
  readonly documents?: readonly DocumentRef[];
}

export interface ExtractResult {
  readonly components: readonly ExtractedComponent[];
  readonly documents: readonly DocumentRef[];
  /** Non-fatal: a sheet failed to parse, a library is missing, etc. */
  readonly warnings: readonly ExtractWarning[];
  /** True when some documents could not be read; the caller must not archive on this result. */
  readonly incomplete: boolean;
}

export interface EdaAdapter {
  /** Stable id, also written into every adapterMetadata.adapter. */
  readonly id: string;
  readonly capabilities: AdapterCapabilities;
  /** Cheap test: does this adapter support the given project at all? */
  probe(project: ProjectRef): Promise<boolean>;
  /** Resolve documents and revisions without extracting. */
  listDocuments(project: ProjectRef, options: ExtractRequest): Promise<readonly DocumentRef[]>;
  extract(request: ExtractRequest): Promise<ExtractResult>;
}

export interface DocumentRef {
  /** Opaque, adapter-scoped, stable across runs (e.g. a relative path, a GUID). */
  readonly id: string;
  /** Content revision if the adapter can compute one (hash/mtime/size/VCS id). */
  readonly revision: string;
  readonly role: 'schematic' | 'board' | 'project' | 'other';
}
```

Three properties of this interface are load-bearing:

* **`incomplete` exists** so that a partially-read project never causes mass archival. If a sheet fails to load, the reconciler must treat the extraction as a *view*, not a *truth* — otherwise a transient parse failure deletes 40 components from the BOM. This is the single most dangerous failure mode in the whole design.
* **`documents[].revision` is opaque.** The fingerprint is over `(id, revision)` pairs, so KiCad's content hash, an mtime, or a GUID-based revision all work.
* **Discovery lives behind `probe`/`listDocuments`, not in `hardware-artifacts`.** The current KiCad-only discovery (`service.ts:973,1029-1075`) stays as the KiCad adapter's implementation.

### 8.2 Four adapters, one contract

| Adapter id | Source | Supplies | Status |
|---|---|---|---|
| `kicad.cli` | `kicad-cli sch export bom` + `pcb export pos` (`manufacturing-host.mjs:66`, `service.ts:1536,1644`) | components (default or `--fields`), positions, DNP, exclusion applied by KiCad | **exists**, needs wrapping |
| `kicad.proto` | `buildProjectModel()` + `@huaqiu/kicad-sexpr-parser` (`ecad/adapters/project-model.ts`, `ecad/kicad-parse.ts`) | components with full properties, units, hierarchical paths, native ids | **exists**, needs an extractor |
| `eda.host` | `get_project_netlist` → `SchematicNetlist` (`dsh-eda-host/src/tools.ts:159`, `src/types.ts:32-55`) | components (multi-designator, value/MPN/footprint/description, pins), no DNP, no properties | **exists** (agent-facing only), needs a client path that is not a tool call |
| `fixture` | a JSON file in the repo | arbitrary neutral components | **to build** — the conformance harness (§8.8) |

`eda.host` is important as a *proof* rather than an implementation: it demonstrates that a neutral component list can be produced without DSH ever parsing a KiCad file, which is the architectural claim this task rests on. It cannot be the primary source today because it requires a live EDA host session through hq-edge and exposes no `dnp`/properties/positions. **[V]** for the shape; **[I]** for the operability limits.

### 8.3 Adapter obligations (where neutrality actually costs work)

Each of these must be handled **inside** the adapter, because each is EDA-specific in a way the domain must never learn:

| Obligation | Why | KiCad specifics |
|---|---|---|
| **Multi-unit collapse** | a 4-unit op-amp is one purchasable part and four symbols | group symbols by reference; emit one component with `qtyPerAssembly = 1` and `designators = ['U1']`; put unit count into `properties['units']` if useful |
| **Excluded parts** | `in_bom no` / `exclude_from_bom` / DNI must not reach the BOM at all | schematic `in_bom`, footprint `attr exclude_from_bom`; when using `kicad-cli`, KiCad already filtered them — the adapter must not re-add them |
| **DNP** | affects procurement, not identity | `dnp` flag per symbol |
| **Reused subsheet duplicates** | the same designator may legitimately appear twice | the adapter emits both; the domain's duplicate rule (§6.6) handles it; the adapter must **not** silently sum quantities |
| **Property mapping** | custom fields become `properties` verbatim | `MPN`/`制造商料号`/`华秋料号` mapping stays in the KiCad adapter (`manufacturing-host.mjs:27`) |
| **Values as written** | never normalize units (§5.3) | copy the string |
| **Empty vs missing** | `description: ''` means unknown | emit `undefined` semantics: `description: ''` and `properties` omission are both "unknown", decided by the adapter |
| **Positions** | order payload needs designator→placement | `pcb export pos` CSV; also the board's reference list is the authority for "what is placed" |

### 8.4 What may remain EDA-specific

| Layer | Verdict | Evidence |
|---|---|---|
| Schematic/PCB viewer, picking, extents, theme | may stay KiCad | `EcadWorkspace.tsx`, `KicadCanvas.tsx`, `PcbLeftPanel.tsx`, `pcb-picking-fix.ts`, `footprint-extent.ts` |
| `ProjectModel` shape *as used by the viewer* | may stay KiCad | `ecad/adapters/project-model.ts:28-43` |
| Packaging: gerbers, drill, GLB, positions | may stay KiCad | `service.ts:1542,1654` |
| Chapter-level project discovery in `hardware-artifacts` | may stay KiCad *for now* if the adapter does its own discovery | `service.ts:973` |
| **BOM model, persistence, reconciliation, grouping** | **must be neutral** | this document |
| **Procurement matching inputs** | **must be neutral** | §9 |
| **Order payload builder** | **must be neutral** | §9.3 |

That split is what makes the work finite: the KiCad-shaped viewer and the KiCad-shaped packaging survive; only the BOM column of the table changes.

### 8.5 Minimal changes to existing code

| File | Change | Risk |
|---|---|---|
| `ecad/adapters/project-model.ts` | keep as-is; add `extractComponents(model): ExtractedComponent[]` **inside the KiCad adapter module**, not in `ProjectModel` | low |
| new `bom/adapters/kicad-proto.ts` | wraps `buildProjectModel` → `ExtractResult`; produces `adapterMetadata.identity = {symbolUuid, sheetPath, unit}` | medium (units, duplicate references) |
| new `bom/adapters/kicad-cli.ts` | wraps `exportText()`; `documents` = the schematic paths it was given; revision = content hash from `sourceRevision` | low |
| new `bom/adapters/eda-host.ts` | optional; a host-side client (not a tool call) to `NetListService`, or reuse `dsh-eda-host/src/client.ts` | medium |
| `hardware-artifacts/src/service.ts:460-462` | add a `formatOf(path)` indirection so a second EDA's extensions can map to `'schematic'`/`'pcb'` | medium — touches authorization; do it only when the second EDA is real |
| `dsh-hardware-ui/src/client/model.ts:54-71` | add an optional `format?: string` to `HardwareProjectInfo`, and make `rootSheet`/`sheets`/`boards` optional-but-typical | low |
| `bom-csv.ts` `groupBomRows` | keep for the KiCad CLI adapter's CSV parsing; the domain's grouping replaces it (§7) | low |

### 8.6 Adapter selection and degradation

Selection is capability-based, not name-based:

```
for adapter of registered where capabilities.extractComponents:
   if await adapter.probe(project):
      candidate
choose by precedence: exact-format match > richest capabilities > user setting
```

Degradation rules:

| Situation | Behaviour |
|---|---|
| no adapter probes true | BOM opens **read-only from the document**, banner "no supported design source", no archival, no reconcile |
| adapter exists but `incomplete` | reconcile additively; do not archive; banner lists failed documents |
| adapter's `nativeIdentity` false | reconciliation runs on semantics only — must be as good, only slower |
| adapter returns 0 components and `incomplete: false` | **treat as mass deletion**, require explicit confirmation before archiving more than N% of the document (§8.7) |

That last rule is a deliberate safety valve: "the user opened an empty project" and "the parser silently returned nothing" look identical.

### 8.7 Guard rails that keep the boundary from eroding

1. **Import ban.** A lint rule (or a package-level `dependency-cruiser` rule) forbidding `@huaqiu/kicad-sexpr-parser`, `kicad-*`, and `.kicad_` string literals inside `src/bom/**` except `src/bom/adapters/kicad-*/**`. Without this, the boundary decays in one sprint.
2. **Mass-archive guard.** Reconciliation refuses to archive more than `max(3, 25%)` of live components without an explicit `allowMassArchive` flag, and reports it as a conflict.
3. **Adapter conformance suite** (§8.8) run against every adapter, including the fixture.

### 8.8 The conformance harness

The cheapest way to prove the boundary is to make a *second* adapter exist and be tested, without writing a second EDA parser:

```ts
// bom/adapters/fixture.ts — test-only
export class FixtureAdapter implements EdaAdapter {
  readonly id = 'fixture';
  readonly capabilities = { extractComponents: true, extractPositions: false, multiUnitCollapse: true,
    unitIsolation: true, dnp: true, excludeFromBom: true, customProperties: true, nativeIdentity: true } as const;
  constructor(private readonly file: string, private readonly identityPrefix = 'fix') {}
  async probe() { return true }
  async listDocuments() { return [{ id: this.file, revision: hashOfFile(this.file), role: 'schematic' }] }
  async extract() { /* read JSON, map to ExtractedComponent[] with adapterMetadata.identity = { gid: … } */ }
}
```

With it, every test in §14 that says "different adapter" becomes a fixture swap rather than an integration project. It also lets the suite run in CI without KiCad installed — which today is impossible for anything on the extraction path.

---

## 9. Design Reconciliation vs Procurement Matching

### 9.1 Two problems, deliberately separated

| | Design identity reconciliation | Procurement part matching |
|---|---|---|
| Question | "is this extracted component the one we already recorded?" | "which orderable part satisfies this requirement?" |
| Input | canonical attributes + optional adapter hints | canonical attributes + catalogue |
| Output | `componentId` binding or an unresolved entry | candidate list + prices/stock, then a purchase |
| Persistence | `BomComponent` + `unresolved[]` | `ProcurementItem.candidates/purchase` |
| Failure mode | ambiguity → review, never transfer | no match / out of stock → status |
| Owner | Workbench (`BomStore`) | hq-edge `BomMatchService` / local Huaqiu tools |
| Never sees | prices, suppliers, MOQ | designator history, EDA identifiers, bindings |

The separation matters because the two problems have *opposite* tolerance for error: a wrong identity binding silently moves a purchase to the wrong part (expensive, invisible), while a wrong candidate is rejected by a human before ordering (cheap, visible). They must not share a scores-and-thresholds mechanism, and the code must not let the matcher "fix" a binding.

### 9.2 Inputs the procurement matcher may use

```ts
export interface MatchRequestLine {
  readonly groupId: string;            // opaque; echoed back
  readonly value: string;              // raw, as designed
  readonly footprint: string;
  readonly description: string;
  readonly mpn?: string;
  readonly manufacturer?: string;
  readonly quantity: number;           // required qty incl. assembly qty
  readonly dnp: boolean;
}
```

Explicitly absent: `componentId` (matching does not need identity), `adapterMetadata` (forbidden), `designator` (a label, not a search key — though it may be included for display *outside* the request), and any sheet/path.

That is a strict subset of `hq.ir.schematic.v1` / `EdaBomRow {references, value, footprint, lib_id, description, properties}` — with one caveat: `EdaBomRow.lib_id` is an EDA-specific library identifier. For hq-edge compatibility it must be **optional** and, when present, treated as a hint. A neutral caller simply omits it. **[V]** for the field's existence (`hq-edge/platform/proto/hq/fab/v1/eda_bom.proto`).

### 9.3 The ordering gate

An order may be prepared only when every **placed** designator maps to a component that maps to a group with a confirmed purchase. Consequences:

* an `unresolved` binding whose component is *placed on the board* is a **blocker** (`UNRESOLVED_IDENTITY`), because we genuinely do not know which purchase belongs to it;
* an `unresolved` binding for a component that is **not placed** is a warning;
* an `unresolved` binding that was resolved by choosing "treat as new component" unblocks ordering with `status: Unquoted → must be purchased anyway`, i.e. it blocks on `UNCONFIRMED` instead.

This is why the review queue cannot be a side panel: it is on the critical path to buying.

### 9.4 hq-edge contract impact

| Need | Current | Change |
|---|---|---|
| neutral attributes | `EdaBomRow` already neutral except `lib_id` | make `lib_id` explicitly optional/diagnostic |
| candidate lists with offers | `MatchedBomRow` is `oneof match|error` | additive `repeated PartCandidate candidates` (as proposed in the earlier report §8.4) |
| quantity | absent | not a matching concern; stays in the order layer |
| identity | `reference_key = sha256(value|footprint|libId)` (`hq-edge/packages/artifacts/src/mapper/proto-to-db.ts:49`) | acceptable for hq-edge's own use, but **do not copy** — it hashes a mutable attribute triple and `lib_id` is EDA-specific; DSH's identity is minted (§4.3) |

The important outcome: hq-edge's matcher can be called with a fully neutral request. Nothing in `MatchBom` requires a KiCad identifier today. **[V]**

---

## 10. Persistence and Restoration Without EDA Access

### 10.1 The self-sufficiency requirement

> A persisted BOM must be readable, editable, exportable, matchable and orderable with **no** EDA installed, **no** access to the original project files, and **no** adapter metadata.

This is stronger than "survives restart" and it changes three things: the storage key, the export format, and the read path.

### 10.2 Project identity without KiCad

The earlier report keyed storage by `sha256(canonical .kicad_pro path)`. That is KiCad-specific. Three neutral options:

| Option | Definition | Pros | Cons |
|---|---|---|---|
| **A. Canonical project root path** (chosen) | `sha256(canonical dirname of the project marker))`, where the marker is adapter-reported | works for every EDA; no new files | a renamed directory loses the key |
| B. Marker file in the project (`.dsh/project.json` with a GUID) | stable across moves | **writes into the user's project** (the earlier report rejected this) |
| C. User-named project registry | fully explicit | a management burden, and the Workbench has no project list today |

**A**, plus a **relocation fallback** identical in spirit to what the project resolver already does (`context/resolve.ts:161,180`): the document stores `projectPath` and the adapter's `format`, and on a key miss the store may adopt a document from a remembered path only when exactly one candidate exists and the user confirms. This is the same "never guess" rule the resolver already enforces.

Note what option A does *not* need: the path to a `.kicad_pro`. It needs "the directory the adapter calls the project root", which for KiCad happens to be the `.kicad_pro`'s directory and for another EDA is whatever `probe()` returned.

### 10.3 Portable neutral export

Two exports, both adapter-free:

| Format | Content | Purpose |
|---|---|---|
| `bom.workbench.json` (schema 3) | the full `BomDocument` **minus** `adapterMetadata` | backup, transfer, support, tests |
| `bom.workbench.csv` | the 23-column contract already defined in `bom-contract.ts:13` | human review, vendor-free interchange |

Import rules: a JSON import with a different `projectId` is accepted only with an explicit `rekey` flag; components get **new** ids on import into a different project (never reuse ids across projects), while an import into the *same* project is a restore and keeps ids.

### 10.4 Degradation matrix

| Condition | Read | Edit | Match | Order | Notes |
|---|---|---|---|---|---|
| EDA present, adapter ok | ✓ | ✓ | ✓ | ✓ | normal |
| EDA present, adapter `incomplete` | ✓ | ✓ | ✓ | ✓ | archive disabled, banner |
| EDA absent | ✓ (document) | ✓ | ✓ | ✓ | `extracted: null` in UI as "design source unavailable" |
| Adapter metadata stripped (T-9) | ✓ | ✓ | ✓ | ✓ | identity from semantics only |
| Document corrupt | ✗ | ✗ | ✗ | ✗ | backup-and-skip per the domain spec (earlier report §7.3) |
| Project moved, key miss | ✓ after adopt | ✓ | ✓ | ✓ | relocation fallback |

Ordering without an EDA is legitimate when the order payload's positions come from a cached board export inside the snapshot (the earlier report stores `positionsCsv` in the snapshot, §14.3 there). That is the only way "order without EDA" makes sense, and it is why the snapshot stores bytes rather than a recipe.

### 10.5 Fingerprint without KiCad paths

```ts
export interface DesignFingerprintInput {
  readonly adapter: string;
  readonly documents: readonly { readonly id: string; readonly revision: string }[];
}
export function designFingerprint(input: DesignFingerprintInput): string {
  const sorted = [...input.documents].sort((a, b) => a.id.localeCompare(b.id));
  return sha256(JSON.stringify({ adapter: input.adapter, documents: sorted }));
}
```

Including `adapter` in the fingerprint is deliberate: switching adapters forces a reconcile even if nothing changed, because the two adapters may disagree about inclusion. The result of that reconcile is normally zero bindings changed — which is exactly test T-1.

---

## 11. Concurrency and Co-Editing Deltas

The earlier report's model (one `BomStore`, monotonic `revision`, `baseRevision` on every write, refusal rather than merge) is unchanged. What changes is the operation vocabulary and who may write what.

```ts
export type BomOp =
  | { kind: 'setAssemblyQty'; value: number }
  | { kind: 'setCandidates'; groupId: string; candidates: CandidateRecord[]; fingerprint: string }
  | { kind: 'selectCandidate'; groupId: string; manufacturerId: string; mpn: string }
  | { kind: 'confirmCandidate'; groupId: string }
  | { kind: 'rejectCandidate'; groupId: string; manufacturerId: string; mpn: string }
  | { kind: 'clearPurchase'; groupId: string }
  | { kind: 'setNote'; groupId: string; note: string }
  | { kind: 'addManualComponent'; attributes: DesignAttributes; purchase?: PurchaseSelection }
  | { kind: 'archiveComponent'; componentId: string }
  | { kind: 'unarchiveComponent'; componentId: string }
  | { kind: 'overrideAttribute'; componentId: string; field: keyof DesignAttributes; value: string }
  | { kind: 'bindComponent'; extractedKey: string; componentId: string }      // resolve a binding
  | { kind: 'acceptNewComponent'; extractedKey: string }                       // "this is new"
  | { kind: 'dismissUnresolved'; extractedKey: string };
```

| Op group | Design-owned? | Human | Agent |
|---|---|---|---|
| attributes (via adapter) | yes | ✗ (edit in EDA) | ✗ |
| `overrideAttribute` | no — an override layer on top | ✓ | ✓ (visible, attributable) |
| procurement ops | no | ✓ | ✓ except `confirmCandidate` |
| `bindComponent` | — | ✓ | **✓ proposal only**: an agent call lands as `proposed`, never applied |
| `acceptNewComponent`, `archiveComponent` | — | ✓ | ✓ |

The rule "agent may propose bindings but not establish them" is the identity analogue of "agent may propose a purchase but not confirm it": both prevent an LLM from irreversibly rewriting what the company is buying.

`unresolved` presence is part of every read result, so an agent cannot act as if the BOM were complete.

---

## 12. Migration

### 12.1 From today's implementation

| Step | Action |
|---|---|
| 1 | Read the legacy `<sch>.hq-bom.json` (schema 1, `validSnapshot()` at `bom-snapshot.ts:71`) |
| 2 | For each legacy line: split its `references` into individual designators; mint one `BomComponent` per designator with the line's value/footprint/dnp/fields |
| 3 | Convert the line's `candidates`/`selection` into one `ProcurementItem` over those components |
| 4 | Run reconciliation against a fresh extraction. Because every migrated component carries an exact designator, this is **tier 1 by construction**, so bindings are stable and no purchase is at risk |
| 5 | Lines that no longer exist in the design become archived components with their item retained |
| 6 | Record `migratedFrom: 'hq-bom.json@<version>'` in the document for support |

No dual-write. The legacy file is read once and never written again (the earlier report §7.5 rule).

### 12.2 If the earlier report's UUID design was already implemented

Nothing is. If it had been, the migration is mechanical: drop `ComponentRef.symbolUuid/sheetPath` from the identity path and move them into `adapterMetadata.identity`; keep `lineId` as `procurementItemId`; re-run reconciliation (which will rebind on exact designators, i.e. tier 1). The persistence key changes once.

### 12.3 What must be deleted, not adapted

* `bom-snapshot.ts` `signature()`/`restoreRows()`/`restoreMatches()` (already slated for deletion in the earlier report).
* `bom-rows.ts` `rowKey()` as an identity — it becomes a React render key only.
* any code that maps `BomRecord.references` to a purchase at the row level.

---

## 13. Roadmap

| Phase | Scope | Files | Exit criteria |
|---|---|---|---|
| **P1 — Boundary** | `EdaAdapter` interface, `kicad.cli` + `kicad.proto` + `fixture` adapters, conformance suite | `bom/adapter.ts`, `bom/adapters/*`, no UI change | T-1 green with two adapters; lint ban in place; `src/bom/**` (non-adapter) imports no KiCad type |
| **P2 — Identity model** | `BomComponent`/`ProcurementItem`/`BomDocument`, minted ids, legacy import | `bom/model.ts`, `bom/document.ts`, `bom/legacy.ts`, `bom/store.ts` | T-3, T-5, T-6, T-9 green; a project reopens with identical ids |
| **P3 — Reconciliation** | fingerprint, tiers, mutual-best, `unresolved`, mass-archive guard | `bom/fingerprint.ts`, `bom/reconcile.ts` | T-2, T-4, T-5, T-10 green; T-12 calibration recorded |
| **P4 — Grouping** | group key, rebuild, item binding + inheritance, history | `bom/group.ts` | T-7, T-8 green |
| **P5 — Co-editing + order gate** | new ops, tool updates, `UNRESOLVED_IDENTITY` blocker | `bom/tools.ts`, `bom/validate.ts` | T-11 green; an unresolved placed component blocks an order |
| **P6 — Optional** | `eda.host` adapter, `hardware-artifacts` format indirection | `bom/adapters/eda-host.ts`, `artifacts/service.ts` | `eda.host` passes the same conformance suite |

P1-P2 are safe to ship without user-visible change (the document is written but the UI still renders from the adapter until P3). That staging is what keeps this from being a big-bang rewrite.

---

## 14. Acceptance Tests

Every test in the task's §8 is mapped below to a concrete assertion and fixture. "Fixture adapter" means §8.8; "KiCad fixture project" means a small repository fixture with two sheets, a multi-unit op-amp, one DNP part and one excluded part.

| id | Task requirement | Test | Assertion |
|---|---|---|---|
| **T-1** | equivalent BOMs from different adapters → equivalent canonical repr | extract the same design with `kicad.cli`, `kicad.proto` and a `fixture` adapter encoding the same data | component sets equal on `{designator, value, footprint, description, mpn, manufacturer, dnp, qtyPerAssembly}`; differences only in `adapterMetadata` |
| **T-2** | different native UUIDs / sheet paths / regeneration do not affect identity | extract, then re-extract with a fixture whose `identity.gid` values are all different and whose document ids changed | every component keeps its `componentId`; every purchase stays confirmed; zero `unresolved` |
| **T-3** | restore and operate | write document, restart the host process, read | identical document; `revision` unchanged by a no-op reconcile |
| **T-4** | description change preserves identity | change only `description` on 10 components (and empty it on 5) | all bound by tier 2; no purchase loss; evidence contains `description-differs`/`description-missing` |
| **T-5** | designator change does not destroy identity | rename `R3→R30` (value/footprint unchanged) in a project with 3 distinct resistors | the purchased component is proposed (tier 5/6) not silently rebound; `componentId` of the original untouched; after confirmation the item still exists |
| **T-6** | delete + re-add | delete `R7`, reconcile, add an identical `R7`, reconcile | old component archived with its item; new `componentId`; the old purchase is **not** attached to the new component |
| **T-7** | grouping invariants | fuzz: random add/remove/attribute changes, 200 iterations | §7.4 invariants 1,2,5 hold on every iteration; recomputing groups from components equals the stored groups |
| **T-8** | split/merge preserve identity and history | one group of 6 → split into 2 groups of 3 → merge back | component ids unchanged throughout; items have `inheritedFrom` lineage; no new item is `confirmed`; merge-back restores the original item id |
| **T-9** | operate without EDA-specific identifiers | delete every `adapterMetadata` from the document and disable the adapter, then read/edit/match/export | all operations succeed; ids unchanged; export identical to before (metadata is not exported) |
| **T-10** | identical components do not silently merge | 20 identical `10k 0603` resistors, one renamed; also two persisted components with the same strong key | zero auto-binds for the ambiguous set; two `unresolved` entries for the duplicate persisted pair; no quantity summation |
| **T-11** | ordering payload equality (carried over) | prepare an order through the UI route and through the agent tool | identical `assemblyBomHash`; and a placed `unresolved` component yields `UNRESOLVED_IDENTITY` |
| **T-12** | calibration | a corpus of 20 real projects × known edit scripts (rename batch, library migration, value tweak) | precision ≥ 0.995 on auto-binds (a wrong auto-bind is the only unacceptable error), recall ≥ 0.85; the review queue size per typical session ≤ 5 |

T-12 is the one that decides whether this design is usable rather than merely correct. Auto-bind precision must be near-perfect because a false positive moves money; recall can be mediocre because the review queue exists. That asymmetry should drive every threshold in §6.3.

---

## 15. Risks and Open Questions

### 15.1 Open questions

| id | Question | Why it matters | How to settle |
|---|---|---|---|
| Q1 | Are designators unique project-wide in every EDA the product intends to support? | if not, the duplicate rule (§6.6) fires often and the review queue becomes noisy | survey Altium/Eagle/OrCAD annotation models; decide whether adapters may supply a scoped designator (`SHEET/R1`) — note that a scoped form would violate "different sheet paths must not affect reconciliation", so it may only be a *display* form |
| Q2 | Does `kicad.proto` (parser) agree with `kicad.cli` on inclusion for `exclude_from_bom` footprints? | T-1 requires equality; a systematic difference makes one adapter permanently wrong | fixture project with all four `in_bom`/`exclude_from_bom`/`dnp` combinations |
| Q3 | May the Workbench write a project marker file? | option B in §10.2 would remove the move fragility | product decision |
| Q4 | Is `eda.host` ever a *primary* source, or always a cross-check? | determines whether positions/DNP must be added to the neutral netlist contract | depends on whether non-KiCad hosts ship |
| Q5 | What is "the same part" across a library migration that changes both footprint and value (`0603`→`0402`, `10k`→`10k 1%`)? | tier 2c will produce many review items during such a migration | measure on a real migration; consider a batch "migrate all R_0603→R_0402" review action |
| Q6 | Should `overrideAttribute` exist at all? | an override is a fork of design truth; it is useful for library bugs but can hide them | start without it; add only if a real case appears (it is in §11 as a warning) |
| Q7 | Are `properties` comparable across EDAs (same key, different meaning)? | property-based evidence (+0.04/−0.15) could mislead | restrict property evidence to an explicit allowlist of well-known keys (`Tolerance`, `Voltage`, `Power`, `Dielectric`) |

### 15.2 Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Review-queue fatigue: users click "accept" without reading | **high** | high — it defeats the whole safety model | keep the queue small (T-12), show evidence inline, make bulk actions explicit about what they confirm, never auto-accept on a timer |
| Semantic matching is confidently wrong on a rename batch | medium | high | auto-bind threshold 0.95 with a 0.08 gap and mutual-best; T-12 precision gate |
| A transient parse failure archives half the BOM | medium | high | `incomplete` short-circuits archival; mass-archive guard (§8.7) |
| Value case/space normalization merges `1M` and `1m` | low (if the rule is followed) | severe | explicit vector test in Appendix A; code review checklist |
| The adapter boundary erodes back into the domain | **high** (over months) | medium | import ban + conformance suite in CI |
| Two adapters disagree, so the BOM oscillates every reconcile | medium | medium | fingerprint includes the adapter; a switch forces one reconcile; oscillation tests in T-7 |
| Procurement items proliferate (one per grouping change) | medium | low-medium | item reuse rules (§7.3), history capped, archived items pruned after N revisions |

---

## 16. Decision Register

| Concern | Current | Problem | Proposed | Alternatives rejected | Trade-off | Source |
|---|---|---|---|---|---|---|
| **Identity source** | none (rows keyed by designators) | no identity at all | Workbench-minted `componentId`, uuids | EDA native ids (forbidden as requirement); attribute hash (mutates) | a rename can be ambiguous | §4.3 |
| **Native ids** | n/a | — | `adapterMetadata.identity`, namespaced, optional, accelerator only | required (breaks neutrality); ignored (loses free precision) | one more field to plumb | §4.2, §6.6 |
| **Fingerprint** | none | — | two typed keys (strong/weak), no unit conversion, no case folding of values | single hash string (invites map misuse); aggressive normalization (merges `1M`/`1m`) | more manual review on library migrations | §5 |
| **Reconciliation** | full re-export, restore by content signature | a rename destroys the purchase | per-component tiered scoring + evidence + mutual-best + review queue | uuid diff (EDA-bound); fuzzy row matching (silent mis-assignment) | review queue is real work for users | §6 |
| **Ambiguity** | silently dropped (`restoreMatches` → `{}`) | invisible loss | persisted `unresolved[]`, blocks ordering when placed | auto-pick best (dangerous); drop (current) | ordering can be blocked | §6.7, §9.3 |
| **Grouping** | `groupBomRows` over CSV | EDA-flavoured, re-derived per export | derived from components; group key on value/footprint/requirement/dnp | store membership on components (50 copies of a decision) | needs a rebuild step | §7 |
| **Procurement storage** | on the row in the saved file | row identity is unstable | `ProcurementItem` with lineage + events; confirmation scoped to a member set | purchase per component (duplication); per group key (key mutates) | items multiply on splits (bounded by reuse) | §4.4, §7.3 |
| **Adapter boundary** | none (`ProjectModel` is KiCad-typed) | violates the principle at the only extraction point | `EdaAdapter` + 4 implementations + conformance suite | rewrite `ProjectModel` (breaks the viewer); keep `kicad-cli` only (no second source) | one new module tree | §8 |
| **Project key** | `sha256(.kicad_pro)` | EDA-specific | `sha256(canonical project root)` + relocation fallback | marker file (writes to the user's project); registry (new UX) | a directory rename needs adoption | §10.2 |
| **Offline operation** | impossible (BOM derives from files) | cannot work without the EDA | document self-sufficient; `adapterMetadata` stripped; portable JSON/CSV | require the project (current) | staleness must be displayed | §10 |
| **Matching inputs** | KiCad property aliases in the host | EDA-specific leakage into procurement | `MatchRequestLine` neutral subset; `lib_id` optional | pass the whole row (leaks) | one mapping layer | §9.2 |
| **Agent authority** | none today | — | agent may propose bindings/purchases, never confirm | agent may confirm (irreversible commercial action) | more human clicks | §11 |

---

## 17. Final Recommendations

### 17.1 In one paragraph

Make the *extraction* boundary neutral, not the whole application: introduce `EdaAdapter` yielding `ExtractedComponent[]` with no EDA identifier in the type, wrap the three existing sources (`kicad-cli`, the KiCad parser, the hq-edge netlist) and add a fixture adapter so the neutrality is tested rather than asserted. Give every component a Workbench-minted `componentId` and every purchasable decision a `ProcurementItem` with lineage. Reconcile per component with the six specified tiers plus two additions for value-only and designator-only continuity, score with evidence, auto-bind only at very high confidence with a clear gap and mutual-best, and put everything else in a persisted review queue that blocks ordering when the component is placed. Rebuild groups from components afterwards, binding them to procurement items and inheriting — never confirming — a parent's purchase. Keep the previous report's persistence, concurrency and ordering design, replacing only the identity type and the storage key.

### 17.2 Boundaries a reviewer should refuse

* a KiCad type, path, or id anywhere in `src/bom/**` outside `bom/adapters/kicad-*`;
* any identity derived from value/footprint/description/designator;
* an `unresolved` entry that is auto-resolved by a timer, a heuristic, or "the only candidate left";
* a purchase transferred to a differently-shaped group without re-confirmation;
* a BOM that cannot be opened, edited, matched or exported with the EDA absent;
* a second scoring mechanism inside the procurement matcher (it answers a different question);
* writing into the user's project directory.

### 17.3 First commits, in order

1. `bom/model.ts` + `bom/adapter.ts` (types only, no behaviour).
2. `FixtureAdapter` + conformance test file (produces a failing suite that defines the contract).
3. `kicad.proto` adapter passing the suite (`incomplete`, units, DNP, exclusion).
4. `kicad.cli` adapter passing the same suite — T-1 becomes meaningful.
5. In-memory document + ids + legacy import (no persistence yet), T-3/T-5/T-6/T-9 green.
6. Persistence, then reconcile, then grouping, then the order gate.

Steps 1-4 are the ones that discharge the task's architectural requirement; steps 5-6 are the ones that make it useful. If only 1-4 shipped, the claim "KiCad is an adapter" would be demonstrable and the remaining work would be ordinary feature development rather than an architectural risk.

---

## Appendix A — Normalization Test Vectors

Each row is a unit test: `normalize(field, left)` vs `right` → expected relation.

| Field | Left | Right | Expected |
|---|---|---|---|
| value | `10k` | `10K` | **not equal** (case preserved) |
| value | `1M` | `1m` | **not equal** (mega vs milli) |
| value | `10 k` | `10k` | **not equal** (internal space significant) |
| value | ` 10k ` | `10k` | equal |
| value | `0.1uF` | `100nF` | **not equal** (no unit conversion) |
| value | `4k7` | `4.7k` | **not equal** (same part in practice; not provably equal) |
| value | `2−2k` (U+2212) | `2-2k` | equal (dash unification) |
| footprint | `Resistor_SMD:R_0603_1608Metric` | `R_0603_1608Metric` | equal (last segment) |
| footprint | `R_0603_1608Metric` | `r_0603_1608metric` | equal (case-folded comparison) |
| footprint | `0603` | `R_0603` | **not strong-equal**; weak-equal with `_` stripped → cap 0.85 |
| footprint | `0603` | `0603_1608Metric` | **not equal** (no suffix stripping) |
| designator | `R1, R2` | `R2,R1` | equal as sets |
| designator | `R1` | `R01` | **not equal** (no zero padding) |
| designator | `r1` | `R1` | equal (uppercased) |
| designator | `R1,R1` | `R1` | equal after dedupe |
| designator | `R2,R10` | `R10,R2` | equal; natural sort yields `R2 < R10` for display only |
| description | `` (empty) | `` (empty) | **no evidence** (not equal, not different) |
| description | `10k 1% 0603` | `10k  1%   0603` | equal (whitespace collapsed) |
| mpn | `ne555p` | `NE555P` | equal |
| mpn | `LM317` | `LM-317` | **not equal** (separators significant) |
| manufacturer | `Texas Instruments` | `texas instruments` | equal for comparison, stored verbatim |

## Appendix B — Worked Example: the Rename Batch

Project: 20 × `10k` `0603` resistors `R1..R20`, each already confirmed against `RC0603FR-0710KL`. The user renames `R1..R5` to `R101..R105` (KiCad re-annotation).

| Step | Result |
|---|---|
| Extraction | 20 components, designators `R6..R20, R101..R105` |
| Persisted | 20 components, `R1..R20` |
| Candidates for `R101` | tier 6 (value+footprint) against all 20 → 0.55 each; modifiers: description equal (+0.03) → 0.58; `properties` conflict none |
| Mutual best | ambiguous by construction: 5 extracted × 15 persisted with identical scores; the top-5 gap is 0.00 |
| Outcome | 5 `unresolved` entries, each with 15 candidates and `reason: 'ambiguous'`; 15 components bind by tier 2 |
| Purchases | 15 preserved; 5 items pending review (their old components' items untouched) |
| User action | bulk action "these are the same part, keep the existing per-line purchases" → 5 bindings established, items re-attached by membership |
| Ordering | blocked until the 5 are resolved, because they are placed |

This is the intended behaviour: the system refuses to guess, states exactly why, and makes the correct fix one gesture.

## Appendix C — Adapter Conformance Checklist

An adapter may not ship unless all of these pass:

1. `probe()` is cheap (< 50 ms) and never throws for an unsupported project.
2. `extract()` never throws for a valid project; failures are `warnings` + `incomplete`.
3. Components carry `designator`, `value`, `footprint`, `description`, `dnp`, `qtyPerAssembly`; `mpn`/`manufacturer` when the design has them.
4. No EDA identifier appears outside `adapterMetadata`.
5. Declared `capabilities` match observed behaviour (a test compares the flags against fixture results).
6. `documents[].revision` changes when a file changes and is stable when it does not.
7. Repeated `extract()` on an unchanged project yields a byte-identical neutral component list (deterministic ordering).
8. Multi-unit parts collapse to one component; the unit count is preserved in `properties` if the adapter claims `unitIsolation`.
9. Excluded parts are absent; DNP parts are present with `dnp: true`.
10. The fixture adapter and this adapter produce the same canonical output for the same logical design (T-1).


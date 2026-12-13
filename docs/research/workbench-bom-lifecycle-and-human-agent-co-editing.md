# Workbench BOM Lifecycle, Human–Agent Co-Editing, and Unified PCBA Procurement

**Status:** research and specification only. Nothing in this document is implemented.
**Entry points since changed:** this document describes `hardware_place_smt_order`, `POST /api/v1/hardware/order/smt`, and `service.placeOrder({kind:'smt'})` exporting its own BOM as the assembly order path. That duplicate path was removed — `hardware_place_smt_order` and the `/order/smt` route no longer exist, and `placeOrder({kind:'smt'})` rejects a request without a prepared `assembly`. The only PCBA entry is now the Workbench BOM (`prepare-order` → `submit-order`, tools `bom_prepare_order` / `bom_submit_order`), used by both the Workbench panel and the hardware-engineering order card. See §10.3 of `docs/tasks/workbench-bom-and-co-editing.md`.
**Partially superseded:** the component-identity decision in §4.4/§5.3 (`symbolUuid + sheetPath`) is withdrawn. The canonical BOM must be EDA-neutral; see `docs/research/eda-bom-id-and-semantic-reconciliation.md`. Everything else here — lifecycle, persistence, concurrency, co-editing, ordering — remains current, with §7.2's storage key adjusted there (§10.2).
**Repositories investigated:** `/Users/admin/code/dsh-pcb-eda` (primary), `/Users/admin/code/hq-edge` (reference).
**Audience:** an engineer or coding LLM that must implement the target architecture without repeating this investigation.

---

## Evidence conventions

Every material claim below carries one of three markers:

| Marker | Meaning |
|---|---|
| **[V]** | Verified in source. The cited symbol was read; the statement describes code as it exists at the cited location. |
| **[I]** | Inference. Derived from verified code plus a documented platform behaviour (KiCad, HTTP, SQLite), but not itself observable in this repository. |
| **[?]** | Open question. The code does not answer it, and the answer changes the design. Collected in §17. |

Path citations use `path:line` — `symbol()` and are relative to `/Users/admin/code/dsh-pcb-eda` unless the path starts with `hq-edge/`.

---

## 1. Executive Summary

The current BOM story in `dsh-pcb-eda` is **not one BOM with two editors**. It is **four independent BOM producers**, only one of which persists procurement decisions:

1. **Workbench BOM.** `dsh-engineering-workbench` mounts the Manufacture view, runs `kicad-cli sch export bom` with a custom field list, groups the rows in JavaScript, matches parts against the Huaqiu catalogue from the renderer, and saves the result — including candidates, selections and free-form manual rows — to a sibling file `<root>.kicad_sch.hq-bom.json`. **[V]** This is the only BOM that survives a restart with procurement data attached.
2. **`hardware_bom`.** The agent-facing tool exports the same schematic a second time, through a *different* code path (`hardware-artifacts` `exportBom`), with its own content-addressed cache and no procurement fields at all. **[V]**
3. **PCBA order BOM.** `service.fabricate()` runs `kicad-cli pcb export pos` plus a *third* `exportBom`, joins positions to BOM rows, and writes the vendor's `序号,型号,规格参数,封装,品牌,位号,单机用量` CSV that is uploaded to `saveDfmTmpOrder`. **[V]** None of the Workbench's matching, candidate selection, manual rows, or consolidated quantities reaches this file.
4. **KiCad's own BOM.** The `dsh-tool-quote` tools `place_pcb_order` / `place_smt_order` forward to `hq-edge /api/v1/quote/place/{pcb,smt}`, which is a pure RPC to `QuoteService.PlaceSmtOrder` → KiCad's `ACTIONS::placeOrderForSMT`; KiCad builds its own BOM/positions in-process. **[V]**

The human and the agent therefore already share an *order* path (both `hardware_place_smt_order` and the order panel call the same `service.placeOrder` **[V]**), but that shared path deliberately ignores the Workbench BOM. The invariant "one project → one canonical BOM → one order payload" fails not between human and agent, but between **the design-facing BOM the user edits** and **every BOM that is actually purchased**.

Three structural findings drive the recommendation:

* **Persistence identity is the weakest link.** The saved BOM is re-attached to a freshly exported row set by a JSON signature over `[manual, sorted references, quantity, value, footprint, dnp, sorted fields]` (`bom-snapshot.ts:30` — `signature()`). A pure reference rename (say `R1,R2` → `R1,R3`) discards that line's candidates and selection. `<schematic>.hq-bom.json` is also keyed by the *schematic file path*, while the panel's row identity is `rowKey()` = joined references (`bom-rows.ts:25`), and the order path keys by position designator. There is no shared component identity anywhere. **[V]**
* **hq-edge already solved the hard part and it can be reused.** `@hqedge/artifacts` persists a matched BOM in a **project-scoped SQLite database** at `<projectRoot>/.hq/<designKey>/edge.db` (`hq-edge/packages/artifacts/src/db/connection.ts:145-146`), with a **stable reference key** (`sha256(value|footprint|libId)`, `hq-edge/packages/artifacts/src/mapper/proto-to-db.ts:49`), **override columns that survive re-matching** (`matched-bom.repository.ts:48-104`), **soft delete**, **dirty-row tracking**, and an HTTP surface for row patches (`project.ts:1218`). Its shape — not its internal storage — is the model to copy. **[V]**
* **The Workbench already parses the whole schematic with a typed proto that carries symbol UUIDs.** `useProjectModel` builds a `ProjectModel` from `@huaqiu/kicad-sexpr-parser` (`ecad/adapters/project-model.ts`, `ecad/kicad-parse.ts`), and `I_SchematicSymbol` exposes `uuid`, `lib_id`, `unit`, `in_bom`, `on_board`, `dnp`, `properties[]`, and per-project instance references. **[V]** That UUID is the durable component identity the current design lacks, and it is available without running `kicad-cli` at all.

The recommended target is therefore:

> **One project key (canonical `.kicad_pro` path) → one persisted BOM document in the plugin's existing `storageDomain` facility, whose rows are keyed by KiCad symbol UUID and whose procurement fields are individually attributed → one host-side `BomStore` mutated by both a web route and an agent tool → one `prepareOrder`/`submitOrder` pair whose immutable snapshot is the only thing `hardware-artifacts` may upload.**

`kicad-cli` keeps a legitimate role: it remains the authoritative *inclusion* judge (what KiCad itself would put in a BOM) and the position exporter. It stops being a BOM source for ordering.

---

## 2. Existing Architecture and Implementation Inventory

### 2.1 Where each piece of state actually lives

| State | Owner | Location | Survives restart? |
|---|---|---|---|
| Active project (per session) | Session log event `engineering/project-selected` | `context/events.ts:26` | yes — folded from the session log **[V]** |
| Active project (per workspace) | `storageDomain` domain `engineering_project_context` | `context/preference.ts:38,59` | yes **[V]** |
| Discovered projects | `hardware-artifacts` `discover()` | `hardware-artifacts/src/service.ts` | recomputed each call **[V]** |
| BOM rows | `kicad-cli` output, in React state | `Manufacture.tsx:22` `lines` | **no** **[V]** |
| Matching candidates / selection | React state `matches` | `Manufacture.tsx:28` | only via explicit Save **[V]** |
| Saved BOM | `<root>.kicad_sch.hq-bom.json` | `manufacturing-host.mjs:132` | yes **[V]** |
| Agent BOM view | `hardware-artifacts` `bomCache` (memory) | `service.ts:1549-1553` | no **[V]** |
| Order payload BOM | transient string in `fabricate()` | `service.ts:1717-1720` | no **[V]** |
| hq-edge matched BOM | per-project SQLite | `hq-edge/…/connection.ts:146` | yes **[V]** |

There is no place in `dsh-pcb-eda` where a BOM row has an identity that outlives a single mount except the JSON signature described above.

### 2.2 Workbench BOM module inventory

| File | Role | Key symbols |
|---|---|---|
| `packages/dsh-engineering-workbench/src/Manufacture.tsx` | The only BOM screen. Owns rows, matches, quantity, dirty/saved state. | `Manufacture()` (`:19`), load effect (`:37`), matching workers (`:76`), `edit()` (`:136`), `add()` (`:131`), `nominate()` (`:153`), `choose()` (`:159`), `save()` (`:163`) |
| `…/src/bom-csv.ts` | CSV reader + the grouping rule. | `parseCsv()` (`:4`), `groupBomRows()` (`:60`) |
| `…/src/bom-rows.ts` | Row helpers: field aliases, MPN/manufacturer lookup, row keys. | `mpnFields` (`:8`), `rowKey()` (`:25`), `demandFor()` (`:33`) |
| `…/src/bom-snapshot.ts` | Saved-document schema, restore by signature, validator. | `snapshotLines()` (`:21`), `signature()` (`:30`), `restoreRows()` (`:34`), `restoreMatches()` (`:43`), `validSnapshot()` (`:71`) |
| `…/src/bom-contract.ts` | Canonical 23 headers, `ProcurementStatus`, the single status decision. | `BOM_HEADERS` (`:13`), `csvStatus()` (`:83`), `rowState()` (`:96`) |
| `…/src/bom-export.ts` | Contract-shaped CSV export. | `bomCsv()` (`:17`), `downloadBom()` (`:38`) |
| `…/src/procurement.ts` | Search, candidate shape, price tiers, basket consolidation, host RPC. | `Candidate`/`Offer` (`:6-16`), `searchTerm()` (`:18`), `matchRow()` (`:25`), `bestOffer()` (`:33`), `basket()` (`:48`), `manufacturingRequest()` (`:70`), `readManufacturingBom()` (`:83`) |
| `…/src/BomGrid.tsx` | The grid: groups, filters, inline edit, confirm. | `BomGrid()` (`:50`) |
| `…/src/BomDialogs.tsx` | Add part, edit references/material, search part. | `AddPartForm()` (`:73`), `EditPartDialog()` (`:117`), `SearchPartDialog()` (`:164`) |
| `…/src/manufacturing-host.mjs` | Host half: `/manufacture` route, `kicad-cli` export, part search, BOM save. | `exportText()` (`:66`), `searchOffers()` (`:82`), `manufacture()` (`:108`), `readSavedBom()` (`:40`), `saveBom()` (`:48`) |
| `…/src/tool.mjs` | The **only** agent tool this package registers. | navigation only (`:9`) |

### 2.3 Order-path inventory

| Layer | File | Symbol |
|---|---|---|
| Workbench button | `packages/dsh-engineering-workbench/src/Manufacture.tsx:180` | `order` prop ← `Workbench.tsx:249` `order()` |
| Hand-off | `packages/dsh-engineering-workbench/src/Workbench.tsx:251` | `open(session,'hardware-engineering',{destination:'order',…})` |
| Order panel | `packages/dsh-hardware-ui/src/client/order.tsx`, `place-order.tsx:150` | `order('pcba', project)` |
| Transport | `packages/dsh-hardware-ui/src/client/transport.ts:150,230,272` | `loadBom()`, `prepareFabrication()`, `placeOrder()` |
| Routes | `packages/hardware-artifacts/src/routes.ts:306,335,377` | `/order/pcb`, `/order/smt`, `/bom` |
| Service | `packages/hardware-artifacts/src/service.ts:1536,1644,1800` | `exportBom()`, `fabricate()`, `placeOrder()` |
| Vendor CSV | `packages/hardware-artifacts/src/order.ts:646,680` | `orderBomRows()`, `orderBomCsv()` |
| Agent tools | `packages/hardware-artifacts/src/tools.ts:303,537,592` | `hardware_bom`, `hardware_place_pcb_order`, `hardware_place_smt_order` |
| Second agent path | `packages/dsh-tool-quote/src/tools.ts:292,324` | `place_pcb_order`, `place_smt_order` → hq-edge → KiCad |

### 2.4 hq-edge matching inventory

| Layer | Location | Symbol |
|---|---|---|
| Contract | `hq-edge/platform/proto/hq/fab/v1/eda_bom.proto`, `matched_bom.proto`, `bom_match.proto`, `get_eda_bom.proto` | `EdaBom`, `EdaBomRow`, `MatchedBom`, `MatchedBomRow`, `PartMatch`, `MatchError`, `MatchStatus`, `BomMatchService`, `EdaBomService` |
| gRPC client to the EDA host | `hq-edge/apps/server/src/grpc/clients.ts:64` | `cppEdaBomClient` |
| Match route (pipeline) | `hq-edge/apps/server/src/routes/pipeline.ts:47` | `POST /api/v1/pipeline/match` |
| Match route (project) | `hq-edge/apps/server/src/routes/project.ts:364` | `POST /api/v1/project/:id/match` |
| Persistence facade | `hq-edge/packages/artifacts/src/services/project-artifact-service.ts` | `putMatchedBom()`, `reconcileEdaBom()`, `patchBomRow()`, `getMatchedBomView()` |
| Repository | `hq-edge/packages/artifacts/src/repositories/matched-bom.repository.ts` | `syncMatchedBom()` (`:48`), `reconcileEdaBom()` (`:106`), `patchRow()` (`:313`) |
| Identity | `hq-edge/packages/artifacts/src/identity.ts:41,63`; `…/mapper/proto-to-db.ts:49` | `normalizeProjectId()`, `designKey()`, `computeReferenceKey()` |
| Override HTTP | `hq-edge/apps/server/src/routes/project.ts:1110,1150,1218,1240,1259` | GET bom, reconcile, PATCH row, DELETE row, restore |
| Agent tool | `hq-edge/apps/server/dsh-plugins/erc/lib/index.js:408` | `match_bom` → `POST /api/v1/pipeline/match` |

---

## 3. Current BOM Lifecycle

### 3.1 Sequence as implemented

```mermaid
sequenceDiagram
    autonumber
    participant U as User
    participant WB as Workbench panel (renderer)
    participant H as Workbench host<br/>manufacturing-host.mjs
    participant CLI as kicad-cli
    participant FS as <sch>.hq-bom.json
    participant HQ as Huaqiu part tools

    U->>WB: opens Manufacture view
    WB->>WB: readProjectContext(session, cwd)
    WB->>H: POST /manufacture {operation:'bom', path: sheet}
    H->>CLI: sch export bom --fields Reference,Value,Footprint,QUANTITY,DNP,MPN,…
    CLI-->>H: export.csv
    H->>H: parseCsv() → groupBomRows()
    H->>FS: readSavedBom()
    FS-->>H: SavedBom | null | error
    H-->>WB: {rows, saved, warning}
    WB->>WB: restoreRows() by signature
    WB->>WB: restoreMatches() by signature
    Note over WB: dirty = true when signatures do not all match
    U->>WB: clicks "Query Huaqiu prices"
    WB->>H: POST /manufacture {operation:'parts', query}  (2 workers)
    H->>HQ: search_hqsch_parts + get_hqsch_supply_chain
    HQ-->>WB: candidates[] (offers, price breaks, stock, MOQ)
    WB->>WB: matchRow() picks an exact single hit → selected
    U->>WB: confirms / searches / edits / adds a row
    WB->>WB: mutate React state, dirty = true
    U->>WB: clicks "Save BOM"
    WB->>H: POST /manufacture {operation:'save-bom', version, snapshot}
    H->>FS: temp write + rename (expectedVersion check)
    H-->>WB: {version, savedAt}
```

### 3.2 Answers to the required questions (§3.1 of the task)

1. **How is the active project identified?** By a canonical absolute path to the `.kicad_pro` (`ProjectContextView.projectPath`, `context/contract.ts:88`), resolved by `resolveProjectContext()` (`context/resolve.ts:103`) from, in order: an explicit selection, the session's log binding, the workspace default, or the single discovered project. The path is the identity; there is no project id, no hash, and no registry record in this repository. **[V]**
2. **When is the BOM initialized?** Only when the Manufacture view mounts and a schematic path exists — `Manufacture.tsx:37-62`, keyed on `[path, cwd, session, boardKey]`. Opening a project, switching to Design, or viewing Review does **not** initialize a BOM. **[V]**
3. **Which extraction mechanism?** `kicad-cli sch export bom` through the host (`manufacturing-host.mjs:66-80`), *not* the in-repo schematic parser. A second, fallback backend exists: when the `/manufacture` route answers 404, `readManufacturingBom()` calls `loadBom()` against `hardware-artifacts`'s `POST /api/v1/hardware/bom` (`procurement.ts:83-92`), which runs its own `kicad-cli` invocation with a different field set. **[V]**
4. **Which schematic files contribute?** Exactly one file — the path the panel passes, which is the *currently selected sheet* (`Workbench.tsx:159` `sheetPath`, defaulting to `project.rootSheet`). `kicad-cli` itself expands the hierarchy from that root; the panel does not pass the project. **[V]** Consequence: if the user has selected a child sheet in the file selector, the Manufacture tab exports that child sheet alone. [?] whether that is intended — the panel does not distinguish root from child when it loads the BOM.
5. **How are attributes extracted?** Via a custom `--fields` list (`manufacturing-host.mjs:73`): `Reference,Value,Footprint,QUANTITY,DNP` plus `MPN, Mpn, Manufacturer Part Number, 制造商料号, 型号, Manufacturer, 品牌, Description, 描述, Huaqiu PN, 华秋料号` (`:27`). Every column that is not reference/quantity/value/footprint/DNP lands in an untyped `fields: Record<string,string>` (`bom-csv.ts:78-83`). **[V]**
6. **How are grouped components represented?** `BomRecord { references, quantity, value, footprint, dnp, fields }` (`dsh-hardware-ui/src/client/transport.ts:132`); the Workbench extends it with `manual?: true` and `source?: BomRecord` (`bom-rows.ts:3-6`). **[V]**
7. **What is the grouping key?** `JSON([value, footprint, dnp, sorted extra fields])` (`bom-csv.ts:86-91`). Group quantity is the number of references in the group. **[V]**
8. **DNP / excluded / multi-unit?** DNP is a column, normalised by `/^(1|true|yes|dnp|x)$/i` (`bom-csv.ts:85`). Exclusion (`in_bom no`) is applied by `kicad-cli` before we see rows; the Workbench never sees an excluded symbol. **[I]** Multi-unit symbols arrive as one reference inside one group; units are invisible, so a 4-unit op-amp whose units carry different values would split, and one that shares a value merges. **[V]** for the absence of unit data; **[I]** for the consequence.
9. **Regenerated on project change?** Yes — a full re-export on every change of `path`/`cwd`/`session`/`boardKey`; there is no incremental path (`Manufacture.tsx:37-62`). **[V]**
10. **How are manual edits represented and persisted?** In memory as `BomLine` with `source` (the pristine design row) or `manual: true`; persisted only on Save, inside the `lines[]` array of the snapshot (`snapshotLines()`, `bom-snapshot.ts:21`). **[V]**
11. **Design vs procurement split?** Not in the type system. Design fields and procurement fields live in the same flat row plus a side table (`MatchTable`), and the exported CSV interleaves them. **[V]**
12. **Switching / reopening / closing?** Switching project re-mounts `Project` with `key={active.path}` (`Workbench.tsx:126`), discarding all in-memory BOM state. Reopening re-exports and re-attaches the saved document by signature. Closing the app writes nothing; unsaved edits are lost with a "unsaved changes" badge only (`Manufacture.tsx:191`). **[V]**

### 3.3 Lifecycle diagram in state terms

```mermaid
stateDiagram-v2
    [*] --> NoProject
    NoProject --> ProjectReady: resolveProjectContext → ready
    ProjectReady --> NoBom: user opens Design/Review
    ProjectReady --> Exporting: user opens Manufacture
    Exporting --> BomLoaded: kicad-cli ok
    Exporting --> SavedOnly: kicad-cli failed, saved file exists
    Exporting --> ExportFailed: kicad-cli failed, no saved file
    BomLoaded --> BomLoaded: restore by signature (may set dirty)
    BomLoaded --> Matching: "Query Huaqiu prices"
    Matching --> BomLoaded: candidates stored in memory
    BomLoaded --> Edited: edit / add / confirm / nominate
    Edited --> Saved: Save BOM (version check ok)
    Edited --> SaveConflict: version mismatch
    SaveConflict --> Edited: user retries manually
    BomLoaded --> ProjectReady: switch project (all state dropped)
    Edited --> ProjectReady: switch project (unsaved edits lost)
```

### 3.4 Concrete defects visible in this lifecycle

* **D1 — Signature identity.** Renaming a reference, changing a value, or adding a field makes `restoreMatches()` return `{changed:true, matches:{}}`; every candidate and selection for the affected lines is silently dropped. The test at `test/bom-save.test.ts:23` asserts exactly this (`{...row, value:'100K'}` → `{changed:true, matches:{}}`), so it is intended behaviour, not a bug — but it is the wrong behaviour for a procurement record. **[V]**
* **D2 — Path-keyed document.** `<schematic>.hq-bom.json` is derived from `source.path` (`manufacturing-host.mjs:132`). Two projects that share a schematic (a copied folder), or a project whose root sheet is renamed, produce a different file. Conversely a copied `.hq-bom.json` silently attaches to a different project. **[V]**
* **D3 — No write from the agent.** The package registers one tool, navigation (`tool.mjs:9`). Every agent-side BOM read goes to `hardware_bom`, which knows nothing about `hq-bom.json`. **[V]**
* **D4 — Quantity is split.** The Workbench's `quantity` (assemblies) drives only previews and consolidation; the order panel keeps its own `quantity` state (`order.tsx` `QUANTITIES = [5,20,100]`), and `order()` passes no quantity at all (`Workbench.tsx:251`). **[V]**
* **D5 — Save is manual and monotonic.** `saveBom()` refuses a stale `expectedVersion` with a localised sentence (`manufacturing-host.mjs:53`) and has no merge; two panels on the same project (two sessions) will fight. **[V]**
* **D6 — Two extraction backends, and the grouping code is duplicated.** `--fields` differs between `manufacturing-host.mjs:73` (explicit 15-field list) and `service.ts:1561` (none at all, so `kicad-cli`'s defaults), so the same schematic can yield different `fields` maps depending on which backend answered. Worse, `parseCsv`/`groupBomRows` exist twice — `dsh-engineering-workbench/src/bom-csv.ts:4,60` and `hardware-artifacts/src/service.ts:2141,2197` — so any future grouping change must be made twice or the two BOMs drift. **[V]**

---

## 4. Current BOM Data Model Assessment

### 4.1 The contract as implemented

`BOM_HEADERS` (`bom-contract.ts:13`) matches the 23 canonical identifiers from `docs/reports/huaqiu-bom-match-header-and-enum.md` exactly. **[V]** The enum is emitted as PascalCase strings (`:42-50`), and three UI-only states (`NotAssembled`, `SearchFailed`, `Matching`) fold into it through `csvStatus()` (`:83`). **[V]**

### 4.2 Field-by-field classification

Legend: **D** design-derived (KiCad owns), **P** procurement-derived (matching owns), **U** user-editable, **A** agent-editable, **C** computed (never independently editable), **X** today's implementation does not have it.

| Field | Class | Present today | Notes |
|---|---|---|---|
| `Ref` | D (mutable label) | yes | The only row identity today, via `rowKey()` **[V]** |
| `PN` | D | yes (`value` + `modelOf()`) | `modelOf()` falls back to MPN when `value` is empty (`bom-rows.ts:19`) — conflates two fields **[V]** |
| `Footprint` | D | yes | `library:footprint` string **[V]** |
| `MPN` | D (property) or P (purchase MPN) | yes, ambiguous | One column serves both the schematic `MPN` property and the purchased MPN; `bomCsv()` writes `originalMpn(row)` while the matched part's MPN goes to `PurchasePN` (`bom-export.ts:31-33`) **[V]** |
| `QtyPerAssembly` | D | yes (`quantity`) | = number of references in the group **[V]** |
| `AssemblyQty` | U | yes (`quantity` state, default 5) | Not shared with the order **[V]** |
| `RequiredQty` | C | yes | `demandFor()` = `dnp ? 0 : quantity * sets` (`bom-rows.ts:33`) **[V]** |
| `ProcurementStatus` | C | yes | `rowState()` (`bom-contract.ts:96`) derives it from dnp/error/selected/quoted/candidate/searched/busy **[V]** |
| `PurchasePN` | P | yes (part.mpn) | No separate "purchased under this PN" record **[V]** |
| `Manufacturer` | D + P | yes | `manufacturerOf()` reads design properties; matched part has its own manufacturer **[V]** |
| `HQPN` | P | yes | Read from design fields *and* from `Candidate.huaqiuPn` in different places **[V]** |
| `Supplier`, `SupplierPN` | P | yes (offer) | Only when a price tier was found **[V]** |
| `StockQty`, `MOQ`, `UnitPriceCNY` | P | yes | From `bestOffer()` (`procurement.ts:33`) **[V]** |
| `ConsolidatedQty`, `ConsolidatedAmountCNY` | C | yes | `basket()` consolidates by `(manufacturerId, MPN)` and writes only on the first row of a group (`bom-export.ts:24-25`) **[V]** |
| `CandidatePN` | P | yes | Candidate list is only exported, never persisted as a first-class field **[V]** |
| `QuoteTimestamp` | C (per query batch) | yes | One timestamp for the whole table (`queriedAt`) **[V]** |
| `SearchNotes` | U/P | partially | Only `error` + localised "not assembled" **[V]** |
| `RequiredDescription`, `MatchedDescription` | D / P | yes | `descriptionOf()` / `part.description` **[V]** |
| stable component id | D | **X** | nothing |
| unit / multi-unit | D | **X** | dropped by the CSV path |
| `lib_id` | D | **X** | not in `--fields`, though the parser has it |
| provenance per field | — | **X** | nothing |
| row version / revision | — | **X** per row (only whole-document `version`) | `SavedBom.version` |

### 4.3 Verdict on the current model

The 23-column CSV is a **reporting format**, and the code treats it as one: `bomCsv()` is a pure projection of `(rows, matches, quantity, queriedAt)`. That is correct and should stay. What is missing is the domain model *behind* the projection. The current in-memory `BomLine + MatchTable` pair is a good UI convenience object and a poor persistence object, because:

* it has two half-identities (`rowKey` by references, `signature` by content) and neither is stable;
* it stores design and procurement values at the same level with no attribution;
* it cannot express "this row was confirmed by the agent at 14:02 but the schematic value changed at 14:05", which is precisely the state co-editing produces.

### 4.4 Proposed canonical model (typed)

Design rule: **one document per project; one array of lines; every mutable leaf carries provenance.** No second store for the agent, no event log.

```ts
// packages/dsh-engineering-workbench/src/bom/types.ts  (proposed)

/** Stable, process-independent project key. */
export type ProjectKey = string; // sha256(canonical .kicad_pro path).slice(0, 32)

/** The KiCad object a line is made of. Durable across edits. */
export interface ComponentRef {
  /** Symbol UUID from the .kicad_sch file. Never changes for a placed symbol. */
  readonly symbolUuid: string;
  /** Absolute path of the sheet the symbol lives on. */
  readonly sheetPath: string;
  /** Reference designator as KiCad currently spells it. Mutable label, not identity. */
  readonly reference: string;
  /** 1-based unit index within a multi-unit symbol. */
  readonly unit: number;
}

/** Values the schematic owns. Read-only for every writer except the reconciler. */
export interface DesignFields {
  readonly value: string;
  readonly footprint: string;
  readonly libId: string;
  readonly dnp: boolean;
  /** MPN and other custom symbol properties, verbatim, plus their names. */
  readonly properties: Readonly<Record<string, string>>;
}

/** One purchasable line: the unit of quotation, confirmation and ordering. */
export interface BomLine {
  /** Immutable line id, uuidv4, minted when the line is first created. */
  readonly id: string;
  /** Members. A line with zero members is archived, never shown. */
  readonly components: readonly ComponentRef[];
  /** Reconciled from members; equal for every member by construction. */
  readonly design: DesignFields;

  /** The chosen purchasable part. null = nothing chosen yet. */
  readonly purchase: PurchaseSelection | null;
  /** Candidates the matcher returned for this line, newest first. */
  readonly candidates: readonly CandidateRecord[];

  /** Aggregated procurement state (derived, but persisted for stable reporting). */
  readonly status: ProcurementStatus;

  /** Per-field attribution for everything a human or agent can change. */
  readonly provenance: Readonly<Record<MutableField, Provenance>>;

  /** Quote facts frozen at the moment the current selection was priced. */
  readonly quote: QuoteFacts | null;

  readonly archived: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type MutableField =
  | 'purchase' | 'candidates' | 'status'
  | 'assemblyQty' | 'note' | 'archived';

export interface Provenance {
  readonly by: 'design' | 'user' | 'agent' | 'match' | 'system';
  /** Stable identity of the writer; for agents, the tool call id. */
  readonly actor?: string;
  readonly at: string;
  /** Revision the writer based its change on. */
  readonly baseRevision: number;
}

export interface PurchaseSelection {
  readonly manufacturerId: string;
  readonly mpn: string;
  readonly huaqiuPn?: string;
  readonly manufacturerName?: string;
  readonly package?: string;
  readonly description?: string;
  /** Which offer/tier the price came from. */
  readonly offer?: { readonly vendor?: string; readonly sku?: string };
  readonly confirmed: boolean; // false = agent proposal awaiting a human
}

export interface QuoteFacts {
  readonly stockQty?: number;
  readonly moq?: number;
  readonly unitPriceCny?: number;
  readonly consolidatedQty?: number;
  readonly consolidatedAmountCny?: number;
  readonly quotedAt: string;
}

/** The persisted document. */
export interface BomDocument {
  readonly schema: 2;
  readonly projectKey: ProjectKey;
  readonly projectPath: string;          // canonical .kicad_pro, for humans and for move detection
  readonly revision: number;             // monotonic per document
  readonly assemblyQty: number;          // project-level, 1..100000
  readonly lines: readonly BomLine[];
  /** Fingerprint of every contributing sheet at the last successful reconcile. */
  readonly designFingerprint: string;    // sha256 over sorted `${sheetPath}:${contentHash}`
  readonly fingerprintedAt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** A prepared, not yet submitted order (see §14). */
  readonly pendingOrder?: OrderSnapshot;
}
```

Why this shape and not something else:

* **`components[]` plus a line-level `design`** lets one line hold `R1,R2` while keeping per-symbol identity, and lets the reconciler recompute `design` without touching `purchase`.
* **`purchase` and `candidates` are separate** because "we found three parts" and "we will buy this one" are different facts, and only the second may be submitted.
* **`quote` is frozen** so a later price change cannot retroactively alter what the user confirmed.
* **`provenance` is per mutable field, not per operation** — the smallest thing that answers "who changed this and when" without building event sourcing (explicitly out of scope, §11).
* **`status` is persisted but derived**; persisting it makes the CSV projection and the UI agree without recomputing from raw booleans, and the reconciler can recompute it deterministically. A test asserts `status === derive(line)` after every mutation.

### 4.5 Status derivation (must be a single function)

```ts
export function deriveStatus(line: BomLine, ctx: { matching: boolean }): ProcurementStatus {
  if (line.archived) return ProcurementStatus.Unquoted;      // never exported
  if (line.design.dnp) return ProcurementStatus.Unquoted;    // exported via SearchNotes, not as a status
  if (line.purchase?.confirmed) return line.quote
      ? (line.quote.stockQty !== undefined && line.quote.stockQty < requiredOf(line, 0)
          ? ProcurementStatus.OutOfStock
          : ProcurementStatus.Quoted)
      : ProcurementStatus.Matched;
  if (line.purchase) return ProcurementStatus.PendingConfirmation;  // agent proposal
  if (line.candidates.length > 0) return ProcurementStatus.PendingConfirmation;
  if (line.lastSearchError) return ProcurementStatus.NoMatch;
  return ctx.matching ? ProcurementStatus.Matching : ProcurementStatus.Unquoted;
}
```

Two deliberate changes from today's `rowState()`:

1. **`OutOfStock` becomes reachable.** Today `rowState()` (`bom-contract.ts:96`) can only produce it through the `state` argument, and nothing ever passes it — the enum value is dead code in practice. **[V]**
2. **`Purchased` is only ever set by the order pipeline**, never by the UI. Today nothing sets it either; §14 makes it real (`OrderSnapshot.submittedAt`).

`Purchased` and `OutOfStock` therefore become *system-set* states, which is what the design document in `docs/reports/huaqiu-bom-match-header-and-enum.md` §2 already warns about ("枚举应反映真实业务状态"): if the pipeline does not set them, they must not exist. The recommendation is to keep both **only because §14 gives them a producer**, and to gate them behind a test that asserts unsettable-by-hand.

### 4.6 Ownership: which dimension owns the BOM?

The task asks directly whether the BOM belongs to the project, a variant, an assembly, or a procurement order. Today the answer is "the schematic file" — the document is keyed by `<schematic>.hq-bom.json` (`manufacturing-host.mjs:132`), which is none of those four. The recommendation is a deliberate two-level ownership:

| Level | Owns | Key | Rationale |
|---|---|---|---|
| **Project** | the set of lines, their design fields, candidates, purchases, provenance, `assemblyQty` | `projectKey` | a `.kicad_pro` is the only thing KiCad itself treats as the design; a BOM for half a project is not a BOM |
| **Order** | the frozen payload, quantity, board revision, vendor response | `OrderSnapshot.id` | procurement facts must never be retroactively editable by a schematic change |

Variants and assemblies are **not** first-class in this design, for a concrete reason: neither exists in the repository today. There is no variant concept in `hardware-artifacts`, in the Workbench project model, or in the vendor form (`smtOrderForm`, `order.ts:470-530`). Introducing one now would add a dimension with no consumer. If variants arrive, the extension is additive and local: `assemblyQty: number` becomes `variants: Record<VariantId, { assemblyQty: number; dnpOverrides: string[] }>`, `BomLine.purchase` becomes per-variant, and `buildOrderBom` takes a variant id; `projectKey` and `lineId` do not change. **[I]** — this is a design judgement, not a verified requirement.

What must *not* happen is the current implicit answer: a BOM owned by a file path, so that copying a project copies the procurement decisions and renaming a sheet loses them.

---

## 5. KiCad Schematic Synchronization Analysis

### 5.1 What KiCad owns vs what the Workbench owns

| Concern | Owner | Enforcement |
|---|---|---|
| Which symbols exist | KiCad (`in_bom`, `on_board`, `dnp` per symbol) | reconciler only adds/removes members |
| Value, footprint, lib_id, custom properties | KiCad | reconciler copies them; the domain rejects writes to `design` |
| Reference designators | KiCad | reconciler copies; a reference is a label on a `ComponentRef` |
| Purchasable identity, price, supplier, MOQ, quantity to buy | Workbench | KiCad never sees it; `kicad-cli` output is never the source |
| Assembly quantity | Workbench | project-level `assemblyQty` |
| Order history | Workbench (+ hq-edge for the vendor's own state) | `pendingOrder` + order recording |

### 5.2 The twelve scenarios

| # | Scenario | Current behaviour | Target behaviour |
|---|---|---|---|
| 1 | Initial generation | `kicad-cli` export, grouping in JS; saved doc re-attached by signature | fingerprint miss → full extract from parsed `ProjectModel` → create lines with fresh ids → persist |
| 2 | Add a component | row appears on next mount; nothing persists until Save | fingerprint hit? no → reconcile → new `ComponentRef` joins an existing line iff `(value, footprint, dnp, MPN, Manufacturer)` matches, else a new line; doc revision++ |
| 3 | Remove a component | row disappears on next mount | member removed; if a line loses all members → `archived:true`, `purchase` **kept** for audit, hidden from UI/CSV/order |
| 4 | Change value | line disappears from restored matches (D1) | `design.value` updated; if the line's `purchase.mpn` was auto-matched from that value, mark `purchase` as `stale:true` (a flag on `provenance`) and require re-confirmation; a *human-confirmed* purchase is never cleared |
| 5 | Change footprint | as (4) | as (4); additionally the order-payload builder rejects a line whose confirmed purchase's `package` and `design.footprint` disagree, unless the user overrides |
| 6 | Change MPN/manufacturer property | as (4) | as (4) but only `system`-sourced purchases are invalidated |
| 7 | Move references between lines | possible via `EditPartDialog` on the *manual* field (it rewrites `references`), which changes `rowKey` and orphans the match | moving a reference = moving a `ComponentRef`; the *line* keeps its id and its purchase; a property test asserts this |
| 8 | Change assembly quantity | project-wide `quantity`, in memory | `assemblyQty` in the document, one mutation, revision++ |
| 9 | Manual procurement change | `EditPartDialog` rewrites design fields; `SearchPartDialog` sets `pending`; `choose()` confirms | separate mutations: design edits are only allowed on manual lines; procurement edits go through `setPurchase`/`confirmCandidate` |
| 10 | Agent changes matching results | not possible (D3) | `bom_apply` tool with `baseRevision`; result is the same document the UI reads |
| 11 | Schematic edit during matching | candidates keyed by `rowKey` of the *old* rows; if the row changed meanwhile, results land on a key that no longer exists and are dropped at next mount | candidate write carries the `lineId` and the `designFingerprint` it was computed from; a write whose fingerprint ≠ current is rejected with `STALE_MATCH` and the agent is told to re-read |
| 12 | Reopen after manual edits | restore by signature | restore by `projectKey`; all purchases survive; reconcile fills in whatever changed |
| 13 | External edit of `.kicad_sch` while open | nothing notices; the preview pane already reloads per revision (`ProjectModel.revisions`), the BOM does not | compare `designFingerprint` on window focus / on any BOM mutation / on an explicit Reconcile; never silently discard a purchase |

### 5.3 The identity decision (central)

> **Component identity = `symbolUuid` (+ `sheetPath`). Line identity = a minted `lineId`. Reference designators are labels.**

Grounds **[V]**:

* `I_SchematicSymbol.uuid` exists and is written by KiCad into the file (`@huaqiu/kicad-sexpr-parser/dist/proto/schematic.d.ts:236`);
* the Workbench already loads every sheet through `buildProjectModel()` and stores the parsed protos (`ecad/adapters/project-model.ts`), so no new parsing infrastructure is needed;
* `I_SchematicSymbol.default_instance` carries the reference/value/footprint per instance, and `instances.projects[].paths[]` carries per-project references and sheet paths — needed to disambiguate the same library symbol used twice.

Consequences that must be coded explicitly:

* **Multi-unit.** A 4-unit op-amp is 4 symbols with 4 uuids and one reference. Quantity must count **distinct references**, not members: `qtyPerAssembly = distinct(line.components.map(c => c.reference)).length`. Today's `quantity: group.references.length` conflates units with quantity **[V]** (`bom-csv.ts:99-100`).
* **Reference renumbering** (KiCad's "annotate") changes every reference and no uuid. A `lineId` survives it; a `rowKey` does not.
* **Copy/paste a sheet** duplicates uuids in *different* files with the same hierarchy path — hence `sheetPath` must participate in the component key. **[I]** KiCad guarantees uuid uniqueness per project, not across projects.
* **Symbol deleted and re-added** produces a new uuid. The line's purchase is then borrowed by the newcomer only if `(value, footprint, dnp)` match — an explicit rule, not an accident.

### 5.3.1 Hierarchical sheets, including a reused sheet file

The hierarchy matters in two distinct ways and the design must handle both:

* **One sheet file, used once.** References and quantities are per project; the sheet path only disambiguates which page a symbol came from. `sheetPath` in `ComponentRef` is bookkeeping, and a per-sheet breakdown is a render-time group-by, not a storage dimension.
* **One sheet file, instantiated twice** (KiCad's "shared subsheet"). The same `.kicad_sch` file contributes the same symbol uuids twice, with two different hierarchical paths and two different reference sets. A uuid alone is therefore **not unique within a project**; `(sheetPath, symbolUuid)` is. This is the decisive argument for putting `sheetPath` in the component key rather than treating it as metadata: without it, a reused subsheet silently halves its own BOM quantity. **[I]** — KiCad's file format keeps one uuid per symbol definition and stores per-instance data under `instances.projects[].paths[]`, which is exactly the shape `I_SchematicSymbol` exposes. **[V]** for the proto shape.
* **Quantity across sheets** is always `distinct(reference)` over the whole project, never a sum over sheets: a reused subsheet intentionally places the same designators twice (that is what a subsheet means), and KiCad annotates them uniquely per instance. **[I]**
* **`kicad-cli` already flattens all of this** into one CSV, which is why the current implementation never had to think about it — and why the current quantity is right by luck rather than by design.


### 5.4 Reconciliation algorithm (hybrid, incremental, design-only writes)

```
reconcile(doc, projectModel):
  fp = fingerprint(projectModel.revisions ∩ contributing sheets)
  if fp == doc.designFingerprint: return doc            # O(1) no-op
  observed = extractComponents(projectModel)            # design-only, in-memory
  byUuid   = group(observed, c => c.sheetPath + '#' + c.symbolUuid)
  existing = flatten(doc.lines, l => l.components)

  added      = byUuid.keys − existing.keys
  removed    = existing.keys − byUuid.keys
  changed    = keys ∩ keys where design fields differ

  # 1. members that disappeared
  for each removed component: drop it from its line
  archive lines with no members (keep purchase)

  # 2. members whose design changed: detach, then re-attach below
  for each changed component: drop it from its line

  # 3. re-attach every detached/added component
  for each c in detached ∪ added:
     candidate lines = active lines with same groupKey(c) and same dnp
     if exactly one: append c to it (purchase untouched)          # the common case
     else: create a new line with a fresh lineId                   # ambiguity → new line
  # rationale: never merge two lines that carry different purchases, and never
  # guess which of several identical lines a component belonged to.

  # 4. design fields are recomputed from members; a line whose members disagree
  #    (possible only through manual edits today) splits by groupKey.
  recomputeDesign(line)
  recomputeStatus(each line)
  doc.designFingerprint = fp; doc.revision++
```

`groupKey(c)` = `JSON([value, footprint, dnp, MPN, Manufacturer])`, i.e. today's grouping key (`bom-csv.ts:86-91`) **restricted to design-owned fields** — deliberately *not* the whole `fields` map, so a changing `Datasheet` or `Tolerance` property does not fork a line. **[V]** for today's key; this is a narrowing.

### 5.5 Why not full regeneration, and why not `kicad-cli` as the source

| Option | Verdict |
|---|---|
| Full regeneration from `kicad-cli` on every open, re-attach purchases | Rejected: cannot re-attach reliably (no uuid in the CSV), so it either drops purchases (today, D1) or fuzzy-matches them (worse: silent mis-assignment). |
| Incremental reconcile from the parsed `ProjectModel` | **Chosen.** UUIDs available, already loaded, no subprocess, no 90 s timeout (`manufacturing-host.mjs:76`). |
| Keep `kicad-cli` as the reconcile source | Rejected as the primary: no uuid, no `lib_id`, no units. Retained as a **verification oracle** (§15, test T-4) and as the fallback when the parser fails a sheet (`ProjectModel.failures`, `project-model.ts:41`). |

`kicad-cli` remains authoritative for *inclusion* (project-level `in_bom`, hierarchical expansion, per-sheet exclusions) — the reconciler must not invent membership rules. The cheapest correct approach is: **run `kicad-cli` once per fingerprint change in the background, and use its reference set only to validate the parser-derived set**; a mismatch is a reported warning, never a silent correction. **[I]** that this is affordable: the export is one subprocess per project open, and the Workbench already ran it on every mount.

### 5.6 Unsaved schematic edits

KiCad can hold unsaved changes; the disk file then lags the editor. The Workbench reads files, so it can only ever see saved state. Policy:

* the BOM declares which state it reflects (`designFingerprint` + `fingerprintedAt`);
* the UI shows "BOM reflects the schematic saved at HH:MM" whenever `revision` is older than the file's mtime;
* an agent operating on the BOM must not claim it reflects unsaved edits — the tool result carries `designFingerprintedAt`.
* **No attempt** is made to read KiCad's in-memory model (there is no IPC for it in this repository). **[V]**

### 5.7 Conflicts

| Conflict | Detection | Resolution |
|---|---|---|
| Human edits purchase, agent edits purchase | both send `baseRevision`; second fails | 409 + current line; losing writer re-reads and re-applies deliberately |
| Agent proposes, human edits the design value | reconcile marks `system`-purchase stale | purchase kept, status → `PendingConfirmation`, UI badge "design changed after match" |
| Human confirms, then schematic deletes the part | line archived | purchase retained in the document, hidden; restore returns it if the uuid reappears |
| Order prepared, then BOM mutated | `OrderSnapshot.documentRevision` ≠ current | submission refuses; user must re-prepare |
| Two sessions, same project | per-project write queue + revision check | last writer with a stale base is refused |

---

## 6. Human–Agent Co-Editing Requirements

### 6.1 Capability matrix (target)

| Capability | Human | Agent | Shared primitive |
|---|---|---|---|
| Read the BOM | panel state from `GET /bom` | `bom_read` tool | `BomStore.read()` |
| Edit procurement fields | `EditPurchaseDialog` | `bom_apply` op `setPurchase` | `applyOperations([{kind:'setPurchase'}])` |
| Choose/replace candidate | candidate list → Confirm | `bom_apply` op `confirmCandidate` | same op, `actor:'agent'` |
| Reject a candidate | "reject" on a row | `rejectCandidate` | same |
| Change purchase quantity | assembly-qty spinbox | `setAssemblyQty` | same |
| Override manufacturer/supplier | purchase dialog | `setPurchase` | same |
| Accept/reject an agent proposal | row badge + Accept | — (agent cannot self-confirm) | `confirmCandidate` requires `actor:'user'` |
| Review provenance | "changed by" popover | `bom_read?include=provenance` | `Provenance` |
| Search catalogue | `SearchPartDialog` | `bom_search` | `searchOffers()` (existing) |
| Explain an ambiguous match | — | `bom_explain` (text only) | reads candidates + line |
| Request human confirmation | — | tool result `pendingConfirmation[]` | document status |
| Recalculate consolidated purchase | automatic on render | `bom_read?include=basket` | `basket()` (existing) |
| Prepare an order | button | `bom_prepare_order` | `prepareOrder()` |
| Submit an order | click in the order panel | `bom_submit_order` with `confirm:true` | `submitOrder()` |

### 6.2 The two rules that make co-editing safe without distributed infrastructure

1. **Single writer service.** Every mutation goes through one in-process `BomStore` (host half of `dsh-engineering-workbench`). The renderer, the agent tool, and the order pipeline are three *callers*, not three implementations. This is already the shape of `manufacturing-host.mjs` (one route, one service) and of `hardware-artifacts` (`service.placeOrder` shared by route and tool, `tools.ts:33-35`).
2. **Optimistic concurrency on one integer.** Every read returns `revision`; every write carries `baseRevision`; a mismatch is a refusal, never a merge. No locks, no CRDTs, no actor model. The document is small (tens to low hundreds of lines) and lives in one process.

### 6.3 Change notification

Minimum viable, in order of cost:

* **Return the new `revision` from every mutation** — the UI needs nothing else to stay correct, because it *is* the writer in the interactive case. **[V]** the current panel already works this way (`save()` returns `{version,savedAt}`).
* **Poll on focus and on a 5 s timer while the Manufacture view is visible** — catches the agent's writes. Acceptable because it is one small JSON document.
* **Optional SSE** `GET /api/v1/engineering-workbench/bom/events` emitting `{revision}` frames; the existing host already registers exact routes on `webServer` (`manufacturing-host.mjs:150-176`) and hq-edge already uses SSE for the same purpose (`routes/project.ts` `eventBus`). Recommend implementing polling first and SSE only if latency proves annoying.

### 6.4 Approval requirements

| Operation | Agent allowed without confirmation? | Why |
|---|---|---|
| read, search, propose | yes | no side effects |
| set candidate / pending purchase | yes (status `PendingConfirmation`) | reversible, visible |
| confirm a purchase as final | **no** | it changes what will be bought |
| change assembly quantity | yes, if it reports the change | reversible, and it is a design intent the user asked for |
| prepare order | yes | produces an immutable snapshot, uploads nothing |
| submit order | **no** — `confirm:true` is required and the tool refuses otherwise | money; mirrors `hardware_place_smt_order` (`tools.ts:633`) |

---

## 7. Persistence and Restoration Design

### 7.1 Options compared

| Option | Identity | Atomicity | Migration | Verdict |
|---|---|---|---|---|
| A. Project-local `<sch>.hq-bom.json` (today) | schematic path | temp+rename, version check **[V]** | hand-written `schema` field | keep as **import source** only |
| B. Dedicated project file `.dsh/bom.json` under the project dir | project dir | same as A (atomic rename) | needs a version field | viable fallback; pollutes the user's project |
| C. `ctx.storageDomain` domain, one record per project (**chosen**) | project key | record-level put; **open question** on durability semantics | domain `version` + `invalidRecords: 'backup-and-skip'` **[V]** | **chosen** |
| D. hq-edge-style per-project SQLite | canonical path | transactions **[V]** | migration table **[V]** | correct but a second database, a second migration story, and a new dependency in a plugin — rejected for phase 1 |

**Why C.** The facility already exists in this plugin: `WorkspacePreferenceStore` (since renamed `ProjectContextStore` in `context/store.ts`) opens `engineering_project_context` with `layout:'per-record'`, `invalidRecords:'backup-and-skip'`, a zod `valueSchema`, and a per-key write chain. A BOM is exactly the same shape of data: one record per project, small, replaceable, and worse to lose than a preference but not worth a database. Reusing the facility means no new storage dependency, no new path convention, and the same degradation story (a Host without storage still allows an in-memory session-scoped BOM).

```ts
// packages/dsh-engineering-workbench/src/bom/store.ts  (proposed)
export const BOM_DOMAIN = 'engineering_bom';       // matches /^[a-z][a-z0-9_]*$/
export const BOM_TABLE = 'document';
export const bomDomainSpec = {
  name: BOM_DOMAIN, version: 1,
  layout: 'per-record' as const,
  invalidRecords: 'backup-and-skip' as const,
  tables: { [BOM_TABLE]: { valueSchema: bomDocumentSchema } },
};
```

### 7.2 Project key

```ts
export function projectKey(projectPath: string): string {
  const canonical = normalizePath(projectPath).replace(/\.kicad_pro$/i, '.kicad_pro');
  return createHash('sha256').update(canonical).digest('hex').slice(0, 32);
}
```

* Uses the **canonical `.kicad_pro` path**, because that is the only project identity the Workbench already resolves and stores (`ProjectContextView.projectPath`, `context/contract.ts:88`; `HardwareProjectInfo.path`). **[V]**
* Case handling follows `context/paths.ts` `normalizePath()`; on Windows the path is lower-cased the same way `saveBom()` keys its queue (`manufacturing-host.mjs:50`). **[V]**
* The document *also* stores `projectPath` in plain text, so a moved project can be recognised and offered a re-key (§7.6). A hash alone would be unrecoverable.
* This mirrors hq-edge's `designKey()` (sha256 of the canonical project id, `identity.ts:63`) — the same idea, applied to `.kicad_pro` instead of `.hqsch`.

### 7.3 Durability rules

1. **Write after every successful mutation**, not on a Save button. The current manual save (D5) is the single biggest source of lost work; a document this small has no reason to be dirty.
2. **One write at a time per project.** Reuse the `pendingSaves` map pattern (`manufacturing-host.mjs:28,51,63`) and the per-key write queue of `ProjectContextStore` (`context/store.ts`): chain writes per key, never let a retry overtake the write it replaces.
3. **The write is a whole-document put** with `revision+1`. There is no partial update, therefore no torn document.
4. **Interrupted write.** A record put is either the old record or the new one at the medium level **[?]** — must be confirmed against the storage backend. Until confirmed, the mitigation is a **shadow copy**: before putting revision *n*, write the previous revision under key `document:n-1`. Cost: one extra small put, bounded recovery.
5. **Corruption.** If the record fails `bomDocumentSchema`, treat the project as having no BOM, log loudly, and import the legacy `hq-bom.json` if present. Never repair by guessing.

### 7.4 Restoration

```mermaid
sequenceDiagram
    participant P as Panel
    participant R as Route /bom
    participant S as BomStore
    participant D as storageDomain
    participant M as ProjectModel

    P->>R: GET /bom?session&project
    R->>S: read(projectKey)
    alt record exists
        S->>D: get(projectKey)
        D-->>S: BomDocument
    else no record
        S->>M: (already loaded by the panel) revisions
        S->>S: extractComponents → initial doc, schema 2
        S->>D: put(projectKey, doc)
    end
    S->>S: reconcile(doc, fingerprint)
    S-->>P: {document, revision, warnings}
```

* **Switching projects** simply reads a different key; nothing is disposed. The panel already keys its subtree by project path (`Workbench.tsx:126`), so React state is discarded — that must stop for BOM state, which now lives in the store.
* **Closing the app** loses nothing because there is nothing pending: every mutation was written.
* **Reopening** restores by key and reconciles by fingerprint.

### 7.5 Schema migration

| From | To | Path |
|---|---|---|
| `SavedBom` schema 1 (`hq-bom.json`) | `BomDocument` schema 2 | on first read of a project with no record: if `<root>.kicad_sch.hq-bom.json` exists, parse with `validSnapshot()` (`bom-snapshot.ts:71`), then map: each saved line → a new line with `lineId` minted, `components` resolved by matching `references` against the freshly extracted symbols, `purchase` ← `line.selection` candidate, `candidates` ← `line.candidates`, `assemblyQty` ← `snapshot.quantity`, `quote` ← the matching `basket()` entry. Unresolvable references → a line with `archived:false, components:[]` and a `warning`, never silently dropped. |
| schema 2 → n | document `schema` + zod discriminated union in the domain spec |

Migration must be **read-only on the source**: the `.hq-bom.json` file stays untouched (it is the user's file, and the current code may still be running against it). After a successful migration, the store notes `migratedFrom: 'hq-bom.json@<version>'` in the document for support purposes.

### 7.6 Project moved / renamed

`resolveProjectContext()` already handles a moved project by basename look-alike (`resolve.ts:180`, status `moved`) and by the remembered relative path (`:161`). The BOM follows:

* on `adopt(..., recovered)` the store reads the key of the *new* path; if empty and the old path is known (`rememberedPath`), it looks up the old key and, on a **single** unambiguous candidate, re-keys the record and rewrites `projectPath`;
* if more than one candidate matches, refuse and ask (never guess — the same rule the resolver already enforces for projects).

---

## 8. Existing hq-edge BOM Matching Integration

### 8.1 What the existing contract actually is

`BomMatchService.MatchBom` is **not** the whole workflow; the workflow lives in the two HTTP routes:

```
POST /api/v1/pipeline/match   { projectId }
POST /api/v1/project/:id/match { projectId }

  → cppEdaBomClient.getBom({ projectId })            // gRPC to the EDA host
  → MatchBomRequest { bom: EdaBom }  → JSON
  → POST <JAVA_SERVICE_URL>/api/v1/bom/match          // Java catalogue service
  → MatchedBom
  → artifactService.reconcileEdaBom(projectId, rows)  // design side, by reference key
  → artifactService.putMatchedBom(projectId, matched) // match side, overrides preserved
```

**[V]** `pipeline.ts:47-104`, `project.ts:364-441`, `matched-bom.repository.ts:48-258`.

Crucially, **`reconcileEdaBom` runs before `putMatchedBom`**, and `putMatchedBom` reads the existing override columns before upserting them back (`matched-bom.repository.ts:56-79`). That is the "manual decisions survive re-matching" mechanism, and it is worth copying verbatim in spirit.

### 8.2 Field-level mapping

| Workbench concept | hq-edge | Gap |
|---|---|---|
| `design.value` | `EdaBomRow.value` | — |
| `design.footprint` | `EdaBomRow.footprint` | — |
| `design.libId` | `EdaBomRow.lib_id` | Workbench does not send it today **[V]** |
| `design.properties` | `EdaBomRow.properties` | hq-edge keeps `properties_json` but `reconcileEdaBom` inserts `"{}"` for new rows (`:166`) — properties are dropped on first insert **[V]** |
| `components[].reference` | `EdaBomRow.references` | hq-edge keys by `(value,footprint,libId)`, so a ref change is invisible — better than the Workbench, still not per-symbol |
| `purchase.manufacturerId/mpn` | `PartMatch.manufacturer.id` + `mpn` | — |
| `purchase.huaqiuPn` | **missing** | must be added |
| `purchase.offer.vendor/sku` | `PartMatch.supplier_part_number` (one string) | cannot express vendor+SKU separately |
| `quote.stockQty/moq/unitPriceCny` | **missing** | must be added |
| `candidates[]` | **missing** — `MatchedBomRow` is `oneof match|error`, exactly one | must be added |
| `quote.consolidatedQty/Amount` | **missing** | computed by the caller |
| `status` | `MatchStatus {MATCHED, AMBIGUOUS, UNMATCHED}` | no `Unquoted`, `PendingConfirmation`, `Quoted`, `Purchased`, `OutOfStock`, `NoMatch` |
| `assemblyQty`, `qtyPerAssembly` | **missing** (not a matching concern) | — |
| `provenance` | implicit: `override_*` columns vs match columns | per-field attribution is exactly `override_x ?? x` — a good pattern, short of timestamps |
| `lineId` | `reference_key = sha256(value|footprint|libId).slice(16)` (`proto-to-db.ts:49`) | collides for two lines with identical triple; the code **warns** about that collision (`matched-bom.repository.ts:131-136`) **[V]** |

### 8.3 Reuse decision

| Question | Answer |
|---|---|
| Can the protobuf contracts be reused as-is? | **No.** `MatchedBomRow` cannot carry candidates, prices, stock, MOQ, or the procurement statuses; `PartMatch` has one supplier string. |
| Which layer should change? | The proto is the *wire* between "matching" and "procurement", so extending it is right — but only additively, and only when the hq-edge service is actually in the loop. In `dsh-pcb-eda` the matcher is the local Huaqiu tool pair (`manufacturing-host.mjs:82`), not hq-edge. |
| Is hq-edge's matcher reachable from DSH today? | Only through the EDA-host project id (`projectId` is a path the EDA host reported). DSH's Workbench knows a `.kicad_pro` path, not an EDA-host project id. **There is no bridge.** **[V]** This is the single biggest integration obstacle. |
| Recommendation | Phase 1–3: keep the **existing local matcher** (`search_hqsch_parts` + `get_hqsch_supply_chain`) as the source of candidates, because it already returns offers, stock, MOQ and price breaks — none of which `PartMatch` can carry. Phase 4 (optional): add a `BomMatchService` variant in hq-edge that returns candidate *lists* with offer/price data, and have the Workbench call it through the DSH↔hq-edge HTTP channel. Preserve the existing `MatchBom` RPC untouched for the EDA-host path. |

### 8.4 Additive proto change (only if phase 4 happens)

```proto
// hq/fab/v1/matched_bom.proto — additive, backward compatible
message PartOffer {
  string vendor = 1;
  string sku = 2;
  int64  stock = 3;
  int64  moq = 4;
  repeated PriceBreak price_breaks = 5;
}
message PriceBreak { int64 break_min = 1; int64 break_max = 2; double unit_price_cny = 3; }

message PartCandidate {
  PartMatch part = 1;
  string huaqiu_pn = 2;
  string package = 3;
  repeated PartOffer offers = 4;
  double score = 5;
}

message MatchedBomRow {
  EdaBomRow source = 1;
  oneof result { PartMatch match = 2; MatchError error = 3; }
  repeated PartCandidate candidates = 4;   // new: never replaces `result`
  string line_id = 5;                      // new: caller-supplied stable id
}
```

Compatibility: new fields, no renumbering, no enum changes; an old reader ignores them, an old writer leaves them empty. **[I]** per proto3 rules. `MatchStatus` must **not** grow the procurement states — they are a different vocabulary (quotation lifecycle vs matching outcome), and merging them is how the current `ProcurementStatus` ended up with two unreachable values.

---

## 9. Current PCBA Ordering Workflow and the Identified Gap

### 9.1 Three entry points, one payload builder, zero BOM sharing

```mermaid
graph LR
    subgraph Human
      A[Workbench Quote-and-order button<br/>Manufacture.tsx:180] --> B[hardware-engineering tab<br/>destination order]
      B --> C[order.tsx / place-order.tsx]
    end
    subgraph Agent
      D[hardware_place_smt_order<br/>tools.ts:592]
      E[place_smt_order<br/>dsh-tool-quote:324]
    end
    C --> F[POST /api/v1/hardware/order/smt]
    F --> G[service.placeOrder kind=smt]
    D --> G
    G --> H[fabricate<br/>service.ts:1644]
    H --> I[kicad-cli pcb export pos]
    H --> J[exportBom → kicad-cli sch export bom]
    I --> K[orderBomRows positions × BOM]
    J --> K
    K --> L[orderBomCsv 序号,型号,规格参数,封装,品牌,位号,单机用量]
    L --> M[POST eda.cn/openapi/pcba/saveDfmTmpOrder]
    E --> N[hq-edge /api/v1/quote/place/smt]
    N --> O[gRPC QuoteService.PlaceSmtOrder]
    O --> P[KiCad ACTIONS placeOrderForSMT<br/>KiCad builds its own BOM]
    P --> Q[KiCad's order webview]
```

Facts behind the diagram:

* the Workbench button only navigates — it passes `path`, `projectPath`, `schematicPath`, and **no BOM and no quantity** (`Workbench.tsx:249-252`) **[V]**;
* `prepareFabrication()` and `placeOrder()` both hit the same service, and `placeOrder` re-runs `fabricate` (cache hit if unchanged) (`service.ts:1800-1807`) **[V]**;
* `fabricate` derives the assembly BOM from `exportBom(schematicPath)` — the **default** `kicad-cli` field set, so no `MPN` property unless it happens to be a default column; `orderBomRows()` then falls back to `value` for the 型号 column (`order.ts:658-661`) **[V]**;
* `bom_material_type_number` = number of grouped order rows (`smtOrderForm`, `order.ts:520`) **[V]**;
* the agent path `hardware_place_smt_order` requires `schematic` and calls the identical service, so **human and agent payloads are already byte-identical for the same board+schematic+quantity** — the invariant the task asks to *establish* holds for those two, and is broken for the Workbench BOM **[V]**;
* the second agent path (`dsh-tool-quote`) produces a *fourth* payload built by KiCad itself, with no DSH involvement and no validation **[V]**.

### 9.2 The exact gap

> The BOM that is edited (Workbench, with procurement decisions, manual rows, confirmed candidates, consolidated quantities) and the BOM that is bought (`orderBomCsv` from positions + a fresh `kicad-cli` export) share **no data path and no identity**. `MPN` is the only field that could carry intent, and it is read from the schematic's own property, not from the matched purchase.

Symptoms a user can observe today:

1. A part chosen in the Workbench (because the schematic had no `MPN` property) reaches the vendor as the schematic `Value` (`order.ts:660`).
2. Manual BOM rows (`manual: true`) never reach the order — they have no position, and `orderBomRows` iterates positions (`order.ts:655`).
3. Changing the Workbench's assembly quantity has no effect on the order quantity.
4. A Workbench row marked DNP is still ordered if its footprint has positions; conversely `attr exclude_from_bom` footprints are excluded from ordering by KiCad but still appear in the Workbench when `kicad-cli` decides otherwise. **[I]** for the ordering side, **[V]** for the Workbench side.
5. Nothing records that an order was created against a BOM revision, so no audit trail exists after the browser tab closes.

### 9.3 What must be preserved

* `kicad-cli pcb export pos` **must stay**: positions are board truth, and the vendor needs them. They are not procurement data.
* The vendor CSV shape (`序号,型号,规格参数,封装,品牌,位号,单机用量`) **must stay**: the endpoint parses it (`order.ts:679-692`, mirroring the C++ reference).
* `smtOrderForm()` and `pcbOrderForm()` **must stay**: they reproduce the reference client's exact form.
* The upload, token, error mapping and page-URL composition in `placeOrder()` **must stay**.

What must change is only **where the BOM rows come from**: an injected, already-validated `OrderBom` instead of `exportBom()` + `orderBomRows()`.

---

## 10. Proposed Canonical BOM Architecture

### 10.1 Component diagram

```mermaid
graph TB
    subgraph Renderer["Renderer (browser half of dsh-engineering-workbench)"]
      UI[BomGrid / BomDialogs / Manufacture]
      CL[bom-client.ts<br/>read / apply / prepare / submit]
    end

    subgraph Host["Host (node half of dsh-engineering-workbench)"]
      R1["/api/v1/engineering-workbench/bom<br/>GET, POST, PATCH"]
      R2["/api/v1/engineering-workbench/bom/order/prepare|submit"]
      T1[bom_read tool]
      T2[bom_apply tool]
      T3[bom_search tool]
      T4[bom_prepare_order tool]
      T5[bom_submit_order tool]
      S((BomStore<br/>single writer))
      REC[SchematicReconciler]
      MAT[ProcurementMatcher]
      VAL[OrderValidator]
      SNAP[OrderSnapshotBuilder]
    end

    subgraph Existing["Existing, reused unchanged"]
      PID[project context<br/>context/*]
      PM[ProjectModel<br/>ecad/adapters]
      PRT[search_hqsch_parts +<br/>get_hqsch_supply_chain]
      HA[hardware-artifacts<br/>fabricate / placeOrder]
      KCLI[kicad-cli]
      ST[ctx.storageDomain]
      SD[Session log<br/>engineering/project-selected]
    end

    UI --> CL --> R1
    UI --> R2
    R1 --> S
    R2 --> VAL --> SNAP --> S
    SNAP --> HA
    T1 --> S
    T2 --> S
    T3 --> MAT --> S
    T4 --> VAL
    T5 --> SNAP
    S --> ST
    S --> REC
    REC --> PM
    REC -.verify.-> KCLI
    PID --> S
    SD --> PID
    MAT --> PRT
```

Responsibility boundaries, stated as prohibitions (these are the invariants a reviewer should check):

| Component | Owns | Must never |
|---|---|---|
| `BomStore` | the document, its revision, its writes | parse a schematic, call a vendor, compute a price |
| `SchematicReconciler` | design fields and membership | touch `purchase`, `candidates`, `assemblyQty` |
| `ProcurementMatcher` | `candidates`, `quote` for one line | set `purchase.confirmed` |
| `OrderValidator` | readiness verdicts | mutate the document |
| `OrderSnapshotBuilder` | an immutable order payload | read a BOM from anywhere but `BomStore` |
| `hardware-artifacts` | board packaging, positions, upload | regenerate a procurement BOM when one was supplied |
| UI | presentation + intent | hold authoritative BOM state |

### 10.2 Why the store lives in `dsh-engineering-workbench` and not in `hardware-artifacts`

`hardware-artifacts` is the *artifact* service: it authorizes paths, caches derived files, packages, uploads. `dsh-engineering-workbench` is the *project* surface: it already owns project context, the parsed `ProjectModel`, and the `/manufacture` route. A BOM is project state, not a derived artifact. Putting it in `hardware-artifacts` would also mean the BOM disappears for any host that mounts the artifacts service without the workbench, and would put a zod-validated mutable document next to an immutable cache.

### 10.3 Transport

* **Renderer ↔ host:** the existing exact routes on `ctx.webServer` (already used, `manufacturing-host.mjs:150`). JSON only, loopback-trusted like the project-context routes (`manufacturing-host.mjs:355-360`), because BOM writes are state-changing.
* **Agent ↔ host:** `ctx.tools.register(...)` from the same package, calling the same `BomStore` **in-process**. No HTTP round-trip for the agent — the tools run in the host process already (`tool.mjs:9` proves tools and routes coexist in this package).
* **Host ↔ vendor:** unchanged `hardware-artifacts.service.placeOrder`.
* **Host ↔ storage:** `ctx.storageDomain`.

There is exactly one place a BOM document can be read or written: `BomStore`. Routes and tools are thin adapters, which is why the "no second BOM for the agent" constraint is structurally satisfied rather than promised.

### 10.4 Where the stale-snapshot risk is actually removed

The task warns: *"The agent must always operate on the current persisted project BOM, not on a stale BOM snapshot extracted independently from KiCad."* Two mechanisms together:

1. `bom_read` returns `{document, revision}`; every `bom_apply` carries `baseRevision` and is refused on mismatch (`REVISION_CONFLICT`), returning the current document. The agent cannot write against a memory it did not receive.
2. `bom_read` never returns a `kicad-cli` projection. The tool's only source is `BomStore.read(projectKey)`, which reconciles on read if the fingerprint moved (§5.4). A `hardware_bom`-style export is deliberately **not** re-exposed as a BOM tool.

---

## 11. Detailed Workflow and Sequence Diagrams

### 11.1 Workflow A — first project opening

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant P as Panel
    participant C as project context
    participant S as BomStore
    participant R as Reconciler
    participant M as ProjectModel
    participant D as storageDomain

    U->>P: open project / open Manufacture
    P->>C: GET /project-context?session
    C-->>P: {status:'ready', projectPath, project}
    P->>M: buildProjectModel(project)  (existing, one per project)
    P->>S: POST /bom {op:'open', session, projectKey?}
    alt record exists
        S->>D: get(projectKey)
        D-->>S: BomDocument(schema 2)
    else no record, legacy file exists
        S->>S: importLegacy(root .kicad_sch.hq-bom.json)
    else no record, no legacy
        S->>R: extractComponents(M)
        R-->>S: components[]
        S->>S: createDocument(components, assemblyQty: 5)
    end
    S->>R: reconcile(doc, fingerprint(M))
    R-->>S: reconciled doc (revision++)
    S->>D: put(projectKey, doc)   (only if changed)
    S-->>P: {document, revision, warnings}
    P-->>U: grid renders rows, statuses, provenance
```

Rules: the store creates exactly one document per project key; creation is idempotent under a per-key queue; a failed write does not return a "ready" document (the panel shows "BOM could not be saved" and keeps the in-memory revision, exactly like `save()`'s `saveError` today, `Manufacture.tsx:169`).

### 11.2 Workflow B — project reopening

```mermaid
sequenceDiagram
    participant P as Panel
    participant S as BomStore
    participant R as Reconciler
    participant M as ProjectModel

    P->>S: GET /bom
    S->>S: read(projectKey)
    S->>R: reconcile(doc, fingerprint(M))
    Note over R: fingerprint same → no-op, no revision bump
    R-->>S: doc (unchanged)
    S-->>P: {document, revision, designFingerprintedAt}
    P-->>P: restore purchase selections, candidates, assemblyQty
    P-->>P: show "schematic changed since last reconcile" if any line is stale
```

The panel restores **everything**, because the document is the state — there is no signature matching left anywhere. The "restore by signature" code (`restoreRows`, `restoreMatches`, `signature`) is deleted, not adapted; its only remaining use is legacy import.

### 11.3 Workflow C — human–agent matching

```mermaid
sequenceDiagram
    autonumber
    actor H as Human
    participant AG as Agent
    participant T as bom_* tools
    participant S as BomStore
    participant MAT as ProcurementMatcher
    participant HQ as Huaqiu tools

    AG->>T: bom_read {}
    T->>S: read(projectKey)
    S-->>T: {document rev N, lines[]}
    T-->>AG: lines with status Unquoted / NoMatch
    AG->>T: bom_search {lineIds:[…]}
    T->>MAT: searchOffers(query per line)
    MAT->>HQ: search_hqsch_parts + get_hqsch_supply_chain
    HQ-->>MAT: candidates[] + offers
    MAT->>S: apply [{kind:'setCandidates', lineId, candidates, designFingerprint}], baseRevision:N
    S-->>MAT: revision N+1
    T-->>AG: {revision:N+1, pendingConfirmation:[…]}
    Note over S: status → PendingConfirmation, provenance.by='match'
    AG->>T: bom_apply {ops:[{kind:'selectCandidate', lineId, manufacturerId, mpn}], baseRevision:N+1}
    S-->>T: revision N+2 (purchase set, confirmed:false)
    H->>S: PATCH /bom {ops:[{kind:'confirmCandidate', lineId}], baseRevision:N+2}
    S-->>H: revision N+3 (purchase.confirmed=true, status Matched/Quoted)
    AG->>T: bom_read {}
    T-->>AG: {revision:N+3, …}  ← the agent observes the human's confirmation
```

Ambiguity handling: when `matchRow`-style exact matching (`procurement.ts:25`) finds no unique candidate, the line stays `PendingConfirmation` with N candidates and `bom_explain` returns the reason (`no manufacturer match`, `multiple MPNs`, `value is generic`). The agent must not guess: only `selectCandidate` with an explicit `manufacturerId` + `mpn` is accepted.

### 11.4 Workflow D — schematic change

```mermaid
sequenceDiagram
    participant M as ProjectModel
    participant P as Panel
    participant S as BomStore
    participant R as Reconciler
    actor H as Human

    Note over M: user saved the schematic in KiCad
    P->>M: reload (path@revision changed → new component instance)
    P->>S: POST /bom {op:'reconcile'}
    S->>R: reconcile(doc, fingerprint)
    R->>R: add / remove / re-attach members
    R->>R: recompute design fields + statuses
    R->>R: mark purchases stale when design changed
    R-->>S: {doc, conflicts[]}
    S->>S: write revision++
    S-->>P: {document, conflicts}
    P-->>H: banner "3 lines changed, 1 purchase needs re-confirmation"
```

`conflicts[]` is a **report**, not an error: `[{lineId, kind:'purchaseStale'|'footprintMismatch'|'orphanArchived', detail}]`. Reconciliation never blocks on a human; it records and continues.

### 11.5 Workflow E — human PCBA order

```mermaid
sequenceDiagram
    autonumber
    actor H as Human
    participant P as Order panel
    participant V as OrderValidator
    participant SB as OrderSnapshotBuilder
    participant S as BomStore
    participant HA as hardware-artifacts
    participant VN as Huaqiu saveDfmTmpOrder

    H->>P: Place PCBA order (board, qty)
    P->>S: POST /bom/order/prepare {projectKey, boardPath, quantity}
    S->>V: validate(doc, boardPath, quantity)
    V-->>P: {ok:false, blockers[]}  → panel lists them, stops
    V->>SB: build(doc, boardPath, quantity)
    SB->>HA: fabricate(board) → positions (no BOM export)
    SB->>SB: join positions × doc.lines by reference
    SB->>SB: emit order CSV + payload hash
    SB-->>S: snapshot {id, documentRevision, payload, hash, createdAt}
    S->>S: persist pendingOrder; revision++ (audit only)
    S-->>P: {snapshot, review:{lines, unmatched, total}}
    H->>P: confirm & upload
    P->>S: POST /bom/order/submit {snapshotId}
    S->>S: re-check documentRevision === current → else 409
    S->>HA: placeOrder({kind:'smt', assemblyBom: snapshot.csv, positions: snapshot.positions})
    HA->>VN: multipart
    VN-->>HA: orderUrl
    HA-->>S: result
    S->>S: record order {orderUrl, at, snapshotHash}; statuses → Purchased for covered lines
    S-->>P: orderUrl
```

### 11.6 Workflow F — agent PCBA order

```mermaid
sequenceDiagram
    participant AG as Agent
    participant T as bom_prepare_order
    participant S as BomStore
    participant V as OrderValidator
    actor H as Human

    AG->>T: {projectKey?, boardPath, quantity}
    T->>S: read + validate
    alt blockers
        T-->>AG: {ok:false, blockers:[{lineId, code, humanHint}]}
        AG-->>H: reports blockers, offers to fix them
    else ready
        T->>S: prepare → snapshot
        T-->>AG: {snapshotId, payloadHash, review}
        AG-->>H: "ready: 42 lines, ¥…, upload?"
        H->>AG: "yes, place it"
        AG->>T: bom_submit_order {snapshotId, confirm:true}
        T->>S: submit (same path as E)
        T-->>AG: {orderUrl, hash}
    end
```

The human confirmation is enforced twice: the tool refuses `confirm !== true` (same pattern as `tools.ts:575,633`), and `submit` refuses a snapshot whose `documentRevision` moved. A human placing the order from the UI and an agent doing it go through the **same** `submitOrder`, so the payload for a given snapshot is identical by construction; §15 T-11 asserts it by hashing.

---

## 12. Data Model and API Recommendations

### 12.1 HTTP surface (host half of `dsh-engineering-workbench`)

All routes are exact paths on `ctx.webServer`, JSON, `Cache-Control: no-store`, loopback-trusted, and return `{revision}`-bearing bodies.

| Verb + path | Body | Returns | Notes |
|---|---|---|---|
| `GET /api/v1/engineering-workbench/bom?session&project` | — | `{projectKey, revision, document, warnings}` | reconciles on read if fingerprint moved |
| `POST …/bom/reconcile` | `{session, project}` | `{revision, conflicts, warnings}` | explicit refresh |
| `PATCH …/bom` | `{baseRevision, ops[]}` | `{revision, applied, rejected[]}` | the only mutation entry |
| `POST …/bom/search` | `{lineIds[], query?}` | `{revision, lines[]}` | writes candidates through the store |
| `POST …/bom/order/prepare` | `{boardPath, quantity, options}` | `{snapshot, review}` or `{blockers}` | no upload |
| `POST …/bom/order/submit` | `{snapshotId}` | `{orderUrl, snapshotHash}` | uploads |
| `GET …/bom/export.csv` | query `?locale` | text/csv | the 23-column contract, unchanged |

`PATCH` op union:

```ts
export type BomOp =
  | { kind: 'setAssemblyQty'; value: number }                       // 1..100000
  | { kind: 'setCandidates'; lineId: string; candidates: CandidateRecord[]; designFingerprint: string }
  | { kind: 'selectCandidate'; lineId: string; manufacturerId: string; mpn: string }
  | { kind: 'confirmCandidate'; lineId: string }
  | { kind: 'rejectCandidate'; lineId: string; manufacturerId: string; mpn: string }
  | { kind: 'clearPurchase'; lineId: string }
  | { kind: 'setNote'; lineId: string; note: string }
  | { kind: 'addManualLine'; design: DesignFields; purchase?: PurchaseSelection; quantity: number }
  | { kind: 'archiveLine'; lineId: string }
  | { kind: 'unarchiveLine'; lineId: string };
```

Rejected ops are **reported per-op**, not fail-fast: `{rejected:[{index, code, detail}]}` with `code ∈ {REVISION_CONFLICT, STALE_MATCH, UNKNOWN_LINE, DESIGN_FIELD_LOCKED, INVALID_VALUE, NOT_CONFIRMABLE}`. A batch is all-or-nothing (single write) — partial application of a batch would be a second, invisible revision.

### 12.2 Agent tools

Registered by `dsh-engineering-workbench` next to the existing navigation tool (`tool.mjs:9`). Names are prefixed `bom_` to avoid the `hardware_*` namespace.

| Tool | Params | Side effects | Confirmation |
|---|---|---|---|
| `bom_read` | `{include?: ('basket'\|'provenance')[]}` | reconcile on read | — |
| `bom_search` | `{lineIds: string[], query?: string}` | writes candidates | — |
| `bom_apply` | `{baseRevision:number, ops: BomOp[]}` | writes | refused for `confirmCandidate` from an agent |
| `bom_explain` | `{lineId}` | none | — |
| `bom_prepare_order` | `{boardPath, quantity, options?}` | writes `pendingOrder` | — |
| `bom_submit_order` | `{snapshotId, confirm:true}` | uploads, writes order record | **required** |
| `bom_export_csv` | `{}` | none | — |

Every tool result includes `{revision, designFingerprintedAt}` so an agent can tell whether its view is still current, and `pendingConfirmation[]` listing lines whose purchase awaits a human.

### 12.3 The order payload contract (the surgical change to `hardware-artifacts`)

```ts
// packages/hardware-artifacts/src/service.ts (proposed additions)
export interface AssemblyBom {
  /** Vendor-shaped CSV, already validated. Byte-identical for a given snapshot. */
  readonly csv: string;
  /** Row count, used for `bom_material_type_number`. */
  readonly lines: number;
  readonly hash: string;
}

export interface FabricateRequest {
  readonly boardPath: string;
  /** Existing behaviour when omitted: exportBom(schematic) + orderBomRows(positions, bom). */
  readonly schematicPath?: string;
  /** New: when present, this BOM is used verbatim and no BOM export happens. */
  readonly assemblyBom?: AssemblyBom;
  // …
}
```

Inside `fabricate()` (`service.ts:1707-1727`), the branch becomes:

```ts
if (schematicPath !== undefined || assemblyBom !== undefined) {
  await run(['pcb','export','pos','--format','csv','--units','mm','--side','both','--output',positionsFile,path], 'pcb export pos')
  const positions = parsePositions(readFileSync(positionsFile,'utf8'))
  const bomText = assemblyBom !== undefined
    ? assemblyBom.csv                                  // supplied, do not regenerate
    : orderBomCsv(orderBomRows(positions, (await this.exportBom({artifactPath: schematicPath!, signal})).rows))
  …
}
```

and `placeOrder()` passes `request.assemblyBom` through untouched (`service.ts:1802-1807`, `1862-1865`). `bom_material_type_number` comes from `assemblyBom.lines`.

**This single parameter is what closes the gap.** No other line in `hardware-artifacts` changes, `exportBom` keeps its two other callers (`hardware_bom`, the legacy path), and the vendor format is still produced by our own code — just from the canonical BOM instead of a fresh export.

### 12.4 Building the order BOM from the canonical document

```ts
// packages/dsh-engineering-workbench/src/bom/order-bom.ts (proposed)
export interface PreparedOrderBom {
  readonly csv: string;      // 序号,型号,规格参数,封装,品牌,位号,单机用量
  readonly lines: number;
  readonly hash: string;     // sha256(csv)
  readonly review: {
    readonly coveredReferences: string[];
    readonly missingReferences: string[];   // positions with no BOM line
    readonly unpurchasedLines: string[];
    readonly manualLinesExcluded: string[];
  };
}

export function buildOrderBom(
  positions: readonly PositionRow[],
  doc: BomDocument,
): PreparedOrderBom
```

Rules, each of which is a test:

1. **Positions decide what is placed.** Iterate `positions` (board truth), join to a line by reference. A designator with no line keeps its position data and `value` as before (`order.ts:644-647` documents the same fallback; preserve it) and is reported in `missingReferences`.
2. **Purchased MPN wins over the schematic value.** `型号` = `line.purchase.mpn` when present, else the design `MPN` property, else `value` — an order that names a purchased part by its schematic value is exactly the bug in §9.2(1).
3. **`规格参数`** = `line.purchase.description ?? design.properties.Description ?? value`.
4. **`封装`** = `design.footprint` (library part name after `:`), matching `orderBomRows`.
5. **`品牌`** = the empty column stays empty — the vendor's parser does not read it, and putting the manufacturer there is unverified behaviour. **[?]**
6. **Manual lines are excluded** and reported (`manualLinesExcluded`); they have no position, so the vendor cannot place them. If a manual line is marked "to be procured separately", the review says so.
7. **Grouping key** for the vendor CSV is `JSON([型号, 规格参数, 封装])` — same as `orderBomRows` (`order.ts:665`), so the line count the vendor sees does not change.
8. **DNP / archived lines** contribute no rows and their references appear in `unpurchasedLines` only if the board still places them.
9. **Determinism**: line order = first reference in `positions` order; `序号` = 1..n. Two runs over the same snapshot produce identical bytes (asserted by hash).

### 12.5 The `kicad-cli` role after this change

| Use | Kept? | Why |
|---|---|---|
| `pcb export gerbers` / `drill` | yes | packaging |
| `pcb export pos` | yes | positions are board truth and not procurement data |
| `sch export bom` for `hardware_bom` (agent read-only) | yes | a design-inspection tool; must be labelled as design-only |
| `sch export bom` inside `fabricate` | **no** when a canonical BOM exists | this is the gap |
| `sch export bom` inside `fabricate` | yes, as fallback | when no canonical BOM exists (project never opened in the Workbench), the old path still works and is reported as `source: 'kicad-cli-bom'` |
| `sch export bom` inside the reconciler | validation only | inclusion oracle (§5.5) |

### 12.6 UI changes (minimum)

* `Manufacture.tsx`: replace `lines`/`matches`/`quantity`/`dirty`/`saved` state with one `document` + `revision` from the store; delete `save()`, the Save button, and the unsaved badge.
* `BomGrid.tsx`: keep the grid and filters; add a provenance affordance (who/when) and a "stale purchase" badge; the DNP group reads `design.dnp`.
* `BomDialogs.tsx`: `EditPartDialog` keeps the *material* form but only for `manual` lines; a new `EditPurchaseDialog` handles manufacturer/MPN/supplier/note. `SearchPartDialog` writes candidates through `POST /bom/search` instead of holding them locally.
* `Workbench.tsx`: pass `assemblyQty` to the order hand-off (`Workbench.tsx:251`), which today drops it (D4).

---

## 13. Concurrency, Provenance, and Conflict Resolution

### 13.1 Concurrency model

* **One process, one store instance per plugin context**, obtained through a `WeakMap` on the host context exactly like `depsFor` / `preferenceStoreFor` (`context/host.ts:167,170`). A second `open` of the same domain name rejects (`already-open`, documented at `host.ts:118-121`), so this is not optional.
* **Per-project write chain.** All mutations for a key serialise through `queues: Map<ProjectKey, Promise>` (`preference.ts:92` is the pattern). Reads are served from the in-memory authoritative document (the domain serves reads synchronously, `preference.ts:145-161`).
* **Optimistic revision check** on every write; no locks held across awaits.
* **Renderer and agent are peers.** Neither is privileged; the only asymmetry is that `confirmCandidate` requires `actor:'user'` (§6.4).

### 13.2 Provenance semantics

```ts
// which writes are allowed to stamp which actor
const ALLOWED_ACTOR: Record<BomOp['kind'], ReadonlyArray<Provenance['by']>> = {
  setAssemblyQty:    ['user', 'agent'],
  setCandidates:     ['match', 'agent', 'user'],   // manual CSP search
  selectCandidate:   ['user', 'agent'],
  confirmCandidate:  ['user'],                     // never 'agent'
  rejectCandidate:   ['user', 'agent'],
  clearPurchase:     ['user', 'agent'],
  setNote:           ['user', 'agent'],
  addManualLine:     ['user', 'agent'],
  archiveLine:       ['user', 'agent'],
  unarchiveLine:     ['user', 'agent'],
};
```

`match` writes are the matcher's own; they never touch `purchase`. The reconciler stamps `design` on the fields it recomputes and never writes `provenance` for procurement fields.

`Provenance.actor` for an agent is the tool-call id (`exec` provides one in the existing tools, `tools.ts:320-329` uses `sessionIdOf(exec)`; the same handle gives the call id). **[?]** exact field name in the `ToolExecLike` type — confirm before implementing.

### 13.3 Conflict table

| Code | Trigger | Writer sees | Recovery |
|---|---|---|---|
| `REVISION_CONFLICT` | `baseRevision !== document.revision` | 409 + current `{revision, line}` | re-read, re-apply |
| `STALE_MATCH` | `op.designFingerprint !== document.designFingerprint` | rejected op | re-read (reconcile), re-search |
| `DESIGN_FIELD_LOCKED` | op tries to change `design.*` | rejected | edit in KiCad, then reconcile |
| `NOT_CONFIRMABLE` | `confirmCandidate` on a line with no candidate or an archived line | rejected | select first |
| `ORDER_STALE` | `snapshot.documentRevision !== current` | 409 | re-prepare |
| `ORDER_DUPLICATE` | `snapshotId` already submitted | 409 + existing `orderUrl` | show the existing order |
| `PROJECT_KEY_MOVE_AMBIGUOUS` | moved project, >1 candidate old key | 409 | user chooses |

No automatic merge exists. That is the correct choice at this scale: a merge policy for a 100-row document costs more to test than a re-apply costs the user.

### 13.4 Duplicate submission

Two guards, both required:

1. **Snapshot immutability + status.** `submitOrder(snapshotId)` transitions the snapshot `prepared → submitting → submitted`, under the same per-key queue. A second call sees `submitted` and returns the stored `orderUrl` with `ORDER_DUPLICATE`.
2. **Idempotency key at the vendor boundary is not available.** **[?]** whether `saveDfmTmpOrder` deduplicates; assume it does not, so guard 1 is the only protection and the `submitting` state must be written **before** the HTTP call, with a `submittedAt` timeout on recovery (`submitting` older than 5 minutes → `unknown`, surfaced to the user as "the previous submission may have created an order"). The code must never blindly retry after a timeout — the same rule the platform applies to writes generally.

---

## 14. PCBA Order Preparation and Submission

### 14.1 Validation rules

`OrderValidator.validate(doc, boardPath, quantity)` returns `blockers[]` (refuse) and `warnings[]` (proceed).

| Condition | Severity | Code | Rationale |
|---|---|---|---|
| a placed reference has no BOM line | blocker | `MISSING_LINE` | the vendor would receive a position with no part |
| a line's status is `Unquoted` / `PendingConfirmation` | blocker | `UNCONFIRMED` | "we have not decided what to buy" |
| a line's status is `NoMatch` | blocker | `NO_MATCH` | nothing to buy |
| a confirmed purchase's `stockQty < requiredQty` | blocker unless override | `INSUFFICIENT_STOCK` | the vendor will fail the line, late |
| `quantity` outside 1..100000 | blocker | `INVALID_QTY` | same bound as `smtOrderForm` today (`service.ts:144`) |
| a manual line is not referenced by any position | warning | `MANUAL_NOT_PLACED` | reported, excluded |
| `MOQ > requiredQty` | warning | `MOQ_EXCEEDS` | consolidation may still make it sensible |
| design changed after the purchase was confirmed | warning | `STALE_PURCHASE` | the user should look, not be blocked |
| footprint of purchase ≠ design footprint | warning | `PACKAGE_MISMATCH` | a real risk, but a legitimate substitution exists |
| consolidated amount differs from the sum of line amounts | warning | `CONSOLIDATION_DRIFT` | catches a bad `basket()` |

`OutOfStock` is a **blocker** by default; `allowOutOfStock:true` in options downgrades it to a warning and stamps the snapshot.

### 14.2 Prepare ≠ submit

| | Prepare | Submit |
|---|---|---|
| Side effects on the project | writes `pendingOrder` | writes `orderRecord`, flips covered lines to `Purchased` |
| External side effects | `kicad-cli` packaging (local) | HTTP upload to `saveDfmTmpOrder` |
| Confirmation | none | human click, or `confirm:true` from an agent |
| Can be repeated | yes, replaces `pendingOrder` | no (idempotent refusal) |
| Content | immutable snapshot + hash + review | the snapshot's exact bytes |

### 14.3 Immutable snapshot

```ts
export interface OrderSnapshot {
  readonly id: string;                    // uuidv4
  readonly projectKey: ProjectKey;
  readonly documentRevision: number;
  readonly designFingerprint: string;
  readonly boardPath: string;
  readonly boardRevision: string;         // sha256 from hardware-artifacts
  readonly quantity: number;
  readonly assemblyBomCsv: string;        // the exact bytes uploaded
  readonly assemblyBomHash: string;
  readonly positionsCsv: string;          // cached so a re-run cannot differ
  readonly positionsHash: string;
  readonly options: { readonly allowOutOfStock: boolean; readonly color?: string; readonly finish?: string };
  readonly state: 'prepared' | 'submitting' | 'submitted' | 'ambiguous';
  readonly orderUrl?: string;
  readonly createdAt: string;
  readonly submittedAt?: string;
}
```

The snapshot stores the **bytes**, not a recipe. Re-deriving them at submit time would reintroduce exactly the drift this design removes; the price is a few tens of kilobytes in the document, which is why `pendingOrder` is stored but only one is kept (a new prepare replaces it).

### 14.4 The equivalence invariant, formalized

> For a project `P`, document revision `R`, board revision `B` and quantity `Q`, let `orderInput(x)` be the tuple `(assemblyBomCsv, positionsCsv, reqParseVO)` produced by entrypoint `x ∈ {human UI, agent tool}`. Then `hash(orderInput(humanUI)) === hash(orderInput(agentTool))`.

Because both call `prepareOrder(P,R,B,Q)` → the same `buildOrderBom` → the same snapshot id, this holds by construction once the two entrypoints are wired to one function. Test T-11 asserts it by executing both and comparing bytes, and T-12 asserts that a mutated document invalidates the snapshot rather than silently changing the payload.

### 14.5 What the vendor still decides

`saveDfmTmpOrder` re-matches the uploaded BOM against its own catalogue and shows the user `source=bom` (`order.ts:807-830`). Our BOM therefore cannot *force* a purchase; it can only state clearly what we intend to buy. Two consequences to document for users:

* `型号` must be a *purchasable* MPN or the vendor's matcher will substitute;
* `HQPN` (华秋料号) is the strongest signal available and is **not** part of the vendor CSV today. **[?]** whether a `华秋料号` column would be honoured — unverified; do not add it speculatively.

---

## 15. Testing Strategy and Acceptance Criteria

### 15.1 Unit tests

| id | Test | Asserts |
|---|---|---|
| T-1 | `reconcile` on unchanged fingerprint | no revision bump, no write |
| T-2 | reference rename `R1,R2 → R1,R3` | same `lineId`, purchase preserved, `qtyPerAssembly` 2 |
| T-3 | value change of a matched line | `design.value` updated; `system`-purchase marked stale; `user`-purchase untouched |
| T-4 | parser-derived groups vs `kicad-cli` groups (fixture project) | same reference set; mismatch produces a warning, never a silent fix |
| T-5 | multi-unit op-amp (4 units, 1 reference) | one line, `qtyPerAssembly = 1`, 4 components |
| T-6 | symbol deleted and re-added | new uuid; purchase borrowed only when `groupKey` matches; otherwise archived + new line |
| T-7 | `groupKey` narrowing | a `Tolerance` property change does not fork a line |
| T-8 | `deriveStatus` totality | every reachable combination maps to exactly one status; `Purchased`/`OutOfStock` unreachable by `BomOp` |
| T-9 | migration from `hq-bom.json` schema 1 | selections/candidates/quantity preserved; unresolvable references archived with a warning |
| T-10 | `buildOrderBom` determinism | two calls → identical bytes and hash |

### 15.2 Integration tests (host-level, in-process)

| id | Test |
|---|---|
| T-11 | **UI vs agent payload equivalence** — prepare through the route and through the tool for the same project/revision/board/quantity; compare `assemblyBomHash`, `positionsHash`, `reqParseVO` |
| T-12 | **Schematic change after prepare** — mutate a value, then submit; expect `ORDER_STALE`, no HTTP call |
| T-13 | **Duplicate submission** — submit twice; expect one upload, second returns the stored `orderUrl` |
| T-14 | **Interrupted persistence** — inject a failing put after the in-memory write; on reopen, the document is either the old or the new revision, never a torn one, and the failure is reported |
| T-15 | **Restart** — mutate, restart the host, read; purchase, candidates, assemblyQty and provenance all present |
| T-16 | **Project switch** — two projects, separate documents, no cross-contamination; switch back restores |
| T-17 | **Concurrent writers** — route and tool apply with the same `baseRevision`; exactly one succeeds, the other gets `REVISION_CONFLICT` and the winning document |
| T-18 | **Stale matching response** — candidates computed for fingerprint A, applied after fingerprint B; `STALE_MATCH`, document unchanged |
| T-19 | **No regeneration on order** — spy on `kicad-cli`: `sch export bom` is not invoked during prepare/submit |
| T-20 | **Fallback** — a project with no canonical BOM still orders through the legacy `exportBom` path and reports `source:'kicad-cli-bom'` |

### 15.3 Acceptance criteria (per phase, gate before the next phase starts)

**Phase 1**
* a project opened twice has exactly one document and a stable `projectKey`;
* every mutation is durable without a Save action;
* no code path derives BOM state from `hq-bom.json` after migration;
* `pnpm -r typecheck && pnpm -r test` green;
* the panel renders the same rows, groups and statuses as today for a project with no manual edits (a snapshot test on a fixture project).

**Phase 2**
* T-1, T-2, T-3, T-4, T-5, T-6, T-7 green;
* an external `kicad_sch` edit while the panel is open produces a banner, not a lost purchase;
* `restoreRows`/`restoreMatches`/`signature` are deleted from `bom-snapshot.ts` and nothing imports them.

**Phase 3**
* `bom_read`/`bom_search`/`bom_apply`/`bom_explain` registered and documented;
* an agent proposal is visible in the UI without a refresh (poll or SSE);
* a human confirmation is visible to the next `bom_read`;
* `confirmCandidate` from an agent is refused with `NOT_CONFIRMABLE` and a message a model can act on.

**Phase 4**
* T-11 … T-20 green;
* the Workbench's assembly quantity reaches `smt_order.number`;
* a manual BOM line never appears in an order payload;
* `kicad-cli sch export bom` is not called during order prepare/submit (T-19).

### 15.4 What is *not* worth testing

* the vendor's own re-matching (out of our control);
* browser-specific file download (`downloadBom`, `bom-export.ts:38`) beyond a smoke test;
* the exact bytes of `smtOrderForm` (already covered by the reference-fidelity work in `docs/reports/huaqiu-orders-implementation.md`).

---

## 16. Migration and Implementation Roadmap

Effort estimates assume one engineer familiar with the repository. They are order-of-magnitude, not commitments.

### Phase 1 — Canonical document and persistence

| Item | Detail |
|---|---|
| New files | `src/bom/types.ts`, `src/bom/document.ts` (zod schema + validator), `src/bom/store.ts` (domain + write chain + revision), `src/bom/legacy.ts` (schema-1 import), `src/bom/routes.ts` |
| Modified | `manufacturing-host.mjs` (register the BOM routes beside `/manufacture`), `Manufacture.tsx` (read from the store; delete `save`), `bom-snapshot.ts` (keep `validSnapshot` for import only), `i18n`/`locales.ts` (new keys); move `parseCsv`/`groupBomRows` to one shared module and re-export from both packages (kills D6's duplication) |
| Interfaces | `BomStore.read()`, `BomStore.apply()`, `BomDocument`, `BomOp`, `GET/PATCH /bom` |
| Depends on | `storageDomain` availability; nothing else new |
| Tests | T-9, T-14, T-15, T-16, T-17; snapshot test of the rendered grid |
| Acceptance | §15.3 Phase 1 |
| Risk | storage-domain durability semantics unknown (§17 Q1) → shadow copy fallback |

### Phase 2 — Schematic reconciliation

| Item | Detail |
|---|---|
| New files | `src/bom/reconcile.ts` (pure function, no I/O — takes `ProjectModel`-derived components), `src/bom/extract.ts` (symbol → `ComponentRef` + `DesignFields`, incl. `distinct references` for quantity) |
| Modified | `manufacturing-host.mjs` (`POST /bom/reconcile`), the panel's reload effect (call reconcile on `path@revision` change), `BomGrid.tsx` (stale badge, provenance column) |
| Interfaces | `reconcile(doc, fingerprint, components) → {doc, conflicts[]}`, `extractComponents(model)` |
| Depends on | `buildProjectModel` already exposing `revisions` and `schematics` (`ecad/adapters/project-model.ts`) — verified present **[V]** |
| Tests | T-1 … T-7; plus a fixture with a child sheet and a multi-unit symbol |
| Acceptance | §15.3 Phase 2 |
| Risk | parser/`kicad-cli` divergence on inclusion (§5.5) → T-4 as a gate, `kicad-cli` as the oracle |

### Phase 3 — Human–agent co-editing

| Item | Detail |
|---|---|
| New files | `src/bom/tools.ts` (the six tools), `src/bom/matcher.ts` (wraps `searchOffers`), `src/bom/client.ts` (renderer transport) |
| Modified | `tool.mjs` (register the new tools in the same `apply`), `procurement.ts` (`searchOffers` call kept, `basket` reused for `include=basket`), `BomDialogs.tsx` (purchase dialog, search through the store), `BomGrid.tsx` (confirm → `PATCH`) |
| Interfaces | `BomOp` union, tool schemas, `pendingConfirmation[]` in every result |
| Depends on | Phase 1 store; the existing Huaqiu tools (`search_hqsch_parts`, `get_hqsch_supply_chain`) |
| Tests | T-8, T-10, T-18, plus tool-level tests with a fake store |
| Acceptance | §15.3 Phase 3 |
| Risk | tool-schema churn (an LLM-facing contract) → freeze the schemas in the PR description and test the JSON, not the prose |

### Phase 4 — Unified ordering

| Item | Detail |
|---|---|
| New files | `src/bom/order-bom.ts` (`buildOrderBom`), `src/bom/order.ts` (`prepareOrder`, `submitOrder`, `OrderSnapshot`), `src/bom/validate.ts` |
| Modified | `hardware-artifacts/src/service.ts` (`AssemblyBom` parameter, the `fabricate` branch, `placeOrder` pass-through), `hardware-artifacts/src/routes.ts` (accept a supplied BOM on `/order/smt`), `dsh-hardware-ui/order.tsx` + `place-order.tsx` (order through the Workbench store when one exists), `Workbench.tsx:251` (pass `assemblyQty`) |
| Interfaces | `AssemblyBom`, `POST /bom/order/prepare|submit`, `bom_prepare_order`/`bom_submit_order` |
| Depends on | Phases 1–3; `hardware-artifacts` change is additive and must land first behind a flag |
| Tests | T-11 … T-13, T-19, T-20 |
| Acceptance | §15.3 Phase 4 |
| Risk | the vendor rejects a BOM whose rows do not correspond to positions → `buildOrderBom` rule 1 (positions first) plus `MISSING_LINE` as a blocker |

### 16.1 Ordering of the `hardware-artifacts` change (avoid a half-migrated state)

1. Add `assemblyBom?: AssemblyBom` to `fabricate`/`placeOrder`, behaviour unchanged when absent. Ship.
2. Add the Workbench store + `buildOrderBom`. Ship behind a setting off by default.
3. Turn the setting on for the Workbench's order hand-off; keep the order panel's fallback when no document exists.
4. Remove the "regenerate BOM inside `fabricate`" branch **only** when no caller depends on it; `hardware_bom` and the fallback still need `exportBom`, so the method stays, the branch does not.

### 16.2 What this roadmap deliberately does not do

* no event sourcing, no operation log, no undo stack (a per-field provenance is enough for the stated requirements);
* no changes to `hq-edge` (its `MatchBom` contract and SQLite are reused only as a *pattern*, §8.3);
* no replacement of `kicad-cli` for packaging or positions;
* no changes to project discovery, session binding, or workspace preference.

---

## 17. Risks, Open Questions, and Unverified Assumptions

### 17.1 Open questions that change the design

| id | Question | Why it matters | How to settle |
|---|---|---|---|
| Q1 | Are `storageDomain` record puts atomic and crash-safe? What happens on a power loss mid-put? | decides whether the shadow copy in §7.3(4) is needed | read the storage backend implementation in the DSH fork, or a kill-9 test on a large record |
| Q2 | Does `kicad-cli sch export bom` include a symbol with `in_bom no` but `dnp yes`, and does it emit `DNP` for `exclude_from_bom` footprints? | the reconciler's inclusion set must match | a fixture project with all four combinations; compare against `hardware_bom`'s output |
| Q3 | Is `symbolUuid` stable across KiCad saves, undo, and copy/paste between sheets? | the whole identity decision rests on it | a scripted edit in KiCad 8/9; diff the uuids |
| Q4 | Does the DSH `ToolExecLike` expose a call id suitable for `Provenance.actor`? | attribution of agent writes | read the tool runtime types (`hardware-artifacts/src/tools.ts` uses `sessionIdOf(exec)` only) |
| Q5 | Does `saveDfmTmpOrder` deduplicate identical submissions? | duplicate-order protection | one deliberate double-submit against a test account, or the vendor's docs |
| Q6 | Will the vendor honour a `华秋料号` column in the BOM CSV? | would make matching exact instead of fuzzy | ask the vendor; do not ship speculatively |
| Q7 | Is the Manufacture tab *supposed* to export the selected child sheet rather than the root? | a child-sheet BOM is a different BOM than the one ordered | product decision; the order path uses the root sheet (`Workbench.tsx:251`), the tab uses the selected sheet (`:159`) |
| Q8 | Should `OutOfStock` / `Purchased` remain in the CSV enum at all? | they are unproducible today; §4.5 gives them producers | keep, with the "unsettable by hand" test; drop if phase 4 slips |

### 17.2 Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Parser and `kicad-cli` disagree on inclusion, so the BOM silently loses or gains a part | medium | high (wrong purchase) | T-4 gate; `kicad-cli` is the oracle; a mismatch is a visible warning |
| UUID instability across KiCad versions | low–medium | high (identity collapses) | Q3 spike before phase 2; fall back to `(sheetPath, libId, reference, unit)` as a composite key with a "re-identify" migration if uuids prove unstable |
| `storageDomain` turns out unsuitable (size limits, no atomicity) | low | medium | the store is behind an interface; swapping to a project-local JSON file with temp+rename (the proven `saveBom` pattern) is a one-file change |
| The agent writes a purchase that is technically valid and commercially wrong | medium | medium | agent cannot `confirm`; every agent write is visible with provenance; `bom_prepare_order` refuses unconfirmed lines |
| Vendor rejects a Workbench-built BOM because a row has no position or vice versa | medium | medium | `buildOrderBom` is positions-first; `MISSING_LINE` blocks; review panel lists `missingReferences` before upload |
| Two order entry points drift again later | medium | high | T-11/T-12 are permanent regression tests, and `OrderSnapshot` is the only path to `placeOrder` for SMT |
| Scope creep into event sourcing or multi-user collaboration | medium | low | §11 of the task; this design has one integer revision on purpose |
| The `hq-bom.json` file remains in users' projects and confuses them | high | low | migration reads it, never writes it; a one-line UI note "this project's BOM is now stored by DSH" |

### 17.3 Assumptions made explicitly

* **A1** KiCad remains the only writer of `.kicad_sch`; DSH never writes schematic files. (No code writes them today. **[V]**)
* **A2** One DSH process serves one user; there is no second host editing the same project concurrently. (Consistent with the whole plugin's assumptions. **[V]**)
* **A3** A project has one root schematic and one procurement BOM. Variant/assembly-specific BOMs are out of scope; if needed later, `assemblyQty` becomes `variants: Record<variantId, {qty, ...}>` and `buildOrderBom` takes a variant id. **[I]**
* **A4** The 23-column contract stays the export format; it is not the storage format. **[V]** (task §3.2 allows this explicitly)
* **A5** `hardware-artifacts` remains the only uploader. No second procurement adapter is introduced. **[V]**

---

## 18. Final Architectural Recommendations

### 18.1 Decision register

Format: **current → problem → proposed → alternatives → trade-off**, with the source of the finding.

| Concern | Current | Problem | Proposed | Alternatives rejected | Trade-off | Source |
|---|---|---|---|---|---|---|
| **Project identity** | canonical `.kicad_pro` path in the session log + workspace preference | none for resolution; but no storage key derived from it | `projectKey = sha256(canonical .kicad_pro).slice(32)`, plus the path stored in the doc for move recovery | DB row id (needs a registry); git remote (projects are not repos) | a moved project needs a re-key step | `context/contract.ts:88`, `context/resolve.ts:103` |
| **BOM identity** | `rowKey()` = joined references; restore by content signature | a reference rename loses the purchase | `ComponentRef.symbolUuid + sheetPath`; line id minted and stable | `(value, footprint)` (collides and mutates); reference string (mutates) | depends on uuid stability (Q3) | `bom-rows.ts:25`, `bom-snapshot.ts:30` |
| **Initialization** | `kicad-cli` per mount, grouping in JS | no uuid, no units, subprocess per open | extract from the already-parsed `ProjectModel`; `kicad-cli` as inclusion oracle | keep `kicad-cli` only (no identity); write a new KiCad parser (duplicate) | parser/CLI divergence must be tested | `manufacturing-host.mjs:66`, `ecad/adapters/project-model.ts` |
| **Canonical state** | React state + side `MatchTable` | two half-identities, no attribution | one `BomDocument` in `BomStore`; UI and agent are adapters | keep the UI as the source and have the agent scrape it (fragile) | a new host module | `Manufacture.tsx:22-29` |
| **Persistence** | `<sch>.hq-bom.json`, manual save | path-keyed, manual, no merge | `storageDomain` record per project key, write on every mutation | project-local file (pollutes the project); SQLite like hq-edge (new dependency, second migration story) | durability semantics unverified (Q1) | `manufacturing-host.mjs:48-64`, `context/preference.ts:59` |
| **Versioning** | document `version` uuid, manual save only | cannot tell which read a write was based on | monotonic `revision` per document + `baseRevision` per write | ETag/If-Match (equivalent); content hash (bigger, no ordering) | every writer must echo a revision | `manufacturing-host.mjs:53` |
| **Synchronization** | full regeneration, restore by signature | D1 | fingerprint + incremental reconcile, design-only writes | full regeneration (loses purchases); always-new document (loses history) | reconciler is the most subtle code in the design | `bom-snapshot.ts:34-55` |
| **Co-editing** | none (one navigation tool) | agent cannot read or write the real BOM | `bom_*` tool family over the same store | a second agent-only BOM (explicitly banned) | agent tools are a public contract | `tool.mjs:9`, `tools.ts:303` |
| **Concurrency** | per-file save queue, no read version | two panels overwrite each other | per-project queue + optimistic revision, refusal not merge | locking; CRDT | user must re-apply after a conflict | `manufacturing-host.mjs:51` |
| **Provenance** | none | cannot answer "who changed this" | per-field `Provenance {by, actor, at, baseRevision}` | operation log (event sourcing, out of scope) | coarser than a full audit trail | — |
| **Matching** | local Huaqiu tools, client-side, in memory | results die with the tab | matcher writes candidates into the document | hq-edge `BomMatchService` as-is (cannot carry offers/prices, no project-id bridge) | adds a write path from the matcher | `manufacturing-host.mjs:82`, `hq-edge/…/pipeline.ts:47` |
| **Candidate selection** | `matchRow()` picks any single exact hit | a wrong auto-selection is invisible | auto-select only on exact `(manufacturer, MPN)` or `HQPN`; everything else `PendingConfirmation` | auto-select best price (dangerous) | more manual confirmations | `procurement.ts:25` |
| **Quantity** | three independent numbers (tab, order panel, vendor form) | order quantity ≠ BOM quantity | `assemblyQty` in the document; `smt_order.number` from it | keep them separate (current bug) | an order now changes when the user edits the BOM | `Manufacture.tsx:26`, `order.tsx` `QUANTITIES` |
| **Ordering** | `fabricate()` regenerates the BOM | the buyer and the designer see different parts | `prepareOrder`/`submitOrder` + `assemblyBom` injection; `kicad-cli` only for positions | rewrite `placeOrder` (unnecessary); bypass `hardware-artifacts` (loses validation/auth) | one new optional parameter in a shared service | `service.ts:1644-1745,1800-1867` |
| **Recovery** | none for the BOM; temp+rename for the file | a crash mid-save loses the edit | write-on-mutation + shadow copy + schema validation on read | journal (overkill) | 2× writes | `manufacturing-host.mjs:56-59` |
| **Migration** | n/a | users have `hq-bom.json` with real selections | import on first read, never write back, report unresolvable refs | ignore the legacy file (loses work) | one-time ambiguity for renumbered parts | `bom-snapshot.ts:71` |

### 18.2 Recommended architecture in one paragraph

Keep KiCad as the owner of design truth and keep the 23-column CSV as the reporting contract. Introduce a single `BomDocument` per project, stored in the plugin's existing `storageDomain` facility under a key derived from the canonical `.kicad_pro` path, with rows keyed by KiCad symbol UUID so that reference renumbering, value edits and re-matching cannot destroy a procurement decision. Reconcile design fields incrementally from the typed `ProjectModel` the Workbench already parses, using `kicad-cli` only to validate inclusion. Expose that document through one store, mutated by an optimistic-revision `PATCH` route and by a `bom_*` agent-tool family, and rendered by the existing `BomGrid`. Make ordering a two-step operation — `prepareOrder` produces an immutable snapshot whose bytes are validated and hashed, `submitOrder` uploads exactly those bytes through the existing `hardware-artifacts` service — and let that service accept a supplied assembly BOM instead of regenerating one. Every PCBA order, human or agent, then consumes the same document revision, and the `kicad-cli` BOM stops being a procurement source.

### 18.3 Implementation boundaries (what a reviewer should refuse)

* a second BOM store, cache, or snapshot for the agent;
* any write to `design.*` outside the reconciler;
* any order path that calls `exportBom` when a canonical BOM exists;
* any use of reference designators as a persistent key;
* any merge of `ProcurementStatus` and `MatchStatus`;
* any change to `smtOrderForm` / `pcbOrderForm` / the vendor CSV header;
* any new database, event log, or distributed coordination mechanism.

### 18.4 Highest-value, lowest-risk first commits

1. `AssemblyBom` parameter in `hardware-artifacts` (no behaviour change) — 1 file, 2 call sites.
2. `BomDocument` type + zod schema + `BomStore` with `storageDomain`, no UI change, exercised by tests only.
3. Legacy `hq-bom.json` importer + a test proving selections survive.
4. `GET/PATCH /bom` and a read-only grid fed by the store.
5. `buildOrderBom` + `prepareOrder` behind a flag, with T-11 as the gate.

Steps 1–3 are individually reviewable, individually revertable, and together remove the three defects that matter most: lost selections (D1), path-keyed documents (D2), and the buyer/designer BOM split (§9.2).


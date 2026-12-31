# Agent Implementation Spec: Huaqiu EE Studio Workbench Redesign

**Reference Prototype:** `manufacture_prototype.html`
**Target Surfaces:** All right-pane workbench tabs in Huaqiu EE Studio:
1. **`Manufacture`** (`BOM`, `Gerber`, `Placement file`, new **`Place Order`** tab)
2. **`3D / CNC order`** (existing closable setup tab, synced from `Place Order` and `Mech`)
3. **`Circuit design`** (`Schematic`, `PCB`)
4. **`3D model`** (interactive 3D PCB viewer)
5. **`Mech`** (interactive 3D mechanical CAD viewer)
6. **`Review`** (side-by-side cross-probed Schematic + PCB + ERC/DRC summary)
7. **`Orders`** (Huaqiu order feed, filters, status mapping, copy ID, details modal & reorder)

---

## 1. Objectives

1. **Deduplicate `Manufacture` engineering tabs & add a dedicated `Place Order` tab:**
   - Remove the duplicated `Assemblies` input, `Query Huaqiu prices` button, `BOM purchase` summary card, `Bare PCB` / `SMT assembly` price & order cards, and the `N mechanical part(s) detected` banner from **`BOM`**, **`Gerber`**, and **`Placement file`**.
   - Move all quoting and ordering controls into a new 4th sub-tab inside `Manufacture`: **`Place Order`**.
   - Include **3D Printing** and **CNC Machining** order entrypoints alongside **Bare PCB** and **PCBA (SMT)** inside **`Place Order`**, wired into the existing **`3D / CNC order`** workbench tab with pre-filled models and presets.
2. **Decouple BOM matching from `Query Huaqiu prices`:**
   - `Query Huaqiu prices` must **no longer implicitly/silently perform BOM matching** for unmatched parts.
   - Add an explicit **`Match BOM parts`** button (in both the **`BOM`** tab toolbar and the **`Place Order`** control bar) to trigger BOM matching on demand.
   - If `Query Huaqiu prices` runs while BOM lines remain unmatched, still fetch and display PCB and SMT assembly quotes, leave unmatched parts untouched, and show a clear amber warning banner with a **`Match BOM parts & re-quote`** action.
3. **Unify design tokens, toolbars, and cross-tab UX across all remaining workbench tabs:**
   - Apply the same surface hierarchy, green primary CTA token (`#1F6B43`), pill styles, borders, typography, and preview toggle casing (`Close preview` / `Open preview`) across **`Circuit design`**, **`3D model`**, **`Mech`**, **`Review`**, and **`Orders`**.
   - Unify the floating 3D CAD toolbar across **`3D model`** and **`Mech`** (English labels, working `Materials`, `Section`, camera presets, grid, lighting, and viewport interaction hint).
   - Enable bidirectional cross-probing (`Schematic ↔ PCB ↔ Review ↔ BOM`) and consistent navigation shortcuts between engineering, review, ordering, and order history.
   - Upgrade **`Orders`** with live service-count filter tabs, search + status filters, human-readable status pills (keeping raw codes in tooltips/details), one-click order ID copy, inline SVG/model thumbnails, and a **View details** modal with progress stepper and **`Reorder`**.

---

## 2. Step 0: Codebase Discovery (Read First)

Before editing any file, inspect the repository to locate:

1. The right-pane workbench shell, top document tab strip (including closable `3D / CNC order` tab and `+` button), and right vertical icon rail (`Sch`, `PCB`, `3D`, `Mech`, `Review`, `Fab`, `Orders`).
2. **`Manufacture` / `Fab`**: root view, sub-tab switcher (`BOM`, `Gerber`, `Placement file`), `BOM` table/toolbar/search modal/PCB preview, `Gerber` viewer, `Placement file` CSV table, and the duplicated quote/order header block.
3. **`Query Huaqiu prices`** handler/service/store action — **identify the exact line(s) where implicit BOM matching currently happens**.
4. **`Mech` & `3D / CNC order`**: existing `Place 3D printing order` / `Place CNC machining order` buttons, 3D viewer toolbar & materials/section logic, and `3D / CNC order` tab creation/focusing/pre-fill contract.
5. **`Circuit design` (`Schematic` & `PCB`)**: viewers, zoom/pan handlers, `Hierarchy` drawer, `Layer` drawer, `选择过滤器` popover, and preview toggle controls.
6. **`3D model`**: PCB 3D viewer, floating toolbar component (check if it can share a component with `Mech`), KiCad launch button.
7. **`Review`**: dual-pane viewer, preview toggles, existing ERC/DRC check results (if available), and selection/cross-probe hooks.
8. **`Orders`**: order list view, order status enum/raw codes, refresh logic, pagination/filter state, and details drawer/modal.
9. Project conventions: framework, state management, Tailwind/CSS tokens, i18n keys (English / Simplified Chinese), and test/build commands.

Adapt all file paths, component names, and store conventions to match the actual codebase. Do **not** assume the prototype's vanilla HTML/JS structure.

---

## 3. Scope Guardrails & Non-Goals

- **Preserve** existing Gerber parsing/rendering, placement CSV parsing, KiCad project launching, `Reconcile with design`, `Export CSV`, `Add part`, manual per-row `Search`, `SolidCraft` launching, and actual WebGL/Three.js/Canvas renderers inside `3D model` and `Mech`.
- **Preserve** the existing `3D / CNC order` setup layout and Huaqiu quote handoff logic (do **not** rebuild the 3D/CNC form inside `Place Order`; link into the existing workbench tab).
- **Preserve** existing API contracts unless a clean client-side separation of catalog matching and price querying is required.
- **Do not** redesign the left workspace sidebar or the center AI chat pane.
- **Keep** intentional Chinese/domain localization labels (`待查询`, `Manual quote`, `选择过滤器`, `树脂`, `尼龙`, `工程塑料`, `铝合金`, `铝合金6061`, `Ra3.2`, `GB/T 1804-2000 M级`, `打磨`, `喷砂`, `拉丝`, `普通阳极氧化`, `硬质阳极氧化`, `导电氧化`, `哑光`/`亮光`), while aligning **toolbar chrome** across `3D model` and `Mech` to match the active UI locale consistently (prototype uses English: `Materials`, `Section`, `ISO`, `Front`, `Top`, `Right`).

---

## 4. Information Architecture (Before vs. After)

| Surface / Element | Before | After |
| :--- | :--- | :--- |
| `Manufacture` sub-tab bar | `BOM` \| `Gerber` \| `Placement file` | `BOM` \| `Gerber` \| `Placement file` \| **`Place Order`** (+ live status pill) |
| `Assemblies [N] sets` input | Duplicated in all 3 tabs | **`Place Order` only** |
| `Query Huaqiu prices` button | Duplicated in all 3 tabs (implicitly auto-matches BOM) | **`Place Order` only** (decoupled; does **not** auto-match BOM) |
| `Match BOM parts` button | Missing (implicit inside query) | **Explicit button** in `BOM` toolbar **and** `Place Order` bar |
| `BOM purchase`, `Bare PCB`, `SMT assembly` cards | Duplicated in all 3 tabs | **`Place Order` only** |
| `N mechanical part(s) detected` banner | Duplicated in all 3 tabs (links to Mech) | **`Place Order` → Mechanical Manufacturing** (3DP + CNC cards + `Inspect in Mech 3D viewer →`) |
| `3D printing` & `CNC machining` entrypoints | `Mech` tab only | **`Place Order`** cards **and** existing `Mech` tab buttons (both open the synced `3D / CNC order` tab) |
| Preview toggle casing | Mixed (`ClosePreview` / inconsistent) | Standardized **`Close preview` / `Open preview`** across `BOM`, `Schematic`, `PCB`, and `Review` |
| `Circuit design` (`Sch` / `PCB`) | Bare viewers, `> Hierarchy` placeholder, no zoom bar | Unified header, `− 100% + Fit` zoom, interactive `Hierarchy` drawer, `Layer` + `选择过滤器` popovers, click-to-inspect floating pill with **`Open in BOM →`** |
| `3D model` vs `Mech` | Inconsistent toolbars & mixed language (`材质`/`剖切` vs `Materials`/`Section`) | **Shared CAD toolbar component**, synced tokens, working `Materials` / `Section` / views / grid / light, bottom-left `Drag to rotate · scroll to zoom`, and `Order PCB / PCBA →` on `3D model` |
| `Review` | Duplicate `ClosePreview` controls, no layout toggle, no checks summary, disconnected panes | **`Hide Sch`/`Show Sch`**, **`Hide PCB`/`Show PCB`**, **`Split | Stacked`** toggle, collapsible **`ERC / DRC Summary`**, synced bidirectional cross-probing + bottom inspector bar |
| `Orders` | Plain filter buttons, raw `Status 100`/`Status 99`, no search/copy/details view | Live **count chips**, search + status dropdown, color-coded service badges, copyable order IDs, human-readable status pills (raw code in tooltip), **View details** modal with 5-step progress stepper & **`Reorder`**, and **`+ New Order`** CTA |

---

## 5. `Manufacture` & `3D / CNC order` Specifications

### 5.1 Manufacture Header & Sub-Tab Bar
- Keep the project path bar (`MiniFan · /path/to/project`) and `Refresh` button.
- Render 4 sub-tabs: `BOM`, `Gerber`, `Placement file`, **`Place Order`** (with badge pill `4` representing the 4 manufacturing services).
- Right-aligned live status pill reflecting shared state:
  - Unmatched & unquoted (amber): `{matched}/{total} matched · Unquoted`
  - Partially/fully matched & unquoted (blue): `{matched}/{total} matched · Ready to quote`
  - Quoted with unmatched parts remaining (amber): `PCB/SMT quoted · {unmatched} unmatched`
  - All matched & quoted (green): `{matched}/{total} matched · Quoted`

### 5.2 Deduplicated Engineering Tabs
1. **`BOM` tab**
   - Retain only: `Schematic` select, `Board file` select, `Close preview` / `Open preview` toggle.
   - Action toolbar:
     - **NEW:** **`Match BOM parts`** (primary green `#1F6B43`). Shows `Matching...` (disabled) while running, and `BOM matched ({total}/{total})` when all lines are matched.
     - Keep `Reconcile with design`, `Export CSV`, and revision timestamp.
   - Inline progress bar directly below the toolbar while `isMatching === true`.
   - Retain filter tabs (`All parts`, `Selected`, `Unmatched`), search input, `Add part`, BOM data table, and collapsible PCB preview.
   - Subtle 1-line handoff footer: *"Pricing, quoting, and PCB / PCBA / 3D / CNC order placement now live in the dedicated Place Order tab."* + `Go to Place Order →`.
2. **`Gerber` tab**
   - Retain only: `Board file` select, `Layer` select, `Open Gerber file`, quick layer chips (`F_Cu`, `B_Cu`, `F_Mask`, `F_SilkS`, `Edge_Cuts`), full-height Gerber viewer/HUD, and layer parsing note block.
   - 1-line footer with `Go to Place Order →`.
3. **`Placement file` tab**
   - Retain only: `Board file` select, filename (`*-positions.csv`), `Open placement file`, `Export CSV`, and full-height centroid table (`Ref`, `Val`, `Package`, `PosX`, `PosY`, `Rot`, `Side`).
   - 1-line footer with `Go to Place Order →`.

### 5.3 New `Place Order` Tab
Scrollable layout (`gap: 16px`, responsive 1-col on narrow panes / `md:grid-cols-2` for card grids):

#### A. Unified Quoting & Matching Control Bar
- Surface `#F7F7F3`, border `#DFDFD7`, `rounded-xl`.
- Left: `Assemblies` numeric input (`min=1`) + `sets`.
- Right:
  1. Outlined green **`Match BOM parts ({matched}/{total})`** (switches to `Matching...` while running, `BOM matched ({total}/{total})` when complete).
  2. Solid green **`Query Huaqiu prices`** (`Querying...` while running; **MUST NOT** call auto-match).
- Below buttons:
  - Inline async progress bar while `isMatching === true`.
  - **Conditional Warning Banner** (visible **only** when `pricesQueried && unmatchedCount > 0`):
    - Amber surface (`#FEF6E7`), border (`#F3D299`).
    - Copy: **"Bare PCB & SMT fees quoted, but {unmatchedCount} BOM part(s) are still unmatched. `Query Huaqiu prices` no longer silently auto-matches parts."**
    - Action button: **`Match BOM parts & re-quote`** (runs explicit matching, then re-runs price query automatically upon success).

#### B. Section 1: Electronics Manufacturing
- Header: `Electronics Manufacturing`, subtitle with board/revision, right link `Review BOM parts →` (switches to `BOM`).
- Consolidated `BOM purchase` summary strip: `BOM purchase` badge, status title, line-count metadata, right-aligned total matched parts cost (`—` if 0 matched).
- **2-column sibling card grid:**
  1. **Bare PCB Card:** `PCB` green badge + `Bare PCB`, quoted price or `待查询`, hover tooltip `Hover for PCB parameters`, Gerber meta + `{assemblies} pcs`, primary green **`Place PCB order`**.
  2. **SMT Assembly Card:** `PCBA` blue badge + `SMT assembly`, quoted total (SMT fee + matched BOM cost) or `待查询`, dynamic breakdown description (explicitly noting excluded unmatched lines when applicable), centroid meta + `{assemblies} sets · {placementCount} pts/board`, primary green **`Place assembly order`**.

#### C. Section 2: Mechanical Manufacturing
- Header: `Mechanical Manufacturing`, badge `{count} mechanical part(s) detected (.stl / .step / .stp)`, right link `Inspect in Mech 3D viewer →` (activates `Mech`).
- Empty state: if `0` mechanical parts exist, show a compact card offering to browse/detect a `mechanical/` folder or jump to `Mech`.
- **2-column sibling card grid (never nest CNC inside 3DP):**
  1. **3D Printing Card:** `3DP` teal badge + `3D printing`, right label `Manual quote`, interactive CAD file multi-select pills, quick process pills (`Resin (SLA)`, `Nylon (SLS)`, `PLA (FDM)`), teal **`Place 3D printing order →`** (`#0F766E`).
  2. **CNC Machining Card:** `CNC` slate badge + `CNC machining`, right label `Manual quote`, interactive CAD file multi-select pills, quick material pills (`AL6061`, `AL7075`, `SUS304`), ink **`Place CNC machining order →`** (`#222520`).

### 5.4 Decoupled Matching & Quoting State Matrix

| Action / State | `matchedCount` | `pricesQueried` | PCB / SMT Price | Warning Banner | Toast Feedback |
| :--- | :---: | :---: | :--- | :---: | :--- |
| Initial load | `0` | `false` | `待查询` | Hidden | None |
| Click `Query Huaqiu prices` while unmatched | `0` (or `< total`) | `true` | **Quoted** (excludes unmatched parts) | **Visible** (`Match BOM parts & re-quote`) | Warning: PCB & SMT quoted; BOM parts were NOT auto-matched |
| Click `Match BOM parts` (from `BOM` or `Place Order`) | `total` | unchanged | Unchanged until re-quoted (or keep prior fees per backend policy) | Hidden once `unmatched === 0` | Success: explicitly matched N BOM line(s) |
| Click `Match BOM parts & re-quote` | `total` | `true` | **Re-quoted** with full BOM + PCB + SMT | Hidden | Success: matched + full prices updated |
| Click `Query Huaqiu prices` after all matched | `total` | `true` | **Full quote** | Hidden | Success: full PCB, SMT & BOM prices updated |

### 5.5 `3D / CNC order` Workbench Tab Integration & Pre-Fill Contract
Both **`Place Order`** cards and **`Mech`** tab buttons invoke the same helper:
1. Open/focus the closable **`3D / CNC order`** workbench tab (re-open it if previously closed; also reachable via the header `+` button).
2. Switch the segmented toggle (`3D printing` | `CNC machining`) to the requested mode.
3. Sync checked model file IDs from the caller (`Place Order` card pills or active `Mech` viewer model).
4. Map quick presets to the live catalog (preserve existing `3D / CNC order` setup layout: `1 Model File & Geometry` with `Length / Width / Height / Volume / Area`, `2 Material Selection`, `3 Machining Specifications` for CNC, `Surface Finish & Post-Processing`, sticky `Order Summary`):
   - **3DP:** `SLA` → `树脂` (`HQ 9660`, `白色`); `SLS` → `尼龙` (`PA12 尼龙 (SLS)`); `FDM` → `工程塑料` (`ABS-M30` / `PLA`).
   - **CNC:** `AL6061` → `铝合金` (`铝合金6061`); `AL7075` → `铝合金` (`铝合金7075`); `SUS304` → `不锈钢` (`SUS304`).
   - Keep `打磨` (`粗磨`/`精磨`) for 3DP, and `喷砂`, `拉丝`, `普通阳极氧化` (10 matte/gloss color swatches), `硬质阳极氧化` (`本色`/`黑色`), and `导电氧化` (`本色`) for CNC.
5. Keep `Order Summary` displaying **`Manual quote`** consistently with `Place Order` cards.
6. Disable `Continue to Quote on Huaqiu ↗` when zero model files are checked.
7. Format mixed CJK + numeric alloy strings cleanly (`铝合金 6061`, without splitting Latin codes like `SUS304`).
8. When an order/quote draft is created from any modal (`pcb`, `pcba`, `3dp`, `cnc`), prepend it to the `Orders` list so switching to `Orders` immediately reflects it.

---

## 6. Unified UX & Token Spec for All Other Workbench Tabs

### 6.1 Global Right Rail ↔ Document Tab Sync
- Maintain bidirectional active-state syncing between the right vertical icon rail and the top document tab strip:
  - `Sch` ↔ `Circuit design` (`Schematic` sub-tab)
  - `PCB` ↔ `Circuit design` (`PCB` sub-tab)
  - `3D` ↔ `3D model`
  - `Mech` ↔ `Mech`
  - `Review` ↔ `Review`
  - `Fab` ↔ `Manufacture`
  - `Orders` ↔ `Orders`
- Active document tab: `bg-white`, `font-semibold`, `text-[#222520]`, `border-b-2 border-[#222520]`.
- Active rail button: `bg-[#EBF3FC]`, `text-[#1E60B5]`, `font-semibold`.

### 6.2 `Circuit design` (`Schematic` & `PCB`)
- **Unified header:** Project path strip + `Refresh`, followed by sub-tab bar matching `Manufacture` styling:
  - Primary green active pill (`Schematic` | `PCB`), secondary buttons (`Board 3D ↗` → activates `3D model`, `Open in KiCad ↗`), right-aligned link `Open side-by-side Review →`.
- **Sub-toolbar (both `Schematic` and `PCB`):**
  - Left: file selector (`Schematic` / `Board file`) + **`Close preview` / `Open preview`** (consistent casing).
  - Right: segmented zoom bar (`−` | `{N}%` | `+` | `Fit`, clamped `60%–200%`), plus `A4 · Rev A` badge on `Schematic` or `Place Order →` shortcut on `PCB`.
- **`Schematic` canvas (`#F5F4EE` subtle grid):**
  - Collapsible top-left **`› Hierarchy`** drawer listing active root sheet (`1/1`) and clickable component chips (`R1`, `R2`, `R3`, `C1`, `C2`, `Q1`, `SW1`, `J1`, `J2`) to jump/highlight.
- **`PCB` canvas (`#F6F5F0` dot grid):**
  - Collapsible top-left **`› Layer`** popover with colored layer toggles (`F.Cu`, `F.Mask`, `F.Silkscreen`, `Edge.Cuts Outline`).
  - Collapsible bottom-left **`▸ 选择过滤器`** popover (`Components`, `Copper Tracks`, `Silkscreen Text`).
- **Click-to-inspect floating pill** (bottom-center dark pill `#222520/95` on both views):
  - Displays selected ref (`amber-300`), value + package, nets, and **`Open in BOM →`** (switches to `Manufacture → BOM`, filters the BOM table by that ref, and highlights the component in the BOM PCB preview).

### 6.3 `3D model` (Interactive 3D PCB Viewer)
- **Header:** status dot, `3D model` title, project chip (`MiniFan`), KiCad version pill (`KiCad 10.0.7` green-soft), right-aligned **`Order PCB / PCBA →`** shortcut (green-soft pill) and `Open in KiCad` button (with green dot), plus board selector + monospace file path on row 2.
- **Viewport:** uses the **shared floating CAD toolbar** (see 6.4) with PCB-specific materials (`FR-4 Green`, `Huaqiu Blue`, `Matte Black`, `Bare Copper`), working `Section` cutaway slice toggle (amber active state), camera presets (`ISO`, `Front`, `Top`, `Right`), `#` grid toggle (green active state), and `☼` lighting toggle.
- Bottom-left translucent pill: `Drag to rotate · scroll to zoom`.

### 6.4 `Mech` & Shared Floating CAD Toolbar
- **Header:** keep `Detected folder`, `Open folder`, `Auto-detect`, `Browse folder` + `{count} CAD files` green-soft badge on row 1; `Mechanical part` selector, `Open in SolidCraft ↗`, **`Place 3D printing order`** (teal pill), and **`Place CNC machining order`** (slate pill) on row 2.
- **Shared Floating CAD Toolbar** (reused identically by both `3D model` and `Mech`):
  - Container: `bg-white/95 backdrop-blur border border-[#DFDFD7] rounded-lg shadow-md`.
  - Controls: `⛶` (reset ISO view) | `Materials ▾` swatch dropdown (`Standard Steel`, `Aluminum 6061`, `Resin (SLA)`, `Nylon PA12` on `Mech`) | `Section` toggle | `ISO` / `Front` / `Top` / `Right` presets | `#` grid toggle | `☼` lighting toggle.
  - Standardize English labels on `Mech` (replacing mixed `材质` / `剖切` / `前视图` / `顶视图` / `右视图` so both 3D viewports match seamlessly — or bind both to the same i18n keys).
- Bottom-left translucent pill: `Drag to rotate · scroll to zoom`.

### 6.5 `Review` (Side-by-Side Cross-Probed Review)
- **Header:** project path strip + `Refresh`.
- **De-duplicated Toolbar:**
  - Replace duplicated `ClosePreview` buttons with compact **`Hide Sch` / `Show Sch`** and **`Hide PCB` / `Show PCB`** toggles alongside compact `Sch` and `PCB` file selectors.
  - Add **`Split | Stacked`** segmented layout toggle (collapses cleanly to 1-column when either pane is hidden or on narrow widths).
  - Show **`Cross-probe synced`** green-soft status pill.
- **Collapsible `ERC / DRC Summary` strip:**
  - Displays summary counts (`0 Errors`, `1 Warning`, `2 Passed`) + `Proceed to Place Order →`.
  - Expanding reveals individual check rows with severity dot and **`Focus {Ref}`** button that highlights the component on both Schematic and PCB panes simultaneously.
- **Dual Viewport:** clicking any component on **either** `Schematic` or `PCB` highlights it on **both** panes (`selectedComponentRef` shared with `Circuit design`) and updates the floating pills (`› Hierarchy`, `› Layer`, `▸ 选择过滤器`).
- **Shared Bottom Cross-Probe Bar:** displays ref badge (amber-soft), value, role description, nets (monospace), **`Open in BOM →`**, and **`View 3D →`**.

### 6.6 `Orders` (Upgraded Order History)
- **Header:** `Huaqiu orders`, `Refresh`, `Last refreshed {timestamp}`, and primary green **`+ New Order`** button (routes to `Manufacture → Place Order`).
- **Filter & Search Bar:**
  - Service filter chips with **live counts**: `All ({n})`, `PCB ({n})`, `PCBA ({n})`, `3D printing ({n})`, `CNC machining ({n})`.
  - Search input (`Search file, ID, material...`).
  - Status dropdown (`All statuses`, `Unpaid`, `In review / Draft`, `Approved`).
- **Order Cards:**
  - Left thumbnail matched to service (`3DP` blue/teal mesh preview, `CNC` machined preview, `PCB` green board preview, `PCBA` blue chip badge).
  - Filename button (middle-truncated on long names with full filename in `title` tooltip, opens **View details** modal) + color-coded service badge (`3D printing` teal, `CNC machining` slate, `PCB` green, `PCBA` blue).
  - Monospace order ID with **one-click copy** button (`⧉` + toast feedback) and formatted specification line (`铝合金 6061`, not `铝合金6061`).
  - Metadata row: date/time, `×{qty}`, monospace total price, **human-readable status pill** with raw code in tooltip, and independent amber **`Unpaid`** pill when `!paid`.
  - Right actions: **`View details`** and **`View on Huaqiu ↗`**.
- **Status Code Mapping Table** (adapt to backend enum dictionary):
  | Raw Code / Text | Display Label | Badge Tone |
  | :--- | :--- | :--- |
  | `Status 100` | `Pending review` | Neutral surface (`#F7F7F3` / `#DFDFD7`) |
  | `Status 200` | `In review` | Neutral surface (`#F7F7F3` / `#DFDFD7`) |
  | `Status 99` | `Draft` | Blue soft (`#EBF3FC` / `#1E60B5`) |
  | `审核通过` | `Approved` | Green soft (`#EBF4EE` / `#1F6B43`) |
  | `!paid` (orthogonal flag) | `Unpaid` | Amber soft (`#FEF6E7` / `#B45309`) |
- **Order Details Modal (`View details`):**
  - Header: service badge, monospace order number, full filename.
  - **5-step manufacturing stepper:** `Submitted` → `DFM Review` → `Payment` → `Production` → `Shipped`.
  - Structured 2-column grid: Status (with raw code in parentheses), Payment (`Paid` / `Unpaid`), Quantity, Order Total, Specification, Created timestamp.
  - Footer: **`Reorder`** (routes `3dp`/`cnc` to `3D / CNC order` in matching mode; `pcb`/`pcba` to `Manufacture → Place Order`), `Close`, and `View on Huaqiu ↗`.

### 6.7 Cross-Tab Navigation & Cross-Probing Matrix

| Source Tab & Trigger | Destination Tab / Action | Pre-filled State |
| :--- | :--- | :--- |
| `BOM` / `Gerber` / `Placement file` → `Go to Place Order →` | `Manufacture → Place Order` | Shared BOM/assemblies/quote state |
| `Place Order` → `Review BOM parts →` | `Manufacture → BOM` | Preserves filter/match state |
| `Place Order` / `Mech` → `Place 3D printing / CNC order` | `3D / CNC order` | Mode (`3dp`/`cnc`), checked CAD files, preset |
| `Circuit design` / `Review` → `Open in BOM →` | `Manufacture → BOM` | BOM search set to `{ref}`, PCB preview ring highlighted |
| `Circuit design` → `Board 3D ↗` / `Review` → `View 3D →` | `3D model` | Same active board file |
| `Circuit design` → `Open side-by-side Review →` | `Review` | Preserves `selectedComponentRef` |
| `3D model` → `Order PCB / PCBA →` | `Manufacture → Place Order` | Same board file |
| `Orders` → `+ New Order` | `Manufacture → Place Order` | Current project ready to quote/order |
| `Orders` → `View details` → `Reorder` | `3D / CNC order` (`3dp`/`cnc`) or `Place Order` (`pcb`/`pcba`) | Matching service mode |

---

## 7. Illustrative Shared State Contract

Adapt these interfaces to the repository's existing store/hooks/types:

```ts
export type DocTab = 'circuit' | '3d' | 'mech' | 'review' | 'fab' | '3dcnc' | 'orders';
export type CircuitSubTab = 'sch' | 'pcb';
export type FabSubTab = 'bom' | 'gerber' | 'placement' | 'order';
export type ReviewLayout = 'split' | 'stack';
export type ServiceKind = 'pcb' | 'pcba' | '3dp' | 'cnc';
export type MechanicalOrderMode = '3dp' | 'cnc';
export type Print3dPreset = 'SLA' | 'SLS' | 'FDM';
export type CncAlloyPreset = 'AL6061' | 'AL7075' | 'SUS304';

export interface Open3dCncOrderPayload {
  mode: MechanicalOrderMode;
  selectedModelIds: string[];
  print3dPreset?: Print3dPreset;
  cncPreset?: CncAlloyPreset;
  source: 'place_order' | 'mech_viewer' | 'orders_reorder';
}

export interface OrderRecord {
  id: string;
  service: ServiceKind;
  orderNo: string;
  file: string;
  spec: string;
  date: string;
  qty: number;
  price: string;
  rawStatus: string;
  statusLabel: string;
  statusTone: 'approved' | 'review' | 'draft';
  paid: boolean;
  step: number; // 1..5 mapping to Submitted -> Shipped
}

export interface WorkbenchState {
  activeDocTab: DocTab;
  activeCircuitTab: CircuitSubTab;
  activeFabTab: FabSubTab;

  // Shared cross-probing across Circuit design, Review, and BOM
  selectedComponentRef: string | null;
  schZoom: number;
  pcbZoom: number;
  pcbLayers: { fcu: boolean; mask: boolean; silk: boolean; outline: boolean };
  pcbFilters: { comps: boolean; tracks: boolean; text: boolean };
  reviewLayout: ReviewLayout;
  reviewShowSch: boolean;
  reviewShowPcb: boolean;

  // Shared CAD viewer options
  mechMaterial: 'steel' | 'aluminum' | 'resin' | 'nylon';
  mechSection: boolean;
  board3dMaterial: 'green' | 'blue' | 'black' | 'copper';
  board3dSection: boolean;

  // Manufacture / Place Order state
  assemblies: number;
  isMatching: boolean;
  isQueryingPrices: boolean;
  pricesQueried: boolean;
  pcbQuotedPrice: number | null;
  smtFeeQuoted: number | null;
  mech3dSelectedIds: string[];
  mechCncSelectedIds: string[];
  print3dPreset: Print3dPreset;
  cncPreset: CncAlloyPreset;

  // Orders filters
  ordersFilter: 'all' | ServiceKind;
  ordersStatusFilter: 'all' | 'unpaid' | 'review' | 'approved';
  ordersSearch: string;
  ordersHistory: OrderRecord[];
}

export interface WorkbenchActions {
  /** Explicitly runs catalog matching for unmatched BOM rows only. */
  matchBomParts(options?: { reQueryAfter?: boolean }): Promise<void>;
  /** Quotes PCB & SMT (and prices already-matched BOM parts). MUST NOT auto-match unmatched parts. */
  queryHuaqiuPrices(): Promise<void>;
  /** Opens/focuses the existing 3D / CNC order workbench tab with pre-filled state. */
  open3dCncOrderTab(payload: Open3dCncOrderPayload): void;
  /** Selects a component ref and syncs highlights across Schematic, PCB, and Review. */
  selectComponent(ref: string | null): void;
  /** Switches to Manufacture -> BOM, filters to ref, and highlights PCB preview. */
  jumpToBomPart(ref: string): void;
}
```

---

## 8. Shared Design Tokens & Component Conventions

Use existing repository tokens if defined; otherwise align with:

| Token | Hex | Usage |
| :--- | :--- | :--- |
| Sidebar | `#EEECE5` | Left workspace rail |
| Background Canvas | `#F5F3EB` | Shell backdrop, schematic area backdrop |
| Panel / Tab Header | `#FAF9F5` | Workbench tab strip, right icon rail, Orders backdrop |
| Surface | `#F7F7F3` | Control bar, table headers, neutral chips/badges |
| Border | `#DFDFD7` | Cards, inputs, dividers |
| Ink (Primary text) | `#222520` | Headings, CNC CTA, dark floating inspector pills |
| Muted text | `#6D7069` | Labels, helper text |
| Faint text | `#969991` | Placeholders, secondary metadata |
| Huaqiu Green | `#1F6B43` (hover `#175434`) | Active sub-tab, `Match BOM parts`, `Query Huaqiu prices`, PCB/PCBA CTAs, `+ New Order`, grid active |
| Green Soft / Border | `#EBF4EE` / `#BBD7C6` | Matching progress, quoted pills, `Approved`, `Cross-probe synced`, `0 Errors` |
| PCBA Blue / Soft | `#1E60B5` / `#EBF3FC` | Active right rail icon, `PCBA` chip, `Draft`, matched-not-quoted pill |
| 3DP Teal | `#0F766E` (hover `#0D625B`) | `3DP` chip, `Place 3D printing order` button |
| Warning Amber / Soft / Border | `#B45309` / `#FEF6E7` / `#F3D299` | Partial-quote warning banner, `Unpaid` / `Unmatched`, active `Section` button, DRC warning |

**Typography & UI rules:**
- `Inter` with `"PingFang SC"`, `"Microsoft YaHei"` fallbacks; `ui-monospace` for SKUs, MPNs, order numbers, coordinates, Gerber logs, file paths, and prices.
- Standardize button casing: `Close preview` / `Open preview`, `Hide Sch` / `Show Sch`, `Hide PCB` / `Show PCB`.
- Use non-blocking toast notifications for copy, refresh, matching, price query, and draft order feedback (no native `alert`/`confirm`).
- Dismiss all modals via backdrop click and `Escape` key.

---

## 9. Step-by-Step Implementation Checklist

1. **Extract shared UI primitives:** Shared floating CAD toolbar (for `3D model` + `Mech`), status badge pill, project path header, `Close preview` / `Open preview` toggle, and cross-probe inspector pill.
2. **Isolate & decouple `Manufacture`:**
   - Remove duplicated `Assemblies`, `Query Huaqiu prices`, `BOM purchase`, `PCB`/`PCBA` cards, and mechanical banner from `BOM`, `Gerber`, and `Placement file`.
   - Remove implicit BOM matching from `queryHuaqiuPrices()` and expose explicit `matchBomParts({ reQueryAfter?: boolean })` with independent `isMatching` / `isQueryingPrices` flags and stale-request cancellation.
   - Add **`Place Order`** sub-tab (control bar + warning banner + Electronics + Mechanical sibling grids) and add explicit `Match BOM parts` + inline progress + `Go to Place Order →` footer on `BOM`.
3. **Unify `3D / CNC order` handoff:** Wire both `Place Order` mechanical cards, `Mech` buttons, and `Orders` **`Reorder`** action to `open3dCncOrderTab(payload)`. Confirm clean reopen after tab close.
4. **Upgrade `Circuit design` (`Sch` & `PCB`):** Add zoom bar, interactive `Hierarchy` drawer, `Layer` and `选择过滤器` popovers, `Open in BOM →` inspector pill, and `Board 3D ↗` / `Open side-by-side Review →` links.
5. **Unify `3D model` & `Mech`:** Swap both toolbars to the shared CAD toolbar with working `Materials` swatches, `Section` slice toggle, camera presets, `#` grid, lighting toggle, `Drag to rotate · scroll to zoom` hint, and `Order PCB / PCBA →` on `3D model`.
6. **Upgrade `Review`:** Replace duplicate preview toggles with `Hide Sch`/`Hide PCB`, add `Split | Stacked` toggle, collapsible `ERC / DRC Summary` with `Focus {Ref}`, wire shared `selectedComponentRef` across `Circuit design` and `Review`, and render the shared bottom cross-probe bar.
7. **Upgrade `Orders`:** Add live count badges on service chips, search input, status dropdown, order ID copy button, inline service thumbnails, human-readable status mapping with raw code tooltip, **`+ New Order`**, and **`View details`** modal with 5-step progress stepper and **`Reorder`**.
8. **Verify & test:** Run typecheck, linter, unit/integration tests (including decoupled `Query Huaqiu prices` behavior and order status mapping), and production build.

---

## 10. Acceptance Criteria

### Manufacture & `3D / CNC order`
- [ ] `BOM`, `Gerber`, and `Placement file` tabs no longer show `Assemblies`, `Query Huaqiu prices`, `BOM purchase`, `Bare PCB` / `SMT assembly` cards, or the mechanical parts banner; each shows only engineering tools/data + `Go to Place Order →`.
- [ ] `Place Order` tab hosts PCB, PCBA (SMT), 3D Printing, and CNC Machining entrypoints, with 3DP and CNC cards rendered side-by-side (never nested).
- [ ] Explicit **`Match BOM parts`** button exists in both `BOM` toolbar and `Place Order` control bar and stays synced with matched count and loading state.
- [ ] Clicking `Query Huaqiu prices` with unmatched BOM parts does **not** auto-match any row; PCB and SMT quotes display, the amber warning banner lists the unmatched count, and `Match BOM parts & re-quote` resolves both in one click.
- [ ] `Place 3D printing order` / `Place CNC machining order` from `Place Order`, `Mech`, and `Orders` (`Reorder`) all open/focus `3D / CNC order` with correct mode, checked CAD files, and preset; closing and reopening works cleanly.

### Other Workbench Tabs
- [ ] Right vertical icon rail and top document tab bar stay synced in both directions across all 7 workbench tabs.
- [ ] `Circuit design` (`Schematic` / `PCB`) supports zoom (`− / % / + / Fit`), `Hierarchy` drawer, `Layer` and `选择过滤器` popovers, standardized `Close preview`, and clicking any component surfaces the inspector pill with working **`Open in BOM →`**.
- [ ] `3D model` and `Mech` share identical floating CAD toolbar chrome, labels, `Materials`, `Section`, view presets, `#` grid, lighting, and bottom-left `Drag to rotate · scroll to zoom` hint.
- [ ] `Review` provides `Hide Sch`/`Hide PCB`, `Split | Stacked`, collapsible `ERC / DRC Summary` with `Focus {Ref}`, and true bidirectional cross-probing synced with `Circuit design`.
- [ ] `Orders` displays live service tab counts, working search + status filter, copyable order IDs, human-readable status pills with raw code tooltips, **`+ New Order`**, and **`View details`** modal with 5-step progress stepper and **`Reorder`**.
- [ ] Typecheck, lint, relevant tests, and production build pass.

---

## 11. Edge Cases to Watch

- **Zero mechanical parts detected:** Show an empty state inside Mechanical Manufacturing linking to browse/detect a folder or open `Mech`.
- **Manual single-row BOM match:** Selecting a SKU via the `BOM` table `Search` modal immediately updates `unmatchedCount`, header pill, warning banner, and `Match BOM parts (matched/total)`.
- **Changing `Assemblies` after querying:** Recompute or mark stale PCB/SMT/BOM totals consistently with existing quoting policy.
- **In-flight request races:** Switching projects, refreshing, or resetting cancels/ignores stale async match or price responses.
- **Zero checked models in `3D / CNC order`:** Keep `Continue to Quote on Huaqiu ↗` disabled until at least one model file is checked.
- **Both panes hidden in `Review`:** Display a centered empty state with quick `Show Sch` / `Show PCB` buttons (do not leave a blank viewport).
- **SVG bounding-box errors on collapsed previews:** Guard `getBBox()` calls when the `BOM` PCB preview is hidden.
- **Long filenames in `Orders`:** Truncate cleanly with middle-ellipsis while preserving the full filename in a hover `title` tooltip and the `View details` modal.
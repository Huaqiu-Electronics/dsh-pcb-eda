# @huaqiu/dsh-hardware-ui

Hardware Engineering product UI for the Huaqiu DSH Desktop profile.

## What it contributes

- **Four** persistent engineering destinations — Schematic, PCB, 3D CAD and
  Order Placing — reached from the entry points that own them (the workbench
  toolbar and its pages, the desktop Place Order menu, the agent). The panel does
  not navigate between them: each entry point opens the panel at the destination
  it means. DFM is out of scope for this POC and no mechanical-model destination
  exists; `mechanical[]` may still appear in a manifest for agent context, but it
  never drives the viewer.
- **No BOM destination.** The bill of materials is the Engineering Workbench's
  persisted document — the one parts are matched and orders are placed from — so
  this panel no longer previews a second BOM re-derived from the schematic with
  `kicad-cli`. A read-only copy here could only disagree with the one that gets
  bought.
- One `keepMounted` right-panel tab (`hardware-engineering`) that shows the one
  destination it was opened at, filling the panel, and renders that
  destination's artifact from its **saved** file: schematic and PCB through
  `@huaqiu/ecad-renderer`, 3D through the host-generated PCB GLB in Three.js
  (tracks and vias, pads and zone fills included, per the CLI's generation),
  plus deterministic selectors,
  explicit loading/error states and the canonical artifact identity. The tab
  chip is titled with the destination through the `sidebar.right.pane.tab.title`
  seat, because a type's `title(address)` is captured at open time and a later
  navigation only reveals the tab it already found.
- **Open in KiCad** lives in the viewer header and carries the exact resolved
  artifact (schematic → eeschema, PCB and 3D → pcbnew). There is no
  conversation-level native action: that seat could never resolve which artifact
  to open. SolidCraft has no native action in this POC.
- A Hardware Engineering settings section with KiCad and SolidCraft installation
  roots, persisted through DSH's host-backed config forms.
- Order Placing shows the selected board and its BOM context plus the exact
  existing agent tool calls (`hardware_quote_pcb`, `hardware_quote_smt`, `hardware_place_pcb_order`, and the
  workbench's `bom_prepare_order` → `bom_submit_order` for assembly). A PCB order
  is a gerber upload; a PCBA order is a snapshot of the Workbench BOM document,
  with component positions from the board. Huaqiu validates the submitted order.
- For PCB, PCBA, 3D printing and CNC orders, the agent reports the stable order
  link. Desktop resolves the current login through `POST /api/v1/hardware/order/resolve`
  before opening a Browser tab. The same flow handles automatic opens, clicks in
  old conversations and manual reopens. Each navigation carries the current
  `token` in the vendor URL.

All host-side work (discovery, hierarchy resolution, authorized reads, GLB
generation, installation probing, shell-free process creation) is delegated to
`@huaqiu/hardware-artifacts` through its same-origin `/api/v1/hardware/*` routes.
The browser half never touches Node APIs and never launches a process.

## Rendering dependencies

`@huaqiu/kicad-sexpr-parser`, `@huaqiu/ecad-renderer` and `three` are
**devDependencies**: they are inlined into `lib/client.js` at build time
(`tsdown.config.ts → deps.alwaysBundle`) because the DSH client ModuleLoader can
only `require` its own injected modules. Keeping them out of `dependencies`
keeps them out of the Desktop runtime closure.

## Extension points used

| Seat | Purpose |
|---|---|
| `sidebar.right.pane.tab` | artifact viewer body (`keepMounted`), one destination at a time |
| `sidebar.right.pane.tab.title` | the viewer's live chip title: the destination on screen |
| `settings.section` | CAD installation settings |
| `settings.section.icon` | the Hardware Engineering (`hardware-engineering`) nav glyph |

No DSH core change and no new runtime is required.

## Runtime states

Every mount is keyed by the navigation revision and owns an `AbortController`:
a superseded navigation disposes the previous renderer or GLB view instead of
painting over it. A missing project, a missing root schematic, an ambiguous
board set, an unconfigured or version-probe-failed KiCad installation, a source
that changed since it was selected, and a failed `kicad-cli` export each surface
as an explicit state rather than a blank canvas.

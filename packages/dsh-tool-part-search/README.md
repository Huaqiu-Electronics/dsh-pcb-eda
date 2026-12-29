# @huaqiu/dsh-tool-part-search

The Node plugin provides catalog queries, datasheets and KiCad library imports.
The five read-only tools require only the tool registry. Import activates when
both `fs` and `sandboxPolicy` are available. The `skills` service enables the
bundled `kicad-part-selection` skill. No HQ Edge service is required.

| Tool | Operation |
| --- | --- |
| `search_hqsch_parts` | `PartSearchService.searchParts` |
| `get_hqsch_part` | `PartSearchService.getPart` |
| `get_hqsch_supply_chain` | `PartSearchService.getSupplyChain` |

Search and detail expose `huaqiu_pn` when available. Use it with KiCad model tools.

| Tool | Effect |
| --- | --- |
| `get_kicad_component_models` | Inspect actual symbol and footprint data in memory |
| `get_kicad_datasheet` | Inspect structured data or bounded PDF text |
| `import_kicad_component` | Import a symbol and footprint by default, or just the symbol |

## Single and batch inputs

Keep the existing single-item arguments and output, or replace the identity
fields with an `items` array of 1–16 objects. Do not mix both forms.
All other options apply to the whole batch. For example:

- `search_hqsch_parts` accepts `{"items":[{"query":"SHT40"},{"query":"SGP40"}],"page_size":3}`.
- `get_kicad_datasheet` accepts `{"items":[{"manufacturer_id":"7189","mpn":"LIS2DW12TR"}],"query":"VDD"}`.
- `import_kicad_component` accepts `{"items":[{"huaqiu_pn":"G123"},{"huaqiu_pn":"G456"}],"projectDir":"board"}`. Replace example numbers with verified catalog IDs.

Batch results contain `total`, `succeeded`, `failed` and ordered `results`.
Each row has a zero-based `index` and either `value` (the original result)
or `error`. Counts include duplicate positions, but identical inputs run once.
A missing datasheet remains a normal result with `status: "missing"`.
Invalid identities reject the request before execution. Runtime failures are
isolated per item. Cancellation stops scheduling new work. Search and datasheet
batches use up to four workers. Imports run serially to protect project library
tables. Writes are not transactional. Check existing files before retrying failures.

## Project imports

Only datasheet queries use manufacturer ID and exact MPN. For models, pass
the exact `huaqiu_pn` from the catalog to inspect or import. Both tools use
one POST to `https://www.eda.cn/api/chiplet/products/downloadSymbolAndFootprint`.
The ZIP must contain a symbol and a footprint. Component imports link the
optional STEP under `${KIPRJMOD}/models/3d`; an archive without STEP is a
normal import with no additional warning.
Guarded DSH writes require lossless UTF-8 STEP content.
Import directly into an existing
project directory. Model inspection is optional. Both modes preserve
conflicting files and report the library ID and path.

- Omit `mode` or pass `"component"` to import both models. A missing model or
  a pin/pad number mismatch stops the import before writing.
- Pass `mode: "symbol"` for the former symbol-only operation. This does not
  import a footprint or check pad numbers.

Module footprint localization remains internal. The plugin no longer
registers separate symbol-only or module localization tools.

## Read-only model inspection

`validation.pinPadMatch` reports `number_sets_match`, `mismatch` (with
`missingPads` and `extraPads`), or `not_checked` with a reason. Comparison
uses distinct identifiers and ignores unnumbered mechanical pads. Matching
numbers do not verify package dimensions or electrical compatibility.
Pass `full: true` to show pin and pad details. Datasheet previews share 1,800
characters across sections and mark shortened text with `excerptOnly`.
Use `query` for a literal, case-insensitive phrase in the extracted text or
section titles. The view shows up to three matching sections and their sources.
A missing match is inconclusive. Pass `full: true` to see all extracted text. The upstream `truncated` flag
still applies. Standard imports summarize library identifiers, paths, write states,
counts and pin/pad matching. Repairs and unusual units retain placement details.
The canonical results are unchanged.

Read-only tools may run concurrently. Each session reuses up to 16 successful
datasheet results and 16 small model bundles for one minute, respecting no-store.
Local libraries and tables are checked on every write.

## Development

```bash
pnpm install
pnpm --filter @huaqiu/dsh-tool-part-search typecheck
pnpm --filter @huaqiu/dsh-tool-part-search test
pnpm --filter @huaqiu/dsh-tool-part-search build
pnpm --filter @huaqiu/dsh-tool-part-search pack --dry-run   # release check
```

## Install / verify on a stock DSH

```bash
dsh plugin --profile web add /path/to/dsh-pcb-eda/packages/dsh-tool-part-search
dsh --profile web --dump-config
dsh web
```

Then ask the agent to `search_hqsch_parts` (e.g. query "STM32F103").

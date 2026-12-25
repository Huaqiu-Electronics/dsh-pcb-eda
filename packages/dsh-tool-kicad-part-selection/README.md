# @huaqiu/dsh-tool-kicad-part-selection

The `kicad-part-selection` skill covers part selection and project library
imports. It uses `tools`, `skills`, `fs` and `sandboxPolicy`.
Pair it with `@huaqiu/dsh-tool-part-search` for catalog and supply-chain
queries. That plugin remains the sole owner of its four tools.

| Tool | Effect |
| --- | --- |
| `get_kicad_component_models` | Inspect actual symbol and footprint data in memory |
| `get_kicad_datasheet` | Inspect structured data or bounded PDF text |
| `import_kicad_component` | Import a symbol and footprint by default, or just the symbol |

## Project imports

With the manufacturer ID and exact MPN, import directly into an existing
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
datasheet results and 16 complete model URL pairs for one minute. Imports
consume the URL entry. Files with strong ETags are revalidated before reuse.
Local libraries and tables are checked on every write.

Set model and datasheet limits directly on this plugin. Build with
`pnpm --filter @huaqiu/dsh-tool-kicad-part-selection... build` and run
`pnpm test` in this package. The shared KiCad helper is bundled at build time.

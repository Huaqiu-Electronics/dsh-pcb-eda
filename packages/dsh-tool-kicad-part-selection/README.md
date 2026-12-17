# @huaqiu/dsh-tool-kicad-part-selection

The `kicad-part-selection` skill covers selection at stage 04 and local
library preparation at stage 06. It uses `tools`, `skills`, `fs` and `sandboxPolicy`.
Pair it with `@huaqiu/dsh-tool-part-search` for catalog and supply-chain
queries. That plugin remains the sole owner of its four tools.

| Tool | Effect |
| --- | --- |
| `get_kicad_component_models` | Inspect actual symbol and footprint data in memory |
| `get_kicad_datasheet` | Inspect structured data or bounded PDF text |
| `import_kicad_component` | Register the matched symbol and footprint in project libraries |
| `import_kicad_symbol` | Register only the symbol |
| `localize_kicad_module_footprints` | List or check module footprints, prepare mappings, or apply to a specified file |

Use the returned manufacturer ID and complete MPN. Inspecting models or
reading a datasheet requires no project write. Import only when library
preparation is requested.

## Local footprint changes and output copies

A local input is read again on every import. The mapping records SHA-256
digests of the source text and saved footprint. A changed input is validated
again before writing. A compatible geometry change goes into a separate
content-addressed library. Existing libraries are preserved.
`check_mapping` reports `stale` with `unresolved` when the source or saved copy
cannot be verified. Reassign all affected references together. Older mappings
use the saved digest with the original newline normalization.

Omit `targetPath` to prepare libraries and mappings only. Supply a new workspace
`.kicad_sch` path to apply them to a copy. Source aliases and conflicting
outputs are rejected. An identical copy is reused without a write.

## Read-only model inspection

`validation.pinPadMatch` reports `number_sets_match`, `mismatch` (with
`missingPads` and `extraPads`), or `not_checked` with a reason. Comparison
uses distinct identifiers and ignores unnumbered mechanical pads. Matching
numbers do not verify package dimensions or electrical compatibility.
Pass `full: true` to show pin and pad details. Datasheet previews share 1,800
characters across sections and mark shortened text with `excerptOnly`.
Pass `full: true` to see all extracted text. The upstream `truncated` flag
still applies. Imports keep paths, identifiers, write states and validation
limits in their summaries. The canonical results are unchanged.

Set model and datasheet limits directly on this plugin. Build with
`pnpm --filter @huaqiu/dsh-tool-kicad-part-selection... build` and run
`pnpm test` in this package. The shared KiCad helper is bundled at build time.

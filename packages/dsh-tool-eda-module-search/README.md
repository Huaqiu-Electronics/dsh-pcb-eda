# @huaqiu/dsh-tool-eda-module-search

The `eda-module-search` skill and four DSH tools help find reference circuits and download selected KiCad files.
The plugin uses the `tools`, `skills`, `fs` and `sandboxPolicy` services.

| Tool | Input | Effect |
| --- | --- | --- |
| `eda_module_rag_search` | query | Search by function |
| `eda_module_category_search` | category | Browse a category |
| `eda_module_precise_search` | keyword or category | Narrow candidates |
| `download_eda_module_schematic` | moduleId, optional targetDir | Save reference files |

Search is read-only. Without HQ Edge, downloads use the session workspace. With HQ Edge,
the active KiCad project must match the current session. The target directory must already exist. A
successful download reports reference paths and footprint assets. It does
not extract a BOM, infer connectivity, generate a drawing or run ERC.

The model sees ordered rows with a shared `columns` header. Each row keeps
the candidate ID, name, description and distinct category labels. The default
view shows five hits with descriptions up to 100 characters. Pass `full: true`
to see the complete first page (ten by default). Up to eight nonempty searches
are reused per session for one minute. Downloads
show file paths and statuses. Direct tool calls retain the original objects,
archive entries and checksums.

Configure `search` and `download` on this plugin. Partial settings inherit the
bounded defaults in the tool schemas. Build the workspace dependency closure
with `pnpm --filter @huaqiu/dsh-tool-eda-module-search... build`, then run
`pnpm test` in this package. The shared KiCad helper is bundled at build time.

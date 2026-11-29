# Implementation report — symbol and footprint documents

Request: render KiCad symbols and footprints in the plugin's ECAD preview, the
way schematics and boards already render, using the parse/render technique that
`packages/component-gen-app/src/utils/ecad.ts` established.
Revision: plugin `1d4b287` + this working tree; harness unmodified.

## 1. Delivered

1. **Two more ECAD documents.** `.kicad_sym` (symbol library) and `.kicad_mod`
   (footprint) now open in DSH's document preview as drawings instead of raw
   S-expressions, beside `.kicad_sch` and `.kicad_pcb`. One body still serves all
   four kinds; the registration table grew, the lifecycle did not.
2. **Four kinds, one mount.** `mountEcadDocument` resolves one model per kind
   before it creates a canvas, then starts exactly one renderer:
   `renderSchematic` / `renderPcb` / `renderSymbol` / `renderFootprint` — the
   renderer's own four entry points, two of which are thin adapters over the same
   schematic and board viewers (same canvas, same fit, same disposal).
3. **A library is a file, a symbol is the document.** A `.kicad_sym` holds many
   symbols and the renderer draws one, so the body shows a picker whose options
   are the library's own names in file order. Single-symbol libraries show no
   picker. Switching re-mounts only the viewer; the picker stays put.
4. **Empty is not broken.** A well-formed library that declares no symbols, and
   a file with no footprint, fail as `empty` and say so ("该符号库文件中没有符号，
   无法预览。") instead of showing a blank canvas or a parse error. A malformed
   file is still a parse error with the parser's own message.
5. **Same guarantees as before.** Abort after every asynchronous step, deadline
   + late-result disposal, immutable source (files are never written back),
   in-document errors only. The selection is clamped, so a reload that shrank the
   library cannot turn a stale index into an error the user did not cause.

## 2. Why this lands in the document adapter, not `client/ecad.ts`

The request named `packages/dsh-hardware-ui/src/client/ecad.ts`. That file is the
**artifact-viewer** adapter: it fetches bytes from the hardware-artifacts host
route and is driven by the five fixed destinations (schematic, PCB, BOM, 3D,
order). None of those destinations can address a symbol library or a footprint
file, and `mountEcad` is called from exactly one place (`preview.tsx`, for
`destination === 'schematic' | 'pcb'`). Widening it would have added a
four-kind dispatch that no click can reach, plus a host `/source` gate for two
extensions nothing asks for.

The file that *is* reached by opening a `.kicad_sym` from the explorer is its
documented sibling, `src/client/document/mount.ts` — the two modules exist
separately on purpose ("same parser, same renderer, different content source",
`§5.3` of the full implementation spec). That is where the four kinds were
added, together with the registrations in `document/index.ts` and the labels in
`document/copy.ts` + `locales.ts`.

If the product viewer should also open these files, that needs a destination to
open them *into* — a product decision, not an adapter one. Say the word and it
is a small follow-up.

## 3. How a library file becomes a picture

| Suffix | Parse | Evidence |
|---|---|---|
| `.kicad_sym` | `SchematicParser().parseLibSymbols(text)` → top-level `I_LibSymbol[]` | The parser's own method, declared in `schematic_parser.d.ts`; it requires a `kicad_symbol_lib` root and returns `symbols` in file order. Units stay inside each symbol as `children` (`_0_1`, `_1_1` …), which is what `renderSymbol` walks for pins. |
| `.kicad_mod` | wrap as `(kicad_pcb (version 20240108) (generator "huaqiu-dsh") <file>)` → `BoardParser().parse` → `footprints[0]` | The board parser only reads footprints as board children. The wrapper adds no `layers`, so the renderer takes its documented default stack. |

Both were confirmed against the installed parser (`@huaqiu/kicad-sexpr-parser`
0.1.3) with the fixtures in `test/fixtures/ecad.ts`: two symbols `['R','C']` with
their units, an 0805 footprint with two pads and one drawing surviving the
wrapper, `kicad_symbol_lib` with no symbols returning `[]`, and a board with no
footprints returning `undefined` rather than an empty array (hence the
optional-chain in `parseFootprintLibrary`).

A file already rooted at `kicad_pcb` but named `.kicad_mod` is parsed as itself
rather than wrapped twice; the first footprint is the same answer either way.

## 4. Deliberate limits

1. **Multi-unit symbols draw one unit.** `renderSymbol` paints the symbol its own
   way (unit 1, style 1); this adapter does not second-guess it. A quad op-amp
   therefore previews its first unit, which is what the renderer offers and what
   the component generator already ships.
2. **No symbol/footprint hand-off to KiCad.** The header action stays absent for
   these files: `inputFormats` is the verified `.kicad_sch/.kicad_pcb/.kicad_pro`
   list, and no symbol-editor or footprint-editor executable is resolved or
   probed. Offering a launch on inference is exactly what the previous task
   forbade.
3. **`/hardware-artifacts/source` still refuses both suffixes** (`415`). That
   route is the artifact viewer's and the agent tools' read path; neither has a
   consumer for a library file, so its authorization table was left alone.
4. **A 200-symbol library parses on the main thread.** Same trade-off the board
   preview already makes, and the same single `requestAnimationFrame` yield lets
   the loading line paint first.

## 5. Test evidence

`packages/dsh-hardware-ui`:

- `test/document-mount.test.ts` — 12 passed. New: first symbol drawn + names in
  file order; selected symbol drawn; out-of-range index clamped to the last
  symbol; empty library → `reason: 'empty'` with no canvas and no render call;
  bare footprint wrapped and drawn with both pads; a board named `.kicad_mod`
  not wrapped twice; file with no footprint → `'empty'`.
- `test/document-body.test.tsx` — 11 passed. New: picker lists `['R','C']` and a
  change draws `C`; no picker for a single-symbol library; empty library renders
  the in-document message with the `符号` viewer label; footprint renders as a
  flat ECAD view with the pan/zoom hint and no picker.
- `test/document-registry.test.ts` — 11 passed. Six definitions, six bodies,
  `.kicad_sym`/`.kicad_mod` claimed, `符号`/`封装` labels, kind injected per body.
- `test/client.test.ts` — the full-registration assertion now expects the two new
  ids in place.

Whole package: `vitest run` 20 files / 255 tests passed; `tsc --noEmit` clean;
`tsdown` build clean (`lib/client.js` 5.73 MB — the renderer was already bundled
whole, so the two adapters cost kilobytes).

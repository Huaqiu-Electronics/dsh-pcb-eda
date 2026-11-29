/**
 * Minimal but real KiCad library sources for the document tests.
 *
 * Hand-written the way KiCad 8/9 writes them — a `kicad_symbol_lib` root with
 * top-level symbols that own their `_0_1` / `_1_1` drawing units, and a bare
 * `(footprint …)` — because the parser under test is the real one and a toy
 * shape it happens to accept would prove nothing about a real library file.
 */

const RECTANGLE = '(rectangle (start -1.016 -2.54) (end 1.016 2.54) (stroke (width 0.254) (type default)) (fill (type none)))'
const PLATES = '(polyline (pts (xy -2.032 -0.762) (xy 2.032 -0.762)) (stroke (width 0.508) (type default)) (fill (type none)))'

/** One two-pin passive symbol: a drawing unit plus a pin unit, as KiCad writes them. */
function passive(name: string, body: string): string {
  return [
    `(symbol "${name}" (pin_numbers hide) (pin_names (offset 0)) (exclude_from_sim no) (in_bom yes) (on_board yes)`,
    `    (property "Reference" "${name}" (at 2.032 0 90) (effects (font (size 1.27 1.27))))`,
    `    (property "Value" "${name}" (at 0 0 90) (effects (font (size 1.27 1.27))))`,
    `    (symbol "${name}_0_1"`,
    `      ${body})`,
    `    (symbol "${name}_1_1"`,
    '      (pin passive line (at 0 3.81 270) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) '
      + '(number "1" (effects (font (size 1.27 1.27)))))',
    '      (pin passive line (at 0 -3.81 90) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) '
      + '(number "2" (effects (font (size 1.27 1.27)))))))',
  ].join('\n')
}

/** Two symbols, in file order: `R` then `C`. */
export const SYMBOL_LIBRARY = [
  '(kicad_symbol_lib (version 20231120) (generator "kicad_symbol_editor")',
  passive('R', RECTANGLE),
  passive('C', PLATES),
  ')',
].join('\n')

/** The same library with one symbol, so no picker is warranted. */
export const SINGLE_SYMBOL_LIBRARY = [
  '(kicad_symbol_lib (version 20231120) (generator "kicad_symbol_editor")',
  passive('R', RECTANGLE),
  ')',
].join('\n')

/** A well-formed library that declares nothing: `empty`, not a parse failure. */
export const EMPTY_SYMBOL_LIBRARY = '(kicad_symbol_lib (version 20231120) (generator "kicad_symbol_editor"))'

/** An 0805 resistor footprint: two SMD pads and a silk outline. */
export const FOOTPRINT = [
  '(footprint "R_0805" (version 20240108) (generator "pcbnew") (layer "F.Cu")',
  '  (descr "Resistor SMD 0805") (attr smd)',
  '  (fp_rect (start -1.65 -0.85) (end 1.65 0.85) (stroke (width 0.05) (type solid)) (fill none) (layer "F.SilkS"))',
  '  (pad "1" smd roundrect (at -0.9125 0) (size 1.025 1.4) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.2439))',
  '  (pad "2" smd roundrect (at 0.9125 0) (size 1.025 1.4) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.2439)))',
].join('\n')

/** A board with no footprints at all: `empty` for a footprint document. */
export const EMPTY_FOOTPRINT = '(kicad_pcb (version 20240108) (generator "pcbnew"))'

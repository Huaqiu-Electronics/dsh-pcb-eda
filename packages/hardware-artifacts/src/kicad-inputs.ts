/**
 * What KiCad verifiably opens as a *design document*, and what it does not.
 *
 * This list is the routing table's KiCad half, and it is deliberately short:
 * each suffix here has an editor resolution behind it in `service.open()` —
 * `eeschema` for a schematic, `pcbnew` for a board, `kicad` for a project — and
 * that resolution is what the launch path has always used and what the tests
 * exercise. A suffix without an editor is not offered, because §2 of the
 * toolchain-aware open-in-app task enables a format only after its support is
 * verified rather than assumed.
 *
 * `.kicad_wks` is the case that proves the rule: KiCad's page-layout editor does
 * open worksheet files from its own File menu, but this product resolves no
 * worksheet editor, has no launch path for one, and therefore does not claim it.
 * Adding it later is adding a resolution *and* a test, not adding a string here.
 *
 * The list lives in this module — not in the client action, not in the previewer
 * — so the document action, the launch route and the agent prompt cannot
 * disagree about what a KiCad hand-off accepts.
 *
 * @module @huaqiu/hardware-artifacts/kicad-inputs
 */

/** Suffixes KiCad's editors open as design documents, lower case, no dot. */
export const KICAD_INPUT_EXTENSIONS: readonly string[] = Object.freeze(['kicad_sch', 'kicad_pcb', 'kicad_pro'])

/** Display form of {@link KICAD_INPUT_EXTENSIONS}, for capability text and prompts. */
export const KICAD_INPUT_FORMATS: readonly string[] = Object.freeze(
  KICAD_INPUT_EXTENSIONS.map(extension => `.${extension}`),
)

/**
 * Is this path a KiCad document this product can hand to a configured editor?
 * @param path - any filesystem path or bare file name; only its suffix is read.
 * @returns true for a verified KiCad design document, false for everything else.
 */
export function isKicadInput(path: string): boolean {
  const lower = path.toLowerCase()
  const dot = lower.lastIndexOf('.')
  if (dot === -1) return false
  // A path may carry a query or fragment when it came from an address; neither
  // is part of the file name.
  const suffix = lower.slice(dot + 1).replace(/[?#].*$/u, '')
  return KICAD_INPUT_EXTENSIONS.includes(suffix)
}

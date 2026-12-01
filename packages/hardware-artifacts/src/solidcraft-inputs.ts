/**
 * What SolidCraft is asked to open, and what it only writes.
 *
 * The **CLI** surface was read from the installed distribution (`solidcraft-cli
 * --help` and `solidcraft-cli commands`, SolidCraft 0.49.1, `7b2bd2be`): its
 * positional inputs are `<design.sc|part.step>`, `.stp` being the same STEP
 * family. `.obj`, `.3mf`, `.glb` and friends are `file.export*` outputs, and
 * other formats reach a design only through an installed importer *plugin*.
 *
 * `.stl` is listed on the product's own requirement rather than on that CLI
 * evidence: a `.stl` document is one of the two suffixes the document header
 * must hand to the configured SolidCraft (with `.step`), and the GUI — not the
 * CLI — is what the launch starts, so the mesh is opened by the application
 * instead of being passed to a command that would refuse it. The action and the
 * launch therefore accept it here, in the one list both of them read.
 *
 * Keeping this list here — one module, imported by the launch path, the
 * capability report and the agent prompt — is what stops the product from
 * inheriting the *previewer's* format list. §7.1 of the task says exactly that:
 * a format Three.js can draw is not thereby a format SolidCraft can open.
 *
 * @module @huaqiu/hardware-artifacts/solidcraft-inputs
 */

/** Suffixes a document action hands to SolidCraft, lower case, no dot. */
export const SOLIDCRAFT_INPUT_EXTENSIONS: readonly string[] = Object.freeze(['step', 'stp', 'stl', 'sc'])

/** Display form of {@link SOLIDCRAFT_INPUT_EXTENSIONS}, for capability text and prompts. */
export const SOLIDCRAFT_INPUT_FORMATS: readonly string[] = Object.freeze(
  SOLIDCRAFT_INPUT_EXTENSIONS.map(extension => `.${extension}`),
)

/**
 * Is this path one the product hands to SolidCraft?
 * @param path - any filesystem path or bare file name; only its suffix is read.
 * @returns true for a suffix in {@link SOLIDCRAFT_INPUT_EXTENSIONS}, false for everything else.
 */
export function isSolidcraftInput(path: string): boolean {
  const lower = path.toLowerCase()
  const dot = lower.lastIndexOf('.')
  if (dot === -1) return false
  // A path may carry a query or fragment when it came from an address; neither
  // is part of the file name.
  const suffix = lower.slice(dot + 1).replace(/[?#].*$/u, '')
  return SOLIDCRAFT_INPUT_EXTENSIONS.includes(suffix)
}

/**
 * What SolidCraft verifiably opens, and what it only writes.
 *
 * This list is **evidence**, not preference. It was read from the installed
 * distribution's own command surface (`solidcraft-cli.exe --help` and
 * `solidcraft-cli.exe commands export`, SolidCraft 0.49.1, `7b2bd2be`):
 *
 * - Native *inputs* are the two the CLI takes positionally or after `--in`:
 *   `<design.sc|part.step>`. `.stp` is the same STEP family the reader accepts.
 * - `.stl`, `.obj`, `.3mf`, `.glb` and friends are `file.export*` **outputs**,
 *   not inputs. Other formats reach a design only through an installed importer
 *   *plugin* (`file.import`, `plugin.list importers`), whose presence is per
 *   machine and therefore cannot be promised by a document action.
 *
 * Keeping this list here — one module, imported by the launch path, the
 * capability report and the agent prompt — is what stops the product from
 * inheriting the *previewer's* format list. §7.1 of the task says exactly that:
 * a format Three.js can draw is not thereby a format SolidCraft can open.
 *
 * @module @huaqiu/hardware-artifacts/solidcraft-inputs
 */

/** Suffixes SolidCraft 0.49.1 opens without an importer plugin, lower case, no dot. */
export const SOLIDCRAFT_INPUT_EXTENSIONS: readonly string[] = Object.freeze(['step', 'stp', 'sc'])

/** Display form of {@link SOLIDCRAFT_INPUT_EXTENSIONS}, for capability text and prompts. */
export const SOLIDCRAFT_INPUT_FORMATS: readonly string[] = Object.freeze(
  SOLIDCRAFT_INPUT_EXTENSIONS.map(extension => `.${extension}`),
)

/**
 * Is this path one SolidCraft opens natively?
 * @param path - any filesystem path or bare file name; only its suffix is read.
 * @returns true for a verified SolidCraft input, false for everything else.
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

/**
 * Vite test-time import shapes this package uses.
 *
 * `?raw` is Vite's transform for "give me the file's bytes as a string" — the
 * workbench's ECAD test reads a real `.kicad_pcb` that way instead of carrying
 * a second copy of the board in the test file. Vitest resolves it; `tsc` needs
 * to be told, since the import has no `.ts` module behind it.
 */
declare module '*?raw' {
  const text: string
  export default text
}

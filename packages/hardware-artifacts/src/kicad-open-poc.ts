/**
 * Eligibility and argv for the optional `kicad-open-poc` helper.
 *
 * The helper opens one `.kicad_pro` in the Project Manager and asks that Project
 * Manager to invoke a native editor command. It therefore only applies when the
 * project and the requested same-stem design file follow KiCad's naming
 * convention; everything else keeps the existing direct-editor launch.
 *
 * @module @huaqiu/hardware-artifacts/kicad-open-poc
 */
import { existsSync, statSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'

/** KiCad editor the helper can request from the Project Manager. */
export type KicadOpenPocEditor = 'schematic' | 'pcb'

/** Project-aware open request fields used to decide helper eligibility. */
export interface KicadOpenPocRequest {
  readonly artifactPath: string
  readonly projectPath?: string
  readonly kind: string
}

/** Project/editor pair that can be handed to the helper. */
export interface KicadOpenPocTarget {
  readonly editor: KicadOpenPocEditor
  readonly projectPath: string
}

function isRegularFile(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isFile()
  } catch {
    return false
  }
}

function designExtension(editor: KicadOpenPocEditor): string {
  return editor === 'schematic' ? '.kicad_sch' : '.kicad_pcb'
}

/**
 * Decide whether one KiCad open request can use the helper.
 *
 * - Workbench schematic/PCB requests carry the active `.kicad_pro` as
 *   `projectPath`; for PCB the selected board must be that project's expected
 *   same-stem board. Schematic requests always use the project root identity,
 *   even when a child sheet is displayed.
 * - File Explorer/viewer requests omit `projectPath`; a root design file is
 *   recognized only by its same-directory, same-basename `.kicad_pro` sibling.
 *   A child schematic sheet without that sibling keeps its direct launch.
 *
 * @param request - open request.
 * @param isFile - file-presence probe; injectable for tests.
 * @returns the editor and canonical project path, or `undefined` for direct launch.
 */
export function resolveKicadOpenPocTarget(
  request: KicadOpenPocRequest,
  isFile: (path: string) => boolean = isRegularFile,
): KicadOpenPocTarget | undefined {
  const artifactPath = resolve(request.artifactPath)
  const artifactExt = extname(artifactPath).toLowerCase()
  let editor: KicadOpenPocEditor | undefined
  if (artifactExt === '.kicad_sch') editor = 'schematic'
  else if (artifactExt === '.kicad_pcb') editor = 'pcb'
  else if (artifactExt === '.kicad_pro') {
    if (request.kind === 'schematic' || request.kind === 'pcb') editor = request.kind
    else return undefined
  } else {
    return undefined
  }

  // An explicitly named editor must agree with the design file's suffix.
  if ((artifactExt === '.kicad_sch' || artifactExt === '.kicad_pcb')
    && (request.kind === 'schematic' || request.kind === 'pcb')
    && request.kind !== editor) {
    return undefined
  }

  let projectPath: string | undefined
  if (request.projectPath !== undefined && request.projectPath.trim() !== '') {
    const requested = resolve(request.projectPath)
    if (extname(requested).toLowerCase() !== '.kicad_pro' || !isFile(requested)) return undefined
    projectPath = requested
  } else if (artifactExt === '.kicad_pro' && isFile(artifactPath)) {
    projectPath = artifactPath
  } else if (artifactExt === '.kicad_sch' || artifactExt === '.kicad_pcb') {
    const sibling = join(dirname(artifactPath), `${basename(artifactPath, extname(artifactPath))}.kicad_pro`)
    if (!isFile(sibling)) return undefined
    projectPath = sibling
  }
  if (projectPath === undefined) return undefined

  const stem = basename(projectPath, extname(projectPath))
  const expectedDesign = join(dirname(projectPath), `${stem}${designExtension(editor)}`)
  if (!isFile(expectedDesign)) return undefined

  // A selected board only represents the project when it is the expected root
  // board; an arbitrary `.kicad_pcb` keeps its direct board-editor launch.
  if (artifactExt === '.kicad_pcb' && request.projectPath !== undefined && request.projectPath.trim() !== '') {
    if (artifactPath !== resolve(expectedDesign)) return undefined
  }

  return { editor, projectPath }
}

/**
 * Build the helper argv: `--editor <type> --kicad <kicad.exe> <project>.kicad_pro`.
 * @param editor - requested editor.
 * @param kicadExecutable - resolved KiCad Project Manager executable.
 * @param projectPath - canonical `.kicad_pro` path.
 * @returns argv entries; the project path is one entry and is never shell-interpolated.
 */
export function kicadOpenPocArgs(
  editor: KicadOpenPocEditor,
  kicadExecutable: string,
  projectPath: string,
): string[] {
  return ['--editor', editor, '--kicad', kicadExecutable, projectPath]
}
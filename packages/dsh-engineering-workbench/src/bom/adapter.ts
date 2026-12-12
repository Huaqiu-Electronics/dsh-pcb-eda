/**
 * The EDA boundary.
 *
 * One small interface, no registry, no plugin market: a project goes in, neutral
 * components come out. Everything KiCad-specific — property names, `in_bom`
 * semantics, the CLI invocation — stays behind this line, which is what lets the
 * BOM document, the store and the order path be exercised with a fixture and stay
 * readable when no EDA tool is installed.
 *
 * @module
 */

import type { ExtractResult } from './reconcile'
import type { BoardPosition } from './order'

/**
 * The project facts an adapter is allowed to see.
 *
 * Structurally a subset of the viewer's `HardwareProjectInfo`, declared here so
 * that `bom/` never imports the renderer's model.
 */
export interface AdapterProject {
  path: string
  rootSheet?: { path: string }
  schematic?: { path: string }
  defaultBoard?: string
  boards?: readonly { path: string }[]
}

export interface AdapterCall {
  readonly signal?: AbortSignal
}

export interface EdaAdapter {
  readonly id: string
  extractComponents(project: AdapterProject, call?: AdapterCall): Promise<ExtractResult>
  /** Board positions, for PCBA ordering. Omitted by adapters without a board. */
  extractPositions?(
    project: AdapterProject,
    board?: string,
    call?: AdapterCall,
  ): Promise<BoardPosition[]>
}

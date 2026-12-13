/**
 * Order preparation: one BOM, one payload, one snapshot.
 *
 * Before this file there were two BOMs in the PCBA path — the Workbench's
 * `kicad-cli` export that a human had curated, and the export `fabricate()` ran on
 * its own when an order was placed. They could disagree, and the one that reached
 * the vendor was the one nobody had looked at. `prepareOrder` resolves that by
 * producing the exact bytes to upload *from the persisted document*, keeping them
 * in an immutable snapshot, and letting submission send nothing but that snapshot.
 *
 * The bytes are the **Workbench's own BOM table**, not the vendor's old assembly
 * sheet: {@link orderBom} runs the same projection the panel renders (`toView`)
 * through the same formatter its export button uses (`bomCsv`), so HQPCB receives
 * exactly the rows and columns the person reviewed — the purchase part, the
 * procurement status, the prices, and the rows nobody bought yet. The previous
 * shape (序号/型号/规格参数/封装/品牌/位号/单机用量) re-derived its own rows, dropped
 * the manufacturer and every procurement decision, and no longer matches what the
 * vendor accepts.
 *
 * @module
 */

import { BomError } from './operations'
import type { OperationContext } from './operations'
import type { BomDocument, BomComponent, ComponentId } from './model'
import type { BomGroup } from './grouping'
import { compareDesignators, hash64 } from './normalize'
import { bomCsv } from '../bom-export'
import { toView } from './view'

/** A placed component's position, as the adapter read it from the board. */
export interface BoardPosition {
  designator: string
  x: number
  y: number
  rotation: number
  side?: string
}

/**
 * The Workbench BOM as the order payload.
 *
 * Two shared pieces, no local copy: `toView` is the projection the panel renders
 * (so a row here is a row there), and `bomCsv` is the Workbench's canonical export
 * — the `BOM_HEADERS` of the BOM contract, `ProcurementStatus` values, CRLF, BOM
 * prefix. Every row of the table is carried, DNP and unbought ones included: the
 * vendor matches or skips those lines itself, and the file has to stay identical
 * to the table the person approved before the button was pressed.
 */
export function orderBom(
  document: BomDocument,
  groups: readonly BomGroup[],
  queriedAt: string,
): { rows: number; csv: string } {
  const view = toView(document, groups)
  return {
    rows: view.lines.length,
    csv: bomCsv(view.lines, view.matches, view.quantity, queriedAt),
  }
}

export interface PrepareOrderRequest {
  /** Board file to place on; defaults to the project's board. */
  board?: string
  /** Build quantity. When set it becomes the document's assembly quantity. */
  assemblyQty?: number
}

/**
 * The immutable order payload.
 *
 * Immutable in the operational sense: `submitOrder` sends exactly these bytes and
 * refuses if the document has moved on since. Nothing here is regenerated at
 * submission time.
 */
export interface OrderSnapshot {
  snapshotId: string
  projectId: string
  documentRevision: number
  assemblyQty: number
  designFingerprint?: string
  boardRevision?: string
  createdAt: string
  /** Table rows carried by {@link OrderSnapshot.bomCsv}, header excluded. */
  rows: number
  positions: BoardPosition[]
  /** The exact bytes to upload: the Workbench BOM table, verbatim. */
  bomCsv: string
  /** Kept so submission does not have to guess which board was prepared. */
  boardPath?: string
}

/** What stops an order, phrased so it can be shown against the affected rows. */
export interface OrderBlocker {
  code:
    | 'no-components'
    | 'missing-position'
    | 'no-positions'
  message: string
  designators: string[]
  procurementItemId?: string
}

/** Preparation refused. Carries every blocker, not just the first. */
export class OrderBlockedError extends BomError {
  constructor(readonly blockers: OrderBlocker[]) {
    super('blocked', blockers.map(blocker => blocker.message).join(' '))
    this.name = 'OrderBlockedError'
  }
}

function designatorsOfGroup(
  group: BomGroup,
  byId: ReadonlyMap<ComponentId, BomComponent>,
): string[] {
  const designators: string[] = []
  for (const id of group.componentIds) {
    const component = byId.get(id)
    if (component !== undefined) designators.push(component.attributes.designator)
  }
  return designators.sort(compareDesignators)
}

/**
 * Everything that must be true before a board can be ordered.
 *
 * Procurement is deliberately *not* on this list. A part with no purchase
 * selection, or one whose selection predates a design change, is still orderable:
 * the vendor portal matches it against its own catalogue or the line is skipped
 * there, and blocking submission in the Workbench only strands an order the user
 * already decided to place. What genuinely cannot be placed is a part with no
 * position on the board, or a board with no positions at all.
 *
 * Returns a list instead of throwing on the first problem: the agent needs every
 * offending designator to fix them in one pass.
 */
export function checkReadiness(
  document: BomDocument,
  groups: readonly BomGroup[],
  positions: readonly BoardPosition[],
): OrderBlocker[] {
  const blockers: OrderBlocker[] = []
  const byId = new Map(document.components.map(component => [component.componentId, component] as const))

  const live = document.components.filter(component => component.archived !== true)
  if (live.length === 0) {
    blockers.push({
      code: 'no-components',
      message: 'The BOM has no components yet; read the design first.',
      designators: [],
    })
  }

  // DNP parts are not placed at all, so they cannot block placement either.
  const placed = new Set(positions.map(position => position.designator.trim()))
  for (const group of groups) {
    if (group.dnp) continue
    const designators = designatorsOfGroup(group, byId)
    if (designators.length === 0) continue
    if (positions.length === 0) continue
    const missing = designators.filter(designator => !placed.has(designator.trim()))
    if (missing.length > 0) {
      blockers.push({
        code: 'missing-position',
        message: `${missing.join(', ')} has no position on the board, so it cannot be placed.`,
        designators: missing,
        procurementItemId: group.procurementItemId,
      })
    }
  }

  if (positions.length === 0 && live.length > 0) {
    blockers.push({
      code: 'no-positions',
      message: 'No board positions were found; PCBA ordering needs a board.',
      designators: [],
    })
  }
  return blockers
}

/** Assemble the snapshot. Pure: the caller decides where it is retained. */
export function createSnapshot(args: {
  document: BomDocument
  groups: readonly BomGroup[]
  positions: readonly BoardPosition[]
  now: string
  createId: () => string
  boardPath?: string
}): OrderSnapshot {
  const payload = orderBom(args.document, args.groups, args.now)
  const positions = [...args.positions].sort((a, b) => compareDesignators(a.designator, b.designator))
  return {
    snapshotId: `s_${args.createId()}`,
    projectId: args.document.projectId,
    documentRevision: args.document.revision,
    assemblyQty: args.document.assemblyQty,
    ...(args.document.designFingerprint === undefined
      ? {}
      : { designFingerprint: args.document.designFingerprint }),
    ...(positions.length === 0
      ? {}
      : { boardRevision: hash64(positions.map(position =>
        `${position.designator}|${String(position.x)}|${String(position.y)}|${String(position.rotation)}|${position.side ?? ''}`).join(';')) }),
    createdAt: args.now,
    rows: payload.rows,
    positions,
    bomCsv: payload.csv,
    ...(args.boardPath === undefined ? {} : { boardPath: args.boardPath }),
  }
}

/**
 * Refuse a submission whose document has moved on.
 *
 * This is the whole point of snapshotting: an order built from revision 12 must
 * never be sent after revision 13 changed a part.
 */
export function assertSnapshotCurrent(snapshot: OrderSnapshot, document: BomDocument): void {
  if (snapshot.documentRevision !== document.revision) {
    throw new BomError(
      'conflict',
      `The BOM changed after this order was prepared (prepared at revision ${String(snapshot.documentRevision)}, now ${String(document.revision)}). Prepare the order again.`,
    )
  }
}

/** Position export as a function, so `bom/` never talks to KiCad itself. */
export type PositionProvider = (request: {
  projectPath: string
  board?: string
  signal?: AbortSignal
}) => Promise<BoardPosition[]>

/** The context `prepareOrder` needs beyond the document. */
export interface OrderContext extends OperationContext {
  readonly positions: PositionProvider
  readonly projectPath: string
}

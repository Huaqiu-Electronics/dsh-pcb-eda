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
import type { BomDocument } from './model'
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
 * prefix. Every row of the table is carried, including rows without a purchase: the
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

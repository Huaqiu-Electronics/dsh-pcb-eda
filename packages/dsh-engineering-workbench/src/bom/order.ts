/**
 * Order preparation: one BOM, one vendor payload, one snapshot.
 *
 * Before this file there were two BOMs in the PCBA path — the Workbench's
 * `kicad-cli` export that a human had curated, and the export `fabricate()` ran on
 * its own when an order was placed. They could disagree, and the one that reached
 * the vendor was the one nobody had looked at. `prepareOrder` resolves that by
 * producing the exact bytes to upload *from the persisted document*, keeping them
 * in an immutable snapshot, and letting submission send nothing but that snapshot.
 *
 * The CSV formatting itself is a local copy of the vendor contract on purpose: the
 * Workbench cannot depend on `@huaqiu/hardware-artifacts` (the dependency runs the
 * other way), and after this change the prepared snapshot — not the hardware
 * package — is what produces the uploaded bytes. The copy is marked so a vendor
 * contract change is applied in both places deliberately.
 *
 * @module
 */

import { BomError } from './operations'
import type { OperationContext } from './operations'
import type { BomDocument, BomComponent, ComponentId } from './model'
import type { BomGroup } from './grouping'
import { compareDesignators, hash64 } from './normalize'

/** A placed component's position, as the adapter read it from the board. */
export interface BoardPosition {
  designator: string
  x: number
  y: number
  rotation: number
  side?: string
}

/** One line of the vendor BOM; the same shape `hardware-artifacts` already uses. */
export interface OrderBomRow {
  designators: string[]
  mpn: string
  description: string
  footprint: string
  quantity: number
}

/**
 * The vendor's assembly table.
 *
 * The column order is the vendor contract and is *copied verbatim* from
 * `packages/hardware-artifacts/src/order.ts:orderBomCsv()` — the same header, the
 * same BOM-less brand column, the same `单机用量` as the designator count. It is
 * duplicated rather than imported because the dependency would point the Workbench
 * at the hardware package for one string, and because the *new* path must be the
 * only producer: once a prepared snapshot exists, `hardware-artifacts` uploads
 * these bytes instead of formatting its own. A vendor contract change therefore has
 * to touch both call sites, which is the visibility we want for it.
 */
export const VENDOR_BOM_HEADER = '序号,型号,规格参数,封装,品牌,位号,单机用量'

function csvCell(value: string): string {
  return /[",\r\n]/u.test(value) ? `"${value.replace(/"/gu, '""')}"` : value
}

/** Serialize rows into the vendor's exact bytes, BOM prefix included. */
export function vendorBomCsv(rows: readonly OrderBomRow[]): string {
  const body = rows.map((row, index) => [
    String(index + 1),
    csvCell(row.mpn),
    csvCell(row.description),
    csvCell(row.footprint),
    '',
    csvCell(row.designators.join(',')),
    String(row.designators.length),
  ].join(','))
  return `\uFEFF${[VENDOR_BOM_HEADER, ...body].join('\n')}\n`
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
  bomRows: OrderBomRow[]
  positions: BoardPosition[]
  vendorBomCsv: string
  /** Kept so submission does not have to guess which board was prepared. */
  boardPath?: string
}

/** What stops an order, phrased so it can be shown against the affected rows. */
export interface OrderBlocker {
  code:
    | 'no-components'
    | 'unresolved-change'
    | 'missing-purchase'
    | 'unconfirmed-purchase'
    | 'missing-position'
    | 'no-positions'
  message: string
  designators: string[]
  procurementItemId?: string
  extractedKey?: string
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
 * Build the vendor rows from the persisted document.
 *
 * `mpn` falls back to the design value exactly as the old path did, so a BOM with
 * no MPNs still produces the same file it always produced. The description column
 * carries the design value, and the manufacturer column stays empty — the vendor
 * contract has no manufacturer input and changing it is a contract change, not a
 * refactor.
 */
export function buildOrderRows(document: BomDocument, groups: readonly BomGroup[]): OrderBomRow[] {
  const byId = new Map(document.components.map(component => [component.componentId, component] as const))
  const items = new Map(document.procurementItems.map(item => [item.procurementItemId, item] as const))
  const rows: { first: string; row: OrderBomRow }[] = []
  for (const group of groups) {
    if (group.dnp) continue
    const designators = designatorsOfGroup(group, byId)
    if (designators.length === 0) continue
    const purchase = items.get(group.procurementItemId)?.purchase ?? null
    const mpn = purchase?.mpn !== undefined && purchase.mpn !== '' ? purchase.mpn : (group.mpn ?? group.value)
    rows.push({
      first: designators[0] ?? '',
      row: {
        designators,
        mpn,
        description: group.value,
        footprint: group.footprint,
        quantity: designators.length,
      },
    })
  }
  return rows
    .sort((a, b) => compareDesignators(a.first, b.first))
    .map(entry => entry.row)
}

/**
 * Everything that must be true before a board can be ordered.
 *
 * Deliberately returns a list instead of throwing on the first problem: the agent
 * needs to know all the unmatched parts to fix them in one pass, and the human
 * needs them highlighted together.
 */
export function checkReadiness(
  document: BomDocument,
  groups: readonly BomGroup[],
  positions: readonly BoardPosition[],
): OrderBlocker[] {
  const blockers: OrderBlocker[] = []
  const byId = new Map(document.components.map(component => [component.componentId, component] as const))
  const items = new Map(document.procurementItems.map(item => [item.procurementItemId, item] as const))

  const live = document.components.filter(component => component.archived !== true)
  if (live.length === 0) {
    blockers.push({
      code: 'no-components',
      message: 'The BOM has no components yet; read the design first.',
      designators: [],
    })
  }

  for (const change of document.unresolved) {
    // A new part is not a blocker; a part the system cannot attribute is.
    if (change.reason === 'no-candidate') continue
    blockers.push({
      code: 'unresolved-change',
      message: `Unresolved component change: ${change.detail}`,
      designators: change.designator === '' ? [] : [change.designator],
      extractedKey: change.extractedKey,
    })
  }

  // DNP parts are excluded from procurement, so they cannot block it.
  const placed = new Set(positions.map(position => position.designator.trim()))
  for (const group of groups) {
    if (group.dnp) continue
    const designators = designatorsOfGroup(group, byId)
    if (designators.length === 0) continue
    const item = items.get(group.procurementItemId)
    if (item === undefined || item.purchase === null) {
      blockers.push({
        code: 'missing-purchase',
        message: `${designators.join(', ')} has no purchase selection.`,
        designators,
        procurementItemId: group.procurementItemId,
      })
      continue
    }
    if (item.needsConfirmation === true) {
      blockers.push({
        code: 'unconfirmed-purchase',
        message: `${designators.join(', ')} was matched before the design changed; confirm ${item.purchase.mpn} again.`,
        designators,
        procurementItemId: group.procurementItemId,
      })
    }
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
  const rows = buildOrderRows(args.document, args.groups)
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
    bomRows: rows,
    positions,
    vendorBomCsv: vendorBomCsv(rows),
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

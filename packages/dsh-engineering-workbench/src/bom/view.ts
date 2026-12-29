/**
 * The view adapter: document + groups → the table the existing grid renders.
 *
 * `BomGrid` and `BomDialogs` are kept as they are; what changes is where their
 * props come from. This module is the only place that knows both shapes, so the
 * grid never learns about component ids, procurement items or revisions, and the
 * store never learns about `BomLine`.
 *
 * Client-safe on purpose: no Node imports, no KiCad, no React. The host route and
 * the renderer run the same projection, which is why the panel and an agent see the
 * same rows.
 *
 * @module
 */

import type { BomLine } from '../bom-rows'
import { rowKey } from '../bom-rows'
import type { Candidate, Matching, MatchTable } from '../procurement'
import type { BomGroup } from './grouping'
import type {
  BomComponent, BomDocument, CandidateRecord, ComponentId,
  ProcurementItem, PurchaseSelection, UnresolvedChange,
} from './model'
import { candidateIdOf, mpnKey } from './normalize'

/** One row of the grid, with the store facts the panel needs beside it. */
export interface BomViewRow {
  row: BomLine
  key: string
  group: BomGroup
  item?: ProcurementItem
  /** True when the purchase is explicit and not waiting on a re-confirmation. */
  confirmed: boolean
  /** The design matrix for this row, for the details popover. */
  components: BomComponent[]
}

export interface BomView {
  rows: BomViewRow[]
  lines: BomLine[]
  matches: MatchTable
  quantity: number
  revision: number
  designUpdatedAt?: string
  designFingerprint?: string
  unresolved: UnresolvedChange[]
  /** Assembly rows awaiting purchase confirmation. */
  pendingConfirmation: number
  /** Assembly rows with no purchase. */
  unmatched: number
}

/** The fields the grid reads through `bom-rows`' aliases. */
function fieldsOf(
  group: BomGroup,
  purchase: PurchaseSelection | null,
): Record<string, string> {
  const fields: Record<string, string> = {}
  const mpn = purchase?.mpn ?? group.mpn
  if (mpn !== undefined && mpn !== '') fields.MPN = mpn
  const manufacturer = purchase?.manufacturer ?? group.manufacturer
  if (manufacturer !== undefined && manufacturer !== '') fields.Manufacturer = manufacturer
  if (group.description !== '') fields.Description = group.description
  const hqpn = purchase?.hqpn
  if (hqpn !== undefined && hqpn !== '') fields['Huaqiu PN'] = hqpn
  return fields
}

/** A purchase shown as a candidate, so a cleared shortlist still shows the part. */
function candidateOfPurchase(purchase: PurchaseSelection): Candidate {
  return {
    mpn: purchase.mpn,
    manufacturer: purchase.manufacturer ?? '',
    manufacturerId: purchase.manufacturerId ?? '',
    ...(purchase.package === undefined ? {} : { package: purchase.package }),
    ...(purchase.hqpn === undefined ? {} : { huaqiuPn: purchase.hqpn }),
    ...(purchase.description === undefined ? {} : { description: purchase.description }),
    offers: [],
  }
}

function samePart(candidate: CandidateRecord | Candidate, purchase: PurchaseSelection): boolean {
  const left = mpnKey(candidate.mpn)
  const right = mpnKey(purchase.mpn)
  if (left !== right) return false
  const leftMaker = (('manufacturerId' in candidate ? candidate.manufacturerId : '') || '').trim().toLowerCase()
  const rightMaker = (purchase.manufacturerId ?? purchase.manufacturer ?? '').trim().toLowerCase()
  return leftMaker === '' || rightMaker === '' || leftMaker === rightMaker
}

/**
 * The candidate worth proposing for a group, if any.
 *
 * Only two cases: the catalogue returned the exact part the design names, or it
 * returned exactly one part at all. Anything else is a choice the engineer or the
 * agent has to make, and proposing one of several similar parts would be a guess
 * dressed up as a recommendation.
 */
function proposalOf(group: BomGroup, candidates: readonly Candidate[]): Candidate | undefined {
  const mpn = (group.mpn ?? '').trim().toUpperCase()
  if (mpn !== '') {
    const exact = candidates.filter(candidate => candidate.mpn.trim().toUpperCase() === mpn)
    if (exact.length === 1) return exact[0]
  }
  return candidates.length === 1 ? candidates[0] : undefined
}

/**
 * Project a document into the grid's props.
 *
 * `matches` is keyed by `rowKey` because that is the grid's contract; the same
 * table is what `basket()` prices, so the total in the panel is computed from
 * persisted decisions rather than from a transient search result.
 */
export function toView(document: BomDocument, groups: readonly BomGroup[]): BomView {
  const byComponentId = new Map(document.components.map(component => [component.componentId, component] as const))
  const items = new Map(document.procurementItems.map(item => [item.procurementItemId, item] as const))
  const rows: BomViewRow[] = []
  const matches: MatchTable = {}
  const seen = new Set<string>()
  let unmatched = 0
  let pending = 0

  for (const group of groups) {
    const item = items.get(group.procurementItemId)
    const purchase = group.dnp ? null : item?.purchase ?? null
    const members = group.componentIds
      .map(id => byComponentId.get(id))
      .filter((component): component is BomComponent => component !== undefined)
    // A manual label can legitimately repeat across groups (`R1, R2` typed twice);
    // the grid keys rows by label, so the first one wins and the rest would collide.
    const designators = members.map(component => component.attributes.designator)
    const row: BomLine = {
      references: designators,
      quantity: Math.max(1, group.qtyPerAssembly),
      value: group.value,
      footprint: group.footprint,
      dnp: group.dnp,
      fields: fieldsOf(group, purchase),
      ...(members.every(component => component.source === 'manual') ? { manual: true as const } : {}),
    }
    const key = rowKey(row)
    if (seen.has(key)) continue
    seen.add(key)

    const candidates = (item?.candidates ?? []) as Candidate[]
    let matching: Matching | undefined
    if (!group.dnp && item !== undefined) {
      const selected = purchase === null
        ? undefined
        : candidates.find(candidate => samePart(candidate, purchase)) ?? candidateOfPurchase(purchase)
      // Nothing is bought until somebody confirms, but a catalogue result that is
      // the obvious answer should be one click away: show it as *pending*, which is
      // what the grid renders as `PendingConfirmation` with a confirm button.
      const proposal = selected === undefined ? proposalOf(group, candidates) : undefined
      matching = {
        candidates: purchase !== null && selected !== undefined && !candidates.includes(selected)
          ? [...candidates, selected]
          : candidates,
        ...(selected === undefined ? {} : { selected }),
        ...(proposal === undefined ? {} : { pending: proposal }),
        // `setPurchase` records a decision without confirming it, so the row has to
        // say so: the grid renders this as `PendingConfirmation` plus one Confirm
        // button, and that click is what turns a proposal into a purchase.
        ...(purchase !== null && item?.needsConfirmation === true ? { needsConfirmation: true } : {}),
      }
    }
    if (matching !== undefined) matches[key] = matching

    const confirmed = purchase !== null && item?.needsConfirmation !== true
    if (!group.dnp) {
      if (purchase === null) unmatched += 1
      else if (!confirmed) pending += 1
    }
    rows.push({
      row,
      key,
      group,
      ...(item === undefined ? {} : { item }),
      confirmed,
      components: members,
    })
  }

  return {
    rows,
    lines: rows.map(entry => entry.row),
    matches,
    quantity: document.assemblyQty,
    revision: document.revision,
    ...(document.designUpdatedAt === undefined ? {} : { designUpdatedAt: document.designUpdatedAt }),
    ...(document.designFingerprint === undefined ? {} : { designFingerprint: document.designFingerprint }),
    unresolved: document.unresolved,
    pendingConfirmation: pending,
    unmatched,
  }
}

/** The component behind one grid row, for an edit dialog. */
export function componentOfRow(view: BomView, key: string): BomComponent | undefined {
  return view.rows.find(entry => entry.key === key)?.components.find(component => component.source === 'manual')
    ?? view.rows.find(entry => entry.key === key)?.components[0]
}

/** The procurement item behind one grid row. */
export function itemOfRow(view: BomView, key: string): ProcurementItem | undefined {
  return view.rows.find(entry => entry.key === key)?.item
}

/** Candidate id of a candidate as the operation vocabulary names it. */
export function candidateId(candidate: Candidate | CandidateRecord): string {
  return candidateIdOf(candidate)
}

/** Manual components that are archived: kept for history, never listed. */
export function archivedComponents(document: BomDocument): BomComponent[] {
  return document.components.filter(component => component.archived === true)
}

/** Component ids of a group, for an operation that targets components. */
export function idsOf(group: BomGroup): ComponentId[] {
  return [...group.componentIds]
}

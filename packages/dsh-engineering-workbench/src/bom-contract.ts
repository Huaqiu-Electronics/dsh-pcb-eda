/**
 * Canonical BOM headers, procurement statuses and display text.
 *
 * `docs/reports/huaqiu-bom-match-header-and-enum.md` is the source of truth:
 * exported columns are PascalCase machine identifiers and the procurement
 * status is one of the `ProcurementStatus` values. Chinese sentences exist only
 * here, at the UI/localisation boundary, never as a column name or enum value.
 */

import { t, translateFor, type CopyKey, type Locale } from './i18n'

/** Column order of the exported BOM, exactly as defined by the contract. */
export const BOM_HEADERS = [
  'Ref',
  'PN',
  'Footprint',
  'MPN',
  'QtyPerAssembly',
  'AssemblyQty',
  'RequiredQty',
  'NotAssembled',
  'ProcurementStatus',
  'PurchasePN',
  'Manufacturer',
  'HQPN',
  'Supplier',
  'StockQty',
  'MOQ',
  'UnitPriceCNY',
  'ConsolidatedQty',
  'ConsolidatedAmountCNY',
  'CandidatePN',
  'QuoteTimestamp',
  'SearchNotes',
  'RequiredDescription',
  'MatchedDescription',
] as const

export type BomHeader = typeof BOM_HEADERS[number]

/** Machine-readable procurement status. Values are stable across languages. */
export enum ProcurementStatus {
  Unquoted = 'Unquoted',
  Matched = 'Matched',
  PendingConfirmation = 'PendingConfirmation',
  Quoted = 'Quoted',
  Purchased = 'Purchased',
  OutOfStock = 'OutOfStock',
  NoMatch = 'NoMatch',
}

/**
 * UI-only additions. They describe why a row has no procurement status yet and
 * are never exported as `ProcurementStatus`; {@link csvStatus} folds each one
 * into a contract value.
 */
export type BomRowState = ProcurementStatus | 'NotAssembled' | 'SearchFailed' | 'Matching'

const STATUS_TEXT: Record<BomRowState, CopyKey> = {
  [ProcurementStatus.Unquoted]: 'common.unquoted',
  [ProcurementStatus.Matched]: 'common.matched',
  [ProcurementStatus.PendingConfirmation]: 'common.pendingConfirmation',
  [ProcurementStatus.Quoted]: 'common.quoted',
  [ProcurementStatus.Purchased]: 'common.purchased',
  [ProcurementStatus.OutOfStock]: 'common.outOfStock',
  [ProcurementStatus.NoMatch]: 'common.noMatch',
  NotAssembled: 'bom.notAssembled',
  SearchFailed: 'common.searchFailed',
  Matching: 'common.matching',
}

/** Localised sentence for a row's status badge, in the active UI locale. */
export function statusLabel(state: BomRowState): string {
  return t(STATUS_TEXT[state])
}

/** Localised sentence for a row's status badge in an explicit locale. */
export function statusLabelFor(locale: Locale, state: BomRowState): string {
  return translateFor(locale, STATUS_TEXT[state])
}

/** Map a UI row state onto the contract's machine-readable enum. */
export function csvStatus(state: BomRowState): ProcurementStatus {
  switch (state) {
    case 'NotAssembled':
    case 'Matching':
      return ProcurementStatus.Unquoted
    case 'SearchFailed':
      return ProcurementStatus.NoMatch
    default:
      return state
  }
}

/**
 * Whether a row has actually been searched.
 *
 * `matches` carries an entry for every row that has a procurement item, so
 * `match !== undefined` means "purchasable", not "searched". An answer exists only
 * when the search returned candidates or failed. Treating the mere presence of an
 * entry as a search made every unsearched row claim `NoMatch` and left `Matching`
 * unreachable for the row actually in flight.
 */
export function searchedMatch(match: { readonly candidates: readonly unknown[]; readonly error?: string } | undefined): boolean {
  return match !== undefined && (match.candidates.length > 0 || match.error !== undefined)
}

/**
 * The one place that decides a row's procurement state.
 *
 * `needsConfirmation` outranks `selected`: a part recorded but not confirmed is a
 * pending decision, and the grid pairs that state with the one click that confirms
 * it. Without it, a freshly picked part claimed to be `Matched` and offered no way
 * to accept the choice it had just shown.
 */
export function rowState(input: {
  readonly dnp: boolean
  readonly error?: string
  readonly selected: boolean
  readonly needsConfirmation?: boolean
  readonly quoted: boolean
  readonly hasCandidate: boolean
  readonly searched: boolean
  readonly busy: boolean
}): BomRowState {
  if (input.dnp) return 'NotAssembled'
  if (input.error) return 'SearchFailed'
  // The row in flight outranks a state it is about to replace: a sweep only visits
  // rows without a confirmed purchase, so nothing settled is ever overwritten here.
  if (input.busy) return 'Matching'
  if (input.selected) {
    if (input.needsConfirmation === true) return ProcurementStatus.PendingConfirmation
    return input.quoted ? ProcurementStatus.Quoted : ProcurementStatus.Matched
  }
  if (input.hasCandidate) return ProcurementStatus.PendingConfirmation
  if (input.searched) return ProcurementStatus.NoMatch
  return ProcurementStatus.Unquoted
}

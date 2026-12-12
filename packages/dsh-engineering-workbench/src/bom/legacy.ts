/**
 * Migration from the old sibling snapshot (`<schematic>.hq-bom.json`).
 *
 * The old file is the only place existing projects keep their purchase decisions:
 * which candidate was selected, what the quotes were. It is *not* a document format
 * going forward — it is keyed by the schematic path, re-attached by content
 * signature, and unreadable without the design — but throwing it away would make
 * every existing project re-pick every part.
 *
 * So it is read exactly once, when a project has no stored document yet, and
 * translated into operations the new model already understands:
 *
 * - a saved row that names designators attaches its candidates and selection to the
 *   group those designators now belong to;
 * - a saved manual row becomes a manual component, which reconciliation will never
 *   archive.
 *
 * Nothing is overwritten: a group that already has a purchase keeps it.
 *
 * @module
 */

import type { BomSnapshot, SavedLine } from '../bom-snapshot'
import { descriptionFields, manufacturerFields, mpnFields } from '../bom-rows'
import type { BomComponent, BomDocument, CandidateRecord, PurchaseSelection } from './model'
import { candidateIdOf } from './normalize'
import type { BomGroup } from './grouping'

export interface MigrationResult {
  components: BomComponent[]
  /** What was recovered, by procurement item id. */
  recovered: Map<string, { purchase?: PurchaseSelection; candidates: CandidateRecord[] }>
  migrated: number
  skipped: number
}

/** Read the old snapshot's rows into the new model's terms. */
export function migrateSnapshot(
  document: BomDocument,
  snapshot: BomSnapshot,
  groups: readonly BomGroup[],
  createId: () => string,
): MigrationResult {
  const recovered = new Map<string, { purchase?: PurchaseSelection; candidates: CandidateRecord[] }>()
  const manual: BomComponent[] = []
  let migrated = 0
  let skipped = 0

  for (const line of snapshot.lines) {
    const row = line.row
    if (row.manual === true) {
      manual.push(manualComponentOf(row, createId))
      continue
    }
    const references = new Set(row.references.map(reference => reference.trim()).filter(reference => reference !== ''))
    if (references.size === 0) {
      skipped += 1
      continue
    }
    // A row belongs to the group that contains *all* of its designators; a partial
    // overlap means the design changed in a way the old file cannot describe, and
    // guessing would attach a purchase to the wrong part.
    const group = groups.find(candidate =>
      candidate.componentIds.length > 0
      && document.components.some(component =>
        candidate.componentIds.includes(component.componentId)
        && references.has(component.attributes.designator.trim())))
    if (group === undefined || recovered.has(group.procurementItemId)) {
      skipped += 1
      continue
    }
    const candidates = (line.candidates ?? []).map(candidateRecordOf)
    const selected = line.selection !== undefined && line.selection >= 0
      ? candidates[line.selection]
      : undefined
    if (selected === undefined) {
      // Candidates but no choice: keep the shortlist, leave the decision open.
      if (candidates.length === 0) {
        skipped += 1
        continue
      }
      recovered.set(group.procurementItemId, { candidates })
      skipped += 1
      continue
    }
    recovered.set(group.procurementItemId, { candidates, purchase: purchaseOf(selected) })
    migrated += 1
  }

  return { components: manual, recovered, migrated, skipped }
}

/**
 * Apply a migration to a document in place.
 *
 * Candidates are always kept, even when no purchase could be recovered: a
 * shortlist is the expensive part of the old file and it costs nothing to carry.
 */
export function applyMigration(
  document: BomDocument,
  snapshot: BomSnapshot,
  groups: readonly BomGroup[],
  now: string,
  createId: () => string,
): BomDocument {
  const result = migrateSnapshot(document, snapshot, groups, createId)
  const known = new Set(document.components.map(component => component.attributes.designator.trim()))
  const additions = result.components.filter(component => !known.has(component.attributes.designator.trim()))
  const procurementItems = document.procurementItems.map((item) => {
    const found = result.recovered.get(item.procurementItemId)
    if (found === undefined) return item
    return {
      ...item,
      ...(found.candidates.length === 0 ? {} : { candidates: found.candidates }),
      ...(found.purchase === undefined ? {} : { purchase: found.purchase }),
      updatedAt: now,
    }
  })
  return {
    ...document,
    components: [...document.components, ...additions],
    procurementItems,
    updatedAt: now,
  }
}

function manualComponentOf(row: SavedLine['row'], createId: () => string): BomComponent {
  return {
    componentId: createId(),
    attributes: {
      designator: row.references[0]?.trim() ?? '',
      value: row.value,
      footprint: row.footprint,
      description: fieldOf(row.fields, descriptionFields) ?? row.value,
      ...(fieldOf(row.fields, mpnFields) === undefined ? {} : { mpn: fieldOf(row.fields, mpnFields) }),
      ...(fieldOf(row.fields, manufacturerFields) === undefined
        ? {}
        : { manufacturer: fieldOf(row.fields, manufacturerFields) }),
      properties: row.fields,
      dnp: row.dnp,
      qtyPerAssembly: Math.max(1, row.quantity),
    },
    source: 'manual',
    firstSeenAt: new Date().toISOString(),
  }
}

function fieldOf(fields: Record<string, string>, names: readonly string[]): string | undefined {
  for (const name of names) {
    const value = fields[name]
    if (value !== undefined && value !== '') return value
  }
  return undefined
}

function candidateRecordOf(candidate: NonNullable<SavedLine['candidates']>[number]): CandidateRecord {
  return {
    mpn: candidate.mpn,
    manufacturer: candidate.manufacturer ?? '',
    manufacturerId: candidate.manufacturerId,
    ...(candidate.package === undefined ? {} : { package: candidate.package }),
    ...(candidate.huaqiuPn === undefined ? {} : { huaqiuPn: candidate.huaqiuPn }),
    ...(candidate.description === undefined ? {} : { description: candidate.description }),
    offers: (candidate.offers ?? []).map(offer => ({
      ...(offer.vendor === undefined ? {} : { vendor: offer.vendor }),
      ...(offer.sku === undefined ? {} : { sku: offer.sku }),
      ...(offer.stock === undefined ? {} : { stock: offer.stock }),
      ...(offer.moq === undefined ? {} : { moq: offer.moq }),
      priceBreaks: (offer.priceBreaks ?? []).map(tier => ({
        ...(tier.breakMin === undefined ? {} : { breakMin: tier.breakMin }),
        ...(tier.breakMax === undefined ? {} : { breakMax: tier.breakMax ?? null }),
        prices: { ...tier.prices },
      })),
    })),
  }
}

/** A purchase selection from a candidate, priced from its first reachable tier. */
function purchaseOf(candidate: CandidateRecord): PurchaseSelection {
  const offer = candidate.offers[0]
  const tier = offer?.priceBreaks[0]
  const price = tier?.prices.rmb ?? tier?.prices.cny ?? undefined
  return {
    manufacturerId: candidate.manufacturerId,
    manufacturer: candidate.manufacturer,
    mpn: candidate.mpn,
    ...(candidate.huaqiuPn === undefined ? {} : { hqpn: candidate.huaqiuPn }),
    ...(offer?.vendor === undefined ? {} : { supplier: offer.vendor }),
    ...(offer?.sku === undefined ? {} : { supplierPn: offer.sku }),
    ...(price === undefined || price === null ? {} : { unitPrice: price }),
    currency: 'CNY',
    ...(offer?.moq === undefined ? {} : { moq: offer.moq }),
    ...(candidate.package === undefined ? {} : { package: candidate.package }),
    ...(candidate.description === undefined ? {} : { description: candidate.description }),
  }
}

/** Candidate ids of a recovered shortlist, for logs and tests. */
export function recoveredCandidateIds(candidates: readonly CandidateRecord[]): string[] {
  return candidates.map(candidate => candidateIdOf(candidate))
}

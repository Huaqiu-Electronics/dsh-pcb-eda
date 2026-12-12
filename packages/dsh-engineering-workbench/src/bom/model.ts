/**
 * The Workbench BOM document: EDA-neutral types, validation, and derived values.
 *
 * Why this file exists at all: until now a BOM was whatever `kicad-cli` printed,
 * re-exported on every visit, with procurement decisions re-attached by comparing
 * a content signature. That made a designator rename destroy a purchase and made
 * the BOM unreadable without KiCad installed.
 *
 * Three rules shape the model:
 *
 * - **No EDA identifier.** Nothing here mentions a symbol UUID, a sheet path, a
 *   library id or a `.kicad_*` extension. An adapter may attach such values in
 *   `adapterMetadata`, which is optional and never read by this module.
 * - **Identity is minted, not derived.** `componentId` is a UUID created when a
 *   component is first seen. Attributes are evidence for *recognising* that
 *   component again, never its key.
 * - **Procurement belongs to a group.** One purchasing decision covers every
 *   component that is bought together; components are the reconciliation unit.
 *
 * Nothing here imports a Node or React module: the host, the renderer and the
 * agent tools all share these types and the pure helpers below.
 *
 * @module
 */

import { z } from 'zod'
import { ProcurementStatus } from '../bom-contract'

export type ComponentId = string
export type ProcurementItemId = string
export type ProjectId = string

/** Who performed an operation. Provenance only: both actors have the same rights. */
export type BomActor = 'user' | 'agent'

/** Attribute values the design owns. The store never invents them. */
export interface DesignAttributes {
  /**
   * The designator this BOM row stands for. For a design component it is the
   * reference designator, one per physical part (an adapter collapses a
   * multi-unit symbol into a single designator). For a manual component it is
   * the label the engineer typed, which need not look like a designator.
   */
  designator: string
  value: string
  footprint: string
  description: string
  mpn?: string
  manufacturer?: string
  datasheet?: string
  /** Every other design property, verbatim, keyed by the design's own name. */
  properties: Record<string, string>
  /** Not assembled: visible in the BOM, but contributes no procurement demand. */
  dnp: boolean
  /** How many of this component one assembly needs. Normally 1. */
  qtyPerAssembly: number
}

/** Optional, adapter-owned, never an input to identity or matching. */
export interface AdapterMetadata {
  /** Which adapter produced the value, e.g. `kicad`. */
  adapter: string
  /** Opaque native identity, for the adapter's own reuse and for diagnostics. */
  identity?: Record<string, string>
}

export interface BomComponent {
  componentId: ComponentId
  attributes: DesignAttributes
  adapterMetadata?: AdapterMetadata
  /** Manual components are first-class and never archived by re-extraction. */
  source: 'design' | 'manual'
  archived?: boolean
  /** Stable tie-breaker for matching; also the display age of a component. */
  firstSeenAt: string
}

export interface PurchaseSelection {
  manufacturerId?: string
  manufacturer?: string
  mpn: string
  hqpn?: string
  supplier?: string
  supplierPn?: string
  unitPrice?: number
  currency?: string
  moq?: number
  /** Free-form vendor data preserved for the order payload. */
  package?: string
  description?: string
}

/**
 * One candidate as the catalogue returned it.
 *
 * Deliberately structural and flat: the renderer, the host and the agent all
 * receive the same shape, and no consumer needs to know which tool produced it.
 */
export interface CandidateRecord {
  mpn: string
  manufacturer: string
  manufacturerId: string
  package?: string
  huaqiuPn?: string
  description?: string
  offers: CandidateOffer[]
}

export interface CandidateOffer {
  vendor?: string
  sku?: string
  stock?: number
  moq?: number
  priceBreaks: {
    breakMin?: number
    breakMax?: number | null
    prices: { rmb?: number | null; cny?: number | null }
  }[]
}

export interface ProcurementItem {
  procurementItemId: ProcurementItemId
  /** Components currently bought as this one item. Derived from grouping. */
  componentIds: ComponentId[]
  /**
   * The grouping requirement this item was last confirmed against.
   *
   * Without it a value change that keeps the same components would look like an
   * unchanged group and silently keep a purchase that no longer fits the design.
   */
  groupKey?: string
  candidates: CandidateRecord[]
  purchase: PurchaseSelection | null
  status: ProcurementStatus
  note?: string
  /** Set when the design changed under a confirmed purchase; ordering must re-confirm. */
  needsConfirmation?: boolean
  updatedAt: string
  updatedBy?: BomActor
}

/**
 * A component change the reconciler could not attribute with confidence.
 *
 * Persisted with the document on purpose: a restart must not make a genuine
 * ambiguity disappear, and ordering a board with one of these unresolved is
 * refused by design.
 */
export interface UnresolvedChange {
  /** Stable key of the extracted component within one extraction. */
  extractedKey: string
  designator: string
  value: string
  footprint: string
  reason: 'ambiguous' | 'no-candidate' | 'designator-conflict'
  /** Components that could have been the continuation, best first. */
  candidateComponentIds: ComponentId[]
  /**
   * The component this extraction created while the change is unresolved.
   *
   * Resolution acts on persisted ids, not on the transient extraction, so the
   * record has to name the component that appeared. `resolveComponent` moves a
   * purchase onto this id and archives the one it was resolved away from.
   */
  createdComponentId?: ComponentId
  detail: string
  detectedAt: string
}

export interface BomDocument {
  schemaVersion: number
  projectId: ProjectId
  /** Canonical project root path, kept for humans and for move detection. */
  projectPath: string
  revision: number
  assemblyQty: number
  /** Hash over the adapter id and the design documents' revisions. */
  designFingerprint?: string
  designUpdatedAt?: string
  /**
   * When the old `<schematic>.hq-bom.json` was folded in.
   *
   * A timestamp rather than a flag so a reader can tell "never migrated" from
   * "migrated, found nothing". It is also what stops a second import from
   * re-attaching a stale selection over a decision the user has since changed.
   */
  legacyImportedAt?: string
  components: BomComponent[]
  procurementItems: ProcurementItem[]
  unresolved: UnresolvedChange[]
  updatedAt: string
}

/** The schema version this build writes and can read. */
export const BOM_SCHEMA_VERSION = 2

/** Bounds shared by every writer, so a bad number is refused identically. */
export const MAX_ASSEMBLY_QTY = 100_000

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const attributesSchema = z.object({
  designator: z.string().min(1).max(200),
  value: z.string().max(2000),
  footprint: z.string().max(2000),
  description: z.string().max(4000),
  mpn: z.string().max(200).optional(),
  manufacturer: z.string().max(200).optional(),
  datasheet: z.string().max(2000).optional(),
  properties: z.record(z.string(), z.string()),
  dnp: z.boolean(),
  qtyPerAssembly: z.number().int().min(1).max(MAX_ASSEMBLY_QTY),
})

const componentSchema = z.object({
  componentId: z.string().min(1).max(64),
  attributes: attributesSchema,
  adapterMetadata: z.object({
    adapter: z.string().min(1).max(64),
    identity: z.record(z.string(), z.string()).optional(),
  }).optional(),
  source: z.enum(['design', 'manual']),
  archived: z.boolean().optional(),
  firstSeenAt: z.string().min(1).max(40),
})

const offerSchema = z.object({
  vendor: z.string().max(200).optional(),
  sku: z.string().max(200).optional(),
  stock: z.number().finite().optional(),
  moq: z.number().finite().optional(),
  priceBreaks: z.array(z.object({
    breakMin: z.number().finite().optional(),
    breakMax: z.number().finite().nullable().optional(),
    prices: z.object({
      rmb: z.number().finite().nullable().optional(),
      cny: z.number().finite().nullable().optional(),
    }),
  })).max(64),
})

const candidateSchema = z.object({
  mpn: z.string().min(1).max(200),
  manufacturer: z.string().max(200),
  manufacturerId: z.string().max(200),
  package: z.string().max(200).optional(),
  huaqiuPn: z.string().max(200).optional(),
  description: z.string().max(4000).optional(),
  offers: z.array(offerSchema).max(64),
})

const purchaseSchema = z.object({
  manufacturerId: z.string().max(200).optional(),
  manufacturer: z.string().max(200).optional(),
  mpn: z.string().min(1).max(200),
  hqpn: z.string().max(200).optional(),
  supplier: z.string().max(200).optional(),
  supplierPn: z.string().max(200).optional(),
  unitPrice: z.number().finite().optional(),
  currency: z.string().max(16).optional(),
  moq: z.number().finite().optional(),
  package: z.string().max(200).optional(),
  description: z.string().max(4000).optional(),
})

/**
 * A catalogue field as it actually arrives.
 *
 * The vendor answers with `null` where this schema says "absent" — `huaqiuPn`,
 * `package`, `stock`, even `mpn` — and some feeds send numbers as strings. The grid
 * writes exactly what the catalogue returned and so do the agent tools, so the
 * widening has to happen at the one boundary every writer crosses, not in the UI.
 */
function textOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() === '' ? undefined : value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return undefined
}

function numberOf(value: unknown): number | undefined {
  const parsed = typeof value === 'string' ? Number(value.trim()) : value
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : undefined
}

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

/** Drop every field that arrived absent, so the schema never sees a `null`. */
function compact(entries: readonly (readonly [string, unknown])[]): Record<string, unknown> {
  const fields: Record<string, unknown> = {}
  for (const [key, value] of entries) if (value !== undefined) fields[key] = value
  return fields
}

function cleanTier(value: unknown): Record<string, unknown> {
  const tier = objectOf(value) ?? {}
  const prices = objectOf(tier.prices) ?? {}
  return {
    ...compact([['breakMin', numberOf(tier.breakMin)], ['breakMax', numberOf(tier.breakMax)]]),
    prices: compact([['rmb', numberOf(prices.rmb)], ['cny', numberOf(prices.cny)]]),
  }
}

function cleanOffer(value: unknown): Record<string, unknown> {
  const offer = objectOf(value) ?? {}
  const tiers = Array.isArray(offer.priceBreaks) ? offer.priceBreaks : []
  return {
    ...compact([
      ['vendor', textOf(offer.vendor)],
      ['sku', textOf(offer.sku)],
      ['stock', numberOf(offer.stock)],
      ['moq', numberOf(offer.moq)],
    ]),
    priceBreaks: tiers.map(cleanTier).slice(0, 64),
  }
}

/** A catalogue candidate in the document's shape: no nulls, numbers as numbers. */
export function cleanCandidate(value: unknown): Record<string, unknown> {
  const candidate = objectOf(value) ?? {}
  const offers = Array.isArray(candidate.offers) ? candidate.offers : []
  return {
    ...compact([
      ['mpn', textOf(candidate.mpn)],
      ['manufacturer', textOf(candidate.manufacturer) ?? ''],
      ['manufacturerId', textOf(candidate.manufacturerId) ?? ''],
      ['package', textOf(candidate.package)],
      ['huaqiuPn', textOf(candidate.huaqiuPn)],
      ['description', textOf(candidate.description)],
    ]),
    offers: offers.map(cleanOffer).slice(0, 64),
  }
}

/** A purchase selection in the document's shape. */
export function cleanPurchase(value: unknown): Record<string, unknown> {
  const purchase = objectOf(value) ?? {}
  return compact([
    ['manufacturerId', textOf(purchase.manufacturerId)],
    ['manufacturer', textOf(purchase.manufacturer)],
    ['mpn', textOf(purchase.mpn)],
    ['hqpn', textOf(purchase.hqpn)],
    ['supplier', textOf(purchase.supplier)],
    ['supplierPn', textOf(purchase.supplierPn)],
    ['unitPrice', numberOf(purchase.unitPrice)],
    ['currency', textOf(purchase.currency)],
    ['moq', numberOf(purchase.moq)],
    ['package', textOf(purchase.package)],
    ['description', textOf(purchase.description)],
  ])
}

/** Candidate validation, shared with the operation schema in `operations.ts`. */
export const candidateRecordSchema = z.preprocess(cleanCandidate, candidateSchema)

/**
 * A shortlist as a writer may send it.
 *
 * A candidate with no MPN is not a part: the catalogue occasionally answers with
 * one, and dropping it here is better than failing the whole batch and losing the
 * click that produced it.
 */
export const candidateListSchema = z.preprocess(
  value => Array.isArray(value)
    ? value.filter(candidate => textOf(objectOf(candidate)?.['mpn']) !== undefined)
    : value,
  z.array(candidateRecordSchema).max(64),
)

/** Purchase validation, shared with the operation schema in `operations.ts`. */
export const purchaseSelectionSchema = z.preprocess(cleanPurchase, purchaseSchema)

const statusSchema = z.enum([
  ProcurementStatus.Unquoted,
  ProcurementStatus.Matched,
  ProcurementStatus.PendingConfirmation,
  ProcurementStatus.Quoted,
  ProcurementStatus.Purchased,
  ProcurementStatus.OutOfStock,
  ProcurementStatus.NoMatch,
])

const itemSchema = z.object({
  procurementItemId: z.string().min(1).max(64),
  componentIds: z.array(z.string().min(1).max(64)).max(100_000),
  groupKey: z.string().max(4000).optional(),
  candidates: z.array(candidateSchema).max(64),
  purchase: purchaseSchema.nullable(),
  status: statusSchema,
  note: z.string().max(4000).optional(),
  needsConfirmation: z.boolean().optional(),
  updatedAt: z.string().min(1).max(40),
  updatedBy: z.enum(['user', 'agent']).optional(),
})

const unresolvedSchema = z.object({
  extractedKey: z.string().min(1).max(256),
  designator: z.string().max(200),
  value: z.string().max(2000),
  footprint: z.string().max(2000),
  reason: z.enum(['ambiguous', 'no-candidate', 'designator-conflict']),
  candidateComponentIds: z.array(z.string().min(1).max(64)).max(256),
  createdComponentId: z.string().min(1).max(64).optional(),
  detail: z.string().max(2000),
  detectedAt: z.string().min(1).max(40),
})

/**
 * The document as it is stored.
 *
 * `schemaVersion` is the first thing a reader checks and the only field whose
 * meaning may change: a document this build cannot read is refused, not guessed
 * at (see `store.ts` for the degraded read).
 */
export const bomDocumentSchema = z.object({
  schemaVersion: z.number().int().min(1).max(BOM_SCHEMA_VERSION),
  projectId: z.string().min(1).max(128),
  projectPath: z.string().min(1).max(4096),
  revision: z.number().int().min(0),
  assemblyQty: z.number().int().min(1).max(MAX_ASSEMBLY_QTY),
  designFingerprint: z.string().max(128).optional(),
  designUpdatedAt: z.string().max(40).optional(),
  legacyImportedAt: z.string().max(40).optional(),
  components: z.array(componentSchema).max(200_000),
  procurementItems: z.array(itemSchema).max(200_000),
  unresolved: z.array(unresolvedSchema).max(20_000),
  updatedAt: z.string().min(1).max(40),
})

export type BomDocumentInput = z.input<typeof bomDocumentSchema>

/** Parse anything from the medium into a document, or `undefined`. */
export function parseBomDocument(value: unknown): BomDocument | undefined {
  const parsed = bomDocumentSchema.safeParse(value)
  return parsed.success ? (parsed.data as BomDocument) : undefined
}

// ---------------------------------------------------------------------------
// Derived values
// ---------------------------------------------------------------------------

/** Attribute equality used for grouping; the adapter's raw strings are compared. */
export function sameDesign(a: DesignAttributes, b: DesignAttributes): boolean {
  return a.value === b.value
    && a.footprint === b.footprint
    && a.description === b.description
    && (a.mpn ?? '') === (b.mpn ?? '')
    && (a.manufacturer ?? '') === (b.manufacturer ?? '')
    && a.dnp === b.dnp
}

/** How many of this component one assembly needs, DNP included. */
export function perAssembly(component: BomComponent): number {
  return Math.max(1, component.attributes.qtyPerAssembly)
}

/** How many of this component a build of `assemblyQty` needs. DNP needs none. */
export function requiredQty(component: BomComponent, assemblyQty: number): number {
  if (component.attributes.dnp) return 0
  return perAssembly(component) * Math.max(0, assemblyQty)
}

/** The designators of a set of components, in board order. */
export function designatorsOf(
  components: readonly BomComponent[],
  componentIds: readonly ComponentId[],
): string[] {
  const byId = new Map(components.map(component => [component.componentId, component] as const))
  return componentIds
    .map(id => byId.get(id)?.attributes.designator)
    .filter((designator): designator is string => designator !== undefined && designator !== '')
}

/**
 * The one place a procurement item's status is decided.
 *
 * Kept as a function of the item plus its demand so that every writer — the UI,
 * an agent tool, the reconciler — produces the same badge for the same facts.
 */
export function statusOf(
  item: Pick<ProcurementItem, 'purchase' | 'candidates' | 'needsConfirmation'>,
  demand: number,
): ProcurementStatus {
  const purchase = item.purchase
  if (purchase !== null && item.needsConfirmation !== true) {
    if (purchase.unitPrice === undefined) return ProcurementStatus.Matched
    const moq = purchase.moq ?? 1
    return demand >= moq ? ProcurementStatus.Quoted : ProcurementStatus.OutOfStock
  }
  if (purchase !== null || item.candidates.length > 0) return ProcurementStatus.PendingConfirmation
  return ProcurementStatus.Unquoted
}

/** Total demand for one item, from the quantities of its members. */
export function demandOf(
  componentIds: readonly ComponentId[],
  byId: ReadonlyMap<ComponentId, BomComponent>,
  assemblyQty: number,
): number {
  let total = 0
  for (const id of componentIds) {
    const component = byId.get(id)
    if (component !== undefined) total += requiredQty(component, assemblyQty)
  }
  return total
}

/** Index a document's components by id. */
export function componentsById(document: BomDocument): Map<ComponentId, BomComponent> {
  return new Map(document.components.map(component => [component.componentId, component] as const))
}

/** A blank document for a project that has none yet. */
export function emptyDocument(projectId: ProjectId, projectPath: string, now: string): BomDocument {
  return {
    schemaVersion: BOM_SCHEMA_VERSION,
    projectId,
    projectPath,
    revision: 0,
    assemblyQty: 5,
    components: [],
    procurementItems: [],
    unresolved: [],
    updatedAt: now,
  }
}

/**
 * BOM operations: the single vocabulary for changing a BOM.
 *
 * Both the human grid and the agent tools go through this file. There is no
 * "human-only" operation and no approval gate, because the specification asks for
 * peers: an agent may select a supplier, a person may resolve an ambiguity, and
 * both leave `updatedBy` behind. What protects the result is not authority, it is
 * the operation set itself — every write is small, typed, and revision-checked.
 *
 * All functions here are pure. The store owns persistence, revision and the write
 * queue; this module only decides what the next document is.
 *
 * @module
 */

import { z } from 'zod'
import {
  MAX_ASSEMBLY_QTY, candidateRecordSchema, purchaseSelectionSchema,
  type BomActor, type BomComponent, type BomDocument, type CandidateRecord,
  type ComponentId, type DesignAttributes, type ProcurementItem, type ProcurementItemId,
} from './model'
import { rebuildGroups } from './grouping'
import { candidateIdOf } from './normalize'

/** Why an operation was refused. Mapped to an HTTP status by the host. */
export type BomErrorCode = 'not-found' | 'invalid' | 'conflict' | 'blocked' | 'unavailable'

export class BomError extends Error {
  constructor(readonly code: BomErrorCode, message: string) {
    super(message)
    this.name = 'BomError'
  }
}

const idSchema = z.string().min(1).max(64)
const attributesSchema = z.object({
  designator: z.string().min(1).max(200),
  value: z.string().max(2000).default(''),
  footprint: z.string().max(2000).default(''),
  description: z.string().max(4000).default(''),
  mpn: z.string().max(200).optional(),
  manufacturer: z.string().max(200).optional(),
  datasheet: z.string().max(2000).optional(),
  properties: z.record(z.string(), z.string()).optional(),
  dnp: z.boolean().default(false),
  qtyPerAssembly: z.number().int().min(1).max(MAX_ASSEMBLY_QTY).default(1),
})

/**
 * The eleven operations both actors may issue.
 *
 * One operation per *decision*, not per field: `setPurchase` carries the whole
 * chosen part, so an agent cannot leave a purchase half-written by sending a
 * price without an MPN.
 */
export const bomOperationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('setAssemblyQty'), value: z.number().int().min(1).max(MAX_ASSEMBLY_QTY) }),
  z.object({ kind: z.literal('setPurchase'), procurementItemId: idSchema, purchase: purchaseSelectionSchema }),
  z.object({ kind: z.literal('clearPurchase'), procurementItemId: idSchema }),
  z.object({
    kind: z.literal('setCandidates'),
    procurementItemId: idSchema,
    candidates: z.array(candidateRecordSchema).max(64),
  }),
  z.object({ kind: z.literal('confirmPurchase'), procurementItemId: idSchema }),
  z.object({
    kind: z.literal('rejectCandidate'),
    procurementItemId: idSchema,
    candidateId: z.string().min(1).max(160),
  }),
  z.object({ kind: z.literal('setNote'), procurementItemId: idSchema, note: z.string().max(4000) }),
  z.object({ kind: z.literal('addManualComponent'), attributes: attributesSchema }),
  z.object({
    kind: z.literal('editManualComponent'),
    componentId: idSchema,
    attributes: attributesSchema,
  }),
  z.object({ kind: z.literal('archiveComponent'), componentId: idSchema }),
  z.object({
    kind: z.literal('resolveComponent'),
    extractedKey: z.string().min(1).max(256),
    componentId: idSchema.optional(),
  }),
])

export type BomOperation = z.infer<typeof bomOperationSchema>
export type BomOperationInput = z.input<typeof bomOperationSchema>

/** Everything an operation needs from its caller. */
export interface OperationContext {
  readonly now: string
  readonly actor: BomActor
  readonly createId: () => string
}

function requireItem(document: BomDocument, procurementItemId: ProcurementItemId): ProcurementItem {
  const item = document.procurementItems.find(candidate =>
    candidate.procurementItemId === procurementItemId)
  if (item === undefined) throw new BomError('not-found', `No procurement item ${procurementItemId}.`)
  return item
}

function requireComponent(document: BomDocument, componentId: ComponentId): BomComponent {
  const component = document.components.find(candidate => candidate.componentId === componentId)
  if (component === undefined) throw new BomError('not-found', `No component ${componentId}.`)
  return component
}

function putItem(document: BomDocument, item: ProcurementItem): BomDocument {
  const items = document.procurementItems.filter(candidate =>
    candidate.procurementItemId !== item.procurementItemId)
  items.push(item)
  items.sort((a, b) => a.procurementItemId.localeCompare(b.procurementItemId))
  return { ...document, procurementItems: items }
}

function putComponent(document: BomDocument, component: BomComponent): BomDocument {
  const components = document.components.filter(candidate =>
    candidate.componentId !== component.componentId)
  components.push(component)
  return { ...document, components }
}

/** Fill the defaults the design never has to send. */
/**
 * Fill a manual part's attributes.
 *
 * Typed on the schema's *input* on purpose: the panel builds operations in the
 * renderer and only `designator` is compulsory, so the defaults the schema would
 * apply must be applied here too rather than assumed present.
 */
function manualAttributes(input: z.input<typeof attributesSchema>): DesignAttributes {
  return {
    designator: input.designator.trim(),
    value: input.value ?? '',
    footprint: input.footprint ?? '',
    description: input.description ?? '',
    ...(input.mpn === undefined || input.mpn.trim() === '' ? {} : { mpn: input.mpn.trim() }),
    ...(input.manufacturer === undefined || input.manufacturer.trim() === ''
      ? {}
      : { manufacturer: input.manufacturer.trim() }),
    ...(input.datasheet === undefined ? {} : { datasheet: input.datasheet }),
    properties: { ...input.properties },
    dnp: input.dnp ?? false,
    qtyPerAssembly: input.qtyPerAssembly ?? 1,
  }
}

/** Apply one operation. Grouping is *not* rebuilt here; see `applyOperations`. */
export function applyOperation(
  document: BomDocument,
  operation: BomOperation,
  context: OperationContext,
): BomDocument {
  switch (operation.kind) {
    case 'setAssemblyQty': {
      return { ...document, assemblyQty: operation.value }
    }

    case 'setPurchase': {
      const item = requireItem(document, operation.procurementItemId)
      const mpn = operation.purchase.mpn.trim()
      if (mpn === '') throw new BomError('invalid', 'A purchase needs an MPN.')
      // Choosing a part is a decision, but not yet a confirmation: the badge stays
      // `PendingConfirmation` until `confirmPurchase`, so an accidental click in
      // the grid cannot reach an order.
      return putItem(document, {
        ...item,
        purchase: { ...operation.purchase, mpn },
        needsConfirmation: true,
        updatedAt: context.now,
        updatedBy: context.actor,
      })
    }

    case 'clearPurchase': {
      const item = requireItem(document, operation.procurementItemId)
      const { needsConfirmation: _dropped, ...rest } = item
      return putItem(document, {
        ...rest,
        purchase: null,
        updatedAt: context.now,
        updatedBy: context.actor,
      })
    }

    case 'setCandidates': {
      const item = requireItem(document, operation.procurementItemId)
      const seen = new Set<string>()
      const candidates: CandidateRecord[] = []
      for (const candidate of operation.candidates) {
        const id = candidateIdOf(candidate)
        if (seen.has(id)) continue
        seen.add(id)
        candidates.push(candidate)
      }
      // An empty list is a legitimate result ("nothing in the catalogue"), and it
      // must not be confused with "keep what was there".
      return putItem(document, {
        ...item,
        candidates,
        updatedAt: context.now,
        updatedBy: context.actor,
      })
    }

    case 'confirmPurchase': {
      const item = requireItem(document, operation.procurementItemId)
      if (item.purchase === null) {
        throw new BomError('invalid', 'There is no purchase to confirm.')
      }
      const { needsConfirmation: _dropped, ...rest } = item
      return putItem(document, { ...rest, updatedAt: context.now, updatedBy: context.actor })
    }

    case 'rejectCandidate': {
      const item = requireItem(document, operation.procurementItemId)
      const rejected = item.candidates.find(candidate => candidateIdOf(candidate) === operation.candidateId)
      if (rejected === undefined) {
        throw new BomError('not-found', `No candidate ${operation.candidateId} on this item.`)
      }
      const candidates = item.candidates.filter(candidate => candidateIdOf(candidate) !== operation.candidateId)
      const rejectedPart = `${(rejected.manufacturerId || rejected.manufacturer).trim().toLowerCase()}|${rejected.mpn.trim().toUpperCase()}`
      const purchasedPart = item.purchase === null
        ? undefined
        : `${(item.purchase.manufacturerId ?? item.purchase.manufacturer ?? '').trim().toLowerCase()}|${item.purchase.mpn.trim().toUpperCase()}`
      // Rejecting the part that was selected has to clear the selection: keeping a
      // purchase the user just rejected is the one outcome nobody wants.
      const { needsConfirmation: _dropped, ...rest } = item
      return putItem(document, {
        ...rest,
        candidates,
        ...(purchasedPart === rejectedPart ? { purchase: null } : {}),
        updatedAt: context.now,
        updatedBy: context.actor,
      })
    }

    case 'setNote': {
      const item = requireItem(document, operation.procurementItemId)
      const note = operation.note.trim()
      const { note: _dropped, ...rest } = item
      return putItem(document, {
        ...rest,
        ...(note === '' ? {} : { note }),
        updatedAt: context.now,
        updatedBy: context.actor,
      })
    }

    case 'addManualComponent': {
      const attributes = manualAttributes(operation.attributes)
      const component: BomComponent = {
        componentId: context.createId(),
        attributes,
        source: 'manual',
        firstSeenAt: context.now,
      }
      return { ...document, components: [...document.components, component] }
    }

    case 'editManualComponent': {
      const component = requireComponent(document, operation.componentId)
      if (component.source !== 'manual') {
        throw new BomError(
          'invalid',
          'Design components are edited in the schematic; only manual components can be edited here.',
        )
      }
      if (component.archived === true) {
        throw new BomError('invalid', 'This component is archived.')
      }
      return putComponent(document, {
        ...component,
        attributes: manualAttributes(operation.attributes),
      })
    }

    case 'archiveComponent': {
      const component = requireComponent(document, operation.componentId)
      if (component.source !== 'manual') {
        // Design components are archived by reconciliation, which knows whether the
        // extraction was complete. A direct archive here could delete a part that a
        // failed read simply did not see.
        throw new BomError('invalid', 'Only manual components can be archived directly.')
      }
      if (component.archived === true) return document
      return putComponent(document, { ...component, archived: true })
    }

    case 'resolveComponent': {
      const entry = document.unresolved.find(change => change.extractedKey === operation.extractedKey)
      if (entry === undefined) {
        throw new BomError('not-found', `No unresolved change ${operation.extractedKey}.`)
      }
      const unresolved = document.unresolved.filter(change => change.extractedKey !== operation.extractedKey)
      const created = entry.createdComponentId === undefined
        ? undefined
        : document.components.find(component => component.componentId === entry.createdComponentId)

      if (operation.componentId === undefined) {
        // "This really is new." Nothing to merge; the created component stays and
        // the ambiguity is dismissed.
        return { ...document, unresolved }
      }
      const target = requireComponent(document, operation.componentId)
      if (!entry.candidateComponentIds.includes(target.componentId)) {
        throw new BomError('invalid', 'That component is not one of the candidates for this change.')
      }
      if (created === undefined) {
        return { ...document, unresolved }
      }
      // The extracted component is the same physical part as `target`: keep the
      // target's id (and therefore its purchase), take the new attributes, and drop
      // the duplicate that reconciliation had to create while it was unsure.
      const merged: BomComponent = {
        ...target,
        attributes: created.attributes,
        ...(created.adapterMetadata === undefined ? {} : { adapterMetadata: created.adapterMetadata }),
        archived: false,
      }
      const components = document.components
        .filter(component => component.componentId !== created.componentId)
        .map(component => (component.componentId === merged.componentId ? merged : component))
      return { ...document, components, unresolved }
    }

    default: {
      // Exhaustiveness: a new operation kind must be handled above.
      const never: never = operation
      throw new BomError('invalid', `Unsupported operation ${JSON.stringify(never)}.`)
    }
  }
}

/** Operations after which component membership or demand can differ. */
function regroupNeeded(kind: BomOperation['kind']): boolean {
  return kind === 'setAssemblyQty'
    || kind === 'addManualComponent'
    || kind === 'editManualComponent'
    || kind === 'archiveComponent'
    || kind === 'resolveComponent'
}

/**
 * Rebuild groups and statuses from the current components.
 *
 * Called after every structural operation, so that a batch like
 * `addManualComponent` → `setPurchase` can address the item the first operation
 * created.
 */
export function regroup(document: BomDocument, context: OperationContext): BomDocument {
  const result = rebuildGroups(document.components, document.procurementItems, {
    assemblyQty: document.assemblyQty,
    now: context.now,
    actor: context.actor,
    createItemId: () => `p_${context.createId()}`,
  })
  return { ...document, procurementItems: result.procurementItems }
}

/**
 * Apply a batch and bump the revision once.
 *
 * Not atomic in the storage sense — the store applies the same batch and then
 * writes once, so either the whole batch is durable or none of it is.
 */
export function applyOperations(
  document: BomDocument,
  operations: readonly BomOperationInput[],
  context: OperationContext,
): BomDocument {
  let next = document
  for (const input of operations) {
    // One validation path for the panel, the route and the agent tools: a caller
    // that leaves a default out gets the default, not a half-built component.
    const operation = bomOperationSchema.parse(input)
    next = applyOperation(next, operation, context)
    if (regroupNeeded(operation.kind)) next = regroup(next, context)
  }
  if (next === document) return document
  return { ...next, revision: document.revision + 1, updatedAt: context.now }
}

/** Parse untrusted operations, reporting the first bad one precisely. */
export function parseOperations(value: unknown): BomOperation[] {
  const parsed = z.array(bomOperationSchema).max(200).safeParse(value)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const where = issue === undefined ? '' : ` at ${issue.path.join('.')}`
    throw new BomError('invalid', `Invalid BOM operation${where}: ${issue?.message ?? 'unknown error'}`)
  }
  return parsed.data
}

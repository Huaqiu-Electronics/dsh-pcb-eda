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
  MAX_ASSEMBLY_QTY, candidateListSchema, purchaseSelectionSchema,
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
 * The eleven operation names, in the order the agent tool description lists them.
 *
 * The union below is the schema; this list is what an error message can quote. A
 * test asserts the two agree, so a new operation cannot be added to one only.
 */
export const BOM_OPERATION_KINDS = [
  'setAssemblyQty',
  'setPurchase',
  'clearPurchase',
  'setCandidates',
  'confirmPurchase',
  'rejectCandidate',
  'setNote',
  'addManualComponent',
  'editManualComponent',
  'archiveComponent',
  'resolveComponent',
] as const

export type BomOperationKind = typeof BOM_OPERATION_KINDS[number]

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
    candidates: candidateListSchema,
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
  if (item === undefined) {
    throw new BomError('not-found', `No procurement item ${procurementItemId} at revision ${String(document.revision)}. Item ids change when the design is re-read: call bom_read and take rows[].procurementItemId from the current revision.`)
  }
  return item
}

function requireComponent(document: BomDocument, componentId: ComponentId): BomComponent {
  const component = document.components.find(candidate => candidate.componentId === componentId)
  if (component === undefined) {
    throw new BomError('not-found', `No component ${componentId} at revision ${String(document.revision)}. Call bom_read and take rows[].components[].componentId from the current revision.`)
  }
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
      if (mpn === '') {
        throw new BomError('invalid', `Nothing to select on ${item.procurementItemId}: purchase.mpn is empty. Send the candidate's MPN, e.g. {"kind":"setPurchase","procurementItemId":"${item.procurementItemId}","purchase":{"mpn":"${item.candidates[0]?.mpn ?? 'LM3153MH-3.3/NOPB'}"}}.`)
      }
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
        // A bare "no purchase to confirm" leaves the caller guessing which step it
        // skipped; the next step differs depending on whether candidates exist.
        const options = item.candidates.map(candidate => candidate.mpn).slice(0, 6)
        const next = options.length === 0
          ? 'The item has no candidates yet either, so either bom_search it first or leave it unselected — a missing selection does not block an order.'
          : `Pick one of its candidates with setPurchase first (${options.map(mpn => `"${mpn}"`).join(', ')}), then confirm.`
        throw new BomError('invalid', `Nothing to confirm on ${item.procurementItemId}: the item has no selected purchase. ${next}`)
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

/**
 * A short literal rendering of what a caller actually sent.
 *
 * An error that says "expected string, received undefined" after this layer has
 * already dropped the caller's nulls is worse than saying nothing: the caller
 * cannot see that its `null` was the problem.
 */
function receivedOf(value: unknown): string {
  if (value === undefined) return 'nothing (the field is absent)'
  try {
    const json = JSON.stringify(value)
    if (json === undefined) return String(value)
    return json.length > 160 ? `${json.slice(0, 157)}…` : json
  } catch {
    return String(value)
  }
}

/** Walk a path into the caller's own object, to quote the value it sent. */
function atPath(value: unknown, path: readonly PropertyKey[]): unknown {
  let current = value
  for (const step of path) {
    if (typeof current !== 'object' || current === null) return undefined
    current = (current as Record<PropertyKey, unknown>)[step]
  }
  return current
}

/** One copyable example per operation; the message quotes these rather than prose. */
const SET_PURCHASE_SHAPE = '{"kind":"setPurchase","procurementItemId":"p_…","purchase":{"mpn":"LM3153MH-3.3/NOPB","manufacturer":"Texas Instruments (TI)","hqpn":"G2178569"}}'

const OPERATION_SHAPES = [
  '{"kind":"setAssemblyQty","value":5}',
  SET_PURCHASE_SHAPE,
  '{"kind":"clearPurchase","procurementItemId":"p_…"}',
  '{"kind":"setCandidates","procurementItemId":"p_…","candidates":[{"mpn":"…","manufacturer":"…"}]}',
  '{"kind":"confirmPurchase","procurementItemId":"p_…"}',
  '{"kind":"rejectCandidate","procurementItemId":"p_…","candidateId":"…"}',
  '{"kind":"setNote","procurementItemId":"p_…","note":"…"}',
  '{"kind":"addManualComponent","attributes":{"designator":"TP1","value":"…"}}',
  '{"kind":"editManualComponent","componentId":"c_…","attributes":{"designator":"TP1"}}',
  '{"kind":"archiveComponent","componentId":"c_…"}',
  '{"kind":"resolveComponent","extractedKey":"…"}',
].join(' ')

/**
 * Explain a rejected batch the way its sender can act on it.
 *
 * The raw zod text names the schema's internals — "Invalid discriminator value",
 * "expected string, received undefined" — and a live agent run mined exactly those
 * two grooves: it sent `type` for `kind`, then a purchase object whose every field
 * was `null`, and needed a second and third attempt to land. Each branch here names
 * the operation, the field, what arrived, and the shape to send instead.
 */
function operationProblem(input: unknown, error: z.ZodError): string {
  const issue = error.issues[0]
  const batch: unknown[] = Array.isArray(input) ? input : []
  const verbs = BOM_OPERATION_KINDS.map(kind => `"${kind}"`).join(', ')
  const shapes = ` Shapes: ${OPERATION_SHAPES}`

  // Not even an array: nothing in the batch is worth naming.
  if (issue !== undefined && issue.path.length === 0) {
    return `operations must be an array of operation objects; received ${receivedOf(input)}. Each element is an object with its own "kind".${shapes}`
  }

  const head = issue?.path[0]
  const index = typeof head === 'number' ? head : 0
  const path = (issue?.path ?? []).slice(1).map(String)
  const operation = atPath(batch, [index])
  const at = `operations[${String(index)}]`

  if (path.length === 0 || path[0] === 'kind') {
    const spelled = atPath(operation, ['kind'])
    const alias = atPath(operation, ['type'])
    if (spelled === undefined && alias !== undefined) {
      return `${at} names its operation with "type" (${receivedOf(alias)}); the field is "kind". Accepted kinds: ${verbs}.${shapes}`
    }
    return `${at}.kind must be one of ${verbs}; received ${receivedOf(spelled)}.${shapes}`
  }

  if (path[0] === 'purchase') {
    if (path[1] === 'mpn') {
      return `${at}.purchase has no selectable "mpn", so nothing would be chosen. Send the candidate's MPN as purchase.mpn — a null field means "absent" and is dropped, so an object whose fields are all null selects nothing. Example: ${SET_PURCHASE_SHAPE}`
    }
    return `${at}.purchase.${path.slice(1).join('.')}: ${issue?.message ?? 'invalid'}; received ${receivedOf(atPath(batch, [index, ...path]))}. A purchase is {mpn (required), manufacturer, manufacturerId, hqpn, supplier, supplierPn, unitPrice, moq, currency, package, description}; unknown fields are ignored.`
  }

  return `${at}.${path.join('.')}: ${issue?.message ?? 'unknown error'}; received ${receivedOf(atPath(batch, [index, ...path]))}.${shapes}`
}

/** Parse untrusted operations, reporting the first bad one precisely. */
export function parseOperations(value: unknown): BomOperation[] {
  const parsed = z.array(bomOperationSchema).max(200).safeParse(value)
  if (!parsed.success) throw new BomError('invalid', operationProblem(value, parsed.error))
  return parsed.data
}

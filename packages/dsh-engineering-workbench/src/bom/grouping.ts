/**
 * Grouping: which components are bought together.
 *
 * Grouping is derived on every read, never stored as truth — a component's
 * identity must not depend on the procurement grouping, or the grouping would
 * feed back into identity and oscillate. What *is* stored is the evidence that
 * lets grouping survive a design change: each procurement item remembers the
 * grouping key it was confirmed against (`groupKey`) and the components it was
 * buying (`componentIds`).
 *
 * The rules, in order:
 *
 * | situation                                        | outcome                                  |
 * | ------------------------------------------------ | ---------------------------------------- |
 * | same members, same key                            | reuse the item untouched                  |
 * | same members, changed key                         | reuse the item, require re-confirmation   |
 * | members split, one group is the biggest overlap    | that group keeps the item                 |
 * | members split, the other groups                    | new items, candidates and purchase copied |
 * | several items merged into one group               | one item kept, re-confirmation if conflicts |
 * | no overlap                                        | new, empty item                           |
 *
 * The "biggest overlap, ties by group id" rule is what keeps this deterministic:
 * the same design always produces the same grouping, whichever process did the
 * reading.
 *
 * @module
 */

import { demandOf, perAssembly, requiredQty, statusOf } from './model'
import type {
  BomActor, BomComponent, ComponentId, DesignAttributes,
  ProcurementItem, ProcurementItemId, PurchaseSelection,
} from './model'
import { footprintKey, hash64, manufacturerKey, mpnKey, valueKey } from './normalize'

/** A set of components that share one purchasing requirement. */
export interface BomGroup {
  groupId: string
  /** The requirement the group stands for; stored on the item as `groupKey`. */
  key: string
  componentIds: ComponentId[]
  value: string
  footprint: string
  description: string
  mpn?: string
  manufacturer?: string
  dnp: boolean
  /** Components per assembly, summed over members. */
  qtyPerAssembly: number
  /** Parts needed for the whole build; zero for DNP. */
  demand: number
  procurementItemId: ProcurementItemId
}

export interface GroupingOptions {
  readonly assemblyQty: number
  readonly now: string
  readonly actor?: BomActor
  readonly createItemId: () => string
}

export interface GroupingResult {
  groups: BomGroup[]
  procurementItems: ProcurementItem[]
}

/**
 * The purchasing requirement of one component.
 *
 * Everything that would make two components a different order line is in here:
 * value, footprint, part number, manufacturer, description and DNP. Description is
 * included although reconciliation ignores it — a different description in the
 * BOM is a different line on the vendor's CSV, and silently merging two lines
 * because they share a value would misprice the order.
 */
export function groupKeyOf(attributes: DesignAttributes): string {
  return JSON.stringify([
    valueKey(attributes.value),
    footprintKey(attributes.footprint),
    mpnKey(attributes.mpn),
    manufacturerKey(attributes.manufacturer),
    attributes.description.trim(),
    attributes.dnp ? 1 : 0,
  ])
}

/** A derived, reproducible group id. */
export function groupIdOf(key: string, componentIds: readonly ComponentId[]): string {
  const members = [...componentIds].sort((a, b) => a.localeCompare(b)).join(',')
  return `g_${hash64(`${key}|${members}`)}`
}

function sameMembers(a: readonly ComponentId[], b: readonly ComponentId[]): boolean {
  if (a.length !== b.length) return false
  const left = [...a].sort((x, y) => x.localeCompare(y))
  const right = [...b].sort((x, y) => x.localeCompare(y))
  return left.every((id, index) => id === right[index])
}

function overlapOf(a: readonly ComponentId[], members: ReadonlySet<ComponentId>): number {
  let count = 0
  for (const id of a) if (members.has(id)) count += 1
  return count
}

/** Two purchases are the same decision when they name the same part. */
export function purchaseIdentity(purchase: PurchaseSelection | null): string | undefined {
  if (purchase === null) return undefined
  const manufacturer = (purchase.manufacturerId ?? purchase.manufacturer ?? '').trim().toLowerCase()
  const part = purchase.mpn.trim().toUpperCase()
  if (part === '') return undefined
  return `${manufacturer}|${part}`
}

/**
 * Rebuild groups and attach them to procurement items.
 *
 * Pure. Returns the items in a stable order; the caller owns revision and
 * persistence.
 */
export function rebuildGroups(
  components: readonly BomComponent[],
  items: readonly ProcurementItem[],
  options: GroupingOptions,
): GroupingResult {
  const actor = options.actor
  const live = components.filter(component => component.archived !== true)
  const liveIds = new Set(live.map(component => component.componentId))
  const liveById = new Map(live.map(component => [component.componentId, component] as const))

  // --- buckets ---------------------------------------------------------------
  const buckets = new Map<string, BomComponent[]>()
  for (const component of live) {
    const key = groupKeyOf(component.attributes)
    const bucket = buckets.get(key)
    if (bucket === undefined) buckets.set(key, [component])
    else bucket.push(component)
  }

  const drafts = [...buckets].map(([key, members]) => {
    const componentIds = members
      .map(member => member.componentId)
      .sort((a, b) => a.localeCompare(b))
    const first = members[0]
    return {
      groupId: groupIdOf(key, componentIds),
      key,
      componentIds,
      value: first?.attributes.value ?? '',
      footprint: first?.attributes.footprint ?? '',
      description: first?.attributes.description ?? '',
      ...(first?.attributes.mpn === undefined ? {} : { mpn: first.attributes.mpn }),
      ...(first?.attributes.manufacturer === undefined ? {} : { manufacturer: first.attributes.manufacturer }),
      dnp: first?.attributes.dnp ?? false,
      qtyPerAssembly: members.reduce((total, member) => total + perAssembly(member), 0),
    }
  }).sort((a, b) => a.groupId.localeCompare(b.groupId))

  // --- evidence: which item was buying which groups ---------------------------
  const plans = items.map(item => {
    const members = new Set(item.componentIds)
    const children = drafts.filter(group => group.componentIds.some(id => members.has(id)))
    let owner: (typeof drafts)[number] | undefined
    let best = -1
    for (const child of children) {
      const overlap = overlapOf(child.componentIds, members)
      if (owner === undefined || overlap > best || (overlap === best && child.groupId < owner.groupId)) {
        owner = child
        best = overlap
      }
    }
    return { item, members, children, owner, best }
  })

  const assigned = new Map<ProcurementItemId, ProcurementItem>()
  const resultGroups: BomGroup[] = []

  const touch = (item: ProcurementItem, patch: Partial<ProcurementItem>): ProcurementItem => ({
    ...item,
    ...patch,
    updatedAt: options.now,
    ...(actor === undefined ? {} : { updatedBy: actor }),
  })

  const bind = (
    group: (typeof drafts)[number],
    item: ProcurementItem,
    needsConfirmation: boolean,
  ): void => {
    // The flag is only ever added, never cleared here: it may also have been set by
    // `setPurchase` (choosing a part is not the same as confirming it), and
    // grouping has no business overriding that.
    const flagged = item.needsConfirmation === true || needsConfirmation
    const next = touch(item, {
      componentIds: group.componentIds,
      groupKey: group.key,
      ...(flagged ? { needsConfirmation: true } : {}),
    })
    assigned.set(next.procurementItemId, next)
    resultGroups.push(finish(group, next.procurementItemId))
  }

  // --- 1. identical membership and key ---------------------------------------
  for (const group of drafts) {
    const exact = plans.find(plan =>
      !assigned.has(plan.item.procurementItemId)
      && plan.item.groupKey === group.key
      && sameMembers(plan.item.componentIds, group.componentIds))
    if (exact !== undefined) bind(group, exact.item, false)
  }

  // --- 2. identical membership, changed requirement --------------------------
  for (const group of drafts) {
    if (resultGroups.some(existing => existing.groupId === group.groupId)) continue
    const same = plans.find(plan =>
      !assigned.has(plan.item.procurementItemId)
      && sameMembers(plan.item.componentIds, group.componentIds))
    if (same !== undefined) bind(group, same.item, same.item.purchase !== null)
  }

  // --- 3. splits and merges --------------------------------------------------
  for (const group of drafts) {
    if (resultGroups.some(existing => existing.groupId === group.groupId)) continue
    const touching = plans
      .filter(plan => plan.children.some(child => child.groupId === group.groupId))
      .sort((a, b) => b.best - a.best
        || a.item.procurementItemId.localeCompare(b.item.procurementItemId))
    const keeper = touching[0]
    if (keeper === undefined) {
      // A new line, and it must carry its members from the start: an item with no
      // component ids cannot be recognised on the next regroup, so it would be
      // replaced by yet another empty item and lose whatever was bought on it.
      bind(group, emptyItem(options, group), false)
      continue
    }
    const ownsGroup = keeper.owner?.groupId === group.groupId && !assigned.has(keeper.item.procurementItemId)
    if (ownsGroup) {
      // A split keeps the biggest survivor on the old item: it is the same
      // purchase, minus the members that now form their own group.
      const conflict = touching.some(other =>
        other !== keeper
        && purchaseIdentity(other.item.purchase) !== undefined
        && purchaseIdentity(other.item.purchase) !== purchaseIdentity(keeper.item.purchase))
      bind(group, keeper.item, keeper.item.groupKey !== group.key || conflict)
      continue
    }
    // A group that lost the biggest overlap, or a merge of several purchases, is
    // a new line. Candidates come along — they cost nothing and save a search —
    // but the purchase decision is explicitly not carried over silently.
    const created = emptyItem(options, group)
    const inherited: ProcurementItem = {
      ...created,
      componentIds: [...group.componentIds],
      candidates: keeper.item.candidates,
      purchase: keeper.item.purchase,
      ...(keeper.item.purchase === null ? {} : { needsConfirmation: true }),
      ...(keeper.item.note === undefined ? {} : { note: keeper.item.note }),
    }
    assigned.set(inherited.procurementItemId, inherited)
    resultGroups.push(finish(group, inherited.procurementItemId))
  }

  // --- 4. keep history for archived components --------------------------------
  for (const plan of plans) {
    if (assigned.has(plan.item.procurementItemId)) continue
    const archivedReference = plan.item.componentIds.some(id => !liveIds.has(id))
    const worthKeeping = archivedReference && (plan.item.purchase !== null || plan.item.note !== undefined)
    if (worthKeeping) assigned.set(plan.item.procurementItemId, plan.item)
  }

  const orderedItems = [...assigned.values()].sort((a, b) =>
    a.procurementItemId.localeCompare(b.procurementItemId))
  // Recompute every status from the current demand so a quantity change or a
  // design change can never leave a stale "Quoted" badge behind.
  const withStatus = orderedItems.map(item => {
    const demand = demandOf(item.componentIds, liveById, options.assemblyQty)
    return { ...item, status: statusOf(item, demand) }
  })
  const statusById = new Map(withStatus.map(item => [item.procurementItemId, item] as const))

  return {
    groups: resultGroups
      .map(group => finish(group, statusById.get(group.procurementItemId)?.procurementItemId ?? group.procurementItemId))
      .sort((a, b) => a.groupId.localeCompare(b.groupId)),
    procurementItems: withStatus,
  }

  function finish(group: (typeof drafts)[number], procurementItemId: ProcurementItemId): BomGroup {
    let demand = 0
    for (const id of group.componentIds) {
      const member = liveById.get(id)
      if (member !== undefined) demand += requiredQty(member, options.assemblyQty)
    }
    return { ...group, demand, procurementItemId }
  }
}

function emptyItem(options: GroupingOptions, group: { key: string }): ProcurementItem {
  return {
    procurementItemId: options.createItemId(),
    componentIds: [],
    groupKey: group.key,
    candidates: [],
    purchase: null,
    status: statusOf({ purchase: null, candidates: [] }, 0),
    updatedAt: options.now,
    ...(options.actor === undefined ? {} : { updatedBy: options.actor }),
  }
}

/** Look a component's group up by component id. */
export function groupOfComponent(
  groups: readonly BomGroup[],
  componentId: ComponentId,
): BomGroup | undefined {
  return groups.find(group => group.componentIds.includes(componentId))
}

/** Index groups by procurement item id. */
export function groupsByItem(groups: readonly BomGroup[]): Map<ProcurementItemId, BomGroup> {
  return new Map(groups.map(group => [group.procurementItemId, group] as const))
}

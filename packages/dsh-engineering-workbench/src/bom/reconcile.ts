/**
 * Design reconciliation: recognise persisted components in a fresh extraction.
 *
 * The rules are the ones in the specification, and they are ordered so that the
 * cheap and certain evidence wins before the expensive and uncertain one:
 *
 * 1. same designator                     → reuse the component, update attributes
 * 2. designator gone, one clear semantic → reuse the component (a rename)
 * 3. several plausible continuations     → leave unresolved, ask
 * 4. nothing plausible                   → a new component with a new id
 *
 * Step 3 exists so the rule is stated and testable; the Workbench's store runs with
 * {@link ReconcileOptions.autoKeepNew}, which treats every step-3 case as step 4 and
 * reports nothing, because the panel has no human curation queue for it.
 *
 * Two things are deliberately *not* done here:
 *
 * - No score, no threshold, no weighted evidence. The specification asks for
 *   understandable behaviour, and "same designator" or "same value and footprint
 *   and exactly one candidate" is explainable in a sentence. Ambiguity is a
 *   first-class outcome, not a low score.
 * - No archiving of manual components, and no archiving at all when the
 *   extraction was incomplete. A sheet that failed to parse must not delete half
 *   the BOM.
 *
 * @module
 */

import {
  perAssembly, type AdapterMetadata, type BomComponent, type ComponentId,
  type DesignAttributes, type UnresolvedChange,
} from './model'
import { compareDesignators, designatorKey, mpnKey, sameRequirement } from './normalize'

/** What an adapter returns for one physical component. */
export interface ExtractedComponent {
  attributes: DesignAttributes
  adapterMetadata?: AdapterMetadata
}

/** What an adapter returns for a whole project. */
export interface ExtractResult {
  components: ExtractedComponent[]
  designFingerprint: string
  extractedAt: string
  /** False when some design documents could not be read; archiving is then skipped. */
  complete: boolean
}

export interface ReconcileOptions {
  readonly now: string
  readonly assemblyQty: number
  /** False when the adapter could not read every document; archiving is skipped. */
  readonly complete: boolean
  /** Injected so tests are deterministic; the store passes `randomUUID`. */
  readonly createId: () => string
  /**
   * Apply "keep as new part" to every unattributable change instead of reporting it.
   *
   * The Workbench is not a place where a human curates component history: a design
   * change it cannot attribute is simply a new part, and the panel has no list to
   * act on. Archiving stays conservative either way — the candidates a dropped
   * change would have held are still protected from deletion, because they may
   * carry the only purchase record the old component ever had.
   */
  readonly autoKeepNew?: boolean
}

export interface ReconcileOutcome {
  components: BomComponent[]
  unresolved: UnresolvedChange[]
  /** Components whose design attributes changed materially (value/footprint/part). */
  changedIds: ComponentId[]
  addedIds: ComponentId[]
  archivedIds: ComponentId[]
  /** Present when the extraction was incomplete and archiving was skipped. */
  skippedArchive: boolean
}

/**
 * Reuse a component's identity with fresh design data.
 *
 * The adapter's metadata is *replaced*, not merged: it describes the last
 * extraction, so a component the current extraction no longer carries metadata for
 * must forget the old metadata rather than keep an identity that points at rows
 * that no longer exist.
 */
function refreshed(
  component: BomComponent,
  attributes: DesignAttributes,
  adapterMetadata: AdapterMetadata | undefined,
): BomComponent {
  const next: BomComponent = { ...component, attributes, archived: false }
  if (adapterMetadata === undefined) delete next.adapterMetadata
  else next.adapterMetadata = adapterMetadata
  return next
}

/** Attributes a change to which may invalidate a purchase decision. */
function materiallyChanged(before: DesignAttributes, after: DesignAttributes): boolean {
  return before.value !== after.value
    || before.footprint !== after.footprint
    || mpnKey(before.mpn) !== mpnKey(after.mpn)
    || mpnKey(before.manufacturer) !== mpnKey(after.manufacturer)
    || before.dnp !== after.dnp
    || before.qtyPerAssembly !== after.qtyPerAssembly
}

/** Copy an extracted attribute bag into the stored shape, with bounds applied. */
function attributesOf(attributes: DesignAttributes): DesignAttributes {
  const qty = Number.isSafeInteger(attributes.qtyPerAssembly) && attributes.qtyPerAssembly >= 1
    ? attributes.qtyPerAssembly
    : 1
  return {
    designator: attributes.designator.trim(),
    value: attributes.value,
    footprint: attributes.footprint,
    description: attributes.description,
    ...(attributes.mpn === undefined ? {} : { mpn: attributes.mpn }),
    ...(attributes.manufacturer === undefined ? {} : { manufacturer: attributes.manufacturer }),
    ...(attributes.datasheet === undefined ? {} : { datasheet: attributes.datasheet }),
    properties: { ...attributes.properties },
    dnp: attributes.dnp,
    qtyPerAssembly: qty,
  }
}

/**
 * Reconcile one extraction against the persisted document.
 *
 * Pure: it takes the current components and returns the next ones. The caller
 * owns persistence, revision and procurement effects.
 */
export function reconcileComponents(
  persisted: readonly BomComponent[],
  extracted: readonly ExtractedComponent[],
  options: ReconcileOptions,
): ReconcileOutcome {
  const live = persisted.filter(component => component.source === 'design' && component.archived !== true)
  const manual = persisted.filter(component => component.source === 'manual')
  const archivedDesign = persisted.filter(component => component.source === 'design' && component.archived === true)

  // The stored copy of every design component, keyed by id, so a reused
  // component keeps its first-seen timestamp and its provenance chain.
  const byId = new Map(live.map(component => [component.componentId, component] as const))
  const claimed = new Set<ComponentId>()
  const next: BomComponent[] = []
  const unresolved: UnresolvedChange[] = []
  const changedIds: ComponentId[] = []
  const addedIds: ComponentId[] = []

  // --- 0. one extracted component per designator -----------------------------
  // An adapter should already guarantee this. If two arrive, the second is a
  // conflict to be surfaced, never a silent merge: summing them would change the
  // quantity the engineer sees.
  const unique: ExtractedComponent[] = []
  const seenDesignators = new Map<string, ExtractedComponent>()
  for (const component of extracted) {
    const key = designatorKey(component.attributes.designator)
    if (key === '') continue
    const first = seenDesignators.get(key)
    if (first === undefined) {
      seenDesignators.set(key, component)
      unique.push(component)
      continue
    }
    unresolved.push({
      extractedKey: `duplicate:${key}`,
      designator: component.attributes.designator,
      value: component.attributes.value,
      footprint: component.attributes.footprint,
      reason: 'designator-conflict',
      candidateComponentIds: [],
      detail: `The design extraction reported ${key} more than once (${first.attributes.value} / ${component.attributes.value}).`,
      detectedAt: options.now,
    })
  }
  unique.sort((a, b) => compareDesignators(a.attributes.designator, b.attributes.designator))

  // --- 1. same designator ----------------------------------------------------
  const pending: ExtractedComponent[] = []
  for (const component of unique) {
    const key = designatorKey(component.attributes.designator)
    const match = live.find(candidate =>
      candidate.archived !== true
      && !claimed.has(candidate.componentId)
      && designatorKey(candidate.attributes.designator) === key)
    if (match === undefined) {
      pending.push(component)
      continue
    }
    const before = match.attributes
    const after = attributesOf(component.attributes)
    claimed.add(match.componentId)
    if (materiallyChanged(before, after)) changedIds.push(match.componentId)
    next.push(refreshed(match, after, component.adapterMetadata))
  }

  // --- 2. designator renamed, semantic continuation ---------------------------
  /* A rename can only be recognised when exactly one persisted component and one
   * extracted component point at each other. Both directions are checked before
   * anything is bound, so two renames cannot claim the same component. */
  const renameCandidates = new Map<string, BomComponent[]>()
  const competitors = new Map<ComponentId, string[]>()
  for (const component of pending) {
    const designator = designatorKey(component.attributes.designator)
    const candidates = live.filter(candidate =>
      candidate.archived !== true
      && !claimed.has(candidate.componentId)
      && sameRequirement(candidate.attributes, component.attributes)
      && (mpnKey(candidate.attributes.mpn) === '' || mpnKey(component.attributes.mpn) === ''
        || mpnKey(candidate.attributes.mpn) === mpnKey(component.attributes.mpn)))
    renameCandidates.set(designator, candidates)
    for (const candidate of candidates) {
      competitors.set(candidate.componentId, [...(competitors.get(candidate.componentId) ?? []), designator])
    }
    if (candidates.length === 0) {
      unresolved.push({
        extractedKey: `new:${designator}`,
        designator: component.attributes.designator,
        value: component.attributes.value,
        footprint: component.attributes.footprint,
        reason: 'no-candidate',
        candidateComponentIds: [],
        detail: 'No persisted component has this designator or this value and footprint.',
        detectedAt: options.now,
      })
    }
  }

  for (const component of pending) {
    const designator = designatorKey(component.attributes.designator)
    const candidates = renameCandidates.get(designator) ?? []
    if (candidates.length === 0) {
      const attributes = attributesOf(component.attributes)
      const created: BomComponent = {
        componentId: options.createId(),
        attributes,
        ...(component.adapterMetadata === undefined ? {} : { adapterMetadata: component.adapterMetadata }),
        source: 'design',
        firstSeenAt: options.now,
      }
      addedIds.push(created.componentId)
      next.push(created)
      const recorded = unresolved.find(change => change.extractedKey === `new:${designator}`)
      if (recorded !== undefined) recorded.createdComponentId = created.componentId
      continue
    }
    const only = candidates.length === 1 ? candidates[0] : undefined
    if (only !== undefined && (competitors.get(only.componentId)?.length ?? 0) === 1) {
      claimed.add(only.componentId)
      changedIds.push(only.componentId)
      next.push(refreshed(only, attributesOf(component.attributes), component.adapterMetadata))
      continue
    }
    unresolved.push({
      extractedKey: `rename:${designator}`,
      designator: component.attributes.designator,
      value: component.attributes.value,
      footprint: component.attributes.footprint,
      reason: 'ambiguous',
      candidateComponentIds: sortIds(candidates.map(candidate => candidate.componentId)),
      detail: candidates.length > 1
        ? `${String(candidates.length)} persisted components have the same value and footprint.`
        : 'More than one extracted component could continue this persisted component.',
      detectedAt: options.now,
    })
    // Unresolved components stay in the document as a new component so the BOM
    // still shows what the design contains; resolving the change later merges it
    // into the persisted component instead of losing it from view.
    const created: BomComponent = {
      componentId: options.createId(),
      attributes: attributesOf(component.attributes),
      ...(component.adapterMetadata === undefined ? {} : { adapterMetadata: component.adapterMetadata }),
      source: 'design',
      firstSeenAt: options.now,
    }
    addedIds.push(created.componentId)
    next.push(created)
    // The unresolved record names the component it created, so resolution can act
    // on persisted ids instead of the transient extraction.
    const entry = unresolved[unresolved.length - 1]
    if (entry !== undefined) entry.createdComponentId = created.componentId
  }

  // --- 3. deletions ----------------------------------------------------------
  /* Two reasons not to archive: the extraction was incomplete (a failed read
   * must never delete the BOM), or the component is the subject of an unresolved
   * change (archiving it would destroy the purchase the user is being asked to
   * keep). */
  const held = new Set<ComponentId>()
  for (const change of unresolved) for (const id of change.candidateComponentIds) held.add(id)
  const skippedArchive = options.complete !== true || extracted.length === 0
  const archivedIds: ComponentId[] = []
  for (const component of live) {
    if (claimed.has(component.componentId)) continue
    if (held.has(component.componentId)) {
      next.push(component)
      continue
    }
    if (skippedArchive) {
      next.push(component)
      continue
    }
    archivedIds.push(component.componentId)
    next.push({ ...component, archived: true })
  }

  // Manual components are never touched by design reconciliation.
  for (const component of manual) next.push(component)
  // Archived design components are history: keep them, they hold the only record
  // of what was bought for them.
  for (const component of archivedDesign) next.push(component)

  // Stable document order: live design by board order, then manual, then archived.
  const ordered = orderComponents(next)
  return {
    components: ordered,
    unresolved: options.autoKeepNew === true ? [] : sortUnresolved(unresolved),
    changedIds: sortIds([...new Set(changedIds)]),
    addedIds: sortIds([...new Set(addedIds)]),
    archivedIds: sortIds([...new Set(archivedIds)]),
    skippedArchive,
  }
}

/** Keep the grid stable between reconciles: live design, manual, archived. */
export function orderComponents(components: readonly BomComponent[]): BomComponent[] {
  const rank = (component: BomComponent): number =>
    component.archived === true ? 2 : component.source === 'manual' ? 1 : 0
  return [...components].sort((a, b) => {
    const difference = rank(a) - rank(b)
    if (difference !== 0) return difference
    return compareDesignators(a.attributes.designator, b.attributes.designator)
  })
}

function sortIds(ids: readonly ComponentId[]): ComponentId[] {
  return [...ids].sort((a, b) => a.localeCompare(b))
}

function sortUnresolved(changes: readonly UnresolvedChange[]): UnresolvedChange[] {
  return [...changes].sort((a, b) => a.extractedKey.localeCompare(b.extractedKey))
}

/** The demand a component contributes to one assembly, used by reconcilers and views. */
export function contributionOf(component: BomComponent): number {
  return component.attributes.dnp ? 0 : perAssembly(component)
}

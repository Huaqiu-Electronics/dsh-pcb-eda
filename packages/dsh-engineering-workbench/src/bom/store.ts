/**
 * The persistent BOM store.
 *
 * One document per project, stored through the plugin's existing `storageDomain`
 * facility, written only here. Three properties matter:
 *
 * - **Durable, not session-scoped.** The old design re-attached procurement
 *   decisions to a `kicad-cli` export by content signature, so a renamed
 *   designator lost its purchase and a restart lost everything. The document is
 *   now the record of truth and the design extraction is an input to it.
 * - **Serialized per project.** Writes for one project run in call order on top
 *   of the domain's own write chain, so a read-modify-write window cannot
 *   interleave. There is no lock beyond this process, and none is needed: the
 *   store is the only writer.
 * - **Revision-checked.** Every mutation carries the revision it was based on.
 *   A stale write is refused and handed the current document, because an agent
 *   and a person editing the same BOM is normal and silently overwriting the
 *   other's part selection is not.
 *
 * @module
 */

import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  BOM_SCHEMA_VERSION, bomDocumentSchema, emptyDocument, parseBomDocument,
  type BomActor, type BomDocument,
} from './model'
import type { BomSnapshot } from '../bom-snapshot'
import { applyMigration, migrateSnapshot } from './legacy'
import { reconcileComponents, type ExtractResult } from './reconcile'
import { rebuildGroups, type BomGroup } from './grouping'
import { applyOperations as applyOperationBatch, BomError, regroup, type BomOperationInput, type OperationContext } from './operations'
import {
  assertSnapshotCurrent, checkReadiness, createSnapshot, OrderBlockedError,
  type BoardPosition, type OrderSnapshot, type PrepareOrderRequest,
} from './order'

/** Domain and table names; both must match the Host's unit-name rule. */
export const BOM_DOMAIN = 'engineering_workbench_bom'
export const BOM_TABLE = 'document'

const documentRecordSchema = z.object({
  projectPath: z.string().min(1).max(4096),
  savedAt: z.string().min(1).max(40),
  document: bomDocumentSchema,
})

/** The domain declaration handed to `ctx.storageDomain.open`. */
export const bomDomainSpec = Object.freeze({
  name: BOM_DOMAIN,
  version: 1,
  layout: 'per-record' as const,
  invalidRecords: 'backup-and-skip' as const,
  tables: Object.freeze({ [BOM_TABLE]: Object.freeze({ valueSchema: documentRecordSchema }) }),
})

interface BomTable {
  get(key: string): unknown
  put(key: string, value: unknown): Promise<void>
}

/** The slice of an open domain this module uses. */
export interface BomDomain {
  table(name: string): BomTable
  close(): Promise<void>
}

/** The slice of `ctx.storageDomain` this module uses. */
export interface StorageFacility {
  open(spec: unknown): Promise<BomDomain>
}

/**
 * The per-project storage key.
 *
 * A hash rather than the path itself: the key is also a storage unit name, and a
 * Windows path contains characters the medium's key rule does not accept. The full
 * path stays inside the record (`projectPath`) so a human can still see where a
 * document came from, and so a project that moves can be recognised by its
 * contents rather than its location.
 */
export function projectKeyOf(projectPath: string): string {
  const normalized = projectPath.trim().replace(/\\/gu, '/').replace(/\/+$/u, '')
  return `p_${createHash('sha256').update(normalized).digest('hex').slice(0, 32)}`
}

/** A refused write, carrying the document the caller should reload. */
export class RevisionConflictError extends BomError {
  constructor(readonly current: BomDocument, readonly expected: number) {
    super(
      'conflict',
      `The BOM is at revision ${String(current.revision)}, not ${String(expected)}. Reload and reapply the change.`,
    )
    this.name = 'RevisionConflictError'
  }
}

export interface ProjectRef {
  projectId: string
  projectPath: string
}

export interface StoreOptions {
  readonly now?: () => string
  readonly createId?: () => string
  readonly facility: () => StorageFacility | undefined
  readonly warn: (message: string) => void
}

/** What `prepareOrder` needs from outside: positions come from an adapter. */
export interface PrepareOrderDeps {
  readonly positions: (request: { board?: string }) => Promise<BoardPosition[]>
  readonly board?: string
  readonly signal?: AbortSignal
}

/** A committed document revision, announced to whoever is watching the project. */
export interface BomCommit {
  readonly projectPath: string
  readonly revision: number
}

export type BomCommitListener = (commit: BomCommit) => void

export class ProjectBomStore {
  private readonly cache = new Map<string, BomDocument>()
  private readonly queues = new Map<string, Promise<unknown>>()
  private readonly snapshots = new Map<string, OrderSnapshot>()
  private readonly commits = new Set<BomCommitListener>()
  private opening: Promise<BomDomain | undefined> | undefined
  private opened: BomDomain | undefined
  private warned = false

  constructor(private readonly options: StoreOptions) {}

  private now(): string {
    return (this.options.now ?? (() => new Date().toISOString()))()
  }

  private newId(): string {
    return (this.options.createId ?? randomUUID)()
  }

  private context(actor: BomActor): OperationContext {
    return { now: this.now(), actor, createId: () => this.newId() }
  }

  // ---------------------------------------------------------------------------
  // Storage
  // ---------------------------------------------------------------------------

  private open(): Promise<BomDomain | undefined> {
    this.opening ??= this.openOnce().then((domain) => {
      this.opened = domain
      return domain
    })
    return this.opening
  }

  private async openOnce(): Promise<BomDomain | undefined> {
    const facility = this.options.facility()
    if (facility === undefined) {
      this.degrade('the Host exposes no storage facility, so BOM documents are kept in memory only')
      return undefined
    }
    try {
      return await facility.open(bomDomainSpec)
    } catch (error) {
      this.degrade(`BOM storage is unavailable: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    }
  }

  private degrade(message: string): void {
    if (this.warned) return
    this.warned = true
    this.options.warn(message)
  }

  /** Load one project's document from the medium (or answer the in-memory copy). */
  private async load(ref: ProjectRef): Promise<BomDocument> {
    const key = projectKeyOf(ref.projectPath)
    const cached = this.cache.get(key)
    if (cached !== undefined) return cached
    const domain = await this.open()
    let document = emptyDocument(ref.projectId, ref.projectPath, this.now())
    const stored = domain === undefined ? undefined : domain.table(BOM_TABLE).get(key)
    if (stored !== undefined) {
      const parsed = documentRecordSchema.safeParse(stored)
      if (parsed.success) {
        const migrated = parseBomDocument(parsed.data.document)
        if (migrated !== undefined) document = migrated
        else this.options.warn(`BOM document for ${ref.projectPath} did not validate; a fresh one was started`)
      } else {
        this.options.warn(`BOM record for ${ref.projectPath} did not validate; a fresh one was started`)
      }
    }
    this.cache.set(key, document)
    return document
  }

  private async persist(ref: ProjectRef, document: BomDocument): Promise<void> {
    const key = projectKeyOf(ref.projectPath)
    const next = { ...document, schemaVersion: BOM_SCHEMA_VERSION, projectPath: ref.projectPath }
    this.cache.set(key, next)
    const domain = await this.open()
    // A degraded host (unit tests, a profile with no backend) keeps the document in
    // memory: the session stays usable and the next read is consistent.
    if (domain === undefined) {
      this.announce(ref, next)
      return
    }
    try {
      await domain.table(BOM_TABLE).put(key, { projectPath: ref.projectPath, savedAt: this.now(), document: next })
    } catch (error) {
      this.options.warn(`BOM document for ${ref.projectPath} was not written: ${error instanceof Error ? error.message : String(error)}`)
      throw new BomError('unavailable', 'The BOM could not be saved.')
    }
    this.announce(ref, next)
  }

  /**
   * Watch commits, which is how the panel learns that the agent edited the BOM.
   *
   * Announced only after the document is the one a reader would get back — the
   * in-memory copy is updated first, then the medium — so a listener that refetches
   * inside its callback reads exactly the revision it was told about. A failing
   * listener is not allowed to fail the write: the write already happened.
   */
  subscribeCommits(listener: BomCommitListener): () => void {
    this.commits.add(listener)
    return () => { this.commits.delete(listener) }
  }

  private announce(ref: ProjectRef, document: BomDocument): void {
    if (this.commits.size === 0) return
    const commit: BomCommit = { projectPath: ref.projectPath, revision: document.revision }
    for (const listener of [...this.commits]) {
      try {
        listener(commit)
      } catch (error) {
        this.options.warn(`a BOM commit listener failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /** Run `work` in call order for one project. */
  private queue<T>(ref: ProjectRef, work: () => Promise<T>): Promise<T> {
    const key = projectKeyOf(ref.projectPath)
    const previous = this.queues.get(key) ?? Promise.resolve()
    const run = previous.catch(() => {}).then(work)
    this.queues.set(key, run)
    return run.finally(() => {
      if (this.queues.get(key) === run) this.queues.delete(key)
    }) as Promise<T>
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /**
   * The current document, grouping-consistent.
   *
   * A document whose components were written by another build (or by a migration)
   * can be missing the procurement items its groups need. Serving it as-is would
   * hand the panel item ids that do not exist, so the first operation on them would
   * 404. The fix is one regroup, persisted, and it happens at most once per project.
   */
  async read(ref: ProjectRef): Promise<BomDocument> {
    const document = await this.load(ref)
    return await this.ensureItems(ref, document)
  }

  private async ensureItems(ref: ProjectRef, document: BomDocument): Promise<BomDocument> {
    if (document.components.length === 0) return document
    const known = new Set(document.procurementItems.map(item => item.procurementItemId))
    const derived = rebuildGroups(document.components, document.procurementItems, {
      assemblyQty: document.assemblyQty,
      now: document.updatedAt,
      createItemId: () => `p_${this.newId()}`,
    })
    if (derived.groups.every(group => known.has(group.procurementItemId))) return document
    const next = regroup(document, this.context('user'))
    await this.persist(ref, next)
    return next
  }

  /** Groups of the current document, for callers that only need the view. */
  groups(document: BomDocument): BomGroup[] {
    return rebuildGroups(document.components, document.procurementItems, {
      assemblyQty: document.assemblyQty,
      now: document.updatedAt,
      createItemId: () => `p_${this.newId()}`,
    }).groups
  }

  /**
   * Fold a design extraction into the document.
   *
   * This is the only path that creates design components, and the only path that
   * archives them.
   */
  async reconcile(ref: ProjectRef, extracted: ExtractResult, actor: BomActor = 'user'): Promise<BomDocument> {
    return await this.queue(ref, async () => {
      const document = await this.load(ref)
      const context = this.context(actor)
      const outcome = reconcileComponents(document.components, extracted.components, {
        now: context.now,
        assemblyQty: document.assemblyQty,
        complete: extracted.complete,
        createId: () => this.newId(),
        // The panel has no curation queue: an unattributable design change is a new
        // part, kept, and never a question the user has to answer before ordering.
        autoKeepNew: true,
      })
      const reconciled: BomDocument = regroup({
        ...document,
        components: outcome.components,
        unresolved: outcome.unresolved,
        designFingerprint: extracted.designFingerprint,
        designUpdatedAt: extracted.extractedAt,
      }, context)
      const next: BomDocument = {
        ...reconciled,
        revision: document.revision + 1,
        updatedAt: context.now,
      }
      await this.persist(ref, next)
      return next
    })
  }

  /**
   * Fold the old sibling snapshot in, once.
   *
   * Called right after the first reconciliation of a project, when the new
   * document has components and groups but no decisions. A document that has
   * already been migrated is left alone: re-importing would re-attach a selection
   * the user may have changed since.
   */
  async importLegacy(
    ref: ProjectRef,
    snapshot: BomSnapshot,
  ): Promise<{ document: BomDocument; migrated: number; skipped: number }> {
    return await this.queue(ref, async () => {
      const document = await this.load(ref)
      if (document.legacyImportedAt !== undefined) {
        return { document, migrated: 0, skipped: 0 }
      }
      const now = this.now()
      const groups = this.groups(document)
      const result = migrateSnapshot(document, snapshot, groups, () => this.newId())
      const migrated = applyMigration(document, snapshot, groups, now, () => this.newId())
      const next: BomDocument = regroup({
        ...migrated,
        legacyImportedAt: now,
        revision: document.revision + 1,
        updatedAt: now,
      }, this.context('user'))
      await this.persist(ref, next)
      return { document: next, migrated: result.migrated, skipped: result.skipped }
    })
  }

  /** Apply a batch against an expected revision. */  async applyOperations(
    ref: ProjectRef,
    baseRevision: number,
    operations: readonly BomOperationInput[],
    actor: BomActor,
  ): Promise<BomDocument> {
    return await this.queue(ref, async () => {
      const document = await this.load(ref)
      if (document.revision !== baseRevision) throw new RevisionConflictError(document, baseRevision)
      if (operations.length === 0) return document
      const next = applyOperationBatch(document, operations, this.context(actor))
      await this.persist(ref, next)
      return next
    })
  }

  /**
   * Validate the current BOM and freeze the exact order payload.
   *
   * The snapshot is retained in this process and is the only thing `submitOrder`
   * will accept. It is dropped as soon as the document moves on, so a stale order
   * cannot be sent by accident.
   */
  async prepareOrder(
    ref: ProjectRef,
    request: PrepareOrderRequest,
    deps: PrepareOrderDeps,
  ): Promise<OrderSnapshot> {
    let document = await this.ensureItems(ref, await this.load(ref))
    if (request.assemblyQty !== undefined && request.assemblyQty !== document.assemblyQty) {
      document = await this.applyOperations(
        ref,
        document.revision,
        [{ kind: 'setAssemblyQty', value: request.assemblyQty }],
        'user',
      )
    }
    const groups = this.groups(document)
    const positions = await deps.positions({ ...(request.board === undefined ? {} : { board: request.board }) })
    const blockers = checkReadiness(document, groups, positions)
    if (blockers.length > 0) throw new OrderBlockedError(blockers)
    const snapshot = createSnapshot({
      document,
      groups,
      positions,
      now: this.now(),
      createId: () => this.newId(),
      ...(request.board === undefined ? {} : { boardPath: request.board }),
    })
    this.snapshots.set(snapshot.snapshotId, snapshot)
    return snapshot
  }

  /** The retained snapshot, or `undefined` when it was never prepared here. */
  snapshot(snapshotId: string): OrderSnapshot | undefined {
    return this.snapshots.get(snapshotId)
  }

  /** Verify a snapshot is still valid against the current document. */
  async verifySnapshot(ref: ProjectRef, snapshotId: string): Promise<OrderSnapshot> {
    const snapshot = this.snapshots.get(snapshotId)
    if (snapshot === undefined) {
      throw new BomError('not-found', 'That order snapshot is no longer available; prepare the order again.')
    }
    const document = await this.load(ref)
    assertSnapshotCurrent(snapshot, document)
    return snapshot
  }

  /** Drop a snapshot once it has been submitted. */
  forgetSnapshot(snapshotId: string): void {
    this.snapshots.delete(snapshotId)
  }

  /** Open the domain ahead of the first read. */
  async ready(): Promise<void> {
    await this.open()
  }

  /** Release the domain; the facility also closes it on unmount. */
  async close(): Promise<void> {
    const domain = this.opened
    this.opening = undefined
    this.opened = undefined
    this.cache.clear()
    this.snapshots.clear()
    await domain?.close().catch(() => {})
  }
}

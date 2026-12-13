/**
 * The package-owned storage domain for project context.
 *
 * Two records, one domain:
 *
 *  - `preference` — the last-active project per DSH `WorkspaceId` (§2.3). It
 *    answers one question for a Session that has no binding of its own: which
 *    project did this workspace use last? The identity is the `WorkspaceId`, so
 *    two workspaces sharing a directory name — or a project moved between them —
 *    can never share a preference.
 *  - `session` — the explicitly selected project per Session (§2.2), keyed by a
 *    digest of the Session id (`sessionBindingKey`).
 *
 * Both are the workbench's own state. Neither is stored in a Session event, a
 * `SessionHeader` field, `localStorage`, or a `WeakMap`; `binding.ts` records why
 * the Session log is off limits.
 *
 * Storage choices, each for a reason:
 *
 *  - `layout: 'per-record'` with one row per key, so a single damaged record
 *    costs one workspace or one Session instead of the whole domain.
 *  - `invalidRecords: 'backup-and-skip'`, because both records are derived
 *    convenience data: a record this build cannot read is moved aside and
 *    logged, not promoted into a refusal that would break every workspace.
 *  - Writes are chained per table and key here, on top of the domain's own write
 *    chain, so a retry cannot overtake the write it was meant to replace (§9).
 *  - The domain name and the `preference` table name are frozen: media in the
 *    field already hold rows under them, and renaming would silently drop every
 *    stored default. The `session` table is additive — a per-record medium reads
 *    a table it does not find yet as empty — so it needs no version bump and no
 *    migration.
 *
 * When the Host has no storage facility (a unit-test host, or a profile that
 * mounted no backend) every method degrades: reads answer `undefined` and writes
 * report that they could not persist. The resolver then keeps using whatever
 * else it has (§3.4), and an explicit selection fails loudly instead of
 * pretending to be durable (§4.1).
 *
 * @module
 */

import { z } from 'zod'
import {
  sessionBindingKey, sessionProjectRecordSchema, type ProjectBinding, type ProjectSelection,
} from './binding'
import type { WorkspaceProjectRecord } from './contract'

/**
 * Domain name on the medium; also the backend unit name.
 *
 * Underscores, not a package-style dotted or dashed name: a domain name doubles
 * as a storage unit name and must match the Host's unit-name rule
 * (`/^[a-z][a-z0-9_]*$/`), which `open()` enforces.
 */
export const PROJECT_CONTEXT_DOMAIN = 'engineering_project_context'

/** Table holding one record per workspace. Frozen name: see the module note. */
export const WORKSPACE_TABLE = 'preference'

/** Table holding one record per Session. */
export const SESSION_TABLE = 'session'

/** The stored workspace record, validated at both the durable and the read boundary. */
export const workspaceProjectRecordSchema = z.object({
  workspaceId: z.string().min(1).max(256),
  lastActiveProjectPath: z.string().min(1).max(4096),
  lastActiveProjectPathRelativeToWorkspace: z.string().min(1).max(4096).optional(),
  updatedAt: z.number().finite(),
})

/**
 * The domain declaration handed to `ctx.storageDomain.open`.
 *
 * A plain object rather than `defineDomain(...)`: the shape *is* the contract
 * (`DomainSpec`), and the plugin does not depend on the storage-domain package
 * at build time — the Host provides the facility. The field names are the
 * package's own (`tables[name].valueSchema`), so this object is the spec.
 */
export const projectContextDomainSpec = Object.freeze({
  name: PROJECT_CONTEXT_DOMAIN,
  version: 1,
  layout: 'per-record' as const,
  invalidRecords: 'backup-and-skip' as const,
  tables: Object.freeze({
    [WORKSPACE_TABLE]: Object.freeze({ valueSchema: workspaceProjectRecordSchema }),
    [SESSION_TABLE]: Object.freeze({ valueSchema: sessionProjectRecordSchema }),
  }),
})

/**
 * The slice of an open domain this module uses.
 *
 * Structural for the same reason as the spec: the facility is a Host service,
 * and only `table().get` / `table().put` / `close` are ever called.
 */
export interface ProjectContextDomain {
  table(name: string): {
    get(key: string): unknown
    put(key: string, value: unknown): Promise<void>
  }
  close(): Promise<void>
}

/** The slice of `ctx.storageDomain` this module uses. */
export interface StorageFacility {
  open(spec: unknown): Promise<ProjectContextDomain>
}

/** How one write ended, so a caller can report it separately. */
export type StoreWrite = 'persisted' | 'no-workspace' | 'unavailable'

export class ProjectContextStore {
  private opening: Promise<ProjectContextDomain | undefined> | undefined
  private opened: ProjectContextDomain | undefined
  private readonly queues = new Map<string, Promise<unknown>>()
  private warned = false

  /**
   * @param facility - the Host's storage facility, resolved lazily so a plugin
   *   that mounts before storage still works once it appears.
   * @param warn - receives one line per degraded operation.
   */
  constructor(
    private readonly facility: () => StorageFacility | undefined,
    private readonly warn: (message: string) => void,
  ) {}

  /** The open domain, or `undefined` when this Host has none. */
  private open(): Promise<ProjectContextDomain | undefined> {
    this.opening ??= this.openOnce().then((domain) => {
      this.opened = domain
      return domain
    })
    return this.opening
  }

  private async openOnce(): Promise<ProjectContextDomain | undefined> {
    const facility = this.facility()
    if (facility === undefined) {
      this.degrade('the Host exposes no storage facility, so no project context is kept')
      return undefined
    }
    try {
      return await facility.open(projectContextDomainSpec)
    } catch (error) {
      // A malformed medium or an unsupported version is not fatal to the
      // workbench: resolution still runs, only the memory is lost.
      this.degrade(`project context storage is unavailable: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    }
  }

  private degrade(message: string): void {
    if (this.warned) return
    this.warned = true
    this.warn(message)
  }

  /** One stored row, or `undefined`; an unopened domain opens behind the read. */
  private stored(table: string, key: string): unknown {
    // Reads cannot await; an unopened domain simply has nothing yet, and the
    // caller's next read (after `ready()`) sees the loaded records.
    if (this.opened === undefined) {
      void this.open()
      return undefined
    }
    return this.opened.table(table).get(key)
  }

  /**
   * Read one workspace's default.
   *
   * Synchronous on purpose: the domain serves reads from its authoritative
   * in-memory state, so a restore does not wait on I/O. A record that does not
   * validate is treated as absent — the durable open would already have moved
   * it aside, and this second check keeps a hand-edited medium from reaching
   * the resolver.
   */
  workspace(workspaceId: string | undefined): WorkspaceProjectRecord | undefined {
    if (workspaceId === undefined || workspaceId === '') return undefined
    const value = this.stored(WORKSPACE_TABLE, workspaceId)
    if (value === undefined) return undefined
    const parsed = workspaceProjectRecordSchema.safeParse(value)
    if (!parsed.success) {
      this.warn(`the stored project default for ${workspaceId} was not a valid record; ignored`)
      return undefined
    }
    return parsed.data
  }

  /**
   * Read one Session's binding.
   *
   * A record under the Session's key whose `sessionId` disagrees is refused: the
   * key is derived, and a mismatch means the medium was edited or keyed by
   * another rule — applying it could open a different Session's project.
   */
  session(sessionId: string): ProjectBinding | undefined {
    if (sessionId === '') return undefined
    const value = this.stored(SESSION_TABLE, sessionBindingKey(sessionId))
    if (value === undefined) return undefined
    const parsed = sessionProjectRecordSchema.safeParse(value)
    if (!parsed.success) {
      this.warn(`the stored project binding for this Session was not a valid record; ignored`)
      return undefined
    }
    if (parsed.data.sessionId !== sessionId) {
      this.warn('the stored project binding belongs to a different Session; ignored')
      return undefined
    }
    return parsed.data
  }

  /** Open the domain ahead of the first read (the Host calls this on mount). */
  async ready(): Promise<void> {
    await this.open()
  }

  /** Store one workspace's default durably. */
  async setWorkspace(record: WorkspaceProjectRecord): Promise<StoreWrite> {
    if (record.workspaceId === '') return 'no-workspace'
    return this.write(WORKSPACE_TABLE, record.workspaceId, record)
  }

  /** Store one Session's binding durably. */
  async setSession(sessionId: string, selection: ProjectSelection): Promise<StoreWrite> {
    if (sessionId === '') return 'no-workspace'
    const record: ProjectBinding = { ...selection, sessionId }
    return this.write(SESSION_TABLE, sessionBindingKey(sessionId), record)
  }

  /**
   * Write one row.
   *
   * Writes for the same row run in call order: the chain is per table and key,
   * so two Sessions in one workspace cannot interleave their read-modify-write
   * window, and a rejected write leaves the previous record intact.
   */
  private async write(table: string, key: string, value: unknown): Promise<StoreWrite> {
    const domain = await this.open()
    if (domain === undefined) return 'unavailable'
    const queueKey = `${table}:${key}`
    const previous = this.queues.get(queueKey) ?? Promise.resolve()
    const write = previous.catch(() => {}).then(async () => {
      await domain.table(table).put(key, value)
    })
    this.queues.set(queueKey, write)
    try {
      await write
      return 'persisted'
    } catch (error) {
      this.warn(`project context record ${queueKey} was not written: ${error instanceof Error ? error.message : String(error)}`)
      return 'unavailable'
    } finally {
      if (this.queues.get(queueKey) === write) this.queues.delete(queueKey)
    }
  }

  /** Release the domain; the facility would also close it on unmount. */
  async close(): Promise<void> {
    const domain = this.opened
    this.opening = undefined
    this.opened = undefined
    await domain?.close().catch(() => {})
  }
}

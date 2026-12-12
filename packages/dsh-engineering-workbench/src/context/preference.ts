/**
 * The per-workspace last-active project, stored in a package-owned domain.
 *
 * This is *not* the Session binding (§2.2). It answers one question for a
 * Session that has no binding of its own: which project did this workspace use
 * last? The identity is the DSH `WorkspaceId`, so two workspaces that happen to
 * share a directory name — or a project moved between them — can never share a
 * preference.
 *
 * Storage choices, each for a reason:
 *
 *  - `layout: 'per-record'` with one row per workspace, so a single damaged
 *    record costs one workspace's default instead of the whole domain.
 *  - `invalidRecords: 'backup-and-skip'`, because a preference is derived
 *    convenience data: a record this build cannot read is moved aside and
 *    logged, not promoted into a refusal that would break every workspace.
 *  - Writes are chained per workspace here, on top of the domain's own write
 *    chain, so a retry cannot overtake the write it was meant to replace (§9).
 *
 * When the Host has no storage facility (a unit-test host, or a profile that
 * mounted no backend) every method degrades: reads answer `undefined` and
 * writes report that they could not persist. The resolver then keeps using the
 * Session binding alone (§3.4).
 *
 * @module
 */

import { z } from 'zod'
import type { WorkspaceProjectRecord } from './contract'

/**
 * Domain name on the medium; also the backend unit name.
 *
 * Underscores, not a package-style dotted or dashed name: a domain name doubles
 * as a storage unit name and must match the Host's unit-name rule
 * (`/^[a-z][a-z0-9_]*$/`), which `open()` enforces.
 */
export const PREFERENCE_DOMAIN = 'engineering_project_context'

/** Table holding one record per workspace. */
export const PREFERENCE_TABLE = 'preference'

/** The stored record, validated at both the durable and the read boundary. */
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
export const preferenceDomainSpec = Object.freeze({
  name: PREFERENCE_DOMAIN,
  version: 1,
  layout: 'per-record' as const,
  invalidRecords: 'backup-and-skip' as const,
  tables: Object.freeze({ [PREFERENCE_TABLE]: Object.freeze({ valueSchema: workspaceProjectRecordSchema }) }),
})

/**
 * The slice of an open domain this module uses.
 *
 * Structural for the same reason as the spec: the facility is a Host service,
 * and only `table().get` / `table().put` / `close` are ever called.
 */
export interface PreferenceDomain {
  table(name: string): {
    get(key: string): unknown
    put(key: string, value: unknown): Promise<void>
  }
  close(): Promise<void>
}

/** The slice of `ctx.storageDomain` this module uses. */
export interface StorageFacility {
  open(spec: unknown): Promise<PreferenceDomain>
}

/** How a preference write ended, so a caller can report it separately. */
export type PreferenceWrite = 'persisted' | 'no-workspace' | 'unavailable'

export class WorkspacePreferenceStore {
  private opening: Promise<PreferenceDomain | undefined> | undefined
  private opened: PreferenceDomain | undefined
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
  private open(): Promise<PreferenceDomain | undefined> {
    this.opening ??= this.openOnce().then((domain) => {
      this.opened = domain
      return domain
    })
    return this.opening
  }

  private async openOnce(): Promise<PreferenceDomain | undefined> {
    const facility = this.facility()
    if (facility === undefined) {
      this.degrade('the Host exposes no storage facility, so no workspace project default is kept')
      return undefined
    }
    try {
      return await facility.open(preferenceDomainSpec)
    } catch (error) {
      // A malformed medium or an unsupported version is not fatal to the
      // workbench: the Session binding still works, only the default is lost.
      this.degrade(`workspace project defaults are unavailable: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    }
  }

  private degrade(message: string): void {
    if (this.warned) return
    this.warned = true
    this.warn(message)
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
  get(workspaceId: string | undefined): WorkspaceProjectRecord | undefined {
    if (workspaceId === undefined || workspaceId === '') return undefined
    // Reads cannot await; an unopened domain simply has nothing yet, and the
    // caller's next read (after `ready()`) sees the loaded records.
    if (this.opened === undefined) {
      void this.open()
      return undefined
    }
    const stored = this.opened.table(PREFERENCE_TABLE).get(workspaceId)
    if (stored === undefined) return undefined
    const parsed = workspaceProjectRecordSchema.safeParse(stored)
    if (!parsed.success) {
      this.warn(`workspace project default for ${workspaceId} was not a valid record; ignored`)
      return undefined
    }
    return parsed.data
  }

  /** Open the domain ahead of the first read (the Host calls this on mount). */
  async ready(): Promise<void> {
    await this.open()
  }

  /**
   * Store one workspace's default durably.
   *
   * Writes for the same workspace run in call order: the chain is per key, so
   * two Sessions in one workspace cannot interleave their read-modify-write
   * window, and a rejected write leaves the previous record intact.
   */
  async set(record: WorkspaceProjectRecord): Promise<PreferenceWrite> {
    if (record.workspaceId === '') return 'no-workspace'
    const domain = await this.open()
    if (domain === undefined) return 'unavailable'
    const key = record.workspaceId
    const previous = this.queues.get(key) ?? Promise.resolve()
    const write = previous.catch(() => {}).then(async () => {
      await domain.table(PREFERENCE_TABLE).put(key, record)
    })
    this.queues.set(key, write)
    try {
      await write
      return 'persisted'
    } catch (error) {
      this.warn(`workspace project default for ${key} was not written: ${error instanceof Error ? error.message : String(error)}`)
      return 'unavailable'
    } finally {
      if (this.queues.get(key) === write) this.queues.delete(key)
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

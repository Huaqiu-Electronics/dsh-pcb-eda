/**
 * The Session event that owns a Session's project binding.
 *
 * Declared in the DSH fork's catalogue (`SessionEventMap` in
 * `packages/core/session/src/types.ts`, `engineering/project-selected`) and
 * regenerated into its known-event module, which is what makes a restored log
 * readable by a build that never loaded this plugin. This module is the one
 * producer and the one reader.
 *
 * Two rules shape it:
 *
 *  - **Log-only.** No message derives from it, so it never needs `surfaceOp`
 *    and never appears in the transcript.
 *  - **Validated on read, not just on write.** A TypeScript declaration does
 *    not validate persisted JSON, and a restored event carries whatever an
 *    earlier build wrote. Every folded payload goes through the schema below,
 *    and a payload that fails is skipped with a logged warning rather than
 *    failing the whole binding (§9.6).
 *
 * @module
 */

import { z } from 'zod'

/** The event type's name in the Session log. */
export const PROJECT_SELECTED_EVENT = 'engineering/project-selected'

/**
 * One explicit project selection.
 *
 * `projectPath` is the canonical absolute `.kicad_pro`; the optional relative
 * path is a recovery aid for a workspace root that moved, and is never the
 * identity; `selectedAt` is the selection instant in epoch milliseconds.
 */
export const projectSelectedSchema = z.object({
  projectPath: z.string().min(1).max(4096),
  projectPathRelativeToCwd: z.string().min(1).max(4096).optional(),
  selectedAt: z.number().int().nonnegative(),
})

/** Validated payload of one selection. */
export type ProjectSelectedPayload = z.infer<typeof projectSelectedSchema>

/** The folded current binding of one Session. */
export interface ProjectBinding extends ProjectSelectedPayload {
  /** Log position of the event this binding came from; later wins. */
  readonly seq: number
}

/**
 * The slice of a committed Session event this module reads.
 *
 * Structural rather than imported: the plugin does not depend on the Session
 * package at build time (it is bundled into the Host, which owns that package),
 * and only these three fields are ever touched.
 */
export interface LoggedEvent {
  readonly type: string
  readonly seq: number
  readonly data?: unknown
}

/**
 * Fold the latest valid selection out of a log.
 *
 * Ordering is the log's own: the highest `seq` wins, and a malformed payload at
 * a later position does not erase an earlier valid one — the Session keeps the
 * project it can still prove.
 *
 * @param events - committed events, in log order.
 * @param warn - receives one line per malformed payload that was skipped.
 * @returns the current binding, or `undefined` when the log has none.
 */
export function foldProjectBinding(
  events: Iterable<LoggedEvent>,
  warn: (message: string) => void = () => {},
): ProjectBinding | undefined {
  let binding: ProjectBinding | undefined
  for (const event of events) {
    if (event.type !== PROJECT_SELECTED_EVENT) continue
    if (typeof event.seq !== 'number' || !Number.isSafeInteger(event.seq)) continue
    const parsed = projectSelectedSchema.safeParse(event.data)
    if (!parsed.success) {
      warn(`engineering/project-selected at seq ${String(event.seq)} was not a valid payload; skipped`)
      continue
    }
    if (binding !== undefined && binding.seq > event.seq) continue
    binding = { ...parsed.data, seq: event.seq }
  }
  return binding
}

/** What the Host needs from the Session service to append and read. */
export interface SessionLogPort {
  /** Committed events of one Session, from its durable log. */
  events(sessionId: string): Promise<readonly LoggedEvent[] | undefined>
  /** Append one event; throws when the Session is not open or refuses the write. */
  append(sessionId: string, payload: ProjectSelectedPayload): void
}

/**
 * Build the log port over the DSH services the Host already has.
 *
 * Reads go through `sessionPersistence`, deliberately:
 *
 *  - `Session.snapshotEvents()` is deprecated and prohibited for new production
 *    callers (`.agents/notes/implemented/architecture/2026-09-09-deprecate-synchronous-session-event-reads.md`).
 *  - A read handle also answers for a Session this process has not opened, so a
 *    panel that mounts before a restore still restores the right project.
 *  - An acknowledged append is visible to reads on the same backend instance,
 *    so the read after a selection sees the event just written.
 *
 * Writes have no such fallback: a Session that is not open here cannot accept an
 * append, and pretending otherwise is what §4.1 forbids.
 */
export function sessionLogPort(ctx: {
  get?: (name: string) => unknown
}): SessionLogPort {
  const service = <T>(name: string): T | undefined =>
    typeof ctx.get === 'function' ? ctx.get(name) as T | undefined : undefined

  const live = (sessionId: string) => service<{
    get?: (id: string) => {
      append?: (type: string, data: unknown) => unknown
      header?: unknown
    } | undefined
  }>('sessions')?.get?.(sessionId)

  /** Read one session's stored log without taking write ownership. */
  const stored = async (sessionId: string): Promise<readonly LoggedEvent[] | undefined> => {
    const persistence = service<{
      open?: (id: string, access: 'read') => Promise<{
        read?: (offset?: number) => Promise<{ events?: readonly LoggedEvent[] }>
        close?: () => Promise<void>
      }>
    }>('sessionPersistence')
    if (typeof persistence?.open !== 'function') return undefined
    let handle: Awaited<ReturnType<NonNullable<typeof persistence.open>>> | undefined
    try {
      handle = await persistence.open(sessionId, 'read')
      const page = await handle.read?.(0)
      return Array.isArray(page?.events) ? page.events : undefined
    } catch {
      // An unreadable or incompatible stored log is "no binding" here: the
      // Session itself stays usable, and the workspace default is the fallback.
      return undefined
    } finally {
      await handle?.close?.().catch(() => {})
    }
  }

  return {
    events: stored,
    append(sessionId, payload) {
      const session = live(sessionId)
      if (session?.append === undefined) {
        throw Object.assign(new Error('this Session is not open, so its project selection cannot be recorded'), {
          code: 'session-not-open',
        })
      }
      session.append(PROJECT_SELECTED_EVENT, payload)
    },
  }
}

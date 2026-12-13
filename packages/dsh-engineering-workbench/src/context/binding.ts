/**
 * A Session's own project binding: the record shape, and how it is keyed in
 * the package's storage domain.
 *
 * The binding used to be a DSH Session event (`engineering/project-selected`,
 * declared in the harness fork's `SessionEventMap`). That is now forbidden, for
 * reasons the shipped harness enforces mechanically:
 *
 *  - A Session log is read by whatever harness build the user actually runs.
 *    The desktop product pins published packages (`@deepseek-ai/dsh-*@0.1.0-rc.7`),
 *    so its `SessionEventMap` is fixed at release time and never learns an event
 *    a plugin invented here. Reading a type outside that map refuses the *whole*
 *    log — "contains event type … unknown to this harness and not marked
 *    ignorable; refusing to interpret the log" — so one business event makes the
 *    Session permanently unopenable in the released app.
 *  - The only tolerated unknown record carries `ignorable: true`, and the
 *    production `Session.append()` cannot stamp it; the experimental
 *    `appendPluginRecord()` that does stamp it does not exist in the released
 *    build either.
 *  - DSH must not carry engineering vocabulary at all. The Session log is the
 *    harness's format; a KiCad project choice is not part of it.
 *
 * So the binding is package-owned state (`store.ts`), keyed by the Session id.
 * Nothing about KiCad projects crosses into DSH.
 *
 * Validation stays at the read boundary even though this package writes the
 * record itself: the medium is a file, and a hand-edited or newer-build record
 * must degrade to "no binding" rather than to a wrong project (§9.6).
 *
 * @module
 */

import { createHash } from 'node:crypto'
import { z } from 'zod'

/**
 * One explicit project selection, as the resolver asks to persist it.
 *
 * `projectPath` is the canonical absolute `.kicad_pro`; the optional relative
 * path is a recovery aid for a workspace root that moved and is never the
 * identity; `selectedAt` is the selection instant in epoch milliseconds.
 */
export const projectSelectionSchema = z.object({
  projectPath: z.string().min(1).max(4096),
  projectPathRelativeToCwd: z.string().min(1).max(4096).optional(),
  selectedAt: z.number().int().nonnegative(),
})

/** Validated payload of one selection. */
export type ProjectSelection = z.infer<typeof projectSelectionSchema>

/**
 * The stored binding: the selection plus the Session it belongs to.
 *
 * `sessionId` is stored rather than inferred from the key, so a record found
 * under the wrong key — a hand-edited medium, or a key derived by a different
 * rule — is rejected instead of applied to the wrong Session.
 */
export const sessionProjectRecordSchema = projectSelectionSchema.extend({
  sessionId: z.string().min(1).max(512),
})

/** One Session's stored binding. */
export type ProjectBinding = z.infer<typeof sessionProjectRecordSchema>

/**
 * Storage key for one Session.
 *
 * The per-record medium turns keys into path segments, so a key must stay
 * path-safe and short. A Session id arrives from a client and is only checked
 * for emptiness, so it cannot be used verbatim. SHA-256 over the raw id is
 * stable across runs, collision-free in practice, and hex-only.
 * @param sessionId - the Session's id, verbatim.
 * @returns 64 lowercase hexadecimal characters.
 */
export function sessionBindingKey(sessionId: string): string {
  return createHash('sha256').update(sessionId, 'utf8').digest('hex')
}

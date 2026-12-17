/**
 * The memo that lets the agent's project/BOM context be assembled synchronously.
 *
 * `system-prompt/assemble` is a waterfall the Host awaits, but a prompt section's
 * `text` provider is synchronous while resolving a project is not (discovery walks
 * the workspace). So the text lives here, keyed by Session, and the assembler awaits
 * {@link refreshAgentContextText} — which collapses concurrent callers and reuses an
 * entry for {@link AGENT_CONTEXT_TTL}. Writes and project switches call
 * {@link invalidateAgentContext}, so what the agent is told is the state the panel
 * just committed, not a five-second-old one.
 *
 * No imports on purpose: `context/host.ts` and `bom/host.ts` both invalidate, and
 * neither may pull in the BOM store or the resolver to do it.
 *
 * @module
 */

/** One Session's cached context text and the project it describes. */
export interface AgentContextEntry {
  /** The rendered prompt text; empty means "nothing worth saying". */
  text: string
  /** Epoch milliseconds of the resolution that produced {@link text}. */
  at: number
  /** Canonical project path, so a switch is visible without re-rendering. */
  projectPath?: string
  /** BOM revision the summary carried, so a write can invalidate precisely. */
  revision?: number
}

/** How long one entry may be reused before the workspace is walked again. */
export const AGENT_CONTEXT_TTL = 5_000

const entries = new WeakMap<object, Map<string, AgentContextEntry>>()
const inflight = new WeakMap<object, Map<string, Promise<string>>>()

function table(ctx: object): Map<string, AgentContextEntry> {
  const existing = entries.get(ctx)
  if (existing !== undefined) return existing
  const created = new Map<string, AgentContextEntry>()
  entries.set(ctx, created)
  return created
}

/** The entry a previous resolution left, when there is one. */
export function agentContextEntry(ctx: object, sessionId: string): AgentContextEntry | undefined {
  return table(ctx).get(sessionId)
}

/** Record one resolution. */
export function storeAgentContext(ctx: object, sessionId: string, entry: AgentContextEntry): void {
  table(ctx).set(sessionId, entry)
}

/**
 * Forget one Session's context, or every Session's.
 *
 * Called after a committed BOM write, after a project switch, and when the project
 * context store is released, so a stale summary can never outlive the fact it
 * describes.
 */
export function invalidateAgentContext(ctx: object, sessionId?: string): void {
  if (sessionId === undefined) {
    entries.delete(ctx)
    inflight.delete(ctx)
    return
  }
  table(ctx).delete(sessionId)
  inflight.get(ctx)?.delete(sessionId)
}

/**
 * Resolve the text once per window, sharing one resolution between concurrent
 * callers.
 *
 * A caller that arrives while a resolution runs waits for that same promise: two
 * assemblies in flight must not walk the workspace twice, and must not disagree.
 */
export async function refreshAgentContextText(
  ctx: object,
  sessionId: string,
  resolve: () => Promise<AgentContextEntry>,
): Promise<string> {
  const cached = table(ctx).get(sessionId)
  if (cached !== undefined && Date.now() - cached.at < AGENT_CONTEXT_TTL) return cached.text
  const running = inflight.get(ctx)
  const existing = running?.get(sessionId)
  if (existing !== undefined) return await existing
  const pending = (async () => {
    try {
      const entry = await resolve()
      table(ctx).set(sessionId, entry)
      return entry.text
    } catch {
      // A context that cannot be resolved is not a failed turn: keep whatever was
      // known before rather than telling the model a broken sentence.
      return cached?.text ?? ''
    } finally {
      inflight.get(ctx)?.delete(sessionId)
    }
  })()
  const pendingTable = running ?? new Map<string, Promise<string>>()
  pendingTable.set(sessionId, pending)
  inflight.set(ctx, pendingTable)
  return await pending
}

/** The text this Session already has, for a synchronous provider. */
export function cachedAgentContextText(ctx: object, sessionId: string): string {
  return table(ctx).get(sessionId)?.text ?? ''
}
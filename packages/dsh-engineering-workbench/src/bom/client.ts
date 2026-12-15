/**
 * The panel's half of the BOM protocol.
 *
 * One function, because there is one route: an operation name and its arguments,
 * exactly as the agent tools build them. Keeping the transport this thin is what
 * makes "the panel and the agent call the same operations" checkable rather than
 * aspirational.
 *
 * @module
 */

import type { CandidateRecord } from './model'
import type { BomPayload } from './payload'
import type { BomOperationInput } from './operations'
import type { OrderSnapshot } from './order'

export const BOM_ENDPOINT = '/api/v1/engineering-workbench/bom'

/** The Host's commit stream for the same document. */
export const BOM_EVENTS_ENDPOINT = `${BOM_ENDPOINT}/events`

/** One revision the Host has committed. */
export interface BomCommit {
  projectPath: string
  revision: number
}

/** A refusal the panel can act on, rather than a bare string. */
export class BomRequestError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly blockers?: readonly { code: string; message: string; designators: string[] }[],
    readonly revision?: number,
    readonly payload?: BomPayload,
  ) {
    super(message)
    this.name = 'BomRequestError'
  }
}

interface Envelope {
  error?: string
  code?: string
  blockers?: { code: string; message: string; designators: string[] }[]
  revision?: number
  document?: unknown
  groups?: unknown
}

/**
 * Send one BOM operation.
 *
 * A conflict comes back as an error carrying the current document, so the caller
 * can refresh in place instead of guessing what changed.
 */
export async function bomRequest<T>(
  operation: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
): Promise<T> {
  const response = await fetch(BOM_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ operation, ...args }),
    signal,
  })
  const body: unknown = await response.json().catch(() => ({}))
  const envelope = (typeof body === 'object' && body !== null ? body : {}) as Envelope
  if (!response.ok || envelope.error !== undefined) {
    throw new BomRequestError(
      envelope.error ?? `The BOM service answered ${String(response.status)}.`,
      envelope.code,
      envelope.blockers,
      envelope.revision,
      envelope.document === undefined
        ? undefined
        : {
          projectPath: '',
          projectId: '',
          document: envelope.document as BomPayload['document'],
          groups: (envelope.groups ?? []) as BomPayload['groups'],
          synced: false,
        },
    )
  }
  return body as T
}

/**
 * Follow the document's commits until the returned function is called.
 *
 * `EventSource` reconnects on its own, which is what makes this safe across a Host
 * restart or a laptop waking up: the panel does not have to decide whether the
 * socket is alive, it only has to react to what arrives.
 */
export function subscribeBomCommits(onCommit: (commit: BomCommit) => void): () => void {
  if (typeof EventSource === 'undefined') return () => {}
  const source = new EventSource(BOM_EVENTS_ENDPOINT)
  source.addEventListener('bom-commit', (event) => {
    try {
      const commit = JSON.parse((event as MessageEvent<string>).data) as BomCommit
      if (typeof commit?.projectPath === 'string' && typeof commit.revision === 'number') onCommit(commit)
    } catch {
      // A malformed frame is not worth breaking the panel over: the next commit,
      // or the read on focus, brings it back in line.
    }
  })
  return () => { source.close() }
}

/** Read the stored document without re-reading the design. */
export async function readBom(
  scope: { session: string; cwd: string },
  signal: AbortSignal,
): Promise<BomPayload> {
  return await bomRequest<BomPayload>('read', scope, signal)
}

/** Reconcile against the design and return the result. */
export async function syncBom(
  scope: { session: string; cwd: string },
  signal: AbortSignal,
): Promise<BomPayload> {
  return await bomRequest<BomPayload>('sync', scope, signal)
}

/** Apply operations against the revision they were based on. */
export async function applyBom(
  scope: { session: string; cwd: string; baseRevision: number },
  operations: BomOperationInput[],
  signal: AbortSignal,
): Promise<BomPayload> {
  return await bomRequest<BomPayload>('apply', { ...scope, operations }, signal)
}

/**
 * Search one procurement item and record the shortlist on it.
 *
 * The shortlist is written as part of the same call, so the panel never shows
 * candidates that the store does not have.
 */
export async function searchBomItem(
  scope: { session: string; cwd: string; baseRevision: number },
  procurementItemId: string,
  signal: AbortSignal,
  query?: string,
): Promise<{ candidates: CandidateRecord[]; payload?: BomPayload }> {
  return await bomRequest('search', {
    ...scope,
    procurementItemId,
    ...(query === undefined ? {} : { query }),
  }, signal)
}

/** Freeze an order snapshot. Throws `BomRequestError` with blockers. */
export async function prepareBomOrder(
  scope: { session: string; cwd: string; assemblyQty?: number },
  signal: AbortSignal,
): Promise<{ snapshot: OrderSnapshot }> {
  return await bomRequest<{ snapshot: OrderSnapshot }>('prepare-order', scope, signal)
}

/** Submit a prepared snapshot. */
export async function submitBomOrder(
  scope: { session: string; cwd: string; snapshotId: string },
  signal: AbortSignal,
): Promise<{ orderUrl: string; status: string; message: string; snapshotId: string }> {
  return await bomRequest('submit-order', scope, signal)
}

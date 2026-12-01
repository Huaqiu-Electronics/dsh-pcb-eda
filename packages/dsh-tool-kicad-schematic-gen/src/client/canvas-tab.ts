/**
 * Handing the delivered schematic to the right column as a canvas tab.
 *
 * DSH's right column is addressed by resource, not by kind: the conversation's
 * file links call `sidebarRight.openResource(<file address>)`, the tab registry
 * claims the address (`text` holds every `dsh-resource://file/…` at the fallback
 * band, see `@deepseek-ai/dsh-client-ui-sidebar-documentpreview`), and inside
 * that tab the file's suffix picks the body. A `.kicad_sch` is claimed at the
 * `extension` band by `@huaqiu/dsh-hardware-ui`, so the address alone is what
 * puts the design in the ECAD canvas — the same surface a click on the file
 * path opens, and the reason this plugin ships no preview of its own.
 *
 * The address grammar below mirrors `@deepseek-ai/dsh-util-workspace-path`
 * (`fileAddressFor` → `sessionFileAddress`): one component-encoded segment per
 * path segment, `:` kept literal so a Windows drive letter survives. That
 * package is a Host dependency and this client bundle may only `require` the
 * platform's own modules, so the six lines are restated here and pinned by
 * `test/canvas-tab.test.ts` instead of imported.
 *
 * @module
 */

/** Scheme and type every file address opens with. */
const FILE_ADDRESS_PREFIX = 'dsh-resource://file/'

/** Component-encode one id or path segment, keeping `:` literal for drive letters. */
function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/%3A/giu, ':')
}

/**
 * The session-scoped address of one workspace file.
 *
 * The path is workspace-relative, so the Host resolves it in the Session that
 * produced it; an absolute spelling would fall in the `absolute` scope, which
 * the document-preview type deliberately does not claim.
 * @param sessionId - the Session whose workspace holds the file.
 * @param path - workspace-relative path in either separator spelling.
 * @returns the `dsh-resource://file/session/<sessionId>/<path>` address.
 */
export function sessionFileAddress(sessionId: string, path: string): string {
  const normalized = path.replace(/\\/gu, '/').replace(/^(?:\.\/)+/u, '')
  return `${FILE_ADDRESS_PREFIX}session/${encodeSegment(sessionId)}/${normalized.split('/').map(encodeSegment).join('/')}`
}

/** What this module needs from `ctx.sidebarRight`; the rest of the service is not read. */
export interface DocumentTabHost {
  /** Claim an address, place it, and reveal the column. */
  openResource(address: string): void
}

/**
 * Open one document in the right column.
 *
 * Best-effort by design: a transcript replays in hosts that have no right
 * column (and the service throws when no Session is on screen), so a failure
 * returns `false` and the caller keeps its fallback rather than losing the card.
 * @param host - `ctx.sidebarRight`, when the deployment has one.
 * @param sessionId - Session that owns the document.
 * @param path - workspace-relative path of the delivered `.kicad_sch`.
 * @returns whether the tab was asked for.
 */
export function openDocumentInSidebar(
  host: DocumentTabHost | undefined, sessionId: string, path: string | undefined,
): boolean {
  if (host === undefined || path === undefined || path === '') return false
  try {
    host.openResource(sessionFileAddress(sessionId, path))
    return true
  } catch {
    // No adopted Session on screen, or an address no tab type claims.
    return false
  }
}

/**
 * Whether a delivery is news to this page, rather than history being replayed.
 *
 * The card is drawn from the transcript, so it mounts identically on the turn
 * that produced the design and on every later replay of that turn. The one fact
 * that separates the two is *when the Turn ended*: the renderer learned this
 * page's clock when its bundle started, and a Turn whose `turn/end` carries an
 * earlier timestamp was already over before anyone could watch it. Opening a
 * session again — after a reload, or on another day — therefore never steals
 * the panel, while the delivery that just arrived always does.
 *
 * The comparison is strict (`>=`): a Turn that closed in the same millisecond
 * the page started counts as live, and one that closed before it does not.
 * @param endTime - wall-clock time of the Turn's `turn/end`, when the snapshot has one.
 * @param pageEpoch - wall clock when this client bundle started.
 * @returns whether the result arrived in this page's lifetime.
 */
export function isFreshDelivery(endTime: number | undefined, pageEpoch: number): boolean {
  return typeof endTime === 'number' && Number.isFinite(endTime) && endTime >= pageEpoch
}

/**
 * Identity of one delivered design, for the "opened once" memo.
 *
 * `createdAt` is the overview's snapshot time, so a second delivery of the same
 * project is a new key and opens again, while a re-render of the same result is
 * not and stays put.
 * @param sessionId - Session that owns the document.
 * @param documentPath - workspace-relative path of the root sheet.
 * @param createdAt - the overview's snapshot time, when the payload carries one.
 * @returns a key stable across re-renders of one delivery.
 */
export function deliveryKey(sessionId: string, documentPath: string, createdAt: number | undefined): string {
  return `${sessionId}\u0000${documentPath}\u0000${createdAt ?? 0}`
}

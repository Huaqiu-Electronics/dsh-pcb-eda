/**
 * Opening a rendered preview as a right-panel tab instead of an inline image.
 *
 * DSH's right column is addressed by resource, not by kind: the conversation's
 * file links call `sidebarRight.openResource(<file address>)`, the tab registry
 * claims the address (`text` holds every `dsh-resource://file/…` at the fallback
 * band, see `@deepseek-ai/dsh-client-ui-sidebar-documentpreview`), and inside
 * that tab the file's suffix picks the body — `.png` resolves to the builtin
 * image viewer with zoom, pan, and fit.
 *
 * The address grammar below mirrors `@deepseek-ai/dsh-util-workspace-path`
 * (`fileAddressFor` → `sessionFileAddress`): one component-encoded segment per
 * path segment, `:` kept literal so a Windows drive letter survives. That
 * package is a Host dependency and this client bundle may only `require` the
 * platform's own modules, so the six lines are restated here and pinned by
 * `test/preview-tab.test.ts` instead of imported.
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
export interface PreviewTabHost {
  /** Claim an address, place it, and reveal the column. */
  openResource(address: string): void
}

/**
 * Open one preview in the right column.
 *
 * Best-effort by design: a transcript replays in hosts that have no right
 * column (and the service throws when no Session is on screen), so a failure
 * returns `false` and the caller keeps its fallback rather than losing the card.
 * @param host - `ctx.sidebarRight`, when the deployment has one.
 * @param sessionId - Session that owns the preview file.
 * @param previewPath - workspace-relative path of the rendered PNG.
 * @returns whether the tab was asked for.
 */
export function openPreviewInSidebar(
  host: PreviewTabHost | undefined, sessionId: string, previewPath: string | undefined,
): boolean {
  if (host === undefined || previewPath === undefined || previewPath === '') return false
  try {
    host.openResource(sessionFileAddress(sessionId, previewPath))
    return true
  } catch {
    // No adopted Session on screen, or an address no tab type claims.
    return false
  }
}

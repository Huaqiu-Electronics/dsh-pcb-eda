/**
 * Client half of the project-context protocol.
 *
 * Three calls, one per Host route: read the Session's context, select a project
 * the user clicked, and locate a project on disk. The panel never sends a
 * workspace id and never writes a record — the Host derives the workspace from
 * the Session and owns both writes (§8.4).
 *
 * The routes belong to this package (`/api/v1/engineering-workbench/…`), which
 * is why they are not part of the shared hardware transport: that module speaks
 * for `@huaqiu/hardware-artifacts` and is also consumed by the hardware viewer.
 * Discovery itself is *not* reimplemented here: the Host answers from
 * `hardwareArtifacts.discover`, the same mechanism `loadProjects` uses.
 *
 * Every failure becomes one `Error` whose message is already user-facing in the
 * active locale; the stable `code` stays on the object for callers that branch.
 *
 * @module
 */

import { t, type CopyKey } from '../i18n'
import type { ProjectContextView } from './contract'

const PREFIX = '/api/v1/engineering-workbench/project-context'

/** Host failure envelope: `{ error, code }`. */
interface FailureBody {
  readonly error?: string
  readonly code?: string
}

/** The host codes this panel can name without repeating host prose. */
const FAILURES: Readonly<Record<string, CopyKey>> = {
  'invalid-request': 'workbench.theProjectRequestWasNotValid',
  'invalid-project': 'workbench.theChosenFileIsNotAKicadProject',
  'no-workspace': 'workbench.thatProjectIsNotInThisWorkspace',
  'unknown-project': 'workbench.thatProjectIsNotInThisWorkspace',
  'not-persisted': 'workbench.theProjectSelectionCouldNotBeSaved',
  'no-picker': 'workbench.thisHostHasNoFolderChooser',
  cancelled: 'workbench.theProjectLocationWasNotChosen',
  'ambiguous-location': 'workbench.thatFolderDoesNotHoldExactlyOne',
}

async function call(path: string, init?: RequestInit): Promise<ProjectContextView> {
  const response = await fetch(`${PREFIX}${path}`, init)
  const body = await response.json().catch(() => undefined) as (ProjectContextView & FailureBody) | undefined
  if (response.ok && body !== undefined && body.error === undefined && body.status !== undefined) return body
  const code = body?.code
  const key = code === undefined ? undefined : FAILURES[code]
  // A code this panel can name wins over host prose; the prose survives only
  // where no sentence of ours exists.
  const message = key !== undefined ? t(key) : body?.error ?? `HTTP ${response.status}`
  throw code === undefined ? new Error(message) : Object.assign(new Error(message), { code })
}

/**
 * Read the resolved context of one Session.
 *
 * @param session - DSH Session id; the Host reads its workspace root itself.
 * @param cwd - the panel's own idea of the root, used only when the Session
 *   carries no workspace directory.
 */
export async function loadProjectContext(session: string, cwd?: string): Promise<ProjectContextView> {
  const params = new URLSearchParams({ session })
  if (cwd !== undefined && cwd !== '') params.set('cwd', cwd)
  return call(`?${params.toString()}`)
}

/**
 * Record an explicit selection of one discovered project.
 *
 * Resolves to the new context only after the Host stored the Session binding: a
 * panel that showed the project before that would show a selection a restart
 * forgets (§4.1).
 */
export async function selectProject(session: string, projectPath: string, cwd?: string): Promise<ProjectContextView> {
  return call('/select', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session, projectPath, ...(cwd === undefined || cwd === '' ? {} : { cwd }) }),
  })
}

/**
 * Ask the Host for its folder chooser and bind the Session to what the user
 * picked — the `Locate project` action of the missing/moved state.
 */
export async function locateProject(session: string, cwd?: string): Promise<ProjectContextView> {
  return call('/locate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session, ...(cwd === undefined || cwd === '' ? {} : { cwd }) }),
  })
}

/**
 * Open the OS file explorer on a `.kicad_pro` and bind the picked project.
 *
 * The Host drives a native dialog; this panel only asks and renders the
 * answer. A cancel is a structured failure, not a silent no-op, so the picker
 * can say what happened (§4.1).
 */
export async function browseProject(session: string, cwd?: string): Promise<ProjectContextView> {
  return call('/browse', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session, ...(cwd === undefined || cwd === '' ? {} : { cwd }) }),
  })
}

/**
 * Host warnings, in the active locale.
 *
 * The resolver reports the two failures that do not stop a resolution; both are
 * fixed sentences, so they are matched by their opening words rather than
 * rendered as host prose in a zh_CN panel. Anything unrecognised is passed
 * through — a new warning should be visible, not swallowed.
 */
const WARNINGS: readonly { readonly opening: string; readonly key: CopyKey }[] = [
  { opening: 'the project selection could not be recorded', key: 'workbench.theProjectSelectionCouldNotBeSaved' },
  { opening: 'the workspace project default was not updated', key: 'workbench.theWorkspaceDefaultWasNotUpdated' },
]

export function projectContextWarnings(view: ProjectContextView | undefined): readonly string[] {
  return (view?.warnings ?? []).map(warning => {
    const match = WARNINGS.find(entry => warning.startsWith(entry.opening))
    return match === undefined ? warning : t(match.key)
  })
}

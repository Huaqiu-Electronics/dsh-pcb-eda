/**
 * What the agent is told about the Workbench before it chooses a tool.
 *
 * The panel knows two things the model does not: which KiCad project this Session
 * is on, and what the BOM for it currently holds. Without them every turn begins
 * with a guess — "which project did you mean?" — or with a discovery sweep the
 * model should never have had to ask for. This module turns the resolver's answer
 * and the persisted document into two short lines of prompt context, and hands
 * them to the Host's own prompt assembly.
 *
 * It is a projection, not a second model: the project half is
 * `readProjectContext()` verbatim, the BOM half is the store's own revision and
 * counts, and the full document stays behind `bom_read`. Nothing here extracts a
 * design, opens a second store, or writes anything.
 *
 * @module
 */

import type { ProjectContextView } from './contract'
import { readProjectContext } from './host'
import { agentContextEntry, refreshAgentContextText, type AgentContextEntry } from './agent-cache'
import { bomStore } from '../bom/host'
import { projectKeyOf, type ProjectRef } from '../bom/store'

/** A structurally typed Cordis host context: only what this module touches. */
interface HostContext {
  get?: (name: string) => unknown
  logger?: { warn?: (message: string) => void }
  effect?: (fn: () => unknown, label?: string) => unknown
  on?: (event: string, listener: (...args: never[]) => unknown) => unknown
}

/**
 * The compact context one Session's agent receives.
 *
 * `status` keeps the resolver's own vocabulary rather than a smaller enum: an
 * `ambiguous` workspace (several projects, none chosen) and an empty one (`none`)
 * need different sentences, and collapsing them into `unavailable` would tell the
 * model to retry instead of asking the user.
 */
export interface AgentWorkbenchContext {
  project: {
    status: 'ready' | 'missing' | 'moved' | 'ambiguous' | 'none' | 'unavailable'
    name?: string
    path?: string
    schematic?: string
    activeBoard?: string
    boards: string[]
    /** Resolver code for a non-ready status (`selectionRequired`, `projectMoved`, …). */
    reason?: string
    /** The stored path a `missing`/`moved` status lost, so the model can name it. */
    rememberedPath?: string
    /** Host prose for a failure that has no code. */
    message?: string
    /** Project paths discovered in the workspace, only when a choice is needed. */
    discovered?: string[]
  }
  bom?: {
    projectId: string
    revision: number
    assemblyQty: number
    componentCount: number
    procurementItemCount: number
    unresolvedCount: number
    designUpdatedAt?: string
  }
}

/**
 * Project the resolver's view down to the fields above.
 *
 * `boards` is carried as paths, not artifact objects: the model only ever needs
 * one to pass to `bom_prepare_order`, and the full artifacts are what the panel is
 * for.
 */
export function workbenchContextOf(
  view: ProjectContextView,
  bom?: AgentWorkbenchContext['bom'],
): AgentWorkbenchContext {
  const project = view.project
  const ready = view.status === 'ready' && project !== undefined
  const boards = (project?.boards ?? []).map(board => board.path)
  return {
    project: {
      status: view.status,
      ...(ready && project !== undefined ? { name: project.name, path: project.path } : {}),
      ...(ready && project?.schematic !== undefined ? { schematic: project.schematic.path } : {}),
      ...(ready && project?.defaultBoard !== undefined ? { activeBoard: project.defaultBoard } : {}),
      boards: ready ? boards : [],
      ...(view.reason === undefined ? {} : { reason: view.reason }),
      ...(view.rememberedPath === undefined ? {} : { rememberedPath: view.rememberedPath }),
      ...(view.message === undefined ? {} : { message: view.message }),
      ...(ready ? {} : { discovered: view.projects.map(entry => entry.path) }),
    },
    ...(bom === undefined ? {} : { bom }),
  }
}

/** One sentence per fact, so the model can quote a path without re-reading prose. */
export function renderWorkbenchContext(context: AgentWorkbenchContext): string {
  const { project, bom } = context
  const lines: string[] = []
  if (project.status === 'ready') {
    const boards = project.boards.length === 0
      ? 'no board files found'
      : project.boards.join(', ')
    lines.push(`[Engineering Workbench] Active project: ${project.name ?? ''} — ${project.path ?? ''}`)
    lines.push(`Boards: ${boards}${project.activeBoard === undefined ? '' : ` (active: ${project.activeBoard})`}`)
  } else if (project.status === 'ambiguous') {
    const discovered = project.discovered ?? []
    lines.push(`[Engineering Workbench] No project is selected for this conversation. ${String(discovered.length)} KiCad project(s) are open in the workspace: ${discovered.join(', ')}. Ask the user which one to work on, or wait for them to open one in the Workbench. Do not guess.`)
    return lines.join('\n')
  } else if (project.status === 'none') {
    lines.push('[Engineering Workbench] The workspace holds no KiCad project. Ask the user to open or create one before using the BOM tools.')
    return lines.join('\n')
  } else if (project.status === 'unavailable') {
    // Not "no project": the Host could not look. Saying the workspace is empty
    // would send the model hunting for a project that may well exist.
    lines.push(`[Engineering Workbench] The Workbench could not read this conversation's workspace${project.reason === undefined ? '' : ` (${project.reason})`}: ${project.message ?? 'no workspace directory'}. The BOM tools need a workspace directory; ask the user to open the project in the Workbench.`)
    return lines.join('\n')
  } else {
    const lost = project.rememberedPath ?? 'the previously selected project'
    const why = project.status === 'moved'
      ? 'it was moved or renamed'
      : project.message ?? 'it could not be found'
    lines.push(`[Engineering Workbench] The project this conversation was bound to (${lost}) no longer resolves: ${why}. Do not substitute another project; ask the user to locate it in the Workbench.`)
    return lines.join('\n')
  }
  if (bom !== undefined) {
    lines.push(`BOM: revision ${String(bom.revision)}, ${String(bom.assemblyQty)} set(s), ${String(bom.componentCount)} component(s), ${String(bom.procurementItemCount)} procurement item(s), ${String(bom.unresolvedCount)} unresolved change(s)${bom.designUpdatedAt === undefined ? '' : `, design extracted ${bom.designUpdatedAt}`}.`)
  } else {
    lines.push('BOM: not read yet for this project.')
  }
  lines.push('Use bom_read for the rows, bom_search/bom_apply to match and edit parts, bom_sync to reconcile with the design, and bom_prepare_order/bom_submit_order to order PCBA. Omit `project` to act on the active one.')
  return lines.join('\n')
}

/** Resolve one Session's context. The cache owns remembering it. */
async function resolveEntry(ctx: HostContext, sessionId: string): Promise<AgentContextEntry> {
  // The resolver reports its own failures as a status (`unavailable`, `none`), so
  // there is nothing to catch here: an unreadable workspace is a sentence, not an
  // exception, and it reaches the model like any other state.
  const view = await readProjectContext(ctx, { sessionId })
  const project = view.status === 'ready' ? view.project : undefined
  let bom: AgentWorkbenchContext['bom']
  if (project !== undefined) {
    // The store is the panel's, so the counts describe the document the human is
    // looking at. Reading it does not extract the design: that is `bom_sync`'s job.
    const ref: ProjectRef = { projectId: projectKeyOf(project.path), projectPath: project.path }
    const document = await bomStore(ctx).read(ref)
    bom = {
      projectId: document.projectId,
      revision: document.revision,
      assemblyQty: document.assemblyQty,
      componentCount: document.components.length,
      procurementItemCount: document.procurementItems.length,
      unresolvedCount: document.unresolved.length,
      ...(document.designUpdatedAt === undefined ? {} : { designUpdatedAt: document.designUpdatedAt }),
    }
  }
  const model = workbenchContextOf(view, bom)
  return {
    text: renderWorkbenchContext(model),
    at: Date.now(),
    ...(project === undefined ? {} : { projectPath: project.path }),
    ...(bom === undefined ? {} : { revision: bom.revision }),
  }
}

/**
 * The context text for one Session, refreshed at most once per window.
 *
 * Exported for the tests and for any future surface that wants the same sentence
 * the model sees; the prompt assembly is the only caller in production.
 */
export async function agentWorkbenchContextText(ctx: HostContext, sessionId: string): Promise<string> {
  return await refreshAgentContextText(ctx, sessionId, async () => await resolveEntry(ctx, sessionId))
}

/** The text already resolved for this Session, without touching the workspace. */
export function cachedWorkbenchContextText(ctx: HostContext, sessionId: string): string {
  return agentContextEntry(ctx, sessionId)?.text ?? ''
}

/**
 * Register the context with the Host's prompt assembly.
 *
 * The assembly is asynchronous and the Host awaits it, which is what makes a
 * project switch visible on the very next request instead of after the model
 * happens to call a tool. Registered through `system-prompt/assemble` rather than
 * a static section because resolving a project reads the filesystem.
 */
export function registerAgentContext(ctx: HostContext): void {
  const on = ctx.on
  if (typeof on !== 'function') return
  on.call(ctx, 'system-prompt/assemble', async (
    assembly: { contexts: { name: string; text: string; interpolate?: boolean }[] },
    context: { agent?: { id?: string } } | undefined,
    next: () => Promise<{ contexts: { name: string; text: string; interpolate?: boolean }[] }>,
  ) => {
    const assembled = await next()
    const sessionId = context?.agent?.id
    if (typeof sessionId !== 'string' || sessionId === '') return assembled
    const text = await agentWorkbenchContextText(ctx, sessionId)
    if (text === '') return assembled
    return {
      ...assembled,
      // Literal: a project path may contain braces, and a strict `{{variable}}`
      // reference that does not resolve throws during interpolation.
      contexts: [...assembled.contexts, { name: 'engineering-workbench:project', text, interpolate: false }],
    }
  })
}
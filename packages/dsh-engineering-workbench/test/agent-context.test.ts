/**
 * The context the agent is handed before it picks a tool (§8.2, §8.3).
 *
 * Three claims are worth testing, and none of them is a rendering detail: the
 * model is told the project and the BOM revision it is about to act on, a switch
 * is visible on the *next* request rather than after a cache window, and an
 * unresolvable project is reported as such instead of being described as some
 * other project.
 */

import { describe, expect, it } from 'vitest'
import {
  agentWorkbenchContextText, cachedWorkbenchContextText, registerAgentContext, renderWorkbenchContext,
  workbenchContextOf, type AgentWorkbenchContext,
} from '../src/context/agent'
import { invalidateAgentContext } from '../src/context/agent-cache'
import { bomStore, closeBom } from '../src/bom/host'
import { projectKeyOf } from '../src/bom/store'
import { selectProjectContext } from '../src/context/host'
import type { ProjectContextView } from '../src/context/contract'

const A = '/w/a.kicad_pro'
const B = '/w/b.kicad_pro'

const project = (path: string) => ({
  path,
  name: path.split('/').pop()?.replace(/\.kicad_pro$/u, '') ?? '',
  schematic: { id: 's', kind: 'schematic', path: path.replace(/\.kicad_pro$/u, '.kicad_sch'), title: 'main' },
  boards: [{ id: 'b', kind: 'pcb', path: path.replace(/\.kicad_pro$/u, '.kicad_pcb'), title: 'main' }],
  defaultBoard: path.replace(/\.kicad_pro$/u, '.kicad_pcb'),
})

/** One Host, with the services the resolver and the store read. */
function host(options: { projects?: string[]; kicad?: boolean; cwd?: string } = {}) {
  const rows = new Map<string, unknown>()
  const cwd = options.cwd ?? '/w'
  const projects = options.projects ?? [A]
  const discovers: string[] = []
  const listeners = new Map<string, (...args: never[]) => unknown>()
  const tools = { get: () => undefined, register: () => () => {} }
  const ctx = {
    tools,
    get: (name: string) => {
      switch (name) {
        case 'sessions':
          return { get: (id: string) => (id === 'live' ? { header: { cwd } } : undefined) }
        case 'sessionPersistence':
          return { stat: async () => ({ header: { cwd } }) }
        case 'workspaceRegistry':
          return { resolveByPath: async (path: string) => (path === cwd ? { id: 'ws-1' } : undefined), list: () => [] }
        case 'hardwareArtifacts':
          return {
            installations: () => ({ kicad: options.kicad === false ? {} : { cli: '/bin/kicad-cli' } }),
            discover: (_cwd: string, explicit?: string) => {
              discovers.push(explicit ?? cwd)
              return {
                cwd,
                projects: (explicit === undefined ? projects : projects.filter(path => path === explicit))
                  .map(path => project(path)),
              }
            },
          }
        case 'storageDomain':
          return {
            open: async () => ({
              table: (table: string) => ({
                get: (key: string) => rows.get(`${table}:${key}`),
                put: async (key: string, value: unknown) => { rows.set(`${table}:${key}`, value) },
              }),
              close: async () => {},
            }),
          }
        default:
          return undefined
      }
    },
    logger: { warn: () => {} },
    effect: (fn: () => unknown) => fn(),
    inject: (_deps: string[], callback: (scope: unknown) => unknown) => callback({ webServer: { register: () => () => {} }, effect: (fn: () => unknown) => fn() }),
    on: (event: string, listener: (...args: never[]) => unknown) => { listeners.set(event, listener) },
  }
  const seed = async (path = A, designators = ['R1']): Promise<void> => {
    await bomStore(ctx as never).reconcile(
      { projectId: projectKeyOf(path), projectPath: path },
      {
        components: designators.map(designator => ({
          attributes: { designator, value: '10k', footprint: 'R_0603', description: '', properties: {}, dnp: false, qtyPerAssembly: 1 },
        })),
        designFingerprint: `f-${path}`,
        extractedAt: '2026-12-01T00:00:00Z',
        complete: true,
      },
      'user',
    )
  }
  /** Run the Host's assembly, as the agent loop would. */
  const assemble = async (sessionId = 'live'): Promise<string[]> => {
    const listener = listeners.get('system-prompt/assemble')
    if (listener === undefined) throw new Error('no assembly listener registered')
    const result = await (listener as unknown as (
      assembly: { contexts: { name: string; text: string }[] },
      context: { agent?: { id?: string } },
      next: () => Promise<{ contexts: { name: string; text: string }[] }>,
    ) => Promise<{ contexts: { name: string; text: string }[] }>)(
      { contexts: [{ name: 'working-directory', text: 'cwd' }] },
      { agent: { id: sessionId } },
      async () => ({ contexts: [{ name: 'working-directory', text: 'cwd' }] }),
    )
    return result.contexts.map(entry => entry.text)
  }
  return { ctx, rows, discovers, assemble, seed }
}

const view = (overrides: Partial<ProjectContextView>): ProjectContextView => ({
  sessionId: 'live',
  cwd: '/w',
  source: 'single-project',
  status: 'ready',
  projects: [project(A) as never],
  project: project(A) as never,
  projectPath: A,
  ...overrides,
}) as ProjectContextView

describe('the projection (§8.2)', () => {
  it('carries the resolved project, its board and the BOM’s own counts', () => {
    const model = workbenchContextOf(view({}), {
      projectId: 'p1', revision: 4, assemblyQty: 2, componentCount: 3, procurementItemCount: 2, unresolvedCount: 1,
    })
    expect(model.project).toMatchObject({
      status: 'ready',
      name: 'a',
      path: A,
      schematic: '/w/a.kicad_sch',
      activeBoard: '/w/a.kicad_pcb',
      boards: ['/w/a.kicad_pcb'],
    })
    expect(model.bom).toMatchObject({ revision: 4, assemblyQty: 2, componentCount: 3 })
    expect(model.project.discovered).toBeUndefined()
  })

  it('keeps discovery out of a ready projection and lists it when a choice is needed', () => {
    const ambiguous = workbenchContextOf(view({
      status: 'ambiguous',
      reason: 'selectionRequired',
      project: undefined,
      projectPath: undefined,
      projects: [project(A), project(B)] as never,
    }))
    expect(ambiguous.project.status).toBe('ambiguous')
    expect(ambiguous.project.discovered).toEqual([A, B])
    expect(ambiguous.project.boards).toEqual([])
    expect(renderWorkbenchContext(ambiguous)).toContain('Ask the user which one')
  })

  it('tells the model an empty workspace has no project to work on', () => {
    const none = workbenchContextOf(view({ status: 'none', reason: 'noProjects', project: undefined, projectPath: undefined, projects: [] }))
    expect(renderWorkbenchContext(none)).toContain('holds no KiCad project')
  })

  it('names the path a moved project lost, and never substitutes another', () => {
    const moved = workbenchContextOf(view({
      status: 'moved',
      reason: 'projectMoved',
      project: undefined,
      projectPath: undefined,
      rememberedPath: '/old/a.kicad_pro',
      projects: [project(B)] as never,
    }))
    const text = renderWorkbenchContext(moved)
    expect(text).toContain('/old/a.kicad_pro')
    expect(text).toContain('Do not substitute another project')
    expect(text).not.toContain(B)
  })
})

describe('the assembly (§8.3)', () => {
  it('adds one context entry naming the project and the BOM revision', async () => {
    const host1 = host()
    await host1.seed()
    registerAgentContext(host1.ctx as never)
    const entries = await host1.assemble()
    expect(entries).toHaveLength(2)
    expect(entries[0]).toBe('cwd')
    expect(entries[1]).toContain(`Active project: a — ${A}`)
    expect(entries[1]).toContain('BOM: revision 1, 5 set(s), 1 component(s), 1 procurement item(s), 0 unresolved change(s), design extracted 2026-12-01T00:00:00Z')
    await closeBom(host1.ctx)
  })

  it('leaves the assembly alone when the execution has no agent', async () => {
    const host1 = host()
    let listener: ((assembly: unknown, context: unknown, next: () => Promise<unknown>) => Promise<unknown>) | undefined
    registerAgentContext({
      ...host1.ctx,
      on: (_event: string, fn: typeof listener) => { listener = fn },
    } as never)
    const result = await listener?.({ contexts: [{ name: 'working-directory', text: 'cwd' }] }, {}, async () => ({
      contexts: [{ name: 'working-directory', text: 'cwd' }],
    })) as { contexts: unknown[] }
    expect(result.contexts).toEqual([{ name: 'working-directory', text: 'cwd' }])
    await closeBom(host1.ctx)
  })

  it('reports a switch on the next assembly, not after the cache window', async () => {
    const host1 = host({ projects: [A, B] })
    await host1.seed(A)
    await host1.seed(B, ['R1', 'R2', 'R3'])
    registerAgentContext(host1.ctx as never)
    expect((await host1.assemble())[1]).toContain(A)

    // The panel switches project: the very next turn must already describe B.
    await selectProjectContext(host1.ctx as never, { sessionId: 'live', projectPath: B })
    const switched = (await host1.assemble())[1] ?? ''
    expect(switched).toContain(B)
    expect(switched).not.toContain(A)
    expect(switched).toContain('3 component(s)')
    await closeBom(host1.ctx)
  })

  it('reuses one resolution inside the window and resolves again after a write', async () => {
    const host1 = host()
    await host1.seed()
    registerAgentContext(host1.ctx as never)
    await host1.assemble()
    const after = host1.discovers.length
    await host1.assemble()
    expect(host1.discovers.length).toBe(after)

    // A committed BOM write invalidates the memo, so the next turn re-reads.
    await bomStore(host1.ctx as never).read({ projectId: projectKeyOf(A), projectPath: A })
    invalidateAgentContext(host1.ctx, 'live')
    await host1.assemble()
    expect(host1.discovers.length).toBeGreaterThan(after)
    expect(cachedWorkbenchContextText(host1.ctx as never, 'live')).toContain(A)
    await closeBom(host1.ctx)
  })

  it('reuses the same text for two concurrent assemblies', async () => {
    const host1 = host()
    await host1.seed()
    registerAgentContext(host1.ctx as never)
    const [first, second] = await Promise.all([host1.assemble(), host1.assemble()])
    expect(first).toEqual(second)
    // One discovery for the project resolution, not one per assembly.
    expect(host1.discovers.length).toBe(1)
    await closeBom(host1.ctx)
  })

  it('reports an empty BOM as empty instead of inventing counts', async () => {
    const host1 = host()
    const text = await agentWorkbenchContextText(host1.ctx as never, 'live')
    expect(text).toContain('BOM: revision 0, 5 set(s), 0 component(s), 0 procurement item(s)')
    expect(text).not.toContain('design extracted')
    await closeBom(host1.ctx)
  })

  it('explains a Host that cannot resolve a workspace instead of going silent', async () => {
    const host1 = host({ cwd: '' })
    const text = await agentWorkbenchContextText(host1.ctx as never, 'live')
    expect(text).toContain('could not read this conversation’s workspace'.replace('’', "'"))
    expect(text).toContain('workspaceUnavailable')
    await closeBom(host1.ctx)
  })

  it('says a project has no boards rather than leaving the line blank', () => {
    const bare = workbenchContextOf(view({}), undefined)
    const text = renderWorkbenchContext({ ...bare, project: { ...bare.project, boards: [] } })
    expect(text).toContain('Boards: no board files found')
  })
})

describe('what the model is told', () => {
  it('names the tools in the same breath as the state, so it does not have to guess', () => {
    const model: AgentWorkbenchContext = workbenchContextOf(view({}), undefined)
    const text = renderWorkbenchContext(model)
    for (const tool of ['bom_read', 'bom_search', 'bom_apply', 'bom_sync', 'bom_prepare_order', 'bom_submit_order']) {
      expect(text).toContain(tool)
    }
    expect(text).toContain('Omit `project` to act on the active one')
  })
})
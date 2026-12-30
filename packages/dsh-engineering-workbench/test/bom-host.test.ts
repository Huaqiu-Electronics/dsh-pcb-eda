/**
 * The agent half of the BOM host: Session identity, the tools, and project scope.
 *
 * These cover the three things the Model-facing contract depends on and that a
 * live run cannot easily show: that a tool execution's Session is read from the
 * place the Host actually puts it (`exec.agent.id`), that an explicit project path
 * is obeyed or refused rather than quietly swapped for the active one, and that a
 * failed design extraction leaves the persisted BOM readable.
 */

import { describe, expect, it } from 'vitest'
import {
  BOM_EVENTS_ROUTE, bomApply, bomRead, bomStore, bomSync, closeBom, describeBom, registerBom, sessionOfExec,
} from '../src/bom/host'
import { projectKeyOf } from '../src/bom/store'
import { SESSION_TABLE } from '../src/context/store'
import { sessionBindingKey } from '../src/context/binding'
import type { orderToolOutput } from '../../hardware-artifacts/src/order-output'

const A = '/w/a.kicad_pro'
const B = '/w/b.kicad_pro'

/** A Host with discovery, Sessions, storage and a tool registry, all fake. */
function hostContext(options: {
  projects?: string[]
  cwd?: string
  session?: string
  kicad?: boolean
  catalog?: boolean
} = {}) {
  const rows = new Map<string, unknown>()
  const cwd = options.cwd ?? '/w'
  const projects = options.projects ?? [A]
  const registered = new Map<string, {
    name: string
    description: string
    output?: typeof orderToolOutput
    execute(args: unknown, exec: unknown): Promise<unknown>
  }>()
  const warnings: string[] = []
  const disposers: (() => void)[] = []
  const tools = {
    get: (name: string) => (options.catalog === false ? undefined : registered.get(name)),
    register: (tool: { name: string }) => {
      registered.set(tool.name, tool as never)
      return () => { registered.delete(tool.name) }
    },
  }
  /** Every route the plugin registers, so a test can call one as the Host would. */
  const routes = new Map<string, { kind: string; path: string; handler(req: unknown, res: unknown): Promise<void> }>()
  const webServer = {
    register: (route: { path: string } & Record<string, unknown>) => {
      const handler = route.handler as (req: unknown, res: unknown) => Promise<void>
      routes.set(route.path, { kind: String(route.kind), path: route.path, handler })
      return () => { routes.delete(route.path) }
    },
  }
  const ctx = {
    // Cordis exposes a service as a property: `registerTools` reads `ctx.tools`.
    tools,
    webServer,
    get: (name: string) => {
      switch (name) {
        case 'sessions':
          return { get: (id: string) => (id === (options.session ?? 'live') ? { header: { cwd } } : undefined) }
        case 'sessionPersistence':
          return { stat: async (id: string) => (id === (options.session ?? 'live') ? { header: { cwd } } : undefined) }
        case 'workspaceRegistry':
          return { resolveByPath: async (path: string) => (path === cwd ? { id: 'ws-1' } : undefined), list: () => [] }
        case 'hardwareArtifacts':
          return {
            installations: () => ({ kicad: options.kicad === false ? {} : { cli: '/bin/kicad-cli' } }),
            // Discovery answers a named path only when it is a project this
            // workspace holds, which is what makes a typo a refusal, not a project.
            discover: (_cwd: string, explicit?: string) => ({
              cwd,
              projects: (explicit === undefined ? projects : projects.filter(path => path === explicit))
                .map(path => ({ path, name: path.split('/').pop()?.replace(/\.kicad_pro$/u, '') })),
            }),
            placeOrder: async () => ({ orderUrl: 'https://www.hqpcb.com/mycenter/orders/smt/quote?id=99&source=bom&token=secret', status: 'ready', message: 'ok' }),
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
        case 'tools':
          return tools
        case 'webServer':
          return webServer
        default:
          return undefined
      }
    },
    logger: { warn: (message: string) => { warnings.push(message) } },
    effect: (fn: () => unknown) => {
      const dispose = (fn as () => unknown)()
      if (typeof dispose === 'function') disposers.push(dispose as () => void)
      return dispose
    },
    inject: (_deps: string[], callback: (scope: unknown) => unknown) => callback({
      webServer,
      effect: (fn: () => unknown) => fn(),
    }),
    on: () => () => {},
  }
  if (options.catalog !== false) {
    registered.set('search_hqsch_parts', {
      name: 'search_hqsch_parts',
      description: '',
      async execute() {
        return { items: [{ mpn: 'RC0603-10K', manufacturer: { id: 'm1', name: 'Yageo' }, package: '0603' }] }
      },
    })
    registered.set('get_hqsch_supply_chain', {
      name: 'get_hqsch_supply_chain',
      description: '',
      async execute() {
        // The supply-chain call answers one flat offer list, keyed back to the part.
        return [{
          manufacturerId: 'm1', mpn: 'RC0603-10K', vendorName: 'Huaqiu', sku: 'S1', stock: 100, moq: 100,
          priceBreaks: [{ qty: 100, price: 0.01 }],
        }]
      },
    })
  }
  const host = { ctx, rows, registered, routes, warnings, disposers }
  // The panel's store, used the way the panel uses it: a project that has been
  // synchronized once has components, and therefore procurement items.
  const seed = async (path = A): Promise<void> => {
    await bomStore(ctx as never).reconcile(
      { projectId: projectKeyOf(path), projectPath: path },
      {
        components: [
          { attributes: { designator: 'R1', value: '10k', footprint: 'R_0603', description: '', properties: {}, dnp: false, qtyPerAssembly: 1 } },
          { attributes: { designator: 'R2', value: '10k', footprint: 'R_0603', description: '', properties: {}, dnp: false, qtyPerAssembly: 1 } },
        ],
        designFingerprint: 'f1',
        extractedAt: '2026-12-01T00:00:00Z',
        complete: true,
      },
      'user',
    )
  }
  return { ...host, seed }
}

type Host = ReturnType<typeof hostContext>

/** The tool the plugin registered under `name`. */
function toolOf(host: Host, name: string) {
  const tool = host.registered.get(name)
  if (tool === undefined) throw new Error(`no tool ${name}`)
  return tool
}

/**
 * The Host's own rule for a tool result, as `@deepseek-ai/dsh-util-values`
 * enforces it: null, boolean, string, finite numbers (and not `-0`), plain
 * arrays, and plain objects — nothing else, at any depth. Returns a description
 * of the first violation, so the assertion reads as the failure the harness
 * would have raised.
 */
function losslessViolation(value: unknown, path = 'output'): string | undefined {
  if (value === null) return undefined
  if (typeof value === 'boolean' || typeof value === 'string') return undefined
  if (typeof value === 'number') {
    return Number.isFinite(value) && !Object.is(value, -0) ? undefined : `${path} is not a finite number`
  }
  if (typeof value !== 'object') return `${path} is ${typeof value}`
  if (Array.isArray(value)) {
    for (const [index, entry] of value.entries()) {
      const found = losslessViolation(entry, `${path}[${String(index)}]`)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) return `${path} is not a plain object`
  for (const [key, entry] of Object.entries(value)) {
    const found = losslessViolation(entry, `${path}.${key}`)
    if (found !== undefined) return found
  }
  return undefined
}

describe('the tool execution Session (§3.3)', () => {
  it('reads the Session from the Host’s own contract, exec.agent.id', () => {
    // `ToolExecutionInput.agent: Agent` and `Agent.id: SessionId`: the identity is
    // on the caller agent, not on a field of the execution.
    expect(sessionOfExec({ agent: { id: 'session-1' }, signal: new AbortController().signal })).toBe('session-1')
  })

  it('still answers a Host that spells the execution differently, and never an empty id', () => {
    expect(sessionOfExec({ sessionId: 'session-2' })).toBe('session-2')
    expect(sessionOfExec({ session: { id: 'session-3' } })).toBe('session-3')
    expect(sessionOfExec({ context: { sessionId: 'session-4' } })).toBe('session-4')
    expect(sessionOfExec({ agent: { id: '  ' }, sessionId: 'session-5' })).toBe('session-5')
    expect(sessionOfExec({ agent: {} })).toBeUndefined()
    expect(sessionOfExec(undefined)).toBeUndefined()
  })

  it('resolves the active project through a tool call that carries only the agent', async () => {
    const host = hostContext()
    await host.seed()
    registerBom(host.ctx as never)
    // No `project` argument: the tool must get the project from the Session. Before
    // the fix this threw "A session or a project path is required" for every call.
    const answer = await toolOf(host, 'bom_read').execute({}, { agent: { id: 'live' } }) as { projectPath: string, revision: number }
    expect(answer.projectPath).toBe(A)
    expect(answer.revision).toBe(1)
    await closeBom(host.ctx)
  })

  it('refuses an execution with no Session instead of guessing a workspace', async () => {
    const host = hostContext()
    registerBom(host.ctx as never)
    await expect(toolOf(host, 'bom_read').execute({}, {})).rejects.toMatchObject({ code: 'invalid' })
    await closeBom(host.ctx)
  })
})

describe('the agent tools', () => {
  it('registers one tool per job, including the synchronizer', async () => {
    const host = hostContext()
    registerBom(host.ctx as never)
    const names = [...host.registered.keys()].filter(name => name.startsWith('bom_')).sort()
    expect(names).toEqual(['bom_apply', 'bom_prepare_order', 'bom_read', 'bom_search', 'bom_submit_order', 'bom_sync'])
    await closeBom(host.ctx)
  })

  it('keeps the PCBA reference in the tool result and resolves the login on open', async () => {
    const host = hostContext()
    await host.seed()
    registerBom(host.ctx as never)
    const submit = toolOf(host, 'bom_submit_order')
    expect(submit.description).toContain('include the exact orderUrl')
    const { output } = submit
    if (!output) throw new Error('Missing order output')
    const store = bomStore(host.ctx as never)
    const snapshot = await store.prepareOrder({ projectId: projectKeyOf(A), projectPath: A }, { board: '/w/a.kicad_pcb' },
      { positions: async () => [] })
    const args = { snapshotId: snapshot.snapshotId }
    const value = await submit.execute(args, { agent: { id: 'live' } })
    expect(value).toMatchObject({ orderUrl: 'https://www.hqpcb.com/mycenter/orders/smt/quote?id=99&source=bom' })
    expect(output.render(args, value)[0]?.text).not.toContain('secret')
    expect(output).not.toHaveProperty('presentationMeta')
    await closeBom(host.ctx)
  })

  it('stamps an agent write as the agent, through the tool the model calls', async () => {
    const host = hostContext()
    await host.seed()
    registerBom(host.ctx as never)
    const read = await toolOf(host, 'bom_read').execute({}, { agent: { id: 'live' } }) as { revision: number }
    const item = (await bomRead(host.ctx as never, { session: 'live' })).document.procurementItems[0]
    if (item === undefined) throw new Error('the project has no procurement item')
    await toolOf(host, 'bom_apply').execute({
      baseRevision: read.revision,
      operations: [{ kind: 'setNote', procurementItemId: item.procurementItemId, note: 'agent note' }],
    }, { agent: { id: 'live' } })
    const after = await bomRead(host.ctx as never, { session: 'live' })
    expect(after.document.procurementItems[0]?.updatedBy).toBe('agent')
    expect(after.document.procurementItems[0]?.note).toBe('agent note')
    await closeBom(host.ctx)
  })

  it('records catalogue candidates the agent found on the item, as the agent', async () => {
    const host = hostContext()
    await host.seed()
    registerBom(host.ctx as never)
    const before = await bomRead(host.ctx as never, { session: 'live' })
    const item = before.document.procurementItems[0]
    if (item === undefined) throw new Error('the project has no procurement item')
    const answer = await toolOf(host, 'bom_search').execute(
      { procurementItemId: item.procurementItemId },
      { agent: { id: 'live' } },
    ) as { candidates: { mpn: string }[], revision: number }
    expect(answer.candidates.map(candidate => candidate.mpn)).toEqual(['RC0603-10K'])
    expect(answer.revision).toBe(before.document.revision + 1)
    // An offer carries optional vendor fields and price breaks: the whole answer
    // still has to survive the Host's JSON check.
    expect(losslessViolation(answer)).toBeUndefined()
    const after = await bomRead(host.ctx as never, { session: 'live' })
    expect(after.document.procurementItems[0]?.updatedBy).toBe('agent')
    expect(after.document.procurementItems[0]?.candidates.map(candidate => candidate.mpn)).toEqual(['RC0603-10K'])
    await closeBom(host.ctx)
  })

  it('reports a stale revision with the current one, so the agent can retry', async () => {
    const host = hostContext()
    await host.seed()
    registerBom(host.ctx as never)
    const before = await bomRead(host.ctx as never, { session: 'live' })
    const item = before.document.procurementItems[0]
    if (item === undefined) throw new Error('the project has no procurement item')
    await expect(toolOf(host, 'bom_apply').execute({
      baseRevision: 99,
      operations: [{ kind: 'setNote', procurementItemId: item.procurementItemId, note: 'stale' }],
    }, { agent: { id: 'live' } })).rejects.toMatchObject({ current: { revision: before.document.revision } })
    await closeBom(host.ctx)
  })
})

describe('project scope (§7)', () => {
  it('reports a design extraction failure without closing the BOM', async () => {
    const host = hostContext({ kicad: false })
    await host.seed()
    registerBom(host.ctx as never)
    // KiCad is not configured: the adapter refuses, and the failure is reported.
    await expect(bomSync(host.ctx as never, { session: 'live' }))
      .rejects.toThrow(/Configure KiCad/u)
    // The stored document is still there, readable and editable.
    const payload = await bomRead(host.ctx as never, { session: 'live' })
    expect(payload.document.projectPath).toBe(A)
    await closeBom(host.ctx)
  })

  it('uses an explicit project path that this Session can open', async () => {
    const host = hostContext({ projects: [A, B] })
    await host.seed(A)
    await host.seed(B)
    host.rows.set(`${SESSION_TABLE}:${sessionBindingKey('live')}`, {
      sessionId: 'live', projectPath: A, selectedAt: 1,
    })
    const payload = await bomRead(host.ctx as never, { session: 'live', project: B })
    expect(payload.document.projectPath).toBe(B)
    // The active project is untouched by reading another one.
    expect((await bomRead(host.ctx as never, { session: 'live' })).document.projectPath).toBe(A)
    await closeBom(host.ctx)
  })

  it('refuses an explicit project path it cannot open instead of falling back', async () => {
    const host = hostContext()
    host.rows.set(`${SESSION_TABLE}:${sessionBindingKey('live')}`, {
      sessionId: 'live', projectPath: A, selectedAt: 1,
    })
    await expect(bomRead(host.ctx as never, { session: 'live', project: '/w/nope.kicad_pro' }))
      .rejects.toMatchObject({ code: 'not-found' })
    // The trap this guards: a typo must never read, edit, or order project A while
    // the caller believes it named something else.
    await closeBom(host.ctx)
  })

  it('resolves a bare project path with no Session at all, and refuses a bad one', async () => {
    const host = hostContext({ projects: [A, B] })
    const payload = await bomRead(host.ctx as never, { project: B })
    expect(payload.document.projectPath).toBe(B)
    await expect(bomRead(host.ctx as never, { project: '/w/nope.kicad_pro' }))
      .rejects.toMatchObject({ code: 'not-found' })
    await closeBom(host.ctx)
  })
})

describe('the agent-facing projection', () => {
  it('describes rows, decisions and unresolved changes without the whole document', async () => {
    const host = hostContext()
    await host.seed()
    const payload = await bomRead(host.ctx as never, { session: 'live' })
    const described = describeBom(payload.document, payload.groups) as {
      revision: number
      rows: { procurementItemId: string, designators: string[], requiredQty: number, status: string }[]
    }
    expect(described.revision).toBe(payload.document.revision)
    expect(described.rows).toHaveLength(payload.document.procurementItems.length)
    for (const row of described.rows) {
      expect(row.procurementItemId).not.toBe('')
      expect(row.designators).toEqual(expect.any(Array))
      expect(typeof row.requiredQty).toBe('number')
      expect(row.status).toBe('Unquoted')
    }
    await closeBom(host.ctx)
  })

  it('returns lossless JSON from every reading tool, empty BOM or not', async () => {
    // `dsh-tools` re-serializes a tool result before it reaches the transcript and
    // refuses anything JSON cannot carry losslessly — an object property whose
    // value is `undefined` is the failure a fresh, never-synced project produced
    // ("value is not lossless JSON"), and the agent saw nothing at all.
    const empty = hostContext()
    registerBom(empty.ctx as never)
    const bare = await toolOf(empty, 'bom_read').execute({}, { agent: { id: 'live' } })
    expect(losslessViolation(bare)).toBeUndefined()
    // The same holds once the optional fields have values: a synchronized project
    // with a note and a confirmed purchase.
    const filled = hostContext()
    await filled.seed()
    registerBom(filled.ctx as never)
    const read = await toolOf(filled, 'bom_read').execute({}, { agent: { id: 'live' } }) as {
      revision: number
      rows: { procurementItemId: string }[]
    }
    const item = read.rows[0]
    if (item === undefined) throw new Error('the project has no BOM row')
    await toolOf(filled, 'bom_apply').execute({
      baseRevision: read.revision,
      operations: [
        { kind: 'setNote', procurementItemId: item.procurementItemId, note: 'checked' },
        {
          kind: 'setPurchase',
          procurementItemId: item.procurementItemId,
          purchase: { mpn: 'RC0603-10K', manufacturer: 'Yageo', manufacturerId: 'm1', unitPrice: 0.01 },
        },
      ],
    }, { agent: { id: 'live' } })
    const applied = await toolOf(filled, 'bom_apply').execute({
      baseRevision: read.revision + 1,
      operations: [{ kind: 'setNote', procurementItemId: item.procurementItemId, note: 'checked again' }],
    }, { agent: { id: 'live' } })
    expect(losslessViolation(applied)).toBeUndefined()
    await closeBom(empty.ctx)
    await closeBom(filled.ctx)
  })

  it('tells the agent the id may be stale, not just that it is missing', async () => {
    const host = hostContext()
    await host.seed()
    registerBom(host.ctx as never)
    const read = await toolOf(host, 'bom_read').execute({}, { agent: { id: 'live' } }) as { revision: number }
    // An id from before the design was re-read: the batch must name the way out.
    await expect(toolOf(host, 'bom_apply').execute({
      baseRevision: read.revision,
      operations: [{ kind: 'setNote', procurementItemId: 'p_gone', note: 'x' }],
    }, { agent: { id: 'live' } })).rejects.toThrow(/No procurement item p_gone at revision \d+\. Item ids change[^]*call bom_read/u)
    await closeBom(host.ctx)
  })

  it('applies a batch in order through one revision-checked write', async () => {
    const host = hostContext()
    await host.seed()
    const before = await bomRead(host.ctx as never, { session: 'live' })
    const item = before.document.procurementItems[0]
    if (item === undefined) throw new Error('the project has no procurement item')
    const payload = await bomApply(host.ctx as never, {
      session: 'live',
      baseRevision: before.document.revision,
      actor: 'agent',
      operations: [
        { kind: 'setAssemblyQty', value: 7 },
        { kind: 'setNote', procurementItemId: item.procurementItemId, note: 'checked' },
      ],
    })
    expect(payload.document.assemblyQty).toBe(7)
    expect(payload.document.revision).toBe(before.document.revision + 1)
    expect(payload.document.procurementItems[0]?.note).toBe('checked')
    await closeBom(host.ctx)
  })
})

/**
 * The panel follows the agent.
 *
 * A write by either actor commits through the one store, and the store announces it;
 * the panel read only at mount, so an agent's edit stayed invisible until a manual
 * refresh — the whole point of the stream below.
 */
describe('commits the panel can follow', () => {
  /** A response that stays open, recorded the way `res` would deliver it. */
  function openStream() {
    const frames: string[] = []
    const listeners = new Map<string, () => void>()
    const headers: Record<string, string> = {}
    const res = {
      statusCode: 0,
      destroyed: false,
      setHeader(name: string, value: string) { headers[name] = value },
      writeHead(status: number, extra?: Record<string, string>) {
        this.statusCode = status
        Object.assign(headers, extra ?? {})
      },
      write(chunk: string) { frames.push(chunk); return true },
      end() {},
      setTimeout() {},
      on(event: string, listener: () => void) { listeners.set(event, listener) },
    }
    return { res, frames, headers, listeners }
  }

  it('announces each committed revision to a store subscriber', async () => {
    const host = hostContext()
    await host.seed()
    const seen: { projectPath: string; revision: number }[] = []
    const store = bomStore(host.ctx as never)
    const stop = store.subscribeCommits(commit => { seen.push({ ...commit }) })

    const before = await bomRead(host.ctx as never, { session: 'live' })
    await bomApply(host.ctx as never, { session: 'live', baseRevision: before.document.revision, operations: [{ kind: 'setAssemblyQty', value: 9 }] })
    expect(seen).toEqual([{ projectPath: A, revision: before.document.revision + 1 }])

    // Unsubscribing is what a closed panel does; it must stop hearing commits.
    stop()
    await bomApply(host.ctx as never, { session: 'live', baseRevision: before.document.revision + 1, operations: [{ kind: 'setAssemblyQty', value: 11 }] })
    expect(seen).toHaveLength(1)
    await closeBom(host.ctx)
  })

  it('streams a commit as an event and stops when the panel closes', async () => {
    const host = hostContext()
    await host.seed()
    registerBom(host.ctx as never)
    const route = host.routes.get(BOM_EVENTS_ROUTE)
    if (route === undefined) throw new Error('the events route was not registered')
    const { res, frames, headers, listeners } = openStream()

    await route.handler({ method: 'GET', headers: { host: 'localhost:5173' } }, res)
    expect(res.statusCode).toBe(200)
    expect(headers['Content-Type']).toContain('text/event-stream')
    expect(frames.join('')).toContain(': ready')

    const before = await bomRead(host.ctx as never, { session: 'live' })
    await bomApply(host.ctx as never, { session: 'live', baseRevision: before.document.revision, operations: [{ kind: 'setAssemblyQty', value: 6 }] })
    const streamed = frames.join('')
    expect(streamed).toContain('event: bom-commit')
    expect(streamed).toContain(`"revision":${String(before.document.revision + 1)}`)
    expect(streamed).toContain(A)

    // The panel closing the tab must not leave the store holding a dead listener.
    listeners.get('close')?.()
    const afterClose = frames.length
    await bomApply(host.ctx as never, { session: 'live', baseRevision: before.document.revision + 1, operations: [{ kind: 'setAssemblyQty', value: 4 }] })
    expect(frames).toHaveLength(afterClose)
    await closeBom(host.ctx)
  })

  it('refuses the stream from another origin, like the write route', async () => {
    const host = hostContext()
    registerBom(host.ctx as never)
    const route = host.routes.get(BOM_EVENTS_ROUTE)
    if (route === undefined) throw new Error('the events route was not registered')
    const { res } = openStream()
    await route.handler({ method: 'GET', headers: { host: 'evil.example' } }, res)
    expect(res.statusCode).toBe(403)
    await closeBom(host.ctx)
  })
})

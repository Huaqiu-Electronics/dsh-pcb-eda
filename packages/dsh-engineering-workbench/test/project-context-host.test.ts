/**
 * The Host half's own contracts: the two stored records of the package's
 * project-context domain (§2.2, §2.3, §9.4, §9.6).
 *
 * The resolver tests cover the rules; these cover the store the rules depend on —
 * a malformed row must read as absent instead of as a wrong project, and a write
 * chain must not let an earlier write land last.
 */

import { describe, expect, it, vi } from 'vitest'
import { sessionBindingKey, sessionProjectRecordSchema } from '../src/context/binding'
import {
  browseProjectContext, closeContext, locateProjectContext, readProjectContext, selectProjectContext,
} from '../src/context/host'
import {
  ProjectContextStore, SESSION_TABLE, WORKSPACE_TABLE, type ProjectContextDomain, type StorageFacility,
} from '../src/context/store'

describe('the Session binding record (§2.2, §9.6)', () => {
  it('accepts a selection the resolver wrote and rejects a hand-edited one', () => {
    expect(sessionProjectRecordSchema.safeParse({
      sessionId: 'session-1', projectPath: '/w/a.kicad_pro', projectPathRelativeToCwd: 'a.kicad_pro', selectedAt: 10,
    }).success).toBe(true)
    expect(sessionProjectRecordSchema.safeParse({ sessionId: 'session-1', projectPath: '', selectedAt: 10 }).success).toBe(false)
    expect(sessionProjectRecordSchema.safeParse({ projectPath: '/w/a.kicad_pro', selectedAt: 10 }).success).toBe(false)
  })

  it('keys a Session by a path-safe digest, never by the raw id', () => {
    // A Session id arrives from a client; the per-record medium turns keys into
    // path segments, so the key must be hex and must not leak the id.
    expect(sessionBindingKey('session-0a4ff6ab-96cf')).toMatch(/^[a-f0-9]{64}$/u)
    expect(sessionBindingKey('session-0a4ff6ab-96cf')).toBe(sessionBindingKey('session-0a4ff6ab-96cf'))
    expect(sessionBindingKey('a/b')).not.toContain('/')
  })
})

describe('the project-context store (§2.2, §4.1)', () => {
  const selection = { projectPath: '/w/a.kicad_pro', selectedAt: 1 }

  it('round-trips a binding and refuses a row that belongs to another Session', async () => {
    const domain = new SlowDomain()
    const store = new ProjectContextStore(() => ({ open: async () => domain }), vi.fn())
    await store.ready()
    expect(await store.setSession('s', selection)).toBe('persisted')
    expect(store.session('s')).toEqual({ ...selection, sessionId: 's' })

    // A row stored under this key whose own sessionId disagrees is not applied:
    // the panel must show nothing rather than another Session's project.
    const warn = vi.fn()
    const skewed = new ProjectContextStore(() => ({ open: async () => domain }), warn)
    await skewed.ready()
    domain.rows.set(`${SESSION_TABLE}:${sessionBindingKey('t')}`, { ...selection, sessionId: 'someone-else' })
    expect(skewed.session('t')).toBeUndefined()
    expect(warn).toHaveBeenCalledOnce()
  })

  it('reads a malformed row as no binding instead of failing the panel', async () => {
    const domain = new SlowDomain()
    domain.rows.set(`${SESSION_TABLE}:${sessionBindingKey('s')}`, { projectPath: '' })
    const warn = vi.fn()
    const store = new ProjectContextStore(() => ({ open: async () => domain }), warn)
    await store.ready()
    expect(store.session('s')).toBeUndefined()
    expect(warn).toHaveBeenCalledOnce()
  })

  it('reports an unavailable store instead of pretending the write landed', async () => {
    const warn = vi.fn()
    const store = new ProjectContextStore(() => undefined, warn)
    expect(store.session('s')).toBeUndefined()
    expect(await store.setSession('s', selection)).toBe('unavailable')
    expect(warn).toHaveBeenCalledOnce()
  })
})


/** A domain whose `put` can be delayed per call, to expose write ordering. */
class SlowDomain implements ProjectContextDomain {
  /** One flat map; the row key carries its table, as the real medium's path does. */
  readonly rows = new Map<string, unknown>()
  readonly puts: { table: string; key: string; value: unknown }[] = []
  closed = false
  constructor(private readonly delays: number[] = []) {}

  table(name: string) {
    return {
      get: (key: string) => this.rows.get(`${name}:${key}`),
      put: async (key: string, value: unknown) => {
        const delay = this.delays[this.puts.length] ?? 0
        this.puts.push({ table: name, key, value })
        await new Promise(resolve => setTimeout(resolve, delay))
        this.rows.set(`${name}:${key}`, value)
      },
    }
  }

  async close() {
    this.closed = true
  }
}

const record = (workspaceId: string, path: string) => ({
  workspaceId, lastActiveProjectPath: path, updatedAt: 1,
})

describe('the workspace default record (§2.3, §9.4)', () => {
  it('keeps the last write for a workspace even when an earlier one is slower', async () => {
    // 第一笔写入比第二笔慢：没有串行化时它会最后落地，把新的覆盖回旧的。
    const domain = new SlowDomain([30, 1])
    const store = new ProjectContextStore(() => ({ open: async () => domain }), vi.fn())
    await store.ready()
    await Promise.all([
      store.setWorkspace(record('ws', '/w/a.kicad_pro')),
      store.setWorkspace(record('ws', '/w/b.kicad_pro')),
    ])
    expect(domain.rows.get(`${WORKSPACE_TABLE}:ws`)).toMatchObject({ lastActiveProjectPath: '/w/b.kicad_pro' })
  })

  it('reads one workspace’s record and ignores one that does not validate', async () => {
    const domain = new SlowDomain()
    domain.rows.set(`${WORKSPACE_TABLE}:ws-a`, record('ws-a', '/w/a.kicad_pro'))
    domain.rows.set(`${WORKSPACE_TABLE}:ws-b`, { workspaceId: 'ws-b', lastActiveProjectPath: '' })
    const warn = vi.fn()
    const store = new ProjectContextStore(() => ({ open: async () => domain }), warn)
    await store.ready()
    expect(store.workspace('ws-a')).toMatchObject({ lastActiveProjectPath: '/w/a.kicad_pro' })
    expect(store.workspace('ws-b')).toBeUndefined()
    expect(store.workspace('ws-c')).toBeUndefined()
    expect(warn).toHaveBeenCalledOnce()
  })

  it('degrades to a reported failure when the Host has no storage', async () => {
    const warn = vi.fn()
    const store = new ProjectContextStore(() => undefined, warn)
    expect(store.workspace('ws')).toBeUndefined()
    expect(await store.setWorkspace(record('ws', '/w/a.kicad_pro'))).toBe('unavailable')
    expect(warn).toHaveBeenCalledOnce()
  })

  it('opens the domain once, however many reads and writes arrive', async () => {
    const domain = new SlowDomain()
    const open = vi.fn(async () => domain as ProjectContextDomain)
    const facility: StorageFacility = { open }
    const store = new ProjectContextStore(() => facility, vi.fn())
    void store.workspace('ws')
    await store.ready()
    await store.setWorkspace(record('ws', '/w/a.kicad_pro'))
    expect(open).toHaveBeenCalledOnce()
    await store.close()
    expect(domain.closed).toBe(true)
  })
})

/**
 * The route glue, with the Host replaced by fakes.
 *
 * This is the layer the HTTP routes call: it resolves the Session's root, its
 * workspace identity, and the package's own storage domain. Faking the services
 * keeps it honest about *which* service each answer comes from — the part a live
 * server would hide until it broke.
 */
function hostContext(options: { live?: boolean; projects?: string[]; storage?: boolean } = {}) {
  const rows = new Map<string, unknown>()
  const opened: string[] = []
  const warnings: string[] = []
  const project = (path: string) => ({ path, name: path.split('/').pop()?.replace(/\.kicad_pro$/u, '') })
  const cwd = '/w'
  const ctx = {
    get: (name: string) => {
      switch (name) {
        case 'sessions':
          return { get: (id: string) => (options.live === false ? undefined : id === 'live' ? { header: { cwd } } : undefined) }
        case 'sessionPersistence':
          // Only the workspace root is asked of it now; the binding is not in the log.
          return { stat: async () => ({ header: { cwd } }) }
        case 'workspaceRegistry':
          return { resolveByPath: async (path: string) => (path === cwd ? { id: 'ws-1' } : undefined), list: () => [] }
        case 'hardwareArtifacts':
          return { discover: () => ({ cwd, projects: (options.projects ?? ['/w/a.kicad_pro']).map(project) }) }
        case 'storageDomain':
          if (options.storage === false) return undefined
          return {
            open: async (spec: { name: string }) => {
              opened.push(spec.name)
              return {
                table: (table: string) => ({
                  get: (key: string) => rows.get(`${table}:${key}`),
                  put: async (key: string, value: unknown) => { rows.set(`${table}:${key}`, value) },
                }),
                close: async () => {},
              }
            },
          }
        default:
          return undefined
      }
    },
    logger: { warn: (message: string) => { warnings.push(message) } },
  }
  return { ctx, rows, opened, warnings }
}

describe('the route glue (§8.4)', () => {
  it('resolves a Session’s own root, stores the binding, and stores the workspace default', async () => {
    const host = hostContext()
    const view = await readProjectContext(host.ctx, { sessionId: 'live' })
    expect(view).toMatchObject({ status: 'ready', source: 'single-project', workspaceId: 'ws-1', projectPath: '/w/a.kicad_pro' })
    expect(host.rows.get(`${SESSION_TABLE}:${sessionBindingKey('live')}`)).toMatchObject({
      sessionId: 'live',
      projectPath: '/w/a.kicad_pro',
      projectPathRelativeToCwd: 'a.kicad_pro',
    })
    expect(host.rows.get(`${WORKSPACE_TABLE}:ws-1`)).toMatchObject({ lastActiveProjectPath: '/w/a.kicad_pro' })
    await closeContext(host.ctx)
  })

  it('opens the project-context domain once for the whole mounted plugin', async () => {
    const host = hostContext()
    await readProjectContext(host.ctx, { sessionId: 'live' })
    await readProjectContext(host.ctx, { sessionId: 'live' })
    expect(host.opened).toEqual(['engineering_project_context'])
    await closeContext(host.ctx)
  })

  it('records the binding for a Session this process has not opened', async () => {
    // The record is the plugin's own, so recording no longer needs a live Session
    // object — the case the previous session-log write could not serve.
    const host = hostContext({ live: false })
    const view = await readProjectContext(host.ctx, { sessionId: 'stored' })
    expect(view).toMatchObject({ status: 'ready', projectPath: '/w/a.kicad_pro' })
    expect(view.warnings).toBeUndefined()
    expect(host.rows.get(`${SESSION_TABLE}:${sessionBindingKey('stored')}`)).toMatchObject({ sessionId: 'stored' })
    expect(host.warnings).toEqual([])
    await closeContext(host.ctx)
  })

  it('fails an explicit selection loudly when the Host has no storage', async () => {
    const host = hostContext({ storage: false })
    await expect(selectProjectContext(host.ctx, { sessionId: 'live', projectPath: '/w/a.kicad_pro' }))
      .rejects.toMatchObject({ code: 'not-persisted', status: 503 })
    await closeContext(host.ctx)
  })

  it('restores a stored binding for a Session this process has not opened', async () => {
    const host = hostContext({ live: false, projects: ['/w/a.kicad_pro', '/w/b.kicad_pro'] })
    host.rows.set(`${SESSION_TABLE}:${sessionBindingKey('restored')}`, {
      sessionId: 'restored', projectPath: '/w/b.kicad_pro', selectedAt: 1,
    })
    const view = await readProjectContext(host.ctx, { sessionId: 'restored' })
    expect(view).toMatchObject({ status: 'ready', source: 'session', projectPath: '/w/b.kicad_pro' })
    await closeContext(host.ctx)
  })

  it('refuses an explicit selection the workspace does not hold, and Locate without a picker', async () => {
    const host = hostContext()
    await expect(selectProjectContext(host.ctx, { sessionId: 'live', projectPath: '/w/nope.kicad_pro' }))
      .rejects.toMatchObject({ code: 'unknown-project', status: 404 })
    await expect(locateProjectContext(host.ctx, { sessionId: 'live' }))
      .rejects.toMatchObject({ code: 'no-picker', status: 503 })
    await closeContext(host.ctx)
  })
})

/**
 * The OS file-explorer entrypoint. A picker is injected rather than spawned, so
 * these cover the contract around the native dialog — filter, cancellation,
 * validation and binding — without opening a real window.
 */
describe('the OS file explorer entrypoint', () => {
  it('asks for a filtered .kicad_pro dialog and binds the picked file', async () => {
    const host = hostContext({ projects: ['/w/a.kicad_pro', '/elsewhere/board.kicad_pro'] })
    const chooser = vi.fn(async () => ({ kind: 'picked' as const, path: '/elsewhere/board.kicad_pro', mechanism: 'test' }))
    const view = await browseProjectContext(host.ctx, { sessionId: 'live' }, chooser)
    expect(view).toMatchObject({ status: 'ready', source: 'session', projectPath: '/elsewhere/board.kicad_pro' })
    expect(host.rows.get(`${SESSION_TABLE}:${sessionBindingKey('live')}`)).toMatchObject({
      projectPath: '/elsewhere/board.kicad_pro',
    })
    expect(chooser).toHaveBeenCalledOnce()
    const [request, internals] = chooser.mock.calls[0] as unknown as [{ title: string; filters: unknown; initialDirectory: string }, { signal: AbortSignal }]
    expect(request.title).toContain('KiCad')
    expect(request.filters).toEqual([{ name: 'KiCad Project (*.kicad_pro)', patterns: ['*.kicad_pro'] }])
    expect(request.initialDirectory).toBe('/w')
    expect(internals.signal).toBeInstanceOf(AbortSignal)
    await closeContext(host.ctx)
  })

  it('reports a cancel instead of silently keeping the previous project', async () => {
    const host = hostContext()
    const chooser = vi.fn(async () => ({ kind: 'cancelled' as const, mechanism: 'test' }))
    await expect(browseProjectContext(host.ctx, { sessionId: 'live' }, chooser))
      .rejects.toMatchObject({ code: 'cancelled', status: 409 })
    await closeContext(host.ctx)
  })

  it('refuses a picked file that is not a KiCad project', async () => {
    const host = hostContext()
    const chooser = vi.fn(async () => ({ kind: 'picked' as const, path: '/elsewhere/notes.txt', mechanism: 'test' }))
    await expect(browseProjectContext(host.ctx, { sessionId: 'live' }, chooser))
      .rejects.toMatchObject({ code: 'invalid-project', status: 400 })
    await closeContext(host.ctx)
  })

  it('falls back to the Host directory chooser when no file dialog exists', async () => {
    const host = hostContext({ projects: ['/w/dir/only.kicad_pro'] })
    const ctx = {
      ...host.ctx,
      get: (name: string) => name === 'directoryPicker'
        ? { capability: () => ({ kind: 'native', pick: async () => '/w/dir' }) }
        : host.ctx.get(name),
    }
    const chooser = vi.fn(async () => ({ kind: 'unsupported' as const, message: 'no dialog' }))
    const view = await browseProjectContext(ctx, { sessionId: 'live' }, chooser)
    expect(view).toMatchObject({ status: 'ready', projectPath: '/w/dir/only.kicad_pro' })
    await closeContext(ctx)
  })
})

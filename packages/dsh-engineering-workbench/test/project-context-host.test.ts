/**
 * The Host half's own contracts: event folding, the log port, and the
 * workspace preference domain (§2.3, §9.4, §9.6).
 *
 * The resolver tests cover the rules; these cover the two adapters the rules
 * depend on — a malformed log entry must not erase a valid binding, and a
 * preference write chain must not let an earlier write land last.
 */

import { describe, expect, it, vi } from 'vitest'
import { foldProjectBinding, sessionLogPort, type LoggedEvent } from '../src/context/events'
import { closeContext, locateProjectContext, readProjectContext, selectProjectContext } from '../src/context/host'
import { WorkspacePreferenceStore, type PreferenceDomain, type StorageFacility } from '../src/context/preference'

const event = (seq: number, data: unknown): LoggedEvent => ({ type: 'engineering/project-selected', seq, data })

describe('folding the session binding (§2.2, §9.6)', () => {
  it('takes the latest valid selection and ignores unrelated events', () => {
    const events: LoggedEvent[] = [
      { type: 'turn/start', seq: 0, data: {} },
      event(1, { projectPath: '/w/a.kicad_pro', selectedAt: 10 }),
      { type: 'turn/end', seq: 2 },
      event(3, { projectPath: '/w/b.kicad_pro', projectPathRelativeToCwd: 'b.kicad_pro', selectedAt: 20 }),
    ]
    expect(foldProjectBinding(events)).toEqual({
      projectPath: '/w/b.kicad_pro', projectPathRelativeToCwd: 'b.kicad_pro', selectedAt: 20, seq: 3,
    })
  })

  it('skips a malformed payload instead of losing the binding it cannot replace', () => {
    const warn = vi.fn()
    const events = [event(1, { projectPath: '/w/a.kicad_pro', selectedAt: 10 }), event(4, { projectPath: '' })]
    expect(foldProjectBinding(events, warn)).toMatchObject({ projectPath: '/w/a.kicad_pro', seq: 1 })
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('seq 4'))
  })

  it('answers nothing for a session that never selected', () => {
    expect(foldProjectBinding([{ type: 'turn/start', seq: 0 }])).toBeUndefined()
  })
})

describe('the session log port (§2.2, §4.1)', () => {
  const selecting = { projectPath: '/w/a.kicad_pro', selectedAt: 1 }
  const stored = (events: unknown[], close = vi.fn(async () => {})) => ({
    open: async () => ({ read: async () => ({ events }), close }),
  })

  it('reads the durable log and appends through the live Session', async () => {
    const append = vi.fn()
    const close = vi.fn(async () => {})
    const port = sessionLogPort({
      get: (name: string) => name === 'sessionPersistence'
        ? stored([event(1, selecting)], close)
        : { get: () => ({ append }) },
    })
    expect(await port.events('s')).toEqual([event(1, selecting)])
    // A read handle is released; a leaked handle would pile up per panel mount.
    expect(close).toHaveBeenCalledOnce()
    port.append('s', selecting)
    expect(append).toHaveBeenCalledExactlyOnceWith('engineering/project-selected', selecting)
  })

  it('answers for a Session this process has not opened', async () => {
    // Restoring the wrong project because of a mount order would defeat the feature.
    const port = sessionLogPort({
      get: (name: string) => name === 'sessionPersistence'
        ? stored([event(1, selecting)])
        : { get: () => undefined },
    })
    expect(await port.events('cold')).toEqual([event(1, selecting)])
  })

  it('treats an unreadable stored log as no binding, but still refuses the append', async () => {
    const port = sessionLogPort({
      get: (name: string) => name === 'sessionPersistence'
        ? { open: async () => { throw new Error('not found') } }
        : { get: () => undefined },
    })
    expect(await port.events('gone')).toBeUndefined()
    // §4.1: a selection that cannot be recorded must fail loudly, not silently.
    expect(() => port.append('gone', selecting)).toThrow(/not open/u)
  })
})

/** A domain whose `put` can be delayed per call, to expose write ordering. */
class SlowDomain implements PreferenceDomain {
  readonly rows = new Map<string, unknown>()
  readonly puts: { key: string; value: unknown }[] = []
  closed = false
  constructor(private readonly delays: number[] = []) {}

  table() {
    return {
      get: (key: string) => this.rows.get(key),
      put: async (key: string, value: unknown) => {
        const delay = this.delays[this.puts.length] ?? 0
        this.puts.push({ key, value })
        await new Promise(resolve => setTimeout(resolve, delay))
        this.rows.set(key, value)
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

describe('the workspace preference store (§2.3, §9.4)', () => {
  it('keeps the last write for a workspace even when an earlier one is slower', async () => {
    // 第一笔写入比第二笔慢：没有串行化时它会最后落地，把新的覆盖回旧的。
    const domain = new SlowDomain([30, 1])
    const store = new WorkspacePreferenceStore(() => ({ open: async () => domain }), vi.fn())
    await store.ready()
    await Promise.all([
      store.set(record('ws', '/w/a.kicad_pro')),
      store.set(record('ws', '/w/b.kicad_pro')),
    ])
    expect(domain.rows.get('ws')).toMatchObject({ lastActiveProjectPath: '/w/b.kicad_pro' })
  })

  it('reads one workspace’s record and ignores one that does not validate', async () => {
    const domain = new SlowDomain()
    domain.rows.set('ws-a', record('ws-a', '/w/a.kicad_pro'))
    domain.rows.set('ws-b', { workspaceId: 'ws-b', lastActiveProjectPath: '' })
    const warn = vi.fn()
    const store = new WorkspacePreferenceStore(() => ({ open: async () => domain }), warn)
    await store.ready()
    expect(store.get('ws-a')).toMatchObject({ lastActiveProjectPath: '/w/a.kicad_pro' })
    expect(store.get('ws-b')).toBeUndefined()
    expect(store.get('ws-c')).toBeUndefined()
    expect(warn).toHaveBeenCalledOnce()
  })

  it('degrades to a reported failure when the Host has no storage', async () => {
    const warn = vi.fn()
    const store = new WorkspacePreferenceStore(() => undefined, warn)
    expect(store.get('ws')).toBeUndefined()
    expect(await store.set(record('ws', '/w/a.kicad_pro'))).toBe('unavailable')
    expect(warn).toHaveBeenCalledOnce()
  })

  it('opens the domain once, however many reads and writes arrive', async () => {
    const domain = new SlowDomain()
    const open = vi.fn(async () => domain as PreferenceDomain)
    const facility: StorageFacility = { open }
    const store = new WorkspacePreferenceStore(() => facility, vi.fn())
    void store.get('ws')
    await store.ready()
    await store.set(record('ws', '/w/a.kicad_pro'))
    expect(open).toHaveBeenCalledOnce()
    await store.close()
    expect(domain.closed).toBe(true)
  })
})

/**
 * The route glue, with the Host replaced by fakes.
 *
 * This is the layer the HTTP routes call: it resolves the Session's root, its
 * workspace identity, the Session log and the preference domain. Faking the
 * services keeps it honest about *which* service each answer comes from — the
 * part a live server would hide until it broke.
 */
function hostContext(options: { live?: boolean; projects?: string[] } = {}) {
  const appended: { type: string; data: unknown }[] = []
  const rows = new Map<string, unknown>()
  const opened: string[] = []
  const warnings: string[] = []
  const project = (path: string) => ({ path, name: path.split('/').pop()?.replace(/\.kicad_pro$/u, '') })
  const cwd = '/w'
  const session = {
    header: { cwd },
    append: (type: string, data: unknown) => { appended.push({ type, data }) },
  }
  const ctx = {
    get: (name: string) => {
      switch (name) {
        case 'sessions':
          return { get: (id: string) => (options.live === false ? undefined : id === 'live' ? session : undefined) }
        case 'sessionPersistence':
          return {
            stat: async () => ({ header: { cwd } }),
            open: async (id: string) => ({
              read: async () => ({ events: id === 'restored'
                ? [event(1, { projectPath: '/w/b.kicad_pro', selectedAt: 1 })]
                : [] }),
              close: async () => {},
            }),
          }
        case 'workspaceRegistry':
          return { resolveByPath: async (path: string) => (path === cwd ? { id: 'ws-1' } : undefined), list: () => [] }
        case 'hardwareArtifacts':
          return { discover: () => ({ cwd, projects: (options.projects ?? ['/w/a.kicad_pro']).map(project) }) }
        case 'storageDomain':
          return {
            open: async (spec: { name: string }) => {
              opened.push(spec.name)
              return {
                table: () => ({ get: (key: string) => rows.get(key), put: async (key: string, value: unknown) => { rows.set(key, value) } }),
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
  return { ctx, appended, rows, opened, warnings }
}

describe('the route glue (§8.4)', () => {
  it('resolves a Session’s own root, records the selection, and stores the workspace default', async () => {
    const host = hostContext()
    const view = await readProjectContext(host.ctx, { sessionId: 'live' })
    expect(view).toMatchObject({ status: 'ready', source: 'single-project', workspaceId: 'ws-1', projectPath: '/w/a.kicad_pro' })
    expect(host.appended).toEqual([{
      type: 'engineering/project-selected',
      data: { projectPath: '/w/a.kicad_pro', projectPathRelativeToCwd: 'a.kicad_pro', selectedAt: expect.any(Number) },
    }])
    expect(host.rows.get('ws-1')).toMatchObject({ lastActiveProjectPath: '/w/a.kicad_pro' })
    await closeContext(host.ctx)
  })

  it('opens the preference domain once for the whole mounted plugin', async () => {
    const host = hostContext()
    await readProjectContext(host.ctx, { sessionId: 'live' })
    await readProjectContext(host.ctx, { sessionId: 'live' })
    expect(host.opened).toEqual(['engineering_project_context'])
    await closeContext(host.ctx)
  })

  it('falls back to the session header when the Session is not open, and still answers', async () => {
    const host = hostContext({ live: false })
    const view = await readProjectContext(host.ctx, { sessionId: 'stored' })
    expect(view).toMatchObject({ status: 'ready', projectPath: '/w/a.kicad_pro' })
    // Nothing could be recorded, and the panel is told instead of being lied to.
    expect(view.warnings?.[0]).toContain('could not be recorded')
    expect(host.appended).toEqual([])
    await closeContext(host.ctx)
  })

  it('restores a stored binding for a Session this process has not opened', async () => {
    const host = hostContext({ live: false, projects: ['/w/a.kicad_pro', '/w/b.kicad_pro'] })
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

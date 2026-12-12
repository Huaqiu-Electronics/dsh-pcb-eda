/**
 * The project-context rules of `docs/tasks/workspace-and-session-project-context.md`
 * (§3, §4.1, §5, §9, §11), tested against the resolver alone.
 *
 * Everything the resolver touches outside itself is injected, so these tests
 * need no filesystem, no Session log and no storage backend: a "world" is a
 * discovered project list, one stored preference per workspace, and the
 * bindings each Session's log would fold to.
 */

import { describe, expect, it } from 'vitest'
import type { WorkspaceProjectRecord } from '../src/context/contract'
import type { ProjectBinding, ProjectSelectedPayload } from '../src/context/events'
import {
  ProjectContextError, resolveProjectContext, validationScope,
  type DiscoveredProject, type DiscoveryLike, type ProjectContextDeps,
} from '../src/context/resolve'

const SESSION_A = 'session-a'
const SESSION_B = 'session-b'
const NOW = 1_700_000_000_000

interface WorldOptions {
  cwd?: string
  /** `undefined` = unowned Session (§3.4); `null` = the lookup throws. */
  workspaceId?: string | undefined | null
  projects?: string[]
  /** Projects discovery can confirm when asked for one path explicitly. */
  outside?: string[]
  binding?: { sessionId?: string; payload: ProjectSelectedPayload }
  preference?: WorkspaceProjectRecord
  failAppend?: boolean
  failPreference?: boolean
  discoveryFails?: boolean
  /** A path-specific discovery that fails — an unreadable project (§5.3). */
  confirmFails?: boolean
}

interface World {
  cwd: string
  deps: ProjectContextDeps
  appended: { sessionId: string; payload: ProjectSelectedPayload }[]
  writes: WorkspaceProjectRecord[]
  scopes: string[]
  logs: string[]
  bindings: Map<string, ProjectSelectedPayload>
  preferences: Map<string, WorkspaceProjectRecord>
}

function project(path: string): DiscoveredProject {
  const name = (path.split('/').pop() ?? path).replace(/\.kicad_pro$/u, '')
  return { path, name }
}

function world(options: WorldOptions = {}): World {
  const cwd = options.cwd ?? '/work/alpha'
  const workspaceId = options.workspaceId === null ? undefined : options.workspaceId ?? 'ws-alpha'
  const found = options.projects ?? []
  const outside = options.outside ?? ['/elsewhere/other.kicad_pro']
  const appended: World['appended'] = []
  const writes: WorkspaceProjectRecord[] = []
  const scopes: string[] = []
  const logs: string[] = []
  const bindings = new Map<string, ProjectSelectedPayload>()
  const preferences = new Map<string, WorkspaceProjectRecord>()
  if (options.binding !== undefined) bindings.set(options.binding.sessionId ?? SESSION_A, options.binding.payload)
  if (options.preference !== undefined) preferences.set(options.preference.workspaceId, options.preference)

  const deps: ProjectContextDeps = {
    now: () => NOW,
    async workspaceIdOf() {
      if (options.workspaceId === null) throw new Error('workspace registry is unavailable')
      return workspaceId
    },
    async discover(root: string, scope: string, explicitProject?: string): Promise<DiscoveryLike> {
      scopes.push(scope)
      if (options.discoveryFails === true) throw new Error('the workspace walk failed')
      if (explicitProject !== undefined) {
        if (options.confirmFails === true) throw new Error('EACCES')
        const known = found.includes(explicitProject) || outside.includes(explicitProject)
        return { cwd: root, projects: known ? [project(explicitProject)] : [] }
      }
      return { cwd: root, projects: found.map(project) }
    },
    async readBinding(sessionId): Promise<ProjectBinding | undefined> {
      const stored = bindings.get(sessionId)
      return stored === undefined ? undefined : { ...stored, seq: 1 }
    },
    async appendBinding(sessionId, payload) {
      if (options.failAppend === true) throw new Error('the session log is closed')
      appended.push({ sessionId, payload })
      bindings.set(sessionId, payload)
    },
    async readPreference(id) {
      return id === undefined ? undefined : preferences.get(id)
    },
    async writePreference(record) {
      if (options.failPreference === true) return 'unavailable'
      writes.push(record)
      preferences.set(record.workspaceId, record)
      return 'persisted'
    },
    log: message => { logs.push(message) },
  }

  return { cwd, deps, appended, writes, scopes, logs, bindings, preferences }
}

const resolve = (w: World, sessionId = SESSION_A, cwd?: string, explicitProject?: string) =>
  resolveProjectContext(w.deps, {
    sessionId,
    cwd: cwd ?? w.cwd,
    ...(explicitProject === undefined ? {} : { explicitProject }),
  })

describe('resolving a Session in a workspace (§3, §11.1–§11.3)', () => {
  it('auto-selects the only project and records both the binding and the default', async () => {
    const w = world({ projects: ['/work/alpha/main.kicad_pro'] })
    const view = await resolve(w)
    expect(view).toMatchObject({
      sessionId: SESSION_A, status: 'ready', source: 'single-project',
      projectPath: '/work/alpha/main.kicad_pro', projectPathRelativeToCwd: 'main.kicad_pro',
      workspaceId: 'ws-alpha',
    })
    expect(view.project).toMatchObject({ path: '/work/alpha/main.kicad_pro' })
    expect(w.appended).toEqual([{
      sessionId: SESSION_A,
      payload: { projectPath: '/work/alpha/main.kicad_pro', projectPathRelativeToCwd: 'main.kicad_pro', selectedAt: NOW },
    }])
    expect(w.writes).toEqual([{
      workspaceId: 'ws-alpha',
      lastActiveProjectPath: '/work/alpha/main.kicad_pro',
      lastActiveProjectPathRelativeToWorkspace: 'main.kicad_pro',
      updatedAt: NOW,
    }])
  })

  it('requires an explicit selection when several projects exist', async () => {
    const w = world({ projects: ['/work/alpha/a.kicad_pro', '/work/alpha/b.kicad_pro'] })
    const view = await resolve(w)
    expect(view).toMatchObject({ status: 'ambiguous', reason: 'selectionRequired', source: 'none' })
    expect(view.projectPath).toBeUndefined()
    expect(w.appended).toEqual([])
    expect(w.writes).toEqual([])
  })

  it('reports an empty workspace without inventing a project', async () => {
    const w = world({ projects: [] })
    expect(await resolve(w)).toMatchObject({ status: 'none', reason: 'noProjects', projects: [] })
    expect(w.appended).toEqual([])
  })

  it('reports an unreadable workspace as unavailable, and persists nothing', async () => {
    const failed = world({ projects: ['/work/alpha/a.kicad_pro'], discoveryFails: true })
    expect(await resolve(failed)).toMatchObject({ status: 'unavailable', reason: 'discoveryFailed' })
    expect(failed.appended).toEqual([])

    const noRoot = world({ cwd: '' })
    expect(await resolve(noRoot, SESSION_A, '')).toMatchObject({ status: 'unavailable', reason: 'workspaceUnavailable' })
  })
})

describe('workspace defaults are defaults only (§3.2, §11.4–§11.5, §11.17)', () => {
  const preference = (workspaceId: string, path: string, relative?: string): WorkspaceProjectRecord => ({
    workspaceId, lastActiveProjectPath: path, updatedAt: NOW - 1,
    ...(relative === undefined ? {} : { lastActiveProjectPathRelativeToWorkspace: relative }),
  })

  it('lets a new workspace inherit nothing from another workspace', async () => {
    const w = world({
      cwd: '/work/beta', workspaceId: 'ws-beta',
      projects: ['/work/beta/own.kicad_pro'],
      preference: preference('ws-alpha', '/work/beta/own.kicad_pro'),
    })
    const view = await resolve(w)
    // A's record names this very path, so only the workspace id can prove the
    // answer came from beta's own (absent) default rather than from A's.
    expect(view).toMatchObject({ status: 'ready', source: 'single-project', projectPath: '/work/beta/own.kicad_pro' })
    expect(w.writes.map(record => record.workspaceId)).toEqual(['ws-beta'])
  })

  it('gives a new Session in an existing workspace that workspace’s last-active project', async () => {
    const w = world({
      projects: ['/work/alpha/a.kicad_pro', '/work/alpha/b.kicad_pro'],
      preference: preference('ws-alpha', '/work/alpha/b.kicad_pro', 'b.kicad_pro'),
    })
    const view = await resolve(w)
    expect(view).toMatchObject({ status: 'ready', source: 'workspace', projectPath: '/work/alpha/b.kicad_pro' })
    // §3.2: an automatically selected project still becomes the Session's own
    // binding, so the next restore does not depend on the default again.
    expect(w.appended.map(entry => entry.payload.projectPath)).toEqual(['/work/alpha/b.kicad_pro'])
  })

  it('never lets a stale default override a valid Session binding', async () => {
    const w = world({
      projects: ['/work/alpha/a.kicad_pro', '/work/alpha/b.kicad_pro'],
      binding: { payload: { projectPath: '/work/alpha/a.kicad_pro', selectedAt: NOW - 5 } },
      preference: preference('ws-alpha', '/work/alpha/b.kicad_pro'),
    })
    const view = await resolve(w)
    expect(view).toMatchObject({ status: 'ready', source: 'session', projectPath: '/work/alpha/a.kicad_pro' })
    expect(w.appended).toEqual([])
    expect(w.writes).toEqual([])
  })

  it('works when the workspace identity is unavailable (§3.4)', async () => {
    const w = world({
      workspaceId: null,
      projects: ['/work/alpha/a.kicad_pro'],
      binding: { payload: { projectPath: '/work/alpha/a.kicad_pro', selectedAt: NOW - 5 } },
    })
    const view = await resolve(w)
    expect(view).toMatchObject({ status: 'ready', source: 'session' })
    expect(view.workspaceId).toBeUndefined()
    // No workspace, no preference read or write — but the binding still records.
    expect(w.writes).toEqual([])
    expect(w.appended).toEqual([])
    expect(w.logs.join('\n')).toContain('workspace identity')
  })
})

describe('sessions stay independent (§2.2, §11.6–§11.10)', () => {
  it('keeps two Sessions on two projects and moves only the default they follow', async () => {
    const w = world({ projects: ['/work/alpha/a.kicad_pro', '/work/alpha/b.kicad_pro'] })
    await resolve(w, SESSION_A, '/work/alpha', '/work/alpha/a.kicad_pro')
    await resolve(w, SESSION_B, '/work/alpha', '/work/alpha/b.kicad_pro')

    expect(w.bindings.get(SESSION_A)?.projectPath).toBe('/work/alpha/a.kicad_pro')
    expect(w.bindings.get(SESSION_B)?.projectPath).toBe('/work/alpha/b.kicad_pro')
    expect((await resolve(w, SESSION_A)).projectPath).toBe('/work/alpha/a.kicad_pro')
    expect((await resolve(w, SESSION_B)).projectPath).toBe('/work/alpha/b.kicad_pro')
    expect(w.writes.map(record => record.lastActiveProjectPath)).toEqual([
      '/work/alpha/a.kicad_pro', '/work/alpha/b.kicad_pro',
    ])
  })

  it('restores each Session from its own binding after a restart, not from the default', async () => {
    // The default still points at B; A must come back as A (§3.1 example).
    const w = world({
      projects: ['/work/alpha/a.kicad_pro', '/work/alpha/b.kicad_pro'],
      binding: { sessionId: SESSION_A, payload: { projectPath: '/work/alpha/a.kicad_pro', selectedAt: NOW - 9 } },
      preference: {
        workspaceId: 'ws-alpha', lastActiveProjectPath: '/work/alpha/b.kicad_pro', updatedAt: NOW - 1,
      },
    })
    expect(await resolve(w, SESSION_A)).toMatchObject({ status: 'ready', source: 'session', projectPath: '/work/alpha/a.kicad_pro' })
    expect(await resolve(w, SESSION_B)).toMatchObject({ status: 'ready', source: 'workspace', projectPath: '/work/alpha/b.kicad_pro' })
  })

  it('changes only the Session that selected, and moves the default with it', async () => {
    const w = world({
      projects: ['/work/alpha/a.kicad_pro', '/work/alpha/b.kicad_pro', '/work/alpha/c.kicad_pro'],
      binding: { sessionId: SESSION_A, payload: { projectPath: '/work/alpha/a.kicad_pro', selectedAt: NOW - 9 } },
    })
    await resolve(w, SESSION_B, '/work/alpha', '/work/alpha/b.kicad_pro')
    await resolve(w, SESSION_A, '/work/alpha', '/work/alpha/c.kicad_pro')

    expect(w.bindings.get(SESSION_A)?.projectPath).toBe('/work/alpha/c.kicad_pro')
    expect(w.bindings.get(SESSION_B)?.projectPath).toBe('/work/alpha/b.kicad_pro')
    expect(w.writes.at(-1)?.lastActiveProjectPath).toBe('/work/alpha/c.kicad_pro')
  })

  it('refuses an explicit selection that is not a project this workspace can open', async () => {
    const w = world({ projects: ['/work/alpha/a.kicad_pro'], outside: ['/elsewhere/other.kicad_pro'] })
    await expect(resolve(w, SESSION_A, '/work/alpha', '/work/alpha/notes.txt'))
      .rejects.toBeInstanceOf(ProjectContextError)
    await expect(resolve(w, SESSION_A, '/work/alpha', '/work/alpha/notes.txt'))
      .rejects.toMatchObject({ code: 'unknown-project', status: 404 })
    expect(w.appended).toEqual([])
  })
})

describe('a stored project that no longer resolves (§5, §11.11–§11.16, §11.18)', () => {
  it('reports a deleted project as missing and selects nothing else', async () => {
    const w = world({
      projects: ['/work/alpha/other.kicad_pro'],
      binding: { payload: { projectPath: '/work/alpha/gone.kicad_pro', selectedAt: NOW - 9 } },
    })
    const view = await resolve(w)
    expect(view).toMatchObject({
      status: 'missing', reason: 'projectNotFound', source: 'session',
      rememberedPath: '/work/alpha/gone.kicad_pro',
    })
    // §11.18: the single remaining project is not substituted, and the default
    // is not overwritten with it.
    expect(view.projectPath).toBeUndefined()
    expect(view.project).toBeUndefined()
    expect(view.projects).toHaveLength(1)
    expect(w.appended).toEqual([])
    expect(w.writes).toEqual([])
  })

  it('recovers a project that moved inside the workspace through the relative path', async () => {
    const w = world({
      cwd: '/work/alpha-v2',
      projects: ['/work/alpha-v2/board/main.kicad_pro'],
      binding: {
        payload: {
          projectPath: '/work/alpha/board/main.kicad_pro',
          projectPathRelativeToCwd: 'board/main.kicad_pro',
          selectedAt: NOW - 9,
        },
      },
    })
    const view = await resolve(w)
    expect(view).toMatchObject({
      status: 'ready', source: 'session', recovered: true,
      projectPath: '/work/alpha-v2/board/main.kicad_pro',
    })
    // §5.2.4: the recovered canonical path is persisted.
    expect(w.appended.at(-1)?.payload).toMatchObject({
      projectPath: '/work/alpha-v2/board/main.kicad_pro',
      projectPathRelativeToCwd: 'board/main.kicad_pro',
    })
  })

  it('keeps a located project that lives outside the workspace', async () => {
    const w = world({
      projects: ['/work/alpha/a.kicad_pro'],
      outside: ['/elsewhere/shared.kicad_pro'],
      binding: { payload: { projectPath: '/elsewhere/shared.kicad_pro', selectedAt: NOW - 9 } },
    })
    const view = await resolve(w)
    expect(view).toMatchObject({ status: 'ready', source: 'session', projectPath: '/elsewhere/shared.kicad_pro' })
    // Validating a remembered path must not overwrite the list the panel shows.
    expect(w.scopes.at(-1)).toBe(validationScope(SESSION_A))
    expect(view.projects.map(entry => entry.path)).toEqual(['/work/alpha/a.kicad_pro'])
  })

  it('does not substitute a project that moved outside the workspace', async () => {
    const w = world({
      projects: ['/work/alpha/other.kicad_pro'],
      outside: [],
      binding: { payload: { projectPath: '/work/alpha/board/main.kicad_pro', selectedAt: NOW - 9 } },
    })
    expect(await resolve(w)).toMatchObject({
      status: 'missing', rememberedPath: '/work/alpha/board/main.kicad_pro',
    })
    expect(w.appended).toEqual([])
  })

  it('reports a renamed project directory as moved, without adopting the new path', async () => {
    const w = world({
      projects: ['/work/alpha/new-name/main.kicad_pro'],
      binding: { payload: { projectPath: '/work/alpha/old-name/main.kicad_pro', selectedAt: NOW - 9 } },
    })
    const view = await resolve(w)
    expect(view).toMatchObject({ status: 'moved', reason: 'projectMoved', rememberedPath: '/work/alpha/old-name/main.kicad_pro' })
    expect(view.projectPath).toBeUndefined()
    expect(w.appended).toEqual([])
  })

  it('keeps the binding when the project cannot be read at all', async () => {
    const w = world({
      projects: [],
      confirmFails: true,
      binding: { payload: { projectPath: '/work/alpha/locked/main.kicad_pro', selectedAt: NOW - 9 } },
    })
    expect(await resolve(w)).toMatchObject({
      status: 'missing', source: 'session', rememberedPath: '/work/alpha/locked/main.kicad_pro',
    })
    expect(w.logs).toEqual([])
  })

  it('compares Windows paths case-insensitively (§5.4)', async () => {
    const w = world({
      cwd: 'C:/Work/Alpha',
      projects: ['c:/work/alpha/Main.kicad_pro'],
      binding: { payload: { projectPath: 'C:\\Work\\Alpha\\Main.kicad_pro', selectedAt: NOW - 9 } },
    })
    expect(await resolve(w, SESSION_A, 'C:/Work/Alpha')).toMatchObject({
      status: 'ready', projectPath: 'c:/work/alpha/Main.kicad_pro',
    })
  })
})

describe('failed writes (§4.1, §9, §11.19)', () => {
  it('refuses an explicit selection the Session could not record, keeping the old project', async () => {
    const w = world({
      projects: ['/work/alpha/a.kicad_pro', '/work/alpha/b.kicad_pro'],
      binding: { payload: { projectPath: '/work/alpha/a.kicad_pro', selectedAt: NOW - 9 } },
      failAppend: true,
    })
    await expect(resolve(w, SESSION_A, '/work/alpha', '/work/alpha/b.kicad_pro'))
      .rejects.toMatchObject({ code: 'not-persisted', status: 503 })
    expect(w.bindings.get(SESSION_A)?.projectPath).toBe('/work/alpha/a.kicad_pro')
    expect(w.writes).toEqual([])
    expect(await resolve(w)).toMatchObject({ status: 'ready', projectPath: '/work/alpha/a.kicad_pro' })
  })

  it('still resolves an automatic pick whose recording failed, and says so', async () => {
    const w = world({ projects: ['/work/alpha/a.kicad_pro'], failAppend: true, failPreference: true })
    const view = await resolve(w)
    expect(view).toMatchObject({ status: 'ready', projectPath: '/work/alpha/a.kicad_pro' })
    expect(view.warnings).toEqual([
      'the project selection could not be recorded: the session log is closed',
      'the workspace project default was not updated',
    ])
  })

  it('keeps the Session binding authoritative when only the default failed', async () => {
    const w = world({
      projects: ['/work/alpha/a.kicad_pro', '/work/alpha/b.kicad_pro'],
      failPreference: true,
    })
    const view = await resolve(w, SESSION_A, '/work/alpha', '/work/alpha/b.kicad_pro')
    expect(view).toMatchObject({ status: 'ready', projectPath: '/work/alpha/b.kicad_pro' })
    expect(view.warnings).toEqual(['the workspace project default was not updated'])
    expect(w.bindings.get(SESSION_A)?.projectPath).toBe('/work/alpha/b.kicad_pro')
  })
})

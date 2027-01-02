import { expect, it, vi } from 'vitest'
import descriptor from '@deepseek-ai/dsh-api-workspace-files/remote'
import { documentWorkspaceScope, parseFileAddress, sessionWorkspaceScope, workspaceFilesFor, workspaceReaderFor, type WorkspaceFilesWire } from '../src/workspace-files'

function wire() {
  const list = vi.fn<WorkspaceFilesWire['list']>(async (id, location) => {
    expect(() => descriptor.methods['workspaceFiles/list'].input({ strict: true }).create().parse({ workspaceFileScopeId: id, location })).not.toThrow()
    return { ok: true, value: { path: '', entries: [], truncated: false } }
  })
  const readBytes = vi.fn<WorkspaceFilesWire['readBytes']>(async (id, location, options) => {
    expect(() => descriptor.methods['workspaceFiles/readBytes'].input({ strict: true }).create().parse({ workspaceFileScopeId: id, location, options })).not.toThrow()
    return { ok: true, value: { absolutePath: location.path, version: 'v', offset: 0, data: new Uint8Array([1]), eof: true } }
  })
  return { list, readBytes }
}

it.each(['C:\\Projects\\board', '/projects/board', '\\\\server\\share\\board'])('converts both list and byte calls using SDK types on %s', async cwd => {
  const remote = wire()
  const scope = { sessionId: 's', cwd, hostId: 'host-a' }
  const reader = workspaceFilesFor(remote, scope)
  const signal = new AbortController().signal
  await reader.list('s', '.', signal)
  await reader.readBytes('s', 'models/part.step', {}, signal)
  expect(remote.list).toHaveBeenCalledWith('s', { path: cwd, hostId: 'host-a' }, signal)
  expect(remote.readBytes.mock.calls[0]?.[1].path.replaceAll('\\', '/')).toBe(`${cwd.replaceAll('\\', '/')}/models/part.step`)
  expect(remote.readBytes.mock.calls[0]?.[1].hostId).toBe('host-a')
  scope.cwd = '/changed'
  scope.hostId = 'host-b'
  await reader.list('s', '.', signal)
  expect(remote.list).toHaveBeenLastCalledWith('s', { path: cwd, hostId: 'host-a' }, signal)
})

it('preserves baseFile-relative requests, and rejects invalid coordinates before dispatch', async () => {
  const remote = wire()
  const reader = workspaceReaderFor(remote, { sessionId: 's', cwd: '/project', hostId: 'host' })
  const signal = new AbortController().signal
  const options = { baseFile: '/project/models/part.obj', range: { offset: 0, length: 1 } }
  expect(await reader.readBytes('s', '../part.mtl', options, signal)).toMatchObject({ ok: true })
  expect(remote.readBytes).toHaveBeenCalledWith('s', { path: '../part.mtl', hostId: 'host' }, options, signal)
  expect(await reader.readBytes('s', '/project/a.mtl', options, signal)).toMatchObject({ ok: false })
  expect(await reader.readBytes('s', 'a.mtl', { baseFile: 'relative.obj' }, signal)).toMatchObject({ ok: false })
  expect(await reader.readBytes('another', 'a.mtl', {}, signal)).toMatchObject({ ok: false })
  expect(await workspaceReaderFor(remote, undefined).readBytes('s', '/project/a.mtl', {}, signal)).toMatchObject({ ok: false })
  expect(remote.readBytes).toHaveBeenCalledTimes(1)
})

it('derives a retained session scope and keeps document host identity when the active execution host changes', async () => {
  const session = { executionWorkingDirectory: () => '/remote/project', projections: { faceOf: () => ({ getSnapshot: () => ({ id: 'active', cwd: '/remote/project' }) }) } }
  const sessions = { binding: vi.fn((id: string) => id === 's' ? { session } : undefined) }
  const active = sessionWorkspaceScope(sessions, 's')
  expect(active).toEqual({ sessionId: 's', cwd: '/remote/project', hostId: 'active' })
  expect(sessionWorkspaceScope(sessions, 'other')).toBeUndefined()
  const scope = documentWorkspaceScope('s', 'dsh-resource://file/session/s//other/project/part.obj?host=original', active)
  expect(scope).toEqual({ sessionId: 's', cwd: undefined, hostId: 'original' })
  const remote = wire()
  const reader = workspaceReaderFor(remote, scope)
  await reader.readBytes('s', '/other/project/part.mtl', {})
  expect(remote.readBytes).toHaveBeenCalledWith('s', { path: '/other/project/part.mtl', hostId: 'original' }, {}, undefined)
  expect(await reader.readBytes('s', 'part.mtl', {})).toMatchObject({ ok: false })
  expect(documentWorkspaceScope('s', 'dsh-resource://file/session/other/x', active)).toBeUndefined()
  expect(parseFileAddress('dsh-resource://file/absolute/C:/My%20Project/part.obj')?.path).toBe('C:/My Project/part.obj')
  expect(parseFileAddress('dsh-resource://file/absolute//server/share/a.gltf')?.path).toBe('//server/share/a.gltf')
})

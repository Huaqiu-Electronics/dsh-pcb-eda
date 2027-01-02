// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import remoteDescriptor from '@deepseek-ai/dsh-api-workspace-files/remote'
import { Mechanical, scan } from '../src/Mechanical'
import { withWorkspaceModels, workspaceModelsFor, type WorkspaceFilesWire } from '../src/workspace-files'
import { loadInstallations } from '../../dsh-hardware-ui/src/client/transport'

vi.mock('../../dsh-hardware-ui/src/client/document/step', () => ({
  MAX_STEP_BYTES: 32 * 1024 * 1024,
  mountStepDocument: vi.fn(async () => ({ fit: vi.fn(), dispose: vi.fn() })),
}))
vi.mock('../../dsh-hardware-ui/src/client/document/model', () => ({
  MODEL_EXTENSIONS: ['stl'],
  mountModelDocument: vi.fn(async () => ({ fit: vi.fn(), dispose: vi.fn() })),
}))
vi.mock('../../dsh-hardware-ui/src/client/transport', () => ({ loadInstallations: vi.fn(), openArtifact: vi.fn(), messageOf: String }))
afterEach(() => { cleanup(); vi.clearAllMocks() })

/** Validate against the actual RC.2 generated Gateway schema, not a permissive
 * mock which accepts either the old string or the new object. */
function wire(root: string) {
  const assertLocation = (method: 'workspaceFiles/list' | 'workspaceFiles/readBytes', location: unknown) => {
    const schema = remoteDescriptor.methods[method].input({strict: true}).create()
    expect(() => schema.parse({workspaceFileScopeId: 's1', location, ...(method.endsWith('readBytes') ? {options: {}} : {})})).not.toThrow()
  }
  const list = vi.fn<WorkspaceFilesWire['list']>(async (_session, location) => {
    assertLocation('workspaceFiles/list', location)
    const normalized = location.path.replace(/\\/g, '/')
    const absolute = root.replace(/\\/g, '/')
    if (normalized === absolute) return { ok: true, value: { path: '', entries: [{ name: 'mechanical', type: 'directory' }], truncated: false } }
    expect(normalized).toBe(`${absolute}/mechanical`)
    return { ok: true, value: { path: 'mechanical', entries: [{ name: 'bracket.step', type: 'file', size: 3 }], truncated: false } }
  })
  const readBytes = vi.fn<WorkspaceFilesWire['readBytes']>(async (_session, location) => {
    assertLocation('workspaceFiles/readBytes', location)
    return { ok: true, value: { absolutePath: location.path, version: 'fixture', bytes: 3, offset: 0, data: new Uint8Array([1, 2, 3]), eof: true } }
  })
  return { list, readBytes }
}

it('the real RC.2 list codec rejects the former bare string', () => {
  const schema = remoteDescriptor.methods['workspaceFiles/list'].input({strict: true}).create()
  expect(() => schema.parse({workspaceFileScopeId: 's1', location: '.'})).toThrow()
})

it.each(['C:\\Users\\Ethan\\board', '/home/eda/board'])('lists and reads within the selected workspace %s', async cwd => {
  const remote = wire(cwd)
  const files = workspaceModelsFor(remote, { sessionId: 's1', cwd })
  const signal = new AbortController().signal
  const catalog = await scan(files, 's1', undefined, signal)
  expect(catalog.models).toEqual([{ path: 'mechanical/bracket.step', name: 'bracket.step', size: 3 }])
  expect(remote.list).toHaveBeenNthCalledWith(1, 's1', { path: cwd }, signal)
  const model = catalog.models[0]!
  await files.readBytes('s1', model.path, {}, signal)
  const actual = remote.readBytes.mock.calls[0]![1]
  expect(actual.path.replace(/\\/g, '/')).toBe(`${cwd.replace(/\\/g, '/')}/mechanical/bracket.step`)
  expect(actual).not.toHaveProperty('hostId')
  expect(remote.readBytes).toHaveBeenCalledWith('s1', actual, {}, signal)
})

it('passes the authorized execution host, refuses absent workspace or another session', async () => {
  const remote = wire('/remote/project')
  const files = workspaceModelsFor(remote, { sessionId: 's1', cwd: '/remote/project', hostId: 'host-1' })
  const signal = new AbortController().signal
  await files.list('s1', '.', signal)
  expect(remote.list).toHaveBeenCalledWith('s1', { path: '/remote/project', hostId: 'host-1' }, signal)
  expect(await files.readBytes('s2', 'bracket.step', {}, signal)).toMatchObject({ ok: false })
  expect(await workspaceModelsFor(remote, { sessionId: 's1' }).list('s1', '.', signal)).toMatchObject({ ok: false })
  expect(remote.readBytes).not.toHaveBeenCalled()
  expect(remote.list).toHaveBeenCalledTimes(1)
})

it('the actual Mech body lists and previews after a workspace switch with the new typed location', async () => {
  vi.mocked(loadInstallations).mockResolvedValue({})
  const Body = withWorkspaceModels(Mechanical)
  const first = wire('C:\\board-a')
  const second = wire('C:\\board-b')
  const props = (cwd: string, workspaceFiles: WorkspaceFilesWire) => ({
    sessionId: 's1', workspaceFiles,
    useProjection: (key: string) => key === 'workingDirectory' ? cwd : undefined,
    useSessions: () => 'C:\\original-board',
  })
  const { rerender } = render(<Body {...props('C:\\board-a', first)}/>)
  await screen.findByRole('option', { name: 'bracket.step' })
  await waitFor(() => expect(first.readBytes).toHaveBeenCalled())
  rerender(<Body {...props('C:\\board-b', second)}/>)
  await waitFor(() => expect(second.readBytes).toHaveBeenCalled())
  expect(second.list).toHaveBeenNthCalledWith(1, 's1', { path: 'C:\\board-b' }, expect.any(AbortSignal))
  expect(second.readBytes.mock.calls[0]![1].path.replace(/\\/g, '/')).toBe('C:/board-b/mechanical/bracket.step')
})

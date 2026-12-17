/**
 * The browser half of the OS file-explorer entrypoint: one POST to the Host's
 * browse route, and the failure vocabulary the picker can show to a person.
 */
import { afterEach, expect, it, vi } from 'vitest'
import type { ProjectContextView } from '../src/context/contract'
import { browseProject } from '../src/context/transport'

afterEach(() => vi.unstubAllGlobals())

const ready: ProjectContextView = {
  sessionId: 's', cwd: '/lab', source: 'session', status: 'ready', projects: [],
  projectPath: '/lab/beta.kicad_pro',
} as ProjectContextView

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json' },
})

it('posts the session and workspace root to the browse route', async () => {
  const fetchMock = vi.fn(async () => reply(ready))
  vi.stubGlobal('fetch', fetchMock)
  expect(await browseProject('s', '/lab')).toEqual(ready)
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
  expect(url).toBe('/api/v1/engineering-workbench/project-context/browse')
  expect(init.method).toBe('POST')
  expect(JSON.parse(String(init.body))).toEqual({ session: 's', cwd: '/lab' })
})

it('keeps a structured failure code and uses our sentence for it', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => reply({ error: 'host prose', code: 'cancelled' }, 409)))
  await expect(browseProject('s')).rejects.toMatchObject({
    code: 'cancelled', message: '未选择工程位置。',
  })
})

it('names a picked non-project file in the active locale', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => reply({ error: 'host prose', code: 'invalid-project' }, 400)))
  await expect(browseProject('s')).rejects.toMatchObject({
    code: 'invalid-project', message: '所选文件不是 KiCad 工程文件。',
  })
})

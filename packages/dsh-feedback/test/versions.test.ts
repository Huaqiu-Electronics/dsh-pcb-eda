import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { appendFeedbackVersions, createFeedbackVersionResolver } from '../src/versions.js'

const directories: string[] = []
afterEach(() => { for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true }) })
it.each([
  ['web', null], ['hq-eda', '华秋版本：3.2.1'], ['kicad', 'KiCad版本：9.0.5'], ['desktop', '桌面端版本：1.2.3'],
] as const)('appends only the applicable client version for %s', (environment, expected) => {
  const text = appendFeedbackVersions('**问题**', environment, { dshVersion: '0.2.2', pluginSetVersion: '0.9.6', clientVersion: expected?.split('：')[1] })
  expect(text).toContain('**问题**\n\nDSH版本：0.2.2\n插件集版本：0.9.6')
  if (expected) expect(text.endsWith(expected)).toBe(true)
  else expect(text.split('\n')).toHaveLength(4)
  expect(text.match(/(华秋版本|KiCad版本|桌面端版本)/g)?.length ?? 0).toBe(environment === 'web' ? 0 : 1)
})
it('uses unknown for unavailable versions, including title-only feedback', () => {
  expect(appendFeedbackVersions('', 'desktop', {})).toBe('DSH版本：未知\n插件集版本：未知\n桌面端版本：未知')
})
it('reads the installed set and connected host identity, never a pending update version', async () => {
  const home = mkdtempSync(join(tmpdir(), 'feedback-versions-')); directories.push(home)
  mkdirSync(join(home, 'hq/builtin-plugins'), { recursive: true })
  writeFileSync(join(home, 'hq/builtin-plugins/current.json'), JSON.stringify({ pluginSetVersion: '0.9.4' }))
  const fetcher = vi.fn(async (url: string | URL | Request) => String(url).endsWith('/activity')
    ? Response.json({ setVersion: '0.9.5', manifestVersion: '0.9.99' })
    : Response.json({ info: { identity: { version: '9.0.5' }, installation: { applicationPath: 'must-not-be-shared' } } })) as typeof fetch
  const resolve = createFeedbackVersionResolver({ dshVersion: () => '0.2.2', getHqEdgeBaseUrl: () => 'http://127.0.0.1:18080', env: { DSH_HOME: home }, fetchImpl: fetcher })
  expect(await resolve('kicad')).toEqual({ dshVersion: '0.2.2', pluginSetVersion: '0.9.5', clientVersion: '9.0.5' })
  expect(JSON.stringify(await resolve('kicad'))).not.toContain('must-not-be-shared')
  const fallback = createFeedbackVersionResolver({ dshVersion: () => '0.2.2', getHqEdgeBaseUrl: () => 'http://127.0.0.1:18080', env: { DSH_HOME: home }, fetchImpl: vi.fn(async () => Response.json({}, { status: 404 })) as typeof fetch })
  expect((await fallback('kicad')).pluginSetVersion).toBe('0.9.4')
})
it('uses the Desktop-provided installed client version, with no host query on Desktop or Web', async () => {
  const fetcher = vi.fn()
  const resolve = createFeedbackVersionResolver({ dshVersion: () => '0.2.2', env: { DSH_CLIENT_VERSION: '1.2.3' }, fetchImpl: fetcher })
  expect((await resolve('desktop')).clientVersion).toBe('1.2.3')
  expect((await resolve('web')).clientVersion).toBeNull()
  expect(fetcher).not.toHaveBeenCalled()
})

it('uses the active bundle plugin-set stamp on Desktop and Web when no HQ Edge installation record exists', async () => {
  const resolve = createFeedbackVersionResolver({ dshVersion: () => '0.2.2', bundledPluginSetVersion: '0.9.6', env: {} })
  expect((await resolve('desktop')).pluginSetVersion).toBe('0.9.6')
  expect((await resolve('web')).pluginSetVersion).toBe('0.9.6')
})

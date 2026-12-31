import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FeedbackService } from '../src/service.js'
import { createFeedbackHandler, ROUTE_PREFIX } from '../src/routes.js'

let server: Server | undefined
afterEach(async () => { if (server) await new Promise<void>((resolve) => server!.close(() => resolve())); server = undefined })
async function start() {
  const upstream = vi.fn(async (url: string | URL | Request) => {
    const path = new URL(String(url)).pathname
    if (path === '/_api/signin/verify') return Response.json({}, { headers: { 'set-cookie': 'auth=route-test-secret; HttpOnly' } })
    if (path === '/api/v1/tags') return Response.json([{ id: 12, sourceCode: 'hq_dsh' }])
    if (path === '/api/v1/posts') return Response.json({ number: 23, slug: 'manual', isApproved: false })
    return Response.json({ userExists: true, signUpAllowed: true })
  }) as typeof fetch
  const service = new FeedbackService({ fetchImpl: upstream })
  server = createServer(createFeedbackHandler(service))
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  const address = server.address() as { port: number }
  return { service, base: `http://127.0.0.1:${address.port}${ROUTE_PREFIX}`, upstream }
}
describe('same-origin feedback routes', () => {
  it('issues an HttpOnly local handle, never the upstream auth cookie', async () => {
    const { base } = await start()
    const result = await fetch(base + '/state', { headers: { 'x-huaqiu-feedback': '1' } })
    expect(result.status).toBe(200)
    expect(result.headers.get('set-cookie')).toContain('HttpOnly')
    expect(result.headers.get('set-cookie')).toContain('SameSite=Strict')
    expect(result.headers.get('cache-control')).toBe('no-store')
    expect(await result.json()).toMatchObject({ authenticated: false })
  })
  it('rejects cross-origin mutations, missing custom headers, and invalid JSON', async () => {
    const { base, upstream } = await start()
    const send = (headers: Record<string, string>, body = '{}') => fetch(base + '/auth/send', { method: 'POST', headers, body })
    expect((await send({ 'content-type': 'application/json', origin: 'https://evil.invalid', 'x-huaqiu-feedback': '1' })).status).toBe(403)
    expect((await send({ 'content-type': 'application/json' })).status).toBe(403)
    expect((await send({ 'content-type': 'application/json', 'x-huaqiu-feedback': '1' }, '{bad')).status).toBe(400)
    expect(upstream).not.toHaveBeenCalled()
  })
  it('returns 401 for my feedback without forwarding anonymous searches', async () => {
    const { base, upstream } = await start()
    expect((await fetch(base + '/mine', { headers: { 'x-huaqiu-feedback': '1' } })).status).toBe(401)
    expect(upstream).not.toHaveBeenCalled()
  })
})

it('keeps a Desktop feedback session stable when Set-Cookie is filtered by the shell', async () => {
  const { base, service } = await start()
  const headers = { 'x-huaqiu-feedback': '1', 'x-huaqiu-feedback-client': 'a'.repeat(64), 'content-type': 'application/json' }
  await fetch(base + '/state', { headers })
  const draft = await (await fetch(base + '/requests', { method: 'POST', headers, body: JSON.stringify({ title: 'Desktop', description: '' }) })).json() as { id: string }
  const loaded = await fetch(base + '/requests/' + draft.id, { headers })
  expect(loaded.status).toBe(200)
  const other = await fetch(base + '/requests/' + draft.id, { headers: { ...headers, 'x-huaqiu-feedback-client': 'b'.repeat(64) } })
  expect(other.status).toBe(404)
})

it('logs in and submits directly on Desktop without any browser Cookie or draft endpoint', async () => {
  const { base } = await start()
  const headers = { 'x-huaqiu-feedback': '1', 'x-huaqiu-feedback-client': 'c'.repeat(64), 'content-type': 'application/json' }
  const login = await fetch(base + '/auth/verify', { method: 'POST', headers, body: JSON.stringify({ email: 'user@example.com', code: '123456' }) })
  expect(login.status).toBe(200)
  expect(await login.json()).toMatchObject({ authenticated: true })
  const submitted = await fetch(base + '/posts', { method: 'POST', headers, body: JSON.stringify({ title: 'Manual', description: '', source: 'hq_dsh', environment: 'web', confirmed: true }) })
  expect(submitted.status).toBe(200)
  expect(await submitted.json()).toMatchObject({ number: 23, isApproved: false })
  expect((await (await fetch(base + '/state', { headers })).json()).authenticated).toBe(true)
})
it('opens an authenticated workspace and completes sign-in without waiting for a remote notification probe', async () => {
  const { base, upstream } = await start()
  const original = vi.mocked(upstream).getMockImplementation()!
  vi.mocked(upstream).mockImplementation((url, init) => {
    if (String(url).includes('/_api/notifications/unread/total')) throw new Error('Remote probe must not block opening feedback')
    return original(url, init)
  })
  const headers = { 'x-huaqiu-feedback': '1', 'x-huaqiu-feedback-client': 'd'.repeat(64), 'content-type': 'application/json' }
  const login = await fetch(base + '/auth/verify', { method: 'POST', headers, body: JSON.stringify({ email: 'user@example.com', code: '123456' }) })
  expect(login.status).toBe(200)
  expect(await login.json()).toMatchObject({ authenticated: true, email: 'user@example.com' })
  const state = await fetch(base + '/state', { headers })
  expect(state.status).toBe(200)
  expect(await state.json()).toMatchObject({ authenticated: true, email: 'user@example.com' })
  expect(vi.mocked(upstream).mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(['/_api/signin/verify'])
})

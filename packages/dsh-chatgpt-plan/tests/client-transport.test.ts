import { describe, expect, it, vi } from 'vitest'
import { CHATGPT_PLAN_CSRF_HEADER, CHATGPT_PLAN_ROUTE_PREFIX } from '../src/types.js'
import { createHttpTransport } from '../src/client/transport.js'
import { sampleStatus } from './helpers.js'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('client transport', () => {
  it('reads the safe status envelope and treats a missing route as capability missing', async () => {
    const status = sampleStatus()
    const doFetch = vi.fn(async () => jsonResponse({ ok: true, capability: 'available', status }))
    const transport = createHttpTransport(doFetch as unknown as typeof fetch)
    expect(await transport.status()).toEqual({ ok: true, capability: 'available', status })
    const [url, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`${CHATGPT_PLAN_ROUTE_PREFIX}/status`)
    expect(init.method).toBe('GET')
    expect(init.credentials).toBe('same-origin')
    expect(init.cache).toBe('no-store')
    expect(init.headers).toEqual({ accept: 'application/json' })

    const missing = createHttpTransport((async () => new Response('not found', { status: 404 })) as unknown as typeof fetch)
    expect(await missing.status()).toEqual({ ok: true, capability: 'missing' })
  })

  it('maps network and malformed responses to a transport failure', async () => {
    const offline = createHttpTransport((async () => { throw new TypeError('fetch failed') }) as unknown as typeof fetch)
    expect(await offline.status()).toEqual({
      ok: false, error: { code: 'TRANSPORT', message: 'Could not reach the local DSH service.' },
    })
    const html = createHttpTransport((async () => new Response('<html>', { status: 500 })) as unknown as typeof fetch)
    expect(await html.status()).toMatchObject({ ok: false, error: { code: 'TRANSPORT' } })
    const garbage = createHttpTransport((async () => jsonResponse({ nope: true })) as unknown as typeof fetch)
    expect(await garbage.status()).toMatchObject({ ok: false, error: { code: 'TRANSPORT' } })
  })

  it('sends mutations as same-origin JSON with the CSRF marker', async () => {
    const status = sampleStatus()
    const doFetch = vi.fn(async () => jsonResponse({ ok: true, status }))
    const transport = createHttpTransport(doFetch as unknown as typeof fetch)
    await transport.selectAccount('reg-abc')
    const [url, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`${CHATGPT_PLAN_ROUTE_PREFIX}/accounts/select`)
    expect(init.method).toBe('POST')
    expect(init.body).toBe(JSON.stringify({ registrationId: 'reg-abc' }))
    expect(init.credentials).toBe('same-origin')
    expect(init.headers).toMatchObject({
      accept: 'application/json',
      'content-type': 'application/json',
      [CHATGPT_PLAN_CSRF_HEADER]: '1',
    })
    expect(await transport.selectAccount('reg-abc')).toEqual({ ok: true, status })
  })

  it('forwards every capability action with the expected payload', async () => {
    const status = sampleStatus()
    const doFetch = vi.fn(async () => jsonResponse({ ok: true, status }))
    const transport = createHttpTransport(doFetch as unknown as typeof fetch)
    await transport.startSignIn({ registrationId: 'reg-abc', forceConsent: true })
    await transport.cancelSignIn('attempt-1')
    await transport.cancelSignIn()
    await transport.refreshModels()
    await transport.acknowledgeExplanation()
    await transport.signOut('reg-abc')
    const calls = doFetch.mock.calls as unknown as Array<[string, RequestInit]>
    expect(calls.map(call => call[0].slice(CHATGPT_PLAN_ROUTE_PREFIX.length))).toEqual([
      '/sign-in/start', '/sign-in/cancel', '/sign-in/cancel', '/models/refresh', '/explanation/ack', '/accounts/sign-out',
    ])
    expect(calls.map(call => JSON.parse(String(call[1].body)))).toEqual([
      { registrationId: 'reg-abc', forceConsent: true },
      { attemptId: 'attempt-1' },
      {},
      {},
      {},
      { registrationId: 'reg-abc' },
    ])
  })

  it('returns a safe structured error envelope from the host', async () => {
    const doFetch = vi.fn(async () => jsonResponse({
      ok: false,
      error: {
        code: 'PLAN_NOT_ELIGIBLE',
        message: 'Not eligible.',
        status: 403,
        requestId: 'req_1',
        providerErrorCode: 'subscription_sharing_user_not_eligible',
      },
    }, 403))
    const transport = createHttpTransport(doFetch as unknown as typeof fetch)
    expect(await transport.refreshModels()).toEqual({
      ok: false,
      error: {
        code: 'PLAN_NOT_ELIGIBLE',
        message: 'Not eligible.',
        status: 403,
        requestId: 'req_1',
        providerErrorCode: 'subscription_sharing_user_not_eligible',
      },
    })
  })

  it('reports capability missing for a mutation when the node route is absent', async () => {
    const transport = createHttpTransport((async () => new Response('not found', { status: 404 })) as unknown as typeof fetch)
    expect(await transport.startSignIn()).toMatchObject({ ok: false, error: { code: 'PLAN_CAPABILITY_MISSING' } })
    expect(await transport.refreshModels()).toMatchObject({ ok: false, error: { code: 'PLAN_CAPABILITY_MISSING' } })
  })
})

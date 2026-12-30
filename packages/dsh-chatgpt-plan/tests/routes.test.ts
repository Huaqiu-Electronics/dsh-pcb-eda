import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply } from '../src/index.js'
import { resolveChatgptPlanHost } from '../src/capability.js'
import { CHATGPT_PLAN_MAX_BODY_BYTES, createChatgptPlanHandler } from '../src/routes.js'
import {
  CHATGPT_PLAN_CSRF_HEADER,
  CHATGPT_PLAN_ROUTE_PREFIX,
  type PlanHostCapability,
  type PlanStatus,
} from '../src/types.js'
import { fakeHost, sampleStatus } from './helpers.js'

interface Served {
  readonly base: string
  readonly port: number
  close(): Promise<void>
}

const servers: Served[] = []

afterEach(async () => {
  for (const served of servers.splice(0)) await served.close()
})

async function serve(handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>): Promise<Served> {
  const server: Server = createServer((req, res) => { void handler(req, res) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const served: Served = {
    base: `http://127.0.0.1:${port}`,
    port,
    close: () => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
  }
  servers.push(served)
  return served
}

async function serveHost(raw?: PlanHostCapability): Promise<{ served: Served; host: PlanHostCapability | undefined; setHost(host: PlanHostCapability | undefined): void }> {
  let resolved = raw === undefined ? undefined : resolveChatgptPlanHost({ chatgptPlan: raw })
  const served = await serve(createChatgptPlanHandler(() => resolved))
  return {
    served,
    get host() { return raw },
    setHost(next) {
      raw = next
      resolved = next === undefined ? undefined : resolveChatgptPlanHost({ chatgptPlan: next })
    },
  }
}

function post(base: string, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${base}${CHATGPT_PLAN_ROUTE_PREFIX}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [CHATGPT_PLAN_CSRF_HEADER]: '1',
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

/** Raw request so tests can set a non-loopback Host and inspect the wire headers. */
function rawGet(port: number, path: string, headers: Record<string, string>): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method: 'GET', headers }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', chunk => chunks.push(chunk as Buffer))
      res.on('end', () => resolve({
        status: res.statusCode ?? 0,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }))
    })
    req.on('error', reject)
    req.end()
  })
}

describe('capability gating', () => {
  it('reports the capability missing on an unmodified host without crashing', async () => {
    const { served } = await serveHost(undefined)
    const statusRes = await fetch(`${served.base}${CHATGPT_PLAN_ROUTE_PREFIX}/status`)
    expect(statusRes.status).toBe(200)
    expect(await statusRes.json()).toEqual({ ok: true, capability: 'missing' })
    expect(statusRes.headers.get('access-control-allow-origin')).toBeNull()
    expect(statusRes.headers.get('cache-control')).toBe('no-store')

    const mutation = await post(served.base, '/sign-in/start', {})
    expect(mutation.status).toBe(503)
    expect(await mutation.json()).toMatchObject({
      ok: false,
      error: { code: 'PLAN_CAPABILITY_MISSING' },
    })
  })

  it('picks up the capability lazily when the host mounts it later', async () => {
    const { served, setHost } = await serveHost(undefined)
    const first = await fetch(`${served.base}${CHATGPT_PLAN_ROUTE_PREFIX}/status`)
    expect(await first.json()).toEqual({ ok: true, capability: 'missing' })
    setHost(fakeHost())
    const second = await fetch(`${served.base}${CHATGPT_PLAN_ROUTE_PREFIX}/status`)
    expect(await second.json()).toMatchObject({
      ok: true, capability: 'available', status: { selectedRegistrationId: 'reg-abc' },
    })
  })
})

describe('status route', () => {
  it('serves the sanitized safe status', async () => {
    const host = fakeHost({
      getStatus: vi.fn(async () => ({
        ...sampleStatus(),
        accessToken: 'should-never-leave-the-host',
      } as unknown as PlanStatus)),
    })
    const { served } = await serveHost(host)
    const response = await fetch(`${served.base}${CHATGPT_PLAN_ROUTE_PREFIX}/status`)
    const text = await response.text()
    expect(response.status).toBe(200)
    expect(text).not.toContain('should-never-leave-the-host')
    expect(JSON.parse(text)).toMatchObject({
      ok: true,
      capability: 'available',
      status: {
        state: 'connected',
        provider: { id: 'openai-chatgpt-plan', name: 'ChatGPT plan' },
        accounts: [{ id: 'reg-abc', state: 'connected', planEnabled: true }],
      },
    })
  })

  it('rejects the wrong method and unknown paths', async () => {
    const { served } = await serveHost(fakeHost())
    const wrongMethod = await post(served.base, '/status', {})
    expect(wrongMethod.status).toBe(405)
    expect(await wrongMethod.json()).toMatchObject({ ok: false, error: { code: 'METHOD_NOT_ALLOWED' } })

    const unknown = await fetch(`${served.base}${CHATGPT_PLAN_ROUTE_PREFIX}/nope`)
    expect(unknown.status).toBe(404)
    expect(await unknown.json()).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } })

    const getMutation = await fetch(`${served.base}${CHATGPT_PLAN_ROUTE_PREFIX}/models/refresh`)
    expect(getMutation.status).toBe(405)
  })
})

describe('same-origin and CSRF checks', () => {
  it('rejects non-loopback hosts and foreign origins without CORS headers', async () => {
    const { served } = await serveHost(fakeHost())
    const foreignHost = await rawGet(served.port, `${CHATGPT_PLAN_ROUTE_PREFIX}/status`, {
      Host: 'evil.example:3082',
    })
    expect(foreignHost.status).toBe(403)
    expect(foreignHost.headers['access-control-allow-origin']).toBeUndefined()
    expect(JSON.parse(foreignHost.body)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN_ORIGIN' } })

    const foreignOrigin = await fetch(`${served.base}${CHATGPT_PLAN_ROUTE_PREFIX}/status`, {
      headers: { Origin: 'https://evil.example' },
    })
    expect(foreignOrigin.status).toBe(403)
    expect(foreignOrigin.headers.get('access-control-allow-origin')).toBeNull()

    const crossSite = await rawGet(served.port, `${CHATGPT_PLAN_ROUTE_PREFIX}/status`, {
      Host: `127.0.0.1:${served.port}`,
      'Sec-Fetch-Site': 'cross-site',
    })
    expect(crossSite.status).toBe(403)
  })

  it('requires the JSON content type and the custom CSRF marker on every mutation', async () => {
    const { served, host } = await serveHost(undefined)
    const missingMarker = await fetch(`${served.base}${CHATGPT_PLAN_ROUTE_PREFIX}/accounts/select`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ registrationId: 'reg-abc' }),
    })
    expect(missingMarker.status).toBe(403)
    expect(await missingMarker.json()).toMatchObject({ ok: false, error: { code: 'FORBIDDEN_REQUEST' } })

    const wrongMarker = await post(served.base, '/accounts/select', { registrationId: 'reg-abc' }, {
      [CHATGPT_PLAN_CSRF_HEADER]: '0',
    })
    expect(wrongMarker.status).toBe(403)

    const plainBody = await post(served.base, '/accounts/select', { registrationId: 'reg-abc' }, {
      'content-type': 'text/plain',
    })
    expect(plainBody.status).toBe(403)

    const badOrigin = await post(served.base, '/accounts/select', { registrationId: 'reg-abc' }, {
      Origin: 'https://evil.example',
    })
    expect(badOrigin.status).toBe(403)
    expect(host).toBeUndefined()

    const options = await fetch(`${served.base}${CHATGPT_PLAN_ROUTE_PREFIX}/accounts/select`, { method: 'OPTIONS' })
    expect(options.status).toBe(405)
    expect(options.headers.get('access-control-allow-origin')).toBeNull()
    expect(options.headers.get('access-control-allow-headers')).toBeNull()
  })

  it('accepts a same-origin JSON mutation with the marker', async () => {
    const host = fakeHost()
    const { served } = await serveHost(host)
    const response = await post(served.base, '/accounts/select', { registrationId: 'reg-abc' }, {
      Origin: served.base,
      'Sec-Fetch-Site': 'same-origin',
    })
    expect(response.status).toBe(200)
    expect(host.selectAccount).toHaveBeenCalledWith('reg-abc')
    expect(await response.json()).toMatchObject({ ok: true, status: { selectedRegistrationId: 'reg-abc' } })
  })
})

describe('state-changing routes', () => {
  it('forwards sign-in start options and returns the safe pending projection', async () => {
    const host = fakeHost()
    const { served } = await serveHost(host)
    const response = await post(served.base, '/sign-in/start', { registrationId: 'reg-abc', forceConsent: true })
    expect(response.status).toBe(200)
    expect(host.startSignIn).toHaveBeenCalledWith({ registrationId: 'reg-abc', forceConsent: true })
    expect(await response.json()).toEqual({
      ok: true,
      pending: { attemptId: 'attempt-1', mode: 'register', startedAt: 1, expiresAt: 2 },
    })
    await post(served.base, '/sign-in/start', {})
    expect(host.startSignIn).toHaveBeenLastCalledWith(undefined)
  })

  it('cancels, reauthorizes callbacks, signs out, refreshes and acknowledges', async () => {
    const host = fakeHost()
    const { served } = await serveHost(host)
    expect(await (await post(served.base, '/sign-in/cancel', { attemptId: 'attempt-1' })).json()).toMatchObject({ ok: true })
    expect(host.cancelSignIn).toHaveBeenCalledWith('attempt-1')
    expect(await (await post(served.base, '/sign-in/cancel', {})).json()).toMatchObject({ ok: true })
    expect(host.cancelSignIn).toHaveBeenLastCalledWith(undefined)

    const callbackUrl = 'http://127.0.0.1:1455/auth/callback?code=abc&state=def'
    expect(await (await post(served.base, '/sign-in/callback', { attemptId: 'attempt-1', callbackUrl })).json()).toMatchObject({ ok: true })
    expect(host.submitCallbackUrl).toHaveBeenCalledWith('attempt-1', callbackUrl)

    expect(await (await post(served.base, '/accounts/sign-out', { registrationId: 'reg-abc' })).json()).toMatchObject({ ok: true })
    expect(host.signOut).toHaveBeenCalledWith('reg-abc')

    expect(await (await post(served.base, '/models/refresh', {})).json()).toMatchObject({ ok: true })
    expect(host.refreshModels).toHaveBeenCalledTimes(1)

    expect(await (await post(served.base, '/explanation/ack', {})).json()).toMatchObject({ ok: true })
    expect(host.acknowledgeExplanation).toHaveBeenCalledTimes(1)
  })

  it('rejects malformed bodies before touching the host capability', async () => {
    const host = fakeHost()
    const { served } = await serveHost(host)
    expect((await post(served.base, '/accounts/select', { registrationId: '../escape' })).status).toBe(400)
    expect((await post(served.base, '/accounts/select', {})).status).toBe(400)
    expect((await post(served.base, '/sign-in/callback', { attemptId: 'attempt-1' })).status).toBe(400)
    expect((await post(served.base, '/sign-in/callback', {
      attemptId: 'attempt-1', callbackUrl: 'https://evil.example/auth/callback',
    })).status).toBe(400)
    expect((await post(served.base, '/sign-in/start', '{not json')).status).toBe(400)
    expect((await post(served.base, '/sign-in/start', '[1,2]')).status).toBe(400)
    const tooBig = await post(served.base, '/sign-in/start', JSON.stringify({ pad: 'x'.repeat(CHATGPT_PLAN_MAX_BODY_BYTES) }))
    expect(tooBig.status).toBe(413)
    expect(host.selectAccount).not.toHaveBeenCalled()
    expect(host.startSignIn).not.toHaveBeenCalled()
  })

  it('maps host failures to safe structured envelopes', async () => {
    const notEligible = {
      code: 'PLAN_NOT_ELIGIBLE',
      message: 'This ChatGPT account is not eligible for the plan.',
      status: 403,
      requestId: 'req_9',
      providerErrorCode: 'subscription_sharing_user_not_eligible',
    }
    const host = fakeHost({
      getStatus: vi.fn(async () => sampleStatus()),
      refreshModels: vi.fn(async () => { throw Object.assign(new Error(notEligible.message), notEligible) }),
    })
    const { served } = await serveHost(host)
    const response = await post(served.base, '/models/refresh', {})
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ ok: false, error: notEligible })

    const broken = fakeHost({
      signOut: vi.fn(async () => { throw new Error('Bearer super-secret-token exploded') }),
    })
    const second = await serveHost(broken)
    const failure = await post(second.served.base, '/accounts/sign-out', { registrationId: 'reg-abc' })
    const text = await failure.text()
    expect(failure.status).toBe(409)
    expect(text).not.toContain('super-secret-token')
    expect(JSON.parse(text)).toEqual({
      ok: false,
      error: {
        code: 'PLAN_HOST_ERROR',
        message: 'The ChatGPT plan host request failed. Try again, or restart the app if the problem continues.',
      },
    })

    const malformed = fakeHost({ getStatus: vi.fn(async () => ({ nonsense: true } as unknown as PlanStatus)) })
    const third = await serveHost(malformed)
    const invalid = await fetch(`${third.served.base}${CHATGPT_PLAN_ROUTE_PREFIX}/status`)
    expect(invalid.status).toBe(502)
    expect(await invalid.json()).toMatchObject({ ok: false, error: { code: 'PLAN_CAPABILITY_INVALID' } })
  })
})

describe('node plugin entry', () => {
  it('mounts one prefix route and resolves the host capability lazily', async () => {
    const host = fakeHost()
    const registered: Array<{ kind: string; path: string; handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> }> = []
    const effect = vi.fn((fn: () => () => void) => fn())
    const ctx = {
      effect,
      webServer: {
        register(spec: (typeof registered)[number]) {
          registered.push(spec)
          return () => {}
        },
      },
      get: (name: string) => name === 'chatgptPlan' ? host : undefined,
    }
    apply(ctx as never)
    expect(effect).toHaveBeenCalledTimes(1)
    expect(registered).toHaveLength(1)
    expect(registered[0]).toMatchObject({ kind: 'prefix', path: CHATGPT_PLAN_ROUTE_PREFIX })
    expect(resolveChatgptPlanHost(ctx)).toBeDefined()
    await registered[0]!.handler(
      { method: 'GET', url: `${CHATGPT_PLAN_ROUTE_PREFIX}/status`, headers: { host: '127.0.0.1:3082' } } as IncomingMessage,
      { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse,
    )
    expect(host.getStatus).toHaveBeenCalledTimes(1)
  })
})

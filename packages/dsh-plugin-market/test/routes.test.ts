import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import { InstallError } from '../src/host/install-service'
import { MarketError } from '../src/host/marketplace-client'
import { createMarketHandler, MARKET_ROUTE_PREFIX, statusForError } from '../src/host/routes'
import { ServiceError, type PluginMarketService } from '../src/host/service'

interface Captured {
  readonly status: number
  readonly body: unknown
}

function fakeResponse(): { res: ServerResponse; captured: () => Captured } {
  let status = 200
  let payload = ''
  const res = {
    writeHead(next: number) {
      status = next
      return res
    },
    end(chunk?: string) {
      payload = chunk ?? ''
    },
  }
  return {
    res: res as unknown as ServerResponse,
    captured: () => ({ status, body: payload === '' ? null : JSON.parse(payload) }),
  }
}

function fakeRequest(method: string, url: string, body?: unknown): IncomingMessage {
  const req = new EventEmitter() as unknown as IncomingMessage
  Object.assign(req, { method, url })
  process.nextTick(() => {
    if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body)))
    req.emit('end')
  })
  return req
}

async function call(
  service: PluginMarketService,
  method: string,
  path: string,
  body?: unknown,
): Promise<Captured> {
  const handler = createMarketHandler(service)
  const { res, captured } = fakeResponse()
  await handler(fakeRequest(method, `${MARKET_ROUTE_PREFIX}${path}`, body), res)
  return captured()
}

/** A service whose every method is a stub the test overrides. */
function stubService(overrides: Partial<PluginMarketService> = {}): PluginMarketService {
  const base: PluginMarketService = {
    status: async () => ({
      marketBaseUrl: 'https://market.example.cn',
      reachable: true,
      dshVersion: '0.2.2-rc.1',
      managerVersion: '0.7.32',
      authenticated: false,
      platform: 'darwin',
      pluginHome: '/tmp/plugin-market',
    }),
    discover: async (query) => ({
      items: [],
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 24,
      total: 0,
      totalPages: 0,
    }),
    installed: async () => [],
    detail: async (name) => {
      throw new ServiceError('not_installed', `${name} is not installed`)
    },
    install: async (input) => ({
      name: input.name,
      version: input.version,
      enabled: true,
      activated: true,
      warnings: [],
    }),
    setEnabled: async (name, enabled) => ({
      name,
      enabled,
      application: 'applied',
      restartRequired: false,
    }),
    uninstall: async (name) => ({ name, enabled: false, application: 'applied', restartRequired: false }),
    sharePreview: async (name) => ({
      name,
      version: '1.0.0',
      fileCount: 1,
      byteSize: 10,
      sha512: 'a'.repeat(128),
      files: ['package.json'],
      excluded: [],
      warnings: [],
    }),
    shareSubmit: async () => {
      throw new ServiceError('not_eligible', 'not eligible')
    },
    retrySubmission: async () => {
      throw new ServiceError('invalid_input', 'unknown pending submission')
    },
    submission: async () => {
      throw new MarketError('not-found', 'no such submission')
    },
    metadata: async (name, version) => ({
      name,
      displayName: 'Fixture',
      version,
      description: null,
      artifact: { url: 'https://www.eda.cn/a.zip', sha512: 'a'.repeat(128), size: 10 },
      compatibility: {},
      manifest: {},
      publishedAt: '2026-01-01T00:00:00.000Z',
    }),
    addInspect: async () => ({ status: 'refused', problem: 'unknown', reason: 'stub' }),
    addInstall: async () => ({ changed: false, application: 'failed' }),
    addRegistries: async () => ({ defaultUrl: null, urls: [] }),
  }
  return { ...base, ...overrides }
}

describe('routing', () => {
  it('answers the status route', async () => {
    const result = await call(stubService(), 'GET', '/status')
    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ marketBaseUrl: 'https://market.example.cn' })
  })

  it('passes the discover query through', async () => {
    let seen: unknown = null
    const service = stubService({
      discover: async (query) => {
        seen = query
        return { items: [], page: 2, pageSize: 10, total: 0, totalPages: 0 }
      },
    })
    const result = await call(service, 'GET', '/discover?page=2&pageSize=10&q=pcb&compatibleOnly=true')
    expect(result.status).toBe(200)
    expect(seen).toMatchObject({ page: 2, pageSize: 10, q: 'pcb', compatibleOnly: true })
  })

  it('resolves a scoped package name whether or not the slash is encoded', async () => {
    const seen: string[] = []
    const service = stubService({
      metadata: async (name, version) => {
        seen.push(name)
        return {
          name,
          displayName: 'Fixture',
          version,
          description: null,
          artifact: { url: 'https://www.eda.cn/a.zip', sha512: 'a'.repeat(128), size: 10 },
          compatibility: {},
          manifest: {},
          publishedAt: '2026-01-01T00:00:00.000Z',
        }
      },
    })
    await call(service, 'GET', '/plugins/@fixture%2Fplugin/versions/1.0.0')
    await call(service, 'GET', '/plugins/@fixture/plugin/versions/1.0.0')
    expect(seen).toEqual(['@fixture/plugin', '@fixture/plugin'])
  })

  it('accepts an install body and refuses a missing one', async () => {
    const ok = await call(stubService(), 'POST', '/install', { name: '@fixture/plugin', version: '1.0.0' })
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ name: '@fixture/plugin', enabled: true })

    const bad = await call(stubService(), 'POST', '/install', { name: '@fixture/plugin' })
    expect(bad.status).toBe(400)
    expect(bad.body).toMatchObject({ error: { code: 'invalid_input' } })
  })

  it('answers 405 for a recognized path under the wrong method', async () => {
    const result = await call(stubService(), 'DELETE', '/install')
    expect(result.status).toBe(405)
  })

  it('answers 404 for an unknown path', async () => {
    const result = await call(stubService(), 'GET', '/nope')
    expect(result.status).toBe(404)
  })

  it('refuses malformed JSON', async () => {
    const handler = createMarketHandler(stubService())
    const { res, captured } = fakeResponse()
    const req = new EventEmitter() as unknown as IncomingMessage
    Object.assign(req, { method: 'POST', url: `${MARKET_ROUTE_PREFIX}/install` })
    process.nextTick(() => {
      req.emit('data', Buffer.from('{not json'))
      req.emit('end')
    })
    await handler(req, res)
    expect(captured().status).toBe(400)
  })
})

describe('add plugin routes', () => {
  it('answers the install sources route', async () => {
    const service = stubService({
      addRegistries: async () => ({ defaultUrl: 'https://registry.npmjs.org/', urls: ['https://registry.npmmirror.com/'] }),
    })
    const result = await call(service, 'GET', '/add/registries')
    expect(result.status).toBe(200)
    expect(result.body).toEqual({ defaultUrl: 'https://registry.npmjs.org/', urls: ['https://registry.npmmirror.com/'] })
  })

  it('checks and installs a spec with its optional registry and approved scripts', async () => {
    const seen: unknown[] = []
    const service = stubService({
      addInspect: async (input) => {
        seen.push(['inspect', input])
        return { status: 'accepted', kind: 'registry', name: '@fixture/added', version: '1.0.0' }
      },
      addInstall: async (input) => {
        seen.push(['install', input])
        return { changed: true, application: 'applied', bundle: '@fixture/added' }
      },
    })

    const inspected = await call(service, 'POST', '/add/inspect', {
      spec: '@fixture/added',
      registry: 'https://registry.npmmirror.com/',
    })
    expect(inspected.status).toBe(200)
    expect(inspected.body).toMatchObject({ status: 'accepted', name: '@fixture/added' })

    const installed = await call(service, 'POST', '/add/install', {
      spec: '@fixture/added',
      approvedBuilds: ['esbuild'],
      enable: true,
    })
    expect(installed.status).toBe(200)
    expect(installed.body).toMatchObject({ application: 'applied' })

    expect(seen).toEqual([
      ['inspect', { spec: '@fixture/added', registry: 'https://registry.npmmirror.com/' }],
      ['install', { spec: '@fixture/added', enable: true, approvedBuilds: ['esbuild'] }],
    ])
  })

  it('refuses a missing spec, a malformed approvedBuilds list, and wrong methods', async () => {
    const missing = await call(stubService(), 'POST', '/add/inspect', {})
    expect(missing.status).toBe(400)
    expect(missing.body).toMatchObject({ error: { code: 'invalid_input' } })

    const badApproval = await call(stubService(), 'POST', '/add/install', { spec: '@fixture/added', approvedBuilds: [1] })
    expect(badApproval.status).toBe(400)

    expect((await call(stubService(), 'GET', '/add/inspect')).status).toBe(405)
    expect((await call(stubService(), 'POST', '/add/registries')).status).toBe(405)
  })
})

describe('statusForError', () => {
  it('maps each failure family onto a status a client can act on', () => {
    expect(statusForError(new ServiceError('not_installed', 'x')).status).toBe(404)
    expect(statusForError(new ServiceError('not_eligible', 'x')).status).toBe(409)
    expect(statusForError(new ServiceError('submission_failed', 'x')).status).toBe(502)
    expect(statusForError(new MarketError('unauthorized', 'x')).status).toBe(401)
    expect(statusForError(new MarketError('rate-limited', 'x')).status).toBe(429)
    expect(statusForError(new MarketError('timeout', 'x')).status).toBe(504)
    expect(statusForError(new InstallError('compatibility', 'x')).status).toBe(409)
    expect(statusForError(new InstallError('verify', 'x')).status).toBe(502)
    expect(statusForError(new InstallError('register', 'x')).status).toBe(500)
    expect(statusForError(new Error('boom')).status).toBe(500)
  })

  it('keeps the upstream status for a refused request', () => {
    // 400 and 409 mean different things to the person reading the panel: "this
    // client sent something unusable" vs "that version already exists".
    const rejected = (status: number) =>
      statusForError(new MarketError('rejected', 'x', { status, detail: 'the x-huaqiu-user header is required' }))
    expect(rejected(400).status).toBe(400)
    expect(rejected(422).status).toBe(422)
    // A refusal with no status keeps the historical answer.
    expect(statusForError(new MarketError('rejected', 'x')).status).toBe(409)
  })
})

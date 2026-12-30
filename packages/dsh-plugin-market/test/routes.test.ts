import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import { InstallError } from '../src/host/install-service'
import { InstalledStoreError } from '../src/host/installed-store'
import { MarketError } from '../src/host/marketplace-client'
import { ShareError } from '../src/host/package-service'
import { createMarketHandler, MARKET_ROUTE_PREFIX, statusForError } from '../src/host/routes'
import { ServiceError, type PluginMarketService } from '../src/host/service'
import { UnsafeArchiveError } from '../src/host/zip'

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

const METADATA = {
  id: 'art_1',
  type: 'plugin' as const,
  name: '@fixture/plugin',
  displayName: 'Fixture',
  version: '1.0.0',
  description: null,
  artifact: { url: 'https://www.eda.cn/a.zip', sha512: 'a'.repeat(128), size: 10 },
  compatibility: {},
  manifest: {},
  market: { schemaVersion: 1 },
  publishedAt: '2026-01-01T00:00:00.000Z',
}

/** A service whose every method is a stub the test overrides. */
function stubService(overrides: Partial<PluginMarketService> = {}): PluginMarketService {
  const base: PluginMarketService = {
    status: async () => ({
      reachable: true,
      dshVersion: '0.2.2-rc.1',
      managerVersion: '0.7.32',
      authenticated: false,
      platform: 'darwin',
      pluginHome: '/tmp/plugin-market',
      lastCheckedAt: null,
      availableUpdates: 0,
    }),
    categories: async () => ({ items: [] }),
    discover: async (query) => ({
      items: [],
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 24,
      total: 0,
      totalPages: 0,
    }),
    detail: async (id) => {
      throw new ServiceError('not_installed', `${id} not found`)
    },
    metadata: async (id, version) => ({ ...METADATA, id, version }),
    installed: async () => [],
    installedBundles: async () => [],
    setPluginEnabled: async (pluginId, enabled) => ({
      pluginId,
      enabled,
      applied: true,
    }),
    install: async (input) => ({
      type: input.type,
      id: input.artifactId,
      name: '@fixture/plugin',
      version: input.version,
      enabled: true,
      application: 'applied',
      restartRequired: false,
      warnings: [],
    }),
    update: async (type, name) => ({
      type,
      name,
      status: 'succeeded',
      installedVersion: '1.0.1',
      targetVersion: '1.0.1',
    }),
    updateAll: async () => ({ results: [] }),
    uninstall: async (type, name) => ({ type, name, removed: true, application: 'applied', restartRequired: false }),
    setEnabled: async (name, enabled) => ({ name, enabled, application: 'applied', restartRequired: false }),
    checkUpdates: async () => ({ count: 0, lastCheckedAt: '2026-01-01T00:00:00.000Z', updates: [] }),
    shareCandidates: async () => ({ items: [] }),
    sharePreview: async (type, name, version) => ({
      type,
      name,
      version: version ?? '1.0.0',
      fileCount: 1,
      byteSize: 10,
      sha512: 'a'.repeat(128),
      files: ['package.json'],
      excluded: [],
      warnings: [],
      market: { schemaVersion: 1, type, name, version: version ?? '1.0.0' },
    }),
    shareSubmit: async () => {
      throw new ServiceError('not_eligible', 'not eligible')
    },
    submissions: async () => ({ items: [], page: 1, pageSize: 20, total: 0, totalPages: 0, pending: [] }),
    submission: async () => {
      throw new MarketError('not-found', 'no such submission')
    },
    resubmitSubmission: async () => {
      throw new ServiceError('invalid_input', 'stub')
    },
    retrySubmission: async () => {
      throw new ServiceError('invalid_input', 'unknown pending submission')
    },
    discardPending: async () => undefined,
    addInspect: async () => ({ status: 'refused', problem: 'unknown', reason: 'stub' }),
    addInstall: async () => ({ changed: false, application: 'failed' }),
    addRegistries: async () => ({ defaultUrl: null, urls: [] }),
  }
  return { ...base, ...overrides }
}

describe('routing', () => {
  it('answers the status and categories routes', async () => {
    const service = stubService({
      categories: async () => ({
        items: [{ id: 'pcb', name: 'PCB', description: null, sortOrder: 1, enabled: true }],
      }),
    })
    const status = await call(service, 'GET', '/status')
    expect(status.status).toBe(200)
    expect(status.body).toMatchObject({ reachable: true, pluginHome: '/tmp/plugin-market', availableUpdates: 0 })

    const categories = await call(service, 'GET', '/categories')
    expect(categories.status).toBe(200)
    expect(categories.body).toEqual({
      items: [{ id: 'pcb', name: 'PCB', description: null, sortOrder: 1, enabled: true }],
    })
  })

  it('passes the discover query through and validates its filters', async () => {
    let seen: unknown = null
    const service = stubService({
      discover: async (query) => {
        seen = query
        return { items: [], page: 2, pageSize: 10, total: 0, totalPages: 0 }
      },
    })
    const result = await call(service, 'GET', '/discover?page=2&pageSize=10&type=skill&q=pcb&category=pcb&sort=name&compatibleOnly=true')
    expect(result.status).toBe(200)
    expect(seen).toEqual({ page: 2, pageSize: 10, type: 'skill', q: 'pcb', category: 'pcb', sort: 'name', compatibleOnly: true })

    const badType = await call(stubService(), 'GET', '/discover?type=theme')
    expect(badType.status).toBe(400)
    expect(badType.body).toMatchObject({ error: { code: 'invalid_input', params: { field: 'type' } } })
  })

  it('answers the installed list wrapped in items', async () => {
    const result = await call(stubService(), 'GET', '/installed')
    expect(result.status).toBe(200)
    expect(result.body).toEqual({ items: [] })
  })

  it('passes artifact ids and SemVer versions to metadata', async () => {
    const seen: unknown[] = []
    const service = stubService({
      metadata: async (id, version) => {
        seen.push([id, version])
        return { ...METADATA, id, version }
      },
    })
    const ok = await call(service, 'GET', '/artifacts/art%2F1/versions/1.0.0')
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ id: 'art/1', version: '1.0.0' })
    expect(seen).toEqual([['art/1', '1.0.0']])

    const bad = await call(service, 'GET', '/artifacts/art_1/versions/latest')
    expect(bad.status).toBe(400)
  })

  it('accepts an install body and refuses a missing or malformed one', async () => {
    const ok = await call(stubService(), 'POST', '/install', {
      type: 'plugin',
      artifactId: 'art_1',
      version: '1.0.0',
    })
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ type: 'plugin', id: 'art_1', name: '@fixture/plugin', enabled: true })

    const missing = await call(stubService(), 'POST', '/install', { type: 'plugin', artifactId: 'art_1' })
    expect(missing.status).toBe(400)
    expect(missing.body).toMatchObject({ error: { code: 'invalid_input', params: { field: 'version' } } })

    const badType = await call(stubService(), 'POST', '/install', { type: 'theme', artifactId: 'art_1', version: '1.0.0' })
    expect(badType.status).toBe(400)
  })

  it('routes update, update-all, uninstall, update check and enable', async () => {
    expect((await call(stubService(), 'POST', '/update', { type: 'skill', name: 'demo-skill' })).status).toBe(200)
    expect((await call(stubService(), 'POST', '/update-all', {})).status).toBe(200)
    const removed = await call(stubService(), 'POST', '/uninstall', { type: 'plugin', name: '@fixture/plugin' })
    expect(removed.status).toBe(200)
    expect(removed.body).toMatchObject({ removed: true })
    expect((await call(stubService(), 'POST', '/updates/check', {})).status).toBe(200)

    const enabled = await call(stubService(), 'POST', '/enable', { name: '@fixture/plugin', enabled: false })
    expect(enabled.status).toBe(200)
    expect(enabled.body).toMatchObject({ name: '@fixture/plugin', enabled: false })

    const badEnable = await call(stubService(), 'POST', '/enable', { name: '@fixture/plugin' })
    expect(badEnable.status).toBe(400)
    expect(badEnable.body).toMatchObject({ error: { code: 'invalid_input', params: { field: 'enabled' } } })
  })

  it('routes the hierarchical bundle inventory and plugin-level enablement', async () => {
    const inventory = await call(stubService({
      installedBundles: async () => [{
        name: '@huaqiu/hardware-engineering',
        official: true,
        enabled: true,
        plugins: [{
          id: 'include:hw-a',
          name: '@huaqiu/hw-a',
          enabled: false,
          capabilities: { enable: true, disable: true },
        }],
      }],
    }), 'GET', '/installed/bundles')
    expect(inventory.status).toBe(200)
    expect(inventory.body).toMatchObject({
      items: [{
        name: '@huaqiu/hardware-engineering',
        plugins: [{ id: 'include:hw-a', enabled: false }],
      }],
    })

    const seen: unknown[] = []
    const toggled = await call(stubService({
      setPluginEnabled: async (pluginId, enabled) => {
        seen.push([pluginId, enabled])
        return { pluginId, enabled, applied: true, restartRequired: true }
      },
    }), 'POST', '/plugins/enable', { pluginId: 'include:hw-a', enabled: true })
    expect(toggled.status).toBe(200)
    expect(toggled.body).toEqual({ pluginId: 'include:hw-a', enabled: true, applied: true, restartRequired: true })
    expect(seen).toEqual([['include:hw-a', true]])

    const missingEnabled = await call(stubService(), 'POST', '/plugins/enable', { pluginId: 'include:hw-a' })
    expect(missingEnabled.status).toBe(400)
    expect(missingEnabled.body).toMatchObject({ error: { code: 'invalid_input', params: { field: 'enabled' } } })

    const missingId = await call(stubService(), 'POST', '/plugins/enable', { enabled: true })
    expect(missingId.status).toBe(400)
    expect(missingId.body).toMatchObject({ error: { code: 'invalid_input', params: { field: 'pluginId' } } })

    expect((await call(stubService(), 'POST', '/installed/bundles', {})).status).toBe(405)
    expect((await call(stubService(), 'GET', '/plugins/enable')).status).toBe(405)
  })

  it('routes share candidates, preview and submit', async () => {
    const candidates = await call(stubService(), 'GET', '/share/candidates')
    expect(candidates.status).toBe(200)
    expect(candidates.body).toEqual({ items: [] })

    let previewSeen: unknown = null
    const preview = await call(stubService({
      sharePreview: async (type, name, version) => {
        previewSeen = [type, name, version]
        return {
          type,
          name,
          version: version ?? '1.0.0',
          fileCount: 1,
          byteSize: 10,
          sha512: 'a'.repeat(128),
          files: ['package.json'],
          excluded: [],
          warnings: [],
          market: { schemaVersion: 1 },
        }
      },
    }), 'POST', '/share/preview', { type: 'plugin', name: '@fixture/plugin', version: '1.0.0' })
    expect(preview.status).toBe(200)
    expect(previewSeen).toEqual(['plugin', '@fixture/plugin', '1.0.0'])

    let submitSeen: unknown = null
    const submitted = await call(stubService({
      shareSubmit: async (input) => {
        submitSeen = input
        return {
          submission: {
            id: 'sub_1',
            uploadId: 'up_1',
            status: 'submitted',
            type: input.type,
            name: input.name,
            version: input.version,
            displayName: input.displayName,
            shortDescription: input.shortDescription,
            longDescription: null,
            categoryId: input.categoryId,
            license: input.license,
            licenseName: null,
            releaseNotes: null,
            artifact: { url: 'https://www.eda.cn/a.zip', sha512: 'a'.repeat(128), size: 10 },
            submittedAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            publishedAt: null,
            rejectionReason: null,
            reviews: [],
          },
          uploaded: true,
        }
      },
    }), 'POST', '/share/submit', {
      type: 'skill',
      name: 'demo-skill',
      version: '0.1.0',
      displayName: 'Demo',
      shortDescription: 'desc',
      categoryId: 'other',
      license: 'MIT',
      releaseNotes: 'notes',
    })
    expect(submitted.status).toBe(200)
    expect(submitted.body).toMatchObject({ uploaded: true, submission: { id: 'sub_1' } })
    expect(submitSeen).toEqual({
      type: 'skill',
      name: 'demo-skill',
      version: '0.1.0',
      displayName: 'Demo',
      shortDescription: 'desc',
      categoryId: 'other',
      license: 'MIT',
      releaseNotes: 'notes',
    })

    const missing = await call(stubService(), 'POST', '/share/submit', { type: 'skill', name: 'demo-skill' })
    expect(missing.status).toBe(400)
  })

  it('routes my submissions, single submission, resubmit and retry', async () => {
    let seen: unknown = null
    const service = stubService({
      submissions: async (query) => {
        seen = query
        return { items: [], page: 1, pageSize: 10, total: 0, totalPages: 0, pending: [] }
      },
    })
    const list = await call(service, 'GET', '/submissions?page=1&pageSize=10&status=rejected&type=skill&q=demo')
    expect(list.status).toBe(200)
    expect(seen).toEqual({ page: 1, pageSize: 10, status: 'rejected', type: 'skill', q: 'demo' })

    const badStatus = await call(stubService(), 'GET', '/submissions?status=bogus')
    expect(badStatus.status).toBe(400)

    const one = await call(stubService(), 'GET', '/submissions/sub_1')
    expect(one.status).toBe(404)
    expect(one.body).toMatchObject({ error: { code: 'not-found' } })

    const badRetry = await call(stubService(), 'POST', '/submissions/pending_1/retry', {})
    expect(badRetry.status).toBe(400)
    expect(badRetry.body).toMatchObject({ error: { code: 'invalid_input' } })

    const resubmitMissing = await call(stubService(), 'POST', '/submissions/sub_1/resubmit', {})
    expect(resubmitMissing.status).toBe(400)
  })

  it('answers 405 for a recognized path under the wrong method', async () => {
    expect((await call(stubService(), 'DELETE', '/install')).status).toBe(405)
    expect((await call(stubService(), 'GET', '/update')).status).toBe(405)
    expect((await call(stubService(), 'GET', '/share/submit')).status).toBe(405)
  })

  it('answers 404 for an unknown path', async () => {
    expect((await call(stubService(), 'GET', '/nope')).status).toBe(404)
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
    expect(statusForError(new ServiceError('not_eligible', 'x', { reasonCode: 'share.file' }))).toMatchObject({
      status: 409,
      code: 'not_eligible',
      params: { reasonCode: 'share.file' },
    })
    expect(statusForError(new ServiceError('not_shareable', 'x')).status).toBe(409)
    expect(statusForError(new ServiceError('no_update', 'x')).status).toBe(409)
    expect(statusForError(new ServiceError('submission_failed', 'x')).status).toBe(502)
    expect(statusForError(new ServiceError('manager_unavailable', 'x')).status).toBe(503)
    expect(statusForError(new ServiceError('invalid_input', 'x')).status).toBe(400)

    expect(statusForError(new MarketError('unauthorized', 'x')).status).toBe(401)
    expect(statusForError(new MarketError('forbidden', 'x')).status).toBe(403)
    expect(statusForError(new MarketError('not-found', 'x')).status).toBe(404)
    expect(statusForError(new MarketError('rate-limited', 'x')).status).toBe(429)
    expect(statusForError(new MarketError('timeout', 'x')).status).toBe(504)
    expect(statusForError(new MarketError('contract', 'x')).status).toBe(502)
    expect(statusForError(new MarketError('cancelled', 'x')).status).toBe(499)
    expect(statusForError(new MarketError('network', 'x')).status).toBe(502)

    expect(statusForError(new MarketError('conflict', 'taken', {
      status: 409,
      code: 'conflict',
      details: { reason: 'version_published' },
    }))).toMatchObject({
      status: 409,
      code: 'conflict',
      params: { reason: 'version_published' },
    })

    expect(statusForError(new InstallError('compatibility', 'x')).status).toBe(409)
    expect(statusForError(new InstallError('verify', 'x'))).toMatchObject({ status: 502, code: 'install_verify' })
    expect(statusForError(new InstallError('register', 'x')).status).toBe(500)
    expect(statusForError(new InstallError('register', 'x', 'private diagnostic', 'restored')))
      .toMatchObject({ status: 500, code: 'install_register', params: { recovery: 'restored' } })

    expect(statusForError(new ShareError('unresolved', 'x')).status).toBe(404)
    expect(statusForError(new ShareError('unresolved', 'x', 'skill'))).toMatchObject({
      status: 404,
      code: 'share_unresolved',
      params: { type: 'skill' },
    })
    expect(statusForError(new ShareError('too-large', 'x'))).toMatchObject({ status: 413, code: 'share_too-large' })
    expect(statusForError(new ShareError('invalid-package', 'x'))).toMatchObject({ status: 409, code: 'share_invalid-package' })

    expect(statusForError(new UnsafeArchiveError('x'))).toMatchObject({ status: 422, code: 'unsafe_archive' })
    expect(statusForError(new InstalledStoreError('unsupported_schema', 'x'))).toMatchObject({
      status: 503,
      code: 'local_state_unsupported_schema',
    })
    expect(statusForError(new Error('boom')).status).toBe(500)
  })

  it('keeps the upstream status for a refused request', () => {
    const rejected = (status: number) => statusForError(new MarketError('rejected', 'x', { status }))
    expect(rejected(400).status).toBe(400)
    expect(rejected(422).status).toBe(422)
    // A refusal with no upstream status keeps the historical answer.
    expect(statusForError(new MarketError('rejected', 'x')).status).toBe(409)
  })
})

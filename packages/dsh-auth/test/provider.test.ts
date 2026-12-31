/**
 * Tests for standalone gateway provisioning (`provider.ts`).
 *
 * Contract under test:
 *  - absent `providers.huaqiu` → one `settings.update` carrying the full entry
 *    (display name, `apiKeyEnv: HUAQIU_API_KEY`, `openai-completions`, the
 *    resolved `baseURL`, and the single `auto-model` with declared capacity);
 *  - a second boot with the same environment writes NOTHING (idempotence);
 *  - an `HQ_AI_ENV` switch re-points only the baseURL this product wrote;
 *  - a user-authored baseURL (a proxy) is never overwritten;
 *  - `agent-default-model` is seeded only when the user made no selection;
 *  - a composition without `llm-pi-ai` (or without settings) is skipped, not
 *    failed.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_MODEL_SETTINGS_NS,
  PROVIDER_SETTINGS_NS,
  ensureHuaqiuGatewayProvider,
  huaqiuProviderEntry,
  isManagedGatewayBaseUrl,
  migrateHuaqiuGatewayProvider,
  type SettingsDescriptorView,
  type SettingsPort,
} from '../src/provider.js'
import {
  HUAQIU_WORKBENCH_AUTO_MODEL_ID,
  LEGACY_PROD_AI_GATEWAY_BASE_URL,
  PROD_AI_GATEWAY_BASE_URL,
  resolveAiEndpoints,
} from '../src/gateway.js'

type UpdateMock = ((ns: string, patch: object, expectedRevision?: number) => Promise<void>) & {
  mock: { calls: [string, object, (number | undefined)?][] }
  mockResolvedValue: (value: void) => unknown
  mockRejectedValue: (reason: unknown) => unknown
}

interface FakeSettings extends SettingsPort {
  update: UpdateMock
  descriptors: SettingsDescriptorView[]
}

function fakeSettings(descriptors: SettingsDescriptorView[]): FakeSettings {
  const update = vi.fn().mockResolvedValue(undefined) as unknown as UpdateMock
  return {
    descriptors,
    update,
    describe: () => descriptors,
  }
}

function providerRow(value: unknown, user: unknown = {}): SettingsDescriptorView {
  return { ns: PROVIDER_SETTINGS_NS, value: { providers: value }, user: { providers: user } }
}

const DEFAULT_ROW = (user: unknown = {}): SettingsDescriptorView => ({
  ns: DEFAULT_MODEL_SETTINGS_NS,
  value: { provider: 'deepseek-official', model: 'deepseek-flash' },
  user,
})

const logger = { info: vi.fn(), warn: vi.fn() }

describe('huaqiuProviderEntry', () => {
  it('renders the documented provider profile', () => {
    const entry = huaqiuProviderEntry(resolveAiEndpoints('test', {}))
    expect(entry.displayName).toBe('华秋 AI')
    expect(entry.apiKeyEnv).toBe('HUAQIU_API_KEY')
    expect(entry.api).toBe('openai-completions')
    expect(entry.baseURL).toBe('http://www.fdatasheets.com/user-rest/ai/v1')
    expect(entry.models).toEqual([{
      // The standalone product build seeds its own model id; HQ Edge's
      // supervisor injects `auto-model` into a different DSH home.
      id: HUAQIU_WORKBENCH_AUTO_MODEL_ID,
      name: HUAQIU_WORKBENCH_AUTO_MODEL_ID,
      contextWindow: 1_000_000,
      maxTokens: 256_000,
      input: ['text', 'image'],
    }])
    expect(entry.retryPolicy).toEqual({
      mode: 'normal',
      maxRetries: 5,
      retryableCodes: ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'],
      backoff: { initialDelayMs: 1_000, maxDelayMs: 15_000, jitterRatio: 0.2 },
    })
    expect(entry.streamIdleTimeoutMs).toBe(300_000)
    expect(entry.firstOutputTimeoutMs).toBe(120_000)
  })
})

describe('isManagedGatewayBaseUrl', () => {
  it('treats empty as managed and a custom URL as foreign', () => {
    expect(isManagedGatewayBaseUrl(undefined)).toBe(true)
    expect(isManagedGatewayBaseUrl('')).toBe(true)
    expect(isManagedGatewayBaseUrl('https://ai.eda.cn/api/ai/v1')).toBe(true)
    expect(isManagedGatewayBaseUrl('https://www.eda.cn/user-rest/ai/v1/')).toBe(true)
    expect(isManagedGatewayBaseUrl('http://www.fdatasheets.com/user-rest/ai/v1')).toBe(true)
    expect(isManagedGatewayBaseUrl('http://proxy.local:8080/v1')).toBe(false)
  })
})

describe('ensureHuaqiuGatewayProvider', () => {
  it('seeds provider + default model when neither exists', async () => {
    const settings = fakeSettings([providerRow({}), DEFAULT_ROW()])
    const action = await ensureHuaqiuGatewayProvider(settings, resolveAiEndpoints('prod', {}), logger)
    expect(action).toBe('seeded-provider-and-default')
    expect(settings.update).toHaveBeenCalledTimes(2)
    const [ns, patch] = settings.update.mock.calls[0]!
    expect(ns).toBe(PROVIDER_SETTINGS_NS)
    expect((patch as { providers: Record<string, { baseURL: string }> }).providers.huaqiu!.baseURL)
      .toBe('https://ai.eda.cn/api/ai/v1')
    expect(settings.update.mock.calls[1]).toEqual([
      DEFAULT_MODEL_SETTINGS_NS,
      { provider: 'huaqiu', model: HUAQIU_WORKBENCH_AUTO_MODEL_ID },
    ])
  })

  it('writes nothing on a second boot with the same environment', async () => {
    const settings = fakeSettings([
      providerRow({ huaqiu: huaqiuProviderEntry(resolveAiEndpoints('prod', {})) }),
      DEFAULT_ROW({ provider: 'huaqiu', model: 'auto-model' }),
    ])
    const action = await ensureHuaqiuGatewayProvider(settings, resolveAiEndpoints('prod', {}), logger)
    expect(action).toBe('user-default-kept')
    expect(settings.update).not.toHaveBeenCalled()
  })

  it('re-points a managed baseURL when the environment switches', async () => {
    const settings = fakeSettings([
      providerRow({ huaqiu: huaqiuProviderEntry(resolveAiEndpoints('prod', {})) }),
      DEFAULT_ROW({ provider: 'huaqiu' }),
    ])
    const action = await ensureHuaqiuGatewayProvider(settings, resolveAiEndpoints('test', {}), logger)
    expect(action).toBe('repointed-gateway')
    expect(settings.update).toHaveBeenCalledTimes(1)
    expect(settings.update.mock.calls[0]![1]).toEqual({
      providers: { huaqiu: { baseURL: 'http://www.fdatasheets.com/user-rest/ai/v1' } },
    })
  })

  it('never overwrites a user-authored baseURL', async () => {
    const settings = fakeSettings([
      providerRow({ huaqiu: { ...huaqiuProviderEntry(resolveAiEndpoints('prod', {})), baseURL: 'http://proxy.local/v1' } }),
      DEFAULT_ROW({ provider: 'huaqiu' }),
    ])
    const action = await ensureHuaqiuGatewayProvider(settings, resolveAiEndpoints('test', {}), logger)
    expect(action).toBe('user-default-kept')
    expect(settings.update).not.toHaveBeenCalled()
  })

  it('adds recovery defaults to an existing managed profile without overwriting explicit values', async () => {
    const settings = fakeSettings([
      providerRow({
        huaqiu: {
          displayName: '华秋 AI',
          apiKeyEnv: 'HUAQIU_API_KEY',
          api: 'openai-completions',
          baseURL: 'https://ai.eda.cn/api/ai/v1',
          models: [{ id: HUAQIU_WORKBENCH_AUTO_MODEL_ID, name: HUAQIU_WORKBENCH_AUTO_MODEL_ID }],
          retryPolicy: { mode: 'normal', maxRetries: 2 },
        },
      }),
      DEFAULT_ROW({ provider: 'huaqiu' }),
    ])
    const action = await ensureHuaqiuGatewayProvider(settings, resolveAiEndpoints('prod', {}), logger)
    expect(action).toBe('updated-defaults')
    expect(settings.update).toHaveBeenCalledTimes(1)
    const patch = settings.update.mock.calls[0]![1] as { providers: { huaqiu: Record<string, unknown> } }
    expect(patch.providers.huaqiu).toEqual({
      streamIdleTimeoutMs: 300_000,
      firstOutputTimeoutMs: 120_000,
    })
    // The user's explicit retryPolicy is preserved, not merged or replaced.
    expect(patch.providers.huaqiu.retryPolicy).toBeUndefined()
  })

  it('keeps a default the user chose themselves', async () => {
    const settings = fakeSettings([
      providerRow({}), // no provider yet → provider is seeded …
      DEFAULT_ROW({ provider: 'anthropic', model: 'opus' }), // … but this choice is theirs
    ])
    const action = await ensureHuaqiuGatewayProvider(settings, resolveAiEndpoints('prod', {}), logger)
    expect(action).toBe('seeded-provider')
    expect(settings.update).toHaveBeenCalledTimes(1)
    expect(settings.update.mock.calls[0]![0]).toBe(PROVIDER_SETTINGS_NS)
  })

  it('keeps every other provider the user configured', async () => {
    const settings = fakeSettings([
      providerRow({
        'my-proxy': { displayName: 'Proxy', api: 'openai-completions', baseURL: 'http://p/v1' },
      }),
      DEFAULT_ROW(),
    ])
    await ensureHuaqiuGatewayProvider(settings, resolveAiEndpoints('prod', {}), logger)
    // The patch names only the key being added, so merge semantics preserve
    // the rest of the dict.
    const patch = settings.update.mock.calls[0]![1] as { providers: Record<string, unknown> }
    expect(Object.keys(patch.providers)).toEqual(['huaqiu'])
  })

  it('skips without pi-ai row, without settings, and without default row', async () => {
    expect(await ensureHuaqiuGatewayProvider(null, resolveAiEndpoints('prod', {}), logger))
      .toBe('skipped-no-settings')
    const noRow = fakeSettings([DEFAULT_ROW()])
    expect(await ensureHuaqiuGatewayProvider(noRow, resolveAiEndpoints('prod', {}), logger))
      .toBe('skipped-no-pi-ai-row')
    const noDefault = fakeSettings([providerRow({})])
    expect(await ensureHuaqiuGatewayProvider(noDefault, resolveAiEndpoints('prod', {}), logger))
      .toBe('seeded-provider')
  })
})


interface StatefulSettings extends SettingsPort {
  update: ((ns: string, patch: object, expectedRevision?: number) => Promise<void>) & {
    mock: { calls: [string, object, (number | undefined)?][] }
  }
  descriptorRows: SettingsDescriptorView[]
}

/** Minimal stateful settings store: sparse updates merge into the effective value. */
function statefulSettings(initial: SettingsDescriptorView[]): StatefulSettings {
  let revision = 0
  let rows = initial.map(row => ({ ...row }))
  const update = vi.fn(async (ns: string, patch: object, expectedRevision?: number) => {
    if (expectedRevision !== undefined && expectedRevision !== revision) {
      const error = new Error('settings conflict') as Error & { code?: string }
      error.code = 'SETTINGS_CONFLICT'
      throw error
    }
    const row = rows.find(item => item.ns === ns)
    if (row === undefined) throw new Error(`missing row ${ns}`)
    const merge = (base: unknown, incoming: unknown): unknown => {
      if (typeof incoming !== 'object' || incoming === null || Array.isArray(incoming)) return incoming
      const left = (typeof base === 'object' && base !== null && !Array.isArray(base)
        ? base
        : {}) as Record<string, unknown>
      const next = { ...left } as Record<string, unknown>
      for (const [key, value] of Object.entries(incoming as Record<string, unknown>)) {
        next[key] = merge(left[key], value)
      }
      return next
    }
    rows = rows.map(item => {
      if (item.ns !== ns) return item
      return {
        ...item,
        value: merge(item.value, patch),
        user: merge(item.user, patch),
        revision,
      }
    })
    revision += 1
  }) as unknown as StatefulSettings['update']
  return {
    descriptorRows: rows,
    update,
    describe: () => rows.map(row => ({ ...row, revision })),
  }
}

const hostLogger = { info: vi.fn(), warn: vi.fn() }

const HOST_RECOVERY_DEFAULTS = {
  retryPolicy: {
    mode: 'normal',
    maxRetries: 5,
    retryableCodes: ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'],
    backoff: { initialDelayMs: 1_000, maxDelayMs: 15_000, jitterRatio: 0.2 },
  },
  streamIdleTimeoutMs: 300_000,
  firstOutputTimeoutMs: 120_000,
}

describe('standalone legacy PROD provider migration', () => {
  it('repoints a legacy PROD provider only, preserving metadata and default selection', async () => {
    const legacyProvider = {
      displayName: '华秋 AI',
      apiKeyEnv: 'HUAQIU_API_KEY',
      api: 'openai-completions',
      baseURL: `${LEGACY_PROD_AI_GATEWAY_BASE_URL}/`,
      models: [{ id: HUAQIU_WORKBENCH_AUTO_MODEL_ID, name: 'custom-name', contextWindow: 1_000_000 }],
      customKnob: true,
    }
    const settings = statefulSettings([
      providerRow({ huaqiu: legacyProvider, other: { baseURL: 'https://other.example/v1' } }),
      {
        ns: DEFAULT_MODEL_SETTINGS_NS,
        value: { provider: 'other', model: 'other-model' },
        user: { provider: 'other', model: 'other-model' },
      },
    ])
    const action = await ensureHuaqiuGatewayProvider(
      settings,
      resolveAiEndpoints('prod', {}),
      hostLogger,
    )
    expect(action).toBe('repointed-gateway')
    expect(settings.update).toHaveBeenCalledTimes(1)
    expect(settings.update.mock.calls[0]![1]).toEqual({
      providers: {
        huaqiu: {
          baseURL: PROD_AI_GATEWAY_BASE_URL,
          retryPolicy: {
            mode: 'normal',
            maxRetries: 5,
            retryableCodes: ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'],
            backoff: { initialDelayMs: 1_000, maxDelayMs: 15_000, jitterRatio: 0.2 },
          },
          streamIdleTimeoutMs: 300_000,
          firstOutputTimeoutMs: 120_000,
        },
      },
    })
    const after = settings.describe().find(row => row.ns === PROVIDER_SETTINGS_NS)!.value as {
      providers: Record<string, Record<string, unknown>>
    }
    expect(after.providers.huaqiu).toEqual({
      ...legacyProvider,
      baseURL: PROD_AI_GATEWAY_BASE_URL,
      retryPolicy: {
        mode: 'normal',
        maxRetries: 5,
        retryableCodes: ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'],
        backoff: { initialDelayMs: 1_000, maxDelayMs: 15_000, jitterRatio: 0.2 },
      },
      streamIdleTimeoutMs: 300_000,
      firstOutputTimeoutMs: 120_000,
    })
    expect(after.providers.other).toEqual({ baseURL: 'https://other.example/v1' })
    // The user's explicit default selection is preserved.
    expect(settings.describe().find(row => row.ns === DEFAULT_MODEL_SETTINGS_NS)!.value)
      .toEqual({ provider: 'other', model: 'other-model' })

    // Second activation is a no-op.
    const second = await ensureHuaqiuGatewayProvider(
      settings,
      resolveAiEndpoints('prod', {}),
      hostLogger,
    )
    expect(second).toBe('user-default-kept')
    expect(settings.update).toHaveBeenCalledTimes(1)
  })

  it('leaves a custom provider URL that merely starts with the legacy path untouched', async () => {
    const settings = fakeSettings([
      providerRow({
        huaqiu: {
          ...huaqiuProviderEntry(resolveAiEndpoints('prod', {})),
          baseURL: `${LEGACY_PROD_AI_GATEWAY_BASE_URL}/custom`,
        },
      }),
      DEFAULT_ROW({ provider: 'huaqiu' }),
    ])
    const action = await ensureHuaqiuGatewayProvider(
      settings,
      resolveAiEndpoints('prod', {}),
      hostLogger,
    )
    expect(action).toBe('user-default-kept')
    expect(settings.update).not.toHaveBeenCalled()
  })
})

describe('migrateHuaqiuGatewayProvider (HQ Edge host mode)', () => {
  it('migrates an exactly-legacy PROD provider with a guarded sparse update', async () => {
    const legacyProvider = {
      displayName: '华秋 AI',
      apiKeyEnv: 'HUAQIU_API_KEY',
      api: 'openai-completions',
      baseURL: `  ${LEGACY_PROD_AI_GATEWAY_BASE_URL}//  `,
      models: [{ id: 'auto-model', name: 'auto-model', contextWindow: 1_000_000 }],
      customKnob: true,
    }
    const settings = statefulSettings([
      providerRow({ huaqiu: legacyProvider, other: { baseURL: 'https://other.example/v1' } }),
      DEFAULT_ROW({ provider: 'huaqiu', model: 'auto-model' }),
    ])
    const action = await migrateHuaqiuGatewayProvider(settings, PROD_AI_GATEWAY_BASE_URL, hostLogger)
    expect(action).toBe('migrated-gateway')
    expect(settings.update).toHaveBeenCalledTimes(1)
    const [ns, patch, revision] = settings.update.mock.calls[0]!
    expect(ns).toBe(PROVIDER_SETTINGS_NS)
    expect(patch).toEqual({
      providers: { huaqiu: { baseURL: PROD_AI_GATEWAY_BASE_URL, ...HOST_RECOVERY_DEFAULTS } },
    })
    expect(typeof revision).toBe('number')
    const after = settings.describe().find(row => row.ns === PROVIDER_SETTINGS_NS)!.value as {
      providers: Record<string, Record<string, unknown>>
    }
    expect(after.providers.huaqiu).toEqual({
      ...legacyProvider,
      baseURL: PROD_AI_GATEWAY_BASE_URL,
      ...HOST_RECOVERY_DEFAULTS,
    })
    expect(after.providers.other).toEqual({ baseURL: 'https://other.example/v1' })
    // No default/model seeding happens in host mode.
    expect(settings.update.mock.calls.filter(call => call[0] === DEFAULT_MODEL_SETTINGS_NS)).toHaveLength(0)

    const second = await migrateHuaqiuGatewayProvider(settings, PROD_AI_GATEWAY_BASE_URL, hostLogger)
    expect(second).toBe('unchanged')
    expect(settings.update).toHaveBeenCalledTimes(1)
  })

  it('migrates a legacy provider to an explicit target gateway', async () => {
    const settings = statefulSettings([
      providerRow({ huaqiu: { baseURL: LEGACY_PROD_AI_GATEWAY_BASE_URL } }),
    ])
    const action = await migrateHuaqiuGatewayProvider(settings, 'https://custom.example/v1/', hostLogger)
    expect(action).toBe('migrated-gateway')
    expect(settings.update.mock.calls[0]![1]).toEqual({
      providers: { huaqiu: { baseURL: 'https://custom.example/v1', ...HOST_RECOVERY_DEFAULTS } },
    })
  })

  it('adds recovery defaults in host mode while preserving TEST, custom and new PROD URLs', async () => {
    for (const baseURL of [
      'http://www.fdatasheets.com/user-rest/ai/v1',
      'https://custom.example/v1',
      PROD_AI_GATEWAY_BASE_URL,
      `${LEGACY_PROD_AI_GATEWAY_BASE_URL}/custom`,
    ]) {
      const settings = statefulSettings([
        providerRow({ huaqiu: { baseURL, displayName: 'Custom name', customKnob: true } }),
        DEFAULT_ROW({ provider: 'huaqiu', model: 'auto-model' }),
      ])
      const action = await migrateHuaqiuGatewayProvider(settings, PROD_AI_GATEWAY_BASE_URL, hostLogger)
      expect(action).toBe('updated-defaults')
      expect(settings.update).toHaveBeenCalledTimes(1)
      const patch = settings.update.mock.calls[0]![1] as { providers: { huaqiu: Record<string, unknown> } }
      expect(patch.providers.huaqiu).toEqual(HOST_RECOVERY_DEFAULTS)
      const after = settings.describe().find(row => row.ns === PROVIDER_SETTINGS_NS)!.value as {
        providers: Record<string, Record<string, unknown>>
      }
      expect(after.providers.huaqiu).toMatchObject({
        baseURL,
        displayName: 'Custom name',
        customKnob: true,
        ...HOST_RECOVERY_DEFAULTS,
      })
      expect(await migrateHuaqiuGatewayProvider(settings, PROD_AI_GATEWAY_BASE_URL, hostLogger))
        .toBe('unchanged')
      expect(settings.update).toHaveBeenCalledTimes(1)
    }

    const absent = fakeSettings([providerRow({ other: { baseURL: 'https://other/v1' } }), DEFAULT_ROW()])
    expect(await migrateHuaqiuGatewayProvider(absent, PROD_AI_GATEWAY_BASE_URL, hostLogger))
      .toBe('unchanged')
    expect(absent.update).not.toHaveBeenCalled()
  })

  it('preserves explicit recovery settings in host mode and only fills missing defaults', async () => {
    const explicitRetry = { mode: 'normal', maxRetries: 2 }
    const settings = statefulSettings([
      providerRow({
        huaqiu: {
          baseURL: PROD_AI_GATEWAY_BASE_URL,
          retryPolicy: explicitRetry,
          streamIdleTimeoutMs: 42,
        },
      }),
    ])
    const action = await migrateHuaqiuGatewayProvider(settings, PROD_AI_GATEWAY_BASE_URL, hostLogger)
    expect(action).toBe('updated-defaults')
    const patch = settings.update.mock.calls[0]![1] as { providers: { huaqiu: Record<string, unknown> } }
    expect(patch.providers.huaqiu).toEqual({ firstOutputTimeoutMs: 120_000 })
    const after = settings.describe().find(row => row.ns === PROVIDER_SETTINGS_NS)!.value as {
      providers: Record<string, Record<string, unknown>>
    }
    expect(after.providers.huaqiu).toMatchObject({
      baseURL: PROD_AI_GATEWAY_BASE_URL,
      retryPolicy: explicitRetry,
      streamIdleTimeoutMs: 42,
      firstOutputTimeoutMs: 120_000,
    })
  })

  it('skips without settings or without the pi-ai row and never seeds defaults', async () => {
    expect(await migrateHuaqiuGatewayProvider(null, PROD_AI_GATEWAY_BASE_URL, hostLogger))
      .toBe('skipped-no-settings')
    const noRow = fakeSettings([DEFAULT_ROW()])
    expect(await migrateHuaqiuGatewayProvider(noRow, PROD_AI_GATEWAY_BASE_URL, hostLogger))
      .toBe('skipped-no-pi-ai-row')
    expect(noRow.update).not.toHaveBeenCalled()
  })

  it('re-reads on a settings conflict and does not overwrite an intervening user edit', async () => {
    let rows: SettingsDescriptorView[] = [providerRow({
      huaqiu: { baseURL: LEGACY_PROD_AI_GATEWAY_BASE_URL, ...HOST_RECOVERY_DEFAULTS },
    })]
    let revision = 0
    const update = vi.fn(async (_ns: string, _patch: object, _expectedRevision?: number) => {
      // Simulate a user editing the provider to a custom URL between the
      // describe() read and the conditional write.
      rows = [providerRow({
        huaqiu: { baseURL: 'https://user-proxy.example/v1', ...HOST_RECOVERY_DEFAULTS },
      })]
      revision += 1
      const error = new Error('conflict') as Error & { code?: string }
      error.code = 'SETTINGS_CONFLICT'
      throw error
    })
    const settings: SettingsPort = {
      describe: () => rows.map(row => ({ ...row, revision })),
      update,
    }
    const action = await migrateHuaqiuGatewayProvider(settings, PROD_AI_GATEWAY_BASE_URL, hostLogger)
    expect(action).toBe('unchanged')
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('retries a transient conflict when the provider is still legacy', async () => {
    let calls = 0
    let baseURL = LEGACY_PROD_AI_GATEWAY_BASE_URL
    const update = vi.fn(async (_ns: string, patch: object) => {
      calls += 1
      if (calls === 1) {
        const error = new Error('conflict') as Error & { code?: string }
        error.code = 'SETTINGS_CONFLICT'
        throw error
      }
      baseURL = ((patch as { providers: { huaqiu: { baseURL: string } } }).providers.huaqiu.baseURL)
    })
    const settings: SettingsPort = {
      describe: () => [providerRow({ huaqiu: { baseURL, ...HOST_RECOVERY_DEFAULTS } })],
      update,
    }
    const action = await migrateHuaqiuGatewayProvider(settings, PROD_AI_GATEWAY_BASE_URL, hostLogger)
    expect(action).toBe('migrated-gateway')
    expect(update).toHaveBeenCalledTimes(2)
    expect(baseURL).toBe(PROD_AI_GATEWAY_BASE_URL)
  })

  it('warns and reports no success when the settings API rejects the write', async () => {
    const warn = vi.fn()
    const settings = fakeSettings([
      providerRow({ huaqiu: { baseURL: LEGACY_PROD_AI_GATEWAY_BASE_URL } }),
    ])
    settings.update.mockRejectedValue(new Error('read-only configuration'))
    const action = await migrateHuaqiuGatewayProvider(
      settings,
      PROD_AI_GATEWAY_BASE_URL,
      { info: vi.fn(), warn },
    )
    expect(action).toBe('write-rejected')
    expect(warn).toHaveBeenCalledWith(
      'Huaqiu AI gateway migration write was rejected',
      expect.objectContaining({ ns: PROVIDER_SETTINGS_NS }),
    )
  })

  it('warns and reports no success when the effective route remains legacy after a write', async () => {
    const warn = vi.fn()
    const settings = fakeSettings([
      providerRow({ huaqiu: { baseURL: LEGACY_PROD_AI_GATEWAY_BASE_URL } }),
    ])
    // update resolves but the mock store's effective value did not change.
    const action = await migrateHuaqiuGatewayProvider(
      settings,
      PROD_AI_GATEWAY_BASE_URL,
      { info: vi.fn(), warn },
    )
    expect(action).toBe('write-rejected')
    expect(warn).toHaveBeenCalledWith(
      'Huaqiu AI gateway migration write did not take effect',
      expect.objectContaining({ ns: PROVIDER_SETTINGS_NS }),
    )
  })
})

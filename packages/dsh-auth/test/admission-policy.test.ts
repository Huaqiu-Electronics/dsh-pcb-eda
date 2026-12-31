import { describe, expect, it } from 'vitest'
import {
  createHuaqiuAdmissionPolicy,
  resolveHuaqiuAdmissionEndpoint,
} from '../src/index.js'
import { resolveAiEndpoints } from '../src/gateway.js'

describe('managed Huaqiu admission policy', () => {
  it('registers the same defaults in desktop and HQ Edge host mode', () => {
    const endpoints = resolveAiEndpoints('prod', {})
    const expected = {
      provider: 'huaqiu',
      endpoint: endpoints.gatewayBaseUrl,
      maxConcurrent: 2,
      maxAdmissionWaitMs: 120_000,
      circuit: {
        failureThreshold: 3,
        failureWindowMs: 60_000,
        initialCooldownMs: 30_000,
        maxCooldownMs: 120_000,
        recoveryJitterMs: 10_000,
      },
    }
    expect(createHuaqiuAdmissionPolicy(endpoints)).toEqual(expected)
    expect(createHuaqiuAdmissionPolicy({ gatewayBaseUrl: endpoints.gatewayBaseUrl })).toEqual(expected)
  })

  it('resolves the admission route endpoint for both host modes', () => {
    const overlay = { aiGatewayBaseUrl: 'https://edge.example/ai/v1/' }
    expect(resolveHuaqiuAdmissionEndpoint(true, overlay)).toBe('https://edge.example/ai/v1')
    expect(resolveHuaqiuAdmissionEndpoint(false, overlay)).toBe('https://edge.example/ai/v1')
    expect(resolveHuaqiuAdmissionEndpoint(false, {})).toBe(resolveAiEndpoints('prod', {}).gatewayBaseUrl)
  })
})

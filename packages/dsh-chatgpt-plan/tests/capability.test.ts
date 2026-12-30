import { describe, expect, it, vi } from 'vitest'
import {
  PlanBridgeError,
  resolveChatgptPlanHost,
  sanitizePlanStatus,
  toPlanErrorEnvelope,
} from '../src/capability.js'
import type { PlanStatus } from '../src/types.js'
import { fakeHost, sampleStatus } from './helpers.js'

describe('host capability resolution', () => {
  it('returns undefined on an unmodified Harness context', () => {
    expect(resolveChatgptPlanHost({ get: () => undefined })).toBeUndefined()
    expect(resolveChatgptPlanHost({})).toBeUndefined()
    expect(resolveChatgptPlanHost(undefined)).toBeUndefined()
    expect(resolveChatgptPlanHost({ chatgptPlan: { getStatus: 'not-a-function' } })).toBeUndefined()
  })

  it('resolves through ctx.get and forwards calls with the service as receiver', async () => {
    const host = fakeHost()
    const ctx = { get: vi.fn((name: string) => name === 'chatgptPlan' ? host : undefined) }
    const resolved = resolveChatgptPlanHost(ctx)
    expect(resolved).toBeDefined()
    expect(ctx.get).toHaveBeenCalledWith('chatgptPlan')
    const status = await resolved!.getStatus()
    expect(status).toMatchObject({ state: 'connected', selectedRegistrationId: 'reg-abc' })
    await resolved!.startSignIn({ registrationId: 'reg-abc', forceConsent: true })
    expect(host.startSignIn).toHaveBeenCalledWith({ registrationId: 'reg-abc', forceConsent: true })
    await resolved!.startSignIn()
    expect(host.startSignIn).toHaveBeenLastCalledWith(undefined)
    await resolved!.cancelSignIn('attempt-1')
    expect(host.cancelSignIn).toHaveBeenCalledWith('attempt-1')
    await resolved!.cancelSignIn()
    expect(host.cancelSignIn).toHaveBeenLastCalledWith(undefined)
    await resolved!.selectAccount('reg-abc')
    expect(host.selectAccount).toHaveBeenCalledWith('reg-abc')
    await resolved!.signOut('reg-abc')
    expect(host.signOut).toHaveBeenCalledWith('reg-abc')
    await resolved!.refreshModels()
    await resolved!.acknowledgeExplanation()
    await resolved!.submitCallbackUrl('attempt-1', 'http://127.0.0.1:1455/auth/callback?code=x')
    expect(host.submitCallbackUrl).toHaveBeenCalledWith('attempt-1', 'http://127.0.0.1:1455/auth/callback?code=x')
  })

  it('fails a malformed host status instead of passing it through', async () => {
    const host = fakeHost({ getStatus: vi.fn(async () => 'garbage' as unknown as PlanStatus) })
    const resolved = resolveChatgptPlanHost({ chatgptPlan: host })!
    await expect(resolved.getStatus()).rejects.toMatchObject({ code: 'PLAN_CAPABILITY_INVALID', status: 502 })
  })
})

describe('safe status projection', () => {
  it('keeps only the documented fields and drops anything secret-shaped', () => {
    const raw = {
      ...sampleStatus(),
      accessToken: 'secret-access-token',
      refreshToken: 'secret-refresh-token',
      selected: {
        ...sampleStatus().selected!,
        accessToken: 'nested-secret',
        authorizationUrl: 'https://auth.openai.com/api/accounts/authorize?code=secret',
      },
      provider: { id: 'openai-chatgpt-plan', name: 'ChatGPT plan', token: 'provider-secret' },
    }
    const status = sanitizePlanStatus(raw)!
    const serialized = JSON.stringify(status)
    expect(serialized).not.toContain('secret')
    expect(serialized).not.toContain('authorizationUrl')
    expect(status.selected).toEqual(sampleStatus().selected)
    expect(Object.keys(status).sort()).toEqual([
      'accounts', 'available', 'explanationShown', 'provider', 'selected', 'selectedRegistrationId',
      'settingsUrl', 'state', 'usageUrl',
    ])
  })

  it('repairs unsafe links and unknown enum values with safe defaults', () => {
    const status = sanitizePlanStatus({
      ...sampleStatus(),
      state: 'made-up-state',
      usageUrl: 'javascript:alert(1)',
      settingsUrl: 'http://insecure.example',
      accounts: [
        { ...sampleStatus().accounts[0], state: 'weird', planEnabled: 'yes', grantedScopes: ['ok', 4] },
        { id: 'missing-label' },
        'not-an-account',
      ],
    })!
    expect(status.state).toBe('signed-out')
    expect(status.usageUrl).toBe('https://chatgpt.com/settings/usage')
    expect(status.settingsUrl).toBe('https://chatgpt.com/settings')
    expect(status.accounts).toHaveLength(1)
    expect(status.accounts[0]).toMatchObject({ state: 'signed-out', planEnabled: false, grantedScopes: ['ok'] })
  })
})

describe('error projection', () => {
  it('keeps structured Harness facts and strips unknown error detail', () => {
    expect(toPlanErrorEnvelope(new PlanBridgeError('bridge failed', 'PLAN_CAPABILITY_INVALID', 502))).toEqual({
      code: 'PLAN_CAPABILITY_INVALID', message: 'bridge failed', status: 502,
    })
    expect(toPlanErrorEnvelope({
      code: 'PLAN_NOT_ELIGIBLE',
      message: 'This account is not eligible.',
      status: 403,
      requestId: 'req_123',
      providerErrorCode: 'subscription_sharing_user_not_eligible',
      stack: 'secret stack with token',
    })).toEqual({
      code: 'PLAN_NOT_ELIGIBLE',
      message: 'This account is not eligible.',
      status: 403,
      requestId: 'req_123',
      providerErrorCode: 'subscription_sharing_user_not_eligible',
    })
    expect(toPlanErrorEnvelope(new Error('Bearer secret-token leaked'))).toEqual({
      code: 'PLAN_HOST_ERROR',
      message: 'The ChatGPT plan host request failed. Try again, or restart the app if the problem continues.',
    })
  })
})

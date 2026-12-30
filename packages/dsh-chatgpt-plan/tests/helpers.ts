import { vi } from 'vitest'
import type { PlanHostCapability, PlanStatus } from '../src/types.js'

export function sampleStatus(overrides: Partial<PlanStatus> = {}): PlanStatus {
  const account = {
    id: 'reg-abc',
    label: 'plan@example.com',
    email: 'plan@example.com',
    planEnabled: true,
    grantedScopes: ['openid', 'chatgpt.tokens.use.direct'],
    state: 'connected' as const,
    selected: true,
    reauthRequired: false,
    tokensPresent: true,
    revocationUnconfirmed: false,
  }
  return {
    available: true,
    state: 'connected',
    selectedRegistrationId: 'reg-abc',
    selected: account,
    accounts: [account],
    explanationShown: false,
    usageUrl: 'https://chatgpt.com/settings/usage',
    settingsUrl: 'https://chatgpt.com/settings',
    provider: { id: 'openai-chatgpt-plan', name: 'ChatGPT plan' },
    ...overrides,
  }
}

export function fakeHost(overrides: Partial<PlanHostCapability> = {}): PlanHostCapability {
  const status = sampleStatus()
  return {
    getStatus: vi.fn(async () => status),
    startSignIn: vi.fn(async () => ({
      attemptId: 'attempt-1', mode: 'register' as const, startedAt: 1, expiresAt: 2,
    })),
    cancelSignIn: vi.fn(async () => status),
    submitCallbackUrl: vi.fn(async () => status),
    selectAccount: vi.fn(async () => status),
    refreshModels: vi.fn(async () => status),
    acknowledgeExplanation: vi.fn(async () => status),
    signOut: vi.fn(async () => status),
    ...overrides,
  }
}

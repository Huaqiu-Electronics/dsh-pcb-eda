// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ChatgptPlanSection, type ChatgptPlanTranslate } from '../src/client/ChatgptPlanSection.js'
import type { PlanTransport } from '../src/client/transport.js'
import type {
  PlanAccountStatus,
  PlanMutationResponse,
  PlanSignInStartResponse,
  PlanStatus,
  PlanStatusResponse,
} from '../src/types.js'
import { zh } from '../src/client/locales.js'
import { sampleStatus } from './helpers.js'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const t: ChatgptPlanTranslate = key => zh[key]

const mounted: Array<{ root: Root; container: HTMLElement }> = []

afterEach(async () => {
  for (const entry of mounted.splice(0)) {
    await act(async () => { entry.root.unmount() })
    entry.container.remove()
  }
})

async function flush(): Promise<void> {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
}

async function mount(element: ReactElement): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  mounted.push({ root, container })
  await act(async () => { root.render(element) })
  await flush()
  return container
}

function okStatus(status: PlanStatus): PlanMutationResponse {
  return { ok: true, status }
}

interface TransportDouble {
  transport: PlanTransport
  status: ReturnType<typeof vi.fn>
  startSignIn: ReturnType<typeof vi.fn>
  cancelSignIn: ReturnType<typeof vi.fn>
  selectAccount: ReturnType<typeof vi.fn>
  signOut: ReturnType<typeof vi.fn>
  refreshModels: ReturnType<typeof vi.fn>
  acknowledgeExplanation: ReturnType<typeof vi.fn>
}

function transportDouble(initial: PlanStatusResponse | (() => Promise<PlanStatusResponse>)): TransportDouble {
  const statusResult = typeof initial === 'function' ? initial : () => Promise.resolve(initial)
  const status = vi.fn(statusResult)
  const startSignIn = vi.fn(async (): Promise<PlanSignInStartResponse> => ({
    ok: true, pending: { attemptId: 'attempt-1', mode: 'register', startedAt: 1, expiresAt: 2 },
  }))
  const cancelSignIn = vi.fn(async () => okStatus(sampleStatus()))
  const selectAccount = vi.fn(async () => okStatus(sampleStatus()))
  const signOut = vi.fn(async () => okStatus(sampleStatus()))
  const refreshModels = vi.fn(async () => okStatus(sampleStatus()))
  const acknowledgeExplanation = vi.fn(async () => okStatus(sampleStatus({ explanationShown: true })))
  return {
    transport: {
      status, startSignIn, cancelSignIn, selectAccount, signOut, refreshModels, acknowledgeExplanation,
    },
    status, startSignIn, cancelSignIn, selectAccount, signOut, refreshModels, acknowledgeExplanation,
  }
}

function button(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll('button')].find(element => element.textContent === label)
}

function buttons(container: HTMLElement, label: string): HTMLButtonElement[] {
  return [...container.querySelectorAll('button')].filter(element => element.textContent === label)
}

async function click(element: Element | undefined | null): Promise<void> {
  if (element === null || element === undefined) throw new Error('expected element to click')
  await act(async () => { (element as HTMLElement).click() })
  await flush()
}

function signedOutStatus(): PlanStatus {
  return {
    ...sampleStatus(),
    state: 'signed-out',
    selectedRegistrationId: undefined,
    selected: undefined,
    accounts: [],
  }
}

function account(overrides: Partial<PlanAccountStatus> = {}): PlanAccountStatus {
  return {
    id: 'reg-abc',
    label: 'plan@example.com',
    email: 'plan@example.com',
    planEnabled: true,
    grantedScopes: ['openid', 'chatgpt.tokens.use.direct'],
    state: 'connected',
    selected: true,
    reauthRequired: false,
    tokensPresent: true,
    revocationUnconfirmed: false,
    ...overrides,
  }
}

describe('ChatGPT settings section', () => {
  it('shows Continue with ChatGPT and the usage link while signed out', async () => {
    const double = transportDouble({ ok: true, capability: 'available', status: signedOutStatus() })
    const container = await mount(<ChatgptPlanSection t={t} transport={double.transport} />)
    expect(container.textContent).toContain(zh.signInCta)
    expect(container.querySelectorAll('[data-account-id]')).toHaveLength(0)
    const usage = [...container.querySelectorAll('a')].find(link => link.textContent === zh.manageUsage)
    expect(usage?.getAttribute('href')).toBe('https://chatgpt.com/settings/usage')
    expect(usage?.getAttribute('target')).toBe('_blank')
    expect(usage?.getAttribute('rel')).toBe('noopener noreferrer')
    expect(container.textContent).not.toContain(zh.explanationTitle)

    await click(button(container, zh.signInCta))
    expect(double.startSignIn).toHaveBeenCalledWith({})
    expect(double.status).toHaveBeenCalledTimes(2)
  })

  it('reports a missing host capability without crashing or offering sign-in', async () => {
    const double = transportDouble({ ok: true, capability: 'missing' })
    const container = await mount(<ChatgptPlanSection t={t} transport={double.transport} />)
    expect(container.textContent).toContain(zh.unavailable)
    expect(container.querySelectorAll('button')).toHaveLength(0)
  })

  it('reports a profile without a credential store', async () => {
    const double = transportDouble({
      ok: true,
      capability: 'available',
      status: { ...signedOutStatus(), available: false },
    })
    const container = await mount(<ChatgptPlanSection t={t} transport={double.transport} />)
    expect(container.textContent).toContain(zh.unavailableStore)
    expect(container.querySelectorAll('button')).toHaveLength(0)
  })

  it('offers retry when the initial status request fails', async () => {
    const double = transportDouble(async () => {
      if (double.status.mock.calls.length === 1) {
        return { ok: false, error: { code: 'TRANSPORT', message: 'offline' } }
      }
      return { ok: true, capability: 'available', status: signedOutStatus() }
    })
    const container = await mount(<ChatgptPlanSection t={t} transport={double.transport} />)
    expect(container.textContent).toContain(zh.errorTransport)
    await click(button(container, zh.retry))
    expect(container.textContent).toContain(zh.signInCta)
  })

  it('renders the connected account, one-time explanation, and account actions', async () => {
    const connected = sampleStatus({ explanationShown: false })
    const double = transportDouble({ ok: true, capability: 'available', status: connected })
    const container = await mount(<ChatgptPlanSection t={t} transport={double.transport} />)

    const card = container.querySelector('[data-account-id="reg-abc"]')
    expect(card?.textContent).toContain('plan@example.com')
    expect(card?.textContent).toContain(zh.activeAccount)
    expect(card?.textContent).toContain(zh.stateConnected)
    expect(card?.textContent).toContain(zh.scopesLabel)
    expect(card?.textContent).toContain('chatgpt.tokens.use.direct')
    expect(container.textContent).toContain(zh.explanationTitle)
    expect(container.textContent).toContain(zh.explanationBody)

    await click(button(container, zh.explanationAck))
    expect(double.acknowledgeExplanation).toHaveBeenCalledTimes(1)
    expect(container.textContent).not.toContain(zh.explanationTitle)

    await click(button(container, zh.refreshModels))
    expect(double.refreshModels).toHaveBeenCalledTimes(1)

    await click(button(container, zh.addAccount))
    expect(double.startSignIn).toHaveBeenCalledWith({})

    await click(button(container, zh.signOut))
    expect(double.signOut).toHaveBeenCalledWith('reg-abc')
  })

  it('selects another saved account and enables plan access for a plan-disabled account', async () => {
    const first = account()
    const second = account({
      id: 'reg-def', label: 'second@example.com', email: 'second@example.com',
      selected: false, planEnabled: false, state: 'plan-disabled', grantedScopes: ['openid'],
    })
    const status = sampleStatus({
      accounts: [first, second], selected: first, explanationShown: true,
    })
    const double = transportDouble({ ok: true, capability: 'available', status })
    double.selectAccount.mockResolvedValueOnce(okStatus(sampleStatus({
      selectedRegistrationId: 'reg-def',
      selected: { ...second, selected: true },
      accounts: [{ ...first, selected: false }, { ...second, selected: true }],
      explanationShown: true,
    })))
    const container = await mount(<ChatgptPlanSection t={t} transport={double.transport} />)

    const secondCard = container.querySelector('[data-account-id="reg-def"]') as HTMLElement
    expect(secondCard.textContent).toContain(zh.statePlanDisabled)
    await click(button(secondCard, zh.selectAccount))
    expect(double.selectAccount).toHaveBeenCalledWith('reg-def')

    const selectedSecondCard = container.querySelector('[data-account-id="reg-def"]') as HTMLElement
    expect(selectedSecondCard.textContent).toContain(zh.activeAccount)
    await click(button(selectedSecondCard, zh.enablePlan))
    expect(double.startSignIn).toHaveBeenCalledWith({ registrationId: 'reg-def', forceConsent: true })
  })

  it('asks for reauthorization on a reauth-required account without offering refresh', async () => {
    const reauth = account({ state: 'reauth-required', reauthRequired: true })
    const status = sampleStatus({ state: 'reauth-required', selected: reauth, accounts: [reauth] })
    const double = transportDouble({ ok: true, capability: 'available', status })
    const container = await mount(<ChatgptPlanSection t={t} transport={double.transport} />)
    expect(container.textContent).toContain(zh.reauthNotice)
    expect(container.textContent).toContain(zh.stateReauth)
    expect(button(container, zh.refreshModels)).toBeUndefined()
    await click(button(container, zh.reauthAction))
    expect(double.startSignIn).toHaveBeenCalledWith({ registrationId: 'reg-abc' })
  })

  it('shows the limit notice and keeps usage and refresh actions available', async () => {
    const limited = account({ state: 'limit', limitPausedAt: 123 })
    const status = sampleStatus({ state: 'limit', selected: limited, accounts: [limited], explanationShown: true })
    const double = transportDouble({ ok: true, capability: 'available', status })
    const container = await mount(<ChatgptPlanSection t={t} transport={double.transport} />)
    expect(container.textContent).toContain(zh.limitNotice)
    expect([...container.querySelectorAll('a')].filter(link => link.textContent === zh.manageUsage).length)
      .toBeGreaterThanOrEqual(2)
    await click(button(container, zh.refreshModels))
    expect(double.refreshModels).toHaveBeenCalledTimes(1)
  })

  it('shows plan-not-granted and unconfirmed revocation notices', async () => {
    const disabled = account({
      planEnabled: false, state: 'plan-disabled', revocationUnconfirmed: true,
      grantedScopes: ['openid'],
    })
    const status = sampleStatus({ state: 'plan-disabled', selected: disabled, accounts: [disabled] })
    const double = transportDouble({ ok: true, capability: 'available', status })
    const container = await mount(<ChatgptPlanSection t={t} transport={double.transport} />)
    expect(container.textContent).toContain(zh.planNotEnabledNotice)
    expect(container.textContent).toContain(zh.revokedNotice)
    const settings = [...container.querySelectorAll('a')].find(link => link.textContent === zh.revokedLink)
    expect(settings?.getAttribute('href')).toBe('https://chatgpt.com/settings')
    expect(settings?.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('shows catalog discovery errors with a refresh action', async () => {
    const status = sampleStatus({
      explanationShown: true,
      catalogError: 'Model list unavailable: subscription_sharing_user_not_eligible',
    })
    const double = transportDouble({ ok: true, capability: 'available', status })
    const container = await mount(<ChatgptPlanSection t={t} transport={double.transport} />)
    expect(container.textContent).toContain(zh.catalogErrorTitle)
    expect(container.textContent).toContain(zh.catalogErrorHint)
    expect(container.textContent).toContain('subscription_sharing_user_not_eligible')
  })

  it('keeps a pending sign-in separate from the existing connected account and cancels it', async () => {
    const connected = account()
    const status = sampleStatus({
      accounts: [connected],
      selected: connected,
      explanationShown: true,
      state: 'connecting',
      pending: { attemptId: 'attempt-9', mode: 'reauth', registrationId: 'reg-abc', startedAt: 1, expiresAt: 2 },
    })
    const double = transportDouble({ ok: true, capability: 'available', status })
    const container = await mount(<ChatgptPlanSection t={t} transport={double.transport} />)
    expect(container.textContent).toContain(zh.pendingTitle)
    expect(container.querySelector('[data-account-id="reg-abc"]')?.textContent).toContain(zh.stateConnected)
    await click(button(container, zh.cancel))
    expect(double.cancelSignIn).toHaveBeenCalledWith('attempt-9')
  })

  it('polls while a sign-in is pending and reflects the connected result', async () => {
    const connected = sampleStatus({ explanationShown: true })
    const pending = sampleStatus({
      state: 'connecting',
      pending: { attemptId: 'attempt-1', mode: 'register', startedAt: 1, expiresAt: 2 },
      selectedRegistrationId: undefined,
      selected: undefined,
      accounts: [],
    })
    const double = transportDouble(async () => {
      return double.status.mock.calls.length <= 1
        ? { ok: true, capability: 'available', status: pending }
        : { ok: true, capability: 'available', status: connected }
    })
    const container = await mount(<ChatgptPlanSection t={t} transport={double.transport} pollIntervalMs={5} />)
    expect(container.textContent).toContain(zh.pendingTitle)
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 40)) })
    expect(container.textContent).toContain(zh.stateConnected)
    expect(container.textContent).not.toContain(zh.pendingTitle)
  })

  it('surfaces localized action failures and leaves the account list in place', async () => {
    const status = sampleStatus({ explanationShown: true })
    const double = transportDouble({ ok: true, capability: 'available', status })
    double.signOut.mockResolvedValueOnce({
      ok: false,
      error: { code: 'PLAN_NOT_ELIGIBLE', message: 'raw host message' },
    })
    const container = await mount(<ChatgptPlanSection t={t} transport={double.transport} />)
    await click(button(container, zh.signOut))
    const alert = container.querySelector('[role="alert"]')
    expect(alert?.textContent).toBe(zh.errorNotEligible)
    expect(container.querySelector('[data-account-id="reg-abc"]')).not.toBeNull()
    expect(button(container, zh.signOut)?.disabled).toBe(false)
  })
})

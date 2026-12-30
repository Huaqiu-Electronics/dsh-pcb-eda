// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  ChatgptPlanBillingIndicator,
  type ModelSelectionStoreLike,
} from '../src/client/BillingIndicator.js'
import type { ChatgptPlanTranslate } from '../src/client/ChatgptPlanSection.js'
import type { PlanTransport } from '../src/client/transport.js'
import type { PlanStatusResponse } from '../src/types.js'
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

interface StoreDouble extends ModelSelectionStoreLike {
  set(provider: string | null): void
}

function makeStore(initial: string | null): StoreDouble {
  let current = initial === null ? null : { provider: initial, model: 'gpt-plan-test' }
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => ({ current }),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set: (provider: string | null) => {
      current = provider === null ? null : { provider, model: 'gpt-plan-test' }
      for (const listener of [...listeners]) listener()
    },
  }
}

function stubTransport(response: PlanStatusResponse): { transport: PlanTransport; status: ReturnType<typeof vi.fn> } {
  const status = vi.fn(async () => response)
  const unused = vi.fn(async () => ({ ok: false as const, error: { code: 'UNUSED', message: 'unused' } }))
  return {
    status,
    transport: {
      status,
      startSignIn: unused,
      cancelSignIn: unused,
      selectAccount: unused,
      signOut: unused,
      refreshModels: unused,
      acknowledgeExplanation: unused,
    } as unknown as PlanTransport,
  }
}

function chipText(container: HTMLElement): string | null {
  return container.querySelector('[data-chatgpt-plan-billing]')?.textContent ?? null
}

describe('composer billing-path indicator', () => {
  it('renders nothing for any other provider and never queries the host', async () => {
    const store = makeStore('deepseek-official')
    const { transport, status } = stubTransport({ ok: true, capability: 'available', status: sampleStatus() })
    const container = await mount(
      <ChatgptPlanBillingIndicator t={t} transport={transport} store={store} sessionId="session-1" />,
    )
    expect(chipText(container)).toBeNull()
    expect(status).not.toHaveBeenCalled()
  })

  it('renders nothing without a model-selection store', async () => {
    const { transport } = stubTransport({ ok: true, capability: 'available', status: sampleStatus() })
    const container = await mount(<ChatgptPlanBillingIndicator t={t} transport={transport} />)
    expect(chipText(container)).toBeNull()
  })

  it('shows the active billing path and account while the plan provider is selected', async () => {
    const store = makeStore('openai-chatgpt-plan')
    const { transport, status } = stubTransport({ ok: true, capability: 'available', status: sampleStatus() })
    const container = await mount(
      <ChatgptPlanBillingIndicator t={t} transport={transport} store={store} sessionId="session-1" />,
    )
    const text = chipText(container)
    expect(text).toContain(zh.billingPath)
    expect(text).toContain(zh.billingPlan)
    expect(text).toContain('plan@example.com')
    expect(status).toHaveBeenCalledTimes(1)
    const chip = container.querySelector('[data-chatgpt-plan-billing] span[aria-label]')
    expect(chip?.getAttribute('aria-label')).toContain(zh.billingAria)
  })

  it('follows provider switches through the shared store', async () => {
    const store = makeStore('deepseek-official')
    const { transport } = stubTransport({ ok: true, capability: 'available', status: sampleStatus() })
    const container = await mount(
      <ChatgptPlanBillingIndicator t={t} transport={transport} store={store} sessionId="session-1" />,
    )
    expect(chipText(container)).toBeNull()
    await act(async () => { store.set('openai-chatgpt-plan') })
    await flush()
    expect(chipText(container)).toContain('plan@example.com')
    await act(async () => { store.set('openai') })
    await flush()
    expect(chipText(container)).toBeNull()
  })

  it('states explicitly when the plan provider is selected but no account is usable', async () => {
    const store = makeStore('openai-chatgpt-plan')
    const signedOut = {
      ...sampleStatus(),
      state: 'signed-out' as const,
      selectedRegistrationId: undefined,
      selected: undefined,
      accounts: [],
    }
    const first = stubTransport({ ok: true, capability: 'available', status: signedOut })
    const container = await mount(
      <ChatgptPlanBillingIndicator t={t} transport={first.transport} store={store} sessionId="session-1" />,
    )
    expect(chipText(container)).toContain(zh.billingUnavailable)

    const missing = stubTransport({ ok: true, capability: 'missing' })
    const second = await mount(
      <ChatgptPlanBillingIndicator t={t} transport={missing.transport} store={makeStore('openai-chatgpt-plan')} />,
    )
    expect(chipText(second)).toContain(zh.billingUnavailable)

    const offline = stubTransport({ ok: false, error: { code: 'TRANSPORT', message: 'offline' } })
    const third = await mount(
      <ChatgptPlanBillingIndicator t={t} transport={offline.transport} store={makeStore('openai-chatgpt-plan')} />,
    )
    expect(chipText(third)).toContain(zh.billingUnavailable)
  })

  it('shows limit and reauth state suffixes for a selected account', async () => {
    const limited = sampleStatus()
    limited.selected = { ...limited.selected!, state: 'limit', limitPausedAt: 1 }
    const limit = stubTransport({ ok: true, capability: 'available', status: limited })
    const container = await mount(
      <ChatgptPlanBillingIndicator t={t} transport={limit.transport} store={makeStore('openai-chatgpt-plan')} />,
    )
    expect(chipText(container)).toContain(zh.stateLimit)

    const reauth = sampleStatus()
    reauth.selected = { ...reauth.selected!, state: 'reauth-required', reauthRequired: true }
    const second = stubTransport({ ok: true, capability: 'available', status: reauth })
    const other = await mount(
      <ChatgptPlanBillingIndicator t={t} transport={second.transport} store={makeStore('openai-chatgpt-plan')} />,
    )
    expect(chipText(other)).toContain(zh.stateReauth)
  })

  it('hides safely when the store snapshot throws', async () => {
    const broken: ModelSelectionStoreLike = {
      getSnapshot: () => { throw new Error('detached session') },
      subscribe: () => () => {},
    }
    const { transport } = stubTransport({ ok: true, capability: 'available', status: sampleStatus() })
    const container = await mount(<ChatgptPlanBillingIndicator t={t} transport={transport} store={broken} />)
    expect(chipText(container)).toBeNull()
  })
})

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  HuaqiuTurnErrorSubscribeAction,
  isHuaqiuQuotaFailure,
  type TurnErrorCtaNode,
} from '../src/client/ui/turn-error-cta.jsx'
import { disposeAuth, registerAuth } from '../src/client/auth-state.js'
import type { SubscriptionDialogOutcome } from '../src/client/client.js'
import type { ResetGrantsView, ResetUseResultVO } from '../src/reset-grants.js'
import { DARK_ATTRIBUTE, disposeUiEnv, syncUiEnv } from '../src/client/ui-env.js'

// React 19 wants the act environment flag set before any render.
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface StubOptions {
  authenticated?: boolean
  open?: () => Promise<SubscriptionDialogOutcome>
  login?: () => Promise<void>
  resetGrants?: () => Promise<ResetGrantsView | null>
  useResetGrant?: (grantId: number) => Promise<ResetUseResultVO | null>
}

function stubAuth({ authenticated = true, open, login, resetGrants, useResetGrant }: StubOptions = {}) {
  let current: { token: string } | null = authenticated ? { token: 'tok-1' } : null
  const listeners = new Set<(info: { token: string } | null) => void>()
  return {
    isAuthenticated: () => current !== null,
    isHostMode: () => false,
    getAccessToken: async () => current?.token ?? null,
    getUserInfo: async () => current,
    getUserProfile: async () => null,
    login: vi.fn(login ?? (async () => undefined)),
    logout: vi.fn(async () => {
      current = null
      for (const listener of listeners) listener(null)
    }),
    getSubscriptionQuota: async () => null,
    getProfileUrl: () => null,
    getAiTokenUsage: vi.fn(async () => null),
    getResetGrants: vi.fn(resetGrants ?? (async () => null)),
    useResetGrant: vi.fn(useResetGrant ?? (async () => null)),
    openSubscriptionDialog: vi.fn(open ?? (async (): Promise<SubscriptionDialogOutcome> => ({ status: 'opened' }))),
    onAuthStateChanged: (listener: (info: { token: string } | null) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

const mounted: Array<{ root: Root; container: HTMLElement }> = []

async function render(node: TurnErrorCtaNode): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(<HuaqiuTurnErrorSubscribeAction node={node} />)
  })
  mounted.push({ root, container })
  return container
}

function button(container: HTMLElement): HTMLButtonElement | null {
  return container.querySelector('button')
}

function click(element: Element): void {
  act(() => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

/** Flush one microtask turn so the clicked handler's promise chain settles. */
async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
  })
}

const quotaNode: TurnErrorCtaNode = {
  code: 'PI_AI_ERROR',
  message: '402: {"message":"用户额度不足","code":"insufficient_user_quota"}',
  provider: 'huaqiu',
  providerErrorCode: 'insufficient_user_quota',
}

beforeEach(() => {
  document.body.innerHTML = ''
  document.body.removeAttribute(DARK_ATTRIBUTE)
  document.documentElement.setAttribute('lang', 'zh-CN')
  syncUiEnv()
})

afterEach(() => {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount())
    container.remove()
  }
  document.body.innerHTML = ''
  disposeAuth()
  disposeUiEnv()
})

describe('isHuaqiuQuotaFailure', () => {
  it('accepts the gateway signature on the provider-neutral quota codes', () => {
    expect(isHuaqiuQuotaFailure(quotaNode)).toBe(true)
    // Provider attribution may be absent on older harness versions; the
    // extracted signature still identifies the failure.
    expect(isHuaqiuQuotaFailure({ ...quotaNode, provider: undefined })).toBe(true)
    expect(isHuaqiuQuotaFailure({ code: 'QUOTA', message: '', providerErrorCode: 'insufficient_user_quota' })).toBe(true)
  })

  it('accepts a routed huaqiu QUOTA classification without the payload code', () => {
    expect(isHuaqiuQuotaFailure({ code: 'QUOTA', message: '', provider: 'huaqiu' })).toBe(true)
  })

  it('rejects unrelated codes, providers, and quota signatures', () => {
    expect(isHuaqiuQuotaFailure(null)).toBe(false)
    expect(isHuaqiuQuotaFailure(undefined)).toBe(false)
    expect(isHuaqiuQuotaFailure({ code: 'AUTH', message: '', provider: 'huaqiu' })).toBe(false)
    expect(isHuaqiuQuotaFailure({ code: 'RATE_LIMIT', message: '', provider: 'huaqiu', providerErrorCode: 'insufficient_user_quota' })).toBe(false)
    expect(isHuaqiuQuotaFailure({ code: 'QUOTA', message: '', provider: 'openai' })).toBe(false)
    expect(isHuaqiuQuotaFailure({ code: 'PI_AI_ERROR', message: '', providerErrorCode: 'insufficient_quota' })).toBe(false)
    // Provider attribution alone is never enough for a generic terminal error.
    expect(isHuaqiuQuotaFailure({ code: 'PI_AI_ERROR', message: '', provider: 'huaqiu' })).toBe(false)
  })

  it('never infers the signature from message text', () => {
    expect(isHuaqiuQuotaFailure({
      code: 'PI_AI_ERROR',
      message: 'quota exhausted: {"code":"insufficient_user_quota"}',
      provider: 'huaqiu',
    })).toBe(false)
  })
})

describe('HuaqiuTurnErrorSubscribeAction', () => {
  it('renders nothing for a non-matching failure', async () => {
    registerAuth(stubAuth() as never)
    const container = await render({ code: 'PI_AI_ERROR', message: 'boom' })
    expect(button(container)).toBeNull()
  })

  it('renders English copy and follows a host locale switch', async () => {
    registerAuth(stubAuth() as never)
    const container = await render(quotaNode)
    expect(button(container)?.textContent).toBe('升级获取更多 AI 额度')
    document.documentElement.setAttribute('lang', 'en')
    await act(async () => {
      syncUiEnv()
    })
    expect(button(container)?.textContent).toBe('Upgrade for more AI tokens')
  })

  it('opens the subscription dialog for an authenticated user', async () => {
    const auth = stubAuth()
    registerAuth(auth as never)
    const container = await render(quotaNode)
    const cta = button(container)
    expect(cta?.textContent).toBe('升级获取更多 AI 额度')
    click(cta!)
    await flush()
    expect(auth.openSubscriptionDialog).toHaveBeenCalledTimes(1)
    expect(auth.login).not.toHaveBeenCalled()
    // Opened successfully → no fallback copy.
    expect(container.textContent).not.toContain('无法打开订阅页面')
  })

  it('offers an available reset card beside the upgrade action', async () => {
    const auth = stubAuth({ resetGrants: async () => ({ count: 1, pendingGrantId: 11 }) })
    registerAuth(auth as never)
    const container = await render(quotaNode)
    await flush()

    const resetCta = Array.from(container.querySelectorAll('button'))
      .find((candidate) => candidate.textContent?.includes('使用重置卡重置额度'))
    expect(resetCta).toBeDefined()
  })

  it('keeps the reset action hidden when no pending reset card exists', async () => {
    const auth = stubAuth({ resetGrants: async () => ({ count: 0, pendingGrantId: null }) })
    registerAuth(auth as never)
    const container = await render(quotaNode)
    await flush()

    expect(container.textContent).not.toContain('使用重置卡重置额度')
  })

  it('confirms a reset, shows loading, and refreshes AI usage after success', async () => {
    let resolveUse!: (result: ResetUseResultVO) => void
    const pendingUse = new Promise<ResetUseResultVO>((resolve) => {
      resolveUse = resolve
    })
    const auth = stubAuth({
      resetGrants: async () => ({ count: 1, pendingGrantId: 11 }),
      useResetGrant: async (grantId) => {
        expect(grantId).toBe(11)
        return pendingUse
      },
    })
    registerAuth(auth as never)
    const container = await render(quotaNode)
    await flush()

    const resetCta = Array.from(container.querySelectorAll('button'))
      .find((candidate) => candidate.textContent?.includes('使用重置卡重置额度'))
    click(resetCta!)
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain('确认使用一次重置机会')

    const confirm = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
      .find((candidate) => candidate.textContent === '确认')
    click(confirm!)
    expect(container.textContent).toContain('正在重置…')
    expect(confirm?.getAttribute('aria-busy')).toBe('true')
    expect(confirm?.querySelector('circle')?.getAttribute('r')).toBe('6')

    resolveUse({ grantId: 11 })
    await flush()
    await flush()
    expect(auth.useResetGrant).toHaveBeenCalledWith(11)
    expect(auth.getResetGrants).toHaveBeenCalledTimes(2)
    expect(auth.getAiTokenUsage).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    expect(container.textContent).toContain('额度已重置，请重新发送')
  })

  it.each([null, { grantId: 99 }])('keeps confirmation open on an unacknowledged or mismatched result (%j)', async (result) => {
    const auth = stubAuth({
      resetGrants: async () => ({ count: 1, pendingGrantId: 11 }),
      useResetGrant: async () => result,
    })
    registerAuth(auth as never)
    const container = await render(quotaNode)
    await flush()

    const resetCta = Array.from(container.querySelectorAll('button'))
      .find((candidate) => candidate.textContent?.includes('使用重置卡重置额度'))
    click(resetCta!)
    const confirm = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
      .find((candidate) => candidate.textContent === '确认')
    click(confirm!)
    await flush()
    await flush()

    expect(container.querySelector('[role="dialog"]')).not.toBeNull()
    expect(container.textContent).toContain('重置失败，请稍后重试')
  })

  it('never redeems the next grant under an earlier confirmation after a lost response', async () => {
    const views: ResetGrantsView[] = [
      { count: 2, pendingGrantId: 11 },
      { count: 1, pendingGrantId: 12 },
      { count: 0, pendingGrantId: null },
    ]
    const auth = stubAuth({
      resetGrants: async () => views.shift() ?? null,
      useResetGrant: async (grantId) => {
        if (grantId === 11) throw new Error('lost response')
        return { grantId }
      },
    })
    registerAuth(auth as never)
    const container = await render(quotaNode)
    await flush()
    const resetButton = () => Array.from(container.querySelectorAll('button'))
      .find((candidate) => candidate.textContent?.includes('使用重置卡重置额度'))!
    const confirmButton = () => Array.from(container.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
      .find((candidate) => candidate.textContent === '确认')!
    click(resetButton())
    click(confirmButton())
    await flush()
    expect(auth.useResetGrant.mock.calls).toEqual([[11]])
    expect(confirmButton().disabled).toBe(true)
    expect(container.textContent).toContain('无法继续确认原重置卡')
    click(confirmButton())
    await flush()
    expect(auth.useResetGrant.mock.calls).toEqual([[11]])

    const cancel = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
      .find((candidate) => candidate.textContent === '取消')!
    click(cancel)
    click(resetButton())
    click(confirmButton())
    await flush()
    expect(auth.useResetGrant.mock.calls).toEqual([[11], [12]])
    expect(container.querySelector('[role="dialog"]')).toBeNull()
  })

  it('invalidates the pending grant after an unsuccessful redemption and unavailable refresh', async () => {
    const views: Array<ResetGrantsView | null> = [{ count: 2, pendingGrantId: 11 }, null]
    const auth = stubAuth({
      resetGrants: async () => views.shift() ?? null,
      useResetGrant: async () => null,
    })
    registerAuth(auth as never)
    const container = await render(quotaNode)
    await flush()
    click(Array.from(container.querySelectorAll('button'))
      .find((candidate) => candidate.textContent?.includes('使用重置卡重置额度'))!)
    const confirm = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
      .find((candidate) => candidate.textContent === '确认')!
    click(confirm)
    await flush()
    expect(confirm.disabled).toBe(true)
    expect(container.textContent).toContain('无法继续确认原重置卡')
    expect(container.textContent).not.toContain('使用重置卡重置额度')
    click(confirm)
    await flush()
    expect(auth.useResetGrant.mock.calls).toEqual([[11]])
  })

  it('treats an acknowledged redemption as successful even when inventory refresh fails', async () => {
    const views: Array<ResetGrantsView | null> = [{ count: 2, pendingGrantId: 11 }, null]
    const auth = stubAuth({
      resetGrants: async () => views.shift() ?? null,
      useResetGrant: async (grantId) => ({ grantId }),
    })
    registerAuth(auth as never)
    const container = await render(quotaNode)
    await flush()
    click(Array.from(container.querySelectorAll('button'))
      .find((candidate) => candidate.textContent?.includes('使用重置卡重置额度'))!)
    click(Array.from(container.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
      .find((candidate) => candidate.textContent === '确认')!)
    await flush()
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    expect(container.textContent).toContain('额度已重置，请重新发送')
    expect(container.textContent).not.toContain('使用重置卡重置额度')
    expect(auth.useResetGrant.mock.calls).toEqual([[11]])
  })

  it('offers login instead of the dialog when signed out', async () => {
    const auth = stubAuth({ authenticated: false })
    registerAuth(auth as never)
    const container = await render(quotaNode)
    const cta = button(container)
    expect(cta?.textContent).toBe('登录后升级')
    click(cta!)
    await flush()
    expect(auth.login).toHaveBeenCalledWith({ lang: 'zh', theme: 'light' })
    expect(auth.openSubscriptionDialog).not.toHaveBeenCalled()
  })

  it('shows no failure copy when the host acknowledges the dialog launch', async () => {
    const auth = stubAuth({ open: async () => ({ status: 'opened' }) })
    registerAuth(auth as never)
    const container = await render(quotaNode)
    click(button(container)!)
    await flush()
    // Regression: the host ack used to arrive as a 502 (the RPC only returned
    // after the modal closed, past the proxy budget), which surfaced
    // `turnError.aiQuotaOpenFailed` over a dialog that had actually opened.
    expect(container.textContent).not.toContain('无法打开订阅页面')
  })

  it('shows the host-dialog fallback copy when the host has no dialog service', async () => {
    const auth = stubAuth({ open: async () => ({ status: 'host-unavailable' }) })
    registerAuth(auth as never)
    const container = await render(quotaNode)
    click(button(container)!)
    await flush()
    expect(container.textContent).toContain('宿主未提供对话框服务')
  })

  it('shows retry copy when the dialog call rejects', async () => {
    const auth = stubAuth({ open: async () => { throw new Error('transport down') } })
    registerAuth(auth as never)
    const container = await render(quotaNode)
    click(button(container)!)
    await flush()
    expect(container.textContent).toContain('无法打开订阅页面')
  })

  it('leaves an already-open dialog alone', async () => {
    const auth = stubAuth({ open: async () => ({ status: 'already-open' }) })
    registerAuth(auth as never)
    const container = await render(quotaNode)
    click(button(container)!)
    await flush()
    expect(container.textContent).not.toContain('无法打开订阅页面')
    expect(container.textContent).not.toContain('宿主未提供对话框服务')
  })
})

describe('HuaqiuTurnErrorSubscribeAction — missing credential', () => {
  // The native login dialog is opened by the backend `agent/request-finish`
  // hook. A durable error card must never reopen it — including after a DSH
  // restart, when historical turn/end nodes are reconstructed from the session.
  it('renders no CTA for a huaqiu MISSING_CREDENTIAL failure', async () => {
    const auth = stubAuth()
    registerAuth(auth as never)
    const container = await render({
      code: 'MISSING_CREDENTIAL',
      provider: 'huaqiu',
      message: 'huaqiu: no credential for provider route "huaqiu"; HUAQIU_API_KEY is not set',
    })
    expect(button(container)).toBeNull()
    expect(auth.login).not.toHaveBeenCalled()
    expect(auth.openSubscriptionDialog).not.toHaveBeenCalled()
  })
})

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { DARK_PALETTE, HuaqiuAuthSidebarAction, LIGHT_PALETTE } from '../src/client/ui/sidebar-action.jsx'
import { disposeAuth, getAuthState, registerAuth, registerHqEdgeGetter } from '../src/client/auth-state.js'
import { buildProfileUrl, type ResetUseResultVO } from '../src/client/lib.js'
import { DARK_ATTRIBUTE, disposeUiEnv, syncUiEnv } from '../src/client/ui-env.js'

// React 19 wants the act environment flag set before any render.
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface StubInfo {
  id: string
  token: string
  nickname?: string
  avatar?: string
  phone?: string
}

function stubAuth(
  initial: StubInfo | null,
  hostMode = false,
  profile: { nickname?: string; headimage?: string } | null = null,
  resetRecord: { count: number; time: number } | null = null,
) {
  let current = initial
  let record = resetRecord
  const listeners = new Set<(info: StubInfo | null) => void>()
  let profileOverride = profile
  return {
    isAuthenticated: () => current !== null,
    isHostMode: () => hostMode,
    getUserProfile: vi.fn(async () => profileOverride),
    getAccessToken: async () => current?.token ?? null,
    getUserInfo: vi.fn(async () => current),
    login: vi.fn(async () => undefined),
    logout: vi.fn(async () => {
      current = null
      for (const l of listeners) l(null)
    }),
    getSubscriptionQuota: vi.fn(async () => null),
    getProfileUrl: () => null,
    getAiTokenUsage: vi.fn(async () => null),
    // Node-persisted baseline (replaces the old localStorage record).
    getResetGrantRecord: vi.fn(async () => record),
    acknowledgeResetGrants: vi.fn(async (count: number) => {
      record = { count, time: Date.now() }
    }),
    onAuthStateChanged: (cb: (info: StubInfo | null) => void) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
  }
}

const mounted: Array<{ root: Root; container: HTMLElement }> = []

function render(wide?: boolean) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(<HuaqiuAuthSidebarAction wide={wide} />)
  })
  mounted.push({ root, container })
  return container
}

/** Render and flush the store's initial `getUserInfo()` resolution. */
async function renderSettled(wide?: boolean): Promise<HTMLElement> {
  const container = render(wide)
  await act(async () => {
    await Promise.resolve()
  })
  return container
}

function trigger(container: HTMLElement): HTMLButtonElement {
  const button = container.querySelector('button')
  if (!button) throw new Error('sidebar trigger not rendered')
  return button as HTMLButtonElement
}

function menu(): HTMLElement | null {
  return document.body.querySelector('[role="menu"]')
}

function menuItem(label: string): HTMLButtonElement {
  const item = [...document.body.querySelectorAll('[role="menuitem"]')].find(
    (el) => el.textContent?.trim() === label,
  )
  if (!item) throw new Error(`menu item not found: ${label}`)
  return item as HTMLButtonElement
}

function click(element: Element): void {
  act(() => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

/** Put the host in the requested scheme + language before rendering. */
function setHostEnv(options: { dark?: boolean; lang?: string } = {}): void {
  if (options.dark) document.body.setAttribute(DARK_ATTRIBUTE, '')
  else document.body.removeAttribute(DARK_ATTRIBUTE)
  if (options.lang) document.documentElement.setAttribute('lang', options.lang)
  else document.documentElement.removeAttribute('lang')
  syncUiEnv()
}

beforeEach(() => {
  document.body.innerHTML = ''
  setHostEnv({ dark: false, lang: 'zh-CN' })
})

afterEach(() => {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount())
    container.remove()
  }
  document.body.innerHTML = ''
  disposeAuth()
  disposeUiEnv()
  vi.restoreAllMocks()
})

describe('HuaqiuAuthSidebarAction (logged out)', () => {
  beforeEach(() => {
    registerAuth(stubAuth(null) as never)
  })

  it('renders the HQ icon and no context menu', async () => {
    const container = await renderSettled()
    expect(getAuthState().authenticated).toBe(false)
    // HQ_ICON: the 40x40 brand mark (no <img> avatar).
    expect(container.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 40 40')
    expect(container.querySelector('img')).toBeNull()
    expect(menu()).toBeNull()
  })

  it('opens the login dialog through auth.login on click', async () => {
    const container = await renderSettled()
    const auth = (await import('../src/client/auth-state.js')).getAuth() as unknown as {
      login: ReturnType<typeof vi.fn>
    }
    click(trigger(container))
    // Transparency and click-outside-close are unconditional (the dialog owns
    // the DOM and closes on backdrop click, Escape, the × button, and the
    // embed's `close_dialog` postMessage). The host language and color
    // scheme ride along so the card matches the shell.
    expect(auth.login).toHaveBeenCalledWith({ lang: 'zh', theme: 'light' })
    // Logged out: clicking must NOT open the account menu.
    expect(menu()).toBeNull()
  })

  it('passes the dark scheme and English locale through to the embed', async () => {
    setHostEnv({ dark: true, lang: 'en' })
    const container = await renderSettled()
    const auth = (await import('../src/client/auth-state.js')).getAuth() as unknown as {
      login: ReturnType<typeof vi.fn>
    }
    click(trigger(container))
    expect(auth.login).toHaveBeenCalledWith({ lang: 'en', theme: 'dark' })
  })

  it('localizes the trigger label (zh / en)', async () => {
    const zh = await renderSettled()
    expect(trigger(zh).textContent).toContain('华秋EDA AI登录')
    expect(trigger(zh).getAttribute('title')).toBe('登录华秋 EDA AI（eda.cn）账号')

    act(() => {
      setHostEnv({ dark: false, lang: 'en' })
    })
    const en = await renderSettled()
    expect(trigger(en).textContent).toContain('Huaqiu EDA AI login')
    expect(trigger(en).getAttribute('title')).toBe('Sign in to your Huaqiu EDA AI (eda.cn) account')
    // The store is live: the trigger mounted BEFORE the switch re-rendered too.
    expect(trigger(zh).textContent).toContain('Huaqiu EDA AI login')
  })
})

describe('HuaqiuAuthSidebarAction (logged in)', () => {
  beforeEach(() => {
    registerAuth(
      stubAuth({
        id: 'u1',
        token: 'tok',
        nickname: '老铁',
        avatar: 'https://cdn.eda.cn/a.png',
        phone: '13800000000',
      }) as never,
    )
  })

  it('places help and feedback below profile and opens the feedback dialog event', async () => {
    const open = vi.fn()
    window.addEventListener('huaqiu:open-feedback', open)
    try {
      const container = await renderSettled()
      click(trigger(container))
      const rows = [...document.body.querySelectorAll('[role="menuitem"]')]
      const profile = rows.findIndex(row => row.textContent?.includes('个人中心'))
      expect(profile).toBeGreaterThanOrEqual(0)
      expect(rows[profile + 1]?.textContent).toContain('帮助与反馈')
      click(rows[profile + 1] as HTMLButtonElement)
      expect(open).toHaveBeenCalledOnce()
      expect(menu()).toBeNull()
    } finally { window.removeEventListener('huaqiu:open-feedback', open) }
  })

  it('shows the user avatar instead of the HQ icon', async () => {
    const container = await renderSettled()
    expect(getAuthState().authenticated).toBe(true)
    const img = container.querySelector('img')
    expect(img?.getAttribute('src')).toBe('https://cdn.eda.cn/a.png')
    expect(container.querySelector('svg')).toBeNull()
  })

  it('opens a context menu with the profile and logout entries (localized)', async () => {
    const container = await renderSettled()
    click(trigger(container))
    expect(menu()).not.toBeNull()
    expect(menuItem('个人中心')).toBeTruthy()
    expect(menuItem('退出登录')).toBeTruthy()
    expect(menu()?.textContent).toContain('老铁')
  })

  it('shows the user ID and copies it from the profile header', async () => {
    const originalClipboard = navigator.clipboard
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    try {
      const container = await renderSettled()
      click(trigger(container))
      expect(menu()?.textContent).toContain('用户ID：u1')
      const copyButton = menu()?.querySelector<HTMLButtonElement>('[aria-label="点击复制用户 ID"]')
      expect(copyButton).toBeTruthy()
      click(copyButton!)
      await act(async () => {
        await Promise.resolve()
      })
      expect(writeText).toHaveBeenCalledWith('u1')
      expect(menu()?.querySelector('[aria-label="已复制用户 ID"]')).not.toBeNull()
      expect(menu()?.querySelector('[role="status"]')?.textContent).toBe('已复制用户 ID')
    } finally {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: originalClipboard,
      })
    }
  })

  it('renders the English menu labels when the host is in English', async () => {
    setHostEnv({ lang: 'en' })
    const container = await renderSettled()
    click(trigger(container))
    expect(menuItem('Go to profile')).toBeTruthy()
    expect(menuItem('Log out')).toBeTruthy()
  })

  it('renders the prototype dark color schema on the popup', async () => {
    setHostEnv({ dark: true, lang: 'zh-CN' })
    const container = await renderSettled()
    click(trigger(container))
    const menuEl = menu()!
    expect(menuEl.style.background).toBe(DARK_PALETTE.surface)
    expect(menuEl.style.boxShadow).toBe(DARK_PALETTE.shadow)
    const painted = [...menuEl.querySelectorAll<HTMLElement>('*')].map(el => el.style.background)
    expect(painted).toContain('rgb(32, 39, 52)')
    expect(painted).toContain('rgb(31, 151, 194)')
    expect(painted).toContain(DARK_PALETTE.aiGradient)
    expect(menuEl.querySelector('img')?.src).toBe('https://cdn.eda.cn/a.png')
    // Icons stay visible in dark mode: profile (user + chevron), help, logout,
    // AI-usage glyph, reset metric glyph, reset refresh button and the crown on
    // the upgrade button (plus a loading spinner while quota is in flight).
    expect(menuItem('个人中心').querySelectorAll('svg')).toHaveLength(2)
    expect(menuItem('帮助与反馈').querySelectorAll('svg')).toHaveLength(1)
    expect(menuItem('退出登录').querySelectorAll('svg')).toHaveLength(1)
    expect(menuEl.querySelectorAll('svg').length).toBeGreaterThanOrEqual(8)
    act(() => { setHostEnv({ dark: false, lang: 'zh-CN' }) })
    expect(menu()?.style.background).toBe(LIGHT_PALETTE.surface)
    expect(menuItem('退出登录').style.color).toBe('rgb(46, 58, 69)')
  })

  it('「Go to profile」opens the tokenized eda.cn profile page in a new tab and closes the menu', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const container = await renderSettled()
    click(trigger(container))
    await act(async () => {
      click(menuItem('个人中心'))
      await Promise.resolve()
    })
    expect(open).toHaveBeenCalledWith(
      buildProfileUrl({ token: 'tok', phone: '13800000000' }),
      '_blank',
      'noopener,noreferrer',
    )
    // The token is on the URL by design: eda.cn consumes and hides it.
    expect(open.mock.calls[0]?.[0]).toContain('token=tok')
    expect(open.mock.calls[0]?.[0]).toContain('phone=13800000000')
    expect(menu()).toBeNull()
  })

  it('「Go to profile」URL-encodes a token with reserved query characters', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    expect(buildProfileUrl({ token: 'a+b/c=', phone: '138' })).toBe(
      'https://www.eda.cn/account/profile?token=a%2Bb%2Fc%3D&phone=138',
    )
    expect(open).not.toHaveBeenCalled()
  })

  it('「Go to profile」omits an unknown phone but always sends the token', () => {
    expect(buildProfileUrl({ token: 'tok' })).toBe(
      'https://www.eda.cn/account/profile?token=tok&phone=',
    )
  })

  it('「Go to profile」uses the injected HQ_AI_ENV profile URL and keeps its path', () => {
    // TEST resolves to a DIFFERENT path (/account), so the full URL — not just
    // the origin — has to travel from the node half.
    expect(
      buildProfileUrl({
        token: 'tok',
        phone: '138',
        profileUrl: 'http://www.fdatasheets.com/account',
      }),
    ).toBe('http://www.fdatasheets.com/account?token=tok&phone=138')
  })

  it('「Go to profile」preserves an existing query string when appending the token', () => {
    expect(
      buildProfileUrl({ token: 'tok', profileUrl: 'https://example.com/account?lang=zh' }),
    ).toBe('https://example.com/account?lang=zh&token=tok&phone=')
  })

  it('the profile menu item opens the client-resolved profile URL', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const auth = (await import('../src/client/auth-state.js')).getAuth() as unknown as {
      getProfileUrl: () => string | null
    }
    const original = auth.getProfileUrl
    auth.getProfileUrl = () => 'http://www.fdatasheets.com/account'
    try {
      const container = await renderSettled()
      click(trigger(container))
      await act(async () => {
        click(menuItem('个人中心'))
        await Promise.resolve()
      })
      expect(open.mock.calls[0]?.[0]).toBe(
        'http://www.fdatasheets.com/account?token=tok&phone=13800000000',
      )
    } finally {
      auth.getProfileUrl = original
    }
  })

  it('「Log out」logs out and closes the menu', async () => {
    const container = await renderSettled()
    click(trigger(container))
    click(menuItem('退出登录'))
    expect(getAuthState().authenticated).toBe(false)
    expect(menu()).toBeNull()
  })

  it('closes on an outside click and on Escape', async () => {
    const container = await renderSettled()

    click(trigger(container))
    expect(menu()).not.toBeNull()
    act(() => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(menu()).toBeNull()

    click(trigger(container))
    expect(menu()).not.toBeNull()
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(menu()).toBeNull()
  })

  it('closes when the user logs out from elsewhere (state flips to signed out)', async () => {
    const container = await renderSettled()
    click(trigger(container))
    expect(menu()).not.toBeNull()
    const auth = (await import('../src/client/auth-state.js')).getAuth() as unknown as {
      logout: () => Promise<void>
    }
    await act(async () => {
      await auth.logout()
    })
    expect(menu()).toBeNull()
  })

  it('renders the upstream quotaRemainPercent unchanged (99.68 → 99.68%)', async () => {
    const container = await renderSettled()
    const auth = (await import('../src/client/auth-state.js')).getAuth() as unknown as {
      getSubscriptionQuota: ReturnType<typeof vi.fn>
      getAiTokenUsage: ReturnType<typeof vi.fn>
    }
    // The shared quota pass resolves GEN + ERC + AI in one window.
    auth.getSubscriptionQuota = vi.fn(async (code: string) =>
      code === 'auto-design'
        ? { hasSubscription: true, packageName: 'Pro', currentQuota: 3, totalQuota: 10 }
        : { hasSubscription: false, packageName: '', currentQuota: 0, totalQuota: 0 },
    )
    auth.getAiTokenUsage = vi.fn(async () => ({ quotaRemainPercent: 99.68 }))

    click(trigger(container))
    // Flush the quota effect's Promise.all (and its setState).
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    const menuEl = menu()!
    // AI label (zh) is present. The GEN/ERC metric cards were removed, but GEN
    // still resolves in the same pass and supplies the plan badge — that is the
    // sanity check that the shared quota fetch ran.
    expect(menuEl.textContent).toContain('AI 用量')
    expect(menuEl.textContent).toContain('Pro')

    // The AI metric card headlines the upstream remaining percentage, passed
    // through without rounding. Pick the SHORTEST div containing the label:
    // ancestors also contain it, so length picks the leaf.
    const aiCard = [...menuEl.querySelectorAll('div')]
      .filter((d) => (d.textContent ?? '').includes('AI 用量'))
      .sort((a, b) => (a.textContent?.length ?? 0) - (b.textContent?.length ?? 0))[0]
    expect(aiCard).toBeTruthy()
    const aiSpans = aiCard!.querySelectorAll('span')
    const aiValue = aiSpans[aiSpans.length - 1]!
    // The upstream value is 99.68; the card must NOT round it to 100%.
    expect(aiValue.textContent).toBe('99.68%')
  })

  it('renders an empty AI metric (—) when the usage fetch yields nothing', async () => {
    const container = await renderSettled()
    const auth = (await import('../src/client/auth-state.js')).getAuth() as unknown as {
      getAiTokenUsage: ReturnType<typeof vi.fn>
    }
    auth.getAiTokenUsage = vi.fn(async () => null)

    click(trigger(container))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    const menuEl = menu()!
    // The AI card is present (label) but shows the no-data dash.
    expect(menuEl.textContent).toContain('AI 用量')
    const aiCard = [...menuEl.querySelectorAll('div')]
      .filter((d) => (d.textContent ?? '').includes('AI 用量'))
      .sort((a, b) => (a.textContent?.length ?? 0) - (b.textContent?.length ?? 0))[0]
    expect(aiCard).toBeTruthy()
    const aiSpans = aiCard!.querySelectorAll('span')
    const aiValue = aiSpans[aiSpans.length - 1]!
    expect(aiValue.textContent).toBe('—')
  })

  it('shows a spinner while AI usage is loading, then renders the result', async () => {
    let resolveUsage: ((usage: { quotaRemainPercent: number }) => void) | undefined
    const pendingUsage = new Promise<{ quotaRemainPercent: number }>((resolve) => {
      resolveUsage = resolve
    })
    const container = await renderSettled()
    const auth = (await import('../src/client/auth-state.js')).getAuth() as unknown as {
      getSubscriptionQuota: ReturnType<typeof vi.fn>
      getAiTokenUsage: ReturnType<typeof vi.fn>
    }
    auth.getSubscriptionQuota = vi.fn(async () => null)
    auth.getAiTokenUsage = vi.fn(() => pendingUsage)

    click(trigger(container))
    await act(async () => {
      await Promise.resolve()
    })
    const usageSpinner = menu()?.querySelector<HTMLElement>('[aria-label="正在加载 AI 用量"]')
    expect(usageSpinner).not.toBeNull()
    expect(usageSpinner?.style.width).toBe('14px')
    expect(usageSpinner?.style.height).toBe('14px')
    expect(usageSpinner?.style.boxSizing).toBe('border-box')
    expect(usageSpinner?.tagName).toBe('svg')
    expect(usageSpinner?.querySelector('circle')).not.toBeNull()
    const aiCard = [...(menu()?.querySelectorAll('div') ?? [])]
      .filter((d) => (d.textContent ?? '').includes('AI 用量'))
      .sort((a, b) => (a.textContent?.length ?? 0) - (b.textContent?.length ?? 0))[0]
    expect(aiCard?.textContent).not.toContain('—')

    await act(async () => {
      resolveUsage?.({ quotaRemainPercent: 88.5 })
      await pendingUsage
    })
    expect(menu()?.textContent).toContain('88.5%')
  })
})

describe('HuaqiuAuthSidebarAction (snapshot without a token)', () => {
  /**
   * The store snapshot is derived from `getUserInfo()`, so a payload that lost
   * its token leaves `authenticated: true` with no token on the snapshot. The
   * menu must still open the profile with the token read from the client.
   */
  it('falls back to reading the token from the auth client', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const base = stubAuth(null)
    let calls = 0
    registerAuth({
      ...base,
      getUserInfo: vi.fn(async () => {
        calls += 1
        // First call = the boot snapshot (no token); later calls = the fallback.
        return calls === 1
          ? { id: 'u1', nickname: '老铁' }
          : { id: 'u1', token: 'tok-from-client', nickname: '老铁', phone: '139' }
      }),
    } as never)

    const container = await renderSettled()
    expect(getAuthState().authenticated).toBe(true)
    click(trigger(container))
    await act(async () => {
      click(menuItem('个人中心'))
      await Promise.resolve()
    })
    expect(open).toHaveBeenCalledWith(
      'https://www.eda.cn/account/profile?token=tok-from-client&phone=139',
      '_blank',
      'noopener,noreferrer',
    )
  })

  it('does not open anything when no token can be resolved', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const base = stubAuth(null)
    registerAuth({
      ...base,
      getUserInfo: vi.fn(async () => ({ id: 'u1', nickname: '老铁' })),
    } as never)

    const container = await renderSettled()
    click(trigger(container))
    await act(async () => {
      click(menuItem('个人中心'))
      await Promise.resolve()
    })
    expect(open).not.toHaveBeenCalled()
    expect(menu()).toBeNull()
  })
})

describe('HuaqiuAuthSidebarAction (host mode visibility)', () => {
  beforeEach(() => {
    registerAuth(stubAuth(null, true) as never)
  })

  it('hides the trigger under an hq-eda host (native login surface exists)', async () => {
    registerHqEdgeGetter(() => ({ context: { getTargetHost: () => 'hq-eda' } }))
    const container = await renderSettled()
    expect(container.querySelector('button')).toBeNull()
  })

  it('keeps the trigger under a kicad host (no login entrypoint of its own)', async () => {
    registerHqEdgeGetter(() => ({ context: { getTargetHost: () => 'kicad' } }))
    const container = await renderSettled()
    expect(trigger(container)).toBeTruthy()
  })

  it('keeps the trigger when the host identity is still generic/unknown', async () => {
    registerHqEdgeGetter(() => ({ context: { getTargetHost: () => 'generic' } }))
    const container = await renderSettled()
    expect(trigger(container)).toBeTruthy()
  })

  it('keeps the trigger when no hqEdge service is resolvable', async () => {
    registerHqEdgeGetter(() => undefined)
    const container = await renderSettled()
    expect(trigger(container)).toBeTruthy()
  })

  it('fetches and renders the rich profile (name + photo) under a kicad host', async () => {
    registerHqEdgeGetter(() => ({ context: { getTargetHost: () => 'kicad' } }))
    // Host session: token only. Profile comes from eda.cn via getUserProfile.
    registerAuth(stubAuth({ id: 'u1', token: 'tok' }, true, { nickname: '老铁', headimage: 'https://file.eda.cn/avatar.png' }) as never)
    const container = await renderSettled()
    const img = container.querySelector('img') as HTMLImageElement | null
    expect(img?.getAttribute('src')).toBe('https://file.eda.cn/avatar.png')
    expect(container.textContent).toContain('老铁')
  })

  it('falls back to the HQ icon + generic label when the profile fetch fails', async () => {
    registerHqEdgeGetter(() => ({ context: { getTargetHost: () => 'kicad' } }))
    registerAuth(stubAuth({ id: 'u1', token: 'tok' }, true, null) as never)
    const container = await renderSettled()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 40 40')
  })
})

describe('HuaqiuAuthSidebarAction (logged in, no avatar)', () => {
  it('falls back to the HQ icon when the payload carries no avatar', async () => {
    registerAuth(stubAuth({ id: 'u1', token: 'tok', nickname: '老铁' }) as never)
    const container = await renderSettled()
    expect(container.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 40 40')
    expect(container.querySelector('img')).toBeNull()
    // The account menu still works without an avatar.
    click(trigger(container))
    expect(menuItem('个人中心')).toBeTruthy()
  })
})

describe('avatar popup color schema', () => {
  it('uses the Pixso card and action colors for each theme', () => {
    expect(DARK_PALETTE.metric).toBe('#202734')
    expect(DARK_PALETTE.primary).toBe('#1f97c2')
    expect(DARK_PALETTE.primaryHover).toBe('#4ab9e1')
    expect(LIGHT_PALETTE.metric).toBe('#faf8f5')
    expect(LIGHT_PALETTE.primary).toBe('#86412e')
  })
})

describe('HuaqiuAuthSidebarAction (quota-reset reminder)', () => {
  type GrantView = { count: number; pendingGrantId: number | null }

  /** One stub whose getResetGrants() answers each call from `views` in order. */
  function grantsStub(views: Array<GrantView | null>, record?: { count: number; time: number }) {
    const base = stubAuth({ id: 'u1', token: 'tok', nickname: '老铁' }, false, null, record ?? null)
    const getResetGrants = vi.fn(async () => views.shift() ?? null)
    const useResetGrant = vi.fn(async (grantId: number): Promise<ResetUseResultVO | null> => ({ grantId }))
    return {
      stub: { ...base, getResetGrants, useResetGrant } as never,
      getResetGrants,
      useResetGrant,
      acknowledgeResetGrants: base.acknowledgeResetGrants,
    }
  }

  async function mountWith(
    views: Array<GrantView | null>,
    record?: { count: number; time: number },
    wide?: boolean,
  ) {
    const grants = grantsStub(views, record)
    registerAuth(grants.stub)
    const container = render(wide)
    // Flush the store's getUserInfo() and the session-start grants fetch.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    return { container, ...grants }
  }

  function reminder(): HTMLElement | null {
    return document.body.querySelector('[role="status"]')
  }

  it('reads the count once on entering signed in, not when the menu opens', async () => {
    const { container, getResetGrants } = await mountWith([{ count: 2, pendingGrantId: 7 }])
    expect(getResetGrants).toHaveBeenCalledTimes(1)
    click(trigger(container))
    expect(menu()).not.toBeNull()
    expect(getResetGrants).toHaveBeenCalledTimes(1)
    expect(menu()?.textContent).toContain('2次')
    expect(menu()?.textContent).toContain('兑换')
  })

  it('shows the avatar reminder with no persisted record and clears it only via ×', async () => {
    const { container, acknowledgeResetGrants } = await mountWith([{ count: 1, pendingGrantId: 9 }])
    expect(reminder()?.textContent).toContain('新增了AI额度重置机会')
    // The bubble yields to the account menu, but that is NOT an acknowledgement.
    click(trigger(container))
    expect(reminder()).toBeNull()
    expect(acknowledgeResetGrants).not.toHaveBeenCalled()
    click(trigger(container))
    expect(reminder()).not.toBeNull()
    const close = reminder()?.querySelector('button')
    if (!close) throw new Error('reminder dismiss button not found')
    click(close)
    expect(reminder()).toBeNull()
    // The baseline is written through the node half, not localStorage.
    expect(acknowledgeResetGrants).toHaveBeenCalledWith(1)
  })

  it('opens the account menu when the reminder bubble is clicked, like the avatar', async () => {
    const { acknowledgeResetGrants } = await mountWith([{ count: 1, pendingGrantId: 9 }])
    const bubble = reminder()
    if (!bubble) throw new Error('reminder bubble not found')
    click(bubble)
    expect(menu()).not.toBeNull()
    expect(reminder()).toBeNull()
    // Opening the menu is not an acknowledgement.
    expect(acknowledgeResetGrants).not.toHaveBeenCalled()
  })

  it('hides the reminder while the sidebar is collapsed', async () => {
    const { container } = await mountWith([{ count: 1, pendingGrantId: 9 }], undefined, false)
    expect(reminder()).toBeNull()
    // The account menu still works from the rail avatar.
    click(trigger(container))
    expect(menu()).not.toBeNull()
  })

  it('reminds when the API count rises above the acknowledged baseline', async () => {
    await mountWith([{ count: 2, pendingGrantId: 9 }], { count: 1, time: Date.now() })
    expect(reminder()).not.toBeNull()
  })

  it('stays quiet when the acknowledged baseline is current or higher', async () => {
    await mountWith([{ count: 2, pendingGrantId: 9 }], { count: 3, time: Date.now() })
    expect(reminder()).toBeNull()
  })

  it('re-reads the count after a redemption and keeps the baseline in step', async () => {
    const { container, getResetGrants, useResetGrant, acknowledgeResetGrants } = await mountWith(
      [{ count: 2, pendingGrantId: 9 }, { count: 1, pendingGrantId: 10 }],
      { count: 2, time: Date.now() },
    )
    click(trigger(container))
    const redeem = [...document.body.querySelectorAll('[role="menu"] button')].find(
      (el) => el.textContent?.trim() === '兑换',
    )
    if (!redeem) throw new Error('redeem button not found')
    click(redeem)
    // The styled dialog owns the confirmation; nothing is consumed yet.
    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toContain('兑换后不可撤销')
    expect(useResetGrant).not.toHaveBeenCalled()
    const confirm = [...(dialog?.querySelectorAll('button') ?? [])].find(
      (el) => el.textContent?.trim() === '确认',
    )
    if (!confirm) throw new Error('confirm button not found')
    click(confirm)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(useResetGrant).toHaveBeenCalledWith(9)
    expect(getResetGrants).toHaveBeenCalledTimes(2)
    expect(acknowledgeResetGrants).toHaveBeenCalledWith(1)
  })

  it('shows a busy state during redemption and reloads AI usage afterward', async () => {
    const { container, useResetGrant } = await mountWith(
      [{ count: 2, pendingGrantId: 9 }, { count: 1, pendingGrantId: 10 }],
      { count: 2, time: Date.now() },
    )
    let resolveUse: (() => void) | undefined
    const pendingUse = new Promise<ResetUseResultVO>((resolve) => {
      resolveUse = () => resolve({ grantId: 9 })
    })
    useResetGrant.mockImplementation(() => pendingUse)

    const auth = (await import('../src/client/auth-state.js')).getAuth() as unknown as {
      getSubscriptionQuota: ReturnType<typeof vi.fn>
      getAiTokenUsage: ReturnType<typeof vi.fn>
    }
    auth.getSubscriptionQuota = vi.fn(async () => null)
    auth.getAiTokenUsage = vi.fn(async () => ({ quotaRemainPercent: 100 }))

    click(trigger(container))
    const redeem = [...document.body.querySelectorAll('[role="menu"] button')].find(
      (el) => el.textContent?.trim() === '兑换',
    )
    if (!redeem) throw new Error('redeem button not found')
    click(redeem)

    const dialog = document.body.querySelector('[role="dialog"]')
    const confirm = [...(dialog?.querySelectorAll('button') ?? [])].find(
      (el) => el.textContent?.trim() === '确认',
    ) as HTMLButtonElement | undefined
    if (!confirm) throw new Error('confirm button not found')
    click(confirm)

    const busyDialog = document.body.querySelector('[role="dialog"]')
    expect(busyDialog?.textContent).toContain('正在重置…')
    const disabledButtons = [...(busyDialog?.querySelectorAll('button[disabled]') ?? [])]
    expect(disabledButtons.some((button) => button.textContent?.includes('正在重置…'))).toBe(true)

    await act(async () => {
      resolveUse?.()
      await pendingUse
    })
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    expect(auth.getAiTokenUsage).toHaveBeenCalledTimes(2)
  })

  it.each([null, { grantId: 99 }])('reports an unacknowledged or mismatched redemption (%j) and retries only the original card', async (result) => {
    const { container, useResetGrant } = await mountWith(
      [{ count: 2, pendingGrantId: 9 }, { count: 2, pendingGrantId: 9 }, { count: 1, pendingGrantId: 10 }],
      { count: 2, time: Date.now() },
    )
    useResetGrant.mockResolvedValueOnce(result)
    click(trigger(container))
    click([...document.body.querySelectorAll('[role="menu"] button')].find(
      (el) => el.textContent?.trim() === '兑换',
    )!)
    const confirm = () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
      .find((el) => el.textContent?.trim() === '确认')!
    click(confirm())
    await act(async () => { await Promise.resolve() })
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain('重置失败，请稍后重试')
    expect(confirm().disabled).toBe(false)
    click(confirm())
    await act(async () => { await Promise.resolve() })
    expect(useResetGrant.mock.calls).toEqual([[9], [9]])
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
  })

  it('requires a fresh confirmation for another card after a lost response and changed inventory', async () => {
    const { container, useResetGrant, acknowledgeResetGrants } = await mountWith(
      [{ count: 2, pendingGrantId: 9 }, { count: 1, pendingGrantId: 10 }, { count: 0, pendingGrantId: null }],
      { count: 2, time: Date.now() },
    )
    useResetGrant.mockRejectedValueOnce(new Error('lost response'))
    click(trigger(container))
    const redeem = () => [...document.body.querySelectorAll('[role="menu"] button')]
      .find((el) => el.textContent?.trim() === '兑换')!
    const confirm = () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
      .find((el) => el.textContent?.trim() === '确认')!
    click(redeem())
    click(confirm())
    await act(async () => { await Promise.resolve() })
    expect(useResetGrant.mock.calls).toEqual([[9]])
    expect(acknowledgeResetGrants).toHaveBeenCalledWith(1)
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain('无法继续确认原重置卡')
    expect(confirm().disabled).toBe(true)
    click(confirm())
    await act(async () => { await Promise.resolve() })
    expect(useResetGrant.mock.calls).toEqual([[9]])

    click([...document.body.querySelectorAll('[role="dialog"] button')]
      .find((el) => el.textContent?.trim() === '取消')!)
    click(redeem())
    click(confirm())
    await act(async () => { await Promise.resolve() })
    expect(useResetGrant.mock.calls).toEqual([[9], [10]])
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
  })

  it('cancels the redemption without consuming a grant', async () => {
    const { container, getResetGrants, useResetGrant } = await mountWith(
      [{ count: 2, pendingGrantId: 9 }, { count: 2, pendingGrantId: 9 }],
      { count: 2, time: Date.now() },
    )
    click(trigger(container))
    const redeem = [...document.body.querySelectorAll('[role="menu"] button')].find(
      (el) => el.textContent?.trim() === '兑换',
    )
    if (!redeem) throw new Error('redeem button not found')
    click(redeem)
    const cancel = [...(document.body.querySelector('[role="dialog"]')?.querySelectorAll('button') ?? [])].find(
      (el) => el.textContent?.trim() === '取消',
    )
    if (!cancel) throw new Error('cancel button not found')
    click(cancel)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    expect(useResetGrant).not.toHaveBeenCalled()
    expect(getResetGrants).toHaveBeenCalledTimes(1)
  })

  it('refreshes reset grants from the icon and preserves the count on failure', async () => {
    const { container, getResetGrants, acknowledgeResetGrants } = await mountWith(
      [{ count: 1, pendingGrantId: 9 }, { count: 3, pendingGrantId: 11 }, null],
      { count: 1, time: Date.now() },
    )
    click(trigger(container))
    const refresh = menu()?.querySelector<HTMLButtonElement>('[aria-label="刷新可用重置数量"]')
    expect(refresh).toBeTruthy()

    click(refresh!)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(menu()?.textContent).toContain('3次')
    expect(getResetGrants).toHaveBeenCalledTimes(2)

    click(refresh!)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(menu()?.textContent).toContain('3次')
    expect(menu()?.textContent).toContain('刷新失败，请稍后重试')
    expect(getResetGrants).toHaveBeenCalledTimes(3)
    expect(acknowledgeResetGrants).not.toHaveBeenCalled()
  })
})

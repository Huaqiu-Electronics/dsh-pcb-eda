// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { AUTH_ORIGIN, buildLoginUrl, parseAuthMessage, handleAuthMessage, type AiUsage, type AuthTokenPayload } from '../src/client/lib.js'
import { createMemoryAuthStorage } from '../src/client/storage.js'
import { createAuthClient } from '../src/client/client.js'
import type { HostSessionUser } from '../src/client/transport.js'
import {
  DIALOG_CARD_ATTR,
  DIALOG_IFRAME_ATTR,
  DIALOG_OVERLAY_ATTR,
  closeLoginDialog,
  isLoginDialogOpen,
} from '../src/client/ui/login-dialog.js'
import { closeSubscriptionDialog } from '../src/client/ui/subscription-dialog.js'

const validEnvelope = {
  category: 1,
  data: {
    type: 'update_access_token',
    data: { userId: 'u1', token: 'tok-1', nickname: 'Alice', expires_at: 9999999999 },
  },
}

// Exact payload shape auth.eda.cn actually posts: userId/id are NUMBERS.
// Regression for the login that was rejected with `update_access_token-missing-id`.
const realAuthEdaCnEnvelope = {
  category: 1,
  data: {
    type: 'update_access_token',
    data: {
      userId: 6215935,
      expires_at: 9999999999,
      agreeCollectIP: false,
      token: '0494009e-edbc-5f52-99e3-ae4ef00f051e-6a919aad',
      id: 6215935,
      username: 'jf_66463080',
      nickname: '老铁',
    },
  },
}

function makeClient(deps: {
  openHostDialog?: (url: string, options: Record<string, unknown>) => Promise<void>
} = {}) {
  const pushes: unknown[] = []
  const transport = {
    pushSession: vi.fn(async (info: AuthTokenPayload) => { pushes.push(['session', info]) }),
    pushLogout: vi.fn(async () => { pushes.push(['logout']) }),
    fetchRuntimeConfig: vi.fn(async () => ({
      hostMode: false,
      subscriptionOrigin: null as string | null,
      subscriptionApiBaseUrl: null as string | null,
      profileUrl: null as string | null,
    })),
    fetchSession: vi.fn(async (): Promise<{ authenticated: boolean; user: HostSessionUser | null }> =>
      ({ authenticated: false, user: null })),
    triggerLogin: vi.fn(async () => { pushes.push(['login']) }),
    fetchUserInfo: vi.fn(async () => null),
    fetchAiUsage: vi.fn(async (): Promise<AiUsage | null> => null),
    fetchOnboardingSuppressed: vi.fn(async () => false),
    suppressOnboarding: vi.fn(async () => undefined),
    fetchResetGrantRecord: vi.fn(async (): Promise<{ count: number; time: number } | null> => null),
    writeResetGrantRecord: vi.fn(async () => undefined),
  }
  const storage = createMemoryAuthStorage()
  const listeners: Array<(e: MessageEvent) => void> = []
  const windowLike = {
    addEventListener: vi.fn((_t: string, fn: (e: MessageEvent) => void) => listeners.push(fn)),
    removeEventListener: vi.fn(() => undefined),
  }
  // The dialog module builds its DOM with the REAL document. We don't mock
  // documentLike — the auth client passes the real one through.
  const client = createAuthClient({
    storage,
    transport,
    windowLike: windowLike as never,
    documentLike: document,
    ...(deps.openHostDialog === undefined ? {} : { openHostDialog: deps.openHostDialog as never }),
  })
  return { client, transport, storage, windowLike, listeners }
}

function eventLike(origin: string, data: unknown): MessageEvent {
  return { origin, data } as MessageEvent
}

function findOverlay(): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[${DIALOG_OVERLAY_ATTR}]`)
}
function findCard(): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[${DIALOG_CARD_ATTR}]`)
}
function findIframe(): HTMLIFrameElement | null {
  return document.querySelector<HTMLIFrameElement>(`[${DIALOG_IFRAME_ATTR}]`)
}


describe('parseAuthMessage / handleAuthMessage', () => {
  it('carries the avatar (headimage) through to the credential payload', () => {
    const msg = parseAuthMessage({
      category: 1,
      data: { type: 'update_access_token', data: { userId: 6215935, token: 't', headimage: 'https://cdn.eda.cn/a.png' } },
    })
    expect(msg).toEqual({ kind: 'token', info: { id: '6215935', token: 't', avatar: 'https://cdn.eda.cn/a.png' } })
  })

  it('carries the phone (string or number) through to the credential payload', () => {
    const asString = parseAuthMessage({
      category: 1,
      data: { type: 'update_access_token', data: { userId: 6215935, token: 't', phone: '13800000000' } },
    })
    expect(asString).toEqual({ kind: 'token', info: { id: '6215935', token: 't', phone: '13800000000' } })

    const asNumber = parseAuthMessage({
      category: 1,
      data: { type: 'update_access_token', data: { userId: 6215935, token: 't', phone: 13800000000 } },
    })
    expect(asNumber).toEqual({ kind: 'token', info: { id: '6215935', token: 't', phone: '13800000000' } })
  })

  it('parses a valid token envelope from a JSON string (auth.eda.cn form)', () => {
    const msg = parseAuthMessage(JSON.stringify(validEnvelope))
    expect(msg).toEqual({
      kind: 'token',
      info: { id: 'u1', token: 'tok-1', nickname: 'Alice', expiresAt: 9999999999 },
    })
  })

  it('parses an object envelope with id instead of userId', () => {
    const msg = parseAuthMessage({ category: 1, data: { type: 'update_access_token', data: { id: 'x', token: 't' } } })
    expect(msg).toEqual({ kind: 'token', info: { id: 'x', token: 't' } })
  })

  it('recognizes logout and close_dialog', () => {
    expect(parseAuthMessage({ category: 1, data: { type: 'logout', data: null } })).toEqual({ kind: 'logout' })
    expect(parseAuthMessage({ category: 1, data: { type: 'close_dialog', data: null } })).toEqual({ kind: 'close' })
  })

  it('buildLoginUrl switches between transparent-card and fill modes', () => {
    const transparent = new URL(buildLoginUrl({ lang: 'zh', theme: 'dark' }))
    // Default: no `fill` — the embed stays in transparent card mode and the
    // host must paint a card around the iframe (the sidebar dialog does).
    expect(transparent.searchParams.get('fill')).toBeNull()
    expect(transparent.searchParams.get('locale')).toBe('cn')
    expect(transparent.searchParams.get('lang')).toBe('zh')
    expect(transparent.searchParams.get('theme')).toBe('dark')

    const full = new URL(buildLoginUrl({ fill: 'full', lang: 'en', theme: 'light' }))
    expect(full.searchParams.get('fill')).toBe('full')
    expect(full.searchParams.get('locale')).toBe('en')
    expect(full.searchParams.get('lang')).toBe('en')
    expect(full.searchParams.get('theme')).toBe('light')

    // `true` is accepted as a shorthand for `'full'`.
    const fullShort = new URL(buildLoginUrl({ fill: true }))
    expect(fullShort.searchParams.get('fill')).toBe('full')
  })

  it('rejects malformed / unknown envelopes', () => {
    expect(parseAuthMessage('not json')).toBeNull()
    expect(parseAuthMessage(null)).toBeNull()
    expect(parseAuthMessage({ category: 2, data: { type: 'logout' } })).toBeNull()
    expect(parseAuthMessage({ category: 1, data: { type: 'unknown' } })).toBeNull()
    expect(parseAuthMessage({ category: 1, data: { type: 'update_access_token', data: { token: '' } } })).toBeNull()
  })

  it('accepts a valid envelope regardless of origin (offline deployment — no origin gate)', () => {
    // Offline DSH deployment: the origin is intentionally not gated (webviews
    // may report an opaque origin for the embedded auth.eda.cn iframe). A
    // well-formed envelope is accepted from any origin; garbage is still
    // rejected by envelope validation.
    expect(handleAuthMessage(eventLike('https://evil.example', validEnvelope))).toEqual({ kind: 'token', info: expect.any(Object) })
    expect(handleAuthMessage(eventLike('null', validEnvelope))).toEqual({ kind: 'token', info: expect.any(Object) })
    expect(handleAuthMessage(eventLike(AUTH_ORIGIN, validEnvelope))).toEqual({ kind: 'token', info: expect.any(Object) })
    // Malformed envelopes are still rejected regardless of origin.
    expect(handleAuthMessage(eventLike('https://evil.example', 'not json'))).toBeNull()
    expect(handleAuthMessage(eventLike(AUTH_ORIGIN, { category: 2, data: { type: 'logout' } }))).toBeNull()
  })
})

describe('login dialog DOM (auth client surface)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    document.body.removeAttribute('data-ds-dark-theme')
    document.documentElement.removeAttribute('lang')
  })
  afterEach(() => {
    closeLoginDialog()
    document.body.innerHTML = ''
    document.body.removeAttribute('data-ds-dark-theme')
    document.documentElement.removeAttribute('lang')
  })

  it('login() mounts a backdrop + card + iframe (NOT a full-viewport iframe)', () => {
    const { client } = makeClient()
    client.auth.login()
    const overlay = findOverlay()
    const card = findCard()
    const iframe = findIframe()
    expect(overlay).not.toBeNull()
    expect(card).not.toBeNull()
    expect(iframe).not.toBeNull()
    // The iframe is INSIDE the card (so the card surface masks Blink's
    // white base canvas behind the embedded doc's transparent grid rows).
    expect(card!.contains(iframe)).toBe(true)
    // The overlay is the full viewport, but the iframe is NOT — it has a
    // defined max-width / height and lives inside the card.
    expect(overlay!.style.position).toBe('fixed')
    expect(iframe!.style.position).not.toBe('fixed')
    expect(iframe!.style.width).not.toBe('100vw')
    // The dialog MUST be at least 768px wide so the auth.eda.cn embed's
    // `md:grid-cols-[2fr_3fr]` 2-column layout (Tailwind `md` = 768px,
    // measured against the iframe viewport) renders the WeChat QR panel
    // next to the phone form. Smaller widths silently fall back to a single
    // column. We cap at 768px (the embed's own `max-w-3xl`) and let the
    // card fill 100vw on viewports smaller than that.
    expect(card!.style.cssText).toContain('width: min(100vw, 768px)')
    expect(iframe!.style.height).toBe('440px')
    expect(isLoginDialogOpen()).toBe(true)
  })

  it('iframe element background matches the host card surface (no white canvas in dark mode)', () => {
    document.body.setAttribute('data-ds-dark-theme', '')
    const { client } = makeClient()
    client.auth.login()
    const card = findCard()!
    const iframe = findIframe()!
    // The card and the iframe element share the same surface color — that
    // is what hides Blink's white default canvas behind the embedded doc's
    // transparent 20px grid strips.
    const darkSurface = 'var(--dsw-alias-bg-layer-1, #20242c)'
    expect(card.style.background).toBe(darkSurface)
    expect(iframe.style.background).toBe(darkSurface)
  })

  it('light theme uses a light surface', () => {
    const { client } = makeClient()
    client.auth.login()
    const card = findCard()!
    const iframe = findIframe()!
    const lightSurface = 'var(--dsw-alias-bg-layer-1, #ffffff)'
    expect(card.style.background).toBe(lightSurface)
    expect(iframe.style.background).toBe(lightSurface)
    // The card has NO border: a 1px border would shrink the iframe to 766px
    // on a 768px card, missing the embed's `md:grid-cols` (Tailwind `md`)
    // threshold by 2px. The card's box-shadow is the only edge.
    expect(card.style.border).toBe('')
  })

  it('flipping the host theme updates the card + iframe colors live (mid-session)', async () => {
    const { client } = makeClient()
    client.auth.login()
    expect(findCard()!.style.background).toContain('#ffffff')
    document.body.setAttribute('data-ds-dark-theme', '')
    // Give the MutationObserver one tick to fire.
    await new Promise((r) => setTimeout(r, 0))
    const card = findCard()!
    const iframe = findIframe()!
    expect(card.style.background).toContain('#20242c')
    expect(iframe.style.background).toContain('#20242c')
    // Border stays empty after a theme flip (see the previous test).
    expect(card.style.border).toBe('')
  })

  it('sidebar dialog embeds the auth card in TRANSPARENT mode (no fill=full)', () => {
    const { client } = makeClient()
    client.auth.login()
    const iframe = findIframe()!
    const src = new URL(iframe.src)
    // The dialog sits inside a host-painted card with its own edge, so it
    // stays in the embed's transparent card mode. Sending `fill=full` here
    // would tell the embed to paint its own background edge-to-edge AND
    // drop the rounded corners — both wrong for the dialog.
    expect(src.searchParams.get('fill')).toBeNull()
    // The 440px iframe height is the "previous" value that shows the
    // agreement checkbox perfectly (see LOGIN_IFRAME_HEIGHT in common.tsx).
    expect(iframe.style.height).toBe('440px')
  })

  it('clicking the backdrop does NOT close the dialog', () => {
    const { client } = makeClient()
    client.auth.login()
    const overlay = findOverlay()!
    const card = findCard()!
    card.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(isLoginDialogOpen()).toBe(true)
    overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(isLoginDialogOpen()).toBe(true)
  })

  it('Escape does NOT close the dialog', () => {
    const { client } = makeClient()
    client.auth.login()
    expect(isLoginDialogOpen()).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(isLoginDialogOpen()).toBe(true)
  })

  it('renders no close (×) button', () => {
    const { client } = makeClient()
    client.auth.login()
    const card = findCard()!
    expect(card.querySelector('button')).toBeNull()
  })

  it('a second login() while open is a no-op (idempotent)', () => {
    const { client } = makeClient()
    client.auth.login()
    client.auth.login()
    expect(document.querySelectorAll(`[${DIALOG_OVERLAY_ATTR}]`)).toHaveLength(1)
  })

  it('login() forwards lang (both `lang` and `locale`) and theme to the embed', () => {
    const { client } = makeClient()
    client.auth.login({ lang: 'en', theme: 'dark' })
    const src = new URL(findIframe()!.src)
    expect(src.searchParams.get('lang')).toBe('en')
    // auth.eda.cn reads `locale`, and its ids are `cn` / `en`
    // (eda-cn-login LanguageContext#getLangFromUrl) — hq-eda-ai sends only
    // `lang=zh`, which the embed ignores.
    expect(src.searchParams.get('locale')).toBe('en')
    expect(src.searchParams.get('theme')).toBe('dark')
  })

  it('login() maps zh to the embed locale id `cn`', () => {
    const { client } = makeClient()
    client.auth.login({ lang: 'zh' })
    const src = new URL(findIframe()!.src)
    expect(src.searchParams.get('lang')).toBe('zh')
    expect(src.searchParams.get('locale')).toBe('cn')
  })

  it('uses the host theme when login() is called without an explicit theme', () => {
    document.body.setAttribute('data-ds-dark-theme', '')
    const { client } = makeClient()
    client.auth.login()
    const src = new URL(findIframe()!.src)
    expect(src.searchParams.get('theme')).toBe('dark')
  })

  it('keeps an explicit theme even when the host is dark', () => {
    document.body.setAttribute('data-ds-dark-theme', '')
    const { client } = makeClient()
    client.auth.login({ theme: 'light' })
    expect(new URL(findIframe()!.src).searchParams.get('theme')).toBe('light')
  })

  it('uses the host language when login() is called without an explicit lang', () => {
    document.documentElement.setAttribute('lang', 'en')
    const { client } = makeClient()
    client.auth.login()
    const src = new URL(findIframe()!.src)
    expect(src.searchParams.get('lang')).toBe('en')
    expect(src.searchParams.get('locale')).toBe('en')
  })

  it('remounts the embed with the new palette when DSH flips theme mid-session', async () => {
    const { client } = makeClient()
    client.auth.login()
    expect(new URL(findIframe()!.src).searchParams.get('theme')).toBe('light')
    document.body.setAttribute('data-ds-dark-theme', '')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(new URL(findIframe()!.src).searchParams.get('theme')).toBe('dark')
  })

  it('the embed URL never sends `fill=full` (that is what keeps the page transparent)', () => {
    const { client } = makeClient()
    client.auth.login()
    const src = new URL(findIframe()!.src)
    expect(`${src.origin}${src.pathname}`).toBe('https://auth.eda.cn/')
    expect(src.searchParams.get('fill')).toBeNull()
    // `clickOutsideToClose` is the other thing auth.eda.cn actually reads.
    expect(src.searchParams.get('clickOutsideToClose')).toBe('true')
  })

  it('the embed is transparent unconditionally — no option can make it opaque', () => {
    const { client } = makeClient()
    // @ts-expect-error `transparent` is gone: transparency is not optional.
    client.auth.login({ transparent: false })
    const src = new URL(findIframe()!.src)
    expect(src.searchParams.get('transparent')).toBe('true')
    expect(src.searchParams.get('fill')).toBeNull()
    // And the iframe element background is the card surface, never #fff.
    expect(findIframe()!.style.background).not.toBe('#fff')
  })
})

describe('auth client behaviors (acceptance groups A–D)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    closeLoginDialog()
  })
  afterEach(() => {
    closeLoginDialog()
    document.body.innerHTML = ''
  })

  it('group A: token message → stored + pushed to node + dialog closed', () => {
    const { client, transport, storage } = makeClient()
    client.auth.login()
    expect(isLoginDialogOpen()).toBe(true)

    client.handleMessageEvent(eventLike(AUTH_ORIGIN, JSON.stringify(validEnvelope)))
    expect(storage.get()).toEqual({ id: 'u1', token: 'tok-1', nickname: 'Alice', expiresAt: 9999999999 })
    expect(transport.pushSession).toHaveBeenCalledWith(expect.objectContaining({ token: 'tok-1', id: 'u1' }))
    expect(isLoginDialogOpen()).toBe(false) // closed after success
  })

  it('accepts a valid envelope from any origin and closes the dialog (offline deployment)', () => {
    const { client, transport, storage } = makeClient()
    client.auth.login()
    client.handleMessageEvent(eventLike('null', validEnvelope)) // opaque webview origin
    expect(storage.get()).toEqual({ id: 'u1', token: 'tok-1', nickname: 'Alice', expiresAt: 9999999999 })
    expect(transport.pushSession).toHaveBeenCalled()
    expect(isLoginDialogOpen()).toBe(false)
  })

  it('accepts the REAL auth.eda.cn payload where userId/id are numbers (regression)', () => {
    const { client, transport, storage } = makeClient()
    client.handleMessageEvent(eventLike(AUTH_ORIGIN, JSON.stringify(realAuthEdaCnEnvelope)))
    expect(storage.get()).toEqual({
      id: '6215935',
      token: '0494009e-edbc-5f52-99e3-ae4ef00f051e-6a919aad',
      nickname: '老铁',
      expiresAt: 9999999999,
    })
    expect(transport.pushSession).toHaveBeenCalledWith(expect.objectContaining({ id: '6215935' }))
  })

  it('still ignores malformed envelopes (no store, no push, dialog stays)', () => {
    const { client, transport, storage } = makeClient()
    client.auth.login()
    client.handleMessageEvent(eventLike('https://evil.example', 'not an envelope'))
    expect(storage.get()).toBeNull()
    expect(transport.pushSession).not.toHaveBeenCalled()
    expect(isLoginDialogOpen()).toBe(true)
  })

  it('close_dialog postMessage closes the dialog', () => {
    const { client } = makeClient()
    client.auth.login()
    expect(isLoginDialogOpen()).toBe(true)
    client.handleMessageEvent(eventLike(AUTH_ORIGIN, JSON.stringify({ category: 1, data: { type: 'close_dialog', data: null } })))
    expect(isLoginDialogOpen()).toBe(false)
  })

  it('group B: a new login overwrites the previous credentials', () => {
    const { client, storage } = makeClient()
    client.handleMessageEvent(eventLike(AUTH_ORIGIN, validEnvelope))
    const second = { category: 1, data: { type: 'update_access_token', data: { userId: 'u2', token: 'tok-2' } } }
    client.handleMessageEvent(eventLike(AUTH_ORIGIN, second))
    expect(storage.get()).toEqual({ id: 'u2', token: 'tok-2' })
  })

  it('group C: logout clears local state, pushes logout to node, and closes an open dialog', async () => {
    const { client, transport, storage } = makeClient()
    client.handleMessageEvent(eventLike(AUTH_ORIGIN, validEnvelope))
    client.auth.login()
    expect(isLoginDialogOpen()).toBe(true)
    await client.auth.logout()
    expect(storage.get()).toBeNull()
    expect(transport.pushLogout).toHaveBeenCalled()
    expect(await client.auth.getAccessToken()).toBeNull()
    expect(isLoginDialogOpen()).toBe(false)
  })

  it('group D: restore() adopts the node file on boot (new port per launch)', async () => {
    const { client } = makeClient()
    client.handleMessageEvent(eventLike(AUTH_ORIGIN, validEnvelope))
    client.dispose()

    // A new DSH launch = a fresh client with an empty in-memory cache.
    const { client: client2, transport: transport2 } = makeClient()
    transport2.fetchSession.mockResolvedValue({
      authenticated: true,
      user: { id: 'u1', token: 'tok-1', nickname: 'Alice', avatar: 'https://cdn.eda.cn/a.png', expiresAt: 9999999999 },
    })
    await client2.restore()
    // The node file is already the copy; no browser→node re-push is needed.
    expect(transport2.pushSession).not.toHaveBeenCalled()
    expect(await client2.auth.getAccessToken()).toBe('tok-1')
    await expect(client2.auth.getUserInfo()).resolves.toEqual(expect.objectContaining({
      id: 'u1', token: 'tok-1', nickname: 'Alice', avatar: 'https://cdn.eda.cn/a.png',
    }))
  })

  it('syncNow() adopts the node session, not a browser copy', async () => {
    const { client, transport } = makeClient()
    client.handleMessageEvent(eventLike(AUTH_ORIGIN, validEnvelope)) // +1 push to node
    transport.fetchSession.mockResolvedValue({
      authenticated: true,
      user: { id: 'u1', token: 'tok-1' },
    })
    await client.syncNow()
    expect(transport.fetchSession).toHaveBeenCalled()
    expect(transport.pushSession).toHaveBeenCalledTimes(1) // no duplicate push
  })

  it('syncNow() re-pushes only when the node half has no session', async () => {
    const { client, transport } = makeClient()
    client.handleMessageEvent(eventLike(AUTH_ORIGIN, validEnvelope)) // persists in memory (+1 push)
    await client.syncNow() // node has no file → healing re-push (+1)
    expect(transport.pushSession).toHaveBeenCalledTimes(2)
    expect(transport.pushSession).toHaveBeenLastCalledWith(expect.objectContaining({ token: 'tok-1', id: 'u1' }))
    await client.syncNow()
    expect(transport.pushSession).toHaveBeenCalledTimes(3)
  })

  it('reset-grant baseline is read/written through the node transport', async () => {
    const { client, transport } = makeClient()
    transport.fetchResetGrantRecord.mockResolvedValue({ count: 2, time: 123 })
    await expect(client.auth.getResetGrantRecord()).resolves.toEqual({ count: 2, time: 123 })
    await client.auth.acknowledgeResetGrants(2)
    expect(transport.writeResetGrantRecord).toHaveBeenCalledWith(2)
  })

  it('syncNow() is a no-op when nothing is stored', async () => {
    const { client, transport } = makeClient()
    await client.syncNow()
    expect(transport.pushSession).not.toHaveBeenCalled()
  })

  it('registering the window message listener wires live events', () => {
    const { client, listeners } = makeClient()
    expect(listeners).toHaveLength(1)
    client.dispose()
  })

  it('onAuthStateChanged fires on login/logout', async () => {
    const { client } = makeClient()
    const seen: unknown[] = []
    client.auth.onAuthStateChanged((info) => seen.push(info))
    client.handleMessageEvent(eventLike(AUTH_ORIGIN, validEnvelope))
    await client.auth.logout()
    expect(seen).toEqual([
      expect.objectContaining({ token: 'tok-1' }),
      null,
    ])
  })
})

describe('desktop shell mandatory login', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    document.body.removeAttribute('data-ds-dark-theme')
    document.documentElement.removeAttribute('lang')
    closeLoginDialog()
  })
  afterEach(() => {
    closeLoginDialog()
    document.body.innerHTML = ''
    document.body.removeAttribute('data-ds-dark-theme')
    document.documentElement.removeAttribute('lang')
  })

  it('opens the login dialog automatically when signed out', () => {
    const { client } = makeClient()
    expect(isLoginDialogOpen()).toBe(false)
    client.setMandatoryLogin(true)
    expect(isLoginDialogOpen()).toBe(true)
    expect(findIframe()).not.toBeNull()
  })

  it('follows the host palette and language when the mandatory dialog opens with no options', () => {
    document.body.setAttribute('data-ds-dark-theme', '')
    document.documentElement.setAttribute('lang', 'en')
    const { client } = makeClient()
    client.setMandatoryLogin(true)
    const src = new URL(findIframe()!.src)
    expect(src.searchParams.get('theme')).toBe('dark')
    expect(src.searchParams.get('locale')).toBe('en')
  })

  it('does not show the dialog when already signed in', () => {
    const { client } = makeClient()
    client.handleMessageEvent(eventLike(AUTH_ORIGIN, validEnvelope))
    expect(isLoginDialogOpen()).toBe(false)
    client.setMandatoryLogin(true)
    expect(isLoginDialogOpen()).toBe(false)
  })

  it('does not duplicate the dialog on repeated open attempts', () => {
    const { client } = makeClient()
    client.setMandatoryLogin(true)
    client.setMandatoryLogin(true)
    client.auth.login()
    client.auth.login()
    expect(document.querySelectorAll(`[${DIALOG_OVERLAY_ATTR}]`)).toHaveLength(1)
  })

  it('login success closes the dialog and login failure keeps it for retry', () => {
    const { client } = makeClient()
    client.setMandatoryLogin(true)
    // Failed / malformed login message: dialog remains available.
    client.handleMessageEvent(eventLike(AUTH_ORIGIN, 'not an envelope'))
    expect(isLoginDialogOpen()).toBe(true)
    // Retry still targets the same dialog.
    client.auth.login()
    expect(document.querySelectorAll(`[${DIALOG_OVERLAY_ATTR}]`)).toHaveLength(1)
    // Success closes it.
    client.handleMessageEvent(eventLike(AUTH_ORIGIN, validEnvelope))
    expect(isLoginDialogOpen()).toBe(false)
  })

  it('ignores close_dialog while signed out in mandatory mode, then closes once authenticated', () => {
    const { client } = makeClient()
    client.setMandatoryLogin(true)
    client.handleMessageEvent(eventLike(AUTH_ORIGIN, JSON.stringify({ category: 1, data: { type: 'close_dialog', data: null } })))
    expect(isLoginDialogOpen()).toBe(true)
    client.handleMessageEvent(eventLike(AUTH_ORIGIN, validEnvelope))
    expect(isLoginDialogOpen()).toBe(false)
  })

  it('reopens the login dialog after logout', async () => {
    const { client } = makeClient()
    client.setMandatoryLogin(true)
    client.handleMessageEvent(eventLike(AUTH_ORIGIN, validEnvelope))
    expect(isLoginDialogOpen()).toBe(false)

    await client.auth.logout()
    expect(client.auth.isAuthenticated()).toBe(false)
    expect(isLoginDialogOpen()).toBe(true)
  })

  it('does not auto-open when mandatory mode is disabled (DSH Web)', () => {
    const { client } = makeClient()
    expect(isLoginDialogOpen()).toBe(false)
    client.handleMessageEvent(eventLike(AUTH_ORIGIN, validEnvelope))
    client.handleMessageEvent(eventLike(AUTH_ORIGIN, JSON.stringify({ category: 1, data: { type: 'logout', data: null } })))
    expect(isLoginDialogOpen()).toBe(false)
  })

  it('leaves EDA host-owned login untouched', async () => {
    const { client, transport } = makeClient()
    transport.fetchRuntimeConfig.mockResolvedValue({ hostMode: true, subscriptionOrigin: null, subscriptionApiBaseUrl: null, profileUrl: null })
    transport.fetchSession.mockResolvedValue({ authenticated: false, user: null })
    await client.refreshHost()
    expect(client.auth.isHostMode()).toBe(true)

    client.setMandatoryLogin(true)
    expect(isLoginDialogOpen()).toBe(false)
  })
})

describe('host mode (hq-edge integration)', () => {
  it('adopts the host-owned session so the auth gate reads authenticated', async () => {
    const { client, transport } = makeClient()
    transport.fetchRuntimeConfig.mockResolvedValue({ hostMode: true, subscriptionOrigin: null, subscriptionApiBaseUrl: null, profileUrl: null })
    transport.fetchSession.mockResolvedValue({
      authenticated: true,
      user: { id: 6215935, token: 'host-tok-1', nickname: '老铁' },
    })
    const seen: unknown[] = []
    client.auth.onAuthStateChanged((info) => seen.push(info))

    expect(await client.refreshHost()).toBe(true)
    expect(client.auth.isAuthenticated()).toBe(true)
    await expect(client.auth.getUserInfo()).resolves.toEqual(
      expect.objectContaining({ id: '6215935', token: 'host-tok-1', nickname: '老铁' }),
    )
    await expect(client.auth.getAccessToken()).resolves.toBe('host-tok-1')
    // Host mode: login never opens the auth.eda.cn iframe.
    await client.auth.login()
    expect(isLoginDialogOpen()).toBe(false)
    expect(seen).toEqual([expect.objectContaining({ token: 'host-tok-1' })])
  })

  it('standalone refreshHost keeps the login entrypoint and storage gate', async () => {
    const { client, transport, storage } = makeClient()
    transport.fetchRuntimeConfig.mockResolvedValue({ hostMode: false, subscriptionOrigin: null, subscriptionApiBaseUrl: null, profileUrl: null })
    expect(await client.refreshHost()).toBe(false)
    expect(client.auth.isAuthenticated()).toBe(false)
    // Standalone login still opens the iframe.
    await client.auth.login()
    expect(isLoginDialogOpen()).toBe(true)
    closeLoginDialog()
    // Storage stays authoritative after host resolution in standalone.
    storage.set({ id: 'u1', token: 'tok-1' })
    expect(client.auth.isAuthenticated()).toBe(true)
  })

  it('logout in host mode REQUESTS host logout and adopts the host verdict', async () => {
    const { client, transport } = makeClient()
    transport.fetchRuntimeConfig.mockResolvedValue({ hostMode: true, subscriptionOrigin: null, subscriptionApiBaseUrl: null, profileUrl: null })
    transport.fetchSession.mockResolvedValue({ authenticated: true, user: { id: 7, token: 't7' } })
    await client.refreshHost()
    expect(client.auth.isAuthenticated()).toBe(true)

    // The host performs the logout and now reports no session.
    transport.fetchSession.mockResolvedValue({ authenticated: false, user: null })
    await client.auth.logout()

    // The request was forwarded (node half → hq-edge → EDA TriggerLogout),
    // and the emitted state is the HOST's verdict, not a local guess.
    expect(transport.pushLogout).toHaveBeenCalled()
    expect(client.auth.isAuthenticated()).toBe(false)
  })

  it('logout in host mode keeps the authenticated state when the host rejects it', async () => {
    const { client, transport } = makeClient()
    transport.fetchRuntimeConfig.mockResolvedValue({ hostMode: true, subscriptionOrigin: null, subscriptionApiBaseUrl: null, profileUrl: null })
    transport.fetchSession.mockResolvedValue({ authenticated: true, user: { id: 7, token: 't7' } })
    await client.refreshHost()

    transport.pushLogout.mockRejectedValueOnce(new Error('host logout failed: HTTP 502'))

    await expect(client.auth.logout()).rejects.toThrow('host logout failed')
    // Never fake the result: the host still reports a session, so we stay
    // authenticated.
    expect(client.auth.isAuthenticated()).toBe(true)
    await expect(client.auth.getAccessToken()).resolves.toBe('t7')
  })

  it('refreshHost notifies only when the credential actually changed', async () => {
    const { client, transport, storage } = makeClient()
    // Each makeClient gets a fresh in-memory cache; clear defensively so host
    // mode can never fall back to a standalone credential.
    storage.clear()
    transport.fetchRuntimeConfig.mockResolvedValue({ hostMode: true, subscriptionOrigin: null, subscriptionApiBaseUrl: null, profileUrl: null })
    transport.fetchSession.mockResolvedValue({ authenticated: true, user: { id: 7, token: 't7' } })
    const seen: unknown[] = []
    client.auth.onAuthStateChanged((info) => seen.push(info))

    await client.refreshHost()
    expect(seen).toEqual([expect.objectContaining({ token: 't7' })])

    // Re-polling an unchanged host must NOT re-notify: `refreshHost()` is run
    // periodically to discover EDA-side login/logout, and re-emitting an
    // identical payload would re-render every mounted card on every tick.
    await client.refreshHost()
    await client.refreshHost()
    // A focus-triggered sync must not re-emit the same host token either.
    await client.syncNow()
    expect(seen).toHaveLength(1)

    // The host really logs out → exactly one further notification, and the
    // gate follows the HOST's verdict.
    transport.fetchSession.mockResolvedValue({ authenticated: false, user: null })
    await client.refreshHost()
    expect(seen).toHaveLength(2)
    expect(seen[1]).toBeNull()
    expect(client.auth.isAuthenticated()).toBe(false)

    // Logging back in inside EDA is picked up by the same poll.
    transport.fetchSession.mockResolvedValue({ authenticated: true, user: { id: 8, token: 't8' } })
    await client.refreshHost()
    expect(seen).toHaveLength(3)
    expect(client.auth.isAuthenticated()).toBe(true)
    await expect(client.auth.getAccessToken()).resolves.toBe('t8')
  })

  it('host session survives a reconnect until refreshHost resolves a later absence', async () => {
    const { client, transport } = makeClient()
    transport.fetchRuntimeConfig.mockResolvedValue({ hostMode: true, subscriptionOrigin: null, subscriptionApiBaseUrl: null, profileUrl: null })
    transport.fetchSession.mockResolvedValue({ authenticated: true, user: { id: 'h1', token: 'h1-tok' } })
    await client.refreshHost()
    expect(client.auth.isAuthenticated()).toBe(true)
    // Host flips to logged-out — the gate must follow.
    transport.fetchSession.mockResolvedValue({ authenticated: false, user: null })
    await client.refreshHost()
    expect(client.auth.isAuthenticated()).toBe(false)
  })

  /**
   * The reported bug: an impatient operator clicking the login entry five
   * times. Each click used to POST its own `/login`, each POST occupied one of
   * the webview's few connections to DSH while the host held it open for the
   * whole 5-minute wait, and past the 5th the host had no dialog/connection
   * left — so the dialog stopped appearing at all.
   */
  it('a burst of login clicks triggers exactly ONE host dialog (single-flight)', async () => {
    const { client, transport } = makeClient()
    transport.fetchRuntimeConfig.mockResolvedValue({ hostMode: true, subscriptionOrigin: null, subscriptionApiBaseUrl: null, profileUrl: null })
    transport.fetchSession.mockResolvedValue({ authenticated: false, user: null })
    await client.refreshHost()
    expect(client.auth.isHostMode()).toBe(true)

    // The host keeps the RPC open until the operator closes the dialog —
    // model that with a deferred promise, and release it only after every
    // click has been issued.
    let release!: () => void
    transport.triggerLogin.mockImplementation(
      () => new Promise<void>((resolve) => { release = resolve }),
    )
    const seen: unknown[] = []
    client.auth.onAuthStateChanged((info) => seen.push(info))

    const clicks = [
      client.auth.login(),
      client.auth.login(),
      client.auth.login(),
      client.auth.login(),
      client.auth.login(),
    ]
    // Every click joined the dialog already on screen: one POST, one dialog.
    expect(transport.triggerLogin).toHaveBeenCalledTimes(1)

    // The operator signed in while that single dialog was up.
    transport.fetchSession.mockResolvedValue({
      authenticated: true,
      user: { id: 6215935, token: 'host-tok-9', nickname: '老铁' },
    })
    release()
    await Promise.all(clicks)

    expect(transport.triggerLogin).toHaveBeenCalledTimes(1)
    expect(client.auth.isAuthenticated()).toBe(true)
    await expect(client.auth.getAccessToken()).resolves.toBe('host-tok-9')
    // One dialog ⇒ one state change, not five (each would re-render every card).
    expect(seen).toEqual([expect.objectContaining({ token: 'host-tok-9' })])
  })

  it('releases the single-flight lock once the attempt settles, so a retry reopens the dialog', async () => {
    const { client, transport } = makeClient()
    transport.fetchRuntimeConfig.mockResolvedValue({ hostMode: true, subscriptionOrigin: null, subscriptionApiBaseUrl: null, profileUrl: null })
    transport.fetchSession.mockResolvedValue({ authenticated: false, user: null })
    await client.refreshHost()

    // First attempt: dismissed. The host answers 401, the node half surfaces
    // that as a rejection — the click must settle rather than hang for minutes.
    transport.triggerLogin.mockRejectedValueOnce(new Error('auth login trigger failed: HTTP 401'))
    await expect(client.auth.login()).rejects.toThrow('HTTP 401')
    expect(client.auth.isAuthenticated()).toBe(false)

    // The lock is gone: clicking again asks the host for a fresh dialog. This
    // is the whole point — the previous five-click burst used to poison the
    // entry permanently.
    await client.auth.login()
    expect(transport.triggerLogin).toHaveBeenCalledTimes(2)
  })
})

describe('subscription (quota + dialog)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    closeLoginDialog()
    // Close the module-level dialog state too, not only its DOM: the opener's
    // `already-open` outcome reads the module state between tests.
    closeSubscriptionDialog()
  })

  it('builds the subscription landing URL with an encoded token', async () => {
    const { buildSubscriptionUrl } = await import('../src/client/lib.js')
    expect(buildSubscriptionUrl({ token: 'a+b/c=d' }))
      .toBe('https://gen.eda.cn/subscription?token=a%2Bb%2Fc%3Dd')
  })

  it('getSubscriptionQuota fetches eda.cn directly and normalizes the payload', async () => {
    const { fetchSubscriptionQuota } = await import('../src/client/lib.js')
    const fetchImpl = vi.fn(async () => new Response(
      JSON.stringify({ code: 200, result: { packageName: 'Pro', currentQuota: 3, totalQuota: 10 } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ))
    const quota = await fetchSubscriptionQuota({
      userId: 'u1',
      token: 'tok-1',
      productCode: 'auto-design',
      baseUrl: 'https://www.eda.cn',
      fetchImpl,
    })
    expect(quota).toEqual({ hasSubscription: true, packageName: 'Pro', currentQuota: 3, totalQuota: 10 })
    // The request must hit /sub-api/subscriptions/active with auth headers.
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url.startsWith('https://www.eda.cn/sub-api/subscriptions/active')).toBe(true)
    expect(url).toContain('productCode=auto-design')
    expect(url).toContain('userId=u1')
    expect((init.headers as Record<string, string>)['x-token']).toBe('tok-1')
    expect((init.headers as Record<string, string>)['X-User-Id']).toBe('u1')
  })

  it('getSubscriptionQuota returns null without a credential', async () => {
    const { client, storage } = makeClient()
    storage.clear()
    await expect(client.auth.getSubscriptionQuota('erc')).resolves.toBeNull()
  })

  it('getProfileUrl returns the HQ_AI_ENV profile URL from /config, null in standalone', async () => {
    const { client, transport } = makeClient()
    transport.fetchRuntimeConfig.mockResolvedValue({
      hostMode: true,
      subscriptionOrigin: 'http://gen.fdatasheets.com',
      subscriptionApiBaseUrl: 'http://www.fdatasheets.com',
      profileUrl: 'http://www.fdatasheets.com/account',
    })
    await client.refreshHost()
    expect(client.auth.getProfileUrl()).toBe('http://www.fdatasheets.com/account')

    transport.fetchRuntimeConfig.mockResolvedValue({
      hostMode: false,
      subscriptionOrigin: null,
      subscriptionApiBaseUrl: null,
      profileUrl: null,
    })
    await client.refreshHost()
    expect(client.auth.getProfileUrl()).toBeNull()
  })

  it('getAiTokenUsage resolves through the node /ai-usage route, never a direct browser fetch', async () => {
    const c = makeClient()
    // Sign in — the gate reads the persisted credential.
    c.client.handleMessageEvent({ origin: AUTH_ORIGIN, data: JSON.stringify(validEnvelope) })
    const usage = { quotaRemainPercent: 99.68 }
    c.transport.fetchAiUsage.mockResolvedValue(usage)
    // A direct call to the upstream would be refused by the WebView (plain http
    // → App Transport Security + CORS), so make one fatal: reaching it would
    // throw rather than silently produce a null.
    vi.stubGlobal('fetch', vi.fn(() => {
      throw new Error('the browser half must not fetch the AI endpoint')
    }))

    await expect(c.client.auth.getAiTokenUsage()).resolves.toEqual(usage)
    expect(c.transport.fetchAiUsage).toHaveBeenCalledTimes(1)
  })

  it('getAiTokenUsage passes a null (node-side failure) through unchanged', async () => {
    const c = makeClient()
    c.client.handleMessageEvent({ origin: AUTH_ORIGIN, data: JSON.stringify(validEnvelope) })
    c.transport.fetchAiUsage.mockResolvedValue(null)
    await expect(c.client.auth.getAiTokenUsage()).resolves.toBeNull()
  })

  it('getAiTokenUsage returns null without a credential (no route round trip)', async () => {
    const { client, storage, transport } = makeClient()
    storage.clear()
    await expect(client.auth.getAiTokenUsage()).resolves.toBeNull()
    expect(transport.fetchAiUsage).not.toHaveBeenCalled()
  })

  it('openSubscriptionDialog opens the in-app iframe dialog in standalone mode', async () => {
    // Standalone path: a token envelope is cached in memory, then
    // openSubscriptionDialog must open the in-app iframe dialog at the
    // preferred 1400-wide card size.
    const c2 = makeClient()
    c2.client.handleMessageEvent({ origin: AUTH_ORIGIN, data: JSON.stringify(validEnvelope) })
    await c2.client.auth.openSubscriptionDialog()
    expect(document.querySelector('[data-hq-sub-dialog]')).not.toBeNull()
    const iframe = document.querySelector<HTMLIFrameElement>('[data-hq-sub-dialog-iframe]')
    expect(iframe?.src).toContain('https://gen.eda.cn/subscription')
    expect(iframe?.src).toContain('token=tok-1')
    // Preferred size is honored on the card.
    const card = document.querySelector<HTMLDivElement>('[data-hq-sub-dialog-card]')
    expect(card?.style.width).toContain('1400')
  })

  it('openSubscriptionDialog asks the host (openHostDialog) in host mode, no iframe', async () => {
    const { client, transport } = makeClient()
    transport.fetchRuntimeConfig.mockResolvedValue({ hostMode: true, subscriptionOrigin: null, subscriptionApiBaseUrl: null, profileUrl: null })
    transport.fetchSession.mockResolvedValue({ authenticated: true, user: { id: 'h1', token: 'h1-tok' } })
    await client.refreshHost()
    expect(client.auth.isHostMode()).toBe(true)

    const openHostDialog = vi.fn(async (_url: string, _opts?: Record<string, unknown>) => undefined)
    const hostClient = createAuthClient({
      storage: createMemoryAuthStorage(),
      transport,
      windowLike: window as never,
      documentLike: document,
      openHostDialog,
    })
    await hostClient.refreshHost()
    await hostClient.auth.openSubscriptionDialog()
    expect(openHostDialog).toHaveBeenCalledTimes(1)
    expect(openHostDialog.mock.calls[0]![0]).toContain('https://gen.eda.cn/subscription?token=h1-tok')
    expect(openHostDialog.mock.calls[0]![1]).toMatchObject({ size: { width: 1400, height: 740 }, key: 'hq-subscription-dialog' })
    // No in-app iframe is opened over the host UI.
    expect(document.querySelector('[data-hq-sub-dialog]')).toBeNull()
  })

  it('openSubscriptionDialog uses the TEST subscription origin resolved by the node (/config)', async () => {
    const { transport } = makeClient()
    transport.fetchRuntimeConfig.mockResolvedValue({
      hostMode: true,
      subscriptionOrigin: 'http://gen.fdatasheets.com',
      subscriptionApiBaseUrl: null,
      profileUrl: 'http://www.fdatasheets.com/account',
    })
    transport.fetchSession.mockResolvedValue({ authenticated: true, user: { id: 'h1', token: 'h1-tok' } })
    const openHostDialog = vi.fn(async (_url: string, _opts?: Record<string, unknown>) => undefined)
    const hostClient = createAuthClient({
      storage: createMemoryAuthStorage(),
      transport,
      windowLike: window as never,
      documentLike: document,
      openHostDialog,
    })
    await hostClient.refreshHost()
    await hostClient.auth.openSubscriptionDialog()
    expect(openHostDialog.mock.calls[0]![0]).toBe(
      'http://gen.fdatasheets.com/subscription?token=h1-tok',
    )
  })

  it('reports signed-out instead of silently no-op-ing without a credential', async () => {
    const { client, storage } = makeClient()
    storage.clear()
    await expect(client.auth.openSubscriptionDialog()).resolves.toEqual({ status: 'signed-out' })
    expect(document.querySelector('[data-hq-sub-dialog]')).toBeNull()
  })

  it('reports host-unavailable when host mode has no dialog service', async () => {
    const { client, transport } = makeClient()
    transport.fetchRuntimeConfig.mockResolvedValue({ hostMode: true, subscriptionOrigin: null, subscriptionApiBaseUrl: null, profileUrl: null })
    transport.fetchSession.mockResolvedValue({ authenticated: true, user: { id: 'h1', token: 'h1-tok' } })
    await client.refreshHost()
    await expect(client.auth.openSubscriptionDialog()).resolves.toEqual({ status: 'host-unavailable' })
    // The standalone iframe is never opened behind the host UI.
    expect(document.querySelector('[data-hq-sub-dialog]')).toBeNull()
  })

  it('reports opened when the host accepts the dialog launch', async () => {
    const openHostDialog = vi.fn(async (_url: string, _options: Record<string, unknown>) => undefined)
    const { client, transport } = makeClient({ openHostDialog })
    transport.fetchRuntimeConfig.mockResolvedValue({ hostMode: true, subscriptionOrigin: null, subscriptionApiBaseUrl: null, profileUrl: null })
    transport.fetchSession.mockResolvedValue({ authenticated: true, user: { id: 'h1', token: 'h1-tok' } })
    await client.refreshHost()

    // Regression: a host that acknowledged the OpenUrl RPC must resolve as
    // `opened` — the CTA renders its failure copy only on a rejection.
    await expect(client.auth.openSubscriptionDialog()).resolves.toEqual({ status: 'opened' })
    expect(openHostDialog).toHaveBeenCalledTimes(1)
    expect(openHostDialog.mock.calls[0]![0]).toContain('token=h1-tok')
  })

  it('propagates a host dialog failure instead of reporting opened', async () => {
    const { client, transport } = makeClient({
      openHostDialog: async () => { throw new Error('OpenUrl failed') },
    })
    transport.fetchRuntimeConfig.mockResolvedValue({ hostMode: true, subscriptionOrigin: null, subscriptionApiBaseUrl: null, profileUrl: null })
    transport.fetchSession.mockResolvedValue({ authenticated: true, user: { id: 'h1', token: 'h1-tok' } })
    await client.refreshHost()

    await expect(client.auth.openSubscriptionDialog()).rejects.toThrow('OpenUrl failed')
  })

  it('reports already-open for a second standalone request', async () => {
    const c = makeClient()
    c.client.handleMessageEvent({ origin: AUTH_ORIGIN, data: JSON.stringify(validEnvelope) })
    await expect(c.client.auth.openSubscriptionDialog()).resolves.toEqual({ status: 'opened' })
    await expect(c.client.auth.openSubscriptionDialog()).resolves.toEqual({ status: 'already-open' })
  })

  it('rejects a failed host resolution instead of reporting signed-out', async () => {
    const { client, transport } = makeClient()
    transport.fetchRuntimeConfig.mockResolvedValue({ hostMode: true, subscriptionOrigin: null, subscriptionApiBaseUrl: null, profileUrl: null })
    transport.fetchSession.mockRejectedValue(new Error('host unreachable'))
    await client.refreshHost()
    await expect(client.auth.openSubscriptionDialog()).rejects.toThrow('host unreachable')
  })
})

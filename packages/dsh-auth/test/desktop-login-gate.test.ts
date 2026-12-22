/**
 * dsh-auth client entry — when the mandatory desktop login dialog is armed.
 *
 * Regression this guards (screenshot: "Phone Verification Code Login" card
 * covering the "Toolchain ready" window): the dedicated toolchain setup window
 * (`?hardware-toolchain-setup=1`) loads the SAME frontend bundle as the
 * workspace, with `hostShell = desktop`. `apply()` saw `shell === 'desktop'`
 * and called `client.setMandatoryLogin(true)`, which opened the non-dismissible
 * login dialog over the setup surface — while installation had already
 * finished. The setup window must stay uncovered; every other desktop window
 * still requires login, and DSH Web stays optional-login.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SHELL_FACT } from '@huaqiu/dsh-plugin-utils'
import {
  TOOLCHAIN_SETUP_WINDOW_PARAM,
  apply,
  isToolchainSetupWindow,
  shouldRequireDesktopLogin,
} from '../src/client/index.js'
import { DIALOG_OVERLAY_ATTR, closeLoginDialog, isLoginDialogOpen } from '../src/client/ui/login-dialog.js'

describe('isToolchainSetupWindow', () => {
  it('recognises the setup window query flag the Desktop shell appends', () => {
    expect(TOOLCHAIN_SETUP_WINDOW_PARAM).toBe('hardware-toolchain-setup')
    expect(isToolchainSetupWindow('?hardware-toolchain-setup=1')).toBe(true)
    expect(isToolchainSetupWindow('?foo=bar&hardware-toolchain-setup=1')).toBe(true)
  })

  it('is false for the workspace document and other flag values', () => {
    expect(isToolchainSetupWindow('')).toBe(false)
    expect(isToolchainSetupWindow('?')).toBe(false)
    expect(isToolchainSetupWindow('?hardware-toolchain-setup=0')).toBe(false)
    expect(isToolchainSetupWindow('?hardware-toolchain-setup=true')).toBe(false)
    expect(isToolchainSetupWindow('?other=hardware-toolchain-setup')).toBe(false)
  })
})

describe('shouldRequireDesktopLogin', () => {
  it('requires login for the desktop workspace window', () => {
    expect(shouldRequireDesktopLogin('desktop', '')).toBe(true)
    expect(shouldRequireDesktopLogin('desktop', '?foo=1')).toBe(true)
  })

  it('exempts the desktop toolchain setup window', () => {
    expect(shouldRequireDesktopLogin('desktop', '?hardware-toolchain-setup=1')).toBe(false)
  })

  it('never requires login outside the desktop shell (web stays optional)', () => {
    expect(shouldRequireDesktopLogin('web', '')).toBe(false)
    expect(shouldRequireDesktopLogin('web', '?hardware-toolchain-setup=1')).toBe(false)
    expect(shouldRequireDesktopLogin(undefined, '')).toBe(false)
  })
})

/** Minimal client ctx exposing only the `hostShell` fact + no-op provide. */
function fakeCtx(shell: 'desktop' | 'web'): unknown {
  const facts = new Map<string, unknown>([[SHELL_FACT, shell]])
  return {
    get: (name: string): unknown => facts.get(name),
    provide: (): (() => void) => () => {},
  }
}

function stubFetch(): void {
  vi.stubGlobal('fetch', vi.fn(async (input: unknown): Promise<unknown> => {
    const url = String(input)
    const body = url.endsWith('/session')
      ? { authenticated: false, user: null }
      : { hostMode: false, subscriptionOrigin: null, subscriptionApiBaseUrl: null, profileUrl: null }
    return {
      ok: true,
      status: 200,
      json: async () => body,
    }
  }))
}

/** Let apply()'s async boot chain (refreshHost → restore → setMandatoryLogin) settle. */
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await new Promise(resolve => setTimeout(resolve, 10))
}

describe('apply() mandatory login dialog gating', () => {
  let dispose: (() => void) | null = null

  beforeEach(() => {
    stubFetch()
    window.history.replaceState({}, '', '/')
    closeLoginDialog()
  })

  afterEach(() => {
    dispose?.()
    dispose = null
    closeLoginDialog()
    vi.unstubAllGlobals()
  })

  it('opens the login dialog in the desktop workspace window when signed out', async () => {
    dispose = apply(fakeCtx('desktop') as never)
    await settle()

    expect(isLoginDialogOpen()).toBe(true)
    expect(document.querySelector(`[${DIALOG_OVERLAY_ATTR}]`)).not.toBeNull()
  })

  it('does NOT open the login dialog in the desktop toolchain setup window', async () => {
    window.history.replaceState({}, '', '/?hardware-toolchain-setup=1')
    dispose = apply(fakeCtx('desktop') as never)
    await settle()

    expect(isLoginDialogOpen()).toBe(false)
    expect(document.querySelector(`[${DIALOG_OVERLAY_ATTR}]`)).toBeNull()
  })

  it('keeps web mode optional-login (no dialog) in both documents', async () => {
    dispose = apply(fakeCtx('web') as never)
    await settle()
    expect(isLoginDialogOpen()).toBe(false)
    dispose()
    dispose = null

    window.history.replaceState({}, '', '/?hardware-toolchain-setup=1')
    dispose = apply(fakeCtx('web') as never)
    await settle()
    expect(isLoginDialogOpen()).toBe(false)
  })
})
// @vitest-environment jsdom
/**
 * The *document* the installer's handoff produces.
 *
 * `docs/tasks/stabilize-the-existing-post-installation-setup.md` §2 asks for an
 * assertion that the setup document is the dedicated surface — not a second
 * ordinary workspace window. That decision is made here, at registration time,
 * from `window.location.search`, so it can be asserted without Electron:
 *
 *   - the plugin registers the surface on `shell.overlay`;
 *   - it does **not** register the workspace onboarding step, so no modal can
 *     appear inside the surface that replaces it;
 *   - the document is marked and the shell root is hidden, so the surface is the
 *     only thing the window renders;
 *   - the surface itself is mounted on `<body>`, outside the hidden root.
 *
 * The complementary half — the shell loading that URL into its one window — is
 * `apps/desktop/tests/toolchain-setup-route.spec.ts` and the packaged
 * application's own runtime check.
 */
import { describe, expect, it } from 'vitest'
import { act, createElement, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { apply } from '../src/client/index.js'
import type { ToolchainController, ToolchainSnapshot } from '../src/client/toolchain.js'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface Registration {
  readonly name: string
  readonly id?: string
  readonly inject?: (...args: unknown[]) => Record<string, unknown>
}

interface Harness {
  readonly registrations: Registration[]
  readonly components: ComponentType<never>[]
  readonly context: Parameters<typeof apply>[0]
  /** Run the plugin's cleanups, as unloading the plugin would. */
  dispose(): void
}

/** The same context the registration tests use, recording components too. */
function harness(): Harness {
  const registrations: Registration[] = []
  const components: ComponentType<never>[] = []
  const cleanups: (() => void)[] = []
  const context = {
    slots: {
      inject: (_key: string, callback: () => () => void) => callback(),
      register: (spec: Registration, component: ComponentType<never>) => {
        registrations.push(spec)
        components.push(component)
        return () => {}
      },
    },
    sidebarRightTabs: { register: () => () => {} },
    sidebarRight: { openTab: () => {} },
    effect: (fn: () => (() => void) | void) => {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    },
  }
  return {
    registrations,
    components,
    context,
    dispose: () => { for (const cleanup of cleanups.reverse()) cleanup() },
  }
}

/** A controller that reports one finished snapshot and records nothing. */
function controller(): ToolchainController {
  const status = {
    kicad: { tool: 'kicad', state: 'configured', version: '10.0.7', discovery: { tool: 'kicad', state: 'done', candidates: [] } },
    solidcraft: { tool: 'solidcraft', state: 'configured', version: '0.49.1', discovery: { tool: 'solidcraft', state: 'done', candidates: [] } },
    setupRequest: { state: 'none' },
    manifest: { state: 'ready', schemaVersion: 1, url: 'https://example.test/manifest.json' },
    target: { platform: 'win32', arch: 'x64', downloadsSupported: true },
    official: { kicad: 'https://www.kicad.org/download/', solidcraft: 'https://example.test/sc' },
  }
  const snapshot: ToolchainSnapshot = {
    loading: false, jobs: {}, drafts: { kicad: '', solidcraft: '' }, checks: {}, confirmed: {}, toasts: [],
    status,
  } as unknown as ToolchainSnapshot
  return {
    subscribe: () => () => {},
    getSnapshot: () => snapshot,
    install: async () => {},
    cancel: async () => true,
    acceptSetupRequest: async () => false,
  } as unknown as ToolchainController
}

/** Point the document at the URL the shell loads, then apply the plugin. */
function load(search: string): Harness {
  window.history.replaceState({}, '', `/${search}`)
  const created = harness()
  apply(created.context)
  return created
}

async function render(component: ComponentType<never>, props: Record<string, unknown>): Promise<{ container: HTMLElement; root: ReturnType<typeof createRoot> }> {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(component, props as never)) })
  await act(async () => { for (let tick = 0; tick < 6; tick += 1) await Promise.resolve() })
  return { container, root }
}

describe('the setup document', () => {
  it('registers the dedicated surface instead of the workspace onboarding step', () => {
    const created = load('?hardware-toolchain-setup=1')
    const { registrations } = created
    expect(registrations.map(entry => entry.name)).not.toContain('settings.onboarding')
    expect(registrations).toContainEqual(expect.objectContaining({
      name: 'shell.overlay',
      id: 'hardware-ui-toolchain-setup-window',
    }))
    created.dispose()
    window.history.replaceState({}, '', '/')
  })

  it('renders the surface as the whole document, not a window on top of a workspace', async () => {
    const created = load('?hardware-toolchain-setup=1')
    const { registrations, components } = created
    const index = registrations.findIndex(entry => entry.id === 'hardware-ui-toolchain-setup-window')
    expect(index).toBeGreaterThanOrEqual(0)
    const surface = registrations[index] as Registration
    const props = surface.inject?.() ?? {}

    // The document is marked, and the stylesheet hides everything on the body
    // except the surface — the shell root is *not rendered*, not merely covered.
    expect(document.documentElement.dataset.hardwareSetupDocument).toBe('')
    const style = document.querySelector<HTMLStyleElement>('style[data-hardware-setup-document]')
    expect(style?.textContent).toContain('body > :not([data-hardware-setup-window])')
    // The caption strip is coloured from this token, so the dialog's panel colour
    // has to be published on `<html>` itself, ahead of the shell's inline palette.
    // The `!important` half of that is not observable here — jsdom drops priority
    // on custom properties — and is proven in the running window instead.
    expect(document.body.style.getPropertyValue('--dsw-specific-sidebar-fill'))
      .toContain('--dsw-alias-bg-layer-1')
    expect(style?.textContent).toContain('display: none')

    // The workspace shell is what the rule hides, so give the document one: the
    // surface must end up outside it, on the body.
    const shellRoot = document.createElement('div')
    shellRoot.id = 'root'
    document.body.append(shellRoot)
    const { root } = await render(components[index] as ComponentType<never>, {
      ...props,
      controller: controller(),
    })
    const mounted = document.body.querySelector('[data-hardware-setup-window]')
    expect(mounted).not.toBeNull()
    expect(mounted?.parentElement).toBe(document.body)
    // The rows are the shared tool-row component, so the page is not a lookalike.
    expect(mounted?.querySelectorAll('[data-hardware-setup-row]').length).toBeGreaterThan(0)

    await act(async () => { root.unmount() })
    shellRoot.remove()
    created.dispose()
    // Releasable: the workspace document gets its own palette back.
    expect(document.body.style.getPropertyValue('--dsw-specific-sidebar-fill')).toBe('')
    window.history.replaceState({}, '', '/')
  })

  it('keeps the workspace document on the workspace', () => {
    const created = load('')
    const { registrations } = created
    expect(registrations.map(entry => entry.name)).toContain('settings.onboarding')
    expect(registrations.some(entry => entry.id === 'hardware-ui-toolchain-setup-window')).toBe(false)
    // Nothing was hidden: the workspace keeps its own chrome.
    expect(document.documentElement.dataset.hardwareSetupDocument).toBeUndefined()
    expect(document.querySelector('style[data-hardware-setup-document]')).toBeNull()
    created.dispose()
  })
})

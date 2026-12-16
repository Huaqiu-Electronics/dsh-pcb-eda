// @vitest-environment jsdom
/**
 * Desktop profile navigation contract:
 *  - the left sidebar keeps no generator rows (web profile keeps them);
 *  - the Tools caption entry + right-rail toolbutton open right-workspace tabs;
 *  - both tab types and their body/title seats are registered on the desktop;
 *  - clicks use the shared login gate and analytics contract;
 *  - the web profile still registers the central main panel and never tabs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { installWorkspace, type WorkspaceContext } from '../src/client/workspace.jsx'
import {
  CAPTION_TOOLS_SELECTOR,
  FOOTPRINT_TAB_ID,
  FOOTPRINT_TAB_KIND,
  RAIL_TOOLS_SELECTOR,
  SYMBOL_TAB_ID,
  SYMBOL_TAB_KIND,
  TOOLS_POPOVER_SELECTOR,
} from '../src/client/tool-nav.js'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('@huaqiu/component-gen-app', () => ({
  ComponentGenApp: (props: { page: string; lang?: string; onClose?: () => void }) => (
    <div className="cga-stub" data-page={props.page} data-lang={props.lang ?? ''}>
      <button type="button" className="cga-stub-close" onClick={props.onClose}>close</button>
    </div>
  ),
  createHttpPorts: () => ({}),
  injectAppStyles: () => {},
  removeAppStyles: () => {},
  translateFor: (lang?: string) => (key: string) => `${lang === 'en' ? 'en' : 'zh'}:${key}`,
  translate: (lang: string | undefined, key: string) => `${lang === 'en' ? 'en' : 'zh'}:${key}`,
  defaultT: (key: string) => `zh:${key}`,
}))

function mountSidebar(): void {
  const column = document.createElement('div')
  column.setAttribute('data-pane', 'sidebar')
  const root = document.createElement('div')
  const logoRow = document.createElement('div')
  logoRow.className = 'logoRow'
  const newBtn = document.createElement('button')
  newBtn.className = 'newSession'
  newBtn.textContent = '新会话'
  logoRow.appendChild(newBtn)
  root.appendChild(logoRow)
  column.appendChild(root)
  document.body.appendChild(column)
}

function mountDesktopDom() {
  mountSidebar()
  const host = document.createElement('div')
  host.dataset.windowsMenu = ''
  const shadow = host.attachShadow({ mode: 'open' })
  const bar = document.createElement('div')
  bar.setAttribute('role', 'menubar')
  for (const [view, label] of [
    ['design', '设计'],
    ['review', '评审'],
    ['manufacture', '制造'],
    ['orders', '订单'],
  ] as const) {
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('role', 'menuitem')
    button.dataset.engineeringView = view
    button.textContent = label
    bar.append(button)
  }
  shadow.append(bar)
  document.body.append(host)
  const rail = document.createElement('nav')
  rail.className = 'ew-rail'
  for (const tool of ['review', 'manufacture', 'orders'] as const) {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.railTool = tool
    button.textContent = tool
    rail.append(button)
  }
  document.body.append(rail)
  return { host, shadow, bar, rail }
}

interface SlotRegistration {
  spec: { name: string; key?: string; id?: string; inject?: () => unknown }
  component: unknown
}

interface HarnessOptions {
  shell?: 'desktop' | 'web'
  signedIn?: boolean
  session?: string | undefined
}

function createHarness(options: HarnessOptions = {}) {
  const registrations: SlotRegistration[] = []
  const tabTypes: Array<{ id: string; kind: string; keepMounted?: boolean; title: () => string }> = []
  const openTab = vi.fn()
  const track = vi.fn()
  const openLoginDialog = vi.fn().mockResolvedValue(undefined)
  const login = vi.fn().mockResolvedValue(undefined)
  const mountedListeners = new Set<() => void>()
  let session: string | undefined = 'session' in options ? options.session : 'session-1'
  const auth = {
    isAuthenticated: () => options.signedIn !== false,
    openLoginDialog,
    login,
    getUserInfo: async () => null,
    onAuthStateChanged: () => () => {},
  }
  const sidebarRight = {
    openTab,
    mounted: {
      getSnapshot: () => session,
      subscribe: (listener: () => void) => {
        mountedListeners.add(listener)
        return () => { mountedListeners.delete(listener) }
      },
    },
  }
  const sidebarRightTabs = {
    register: (definition: typeof tabTypes[number]) => {
      tabTypes.push(definition)
      return () => {
        const index = tabTypes.indexOf(definition)
        if (index >= 0) tabTypes.splice(index, 1)
      }
    },
  }
  const values: Record<string, unknown> = {
    hostShell: options.shell,
    sidebarRight,
    sidebarRightTabs,
    huaqiuAnalytics: { track },
  }
  const slots = {
    inject: (_key: string, callback: () => () => void): (() => void) => callback(),
    register: (spec: SlotRegistration['spec'], component: unknown): (() => void) => {
      const row = { spec, component }
      registrations.push(row)
      return () => {
        const index = registrations.indexOf(row)
        if (index >= 0) registrations.splice(index, 1)
      }
    },
  }
  const ctx: WorkspaceContext = {
    slots,
    get: (name: string) => values[name],
    inject: (deps: readonly string[], callback: (scope: WorkspaceContext) => void): void => {
      if (deps.every(dep => values[dep] !== undefined)) callback({ ...ctx, get: ctx.get })
    },
  }
  return {
    ctx,
    registrations,
    tabTypes,
    openTab,
    track,
    openLoginDialog,
    login,
    auth,
    setSession(next: string | undefined) {
      session = next
      for (const listener of [...mountedListeners]) listener()
    },
  }
}

let dispose: (() => void) | undefined
let root: ReturnType<typeof createRoot> | undefined

beforeEach(() => {
  document.body.innerHTML = ''
  document.documentElement.lang = ''
})

afterEach(() => {
  if (root) {
    act(() => { root!.unmount() })
    root = undefined
  }
  dispose?.()
  dispose = undefined
  document.body.innerHTML = ''
  document.documentElement.lang = ''
})

describe('desktop profile navigation', () => {
  it('moves the generators behind Tools and registers right-workspace tab types and seats', () => {
    const { shadow, rail } = mountDesktopDom()
    const h = createHarness({ shell: 'desktop' })
    dispose = installWorkspace(h.ctx, h.auth as never)

    // Left sidebar keeps no generator rows; the central main panel is not used.
    expect(document.querySelector('[data-hqcg-footprint-entry]')).toBeNull()
    expect(document.querySelector('[data-hqcg-symbol-entry]')).toBeNull()
    expect(h.registrations.some(row => row.spec.name === 'main')).toBe(false)

    // Both tab types register with stable ids/kinds, keep state while hidden.
    expect(h.tabTypes.map(tab => [tab.id, tab.kind, tab.keepMounted])).toEqual([
      [FOOTPRINT_TAB_ID, FOOTPRINT_TAB_KIND, true],
      [SYMBOL_TAB_ID, SYMBOL_TAB_KIND, true],
    ])
    expect(h.tabTypes.map(tab => tab.title())).toEqual(['zh:app.footprintTitle', 'zh:app.symbolTitle'])

    for (const id of [FOOTPRINT_TAB_ID, SYMBOL_TAB_ID]) {
      expect(h.registrations.some(row => row.spec.name === 'sidebar.right.pane.tab' && row.spec.key === id)).toBe(true)
      expect(h.registrations.some(row => row.spec.name === 'sidebar.right.pane.tab.title' && row.spec.key === id)).toBe(true)
    }

    // Tools entries sit immediately after Orders in both hosts.
    const captionTools = shadow.querySelector<HTMLButtonElement>(CAPTION_TOOLS_SELECTOR)!
    expect(captionTools).toBeTruthy()
    expect(captionTools.previousElementSibling).toBe(shadow.querySelector('[data-engineering-view="orders"]'))
    expect(captionTools.textContent).toBe('zh:app.toolsTitle')
    const railTools = rail.querySelector<HTMLElement>(RAIL_TOOLS_SELECTOR)!
    expect(railTools).toBeTruthy()
    expect(railTools.previousElementSibling).toBe(rail.querySelector('[data-rail-tool="orders"]'))
  })

  it('opens the right-workspace tabs from both Tools entry points and tracks clicks', () => {
    const { shadow, rail } = mountDesktopDom()
    const h = createHarness({ shell: 'desktop' })
    dispose = installWorkspace(h.ctx, h.auth as never)

    shadow.querySelector<HTMLButtonElement>(CAPTION_TOOLS_SELECTOR)!.click()
    document.querySelector<HTMLButtonElement>(`${TOOLS_POPOVER_SELECTOR} [data-hqcg-tool="footprint"]`)!.click()
    expect(h.openTab).toHaveBeenLastCalledWith(FOOTPRINT_TAB_KIND, { revealIfOpened: true })
    expect(h.track).toHaveBeenLastCalledWith('click_generate_footprint')

    rail.querySelector<HTMLButtonElement>(`${RAIL_TOOLS_SELECTOR} button`)!.click()
    document.querySelector<HTMLButtonElement>(`${TOOLS_POPOVER_SELECTOR} [data-hqcg-tool="symbol"]`)!.click()
    expect(h.openTab).toHaveBeenLastCalledWith(SYMBOL_TAB_KIND, { revealIfOpened: true })
    expect(h.track).toHaveBeenLastCalledWith('click_generate_symbol')
    expect(h.openTab).toHaveBeenCalledTimes(2)
  })

  it('reuses the shared login gate before opening a generator tab', () => {
    const { rail } = mountDesktopDom()
    const h = createHarness({ shell: 'desktop', signedIn: false })
    dispose = installWorkspace(h.ctx, h.auth as never)

    rail.querySelector<HTMLButtonElement>(`${RAIL_TOOLS_SELECTOR} button`)!.click()
    document.querySelector<HTMLButtonElement>(`${TOOLS_POPOVER_SELECTOR} [data-hqcg-tool="footprint"]`)!.click()
    expect(h.openLoginDialog).toHaveBeenCalledOnce()
    expect(h.openTab).not.toHaveBeenCalled()
    expect(h.track).toHaveBeenCalledWith('click_generate_footprint')
  })

  it('disables the Tools triggers while no session accepts right tabs', () => {
    const { shadow, rail } = mountDesktopDom()
    const h = createHarness({ shell: 'desktop', session: undefined })
    dispose = installWorkspace(h.ctx, h.auth as never)
    const captionTools = shadow.querySelector<HTMLButtonElement>(CAPTION_TOOLS_SELECTOR)!
    const railButton = rail.querySelector<HTMLButtonElement>(`${RAIL_TOOLS_SELECTOR} button`)!
    expect(captionTools.disabled).toBe(true)
    expect(railButton.disabled).toBe(true)

    act(() => { h.setSession('session-1') })
    expect(captionTools.disabled).toBe(false)
    expect(railButton.disabled).toBe(false)
  })

  it('renders a generator tab body in the app shell and closes through the tab action', () => {
    const h = createHarness({ shell: 'desktop' })
    dispose = installWorkspace(h.ctx, h.auth as never)
    const body = h.registrations.find(row =>
      row.spec.name === 'sidebar.right.pane.tab' && row.spec.key === FOOTPRINT_TAB_ID)!
    const injected = body.spec.inject!() as { page: string; ports: unknown }
    const close = vi.fn()
    const Body = body.component as (props: Record<string, unknown>) => JSX.Element
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    act(() => {
      root!.render(<Body {...injected} useTabInfo={() => ({ tab: { actions: { close } } })} />)
    })
    expect(container.querySelector<HTMLElement>('.cga-stub')!.dataset.page).toBe('footprint')
    expect(container.querySelector('.cga-main')).toBeTruthy()
    act(() => { container.querySelector<HTMLButtonElement>('.cga-stub-close')!.click() })
    expect(close).toHaveBeenCalledOnce()
  })

  it('renders a live tab title seat for the symbol generator', () => {
    const h = createHarness({ shell: 'desktop' })
    dispose = installWorkspace(h.ctx, h.auth as never)
    const title = h.registrations.find(row =>
      row.spec.name === 'sidebar.right.pane.tab.title' && row.spec.key === SYMBOL_TAB_ID)!
    const injected = title.spec.inject!() as { page: string }
    const Title = title.component as (props: Record<string, unknown>) => JSX.Element
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    act(() => { root!.render(<Title {...injected} />) })
    expect(container.textContent).toBe('zh:app.symbolTitle')
  })

  it('keeps the web profile generators in the left sidebar with the central main panel', () => {
    const { shadow, rail } = mountDesktopDom()
    const h = createHarness({ shell: 'web' })
    dispose = installWorkspace(h.ctx, h.auth as never)

    expect(document.querySelector('[data-hqcg-footprint-entry]')).toBeTruthy()
    expect(document.querySelector('[data-hqcg-symbol-entry]')).toBeTruthy()
    expect(h.registrations.some(row => row.spec.name === 'main')).toBe(true)
    expect(h.tabTypes).toHaveLength(0)
    expect(shadow.querySelector(CAPTION_TOOLS_SELECTOR)).toBeNull()
    expect(rail.querySelector(RAIL_TOOLS_SELECTOR)).toBeNull()
  })
})

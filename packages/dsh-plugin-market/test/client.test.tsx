// @vitest-environment jsdom
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ADD_MENU_ID,
  AddMenuMarketItem,
  PANEL_ICON_ATTRIBUTE,
  PANEL_ID,
  MarketPanelIcon,
  apply,
} from '../src/client/index'
import { takePendingMarketView } from '../src/client/navigation'

// The published 0.1.x primitives build pulls dependencies the isolated test
// store does not hoist. The component is read dynamically at runtime, so an
// empty module exercises the fallback row; the host build supplies the real one.
vi.mock('@deepseek-ai/dsh-client-ui-primitives', () => ({}))

interface Registration {
  readonly options: Record<string, unknown>
  readonly component: unknown
  disposed: boolean
}

interface Host {
  readonly registrations: Registration[]
  readonly controls: Array<{ readonly key: string; disposed: boolean }>
  readonly slots: {
    inject(key: string, callback: () => () => void): () => void
    register(options: Record<string, unknown>, component: unknown): () => void
  }
  get?<T>(name: string): T | undefined
}

/** A structural stand-in for the client context: the same calls the slot service makes. */
function createHost(services: Record<string, unknown> = {}): Host {
  const registrations: Registration[] = []
  const controls: Array<{ readonly key: string; disposed: boolean }> = []
  return {
    registrations,
    controls,
    slots: {
      inject(key, callback) {
        const control = { key, disposed: false }
        controls.push(control)
        const disposeRegistration = callback()
        return () => {
          if (control.disposed) return
          control.disposed = true
          disposeRegistration?.()
        }
      },
      register(options, component) {
        const registration: Registration = { options, component, disposed: false }
        registrations.push(registration)
        return () => {
          registration.disposed = true
        }
      },
    },
    get<T>(name: string): T | undefined {
      return services[name] as T | undefined
    },
  }
}

function setLanguage(lang: string): void {
  document.documentElement.setAttribute('lang', lang)
}

beforeEach(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  document.getElementById('hqpm-style')?.remove()
  takePendingMarketView()
})

describe('client slot registration', () => {
  it('registers the main panel page and the sidebar panel row under one id', () => {
    const host = createHost()
    apply(host)

    expect(host.registrations.map((entry) => entry.options.name))
      .toEqual(['main', 'sidebar.panellist', 'plugins.add.actions'])
    const main = host.registrations.find((entry) => entry.options.name === 'main')
    const sidebar = host.registrations.find((entry) => entry.options.name === 'sidebar.panellist')
    expect(main?.options.key).toBe(PANEL_ID)
    expect(sidebar?.options.id).toBe(PANEL_ID)
    expect(sidebar?.options.order).toBe(1)
    expect(typeof sidebar?.options.label).toBe('function')
    expect(sidebar?.component).toBe(MarketPanelIcon)
    expect(typeof (main?.options.inject as () => unknown)()).toBe('object')
  })

  it('labels the sidebar row in the host language', () => {
    setLanguage('zh-CN')
    const chinese = createHost()
    apply(chinese)
    const chineseLabel = chinese.registrations.find((entry) => entry.options.name === 'sidebar.panellist')?.options.label as () => string
    expect(chineseLabel()).toBe('插件市场')

    setLanguage('en-US')
    const english = createHost()
    apply(english)
    const englishLabel = english.registrations.find((entry) => entry.options.name === 'sidebar.panellist')?.options.label as () => string
    expect(englishLabel()).toBe('Plugin Market')
  })

  it('installs the page stylesheet once with the active-row check pattern', () => {
    apply(createHost())
    apply(createHost())

    const styles = document.querySelectorAll('#hqpm-style')
    expect(styles).toHaveLength(1)
    const text = styles[0]?.textContent ?? ''
    expect(text).toContain('.hqpm-page')
    expect(text).toContain('panelEntryActive')
    expect(text).toContain('hqpm-nav-icon')
  })

  it('returns a disposer that removes both registrations', () => {
    const host = createHost()
    const dispose = apply(host)
    dispose()
    expect(host.registrations.every((entry) => entry.disposed)).toBe(true)
    expect(host.controls.every((control) => control.disposed)).toBe(true)
  })

  it('skips registration when the slots service is absent', () => {
    expect(() => apply({})).not.toThrow()
  })
})

describe('Add plugin navigation', () => {
  function openPluginManagerOf(host: Host): () => boolean {
    apply(host)
    const main = host.registrations.find((entry) => entry.options.name === 'main')
    const injected = (main?.options.inject as () => { openPluginManager: () => boolean })()
    return injected.openPluginManager
  }

  it('selects the native Plugins panel when the layout service offers it', () => {
    const selectPanel = vi.fn()
    const open = openPluginManagerOf(createHost({ layout: { selectPanel } }))
    expect(open()).toBe(true)
    expect(selectPanel).toHaveBeenCalledWith('plugins')
  })

  it('reports false when the native Plugins panel is unavailable', () => {
    expect(openPluginManagerOf(createHost())()).toBe(false)
    const throwing = createHost({ layout: { selectPanel: () => { throw new Error('unknown panel') } } })
    expect(openPluginManagerOf(throwing)()).toBe(false)
  })
})

describe('MarketPanelIcon', () => {
  it('renders the store glyph inside the marker span the active-row CSS scopes to', () => {
    const html = renderToStaticMarkup(<MarketPanelIcon size={18} active />)
    expect(html).toContain(`class="hqpm-nav-icon"`)
    expect(html).toContain(`${PANEL_ICON_ATTRIBUTE}=""`)
    expect(html).toContain('<svg')
    expect(html).toContain('aria-hidden="true"')
  })
})

describe('native Add plugin menu contribution', () => {
  it('registers a browse-market row in plugins.add.actions and opens our panel on Discover', () => {
    const selectPanel = vi.fn()
    const host = createHost({ layout: { selectPanel } })
    apply(host)

    const menu = host.registrations.find((entry) => entry.options.name === 'plugins.add.actions')
    expect(menu?.options.id).toBe(ADD_MENU_ID)
    expect(menu?.options.order).toBe(-10)
    expect(menu?.component).toBe(AddMenuMarketItem)

    const { openMarket } = (menu?.options.inject as () => { openMarket: () => void })()
    openMarket()
    expect(selectPanel).toHaveBeenCalledWith(PANEL_ID)
    // No page was mounted during the request, so Discover waits for the mount.
    expect(takePendingMarketView()).toBe('discover')
  })

  it('parks the Discover request even when the layout cannot select the panel', () => {
    const host = createHost()
    apply(host)
    const menu = host.registrations.find((entry) => entry.options.name === 'plugins.add.actions')
    const { openMarket } = (menu?.options.inject as () => { openMarket: () => void })()
    expect(() => openMarket()).not.toThrow()
    expect(takePendingMarketView()).toBe('discover')
  })

  it('renders a menuitem row with localized copy and invokes both callbacks on click', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const onDismiss = vi.fn()
    const openMarket = vi.fn()
    flushSync(() => {
      root.render(<AddMenuMarketItem onDismiss={onDismiss} openMarket={openMarket} />)
    })

    const row = container.querySelector('[role="menuitem"]')
    expect(row).not.toBeNull()
    expect(row?.textContent).toContain('从插件市场安装')

    ;(row as HTMLElement).click()
    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(openMarket).toHaveBeenCalledTimes(1)

    flushSync(() => { root.unmount() })
    container.remove()
  })

  it('follows the host language for the menu row', () => {
    setLanguage('en-US')
    const html = renderToStaticMarkup(<AddMenuMarketItem />)
    expect(html).toContain('Browse the Plugin Market')
    expect(html).toContain('role="menuitem"')
  })
})

describe('host MenuItemButton path', () => {
  it('renders through the shell primitive when the host provides it', async () => {
    vi.resetModules()
    vi.doMock('@deepseek-ai/dsh-client-ui-primitives', () => ({
      MenuItemButton: (props: { children?: React.ReactNode; onSelect?: () => void }) => (
        <button type="button" role="menuitem" data-host-row="true" onClick={props.onSelect}>{props.children}</button>
      ),
    }))
    const mod = await import('../src/client/index')
    const html = renderToStaticMarkup(<mod.AddMenuMarketItem />)
    expect(html).toContain('data-host-row="true"')
    expect(html).toContain('hqpm-addmenu__copy')
    expect(html).toContain('从插件市场安装')
    vi.doUnmock('@deepseek-ai/dsh-client-ui-primitives')
  })
})

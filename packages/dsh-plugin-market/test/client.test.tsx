// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PANEL_ICON_ATTRIBUTE, PANEL_ID, MarketPanelIcon, apply } from '../src/client/index'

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
})

describe('client slot registration', () => {
  it('registers the main panel page and the sidebar panel row under one id', () => {
    const host = createHost()
    apply(host)

    expect(host.registrations).toHaveLength(2)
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

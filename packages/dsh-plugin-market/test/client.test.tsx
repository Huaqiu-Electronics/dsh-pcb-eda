// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AddPluginDialog } from '../src/client/add-dialog'
import { MarketPage } from '../src/client/app'
import { ApiError } from '../src/client/api'
import { PANEL_ICON_ATTRIBUTE, PANEL_ID, MarketPanelIcon, apply } from '../src/client/index'
import { copyFor } from '../src/client/locales'
import { errorText, formatByteSize } from '../src/client/messages'
import { PLUGIN_MARKET_ROUTE_PREFIX } from '../src/shared/contracts'

// React's `act` asks for this flag outside its own test renderer (jsdom environment).
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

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
}

/** A structural stand-in for the client context: the same calls the slot service makes. */
function createHost(): Host {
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
  }
}

function setLanguage(lang: string): void {
  document.documentElement.setAttribute('lang', lang)
}

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === text) as HTMLButtonElement | undefined
}

beforeEach(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  document.getElementById('hqpm-style')?.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('client slot registration', () => {
  it('registers the main panel page and the sidebar panel row under one id', () => {
    const host = createHost()
    apply(host)

    expect(host.registrations.map((entry) => entry.options.name)).toEqual(['main', 'sidebar.panellist'])
    const main = host.registrations.find((entry) => entry.options.name === 'main')
    const sidebar = host.registrations.find((entry) => entry.options.name === 'sidebar.panellist')
    expect(main?.options.key).toBe(PANEL_ID)
    expect(sidebar?.options.id).toBe(PANEL_ID)
    expect(sidebar?.options.order).toBe(1)
    expect(typeof sidebar?.options.label).toBe('function')
    expect(sidebar?.component).toBe(MarketPanelIcon)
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

  it('installs the page stylesheet once with the active-row check pattern and add dialog styles', () => {
    apply(createHost())
    apply(createHost())

    const styles = document.querySelectorAll('#hqpm-style')
    expect(styles).toHaveLength(1)
    const text = styles[0]?.textContent ?? ''
    expect(text).toContain('.hqpm-page')
    expect(text).toContain('panelEntryActive')
    expect(text).toContain('hqpm-nav-icon')
    expect(text).toContain('.hqpm-add-dialog')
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

describe('MarketPanelIcon', () => {
  it('renders the store glyph inside the marker span the active-row CSS scopes to', () => {
    const html = renderToStaticMarkup(<MarketPanelIcon size={18} active />)
    expect(html).toContain(`class="hqpm-nav-icon"`)
    expect(html).toContain(`${PANEL_ICON_ATTRIBUTE}=""`)
    expect(html).toContain('<svg')
    expect(html).toContain('aria-hidden="true"')
  })
})

describe('MarketPage header', () => {
  it('offers Add plugin as a toolbar action instead of a Discover link', () => {
    const zh = renderToStaticMarkup(<MarketPage copy={copyFor('zh')} language="zh" />)
    expect(zh).toContain('添加插件')
    expect(zh).toContain('已安装')
    expect(zh).toContain('发现')

    const en = renderToStaticMarkup(<MarketPage copy={copyFor('en')} language="en" />)
    expect(en).toContain('Add plugin')
  })
})

describe('MarketPage Discover categories', () => {
  function jsonResponse(body: unknown): Response {
    return { ok: true, status: 200, text: async () => JSON.stringify(body) } as unknown as Response
  }

  it('offers only API categories and sends the selected one to the catalog', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const path = url.startsWith(PLUGIN_MARKET_ROUTE_PREFIX) ? url.slice(PLUGIN_MARKET_ROUTE_PREFIX.length) : url
      if (path.startsWith('/discover')) return jsonResponse({ items: [], page: 1, pageSize: 48, total: 0, totalPages: 0 })
      if (path === '/status') return jsonResponse({ reachable: true, marketBaseUrl: 'https://example.test' })
      if (path === '/installed') return jsonResponse({ items: [] })
      return jsonResponse({ error: { code: 'not_found', message: `no stub for ${path}` } })
    })
    vi.stubGlobal('fetch', fetchMock)
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root: Root = createRoot(container)

    await act(async () => { root.render(<MarketPage copy={copyFor('zh')} language="zh" />) })
    await act(async () => { buttonByText(container, '发现')?.click() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)) })

    const pills = [...container.querySelectorAll('.hqpm-pills button')].map((button) => button.textContent?.trim())
    expect(pills).toEqual(['全部', 'PCB', '原理图', '元件库', '制造', '工作流', '其他'])
    expect(container.textContent).not.toContain('Tools & Capabilities')
    expect(container.textContent).not.toContain('Just for Fun')

    await act(async () => { buttonByText(container, '原理图')?.click() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)) })
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('category=schematic'))).toBe(true)

    await act(async () => { root.unmount() })
    container.remove()
  })
})

describe('host message i18n', () => {
  it('translates Host-written sentences by code and falls back verbatim', () => {
    const zh = copyFor('zh')
    const reason = errorText(
      new ApiError(409, 'not_eligible', 'this is a development checkout linked into the profile', {
        reasonCode: 'eligibility.link',
      }),
      zh,
    )
    expect(reason).toContain('开发目录')
    expect(reason).not.toContain('development checkout')
    expect(errorText(new ApiError(500, 'internal', 'boom'), zh)).toBe('操作失败，请稍后重试')
    expect(errorText(new ApiError(502, 'something_new', 'raw diagnostic'), zh)).toBe('raw diagnostic')
  })

  it('scales artifact sizes from bytes to KB or MB', () => {
    expect(formatByteSize(512, copyFor('en'))).toBe('512 bytes')
    expect(formatByteSize(512, copyFor('zh'))).toBe('512 字节')
    expect(formatByteSize(1536, copyFor('en'))).toBe('1.5 KB')
    expect(formatByteSize(1536, copyFor('zh'))).toBe('1.5 KB')
    expect(formatByteSize(2342888, copyFor('en'))).toBe('2.2 MB')
    expect(formatByteSize(2342888, copyFor('zh'))).toBe('2.2 MB')
    expect(formatByteSize(3 * 1024 * 1024, copyFor('en'))).toBe('3 MB')
  })

  it('renders eligibility reasons and market warnings in the host language', async () => {
    const jsonResponse = (body: unknown): Response =>
      ({ ok: true, status: 200, text: async () => JSON.stringify(body) }) as unknown as Response
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const path = url.startsWith(PLUGIN_MARKET_ROUTE_PREFIX) ? url.slice(PLUGIN_MARKET_ROUTE_PREFIX.length) : url
      if (path === '/status') return jsonResponse({ reachable: true })
      if (path === '/installed') {
        return jsonResponse({
          items: [{
            name: '@fixture/linked',
            displayName: 'Linked plugin',
            version: '1.0.0',
            enabled: true,
            installed: true,
            official: false,
            removable: true,
            rowCount: 1,
            sourceKind: 'link',
            eligibility: {
              eligible: false,
              kind: 'link',
              reason: 'this is a development checkout linked into the profile, not a distributable package',
              reasonCode: 'eligibility.link',
            },
          }],
        })
      }
      if (path.startsWith('/discover')) {
        return jsonResponse({
          items: [], page: 1, pageSize: 48, total: 0, totalPages: 0,
          warning: 'the marketplace is unreachable', warningCode: 'network',
        })
      }
      return jsonResponse({ error: { code: 'not_found', message: `no stub for ${path}` } })
    })
    vi.stubGlobal('fetch', fetchMock)
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root: Root = createRoot(container)

    await act(async () => { root.render(<MarketPage copy={copyFor('zh')} language="zh" />) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)) })

    expect(container.querySelector('.hqpm-row__reason')?.textContent).toContain('开发目录')
    expect(container.textContent).not.toContain('development checkout')

    await act(async () => { buttonByText(container, '发现')?.click() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)) })
    expect(container.textContent).toContain('无法连接插件市场')

    await act(async () => { root.unmount() })
    container.remove()
  })

  it('keeps untranslated host text when no code is supplied', () => {
    const raw = 'a sentence from an older Host'
    expect(errorText(new ApiError(400, 'legacy_code', raw), copyFor('zh'))).toBe(raw)
  })
})

describe('AddPluginDialog', () => {
  it('renders the official-style spec form with guide, install source and safety note', () => {
    const html = renderToStaticMarkup(
      <AddPluginDialog copy={copyFor('zh')} onClose={() => undefined} onChanged={() => undefined} onNotice={() => undefined} />,
    )
    expect(html).toContain('role="dialog"')
    expect(html).toContain('添加插件')
    expect(html).toContain('输入插件的包名、GitHub 仓库地址或本地目录路径。')
    expect(html).toContain('例如 dsh-plugin-whale-pet')
    expect(html).toContain('插件安装引导和示例')
    expect(html).toContain('安装源')
    expect(html).toContain('请确认插件来源可信')
    expect(html).toContain('>安装<')
  })

  function jsonResponse(body: unknown): Response {
    return { ok: true, status: 200, text: async () => JSON.stringify(body) } as unknown as Response
  }

  function installFetch(routes: Record<string, (body: Record<string, unknown>) => unknown>): ReturnType<typeof vi.fn> {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const path = url.startsWith(PLUGIN_MARKET_ROUTE_PREFIX) ? url.slice(PLUGIN_MARKET_ROUTE_PREFIX.length) : url
      const handler = routes[`${init?.method ?? 'GET'} ${path}`]
      if (handler === undefined) return jsonResponse({ error: { code: 'not_found', message: `no stub for ${path}` } })
      return jsonResponse(handler(init?.body === undefined ? {} : JSON.parse(String(init.body)) as Record<string, unknown>))
    })
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  function typeInto(input: HTMLInputElement, value: string): void {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }

  async function waitFor(assertion: () => void): Promise<void> {
    const deadline = Date.now() + 1_500
    for (;;) {
      try {
        assertion()
        return
      } catch (error) {
        if (Date.now() > deadline) throw error
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
      }
    }
  }

  it('checks the spec, installs it, and offers Enable now on the installed screen', async () => {
    const calls: string[] = []
    const fetchMock = installFetch({
      'GET /add/registries': () => ({ defaultUrl: 'https://registry.npmjs.org/', urls: ['https://registry.npmmirror.com/'] }),
      'POST /add/inspect': (body) => {
        calls.push(`inspect:${String(body.spec)}`)
        return { status: 'accepted', kind: 'registry', name: '@fixture/added', version: '1.2.3', description: 'Added fixture' }
      },
      'POST /add/install': (body) => {
        calls.push(`install:${String(body.spec)}:${String(body.enable)}`)
        return { changed: true, application: 'applied', bundle: '@fixture/added', version: '1.2.3', enabled: false }
      },
      'POST /enable': (body) => ({ name: body.name, enabled: true, application: 'applied', restartRequired: false }),
    })
    const onClose = vi.fn()
    const onChanged = vi.fn()
    const onNotice = vi.fn()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root: Root = createRoot(container)

    await act(async () => {
      root.render(<AddPluginDialog copy={copyFor('zh')} onClose={onClose} onChanged={onChanged} onNotice={onNotice} />)
    })
    const input = container.querySelector('#hqpm-add-spec') as HTMLInputElement
    expect(input).not.toBeNull()
    await act(async () => {
      typeInto(input, '  @fixture/added  ')
    })
    const install = buttonByText(container, '安装')
    expect(install?.disabled).toBe(false)
    await act(async () => {
      install?.click()
    })

    await waitFor(() => {
      expect(container.querySelector('.hqpm-dialog__title')?.textContent).toBe('已安装')
    })
    expect(calls).toEqual(['inspect:@fixture/added', 'install:@fixture/added:false'])
    expect(container.textContent).toContain('@fixture/added')
    expect(container.textContent).toContain('版本 1.2.3')

    const enable = buttonByText(container, '立即启用')
    expect(enable).toBeDefined()
    await act(async () => {
      enable?.click()
    })
    await waitFor(() => {
      expect(onNotice).toHaveBeenCalledWith('@fixture/added 已启用')
    })
    expect(onChanged).toHaveBeenCalled()
    const enableCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/enable'))
    expect(enableCall).toBeDefined()

    await act(async () => {
      buttonByText(container, '完成')?.click()
    })
    expect(onClose).toHaveBeenCalledTimes(1)

    await act(async () => { root.unmount() })
    container.remove()
  })

  it('shows the Host refusal under the field instead of installing', async () => {
    const fetchMock = installFetch({
      'GET /add/registries': () => ({ defaultUrl: null, urls: [] }),
      'POST /add/inspect': () => ({ status: 'refused', problem: 'already-installed', reason: '@fixture/added is already installed' }),
    })
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    await act(async () => {
      root.render(<AddPluginDialog copy={copyFor('zh')} onClose={() => undefined} onChanged={() => undefined} onNotice={() => undefined} />)
    })
    const input = container.querySelector('#hqpm-add-spec') as HTMLInputElement
    await act(async () => {
      typeInto(input, '@fixture/added')
    })
    await act(async () => {
      buttonByText(container, '安装')?.click()
    })

    await waitFor(() => {
      expect(container.querySelector('.hqpm-add__error')?.textContent).toBe('该插件已安装。如需升级，请卸载后重新安装')
    })
    expect(container.querySelector('.hqpm-dialog__title')?.textContent).toBe('添加插件')
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/add/install'))).toBe(false)

    await act(async () => { root.unmount() })
    container.remove()
  })

  it('explains a failed install, offers script approval, and retries with the approved packages', async () => {
    const installBodies: Record<string, unknown>[] = []
    installFetch({
      'GET /add/registries': () => ({ defaultUrl: null, urls: [] }),
      'POST /add/inspect': () => ({ status: 'accepted', kind: 'registry', name: '@fixture/native', version: '0.1.0' }),
      'POST /add/install': (body) => {
        installBodies.push(body)
        if (installBodies.length === 1) {
          return {
            changed: false,
            application: 'failed',
            error: { code: 'operation-error' },
            pendingBuilds: ['esbuild'],
            packageResult: { output: 'pnpm failed: build scripts blocked' },
          }
        }
        return { changed: true, application: 'applied', bundle: '@fixture/native', version: '0.1.0', enabled: false }
      },
    })
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    await act(async () => {
      root.render(<AddPluginDialog copy={copyFor('zh')} onClose={() => undefined} onChanged={() => undefined} onNotice={() => undefined} />)
    })
    const input = container.querySelector('#hqpm-add-spec') as HTMLInputElement
    await act(async () => {
      typeInto(input, '@fixture/native')
    })
    await act(async () => {
      buttonByText(container, '安装')?.click()
    })

    await waitFor(() => {
      expect(container.querySelector('.hqpm-dialog__title')?.textContent).toBe('插件安装失败')
    })
    expect(container.textContent).toContain('需要允许安装脚本')
    expect(container.textContent).toContain('esbuild')
    expect(installBodies).toHaveLength(1)

    const approve = buttonByText(container, '允许这些脚本并重试')
    expect(approve).toBeDefined()
    await act(async () => {
      approve?.click()
    })
    await waitFor(() => {
      expect(container.querySelector('.hqpm-dialog__title')?.textContent).toBe('已安装')
    })
    expect(installBodies).toHaveLength(2)
    expect(installBodies[1]?.approvedBuilds).toEqual(['esbuild'])

    await act(async () => { root.unmount() })
    container.remove()
  })

  it('validates a custom registry address before checking', async () => {
    const fetchMock = installFetch({
      'GET /add/registries': () => ({ defaultUrl: null, urls: [] }),
      'POST /add/inspect': () => ({ status: 'accepted', kind: 'registry' }),
    })
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    await act(async () => {
      root.render(<AddPluginDialog copy={copyFor('zh')} onClose={() => undefined} onChanged={() => undefined} onNotice={() => undefined} />)
    })
    const input = container.querySelector('#hqpm-add-spec') as HTMLInputElement
    await act(async () => {
      typeInto(input, '@fixture/added')
    })
    const select = container.querySelector('select') as HTMLSelectElement
    await act(async () => {
      select.value = 'custom'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const custom = container.querySelector('.hqpm-add__custom input') as HTMLInputElement
    await act(async () => {
      typeInto(custom, 'ftp://wrong.example')
    })
    await act(async () => {
      buttonByText(container, '安装')?.click()
    })

    await waitFor(() => {
      expect(container.querySelector('.hqpm-add__error')?.textContent).toBe('请输入以 http:// 或 https:// 开头的地址')
    })
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/add/inspect'))).toBe(false)

    await act(async () => { root.unmount() })
    container.remove()
  })
})

// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AddPluginDialog } from '../src/client/add-dialog'
import { MarketPage } from '../src/client/app'
import { ApiError } from '../src/client/api'
import { PANEL_ICON_ATTRIBUTE, PANEL_ID, MarketPanelIcon, apply } from '../src/client/index'
import { copyFor, formatCopy, type MarketCopy } from '../src/client/locales'
import { errorText, formatByteSize, messageText, sourceKindLabel } from '../src/client/messages'
import { __resetMarketState, patchMarketState } from '../src/client/state'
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

function buttonContaining(container: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll('button')].find((button) => (button.textContent ?? '').includes(text)) as HTMLButtonElement | undefined
}

function tabByText(container: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((button) => (button.textContent ?? '').includes(text))
}

function setValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  setter?.call(el, value)
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
}

interface StubFailure {
  readonly __failure: true
  readonly status: number
  readonly code: string
  readonly message: string
  readonly params?: Record<string, string>
}

function failure(status: number, code: string, message: string, params?: Record<string, string>): StubFailure {
  return { __failure: true, status, code, message, ...(params === undefined ? {} : { params }) }
}

function isFailure(value: unknown): value is StubFailure {
  return typeof value === 'object' && value !== null && (value as { __failure?: unknown }).__failure === true
}

type RouteHandler = (body: unknown, path: string) => unknown

interface RecordedCall {
  readonly method: string
  readonly path: string
  readonly body: unknown
}

function jsonResponse(body: unknown, status: number): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as unknown as Response
}

/** A `fetch` double for the plugin's own same-origin routes, keyed `METHOD /path`. */
function stubFetch(routes: Record<string, RouteHandler>) {
  const calls: RecordedCall[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const path = url.startsWith(PLUGIN_MARKET_ROUTE_PREFIX) ? url.slice(PLUGIN_MARKET_ROUTE_PREFIX.length) : url
    const method = (init?.method ?? 'GET').toUpperCase()
    const parsed = typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : undefined
    calls.push({ method, path, body: parsed })
    const key = `${method} ${path.split('?')[0]}`
    const handler = routes[key]
    if (handler === undefined) {
      return jsonResponse({ error: { code: 'not_found', message: `no stub for ${key}` } }, 404)
    }
    const result = handler(parsed, path)
    if (isFailure(result)) {
      return jsonResponse(
        { error: { code: result.code, message: result.message, ...(result.params === undefined ? {} : { params: result.params }) } },
        result.status,
      )
    }
    return jsonResponse(result, 200)
  })
  vi.stubGlobal('fetch', fetchMock)
  return {
    fetchMock,
    calls,
    called: (method: string, prefix: string) => calls.some((call) => call.method === method && call.path.startsWith(prefix)),
    bodyOf: (method: string, path: string) => calls.find((call) => call.method === method && call.path.split('?')[0] === path)?.body,
  }
}

async function flush(ms = 20): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

// ── Fixtures ────────────────────────────────────────────────────────────────
const SHA = 'a'.repeat(128)
const NOW = '2026-01-02T03:04:05.000Z'

function category(id: string, name: string, sortOrder: number, enabled = true) {
  return { id, name, description: null, sortOrder, enabled }
}

function summary(over: Record<string, unknown> = {}) {
  return {
    id: 'art_1',
    type: 'plugin',
    name: '@fixture/plugin',
    displayName: 'Fixture Plugin',
    shortDescription: 'fixture plugin',
    categoryId: 'pcb',
    license: 'MIT',
    iconUrl: null,
    publisher: { id: 'u1', name: 'Publisher' },
    latestVersion: '1.0.0',
    compatibility: { dsh: '>=0.8.0' },
    updatedAt: NOW,
    ...over,
  }
}

function discoverItem(over: Record<string, unknown> = {}) {
  return {
    ...summary(),
    installState: 'not_installed',
    installedVersion: null,
    compatible: true,
    eligibility: null,
    ...over,
  }
}

function installedItem(over: Record<string, unknown> = {}) {
  return {
    type: 'plugin',
    name: '@fixture/plugin',
    displayName: 'Fixture Plugin',
    version: '1.0.0',
    installedAt: NOW,
    artifactId: 'art_1',
    enabled: true,
    removable: true,
    sourceKind: 'market',
    eligibility: { eligible: true, kind: 'market' },
    latestVersion: null,
    updateAvailable: false,
    submission: null,
    ...over,
  }
}

function submission(over: Record<string, unknown> = {}) {
  return {
    id: 'sub_1',
    uploadId: 'up_1',
    status: 'approved',
    type: 'plugin',
    name: '@fixture/plugin',
    version: '1.0.0',
    displayName: 'Fixture Plugin',
    shortDescription: 'fixture plugin',
    longDescription: null,
    categoryId: 'pcb',
    license: 'MIT',
    licenseName: null,
    releaseNotes: null,
    artifact: { url: 'https://www.eda.cn/a.zip', sha512: SHA, size: 100 },
    submittedAt: NOW,
    updatedAt: NOW,
    publishedAt: NOW,
    rejectionReason: null,
    reviews: [],
    ...over,
  }
}

function artifactDetail(over: Record<string, unknown> = {}) {
  return {
    ...summary({ latestVersion: '1.2.0' }),
    longDescription: 'Long description for the fixture',
    repositoryUrl: null,
    createdAt: NOW,
    status: 'active',
    versions: [
      { version: '1.0.0', releaseNotes: 'first release', publishedAt: NOW, size: 2048, compatibility: {} },
      { version: '1.1.0', releaseNotes: null, publishedAt: NOW, size: 2048, compatibility: {} },
      { version: '1.2.0', releaseNotes: 'latest notes', publishedAt: NOW, size: 4096, compatibility: { dsh: '>=0.8.0' } },
    ],
    installedVersion: '1.1.0',
    installState: 'update_available',
    compatibility: { dsh: '>=0.8.0' },
    eligibility: null,
    submission: null,
    ...over,
  }
}

function metadata(over: Record<string, unknown> = {}) {
  return {
    id: 'art_1',
    type: 'plugin',
    name: '@fixture/plugin',
    displayName: 'Fixture Plugin',
    version: '1.2.0',
    description: 'fixture plugin',
    artifact: { url: 'https://www.eda.cn/data/a.zip', sha512: SHA, size: 4096 },
    compatibility: {},
    manifest: {},
    market: { schemaVersion: 1, type: 'plugin', name: '@fixture/plugin', version: '1.2.0' },
    publishedAt: NOW,
    ...over,
  }
}

function sharePreview(over: Record<string, unknown> = {}) {
  return {
    type: 'plugin',
    name: '@fixture/plugin',
    version: '1.0.0',
    fileCount: 3,
    byteSize: 2048,
    sha512: SHA,
    files: ['huaqiu-market.json', 'package.json', 'lib/index.mjs'],
    excluded: ['node_modules/', '.env.local'],
    warnings: [],
    notices: [{ code: 'notice.skippedLocalState', text: 'skipped local state' }],
    market: { schemaVersion: 1, type: 'plugin', name: '@fixture/plugin', version: '1.0.0' },
    ...over,
  }
}

function baseRoutes(): Record<string, RouteHandler> {
  return {
    'GET /status': () => ({
      reachable: true,
      dshVersion: '0.8.26',
      managerVersion: '0.7.32',
      authenticated: true,
      platform: 'darwin',
      pluginHome: '/tmp/plugin-market',
      lastCheckedAt: null,
      availableUpdates: 0,
    }),
    'POST /updates/check': () => ({ count: 0, lastCheckedAt: NOW, updates: [] }),
    'GET /categories': () => ({
      items: [
        category('pcb', 'PCB', 1),
        category('schematic', '原理图', 2),
        category('other', '其他', 9),
        category('hidden', '隐藏分类', 10, false),
      ],
    }),
    'GET /discover': () => ({ items: [], page: 1, pageSize: 24, total: 0, totalPages: 0 }),
    'GET /installed': () => ({ items: [] }),
  }
}

async function mountPage(overrides: Record<string, RouteHandler> = {}, copy: MarketCopy = copyFor('zh')) {
  const stub = stubFetch({ ...baseRoutes(), ...overrides })
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root: Root = createRoot(container)
  await act(async () => {
    root.render(<MarketPage copy={copy} language={copy === copyFor('en') ? 'en' : 'zh'} />)
  })
  await flush(30)
  return {
    ...stub,
    container,
    root,
    unmount: async () => {
      await act(async () => { root.unmount() })
      container.remove()
    },
  }
}

beforeEach(() => {
  __resetMarketState()
  setLanguage('zh-CN')
})

afterEach(() => {
  __resetMarketState()
  document.getElementById('hqpm-style')?.remove()
  document.body.innerHTML = ''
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

  it('installs the page stylesheet once with badge, tabs and share grid styles', () => {
    apply(createHost())
    apply(createHost())

    const styles = document.querySelectorAll('#hqpm-style')
    expect(styles).toHaveLength(1)
    const text = styles[0]?.textContent ?? ''
    expect(text).toContain('.hqpm-page')
    expect(text).toContain('.hqpm-nav-badge')
    expect(text).toContain('.hqpm-share-grid')
    expect(text).toContain('.hqpm-modal')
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
    expect(html).toContain('class="hqpm-nav-icon"')
    expect(html).toContain(`${PANEL_ICON_ATTRIBUTE}=""`)
    expect(html).toContain('<svg')
    expect(html).toContain('aria-hidden="true"')
  })

  it('hides the update badge at zero and shows the shared count when updates exist', () => {
    const zero = renderToStaticMarkup(<MarketPanelIcon />)
    expect(zero).not.toContain('hqpm-nav-badge')

    patchMarketState({ availableUpdates: 3 })
    const withUpdates = renderToStaticMarkup(<MarketPanelIcon />)
    expect(withUpdates).toContain('class="hqpm-nav-badge"')
    expect(withUpdates).toContain('aria-label="3 可更新"')
    expect(withUpdates).toMatch(/hqpm-nav-badge[^>]*>3</)

    patchMarketState({ availableUpdates: 0 })
    expect(renderToStaticMarkup(<MarketPanelIcon />)).not.toContain('hqpm-nav-badge')
  })
})

describe('MarketPage header and tabs', () => {
  it('renders the title, subtitle, brand badge, actions and four tabs', () => {
    const zh = renderToStaticMarkup(<MarketPage copy={copyFor('zh')} language="zh" />)
    expect(zh).toContain('插件市场')
    expect(zh).toContain('huaqiu-market')
    expect(zh).toContain('发现适用于 DSH Desktop 的插件与技能')
    expect(zh).toContain('添加插件')
    expect(zh).not.toContain('+ 发布')
    expect(zh).toContain('hqpm-masthead')
    expect(zh).toContain('发现')
    expect(zh).toContain('已安装')
    expect(zh).toContain('发布')
    expect(zh).toContain('我的提交')
    expect(zh).toContain('检查更新')

    const en = renderToStaticMarkup(<MarketPage copy={copyFor('en')} language="en" />)
    expect(en).toContain('Discover')
    expect(en).not.toContain('+ Publish')
    expect(en).toContain('Publish')
    expect(en).toContain('My Submissions')
  })

  it('shows the installed count and the update pill on the Installed tab', async () => {
    const page = await mountPage({
      'GET /status': () => ({
        reachable: true,
        dshVersion: '0.8.26',
        managerVersion: '0.7.32',
        authenticated: true,
        platform: 'darwin',
        pluginHome: '/tmp/plugin-market',
        lastCheckedAt: NOW,
        availableUpdates: 2,
      }),
      'POST /updates/check': () => ({ count: 2, lastCheckedAt: NOW, updates: [] }),
      'GET /installed': () => ({
        items: [
          installedItem({ updateAvailable: true, latestVersion: '1.1.0' }),
          installedItem({ type: 'skill', name: 'demo-skill', displayName: 'Demo Skill', version: '0.2.0', artifactId: 'art_skill', updateAvailable: true, latestVersion: '0.3.0' }),
        ],
      }),
    })

    const installedTab = tabByText(page.container, '已安装')
    expect(installedTab?.textContent).toContain('已安装 (2)')
    expect(installedTab?.querySelector('.hqpm-tab__upd')?.textContent).toBe('2 可更新')
    await page.unmount()
  })
})

describe('Discover tab', () => {
  it('renders cards from the API, filters by category/type/search and loads more', async () => {
    let searchHits = 0
    const page = await mountPage({
      'GET /discover': (_body, path) => {
        const params = new URLSearchParams(path.split('?')[1] ?? '')
        if (params.get('q') === 'led') {
          searchHits += 1
          return { items: [discoverItem({ id: 'art_q', name: '@fixture/led', displayName: 'LED Helper', shortDescription: 'led helper' })], page: 1, pageSize: 24, total: 1, totalPages: 1 }
        }
        if (params.get('category') === 'schematic') {
          return { items: [discoverItem({ id: 'art_s', type: 'skill', name: 'demo-skill', displayName: 'Demo Skill', categoryId: 'schematic', latestVersion: '0.2.0' })], page: 1, pageSize: 24, total: 1, totalPages: 1 }
        }
        if (params.get('page') === '2') {
          return {
            items: [discoverItem({ id: 'art_2', type: 'skill', name: 'demo-skill', displayName: 'Demo Skill', categoryId: 'other', shortDescription: 'demo skill', latestVersion: '0.2.0' })],
            page: 2, pageSize: 24, total: 3, totalPages: 2,
          }
        }
        return {
          items: [
            discoverItem({ installState: 'installed', installedVersion: '1.0.0' }),
            discoverItem({ id: 'art_2', type: 'skill', name: 'demo-skill', displayName: 'Demo Skill', categoryId: 'other', shortDescription: 'demo skill', latestVersion: '0.2.0', license: 'Apache-2.0' }),
          ],
          page: 1, pageSize: 24, total: 3, totalPages: 2,
        }
      },
    })

    const pills = [...page.container.querySelectorAll('.hqpm-pills button')].map((button) => button.textContent?.trim())
    expect(pills).toEqual(['全部', 'PCB', '原理图', '其他'])
    expect(page.container.textContent).not.toContain('隐藏分类')

    const cards = [...page.container.querySelectorAll('.hqpm-card')]
    expect(cards).toHaveLength(2)
    expect(cards[0]?.textContent).toContain('Fixture Plugin')
    expect(cards[0]?.textContent).toContain('Publisher · v1.0.0')
    expect(cards[0]?.textContent).toContain('PCB')
    expect(cards[0]?.textContent).toContain('插件')
    expect(cards[0]?.textContent).toContain('MIT')
    expect(cards[0]?.querySelector('.hqpm-card__footer button')?.textContent).toContain('已安装')
    expect((cards[0]?.querySelector('.hqpm-card__footer button') as HTMLButtonElement | null)?.disabled).toBe(true)
    expect(cards[1]?.textContent).toContain('Demo Skill')
    expect(cards[1]?.querySelector('.hqpm-card__footer button')?.textContent).toBe('安装')

    await act(async () => { buttonByText(page.container, '原理图')?.click() })
    await flush(30)
    expect(page.calls.some((call) => call.path.includes('category=schematic'))).toBe(true)
    expect(page.container.querySelectorAll('.hqpm-card')).toHaveLength(1)

    await act(async () => { buttonByText(page.container, '全部')?.click() })
    await flush(30)
    await act(async () => { buttonByText(page.container, '技能')?.click() })
    await flush(30)
    expect(page.calls.some((call) => call.path.includes('type=skill'))).toBe(true)

    const search = page.container.querySelector('input[type="search"]') as HTMLInputElement
    await act(async () => { setValue(search, 'led') })
    await flush(360)
    expect(searchHits).toBeGreaterThan(0)
    expect(page.calls.some((call) => call.path.includes('q=led'))).toBe(true)

    await page.unmount()
  })

  it('appends the next page when Load more is pressed', async () => {
    const page = await mountPage({
      'GET /discover': (_body, path) => {
        const params = new URLSearchParams(path.split('?')[1] ?? '')
        if (params.get('page') === '2') {
          return { items: [discoverItem({ id: 'art_2', type: 'skill', name: 'demo-skill', displayName: 'Demo Skill' })], page: 2, pageSize: 24, total: 2, totalPages: 2 }
        }
        return { items: [discoverItem()], page: 1, pageSize: 24, total: 2, totalPages: 2 }
      },
    })
    expect(page.container.querySelectorAll('.hqpm-card')).toHaveLength(1)
    await act(async () => { buttonByText(page.container, '加载更多')?.click() })
    await flush(30)
    expect(page.container.querySelectorAll('.hqpm-card')).toHaveLength(2)
    expect(page.container.textContent).toContain('Demo Skill')
    await page.unmount()
  })

  it('installs from a card, shows the install toast and surfaces catalog warnings', async () => {
    const page = await mountPage({
      'GET /discover': () => ({
        items: [discoverItem()],
        page: 1, pageSize: 24, total: 1, totalPages: 1,
        warning: '目录暂时不可用', warningCode: 'custom_warning',
      }),
      'POST /install': () => ({
        type: 'plugin',
        id: 'art_1',
        name: '@fixture/plugin',
        version: '1.0.0',
        enabled: true,
        application: 'applied',
        restartRequired: false,
        warnings: [],
      }),
    })

    expect(page.container.querySelector('.hqpm-alert--warning')?.textContent).toContain('目录暂时不可用')

    await act(async () => { buttonByText(page.container, '安装')?.click() })
    await flush(30)

    expect(page.bodyOf('POST', '/install')).toEqual({ type: 'plugin', artifactId: 'art_1', version: '1.0.0' })
    expect(page.container.querySelector('.hqpm-toast')?.textContent).toContain('已安装 @fixture/plugin 1.0.0')
    await page.unmount()
  })

  it('reports a failed install in the dismissible error alert', async () => {
    const page = await mountPage({
      'GET /discover': () => ({ items: [discoverItem()], page: 1, pageSize: 24, total: 1, totalPages: 1 }),
      'POST /install': () => failure(409, 'not_eligible', 'refused', { reasonCode: 'share.bundled' }),
    })
    await act(async () => { buttonByText(page.container, '安装')?.click() })
    await flush(30)
    const alert = page.container.querySelector('.hqpm-alert--error')
    expect(alert?.textContent).toContain('暂不可分享')
    expect(alert?.textContent).toContain('DSH')
    await page.unmount()
  })
})

describe('Installed tab', () => {
  it('lists managed artifacts and reports a per-artifact update result', async () => {
    const page = await mountPage({
      'GET /status': () => ({
        reachable: true,
        dshVersion: '0.8.26',
        managerVersion: '0.7.32',
        authenticated: true,
        platform: 'darwin',
        pluginHome: '/tmp/plugin-market',
        lastCheckedAt: NOW,
        availableUpdates: 1,
      }),
      'POST /updates/check': () => ({ count: 1, lastCheckedAt: NOW, updates: [] }),
      'GET /installed': () => ({
        items: [
          installedItem({
            updateAvailable: true,
            latestVersion: '1.1.0',
            submission: submission({ status: 'under_review' }),
          }),
          installedItem({
            type: 'skill',
            name: 'demo-skill',
            displayName: 'Demo Skill',
            version: '0.2.0',
            artifactId: 'art_skill',
            sourceKind: 'unknown',
          }),
        ],
      }),
      'POST /update': () => ({
        type: 'plugin',
        name: '@fixture/plugin',
        status: 'succeeded',
        installedVersion: '1.1.0',
        targetVersion: '1.1.0',
      }),
    })

    await act(async () => { tabByText(page.container, '已安装')?.click() })
    await flush(30)

    expect(page.container.querySelector('.hqpm-last-checked')?.textContent).toContain('最近检查：')
    expect(buttonByText(page.container, '全部更新 (1)')).toBeDefined()

    // Defaults to the Plugins sub-tab (1 plugin).
    let cards = [...page.container.querySelectorAll('.hqpm-icard')]
    expect(cards).toHaveLength(1)
    expect(cards[0]?.textContent).toContain('Fixture Plugin')
    expect(cards[0]?.textContent).toContain('v1.0.0')
    expect(cards[0]?.querySelector('.hqpm-status')?.textContent).toBe('审核中')
    expect(cards[0]?.textContent).toContain('更新至 v1.1.0')
    expect(cards[0]?.textContent).not.toContain('移除')

    // Remove lives behind the subtle overflow menu instead of a red button.
    await act(async () => { cards[0]?.querySelector<HTMLButtonElement>('.hqpm-icard__more')?.click() })
    const menuItems = [...page.container.querySelectorAll<HTMLButtonElement>('.hqpm-icard__menu-panel .hqpm-imenu__item')]
      .map((button) => button.textContent)
    expect(menuItems).toEqual(['查看详情', '检查更新', '移除'])
    await act(async () => { cards[0]?.querySelector<HTMLButtonElement>('.hqpm-icard__more')?.click() })

    // Switch to Skills sub-tab (1 skill).
    await act(async () => { tabByText(page.container, '技能')?.click() })
    await flush(20)
    cards = [...page.container.querySelectorAll('.hqpm-icard')]
    expect(cards).toHaveLength(1)
    expect(cards[0]?.textContent).toContain('Demo Skill')

    // Switch back to Plugins and run the single-artifact update.
    await act(async () => { tabByText(page.container, '插件')?.click() })
    await flush(20)
    await act(async () => { buttonByText(page.container, '更新至 v1.1.0')?.click() })
    await flush(30)
    expect(page.bodyOf('POST', '/update')).toEqual({ type: 'plugin', name: '@fixture/plugin' })
    expect(page.container.querySelector('.hqpm-installed__result--ok')?.textContent).toContain('已更新 Fixture Plugin 至 v1.1.0')
    await page.unmount()
  })

  it('keeps Update All failure-isolated and removes an artifact', async () => {
    const page = await mountPage({
      'GET /status': () => ({
        reachable: true,
        dshVersion: '0.8.26',
        managerVersion: '0.7.32',
        authenticated: true,
        platform: 'darwin',
        pluginHome: '/tmp/plugin-market',
        lastCheckedAt: NOW,
        availableUpdates: 2,
      }),
      'POST /updates/check': () => ({ count: 2, lastCheckedAt: NOW, updates: [] }),
      'GET /installed': () => ({
        items: [
          installedItem({ updateAvailable: true, latestVersion: '1.1.0' }),
          installedItem({
            type: 'skill',
            name: 'demo-skill',
            displayName: 'Demo Skill',
            version: '0.2.0',
            artifactId: 'art_skill',
            latestVersion: '0.3.0',
            updateAvailable: true,
          }),
        ],
      }),
      'POST /update-all': () => ({
        results: [
          { type: 'plugin', name: '@fixture/plugin', status: 'succeeded', installedVersion: '1.1.0', targetVersion: '1.1.0' },
          {
            type: 'skill',
            name: 'demo-skill',
            status: 'failed',
            installedVersion: '0.2.0',
            targetVersion: '0.3.0',
            error: { code: 'install_verify', message: 'digest mismatch' },
          },
        ],
      }),
      'POST /uninstall': () => ({ type: 'skill', name: 'demo-skill', removed: true }),
    })

    await act(async () => { tabByText(page.container, '已安装')?.click() })
    await flush(30)
    await act(async () => { buttonByText(page.container, '全部更新 (2)')?.click() })
    await flush(30)

    expect(page.container.querySelector('.hqpm-toast')?.textContent).toContain('更新完成：1 成功，1 失败')
    const ok = page.container.querySelector('.hqpm-installed__result--ok')
    expect(ok?.textContent).toContain('已更新 @fixture/plugin 至 v1.1.0')

    // Switch to Skills sub-tab to check the failed skill update and remove it with confirmation.
    await act(async () => { tabByText(page.container, '技能')?.click() })
    await flush(20)
    const bad = page.container.querySelector('.hqpm-installed__result--error')
    expect(bad?.textContent).toContain('demo-skill 更新失败')
    expect(bad?.textContent).toContain('插件包校验失败')

    await act(async () => { page.container.querySelector<HTMLButtonElement>('.hqpm-icard__more')?.click() })
    await act(async () => { buttonByText(page.container, '移除')?.click() })
    expect(page.container.querySelector('.hqpm-confirm')?.textContent).toContain('确认卸载 Demo Skill')
    await act(async () => { buttonByText(page.container, '确认卸载')?.click() })
    await flush(30)
    expect(page.bodyOf('POST', '/uninstall')).toEqual({ type: 'skill', name: 'demo-skill' })
    expect(page.container.querySelector('.hqpm-toast')?.textContent).toContain('已移除 Demo Skill')
    await page.unmount()
  })

  it('renders local plugins and skills without a version, date or Remove action', async () => {
    const page = await mountPage({
      'GET /installed': () => ({
        items: [
          installedItem({
            name: 'dsh-plugin-whale-pet',
            displayName: 'dsh-plugin-whale-pet',
            version: '0.2.9',
            installedAt: undefined,
            artifactId: undefined,
            removable: false,
            sourceKind: 'registry',
            eligibility: { eligible: true, kind: 'registry' },
            latestVersion: '0.2.9',
          }),
          installedItem({
            type: 'skill',
            name: 'find-skills',
            displayName: 'find-skills',
            version: null,
            installedAt: undefined,
            artifactId: undefined,
            removable: false,
            sourceKind: 'local',
            eligibility: { eligible: true, kind: 'local' },
            latestVersion: null,
          }),
        ],
      }),
    })

    await act(async () => { tabByText(page.container, '已安装')?.click() })
    await flush(30)

    let cards = [...page.container.querySelectorAll('.hqpm-icard')]
    expect(cards).toHaveLength(1)
    expect(cards[0]?.textContent).toContain('dsh-plugin-whale-pet')
    expect(cards[0]?.textContent).toContain('v0.2.9')
    expect(cards[0]?.textContent).toContain('注册表')
    expect(cards[0]?.textContent).not.toContain('安装于')
    expect(cards[0]?.querySelectorAll('.hqpm-btn--danger')).toHaveLength(0)

    await act(async () => { tabByText(page.container, '技能')?.click() })
    await flush(20)
    cards = [...page.container.querySelectorAll('.hqpm-icard')]
    expect(cards).toHaveLength(1)
    expect(cards[0]?.textContent).toContain('find-skills')
    expect(cards[0]?.textContent).toContain('本地')
    expect(cards[0]?.textContent).not.toContain('vnull')
    expect(cards[0]?.textContent).not.toContain('vundefined')
    expect(cards[0]?.querySelectorAll('.hqpm-btn--danger')).toHaveLength(0)
    await act(async () => { cards[0]?.querySelector<HTMLButtonElement>('.hqpm-icard__more')?.click() })
    const menuLabels = [...page.container.querySelectorAll('.hqpm-icard__menu-panel .hqpm-imenu__item')]
      .map((button) => button.textContent)
    expect(menuLabels).toEqual(['查看详情', '检查更新'])
    await page.unmount()
  })

  it('filters by source, toggles grid/list view and opens the details drawer', async () => {
    const page = await mountPage({
      'GET /installed': () => ({
        items: [
          installedItem({
            name: '@fixture/plugin',
            displayName: 'Fixture Plugin',
            description: 'managed plugin description',
            sourceKind: 'market',
            managed: true,
          }),
          installedItem({
            name: 'local-skill',
            displayName: 'Local Skill',
            type: 'skill',
            version: '0.3.0',
            description: 'local skill description',
            sourceKind: 'local',
            skillSource: 'user-dsh',
            removable: false,
            managed: false,
          }),
        ],
      }),
      'POST /enable': () => ({
        name: '@fixture/plugin',
        enabled: false,
        application: 'applied',
        restartRequired: false,
      }),
    })

    await act(async () => { tabByText(page.container, '已安装')?.click() })
    await flush(30)

    // The toolbar is one row: segmented control, search, custom source dropdown, view switcher.
    expect(page.container.querySelector('.hqpm-inst-toolbar .hqpm-inst-seg')).not.toBeNull()
    expect(page.container.querySelector('.hqpm-inst-toolbar .hqpm-inst-search__input')).not.toBeNull()
    expect(page.container.querySelector('.hqpm-inst-toolbar .hqpm-inst-source__btn')?.textContent).toContain('全部来源')
    expect(page.container.querySelector('.hqpm-inst-toolbar .hqpm-inst-view')).not.toBeNull()
    expect(page.container.querySelectorAll('.hqpm-icard')).toHaveLength(1)

    // Custom source dropdown filters client-side.
    await act(async () => { page.container.querySelector<HTMLButtonElement>('.hqpm-inst-source__btn')?.click() })
    const options = [...page.container.querySelectorAll<HTMLButtonElement>('.hqpm-inst-source__menu .hqpm-imenu__item')]
    expect(options.map((option) => option.textContent)).toEqual(['全部来源', '插件市场', '本地', '官方内置'])
    await act(async () => { options.find((option) => option.dataset.source === 'local')?.click() })
    expect(page.container.querySelector('.hqpm-icard')).toBeNull()
    expect(page.container.querySelector('.hqpm-iempty')?.textContent).toContain('没有符合筛选条件的插件')
    await act(async () => { buttonByText(page.container, '重置筛选')?.click() })
    expect(page.container.querySelectorAll('.hqpm-icard')).toHaveLength(1)

    // Toggle enable/disable from the card switch.
    await act(async () => { page.container.querySelector<HTMLButtonElement>('.hqpm-icard .hqpm-switch')?.click() })
    await flush(30)
    expect(page.bodyOf('POST', '/enable')).toEqual({ name: '@fixture/plugin', enabled: false })
    expect(page.container.querySelector('.hqpm-toast')?.textContent).toContain('Fixture Plugin 已禁用')

    // Switch to list view and open the details drawer from a row.
    await act(async () => { page.container.querySelector<HTMLButtonElement>('[aria-label="列表视图"]')?.click() })
    expect(page.container.querySelectorAll('.hqpm-ilist__row')).toHaveLength(1)
    await act(async () => { page.container.querySelector<HTMLButtonElement>('.hqpm-ilist__name')?.click() })
    const drawer = page.container.querySelector('.hqpm-drawer')
    expect(drawer).not.toBeNull()
    expect(drawer?.textContent).toContain('Fixture Plugin')
    expect(drawer?.textContent).toContain('v1.0.0')
    expect(drawer?.textContent).toContain('managed plugin description')
    expect(drawer?.querySelector('.hqpm-drawer__facts')?.textContent).toContain('版本')
    expect(drawer?.querySelector('.hqpm-drawer__facts')?.textContent).toContain('安装时间')

    // Escape closes the drawer.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(page.container.querySelector('.hqpm-drawer')).toBeNull()

    // Clicking a card opens the drawer too; Done closes it.
    await act(async () => { page.container.querySelector<HTMLButtonElement>('[aria-label="网格视图"]')?.click() })
    await act(async () => { page.container.querySelector<HTMLElement>('.hqpm-icard')?.click() })
    expect(page.container.querySelector('.hqpm-drawer')).not.toBeNull()
    await act(async () => { buttonByText(page.container, '完成')?.click() })
    expect(page.container.querySelector('.hqpm-drawer')).toBeNull()
    await page.unmount()
  })
})

describe('Bundle detail view in Installed', () => {
  const bundleChildren = () => [
    {
      id: 'include:hardware-pcb',
      name: '@huaqiu/hardware-pcb',
      displayName: 'PCB 工作台',
      description: '硬件工作台',
      enabled: false,
      capabilities: { enable: true, disable: true },
    },
    {
      id: 'include:hardware-schematic',
      name: '@huaqiu/hardware-schematic',
      displayName: '原理图',
      enabled: true,
      capabilities: { enable: true, disable: true },
    },
    {
      id: 'include:hardware-market',
      name: '@huaqiu/dsh-plugin-market',
      displayName: '插件市场管理',
      enabled: true,
      capabilities: { enable: false, disable: false },
      readOnlyReason: 'management-required',
    },
  ]
  const installedWithBundle = () => ({
    items: [
      installedItem({
        name: '@fixture/plugin',
        displayName: 'Fixture Plugin',
        sourceKind: 'market',
        managed: true,
        official: true,
        removable: true,
        plugins: [{
          id: 'include:fixture-plugin',
          name: '@fixture/plugin',
          enabled: true,
          capabilities: { enable: true, disable: true },
        }],
      }),
      installedItem({
        name: '@huaqiu/hardware-engineering',
        displayName: '硬件工程套件',
        version: '0.4.0',
        description: '硬件工程能力',
        sourceKind: 'bundled',
        official: true,
        managed: false,
        removable: false,
        eligibility: { eligible: false, kind: 'bundled' },
        plugins: bundleChildren(),
      }),
    ],
  })

  it('shows one card per bundle and opens its secondary plugin list on selection', async () => {
    const page = await mountPage({
      'GET /installed': installedWithBundle,
      'POST /plugins/enable': (body) => ({
        pluginId: (body as { pluginId: string }).pluginId,
        enabled: true,
        applied: true,
      }),
      'POST /enable': (body) => ({
        name: (body as { name: string }).name,
        enabled: false,
        application: 'applied',
        restartRequired: false,
      }),
    })

    await act(async () => { tabByText(page.container, '已安装')?.click() })
    await flush(30)

    // One top-level card per installed package/bundle, never one per child plugin.
    const cards = [...page.container.querySelectorAll('.hqpm-icard')]
    expect(cards).toHaveLength(2)
    expect(page.container.textContent).not.toContain('PCB 工作台')
    const bundleCard = cards.find((card) => card.textContent?.includes('硬件工程套件'))
    expect(bundleCard?.textContent).toContain('官方')
    expect(bundleCard?.textContent).toContain('v0.4.0')
    expect(bundleCard?.textContent).toContain('3 个插件 · 2/3 已启用')

    // Selecting the bundle opens the secondary plugin view.
    await act(async () => { bundleCard?.querySelector<HTMLButtonElement>('.hqpm-icard__name')?.click() })
    await flush(20)
    const detail = page.container.querySelector('.hqpm-bundle-detail')
    expect(detail).not.toBeNull()
    expect(page.container.querySelectorAll('.hqpm-bundle-plugin')).toHaveLength(3)
    expect(detail?.textContent).toContain('硬件工程套件')
    expect(detail?.textContent).toContain('PCB 工作台')
    expect(detail?.textContent).toContain('硬件工作台')
    expect(detail?.textContent).toContain('3 个插件 · 2/3 已启用')

    const pcbRow = [...page.container.querySelectorAll('.hqpm-bundle-plugin')]
      .find((row) => row.textContent?.includes('PCB 工作台'))
    const pcbSwitch = pcbRow?.querySelector<HTMLButtonElement>('.hqpm-switch')
    expect(pcbSwitch?.getAttribute('aria-checked')).toBe('false')
    expect(pcbSwitch?.disabled).toBe(false)
    await act(async () => { pcbSwitch?.click() })
    await flush(30)
    expect(page.bodyOf('POST', '/plugins/enable')).toEqual({ pluginId: 'include:hardware-pcb', enabled: true })
    expect(page.container.querySelector('.hqpm-toast')?.textContent).toContain('PCB 工作台 已启用')

    // Protected entries stay visible with a disabled switch and reason.
    const marketRow = [...page.container.querySelectorAll('.hqpm-bundle-plugin')]
      .find((row) => row.textContent?.includes('插件市场管理'))
    const marketSwitch = marketRow?.querySelector<HTMLButtonElement>('.hqpm-switch')
    expect(marketSwitch?.disabled).toBe(true)
    expect(marketSwitch?.title).toBe('management-required')
    expect(marketRow?.textContent).toContain('不能停用')

    // Back returns to the top-level list; standalone plugins keep their existing behavior.
    await act(async () => { page.container.querySelector<HTMLButtonElement>('.hqpm-bundle-detail__back')?.click() })
    await flush(20)
    expect(page.container.querySelector('.hqpm-bundle-detail')).toBeNull()
    const freshCards = [...page.container.querySelectorAll('.hqpm-icard')]
    expect(freshCards).toHaveLength(2)

    // Bundle-level actions stay on the top-level bundle card.
    const bundleSwitch = freshCards
      .find((card) => card.textContent?.includes('硬件工程套件'))
      ?.querySelector<HTMLButtonElement>('.hqpm-switch')
    await act(async () => { bundleSwitch?.click() })
    await flush(30)
    expect(page.bodyOf('POST', '/enable')).toEqual({ name: '@huaqiu/hardware-engineering', enabled: false })

    // Standalone plugins keep the existing card, toggle endpoint and details drawer.
    const fixtureCard = [...page.container.querySelectorAll('.hqpm-icard')]
      .find((card) => card.textContent?.includes('Fixture Plugin'))
    await act(async () => { fixtureCard?.querySelector<HTMLButtonElement>('.hqpm-switch')?.click() })
    await flush(30)
    const enableBodies = page.calls
      .filter((call) => call.method === 'POST' && call.path === '/enable')
      .map((call) => call.body)
    expect(enableBodies.at(-1)).toEqual({ name: '@fixture/plugin', enabled: false })
    const fixtureAfter = [...page.container.querySelectorAll('.hqpm-icard')]
      .find((card) => card.textContent?.includes('Fixture Plugin'))
    await act(async () => { fixtureAfter?.querySelector<HTMLButtonElement>('.hqpm-icard__name')?.click() })
    await flush(20)
    expect(page.container.querySelector('.hqpm-bundle-detail')).toBeNull()
    expect(page.container.querySelector('.hqpm-drawer')).not.toBeNull()
    await page.unmount()
  })

  it('surfaces overridden, restart-required and refused child toggles', async () => {
    let result: Record<string, unknown> = {
      pluginId: 'include:hardware-pcb',
      enabled: false,
      applied: true,
      overridden: true,
    }
    const page = await mountPage({
      'GET /installed': installedWithBundle,
      'POST /plugins/enable': () => result,
    })

    await act(async () => { tabByText(page.container, '已安装')?.click() })
    await flush(30)
    await act(async () => {
      [...page.container.querySelectorAll('.hqpm-icard')]
        .find((card) => card.textContent?.includes('硬件工程套件'))
        ?.querySelector<HTMLButtonElement>('.hqpm-icard__name')?.click()
    })
    await flush(20)

    const pcbSwitch = () => [...page.container.querySelectorAll('.hqpm-bundle-plugin')]
      .find((row) => row.textContent?.includes('PCB 工作台'))
      ?.querySelector<HTMLButtonElement>('.hqpm-switch')
    await act(async () => { pcbSwitch()?.click() })
    await flush(30)
    expect(page.container.querySelector('.hqpm-toast')?.textContent).toContain('运行时仍保持原状态')

    result = { pluginId: 'include:hardware-pcb', enabled: false, applied: true, restartRequired: true }
    await act(async () => { pcbSwitch()?.click() })
    await flush(30)
    expect(page.container.querySelector('.hqpm-toast')?.textContent).toContain('需要重启 DSH')

    result = { pluginId: 'include:hardware-pcb', enabled: false, applied: false, reason: 'management-required' }
    await act(async () => { pcbSwitch()?.click() })
    await flush(30)
    const failure = page.container.querySelector('.hqpm-alert--error')
    expect(failure?.textContent).toContain('无法切换 PCB 工作台')
    expect(failure?.textContent).toContain('不能停用')
    await page.unmount()
  })

  it('opens a contained plugin in the details drawer on click, without opening it from the switch', async () => {
    const page = await mountPage({
      'GET /installed': installedWithBundle,
      'POST /plugins/enable': (body) => ({
        pluginId: (body as { pluginId: string }).pluginId,
        enabled: true,
        applied: true,
      }),
    })
    await act(async () => { tabByText(page.container, '已安装')?.click() })
    await flush(30)
    await act(async () => {
      [...page.container.querySelectorAll('.hqpm-icard')]
        .find((card) => card.textContent?.includes('硬件工程套件'))
        ?.querySelector<HTMLButtonElement>('.hqpm-icard__name')?.click()
    })
    await flush(20)

    const childRow = (text: string) => [...page.container.querySelectorAll('.hqpm-bundle-plugin')]
      .find((row) => row.textContent?.includes(text))

    // Clicking the plugin row opens the right-side details drawer.
    await act(async () => { childRow('PCB 工作台')?.querySelector<HTMLElement>('.hqpm-bundle-plugin__main')?.click() })
    await flush(20)
    const drawer = page.container.querySelector('.hqpm-drawer')
    expect(drawer).not.toBeNull()
    expect(drawer?.textContent).toContain('PCB 工作台')
    expect(drawer?.textContent).toContain('@huaqiu/hardware-pcb')
    expect(drawer?.textContent).toContain('硬件工作台')
    expect(drawer?.textContent).toContain('所属组合包')
    expect(drawer?.textContent).toContain('硬件工程套件')
    expect(drawer?.textContent).toContain('v0.4.0')
    expect(drawer?.textContent).toContain('官方')
    expect(drawer?.textContent).toContain('已禁用')

    await act(async () => { drawer?.querySelector<HTMLButtonElement>('.hqpm-drawer__foot .hqpm-btn--primary')?.click() })
    await flush(20)
    expect(page.container.querySelector('.hqpm-drawer')).toBeNull()
    expect(page.container.querySelector('.hqpm-bundle-detail')).not.toBeNull()

    // Protected plugins show their read-only reason in the drawer.
    await act(async () => { childRow('插件市场管理')?.querySelector<HTMLElement>('.hqpm-bundle-plugin__main')?.click() })
    await flush(20)
    expect(page.container.querySelector('.hqpm-drawer')?.textContent).toContain('不能停用')
    await act(async () => { page.container.querySelector<HTMLButtonElement>('.hqpm-drawer .hqpm-icon-btn')?.click() })
    await flush(20)
    expect(page.container.querySelector('.hqpm-drawer')).toBeNull()

    // Toggling via the switch must not open the details drawer.
    await act(async () => { childRow('PCB 工作台')?.querySelector<HTMLButtonElement>('.hqpm-switch')?.click() })
    await flush(30)
    expect(page.container.querySelector('.hqpm-drawer')).toBeNull()
    expect(page.bodyOf('POST', '/plugins/enable')).toEqual({ pluginId: 'include:hardware-pcb', enabled: true })
    await page.unmount()
  })

  it('opens the same detail view for an arbitrary third-party bundle', async () => {
    const page = await mountPage({
      'GET /installed': () => ({
        items: [installedItem({
          name: 'acme-tools',
          displayName: 'Acme Tools',
          version: '1.2.0',
          sourceKind: 'local',
          official: false,
          managed: false,
          removable: true,
          eligibility: { eligible: true, kind: 'local' },
          plugins: [
            {
              id: 'include:acme-a',
              name: '@acme/tool-a',
              displayName: 'Tool A',
              enabled: false,
              capabilities: { enable: true, disable: true },
            },
            {
              id: 'include:acme-b',
              name: '@acme/tool-b',
              displayName: 'Tool B',
              enabled: true,
              capabilities: { enable: true, disable: true },
            },
          ],
        })],
      }),
    })
    await act(async () => { tabByText(page.container, '已安装')?.click() })
    await flush(30)
    const card = page.container.querySelector('.hqpm-icard')
    expect(card?.textContent).toContain('Acme Tools')
    expect(card?.textContent).toContain('2 个插件 · 1/2 已启用')
    await act(async () => { card?.querySelector<HTMLButtonElement>('.hqpm-icard__name')?.click() })
    await flush(20)
    expect(page.container.querySelector('.hqpm-bundle-detail')?.textContent).toContain('Acme Tools')
    expect(page.container.querySelectorAll('.hqpm-bundle-plugin')).toHaveLength(2)
    expect(page.container.querySelector('.hqpm-bundle-detail')?.textContent).toContain('Tool A')
    expect(page.container.querySelector('.hqpm-bundle-detail')?.textContent).toContain('Tool B')
    await page.unmount()
  })

  it('shows children as read-only while the bundle is disabled', async () => {
    const disabledBundle = () => ({
      items: [installedItem({
        name: '@huaqiu/hardware-engineering',
        displayName: '硬件工程套件',
        version: '0.4.0',
        sourceKind: 'bundled',
        official: true,
        managed: false,
        removable: false,
        enabled: false,
        eligibility: { eligible: false, kind: 'bundled' },
        plugins: bundleChildren().map((child) => ({
          ...child,
          enabled: false,
          capabilities: { enable: false, disable: false },
          readOnlyReason: 'bundle-disabled',
        })),
      })],
    })
    const page = await mountPage({ 'GET /installed': disabledBundle })
    await act(async () => { tabByText(page.container, '已安装')?.click() })
    await flush(30)
    await act(async () => {
      page.container.querySelector<HTMLButtonElement>('.hqpm-icard__name')?.click()
    })
    await flush(20)
    expect(page.container.querySelector('.hqpm-bundle-detail')?.textContent).toContain('组合包已停用')
    const switches = [...page.container.querySelectorAll<HTMLButtonElement>('.hqpm-bundle-plugin .hqpm-switch')]
    expect(switches).toHaveLength(3)
    expect(switches.every((button) => button.disabled)).toBe(true)
    await page.unmount()
  })
})

describe('Detail modal', () => {
  it('selects versions, installs, downloads and closes on Escape', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const page = await mountPage({
      'GET /discover': () => ({ items: [discoverItem()], page: 1, pageSize: 24, total: 1, totalPages: 1 }),
      'GET /artifacts/art_1': () => artifactDetail(),
      'POST /install': () => ({
        type: 'plugin',
        id: 'art_1',
        name: '@fixture/plugin',
        version: '1.2.0',
        enabled: true,
        application: 'applied',
        restartRequired: false,
        warnings: [],
      }),
      'GET /artifacts/art_1/versions/1.2.0': () => metadata(),
    })

    await act(async () => { page.container.querySelector<HTMLButtonElement>('.hqpm-card__main')?.click() })
    await flush(30)

    const modal = page.container.querySelector('.hqpm-modal')
    expect(modal).not.toBeNull()
    expect(modal?.textContent).toContain('Fixture Plugin')
    expect(modal?.textContent).toContain('Long description for the fixture')
    expect(modal?.textContent).toContain('版本历史')
    expect(modal?.textContent).toContain('latest notes')

    const select = page.container.querySelector('#hqpm-detail-version') as HTMLSelectElement
    expect(select.value).toBe('1.2.0')
    const actions = [...page.container.querySelectorAll<HTMLButtonElement>('.hqpm-versionbox__actions button')]
    expect(actions[0]?.textContent).toBe('更新至 v1.2.0')
    expect(actions[0]?.disabled).toBe(false)

    await act(async () => { setValue(select, '1.1.0') })
    const installedAction = page.container.querySelector<HTMLButtonElement>('.hqpm-versionbox__actions button')
    expect(installedAction?.textContent).toBe('已安装 v1.1.0')
    expect(installedAction?.disabled).toBe(true)

    await act(async () => { setValue(select, '1.0.0') })
    expect(page.container.querySelector('.hqpm-versionbox__actions button')?.textContent).toBe('降级至 v1.0.0')

    await act(async () => { setValue(select, '1.2.0') })
    await act(async () => { page.container.querySelector<HTMLButtonElement>('.hqpm-versionbox__actions button')?.click() })
    await flush(30)
    expect(page.bodyOf('POST', '/install')).toEqual({ type: 'plugin', artifactId: 'art_1', version: '1.2.0' })
    expect(page.container.querySelector('.hqpm-toast')?.textContent).toContain('已安装 @fixture/plugin 1.2.0')

    await act(async () => { page.container.querySelectorAll<HTMLButtonElement>('.hqpm-versionbox__actions button')[1]?.click() })
    await flush(30)
    expect(page.called('GET', '/artifacts/art_1/versions/1.2.0')).toBe(true)
    expect(open).toHaveBeenCalledWith('https://www.eda.cn/data/a.zip', '_blank', 'noopener,noreferrer')
    expect(page.container.querySelector('.hqpm-toast')?.textContent).toContain('已在新窗口打开下载地址')

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(page.container.querySelector('.hqpm-modal')).toBeNull()
    await page.unmount()
  })

  it('shows an incompatible requirement and disables installation at the latest version', async () => {
    const page = await mountPage({
      'GET /discover': () => ({ items: [discoverItem()], page: 1, pageSize: 24, total: 1, totalPages: 1 }),
      'GET /artifacts/art_1': () => artifactDetail({
        installedVersion: null,
        installState: 'incompatible',
        compatibility: { dsh: '>=9.0.0' },
        compatibilityError: 'DSH >=9.0.0',
      }),
    })
    await act(async () => { page.container.querySelector<HTMLButtonElement>('.hqpm-card__main')?.click() })
    await flush(30)

    const warning = page.container.querySelector('.hqpm-modal .hqpm-alert--warning')
    expect(warning?.textContent).toContain('与当前 DSH 版本不兼容：DSH >=9.0.0')
    const action = page.container.querySelector<HTMLButtonElement>('.hqpm-versionbox__actions button')
    expect(action?.textContent).toBe('版本不兼容')
    expect(action?.disabled).toBe(true)

    const select = page.container.querySelector('#hqpm-detail-version') as HTMLSelectElement
    await act(async () => { setValue(select, '1.0.0') })
    const older = page.container.querySelector<HTMLButtonElement>('.hqpm-versionbox__actions button')
    expect(older?.textContent).toBe('安装 v1.0.0')
    expect(older?.disabled).toBe(false)
    await page.unmount()
  })

  it('offers plain install when the artifact is not installed yet', async () => {
    const page = await mountPage({
      'GET /discover': () => ({ items: [discoverItem()], page: 1, pageSize: 24, total: 1, totalPages: 1 }),
      'GET /artifacts/art_1': () => artifactDetail({ installedVersion: null, installState: 'not_installed' }),
    })
    await act(async () => { page.container.querySelector<HTMLButtonElement>('.hqpm-card__main')?.click() })
    await flush(30)
    expect(page.container.querySelector('.hqpm-versionbox__actions button')?.textContent).toBe('安装 v1.2.0')
    await page.unmount()
  })
})

describe('Publish tab', () => {
  const candidates = {
    items: [
      {
        type: 'plugin',
        name: '@fixture/plugin',
        displayName: 'Fixture Plugin',
        version: '1.0.0',
        sourceKind: 'market',
        eligible: true,
        managed: true,
        description: 'fixture plugin',
      },
      {
        type: 'skill',
        name: 'demo-skill',
        displayName: 'Demo Skill',
        version: null,
        sourceKind: 'unknown',
        eligible: false,
        reason: 'not installed',
        reasonCode: 'share.notInstalled',
        managed: false,
        description: null,
      },
      {
        type: 'skill',
        name: 'another-skill',
        displayName: 'Another Skill',
        version: null,
        sourceKind: 'market',
        eligible: true,
        managed: true,
        description: 'another skill',
      },
    ],
  }

  it('selects a candidate, previews the injected archive and submits after confirmation', async () => {
    const page = await mountPage({
      'GET /status': () => ({
        reachable: true,
        dshVersion: '0.8.26',
        managerVersion: '0.7.32',
        authenticated: true,
        platform: 'darwin',
        pluginHome: '/tmp/plugin-market',
        lastCheckedAt: NOW,
        availableUpdates: 0,
      }),
      'GET /share/candidates': () => candidates,
      'POST /share/preview': () => sharePreview(),
      'POST /share/submit': () => ({
        submission: submission({ id: 'sub_42', status: 'submitted', submittedAt: NOW, updatedAt: NOW, publishedAt: null }),
        uploaded: true,
      }),
      'GET /submissions': () => ({ items: [], page: 1, pageSize: 50, total: 0, totalPages: 0, pending: [] }),
    })

    await act(async () => { tabByText(page.container, '发布')?.click() })
    await flush(40)

    const options = [...page.container.querySelectorAll<HTMLButtonElement>('.hqpm-picker__list [role="option"]')]
    expect(options.map((option) => option.querySelector('.hqpm-picker__name')?.textContent)).toEqual([
      '@fixture/plugin',
      'another-skill',
    ])
    expect(page.container.querySelector('.hqpm-picker__unavailable')).toBeNull()
    expect(page.container.textContent).toContain('可发布（2）')
    const excludedLink = buttonByText(page.container, '1 个内置项已排除')
    expect(excludedLink).not.toBeNull()
    await act(async () => { excludedLink?.click() })
    const excludedModal = page.container.querySelector('.hqpm-excluded-modal')
    expect(excludedModal?.textContent).toContain('已排除的内置项（1）')
    expect(excludedModal?.textContent).toContain('demo-skill')
    expect(excludedModal?.textContent).toContain('该制品未安装在当前 profile 中')
    await act(async () => { buttonByText((excludedModal ?? page.container) as HTMLElement, '关闭')?.click() })
    expect(page.container.querySelector('.hqpm-excluded-modal')).toBeNull()

    await act(async () => { options[0]?.click() })
    await flush(360)

    expect(page.bodyOf('POST', '/share/preview')).toEqual({ type: 'plugin', name: '@fixture/plugin', version: '1.0.0' })
    expect(page.container.querySelector('#hqpm-share-version')).toBeNull()
    const banner = page.container.querySelector('.hqpm-publish-banner')
    expect(banner?.textContent).toContain('@fixture/plugin')
    expect(banner?.textContent).toContain('v1.0.0')
    expect(banner?.textContent).toContain('插件')
    expect(banner?.textContent).toContain('版本号读取自 package.json')
    expect(page.container.textContent).toContain('打包预览')
    expect(page.container.textContent).toContain('发布前检查')
    expect((page.container.querySelector('#hqpm-share-display-name') as HTMLInputElement).value).toBe('Fixture Plugin')
    expect((page.container.querySelector('#hqpm-share-short') as HTMLInputElement).value).toBe('fixture plugin')
    expect((page.container.querySelector('#hqpm-share-category') as HTMLSelectElement).value).toBe('other')

    const previewPanel = page.container.querySelector('.hqpm-share-preview')
    expect(previewPanel?.querySelector('.hqpm-tree__root')?.textContent).toContain('fixture-plugin-1.0.0.zip')
    expect(previewPanel?.querySelector('.hqpm-tree__item--injected')?.textContent).toBe('huaqiu-market.json')
    expect([...previewPanel?.querySelectorAll('.hqpm-tree__item') ?? []].map((item) => item.textContent)).toEqual([
      'huaqiu-market.json',
      'package.json',
      'lib/index.mjs',
    ])
    expect(previewPanel?.textContent).toContain('3 个文件')
    expect(previewPanel?.textContent).toContain('2 KB')
    expect(previewPanel?.querySelector('.hqpm-copy-row [title]')?.getAttribute('title')).toBe(SHA)
    expect(previewPanel?.querySelector('.hqpm-json')?.textContent).toContain('"schemaVersion": 1')
    expect(previewPanel?.querySelector('.hqpm-inspect')?.hasAttribute('open')).toBe(false)
    expect(previewPanel?.querySelector('.hqpm-preflight')?.textContent).toContain('发布前检查')
    expect(previewPanel?.querySelector('.hqpm-details')?.textContent).toContain('node_modules/')
    expect(previewPanel?.querySelector('summary')?.textContent).toContain('不会打包以下内容 (2)')
    expect(previewPanel?.querySelector('.hqpm-warnings')?.textContent).toBeTruthy()

    const submit = buttonByText(page.container, '打包并提交审核')
    expect(submit?.disabled).toBe(false)
    await act(async () => { submit?.click() })
    const confirm = page.container.querySelector('.hqpm-confirm')
    expect(confirm).not.toBeNull()
    expect(confirm?.textContent).toContain('确认提交发布')
    expect(confirm?.textContent).toContain('@fixture/plugin v1.0.0（3 个文件')
    expect(page.called('POST', '/share/submit')).toBe(false)

    await act(async () => { buttonByText(page.container, '确认提交')?.click() })
    await flush(40)

    expect(page.bodyOf('POST', '/share/submit')).toEqual({
      type: 'plugin',
      name: '@fixture/plugin',
      version: '1.0.0',
      displayName: 'Fixture Plugin',
      shortDescription: 'fixture plugin',
      categoryId: 'other',
      license: 'MIT',
      releaseNotes: '发布 1.0.0',
    })
    expect(page.container.querySelector('.hqpm-toast')?.textContent).toContain('已提交审核，提交 ID：sub_42')
    expect(page.container.querySelector('.hqpm-publish-success')?.textContent).toContain('已提交审核！')
    expect(page.container.querySelector('.hqpm-publish-success')?.textContent).toContain('fixture-plugin-1.0.0.zip')
    expect(buttonByText(page.container, '继续发布其他')).not.toBeNull()
    expect(page.container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('发布')
    await page.unmount()
  })

  it('requires a license name for Other and uses the skill default version', async () => {
    const page = await mountPage({
      'GET /share/candidates': () => candidates,
      'POST /share/preview': () => sharePreview({ type: 'skill', name: 'another-skill', version: '0.1.0' }),
    })
    await act(async () => { tabByText(page.container, '发布')?.click() })
    await flush(40)

    const options = [...page.container.querySelectorAll<HTMLButtonElement>('.hqpm-picker__list [role="option"]')]
    const skillOption = options.find((option) => option.textContent?.includes('another-skill'))
    await act(async () => { skillOption?.click() })
    expect(page.container.querySelector('.hqpm-publish-banner')?.textContent).toContain('v0.1.0')
    expect(page.container.querySelector('#hqpm-share-version')).toBeNull()
    await flush(360)
    expect(page.bodyOf('POST', '/share/preview')).toEqual({ type: 'skill', name: 'another-skill', version: '0.1.0' })

    const license = page.container.querySelector('#hqpm-share-license') as HTMLSelectElement
    expect(page.container.querySelector('#hqpm-share-license-name')).toBeNull()
    await act(async () => { setValue(license, 'Other') })
    expect(page.container.querySelector('#hqpm-share-license-name')).not.toBeNull()

    await act(async () => { buttonByText(page.container, '打包并提交审核')?.click() })
    expect(page.container.querySelector('.hqpm-share-form .hqpm-alert--error')?.textContent).toBe('许可证为 Other 时必须填写许可证名称')
    expect(page.container.querySelector('.hqpm-confirm')).toBeNull()
    expect(page.called('POST', '/share/submit')).toBe(false)

    const licenseName = page.container.querySelector('#hqpm-share-license-name') as HTMLInputElement
    await act(async () => { setValue(licenseName, 'Custom-1.0') })
    await act(async () => { buttonByText(page.container, '打包并提交审核')?.click() })
    expect(page.container.querySelector('.hqpm-confirm')).not.toBeNull()

    await act(async () => { buttonByText(page.container, '取消')?.click() })
    expect(page.container.querySelector('.hqpm-confirm')).toBeNull()

    await act(async () => { buttonByText(page.container, '切换')?.click() })
    expect(page.container.querySelector('.hqpm-publish-select')).not.toBeNull()
    await page.unmount()
  })
})

describe('My Submissions tab', () => {
  it('shows statuses, rejection feedback and pending retry without resubmitting settled artifacts', async () => {
    const rejected = submission({
      id: 'sub_rej',
      uploadId: 'up_2',
      status: 'rejected',
      name: '@fixture/rejected',
      displayName: 'Rejected Plugin',
      shortDescription: 'rejected desc',
      releaseNotes: 'resubmit notes',
      rejectionReason: '缺少许可证',
      reviews: [{ decision: 'reject', comment: '请补充说明', reviewer: '审阅人', createdAt: NOW }],
    })
    const withdrawn = submission({
      id: 'sub_wd',
      uploadId: 'up_3',
      status: 'withdrawn',
      name: '@fixture/withdrawn',
      displayName: 'Withdrawn Plugin',
      shortDescription: 'withdrawn desc',
    })
    const page = await mountPage({
      'GET /submissions': () => ({
        items: [submission(), rejected, withdrawn],
        page: 1,
        pageSize: 50,
        total: 3,
        totalPages: 1,
        pending: [{
          id: 'pend_1',
          uploadId: 'up_7',
          type: 'plugin',
          name: '@fixture/pending',
          version: '1.0.0',
          displayName: 'Pending Plugin',
          shortDescription: 'pending desc',
          createdAt: NOW,
          lastError: 'network down',
        }],
      }),
      'POST /submissions/pend_1/retry': () => ({
        submission: submission({ id: 'sub_retry', status: 'submitted' }),
        uploaded: true,
      }),
    })

    await act(async () => { tabByText(page.container, '我的提交')?.click() })
    await flush(40)

    const cards = [...page.container.querySelectorAll('.hqpm-sub:not(.hqpm-sub--pending)')]
    expect(page.container.querySelector('.hqpm-status--approved')?.textContent).toBe('已通过')
    expect(page.container.querySelector('.hqpm-status--rejected')?.textContent).toBe('已驳回')
    expect(page.container.querySelector('.hqpm-status--withdrawn')?.textContent).toBe('已撤回')
    expect([...page.container.querySelectorAll('.hqpm-reject__line')].map((line) => line.textContent)).toEqual([
      '缺少许可证',
    ])
    expect(page.container.textContent).toContain('请补充说明')
    expect(page.bodyOf('GET', '/submissions')).toBeUndefined()
    // Rejected and withdrawn submissions have no retry/resubmit button in the history.
    expect(cards.filter((card) => card.textContent?.includes('重新提交'))).toHaveLength(0)
    expect(cards.filter((card) => card.textContent?.includes('重试'))).toHaveLength(0)

    const pendingSection = page.container.querySelector('.hqpm-pending-section')
    expect(pendingSection?.textContent).toContain('待重试的上传')
    expect(pendingSection?.querySelector('.hqpm-status--pending')?.textContent).toBe('待提交')
    expect(pendingSection?.querySelector('.hqpm-pending__error')?.textContent).toBe('上次尝试失败：network down')

    await act(async () => { buttonByText(page.container, '重试')?.click() })
    await flush(40)
    expect(page.called('POST', '/submissions/pend_1/retry')).toBe(true)
    expect(page.container.querySelector('.hqpm-toast')?.textContent).toContain('已提交审核，提交 ID：sub_retry')
    await page.unmount()
  })

  it('filters submissions client-side and groups versions per extension', async () => {
    const older = submission({
      id: 'sub_old',
      version: '1.1.0',
      status: 'rejected',
      submittedAt: '2026-01-01T00:00:00.000Z',
      rejectionReason: 'old rejection',
      reviews: [{ decision: 'reject', comment: 'fix me', reviewer: 'admin', createdAt: '2026-01-01T06:00:00.000Z' }],
    })
    const latest = submission({
      id: 'sub_new',
      version: '1.2.0',
      status: 'approved',
      submittedAt: '2026-01-03T00:00:00.000Z',
      releaseNotes: 'newer release',
      publishedAt: '2026-01-03T06:00:00.000Z',
    })
    const skill = submission({
      id: 'sub_skill',
      type: 'skill',
      name: 'demo-skill',
      displayName: 'Demo Skill',
      version: '0.2.0',
      shortDescription: 'demo skill description',
      status: 'withdrawn',
      submittedAt: '2026-01-02T00:00:00.000Z',
    })
    const page = await mountPage({
      'GET /submissions': () => ({
        items: [latest, skill, older],
        page: 1,
        pageSize: 100,
        total: 3,
        totalPages: 1,
        pending: [],
      }),
    })

    await act(async () => { tabByText(page.container, '我的提交')?.click() })
    await flush(40)

    const pills = [...page.container.querySelectorAll<HTMLButtonElement>('.hqpm-sub-pill')]
    const pill = (status: string) => pills.find((item) => item.dataset.status === status)
    expect(pill('all')?.textContent?.replace(/\s/g, '')).toBe('全部2')
    expect(pill('approved')?.textContent?.replace(/\s/g, '')).toBe('已通过1')
    expect(pill('withdrawn')?.textContent?.replace(/\s/g, '')).toBe('已撤回1')
    expect(pill('rejected')?.textContent?.replace(/\s/g, '')).toBe('已驳回0')
    expect(pill('submitted')?.textContent?.replace(/\s/g, '')).toBe('已提交0')
    expect(pill('under_review')).toBeUndefined()
    expect(pills).toHaveLength(5)

    let cards = [...page.container.querySelectorAll<HTMLElement>('.hqpm-sub:not(.hqpm-sub--pending)')]
    expect(cards).toHaveLength(2)
    const pluginCard = cards.find((card) => card.textContent?.includes('@fixture/plugin'))
    expect(pluginCard?.textContent).toContain('v1.2.0')
    expect(pluginCard?.textContent).toContain('2 个版本')
    expect(pluginCard?.querySelector('.hqpm-sub__body')?.textContent).not.toContain('v1.1.0')
    const panel = pluginCard?.querySelector<HTMLElement>('.hqpm-sub__panel')
    expect(panel?.hasAttribute('hidden')).toBe(true)

    await act(async () => { buttonByText(pluginCard ?? page.container, '详情与审核记录')?.click() })
    expect(panel?.hasAttribute('hidden')).toBe(false)
    expect(panel?.querySelectorAll('.hqpm-sub-version')).toHaveLength(2)
    expect(panel?.textContent).toContain('v1.2.0')
    expect(panel?.textContent).toContain('v1.1.0')
    expect(panel?.textContent).toContain('newer release')
    expect(panel?.textContent).toContain('fix me')

    await act(async () => { pill('withdrawn')?.click() })
    cards = [...page.container.querySelectorAll<HTMLElement>('.hqpm-sub:not(.hqpm-sub--pending)')]
    expect(cards).toHaveLength(1)
    expect(cards[0]?.textContent).toContain('Demo Skill')
    expect(page.called('GET', '/submissions')).toBe(true)

    await act(async () => { pill('all')?.click() })
    await act(async () => { buttonByText(page.container, '技能')?.click() })
    cards = [...page.container.querySelectorAll<HTMLElement>('.hqpm-sub:not(.hqpm-sub--pending)')]
    expect(cards).toHaveLength(1)
    expect(cards[0]?.textContent).toContain('Demo Skill')

    await act(async () => { buttonByText(page.container, '全部')?.click() })
    const search = page.container.querySelector<HTMLInputElement>('input[type="search"]')
    expect(search).not.toBeNull()
    await act(async () => { if (search !== null) setValue(search, 'fixture') })
    cards = [...page.container.querySelectorAll<HTMLElement>('.hqpm-sub:not(.hqpm-sub--pending)')]
    expect(cards).toHaveLength(1)
    expect(cards[0]?.textContent).toContain('@fixture/plugin')
    await page.unmount()
  })

  it('asks the person to sign in on 401 instead of logging them out', async () => {
    const page = await mountPage({
      'GET /submissions': () => failure(401, 'unauthorized', 'sign in first'),
    })
    await act(async () => { tabByText(page.container, '我的提交')?.click() })
    await flush(40)
    expect(page.container.querySelector('.hqpm-empty-card')?.textContent).toContain('登录华秋账号后查看你的提交')
    expect(page.container.querySelector('.hqpm-alert--error')).toBeNull()
    await page.unmount()
  })
})

describe('host message i18n', () => {
  it('distinguishes a blocked update, a restored plugin, and an unconfirmed rollback', () => {
    const en = copyFor('en')
    expect(errorText(new ApiError(500, 'install_register', 'x', { recovery: 'preserved' }), en)).toBe(en.errorInstallRollbackPreserved)
    expect(errorText(new ApiError(500, 'install_register', 'x', { recovery: 'restored' }), en)).toBe(en.errorInstallRollbackRestored)
    expect(errorText(new ApiError(500, 'install_register', 'x', { recovery: 'failed' }), en)).toBe(en.errorInstallRollbackFailed)
  })

  it('translates Host-written sentences by code and falls back verbatim', () => {
    const zh = copyFor('zh')
    const reason = errorText(
      new ApiError(409, 'not_eligible', 'this is a development checkout linked into the profile', {
        reasonCode: 'eligibility.link',
      }),
      zh,
    )
    expect(reason).toContain('暂不可分享')
    expect(reason).toContain('开发目录')
    expect(reason).not.toContain('development checkout')
    expect(errorText(new ApiError(409, 'not_eligible', 'raw'), zh)).toContain('暂不可分享')
    expect(errorText(new ApiError(500, 'internal', 'boom'), zh)).toBe('操作失败，请稍后重试')
    expect(errorText(new ApiError(502, 'something_new', 'raw diagnostic'), zh)).toBe('raw diagnostic')
    expect(errorText(new ApiError(400, 'invalid_input', 'bad', { field: 'licenseName' }), zh)).toBe('许可证为 Other 时必须填写许可证名称')
    expect(errorText(new ApiError(404, 'http_error', 'HTTP 404'), zh)).toBe('服务返回 HTTP 404')
    expect(errorText(new ApiError(0, 'client_network', 'offline'), zh)).toBe('网络连接失败')
    expect(errorText(new ApiError(404, 'share_unresolved', 'missing'), zh)).toBe('无法定位插件目录')
    expect(errorText(new ApiError(404, 'share_unresolved', 'missing', { type: 'skill' }), zh)).toBe('无法定位技能目录')
    expect(errorText(new ApiError(404, 'share_unresolved', 'missing', { type: 'skill' }), copyFor('en')))
      .toBe('Could not locate the skill directory')
    expect(messageText('share.notInstalled', 'raw', zh)).toBe('该制品未安装在当前 profile 中')
    expect(messageText('share.managedConflict', 'raw', zh)).toBe('本地目录不由插件市场管理，无法替换')
  })

  it('labels every skill source kind, including project-level skills', () => {
    const zh = copyFor('zh')
    const en = copyFor('en')
    expect(sourceKindLabel('project', zh)).toBe('项目')
    expect(sourceKindLabel('project', en)).toBe('project')
    expect(sourceKindLabel('local', en)).toBe('local')
    expect(sourceKindLabel('bundled', en)).toBe('bundled with DSH')
    expect(sourceKindLabel('brand-new', en)).toBe('brand-new')
  })

  it('renders eligibility reasons and market warnings in the host language', async () => {
    const page = await mountPage({
      'GET /installed': () => ({
        items: [{
          type: 'plugin',
          name: '@fixture/linked',
          displayName: 'Linked plugin',
          version: '1.0.0',
          installedAt: NOW,
          enabled: true,
          removable: true,
          sourceKind: 'link',
          eligibility: {
            eligible: false,
            kind: 'link',
            reason: 'this is a development checkout linked into the profile, not a distributable package',
            reasonCode: 'eligibility.link',
          },
          latestVersion: null,
          updateAvailable: false,
          submission: null,
        }],
      }),
      'GET /discover': () => ({
        items: [discoverItem()],
        page: 1, pageSize: 24, total: 1, totalPages: 1,
        warning: 'the marketplace is unreachable', warningCode: 'network',
      }),
    })

    expect(page.container.querySelector('.hqpm-alert--warning')?.textContent).toBe('无法连接插件市场，请检查网络')

    await act(async () => { tabByText(page.container, '已安装')?.click() })
    await flush(30)
    expect(page.container.querySelector('.hqpm-icard')?.textContent).toContain('开发目录')
    await page.unmount()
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

  async function mountDialog() {
    const onClose = vi.fn()
    const onChanged = vi.fn()
    const onNotice = vi.fn()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    await act(async () => {
      root.render(<AddPluginDialog copy={copyFor('zh')} onClose={onClose} onChanged={onChanged} onNotice={onNotice} />)
    })
    return {
      container,
      onClose,
      onChanged,
      onNotice,
      unmount: async () => {
        await act(async () => { root.unmount() })
        container.remove()
      },
    }
  }

  it('checks the spec, installs it, and offers Enable now on the installed screen', async () => {
    const calls: string[] = []
    const stub = stubFetch({
      'GET /add/registries': () => ({ defaultUrl: 'https://registry.npmjs.org/', urls: ['https://registry.npmmirror.com/'] }),
      'POST /add/inspect': (body) => {
        const input = body as { spec: string }
        calls.push(`inspect:${input.spec}`)
        return { status: 'accepted', kind: 'registry', name: '@fixture/added', version: '1.2.3', description: 'Added fixture' }
      },
      'POST /add/install': (body) => {
        const input = body as { spec: string; enable?: boolean }
        calls.push(`install:${input.spec}:${String(input.enable)}`)
        return { changed: true, application: 'applied', bundle: '@fixture/added', version: '1.2.3', enabled: false }
      },
      'POST /enable': (body) => {
        const input = body as { name: string }
        return { name: input.name, enabled: true, application: 'applied', restartRequired: false }
      },
    })
    const dialog = await mountDialog()
    const input = dialog.container.querySelector('#hqpm-add-spec') as HTMLInputElement
    expect(input).not.toBeNull()
    await act(async () => { setValue(input, '  @fixture/added  ') })
    const install = buttonByText(dialog.container, '安装')
    expect(install?.disabled).toBe(false)
    await act(async () => { install?.click() })

    await waitFor(() => {
      expect(dialog.container.querySelector('.hqpm-dialog__title')?.textContent).toBe('已安装')
    })
    expect(calls).toEqual(['inspect:@fixture/added', 'install:@fixture/added:false'])
    expect(dialog.container.textContent).toContain('@fixture/added')
    expect(dialog.container.textContent).toContain('版本 1.2.3')

    const enable = buttonByText(dialog.container, '立即启用')
    expect(enable).toBeDefined()
    await act(async () => { enable?.click() })
    await waitFor(() => {
      expect(dialog.onNotice).toHaveBeenCalledWith('@fixture/added 已启用')
    })
    expect(dialog.onChanged).toHaveBeenCalled()
    expect(stub.called('POST', '/enable')).toBe(true)

    await act(async () => { buttonByText(dialog.container, '完成')?.click() })
    expect(dialog.onClose).toHaveBeenCalledTimes(1)
    await dialog.unmount()
  })

  it('shows the Host refusal under the field instead of installing', async () => {
    const stub = stubFetch({
      'GET /add/registries': () => ({ defaultUrl: null, urls: [] }),
      'POST /add/inspect': () => ({ status: 'refused', problem: 'already-installed', reason: '@fixture/added is already installed' }),
    })
    const dialog = await mountDialog()
    const input = dialog.container.querySelector('#hqpm-add-spec') as HTMLInputElement
    await act(async () => { setValue(input, '@fixture/added') })
    await act(async () => { buttonByText(dialog.container, '安装')?.click() })

    await waitFor(() => {
      expect(dialog.container.querySelector('.hqpm-add__error')?.textContent).toBe('该插件已安装。如需升级，请卸载后重新安装')
    })
    expect(dialog.container.querySelector('.hqpm-dialog__title')?.textContent).toBe('添加插件')
    expect(stub.called('POST', '/add/install')).toBe(false)
    await dialog.unmount()
  })

  it('explains a failed install, offers script approval, and retries with the approved packages', async () => {
    const installBodies: Record<string, unknown>[] = []
    stubFetch({
      'GET /add/registries': () => ({ defaultUrl: null, urls: [] }),
      'POST /add/inspect': () => ({ status: 'accepted', kind: 'registry', name: '@fixture/native', version: '0.1.0' }),
      'POST /add/install': (body) => {
        const input = body as Record<string, unknown>
        installBodies.push(input)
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
    const dialog = await mountDialog()
    const input = dialog.container.querySelector('#hqpm-add-spec') as HTMLInputElement
    await act(async () => { setValue(input, '@fixture/native') })
    await act(async () => { buttonByText(dialog.container, '安装')?.click() })

    await waitFor(() => {
      expect(dialog.container.querySelector('.hqpm-dialog__title')?.textContent).toBe('插件安装失败')
    })
    expect(dialog.container.textContent).toContain('需要允许安装脚本')
    expect(dialog.container.textContent).toContain('esbuild')
    expect(installBodies).toHaveLength(1)

    const approve = buttonByText(dialog.container, '允许这些脚本并重试')
    expect(approve).toBeDefined()
    await act(async () => { approve?.click() })
    await waitFor(() => {
      expect(dialog.container.querySelector('.hqpm-dialog__title')?.textContent).toBe('已安装')
    })
    expect(installBodies).toHaveLength(2)
    expect(installBodies[1]?.approvedBuilds).toEqual(['esbuild'])
    await dialog.unmount()
  })

  it('validates a custom registry address before checking', async () => {
    const stub = stubFetch({
      'GET /add/registries': () => ({ defaultUrl: null, urls: [] }),
      'POST /add/inspect': () => ({ status: 'accepted', kind: 'registry' }),
    })
    const dialog = await mountDialog()
    const input = dialog.container.querySelector('#hqpm-add-spec') as HTMLInputElement
    await act(async () => { setValue(input, '@fixture/added') })
    const select = dialog.container.querySelector('select') as HTMLSelectElement
    await act(async () => { setValue(select, 'custom') })
    const custom = dialog.container.querySelector('.hqpm-add__custom input') as HTMLInputElement
    await act(async () => { setValue(custom, 'ftp://wrong.example') })
    await act(async () => { buttonByText(dialog.container, '安装')?.click() })

    await waitFor(() => {
      expect(dialog.container.querySelector('.hqpm-add__error')?.textContent).toBe('请输入以 http:// 或 https:// 开头的地址')
    })
    expect(stub.called('POST', '/add/inspect')).toBe(false)
    await dialog.unmount()
  })
})

// Keep `formatCopy` referenced for type-checking parity with locale tests.
void formatCopy

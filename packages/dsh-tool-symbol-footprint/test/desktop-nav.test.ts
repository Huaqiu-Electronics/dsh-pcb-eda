// @vitest-environment jsdom
/**
 * Desktop Tools navigation: caption-menubar entry (after Orders), right-rail
 * toolbutton (after Orders), their shared popover, locale refresh and
 * availability gating. Web profile never installs this module.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CAPTION_TOOLS_SELECTOR,
  RAIL_TOOLS_SELECTOR,
  TOOLS_POPOVER_SELECTOR,
  installDesktopToolsNav,
  type DesktopToolsNavOptions,
} from '../src/client/tool-nav.js'

const tick = (): Promise<void> => new Promise<void>((resolve) => { setTimeout(resolve, 0) })

function mountCaption(withOrders: boolean) {
  const host = document.createElement('div')
  host.dataset.windowsMenu = ''
  const shadow = host.attachShadow({ mode: 'open' })
  const bar = document.createElement('div')
  bar.setAttribute('role', 'menubar')
  for (const label of ['应用', '编辑']) {
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('role', 'menuitem')
    button.textContent = label
    bar.append(button)
  }
  shadow.append(bar)
  document.body.append(host)
  if (withOrders) appendWorkbenchEntries(bar)
  return { host, shadow, bar }
}

function appendWorkbenchEntries(bar: HTMLElement): void {
  const entries = [
    ['design', '设计'],
    ['review', '评审'],
    ['manufacture', '制造'],
    ['orders', '订单'],
  ] as const
  for (const [view, label] of entries) {
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('role', 'menuitem')
    button.dataset.engineeringView = view
    button.textContent = label
    bar.append(button)
  }
}

function mountRail(): HTMLElement {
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
  return rail
}

interface NavHarness {
  options: DesktopToolsNavOptions
  onFootprint: ReturnType<typeof vi.fn>
  onSymbol: ReturnType<typeof vi.fn>
  setLang(lang: 'zh' | 'en'): void
  setAvailable(available: boolean): void
}

function createNav(overrides: Partial<DesktopToolsNavOptions> = {}): NavHarness {
  let lang: 'zh' | 'en' = 'zh'
  let available = true
  const localeListeners = new Set<() => void>()
  const availableListeners = new Set<() => void>()
  const onFootprint = vi.fn()
  const onSymbol = vi.fn()
  const options: DesktopToolsNavOptions = {
    items: [
      {
        key: 'footprint',
        icon: '<svg viewBox="0 0 16 16"></svg>',
        label: () => (lang === 'zh' ? '封装生成' : 'Footprint Gen'),
        tooltip: () => (lang === 'zh' ? '打开封装生成' : 'Open footprint generator'),
        onSelect: onFootprint,
      },
      {
        key: 'symbol',
        icon: '<svg viewBox="0 0 16 16"></svg>',
        label: () => (lang === 'zh' ? '符号生成' : 'Symbol Gen'),
        tooltip: () => (lang === 'zh' ? '打开符号生成' : 'Open symbol generator'),
        onSelect: onSymbol,
      },
    ],
    toolsLabel: () => (lang === 'zh' ? '工具' : 'Tools'),
    toolsTooltip: () => (lang === 'zh' ? '打开生成工具' : 'Open generator tools'),
    subscribe: (listener) => {
      localeListeners.add(listener)
      return () => { localeListeners.delete(listener) }
    },
    available: () => available,
    subscribeAvailable: (listener) => {
      availableListeners.add(listener)
      return () => { availableListeners.delete(listener) }
    },
    ...overrides,
  }
  return {
    options,
    onFootprint,
    onSymbol,
    setLang(next) {
      lang = next
      for (const listener of [...localeListeners]) listener()
    },
    setAvailable(next) {
      available = next
      for (const listener of [...availableListeners]) listener()
    },
  }
}

let dispose: (() => void) | undefined

beforeEach(() => {
  document.body.innerHTML = ''
})

afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.innerHTML = ''
})

describe('desktop Tools navigation', () => {
  it('places the caption Tools entry right after Orders, even when Orders arrives later', async () => {
    const { shadow, bar } = mountCaption(false)
    const nav = createNav()
    dispose = installDesktopToolsNav(nav.options)
    await tick()

    // The workbench entries are not in the bar yet: do not race ahead of them.
    expect(shadow.querySelector(CAPTION_TOOLS_SELECTOR)).toBeNull()

    appendWorkbenchEntries(bar)
    await tick()

    const tools = shadow.querySelector<HTMLButtonElement>(CAPTION_TOOLS_SELECTOR)!
    expect(tools).toBeTruthy()
    expect(tools.textContent).toBe('工具')
    expect(tools.getAttribute('role')).toBe('menuitem')
    expect(tools.getAttribute('aria-haspopup')).toBe('menu')
    expect(tools.getAttribute('aria-expanded')).toBe('false')
    expect(tools.previousElementSibling).toBe(bar.querySelector('[data-engineering-view="orders"]'))

    dispose!()
    dispose = undefined
    expect(shadow.querySelector(CAPTION_TOOLS_SELECTOR)).toBeNull()
  })

  it('opens the caption Tools popover, selects an item and handles keyboard/outside dismissal', async () => {
    const { shadow } = mountCaption(true)
    const nav = createNav()
    dispose = installDesktopToolsNav(nav.options)
    const tools = shadow.querySelector<HTMLButtonElement>(CAPTION_TOOLS_SELECTOR)!

    tools.click()
    const menu = document.querySelector<HTMLElement>(`${TOOLS_POPOVER_SELECTOR}[data-hqcg-tools-popover="caption"]`)!
    expect(menu).toBeTruthy()
    expect(menu.getAttribute('role')).toBe('menu')
    expect(Array.from(menu.querySelectorAll('[role="menuitem"]')).map(el => el.textContent))
      .toEqual(['封装生成', '符号生成'])
    expect(tools.getAttribute('aria-expanded')).toBe('true')

    menu.querySelector<HTMLButtonElement>('[data-hqcg-tool="footprint"]')!.click()
    expect(nav.onFootprint).toHaveBeenCalledOnce()
    expect(nav.onSymbol).not.toHaveBeenCalled()
    expect(document.querySelector(TOOLS_POPOVER_SELECTOR)).toBeNull()
    expect(tools.getAttribute('aria-expanded')).toBe('false')
    // Focus returns to the trigger inside the shadow menubar.
    expect(shadow.activeElement).toBe(tools)

    // Keyboard: ArrowDown opens and focuses the first entry, Escape closes.
    tools.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    const keyboardMenu = document.querySelector<HTMLElement>(TOOLS_POPOVER_SELECTOR)!
    const first = keyboardMenu.querySelector<HTMLButtonElement>('[data-hqcg-tool="footprint"]')!
    expect(document.activeElement).toBe(first)
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(document.querySelector(TOOLS_POPOVER_SELECTOR)).toBeNull()
    expect(shadow.activeElement).toBe(tools)

    // Outside pointerdown dismisses without selecting.
    tools.click()
    expect(document.querySelector(TOOLS_POPOVER_SELECTOR)).toBeTruthy()
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    expect(document.querySelector(TOOLS_POPOVER_SELECTOR)).toBeNull()
    expect(nav.onFootprint).toHaveBeenCalledOnce()
  })

  it('places the rail Tools button after Orders, nudges the popover left and self-heals', async () => {
    const rail = mountRail()
    const nav = createNav()
    dispose = installDesktopToolsNav(nav.options)
    const wrap = rail.querySelector<HTMLElement>(RAIL_TOOLS_SELECTOR)!
    expect(wrap).toBeTruthy()
    expect(wrap.previousElementSibling).toBe(rail.querySelector('[data-rail-tool="orders"]'))
    const button = wrap.querySelector<HTMLButtonElement>('button')!
    expect(button.querySelector('svg')).toBeTruthy()
    expect(button.textContent).toContain('工具')

    button.click()
    const menu = document.querySelector<HTMLElement>(`${TOOLS_POPOVER_SELECTOR}[data-hqcg-tools-popover="rail"]`)!
    expect(menu).toBeTruthy()
    menu.querySelector<HTMLButtonElement>('[data-hqcg-tool="symbol"]')!.click()
    expect(nav.onSymbol).toHaveBeenCalledOnce()
    expect(nav.onFootprint).not.toHaveBeenCalled()

    // React may reconcile the rail's children and drop the injected wrapper;
    // the observer puts the same node back right after Orders.
    wrap.remove()
    expect(rail.querySelector(RAIL_TOOLS_SELECTOR)).toBeNull()
    await tick()
    expect(rail.querySelector(RAIL_TOOLS_SELECTOR)).toBe(wrap)
    expect(wrap.previousElementSibling).toBe(rail.querySelector('[data-rail-tool="orders"]'))
  })

  it('relabels both triggers on locale refresh and disables them when unavailable', () => {
    const { shadow } = mountCaption(true)
    const rail = mountRail()
    const nav = createNav()
    dispose = installDesktopToolsNav(nav.options)
    const tools = shadow.querySelector<HTMLButtonElement>(CAPTION_TOOLS_SELECTOR)!
    const railButton = rail.querySelector<HTMLButtonElement>(`${RAIL_TOOLS_SELECTOR} button`)!

    tools.click()
    expect(document.querySelector(TOOLS_POPOVER_SELECTOR)).toBeTruthy()
    nav.setLang('en')
    expect(document.querySelector(TOOLS_POPOVER_SELECTOR)).toBeNull()
    expect(tools.textContent).toBe('Tools')
    expect(tools.title).toBe('Open generator tools')
    expect(railButton.textContent).toContain('Tools')
    expect(railButton.title).toBe('Open generator tools')

    tools.click()
    const menu = document.querySelector<HTMLElement>(TOOLS_POPOVER_SELECTOR)!
    expect(Array.from(menu.querySelectorAll('[role="menuitem"]')).map(el => el.textContent))
      .toEqual(['Footprint Gen', 'Symbol Gen'])

    nav.setAvailable(false)
    expect(tools.disabled).toBe(true)
    expect(railButton.disabled).toBe(true)
    expect(document.querySelector(TOOLS_POPOVER_SELECTOR)).toBeNull()
    tools.click()
    railButton.click()
    expect(document.querySelector(TOOLS_POPOVER_SELECTOR)).toBeNull()
  })
})

/**
 * `@huaqiu/dsh-tool-symbol-footprint` — desktop navigation for the two
 * generators (Footprint Gen / Symbol Gen).
 *
 * In the desktop shell the generators are not left-sidebar rows: they are
 * reached from a `Tools` menu entry in the Windows caption menubar (after
 * `Orders`) and a `Tools` toolbutton on the right-hand engineering rail (after
 * `Orders`). Both open the generators as right-hand workspace tabs. The web
 * profile keeps its left-sidebar rows and never calls this module.
 *
 * The caption menubar and the right rail are owned by other surfaces (the
 * desktop preload and the engineering workbench). Like the shared sidebar-entry
 * helper, this module injects the two triggers into those live DOM hosts and
 * self-heals through MutationObservers, keyed on stable data attributes
 * (`data-engineering-view="orders"`, `data-rail-tool="orders"`). The popovers
 * live on `document.body` so the rail's `overflow-y: auto` cannot clip them.
 *
 * @module
 */

/** Page kinds registered into DSH's right sidebar for the two generators. */
export const FOOTPRINT_TAB_KIND = 'huaqiu-component-gen-footprint'
export const SYMBOL_TAB_KIND = 'huaqiu-component-gen-symbol'

/** Implementation ids (the keys of the tab body / title slot registrations). */
export const FOOTPRINT_TAB_ID = '@huaqiu/dsh-tool-symbol-footprint/footprint'
export const SYMBOL_TAB_ID = '@huaqiu/dsh-tool-symbol-footprint/symbol'

/** Stable attributes identifying the injected triggers and the popover. */
export const CAPTION_TOOLS_SELECTOR = '[data-hqcg-caption-tools]'
export const RAIL_TOOLS_SELECTOR = '[data-hqcg-rail-tools]'
export const TOOLS_POPOVER_SELECTOR = '[data-hqcg-tools-popover]'

/** Inline wrench glyph for the right-rail button (rail CSS paints the stroke). */
export const TOOLS_ICON =
`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"/></svg>`

const STYLE_ATTR = 'data-plugin-css="huaqiu-component-gen-tools-nav"'

const STYLE_TEXT = `
.hqcg-tools-popover {
  position: fixed;
  z-index: 1300;
  display: grid;
  gap: 2px;
  box-sizing: border-box;
  min-width: 172px;
  padding: 5px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.28));
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1, #1f2a24);
  color: var(--dsw-alias-label-primary, #edf4ed);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32);
  font: 500 12px/1.25 var(--dsw-font-family, system-ui, sans-serif);
}
.hqcg-tools-popover__item {
  display: flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  width: 100%;
  min-height: 30px;
  padding: 6px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
}
.hqcg-tools-popover__item:hover,
.hqcg-tools-popover__item:focus-visible {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.18));
  outline: none;
}
.hqcg-tools-popover__item:focus-visible {
  box-shadow: inset 0 0 0 1px var(--dsw-alias-state-business-primary, #58b89b);
}
.hqcg-tools-popover__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 16px;
  height: 16px;
}
.hqcg-tools-popover__icon svg {
  display: block;
  width: 16px;
  height: 16px;
}
.hqcg-tools-popover__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.hqcg-rail-tools {
  display: flex;
  flex-direction: column;
}
`

/** Inject the popover / rail-button stylesheet once; returns a remover when added. */
function injectToolsNavStyles(): () => void {
  if (typeof document === 'undefined' || !document.head) return () => {}
  if (document.querySelector(`style[${STYLE_ATTR}]`) !== null) return () => {}
  const tag = document.createElement('style')
  tag.dataset.pluginCss = 'huaqiu-component-gen-tools-nav'
  tag.textContent = STYLE_TEXT
  document.head.appendChild(tag)
  return () => { tag.remove() }
}

/** One entry offered by both Tools surfaces. */
export interface DesktopToolItem {
  key: 'footprint' | 'symbol'
  icon: string
  label(): string
  tooltip?(): string
  onSelect(): void
}

export interface DesktopToolsNavOptions {
  items: readonly DesktopToolItem[]
  toolsLabel(): string
  toolsTooltip?(): string
  /** Redraw labels on UI language changes; returns an unsubscribe. */
  subscribe(listener: () => void): () => void
  /** Whether a right-tab destination can open right now (a mounted session). */
  available?(): boolean
  subscribeAvailable?(listener: () => void): () => void
}

/** Currently open popover across installs (only one menu may stay open). */
let closeActivePopover: (() => void) | undefined

type PopoverTriggerKind = 'caption' | 'rail'

/**
 * Install both desktop Tools entry points: the caption menubar button (after
 * Orders) and the right-rail button (after Orders), with their popovers.
 *
 * @param options - item list, localized copy, availability and refresh wiring.
 * @returns disposer removing every injected node, observer and listener.
 */
export function installDesktopToolsNav(options: DesktopToolsNavOptions): () => void {
  if (typeof document === 'undefined' || typeof document.body === 'undefined') return () => {}
  const removeStyles = injectToolsNavStyles()
  const cleanups: Array<() => void> = []

  // ── Popover (shared by both triggers, mounted on document.body) ──────────
  let popup: HTMLElement | undefined
  let popupTrigger: HTMLButtonElement | undefined
  let closeActive: (() => void) | undefined

  const closePopover = (restoreFocus = false): void => {
    if (!popup) return
    const trigger = popupTrigger
    popup.remove()
    popup = undefined
    popupTrigger = undefined
    if (closeActivePopover === closeActive) closeActivePopover = undefined
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'false')
      if (restoreFocus && trigger.isConnected) trigger.focus()
    }
  }
  // Kept as a named reference so closePopover can tell whether it owns the slot.
  closeActive = (): void => { closePopover(false) }

  const selectItem = (item: DesktopToolItem): void => {
    closePopover(true)
    item.onSelect()
  }

  const openPopover = (
    trigger: HTMLButtonElement,
    placement: 'below' | 'left',
    kind: PopoverTriggerKind,
    focusFirst: boolean,
    focusLast = false,
  ): void => {
    closePopover(false)
    closeActivePopover?.()
    const menu = document.createElement('div')
    menu.className = 'hqcg-tools-popover'
    menu.setAttribute('role', 'menu')
    menu.setAttribute('data-hqcg-tools-popover', kind)
    menu.setAttribute('aria-label', options.toolsLabel())
    const buttons: HTMLButtonElement[] = []
    for (const item of options.items) {
      const button = document.createElement('button')
      button.type = 'button'
      button.setAttribute('role', 'menuitem')
      button.tabIndex = -1
      button.className = 'hqcg-tools-popover__item'
      button.setAttribute('data-hqcg-tool', item.key)
      const tooltip = item.tooltip?.()
      if (tooltip) button.title = tooltip
      const icon = document.createElement('span')
      icon.className = 'hqcg-tools-popover__icon'
      icon.innerHTML = item.icon
      const label = document.createElement('span')
      label.className = 'hqcg-tools-popover__label'
      label.textContent = item.label()
      button.append(icon, label)
      // Keep the composer selection while the menu is being used.
      button.onpointerdown = button.onmousedown = (event) => event.preventDefault()
      button.onclick = () => selectItem(item)
      buttons.push(button)
      menu.append(button)
    }
    menu.addEventListener('keydown', (event) => {
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation()
        closePopover(true)
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
        let next: HTMLButtonElement | undefined
        if (event.key === 'Home') next = buttons[0]
        else if (event.key === 'End') next = buttons[buttons.length - 1]
        else if (event.key === 'ArrowDown') next = buttons[(index + 1 + buttons.length) % buttons.length]
        else next = buttons[(index - 1 + buttons.length) % buttons.length]
        if (next) {
          event.preventDefault(); event.stopPropagation()
          for (const button of buttons) button.tabIndex = button === next ? 0 : -1
          next.focus()
        }
      } else if (event.key === 'Tab') {
        closePopover()
      }
    })
    menu.addEventListener('focusout', (event) => {
      const next = event.relatedTarget as Node | null
      if (next !== null && !menu.contains(next) && next !== trigger) closePopover()
    })
    menu.style.visibility = 'hidden'
    document.body.append(menu)
    const rect = trigger.getBoundingClientRect()
    const width = menu.offsetWidth
    const height = menu.offsetHeight
    const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1024
    const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 768
    if (placement === 'below') {
      menu.style.left = `${Math.max(8, Math.min(rect.left, viewportWidth - width - 8))}px`
      menu.style.top = `${rect.bottom + 2}px`
    } else {
      menu.style.left = `${Math.max(8, rect.left - width - 8)}px`
      menu.style.top = `${Math.max(8, Math.min(rect.top, viewportHeight - height - 8))}px`
    }
    menu.style.visibility = ''
    popup = menu
    popupTrigger = trigger
    closeActivePopover = closeActive
    trigger.setAttribute('aria-expanded', 'true')
    if (focusFirst) {
      const target = focusLast ? buttons[buttons.length - 1] : buttons[0]
      if (target) {
        for (const button of buttons) button.tabIndex = button === target ? 0 : -1
        target.focus()
      }
    }
  }

  // One pointerdown listener dismisses whichever popover is open.
  const onDocumentPointerDown = (event: Event): void => {
    if (!popup) return
    const path = typeof event.composedPath === 'function' ? event.composedPath() : []
    if (path.includes(popup) || (popupTrigger !== undefined && path.includes(popupTrigger))) return
    closePopover()
  }
  document.addEventListener('pointerdown', onDocumentPointerDown, true)
  cleanups.push(() => document.removeEventListener('pointerdown', onDocumentPointerDown, true))
  if (typeof window !== 'undefined') {
    const onResize = (): void => closePopover()
    window.addEventListener('resize', onResize)
    cleanups.push(() => window.removeEventListener('resize', onResize))
  }

  // ── Caption menubar trigger (inside the Windows shadow menubar) ───────────
  const captionButton = document.createElement('button')
  captionButton.type = 'button'
  captionButton.setAttribute('role', 'menuitem')
  captionButton.setAttribute('aria-haspopup', 'menu')
  captionButton.setAttribute('aria-expanded', 'false')
  captionButton.setAttribute('data-hqcg-caption-tools', '')
  captionButton.tabIndex = -1
  // Same pointerdown/mousedown guard as the caption's own entries: keep the
  // composer selection while opening the menu.
  captionButton.onpointerdown = captionButton.onmousedown = (event) => event.preventDefault()
  captionButton.addEventListener('click', (event) => {
    if (captionButton.disabled) return
    if (popup && popupTrigger === captionButton) {
      closePopover(true)
      return
    }
    openPopover(captionButton, 'below', 'caption', (event as MouseEvent).detail === 0)
  })
  captionButton.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); event.stopPropagation()
      openPopover(captionButton, 'below', 'caption', true, event.key === 'ArrowUp')
    } else if (event.key === 'Escape' && popup && popupTrigger === captionButton) {
      event.preventDefault(); event.stopPropagation()
      closePopover(true)
    } else if (event.key === 'ArrowRight') {
      // The workbench's roving handler does not own this entry, so move to the
      // next enabled menubar button ourselves (ArrowLeft is handled there).
      const bar = captionButton.parentElement
      if (!bar) return
      const list = Array.from(bar.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)'))
      const index = list.indexOf(captionButton)
      const next = list[(index + 1) % list.length]
      if (next && next !== captionButton) {
        event.preventDefault(); event.stopPropagation()
        for (const button of list) button.tabIndex = button === next ? 0 : -1
        next.focus()
      }
    }
  })

  // ── Right-rail trigger (inside the workbench .ew-rail nav) ────────────────
  const railWrap = document.createElement('div')
  railWrap.className = 'hqcg-rail-tools'
  railWrap.setAttribute('data-hqcg-rail-tools', '')
  const railButton = document.createElement('button')
  railButton.type = 'button'
  railButton.setAttribute('aria-haspopup', 'menu')
  railButton.setAttribute('aria-expanded', 'false')
  railButton.setAttribute('data-hqcg-rail-tools-button', '')
  railButton.innerHTML = `${TOOLS_ICON}<span></span>`
  const railLabel = railButton.querySelector('span')!
  railButton.addEventListener('click', (event) => {
    if (railButton.disabled) return
    if (popup && popupTrigger === railButton) {
      closePopover(true)
      return
    }
    // Keyboard activation (detail 0) focuses the first item; pointer clicks keep
    // focus where it was so the composer selection survives.
    openPopover(railButton, 'left', 'rail', (event as MouseEvent).detail === 0)
  })
  railButton.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); event.stopPropagation()
      openPopover(railButton, 'left', 'rail', true, event.key === 'ArrowUp')
    } else if (event.key === 'Escape' && popup && popupTrigger === railButton) {
      event.preventDefault(); event.stopPropagation()
      closePopover(true)
    }
  })
  railWrap.append(railButton)

  // ── Placement into the two hosts (self-healing on host re-renders) ───────
  let captionBar: HTMLElement | undefined
  let captionObserver: MutationObserver | undefined

  const currentCaptionBar = (): HTMLElement | undefined => {
    const host = document.querySelector<HTMLElement>('[data-windows-menu]')
    return host?.shadowRoot?.querySelector<HTMLElement>('[role="menubar"]') ?? undefined
  }
  const placeCaptionButton = (): void => {
    const bar = captionBar
    if (!bar || !bar.isConnected) return
    const anchor = bar.querySelector<HTMLElement>('[data-engineering-view="orders"]')
    if (!anchor || anchor.parentElement !== bar) return
    if (captionButton.parentElement !== bar || captionButton.previousElementSibling !== anchor) {
      anchor.after(captionButton)
    }
  }
  const syncCaptionBar = (): void => {
    const next = currentCaptionBar()
    if (next === captionBar && next !== undefined && next.isConnected) return
    captionObserver?.disconnect()
    captionBar = next
    if (!captionBar) return
    captionObserver = new MutationObserver(placeCaptionButton)
    captionObserver.observe(captionBar, { childList: true })
    placeCaptionButton()
  }

  let railEl: HTMLElement | undefined
  let railObserver: MutationObserver | undefined
  const placeRailTools = (): void => {
    const rail = railEl
    if (!rail || !rail.isConnected) return
    const anchor = rail.querySelector<HTMLElement>('[data-rail-tool="orders"]')
    if (!anchor || anchor.parentElement !== rail) return
    if (railWrap.parentElement !== rail || railWrap.previousElementSibling !== anchor) {
      anchor.after(railWrap)
    }
  }
  const syncRail = (): void => {
    const next = document.querySelector<HTMLElement>('.ew-rail')
    if (next === railEl && next !== undefined && next.isConnected) return
    railObserver?.disconnect()
    railEl = next ?? undefined
    if (!railEl) return
    railObserver = new MutationObserver(placeRailTools)
    railObserver.observe(railEl, { childList: true })
    placeRailTools()
  }

  // Watch the light DOM for the caption host / rail appearing or being replaced.
  const hostObserver = new MutationObserver(() => {
    if (captionBar === undefined || !captionBar.isConnected) syncCaptionBar()
    if (railEl === undefined || !railEl.isConnected) syncRail()
  })
  hostObserver.observe(document.body, { childList: true, subtree: true })
  syncCaptionBar()
  syncRail()

  // ── Labels, availability and cleanup ─────────────────────────────────────
  const applyAvailability = (): void => {
    const available = options.available ? options.available() : true
    captionButton.disabled = !available
    railButton.disabled = !available
    if (!available) closePopover()
  }
  const refresh = (): void => {
    closePopover()
    const label = options.toolsLabel()
    const tooltip = options.toolsTooltip?.() ?? label
    captionButton.textContent = label
    captionButton.setAttribute('aria-label', label)
    captionButton.title = tooltip
    railLabel.textContent = label
    railButton.setAttribute('aria-label', label)
    railButton.title = tooltip
    applyAvailability()
  }
  const unsubscribeLocale = options.subscribe(refresh)
  const unsubscribeAvailable = options.subscribeAvailable?.(applyAvailability)
  refresh()

  return () => {
    closePopover()
    hostObserver.disconnect()
    captionObserver?.disconnect()
    railObserver?.disconnect()
    unsubscribeLocale()
    unsubscribeAvailable?.()
    for (const cleanup of cleanups) {
      try { cleanup() } catch { /* already removed */ }
    }
    captionButton.remove()
    railWrap.remove()
    removeStyles()
  }
}

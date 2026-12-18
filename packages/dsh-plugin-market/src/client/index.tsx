/**
 * `@huaqiu/dsh-plugin-market` — browser half.
 *
 * Contributes the Plugin Market directly to DSH's workspace through two native
 * client slots:
 *
 * - `main` (keyed by `PANEL_ID`) renders the full Plugin Market page in the
 *   main column when the panel is selected — no overlay or popup dialog.
 * - `sidebar.panellist` adds the Plugin Market row to the sidebar's own panel
 *   list, so DSH owns its geometry, hover and active background. The page's
 *   stylesheet adds the prototype's trailing check mark to that active row.
 * - `plugins.add.actions` adds "Browse the Plugin Market" to DSH's native
 *   Plugins page "Add plugin" menu; it closes the menu and opens this panel on
 *   Discover. Where the market replaces the native page, that slot is absent
 *   and the injection stays dormant.
 *
 * The page itself (Installed, Discover, Detail and Share) is a React root
 * inside the `main` slot occupant. `inject` names only the `slots` service:
 * everything else travels through same-origin `fetch` to this package's node
 * half, so the loader never waits on another feature service to activate.
 *
 * @module @huaqiu/dsh-plugin-market/client
 */
import { useEffect, useState, type ReactElement } from 'react'
import { detectHostLocale, observeHostLocale, type HostLocale } from '@huaqiu/dsh-sidebar-entry'
import { MarketPage } from './app'
import { StoreIcon } from './icons'
import { copyFor, type MarketLanguage } from './locales'
import { requestMarketView } from './navigation'
import { HostMenuItemButton } from './primitives'
import { STYLE_TEXT } from './styles'

/** Minimal structural client context — declared, never imported. */
export interface ClientContext {
  slots?: {
    inject(key: string, callback: () => () => void): () => void
    register(options: Record<string, unknown>, component: unknown): unknown
  }
  get?<T>(name: string): T | undefined
}

interface LayoutServiceLike {
  selectPanel?(id: string): void
}

export const inject: string[] = ['slots']

/** Shared by the sidebar panel list registration and the main-slot key. */
export const PANEL_ID = 'plugin-market'

/** Id of the Plugin Market row in DSH's native Add plugin menu. */
export const ADD_MENU_ID = 'plugin-market-browse'

/** Stable attribute on the sidebar icon, for tests and diagnostics. */
export const PANEL_ICON_ATTRIBUTE = 'data-hqpm-panel-icon'

const STYLE_ID = 'hqpm-style'

function ensureStyles(): void {
  if (typeof document === 'undefined') return
  const existing = document.getElementById(STYLE_ID)
  if (existing !== null) {
    existing.textContent = STYLE_TEXT
    return
  }
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = STYLE_TEXT
  document.head.appendChild(style)
}

/** The sidebar's Panel Market glyph; DSH's panel row supplies layout and state. */
export function MarketPanelIcon(props: { readonly size?: number; readonly active?: boolean }): ReactElement {
  const size = props.size ?? 16
  return (
    <span className="hqpm-nav-icon" {...{ [PANEL_ICON_ATTRIBUTE]: '' }}>
      <StoreIcon size={size} strokeWidth={1.6} />
    </span>
  )
}

function languageOf(value: HostLocale | undefined): MarketLanguage {
  return value === 'en' ? 'en' : 'zh'
}

/** Resolved host language, re-rendering when `<html lang>` changes. */
function useMarketLanguage(): MarketLanguage {
  const [language, setLanguage] = useState<MarketLanguage>(() => languageOf(detectHostLocale()))
  useEffect(() => observeHostLocale((next) => {
    setLanguage(languageOf(next))
  }), [])
  return language
}

/** Main-slot occupant: tracks the host language and renders the page body. */
function MarketWorkspace(props: { readonly openPluginManager?: () => boolean }): ReactElement {
  const language = useMarketLanguage()
  return (
    <MarketPage
      copy={copyFor(language)}
      language={language}
      onOpenPluginManager={props.openPluginManager}
    />
  )
}

/** Props DSH's native Add plugin menu hands to its contributed rows. */
export interface AddMenuMarketItemProps {
  /** Close the add-plugin menu before starting the action. */
  readonly onDismiss?: () => void
  /** Open the Plugin Market on its Discover view. */
  readonly openMarket?: () => void
}

/**
 * "Browse the Plugin Market" row in DSH's native Add plugin menu
 * (`plugins.add.actions`). Uses the host's own MenuItemButton when the running
 * shell offers it, otherwise a menuitem button with the same layout.
 */
export function AddMenuMarketItem(props: AddMenuMarketItemProps): ReactElement {
  const copy = copyFor(useMarketLanguage())
  const select = (): void => {
    props.onDismiss?.()
    props.openMarket?.()
  }
  const body = (
    <span className="hqpm-addmenu__copy">
      <span>{copy.addMenuMarket}</span>
      <span className="hqpm-addmenu__hint" title={copy.addMenuMarketHint}>{copy.addMenuMarketHint}</span>
    </span>
  )
  if (HostMenuItemButton !== null) {
    return <HostMenuItemButton icon={<StoreIcon size={14} />} onSelect={select}>{body}</HostMenuItemButton>
  }
  return (
    <button type="button" role="menuitem" className="hqpm-addmenu" onClick={select}>
      <span className="hqpm-addmenu__icon" aria-hidden="true"><StoreIcon size={14} /></span>
      {body}
    </button>
  )
}

/**
 * Client plugin body.
 *
 * @param ctx - the client runtime context.
 * @returns a disposer removing the slot registrations.
 */
export function apply(ctx: ClientContext): () => void {
  if (typeof document === 'undefined') return () => {}
  ensureStyles()

  const slots = ctx.slots
  if (slots === undefined) return () => {}

  const openPluginManager = (): boolean => {
    const layout = typeof ctx.get === 'function' ? ctx.get<LayoutServiceLike>('layout') : undefined
    if (layout !== undefined && typeof layout.selectPanel === 'function') {
      try {
        layout.selectPanel('plugins')
        return true
      } catch {
        // The native plugin manager panel is not registered in this profile.
      }
    }
    return false
  }

  const openMarket = (): void => {
    // The request is parked while no page is mounted, so it is recorded even
    // if selecting the panel fails.
    requestMarketView('discover')
    const layout = typeof ctx.get === 'function' ? ctx.get<LayoutServiceLike>('layout') : undefined
    if (layout !== undefined && typeof layout.selectPanel === 'function') {
      try {
        layout.selectPanel(PANEL_ID)
      } catch {
        // The page is not registered on this shell; the request waits for mount.
      }
    }
  }

  const disposers: Array<() => void> = []

  disposers.push(slots.inject('main', () => slots.register({
    name: 'main',
    key: PANEL_ID,
    inject: () => ({ openPluginManager }),
  }, MarketWorkspace) as () => void))

  disposers.push(slots.inject('sidebar.panellist', () => slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 1,
    label: () => copyFor(languageOf(detectHostLocale())).entryLabel,
  }, MarketPanelIcon) as () => void))

  // DSH's native Plugins page "Add plugin" menu: route its extra action to
  // this market. The native page declares the child slot, so on a shell where
  // our panel replaces that page the injection simply stays dormant.
  disposers.push(slots.inject('plugins.add.actions', () => slots.register({
    name: 'plugins.add.actions',
    id: ADD_MENU_ID,
    order: -10,
    inject: () => ({ openMarket }),
  }, AddMenuMarketItem) as () => void))

  return () => {
    for (const dispose of disposers.splice(0)) {
      try {
        dispose()
      } catch {
        // Already disposed by the slot registry.
      }
    }
  }
}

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
 *
 * The page itself (Installed, Discover, Detail, Share and Add plugin) is a
 * React root inside the `main` slot occupant. `inject` names only the `slots`
 * service: everything else travels through same-origin `fetch` to this
 * package's node half, so the loader never waits on another feature service
 * to activate.
 *
 * @module @huaqiu/dsh-plugin-market/client
 */
import { useEffect, useState, useSyncExternalStore, type ReactElement } from 'react'
import { detectHostLocale, observeHostLocale, type HostLocale } from '@huaqiu/dsh-sidebar-entry'
import { MarketPage } from './app'
import { StoreIcon } from './icons'
import { copyFor, formatCopy, type MarketLanguage } from './locales'
import { getMarketState, loadWorkspace, subscribeMarket } from './state'
import { STYLE_TEXT } from './styles'

/** Minimal structural client context — declared, never imported. */
export interface ClientContext {
  slots?: {
    inject(key: string, callback: () => () => void): () => void
    register(options: Record<string, unknown>, component: unknown): unknown
  }
}

export const inject: string[] = ['slots']

/** Shared by the sidebar panel list registration and the main-slot key. */
export const PANEL_ID = 'plugin-market'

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

/**
 * The sidebar's Plugin Market glyph; DSH's panel row supplies layout and
 * state. A small count badge appears only when updates are available, read
 * from the shared marketplace state so it matches the page and the tab pill.
 */
export function MarketPanelIcon(props: { readonly size?: number; readonly active?: boolean }): ReactElement {
  const size = props.size ?? 16
  const shared = useSyncExternalStore(subscribeMarket, getMarketState, getMarketState)
  useEffect(() => {
    // Refresh once when the workspace shell mounts (deduplicated with the page).
    void loadWorkspace()
  }, [])
  const count = shared.availableUpdates
  const badgeLabel = formatCopy(copyFor(languageOf(detectHostLocale())).tabUpdatesBadge, { count: String(count) })
  return (
    <span className="hqpm-nav-icon" {...{ [PANEL_ICON_ATTRIBUTE]: '' }}>
      <StoreIcon size={size} strokeWidth={1.6} />
      {count > 0
        ? <span className="hqpm-nav-badge" aria-label={badgeLabel} title={badgeLabel}>{count}</span>
        : null}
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
function MarketWorkspace(): ReactElement {
  const language = useMarketLanguage()
  return <MarketPage copy={copyFor(language)} language={language} />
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

  const disposers: Array<() => void> = []

  disposers.push(slots.inject('main', () => slots.register({
    name: 'main',
    key: PANEL_ID,
  }, MarketWorkspace) as () => void))

  disposers.push(slots.inject('sidebar.panellist', () => slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 1,
    label: () => copyFor(languageOf(detectHostLocale())).entryLabel,
  }, MarketPanelIcon) as () => void))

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

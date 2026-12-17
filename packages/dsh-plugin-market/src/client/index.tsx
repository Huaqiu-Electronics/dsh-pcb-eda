/**
 * `@huaqiu/dsh-plugin-market` — browser half.
 *
 * Mounts one sidebar row in the Huaqiu family block and, on click, a full-panel
 * surface holding Discover / Installed / Detail / Share.
 *
 * The row is plain DOM (the shared `@huaqiu/dsh-sidebar-entry` helper) so it can
 * never disturb the shell's reconciliation; the panel is a React root in its own
 * container, mounted only while open and unmounted on close, so a closed panel
 * costs nothing and holds no stale data.
 *
 * `inject` is empty on purpose: everything this half needs travels through
 * same-origin `fetch` to its own node half, so the loader never waits on another
 * service to activate.
 *
 * @module @huaqiu/dsh-plugin-market/client
 */
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  HUAQIU_SIDEBAR_ENTRY_FAMILY,
  detectHostLocale,
  mountSidebarEntry,
  observeHostLocale,
  type HostLocale,
} from '@huaqiu/dsh-sidebar-entry'
import { MarketPanel } from './app'
import { copyFor } from './locales'

/** Minimal structural client context — declared, never imported. */
export interface ClientContext {
  effect?(fn: () => (() => void) | void, label?: string): void
}

export const inject: string[] = []

const PLUGIN_ID = 'huaqiu-plugin-market'

/** Stable attributes identifying the injected row (idempotency + tests). */
export const ENTRY_ATTRIBUTE = 'data-hqpm-entry'
export const ENTRY_SELECTOR = `[${ENTRY_ATTRIBUTE}]`

const PANEL_ATTRIBUTE = 'data-hqpm-panel'

const ENTRY_CSS: Record<string, string> = {
  entry: 'hqpm-sidebar-entry',
  entryIcon: 'hqpm-sidebar-entry__icon',
  entryLabel: 'hqpm-sidebar-entry__label',
}

/** The sidebar glyph: a shop-front outline, 16px like the shell's nav icons. */
export const ENTRY_ICON = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.2 6.2h11.6"/><path d="M3 6.2v6.6a.9.9 0 0 0 .9.9h8.2a.9.9 0 0 0 .9-.9V6.2"/><path d="M2 6.2 3.4 2.9h9.2L14 6.2"/><path d="M6.4 10.4h3.2"/></svg>`

/**
 * Row + panel styles.
 *
 * Every colour is a `--dsw-alias-*` token with a sane fallback, so the panel
 * follows the shell's light and dark themes instead of pinning a palette of its
 * own.
 */
const STYLE_ID = 'hqpm-style'

const STYLE_TEXT = `
.hqpm-sidebar-entry {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: var(--dsh-sidebar-label-gap, 6px);
  width: 100%;
  margin: 0;
  min-height: 32px;
  padding: 5px calc(var(--dsh-sidebar-row-padding, 12px) - var(--dsh-sidebar-paint-inset, 3px));
  background: transparent;
  background-clip: padding-box;
  border: none;
  border-inline: var(--dsh-sidebar-paint-inset, 3px) solid transparent;
  border-radius: var(--dsw-radius-md, 12px);
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
  font: inherit;
  line-height: 22px;
  text-align: left;
  white-space: nowrap;
}
.hqpm-sidebar-entry:hover,
.hqpm-sidebar-entry[data-active] {
  background: var(--dsw-alias-interactive-bg-hover);
}
.hqpm-sidebar-entry:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary);
  outline-offset: -2px;
}
.hqpm-sidebar-entry__icon { display: inline-flex; align-items: center; justify-content: center; flex: none; }
.hqpm-sidebar-entry__icon svg { display: block; width: 16px; height: 16px; }
.hqpm-sidebar-entry__label { min-width: 0; overflow: hidden; text-overflow: ellipsis; flex: 1; }
[data-sidebar-collapsed] .hqpm-sidebar-entry {
  justify-content: center; width: 36px; height: 36px; margin: 0; padding: 0; border-inline: 0;
}
[data-sidebar-collapsed] .hqpm-sidebar-entry__label { display: none; }

[${PANEL_ATTRIBUTE}] {
  position: fixed;
  inset: 0;
  z-index: 900;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: color-mix(in srgb, var(--dsw-alias-bg-base, #000) 55%, transparent);
}
.hqpm-root {
  display: flex;
  flex-direction: column;
  width: min(960px, 100%);
  height: min(720px, 100%);
  overflow: hidden;
  border: 1px solid var(--dsw-alias-line-border, rgba(128,128,128,.35));
  border-radius: var(--dsw-radius-lg, 16px);
  background: var(--dsw-alias-bg-layer-1, #1b1b1f);
  color: var(--dsw-alias-label-primary, #f2f2f2);
  font: 13px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
}
.hqpm-header {
  display: flex; align-items: center; gap: 12px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--dsw-alias-line-border, rgba(128,128,128,.35));
}
.hqpm-header__title { font-weight: 600; font-size: 14px; }
.hqpm-tabs { display: flex; gap: 4px; margin-inline-start: 8px; flex: 1; }
.hqpm-tab {
  padding: 4px 10px; border: none; border-radius: 8px; background: transparent;
  color: var(--dsw-alias-label-secondary, #a8a8b3); cursor: pointer; font: inherit;
}
.hqpm-tab--active { background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.18)); color: var(--dsw-alias-label-primary, #f2f2f2); }
.hqpm-toolbar { display: flex; align-items: center; gap: 12px; padding: 10px 16px; }
.hqpm-input {
  flex: 1; padding: 6px 10px; border-radius: 8px; font: inherit;
  border: 1px solid var(--dsw-alias-line-border, rgba(128,128,128,.35));
  background: var(--dsw-alias-bg-layer-2, #232329); color: inherit;
}
.hqpm-status { color: var(--dsw-alias-label-secondary, #a8a8b3); font-size: 11px; }
.hqpm-content { flex: 1; overflow: auto; padding: 0 16px 16px; }
.hqpm-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.hqpm-card {
  display: flex; align-items: center; gap: 10px;
  padding: 10px 12px; border-radius: 10px;
  border: 1px solid var(--dsw-alias-line-border, rgba(128,128,128,.28));
}
.hqpm-card__main {
  flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px;
  border: none; background: transparent; color: inherit; cursor: pointer; text-align: start; font: inherit;
}
.hqpm-card__title { font-weight: 600; }
.hqpm-card__name { color: var(--dsw-alias-label-secondary, #a8a8b3); font-size: 11px; }
.hqpm-card__desc {
  color: var(--dsw-alias-label-secondary, #a8a8b3);
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.hqpm-card__meta { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 4px; }
.hqpm-card__actions { display: flex; gap: 6px; flex: none; }
.hqpm-chip {
  padding: 1px 7px; border-radius: 999px; font-size: 11px;
  background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.18));
  color: var(--dsw-alias-label-secondary, #a8a8b3);
}
.hqpm-chip--installed { color: var(--dsw-alias-state-business-primary, #3b82f6); }
.hqpm-chip--update_available { color: var(--dsw-alias-state-warning-primary, #d97706); }
.hqpm-chip--incompatible { color: var(--dsw-alias-state-error-primary, #dc2626); }
.hqpm-chip--submitted, .hqpm-chip--under_review { color: var(--dsw-alias-state-warning-primary, #d97706); }
.hqpm-chip--approved { color: var(--dsw-alias-state-business-primary, #3b82f6); }
.hqpm-chip--rejected { color: var(--dsw-alias-state-error-primary, #dc2626); }
.hqpm-button {
  padding: 5px 12px; border-radius: 8px; cursor: pointer; font: inherit;
  border: 1px solid var(--dsw-alias-state-business-primary, #3b82f6);
  background: var(--dsw-alias-state-business-primary, #3b82f6);
  color: #fff;
}
.hqpm-button--ghost {
  border-color: var(--dsw-alias-line-border, rgba(128,128,128,.35));
  background: transparent; color: inherit;
}
.hqpm-button:disabled { opacity: .45; cursor: default; }
.hqpm-muted { color: var(--dsw-alias-label-secondary, #a8a8b3); }
.hqpm-error { color: var(--dsw-alias-state-error-primary, #dc2626); }
.hqpm-notice { color: var(--dsw-alias-state-warning-primary, #d97706); }
.hqpm-label { font-weight: 600; margin: 14px 0 6px; }
.hqpm-detail__head { display: flex; align-items: center; gap: 10px; padding: 12px 0; }
.hqpm-detail__title { margin: 6px 0 2px; font-size: 18px; }
.hqpm-versions { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.hqpm-version {
  display: flex; align-items: center; gap: 12px;
  padding: 6px 10px; border-radius: 8px;
  border: 1px solid var(--dsw-alias-line-border, rgba(128,128,128,.28));
}
.hqpm-submission { margin-top: 16px; }
.hqpm-scrim { position: fixed; inset: 0; z-index: 950; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,.5); }
.hqpm-dialog {
  width: min(640px, 100%); max-height: 80vh; display: flex; flex-direction: column;
  border-radius: 14px; border: 1px solid var(--dsw-alias-line-border, rgba(128,128,128,.35));
  background: var(--dsw-alias-bg-layer-1, #1b1b1f); color: var(--dsw-alias-label-primary, #f2f2f2);
}
.hqpm-dialog__header { padding: 14px 16px; font-weight: 600; border-bottom: 1px solid var(--dsw-alias-line-border, rgba(128,128,128,.35)); }
.hqpm-dialog__body { padding: 14px 16px; overflow: auto; }
.hqpm-dialog__footer { display: flex; justify-content: flex-end; gap: 8px; padding: 12px 16px; border-top: 1px solid var(--dsw-alias-line-border, rgba(128,128,128,.35)); }
.hqpm-filelist { list-style: none; margin: 0; padding: 0; max-height: 160px; overflow: auto; font-family: ui-monospace, monospace; font-size: 11px; }
.hqpm-warnings { margin: 8px 0; padding-inline-start: 18px; color: var(--dsw-alias-state-warning-primary, #d97706); }
.hqpm-field { display: flex; flex-direction: column; gap: 4px; margin-top: 12px; }
.hqpm-field select, .hqpm-field textarea {
  padding: 6px 8px; border-radius: 8px; font: inherit; color: inherit;
  border: 1px solid var(--dsw-alias-line-border, rgba(128,128,128,.35));
  background: var(--dsw-alias-bg-layer-2, #232329);
}
`

function ensureStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID) !== null) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = STYLE_TEXT
  document.head.appendChild(style)
}

/** The open/close state of the panel, shared by the row and the disposer. */
interface PanelMount {
  open(): void
  close(): void
  isOpen(): boolean
}

function createPanelMount(language: () => HostLocale | undefined): PanelMount {
  let container: HTMLElement | null = null
  let root: Root | null = null

  const close = (): void => {
    if (root !== null) {
      root.unmount()
      root = null
    }
    if (container !== null) {
      container.remove()
      container = null
    }
  }

  return {
    open() {
      if (container !== null) return
      ensureStyles()
      container = document.createElement('div')
      container.setAttribute(PANEL_ATTRIBUTE, '')
      document.body.appendChild(container)
      root = createRoot(container)
      // The panel reads its copy once per open: a language change while the
      // panel is open closes and reopens it through the row's own refresh,
      // which keeps the component tree free of locale plumbing.
      root.render(createElement(MarketPanel, { copy: copyFor(language() ?? 'zh'), onClose: close }))
    },
    close,
    isOpen: () => container !== null,
  }
}

/**
 * Client plugin body.
 *
 * @param ctx - the client runtime context.
 * @returns a disposer that removes the row, the panel and the subscriptions.
 */
export function apply(_ctx: ClientContext): () => void {
  if (typeof document === 'undefined') return () => {}

  ensureStyles()

  let language: HostLocale | undefined = detectHostLocale()
  const refreshListeners = new Set<() => void>()
  const unsubscribeLocale = observeHostLocale((next) => {
    language = next
    for (const listener of [...refreshListeners]) {
      try {
        listener()
      } catch {
        // One bad subscriber must not strand the rest.
      }
    }
  })

  const mount = createPanelMount(() => language)
  const openPanel = (): void => {
    if (mount.isOpen()) mount.close()
    else mount.open()
  }

  const disposeEntry = mountSidebarEntry({
    rowAttribute: ENTRY_ATTRIBUTE,
    rowSelector: ENTRY_SELECTOR,
    plugin: PLUGIN_ID,
    icon: ENTRY_ICON,
    css: ENTRY_CSS,
    label: () => copyFor(language ?? 'zh').entryLabel,
    tooltip: () => copyFor(language ?? 'zh').entryTooltip,
    refresh: {
      subscribe(listener: () => void) {
        refreshListeners.add(listener)
        return () => {
          refreshListeners.delete(listener)
        }
      },
    },
    onToggle: openPanel,
    position: 'after',
    familySelectors: HUAQIU_SIDEBAR_ENTRY_FAMILY,
  })

  return () => {
    unsubscribeLocale()
    try {
      disposeEntry()
    } catch {
      // Best-effort teardown of an injected row.
    }
    mount.close()
  }
}

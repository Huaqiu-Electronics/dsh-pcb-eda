/**
 * Host palette sensing + explicit override for the ECAD canvas theme.
 *
 * `@huaqiu/ecad-renderer` takes an explicit `theme: "light" | "dark"`; its
 * canvas commands bake the colours in at paint time, so CSS variables alone
 * cannot switch the schematic/PCB drawing. DSH publishes its resolved palette
 * on `body[data-ds-dark-theme]` (see `@huaqiu/dsh-auth/src/client/ui-env.ts`).
 * `prefers-color-scheme` is deliberately not consulted: DSH resolves `system`
 * itself, so an OS-dark / DSH-light combination would otherwise misdetect.
 *
 * The document-header toggle stores an explicit override in `localStorage`.
 * Without an override the canvas follows the host palette; once set it stays
 * stable across host theme flips until the user chooses "follow host" again.
 */
import { useSyncExternalStore } from 'react'

export type EcadThemeMode = 'light' | 'dark'

const DARK_ATTRIBUTE = 'data-ds-dark-theme'
/** Loopback port changes per launch, but localStorage still belongs to that origin. */
const OVERRIDE_KEY = 'dsh:ecad-canvas-theme'

function isDarkDocument(): boolean {
  if (typeof document === 'undefined') return false
  if (document.body?.hasAttribute(DARK_ATTRIBUTE)) return true
  const root = document.documentElement
  if (!root) return false
  const dataTheme = root.getAttribute('data-theme')
  if (dataTheme !== null) return dataTheme.toLowerCase() === 'dark'
  return root.classList.contains('dark')
}

function readOverride(): EcadThemeMode | undefined {
  if (typeof localStorage === 'undefined') return undefined
  try {
    const value = localStorage.getItem(OVERRIDE_KEY)
    return value === 'light' || value === 'dark' ? value : undefined
  } catch {
    return undefined
  }
}

let override: EcadThemeMode | undefined = readOverride()
let cached: EcadThemeMode = override ?? (isDarkDocument() ? 'dark' : 'light')
const listeners = new Set<() => void>()
let observer: MutationObserver | null = null

function effective(): EcadThemeMode {
  return override ?? (isDarkDocument() ? 'dark' : 'light')
}

function notify(): void {
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch {
      /* one crashing subscriber must not strand the rest on a stale snapshot */
    }
  }
}

function sync(): void {
  const next: EcadThemeMode = effective()
  if (next === cached) return
  cached = next
  notify()
}

function subscribe(callback: () => void): () => void {
  if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined' && !observer) {
    observer = new MutationObserver(sync)
    if (document.body) {
      observer.observe(document.body, { attributes: true, attributeFilter: [DARK_ATTRIBUTE] })
    }
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class'],
    })
  }
  listeners.add(callback)
  sync()
  return () => {
    listeners.delete(callback)
  }
}

const getSnapshot = (): EcadThemeMode => cached
const getOverrideSnapshot = (): EcadThemeMode | undefined => override

/** Synchronous read of the resolved canvas theme, for non-React callers. */
export function getEcadThemeMode(): EcadThemeMode {
  return cached
}

/**
 * Subscribe to resolved canvas theme changes for non-React callers (for example
 * the Three.js viewport). The subscription installs the DOM observer on first
 * use and returns an unsubscribe function.
 */
export function subscribeEcadThemeMode(listener: () => void): () => void {
  return subscribe(listener)
}

/** The active manual override, or `undefined` when following the host palette. */
export function getEcadThemeOverride(): EcadThemeMode | undefined {
  return override
}

/** Set/clear the manual override; `undefined` restores host-palette tracking. */
export function setEcadThemeOverride(mode: EcadThemeMode | undefined): void {
  override = mode
  if (typeof localStorage !== 'undefined') {
    try {
      if (mode === undefined) localStorage.removeItem(OVERRIDE_KEY)
      else localStorage.setItem(OVERRIDE_KEY, mode)
    } catch {
      /* storage may be blocked; the in-memory override still works */
    }
  }
  sync()
  // The effective mode may be unchanged (e.g. dark override -> dark host),
  // but subscribers to the override itself still need to see the new value.
  notify()
}

/** Flip the effective canvas palette and pin it as an explicit override. */
export function toggleEcadThemeMode(): void {
  setEcadThemeOverride(cached === 'dark' ? 'light' : 'dark')
}

/** Re-read the DOM manually (useful in tests that toggle `data-ds-dark-theme`). */
export function syncEcadThemeMode(): void {
  sync()
}

/** `"dark"` while DSH renders its dark palette (or dark is pinned), `"light"` otherwise. */
export function useEcadThemeMode(): EcadThemeMode {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** Reactive view of the override itself, for the "follow host" reset control. */
export function useEcadThemeOverride(): EcadThemeMode | undefined {
  return useSyncExternalStore(subscribe, getOverrideSnapshot, getOverrideSnapshot)
}

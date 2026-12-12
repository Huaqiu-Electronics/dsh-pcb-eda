/**
 * Locale facade for the engineering workbench.
 *
 * User-visible copy lives in {@link ./locales.ts} as flat `{name}` templates
 * keyed by a semantic `CopyKey`, in the same zh-source/en-checked shape as the
 * other bilingual DSH packages. `t` reads the active dictionary at call time;
 * DSH switches `<html lang>` and every slot outlet re-renders, so a locale
 * change reaches panels, tab chips and host strings without restarting.
 *
 * Reads are deliberately functions, never captured constants: a value read
 * once would keep the language it was read in. Node-side modules use
 * {@link translateFor} with the locale from the request's `Accept-Language`;
 * browser modules use {@link t} / {@link currentLocale}.
 *
 * Text that originates in the host or a vendor is not ours. Such strings go
 * through {@link translateMessage}, which translates only exact matches against
 * our own zh_CN dictionary and passes everything else through unchanged.
 */

import { en, enRail, zh, type CopyKey } from './locales'

export type { CopyKey }
export type Locale = 'zh_CN' | 'en'

export const DEFAULT_LOCALE: Locale = 'zh_CN'

/** Reverse lookup for the few host messages that are verbatim copies of ours. */
const SOURCE_TO_KEY: ReadonlyMap<string, CopyKey> = new Map(
  (Object.keys(zh) as CopyKey[]).map(key => [zh[key], key]),
)

function interpolate(template: string, params?: Record<string, unknown>): string {
  return template.replace(/\{([A-Za-z][\w.-]*)\}/gu, (match, name: string) => {
    const value = params?.[name]
    return value === undefined ? match : String(value)
  })
}

/** Translate one semantic key into the requested locale. */
export function translateFor(locale: Locale, key: CopyKey, params?: Record<string, unknown>): string {
  return interpolate(locale === 'en' ? en[key] : zh[key], params)
}

/** Translate one semantic key into the active UI locale. */
export function t(key: CopyKey, params?: Record<string, unknown>): string {
  return translateFor(currentLocale(), key, params)
}

/**
 * Translate text that came back from the host or a vendor. Only sentences we
 * own are known to the reverse map; anything else is returned verbatim.
 */
export function translateMessage(message: string, params?: Record<string, unknown>): string {
  const key = SOURCE_TO_KEY.get(message)
  return key === undefined ? interpolate(message, params) : t(key, params)
}

/** Rail chip text: short in English, the original label in zh_CN. */
export function railLabel(key: CopyKey): string {
  return currentLocale() === 'en' ? (enRail[key] ?? t(key)) : t(key)
}

/** Resolve a raw language tag (`en-US`, `zh-CN`, …) to one of our two locales. */
export function localeOf(value: string | undefined): Locale {
  return value?.toLowerCase().startsWith('en') === true ? 'en' : DEFAULT_LOCALE
}

/** Locale from an `Accept-Language` header, honouring q-values in order. */
export function localeFromHeader(value: string | undefined | null): Locale {
  if (value === undefined || value === null) return DEFAULT_LOCALE
  const ordered = value.split(',').map(part => part.trim().split(';q=')[0] ?? '').filter(Boolean)
  return ordered.find(lang => lang.toLowerCase().startsWith('en')) !== undefined ? 'en' : DEFAULT_LOCALE
}

/** The active UI locale. `<html lang>` is the single source of truth. */
export function currentLocale(): Locale {
  if (typeof document === 'undefined' || typeof document.documentElement === 'undefined') return DEFAULT_LOCALE
  return localeOf(document.documentElement.lang)
}

/** Locale tag suitable for `Intl` formatters and page titles. */
export function intlLocale(): string {
  return currentLocale() === 'en' ? 'en-US' : 'zh-CN'
}

/** `Accept-Language` header value for browser → host requests. */
export function acceptLanguage(): string {
  return currentLocale() === 'en' ? 'en' : 'zh_CN'
}

type Listener = () => void
const listeners = new Set<Listener>()
let observing = false

function notify(): void {
  for (const listener of [...listeners]) listener()
}

function observeDocument(): void {
  if (observing || typeof document === 'undefined' || typeof MutationObserver === 'undefined') return
  observing = true
  const observer = new MutationObserver(notify)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
}

/** Subscribe to `<html lang>` changes. Used by React's `useSyncExternalStore`. */
export function subscribeLocale(listener: Listener): () => void {
  listeners.add(listener)
  observeDocument()
  return () => { listeners.delete(listener) }
}

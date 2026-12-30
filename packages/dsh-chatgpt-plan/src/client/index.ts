/**
 * `@huaqiu/dsh-chatgpt-plan` — browser half.
 *
 * Contributes:
 *   1. a `ChatGPT` row to the DSH settings page (`settings.section` plus its
 *      keyed `settings.section.icon` glyph), rendering the plugin's
 *      `ChatgptPlanSection` over the same-origin host routes;
 *   2. a composer dock entry (`conversation.input.dock`) that shows the active
 *      billing path while the current session's selected model provider is the
 *      dedicated `openai-chatgpt-plan` route, and renders nothing otherwise.
 *
 * The browser never holds credentials or talks to OpenAI directly: it only
 * calls the plugin's node routes and reads the shared client model-selection
 * store when the client provides it.
 */
import { createElement } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { ChatgptPlanBillingIndicator, type ModelSelectionStoreLike } from './BillingIndicator.js'
import { ChatgptPlanSection, type ChatgptPlanTranslate } from './ChatgptPlanSection.js'
import { ChatgptPlanSectionIcon } from './SectionIcon.js'
import { en, zh, type ChatgptPlanKey } from './locales.js'
import { createHttpTransport } from './transport.js'

export const inject = ['slots', 'locale'] as const

export const CHATGPT_PLAN_NS = 'chatgpt-plan.huaqiu'
export const CHATGPT_PLAN_SECTION_ID = 'huaqiu-chatgpt-plan'
export const CHATGPT_PLAN_BILLING_SLOT_ID = 'chatgpt-plan-billing'

export { ChatgptPlanSection } from './ChatgptPlanSection.js'
export type { ChatgptPlanSectionProps, ChatgptPlanTranslate } from './ChatgptPlanSection.js'
export { ChatgptPlanBillingIndicator } from './BillingIndicator.js'
export type { ChatgptPlanBillingIndicatorProps, ModelSelectionStoreLike } from './BillingIndicator.js'
export { ChatgptPlanSectionIcon } from './SectionIcon.js'
export { createHttpTransport } from './transport.js'
export type { PlanTransport } from './transport.js'
export { en, zh } from './locales.js'
export type { ChatgptPlanKey } from './locales.js'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'chatgpt-plan.huaqiu': ChatgptPlanKey
  }
}

/**
 * Minimal structural client context (the DSH client runtime provides these
 * faces). Declared structurally, never imported, so the package stays
 * independently installable and tolerates a client without the optional
 * model-directory service.
 */
export interface ClientContext {
  slots?: {
    inject(key: string, callback: () => () => void): () => void
    register(spec: {
      name: string
      id?: string
      order?: number
      label?: () => string
      locale?: string
      inject?: (sessionId: string) => Record<string, unknown>
    }, component: unknown): () => void
  }
  locale?: {
    register(namespace: string, dictionaries: unknown): unknown
    bind(namespace: string): (key: string, vars?: Record<string, string | number>) => string
  }
  effect?(fn: () => (() => void) | void, label?: string): void
  modelDirectories?: {
    directoryFor?(sessionId: string): { store?: ModelSelectionStoreLike } | undefined
  }
}

function interpolate(text: string, vars?: Record<string, string | number>): string {
  if (vars === undefined) return text
  return text.replace(/\{(\w+)\}/g, (match, name: string) => name in vars ? String(vars[name]) : match)
}

function modelStoreFor(ctx: ClientContext, sessionId: string): ModelSelectionStoreLike | undefined {
  try {
    const directories = ctx.modelDirectories
    if (directories === undefined || typeof directories.directoryFor !== 'function') return undefined
    const store = directories.directoryFor(sessionId)?.store
    if (store === undefined || typeof store.getSnapshot !== 'function' || typeof store.subscribe !== 'function') {
      return undefined
    }
    return store
  } catch {
    // Subagent sessions and unknown session ids have no shared directory;
    // the indicator simply stays hidden there.
    return undefined
  }
}

/** Install the Settings section, its icon, and the composer billing indicator. */
export function apply(ctx: ClientContext): void {
  ctx.effect?.(() => { ctx.locale?.register(CHATGPT_PLAN_NS, { zh, en }) }, 'chatgpt plan: dictionaries')
  const t: ChatgptPlanTranslate = (key, vars) => {
    const bound = ctx.locale?.bind(CHATGPT_PLAN_NS)
    const raw = bound !== undefined ? bound(key) : key
    return interpolate(raw, vars)
  }
  const transport = createHttpTransport()
  const slots = ctx.slots
  if (!slots) return

  slots.inject('settings.section', () => slots.register({
    name: 'settings.section',
    id: CHATGPT_PLAN_SECTION_ID,
    order: 88,
    label: () => t('nav'),
    locale: CHATGPT_PLAN_NS,
  }, () => createElement(ChatgptPlanSection, { t, transport })))

  slots.inject('settings.section.icon', () => slots.register({
    name: 'settings.section.icon',
    id: CHATGPT_PLAN_SECTION_ID,
  }, ChatgptPlanSectionIcon))

  slots.inject('conversation.input.dock', () => slots.register({
    name: 'conversation.input.dock',
    id: CHATGPT_PLAN_BILLING_SLOT_ID,
    order: 6,
    locale: CHATGPT_PLAN_NS,
    inject: (sessionId: string) => ({ sessionId, store: modelStoreFor(ctx, sessionId) }),
  }, (props: {
    sessionId?: string
    store?: ModelSelectionStoreLike
    t?: ChatgptPlanTranslate
  }) => createElement(ChatgptPlanBillingIndicator, {
    t: props.t ?? t,
    transport,
    sessionId: props.sessionId,
    store: props.store,
  })))
}

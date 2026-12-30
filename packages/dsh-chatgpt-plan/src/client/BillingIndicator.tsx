/**
 * Composer dock billing-path indicator.
 *
 * Renders only while the active session's selected model provider is the
 * dedicated `openai-chatgpt-plan` route; any other model selection (Huaqiu
 * gateway, ordinary API key, BYOK) renders nothing and is left untouched. The
 * account label comes from the same safe host status the Settings section
 * uses, so a signed-out or unavailable account is stated explicitly instead of
 * silently implying another billing route.
 */
import {
  createElement,
  useEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactElement,
} from 'react'
import { CHATGPT_PLAN_PROVIDER_ID, type PlanStatus } from '../types.js'
import type { ChatgptPlanTranslate } from './ChatgptPlanSection.js'
import type { PlanTransport } from './transport.js'

/** Structural view of the shared per-session model selection store. */
export interface ModelSelectionStoreLike {
  getSnapshot(): { readonly current?: { readonly provider?: string; readonly model?: string } | null }
  subscribe(listener: () => void): () => void
}

export interface ChatgptPlanBillingIndicatorProps {
  t: ChatgptPlanTranslate
  transport: PlanTransport
  /** Session the dock occurrence belongs to; informational only. */
  sessionId?: string
  /** Shared session model-selection store, when the client provides it. */
  store?: ModelSelectionStoreLike
}

const DOCK_SEAT: CSSProperties = {
  boxSizing: 'border-box',
  flex: 'none',
  display: 'flex',
  justifyContent: 'flex-start',
  minWidth: 0,
  width: 'calc(100% - var(--dsh-composer-side-clearance, 16px) * 2)',
  maxWidth: 'var(--dsh-composer-card-max-width, 100%)',
  margin: '0 auto',
}

const ROOT: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  maxWidth: '100%',
  padding: '3px 10px',
  borderRadius: 999,
  boxSizing: 'border-box',
  fontSize: 12,
  lineHeight: '18px',
  color: 'var(--dsw-alias-label-secondary)',
  background: 'color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent)',
  borderWidth: 1,
  borderStyle: 'solid',
  borderColor: 'color-mix(in srgb, var(--dsw-alias-label-primary) 14%, transparent)',
}

const ROOT_WARN: CSSProperties = {
  ...ROOT,
  borderColor: 'color-mix(in srgb, var(--dsw-alias-state-warning-primary) 45%, transparent)',
}

const DOT: CSSProperties = {
  width: 6,
  height: 6,
  borderRadius: '50%',
  flex: '0 0 auto',
  background: 'var(--dsw-alias-state-success, #34c759)',
}

const DOT_WARN: CSSProperties = {
  ...DOT,
  background: 'var(--dsw-alias-state-warning-primary)',
}

const noopSubscribe = (): (() => void) => () => {}
const NO_PROVIDER: string | null = null

function providerOf(store: ModelSelectionStoreLike | undefined): string | null {
  if (store === undefined) return null
  try {
    return store.getSnapshot().current?.provider ?? null
  } catch {
    return null
  }
}

/** Composer dock entry showing the active ChatGPT plan billing path. */
export function ChatgptPlanBillingIndicator(props: ChatgptPlanBillingIndicatorProps): ReactElement | null {
  const { t, transport, store } = props
  const provider = useSyncExternalStore(
    store === undefined ? noopSubscribe : (listener) => store.subscribe(listener),
    () => providerOf(store),
    () => NO_PROVIDER,
  )
  const [status, setStatus] = useState<PlanStatus | null>(null)

  useEffect(() => {
    if (provider !== CHATGPT_PLAN_PROVIDER_ID) {
      setStatus(null)
      return
    }
    let alive = true
    void transport.status().then((res) => {
      if (!alive) return
      setStatus(res.ok && res.capability === 'available' ? res.status : null)
    })
    return () => { alive = false }
  }, [provider, transport])

  if (provider !== CHATGPT_PLAN_PROVIDER_ID) return null

  const selected = status?.selected
  const accountLabel = selected?.email ?? selected?.label
  const unavailable = status === null
    || selected === undefined
    || selected.state === 'signed-out'
    || selected.state === 'plan-disabled'
    || !selected.tokensPresent
  const stateNote = selected === undefined
    ? null
    : selected.state === 'limit'
      ? t('stateLimit')
      : selected.state === 'reauth-required'
        ? t('stateReauth')
        : selected.state === 'signed-out' || selected.state === 'plan-disabled'
          ? t('billingUnavailable')
          : null
  const text = unavailable
    ? `${t('billingPath')}: ${t('billingPlan')} · ${t('billingUnavailable')}`
    : `${t('billingPath')}: ${t('billingPlan')}${accountLabel === undefined ? '' : ` · ${accountLabel}`}${stateNote === null ? '' : ` · ${stateNote}`}`

  return createElement('div', { style: DOCK_SEAT, 'data-chatgpt-plan-billing': 'true' }, [
    createElement('span', {
      key: 'chip',
      style: unavailable ? ROOT_WARN : ROOT,
      title: text,
      'aria-label': `${t('billingAria')}${accountLabel === undefined ? '' : ` (${accountLabel})`}`,
    }, [
      createElement('span', { key: 'dot', style: unavailable ? DOT_WARN : DOT, 'aria-hidden': true }),
      createElement('span', { key: 'text' }, text),
    ]),
  ])
}

/**
 * Settings → ChatGPT section.
 *
 * Renders only safe host projections: capability availability, saved account
 * labels/emails and grant state, pending sign-in, one-time billing explanation,
 * and the official usage/settings links. Every action is an explicit host
 * capability call over the plugin's same-origin routes; the section never
 * accepts passwords, tokens, or callback URLs, and never falls back to another
 * billing route.
 */
import {
  createElement,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from 'react'
import type {
  PlanAccountState,
  PlanAccountStatus,
  PlanErrorEnvelope,
  PlanStatus,
} from '../types.js'
import type { ChatgptPlanKey } from './locales.js'
import type { PlanTransport } from './transport.js'

export type ChatgptPlanTranslate = (key: ChatgptPlanKey, vars?: Record<string, string | number>) => string

export interface ChatgptPlanSectionProps {
  t: ChatgptPlanTranslate
  transport: PlanTransport
  /** Poll interval while a browser sign-in is pending; tests shorten it. */
  pollIntervalMs?: number
}

type View =
  | { kind: 'loading' }
  | { kind: 'available'; status: PlanStatus }
  | { kind: 'missing' }
  | { kind: 'error'; error: PlanErrorEnvelope }

const ROOT: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 16,
  maxWidth: 760,
  padding: '8px 4px 24px',
  color: 'var(--dsw-alias-label-primary)',
  fontSize: 13,
  lineHeight: 1.55,
  boxSizing: 'border-box',
}

const TITLE: CSSProperties = {
  margin: 0,
  fontSize: 18,
  fontWeight: 600,
  color: 'var(--dsw-alias-label-primary)',
}

const INTRO: CSSProperties = {
  margin: 0,
  color: 'var(--dsw-alias-label-secondary)',
  fontSize: 13,
}

const CARD: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
  padding: '12px 14px',
  borderRadius: 10,
  borderWidth: 1,
  borderStyle: 'solid',
  borderColor: 'var(--dsw-alias-border-l2)',
  background: 'var(--dsw-alias-bg-layer-1)',
  boxSizing: 'border-box',
}

const NOTICE: CSSProperties = {
  ...CARD,
  background: 'color-mix(in srgb, var(--dsw-alias-label-primary) 4%, transparent)',
  color: 'var(--dsw-alias-label-secondary)',
}

const ERROR_NOTICE: CSSProperties = {
  ...CARD,
  borderColor: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent)',
  background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent)',
  color: 'var(--dsw-alias-state-error-primary)',
}

const WARN_NOTICE: CSSProperties = {
  ...CARD,
  borderColor: 'color-mix(in srgb, var(--dsw-alias-state-warning-primary) 45%, transparent)',
  background: 'color-mix(in srgb, var(--dsw-alias-state-warning-primary) 8%, transparent)',
}

const EXPLANATION: CSSProperties = {
  ...CARD,
  borderColor: 'color-mix(in srgb, var(--dsw-alias-accent-primary) 45%, transparent)',
  background: 'color-mix(in srgb, var(--dsw-alias-accent-primary) 6%, transparent)',
}

const ROW: CSSProperties = {
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'space-between',
  gap: 12,
  flexWrap: 'wrap',
}

const STACK: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  minWidth: 0,
}

const NAME: CSSProperties = {
  fontWeight: 600,
  color: 'var(--dsw-alias-label-primary)',
  overflowWrap: 'anywhere',
}

const META: CSSProperties = {
  fontSize: 12,
  color: 'var(--dsw-alias-label-tertiary)',
  overflowWrap: 'anywhere',
}

const BADGE: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  padding: '1px 8px',
  borderRadius: 999,
  fontSize: 11,
  lineHeight: '18px',
  color: 'var(--dsw-alias-label-secondary)',
  background: 'color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent)',
  borderWidth: 1,
  borderStyle: 'solid',
  borderColor: 'color-mix(in srgb, var(--dsw-alias-label-primary) 14%, transparent)',
  whiteSpace: 'nowrap',
}

const BADGE_WARN: CSSProperties = {
  ...BADGE,
  color: 'var(--dsw-alias-state-warning-primary)',
  borderColor: 'color-mix(in srgb, var(--dsw-alias-state-warning-primary) 45%, transparent)',
}

const BADGE_ERROR: CSSProperties = {
  ...BADGE,
  color: 'var(--dsw-alias-state-error-primary)',
  borderColor: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent)',
}

const ACTIONS: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexWrap: 'wrap',
}

const LINK: CSSProperties = {
  color: 'var(--dsw-alias-link, var(--dsw-alias-accent-primary))',
  textDecoration: 'none',
  fontSize: 12,
}

const NOTICE_TITLE: CSSProperties = {
  fontWeight: 600,
  color: 'var(--dsw-alias-label-primary)',
}

const SMALL_TEXT: CSSProperties = {
  margin: 0,
  fontSize: 12,
  color: 'var(--dsw-alias-label-secondary)',
}

function buttonStyle(variant: 'primary' | 'secondary' | 'danger'): CSSProperties {
  if (variant === 'primary') {
    return {
      padding: '5px 12px',
      borderRadius: 8,
      borderWidth: 1,
      borderStyle: 'solid',
      borderColor: 'transparent',
      background: 'var(--dsw-alias-button-primary-fill, var(--dsw-alias-accent-primary, #617c90))',
      color: 'var(--dsw-alias-brand-primary-invert, #ffffff)',
      fontFamily: 'inherit',
      fontSize: 12,
      fontWeight: 500,
      cursor: 'pointer',
    }
  }
  return {
    padding: '5px 12px',
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--dsw-alias-border-l2)',
    background: 'transparent',
    color: variant === 'danger' ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-primary)',
    fontFamily: 'inherit',
    fontSize: 12,
    cursor: 'pointer',
  }
}

interface ActionButtonProps {
  label: string
  onClick: () => void
  variant?: 'primary' | 'secondary' | 'danger'
  disabled?: boolean
  title?: string
}

function ActionButton(props: ActionButtonProps): ReactElement {
  const variant = props.variant ?? 'secondary'
  return createElement('button', {
    type: 'button',
    style: {
      ...buttonStyle(variant),
      ...props.disabled === true ? { opacity: 0.55, cursor: 'default' } : {},
    },
    disabled: props.disabled === true,
    title: props.title,
    onClick: props.onClick,
  }, props.label)
}

function stateKey(state: PlanAccountState): ChatgptPlanKey {
  switch (state) {
    case 'connected': return 'stateConnected'
    case 'plan-disabled': return 'statePlanDisabled'
    case 'reauth-required': return 'stateReauth'
    case 'limit': return 'stateLimit'
    case 'signed-out': return 'stateSignedOut'
  }
}

function stateBadgeStyle(state: PlanAccountState): CSSProperties {
  switch (state) {
    case 'connected': return BADGE
    case 'limit':
    case 'plan-disabled': return BADGE_WARN
    case 'reauth-required': return BADGE_ERROR
    case 'signed-out': return BADGE
  }
}

function errorText(t: ChatgptPlanTranslate, error: PlanErrorEnvelope): string {
  switch (error.code) {
    case 'PLAN_NOT_ELIGIBLE': return t('errorNotEligible')
    case 'PLAN_LIMIT_REACHED': return t('errorLimit')
    case 'PLAN_REAUTH_REQUIRED':
    case 'PLAN_SIGN_IN_REQUIRED': return t('errorReauth')
    case 'PLAN_NOT_ENABLED': return t('errorNotEnabled')
    case 'PLAN_MODELS_UNAVAILABLE': return t('errorModels')
    case 'TRANSPORT': return t('errorTransport')
    default: return error.message.length > 0 ? error.message : t('errorGeneric')
  }
}

/** Settings → ChatGPT section component. */
export function ChatgptPlanSection(props: ChatgptPlanSectionProps): ReactElement {
  const { t, transport, pollIntervalMs = 1500 } = props
  const [view, setView] = useState<View>({ kind: 'loading' })
  const [busy, setBusy] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const load = useCallback(async (): Promise<void> => {
    const res = await transport.status()
    if (!mounted.current) return
    if (res.ok && res.capability === 'available') {
      setView({ kind: 'available', status: res.status })
    } else if (res.ok) {
      setView({ kind: 'missing' })
    } else {
      setView({ kind: 'error', error: res.error })
    }
  }, [transport])

  useEffect(() => { void load() }, [load])

  const pendingAttemptId = view.kind === 'available' ? view.status.pending?.attemptId : undefined
  useEffect(() => {
    if (pendingAttemptId === undefined) return
    const timer = setInterval(() => { void load() }, pollIntervalMs)
    return () => { clearInterval(timer) }
  }, [pendingAttemptId, load, pollIntervalMs])

  const runMutation = async (
    key: string,
    action: () => Promise<{ ok: true; status: PlanStatus } | { ok: false; error: PlanErrorEnvelope }>,
  ): Promise<void> => {
    setBusy(key)
    setActionError(null)
    const res = await action()
    if (!mounted.current) return
    if (res.ok) {
      setView({ kind: 'available', status: res.status })
    } else {
      setActionError(errorText(t, res.error))
    }
    if (mounted.current) setBusy(null)
  }

  const startSignIn = async (key: string, input: { registrationId?: string; forceConsent?: boolean }): Promise<void> => {
    setBusy(key)
    setActionError(null)
    const res = await transport.startSignIn(input)
    if (!mounted.current) return
    if (res.ok) {
      await load()
    } else {
      setActionError(errorText(t, res.error))
    }
    if (mounted.current) setBusy(null)
  }

  const body = (): ReactElement => {
    if (view.kind === 'loading') {
      return createElement('p', { style: SMALL_TEXT, role: 'status' }, t('loading'))
    }
    if (view.kind === 'missing') {
      return createElement('div', { style: NOTICE, role: 'status' }, t('unavailable'))
    }
    if (view.kind === 'error') {
      return createElement('div', { style: ERROR_NOTICE, role: 'alert' }, [
        createElement('span', { key: 'text' }, errorText(t, view.error)),
        createElement('div', { key: 'actions', style: ACTIONS },
          createElement(ActionButton, {
            label: t('retry'),
            onClick: () => { setView({ kind: 'loading' }); void load() },
          }),
        ),
      ])
    }
    const status = view.status
    if (!status.available) {
      return createElement('div', { style: NOTICE, role: 'status' }, t('unavailableStore'))
    }
    const selected = status.selected
    const pending = status.pending
    const showExplanation = selected?.state === 'connected' && selected.planEnabled && !status.explanationShown
    const sections: ReactElement[] = []

    if (actionError !== null) {
      sections.push(createElement('div', { key: 'action-error', style: ERROR_NOTICE, role: 'alert' }, actionError))
    }

    if (pending !== undefined) {
      sections.push(createElement('div', { key: 'pending', style: WARN_NOTICE, role: 'status' }, [
        createElement('span', { key: 'title', style: NOTICE_TITLE }, t('pendingTitle')),
        createElement('p', { key: 'hint', style: SMALL_TEXT }, t('pendingHint')),
        createElement('div', { key: 'actions', style: ACTIONS },
          createElement(ActionButton, {
            label: busy === 'cancel' ? t('cancelling') : t('cancel'),
            disabled: busy !== null,
            onClick: () => { void runMutation('cancel', () => transport.cancelSignIn(pending.attemptId)) },
          }),
        ),
      ]))
    }

    if (showExplanation && selected !== undefined) {
      sections.push(createElement('div', { key: 'explanation', style: EXPLANATION, role: 'note' }, [
        createElement('span', { key: 'title', style: NOTICE_TITLE }, t('explanationTitle')),
        createElement('p', { key: 'body', style: SMALL_TEXT }, t('explanationBody')),
        createElement('div', { key: 'actions', style: ACTIONS },
          createElement(ActionButton, {
            label: t('explanationAck'),
            variant: 'primary',
            disabled: busy !== null,
            onClick: () => { void runMutation('ack', () => transport.acknowledgeExplanation()) },
          }),
        ),
      ]))
    }

    if (selected?.state === 'plan-disabled') {
      sections.push(createElement('div', { key: 'not-enabled', style: WARN_NOTICE, role: 'status' }, [
        createElement('span', { key: 'text' }, t('planNotEnabledNotice')),
      ]))
    }
    if (selected?.state === 'reauth-required') {
      sections.push(createElement('div', { key: 'reauth', style: ERROR_NOTICE, role: 'status' }, [
        createElement('span', { key: 'text' }, t('reauthNotice')),
      ]))
    }
    if (selected?.state === 'limit') {
      sections.push(createElement('div', { key: 'limit', style: WARN_NOTICE, role: 'status' }, [
        createElement('span', { key: 'text' }, t('limitNotice')),
        createElement('a', {
          key: 'usage', href: status.usageUrl, target: '_blank', rel: 'noopener noreferrer', style: LINK,
        }, t('manageUsage')),
      ]))
    }

    if (status.catalogError !== undefined) {
      sections.push(createElement('div', { key: 'catalog-error', style: WARN_NOTICE, role: 'status' }, [
        createElement('span', { key: 'title', style: NOTICE_TITLE }, t('catalogErrorTitle')),
        createElement('p', { key: 'hint', style: SMALL_TEXT }, `${t('catalogErrorHint')} (${status.catalogError})`),
      ]))
    }

    if (status.accounts.length > 0) {
      const rows = status.accounts.map((account): ReactElement => {
        const isBusy = busy !== null
        const actions: ReactElement[] = []
        if (!account.selected) {
          actions.push(createElement(ActionButton, {
            key: 'select',
            label: busy === `select:${account.id}` ? t('selecting') : t('selectAccount'),
            disabled: isBusy,
            onClick: () => { void runMutation(`select:${account.id}`, () => transport.selectAccount(account.id)) },
          }))
        }
        if (account.state === 'plan-disabled') {
          actions.push(createElement(ActionButton, {
            key: 'enable',
            label: t('enablePlan'),
            variant: 'primary',
            disabled: isBusy,
            onClick: () => { void startSignIn(`enable:${account.id}`, { registrationId: account.id, forceConsent: true }) },
          }))
        }
        if (account.state === 'reauth-required' || account.state === 'signed-out') {
          actions.push(createElement(ActionButton, {
            key: 'reauth',
            label: t('reauthAction'),
            variant: 'primary',
            disabled: isBusy,
            onClick: () => { void startSignIn(`reauth:${account.id}`, { registrationId: account.id }) },
          }))
        }
        if (account.tokensPresent) {
          actions.push(createElement(ActionButton, {
            key: 'signout',
            label: busy === `signout:${account.id}` ? t('signingOut') : t('signOut'),
            variant: 'danger',
            disabled: isBusy,
            onClick: () => { void runMutation(`signout:${account.id}`, () => transport.signOut(account.id)) },
          }))
        }
        return createElement('div', { key: account.id, style: CARD, 'data-account-id': account.id }, [
          createElement('div', { key: 'row', style: ROW }, [
            createElement('div', { key: 'stack', style: STACK }, [
              createElement('span', { key: 'name', style: NAME }, account.label),
              ...account.email !== undefined && account.email !== account.label
                ? [createElement('span', { key: 'email', style: META }, account.email)]
                : [],
              createElement('span', { key: 'scopes', style: META },
                `${t('scopesLabel')}: ${account.grantedScopes.length > 0 ? account.grantedScopes.join(', ') : '—'}`),
            ]),
            createElement('div', { key: 'badges', style: ACTIONS }, [
              account.selected
                ? createElement('span', { key: 'active', style: BADGE }, t('activeAccount'))
                : null,
              createElement('span', { key: 'state', style: stateBadgeStyle(account.state) }, t(stateKey(account.state))),
            ]),
          ]),
          account.revocationUnconfirmed
            ? createElement('div', { key: 'revoked', style: WARN_NOTICE }, [
                createElement('span', { key: 'text' }, t('revokedNotice')),
                createElement('a', {
                  key: 'settings', href: status.settingsUrl, target: '_blank', rel: 'noopener noreferrer', style: LINK,
                }, t('revokedLink')),
              ])
            : null,
          actions.length > 0 ? createElement('div', { key: 'actions', style: ACTIONS }, actions) : null,
        ])
      })
      sections.push(createElement('div', { key: 'accounts', style: STACK }, [
        createElement('span', { key: 'title', style: NOTICE_TITLE }, t('accountsTitle')),
        ...rows,
      ]))
    }

    const footerActions: ReactElement[] = []
    const addKey = status.accounts.length === 0 ? 'signin' : `add:${status.accounts.length}`
    footerActions.push(createElement(ActionButton, {
      key: 'signin',
      label: t(status.accounts.length === 0 ? 'signInCta' : 'addAccount'),
      variant: status.accounts.length === 0 ? 'primary' : 'secondary',
      disabled: busy !== null,
      onClick: () => { void startSignIn(addKey, {}) },
    }))
    if (selected !== undefined && selected.tokensPresent && selected.state !== 'reauth-required') {
      footerActions.push(createElement(ActionButton, {
        key: 'refresh',
        label: busy === 'refresh' ? t('refreshing') : t('refreshModels'),
        disabled: busy !== null,
        onClick: () => { void runMutation('refresh', () => transport.refreshModels()) },
      }))
    }
    footerActions.push(createElement('a', {
      key: 'usage', href: status.usageUrl, target: '_blank', rel: 'noopener noreferrer', style: LINK,
    }, t('manageUsage')))
    sections.push(createElement('div', { key: 'footer', style: ACTIONS }, footerActions))

    return createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } }, sections)
  }

  return createElement('section', { style: ROOT, 'aria-label': t('title') }, [
    createElement('h2', { key: 'title', style: TITLE }, t('title')),
    createElement('p', { key: 'intro', style: INTRO }, t('intro')),
    createElement('div', { key: 'body' }, body()),
  ])
}

/** Props of one saved-account row; exported for focused component tests. */
export type { PlanAccountStatus }

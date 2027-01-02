/**
 * `conversation.chat.turn-error.action` entry: a subscription button inside
 * the Chat terminal-failure card.
 *
 * The huaqiu gateway reports an exhausted token balance as a provider error
 * whose own payload code is `insufficient_user_quota`. The harness keeps that
 * code on the durable failure as `providerErrorCode` and attributes the
 * failure to the routed `provider`; this entry gates on those structured
 * fields only, so a wording change or an unrelated error simply renders no
 * button. Clicking it opens the subscription dialog owned by this package's
 * auth client (`openSubscriptionDialog`), which is the same path the sidebar
 * upgrade entry uses.
 *
 * A `huaqiu` `MISSING_CREDENTIAL` failure is handled on the backend by the
 * `agent/request-finish` hook (which opens the native login dialog for a live
 * failure), so this entry deliberately renders nothing for it — a historical
 * error card must not reopen the dialog.
 *
 * Fallbacks stay inside the card: no host dialog service → the existing
 * "host provides no dialog service" copy; transport failure → retry copy; no
 * credential → the auth client's login surface. The entry never throws, so a
 * missing or older slot harness degrades to the shipped card.
 */
import { memo, useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { getAuth, getAuthState, subscribeAuth } from '../auth-state.js'
import { useT } from '../i18n.js'
import type { ResetGrantsView } from '../lib.js'
import { useIsDark, useLocale } from '../ui-env.js'
import { redeemResetGrant } from './reset-redemption.js'

/** Structural view of the durable turn-error node this entry receives. */
export interface TurnErrorCtaNode {
  readonly code?: string
  readonly message: string
  readonly provider?: string
  readonly providerErrorCode?: string
}

/** Gateway provider whose balance signature this entry understands. */
const QUOTA_PROVIDER = 'huaqiu'
/** The gateway's own code for a token balance that can be topped up. */
const HUAQIU_QUOTA_SIGNATURE = 'insufficient_user_quota'

/**
 * Whether a durable failure is the huaqiu gateway's exhausted token balance.
 *
 * Two structured shapes qualify:
 * - the adapter extracted the gateway's own `insufficient_user_quota` code, or
 * - the routed provider is huaqiu and the harness classified the failure as
 *   `QUOTA` (covers classifier fixes that stop carrying the payload code).
 *
 * Never gate on `message`: unrelated failures can quote provider text, and a
 * payload/wording change must degrade to "no button", not to a false positive.
 * @param node - durable turn-error node, possibly absent at runtime boundaries.
 * @returns true only for the huaqiu token-quota signature.
 */
export function isHuaqiuQuotaFailure(node: TurnErrorCtaNode | null | undefined): boolean {
  if (node === null || node === undefined) return false
  if (node.code !== 'PI_AI_ERROR' && node.code !== 'QUOTA') return false
  if (node.providerErrorCode === HUAQIU_QUOTA_SIGNATURE) return true
  return node.provider === QUOTA_PROVIDER && node.code === 'QUOTA'
}

const ctaStyle: CSSProperties = {
  display: 'block',
  width: 'fit-content',
  marginTop: 4,
  padding: '1px 10px',
  border: '1px solid var(--dsw-alias-brand-primary, #e62e2d)',
  borderRadius: 999,
  background: 'transparent',
  color: 'var(--dsw-alias-brand-primary, #e62e2d)',
  font: 'inherit',
  fontSize: 13,
  lineHeight: '20px',
  cursor: 'pointer',
}

const noticeStyle: CSSProperties = {
  display: 'block',
  marginTop: 2,
  color: 'var(--dsw-alias-state-error-primary, #d4380d)',
  fontSize: 12,
  lineHeight: '18px',
}

const stopStyle: CSSProperties = { borderRadius: 999, opacity: 0.6, cursor: 'default' }

const resetCtaStyle: CSSProperties = {
  ...ctaStyle,
  borderColor: 'var(--dsw-alias-brand-secondary, #3b82f6)',
  color: 'var(--dsw-alias-brand-secondary, #3b82f6)',
}

const resetDialogBackdropStyle: CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 1000,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 16,
  background: 'rgba(0, 0, 0, 0.35)',
}

const resetDialogStyle: CSSProperties = {
  width: 'min(420px, 100%)',
  padding: 20,
  border: '1px solid var(--dsw-alias-border-l1, #e4e7ec)',
  borderRadius: 12,
  background: 'var(--dsw-alias-bg-overlay, #ffffff)',
  color: 'var(--dsw-alias-label-primary, #3a4356)',
  boxShadow: '0 12px 36px rgba(0, 0, 0, 0.22)',
}

const resetDialogActionsStyle: CSSProperties = {
  display: 'flex',
  justifyContent: 'flex-end',
  gap: 8,
  marginTop: 16,
}

function LoadingSpinner({ label }: { label: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-label={label}
      role="img"
      style={{
        width: 14,
        height: 14,
        minWidth: 14,
        minHeight: 14,
        boxSizing: 'border-box',
        display: 'inline-block',
        verticalAlign: 'middle',
        animation: 'huaqiu-auth-spin 0.8s linear infinite',
      }}
    >
      <circle
        cx="8"
        cy="8"
        r="6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray="28"
        strokeDashoffset="9"
      />
    </svg>
  )
}

/** Turn-error recovery affordance for the huaqiu token quota. */
export const HuaqiuTurnErrorSubscribeAction = memo(function HuaqiuTurnErrorSubscribeAction(
  { node }: { node: TurnErrorCtaNode },
) {
  const auth = getAuth()
  const authState = useSyncExternalStore(subscribeAuth, getAuthState, getAuthState)
  const locale = useLocale()
  const dark = useIsDark()
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [notice, setNotice] = useState<{ readonly key: string; readonly text: string } | null>(null)
  const [resetGrants, setResetGrants] = useState<ResetGrantsView | null>(null)
  const [resetGrantsLoaded, setResetGrantsLoaded] = useState(false)
  const [confirmedGrantId, setConfirmedGrantId] = useState<number | null>(null)
  const [resetBusy, setResetBusy] = useState(false)
  const [resetFailure, setResetFailure] = useState(false)

  useEffect(() => {
    if (typeof document === 'undefined') {
      return
    }

    const style = document.createElement('style')
    style.textContent = '@keyframes huaqiu-auth-spin{to{transform:rotate(360deg)}}'
    document.head.appendChild(style)

    return () => {
      style.remove()
    }
  }, [])

  // A projection may hand a fresh node object to the same mounted instance;
  // scope the notice to the failure it describes so a later turn never inherits
  // stale copy.
  const nodeKey = node.message
  const visibleNotice = notice !== null && notice.key === nodeKey ? notice.text : null
  const isQuotaFailure = isHuaqiuQuotaFailure(node)

  useEffect(() => {
    if (!isQuotaFailure || !authState.authenticated || !auth) {
      setResetGrants(null)
      setConfirmedGrantId(null)
      setResetGrantsLoaded(true)
      return
    }
    if (typeof auth.getResetGrants !== 'function') {
      setResetGrants(null)
      setConfirmedGrantId(null)
      setResetGrantsLoaded(true)
      return
    }

    let cancelled = false
    setResetGrantsLoaded(false)
    void auth.getResetGrants()
      .then((grants) => {
        if (cancelled) {
          return
        }
        setResetGrants(grants)
        setResetGrantsLoaded(true)
      })
      .catch(() => {
        if (cancelled) {
          return
        }
        setResetGrants(null)
        setResetGrantsLoaded(true)
      })

    return () => {
      cancelled = true
    }
  }, [auth, authState.authenticated, isQuotaFailure])

  const open = useCallback(() => {
    if (busy) return
    const fail = (): void => {
      setNotice({ key: nodeKey, text: t('turnError.aiQuotaOpenFailed') })
    }
    if (!auth) {
      fail()
      return
    }
    // Host mode's login blocks until its dialog completes, so it is never
    // awaited here; `busy` belongs to the subscription request only.
    const requestLogin = (): void => {
      try {
        void auth.login({ lang: locale, theme: dark ? 'dark' : 'light' }).catch(fail)
      } catch {
        fail()
      }
    }
    if (!authState.authenticated) {
      requestLogin()
      return
    }
    setNotice(null)
    setBusy(true)
    void auth.openSubscriptionDialog()
      .then((outcome) => {
        if (outcome.status === 'host-unavailable') {
          setNotice({ key: nodeKey, text: t('subscription.hostUnavailable') })
        } else if (outcome.status === 'signed-out') {
          requestLogin()
        }
      })
      .catch(fail)
      .finally(() => setBusy(false))
  }, [auth, authState.authenticated, busy, dark, locale, nodeKey, t])

  const openResetDialog = useCallback(() => {
    const grantId = resetGrants?.pendingGrantId
    if (resetBusy || confirmedGrantId !== null || grantId === null || grantId === undefined) {
      return
    }
    setNotice(null)
    setResetFailure(false)
    setConfirmedGrantId(grantId)
  }, [resetBusy, confirmedGrantId, resetGrants?.pendingGrantId])

  // A refreshed inventory must never retarget an already-open dialog.
  const resetBlocked = confirmedGrantId !== null
    && (resetGrants?.pendingGrantId !== confirmedGrantId || resetGrants.count <= 0 || !authState.authenticated)

  const confirmReset = useCallback(async () => {
    const grantId = confirmedGrantId
    if (!auth || resetBusy || resetBlocked || grantId === null) return

    setResetBusy(true)
    setResetFailure(false)
    const { redeemed, grants } = await redeemResetGrant(auth, grantId)
    setResetGrants(grants)

    try {
      await auth.getAiTokenUsage()
    } catch {
      // Acknowledged redemption is authoritative even if the usage read fails.
    }

    if (redeemed) {
      setConfirmedGrantId(null)
      setNotice({ key: nodeKey, text: t('turnError.aiQuotaResetSuccess') })
    } else {
      setResetFailure(true)
    }
    setResetBusy(false)
  }, [auth, nodeKey, resetBusy, resetBlocked, confirmedGrantId, t])

  if (!isQuotaFailure) return null

  const label = busy
    ? t('subscription.subscribing')
    : authState.authenticated
      ? t('turnError.aiQuotaCta')
      : t('turnError.aiQuotaSignIn')

  const canReset = resetGrantsLoaded
    && authState.authenticated
    && resetGrants !== null
    && resetGrants.count > 0
    && resetGrants.pendingGrantId !== null

  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
        <button
          type="button"
          style={{
            ...ctaStyle,
            marginTop: 0,
            ...(hovered && !busy ? { background: 'var(--dsw-alias-interactive-bg-hover, rgba(230, 46, 45, 0.08))' } : {}),
            ...(busy ? stopStyle : {}),
          }}
          disabled={busy}
          aria-busy={busy}
          onClick={open}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
        >
          {label}
        </button>
        {canReset ? (
          <button
            type="button"
            style={{ ...resetCtaStyle, marginTop: 0, ...(resetBusy ? stopStyle : {}) }}
            disabled={resetBusy}
            aria-busy={resetBusy}
            onClick={openResetDialog}
          >
            {resetBusy ? <LoadingSpinner label={t('subscription.resetBusy')} /> : null}
            {resetBusy ? ` ${t('subscription.resetBusy')}` : t('turnError.aiQuotaReset')}
          </button>
        ) : null}
      </div>
      {visibleNotice === null ? null : <span style={noticeStyle} aria-live="polite">{visibleNotice}</span>}
      {confirmedGrantId !== null ? (
        <div style={resetDialogBackdropStyle} role="presentation">
          <div style={resetDialogStyle} role="dialog" aria-modal="true" aria-labelledby="huaqiu-reset-confirm">
            <div id="huaqiu-reset-confirm">{t('subscription.resetConfirm')}</div>
            {!resetBusy && (resetFailure || resetBlocked) ? <div style={noticeStyle} role="alert">{t(resetBlocked ? 'subscription.resetUnconfirmed' : 'subscription.resetFailed')}</div> : null}
            <div style={resetDialogActionsStyle}>
              <button
                type="button"
                style={{ ...ctaStyle, marginTop: 0, borderColor: 'transparent', color: 'inherit' }}
                disabled={resetBusy}
                onClick={() => setConfirmedGrantId(null)}
              >
                {t('subscription.resetCancel')}
              </button>
              <button
                type="button"
                style={{ ...ctaStyle, marginTop: 0, ...(resetBusy || resetBlocked ? stopStyle : {}) }}
                disabled={resetBusy || resetBlocked}
                aria-busy={resetBusy}
                onClick={() => {
                  void confirmReset()
                }}
              >
                {resetBusy ? <LoadingSpinner label={t('subscription.resetBusy')} /> : null}
                {resetBusy ? ` ${t('subscription.resetBusy')}` : t('subscription.resetConfirmAction')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
})

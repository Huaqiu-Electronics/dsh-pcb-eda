/**
 * The Plugin Market workspace page: Installed, Discover, Plugin Detail and
 * Share, rendered inside DSH's main column.
 *
 * Deliberately one component tree. The four experiences share one selection
 * state, one search query and one "what am I waiting for" flag; splitting them
 * into four modules would only spread that state across files without making
 * any of them simpler.
 *
 * Three rules the UI follows:
 *
 * - **The Host is asked, never assumed.** Every button that changes the machine
 *   calls the Host and renders the answer — including the answer "restart
 *   required", which a local optimistic toggle would have hidden.
 * - **Ineligibility explains itself.** A disabled Share button always sits next
 *   to the Host's own sentence, because "why can't I share this?" is the whole
 *   question a user has at that moment.
 * - **Nothing is invented.** No marketplace data is cached across opens, no
 *   catalog entry is shown as installable unless the Host said it is compatible,
 *   and no error is swallowed.
 *
 * @module @huaqiu/dsh-plugin-market/client/app
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import type {
  DiscoverItem,
  DiscoverResult,
  DisplayNotice,
  InstalledPlugin,
  MarketStatus,
  MarketSubmissionStatus,
  PluginDetailView,
  SharePreview,
  SubmissionResult,
} from '../shared/contracts'
import { MARKET_CATEGORIES } from '../shared/contracts'
import { api } from './api'
import { AddPluginDialog } from './add-dialog'
import { errorText, messageText, noticeText, sourceKindLabel } from './messages'
import {
  AlertCircleIcon,
  ArrowUpRightIcon,
  CheckCircleIcon,
  ChevronLeftIcon,
  ClockIcon,
  FileTextIcon,
  InfoIcon,
  PackageIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  ShareIcon,
  XIcon,
} from './icons'
import { formatCopy, type MarketCopy, type MarketLanguage } from './locales'

export type PanelTab = 'discover' | 'installed'

export interface MarketPageProps {
  readonly copy: MarketCopy
  readonly language?: MarketLanguage
}

/**
 * Category pills for Discover. The server's categories come from the shared
 * contract; `'All'` is a UI-only "no filter" sentinel and is never sent as a
 * `category` query parameter.
 */
const DISCOVER_CATEGORIES = ['All', ...MARKET_CATEGORIES] as const

const DISCOVER_PAGE_SIZE = 48

/** Keep the Host's fallback sentence until the renderer can translate it. */
function catalogWarning(text: string | undefined, code: string | undefined): DisplayNotice | null {
  return text === undefined ? null : { code: code ?? '', text }
}

function submissionStatusLabel(status: MarketSubmissionStatus, copy: MarketCopy): string {
  switch (status) {
    case 'submitted':
      return copy.statusSubmitted
    case 'under_review':
      return copy.statusUnderReview
    case 'approved':
      return copy.statusApproved
    case 'rejected':
      return copy.statusRejected
    default:
      return copy.statusWithdrawn
  }
}

/** Human label for an API category; unknown values stay readable verbatim. */
function categoryLabel(value: string, copy: MarketCopy): string {
  switch (value) {
    case 'pcb':
      return copy.categoryPcb
    case 'schematic':
      return copy.categorySchematic
    case 'library':
      return copy.categoryLibrary
    case 'manufacturing':
      return copy.categoryManufacturing
    case 'workflow':
      return copy.categoryWorkflow
    case 'other':
      return copy.categoryOther
    default:
      return value
  }
}

function intlLocale(language: MarketLanguage): string {
  return language === 'zh' ? 'zh-CN' : 'en-US'
}

function formatDate(value: string | null | undefined, language: MarketLanguage): string {
  if (value === null || value === undefined || value === '') return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  try {
    return new Intl.DateTimeFormat(intlLocale(language), { year: 'numeric', month: 'short', day: 'numeric' }).format(date)
  } catch {
    return value
  }
}

function formatDateTime(value: string | null | undefined, language: MarketLanguage): string {
  if (value === null || value === undefined || value === '') return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  try {
    return new Intl.DateTimeFormat(intlLocale(language), {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date)
  } catch {
    return value
  }
}

function InlineAlert(props: {
  readonly tone: 'error' | 'warning'
  readonly children: ReactNode
  readonly onDismiss?: () => void
  readonly dismissLabel?: string
}) {
  const Icon = props.tone === 'error' ? AlertCircleIcon : InfoIcon
  return (
    <div className={`hqpm-alert hqpm-alert--${props.tone}`} role={props.tone === 'error' ? 'alert' : 'status'}>
      <Icon size={16} className="hqpm-alert__icon" />
      <span className="hqpm-alert__body">{props.children}</span>
      {props.onDismiss === undefined
        ? null
        : (
          <button
            type="button"
            className="hqpm-alert__close"
            aria-label={props.dismissLabel}
            onClick={props.onDismiss}
          >
            <XIcon size={14} />
          </button>
        )}
    </div>
  )
}

/** The rounded blue plugin mark from the market prototype. */
function PluginGlyph({ size = 'md' }: { readonly size?: 'md' | 'lg' }) {
  const px = size === 'lg' ? 24 : 20
  return (
    <span className={`hqpm-glyph hqpm-glyph--${size}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" width={px} height={px} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5L12 2Z" fill="currentColor" fillOpacity="0.15" />
        <circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none" />
        <circle cx="16" cy="8" r="1.5" fill="currentColor" stroke="none" />
        <circle cx="8" cy="16" r="1.5" fill="currentColor" stroke="none" />
        <circle cx="16" cy="16" r="1.5" fill="currentColor" stroke="none" />
      </svg>
    </span>
  )
}

function ToggleSwitch(props: {
  readonly checked: boolean
  readonly onChange: () => void
  readonly label: string
  readonly disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      disabled={props.disabled === true}
      className="hqpm-switch"
      onClick={(event) => {
        event.stopPropagation()
        props.onChange()
      }}
    >
      <span className="hqpm-switch__knob" aria-hidden="true" />
    </button>
  )
}

/** One installed-plugin row in the Installed tab. */
function InstalledRow(props: {
  readonly plugin: InstalledPlugin
  readonly copy: MarketCopy
  readonly busy: boolean
  readonly onOpen: () => void
  readonly onToggle: () => void
  readonly onShare: () => void
}) {
  const { plugin, copy, busy } = props
  const submission = plugin.submission ?? null
  const showSubmission = submission !== null && submission.version === plugin.version
  const eligible = plugin.eligibility.eligible
  const reason = messageText(plugin.eligibility.reasonCode, plugin.eligibility.reason, copy)
  const description = plugin.description ?? ''
  return (
    <li className="hqpm-row">
      <button type="button" className="hqpm-row__main" onClick={props.onOpen}>
        <PluginGlyph />
        <span className="hqpm-row__body">
          <span className="hqpm-row__headline">
            <span className="hqpm-row__title">{plugin.displayName}</span>
            {plugin.version === null ? null : <span className="hqpm-tag hqpm-tag--mono">v{plugin.version}</span>}
            {plugin.sourceKind === 'bundled'
              ? <span className="hqpm-tag hqpm-tag--bundled">{sourceKindLabel(plugin.sourceKind, copy)}</span>
              : null}
            {showSubmission
              ? (
                <span className={`hqpm-tag hqpm-tag--${submission.status}`}>
                  {submissionStatusLabel(submission.status, copy)}
                </span>
              )
              : null}
          </span>
          {description === '' ? null : <span className="hqpm-row__desc">{description}</span>}
        </span>
      </button>
      <div className="hqpm-row__actions">
        <div className="hqpm-row__share-group">
          {eligible
            ? null
            : <span className="hqpm-row__reason" title={reason}>{reason}</span>}
          <button
            type="button"
            className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm hqpm-row__share"
            disabled={busy || !eligible}
            title={eligible ? copy.share : reason}
            onClick={props.onShare}
          >
            <ShareIcon size={13} />
            {copy.share}
          </button>
        </div>
        <ToggleSwitch
          checked={plugin.enabled}
          disabled={busy}
          onChange={props.onToggle}
          label={plugin.enabled ? `${copy.disable} ${plugin.displayName}` : `${copy.enable} ${plugin.displayName}`}
        />
      </div>
    </li>
  )
}

/** One catalog row in the Discover tab. */
function DiscoverRow(props: {
  readonly item: DiscoverItem
  readonly copy: MarketCopy
  readonly language: MarketLanguage
  readonly busy: boolean
  readonly onOpen: () => void
  readonly onInstall: () => void
}) {
  const { item, copy, language, busy } = props
  const isInstalled = item.installState === 'installed'
  const isUpdate = item.installState === 'update_available'
  const blocked = !item.compatible || item.installState === 'incompatible'
  const actionLabel = isInstalled
    ? copy.installed
    : blocked
      ? copy.incompatible
      : isUpdate ? copy.update : copy.install
  const buttonClass = isInstalled || blocked
    ? 'hqpm-btn hqpm-btn--muted hqpm-btn--sm'
    : isUpdate ? 'hqpm-btn hqpm-btn--outline hqpm-btn--sm hqpm-btn--accent' : 'hqpm-btn hqpm-btn--outline hqpm-btn--sm'
  const date = formatDate(item.updatedAt, language)
  const requirement = item.compatibility?.dsh
  const blockedTitle = requirement === undefined || requirement.trim() === ''
    ? copy.incompatible
    : `${copy.compatibility}: DSH ${requirement}`
  const showPackageName = item.name !== item.displayName
  return (
    <li className="hqpm-row">
      <button type="button" className="hqpm-row__main" onClick={props.onOpen}>
        <PluginGlyph />
        <span className="hqpm-row__body">
          <span className="hqpm-row__headline">
            <span className="hqpm-row__title">{item.displayName}</span>
            <span className="hqpm-tag hqpm-tag--category">{categoryLabel(item.category, copy)}</span>
          </span>
          {item.description.trim() === '' ? null : <span className="hqpm-row__desc">{item.description}</span>}
          <span className="hqpm-row__meta">
            {showPackageName ? <span className="hqpm-mono">{item.name}</span> : null}
            {showPackageName && (item.latestVersion !== undefined || date !== '') ? <span className="hqpm-row__dot">·</span> : null}
            {item.latestVersion === undefined ? null : <span>{item.latestVersion}</span>}
            {item.latestVersion !== undefined && date !== '' ? <span className="hqpm-row__dot">·</span> : null}
            {date === '' ? null : <span>{date}</span>}
          </span>
        </span>
      </button>
      <button
        type="button"
        className={buttonClass}
        disabled={busy || isInstalled || blocked}
        title={blocked ? blockedTitle : isInstalled ? copy.installed : undefined}
        onClick={props.onInstall}
      >
        {actionLabel}
      </button>
    </li>
  )
}

/** The detail view for one catalog or installed plugin. */
function DetailView(props: {
  readonly detail: PluginDetailView
  readonly installedItem: InstalledPlugin | null
  readonly copy: MarketCopy
  readonly language: MarketLanguage
  readonly busy: boolean
  readonly onBack: () => void
  readonly onInstall: (version: string) => void
  readonly onToggle: () => void
  readonly onShare: () => void
}) {
  const { detail, installedItem, copy, language, busy } = props
  const installed = detail.installedVersion !== null
  const enabled = installedItem?.enabled ?? false
  const submission = detail.submission
  const requirements = [detail.compatibility.dsh, detail.compatibility.minManagerVersion]
    .filter((value): value is string => typeof value === 'string' && value !== '')
  const requirementText = requirements.join(' · ')
  const eligibility = detail.eligibility
  const sourceKind = eligibility?.kind ?? installedItem?.sourceKind ?? 'local'
  const sourceLabel = sourceKindLabel(sourceKind, copy)
  const reason = eligibility === null ? '' : messageText(eligibility.reasonCode, eligibility.reason, copy)
  const latestVersion = detail.latestVersion ?? detail.versions[0]?.version
  const compatible = detail.installState !== 'incompatible'
  const shareBlocked = eligibility !== null && !eligibility.eligible
  const blocked = shareBlocked || (!installed && !compatible)
  let hint: string
  if (installed && shareBlocked) {
    hint = formatCopy(copy.shareBlocked, { reason })
  } else if (installed) {
    hint = formatCopy(copy.shareHint, { source: sourceLabel })
  } else if (!compatible) {
    hint = requirementText === '' ? copy.incompatible : `${copy.compatibility}: ${requirementText}`
  } else if (requirementText !== '') {
    hint = `${copy.compatibility}: ${requirementText}`
  } else {
    hint = copy.notInstalledHint
  }
  const submittedOn = submission === null ? '' : formatDateTime(submission.submittedAt, language)
  return (
    <div className="hqpm-detail">
      <div className="hqpm-detail__top">
        <button type="button" className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm" onClick={props.onBack}>
          <ChevronLeftIcon size={16} />
          {copy.detailBack}
        </button>
        {installed ? <span className="hqpm-tag hqpm-tag--state">{copy.installed}</span> : null}
        {submission === null
          ? null
          : (
            <span className={`hqpm-tag hqpm-tag--${submission.status}`}>
              {submissionStatusLabel(submission.status, copy)}
            </span>
          )}
        {installed || detail.category === '' ? null : <span className="hqpm-tag hqpm-tag--category">{categoryLabel(detail.category, copy)}</span>}
      </div>

      <section className="hqpm-detail__card">
        <div className="hqpm-detail__head">
          <div className="hqpm-detail__identity">
            <PluginGlyph size="lg" />
            <div className="hqpm-detail__titles">
              <h1 className="hqpm-detail__title">{detail.displayName}</h1>
              <p className="hqpm-detail__pkg">{detail.name}</p>
              <p className="hqpm-detail__desc">{detail.description === '' ? copy.noDescription : detail.description}</p>
            </div>
          </div>
          <div className="hqpm-detail__actions">
            {installed
              ? (
                <>
                  <div className="hqpm-detail__toggle">
                    <span className="hqpm-detail__toggle-label">
                      {enabled ? copy.enabledState : copy.disabledState}
                    </span>
                    <ToggleSwitch
                      checked={enabled}
                      disabled={busy || installedItem === null}
                      onChange={props.onToggle}
                      label={enabled ? `${copy.disable} ${detail.displayName}` : `${copy.enable} ${detail.displayName}`}
                    />
                  </div>
                  <button
                    type="button"
                    className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm"
                    disabled={busy || shareBlocked}
                    title={shareBlocked ? reason : copy.share}
                    onClick={props.onShare}
                  >
                    <ShareIcon size={14} />
                    {copy.share}
                  </button>
                </>
              )
              : latestVersion === undefined
                ? null
                : (
                  <button
                    type="button"
                    className="hqpm-btn hqpm-btn--primary hqpm-btn--sm"
                    disabled={busy || !compatible}
                    title={!compatible ? hint : undefined}
                    onClick={() => props.onInstall(latestVersion)}
                  >
                    <PackageIcon size={14} />
                    {detail.installState === 'update_available' ? copy.update : copy.install}
                  </button>
                )}
          </div>
        </div>

        <div className={`hqpm-detail__banner${blocked ? ' hqpm-detail__banner--warning' : ''}`}>
          <InfoIcon size={16} className="hqpm-detail__banner-icon" />
          <span>{hint}</span>
        </div>

        <div className="hqpm-section">
          <h2 className="hqpm-section__title">{copy.versions}</h2>
          {detail.versions.length === 0
            ? <div className="hqpm-dashed">{copy.noVersions}</div>
            : (
              <ul className="hqpm-versions">
                {detail.versions.map((version) => {
                  const rowInstalled = version.version === detail.installedVersion
                  const isLatest = version.version === detail.latestVersion
                  const published = formatDate(version.publishedAt, language)
                  const versionRequirements = [version.compatibility.dsh, version.compatibility.minManagerVersion]
                    .filter((value): value is string => typeof value === 'string' && value !== '')
                    .join(' · ')
                  const isUpdateTarget = detail.installState === 'update_available' && isLatest
                  return (
                    <li className="hqpm-version" key={version.version}>
                      <div className="hqpm-version__main">
                        <span className="hqpm-version__num">{version.version}</span>
                        {rowInstalled ? <span className="hqpm-tag hqpm-tag--state">{copy.installed}</span> : null}
                        {isLatest && !rowInstalled
                          ? <span className="hqpm-tag hqpm-tag--category">{copy.latest}</span>
                          : null}
                      </div>
                      <div className="hqpm-version__side">
                        {versionRequirements === ''
                          ? null
                          : <span className="hqpm-version__compat">{versionRequirements}</span>}
                        {published === '' ? null : <span className="hqpm-version__date">{published}</span>}
                        {rowInstalled
                          ? null
                          : (
                            <button
                              type="button"
                              className="hqpm-btn hqpm-btn--ghost hqpm-btn--xs"
                              disabled={busy || !compatible}
                              onClick={() => props.onInstall(version.version)}
                            >
                              {isUpdateTarget ? copy.update : copy.install}
                            </button>
                          )}
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
        </div>

        {installed || submission !== null
          ? (
            <div className="hqpm-section">
              <h2 className="hqpm-section__title">{copy.submissionStatus}</h2>
              {submission === null
                ? <div className="hqpm-dashed">{copy.notSubmittedHint}</div>
                : (
                  <div className="hqpm-review">
                    <div className="hqpm-review__head">
                      <ClockIcon size={16} className="hqpm-review__icon" />
                      <span>{submission.version} · {submissionStatusLabel(submission.status, copy)}</span>
                    </div>
                    {submittedOn === ''
                      ? null
                      : <p className="hqpm-review__date">{formatCopy(copy.submittedOn, { date: submittedOn })}</p>}
                    {submission.rejectionReason === null || submission.rejectionReason === ''
                      ? null
                      : (
                        <p className="hqpm-review__rejection">
                          {copy.rejectionReason}: {submission.rejectionReason}
                        </p>
                      )}
                  </div>
                )}
            </div>
          )
          : null}
      </section>
    </div>
  )
}

/** The Share dialog: preview first, upload second, submit third. */
function ShareDialog(props: {
  readonly name: string
  readonly copy: MarketCopy
  readonly onClose: () => void
  readonly onSubmitted: (result: SubmissionResult) => void
}) {
  const { copy, name, onClose, onSubmitted } = props
  const [preview, setPreview] = useState<SharePreview | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [releaseNotes, setReleaseNotes] = useState('')
  const [category, setCategory] = useState('other')

  useEffect(() => {
    let live = true
    api.sharePreview(name)
      .then((result) => {
        if (live) setPreview(result)
      })
      .catch((error: unknown) => {
        if (live) setFailure(errorText(error, copy))
      })
    return () => {
      live = false
    }
  }, [name])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [busy, onClose])

  const submit = useCallback(async () => {
    setBusy(true)
    setFailure(null)
    try {
      const result = await api.shareSubmit({
        name,
        category,
        ...(releaseNotes.trim() === '' ? {} : { releaseNotes: releaseNotes.trim() }),
      })
      onSubmitted(result)
    } catch (error) {
      setFailure(errorText(error, copy))
    } finally {
      setBusy(false)
    }
  }, [category, name, onSubmitted, releaseNotes])

  return (
    <div
      className="hqpm-scrim"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose()
      }}
    >
      <div className="hqpm-dialog" role="dialog" aria-modal="true" aria-label={copy.shareTitle}>
        <div className="hqpm-dialog__header">
          <h2 className="hqpm-dialog__title">{copy.shareTitle}</h2>
          <button
            type="button"
            className="hqpm-icon-btn"
            aria-label={copy.close}
            disabled={busy}
            onClick={onClose}
          >
            <XIcon size={16} />
          </button>
        </div>

        <div className="hqpm-dialog__body">
          {failure === null ? null : <InlineAlert tone="error">{failure}</InlineAlert>}
          {preview === null
            ? (failure === null ? <p className="hqpm-muted">{copy.loading}</p> : null)
            : (
              <>
                <div className="hqpm-share-meta">
                  <div className="hqpm-share-meta__line">
                    <PackageIcon size={14} className="hqpm-share-meta__icon" />
                    <span>
                      {preview.name}@{preview.version} ·{' '}
                      {formatCopy(copy.filesCount, { count: String(preview.fileCount) })} ·{' '}
                      {formatCopy(copy.bytesCount, { count: String(preview.byteSize) })}
                    </span>
                  </div>
                  <div className="hqpm-share-meta__digest" title={preview.sha512}>
                    {copy.shareDigest} {preview.sha512.slice(0, 16)}…
                  </div>
                </div>

                <div className="hqpm-field">
                  <span className="hqpm-field__label">{copy.shareFiles}</span>
                  <div className="hqpm-filebox">
                    {preview.files.length === 0
                      ? <span className="hqpm-muted">—</span>
                      : preview.files.slice(0, 200).map((file) => (
                        <div className="hqpm-fileline" key={file}>
                          <FileTextIcon size={12} />
                          <span>{file}</span>
                        </div>
                      ))}
                  </div>
                </div>

                {preview.excluded.length === 0
                  ? null
                  : (
                    <details className="hqpm-details">
                      <summary>{copy.shareExcluded} ({preview.excluded.length})</summary>
                      <div className="hqpm-filebox hqpm-filebox--excluded">
                        {preview.excluded.slice(0, 200).map((file) => (
                          <div className="hqpm-fileline" key={file}>
                            <FileTextIcon size={12} />
                            <span>{file}</span>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}

                {preview.warnings.length === 0
                  ? null
                  : (
                    <ul className="hqpm-warnings">
                      {preview.warnings.map((warning, index) => {
                        const notice = preview.notices?.[index]
                        return <li key={warning}>{notice === undefined ? warning : noticeText(notice, copy)}</li>
                      })}
                    </ul>
                  )}
              </>
            )}

          <div className="hqpm-field">
            <label className="hqpm-field__label" htmlFor="hqpm-share-category">{copy.category}</label>
            <select
              id="hqpm-share-category"
              className="hqpm-select"
              value={category}
              disabled={busy}
              onChange={(event) => setCategory(event.target.value)}
            >
              {MARKET_CATEGORIES.map((value) => (
                <option key={value} value={value}>{categoryLabel(value, copy)}</option>
              ))}
            </select>
          </div>

          <div className="hqpm-field">
            <label className="hqpm-field__label" htmlFor="hqpm-share-notes">{copy.releaseNotes}</label>
            <textarea
              id="hqpm-share-notes"
              className="hqpm-textarea"
              rows={3}
              value={releaseNotes}
              placeholder={copy.releaseNotesPlaceholder}
              disabled={busy}
              onChange={(event) => setReleaseNotes(event.target.value)}
            />
          </div>
        </div>

        <div className="hqpm-dialog__footer">
          <button type="button" className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm" disabled={busy} onClick={onClose}>
            {copy.close}
          </button>
          <button
            type="button"
            className="hqpm-btn hqpm-btn--primary hqpm-btn--sm"
            disabled={busy || preview === null}
            onClick={() => { void submit() }}
          >
            {busy ? copy.shareUploading : copy.shareConfirm}
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * The workspace page root.
 *
 * @param props - copy, the resolved UI language, and optional navigation to the
 *   native plugin manager.
 */
export function MarketPage(props: MarketPageProps): ReactElement {
  const { copy } = props
  const language: MarketLanguage = props.language ?? 'en'
  const [tab, setTab] = useState<PanelTab>('installed')
  const [status, setStatus] = useState<MarketStatus | null>(null)
  const [catalog, setCatalog] = useState<DiscoverItem[] | null>(null)
  const [installed, setInstalled] = useState<InstalledPlugin[] | null>(null)
  const [detail, setDetail] = useState<PluginDetailView | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [warning, setWarning] = useState<DisplayNotice | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<string>('All')
  const [shareFor, setShareFor] = useState<string | null>(null)
  const [addOpen, setAddOpen] = useState(false)

  const mounted = useRef(true)
  const started = useRef(false)
  const catalogSeq = useRef(0)
  const detailSeq = useRef(0)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      catalogSeq.current += 1
      detailSeq.current += 1
    }
  }, [])

  useEffect(() => {
    if (notice === null) return
    const timer = window.setTimeout(() => {
      if (mounted.current) setNotice(null)
    }, 3600)
    return () => { window.clearTimeout(timer) }
  }, [notice])

  const queryCatalog = useCallback(async (text: string, selectedCategory: string): Promise<DiscoverResult> => {
    const trimmed = text.trim()
    return api.discover({
      pageSize: DISCOVER_PAGE_SIZE,
      ...(trimmed === '' ? {} : { q: trimmed }),
      ...(selectedCategory === 'All' ? {} : { category: selectedCategory }),
    })
  }, [])

  const refreshAll = useCallback(async (
    options: { readonly announce?: boolean; readonly text?: string; readonly selectedCategory?: string } = {},
  ): Promise<boolean> => {
    const text = options.text ?? query
    const selectedCategory = options.selectedCategory ?? category
    const seq = ++catalogSeq.current
    const [statusResult, installedResult, catalogResult] = await Promise.allSettled([
      api.status(),
      api.installed(),
      queryCatalog(text, selectedCategory),
    ])
    if (!mounted.current) return false
    let firstError: unknown = null
    if (statusResult.status === 'fulfilled') setStatus(statusResult.value)
    else firstError = statusResult.reason
    if (installedResult.status === 'fulfilled') setInstalled(installedResult.value)
    else firstError ??= installedResult.reason
    if (seq === catalogSeq.current) {
      if (catalogResult.status === 'fulfilled') {
        setCatalog([...catalogResult.value.items])
        setWarning(catalogWarning(catalogResult.value.warning, catalogResult.value.warningCode))
      } else {
        firstError ??= catalogResult.reason
      }
    }
    if (firstError !== null) {
      setFailure(errorText(firstError, copy))
      return false
    }
    setFailure(null)
    if (options.announce === true) setNotice(copy.synced)
    return true
  }, [category, copy.synced, query, queryCatalog])

  useEffect(() => {
    if (started.current) return
    started.current = true
    void refreshAll()
  }, [refreshAll])

  useEffect(() => {
    if (tab !== 'discover') return
    const text = query.trim()
    const seq = ++catalogSeq.current
    const timer = window.setTimeout(() => {
      void queryCatalog(text, category)
        .then((result) => {
          if (!mounted.current || seq !== catalogSeq.current) return
          setCatalog([...result.items])
          setWarning(catalogWarning(result.warning, result.warningCode))
        })
        .catch((error: unknown) => {
          if (!mounted.current || seq !== catalogSeq.current) return
          setFailure(errorText(error, copy))
        })
    }, 250)
    return () => { window.clearTimeout(timer) }
  }, [category, query, queryCatalog, tab])

  const refresh = useCallback(async () => {
    if (refreshing) return
    setRefreshing(true)
    try {
      await refreshAll({ announce: true })
    } finally {
      if (mounted.current) setRefreshing(false)
    }
  }, [refreshAll, refreshing])

  const openDetail = useCallback(async (name: string) => {
    const seq = ++detailSeq.current
    setFailure(null)
    try {
      const value = await api.detail(name)
      if (mounted.current && seq === detailSeq.current) setDetail(value)
    } catch (error) {
      if (mounted.current && seq === detailSeq.current) setFailure(errorText(error, copy))
    }
  }, [])

  const closeDetail = useCallback(() => {
    detailSeq.current += 1
    setDetail(null)
  }, [])

  const switchTab = useCallback((next: PanelTab) => {
    detailSeq.current += 1
    setDetail(null)
    setTab(next)
  }, [])

  const reloadDetail = useCallback(async (name: string) => {
    const value = await api.detail(name)
    if (mounted.current) {
      setDetail((current) => current !== null && current.name === name ? value : current)
    }
  }, [])

  const installPlugin = useCallback(async (name: string, version: string, reloadAfter: boolean) => {
    setBusy(true)
    setFailure(null)
    try {
      const result = await api.install(name, version)
      if (!mounted.current) return
      setNotice(formatCopy(copy.installToast, { name, version }))
      await refreshAll()
      if (reloadAfter) {
        try {
          await reloadDetail(name)
        } catch (error) {
          if (mounted.current) setFailure(errorText(error, copy))
        }
      }
      if (result.warnings.length > 0 && mounted.current) {
        setNotice(result.notices === undefined
          ? result.warnings.join(' · ')
          : result.notices.map((item) => noticeText(item, copy)).join(' · '))
      }
    } catch (error) {
      if (mounted.current) setFailure(errorText(error, copy))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }, [copy, refreshAll, reloadDetail])

  const togglePlugin = useCallback(async (plugin: InstalledPlugin) => {
    setBusy(true)
    setFailure(null)
    try {
      const result = await api.setEnabled(plugin.name, !plugin.enabled)
      if (!mounted.current) return
      const template = !plugin.enabled ? copy.enabledToast : copy.disabledToast
      setNotice(result.restartRequired ? copy.dangerRestart : formatCopy(template, { name: plugin.displayName }))
      await refreshAll()
      if (detail !== null && detail.name === plugin.name) {
        try {
          await reloadDetail(plugin.name)
        } catch (error) {
          if (mounted.current) setFailure(errorText(error, copy))
        }
      }
    } catch (error) {
      if (mounted.current) setFailure(errorText(error, copy))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }, [copy.dangerRestart, copy.disabledToast, copy.enabledToast, detail, refreshAll, reloadDetail])

  const openShare = useCallback((name: string) => {
    setFailure(null)
    setShareFor(name)
  }, [])

  const handleSubmitted = useCallback((result: SubmissionResult) => {
    const submittedName = shareFor
    setShareFor(null)
    const label = submissionStatusLabel(result.submission.status, copy)
    setNotice(result.submission.status === 'submitted' ? copy.shareSubmitted : `${copy.submissionStatus}: ${label}`)
    void (async () => {
      await refreshAll()
      if (submittedName !== null && detail !== null && detail.name === submittedName) {
        try {
          await reloadDetail(submittedName)
        } catch (error) {
          if (mounted.current) setFailure(errorText(error, copy))
        }
      }
    })()
  }, [copy, detail, refreshAll, reloadDetail, shareFor])

  const filteredInstalled = useMemo(() => {
    const list = installed ?? []
    const q = query.trim().toLowerCase()
    if (q === '') return list
    return list.filter((plugin) =>
      plugin.displayName.toLowerCase().includes(q) ||
      plugin.name.toLowerCase().includes(q) ||
      (plugin.description ?? '').toLowerCase().includes(q))
  }, [installed, query])

  const installedByName = useMemo(
    () => new Map((installed ?? []).map((plugin) => [plugin.name, plugin])),
    [installed],
  )
  const detailInstalled = detail === null ? null : installedByName.get(detail.name) ?? null

  const openAddPlugin = useCallback(() => {
    setFailure(null)
    setAddOpen(true)
  }, [])

  const warningText = warning === null ? null : noticeText(warning, copy)
  let content: ReactNode
  if (detail !== null) {
    content = (
      <DetailView
        detail={detail}
        installedItem={detailInstalled}
        copy={copy}
        language={language}
        busy={busy}
        onBack={closeDetail}
        onInstall={(version) => { void installPlugin(detail.name, version, true) }}
        onToggle={() => { if (detailInstalled !== null) void togglePlugin(detailInstalled) }}
        onShare={() => openShare(detail.name)}
      />
    )
  } else if (tab === 'installed') {
    content = (
      <div className="hqpm-tabbody">
        <div className="hqpm-section-head">
          <h2 className="hqpm-section-title">{copy.installedHeading}</h2>
          <label className="hqpm-search">
            <SearchIcon size={14} className="hqpm-search__icon" />
            <input
              type="search"
              className="hqpm-input"
              value={query}
              placeholder={copy.installedSearchPlaceholder}
              aria-label={copy.installedSearchPlaceholder}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </div>
        <div className="hqpm-list-card">
          {installed === null
            ? <p className="hqpm-empty">{copy.loading}</p>
            : filteredInstalled.length === 0
              ? (
                <p className="hqpm-empty">
                  {installed.length === 0
                    ? copy.emptyInstalled
                    : formatCopy(copy.emptyInstalledMatch, { query: query.trim() })}
                </p>
              )
              : (
                <ul className="hqpm-list">
                  {filteredInstalled.map((plugin) => (
                    <InstalledRow
                      key={plugin.name}
                      plugin={plugin}
                      copy={copy}
                      busy={busy}
                      onOpen={() => { void openDetail(plugin.name) }}
                      onToggle={() => { void togglePlugin(plugin) }}
                      onShare={() => openShare(plugin.name)}
                    />
                  ))}
                </ul>
              )}
        </div>
      </div>
    )
  } else {
    content = (
      <div className="hqpm-tabbody">
        <label className="hqpm-search hqpm-search--wide">
          <SearchIcon size={15} className="hqpm-search__icon" />
          <input
            type="search"
            className="hqpm-input hqpm-input--lg"
            value={query}
            placeholder={copy.discoverSearchPlaceholder}
            aria-label={copy.discoverSearchPlaceholder}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="hqpm-pills" role="group" aria-label={copy.category}>
          {DISCOVER_CATEGORIES.map((option) => {
            const active = category === option
            return (
              <button
                key={option}
                type="button"
                className={`hqpm-pill${active ? ' hqpm-pill--active' : ''}`}
                aria-pressed={active}
                onClick={() => setCategory(option)}
              >
                {option === 'All' ? copy.categoryAll : categoryLabel(option, copy)}
              </button>
            )
          })}
        </div>
        <div className="hqpm-list-card">
          {catalog === null
            ? <p className="hqpm-empty">{copy.loading}</p>
            : catalog.length === 0
              ? (
                <p className="hqpm-empty">
                  {status?.reachable === false && query.trim() === '' && category === 'All'
                    ? copy.notReachable
                    : query.trim() !== '' || category !== 'All'
                      ? copy.emptyDiscoverMatch
                      : copy.emptyCatalog}
                </p>
              )
              : (
                <ul className="hqpm-list">
                  {catalog.map((item) => (
                    <DiscoverRow
                      key={item.name}
                      item={item}
                      copy={copy}
                      language={language}
                      busy={busy}
                      onOpen={() => { void openDetail(item.name) }}
                      onInstall={() => {
                        if (item.latestVersion !== undefined) {
                          void installPlugin(item.name, item.latestVersion, false)
                        }
                      }}
                    />
                  ))}
                </ul>
              )}
        </div>
      </div>
    )
  }

  return (
    <div className="hqpm-page">
      <header className="hqpm-header">
        <div className="hqpm-header__left">
          <div className="hqpm-tabs" role="tablist" aria-label={copy.title}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'installed'}
              className={`hqpm-tab${tab === 'installed' ? ' hqpm-tab--active' : ''}`}
              onClick={() => switchTab('installed')}
            >
              {copy.tabInstalled}
              {installed === null ? null : <span className="hqpm-tab__count">{installed.length}</span>}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'discover'}
              className={`hqpm-tab${tab === 'discover' ? ' hqpm-tab--active' : ''}`}
              onClick={() => switchTab('discover')}
            >
              {copy.tabDiscover}
            </button>
          </div>
          {status === null
            ? null
            : (
              <a
                className="hqpm-source"
                href={status.marketBaseUrl}
                target="_blank"
                rel="noreferrer noopener"
                title={copy.openMarket}
              >
                <span className="hqpm-source__url">{status.marketBaseUrl}</span>
                <ArrowUpRightIcon size={12} />
                {status.authenticated
                  ? null
                  : <span className="hqpm-source__auth" title={copy.signInNeeded}>{copy.signInShort}</span>}
              </a>
            )}
        </div>
        <div className="hqpm-header__actions">
          <button
            type="button"
            className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm"
            disabled={refreshing}
            onClick={() => { void refresh() }}
          >
            <RefreshIcon size={14} className={refreshing ? 'hqpm-spin' : undefined} />
            {copy.refresh}
          </button>
          <button
            type="button"
            className="hqpm-btn hqpm-btn--primary hqpm-btn--sm"
            title={copy.addPlugin}
            onClick={openAddPlugin}
          >
            <PlusIcon size={14} />
            {copy.addPlugin}
          </button>
        </div>
      </header>

      <div className="hqpm-scroll">
        <div className="hqpm-shell">
          {failure === null
            ? null
            : (
              <InlineAlert tone="error" onDismiss={() => setFailure(null)} dismissLabel={copy.close}>
                {failure}
              </InlineAlert>
            )}
          {warningText === null || warningText === failure ? null : <InlineAlert tone="warning">{warningText}</InlineAlert>}
          {content}
        </div>
      </div>

      {addOpen
        ? (
          <AddPluginDialog
            copy={copy}
            onClose={() => setAddOpen(false)}
            onChanged={() => { void refreshAll() }}
            onNotice={(text) => setNotice(text)}
          />
        )
        : null}

      {shareFor === null
        ? null
        : (
          <ShareDialog
            key={shareFor}
            name={shareFor}
            copy={copy}
            onClose={() => setShareFor(null)}
            onSubmitted={handleSubmitted}
          />
        )}

      {notice === null
        ? null
        : (
          <div className="hqpm-toast" role="status">
            <CheckCircleIcon size={16} className="hqpm-toast__icon" />
            <span>{notice}</span>
          </div>
        )}
    </div>
  )
}

/** Backwards-compatible alias for the old panel export name. */
export const MarketPanel = MarketPage

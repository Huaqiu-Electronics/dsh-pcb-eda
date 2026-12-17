/**
 * The plugin-market panel: Discover, Installed, Detail and Share.
 *
 * Deliberately one component file. The four experiences share one selection
 * state and one "what am I waiting for" flag; splitting them into four modules
 * would only spread that state across files without making any of them
 * simpler.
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
import { createElement, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type {
  DiscoverItem,
  InstalledPlugin,
  InstallState,
  MarketStatus,
  MarketSubmissionStatus,
  PluginDetailView,
  SharePreview,
  SubmissionResult,
} from '../shared/contracts'
import { ApiError, api } from './api'
import type { MarketCopy } from './locales'

const h = createElement

export type PanelTab = 'discover' | 'installed'

export interface MarketPanelProps {
  readonly copy: MarketCopy
  readonly onClose: () => void
}

/** Human message for any failure, preferring the Host's own sentence. */
function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  return error instanceof Error ? error.message : String(error)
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

function stateLabel(state: InstallState, copy: MarketCopy): string {
  switch (state) {
    case 'installed':
      return copy.installed
    case 'update_available':
      return copy.updateAvailable
    case 'incompatible':
      return copy.incompatible
    default:
      return copy.notInstalled
  }
}

/** One catalog card. */
function DiscoverCard(props: {
  readonly item: DiscoverItem
  readonly copy: MarketCopy
  readonly busy: boolean
  readonly onOpen: () => void
  readonly onInstall: () => void
}) {
  const { item, copy, busy } = props
  const compatible = item.compatible
  const actionLabel = item.installState === 'update_available' ? copy.update : copy.install
  return h(
    'li',
    { className: 'hqpm-card' },
    h(
      'button',
      { className: 'hqpm-card__main', type: 'button', onClick: props.onOpen },
      h('span', { className: 'hqpm-card__title' }, item.displayName),
      h('span', { className: 'hqpm-card__name' }, item.name),
      h('span', { className: 'hqpm-card__desc' }, item.description),
      h(
        'span',
        { className: 'hqpm-card__meta' },
        h('span', { className: 'hqpm-chip' }, item.category),
        item.installedVersion === null
          ? null
          : h('span', { className: 'hqpm-chip hqpm-chip--installed' }, `v${item.installedVersion}`),
        h(
          'span',
          { className: `hqpm-chip hqpm-chip--${item.installState}` },
          stateLabel(item.installState, copy),
        ),
      ),
    ),
    h(
      'button',
      {
        className: 'hqpm-button',
        type: 'button',
        disabled: busy || !compatible || item.installState === 'installed',
        onClick: props.onInstall,
      },
      actionLabel,
    ),
  )
}

/** One installed-plugin row. */
function InstalledRow(props: {
  readonly plugin: InstalledPlugin
  readonly copy: MarketCopy
  readonly busy: boolean
  readonly onOpen: () => void
  readonly onToggle: () => void
  readonly onShare: () => void
}) {
  const { plugin, copy, busy } = props
  return h(
    'li',
    { className: 'hqpm-card' },
    h(
      'button',
      { className: 'hqpm-card__main', type: 'button', onClick: props.onOpen },
      h('span', { className: 'hqpm-card__title' }, plugin.displayName),
      h('span', { className: 'hqpm-card__name' }, plugin.name),
      h(
        'span',
        { className: 'hqpm-card__meta' },
        plugin.version === null ? null : h('span', { className: 'hqpm-chip' }, `v${plugin.version}`),
        h('span', { className: 'hqpm-chip' }, plugin.enabled ? copy.enable : copy.disable),
        h('span', { className: 'hqpm-chip' }, `${plugin.rowCount} rows`),
        plugin.submission === undefined || plugin.submission === null || plugin.submission.version !== plugin.version
          ? null
          : h(
            'span',
            { className: `hqpm-chip hqpm-chip--${plugin.submission.status}` },
            submissionStatusLabel(plugin.submission.status, copy),
          ),
        plugin.eligibility.eligible
          ? h('span', { className: 'hqpm-chip hqpm-chip--installed' }, copy.share)
          : h('span', { className: 'hqpm-chip' }, plugin.sourceKind),
      ),
    ),
    h(
      'span',
      { className: 'hqpm-card__actions' },
      h(
        'button',
        { className: 'hqpm-button hqpm-button--ghost', type: 'button', disabled: busy, onClick: props.onToggle },
        plugin.enabled ? copy.disable : copy.enable,
      ),
      h(
        'button',
        {
          className: 'hqpm-button hqpm-button--ghost',
          type: 'button',
          disabled: busy || !plugin.eligibility.eligible,
          // The Host's own reason, always visible next to a disabled button.
          title: plugin.eligibility.reason,
          onClick: props.onShare,
        },
        copy.share,
      ),
    ),
  )
}

/** The Share dialog: preview first, upload second, submit third. */
function ShareDialog(props: {
  readonly name: string
  readonly copy: MarketCopy
  readonly onClose: () => void
  readonly onSubmitted: (result: SubmissionResult) => void
}) {
  const { copy, name } = props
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
        if (live) setFailure(errorMessage(error))
      })
    return () => {
      live = false
    }
  }, [name])

  const submit = useCallback(async () => {
    setBusy(true)
    setFailure(null)
    try {
      const result = await api.shareSubmit({
        name,
        category,
        ...(releaseNotes.trim() === '' ? {} : { releaseNotes: releaseNotes.trim() }),
      })
      props.onSubmitted(result)
    } catch (error) {
      setFailure(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }, [category, name, releaseNotes, props])

  return h(
    'div',
    { className: 'hqpm-scrim', role: 'presentation' },
    h(
      'div',
      { className: 'hqpm-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': copy.shareTitle },
      h('div', { className: 'hqpm-dialog__header' }, copy.shareTitle),
      h(
        'div',
        { className: 'hqpm-dialog__body' },
        failure === null ? null : h('p', { className: 'hqpm-error' }, failure),
        preview === null
          ? h('p', { className: 'hqpm-muted' }, copy.loading)
          : h(
            'div',
            null,
            h('p', { className: 'hqpm-muted' }, `${preview.name}@${preview.version} · ${preview.fileCount} files · ${preview.byteSize} bytes`),
            h('p', { className: 'hqpm-muted' }, `${copy.shareDigest} ${preview.sha512.slice(0, 16)}…`),
            h('p', { className: 'hqpm-label' }, copy.shareFiles),
            h(
              'ul',
              { className: 'hqpm-filelist' },
              ...preview.files.slice(0, 200).map((file) => h('li', { key: file }, file)),
            ),
            preview.excluded.length === 0
              ? null
              : h(
                'details',
                { className: 'hqpm-details' },
                h('summary', null, copy.shareExcluded),
                h(
                  'ul',
                  { className: 'hqpm-filelist' },
                  ...preview.excluded.slice(0, 200).map((file) => h('li', { key: file }, file)),
                ),
              ),
            preview.warnings.length === 0
              ? null
              : h(
                'ul',
                { className: 'hqpm-warnings' },
                ...preview.warnings.map((warning) => h('li', { key: warning }, warning)),
              ),
            h(
              'label',
              { className: 'hqpm-field' },
              h('span', null, copy.category),
              h(
                'select',
                { value: category, onChange: (event: Event) => setCategory((event.target as HTMLSelectElement).value) },
                ...['pcb', 'schematic', 'library', 'manufacturing', 'workflow', 'other'].map((value) =>
                  h('option', { key: value, value }, value)),
              ),
            ),
            h(
              'label',
              { className: 'hqpm-field' },
              h('span', null, copy.releaseNotes),
              h('textarea', {
                rows: 3,
                value: releaseNotes,
                onChange: (event: Event) => setReleaseNotes((event.target as HTMLTextAreaElement).value),
              }),
            ),
          ),
      ),
      h(
        'div',
        { className: 'hqpm-dialog__footer' },
        h(
          'button',
          { className: 'hqpm-button hqpm-button--ghost', type: 'button', onClick: props.onClose },
          copy.close,
        ),
        h(
          'button',
          {
            className: 'hqpm-button',
            type: 'button',
            disabled: busy || preview === null,
            onClick: () => void submit(),
          },
          busy ? copy.shareUploading : copy.shareConfirm,
        ),
      ),
    ),
  )
}

/** The detail view for one catalog plugin. */
function DetailView(props: {
  readonly detail: PluginDetailView
  readonly copy: MarketCopy
  readonly busy: boolean
  readonly onBack: () => void
  readonly onInstall: (version: string) => void
  readonly onShare: () => void
}) {
  const { detail, copy, busy } = props
  const requirements = [detail.compatibility.dsh, detail.compatibility.minManagerVersion]
    .filter((value): value is string => typeof value === 'string' && value !== '')
  return h(
    'div',
    { className: 'hqpm-detail' },
    h(
      'div',
      { className: 'hqpm-detail__head' },
      h('button', { className: 'hqpm-button hqpm-button--ghost', type: 'button', onClick: props.onBack }, copy.detailBack),
      h('span', { className: 'hqpm-chip hqpm-chip--' + detail.installState }, stateLabel(detail.installState, copy)),
    ),
    h('h2', { className: 'hqpm-detail__title' }, detail.displayName),
    h('p', { className: 'hqpm-muted' }, detail.name),
    h('p', null, detail.description),
    requirements.length === 0
      ? null
      : h('p', { className: 'hqpm-muted' }, `${copy.compatibility}: ${requirements.join(' · ')}`),
    detail.eligibility === null
      ? null
      : h(
        'p',
        { className: 'hqpm-muted' },
        `${copy.share}: ${detail.eligibility.reason}`,
      ),
    h('h3', { className: 'hqpm-label' }, copy.versions),
    h(
      'ul',
      { className: 'hqpm-versions' },
      ...detail.versions.map((version) =>
        h(
          'li',
          { key: version.version, className: 'hqpm-version' },
          h('span', null, version.version),
          h('span', { className: 'hqpm-muted' }, version.compatibility.dsh ?? ''),
          h(
            'button',
            {
              className: 'hqpm-button',
              type: 'button',
              disabled: busy || version.version === detail.installedVersion,
              onClick: () => props.onInstall(version.version),
            },
            version.version === detail.installedVersion
              ? copy.installed
              : detail.installedVersion === null ? copy.install : copy.update,
          ),
        ),
      ),
    ),
    detail.submission === null
      ? null
      : h(
        'div',
        { className: 'hqpm-submission' },
        h('h3', { className: 'hqpm-label' }, copy.submissionStatus),
        h('p', null, `${detail.submission.version} · ${submissionStatusLabel(detail.submission.status, copy)}`),
        h('p', { className: 'hqpm-muted' }, `${copy.submittedAt} ${detail.submission.submittedAt ?? '—'}`),
        detail.submission.rejectionReason === null
          ? null
          : h('p', { className: 'hqpm-error' }, `${copy.rejectionReason}: ${detail.submission.rejectionReason}`),
      ),
  )
}

/**
 * The panel root.
 *
 * @param props - copy plus the close callback the mount owns.
 */
export function MarketPanel(props: MarketPanelProps): ReactElement {
  const { copy } = props
  const [tab, setTab] = useState<PanelTab>('discover')
  const [status, setStatus] = useState<MarketStatus | null>(null)
  const [catalog, setCatalog] = useState<DiscoverItem[] | null>(null)
  const [installed, setInstalled] = useState<InstalledPlugin[] | null>(null)
  const [detail, setDetail] = useState<PluginDetailView | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [shareFor, setShareFor] = useState<string | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const loadInstalled = useCallback(async () => {
    try {
      const items = await api.installed()
      if (mounted.current) setInstalled(items)
    } catch (error) {
      if (mounted.current) setFailure(errorMessage(error))
    }
  }, [])

  const loadCatalog = useCallback(async (text: string) => {
    try {
      const result = await api.discover({ pageSize: 48, ...(text === '' ? {} : { q: text }) })
      if (!mounted.current) return
      setCatalog([...result.items])
      if (result.warning !== undefined) setNotice(result.warning)
    } catch (error) {
      if (mounted.current) setFailure(errorMessage(error))
    }
  }, [])

  useEffect(() => {
    api.status()
      .then((value) => {
        if (mounted.current) setStatus(value)
      })
      .catch((error: unknown) => {
        if (mounted.current) setFailure(errorMessage(error))
      })
    void loadInstalled()
    void loadCatalog('')
  }, [loadCatalog, loadInstalled])

  const refresh = useCallback(async () => {
    setFailure(null)
    setNotice(null)
    await Promise.all([loadInstalled(), loadCatalog(query)])
  }, [loadCatalog, loadInstalled, query])

  const run = useCallback(async (action: () => Promise<string | null>) => {
    setBusy(true)
    setFailure(null)
    setNotice(null)
    try {
      const message = await action()
      if (message !== null && mounted.current) setNotice(message)
      await refresh()
    } catch (error) {
      if (mounted.current) setFailure(errorMessage(error))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }, [refresh])

  const openDetail = useCallback(async (name: string) => {
    setFailure(null)
    try {
      setDetail(await api.detail(name))
    } catch (error) {
      // A locally installed plugin the catalog does not list is normal: the
      // Installed list must stay usable while the detail view says why it has
      // no catalog entry.
      setFailure(errorMessage(error))
    }
  }, [])

  const body = useMemo(() => {
    if (detail !== null) {
      return h(DetailView, {
        detail,
        copy,
        busy,
        onBack: () => setDetail(null),
        onInstall: (version: string) => {
          void run(async () => {
            const result = await api.install(detail.name, version)
            return result.warnings.length === 0 ? null : result.warnings.join(' · ')
          })
          setDetail(null)
        },
        onShare: () => {
          setShareFor(detail.name)
          setDetail(null)
        },
      })
    }

    if (tab === 'installed') {
      if (installed === null) return h('p', { className: 'hqpm-muted' }, copy.loading)
      if (installed.length === 0) return h('p', { className: 'hqpm-muted' }, copy.emptyInstalled)
      return h(
        'ul',
        { className: 'hqpm-list' },
        ...installed.map((plugin) =>
          h(InstalledRow, {
            key: plugin.name,
            plugin,
            copy,
            busy,
            onOpen: () => void openDetail(plugin.name),
            onToggle: () => {
              void run(async () => {
                const result = await api.setEnabled(plugin.name, !plugin.enabled)
                return result.restartRequired ? copy.dangerRestart : null
              })
            },
            onShare: () => setShareFor(plugin.name),
          })),
      )
    }

    if (catalog === null) return h('p', { className: 'hqpm-muted' }, copy.loading)
    if (catalog.length === 0) {
      return h('p', { className: 'hqpm-muted' }, status?.reachable === false ? copy.notReachable : copy.emptyCatalog)
    }
    return h(
      'ul',
      { className: 'hqpm-list' },
      ...catalog.map((item) =>
        h(DiscoverCard, {
          key: item.name,
          item,
          copy,
          busy,
          onOpen: () => void openDetail(item.name),
          onInstall: () => {
            void run(async () => {
              if (item.latestVersion === undefined) return null
              const result = await api.install(item.name, item.latestVersion)
              return result.warnings.length === 0 ? null : result.warnings.join(' · ')
            })
          },
        })),
    )
  }, [busy, catalog, copy, detail, installed, openDetail, run, status, tab])

  return h(
    'div',
    { className: 'hqpm-root' },
    h(
      'div',
      { className: 'hqpm-header' },
      h('span', { className: 'hqpm-header__title' }, copy.title),
      h(
        'span',
        { className: 'hqpm-tabs' },
        h(
          'button',
          { className: `hqpm-tab${tab === 'discover' && detail === null ? ' hqpm-tab--active' : ''}`, type: 'button', onClick: () => { setDetail(null); setTab('discover') } },
          copy.tabDiscover,
        ),
        h(
          'button',
          { className: `hqpm-tab${tab === 'installed' && detail === null ? ' hqpm-tab--active' : ''}`, type: 'button', onClick: () => { setDetail(null); setTab('installed') } },
          copy.tabInstalled,
        ),
      ),
      h('button', { className: 'hqpm-button hqpm-button--ghost', type: 'button', onClick: () => void refresh() }, copy.refresh),
      h('button', { className: 'hqpm-button hqpm-button--ghost', type: 'button', onClick: props.onClose }, copy.close),
    ),
    h(
      'div',
      { className: 'hqpm-toolbar' },
      h('input', {
        className: 'hqpm-input',
        type: 'search',
        placeholder: copy.search,
        value: query,
        onInput: (event: Event) => setQuery((event.target as HTMLInputElement).value),
        onKeyDown: (event: Event) => {
          if ((event as KeyboardEvent).key === 'Enter') void loadCatalog(query)
        },
      }),
      status === null
        ? null
        : h(
          'span',
          { className: 'hqpm-status' },
          status.marketBaseUrl,
          status.authenticated ? '' : ' · ' + copy.signInNeeded,
        ),
    ),
    failure === null ? null : h('p', { className: 'hqpm-error' }, failure),
    notice === null ? null : h('p', { className: 'hqpm-notice' }, notice),
    h('div', { className: 'hqpm-content' }, body),
    shareFor === null
      ? null
      : h(ShareDialog, {
        name: shareFor,
        copy,
        onClose: () => setShareFor(null),
        onSubmitted: (result: SubmissionResult) => {
          setShareFor(null)
          const label = submissionStatusLabel(result.submission.status, copy)
          setNotice(result.submission.status === 'submitted' ? copy.shareSubmitted : `${copy.submissionStatus}: ${label}`)
          void refresh()
        },
      }),
  )
}

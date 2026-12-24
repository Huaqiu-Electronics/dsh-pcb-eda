/**
 * The Plugin Market workspace page (v2): Discover, Installed, Share Artifact,
 * My Submissions and the Artifact Detail modal, rendered inside DSH's main
 * column.
 *
 * Deliberately one component tree. The four experiences share one selection
 * state, one catalog filter and one "what am I waiting for" flag; splitting
 * them into four modules would only spread that state across files without
 * making any of them simpler.
 *
 * Rules the UI follows:
 *
 * - **The Host is asked, never assumed.** Every button that changes the
 *   machine calls the Host and renders the answer — including the answer
 *   "restart required".
 * - **Updates are explicit.** Nothing polls on a timer: the count refreshes on
 *   workspace load, after a mutation, and when the user presses Check updates.
 * - **The renderer knows nothing secret.** It talks only to this plugin's own
 *   same-origin routes; the marketplace base URL and Huaqiu token stay in the
 *   Host half.
 *
 * @module @huaqiu/dsh-plugin-market/client/app
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from 'react'
import type {
  ArtifactDetailView,
  ArtifactType,
  DiscoverItem,
  DiscoverResult,
  InstalledItem,
  InstallResult,
  MarketCategory,
  MarketSubmission,
  MarketSubmissionStatus,
  MarketVersionSummary,
  MySubmissionsResult,
  PendingSubmissionView,
  ShareCandidate,
  SharePreview,
} from '../shared/contracts'
import { ApiError, api } from './api'
import { AddPluginDialog } from './add-dialog'
import {
  errorText,
  formatByteSize,
  hostErrorText,
  messageText,
  noticeText,
  sourceKindLabel,
} from './messages'
import {
  AlertCircleIcon,
  AlertTriangleIcon,
  ArrowUpCircleIcon,
  CheckCircleIcon,
  CheckIcon,
  ClockIcon,
  DownloadIcon,
  FileTextIcon,
  InfoIcon,
  PackageIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  ShareIcon,
  SparklesIcon,
  TrashIcon,
  UploadIcon,
  XIcon,
} from './icons'
import { formatCopy, type MarketCopy, type MarketLanguage } from './locales'
import {
  checkUpdatesNow,
  getMarketState,
  loadWorkspace,
  refreshAfterMutation,
  subscribeMarket,
} from './state'

export type PanelTab = 'discover' | 'installed' | 'share' | 'submissions'

export interface MarketPageProps {
  readonly copy: MarketCopy
  readonly language?: MarketLanguage
}

const DISCOVER_PAGE_SIZE = 24

/** The marker file the packaging service injects into every share archive. */
const MARKET_METADATA_FILENAME = 'huaqiu-market.json'

const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

const LICENSE_OPTIONS = [
  'MIT',
  'Apache-2.0',
  'GPL-3.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'LGPL-3.0',
  'MPL-2.0',
  'Proprietary',
  'Other',
] as const

function keyOf(value: { readonly type: ArtifactType; readonly name: string }): string {
  return `${value.type}:${value.name}`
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

function typeLabel(type: ArtifactType, copy: MarketCopy): string {
  return type === 'plugin' ? copy.typePlugin : copy.typeSkill
}

/** Human label for an API category; unknown values stay readable verbatim. */
function categoryName(id: string, categories: readonly MarketCategory[], copy: MarketCopy): string {
  const found = categories.find((category) => category.id === id)
  if (found !== undefined) return found.name
  switch (id) {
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
      return id
  }
}

function licenseText(license: string, licenseName?: string | null): string {
  return license === 'Other' && typeof licenseName === 'string' && licenseName !== '' ? licenseName : license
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

/** Compare two SemVer strings by numeric core; pre-release is treated as lower. */
function compareVersions(a: string, b: string): number {
  const parse = (value: string): { core: number[]; pre: string } => {
    const [corePart, pre = ''] = value.split('-', 2)
    const [main] = (corePart ?? '').split('+', 1)
    const core = (main ?? '').split('.').map((part) => {
      const parsed = Number.parseInt(part, 10)
      return Number.isFinite(parsed) ? parsed : 0
    })
    return { core, pre }
  }
  const left = parse(a)
  const right = parse(b)
  for (let index = 0; index < 3; index += 1) {
    const delta = (left.core[index] ?? 0) - (right.core[index] ?? 0)
    if (delta !== 0) return delta > 0 ? 1 : -1
  }
  if (left.pre === right.pre) return 0
  if (left.pre === '') return 1
  if (right.pre === '') return -1
  return left.pre > right.pre ? 1 : -1
}

function candidateReason(candidate: ShareCandidate, copy: MarketCopy): string {
  if (candidate.reasonCode !== undefined) return messageText(candidate.reasonCode, candidate.reason ?? '', copy)
  return candidate.reason ?? ''
}

function candidateLabel(candidate: ShareCandidate, copy: MarketCopy): string {
  const type = typeLabel(candidate.type, copy)
  if (!candidate.eligible) {
    return formatCopy(copy.shareCandidateIneligible, {
      type,
      name: candidate.name,
      reason: candidateReason(candidate, copy),
    })
  }
  if (candidate.version !== null) {
    return formatCopy(copy.shareCandidateLabel, { type, name: candidate.name, version: candidate.version })
  }
  return formatCopy(copy.shareCandidateLabelNoVersion, { type, name: candidate.name })
}

function installNotice(result: InstallResult, copy: MarketCopy): string {
  const base = formatCopy(copy.installToast, { name: result.name, version: result.version })
  const notices = result.notices?.map((item) => noticeText(item, copy)).join(' · ') ?? ''
  const merged = notices === '' ? base : `${base} · ${notices}`
  return result.restartRequired ? `${merged} · ${copy.dangerRestart}` : merged
}

function InlineAlert(props: {
  readonly tone: 'error' | 'warning'
  readonly children: ReactNode
  readonly onDismiss?: () => void
  readonly dismissLabel?: string
}) {
  const Icon = props.tone === 'error' ? AlertCircleIcon : AlertTriangleIcon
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

function TypeIcon(props: { readonly type: ArtifactType; readonly size?: 'md' | 'sm' }) {
  const px = props.size === 'sm' ? 14 : 18
  return (
    <span className={`hqpm-type-icon hqpm-type-icon--${props.type}${props.size === 'sm' ? ' hqpm-type-icon--sm' : ''}`} aria-hidden="true">
      {props.type === 'plugin' ? <PackageIcon size={px} /> : <SparklesIcon size={px} />}
    </span>
  )
}

interface ShareFormState {
  readonly displayName: string
  readonly version: string
  readonly shortDescription: string
  readonly longDescription: string
  readonly categoryId: string
  readonly license: string
  readonly licenseName: string
  readonly repositoryUrl: string
  readonly releaseNotes: string
}

const EMPTY_FORM: ShareFormState = {
  displayName: '',
  version: '',
  shortDescription: '',
  longDescription: '',
  categoryId: '',
  license: 'MIT',
  licenseName: '',
  repositoryUrl: '',
  releaseNotes: '',
}

interface ToastState {
  readonly seq: number
  readonly text: string
}

/**
 * The Plugin Market page.
 *
 * @param props - localized copy and the active host language.
 */
export function MarketPage(props: MarketPageProps): ReactElement {
  const { copy, language = 'zh' } = props
  const shared = useSyncExternalStore(subscribeMarket, getMarketState, getMarketState)
  const status = shared.status
  const availableUpdates = shared.availableUpdates
  const lastCheckedAt = shared.lastCheckedAt ?? status?.lastCheckedAt ?? null

  const [tab, setTab] = useState<PanelTab>('discover')
  const [notice, setNotice] = useState<ToastState | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [addOpen, setAddOpen] = useState(false)

  const showNotice = useCallback((text: string) => {
    setNotice((prev) => ({ seq: (prev?.seq ?? 0) + 1, text }))
  }, [])
  useEffect(() => {
    if (notice === null) return
    const timer = setTimeout(() => setNotice(null), 4500)
    return () => clearTimeout(timer)
  }, [notice])

  // Refresh the shared status + update count when the workspace mounts.
  useEffect(() => {
    void loadWorkspace()
  }, [])

  // Backend-driven categories for filter pills and the share metadata form.
  const [categories, setCategories] = useState<MarketCategory[]>([])
  useEffect(() => {
    let cancelled = false
    api.categories()
      .then((result) => {
        if (!cancelled) setCategories(result.items.filter((category) => category.enabled))
      })
      .catch(() => {
        // Category pills simply fall back to "All"; the form reports missing input.
      })
    return () => {
      cancelled = true
    }
  }, [])
  const defaultCategoryId = useMemo(
    () => categories.find((category) => category.id === 'other')?.id ?? categories[0]?.id ?? '',
    [categories],
  )

  // ── Discover ──────────────────────────────────────────────────────────────
  const [searchInput, setSearchInput] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(searchInput.trim()), 300)
    return () => clearTimeout(timer)
  }, [searchInput])
  const [typeFilter, setTypeFilter] = useState<'all' | ArtifactType>('all')
  const [categoryId, setCategoryId] = useState('all')
  const [discover, setDiscover] = useState<DiscoverResult | null>(null)
  const [discoverLoading, setDiscoverLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [catalogWarning, setCatalogWarning] = useState<string | null>(null)
  const [discoverVersion, setDiscoverVersion] = useState(0)
  const discoverReq = useRef(0)

  const discoverFilterArgs = useCallback(
    () => ({
      type: typeFilter,
      ...(debouncedQuery === '' ? {} : { q: debouncedQuery }),
      ...(categoryId === 'all' ? {} : { category: categoryId }),
      sort: 'updated' as const,
    }),
    [typeFilter, debouncedQuery, categoryId],
  )

  useEffect(() => {
    const req = ++discoverReq.current
    setDiscoverLoading(true)
    api.discover({ page: 1, pageSize: DISCOVER_PAGE_SIZE, ...discoverFilterArgs() })
      .then((result) => {
        if (req !== discoverReq.current) return
        setDiscover(result)
        setCatalogWarning(result.warning === undefined
          ? null
          : noticeText({ code: result.warningCode ?? '', text: result.warning }, copy))
      })
      .catch((error) => {
        if (req !== discoverReq.current) return
        // Non-blocking: keep whatever list is already on screen and show a banner.
        setCatalogWarning(errorText(error, copy))
      })
      .finally(() => {
        if (req === discoverReq.current) setDiscoverLoading(false)
      })
  }, [discoverFilterArgs, discoverVersion, copy])

  const loadMore = useCallback(async () => {
    if (discover === null || loadingMore || discover.page >= discover.totalPages) return
    const req = discoverReq.current
    setLoadingMore(true)
    try {
      const result = await api.discover({ page: discover.page + 1, pageSize: DISCOVER_PAGE_SIZE, ...discoverFilterArgs() })
      if (req !== discoverReq.current) return
      setDiscover((prev) => (prev === null ? result : { ...result, items: [...prev.items, ...result.items] }))
      setCatalogWarning(result.warning === undefined
        ? null
        : noticeText({ code: result.warningCode ?? '', text: result.warning }, copy))
    } catch (error) {
      setCatalogWarning(errorText(error, copy))
    } finally {
      setLoadingMore(false)
    }
  }, [discover, loadingMore, discoverFilterArgs, copy])

  // ── Installed ─────────────────────────────────────────────────────────────
  const [installed, setInstalled] = useState<InstalledItem[] | null>(null)
  const [installedVersion, setInstalledVersion] = useState(0)
  const [installedError, setInstalledError] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    api.installed()
      .then((items) => {
        if (cancelled) return
        setInstalled(items)
        setInstalledError(null)
      })
      .catch((error) => {
        if (cancelled) return
        setInstalled((prev) => prev ?? [])
        setInstalledError(errorText(error, copy))
      })
    return () => {
      cancelled = true
    }
  }, [installedVersion, copy])

  const [installingKey, setInstallingKey] = useState<string | null>(null)
  const [updatingKey, setUpdatingKey] = useState<string | null>(null)
  const [removingKey, setRemovingKey] = useState<string | null>(null)
  const [updatingAll, setUpdatingAll] = useState(false)
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const [updateResults, setUpdateResults] = useState<Record<string, { readonly ok: boolean; readonly message: string }>>({})

  // ── Share ─────────────────────────────────────────────────────────────────
  const [shareVersion, setShareVersion] = useState(0)
  const [candidates, setCandidates] = useState<readonly ShareCandidate[] | null>(null)
  const [candidatesLoading, setCandidatesLoading] = useState(false)
  const [candidatesError, setCandidatesError] = useState<string | null>(null)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [form, setForm] = useState<ShareFormState>(EMPTY_FORM)
  const [formError, setFormError] = useState<string | null>(null)
  const [resubmitSubmissionId, setResubmitSubmissionId] = useState<string | null>(null)
  const [preview, setPreview] = useState<SharePreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const reloadCatalogAndInstalled = useCallback(() => {
    setInstalledVersion((value) => value + 1)
    setDiscoverVersion((value) => value + 1)
    setShareVersion((value) => value + 1)
  }, [])

  useEffect(() => {
    if (tab !== 'share') return
    let cancelled = false
    setCandidatesLoading(true)
    api.shareCandidates()
      .then((result) => {
        if (cancelled) return
        setCandidates(result.items)
        setCandidatesError(null)
      })
      .catch((error) => {
        if (!cancelled) setCandidatesError(errorText(error, copy))
      })
      .finally(() => {
        if (!cancelled) setCandidatesLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [tab, shareVersion, copy])

  useEffect(() => {
    if (defaultCategoryId === '') return
    setForm((prev) => (prev.categoryId === '' ? { ...prev, categoryId: defaultCategoryId } : prev))
  }, [defaultCategoryId])

  const selected = useMemo(() => {
    if (selectedKey === null || candidates === null) return null
    return candidates.find((candidate) => keyOf(candidate) === selectedKey) ?? null
  }, [candidates, selectedKey])

  const versionText = form.version.trim()
  const versionValid = SEMVER_PATTERN.test(versionText)

  useEffect(() => {
    setPreview(null)
    setPreviewError(null)
    if (tab !== 'share' || selected === null || !selected.eligible || !versionValid) {
      setPreviewLoading(false)
      return
    }
    let cancelled = false
    setPreviewLoading(true)
    const timer = setTimeout(() => {
      api.sharePreview(selected.type, selected.name, versionText)
        .then((result) => {
          if (!cancelled) setPreview(result)
        })
        .catch((error) => {
          if (!cancelled) setPreviewError(errorText(error, copy))
        })
        .finally(() => {
          if (!cancelled) setPreviewLoading(false)
        })
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [tab, selected, versionText, versionValid, copy])

  // ── Submissions ───────────────────────────────────────────────────────────
  const [submissionsVersion, setSubmissionsVersion] = useState(0)
  const [submissions, setSubmissions] = useState<MySubmissionsResult | null>(null)
  const [submissionsLoading, setSubmissionsLoading] = useState(false)
  const [submissionsError, setSubmissionsError] = useState<string | null>(null)
  const [submissionsAuth, setSubmissionsAuth] = useState(false)
  const [retryId, setRetryId] = useState<string | null>(null)

  useEffect(() => {
    if (tab !== 'submissions') return
    let cancelled = false
    setSubmissionsLoading(true)
    setSubmissionsAuth(false)
    setSubmissionsError(null)
    api.submissions({ page: 1, pageSize: 50 })
      .then((result) => {
        if (!cancelled) setSubmissions(result)
      })
      .catch((error) => {
        if (cancelled) return
        if (error instanceof ApiError && (error.status === 401 || error.code === 'unauthorized')) {
          setSubmissionsAuth(true)
          setSubmissions(null)
        } else {
          setSubmissionsError(errorText(error, copy))
        }
      })
      .finally(() => {
        if (!cancelled) setSubmissionsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [tab, submissionsVersion, copy])

  // ── Detail modal ──────────────────────────────────────────────────────────
  const [detailId, setDetailId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ArtifactDetailView | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [selectedVersion, setSelectedVersion] = useState('')
  const [detailInstalling, setDetailInstalling] = useState(false)
  const [detailDownloading, setDetailDownloading] = useState(false)
  const [detailInstallError, setDetailInstallError] = useState<string | null>(null)
  const [detailVersion, setDetailVersion] = useState(0)

  const openDetail = useCallback((id: string) => {
    setDetailId(id)
    setDetail(null)
    setDetailError(null)
    setDetailInstallError(null)
    setSelectedVersion('')
    setDetailLoading(true)
  }, [])

  const closeDetail = useCallback(() => {
    setDetailId(null)
  }, [])

  useEffect(() => {
    if (detailId === null) return
    let cancelled = false
    setDetailLoading(true)
    setDetailError(null)
    api.detail(detailId)
      .then((result) => {
        if (cancelled) return
        setDetail(result)
        setSelectedVersion((prev) => {
          if (prev === '') return result.latestVersion
          if (prev === result.latestVersion) return prev
          return result.versions.some((item) => item.version === prev) ? prev : result.latestVersion
        })
      })
      .catch((error) => {
        if (!cancelled) setDetailError(formatCopy(copy.detailLoadFailed, { message: errorText(error, copy) }))
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false)
      })
    return () => {
      cancelled = true
    }
    // Re-run only when the target, an explicit refresh, or the language changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailId, detailVersion, copy])

  useEffect(() => {
    if (detailId === null) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDetailId(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [detailId])

  // ── Actions ───────────────────────────────────────────────────────────────

  const installCard = useCallback(async (item: DiscoverItem) => {
    const key = keyOf(item)
    setInstallingKey(key)
    setFailure(null)
    try {
      const result = await api.install({ type: item.type, artifactId: item.id, version: item.latestVersion })
      showNotice(installNotice(result, copy))
      reloadCatalogAndInstalled()
      void refreshAfterMutation()
    } catch (error) {
      setFailure(errorText(error, copy))
    } finally {
      setInstallingKey(null)
    }
  }, [copy, reloadCatalogAndInstalled, showNotice])

  const handleCheckUpdates = useCallback(async () => {
    if (checkingUpdates) return
    setCheckingUpdates(true)
    setFailure(null)
    try {
      const result = await checkUpdatesNow()
      showNotice(result.count === 0
        ? copy.checkUpdatesNone
        : formatCopy(copy.checkUpdatesResult, { count: String(result.count) }))
      reloadCatalogAndInstalled()
    } catch (error) {
      setFailure(errorText(error, copy))
    } finally {
      setCheckingUpdates(false)
    }
  }, [checkingUpdates, copy, reloadCatalogAndInstalled, showNotice])

  const updateOne = useCallback(async (item: InstalledItem) => {
    const key = keyOf(item)
    setUpdatingKey(key)
    setFailure(null)
    const name = item.displayName === '' ? item.name : item.displayName
    try {
      const result = await api.update(item.type, item.name)
      if (result.status === 'succeeded') {
        const message = formatCopy(copy.updateResultSucceeded, { name, version: result.installedVersion })
        setUpdateResults((prev) => ({ ...prev, [key]: { ok: true, message } }))
        showNotice(message)
      } else {
        const detailText = result.error === undefined ? copy.errorInstallUpdate : hostErrorText(result.error, copy)
        const message = formatCopy(copy.updateResultFailed, { name, message: detailText })
        setUpdateResults((prev) => ({ ...prev, [key]: { ok: false, message } }))
        showNotice(message)
      }
      reloadCatalogAndInstalled()
      void refreshAfterMutation()
    } catch (error) {
      setFailure(errorText(error, copy))
    } finally {
      setUpdatingKey(null)
    }
  }, [copy, reloadCatalogAndInstalled, showNotice])

  const removeOne = useCallback(async (item: InstalledItem) => {
    const key = keyOf(item)
    setRemovingKey(key)
    setFailure(null)
    try {
      await api.uninstall(item.type, item.name)
      showNotice(formatCopy(copy.removeSuccess, { name: item.displayName === '' ? item.name : item.displayName }))
      setUpdateResults((prev) => {
        if (!(key in prev)) return prev
        const next = { ...prev }
        delete next[key]
        return next
      })
      reloadCatalogAndInstalled()
      void refreshAfterMutation()
      if (detail !== null && detail.type === item.type && detail.name === item.name) {
        setDetailVersion((value) => value + 1)
      }
    } catch (error) {
      setFailure(errorText(error, copy))
    } finally {
      setRemovingKey(null)
    }
  }, [copy, detail, reloadCatalogAndInstalled, showNotice])

  const handleUpdateAll = useCallback(async () => {
    if (updatingAll) return
    setUpdatingAll(true)
    setFailure(null)
    try {
      const batch = await api.updateAll()
      const failedCount = batch.results.filter((result) => result.status === 'failed').length
      const succeededCount = batch.results.length - failedCount
      setUpdateResults((prev) => {
        const next = { ...prev }
        for (const result of batch.results) {
          const key = keyOf(result)
          if (result.status === 'failed') {
            const detailText = result.error === undefined ? copy.errorInstallUpdate : hostErrorText(result.error, copy)
            next[key] = { ok: false, message: formatCopy(copy.updateResultFailed, { name: result.name, message: detailText }) }
          } else {
            next[key] = {
              ok: true,
              message: formatCopy(copy.updateResultSucceeded, { name: result.name, version: result.installedVersion }),
            }
          }
        }
        return next
      })
      showNotice(batch.results.length === 0
        ? copy.upToDate
        : formatCopy(copy.updateAllDone, { succeeded: String(succeededCount), failed: String(failedCount) }))
      reloadCatalogAndInstalled()
      void refreshAfterMutation()
    } catch (error) {
      setFailure(errorText(error, copy))
    } finally {
      setUpdatingAll(false)
    }
  }, [updatingAll, copy, reloadCatalogAndInstalled, showNotice])

  const selectCandidate = useCallback((key: string) => {
    setSelectedKey(key === '' ? null : key)
    setFormError(null)
    setResubmitSubmissionId(null)
    const candidate = candidates?.find((item) => keyOf(item) === key)
    if (candidate === undefined) {
      setForm({ ...EMPTY_FORM, categoryId: defaultCategoryId })
      return
    }
    setForm({
      displayName: candidate.displayName === '' ? candidate.name : candidate.displayName,
      version: candidate.version ?? (candidate.type === 'skill' ? '0.1.0' : ''),
      shortDescription: candidate.description ?? '',
      longDescription: '',
      categoryId: defaultCategoryId,
      license: 'MIT',
      licenseName: '',
      repositoryUrl: '',
      releaseNotes: '',
    })
  }, [candidates, defaultCategoryId])

  const patchForm = useCallback((patch: Partial<ShareFormState>) => {
    setForm((prev) => ({ ...prev, ...patch }))
  }, [])

  const resetShare = useCallback(() => {
    setSelectedKey(null)
    setForm({ ...EMPTY_FORM, categoryId: defaultCategoryId })
    setResubmitSubmissionId(null)
    setFormError(null)
    setPreview(null)
    setPreviewError(null)
  }, [defaultCategoryId])

  const handleSubmitClick = useCallback(() => {
    if (selected === null || !selected.eligible) {
      setFormError(copy.shareInvalidFields)
      return
    }
    if (!SEMVER_PATTERN.test(form.version.trim())) {
      setFormError(copy.shareInvalidVersion)
      return
    }
    if (
      form.displayName.trim() === ''
      || form.shortDescription.trim() === ''
      || form.categoryId === ''
      || form.license === ''
    ) {
      setFormError(copy.shareInvalidFields)
      return
    }
    if (form.license === 'Other' && form.licenseName.trim() === '') {
      setFormError(copy.shareLicenseNameRequired)
      return
    }
    if (preview === null) {
      setFormError(previewError === null
        ? copy.shareInvalidFields
        : formatCopy(copy.sharePreviewFailed, { message: previewError }))
      return
    }
    setFormError(null)
    setConfirming(true)
  }, [selected, form, preview, previewError, copy])

  const confirmSubmit = useCallback(async () => {
    if (selected === null || preview === null || submitting) return
    setSubmitting(true)
    try {
      const result = await api.shareSubmit({
        type: selected.type,
        name: selected.name,
        version: form.version.trim(),
        displayName: form.displayName.trim(),
        shortDescription: form.shortDescription.trim(),
        ...(form.longDescription.trim() === '' ? {} : { longDescription: form.longDescription.trim() }),
        categoryId: form.categoryId,
        license: form.license,
        ...(form.licenseName.trim() === '' ? {} : { licenseName: form.licenseName.trim() }),
        ...(form.repositoryUrl.trim() === '' ? {} : { repositoryUrl: form.repositoryUrl.trim() }),
        ...(form.releaseNotes.trim() === '' ? {} : { releaseNotes: form.releaseNotes.trim() }),
        ...(resubmitSubmissionId === null ? {} : { resubmitSubmissionId }),
      })
      showNotice(formatCopy(copy.shareSubmittedToast, { id: result.submission.id }))
      setConfirming(false)
      resetShare()
      setTab('submissions')
      setSubmissionsVersion((value) => value + 1)
      reloadCatalogAndInstalled()
      void refreshAfterMutation()
    } catch (error) {
      setConfirming(false)
      setFormError(errorText(error, copy))
    } finally {
      setSubmitting(false)
    }
  }, [selected, preview, submitting, form, resubmitSubmissionId, copy, resetShare, reloadCatalogAndInstalled, showNotice])

  const retryPending = useCallback(async (view: PendingSubmissionView) => {
    setRetryId(view.id)
    setSubmissionsError(null)
    try {
      const result = await api.retrySubmission(view.id)
      showNotice(formatCopy(copy.shareSubmittedToast, { id: result.submission.id }))
      setSubmissionsVersion((value) => value + 1)
      reloadCatalogAndInstalled()
      void refreshAfterMutation()
    } catch (error) {
      setSubmissionsError(errorText(error, copy))
    } finally {
      setRetryId(null)
    }
  }, [copy, reloadCatalogAndInstalled, showNotice])

  const startResubmit = useCallback(async (submission: MarketSubmission) => {
    setFailure(null)
    let list: readonly ShareCandidate[] | null = candidates
    if (list === null) {
      try {
        const result = await api.shareCandidates()
        list = result.items
        setCandidates(result.items)
        setCandidatesError(null)
      } catch (error) {
        setFailure(errorText(error, copy))
        return
      }
    }
    if (list === null) {
      setFailure(copy.resubmitUnavailable)
      return
    }
    const candidate = list.find((item) => item.type === submission.type && item.name === submission.name)
    if (candidate === undefined || !candidate.eligible) {
      setFailure(copy.resubmitUnavailable)
      return
    }
    setSelectedKey(keyOf(candidate))
    setResubmitSubmissionId(submission.id)
    setFormError(null)
    setForm({
      displayName: submission.displayName,
      version: submission.version,
      shortDescription: submission.shortDescription,
      longDescription: submission.longDescription ?? '',
      categoryId: submission.categoryId,
      license: submission.license,
      licenseName: submission.licenseName ?? '',
      repositoryUrl: '',
      releaseNotes: submission.releaseNotes ?? '',
    })
    setTab('share')
    showNotice(copy.resubmitPrefilled)
  }, [candidates, copy, showNotice])

  const installSelectedVersion = useCallback(async () => {
    if (detail === null || selectedVersion === '' || detailInstalling) return
    setDetailInstalling(true)
    setDetailInstallError(null)
    try {
      const result = await api.install({ type: detail.type, artifactId: detail.id, version: selectedVersion })
      showNotice(installNotice(result, copy))
      const fresh = await api.detail(detail.id).catch(() => null)
      if (fresh !== null) setDetail(fresh)
      reloadCatalogAndInstalled()
      void refreshAfterMutation()
    } catch (error) {
      setDetailInstallError(errorText(error, copy))
    } finally {
      setDetailInstalling(false)
    }
  }, [detail, selectedVersion, detailInstalling, copy, reloadCatalogAndInstalled, showNotice])

  const downloadSelectedVersion = useCallback(async () => {
    if (detail === null || selectedVersion === '' || detailDownloading) return
    setDetailDownloading(true)
    setDetailInstallError(null)
    try {
      const metadata = await api.metadata(detail.id, selectedVersion)
      window.open(metadata.artifact.url, '_blank', 'noopener,noreferrer')
      showNotice(copy.detailDownloadOpened)
    } catch (error) {
      setDetailInstallError(errorText(error, copy))
    } finally {
      setDetailDownloading(false)
    }
  }, [detail, selectedVersion, detailDownloading, copy, showNotice])

  // ── Derived detail values ─────────────────────────────────────────────────
  const sortedVersions = useMemo<MarketVersionSummary[]>(() => {
    if (detail === null) return []
    return [...detail.versions].sort((a, b) => compareVersions(b.version, a.version))
  }, [detail])

  const versionHistory = useMemo<MarketVersionSummary[]>(() => {
    if (detail === null) return []
    if (sortedVersions.some((item) => item.version === detail.latestVersion)) return sortedVersions
    return [{
      version: detail.latestVersion,
      releaseNotes: null,
      publishedAt: detail.updatedAt,
      size: 0,
      compatibility: detail.compatibility,
    }, ...sortedVersions]
  }, [detail, sortedVersions])

  const selectedVersionSummary = sortedVersions.find((item) => item.version === selectedVersion)

  let detailActionLabel = copy.install
  let detailActionDisabled = false
  let detailActionIsInstalled = false
  if (detail !== null) {
    if (detail.compatibilityError !== undefined && selectedVersion === detail.latestVersion) {
      detailActionLabel = copy.incompatible
      detailActionDisabled = true
    } else if (detail.installedVersion === null) {
      detailActionLabel = formatCopy(copy.detailInstall, { version: selectedVersion })
    } else if (selectedVersion === '') {
      detailActionLabel = formatCopy(copy.detailInstall, { version: detail.latestVersion })
    } else {
      const comparison = compareVersions(selectedVersion, detail.installedVersion)
      if (comparison > 0) {
        detailActionLabel = formatCopy(copy.detailUpdate, { version: selectedVersion })
      } else if (comparison < 0) {
        detailActionLabel = formatCopy(copy.detailDowngrade, { version: selectedVersion })
      } else {
        detailActionLabel = formatCopy(copy.detailInstalledVersion, { version: detail.installedVersion })
        detailActionDisabled = true
        detailActionIsInstalled = true
      }
    }
    if (detailInstalling) detailActionDisabled = true
  }

  // ── Render: Discover ──────────────────────────────────────────────────────
  const discoverTab = (
    <div className="hqpm-tabbody">
      <label className="hqpm-search hqpm-search--wide">
        <SearchIcon size={15} className="hqpm-search__icon" />
        <input
          type="search"
          className="hqpm-input hqpm-input--lg"
          value={searchInput}
          placeholder={copy.discoverSearchPlaceholder}
          aria-label={copy.discoverSearchPlaceholder}
          onChange={(event) => setSearchInput(event.target.value)}
        />
      </label>

      <div className="hqpm-filters">
        <div className="hqpm-segmented" role="group" aria-label={copy.title}>
          {(['all', 'plugin', 'skill'] as const).map((option) => {
            const active = typeFilter === option
            const label = option === 'all' ? copy.filterAll : option === 'plugin' ? copy.filterPlugins : copy.filterSkills
            return (
              <button
                key={option}
                type="button"
                className={`hqpm-segment${active ? ' hqpm-segment--active' : ''}`}
                aria-pressed={active}
                onClick={() => setTypeFilter(option)}
              >
                {option === 'plugin' ? <PackageIcon size={13} /> : option === 'skill' ? <SparklesIcon size={13} /> : null}
                {label}
              </button>
            )
          })}
        </div>
        <div className="hqpm-pills" role="group" aria-label={copy.category}>
          <button
            type="button"
            className={`hqpm-pill${categoryId === 'all' ? ' hqpm-pill--active' : ''}`}
            aria-pressed={categoryId === 'all'}
            onClick={() => setCategoryId('all')}
          >
            {copy.categoryAll}
          </button>
          {categories.map((category) => {
            const active = categoryId === category.id
            return (
              <button
                key={category.id}
                type="button"
                className={`hqpm-pill${active ? ' hqpm-pill--active' : ''}`}
                aria-pressed={active}
                onClick={() => setCategoryId(category.id)}
              >
                {category.name}
              </button>
            )
          })}
        </div>
      </div>

      {catalogWarning === null ? null : <InlineAlert tone="warning">{catalogWarning}</InlineAlert>}

      {discover === null
        ? <p className="hqpm-empty">{discoverLoading ? copy.discovering : copy.emptyDiscover}</p>
        : discover.items.length === 0
          ? <p className="hqpm-empty">{discoverLoading ? copy.discovering : copy.emptyDiscover}</p>
          : (
            <>
              <div className="hqpm-grid hqpm-grid--cards">
                {discover.items.map((item) => {
                  const key = keyOf(item)
                  const incompatible = item.installState === 'incompatible' || !item.compatible
                  const busy = installingKey === key
                  return (
                    <article className="hqpm-card" key={key}>
                      <button
                        type="button"
                        className="hqpm-card__main"
                        onClick={() => openDetail(item.id)}
                        aria-label={item.displayName}
                      >
                        <span className="hqpm-card__top">
                          <TypeIcon type={item.type} />
                          <span className="hqpm-card__heading">
                            <span className="hqpm-card__name">{item.displayName}</span>
                            <span className="hqpm-card__by">
                              {item.publisher.name} · v{item.latestVersion}
                            </span>
                          </span>
                        </span>
                        <span className="hqpm-card__desc">{item.shortDescription}</span>
                        <span className="hqpm-card__chips">
                          <span className="hqpm-chip">{categoryName(item.categoryId, categories, copy)}</span>
                          <span className="hqpm-chip">{typeLabel(item.type, copy)}</span>
                          <span className="hqpm-chip">{licenseText(item.license, item.licenseName)}</span>
                        </span>
                      </button>
                      <div className="hqpm-card__footer">
                        {incompatible
                          ? (
                            <button type="button" className="hqpm-btn hqpm-btn--muted hqpm-btn--sm" disabled>
                              {copy.incompatible}
                            </button>
                          )
                          : item.installState === 'installed'
                            ? (
                              <button type="button" className="hqpm-btn hqpm-btn--muted hqpm-btn--sm" disabled>
                                <CheckIcon size={13} />
                                {copy.installed}
                              </button>
                            )
                            : (
                              <button
                                type="button"
                                className={`hqpm-btn hqpm-btn--sm ${item.installState === 'update_available' ? 'hqpm-btn--outline hqpm-btn--accent' : 'hqpm-btn--primary'}`}
                                disabled={busy || installingKey !== null}
                                onClick={() => { void installCard(item) }}
                              >
                                {busy
                                  ? copy.loading
                                  : item.installState === 'update_available'
                                    ? copy.update
                                    : copy.install}
                              </button>
                            )}
                      </div>
                    </article>
                  )
                })}
              </div>
              {discover.page < discover.totalPages
                ? (
                  <div className="hqpm-more">
                    <button
                      type="button"
                      className="hqpm-btn hqpm-btn--outline hqpm-btn--sm"
                      disabled={loadingMore}
                      onClick={() => { void loadMore() }}
                    >
                      {loadingMore ? copy.loadingMore : copy.loadMore}
                    </button>
                  </div>
                )
                : null}
            </>
          )}
    </div>
  )

  // ── Render: Installed ─────────────────────────────────────────────────────
  const installedTab = (
    <div className="hqpm-tabbody">
      <div className="hqpm-trackbar">
        <div className="hqpm-trackbar__info">
          <InfoIcon size={15} />
          <span>
            {formatCopy(copy.trackInfo, {
              time: lastCheckedAt === null ? copy.neverChecked : formatDateTime(lastCheckedAt, language),
            })}
          </span>
        </div>
        {availableUpdates > 0
          ? (
            <button
              type="button"
              className="hqpm-btn hqpm-btn--primary hqpm-btn--sm"
              disabled={updatingAll}
              onClick={() => { void handleUpdateAll() }}
            >
              <ArrowUpCircleIcon size={14} />
              {updatingAll ? copy.updatingAll : formatCopy(copy.updateAll, { count: String(availableUpdates) })}
            </button>
          )
          : null}
      </div>

      {installedError === null ? null : <InlineAlert tone="error">{installedError}</InlineAlert>}

      {installed === null
        ? <p className="hqpm-empty">{copy.installedLoading}</p>
        : installed.length === 0
          ? <p className="hqpm-empty">{copy.installedEmptyV2}</p>
          : (
            <div className="hqpm-grid hqpm-grid--installed">
              {installed.map((item) => {
                const key = keyOf(item)
                const result = updateResults[key]
                const busyUpdate = updatingKey === key || updatingAll
                const busyRemove = removingKey === key
                return (
                  <article className="hqpm-card hqpm-card--installed" key={key}>
                    <span className="hqpm-card__top">
                      <TypeIcon type={item.type} />
                      <span className="hqpm-card__heading">
                        <span className="hqpm-installed__title">
                          {item.artifactId === undefined
                            ? <span className="hqpm-installed__name">{item.displayName}</span>
                            : (
                              <button
                                type="button"
                                className="hqpm-installed__name hqpm-installed__name--link"
                                onClick={() => openDetail(item.artifactId as string)}
                              >
                                {item.displayName}
                              </button>
                            )}
                          {item.version === null
                            ? null
                            : <span className="hqpm-tag hqpm-tag--mono">v{item.version}</span>}
                        </span>
                        <span className="hqpm-card__by">
                          {item.installedAt === undefined
                            ? null
                            : <>{formatCopy(copy.installedAt, { date: formatDate(item.installedAt, language) })}{' · '}</>}
                          {typeLabel(item.type, copy)}
                          {' · '}
                          {sourceKindLabel(item.sourceKind, copy)}
                        </span>
                      </span>
                    </span>
                    <span className="hqpm-installed__badges">
                      {item.updateAvailable && item.latestVersion !== null
                        ? <span className="hqpm-chip hqpm-chip--accent">{formatCopy(copy.latestVersionLabel, { version: item.latestVersion })}</span>
                        : null}
                      {item.submission === null
                        ? null
                        : (
                          <span className={`hqpm-status hqpm-status--${item.submission.status}`}>
                            {submissionStatusLabel(item.submission.status, copy)}
                          </span>
                        )}
                    </span>
                    {result === undefined
                      ? null
                      : (
                        <p className={`hqpm-installed__result${result.ok ? ' hqpm-installed__result--ok' : ' hqpm-installed__result--error'}`} role="status">
                          {result.ok ? <CheckCircleIcon size={13} /> : <AlertCircleIcon size={13} />}
                          <span>{result.message}</span>
                        </p>
                      )}
                    <div className="hqpm-card__footer">
                      {item.updateAvailable && item.latestVersion !== null
                        ? (
                          <button
                            type="button"
                            className="hqpm-btn hqpm-btn--outline hqpm-btn--accent hqpm-btn--sm"
                            disabled={busyUpdate || busyRemove}
                            onClick={() => { void updateOne(item) }}
                          >
                            <ArrowUpCircleIcon size={13} />
                            {updatingKey === key
                              ? copy.updatingItem
                              : formatCopy(copy.updateTo, { version: item.latestVersion })}
                          </button>
                        )
                        : <span className="hqpm-upToDate"><CheckIcon size={13} />{copy.upToDate}</span>}
                      {item.removable
                        ? (
                          <button
                            type="button"
                            className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm hqpm-btn--danger"
                            disabled={busyRemove || busyUpdate}
                            onClick={() => { void removeOne(item) }}
                          >
                            <TrashIcon size={13} />
                            {removingKey === key ? copy.removingItem : copy.removeArtifact}
                          </button>
                        )
                        : null}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
    </div>
  )

  // ── Render: Share Artifact ────────────────────────────────────────────────
  const categoryOptions: readonly MarketCategory[] = categories.length > 0
    ? categories
    : (form.categoryId === ''
      ? []
      : [{ id: form.categoryId, name: form.categoryId, description: null, sortOrder: 0, enabled: true }])
  const licenseOptions: readonly string[] = LICENSE_OPTIONS.includes(form.license as (typeof LICENSE_OPTIONS)[number])
    ? LICENSE_OPTIONS
    : [form.license, ...LICENSE_OPTIONS]
  const canSubmit = selected !== null
    && selected.eligible
    && versionValid
    && preview !== null
    && previewError === null
    && !previewLoading
    && !submitting

  const shareTab = (
    <div className="hqpm-tabbody">
      {candidatesError === null ? null : <InlineAlert tone="error">{candidatesError}</InlineAlert>}
      {resubmitSubmissionId === null
        ? null
        : <InlineAlert tone="warning">{formatCopy(copy.shareResubmitNotice, { id: resubmitSubmissionId })}</InlineAlert>}
      <div className="hqpm-share-grid">
        <section className="hqpm-share-form hqpm-panel">
          <div className="hqpm-field">
            <label className="hqpm-field__label" htmlFor="hqpm-share-candidate">{copy.shareSelectLabel}</label>
            <select
              id="hqpm-share-candidate"
              className="hqpm-select"
              value={selectedKey ?? ''}
              disabled={candidatesLoading || submitting}
              onChange={(event) => selectCandidate(event.target.value)}
            >
              <option value="">
                {candidatesLoading ? copy.loading : copy.shareSelectLabel}
              </option>
              {(candidates ?? []).map((candidate) => (
                <option key={keyOf(candidate)} value={keyOf(candidate)} disabled={!candidate.eligible}>
                  {candidateLabel(candidate, copy)}
                </option>
              ))}
            </select>
            {candidates !== null && candidates.length === 0 && !candidatesLoading
              ? <span className="hqpm-field__hint">{copy.shareSelectEmpty}</span>
              : null}
          </div>

          <div className="hqpm-field-row">
            <div className="hqpm-field">
              <label className="hqpm-field__label" htmlFor="hqpm-share-version">{copy.shareVersionLabel}</label>
              <input
                id="hqpm-share-version"
                type="text"
                className="hqpm-input"
                value={form.version}
                placeholder="0.1.0"
                disabled={selected === null || selected.type === 'plugin' || submitting}
                aria-invalid={form.version !== '' && !versionValid}
                onChange={(event) => patchForm({ version: event.target.value })}
              />
              {selected !== null && selected.type === 'plugin'
                ? <span className="hqpm-field__hint">{copy.shareVersionLocked}</span>
                : form.version.trim() !== '' && !versionValid
                  ? <span className="hqpm-field__hint hqpm-field__hint--error">{copy.shareInvalidVersion}</span>
                  : null}
            </div>
            <div className="hqpm-field">
              <label className="hqpm-field__label" htmlFor="hqpm-share-category">{copy.category}</label>
              <select
                id="hqpm-share-category"
                className="hqpm-select"
                value={form.categoryId}
                disabled={selected === null || submitting}
                onChange={(event) => patchForm({ categoryId: event.target.value })}
              >
                {form.categoryId === '' ? <option value="">—</option> : null}
                {categoryOptions.map((category) => (
                  <option key={category.id} value={category.id}>{category.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="hqpm-field">
            <label className="hqpm-field__label" htmlFor="hqpm-share-display-name">{copy.shareDisplayName}</label>
            <input
              id="hqpm-share-display-name"
              type="text"
              className="hqpm-input"
              value={form.displayName}
              disabled={selected === null || submitting}
              onChange={(event) => patchForm({ displayName: event.target.value })}
            />
          </div>

          <div className="hqpm-field">
            <label className="hqpm-field__label" htmlFor="hqpm-share-short">{copy.shareShortDescription}</label>
            <input
              id="hqpm-share-short"
              type="text"
              className="hqpm-input"
              value={form.shortDescription}
              disabled={selected === null || submitting}
              onChange={(event) => patchForm({ shortDescription: event.target.value })}
            />
          </div>

          <div className="hqpm-field">
            <label className="hqpm-field__label" htmlFor="hqpm-share-long">{copy.shareLongDescription}</label>
            <textarea
              id="hqpm-share-long"
              className="hqpm-textarea"
              value={form.longDescription}
              placeholder={copy.shareLongDescriptionPlaceholder}
              disabled={selected === null || submitting}
              onChange={(event) => patchForm({ longDescription: event.target.value })}
            />
          </div>

          <div className="hqpm-field-row">
            <div className="hqpm-field">
              <label className="hqpm-field__label" htmlFor="hqpm-share-license">{copy.shareLicenseLabel}</label>
              <select
                id="hqpm-share-license"
                className="hqpm-select"
                value={form.license}
                disabled={selected === null || submitting}
                onChange={(event) => patchForm({ license: event.target.value })}
              >
                {licenseOptions.map((license) => (
                  <option key={license} value={license}>{license}</option>
                ))}
              </select>
            </div>
            <div className="hqpm-field">
              <label className="hqpm-field__label" htmlFor="hqpm-share-repo">{copy.shareRepositoryLabel}</label>
              <input
                id="hqpm-share-repo"
                type="url"
                className="hqpm-input"
                value={form.repositoryUrl}
                placeholder="https://…"
                disabled={selected === null || submitting}
                onChange={(event) => patchForm({ repositoryUrl: event.target.value })}
              />
            </div>
          </div>

          {form.license === 'Other'
            ? (
              <div className="hqpm-field">
                <label className="hqpm-field__label" htmlFor="hqpm-share-license-name">{copy.shareLicenseNameLabel}</label>
                <input
                  id="hqpm-share-license-name"
                  type="text"
                  className="hqpm-input"
                  value={form.licenseName}
                  disabled={selected === null || submitting}
                  onChange={(event) => patchForm({ licenseName: event.target.value })}
                />
              </div>
            )
            : null}

          <div className="hqpm-field">
            <label className="hqpm-field__label" htmlFor="hqpm-share-notes">{copy.shareReleaseNotesLabel}</label>
            <textarea
              id="hqpm-share-notes"
              className="hqpm-textarea"
              value={form.releaseNotes}
              placeholder={copy.releaseNotesPlaceholder}
              disabled={selected === null || submitting}
              onChange={(event) => patchForm({ releaseNotes: event.target.value })}
            />
          </div>

          {formError === null ? null : <InlineAlert tone="error">{formError}</InlineAlert>}

          <div className="hqpm-share-actions">
            <button
              type="button"
              className="hqpm-btn hqpm-btn--primary hqpm-btn--sm"
              disabled={!canSubmit}
              onClick={handleSubmitClick}
            >
              <UploadIcon size={14} />
              {submitting ? copy.shareSubmitting : copy.shareSubmit}
            </button>
          </div>
        </section>

        <aside className="hqpm-share-preview hqpm-panel">
          <h2 className="hqpm-panel__title">{copy.sharePreviewTitle}</h2>
          <p className="hqpm-panel__hint">
            {formatCopy(copy.sharePreviewHint, { file: MARKET_METADATA_FILENAME })}
          </p>

          {selected === null || !selected.eligible
            ? <p className="hqpm-muted">{copy.sharePreviewNoSelection}</p>
            : previewLoading
              ? <p className="hqpm-muted">{copy.sharePreviewLoading}</p>
              : previewError !== null
                ? <InlineAlert tone="error">{formatCopy(copy.sharePreviewFailed, { message: previewError })}</InlineAlert>
                : preview === null
                  ? <p className="hqpm-muted">{copy.sharePreviewNoSelection}</p>
                  : (
                    <>
                      <dl className="hqpm-preview-meta">
                        <div>
                          <dt>{copy.sharePreviewFilesTitle}</dt>
                          <dd>{formatCopy(copy.sharePreviewCount, { count: String(preview.fileCount) })}</dd>
                        </div>
                        <div>
                          <dt>{copy.sharePreviewSizeLabel}</dt>
                          <dd>{formatByteSize(preview.byteSize, copy)}</dd>
                        </div>
                        <div className="hqpm-preview-meta__digest">
                          <dt>{copy.sharePreviewDigestLabel}</dt>
                          <dd className="hqpm-mono">{preview.sha512}</dd>
                        </div>
                      </dl>

                      <div className="hqpm-tree">
                        <div className="hqpm-tree__root">
                          <FileTextIcon size={14} />
                          <span className="hqpm-mono">{preview.name}-{preview.version}.zip</span>
                        </div>
                        <ul className="hqpm-tree__list">
                          <li className="hqpm-tree__item hqpm-tree__item--injected">
                            <span className="hqpm-mono">{MARKET_METADATA_FILENAME}</span>
                          </li>
                          {preview.files
                            .filter((file) => file !== MARKET_METADATA_FILENAME)
                            .map((file) => (
                              <li key={file} className="hqpm-tree__item">
                                <span className="hqpm-mono">{file}</span>
                              </li>
                            ))}
                        </ul>
                      </div>

                      {preview.excluded.length === 0
                        ? null
                        : (
                          <details className="hqpm-details">
                            <summary>{copy.sharePreviewExcludedTitle} ({preview.excluded.length})</summary>
                            <div className="hqpm-filebox hqpm-filebox--excluded">
                              {preview.excluded.map((file) => (
                                <div className="hqpm-fileline" key={file}>
                                  <span>{file}</span>
                                </div>
                              ))}
                            </div>
                          </details>
                        )}

                      {preview.notices !== undefined && preview.notices.length > 0
                        ? (
                          <ul className="hqpm-warnings">
                            {preview.notices.map((item, index) => (
                              <li key={`${item.code}-${index}`}>{noticeText(item, copy)}</li>
                            ))}
                          </ul>
                        )
                        : null}
                      {preview.warnings.length > 0
                        ? (
                          <ul className="hqpm-warnings">
                            {preview.warnings.map((warning, index) => (
                              <li key={`${warning}-${index}`}>{warning}</li>
                            ))}
                          </ul>
                        )
                        : null}

                      <div className="hqpm-field">
                        <span className="hqpm-field__label">{MARKET_METADATA_FILENAME}</span>
                        <pre className="hqpm-json">{JSON.stringify(preview.market, null, 2)}</pre>
                      </div>
                    </>
                  )}
        </aside>
      </div>
    </div>
  )

  // ── Render: My Submissions ────────────────────────────────────────────────
  const renderSubmission = (submission: MarketSubmission) => {
    const rejected = submission.status === 'rejected'
    const feedback: string[] = []
    if (rejected) {
      if (submission.rejectionReason !== null && submission.rejectionReason !== '') {
        feedback.push(submission.rejectionReason)
      }
      for (const review of submission.reviews) {
        if (review.comment === null || review.comment === '') continue
        feedback.push(review.reviewer === null || review.reviewer === '' ? review.comment : `${review.reviewer}: ${review.comment}`)
      }
    }
    return (
      <article className={`hqpm-sub hqpm-sub--${submission.status}`} key={submission.id}>
        <div className="hqpm-sub__head">
          <TypeIcon type={submission.type} size="sm" />
          <div className="hqpm-sub__title">
            <span className="hqpm-sub__name">{submission.displayName}</span>
            <span className="hqpm-sub__pkg hqpm-mono">{submission.name} · v{submission.version}</span>
          </div>
          <span className={`hqpm-status hqpm-status--${submission.status}`}>
            {submissionStatusLabel(submission.status, copy)}
          </span>
        </div>
        <p className="hqpm-sub__desc">{submission.shortDescription}</p>
        <div className="hqpm-sub__meta">
          {formatCopy(copy.submittedOn, { date: formatDateTime(submission.submittedAt, language) })}
          {' · '}
          {categoryName(submission.categoryId, categories, copy)}
          {' · '}
          {licenseText(submission.license, submission.licenseName)}
        </div>
        <div className="hqpm-sub__ids hqpm-mono">
          <span>{copy.submissionDetailId}: {submission.id}</span>
          <span>{copy.submissionUploadId}: {submission.uploadId}</span>
        </div>
        {feedback.length === 0
          ? null
          : (
            <div className="hqpm-reject">
              <div className="hqpm-reject__title">
                <AlertTriangleIcon size={14} />
                <span>{copy.rejectionReason}</span>
              </div>
              {feedback.map((line, index) => (
                <p className="hqpm-reject__line" key={`${submission.id}-fb-${index}`}>{line}</p>
              ))}
            </div>
          )}
        {rejected
          ? (
            <div className="hqpm-sub__actions">
              <button
                type="button"
                className="hqpm-btn hqpm-btn--outline hqpm-btn--accent hqpm-btn--sm"
                onClick={() => { void startResubmit(submission) }}
              >
                <UploadIcon size={13} />
                {copy.resubmit}
              </button>
            </div>
          )
          : null}
      </article>
    )
  }

  let submissionsBody: ReactNode
  if (submissionsAuth) {
    submissionsBody = (
      <div className="hqpm-empty-card">
        <InfoIcon size={18} />
        <span>{copy.submissionsSignIn}</span>
      </div>
    )
  } else if (submissionsLoading && submissions === null) {
    submissionsBody = <p className="hqpm-empty">{copy.submissionsLoading}</p>
  } else if (submissions === null) {
    submissionsBody = <p className="hqpm-empty">{copy.submissionsEmpty}</p>
  } else {
    submissionsBody = (
      <>
        {submissions.pending.length > 0
          ? (
            <section className="hqpm-pending-section">
              <h2 className="hqpm-panel__title">{copy.submissionsPendingTitle}</h2>
              <div className="hqpm-stack">
                {submissions.pending.map((pending) => (
                  <article className="hqpm-sub hqpm-sub--pending" key={pending.id}>
                    <div className="hqpm-sub__head">
                      <TypeIcon type={pending.type} size="sm" />
                      <div className="hqpm-sub__title">
                        <span className="hqpm-sub__name">{pending.displayName}</span>
                        <span className="hqpm-sub__pkg hqpm-mono">{pending.name} · v{pending.version}</span>
                      </div>
                      <span className="hqpm-status hqpm-status--pending">{copy.pendingUploadBadge}</span>
                    </div>
                    <p className="hqpm-sub__desc">{pending.shortDescription}</p>
                    <div className="hqpm-sub__meta">
                      {formatCopy(copy.submittedOn, { date: formatDateTime(pending.createdAt, language) })}
                    </div>
                    <div className="hqpm-sub__ids hqpm-mono">
                      <span>{copy.submissionUploadId}: {pending.uploadId}</span>
                    </div>
                    {pending.lastError === undefined
                      ? null
                      : (
                        <p className="hqpm-pending__error">
                          {formatCopy(copy.pendingError, { message: pending.lastError })}
                        </p>
                      )}
                    <div className="hqpm-sub__actions">
                      <button
                        type="button"
                        className="hqpm-btn hqpm-btn--outline hqpm-btn--accent hqpm-btn--sm"
                        disabled={retryId !== null}
                        onClick={() => { void retryPending(pending) }}
                      >
                        <RefreshIcon size={13} />
                        {retryId === pending.id ? copy.retrying : copy.retry}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )
          : null}
        {submissionsError === null ? null : <InlineAlert tone="error">{submissionsError}</InlineAlert>}
        {submissionsLoading ? <p className="hqpm-muted">{copy.submissionsLoading}</p> : null}
        {submissions.items.length === 0 && submissions.pending.length === 0 && !submissionsLoading
          ? <p className="hqpm-empty">{copy.submissionsEmpty}</p>
          : (
            <div className="hqpm-stack">
              {submissions.items.map(renderSubmission)}
            </div>
          )}
      </>
    )
  }

  const submissionsTab = (
    <div className="hqpm-tabbody">
      {submissionsBody}
    </div>
  )

  // ── Render: Detail modal ──────────────────────────────────────────────────
  const detailModal = detailId === null
    ? null
    : (
      <div
        className="hqpm-scrim"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !detailInstalling) closeDetail()
        }}
      >
        <div
          className="hqpm-modal"
          role="dialog"
          aria-modal="true"
          aria-label={detail === null ? copy.title : detail.displayName}
        >
          <div className="hqpm-modal__header">
            {detail === null ? null : <TypeIcon type={detail.type} />}
            <div className="hqpm-modal__titles">
              <h2 className="hqpm-modal__title">{detail === null ? copy.title : detail.displayName}</h2>
              {detail === null
                ? null
                : (
                  <p className="hqpm-modal__meta">
                    {typeLabel(detail.type, copy)}
                    {' · '}
                    {detail.publisher.name}
                    {' · '}
                    {licenseText(detail.license, detail.licenseName)}
                    {' · '}
                    {categoryName(detail.categoryId, categories, copy)}
                  </p>
                )}
            </div>
            <button
              type="button"
              className="hqpm-icon-btn"
              aria-label={copy.close}
              onClick={closeDetail}
            >
              <XIcon size={16} />
            </button>
          </div>

          <div className="hqpm-modal__body">
            {detailLoading && detail === null
              ? <p className="hqpm-empty">{copy.detailLoading}</p>
              : detailError !== null
                ? <InlineAlert tone="error">{detailError}</InlineAlert>
                : detail === null
                  ? <p className="hqpm-empty">{copy.detailLoading}</p>
                  : (
                    <>
                      <p className="hqpm-modal__short">{detail.shortDescription === '' ? copy.noDescription : detail.shortDescription}</p>
                      {detail.longDescription === null || detail.longDescription === ''
                        ? null
                        : <p className="hqpm-modal__long">{detail.longDescription}</p>}

                      <section className="hqpm-versionbox">
                        <div className="hqpm-versionbox__row">
                          <label className="hqpm-field__label" htmlFor="hqpm-detail-version">{copy.detailVersionLabel}</label>
                          <select
                            id="hqpm-detail-version"
                            className="hqpm-select hqpm-select--inline"
                            value={selectedVersion}
                            disabled={detailInstalling}
                            onChange={(event) => setSelectedVersion(event.target.value)}
                          >
                            {versionHistory.map((item) => (
                              <option key={item.version} value={item.version}>
                                v{item.version}
                                {item.version === detail.latestVersion ? ` · ${copy.latest}` : ''}
                              </option>
                            ))}
                          </select>
                          {detail.installedVersion === null
                            ? null
                            : (
                              <span className="hqpm-tag hqpm-tag--state">
                                {formatCopy(copy.detailInstalledVersion, { version: detail.installedVersion })}
                              </span>
                            )}
                        </div>
                        {selectedVersionSummary === undefined
                          ? null
                          : (
                            <p className="hqpm-versionbox__compat">
                              {selectedVersionSummary.compatibility.dsh === undefined
                                ? copy.compatibility
                                : `DSH ${selectedVersionSummary.compatibility.dsh}`}
                              {selectedVersionSummary.size > 0 ? ` · ${formatByteSize(selectedVersionSummary.size, copy)}` : ''}
                            </p>
                          )}
                        {detail.compatibilityError === undefined
                          ? null
                          : (
                            <InlineAlert tone="warning">
                              {formatCopy(copy.detailIncompatible, { requirement: detail.compatibilityError })}
                            </InlineAlert>
                          )}
                        <div className="hqpm-versionbox__actions">
                          <button
                            type="button"
                            className="hqpm-btn hqpm-btn--primary hqpm-btn--sm"
                            disabled={detailActionDisabled}
                            onClick={() => { void installSelectedVersion() }}
                          >
                            {detailActionIsInstalled ? <CheckIcon size={14} /> : <DownloadIcon size={14} />}
                            {detailActionLabel}
                          </button>
                          <button
                            type="button"
                            className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm"
                            disabled={detailDownloading || detailInstalling}
                            onClick={() => { void downloadSelectedVersion() }}
                          >
                            <DownloadIcon size={14} />
                            {detailDownloading ? copy.detailDownloading : copy.detailDownload}
                          </button>
                        </div>
                        {detailInstallError === null
                          ? null
                          : <InlineAlert tone="error">{detailInstallError}</InlineAlert>}
                      </section>

                      <section className="hqpm-history">
                        <h3 className="hqpm-panel__title">{copy.detailVersionsTitle}</h3>
                        {versionHistory.length === 0
                          ? <p className="hqpm-muted">{copy.noVersions}</p>
                          : (
                            <ul className="hqpm-history__list">
                              {versionHistory.map((item) => {
                                const active = item.version === selectedVersion
                                return (
                                  <li key={item.version}>
                                    <button
                                      type="button"
                                      className={`hqpm-history__row${active ? ' hqpm-history__row--active' : ''}`}
                                      aria-pressed={active}
                                      onClick={() => setSelectedVersion(item.version)}
                                    >
                                      <span className="hqpm-history__line">
                                        <span className="hqpm-history__version hqpm-mono">v{item.version}</span>
                                        {item.version === detail.latestVersion
                                          ? <span className="hqpm-tag hqpm-tag--state">{copy.latest}</span>
                                          : null}
                                        {item.version === detail.installedVersion
                                          ? <span className="hqpm-tag hqpm-tag--category">{copy.installed}</span>
                                          : null}
                                        <span className="hqpm-history__date">{formatDate(item.publishedAt, language)}</span>
                                      </span>
                                      <span className="hqpm-history__notes">
                                        {item.releaseNotes === null || item.releaseNotes === ''
                                          ? copy.detailNoReleaseNotes
                                          : item.releaseNotes}
                                      </span>
                                    </button>
                                  </li>
                                )
                              })}
                            </ul>
                          )}
                      </section>
                    </>
                  )}
          </div>
        </div>
      </div>
    )

  // ── Render: Confirm submit dialog ─────────────────────────────────────────
  const confirmDialog = confirming && selected !== null && preview !== null
    ? (
      <div
        className="hqpm-scrim"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !submitting) setConfirming(false)
        }}
      >
        <div className="hqpm-dialog hqpm-confirm" role="dialog" aria-modal="true" aria-label={copy.shareConfirmTitle}>
          <div className="hqpm-dialog__header">
            <h2 className="hqpm-dialog__title">{copy.shareConfirmTitle}</h2>
            <button
              type="button"
              className="hqpm-icon-btn"
              aria-label={copy.close}
              disabled={submitting}
              onClick={() => setConfirming(false)}
            >
              <XIcon size={16} />
            </button>
          </div>
          <div className="hqpm-dialog__body">
            <p className="hqpm-confirm__body">
              {formatCopy(copy.shareConfirmBody, {
                name: selected.name,
                version: form.version.trim(),
                count: String(preview.fileCount),
                size: formatByteSize(preview.byteSize, copy),
                digest: preview.sha512,
              })}
            </p>
          </div>
          <div className="hqpm-dialog__footer">
            <button
              type="button"
              className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm"
              disabled={submitting}
              onClick={() => setConfirming(false)}
            >
              {copy.shareConfirmCancel}
            </button>
            <button
              type="button"
              className="hqpm-btn hqpm-btn--primary hqpm-btn--sm"
              disabled={submitting}
              onClick={() => { void confirmSubmit() }}
            >
              <UploadIcon size={14} />
              {submitting ? copy.shareSubmitting : copy.shareConfirmConfirm}
            </button>
          </div>
        </div>
      </div>
    )
    : null

  const tabButton = (id: PanelTab, label: ReactNode, extra?: ReactNode): ReactElement => {
    const active = tab === id
    return (
      <button
        type="button"
        role="tab"
        aria-selected={active}
        className={`hqpm-tab${active ? ' hqpm-tab--active' : ''}`}
        onClick={() => setTab(id)}
      >
        {label}
        {extra}
      </button>
    )
  }

  return (
    <div className="hqpm-page">
      <header className="hqpm-topbar">
        <div className="hqpm-hero">
          <span className="hqpm-hero__mark" aria-hidden="true">
            <PackageIcon size={20} />
          </span>
          <div className="hqpm-hero__text">
            <div className="hqpm-hero__title-row">
              <h1 className="hqpm-hero__title">{copy.title}</h1>
              <span className="hqpm-brand-badge">{copy.brandBadge}</span>
            </div>
            <p className="hqpm-hero__subtitle">{copy.subtitle}</p>
          </div>
        </div>
        <div className="hqpm-topbar__actions">
          <button
            type="button"
            className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm"
            title={copy.addPlugin}
            onClick={() => setAddOpen(true)}
          >
            <PlusIcon size={14} />
            {copy.addPlugin}
          </button>
          <button
            type="button"
            className="hqpm-btn hqpm-btn--primary hqpm-btn--sm"
            onClick={() => setTab('share')}
          >
            <ShareIcon size={14} />
            {copy.submitArtifact}
          </button>
        </div>
      </header>

      <div className="hqpm-tabbar">
        <div className="hqpm-tabs hqpm-tabs--line" role="tablist" aria-label={copy.title}>
          {tabButton('discover', copy.tabDiscover)}
          {tabButton(
            'installed',
            installed === null
              ? copy.tabInstalled
              : formatCopy(copy.tabInstalledCount, { count: String(installed.length) }),
            availableUpdates > 0
              ? (
                <span className="hqpm-tab__upd">
                  {formatCopy(copy.tabUpdatesBadge, { count: String(availableUpdates) })}
                </span>
              )
              : null,
          )}
          {tabButton('share', copy.tabShare)}
          {tabButton('submissions', copy.tabSubmissions)}
        </div>
        <button
          type="button"
          className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm hqpm-check-updates"
          disabled={checkingUpdates}
          onClick={() => { void handleCheckUpdates() }}
        >
          <RefreshIcon size={14} className={checkingUpdates ? 'hqpm-spin' : undefined} />
          {checkingUpdates ? copy.checkingUpdates : copy.checkUpdates}
        </button>
      </div>

      <div className="hqpm-scroll">
        <div className="hqpm-shell hqpm-shell--wide">
          {failure === null
            ? null
            : (
              <InlineAlert tone="error" onDismiss={() => setFailure(null)} dismissLabel={copy.close}>
                {failure}
              </InlineAlert>
            )}
          {tab === 'discover' ? discoverTab : tab === 'installed' ? installedTab : tab === 'share' ? shareTab : submissionsTab}
        </div>
      </div>

      {detailModal}
      {confirmDialog}

      {addOpen
        ? (
          <AddPluginDialog
            copy={copy}
            onClose={() => setAddOpen(false)}
            onChanged={() => {
              reloadCatalogAndInstalled()
              void refreshAfterMutation()
            }}
            onNotice={(text) => showNotice(text)}
          />
        )
        : null}

      {notice === null
        ? null
        : (
          <div className="hqpm-toast" role="status" key={notice.seq}>
            <CheckCircleIcon size={16} className="hqpm-toast__icon" />
            <span>{notice.text}</span>
          </div>
        )}

      {status !== null && !status.reachable
        ? (
          <div className="hqpm-offline" role="status" title={status.warning}>
            <ClockIcon size={12} />
            <span>{copy.notReachable}</span>
          </div>
        )
        : null}
    </div>
  )
}

/** Backwards-compatible alias for the old panel export name. */
export const MarketPanel = MarketPage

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
  InstalledBundlePlugin,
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
  ChevronDownIcon,
  ChevronLeftIcon,
  ClockIcon,
  CopyIcon,
  DownloadIcon,
  DotsVerticalIcon,
  FileTextIcon,
  FilterIcon,
  GridIcon,
  InfoIcon,
  ListIcon,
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

function bundleChildrenOf(item: InstalledItem): readonly InstalledBundlePlugin[] {
  return item.type === 'plugin' && item.plugins !== undefined ? item.plugins : []
}

/** A bundle with independently manageable children opens the secondary plugin view. */
function isPluginBundle(item: InstalledItem): boolean {
  if (item.type !== 'plugin') return false
  const children = bundleChildrenOf(item)
  return children.length > 1 || (children.length === 1 && children[0]?.name !== item.name)
}

/**
 * Statuses the My Submissions filter offers. `under_review` stays accepted by
 * the contract and renders as a badge, but no backend path produces it, so it
 * is not offered as a filter column.
 */
type SubmissionStatusFilter = 'all' | Exclude<MarketSubmissionStatus, 'under_review'>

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

function reviewDecisionLabel(decision: string, copy: MarketCopy): string {
  switch (decision) {
    case 'approve':
      return copy.statusApproved
    case 'reject':
      return copy.statusRejected
    case 'withdraw':
      return copy.statusWithdrawn
    case 'request_changes':
      return copy.reviewDecisionRequestChanges
    default:
      return decision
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

function installNotice(result: InstallResult, copy: MarketCopy): string {
  const base = formatCopy(copy.installToast, { name: result.name, version: result.version })
  const notices = result.notices?.map((item) => noticeText(item, copy)).join(' · ') ?? ''
  const merged = notices === '' ? base : `${base} · ${notices}`
  return result.restartRequired ? `${merged} · ${copy.dangerRestart}` : merged
}

function InlineAlert(props: {
  readonly tone: 'error' | 'warning' | 'success'
  readonly children: ReactNode
  readonly onDismiss?: () => void
  readonly dismissLabel?: string
}) {
  const Icon = props.tone === 'error'
    ? AlertCircleIcon
    : props.tone === 'success'
      ? CheckCircleIcon
      : AlertTriangleIcon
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

function artifactZipFilename(name: string, version: string): string {
  return `${name.replace(/^@/, '').replace(/\//g, '-')}-${version}.zip`
}

function skillScopeLabel(source: string | undefined, copy: MarketCopy): string {
  switch (source) {
    case 'user-dsh':
      return copy.skillSourceUserDsh
    case 'user-agents':
      return copy.skillSourceUserAgents
    case 'project-dsh':
      return copy.skillSourceProjectDsh
    case 'project-agents':
      return copy.skillSourceProjectAgents
    case 'bundled':
    case 'custom':
    case 'runtime':
      return copy.skillSourceSystem
    default:
      return copy.sourceLocal
  }
}

function submissionStatusIcon(status: MarketSubmissionStatus): ReactElement {
  switch (status) {
    case 'approved':
      return <CheckCircleIcon size={12} />
    case 'rejected':
      return <AlertCircleIcon size={12} />
    case 'withdrawn':
      return <InfoIcon size={12} />
    default:
      return <ClockIcon size={12} />
  }
}

function renderInlineMarkdown(text: string, keyPrefix: string): ReactNode[] {
  const tokens: ReactNode[] = []
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  let seq = 0
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) tokens.push(text.slice(lastIndex, match.index))
    const raw = match[0]
    const k = `${keyPrefix}-${seq++}`
    if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push(<strong key={k}>{raw.slice(2, -2)}</strong>)
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push(<code key={k}>{raw.slice(1, -1)}</code>)
    } else {
      const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(raw)
      if (linkMatch !== null) {
        tokens.push(
          <a key={k} href={linkMatch[2]} target="_blank" rel="noopener noreferrer">
            {linkMatch[1]}
          </a>,
        )
      } else {
        tokens.push(raw)
      }
    }
    lastIndex = pattern.lastIndex
  }
  if (lastIndex < text.length) tokens.push(text.slice(lastIndex))
  return tokens
}

function SafeMarkdown(props: { readonly text: string }): ReactElement {
  const lines = props.text.replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let i = 0
  let blockKey = 0
  while (i < lines.length) {
    const line = lines[i] ?? ''
    if (line.trim() === '') {
      i += 1
      continue
    }
    if (line.startsWith('```')) {
      const codeLines: string[] = []
      i += 1
      while (i < lines.length && !(lines[i] ?? '').startsWith('```')) {
        codeLines.push(lines[i] ?? '')
        i += 1
      }
      if (i < lines.length) i += 1
      blocks.push(<pre key={`b-${blockKey++}`}><code>{codeLines.join('\n')}</code></pre>)
      continue
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line)
    if (heading !== null) {
      const content = renderInlineMarkdown(heading[2] ?? '', `h-${blockKey}`)
      blocks.push(heading[1]!.length <= 2
        ? <h3 key={`b-${blockKey++}`}>{content}</h3>
        : <h4 key={`b-${blockKey++}`}>{content}</h4>)
      i += 1
      continue
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: ReactNode[] = []
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i] ?? '')) {
        const text = (lines[i] ?? '').replace(/^\s*[-*]\s+/, '')
        items.push(<li key={`li-${blockKey}-${items.length}`}>{renderInlineMarkdown(text, `li-${blockKey}-${items.length}`)}</li>)
        i += 1
      }
      blocks.push(<ul key={`b-${blockKey++}`}>{items}</ul>)
      continue
    }
    const paraLines: string[] = []
    while (i < lines.length && (lines[i] ?? '').trim() !== '' && !(lines[i] ?? '').startsWith('```') && !/^(#{1,4})\s+/.test(lines[i] ?? '') && !/^\s*[-*]\s+/.test(lines[i] ?? '')) {
      paraLines.push(lines[i] ?? '')
      i += 1
    }
    blocks.push(<p key={`b-${blockKey++}`}>{renderInlineMarkdown(paraLines.join(' '), `p-${blockKey}`)}</p>)
  }
  return <div className="hqpm-markdown">{blocks}</div>
}

function CopyButton(props: { readonly value: string; readonly copyLabel: string; readonly copiedLabel: string }): ReactElement {
  const [copied, setCopied] = useState(false)
  const handleCopy = () => {
    void navigator.clipboard?.writeText(props.value).catch(() => undefined)
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }
  return (
    <button type="button" className="hqpm-copy-btn" onClick={handleCopy}>
      {copied ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
      <span>{copied ? props.copiedLabel : props.copyLabel}</span>
    </button>
  )
}

function isVersionCompatible(
  compat: { readonly dsh?: string; readonly minManagerVersion?: string } | undefined,
  dshVersion: string | null | undefined,
  managerVersion: string | null | undefined,
): string | undefined {
  if (compat === undefined) return undefined
  if (compat.dsh !== undefined && compat.dsh.trim() !== '' && dshVersion !== null && dshVersion !== undefined) {
    // Simple exact/caret/tilde prefix match check isn't shipped in browser; fall
    // back to Host compatibilityError only when the latest version matches.
    void managerVersion
  }
  return undefined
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
    () => categories.find((category) => category.id === 'tools')?.id
      ?? categories.find((category) => category.id === 'other')?.id
      ?? categories[0]?.id
      ?? '',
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
  const [togglingKey, setTogglingKey] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<InstalledItem | null>(null)
  const [installedSubTab, setInstalledSubTab] = useState<ArtifactType>('plugin')
  const [installedSearch, setInstalledSearch] = useState('')
  const [installedSource, setInstalledSource] = useState<'all' | 'market' | 'local' | 'official'>('all')
  const [installedSourceOpen, setInstalledSourceOpen] = useState(false)
  const [installedView, setInstalledView] = useState<'grid' | 'list'>('grid')
  const [installedMenuKey, setInstalledMenuKey] = useState<string | null>(null)
  const [installedDetailKey, setInstalledDetailKey] = useState<string | null>(null)
  const [bundleDetailName, setBundleDetailName] = useState<string | null>(null)
  const [bundlePluginDetailId, setBundlePluginDetailId] = useState<string | null>(null)
  const [childTogglingId, setChildTogglingId] = useState<string | null>(null)
  const [childFailure, setChildFailure] = useState<string | null>(null)
  const [updatingAll, setUpdatingAll] = useState(false)
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const [updateResults, setUpdateResults] = useState<Record<string, { readonly ok: boolean; readonly message: string }>>({})

  // Dismiss the source dropdown / card overflow menu on outside click or Escape.
  useEffect(() => {
    if (!installedSourceOpen && installedMenuKey === null) return
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Element | null
      if (target === null || typeof target.closest !== 'function') return
      if (installedSourceOpen && target.closest('[data-hqpm-source-menu]') === null) {
        setInstalledSourceOpen(false)
      }
      if (installedMenuKey !== null && target.closest('[data-hqpm-card-menu]') === null) {
        setInstalledMenuKey(null)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setInstalledSourceOpen(false)
      setInstalledMenuKey(null)
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [installedSourceOpen, installedMenuKey])

  // Escape closes the installed details drawer.
  useEffect(() => {
    if (installedDetailKey === null) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setInstalledDetailKey(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [installedDetailKey])

  // ── Share ─────────────────────────────────────────────────────────────────
  const [shareVersion, setShareVersion] = useState(0)
  const [candidates, setCandidates] = useState<readonly ShareCandidate[] | null>(null)
  const [candidatesLoading, setCandidatesLoading] = useState(false)
  const [candidatesError, setCandidatesError] = useState<string | null>(null)
  const [pickerSearch, setPickerSearch] = useState('')
  const [pickerType, setPickerType] = useState<'all' | ArtifactType>('all')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [publishStep, setPublishStep] = useState<1 | 2>(1)
  const [shareSubmitted, setShareSubmitted] = useState<MarketSubmission | null>(null)
  const [excludedOpen, setExcludedOpen] = useState(false)
  const [form, setForm] = useState<ShareFormState>(EMPTY_FORM)
  const [formError, setFormError] = useState<string | null>(null)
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
  const [submissionsLoadingMore, setSubmissionsLoadingMore] = useState(false)
  const [submissionsError, setSubmissionsError] = useState<string | null>(null)
  const [submissionsAuth, setSubmissionsAuth] = useState(false)
  const [submissionsSearchInput, setSubmissionsSearchInput] = useState('')
  const [submissionsType, setSubmissionsType] = useState<'all' | ArtifactType>('all')
  const [submissionsStatus, setSubmissionsStatus] = useState<SubmissionStatusFilter>('all')
  const [expandedSubmissionKey, setExpandedSubmissionKey] = useState<string | null>(null)
  const [retryId, setRetryId] = useState<string | null>(null)
  const [discardId, setDiscardId] = useState<string | null>(null)

  useEffect(() => {
    if (tab !== 'submissions') return
    let cancelled = false
    setSubmissionsLoading(true)
    setSubmissionsAuth(false)
    setSubmissionsError(null)
    api.submissions({ page: 1, pageSize: 100 })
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

  const loadMoreSubmissions = useCallback(async () => {
    if (submissions === null || submissionsLoadingMore || submissions.page >= submissions.totalPages) return
    setSubmissionsLoadingMore(true)
    try {
      const next = await api.submissions({ page: submissions.page + 1, pageSize: 100 })
      setSubmissions((prev) => {
        if (prev === null) return next
        const seen = new Set(prev.items.map((item) => item.id))
        const merged = [...prev.items, ...next.items.filter((item) => !seen.has(item.id))]
        return { ...next, items: merged, pending: prev.pending }
      })
    } catch (error) {
      setSubmissionsError(errorText(error, copy))
    } finally {
      setSubmissionsLoadingMore(false)
    }
  }, [submissions, submissionsLoadingMore, copy])

  // ── Detail modal ──────────────────────────────────────────────────────────
  const [detailId, setDetailId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ArtifactDetailView | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [selectedVersion, setSelectedVersion] = useState('')
  const [detailInstalling, setDetailInstalling] = useState(false)
  const [detailDownloading, setDetailDownloading] = useState(false)
  const [detailInstallError, setDetailInstallError] = useState<string | null>(null)
  const [detailInstallSuccess, setDetailInstallSuccess] = useState<string | null>(null)
  const [detailVersion, setDetailVersion] = useState(0)

  const openDetail = useCallback((id: string) => {
    setDetailId(id)
    setDetail(null)
    setDetailError(null)
    setDetailInstallError(null)
    setDetailInstallSuccess(null)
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
          if (prev === '') return result.latestVersion ?? ''
          if (prev === result.latestVersion) return prev
          return result.versions.some((item) => item.version === prev) ? prev : result.latestVersion ?? ''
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
    if (item.latestVersion === null) return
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

  const toggleEnabled = useCallback(async (item: InstalledItem) => {
    if (item.type !== 'plugin' || item.readOnlyReason !== undefined) return
    const key = keyOf(item)
    const next = !item.enabled
    setTogglingKey(key)
    setFailure(null)
    const name = item.displayName === '' ? item.name : item.displayName
    try {
      const result = await api.setEnabled(item.name, next)
      const base = formatCopy(result.enabled ? copy.enabledToast : copy.disabledToast, { name })
      showNotice(result.restartRequired ? `${base} · ${copy.dangerRestart}` : base)
      reloadCatalogAndInstalled()
      void refreshAfterMutation()
    } catch (error) {
      setFailure(errorText(error, copy))
    } finally {
      setTogglingKey(null)
    }
  }, [copy, reloadCatalogAndInstalled, showNotice])

  const toggleBundlePlugin = useCallback(async (plugin: InstalledBundlePlugin) => {
    const next = !plugin.enabled
    const allowed = plugin.enabled ? plugin.capabilities.disable : plugin.capabilities.enable
    if (!allowed) return
    setChildTogglingId(plugin.id)
    setChildFailure(null)
    const name = plugin.displayName === undefined || plugin.displayName === '' ? plugin.name : plugin.displayName
    try {
      const result = await api.setPluginEnabled(plugin.id, next)
      if (!result.applied) {
        const base = messageText(result.reason, copy.pluginReasonFailed, copy)
        const reason = result.diagnostic === undefined ? base : `${base} (${result.diagnostic})`
        setChildFailure(formatCopy(copy.pluginToggleFailed, { name, reason }))
      } else if (result.overridden === true) {
        const base = formatCopy(result.enabled ? copy.enabledToast : copy.disabledToast, { name })
        showNotice(`${base} · ${copy.pluginOverridden}`)
      } else {
        const base = formatCopy(result.enabled ? copy.enabledToast : copy.disabledToast, { name })
        showNotice(result.restartRequired === true ? `${base} · ${copy.dangerRestart}` : base)
      }
      reloadCatalogAndInstalled()
      void refreshAfterMutation()
    } catch (error) {
      setChildFailure(errorText(error, copy))
    } finally {
      setChildTogglingId(null)
    }
  }, [copy, reloadCatalogAndInstalled, showNotice])

  const removeOne = useCallback(async (item: InstalledItem) => {
    const key = keyOf(item)
    setRemovingKey(key)
    setConfirmRemove(null)
    setFailure(null)
    try {
      const result = await api.uninstall(item.type, item.name)
      const base = formatCopy(copy.removeSuccess, { name: item.displayName === '' ? item.name : item.displayName })
      showNotice(result.restartRequired === true ? `${base} · ${copy.dangerRestart}` : base)
      setUpdateResults((prev) => {
        if (!(key in prev)) return prev
        const next = { ...prev }
        delete next[key]
        return next
      })
      reloadCatalogAndInstalled()
      void refreshAfterMutation()
      if (bundleDetailName === item.name) setBundleDetailName(null)
      if (detail !== null && detail.type === item.type && detail.name === item.name) {
        setDetailVersion((value) => value + 1)
      }
    } catch (error) {
      setFailure(errorText(error, copy))
    } finally {
      setRemovingKey(null)
    }
  }, [bundleDetailName, copy, detail, reloadCatalogAndInstalled, showNotice])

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
    setPublishStep(key === '' ? 1 : 2)
    setShareSubmitted(null)
    setFormError(null)
    const candidate = candidates?.find((item) => keyOf(item) === key)
    if (candidate === undefined) {
      setForm({ ...EMPTY_FORM, categoryId: defaultCategoryId })
      return
    }
    const nextVersion = candidate.version ?? (candidate.type === 'skill' ? '0.1.0' : '')
    setForm({
      displayName: candidate.displayName === '' ? candidate.name : candidate.displayName,
      version: nextVersion,
      shortDescription: candidate.description ?? '',
      longDescription: '',
      categoryId: defaultCategoryId,
      license: 'MIT',
      licenseName: '',
      repositoryUrl: '',
      releaseNotes: nextVersion === '' ? '' : formatCopy(copy.shareDefaultReleaseNotes, { version: nextVersion }),
    })
  }, [candidates, defaultCategoryId, copy.shareDefaultReleaseNotes])

  const patchForm = useCallback((patch: Partial<ShareFormState>) => {
    setForm((prev) => ({ ...prev, ...patch }))
  }, [])

  const resetShare = useCallback(() => {
    setSelectedKey(null)
    setForm({ ...EMPTY_FORM, categoryId: defaultCategoryId })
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
      })
      showNotice(formatCopy(copy.shareSubmittedToast, { id: result.submission.id }))
      setConfirming(false)
      setShareSubmitted(result.submission)
      setSubmissionsVersion((value) => value + 1)
      reloadCatalogAndInstalled()
      void refreshAfterMutation()
    } catch (error) {
      setConfirming(false)
      setFormError(errorText(error, copy))
    } finally {
      setSubmitting(false)
    }
  }, [selected, preview, submitting, form, copy, reloadCatalogAndInstalled, showNotice])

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

  const discardPending = useCallback(async (view: PendingSubmissionView) => {
    setDiscardId(view.id)
    setSubmissionsError(null)
    try {
      await api.discardPending(view.id)
      showNotice(formatCopy(copy.discardedPendingToast, { name: view.displayName === '' ? view.name : view.displayName }))
      setSubmissionsVersion((value) => value + 1)
    } catch (error) {
      setSubmissionsError(errorText(error, copy))
    } finally {
      setDiscardId(null)
    }
  }, [copy, showNotice])

  const installSelectedVersion = useCallback(async () => {
    if (detail === null || selectedVersion === '' || detailInstalling) return
    setDetailInstalling(true)
    setDetailInstallError(null)
    setDetailInstallSuccess(null)
    try {
      const result = await api.install({ type: detail.type, artifactId: detail.id, version: selectedVersion })
      const text = installNotice(result, copy)
      showNotice(text)
      const banner = formatCopy(
        result.type === 'plugin' ? copy.detailInstallSuccessPlugin : copy.detailInstallSuccessSkill,
        { name: result.name, version: result.version },
      )
      setDetailInstallSuccess(result.restartRequired ? `${banner} · ${copy.dangerRestart}` : banner)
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
    if (detail.latestVersion === null || sortedVersions.some((item) => item.version === detail.latestVersion)) return sortedVersions
    return [{
      version: detail.latestVersion,
      releaseNotes: null,
      publishedAt: detail.updatedAt,
      size: 0,
      compatibility: detail.compatibility,
    }, ...sortedVersions]
  }, [detail, sortedVersions])

  const selectedVersionSummary = sortedVersions.find((item) => item.version === selectedVersion)
  const selectedCompatError = useMemo(() => {
    if (detail === null) return undefined
    if (selectedVersion === detail.latestVersion) return detail.compatibilityError
    return isVersionCompatible(selectedVersionSummary?.compatibility, status?.dshVersion, status?.managerVersion)
  }, [detail, selectedVersion, selectedVersionSummary, status?.dshVersion, status?.managerVersion])

  let detailActionLabel = copy.install
  let detailActionDisabled = false
  let detailActionIsInstalled = false
  if (detail !== null) {
    if (selectedCompatError !== undefined) {
      detailActionLabel = copy.incompatible
      detailActionDisabled = true
    } else if (detail.installedVersion === null) {
      detailActionLabel = formatCopy(copy.detailInstall, { version: selectedVersion })
    } else if (selectedVersion === '') {
      detailActionLabel = formatCopy(copy.detailInstall, { version: detail.latestVersion ?? '' })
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
  const installedPlugins = useMemo(() => (installed ?? []).filter((item) => item.type === 'plugin'), [installed])
  const installedSkills = useMemo(() => (installed ?? []).filter((item) => item.type === 'skill'), [installed])

  const filteredInstalled = useMemo(() => {
    const base = installedSubTab === 'plugin' ? installedPlugins : installedSkills
    const needle = installedSearch.trim().toLowerCase()
    return base.filter((item) => {
      if (installedSource === 'market' && item.managed !== true && item.sourceKind !== 'market') return false
      if (installedSource === 'local' && (item.managed === true || item.official === true)) return false
      if (installedSource === 'official' && item.official !== true) return false
      if (needle === '') return true
      return (
        item.name.toLowerCase().includes(needle)
        || item.displayName.toLowerCase().includes(needle)
        || (item.description ?? '').toLowerCase().includes(needle)
        || bundleChildrenOf(item).some((child) =>
          child.name.toLowerCase().includes(needle)
          || (child.displayName ?? '').toLowerCase().includes(needle))
      )
    })
  }, [installedSubTab, installedPlugins, installedSkills, installedSearch, installedSource])

  const installedSourceOptions: readonly {
    readonly value: 'all' | 'market' | 'local' | 'official'
    readonly label: string
  }[] = [
    { value: 'all', label: copy.installedSourceAll },
    { value: 'market', label: copy.installedSourceMarket },
    { value: 'local', label: copy.installedSourceLocal },
    { value: 'official', label: copy.installedSourceOfficial },
  ]
  const installedSourceLabel = installedSourceOptions.find((option) => option.value === installedSource)?.label
    ?? copy.installedSourceAll
  const installedFiltered = installedSearch.trim() !== '' || installedSource !== 'all'

  const bundleSummaryText = (item: InstalledItem): string | null => {
    if (!isPluginBundle(item)) return null
    const children = bundleChildrenOf(item)
    return formatCopy(copy.bundlePluginSummary, {
      count: String(children.length),
      enabled: String(children.filter((child) => child.enabled).length),
      total: String(children.length),
    })
  }
  const installedSourceText = (item: InstalledItem): string => (
    item.type === 'skill' && item.skillSource !== undefined
      ? skillScopeLabel(item.skillSource, copy)
      : sourceKindLabel(item.sourceKind, copy)
  )
  const installedDescriptionText = (item: InstalledItem): string => {
    const text = item.description?.trim() ?? ''
    return text === '' ? copy.installedNoDescription : text
  }
  const openInstalledDetail = (key: string) => {
    setInstalledMenuKey(null)
    setInstalledDetailKey(key)
  }
  const openInstalledEntry = (item: InstalledItem) => {
    setInstalledMenuKey(null)
    if (isPluginBundle(item)) {
      setChildFailure(null)
      setBundlePluginDetailId(null)
      setInstalledDetailKey(null)
      setBundleDetailName(item.name)
      return
    }
    setInstalledDetailKey(keyOf(item))
  }
  const installedUpdateResult = (key: string) => {
    const result = updateResults[key]
    if (result === undefined) return null
    return (
      <p className={`hqpm-installed__result${result.ok ? ' hqpm-installed__result--ok' : ' hqpm-installed__result--error'}`} role="status">
        {result.ok ? <CheckCircleIcon size={13} /> : <AlertCircleIcon size={13} />}
        <span>{result.message}</span>
      </p>
    )
  }
  const installedBadges = (item: InstalledItem) => (
    <>
      {item.version === null
        ? null
        : <span className="hqpm-installed__ver hqpm-mono">v{item.version}</span>}
      {item.official === true
        ? <span className="hqpm-tag hqpm-tag--bundled">{copy.sourceOfficial}</span>
        : null}
      {item.submission === null
        ? null
        : (
          <span className={`hqpm-status hqpm-status--${item.submission.status}`}>
            {submissionStatusLabel(item.submission.status, copy)}
          </span>
        )}
    </>
  )
  const installedCanToggle = (item: InstalledItem): boolean => item.readOnlyReason === undefined
  const installedCanUpdate = (item: InstalledItem): item is InstalledItem & { readonly latestVersion: string } =>
    item.updateAvailable && item.latestVersion !== null
  const installedCanUninstall = (item: InstalledItem): boolean => item.removable
  const installedSwitch = (
    item: InstalledItem,
    busyRemove: boolean,
    busyUpdate: boolean,
    busyToggle: boolean,
  ) => {
    if (item.type !== 'plugin') return null
    return (
      <span className="hqpm-installed__switch">
        <button
          type="button"
          role="switch"
          aria-checked={item.enabled}
          aria-label={formatCopy(copy.toggleEnableAria, { name: item.displayName })}
          title={item.readOnlyReason}
          className="hqpm-switch hqpm-switch--sm"
          disabled={busyToggle || busyRemove || busyUpdate || !installedCanToggle(item)}
          onClick={(event) => {
            event.stopPropagation()
            void toggleEnabled(item)
          }}
        >
          <span className="hqpm-switch__knob" />
        </button>
      </span>
    )
  }
  const installedEmptyText = installedFiltered
    ? formatCopy(copy.installedEmptyMatchTab, {
      kind: installedSubTab === 'plugin' ? copy.filterPlugins : copy.filterSkills,
    })
    : installedSubTab === 'plugin'
      ? copy.installedEmptyPlugins
      : copy.installedEmptySkills

  const bundleDetailItem = bundleDetailName === null
    ? null
    : installedPlugins.find((item) => item.name === bundleDetailName) ?? null
  const bundleDetailView = bundleDetailItem !== null && isPluginBundle(bundleDetailItem)
    ? (() => {
      const item = bundleDetailItem
      const children = bundleChildrenOf(item)
      const summary = bundleSummaryText(item)
      return (
        <div className="hqpm-tabbody hqpm-installed-tab hqpm-bundle-detail">
          <div className="hqpm-bundle-detail__bar">
            <button
              type="button"
              className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm hqpm-bundle-detail__back"
              onClick={() => {
                setBundleDetailName(null)
                setBundlePluginDetailId(null)
                setChildFailure(null)
              }}
            >
              <ChevronLeftIcon size={14} />
              <span>{copy.installedBack}</span>
            </button>
          </div>
          <div className="hqpm-bundle-detail__head">
            <div className="hqpm-bundle-detail__titles">
              <h2 className="hqpm-bundle-detail__title">{item.displayName}</h2>
              <p className="hqpm-bundle-detail__sub hqpm-mono">{item.name}</p>
            </div>
            <div className="hqpm-bundle-detail__badges">
              {installedBadges(item)}
              {summary === null
                ? null
                : <span className="hqpm-chip">{summary}</span>}
              <span className={`hqpm-status ${item.enabled ? 'hqpm-status--approved' : 'hqpm-status--withdrawn'}`}>
                {item.enabled ? copy.enabledLabel : copy.disabledLabel}
              </span>
            </div>
            <p className="hqpm-bundle-detail__desc">{installedDescriptionText(item)}</p>
            {item.enabled
              ? null
              : <p className="hqpm-bundle-detail__notice" role="status">{copy.bundleDisabledNotice}</p>}
          </div>
          {childFailure === null
            ? null
            : <InlineAlert tone="error">{childFailure}</InlineAlert>}
          <div className="hqpm-bundle-plugins" role="list" aria-label={formatCopy(copy.bundlePluginsAria, { name: item.displayName })}>
            {children.map((child) => {
              const childName = child.displayName === undefined || child.displayName === ''
                ? child.name
                : child.displayName
              const canToggleChild = child.enabled ? child.capabilities.disable : child.capabilities.enable
              return (
                <div
                  className="hqpm-bundle-plugin hqpm-bundle-plugin--clickable"
                  role="listitem"
                  key={child.id}
                  onClick={() => setBundlePluginDetailId(child.id)}
                >
                  <div className="hqpm-bundle-plugin__main">
                    <div className="hqpm-bundle-plugin__title-row">
                      <span className="hqpm-bundle-plugin__name">{childName}</span>
                      <span className="hqpm-bundle-plugin__id hqpm-mono">{child.name}</span>
                      <span className="hqpm-tag">{child.enabled ? copy.enabledLabel : copy.disabledLabel}</span>
                    </div>
                    {child.description === undefined
                      ? null
                      : <p className="hqpm-bundle-plugin__desc">{child.description}</p>}
                    {child.readOnlyReason === undefined
                      ? null
                      : (
                        <p className="hqpm-bundle-plugin__reason">
                          {messageText(child.readOnlyReason, copy.pluginReasonProtected, copy)}
                        </p>
                      )}
                    {child.diagnostic === undefined
                      ? null
                      : <p className="hqpm-bundle-plugin__warning" role="status">{child.diagnostic}</p>}
                  </div>
                  <div className="hqpm-bundle-plugin__actions" onClick={(event) => event.stopPropagation()}>
                    <span className="hqpm-installed__switch">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={child.enabled}
                        aria-label={formatCopy(copy.toggleEnableAria, { name: childName })}
                        title={child.readOnlyReason}
                        className="hqpm-switch hqpm-switch--sm"
                        disabled={childTogglingId !== null || !canToggleChild}
                        onClick={() => { void toggleBundlePlugin(child) }}
                      >
                        <span className="hqpm-switch__knob" />
                      </button>
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )
    })()
    : null

  const installedTab = bundleDetailView !== null ? bundleDetailView : (
    <div className="hqpm-tabbody hqpm-installed-tab">
      <div className="hqpm-inst-toolbar">
        <div className="hqpm-inst-seg" role="tablist" aria-label={copy.tabInstalled}>
          <button
            type="button"
            role="tab"
            aria-selected={installedSubTab === 'plugin'}
            className={`hqpm-segment${installedSubTab === 'plugin' ? ' hqpm-segment--active' : ''}`}
            onClick={() => setInstalledSubTab('plugin')}
          >
            <PackageIcon size={14} />
            <span>{copy.installedPluginsLabel}</span>
            <span className="hqpm-inst-count">{installedPlugins.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={installedSubTab === 'skill'}
            className={`hqpm-segment${installedSubTab === 'skill' ? ' hqpm-segment--active' : ''}`}
            onClick={() => setInstalledSubTab('skill')}
          >
            <SparklesIcon size={14} />
            <span>{copy.installedSkillsLabel}</span>
            <span className="hqpm-inst-count">{installedSkills.length}</span>
          </button>
        </div>

        <div className="hqpm-inst-toolbar__right">
          <div className="hqpm-inst-search">
            <SearchIcon size={14} className="hqpm-inst-search__icon" />
            <input
              type="search"
              className="hqpm-inst-search__input"
              value={installedSearch}
              placeholder={copy.installedFilterPlaceholder}
              aria-label={copy.installedFilterPlaceholder}
              onChange={(event) => setInstalledSearch(event.target.value)}
            />
            {installedSearch === ''
              ? null
              : (
                <button
                  type="button"
                  className="hqpm-inst-search__clear"
                  aria-label={copy.installedClearSearch}
                  onClick={() => setInstalledSearch('')}
                >
                  <XIcon size={13} />
                </button>
              )}
          </div>

          <div className="hqpm-inst-source" data-hqpm-source-menu>
            <button
              type="button"
              className="hqpm-inst-source__btn"
              aria-haspopup="listbox"
              aria-expanded={installedSourceOpen}
              aria-label={copy.installedSourceFilter}
              onClick={() => setInstalledSourceOpen((open) => !open)}
            >
              <FilterIcon size={14} />
              <span>{installedSourceLabel}</span>
              <ChevronDownIcon size={14} className="hqpm-inst-source__chev" />
            </button>
            {installedSourceOpen
              ? (
                <div className="hqpm-imenu hqpm-inst-source__menu" role="listbox" aria-label={copy.installedSourceFilter}>
                  {installedSourceOptions.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={installedSource === option.value}
                      className={`hqpm-imenu__item${installedSource === option.value ? ' hqpm-imenu__item--selected' : ''}`}
                      data-source={option.value}
                      onClick={() => {
                        setInstalledSource(option.value)
                        setInstalledSourceOpen(false)
                      }}
                    >
                      <span>{option.label}</span>
                      {installedSource === option.value ? <CheckIcon size={14} /> : null}
                    </button>
                  ))}
                </div>
              )
              : null}
          </div>

          <div className="hqpm-inst-view" role="group" aria-label={copy.installedViewLabel}>
            <button
              type="button"
              className={`hqpm-inst-view__btn${installedView === 'grid' ? ' hqpm-inst-view__btn--active' : ''}`}
              aria-pressed={installedView === 'grid'}
              aria-label={copy.installedViewGrid}
              title={copy.installedViewGrid}
              onClick={() => setInstalledView('grid')}
            >
              <GridIcon size={15} />
            </button>
            <button
              type="button"
              className={`hqpm-inst-view__btn${installedView === 'list' ? ' hqpm-inst-view__btn--active' : ''}`}
              aria-pressed={installedView === 'list'}
              aria-label={copy.installedViewList}
              title={copy.installedViewList}
              onClick={() => setInstalledView('list')}
            >
              <ListIcon size={15} />
            </button>
          </div>
        </div>
      </div>

      {installedError === null ? null : <InlineAlert tone="error">{installedError}</InlineAlert>}

      {installed === null
        ? <p className="hqpm-empty">{copy.installedLoading}</p>
        : filteredInstalled.length === 0
          ? (
            <div className="hqpm-empty hqpm-iempty">
              <span className="hqpm-iempty__icon" aria-hidden="true"><SearchIcon size={20} /></span>
              <p className="hqpm-iempty__title">{installedEmptyText}</p>
              {installedFiltered
                ? (
                  <button
                    type="button"
                    className="hqpm-btn hqpm-btn--outline hqpm-btn--sm"
                    onClick={() => {
                      setInstalledSearch('')
                      setInstalledSource('all')
                    }}
                  >
                    {copy.installedResetFilters}
                  </button>
                )
                : null}
            </div>
          )
          : installedView === 'grid'
            ? (
              <div className="hqpm-inst-grid">
                {filteredInstalled.map((item) => {
                  const key = keyOf(item)
                  const busyUpdate = updatingKey === key || updatingAll
                  const busyRemove = removingKey === key
                  const busyToggle = togglingKey === key
                  const menuOpen = installedMenuKey === key
                  return (
                    <article
                      className="hqpm-icard"
                      key={key}
                      onClick={() => openInstalledEntry(item)}
                    >
                      <div className="hqpm-icard__head">
                        <TypeIcon type={item.type} />
                        <span className="hqpm-icard__titles">
                          <button
                            type="button"
                            className="hqpm-icard__name"
                            onClick={(event) => {
                              event.stopPropagation()
                              openInstalledEntry(item)
                            }}
                          >
                            {item.displayName}
                          </button>
                          <span className="hqpm-icard__meta">
                            {installedSourceText(item)}
                            {bundleSummaryText(item) === null ? null : <> · {bundleSummaryText(item)}</>}
                            {item.installedAt === undefined
                              ? null
                              : <> · {formatCopy(copy.installedAt, { date: formatDate(item.installedAt, language) })}</>}
                          </span>
                        </span>
                        <span className="hqpm-icard__menu" data-hqpm-card-menu>
                          <button
                            type="button"
                            className="hqpm-icon-btn hqpm-icard__more"
                            aria-label={copy.installedMoreActions}
                            aria-haspopup="menu"
                            aria-expanded={menuOpen}
                            title={copy.installedMoreActions}
                            onClick={(event) => {
                              event.stopPropagation()
                              setInstalledMenuKey(menuOpen ? null : key)
                            }}
                          >
                            <DotsVerticalIcon size={16} />
                          </button>
                          {menuOpen
                            ? (
                              <div
                                className="hqpm-imenu hqpm-icard__menu-panel"
                                role="menu"
                                aria-label={copy.installedMoreActions}
                                onClick={(event) => event.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="hqpm-imenu__item"
                                  onClick={() => openInstalledEntry(item)}
                                >
                                  {copy.installedMenuDetails}
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="hqpm-imenu__item"
                                  disabled={checkingUpdates}
                                  onClick={() => {
                                    setInstalledMenuKey(null)
                                    void handleCheckUpdates()
                                  }}
                                >
                                  {copy.installedMenuCheckUpdate}
                                </button>
                                {installedCanUninstall(item)
                                  ? (
                                    <>
                                      <div className="hqpm-imenu__sep" />
                                      <button
                                        type="button"
                                        role="menuitem"
                                        className="hqpm-imenu__item hqpm-imenu__item--danger"
                                        disabled={busyRemove || busyUpdate || busyToggle}
                                        onClick={() => {
                                          setInstalledMenuKey(null)
                                          setConfirmRemove(item)
                                        }}
                                      >
                                        {removingKey === key ? copy.removingItem : copy.removeArtifact}
                                      </button>
                                    </>
                                  )
                                  : null}
                              </div>
                            )
                            : null}
                        </span>
                      </div>
                      <p className="hqpm-icard__desc">{installedDescriptionText(item)}</p>
                      {installedUpdateResult(key)}
                      {installedCanUpdate(item)
                        ? (
                          <div className="hqpm-icard__update">
                            <button
                              type="button"
                              className="hqpm-btn hqpm-btn--outline hqpm-btn--accent hqpm-btn--sm"
                              disabled={busyUpdate || busyRemove || busyToggle}
                              onClick={(event) => {
                                event.stopPropagation()
                                void updateOne(item)
                              }}
                            >
                              <ArrowUpCircleIcon size={13} />
                              {updatingKey === key
                                ? copy.updatingItem
                                : formatCopy(copy.updateTo, { version: item.latestVersion })}
                            </button>
                          </div>
                        )
                        : null}
                      <div className="hqpm-icard__foot">
                        <span className="hqpm-icard__tags">{installedBadges(item)}</span>
                        <span className="hqpm-icard__actions">
                          {installedSwitch(item, busyRemove, busyUpdate, busyToggle)}
                        </span>
                      </div>
                    </article>
                  )
                })}
              </div>
            )
            : (
              <div className="hqpm-ilist" role="list">
                {filteredInstalled.map((item) => {
                  const key = keyOf(item)
                  const busyUpdate = updatingKey === key || updatingAll
                  const busyRemove = removingKey === key
                  const busyToggle = togglingKey === key
                  return (
                    <div
                      className="hqpm-ilist__row"
                      role="listitem"
                      key={key}
                      onClick={() => openInstalledEntry(item)}
                    >
                      <div className="hqpm-ilist__main">
                        <TypeIcon type={item.type} size="sm" />
                        <div className="hqpm-ilist__text">
                          <div className="hqpm-ilist__title-row">
                            <button
                              type="button"
                              className="hqpm-ilist__name"
                              onClick={(event) => {
                                event.stopPropagation()
                                openInstalledEntry(item)
                              }}
                            >
                              {item.displayName}
                            </button>
                            {installedBadges(item)}
                          </div>
                          <p className="hqpm-ilist__desc">{installedDescriptionText(item)}</p>
                          {bundleSummaryText(item) === null
                            ? null
                            : <span className="hqpm-ilist__source">{bundleSummaryText(item)}</span>}
                          {installedUpdateResult(key)}
                        </div>
                      </div>
                      <div className="hqpm-ilist__right">
                        <span className="hqpm-ilist__source">{installedSourceText(item)}</span>
                        {installedCanUpdate(item)
                          ? (
                            <button
                              type="button"
                              className="hqpm-btn hqpm-btn--outline hqpm-btn--accent hqpm-btn--sm"
                              disabled={busyUpdate || busyRemove || busyToggle}
                              onClick={(event) => {
                                event.stopPropagation()
                                void updateOne(item)
                              }}
                            >
                              <ArrowUpCircleIcon size={13} />
                              {updatingKey === key
                                ? copy.updatingItem
                                : formatCopy(copy.updateTo, { version: item.latestVersion })}
                            </button>
                          )
                          : null}
                        {installedSwitch(item, busyRemove, busyUpdate, busyToggle)}
                        {installedCanUninstall(item)
                          ? (
                            <button
                              type="button"
                              className="hqpm-icon-btn hqpm-ilist__remove"
                              aria-label={copy.removeArtifact}
                              title={copy.removeArtifact}
                              disabled={busyRemove || busyUpdate || busyToggle}
                              onClick={(event) => {
                                event.stopPropagation()
                                setConfirmRemove(item)
                              }}
                            >
                              <TrashIcon size={15} />
                            </button>
                          )
                          : null}
                      </div>
                    </div>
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

  const filteredCandidates = useMemo(() => {
    const list = candidates ?? []
    const needle = pickerSearch.trim().toLowerCase()
    return list.filter((candidate) => {
      if (pickerType !== 'all' && candidate.type !== pickerType) return false
      if (needle === '') return true
      return (
        candidate.name.toLowerCase().includes(needle)
        || candidate.displayName.toLowerCase().includes(needle)
        || (candidate.description ?? '').toLowerCase().includes(needle)
      )
    })
  }, [candidates, pickerSearch, pickerType])

  const eligibleCandidates = useMemo(() => filteredCandidates.filter((item) => item.eligible), [filteredCandidates])
  const ineligibleCandidates = useMemo(() => filteredCandidates.filter((item) => !item.eligible), [filteredCandidates])

  const excludedCandidates = useMemo(
    () => (candidates ?? []).filter((candidate) => !candidate.eligible),
    [candidates],
  )
  const selectedZipName = selected === null ? '' : artifactZipFilename(selected.name, form.version.trim())
  const previewFiles = preview?.files ?? []
  const hasReadme = previewFiles.some((file) => /(^|\/)readme(?:\.[^/]+)?$/i.test(file))
  const screenshotCount = previewFiles.filter((file) => /\.(?:png|jpe?g|webp|gif)$/i.test(file)).length

  const stepper = (
    <div className="hqpm-stepper" aria-label={copy.tabShare}>
      <button
        type="button"
        className={`hqpm-stepper__step${publishStep === 1 ? ' hqpm-stepper__step--active' : ' hqpm-stepper__step--done'}`}
        onClick={() => {
          setShareSubmitted(null)
          setPublishStep(1)
        }}
      >
        <span className="hqpm-stepper__num">
          {publishStep > 1 ? <CheckIcon size={11} /> : '1'}
        </span>
        {copy.publishStepSelect}
      </button>
      <span className="hqpm-stepper__line" aria-hidden="true" />
      <div className={`hqpm-stepper__step${publishStep === 2 ? ' hqpm-stepper__step--active' : ''}`}>
        <span className="hqpm-stepper__num">2</span>
        {copy.publishStepDetails}
      </div>
    </div>
  )

  const pickerList = candidatesLoading
    ? <p className="hqpm-muted">{copy.loading}</p>
    : candidates !== null && candidates.length === 0
      ? <p className="hqpm-field__hint">{copy.shareSelectEmpty}</p>
      : (
        <>
          {eligibleCandidates.length === 0
            ? (
              <p className="hqpm-field__hint">
                {pickerSearch.trim() !== ''
                  ? formatCopy(copy.sharePickerEmptyMatch, { query: pickerSearch.trim() })
                  : copy.sharePickerNoneEligible}
              </p>
            )
            : (
              <div className="hqpm-picker__list" role="listbox" aria-label={copy.shareSelectLabel}>
                {eligibleCandidates.map((candidate) => {
                  const k = keyOf(candidate)
                  const isSelected = selectedKey === k
                  return (
                    <button
                      key={k}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={submitting}
                      className={`hqpm-picker__item${isSelected ? ' hqpm-picker__item--selected' : ''}`}
                      onClick={() => selectCandidate(k)}
                    >
                      <TypeIcon type={candidate.type} size="sm" />
                      <span className="hqpm-picker__body">
                        <span className="hqpm-picker__row">
                          <span className="hqpm-picker__name">{candidate.name}</span>
                          {candidate.version !== null
                            ? <span className="hqpm-tag hqpm-tag--mono">v{candidate.version}</span>
                            : null}
                          <span className="hqpm-tag hqpm-tag--category">{typeLabel(candidate.type, copy)}</span>
                        </span>
                        {candidate.description === undefined || candidate.description === null || candidate.description.trim() === ''
                          ? null
                          : <span className="hqpm-picker__desc">{candidate.description}</span>}
                      </span>
                      <span className="hqpm-picker__chevron" aria-hidden="true">›</span>
                    </button>
                  )
                })}
              </div>
            )}
        </>
      )

  const shareSelectView = (
    <section className="hqpm-publish-select hqpm-panel">
      <div className="hqpm-publish-head">
        <h2 className="hqpm-publish-head__title">{copy.publishSelectTitle}</h2>
        <p className="hqpm-publish-head__sub">{copy.publishSelectSubtitle}</p>
      </div>

      <div className="hqpm-picker">
        <div className="hqpm-picker__toolbar">
          <label className="hqpm-search hqpm-picker__search">
            <SearchIcon size={14} className="hqpm-search__icon" />
            <input
              type="search"
              className="hqpm-input"
              value={pickerSearch}
              placeholder={copy.sharePickerSearchPlaceholder}
              aria-label={copy.sharePickerSearchPlaceholder}
              disabled={submitting}
              onChange={(event) => setPickerSearch(event.target.value)}
            />
          </label>
          <div className="hqpm-segmented" role="group" aria-label={copy.shareSelectLabel}>
            {(['all', 'plugin', 'skill'] as const).map((option) => (
              <button
                key={option}
                type="button"
                className={`hqpm-segment${pickerType === option ? ' hqpm-segment--active' : ''}`}
                aria-pressed={pickerType === option}
                onClick={() => setPickerType(option)}
              >
                {option === 'all' ? copy.filterAll : option === 'plugin' ? copy.filterPlugins : copy.filterSkills}
              </button>
            ))}
          </div>
        </div>

        {candidatesLoading
          ? <p className="hqpm-muted">{copy.loading}</p>
          : candidates !== null && candidates.length === 0
            ? <p className="hqpm-field__hint">{copy.shareSelectEmpty}</p>
            : (
              <>
                <div className="hqpm-publish-counts">
                  <span>{formatCopy(copy.sharePickerEligibleHeading, { count: String(eligibleCandidates.length) })}</span>
                  {excludedCandidates.length > 0
                    ? (
                      <button
                        type="button"
                        className="hqpm-publish-excluded-link"
                        onClick={() => setExcludedOpen(true)}
                      >
                        <InfoIcon size={13} />
                        {formatCopy(copy.publishExcludedCount, { count: String(excludedCandidates.length) })}
                      </button>
                    )
                    : null}
                </div>
                {pickerList}
              </>
            )}
      </div>
    </section>
  )

  const shareDetailsView = selected === null
    ? shareSelectView
    : (
      <div className="hqpm-share-grid hqpm-publish-details">
        <div className="hqpm-publish-left">
          <div className="hqpm-publish-banner hqpm-panel">
            <div className="hqpm-publish-banner__main">
              <span className={`hqpm-publish-banner__icon hqpm-publish-banner__icon--${selected.type}`}>
                <TypeIcon type={selected.type} size="sm" />
              </span>
              <div className="hqpm-publish-banner__text">
                <div className="hqpm-publish-banner__row">
                  <span className="hqpm-publish-banner__name">{selected.name}</span>
                  <span className="hqpm-tag hqpm-tag--mono">v{form.version}</span>
                  <span className="hqpm-tag hqpm-tag--category">{typeLabel(selected.type, copy)}</span>
                  <span className="hqpm-tag hqpm-tag--category">{sourceKindLabel(selected.sourceKind, copy)}</span>
                </div>
                <p className="hqpm-publish-banner__note">{copy.publishVersionNote}</p>
              </div>
            </div>
            <button
              type="button"
              className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm"
              disabled={submitting}
              onClick={() => setPublishStep(1)}
            >
              <ChevronLeftIcon size={13} />
              {copy.publishChange}
            </button>
          </div>

          <section className="hqpm-publish-form hqpm-share-form hqpm-panel">
            <div className="hqpm-field-row">
              <div className="hqpm-field">
                <label className="hqpm-field__label" htmlFor="hqpm-share-display-name">{copy.shareDisplayName}</label>
                <input
                  id="hqpm-share-display-name"
                  type="text"
                  className="hqpm-input"
                  value={form.displayName}
                  disabled={submitting}
                  onChange={(event) => patchForm({ displayName: event.target.value })}
                />
              </div>
              <div className="hqpm-field">
                <label className="hqpm-field__label" htmlFor="hqpm-share-category">{copy.category}</label>
                <select
                  id="hqpm-share-category"
                  className="hqpm-select"
                  value={form.categoryId}
                  disabled={submitting}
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
              <label className="hqpm-field__label" htmlFor="hqpm-share-short">{copy.shareShortDescription}</label>
              <textarea
                id="hqpm-share-short"
                className="hqpm-textarea hqpm-textarea--short"
                rows={2}
                value={form.shortDescription}
                disabled={submitting}
                onChange={(event) => patchForm({ shortDescription: event.target.value })}
              />
            </div>

            <div className="hqpm-field-row">
              <div className="hqpm-field">
                <label className="hqpm-field__label" htmlFor="hqpm-share-license">{copy.shareLicenseLabel}</label>
                <select
                  id="hqpm-share-license"
                  className="hqpm-select"
                  value={form.license}
                  disabled={submitting}
                  onChange={(event) => patchForm({ license: event.target.value })}
                >
                  {licenseOptions.map((license) => (
                    <option key={license} value={license}>{license}</option>
                  ))}
                </select>
              </div>
              <div className="hqpm-field">
                <label className="hqpm-field__label" htmlFor="hqpm-share-notes">{copy.shareReleaseNotesLabel}</label>
                <input
                  id="hqpm-share-notes"
                  type="text"
                  className="hqpm-input"
                  value={form.releaseNotes}
                  placeholder={copy.releaseNotesPlaceholder}
                  disabled={submitting}
                  onChange={(event) => patchForm({ releaseNotes: event.target.value })}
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
                    disabled={submitting}
                    onChange={(event) => patchForm({ licenseName: event.target.value })}
                  />
                </div>
              )
              : null}

            <details className="hqpm-more-details">
              <summary>{copy.shareMoreDetails}</summary>
              <div className="hqpm-field">
                <label className="hqpm-field__label" htmlFor="hqpm-share-long">{copy.shareLongDescription}</label>
                <textarea
                  id="hqpm-share-long"
                  className="hqpm-textarea"
                  value={form.longDescription}
                  placeholder={copy.shareLongDescriptionPlaceholder}
                  disabled={submitting}
                  onChange={(event) => patchForm({ longDescription: event.target.value })}
                />
              </div>
              <div className="hqpm-field">
                <label className="hqpm-field__label" htmlFor="hqpm-share-repo">{copy.shareRepositoryLabel}</label>
                <input
                  id="hqpm-share-repo"
                  type="url"
                  className="hqpm-input"
                  value={form.repositoryUrl}
                  placeholder="https://…"
                  disabled={submitting}
                  onChange={(event) => patchForm({ repositoryUrl: event.target.value })}
                />
              </div>
            </details>

            {formError === null ? null : <InlineAlert tone="error">{formError}</InlineAlert>}
          </section>
        </div>

        <aside className="hqpm-share-preview hqpm-panel">
          <div className="hqpm-preview-heading">
            <PackageIcon size={16} />
            <h2 className="hqpm-panel__title">{copy.sharePreviewTitle}</h2>
          </div>
          <p className="hqpm-panel__hint">
            {formatCopy(copy.sharePreviewHint, { file: MARKET_METADATA_FILENAME })}
          </p>

          {!selected.eligible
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
                          <dt>{copy.publishFilesLabel}</dt>
                          <dd>{formatCopy(copy.sharePreviewCount, { count: String(preview.fileCount) })}</dd>
                        </div>
                        <div>
                          <dt>{copy.publishSizeLabel}</dt>
                          <dd>{formatByteSize(preview.byteSize, copy)}</dd>
                        </div>
                      </dl>

                      <div className="hqpm-tree">
                        <div className="hqpm-tree__root">
                          <FileTextIcon size={14} />
                          <span className="hqpm-mono">{artifactZipFilename(preview.name, preview.version)}</span>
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

                      <div className="hqpm-preflight">
                        <div className="hqpm-preflight__title">{copy.publishPreflight}</div>
                        <div className="hqpm-preflight__item">
                          <CheckCircleIcon size={14} className="hqpm-preflight__ok" />
                          <span>{copy.publishCheckPackage}</span>
                        </div>
                        <div className="hqpm-preflight__item">
                          {hasReadme
                            ? <CheckCircleIcon size={14} className="hqpm-preflight__ok" />
                            : <AlertTriangleIcon size={14} className="hqpm-preflight__warn" />}
                          <span>{hasReadme ? copy.publishCheckReadme : copy.publishCheckReadmeMissing}</span>
                        </div>
                        <div className="hqpm-preflight__item">
                          {screenshotCount > 0
                            ? <CheckCircleIcon size={14} className="hqpm-preflight__ok" />
                            : <AlertTriangleIcon size={14} className="hqpm-preflight__warn" />}
                          <span>
                            {screenshotCount > 0
                              ? formatCopy(copy.publishCheckScreenshots, { count: String(screenshotCount) })
                              : copy.publishCheckNoScreenshots}
                          </span>
                        </div>
                      </div>

                      <details className="hqpm-details hqpm-inspect">
                        <summary>{copy.publishInspect}</summary>
                        <div className="hqpm-inspect__body">
                          <dl className="hqpm-preview-meta">
                            <div className="hqpm-preview-meta__digest">
                              <dt>{copy.sharePreviewDigestLabel}</dt>
                              <dd>
                                <span className="hqpm-copy-row">
                                  <span className="hqpm-mono" title={preview.sha512}>
                                    {preview.sha512.slice(0, 20)}…{preview.sha512.slice(-12)}
                                  </span>
                                  <CopyButton value={preview.sha512} copyLabel={copy.shareCopyDigest} copiedLabel={copy.shareCopied} />
                                </span>
                              </dd>
                            </div>
                          </dl>
                          <div className="hqpm-field">
                            <span className="hqpm-field__label">{MARKET_METADATA_FILENAME}</span>
                            <pre className="hqpm-json">{JSON.stringify(preview.market, null, 2)}</pre>
                          </div>
                        </div>
                      </details>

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
                    </>
                  )}
        </aside>
      </div>
    )

  const shareSuccessView = (
    <section className="hqpm-publish-success hqpm-panel">
      <span className="hqpm-publish-success__icon">
        <CheckCircleIcon size={24} />
      </span>
      <h2 className="hqpm-publish-success__title">{copy.publishSubmittedTitle}</h2>
      <p className="hqpm-publish-success__sub">{copy.publishSubmittedSubtitle}</p>
      <div className="hqpm-publish-success__file hqpm-mono">
        {selectedZipName} · {shareSubmitted?.id ?? ''}
      </div>
      <button
        type="button"
        className="hqpm-btn hqpm-btn--primary hqpm-btn--sm"
        onClick={() => {
          setShareSubmitted(null)
          setPublishStep(1)
          resetShare()
          setShareVersion((value) => value + 1)
        }}
      >
        {copy.publishSubmitAnother}
      </button>
    </section>
  )

  const excludedModal = excludedOpen
    ? (
      <div
        className="hqpm-scrim"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) setExcludedOpen(false)
        }}
      >
        <div
          className="hqpm-dialog hqpm-excluded-modal"
          role="dialog"
          aria-modal="true"
          aria-label={formatCopy(copy.publishExcludedTitle, { count: String(excludedCandidates.length) })}
        >
          <div className="hqpm-dialog__header">
            <div>
              <h2 className="hqpm-dialog__title">
                {formatCopy(copy.publishExcludedTitle, { count: String(excludedCandidates.length) })}
              </h2>
              <p className="hqpm-excluded-modal__sub">{copy.publishExcludedSubtitle}</p>
            </div>
            <button
              type="button"
              className="hqpm-icon-btn"
              aria-label={copy.close}
              onClick={() => setExcludedOpen(false)}
            >
              <XIcon size={16} />
            </button>
          </div>
          <div className="hqpm-dialog__body hqpm-excluded-list">
            {excludedCandidates.map((candidate) => (
              <div className="hqpm-excluded-item" key={keyOf(candidate)}>
                <span className="hqpm-picker__row">
                  <span className="hqpm-picker__name">{candidate.name}</span>
                  <span className="hqpm-tag hqpm-tag--category">{typeLabel(candidate.type, copy)}</span>
                </span>
                <span className="hqpm-picker__reason">{candidateReason(candidate, copy)}</span>
              </div>
            ))}
          </div>
          <div className="hqpm-dialog__footer">
            <button
              type="button"
              className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm"
              onClick={() => setExcludedOpen(false)}
            >
              {copy.close}
            </button>
          </div>
        </div>
      </div>
    )
    : null

  const shareTab = (
    <div className="hqpm-tabbody hqpm-publish">
      {candidatesError === null ? null : <InlineAlert tone="error">{candidatesError}</InlineAlert>}
      {stepper}
      {shareSubmitted !== null
        ? shareSuccessView
        : publishStep === 1 || selected === null
          ? shareSelectView
          : shareDetailsView}
      {excludedModal}
    </div>
  )

  // ── Render: My Submissions ────────────────────────────────────────────────
  const submissionGroups = useMemo(() => {
    const map = new Map<string, MarketSubmission[]>()
    for (const item of submissions?.items ?? []) {
      const key = keyOf(item)
      const existing = map.get(key)
      if (existing === undefined) map.set(key, [item])
      else existing.push(item)
    }
    return [...map.entries()].map(([key, versions]) => {
      versions.sort((left, right) => {
        const diff = Date.parse(right.submittedAt) - Date.parse(left.submittedAt)
        if (diff !== 0) return diff
        return right.version.localeCompare(left.version)
      })
      const latest = versions[0] as MarketSubmission
      return { key, type: latest.type, name: latest.name, versions, latest }
    }).sort((left, right) => Date.parse(right.latest.submittedAt) - Date.parse(left.latest.submittedAt))
  }, [submissions])

  const submissionStatusCounts = useMemo(() => {
    const counts: Record<SubmissionStatusFilter, number> = {
      all: 0,
      submitted: 0,
      approved: 0,
      rejected: 0,
      withdrawn: 0,
    }
    for (const group of submissionGroups) {
      counts.all += 1
      if (group.latest.status !== 'under_review') counts[group.latest.status] += 1
    }
    return counts
  }, [submissionGroups])

  const filteredSubmissionGroups = useMemo(() => {
    const query = submissionsSearchInput.trim().toLowerCase()
    return submissionGroups.filter((group) => {
      const latest = group.latest
      if (submissionsType !== 'all' && group.type !== submissionsType) return false
      if (submissionsStatus !== 'all' && latest.status !== submissionsStatus) return false
      if (query === '') return true
      return (
        group.name.toLowerCase().includes(query)
        || latest.displayName.toLowerCase().includes(query)
        || latest.shortDescription.toLowerCase().includes(query)
      )
    })
  }, [submissionGroups, submissionsSearchInput, submissionsType, submissionsStatus])

  const submissionFeedback = (submission: MarketSubmission): string[] => {
    if (submission.status !== 'rejected') return []
    const feedback: string[] = []
    if (submission.rejectionReason !== null && submission.rejectionReason !== '') {
      feedback.push(submission.rejectionReason)
    } else {
      for (const review of submission.reviews) {
        if (review.comment === null || review.comment === '') continue
        feedback.push(review.reviewer === null || review.reviewer === '' ? review.comment : `${review.reviewer}: ${review.comment}`)
      }
    }
    return feedback
  }

  const renderSubmissionVersion = (submission: MarketSubmission) => {
    const events: Array<{ label: string; time: string; note: string | null }> = [
      {
        label: copy.statusSubmitted,
        time: submission.submittedAt,
        note: formatCopy(copy.submissionsVersionUploadedNote, { version: submission.version }),
      },
      ...submission.reviews.map((review) => ({
        label: reviewDecisionLabel(review.decision, copy),
        time: review.createdAt,
        note: review.comment === null || review.comment === ''
          ? null
          : (review.reviewer === null || review.reviewer === '' ? review.comment : `${review.reviewer}: ${review.comment}`),
      })),
    ]
    return (
      <div className="hqpm-sub-version" key={submission.id}>
        <div className="hqpm-sub-version__head">
          <span className="hqpm-sub-version__num hqpm-mono">v{submission.version}</span>
          <span className={`hqpm-status hqpm-status--${submission.status}`}>
            <span className="hqpm-status__dot" aria-hidden="true" />
            {submissionStatusLabel(submission.status, copy)}
          </span>
          <span className="hqpm-sub-version__date">{formatDateTime(submission.submittedAt, language)}</span>
          {submission.releaseNotes === null || submission.releaseNotes.trim() === ''
            ? null
            : <span className="hqpm-sub-version__notes">“{submission.releaseNotes}”</span>}
        </div>
        <div className="hqpm-sub-timeline">
          {events.map((event, index) => (
            <div className="hqpm-sub-event" key={`${submission.id}-ev-${index}`}>
              <span className="hqpm-sub-event__label">{event.label}</span>
              <span className="hqpm-sub-event__time">{formatDateTime(event.time, language)}</span>
              {event.note === null ? null : <span className="hqpm-sub-event__note">— {event.note}</span>}
            </div>
          ))}
        </div>
        <div className="hqpm-sub__ids hqpm-mono">
          <span className="hqpm-copy-row">
            <span>{copy.submissionDetailId}: {submission.id}</span>
            <CopyButton value={submission.id} copyLabel={copy.shareCopyDigest} copiedLabel={copy.shareCopied} />
          </span>
          <span className="hqpm-copy-row">
            <span>{copy.submissionUploadId}: {submission.uploadId}</span>
            <CopyButton value={submission.uploadId} copyLabel={copy.shareCopyDigest} copiedLabel={copy.shareCopied} />
          </span>
        </div>
      </div>
    )
  }

  const renderSubmissionGroup = (group: {
    readonly key: string
    readonly type: ArtifactType
    readonly name: string
    readonly versions: readonly MarketSubmission[]
    readonly latest: MarketSubmission
  }) => {
    const latest = group.latest
    const expanded = expandedSubmissionKey === group.key
    const feedback = submissionFeedback(latest)
    return (
      <article className={`hqpm-sub hqpm-sub--group hqpm-sub--${latest.status}`} key={group.key}>
        <div className="hqpm-sub__body">
          <div className="hqpm-sub__head">
            <TypeIcon type={latest.type} size="sm" />
            <div className="hqpm-sub__title">
              <div className="hqpm-sub__title-row">
                <span className="hqpm-sub__name">{latest.displayName}</span>
                <span className="hqpm-sub__version hqpm-mono">v{latest.version}</span>
                {group.versions.length > 1
                  ? (
                    <span className="hqpm-sub__versions-badge">
                      {formatCopy(copy.submissionsVersionsCount, { count: String(group.versions.length) })}
                    </span>
                  )
                  : null}
              </div>
              {latest.displayName !== latest.name
                ? <span className="hqpm-sub__pkg hqpm-mono">{latest.name}</span>
                : null}
            </div>
            <span className={`hqpm-status hqpm-status--${latest.status}`}>
              <span className="hqpm-status__dot" aria-hidden="true" />
              {submissionStatusLabel(latest.status, copy)}
            </span>
          </div>
          {latest.shortDescription.trim() === ''
            ? null
            : <p className="hqpm-sub__desc hqpm-sub__desc--clamp">{latest.shortDescription}</p>}
          {feedback.length === 0
            ? null
            : (
              <div className="hqpm-reject">
                <div className="hqpm-reject__title">
                  <AlertTriangleIcon size={14} />
                  <span>{copy.rejectionReason}</span>
                </div>
                {feedback.map((line, index) => (
                  <p className="hqpm-reject__line" key={`${latest.id}-fb-${index}`}>{line}</p>
                ))}
              </div>
            )}
          <div className="hqpm-sub__footer">
            <div className="hqpm-sub__meta">
              <ClockIcon size={13} />
              <span>{formatCopy(copy.submittedOn, { date: formatDateTime(latest.submittedAt, language) })}</span>
              <span aria-hidden="true">·</span>
              <span>{categoryName(latest.categoryId, categories, copy)}</span>
              <span aria-hidden="true">·</span>
              <span>{licenseText(latest.license, latest.licenseName)}</span>
            </div>
            <button
              type="button"
              className="hqpm-sub__toggle"
              aria-expanded={expanded}
              onClick={() => setExpandedSubmissionKey(expanded ? null : group.key)}
            >
              <ChevronDownIcon
                size={14}
                className={`hqpm-sub__chevron${expanded ? ' hqpm-sub__chevron--open' : ''}`}
              />
              <span>{copy.submissionsDetailsToggle}</span>
            </button>
          </div>
        </div>
        <div className="hqpm-sub__panel" hidden={!expanded}>
          {group.versions.map(renderSubmissionVersion)}
        </div>
      </article>
    )
  }

  const submissionsFiltered = submissionsSearchInput.trim() !== '' || submissionsType !== 'all' || submissionsStatus !== 'all'
  const statusFilterOptions: readonly SubmissionStatusFilter[] = [
    'all',
    'submitted',
    'approved',
    'rejected',
    'withdrawn',
  ]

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
        <div className="hqpm-sub-toolbar">
          <label className="hqpm-search">
            <SearchIcon size={14} className="hqpm-search__icon" />
            <input
              type="search"
              className="hqpm-input"
              value={submissionsSearchInput}
              placeholder={copy.submissionsSearchPlaceholder}
              aria-label={copy.submissionsSearchPlaceholder}
              onChange={(event) => setSubmissionsSearchInput(event.target.value)}
            />
          </label>
          <div className="hqpm-segmented" role="group" aria-label={copy.tabSubmissions}>
            {(['all', 'plugin', 'skill'] as const).map((option) => (
              <button
                key={option}
                type="button"
                className={`hqpm-segment${submissionsType === option ? ' hqpm-segment--active' : ''}`}
                aria-pressed={submissionsType === option}
                onClick={() => setSubmissionsType(option)}
              >
                {option === 'all' ? copy.filterAll : option === 'plugin' ? copy.filterPlugins : copy.filterSkills}
              </button>
            ))}
          </div>
        </div>

        <div className="hqpm-sub-pills" role="group" aria-label={copy.submissionStatus}>
          {statusFilterOptions.map((status) => {
            const active = submissionsStatus === status
            const label = status === 'all' ? copy.filterAll : submissionStatusLabel(status, copy)
            return (
              <button
                key={status}
                type="button"
                className={`hqpm-sub-pill${active ? ' hqpm-sub-pill--active' : ''}`}
                aria-pressed={active}
                data-status={status}
                onClick={() => setSubmissionsStatus(status)}
              >
                <span>{label}</span>
                <span className="hqpm-sub-pill__count">{submissionStatusCounts[status]}</span>
              </button>
            )
          })}
        </div>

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
                      <span className="hqpm-status hqpm-status--pending">
                        <ClockIcon size={12} />
                        {copy.pendingUploadBadge}
                      </span>
                    </div>
                    <p className="hqpm-sub__desc">{pending.shortDescription}</p>
                    <div className="hqpm-sub__meta">
                      {formatCopy(copy.submittedOn, { date: formatDateTime(pending.createdAt, language) })}
                      {' · '}
                      <span className="hqpm-mono">{copy.submissionUploadId}: {pending.uploadId}</span>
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
                        className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm hqpm-btn--danger"
                        disabled={retryId !== null || discardId !== null}
                        onClick={() => { void discardPending(pending) }}
                      >
                        <TrashIcon size={13} />
                        {discardId === pending.id ? copy.discardingPending : copy.discardPending}
                      </button>
                      <button
                        type="button"
                        className="hqpm-btn hqpm-btn--outline hqpm-btn--accent hqpm-btn--sm"
                        disabled={retryId !== null || discardId !== null}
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
        {filteredSubmissionGroups.length === 0 && submissions.pending.length === 0 && !submissionsLoading
          ? <p className="hqpm-empty">{submissionsFiltered ? copy.submissionsEmptyMatch : copy.submissionsEmpty}</p>
          : (
            <>
              {filteredSubmissionGroups.length > 0
                ? (
                  <div className="hqpm-stack">
                    {filteredSubmissionGroups.map(renderSubmissionGroup)}
                  </div>
                )
                : (submissionsFiltered && !submissionsLoading
                  ? <p className="hqpm-empty">{copy.submissionsEmptyMatch}</p>
                  : null)}
              {submissions.page < submissions.totalPages
                ? (
                  <div className="hqpm-more">
                    <button
                      type="button"
                      className="hqpm-btn hqpm-btn--outline hqpm-btn--sm"
                      disabled={submissionsLoadingMore}
                      onClick={() => { void loadMoreSubmissions() }}
                    >
                      {submissionsLoadingMore ? copy.loadingMore : copy.submissionsLoadMore}
                    </button>
                  </div>
                )
                : null}
            </>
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
                        : <SafeMarkdown text={detail.longDescription} />}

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
                        {detailInstallSuccess === null
                          ? null
                          : <InlineAlert tone="success">{detailInstallSuccess}</InlineAlert>}
                        {detailInstallError === null
                          ? null
                          : (
                            <InlineAlert tone="error">
                              {detailInstallError}
                              {' — '}
                              {copy.detailManualInstallHint}
                            </InlineAlert>
                          )}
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

  // ── Render: Confirm remove dialog ─────────────────────────────────────────
  const confirmRemoveDialog = confirmRemove === null
    ? null
    : (
      <div
        className="hqpm-scrim"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) setConfirmRemove(null)
        }}
      >
        <div className="hqpm-dialog hqpm-confirm" role="dialog" aria-modal="true" aria-label={formatCopy(copy.confirmRemoveTitle, { name: confirmRemove.displayName })}>
          <div className="hqpm-dialog__header">
            <h2 className="hqpm-dialog__title">{formatCopy(copy.confirmRemoveTitle, { name: confirmRemove.displayName })}</h2>
            <button
              type="button"
              className="hqpm-icon-btn"
              aria-label={copy.close}
              onClick={() => setConfirmRemove(null)}
            >
              <XIcon size={16} />
            </button>
          </div>
          <div className="hqpm-dialog__body">
            <p className="hqpm-confirm__body">
              {confirmRemove.type === 'plugin'
                ? formatCopy(copy.confirmRemovePluginBody, { name: confirmRemove.displayName })
                : confirmRemove.managed === true
                  ? formatCopy(copy.confirmRemoveManagedSkillBody, { name: confirmRemove.displayName })
                  : confirmRemove.skillSource === 'project-dsh' || confirmRemove.skillSource === 'project-agents'
                    ? formatCopy(copy.confirmRemoveProjectSkillBody, {
                      name: confirmRemove.displayName,
                      scope: skillScopeLabel(confirmRemove.skillSource, copy),
                    })
                    : formatCopy(copy.confirmRemoveLocalSkillBody, {
                      name: confirmRemove.displayName,
                      scope: skillScopeLabel(confirmRemove.skillSource, copy),
                    })}
            </p>
          </div>
          <div className="hqpm-dialog__footer">
            <button
              type="button"
              className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm"
              onClick={() => setConfirmRemove(null)}
            >
              {copy.confirmRemoveCancel}
            </button>
            <button
              type="button"
              className="hqpm-btn hqpm-btn--danger-solid hqpm-btn--sm"
              onClick={() => { void removeOne(confirmRemove) }}
            >
              <TrashIcon size={14} />
              {copy.confirmRemoveConfirm}
            </button>
          </div>
        </div>
      </div>
    )

  // ── Render: Installed details drawer ──────────────────────────────────────
  const installedDetail: InstalledItem | null = installedDetailKey === null
    ? null
    : [...installedPlugins, ...installedSkills].find((item) => keyOf(item) === installedDetailKey) ?? null

  const installedDetailDrawer = installedDetail === null
    ? null
    : (() => {
      const item = installedDetail
      const key = keyOf(item)
      const result = updateResults[key]
      const busyUpdate = updatingKey === key || updatingAll
      const busyRemove = removingKey === key
      const busyToggle = togglingKey === key
      return (
        <div
          className="hqpm-scrim hqpm-scrim--drawer"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setInstalledDetailKey(null)
          }}
        >
          <aside className="hqpm-drawer" role="dialog" aria-modal="true" aria-label={item.displayName}>
            <div className="hqpm-drawer__head">
              <TypeIcon type={item.type} />
              <div className="hqpm-drawer__titles">
                <h2 className="hqpm-drawer__title">{item.displayName}</h2>
                <p className="hqpm-drawer__sub hqpm-mono">{item.name}</p>
              </div>
              <button
                type="button"
                className="hqpm-icon-btn"
                aria-label={copy.close}
                onClick={() => setInstalledDetailKey(null)}
              >
                <XIcon size={16} />
              </button>
            </div>
            <div className="hqpm-drawer__body">
              <div className="hqpm-drawer__badges">
                <span className="hqpm-tag hqpm-tag--category">{typeLabel(item.type, copy)}</span>
                {item.version === null
                  ? null
                  : <span className="hqpm-installed__ver hqpm-mono">v{item.version}</span>}
                {item.official === true
                  ? <span className="hqpm-tag hqpm-tag--bundled">{copy.sourceOfficial}</span>
                  : null}
                {item.submission === null
                  ? null
                  : (
                    <span className={`hqpm-status hqpm-status--${item.submission.status}`}>
                      {submissionStatusLabel(item.submission.status, copy)}
                    </span>
                  )}
                {installedCanUpdate(item)
                  ? (
                    <span className="hqpm-chip hqpm-chip--accent">
                      {formatCopy(copy.latestVersionLabel, { version: item.latestVersion })}
                    </span>
                  )
                  : item.managed === true
                    ? <span className="hqpm-drawer__ok"><CheckIcon size={12} />{copy.upToDate}</span>
                    : null}
              </div>
              <section className="hqpm-drawer__section">
                <h3 className="hqpm-drawer__label">{copy.installedDrawerDescription}</h3>
                <p className="hqpm-drawer__desc">{installedDescriptionText(item)}</p>
              </section>
              <dl className="hqpm-drawer__facts">
                <div>
                  <dt>{copy.installedDrawerVersion}</dt>
                  <dd className="hqpm-mono">{item.version === null ? '—' : `v${item.version}`}</dd>
                </div>
                <div>
                  <dt>{copy.installedDrawerSource}</dt>
                  <dd>{installedSourceText(item)}</dd>
                </div>
                <div>
                  <dt>{copy.installedDrawerInstalled}</dt>
                  <dd>{item.installedAt === undefined ? '—' : formatDate(item.installedAt, language)}</dd>
                </div>
                {item.type === 'plugin'
                  ? (
                    <div>
                      <dt>{copy.installedDrawerEnabled}</dt>
                      <dd>{item.enabled ? copy.enabledLabel : copy.disabledLabel}</dd>
                    </div>
                  )
                  : null}
              </dl>
              {result === undefined
                ? null
                : (
                  <p className={`hqpm-installed__result${result.ok ? ' hqpm-installed__result--ok' : ' hqpm-installed__result--error'}`} role="status">
                    {result.ok ? <CheckCircleIcon size={13} /> : <AlertCircleIcon size={13} />}
                    <span>{result.message}</span>
                  </p>
                )}
            </div>
            <div className="hqpm-drawer__foot">
              {installedCanUninstall(item)
                ? (
                  <button
                    type="button"
                    className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm hqpm-btn--danger"
                    disabled={busyRemove || busyUpdate || busyToggle}
                    onClick={() => {
                      setInstalledDetailKey(null)
                      setConfirmRemove(item)
                    }}
                  >
                    <TrashIcon size={14} />
                    {removingKey === key ? copy.removingItem : copy.removeArtifact}
                  </button>
                )
                : <span />}
              <span className="hqpm-drawer__foot-right">
                {installedCanUpdate(item)
                  ? (
                    <button
                      type="button"
                      className="hqpm-btn hqpm-btn--outline hqpm-btn--accent hqpm-btn--sm"
                      disabled={busyUpdate || busyRemove || busyToggle}
                      onClick={() => { void updateOne(item) }}
                    >
                      <ArrowUpCircleIcon size={13} />
                      {updatingKey === key
                        ? copy.updatingItem
                        : formatCopy(copy.updateTo, { version: item.latestVersion })}
                    </button>
                  )
                  : null}
                <button
                  type="button"
                  className="hqpm-btn hqpm-btn--primary hqpm-btn--sm"
                  onClick={() => setInstalledDetailKey(null)}
                >
                  {copy.installedDrawerDone}
                </button>
              </span>
            </div>
          </aside>
        </div>
      )
    })()

  // ── Render: Bundle plugin details drawer ──────────────────────────────────
  const bundleDetailChild = bundleDetailItem !== null && bundlePluginDetailId !== null
    ? bundleChildrenOf(bundleDetailItem).find((child) => child.id === bundlePluginDetailId) ?? null
    : null
  const bundlePluginDetailDrawer = bundleDetailChild === null || bundleDetailItem === null
    ? null
    : (() => {
      const child = bundleDetailChild
      const bundle = bundleDetailItem
      const name = child.displayName === undefined || child.displayName === '' ? child.name : child.displayName
      return (
        <div
          className="hqpm-scrim hqpm-scrim--drawer"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setBundlePluginDetailId(null)
          }}
        >
          <aside className="hqpm-drawer" role="dialog" aria-modal="true" aria-label={name}>
            <div className="hqpm-drawer__head">
              <TypeIcon type="plugin" />
              <div className="hqpm-drawer__titles">
                <h2 className="hqpm-drawer__title">{name}</h2>
                <p className="hqpm-drawer__sub hqpm-mono">{child.name}</p>
              </div>
              <button
                type="button"
                className="hqpm-icon-btn"
                aria-label={copy.close}
                onClick={() => setBundlePluginDetailId(null)}
              >
                <XIcon size={16} />
              </button>
            </div>
            <div className="hqpm-drawer__body">
              <div className="hqpm-drawer__badges">
                <span className="hqpm-tag hqpm-tag--category">{typeLabel('plugin', copy)}</span>
                {bundle.official === true
                  ? <span className="hqpm-tag hqpm-tag--bundled">{copy.sourceOfficial}</span>
                  : null}
                <span className={`hqpm-status ${child.enabled ? 'hqpm-status--approved' : 'hqpm-status--withdrawn'}`}>
                  {child.enabled ? copy.enabledLabel : copy.disabledLabel}
                </span>
              </div>
              <section className="hqpm-drawer__section">
                <h3 className="hqpm-drawer__label">{copy.installedDrawerDescription}</h3>
                <p className="hqpm-drawer__desc">
                  {child.description === undefined || child.description.trim() === ''
                    ? copy.installedNoDescription
                    : child.description}
                </p>
              </section>
              <dl className="hqpm-drawer__facts">
                <div>
                  <dt>{copy.installedDrawerBundle}</dt>
                  <dd>{bundle.displayName}</dd>
                </div>
                <div>
                  <dt>{copy.installedDrawerVersion}</dt>
                  <dd className="hqpm-mono">{bundle.version === null ? '—' : `v${bundle.version}`}</dd>
                </div>
                <div>
                  <dt>{copy.installedDrawerEnabled}</dt>
                  <dd>{child.enabled ? copy.enabledLabel : copy.disabledLabel}</dd>
                </div>
                {child.readOnlyReason === undefined
                  ? null
                  : (
                    <div>
                      <dt>{copy.installedDrawerReadOnly}</dt>
                      <dd>{messageText(child.readOnlyReason, copy.pluginReasonProtected, copy)}</dd>
                    </div>
                  )}
              </dl>
              {child.diagnostic === undefined
                ? null
                : (
                  <section className="hqpm-drawer__section">
                    <h3 className="hqpm-drawer__label">{copy.installedDrawerDiagnostic}</h3>
                    <p className="hqpm-drawer__desc">{child.diagnostic}</p>
                  </section>
                )}
            </div>
            <div className="hqpm-drawer__foot">
              <span />
              <span className="hqpm-drawer__foot-right">
                <button
                  type="button"
                  className="hqpm-btn hqpm-btn--primary hqpm-btn--sm"
                  onClick={() => setBundlePluginDetailId(null)}
                >
                  {copy.installedDrawerDone}
                </button>
              </span>
            </div>
          </aside>
        </div>
      )
    })()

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
      <header className="hqpm-masthead">
        <div className="hqpm-topbar">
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
        </div>
        </div>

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
        <div className="hqpm-tabbar__actions">
          <span className={`hqpm-last-checked${lastCheckedAt === null ? '' : ' hqpm-last-checked--ok'}`}>
            <span className="hqpm-last-checked__dot" aria-hidden="true" />
            <span>
              {formatCopy(copy.trackInfo, {
                time: lastCheckedAt === null ? copy.neverChecked : formatDateTime(lastCheckedAt, language),
              })}
            </span>
          </span>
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
      </div>
      </header>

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
      {installedDetailDrawer}
      {bundlePluginDetailDrawer}
      {confirmRemoveDialog}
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

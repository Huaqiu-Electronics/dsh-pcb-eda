/**
 * Resolution of Host-written sentences into the host language.
 *
 * The Host keeps an English `text` for diagnostics and a stable `code` (plus
 * optional params) for the UI. Anything without a known code is shown
 * verbatim — marketplace-owned content such as a publisher's description or a
 * reviewer's comment is deliberately never translated here.
 *
 * @module @huaqiu/dsh-plugin-market/client/messages
 */
import type { DisplayNotice, HostError } from '../shared/contracts'
import { ApiError } from './api'
import { formatCopy, type MarketCopy } from './locales'

const CODE_TO_COPY: Readonly<Record<string, keyof MarketCopy>> = Object.freeze({
  'share.managed': 'shareReasonManaged',
  'share.marketInstalled': 'errorNotEligibleGeneric',
  'share.registry': 'shareReasonRegistry',
  'share.distributable': 'shareReasonDistributable',
  'share.notInstalled': 'shareReasonNotInstalled',
  'share.bundled': 'shareReasonBundled',
  'share.link': 'shareReasonLink',
  'share.file': 'shareReasonFile',
  'share.git': 'shareReasonGit',
  'share.unknown': 'shareReasonUnknown',
  'share.projectLevel': 'shareReasonProjectLevel',
  'share.invalidManifest': 'shareReasonInvalidManifest',
  'share.invalidFrontmatter': 'shareReasonInvalidFrontmatter',
  'share.managedConflict': 'shareReasonManagedConflict',

  // Legacy eligibility codes remain resolvable for older Host messages.
  'eligibility.registry': 'shareReasonRegistry',
  'eligibility.market': 'shareReasonManaged',
  'eligibility.link': 'shareReasonLink',
  'eligibility.file': 'shareReasonFile',
  'eligibility.git': 'shareReasonGit',
  'eligibility.bundled': 'shareReasonBundled',
  'eligibility.unknown': 'shareReasonUnknown',
  'eligibility.notInstalled': 'shareReasonNotInstalled',

  'notice.skippedLocalState': 'noticeSkippedLocalState',
  'notice.skippedDependencies': 'noticeSkippedDependencies',
  'notice.brokenSymlink': 'noticeBrokenSymlink',
  'notice.excludedMarker': 'noticeExcludedMarker',
  'notice.installStored': 'noticeInstallStored',
  'notice.installConcurrent': 'noticeInstallConcurrent',
  'notice.installRestart': 'noticeInstallRestart',
  'notice.installOverridden': 'noticeInstallOverridden',
  'notice.installAlready': 'noticeInstallAlready',
  'notice.enableRestart': 'noticeEnableRestart',

  'problem.refused': 'problemRefused',

  not_installed: 'errorNotInstalled',
  not_shareable: 'errorNotShareable',
  not_eligible: 'errorNotEligible',
  no_update: 'errorNoUpdate',
  invalid_input: 'errorInvalidInput',
  submission_failed: 'errorSubmissionFailed',
  manager_unavailable: 'errorManagerUnavailable',
  unauthorized: 'errorUnauthorized',
  forbidden: 'errorForbidden',
  'not-found': 'errorNotFound',
  not_found: 'errorNotFound',
  'rate-limited': 'errorRateLimited',
  conflict: 'errorConflict',
  rejected: 'errorRejected',
  server: 'errorRejected',
  contract: 'errorContract',
  timeout: 'errorTimeout',
  cancelled: 'errorCancelled',
  network: 'errorNetwork',
  client_network: 'errorClientNetwork',
  http_error: 'errorHttp',
  method_not_allowed: 'errorInvalidInput',
  unsafe_archive: 'errorUnsafeArchive',
  internal: 'errorInternal',
  unknown: 'errorUnknown',

  install_metadata: 'errorInstallMetadata',
  install_compatibility: 'errorInstallCompatibility',
  install_download: 'errorInstallDownload',
  install_verify: 'errorInstallVerify',
  install_inspect: 'errorInstallInspect',
  install_extract: 'errorInstallExtract',
  install_manifest: 'errorInstallManifest',
  install_register: 'errorInstallRegister',
  install_enable: 'errorInstallEnable',
  install_update: 'errorInstallUpdate',
  install_remove: 'errorInstallRemove',

  share_unresolved: 'errorShareUnresolved',
  'share_invalid-package': 'errorShareInvalidPackage',
  'share_invalid-skill': 'errorShareInvalidSkill',
  'share_too-large': 'errorShareTooLarge',
  share_unsafe: 'errorShareUnsafe',
  share_empty: 'errorShareEmpty',

  local_state_unsupported_schema: 'errorLocalStateUnsupported',
  local_state_io: 'errorLocalStateIo',

  'unknown-plugin': 'pluginReasonUnknown',
  'management-required': 'pluginReasonManagementRequired',
  unaddressable: 'pluginReasonUnaddressable',
  'unresolved-ownership': 'pluginReasonUnresolvedOwnership',
  'invalid-operation': 'pluginReasonInvalidOperation',
  'operation-error': 'pluginReasonFailed',
  'bundle-disabled': 'pluginReasonBundleDisabled',
  unavailable: 'pluginReasonUnavailable',
})

/** Localized sentence for a Host code, falling back to its original text. */
export function messageText(
  code: string | undefined,
  fallback: string,
  copy: MarketCopy,
  params: Readonly<Record<string, string>> = {},
): string {
  const key = code === undefined ? undefined : CODE_TO_COPY[code]
  if (key === undefined) return fallback
  return formatCopy(copy[key], params)
}

/** Localized sentence for a Host warning with both shapes attached. */
export function noticeText(notice: DisplayNotice, copy: MarketCopy): string {
  return messageText(notice.code, notice.text, copy, notice.params ?? {})
}

interface FailureLike {
  readonly code: string
  readonly message: string
  readonly params?: Readonly<Record<string, string>>
  readonly status?: number
}

function isFailureLike(error: unknown): error is FailureLike {
  if (typeof error !== 'object' || error === null) return false
  const record = error as { code?: unknown; message?: unknown }
  return typeof record.code === 'string' && typeof record.message === 'string'
}

/** Localized message for any failure the Host routes to the browser. */
export function errorText(error: unknown, copy: MarketCopy): string {
  if (!(error instanceof ApiError) && !isFailureLike(error)) {
    return error instanceof Error ? error.message : String(error)
  }
  const code = error.code
  const message = error.message
  const params = error.params ?? {}
  const status = error instanceof ApiError ? error.status : typeof error.status === 'number' ? error.status : undefined
  if (code === 'install_register') {
    if (params.recovery === 'preserved') return copy.errorInstallRollbackPreserved
    if (params.recovery === 'restored') return copy.errorInstallRollbackRestored
    if (params.recovery === 'failed') return copy.errorInstallRollbackFailed
  }
  if (code === 'not_eligible') {
    const reason = params.reasonCode === undefined
      ? copy.errorNotEligibleGeneric
      : messageText(params.reasonCode, copy.errorNotEligibleGeneric, copy)
    return formatCopy(copy.errorNotEligible, { reason })
  }
  if (code === 'not_installed' && params.name === undefined) return copy.errorNotInstalledGeneric
  if (code === 'not_shareable' && params.name === undefined) return copy.errorNotShareableGeneric
  if (code === 'http_error') return formatCopy(copy.errorHttp, { status: String(status ?? 0) })
  if (code === 'invalid_input' && params.field === 'licenseName') return copy.shareLicenseNameRequired
  if (code === 'share.managedConflict') return copy.shareReasonManagedConflict
  if (code === 'share_unresolved' && params.type === 'skill') return copy.errorShareSkillUnresolved
  return messageText(code, message, copy, params)
}

/** Localized message for a HostError carried inline in a result object. */
export function hostErrorText(error: HostError, copy: MarketCopy): string {
  return errorText({ code: error.code, message: error.message, ...(error.params === undefined ? {} : { params: error.params }) }, copy)
}

const SOURCE_TO_COPY: Readonly<Record<string, keyof MarketCopy>> = Object.freeze({
  registry: 'sourceRegistry',
  market: 'sourceMarket',
  link: 'sourceLink',
  file: 'sourceFile',
  git: 'sourceGit',
  bundled: 'sourceBundled',
  project: 'sourceProject',
  unknown: 'sourceUnknown',
  local: 'sourceLocal',
})

/** Localized label for a bundle source kind; unknown kinds stay readable. */
export function sourceKindLabel(kind: string, copy: MarketCopy): string {
  const key = SOURCE_TO_COPY[kind]
  return key === undefined ? kind : copy[key]
}

/** One decimal below 100, whole numbers above, trailing `.0` dropped. */
function scaledSize(value: number): string {
  if (value >= 100) return String(Math.round(value))
  return (Math.round(value * 10) / 10).toFixed(1).replace(/\.0$/, '')
}

/**
 * Human-readable artifact size: bytes below 1 KB, otherwise KB or MB.
 * 1024-based, so the number scales the way file managers show it.
 */
export function formatByteSize(bytes: number, copy: MarketCopy): string {
  if (!Number.isFinite(bytes) || bytes < 0) return String(bytes)
  if (bytes < 1024) return formatCopy(copy.bytesCount, { count: String(Math.round(bytes)) })
  if (bytes < 1024 * 1024) {
    return formatCopy(copy.kilobytesCount, { count: scaledSize(bytes / 1024) })
  }
  return formatCopy(copy.megabytesCount, { count: scaledSize(bytes / (1024 * 1024)) })
}

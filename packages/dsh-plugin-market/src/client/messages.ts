/**
 * Resolution of Host-written sentences into the host language.
 *
 * The Host keeps an English `text` for diagnostics and older callers, and a
 * stable `code` (plus optional params) for the UI. Anything without a known
 * code is shown verbatim — marketplace-owned content such as a publisher's
 * description or a reviewer's comment is deliberately never translated here.
 *
 * @module @huaqiu/dsh-plugin-market/client/messages
 */
import type { DisplayNotice } from '../shared/contracts'
import { ApiError } from './api'
import { formatCopy, type MarketCopy } from './locales'

const CODE_TO_COPY: Readonly<Record<string, keyof MarketCopy>> = Object.freeze({
  'eligibility.registry': 'eligibilityRegistry',
  'eligibility.market': 'eligibilityMarket',
  'eligibility.link': 'eligibilityLink',
  'eligibility.file': 'eligibilityFile',
  'eligibility.git': 'eligibilityGit',
  'eligibility.bundled': 'eligibilityBundled',
  'eligibility.unknown': 'eligibilityUnknown',
  'eligibility.notInstalled': 'eligibilityNotInstalled',

  'notice.skippedLocalState': 'noticeSkippedLocalState',
  'notice.skippedDependencies': 'noticeSkippedDependencies',
  'notice.brokenSymlink': 'noticeBrokenSymlink',
  'notice.installStored': 'noticeInstallStored',
  'notice.installConcurrent': 'noticeInstallConcurrent',
  'notice.installRestart': 'noticeInstallRestart',
  'notice.installOverridden': 'noticeInstallOverridden',
  'notice.installAlready': 'noticeInstallAlready',
  'notice.enableRestart': 'noticeEnableRestart',

  'problem.refused': 'problemRefused',

  not_installed: 'errorNotInstalled',
  not_shareable: 'errorNotShareable',
  invalid_input: 'errorInvalidInput',
  submission_failed: 'errorSubmissionFailed',
  manager_unavailable: 'errorManagerUnavailable',
  unauthorized: 'errorUnauthorized',
  'not-found': 'errorNotFound',
  'rate-limited': 'errorRateLimited',
  rejected: 'errorRejected',
  server: 'errorRejected',
  contract: 'errorContract',
  timeout: 'errorTimeout',
  cancelled: 'errorCancelled',
  network: 'errorNetwork',
  client_network: 'errorClientNetwork',
  http_error: 'errorHttp',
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

  share_unresolved: 'errorShareUnresolved',
  'share_invalid-package': 'errorShareInvalidPackage',
  'share_too-large': 'errorShareTooLarge',
  share_unsafe: 'errorShareUnsafe',
  share_empty: 'errorShareEmpty',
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

/** Localized message for any failure the Host routes to the browser. */
export function errorText(error: unknown, copy: MarketCopy): string {
  if (!(error instanceof ApiError)) return error instanceof Error ? error.message : String(error)
  const params = error.params ?? {}
  if (error.code === 'not_eligible') {
    const reason = params.reasonCode === undefined
      ? copy.errorNotEligibleGeneric
      : messageText(params.reasonCode, copy.errorNotEligibleGeneric, copy)
    return formatCopy(copy.errorNotEligible, { reason })
  }
  if (error.code === 'not_installed' && params.name === undefined) return copy.errorNotInstalledGeneric
  if (error.code === 'not_shareable' && params.name === undefined) return copy.errorNotShareableGeneric
  if (error.code === 'invalid_input' && params.category !== undefined) {
    return formatCopy(copy.errorInvalidCategory, { category: params.category })
  }
  if (error.code === 'http_error') return formatCopy(copy.errorHttp, { status: String(error.status) })
  return messageText(error.code, error.message, copy, params)
}

const SOURCE_TO_COPY: Readonly<Record<string, keyof MarketCopy>> = Object.freeze({
  registry: 'sourceRegistry',
  market: 'sourceMarket',
  link: 'sourceLink',
  file: 'sourceFile',
  git: 'sourceGit',
  bundled: 'sourceBundled',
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

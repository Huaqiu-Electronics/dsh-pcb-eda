/**
 * Marketplace response validators.
 *
 * Every response the Host accepts from the plugin-market user API
 * (`{marketBaseUrl}/api/plugin`, the chiplet-rest deployment) passes through
 * one of these decoders first: a marketplace that starts returning a different
 * shape (or an HTML error page) must fail at the boundary, not inside the
 * installer.
 *
 * The wire format is the project's `{ code, message, result }` envelope:
 * business success is `code === 200000` on an HTTP 200, list pagination lives
 * at the top level (`pageNum`, `pageSize`, `pages`, `total`, `result`), and
 * timestamps are millisecond integers. This module normalises all three into
 * the shapes in `contracts` (ISO strings, `items`/`page`/`totalPages`) so the
 * rest of the plugin never reads the envelope's quirks.
 *
 * Hand-written rather than schema-library-driven: this package ships inside DSH,
 * and a decoder that reads like the contract is easier to audit than a schema
 * table whose defaults hide what is optional.
 *
 * @module @huaqiu/dsh-plugin-market/shared/validate
 */
import type {
  MarketArtifact,
  MarketCompatibility,
  MarketInstallationMetadata,
  MarketPluginDetail,
  MarketPluginList,
  MarketPluginSummary,
  MarketReviewView,
  MarketSubmission,
  MarketSubmissionList,
  MarketSubmissionStatus,
  MarketUpload,
  MarketVersionSummary,
} from './contracts'

/** The user API's business success code. */
export const API_SUCCESS_CODE = 200_000

/** A response that does not match the published contract. */
export class ContractError extends Error {
  override readonly name = 'ContractError'
  readonly path: string

  constructor(message: string, path: string) {
    super(`${path}: ${message}`)
    this.path = path
  }
}

const fail = (message: string, path: string): never => {
  throw new ContractError(message, path)
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail('expected an object', path)
  }
  return value as Record<string, unknown>
}

function text(value: unknown, path: string): string {
  return typeof value === 'string' ? value : fail('expected a string', path)
}

function optionalText(value: unknown, path: string): string | undefined {
  return value === undefined ? undefined : text(value, path)
}

/** A field the API documents as optional and nullable: both map to `null`. */
function nullableText(value: unknown, path: string): string | null {
  return value === undefined || value === null ? null : text(value, path)
}

function integer(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) return fail('expected an integer', path)
  return value
}

function nonNegativeInteger(value: unknown, path: string): number {
  const parsed = integer(value, path)
  return parsed >= 0 ? parsed : fail('expected a non-negative integer', path)
}

function positiveInteger(value: unknown, path: string): number {
  const parsed = integer(value, path)
  return parsed > 0 ? parsed : fail('expected a positive integer', path)
}

/** The API's ids are JSON integers; the plugin keeps them as opaque strings. */
function idText(value: unknown, path: string): string {
  if (typeof value === 'number' && Number.isInteger(value)) return String(value)
  if (typeof value === 'string' && value.trim() !== '') return value
  return fail('expected an integer id', path)
}

/**
 * Normalise a wire timestamp to an ISO string.
 *
 * The test deployment returns millisecond integers and allows null. A string is
 * accepted too so an older/other environment answering ISO does not break the
 * boundary, and the plugin always exposes one shape.
 */
function timestamp(value: unknown, path: string): string | null {
  if (value === undefined || value === null) return null
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return fail('expected a millisecond timestamp', path)
    return new Date(value).toISOString()
  }
  if (typeof value === 'string') {
    const parsed = new Date(value)
    if (Number.isNaN(parsed.getTime())) return fail('expected a millisecond timestamp', path)
    return parsed.toISOString()
  }
  return fail('expected a millisecond timestamp', path)
}

function list<T>(value: unknown, path: string, decode: (entry: unknown, path: string) => T): T[] {
  if (!Array.isArray(value)) return fail('expected an array', path)
  return value.map((entry, index) => decode(entry, `${path}[${index}]`))
}

/** The `{ code, message, result }` envelope, required to carry the success code. */
function envelope(value: unknown, path: string): Record<string, unknown> {
  const source = record(value, path)
  if (source.code !== API_SUCCESS_CODE) {
    fail(`expected business code ${API_SUCCESS_CODE}`, `${path}.code`)
  }
  return source
}

/** The `result` object of a successful envelope. */
function resultOf(value: unknown, path: string): Record<string, unknown> {
  return record(envelope(value, path).result, `${path}.result`)
}

function compatibility(value: unknown, path: string): MarketCompatibility {
  if (value === undefined || value === null) return {}
  const source = record(value, path)
  const dsh = optionalText(source.dsh, `${path}.dsh`)
  const minManagerVersion = optionalText(source.minManagerVersion, `${path}.minManagerVersion`)
  return { ...(dsh === undefined ? {} : { dsh }), ...(minManagerVersion === undefined ? {} : { minManagerVersion }) }
}

function publisher(value: unknown, path: string): MarketPluginSummary['publisher'] {
  const source = record(value, path)
  return {
    // Documented as a string today; tolerate a numeric id from an older row.
    id: typeof source.id === 'number' && Number.isInteger(source.id) ? String(source.id) : text(source.id, `${path}.id`),
    name: text(source.name, `${path}.name`),
  }
}

function artifact(value: unknown, path: string): MarketArtifact {
  const source = record(value, path)
  const url = text(source.url, `${path}.url`)
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return fail('artifact.url must be a URL', `${path}.url`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    fail('artifact.url must be http or https', `${path}.url`)
  }
  const sha512 = text(source.sha512, `${path}.sha512`)
  if (!/^[a-f0-9]{128}$/.test(sha512)) {
    fail('artifact.sha512 must be a 128-character lowercase hex digest', `${path}.sha512`)
  }
  return { url, sha512, size: positiveInteger(source.size, `${path}.size`) }
}

function pluginSummary(value: unknown, path: string): MarketPluginSummary {
  const source = record(value, path)
  const latestVersion = optionalText(source.latestVersion, `${path}.latestVersion`)
  const iconUrl = nullableText(source.iconUrl, `${path}.iconUrl`)
  return {
    name: text(source.name, `${path}.name`),
    displayName: text(source.displayName, `${path}.displayName`),
    description: nullableText(source.description, `${path}.description`) ?? '',
    category: text(source.category, `${path}.category`),
    iconUrl,
    publisher: publisher(source.publisher, `${path}.publisher`),
    ...(latestVersion === undefined ? {} : { latestVersion }),
    ...(source.compatibility === undefined || source.compatibility === null
      ? {}
      : { compatibility: compatibility(source.compatibility, `${path}.compatibility`) }),
    updatedAt: timestamp(source.updateTime, `${path}.updateTime`),
  }
}

function versionSummary(value: unknown, path: string): MarketVersionSummary {
  const source = record(value, path)
  return {
    version: text(source.version, `${path}.version`),
    description: nullableText(source.description, `${path}.description`),
    compatibility: compatibility(source.compatibility, `${path}.compatibility`),
    publishedAt: timestamp(source.publishedAt, `${path}.publishedAt`),
  }
}

/**
 * Decode `GET /api/plugin/plugins`.
 *
 * The page numbers are the API's top-level `pageNum`/`pageSize`/`pages`/
 * `total`; the rows are `result` (which may be `null`). Some empty branches
 * answer `pageNum: 0, pageSize: 0`, so zero falls back to what was asked.
 */
export function decodePluginList(
  value: unknown,
  fallback: { readonly page?: number; readonly pageSize?: number } = {},
): MarketPluginList {
  const source = envelope(value, 'pluginList')
  const raw = source.result
  const items = raw === null || raw === undefined ? [] : list(raw, 'pluginList.result', pluginSummary)
  const pageNum = nonNegativeInteger(source.pageNum ?? 1, 'pluginList.pageNum')
  const pageSize = nonNegativeInteger(source.pageSize ?? 0, 'pluginList.pageSize')
  return {
    items,
    page: pageNum >= 1 ? pageNum : (fallback.page ?? 1),
    pageSize: pageSize >= 1 ? pageSize : (fallback.pageSize ?? items.length),
    total: nonNegativeInteger(source.total ?? 0, 'pluginList.total'),
    totalPages: nonNegativeInteger(source.pages ?? 0, 'pluginList.pages'),
  }
}

/** Decode `GET /api/plugin/plugins/:name`. */
export function decodePluginDetail(value: unknown): MarketPluginDetail {
  const source = resultOf(value, 'pluginDetail')
  const summary = pluginSummary(source, 'pluginDetail')
  return {
    ...summary,
    repositoryUrl: nullableText(source.repositoryUrl, 'pluginDetail.repositoryUrl'),
    createdAt: timestamp(source.createTime, 'pluginDetail.createTime'),
    versions: list(source.versions ?? [], 'pluginDetail.versions', versionSummary),
  }
}

/** Decode `GET /api/plugin/plugins/:name/versions` — the rows are `result.items`. */
export function decodeVersionList(value: unknown): {
  readonly name: string
  readonly items: readonly MarketVersionSummary[]
} {
  const source = resultOf(value, 'versionList')
  return {
    name: text(source.name, 'versionList.name'),
    items: list(source.items ?? [], 'versionList.items', versionSummary),
  }
}

/** Decode `GET /api/plugin/plugins/:name/versions/:version`. */
export function decodeInstallationMetadata(value: unknown): MarketInstallationMetadata {
  const source = resultOf(value, 'installationMetadata')
  const decodedArtifact = artifact(source.artifact, 'installationMetadata.artifact')
  const manifest = record(source.manifest, 'installationMetadata.manifest')
  return {
    name: text(source.name, 'installationMetadata.name'),
    displayName: text(source.displayName, 'installationMetadata.displayName'),
    version: text(source.version, 'installationMetadata.version'),
    description: nullableText(source.description, 'installationMetadata.description'),
    artifact: decodedArtifact,
    compatibility: compatibility(source.compatibility, 'installationMetadata.compatibility'),
    manifest,
    publishedAt: timestamp(source.publishedAt, 'installationMetadata.publishedAt'),
  }
}

/** Decode `POST /api/plugin/uploads` — `result.id` is the `uploadId`. */
export function decodeUpload(value: unknown): MarketUpload {
  const source = resultOf(value, 'upload')
  return {
    uploadId: idText(source.id, 'upload.id'),
    fileName: text(source.fileName, 'upload.fileName'),
    artifact: artifact(source.artifact, 'upload.artifact'),
    createdAt: timestamp(source.createTime, 'upload.createTime'),
  }
}

const SUBMISSION_STATUSES: readonly MarketSubmissionStatus[] = [
  'submitted',
  'under_review',
  'approved',
  'rejected',
  'withdrawn',
]

function submissionStatus(value: unknown, path: string): MarketSubmissionStatus {
  const raw = text(value, path)
  return (SUBMISSION_STATUSES as readonly string[]).includes(raw)
    ? (raw as MarketSubmissionStatus)
    : fail(`expected one of ${SUBMISSION_STATUSES.join(', ')}`, path)
}

function review(value: unknown, path: string): MarketReviewView {
  const source = record(value, path)
  const decision = text(source.decision, `${path}.decision`)
  if (!['approve', 'reject', 'withdraw', 'request_changes'].includes(decision)) {
    fail('expected a known review decision', `${path}.decision`)
  }
  return {
    decision: decision as MarketReviewView['decision'],
    comment: nullableText(source.comment, `${path}.comment`),
    reviewer: nullableText(source.reviewer, `${path}.reviewer`),
    createdAt: timestamp(source.createTime, `${path}.createTime`),
  }
}

/** Decode one submission object (the `result` of an envelope or a list row). */
function submissionObject(value: unknown, path: string): MarketSubmission {
  const source = record(value, path)
  return {
    id: idText(source.id, `${path}.id`),
    uploadId: idText(source.uploadId, `${path}.uploadId`),
    status: submissionStatus(source.status, `${path}.status`),
    pluginName: nullableText(source.pluginName, `${path}.pluginName`),
    version: text(source.version, `${path}.version`),
    submitter: nullableText(source.submitter, `${path}.submitter`),
    artifact: artifact(source.artifact, `${path}.artifact`),
    releaseNotes: nullableText(source.releaseNotes, `${path}.releaseNotes`),
    submittedAt: timestamp(source.submittedAt, `${path}.submittedAt`),
    updatedAt: timestamp(source.updateTime, `${path}.updateTime`),
    publishedAt: timestamp(source.publishedAt, `${path}.publishedAt`),
    rejectionReason: nullableText(source.rejectionReason, `${path}.rejectionReason`),
    reviews: list(source.reviews ?? [], `${path}.reviews`, review),
  }
}

/** Decode a submission object (`POST /submissions`, `GET /submissions/:id`, resubmit). */
export function decodeSubmission(value: unknown): MarketSubmission {
  return submissionObject(resultOf(value, 'submission'), 'submission')
}

/**
 * Decode `GET /api/plugin/submissions` — paginated at the top level, rows in
 * `result` (nullable).
 */
export function decodeSubmissionList(
  value: unknown,
  fallback: { readonly page?: number; readonly pageSize?: number } = {},
): MarketSubmissionList {
  const source = envelope(value, 'submissionList')
  const raw = source.result
  const items = raw === null || raw === undefined ? [] : list(raw, 'submissionList.result', submissionObject)
  const pageNum = nonNegativeInteger(source.pageNum ?? 1, 'submissionList.pageNum')
  const pageSize = nonNegativeInteger(source.pageSize ?? 0, 'submissionList.pageSize')
  return {
    items,
    page: pageNum >= 1 ? pageNum : (fallback.page ?? 1),
    pageSize: pageSize >= 1 ? pageSize : (fallback.pageSize ?? items.length),
    total: nonNegativeInteger(source.total ?? 0, 'submissionList.total'),
    totalPages: nonNegativeInteger(source.pages ?? 0, 'submissionList.pages'),
  }
}

/** A non-success business envelope: `{ code, message, result: null }`. */
export interface ApiFailure {
  readonly code: number
  readonly message: string
}

/**
 * Read a business failure envelope, when the body is one.
 *
 * Returns `null` for a success envelope (`code === 200000`) and for a body that
 * is not an envelope at all, so the caller can tell "the server said no" from
 * "the server said something unreadable".
 */
export function decodeApiFailure(value: unknown): ApiFailure | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const source = value as Record<string, unknown>
  if (typeof source.code !== 'number' || !Number.isInteger(source.code)) return null
  if (source.code === API_SUCCESS_CODE) return null
  return {
    code: source.code,
    message: typeof source.message === 'string' && source.message !== '' ? source.message : String(source.code),
  }
}

/** Best-effort message from any failure body (envelope, `{error}`, or plain). */
export function failureMessageOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const source = value as Record<string, unknown>
  if (typeof source.message === 'string' && source.message !== '') return source.message
  const nested = source.error
  if (typeof nested === 'object' && nested !== null) {
    const message = (nested as Record<string, unknown>).message
    if (typeof message === 'string' && message !== '') return message
  }
  return undefined
}

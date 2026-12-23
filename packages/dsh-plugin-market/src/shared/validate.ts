/**
 * Marketplace v2 response validators.
 *
 * Every response the Host accepts from `{marketBaseUrl}/api/v1` passes through
 * one of these decoders first. The marketplace answers plain JSON on success and
 * `{ error: { code, message, details? } }` on failure; a proxy HTML page or a
 * shape change fails at this boundary, never inside the installer.
 *
 * Hand-written on purpose: this package ships inside DSH, and a decoder that
 * reads like the contract is easier to audit than a schema table whose defaults
 * hide what is optional.
 *
 * @module @huaqiu/dsh-plugin-market/shared/validate
 */
import type {
  ArtifactType,
  MarketArtifactBytes,
  MarketArtifactDetail,
  MarketArtifactList,
  MarketArtifactSummary,
  MarketAvailableUpdate,
  MarketCategory,
  MarketCategoryList,
  MarketCheckUpdatesResult,
  MarketCompatibility,
  MarketInstallationMetadata,
  MarketOwnedArtifact,
  MarketOwnedArtifactList,
  MarketReviewView,
  MarketSubmission,
  MarketSubmissionList,
  MarketSubmissionStatus,
  MarketUpload,
  MarketVersionList,
  MarketVersionSummary,
} from './contracts'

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

function nonEmpty(value: unknown, path: string): string {
  return typeof value === 'string' && value !== '' ? value : fail('expected a non-empty string', path)
}

function nullableText(value: unknown, path: string): string | null {
  return value === undefined || value === null ? null : text(value, path)
}

function optionalText(value: unknown, path: string): string | undefined {
  return value === undefined || value === null ? undefined : text(value, path)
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

function bool(value: unknown, path: string): boolean {
  return typeof value === 'boolean' ? value : fail('expected a boolean', path)
}

/** ISO-8601 timestamp string, normalized to `toISOString()` form. */
function timestamp(value: unknown, path: string): string {
  if (typeof value !== 'string') return fail('expected an ISO timestamp string', path)
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return fail('expected an ISO timestamp string', path)
  return parsed.toISOString()
}

function nullableTimestamp(value: unknown, path: string): string | null {
  return value === undefined || value === null ? null : timestamp(value, path)
}

function list<T>(value: unknown, path: string, decode: (entry: unknown, path: string) => T): T[] {
  if (!Array.isArray(value)) return fail('expected an array', path)
  return value.map((entry, index) => decode(entry, `${path}[${index}]`))
}

function artifactType(value: unknown, path: string): ArtifactType {
  if (value !== 'plugin' && value !== 'skill') return fail('expected "plugin" or "skill"', path)
  return value
}

function compatibility(value: unknown, path: string): MarketCompatibility {
  if (value === undefined || value === null) return {}
  const source = record(value, path)
  const dsh = optionalText(source.dsh, `${path}.dsh`)
  const minManagerVersion = optionalText(source.minManagerVersion, `${path}.minManagerVersion`)
  return { ...(dsh === undefined ? {} : { dsh }), ...(minManagerVersion === undefined ? {} : { minManagerVersion }) }
}

function publisher(value: unknown, path: string): MarketArtifactSummary['publisher'] {
  const source = record(value, path)
  return { id: text(source.id, `${path}.id`), name: text(source.name, `${path}.name`) }
}

function artifactBytes(value: unknown, path: string): MarketArtifactBytes {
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

function artifactSummary(value: unknown, path: string): MarketArtifactSummary {
  const source = record(value, path)
  const licenseName = optionalText(source.licenseName, `${path}.licenseName`)
  return {
    id: nonEmpty(source.id, `${path}.id`),
    type: artifactType(source.type, `${path}.type`),
    name: text(source.name, `${path}.name`),
    displayName: text(source.displayName, `${path}.displayName`),
    shortDescription: text(source.shortDescription, `${path}.shortDescription`),
    categoryId: text(source.categoryId, `${path}.categoryId`),
    license: text(source.license, `${path}.license`),
    ...(licenseName === undefined ? {} : { licenseName }),
    iconUrl: nullableText(source.iconUrl, `${path}.iconUrl`),
    publisher: publisher(source.publisher, `${path}.publisher`),
    latestVersion: text(source.latestVersion, `${path}.latestVersion`),
    compatibility: compatibility(source.compatibility, `${path}.compatibility`),
    updatedAt: timestamp(source.updatedAt, `${path}.updatedAt`),
  }
}

function versionSummary(value: unknown, path: string): MarketVersionSummary {
  const source = record(value, path)
  return {
    version: text(source.version, `${path}.version`),
    releaseNotes: nullableText(source.releaseNotes, `${path}.releaseNotes`),
    publishedAt: timestamp(source.publishedAt, `${path}.publishedAt`),
    size: positiveInteger(source.size, `${path}.size`),
    compatibility: compatibility(source.compatibility, `${path}.compatibility`),
  }
}

function page<T>(source: Record<string, unknown>, path: string, items: T[]): {
  items: T[]
  page: number
  pageSize: number
  total: number
  totalPages: number
} {
  return {
    items,
    page: nonNegativeInteger(source.page, `${path}.page`),
    pageSize: nonNegativeInteger(source.pageSize, `${path}.pageSize`),
    total: nonNegativeInteger(source.total, `${path}.total`),
    totalPages: nonNegativeInteger(source.totalPages, `${path}.totalPages`),
  }
}

export function decodeCategoryList(value: unknown): MarketCategoryList {
  const source = record(value, 'categoryList')
  const items = list(source.items, 'categoryList.items', (entry, path): MarketCategory => {
    const item = record(entry, path)
    return {
      id: text(item.id, `${path}.id`),
      name: text(item.name, `${path}.name`),
      description: nullableText(item.description, `${path}.description`),
      sortOrder: integer(item.sortOrder, `${path}.sortOrder`),
      enabled: bool(item.enabled, `${path}.enabled`),
    }
  })
  return { items }
}

export function decodeArtifactList(value: unknown): MarketArtifactList {
  const source = record(value, 'artifactList')
  return page(source, 'artifactList', list(source.items, 'artifactList.items', artifactSummary))
}

export function decodeArtifactDetail(value: unknown): MarketArtifactDetail {
  const source = record(value, 'artifactDetail')
  const summary = artifactSummary(source, 'artifactDetail')
  return {
    ...summary,
    longDescription: nullableText(source.longDescription, 'artifactDetail.longDescription'),
    repositoryUrl: nullableText(source.repositoryUrl, 'artifactDetail.repositoryUrl'),
    createdAt: timestamp(source.createdAt, 'artifactDetail.createdAt'),
    status: 'active',
    versions: list(source.versions, 'artifactDetail.versions', versionSummary),
  }
}

export function decodeVersionList(value: unknown): MarketVersionList {
  const source = record(value, 'versionList')
  return {
    id: nonEmpty(source.id, 'versionList.id'),
    type: artifactType(source.type, 'versionList.type'),
    name: text(source.name, 'versionList.name'),
    items: list(source.items, 'versionList.items', versionSummary),
  }
}

export function decodeInstallationMetadata(value: unknown): MarketInstallationMetadata {
  const source = record(value, 'installationMetadata')
  return {
    id: nonEmpty(source.id, 'installationMetadata.id'),
    type: artifactType(source.type, 'installationMetadata.type'),
    name: text(source.name, 'installationMetadata.name'),
    displayName: text(source.displayName, 'installationMetadata.displayName'),
    version: text(source.version, 'installationMetadata.version'),
    description: nullableText(source.description, 'installationMetadata.description'),
    artifact: artifactBytes(source.artifact, 'installationMetadata.artifact'),
    compatibility: compatibility(source.compatibility, 'installationMetadata.compatibility'),
    manifest: record(source.manifest, 'installationMetadata.manifest'),
    market: record(source.market, 'installationMetadata.market'),
    publishedAt: timestamp(source.publishedAt, 'installationMetadata.publishedAt'),
  }
}

export function decodeUpload(value: unknown): MarketUpload {
  const source = record(value, 'upload')
  return {
    id: nonEmpty(source.id, 'upload.id'),
    fileName: text(source.fileName, 'upload.fileName'),
    artifact: artifactBytes(source.artifact, 'upload.artifact'),
    createdAt: timestamp(source.createdAt, 'upload.createdAt'),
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
    createdAt: timestamp(source.createdAt, `${path}.createdAt`),
  }
}

export function decodeSubmission(value: unknown): MarketSubmission {
  const source = record(value, 'submission')
  return {
    id: nonEmpty(source.id, 'submission.id'),
    uploadId: nonEmpty(source.uploadId, 'submission.uploadId'),
    status: submissionStatus(source.status, 'submission.status'),
    type: artifactType(source.type, 'submission.type'),
    name: text(source.name, 'submission.name'),
    version: text(source.version, 'submission.version'),
    displayName: text(source.displayName, 'submission.displayName'),
    shortDescription: text(source.shortDescription, 'submission.shortDescription'),
    longDescription: nullableText(source.longDescription, 'submission.longDescription'),
    categoryId: text(source.categoryId, 'submission.categoryId'),
    license: text(source.license, 'submission.license'),
    licenseName: nullableText(source.licenseName, 'submission.licenseName'),
    releaseNotes: nullableText(source.releaseNotes, 'submission.releaseNotes'),
    artifact: artifactBytes(source.artifact, 'submission.artifact'),
    submittedAt: timestamp(source.submittedAt, 'submission.submittedAt'),
    updatedAt: timestamp(source.updatedAt, 'submission.updatedAt'),
    publishedAt: nullableTimestamp(source.publishedAt, 'submission.publishedAt'),
    rejectionReason: nullableText(source.rejectionReason, 'submission.rejectionReason'),
    reviews: list(source.reviews, 'submission.reviews', review),
  }
}

export function decodeSubmissionList(value: unknown): MarketSubmissionList {
  const source = record(value, 'submissionList')
  return page(source, 'submissionList', list(source.items, 'submissionList.items', decodeSubmission))
}

export function decodeOwnedArtifactList(value: unknown): MarketOwnedArtifactList {
  const source = record(value, 'ownedArtifactList')
  const items = list(source.items, 'ownedArtifactList.items', (entry, path): MarketOwnedArtifact => {
    const item = record(entry, path)
    return {
      id: nonEmpty(item.id, `${path}.id`),
      type: artifactType(item.type, `${path}.type`),
      name: text(item.name, `${path}.name`),
      displayName: text(item.displayName, `${path}.displayName`),
      shortDescription: text(item.shortDescription, `${path}.shortDescription`),
      longDescription: nullableText(item.longDescription, `${path}.longDescription`),
      categoryId: text(item.categoryId, `${path}.categoryId`),
      license: text(item.license, `${path}.license`),
      licenseName: nullableText(item.licenseName, `${path}.licenseName`),
      repositoryUrl: nullableText(item.repositoryUrl, `${path}.repositoryUrl`),
      status: item.status === 'withdrawn' ? 'withdrawn' : 'active',
      latestVersion: nullableText(item.latestVersion, `${path}.latestVersion`),
      createdAt: timestamp(item.createdAt, `${path}.createdAt`),
      updatedAt: timestamp(item.updatedAt, `${path}.updatedAt`),
    }
  })
  return { items }
}

export function decodeCheckUpdates(value: unknown): MarketCheckUpdatesResult {
  const source = record(value, 'checkUpdates')
  const updates = list(source.updates, 'checkUpdates.updates', (entry, path): MarketAvailableUpdate => {
    const item = record(entry, path)
    return {
      id: nonEmpty(item.id, `${path}.id`),
      type: artifactType(item.type, `${path}.type`),
      name: text(item.name, `${path}.name`),
      installedVersion: text(item.installedVersion, `${path}.installedVersion`),
      latestVersion: text(item.latestVersion, `${path}.latestVersion`),
      releaseNotes: nullableText(item.releaseNotes, `${path}.releaseNotes`),
      publishedAt: timestamp(item.publishedAt, `${path}.publishedAt`),
      artifact: artifactBytes(item.artifact, `${path}.artifact`),
      compatibility: compatibility(item.compatibility, `${path}.compatibility`),
    }
  })
  return { updates }
}

/** A parsed backend failure body. */
export interface ApiFailure {
  readonly code: string
  readonly message: string
  readonly details?: Readonly<Record<string, unknown>>
}

/**
 * Read a backend refusal body (`{ error: { code, message, details? } }`).
 * Returns null when the body is not the contract's error envelope.
 */
export function decodeApiFailure(value: unknown): ApiFailure | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const source = value as Record<string, unknown>
  const nested = source.error
  if (typeof nested !== 'object' || nested === null || Array.isArray(nested)) return null
  const error = nested as Record<string, unknown>
  if (typeof error.code !== 'string' || typeof error.message !== 'string') return null
  const details = typeof error.details === 'object' && error.details !== null && !Array.isArray(error.details)
    ? (error.details as Record<string, unknown>)
    : undefined
  return {
    code: error.code,
    message: error.message,
    ...(details === undefined ? {} : { details }),
  }
}

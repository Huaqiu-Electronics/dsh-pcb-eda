/**
 * Marketplace response validators.
 *
 * Every response the Host accepts from `huaqiu-plugin-market` passes through one
 * of these decoders first: a marketplace that starts returning a different shape
 * (or an HTML error page) must fail at the boundary, not inside the installer.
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
  MarketSubmissionStatus,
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

function optionalText(value: unknown, path: string): string | undefined {
  return value === undefined ? undefined : text(value, path)
}

function nullableText(value: unknown, path: string): string | null {
  return value === null ? null : text(value, path)
}

function integer(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) return fail('expected an integer', path)
  return value
}

function positiveInteger(value: unknown, path: string): number {
  const parsed = integer(value, path)
  return parsed > 0 ? parsed : fail('expected a positive integer', path)
}

function list<T>(value: unknown, path: string, decode: (entry: unknown, path: string) => T): T[] {
  if (!Array.isArray(value)) return fail('expected an array', path)
  return value.map((entry, index) => decode(entry, `${path}[${index}]`))
}

function compatibility(value: unknown, path: string): MarketCompatibility {
  const source = record(value, path)
  const dsh = optionalText(source.dsh, `${path}.dsh`)
  const minManagerVersion = optionalText(source.minManagerVersion, `${path}.minManagerVersion`)
  return { ...(dsh === undefined ? {} : { dsh }), ...(minManagerVersion === undefined ? {} : { minManagerVersion }) }
}

function publisher(value: unknown, path: string): MarketPluginSummary['publisher'] {
  const source = record(value, path)
  return { id: text(source.id, `${path}.id`), name: text(source.name, `${path}.name`) }
}

function pluginSummary(value: unknown, path: string): MarketPluginSummary {
  const source = record(value, path)
  const latestVersion = optionalText(source.latestVersion, `${path}.latestVersion`)
  return {
    name: text(source.name, `${path}.name`),
    displayName: text(source.displayName, `${path}.displayName`),
    description: text(source.description, `${path}.description`),
    category: text(source.category, `${path}.category`),
    iconUrl: nullableText(source.iconUrl, `${path}.iconUrl`),
    publisher: publisher(source.publisher, `${path}.publisher`),
    ...(latestVersion === undefined ? {} : { latestVersion }),
    ...(source.compatibility === undefined
      ? {}
      : { compatibility: compatibility(source.compatibility, `${path}.compatibility`) }),
    updatedAt: text(source.updatedAt, `${path}.updatedAt`),
  }
}

function versionSummary(value: unknown, path: string): MarketVersionSummary {
  const source = record(value, path)
  return {
    version: text(source.version, `${path}.version`),
    description: nullableText(source.description, `${path}.description`),
    compatibility: compatibility(source.compatibility, `${path}.compatibility`),
    publishedAt: text(source.publishedAt, `${path}.publishedAt`),
  }
}

function artifact(value: unknown, path: string): MarketArtifact {
  const source = record(value, path)
  return {
    url: text(source.url, `${path}.url`),
    sha512: text(source.sha512, `${path}.sha512`),
    size: positiveInteger(source.size, `${path}.size`),
  }
}

/** Decode `GET /api/v1/plugins`. */
export function decodePluginList(value: unknown): MarketPluginList {
  const source = record(value, 'pluginList')
  return {
    items: list(source.items, 'pluginList.items', pluginSummary),
    page: positiveInteger(source.page, 'pluginList.page'),
    pageSize: positiveInteger(source.pageSize, 'pluginList.pageSize'),
    total: integer(source.total, 'pluginList.total'),
    totalPages: integer(source.totalPages, 'pluginList.totalPages'),
  }
}

/** Decode `GET /api/v1/plugins/:name`. */
export function decodePluginDetail(value: unknown): MarketPluginDetail {
  const summary = pluginSummary(value, 'pluginDetail')
  const source = record(value, 'pluginDetail')
  return {
    ...summary,
    repositoryUrl: nullableText(source.repositoryUrl, 'pluginDetail.repositoryUrl'),
    createdAt: text(source.createdAt, 'pluginDetail.createdAt'),
    versions: list(source.versions, 'pluginDetail.versions', versionSummary),
  }
}

/** Decode `GET /api/v1/plugins/:name/versions/:version`. */
export function decodeInstallationMetadata(value: unknown): MarketInstallationMetadata {
  const source = record(value, 'installationMetadata')
  const decodedArtifact = artifact(source.artifact, 'installationMetadata.artifact')
  const sha512 = decodedArtifact.sha512
  if (!/^[a-f0-9]{128}$/.test(sha512)) {
    fail('artifact.sha512 must be a 128-character lowercase hex digest', 'installationMetadata.artifact.sha512')
  }
  if (!/^https:\/\//.test(decodedArtifact.url)) {
    fail('artifact.url must be an https URL', 'installationMetadata.artifact.url')
  }
  const manifest = record(source.manifest, 'installationMetadata.manifest')
  return {
    name: text(source.name, 'installationMetadata.name'),
    displayName: text(source.displayName, 'installationMetadata.displayName'),
    version: text(source.version, 'installationMetadata.version'),
    description: nullableText(source.description, 'installationMetadata.description'),
    artifact: decodedArtifact,
    compatibility: compatibility(source.compatibility, 'installationMetadata.compatibility'),
    manifest,
    publishedAt: text(source.publishedAt, 'installationMetadata.publishedAt'),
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
    createdAt: text(source.createdAt, `${path}.createdAt`),
  }
}

/** Decode a submission response (`POST /submissions`, `GET /submissions/:id`). */
export function decodeSubmission(value: unknown): MarketSubmission {
  const source = record(value, 'submission')
  return {
    id: text(source.id, 'submission.id'),
    status: submissionStatus(source.status, 'submission.status'),
    pluginName: nullableText(source.pluginName, 'submission.pluginName'),
    version: text(source.version, 'submission.version'),
    submitter: text(source.submitter, 'submission.submitter'),
    artifact: artifact(source.artifact, 'submission.artifact'),
    releaseNotes: nullableText(source.releaseNotes, 'submission.releaseNotes'),
    submittedAt: text(source.submittedAt, 'submission.submittedAt'),
    updatedAt: text(source.updatedAt, 'submission.updatedAt'),
    publishedAt: nullableText(source.publishedAt, 'submission.publishedAt'),
    rejectionReason: nullableText(source.rejectionReason, 'submission.rejectionReason'),
    reviews: list(source.reviews, 'submission.reviews', review),
  }
}

/** Decode the `{ error: { code, message } }` envelope, when one arrived. */
export function decodeErrorBody(value: unknown): { code: string; message: string } | null {
  if (typeof value !== 'object' || value === null) return null
  const body = (value as { error?: unknown }).error
  if (typeof body !== 'object' || body === null) return null
  const source = body as { code?: unknown; message?: unknown }
  if (typeof source.code !== 'string') return null
  return { code: source.code, message: typeof source.message === 'string' ? source.message : source.code }
}

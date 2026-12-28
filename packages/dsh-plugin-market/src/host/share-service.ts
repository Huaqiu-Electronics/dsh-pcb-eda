/**
 * Share candidate discovery, preview and submission.
 *
 * Candidates are marketplace-managed plugins and skills plus validated local
 * artifacts (profile-installed plugins from registry, link, directory or Git
 * sources, and user-level skills). Everything that cannot be shared —
 * installation-supplied packages, unknown sources, project-level skills,
 * invalid manifests/frontmatter — is returned with an explicit reason code so
 * the panel can explain the refusal.
 *
 * Submission is upload-then-submit with recovery:
 *
 * ```
 * package → upload → persist pending record → create submission / resubmit
 *                 ↘ on failure: keep the upload id for an explicit retry
 * ```
 *
 * A rejected version is resubmitted (fresh upload, same submission id), never
 * duplicated. A version with an active submission is returned instead of
 * uploaded again.
 *
 * @module @huaqiu/dsh-plugin-market/host/share-service
 */
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  ArtifactType,
  MarketSubmission,
  ShareCandidate,
  ShareCandidatesResult,
  SharePreview,
  ShareEligibility,
  SubmissionResult,
  Version,
} from '../shared/contracts'
import { ServiceError } from './errors'
import { evaluateShareEligibility, skillEligibility } from './eligibility'
import type { InstalledStore } from './installed-store'
import type { InstalledPackage, Lifecycle } from './lifecycle'
import { descriptionOf, displayNameOf } from './lifecycle'
import { MarketError, type MarketplaceClient } from './marketplace-client'
import type { PackageService } from './package-service'
import { artifactFilename } from './package-service'
import { newPendingId } from './pending'
import type { PendingMetadata, PendingRecord, PendingStore } from './pending'
import { readSkillDirectory, readSkillMarker } from './skill'
import { skillEligibilityOf, type SkillCatalog } from './skill-catalog'
import { skillsRoot } from './store'

const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const DEFAULT_PREVIEW_VERSION = '0.1.0'
const ACTIVE_STATUSES: ReadonlySet<MarketSubmission['status']> = new Set(['submitted', 'under_review', 'approved'])

export interface ShareSubmitInput {
  readonly type: ArtifactType
  readonly name: string
  readonly version: Version
  readonly displayName: string
  readonly shortDescription: string
  readonly longDescription?: string
  readonly categoryId: string
  readonly license: string
  readonly licenseName?: string
  readonly repositoryUrl?: string
  readonly releaseNotes?: string
  /** Submission to resubmit when the user came from a rejected submission card. */
  readonly resubmitSubmissionId?: string
}

export interface ShareServiceOptions {
  readonly installed: Pick<InstalledStore, 'list'>
  readonly lifecycle: Pick<Lifecycle, 'bundles' | 'list' | 'find'>
  /** The DSH-visible skill inventory, used to list local skill candidates. */
  readonly skills: Pick<SkillCatalog, 'list'>
  readonly homeRoot: string
  readonly profileDir?: string
  readonly packages: PackageService
  readonly client: Pick<
    MarketplaceClient,
    | 'uploadArtifact'
    | 'createArtifactSubmission'
    | 'resubmitSubmission'
    | 'getMySubmission'
    | 'listMySubmissions'
  > & Partial<Pick<MarketplaceClient, 'listMyArtifacts'>>
  readonly pending: PendingStore
  readonly now?: () => Date
}

export interface ShareService {
  candidates(): Promise<ShareCandidatesResult>
  preview(type: ArtifactType, name: string, version?: Version): Promise<SharePreview>
  submit(input: ShareSubmitInput): Promise<SubmissionResult>
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function semverOf(value: unknown): string | null {
  return typeof value === 'string' && SEMVER_PATTERN.test(value) ? value : null
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

function toCandidate(
  type: ArtifactType,
  name: string,
  eligibility: ShareEligibility,
  fields: {
    displayName?: string
    version?: Version | null
    description?: string | null
    managed: boolean
  },
): ShareCandidate {
  return {
    type,
    name,
    displayName: fields.displayName ?? name,
    version: fields.version ?? null,
    sourceKind: eligibility.kind,
    eligible: eligibility.eligible,
    reason: eligibility.reason,
    reasonCode: eligibility.reasonCode,
    managed: fields.managed,
    ...(fields.description === undefined || fields.description === null ? {} : { description: fields.description }),
  }
}

export function createShareService(options: ShareServiceOptions): ShareService {
  const { lifecycle, packages, client, pending } = options
  const clock = options.now ?? (() => new Date())

  async function listCandidates(): Promise<ShareCandidate[]> {
    const candidates = new Map<string, ShareCandidate>()
    const managedPlugins = new Set<string>()
    const managedSkills = new Set<string>()

    const installedEntries = await options.installed.list()
    let bundles: Awaited<ReturnType<Lifecycle['bundles']>> = []
    try {
      bundles = await lifecycle.bundles()
    } catch {
      bundles = []
    }
    const bundleByName = new Map(bundles.map((bundle) => [bundle.name, bundle]))

    // ── Marketplace-managed artifacts ────────────────────────────────────────
    for (const entry of installedEntries) {
      const key = `${entry.type}:${entry.name}`
      if (entry.type === 'plugin') {
        const bundle = bundleByName.get(entry.name)
        if (bundle === undefined) continue
        managedPlugins.add(entry.name)
        const eligibility = evaluateShareEligibility({
          name: entry.name,
          official: bundle.official,
          availability: bundle.availability,
          installed: true,
          managed: true,
        })
        candidates.set(key, toCandidate('plugin', entry.name, eligibility, {
          displayName: displayNameOf(bundle),
          version: entry.version,
          description: descriptionOf(bundle),
          managed: true,
        }))
        continue
      }
      const directory = join(skillsRoot(options.homeRoot), entry.name)
      if (!(await isDirectory(directory))) continue
      const marker = await readSkillMarker(directory)
      if (marker === null || marker.name !== entry.name || marker.version !== entry.version) continue
      managedSkills.add(entry.name)
      const eligibility = skillEligibility({ managed: true, projectLevel: false, valid: true })
      let description: string | null = null
      try {
        description = (await readSkillDirectory(directory, entry.name)).description
      } catch {
        description = null
      }
      candidates.set(key, toCandidate('skill', entry.name, eligibility, {
        displayName: entry.name,
        version: entry.version,
        description,
        managed: true,
      }))
    }

    // ── Local plugins known to DSH ───────────────────────────────────────────
    let localPlugins: readonly InstalledPackage[] = []
    try {
      localPlugins = await lifecycle.list()
    } catch {
      localPlugins = []
    }
    for (const plugin of localPlugins) {
      if (managedPlugins.has(plugin.name)) continue
      const key = `plugin:${plugin.name}`
      if (candidates.has(key)) continue
      const bundle = bundleByName.get(plugin.name)
      const eligibility = evaluateShareEligibility({
        name: plugin.name,
        official: bundle?.official ?? plugin.official,
        availability: bundle?.availability ?? (plugin.installed ? 'profile' : 'missing'),
        installed: plugin.installed,
        ...(bundle?.source === undefined ? {} : { source: bundle.source }),
        ...(bundle?.readOnlyReason === undefined ? {} : { readOnlyReason: bundle.readOnlyReason }),
        managed: false,
      })
      candidates.set(key, toCandidate('plugin', plugin.name, eligibility, {
        displayName: plugin.displayName,
        version: plugin.version,
        description: plugin.description,
        managed: false,
      }))
    }

    // ── Local skills DSH can see ────────────────────────────────────────────
    let skillEntries: Awaited<ReturnType<ShareServiceOptions['skills']['list']>> = []
    try {
      skillEntries = await options.skills.list()
    } catch {
      skillEntries = []
    }
    for (const entry of skillEntries) {
      if (managedSkills.has(entry.name)) continue
      const key = `skill:${entry.name}`
      if (candidates.has(key)) continue
      const eligibility = skillEligibilityOf(entry, false)
      candidates.set(key, toCandidate('skill', entry.name, eligibility, {
        displayName: entry.name,
        version: entry.version,
        description: entry.description,
        managed: false,
      }))
    }

    return [...candidates.values()].sort((left, right) => {
      if (left.eligible !== right.eligible) return left.eligible ? -1 : 1
      if (left.managed !== right.managed) return left.managed ? -1 : 1
      if (left.type !== right.type) return left.type === 'plugin' ? -1 : 1
      return left.name < right.name ? -1 : left.name > right.name ? 1 : 0
    })
  }

  async function candidateOf(type: ArtifactType, name: string): Promise<ShareCandidate> {
    const candidates = await listCandidates()
    const candidate = candidates.find((item) => item.type === type && item.name === name)
    if (candidate === undefined) {
      throw new ServiceError('not_installed', `${name} is not installed in this profile`, { name, type })
    }
    if (!candidate.eligible) {
      throw new ServiceError('not_eligible', candidate.reason ?? `${name} cannot be shared`, {
        name,
        type,
        ...(candidate.reasonCode === undefined ? {} : { reasonCode: candidate.reasonCode }),
      })
    }
    return candidate
  }

  function versionFor(candidate: ShareCandidate, requested: Version | undefined): Version {
    if (requested !== undefined) {
      if (!SEMVER_PATTERN.test(requested)) {
        throw new ServiceError('invalid_input', 'version must be a SemVer version', { field: 'version' })
      }
      return requested
    }
    if (candidate.version !== null) return candidate.version
    if (candidate.type === 'plugin') {
      throw new ServiceError('not_shareable', `${candidate.name} declares no version`, { name: candidate.name })
    }
    return DEFAULT_PREVIEW_VERSION
  }

  function withdrawnError(message: string, name: string, type: ArtifactType): ServiceError {
    return new ServiceError('not_eligible', message, { type, name, reasonCode: 'share.withdrawn' })
  }

  async function findSubmission(
    predicate: (item: MarketSubmission) => boolean,
    filter: { status?: 'rejected' | 'submitted' | 'under_review' | 'approved' | 'withdrawn' } = {},
  ): Promise<MarketSubmission | null> {
    try {
      for (let pageNo = 1; pageNo <= 5; pageNo += 1) {
        const page = await client.listMySubmissions({
          page: pageNo,
          pageSize: 50,
          ...(filter.status === undefined ? {} : { status: filter.status }),
        })
        const found = page.items.find(predicate)
        if (found !== undefined) return found
        if (pageNo >= page.totalPages || page.items.length === 0) break
      }
      return null
    } catch {
      return null
    }
  }

  async function refreshRecord(record: PendingRecord): Promise<MarketSubmission | null> {
    if (record.submissionId === undefined) return record.submission ?? null
    try {
      const latest = await client.getMySubmission(record.submissionId)
      await pending.save({ ...record, submission: latest, lastError: undefined })
      return latest
    } catch (error) {
      if (error instanceof MarketError && error.kind === 'not-found') return record.submission ?? null
      return record.submission ?? null
    }
  }

  async function submit(input: ShareSubmitInput): Promise<SubmissionResult> {
    const candidate = await candidateOf(input.type, input.name)
    if (!SEMVER_PATTERN.test(input.version)) {
      throw new ServiceError('invalid_input', 'version must be a SemVer version', { field: 'version' })
    }
    if (input.license === 'Other' && (input.licenseName ?? '').trim() === '') {
      throw new ServiceError('invalid_input', 'licenseName is required when license is Other', {
        field: 'licenseName',
      })
    }

    // A withdrawn artifact cannot be submitted again, regardless of version.
    if (typeof client.listMyArtifacts === 'function') {
      try {
        const owned = await client.listMyArtifacts()
        const existingArtifact = owned.items.find(
          (item) => item.type === input.type && item.name === input.name,
        )
        if (existingArtifact?.status === 'withdrawn') {
          throw withdrawnError(
            `artifact ${input.type}:${input.name} was withdrawn and cannot be submitted again`,
            input.name,
            input.type,
          )
        }
      } catch (error) {
        if (error instanceof ServiceError) throw error
        // The marketplace remains the source of truth; a failed lookup falls through to it.
      }
    }

    const prepared = await packages.prepare(input.type, input.name, input.version)
    const preview = prepared.preview

    const metadata: PendingMetadata = {
      displayName: input.displayName,
      shortDescription: input.shortDescription,
      ...(input.longDescription === undefined ? {} : { longDescription: input.longDescription }),
      categoryId: input.categoryId,
      license: input.license,
      ...(input.licenseName === undefined ? {} : { licenseName: input.licenseName }),
      ...(input.repositoryUrl === undefined ? {} : { repositoryUrl: input.repositoryUrl }),
      ...(input.releaseNotes === undefined ? {} : { releaseNotes: input.releaseNotes }),
    }

    // Reuse an active submission of the exact same bytes instead of uploading again.
    const previous = await pending.latest(input.type, input.name)
    let resubmitTarget: string | undefined =
      input.resubmitSubmissionId === undefined || input.resubmitSubmissionId.trim() === ''
        ? undefined
        : input.resubmitSubmissionId.trim()
    if (previous !== null && previous.version === input.version && previous.sha512 === preview.sha512) {
      const current = await refreshRecord(previous)
      if (current !== null) {
        if (ACTIVE_STATUSES.has(current.status)) return { submission: current, uploaded: false }
        if (current.status === 'withdrawn') {
          throw withdrawnError(
            `submission ${current.id} was withdrawn and cannot be resubmitted`,
            input.name,
            input.type,
          )
        }
        if (current.status === 'rejected' && resubmitTarget === undefined) resubmitTarget = current.id
      }
    }
    if (resubmitTarget === undefined) {
      // The store may have been cleared after a rejection; recover it from the server.
      const rejected = await findSubmission(
        (item) =>
          item.type === input.type
          && item.name === input.name
          && item.version === input.version
          && item.status === 'rejected',
        { status: 'rejected' },
      )
      if (rejected !== null) resubmitTarget = rejected.id
    }
    if (resubmitTarget === undefined) {
      const withdrawn = await findSubmission(
        (item) =>
          item.type === input.type
          && item.name === input.name
          && item.version === input.version
          && item.status === 'withdrawn',
        { status: 'withdrawn' },
      )
      if (withdrawn !== null) {
        throw withdrawnError(
          `submission ${withdrawn.id} was withdrawn and cannot be resubmitted`,
          input.name,
          input.type,
        )
      }
    } else {
      let target: MarketSubmission | null = null
      try {
        target = (await client.getMySubmission(resubmitTarget)) ?? null
      } catch {
        target = null
      }
      if (target !== null && target.status === 'withdrawn') {
        throw withdrawnError(
          `submission ${target.id} was withdrawn and cannot be resubmitted`,
          input.name,
          input.type,
        )
      }
    }

    const upload = await client.uploadArtifact({
      type: input.type,
      name: input.name,
      version: input.version,
      sha512: preview.sha512,
      manifest: prepared.manifest,
      compatibility: prepared.compatibility,
      bytes: prepared.archive,
      filename: artifactFilename(input.name, input.version),
    })
    if (upload.artifact.sha512 !== preview.sha512 || upload.artifact.size !== preview.byteSize) {
      throw new MarketError(
        'contract',
        'the marketplace recorded a different artifact than the bytes that were uploaded',
      )
    }

    const record: PendingRecord = {
      id: newPendingId(),
      uploadId: upload.id,
      type: input.type,
      name: input.name,
      version: input.version,
      artifactUrl: upload.artifact.url,
      sha512: preview.sha512,
      size: preview.byteSize,
      metadata,
      manifest: prepared.manifest,
      compatibility: prepared.compatibility,
      createdAt: clock().toISOString(),
      ...(resubmitTarget === undefined ? {} : { submissionId: resubmitTarget }),
    }
    // Persisted before the submission call: if the process dies between the
    // upload and the submission, the uploaded artifact is still recoverable.
    await pending.save(record)

    try {
      let submission: MarketSubmission
      if (resubmitTarget !== undefined) {
        submission = await client.resubmitSubmission(resubmitTarget, {
          uploadId: record.uploadId,
          ...(input.releaseNotes === undefined ? {} : { releaseNotes: input.releaseNotes }),
        })
      } else {
        try {
          submission = await client.createArtifactSubmission({
            uploadId: record.uploadId,
            type: input.type,
            name: input.name,
            version: input.version,
            displayName: input.displayName,
            shortDescription: input.shortDescription,
            ...(input.longDescription === undefined ? {} : { longDescription: input.longDescription }),
            categoryId: input.categoryId,
            license: input.license,
            ...(input.licenseName === undefined ? {} : { licenseName: input.licenseName }),
            ...(input.repositoryUrl === undefined ? {} : { repositoryUrl: input.repositoryUrl }),
            ...(input.releaseNotes === undefined ? {} : { releaseNotes: input.releaseNotes }),
            manifest: prepared.manifest,
            compatibility: prepared.compatibility,
            source: { kind: 'local' },
          })
        } catch (error) {
          if (error instanceof MarketError && error.kind === 'conflict' && error.details?.reason === 'version_pending') {
            const existing = await findSubmission(
              (item) =>
                item.type === input.type
                && item.name === input.name
                && item.version === input.version
                && item.status === 'rejected',
              { status: 'rejected' },
            )
            if (existing !== null) {
              submission = await client.resubmitSubmission(existing.id, {
                uploadId: record.uploadId,
                ...(input.releaseNotes === undefined ? {} : { releaseNotes: input.releaseNotes }),
              })
            } else {
              throw error
            }
          } else {
            throw error
          }
        }
      }
      await pending.save({ ...record, submissionId: submission.id, submission, lastError: undefined })
      return { submission, uploaded: true }
    } catch (error) {
      await pending.save({ ...record, lastError: messageOf(error) })
      // A marketplace 401 is the marketplace's answer, not the credential
      // authority's: it must not sign the user out of DSH.
      if (error instanceof MarketError || error instanceof ServiceError) throw error
      throw new ServiceError('submission_failed', messageOf(error))
    }
  }

  return {
    async candidates() {
      return { items: await listCandidates() }
    },

    async preview(type, name, version) {
      const candidate = await candidateOf(type, name)
      const effective = versionFor(candidate, typeof version === 'string' && version.trim() !== '' ? version.trim() : undefined)
      const prepared = await packages.prepare(type, name, effective)
      return prepared.preview
    },

    submit,
  }
}

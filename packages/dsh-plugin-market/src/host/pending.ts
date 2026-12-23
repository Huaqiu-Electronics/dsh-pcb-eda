/**
 * Uploads that have not become submissions yet (`pending-submissions.json`).
 *
 * Persisted: upload id, artifact identity, version, submission metadata and
 * non-sensitive retry information. Never a token, cookie or credential. The
 * file is written atomically and bounded.
 *
 * @module @huaqiu/dsh-plugin-market/host/pending
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type {
  ArtifactType,
  MarketSubmission,
  PendingSubmissionView,
  Version,
} from '../shared/contracts'

export interface PendingMetadata {
  readonly displayName: string
  readonly shortDescription: string
  readonly longDescription?: string
  readonly categoryId: string
  readonly license: string
  readonly licenseName?: string
  readonly repositoryUrl?: string
  readonly releaseNotes?: string
}

/** One uploaded-but-not-submitted artifact. */
export interface PendingRecord {
  readonly id: string
  readonly uploadId: string
  readonly type: ArtifactType
  readonly name: string
  readonly version: Version
  readonly artifactId?: string
  readonly artifactUrl: string
  readonly sha512: string
  readonly size: number
  readonly metadata: PendingMetadata
  /** Artifact manifest snapshot (plugin package.json or skill frontmatter). */
  readonly manifest?: Readonly<Record<string, unknown>>
  /** Declared compatibility, used to recreate a submission on retry. */
  readonly compatibility?: {
    readonly dsh?: string
    readonly minManagerVersion?: string
  }
  readonly createdAt: string
  /** Set once the marketplace accepted a submission for this artifact. */
  readonly submissionId?: string
  readonly submission?: MarketSubmission
  /** Why the last attempt failed; cleared on success. */
  readonly lastError?: string
}

export interface PendingStoreFile {
  readonly version: 2
  readonly records: readonly PendingRecord[]
}

export interface PendingStore {
  list(): Promise<readonly PendingRecord[]>
  find(id: string): Promise<PendingRecord | null>
  /** Newest record for an artifact identity, submitted or not. */
  latest(type: ArtifactType, name: string): Promise<PendingRecord | null>
  findBySubmission(submissionId: string): Promise<PendingRecord | null>
  save(record: PendingRecord): Promise<void>
  remove(id: string): Promise<void>
}

const EMPTY: PendingStoreFile = { version: 2, records: [] }

function isRecord(value: unknown): value is PendingRecord {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record.id === 'string'
    && typeof record.uploadId === 'string'
    && (record.type === 'plugin' || record.type === 'skill')
    && typeof record.name === 'string'
    && typeof record.version === 'string'
    && typeof record.artifactUrl === 'string'
    && typeof record.sha512 === 'string'
    && typeof record.size === 'number'
    && typeof record.metadata === 'object'
    && record.metadata !== null
    && (record.manifest === undefined
      || (typeof record.manifest === 'object' && record.manifest !== null))
    && (record.compatibility === undefined
      || (typeof record.compatibility === 'object' && record.compatibility !== null))
    && typeof record.createdAt === 'string'
}

async function read(file: string): Promise<PendingStoreFile> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch {
    return EMPTY
  }
  try {
    const parsed = JSON.parse(text) as { version?: unknown; records?: unknown }
    if (parsed.version !== 2 || !Array.isArray(parsed.records)) return EMPTY
    return { version: 2, records: parsed.records.filter(isRecord) }
  } catch {
    await rename(file, `${file}.corrupt-${Date.now()}`).catch(() => undefined)
    return EMPTY
  }
}

async function write(file: string, value: PendingStoreFile): Promise<void> {
  const records = value.records.slice(-50)
  const temp = join(dirname(file), `.pending-${randomUUID()}.json`)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(temp, `${JSON.stringify({ version: 2, records }, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  })
  await rename(temp, file)
}

export function createPendingStore(file: string): PendingStore {
  return {
    async list() {
      return (await read(file)).records
    },
    async find(id) {
      return (await read(file)).records.find((record) => record.id === id) ?? null
    },
    async latest(type, name) {
      const records = (await read(file)).records.filter(
        (record) => record.type === type && record.name === name,
      )
      if (records.length === 0) return null
      return records.reduce((newest, record) => (record.createdAt >= newest.createdAt ? record : newest))
    },
    async findBySubmission(submissionId) {
      return (await read(file)).records.find((record) => record.submissionId === submissionId) ?? null
    },
    async save(record) {
      const current = await read(file)
      const records = current.records.filter((entry) => entry.id !== record.id)
      await write(file, { version: 2, records: [...records, record] })
    },
    async remove(id) {
      const current = await read(file)
      await write(file, { version: 2, records: current.records.filter((record) => record.id !== id) })
    },
  }
}

export function newPendingId(): string {
  return randomUUID()
}

/** Renderer-safe projection of a pending record (no URL, digest or size). */
export function toPendingView(record: PendingRecord): PendingSubmissionView {
  return {
    id: record.id,
    uploadId: record.uploadId,
    type: record.type,
    name: record.name,
    version: record.version,
    displayName: record.metadata.displayName,
    shortDescription: record.metadata.shortDescription,
    createdAt: record.createdAt,
    ...(record.lastError === undefined ? {} : { lastError: record.lastError }),
    ...(record.submissionId === undefined ? {} : { submissionId: record.submissionId }),
  }
}

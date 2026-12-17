/**
 * Uploads that have not become submissions yet.
 *
 * Spec §8: "If upload succeeds but submission creation fails, preserve enough
 * non-sensitive local context to let the user retry submission without
 * unnecessarily re-uploading the artifact."
 *
 * What is preserved is exactly that: the upload record id, the artifact URL,
 * its digest, its size, and the metadata a submission needs. There is no token,
 * no cookie and no credential in this file — restarting the Host must not
 * resurrect a session, and a support screenshot of it must not leak one.
 *
 * The file is written atomically (temp file + rename), so a crash mid-write
 * leaves the previous generation intact rather than a truncated JSON document.
 *
 * @module @huaqiu/dsh-plugin-market/host/pending
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { MarketSubmission, Version } from '../shared/contracts'

/** One uploaded-but-not-submitted artifact. */
export interface PendingRecord {
  readonly id: string
  readonly name: string
  readonly version: Version
  /** The marketplace's upload record id (`POST /uploads` → `result.id`). */
  readonly uploadId: string
  readonly artifactUrl: string
  readonly sha512: string
  readonly artifactSize: number
  readonly displayName: string
  readonly description: string
  readonly category: string
  readonly releaseNotes?: string
  readonly manifest: Readonly<Record<string, unknown>>
  readonly createdAt: string
  /** Set once the marketplace accepted a submission for this artifact. */
  readonly submissionId?: string
  /** Last known submission state, so the detail view needs no extra round trip. */
  readonly submission?: MarketSubmission
  /** Why the last submission attempt failed; cleared on success. */
  readonly lastError?: string
}

export interface PendingStoreFile {
  readonly version: 1
  readonly records: readonly PendingRecord[]
}

export interface PendingStore {
  list(): Promise<readonly PendingRecord[]>
  /** The newest record for a package, submitted or not. */
  latest(name: string): Promise<PendingRecord | null>
  find(id: string): Promise<PendingRecord | null>
  /** The record that produced a marketplace submission. */
  findBySubmission(submissionId: string): Promise<PendingRecord | null>
  /** Keep or replace one record, keyed by its id. */
  save(record: PendingRecord): Promise<void>
  remove(id: string): Promise<void>
}

const EMPTY: PendingStoreFile = { version: 1, records: [] }

function isRecord(value: unknown): value is PendingRecord {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record.id === 'string'
    && typeof record.name === 'string'
    && typeof record.version === 'string'
    && typeof record.uploadId === 'string'
    && typeof record.artifactUrl === 'string'
    && typeof record.sha512 === 'string'
    && typeof record.artifactSize === 'number'
}

/**
 * Read the store, treating a corrupt or absent file as empty.
 *
 * A malformed file is not worth failing a request over: the only thing in it is
 * a retry convenience, and the user can always upload again.
 */
async function read(file: string): Promise<PendingStoreFile> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch {
    return EMPTY
  }
  try {
    const parsed = JSON.parse(text) as { version?: unknown; records?: unknown }
    if (parsed.version !== 1 || !Array.isArray(parsed.records)) return EMPTY
    return { version: 1, records: parsed.records.filter(isRecord) }
  } catch {
    return EMPTY
  }
}

async function write(file: string, value: PendingStoreFile): Promise<void> {
  // Bounded: a store that grew without limit would be a bug, not a feature.
  const records = value.records.slice(-50)
  const temp = join(dirname(file), `.pending-${randomUUID()}.json`)
  await writeFile(temp, `${JSON.stringify({ version: 1, records }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await mkdir(dirname(file), { recursive: true })
  await rename(temp, file)
}

/** Build a store over one JSON file. */
export function createPendingStore(file: string): PendingStore {
  return {
    async list() {
      return (await read(file)).records
    },

    async latest(name) {
      const records = (await read(file)).records.filter((record) => record.name === name)
      if (records.length === 0) return null
      return records.reduce((newest, record) => (record.createdAt >= newest.createdAt ? record : newest))
    },

    async find(id) {
      return (await read(file)).records.find((record) => record.id === id) ?? null
    },

    async findBySubmission(submissionId) {
      return (await read(file)).records.find((record) => record.submissionId === submissionId) ?? null
    },

    async save(record) {
      const current = await read(file)
      const records = current.records.filter((entry) => entry.id !== record.id)
      await write(file, { version: 1, records: [...records, record] })
    },

    async remove(id) {
      const current = await read(file)
      await write(file, { version: 1, records: current.records.filter((record) => record.id !== id) })
    },
  }
}

/** Mint a record id; opaque and local to this machine. */
export function newPendingId(): string {
  return randomUUID()
}

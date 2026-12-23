/**
 * `installed.json` — the marketplace's own record of artifacts it manages.
 *
 * This is **not** the truth about what DSH has loaded: plugins are owned by the
 * DSH plugin manager, skills are directories under `$DSH_HOME/skills` verified
 * with their ownership marker. This manifest only records what this plugin
 * installed and when, and reconciliation prunes entries that no longer exist.
 *
 * - atomic writes (temp file + rename)
 * - unique `(type, name)`
 * - corrupt files are preserved aside (`.corrupt-<timestamp>`) and treated as empty
 * - unknown schema versions are never overwritten
 *
 * @module @huaqiu/dsh-plugin-market/host/installed-store
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { ArtifactType, InstalledArtifact, InstalledManifest, Version } from '../shared/contracts'

export type InstalledStoreIssue = 'corrupt' | 'unsupported_schema'

export interface InstalledStoreState {
  readonly manifest: InstalledManifest
  readonly issue?: InstalledStoreIssue
  readonly backupPath?: string
}

export interface InstalledStore {
  read(): Promise<InstalledStoreState>
  list(): Promise<readonly InstalledArtifact[]>
  find(type: ArtifactType, name: string): Promise<InstalledArtifact | null>
  upsert(entry: InstalledArtifact): Promise<InstalledManifest>
  remove(type: ArtifactType, name: string): Promise<InstalledManifest>
  replace(manifest: InstalledManifest): Promise<InstalledManifest>
}

export class InstalledStoreError extends Error {
  override readonly name = 'InstalledStoreError'
  readonly code: 'unsupported_schema' | 'io'
  constructor(code: InstalledStoreError['code'], message: string) {
    super(message)
    this.code = code
  }
}

const EMPTY: InstalledManifest = { schemaVersion: 1, artifacts: [] }

function isArtifact(value: unknown): value is InstalledArtifact {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    (record.type === 'plugin' || record.type === 'skill')
    && typeof record.name === 'string'
    && record.name !== ''
    && typeof record.version === 'string'
    && record.version !== ''
    && typeof record.installedAt === 'string'
    && (record.artifactId === undefined || typeof record.artifactId === 'string')
  )
}

function normalize(artifacts: readonly InstalledArtifact[]): InstalledManifest {
  const seen = new Set<string>()
  const unique: InstalledArtifact[] = []
  for (const entry of artifacts) {
    const key = `${entry.type}:${entry.name}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(entry)
  }
  unique.sort((left, right) => `${left.type}:${left.name}`.localeCompare(`${right.type}:${right.name}`))
  return { schemaVersion: 1, artifacts: unique }
}

async function backupCorrupt(file: string): Promise<string> {
  const backup = `${file}.corrupt-${Date.now()}`
  try {
    await rename(file, backup)
    return backup
  } catch {
    return file
  }
}

function createStore(file: string): InstalledStore {
  async function read(): Promise<InstalledStoreState> {
    let text: string
    try {
      text = await readFile(file, 'utf8')
    } catch {
      return { manifest: EMPTY }
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      const backupPath = await backupCorrupt(file)
      return { manifest: EMPTY, issue: 'corrupt', backupPath }
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      const backupPath = await backupCorrupt(file)
      return { manifest: EMPTY, issue: 'corrupt', backupPath }
    }
    const source = parsed as Record<string, unknown>
    if (source.schemaVersion !== 1) {
      // Never destructively rewrite an unknown schema version.
      return { manifest: EMPTY, issue: 'unsupported_schema' }
    }
    const rawArtifacts = Array.isArray(source.artifacts) ? source.artifacts : []
    return { manifest: normalize(rawArtifacts.filter(isArtifact)) }
  }

  async function write(manifest: InstalledManifest): Promise<void> {
    const current = await read()
    if (current.issue === 'unsupported_schema') {
      throw new InstalledStoreError(
        'unsupported_schema',
        'installed.json uses an unknown schema version and will not be overwritten',
      )
    }
    await mkdir(dirname(file), { recursive: true })
    const temp = join(dirname(file), `.installed-${randomUUID()}.json`)
    await writeFile(temp, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    await rename(temp, file)
  }

  return {
    read,
    async list() {
      return (await read()).manifest.artifacts
    },
    async find(type, name) {
      const current = await read()
      return current.manifest.artifacts.find((entry) => entry.type === type && entry.name === name) ?? null
    },
    async upsert(entry) {
      const current = await read()
      const exists = current.manifest.artifacts.some(
        (item) => item.type === entry.type && item.name === entry.name,
      )
      const next = normalize([
        ...current.manifest.artifacts.filter(
          (item) => !(item.type === entry.type && item.name === entry.name),
        ),
        exists ? entry : { ...entry, installedAt: entry.installedAt || new Date().toISOString() },
      ])
      await write(next)
      return next
    },
    async remove(type, name) {
      const current = await read()
      const next = normalize(
        current.manifest.artifacts.filter((entry) => !(entry.type === type && entry.name === name)),
      )
      await write(next)
      return next
    },
    async replace(manifest) {
      const next = normalize(manifest.artifacts)
      await write(next)
      return next
    },
  }
}

export function createInstalledStore(file: string): InstalledStore {
  return createStore(file)
}

export type { Version }

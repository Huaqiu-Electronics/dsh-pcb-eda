import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createInstalledStore, InstalledStoreError } from '../src/host/installed-store'
import { createPendingStore, newPendingId, toPendingView, type PendingRecord } from '../src/host/pending'
import type { InstalledArtifact } from '../src/shared/contracts'

const SHA = 'b'.repeat(128)
let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'hqpm-state-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function entry(over: Partial<InstalledArtifact> = {}): InstalledArtifact {
  return {
    type: 'plugin',
    name: '@fixture/plugin',
    version: '1.0.0',
    installedAt: '2026-01-02T03:04:05.000Z',
    artifactId: 'art_1',
    ...over,
  }
}

describe('installed.json store', () => {
  it('treats a missing file as an empty manifest and does not create it on read', async () => {
    const file = join(root, 'plugin-market', 'installed.json')
    const store = createInstalledStore(file)
    await expect(store.read()).resolves.toEqual({ manifest: { schemaVersion: 1, artifacts: [] } })
    await expect(store.list()).resolves.toEqual([])
    await expect(store.find('plugin', '@fixture/plugin')).resolves.toBeNull()
    await expect(readdir(join(root, 'plugin-market'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('upserts by type and name, keeps entries sorted and writes atomically', async () => {
    const dir = join(root, 'plugin-market')
    const file = join(dir, 'installed.json')
    const store = createInstalledStore(file)

    await store.replace({ schemaVersion: 1, artifacts: [entry(), entry()] })
    await store.upsert(entry({ type: 'skill', name: 'demo-skill', version: '0.2.0', artifactId: 'art_skill' }))
    const updated = await store.upsert(entry({ version: '1.1.0' }))

    expect(updated.artifacts.map((item) => `${item.type}:${item.name}@${item.version}`)).toEqual([
      'plugin:@fixture/plugin@1.1.0',
      'skill:demo-skill@0.2.0',
    ])
    expect(await store.find('plugin', '@fixture/plugin')).toMatchObject({ version: '1.1.0' })
    // Only the final file remains: the temp file was renamed into place.
    expect(await readdir(dir)).toEqual(['installed.json'])
    const onDisk = JSON.parse(await readFile(file, 'utf8')) as { schemaVersion: number; artifacts: unknown[] }
    expect(onDisk.schemaVersion).toBe(1)
    expect(onDisk.artifacts).toHaveLength(2)

    const afterRemove = await store.remove('plugin', '@fixture/plugin')
    expect(afterRemove.artifacts).toEqual([entry({ type: 'skill', name: 'demo-skill', version: '0.2.0', artifactId: 'art_skill' })])
    // Removing something absent is a no-op that still returns the manifest.
    await expect(store.remove('plugin', '@fixture/missing')).resolves.toEqual(afterRemove)
  })

  it('backs up a corrupt file and recovers with the next write', async () => {
    const dir = join(root, 'plugin-market')
    const file = join(dir, 'installed.json')
    await createInstalledStore(file).replace({ schemaVersion: 1, artifacts: [entry()] })
    await writeFile(file, '{not json')

    const store = createInstalledStore(file)
    const state = await store.read()
    expect(state.issue).toBe('corrupt')
    expect(state.manifest.artifacts).toEqual([])
    expect(state.backupPath).toBeDefined()
    expect(await readFile(state.backupPath as string, 'utf8')).toBe('{not json')
    await expect(store.list()).resolves.toEqual([])

    const recovered = await store.upsert(entry({ version: '2.0.0' }))
    expect(recovered.artifacts).toHaveLength(1)
    expect((await store.read()).issue).toBeUndefined()
    expect((await readdir(dir)).filter((name) => name.includes('.corrupt-'))).toHaveLength(1)
  })

  it('never overwrites an installed.json with an unknown schema version', async () => {
    const dir = join(root, 'plugin-market')
    const file = join(dir, 'installed.json')
    await createInstalledStore(file).replace({ schemaVersion: 1, artifacts: [] })
    const original = '{"schemaVersion":2,"artifacts":[{"type":"plugin"}]}\n'
    await writeFile(file, original)

    const store = createInstalledStore(file)
    const state = await store.read()
    expect(state.issue).toBe('unsupported_schema')
    expect(state.backupPath).toBeUndefined()
    expect(state.manifest.artifacts).toEqual([])

    await expect(store.upsert(entry())).rejects.toBeInstanceOf(InstalledStoreError)
    await expect(store.upsert(entry())).rejects.toMatchObject({ code: 'unsupported_schema' })
    await expect(store.replace({ schemaVersion: 1, artifacts: [entry()] })).rejects.toMatchObject({
      code: 'unsupported_schema',
    })
    await expect(store.remove('plugin', '@fixture/plugin')).rejects.toMatchObject({ code: 'unsupported_schema' })
    expect(await readFile(file, 'utf8')).toBe(original)
  })
})

describe('pending-submissions.json store', () => {
  function record(over: Partial<PendingRecord> = {}): PendingRecord {
    return {
      id: 'pend_1',
      uploadId: 'up_1',
      type: 'plugin',
      name: '@fixture/plugin',
      version: '1.0.0',
      artifactUrl: 'https://www.eda.cn/a.zip',
      sha512: SHA,
      size: 100,
      metadata: {
        displayName: 'Fixture Plugin',
        shortDescription: 'fixture',
        categoryId: 'pcb',
        license: 'MIT',
      },
      createdAt: '2026-01-02T03:04:05.000Z',
      ...over,
    }
  }

  it('saves, finds and removes records across store instances', async () => {
    const file = join(root, 'plugin-market', 'pending-submissions.json')
    const store = createPendingStore(file)
    await expect(store.list()).resolves.toEqual([])

    await store.save(record({ id: 'pend_1' }))
    await store.save(record({ id: 'pend_2', submissionId: 'sub_2', lastError: 'boom' }))

    const reopened = createPendingStore(file)
    await expect(reopened.find('pend_1')).resolves.toMatchObject({ uploadId: 'up_1' })
    await expect(reopened.findBySubmission('sub_2')).resolves.toMatchObject({ id: 'pend_2', lastError: 'boom' })
    expect((await reopened.list()).map((item) => item.id)).toEqual(['pend_1', 'pend_2'])

    // Saving the same id replaces the record instead of duplicating it.
    await reopened.save(record({ id: 'pend_1', uploadId: 'up_9', submissionId: 'sub_9' }))
    await expect(reopened.findBySubmission('sub_9')).resolves.toMatchObject({ id: 'pend_1', uploadId: 'up_9' })

    await reopened.remove('pend_1')
    expect((await reopened.list()).map((item) => item.id)).toEqual(['pend_2'])
  })

  it('returns the newest record for an artifact identity', async () => {
    const store = createPendingStore(join(root, 'pending.json'))
    await store.save(record({ id: 'old', createdAt: '2026-01-01T00:00:00.000Z' }))
    await store.save(record({ id: 'new', createdAt: '2026-01-03T00:00:00.000Z' }))
    await store.save(record({ id: 'tie', createdAt: '2026-01-03T00:00:00.000Z' }))
    await store.save(record({ id: 'other', type: 'skill', name: 'demo-skill' }))

    await expect(store.latest('plugin', '@fixture/plugin')).resolves.toMatchObject({ id: 'tie' })
    await expect(store.latest('skill', 'demo-skill')).resolves.toMatchObject({ id: 'other' })
    await expect(store.latest('plugin', '@fixture/missing')).resolves.toBeNull()
  })

  it('backs up a corrupt file and keeps working', async () => {
    const dir = join(root, 'plugin-market')
    const file = join(dir, 'pending-submissions.json')
    await createPendingStore(file).save(record({ id: 'seed' }))
    await writeFile(file, '{"version":2,"records":[')

    const store = createPendingStore(file)
    await expect(store.list()).resolves.toEqual([])
    const backups = (await readdir(dir)).filter((name) => name.includes('.corrupt-'))
    expect(backups).toHaveLength(1)
    expect(await readFile(join(dir, backups[0] as string), 'utf8')).toBe('{"version":2,"records":[')

    await store.save(record({ id: 'fresh' }))
    await expect(store.find('fresh')).resolves.toMatchObject({ id: 'fresh' })
  })

  it('keeps at most the 50 most recent records', async () => {
    const store = createPendingStore(join(root, 'pending.json'))
    for (let index = 0; index < 55; index += 1) {
      await store.save(record({ id: `pend_${index}`, createdAt: `2026-01-01T00:00:${String(index).padStart(2, '0')}.000Z` }))
    }
    const records = await store.list()
    expect(records).toHaveLength(50)
    expect(records[0]?.id).toBe('pend_5')
    expect(records.at(-1)?.id).toBe('pend_54')
  })

  it('projects a renderer-safe view without URLs, digests or sizes', () => {
    const view = toPendingView(record({ submissionId: 'sub_1', lastError: 'boom' }))
    expect(view).toEqual({
      id: 'pend_1',
      uploadId: 'up_1',
      type: 'plugin',
      name: '@fixture/plugin',
      version: '1.0.0',
      displayName: 'Fixture Plugin',
      shortDescription: 'fixture',
      createdAt: '2026-01-02T03:04:05.000Z',
      lastError: 'boom',
      submissionId: 'sub_1',
    })
    expect(view).not.toHaveProperty('artifactUrl')
    expect(view).not.toHaveProperty('sha512')
    expect(view).not.toHaveProperty('size')

    const bare = toPendingView(record())
    expect(bare).not.toHaveProperty('lastError')
    expect(bare).not.toHaveProperty('submissionId')
  })

  it('generates unique pending ids', () => {
    expect(newPendingId()).not.toBe(newPendingId())
  })
})

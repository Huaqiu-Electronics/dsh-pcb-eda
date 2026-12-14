/**
 * Directory promotion, tested against its failure modes instead of against luck.
 *
 * The real `EPERM` needs a running SolidCraft, an antivirus scanner, or a second
 * installer — none of which a test can arrange on demand. So the filesystem is
 * injected: every case below says exactly which rename fails, how often, and what
 * the destination looked like at that moment, and the assertions are about the
 * recovery behaviour rather than the raw error.
 */
import { existsSync, mkdirSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  acquirePromotionLock, nodePromotionFileSystem, promotionLockPath, promoteInstallation,
  PromotionError, renameWithRetry, type PromotionFileSystem,
} from '../../src/toolchain/promote.js'

const scratches: string[] = []

async function scratch(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'promote-'))
  scratches.push(directory)
  return directory
}

afterAll(async () => {
  for (const directory of scratches) await rm(directory, { recursive: true, force: true, maxRetries: 5 })
})

interface Arrangement {
  readonly root: string
  readonly staging: string
  readonly final: string
  readonly trash: string
}

/** A staging tree with an executable in it, and an empty `solidcraft/` parent. */
async function arrange(): Promise<Arrangement> {
  const root = await scratch()
  const staging = join(root, '.staging', 'solidcraft-0.49.1')
  const final = join(root, 'solidcraft', '0.49.1')
  await mkdir(staging, { recursive: true })
  await writeFile(join(staging, 'solidcraft.exe'), 'new')
  await mkdir(join(root, 'solidcraft'), { recursive: true })
  return { root, staging, final, trash: join(root, '.trash') }
}

/** No backoff in tests: the retry count is what matters, not the wall clock. */
const instant = { delays: [0, 0, 0] as const, sleep: async () => {}, log: () => {} }

/**
 * The real filesystem with a rename that misbehaves as instructed.
 *
 * `fault` receives the call number (1-based) and both paths, and returns an
 * errno to throw or `undefined` to let the rename through.
 */
function faultyFs(fault: (attempt: number, source: string, destination: string) => string | undefined): PromotionFileSystem & { renames: string[] } {
  const renames: string[] = []
  return {
    ...nodePromotionFileSystem,
    renames,
    rename: async (source, destination) => {
      renames.push(`${source} -> ${destination}`)
      const code = fault(renames.length, source, destination)
      if (code !== undefined) throw Object.assign(new Error(`${code}: operation not permitted, rename`), { code, path: source, dest: destination })
      await nodePromotionFileSystem.rename(source, destination)
    },
  }
}

describe('promoteInstallation', () => {
  it('renames a complete staging tree into place', async () => {
    const { root, staging, final, trash } = await arrange()
    const result = await promoteInstallation({
      root, tool: 'solidcraft', version: '0.49.1', displayName: 'SolidCraft',
      stagingPath: staging, finalPath: final, trashRoot: trash, jobId: 'job-1',
      ...instant,
    })
    expect(result).toEqual({ installPath: final, reused: false })
    expect(existsSync(join(final, 'solidcraft.exe'))).toBe(true)
    expect(existsSync(staging)).toBe(false)
  })

  it('preserves a copy that appeared while the archive was extracted', async () => {
    const { root, staging, final, trash } = await arrange()
    await mkdir(final, { recursive: true })
    await writeFile(join(final, 'solidcraft.exe'), 'already there')
    const result = await promoteInstallation({
      root, tool: 'solidcraft', version: '0.49.1', displayName: 'SolidCraft',
      stagingPath: staging, finalPath: final, trashRoot: trash, jobId: 'job-1',
      ...instant,
    })
    // Promotion does not judge what is already installed — that is the resolver's
    // question — so the newcomer replaces it and the older tree is kept aside as
    // a rollback candidate rather than silently adopted.
    expect(result.reused).toBe(false)
    expect(result.previous).toBe(join(trash, 'solidcraft-0.49.1-job-1-previous'))
    expect(existsSync(join(result.previous as string, 'solidcraft.exe'))).toBe(true)
    expect(await readFile(join(final, 'solidcraft.exe'), 'utf8')).toBe('new')
  })

  it('keeps an invalid previous copy as a rollback candidate', async () => {
    const { root, staging, final, trash } = await arrange()
    await mkdir(final, { recursive: true })
    await writeFile(join(final, 'broken.txt'), 'half-installed')
    const result = await promoteInstallation({
      root, tool: 'solidcraft', version: '0.49.1', displayName: 'SolidCraft',
      stagingPath: staging, finalPath: final, trashRoot: trash, jobId: 'job-7',
      ...instant,
    })
    expect(result.reused).toBe(false)
    expect(result.previous).toBe(join(trash, 'solidcraft-0.49.1-job-7-previous'))
    expect(existsSync(join(result.previous as string, 'broken.txt'))).toBe(true)
    expect(existsSync(join(final, 'solidcraft.exe'))).toBe(true)
  })

  it('retries a transient EPERM and succeeds', async () => {
    const { root, staging, final, trash } = await arrange()
    // Only the promotion rename fails, and only twice: a scanner holding the
    // directory for a moment is exactly this shape.
    const fs = faultyFs((attempt, source) => (source === staging && attempt <= 2 ? 'EPERM' : undefined))
    const result = await promoteInstallation({
      root, tool: 'solidcraft', version: '0.49.1', displayName: 'SolidCraft',
      stagingPath: staging, finalPath: final, trashRoot: trash, jobId: 'job-1',
      fs, ...instant,
    })
    expect(result.reused).toBe(false)
    expect(fs.renames.filter(entry => entry.startsWith(staging))).toHaveLength(3)
    expect(existsSync(join(final, 'solidcraft.exe'))).toBe(true)
  })

  it('gives up with an actionable error, keeping the extracted tree', async () => {
    const { root, staging, final, trash } = await arrange()
    const fs = faultyFs((_attempt, source) => (source === staging ? 'EPERM' : undefined))
    const error = await promoteInstallation({
      root, tool: 'solidcraft', version: '0.49.1', displayName: 'SolidCraft',
      stagingPath: staging, finalPath: final, trashRoot: trash, jobId: 'job-1',
      fs, ...instant,
    }).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(PromotionError)
    const failure = error as PromotionError
    expect(failure.code).toBe('promotion-in-use')
    expect(failure.keepStaging).toBe(true)
    expect(failure.message).toContain('Close any running SolidCraft window')
    expect(failure.diagnostics).toMatchObject({
      tool: 'solidcraft', version: '0.49.1', errno: 'EPERM',
      sourceState: { exists: true, kind: 'directory', entries: 1 },
      destinationState: { exists: false },
    })
    expect(failure.diagnostics.attempts).toBe(4)
    expect(existsSync(staging)).toBe(true)
  })

  it('never removes a destination another process created mid-promotion', async () => {
    const { root, staging, final, trash } = await arrange()
    // First attempt fails, and the destination appears immediately afterwards —
    // indistinguishable from a second installer promoting the same version.
    const fs = faultyFs((attempt, source) => {
      if (source !== staging) return undefined
      if (attempt === 1) {
        // Synchronous on purpose: the directory has to exist before promotion
        // reacts to the failure, or the test races its own fixture.
        mkdirSync(final, { recursive: true })
        return 'EPERM'
      }
      return 'EPERM'
    })
    const error = await promoteInstallation({
      root, tool: 'solidcraft', version: '0.49.1', displayName: 'SolidCraft',
      stagingPath: staging, finalPath: final, trashRoot: trash, jobId: 'job-1',
      fs, ...instant,
    }).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(PromotionError)
    expect((error as PromotionError).code).toBe('promotion-in-use')
    expect((error as PromotionError).diagnostics.destinationState.exists).toBe(true)
    // The concurrent copy is exactly where it was: promotion does not delete it.
    expect(existsSync(final)).toBe(true)
    expect(existsSync(staging)).toBe(true)
  })

  it('restores the previous installation when the replacement cannot be completed', async () => {
    const { root, staging, final, trash } = await arrange()
    await mkdir(final, { recursive: true })
    // Invalid (no executable), so the promotion replaces it rather than reusing it.
    await writeFile(join(final, 'stale.txt'), 'previous installation')
    // The replacement always fails; moving the old copy aside succeeds.
    const fs = faultyFs((_attempt, source) => (source === staging ? 'EBUSY' : undefined))
    const error = await promoteInstallation({
      root, tool: 'solidcraft', version: '0.49.1', displayName: 'SolidCraft',
      stagingPath: staging, finalPath: final, trashRoot: trash, jobId: 'job-2',
      fs, ...instant,
    }).catch((reason: unknown) => reason)
    expect((error as PromotionError).code).toBe('promotion-in-use')
    expect((error as PromotionError).diagnostics.errno).toBe('EBUSY')
    // Safe restoration: nothing took the destination, so the old copy is back.
    expect(existsSync(join(final, 'stale.txt'))).toBe(true)
    expect((error as PromotionError).diagnostics.previous).toBeUndefined()
  })

  it('stops before the commit boundary when the job was cancelled', async () => {
    const { root, staging, final, trash } = await arrange()
    const controller = new AbortController()
    controller.abort()
    const error = await promoteInstallation({
      root, tool: 'solidcraft', version: '0.49.1', displayName: 'SolidCraft',
      stagingPath: staging, finalPath: final, trashRoot: trash, jobId: 'job-3',
      signal: controller.signal,
      ...instant,
    }).catch((reason: unknown) => reason)
    expect((error as PromotionError).code).toBe('cancelled')
    expect((error as PromotionError).keepStaging).toBe(false)
    // Nothing moved: the destination never existed and the staging tree is intact.
    expect(existsSync(final)).toBe(false)
    expect(existsSync(join(staging, 'solidcraft.exe'))).toBe(true)
  })

  it('fails fast when the rename is not retryable', async () => {
    const { root, staging, final, trash } = await arrange()
    const fs = faultyFs((_attempt, source) => (source === staging ? 'ENOENT' : undefined))
    const error = await promoteInstallation({
      root, tool: 'solidcraft', version: '0.49.1', displayName: 'SolidCraft',
      stagingPath: staging, finalPath: final, trashRoot: trash, jobId: 'job-1',
      fs, ...instant,
    }).catch((reason: unknown) => reason)
    expect((error as PromotionError).diagnostics.attempts).toBe(1)
    expect((error as PromotionError).diagnostics.errno).toBe('ENOENT')
  })

  it('stops a second promotion of the same version while the first holds the lock', async () => {
    const { root, staging, final, trash } = await arrange()
    const lock = await acquirePromotionLock({ root, tool: 'solidcraft', version: '0.49.1' })
    try {
      const error = await acquirePromotionLock({
        root, tool: 'solidcraft', version: '0.49.1',
        timeoutMs: 0, sleep: async () => {},
      }).catch((reason: unknown) => reason)
      expect((error as { code?: string }).code).toBe('promotion-locked')
    } finally {
      await lock.release()
    }
    // The lock is gone, so the next attempt succeeds.
    const again = await acquirePromotionLock({ root, tool: 'solidcraft', version: '0.49.1' })
    await again.release()
    expect(existsSync(promotionLockPath(root, 'solidcraft', '0.49.1'))).toBe(false)
    expect(existsSync(staging)).toBe(true)
    expect(existsSync(final)).toBe(false)
    expect(trash).toBe(join(root, '.trash'))
  })

  it('breaks a lock a crashed process left behind', async () => {
    const { root } = await arrange()
    const path = promotionLockPath(root, 'solidcraft', '0.49.1')
    await mkdir(join(root, '.locks'), { recursive: true })
    await writeFile(path, '99999 1\n')
    const fs: PromotionFileSystem = {
      ...nodePromotionFileSystem,
      // The lock predates this promotion by an hour.
      readLock: async () => ({ text: '99999 1\n', mtimeMs: 0 }),
    }
    const lock = await acquirePromotionLock({
      root, tool: 'solidcraft', version: '0.49.1', fs,
      now: () => 60 * 60_000, staleMs: 60_000, sleep: async () => {},
    })
    await lock.release()
  })
})

describe('renameWithRetry', () => {
  it('reports the attempt count and the last error', async () => {
    const fs = faultyFs(() => 'EPERM')
    const result = await renameWithRetry('/a', '/b', { fs, delays: [0, 0], sleep: async () => {} })
    expect(result.ok).toBe(false)
    expect(result.attempts).toBe(3)
    expect(result.error?.code).toBe('EPERM')
    expect(fs.renames).toHaveLength(3)
  })
})

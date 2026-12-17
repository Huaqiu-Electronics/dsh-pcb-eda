/**
 * The downloader against the *real* mirror, through the real `aria2c.exe`.
 *
 * Skipped by default: it needs the packaged downloader and a real archive URL.
 *
 * ```
 * $env:HUAQIU_ARIA2_EXE = '<staged>\aria2c.exe'
 * $env:HUAQIU_ARIA2_URL = 'https://down.eda.cn/data/solidcraft-release/solidcraft-0.49.1-windows-x64-portable.zip'
 * $env:HUAQIU_ARIA2_SHA256 = '1bf84ea12c8e98949441b7aea2ce97305aeafb4b1b82795797bd4012bbd3b90f'
 * pnpm --filter @huaqiu/hardware-artifacts exec vitest run test/toolchain/aria2-real.test.ts
 * ```
 *
 * Why it earns its keep: the argument array, the percentage reader and the
 * fallback are all unit-tested against a fake process, which proves the shape and
 * nothing about the wire. Only a real transfer shows that the server honours the
 * range requests the segmented attempt assumes, that aria2's readout is parsed
 * the way the bar expects, and that an aborted transfer leaves behind a partial
 * file plus control file that a later run can actually continue from.
 *
 * The download is ~224 MB and the resume case fetches the remainder, so this is
 * opt-in like `install-real.test.ts`; it is never part of the default suite.
 */
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { Aria2Error, controlFileOf, downloadArchive, partialArchivePath } from '../../src/toolchain/aria2.js'
import { ToolchainInstaller } from '../../src/toolchain/install.js'

const aria2 = process.env.HUAQIU_ARIA2_EXE ?? ''
const url = process.env.HUAQIU_ARIA2_URL ?? ''
const expectedSha256 = process.env.HUAQIU_ARIA2_SHA256 ?? ''

const scratchRoots: string[] = []

async function scratch(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'hardware-aria2-real-'))
  scratchRoots.push(root)
  return root
}

async function digest(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** The name the installer gives a partial file: per tool/version, per digest. */
const NAME = 'solidcraft-0.49.1'
const DIGEST = expectedSha256 === '' ? '0'.repeat(64) : expectedSha256

describe.skipIf(aria2 === '' || url === '')('real aria2 download', () => {
  afterAll(async () => {
    for (const root of scratchRoots) await rm(root, { recursive: true, force: true, maxRetries: 5 })
  }, 300_000)

  it('downloads the archive, reporting aria2 own percentages', async () => {
    const root = await scratch()
    const destination = partialArchivePath(root, NAME, DIGEST)
    const percents: number[] = []

    const returned = await downloadArchive({
      executable: aria2,
      url,
      destination,
      onProgress: percent => { percents.push(percent) },
      stallTimeoutMs: 120_000,
    })

    expect(returned).toBe(destination)
    expect((await stat(destination)).size).toBeGreaterThan(1_000_000)
    // Real numbers, from aria2's own readout — not a simulated ramp.
    expect(percents.length).toBeGreaterThan(1)
    expect(percents.at(-1)).toBe(100)
    // Monotonic: a re-printed percentage never walks the bar backwards.
    expect(percents).toEqual([...percents].sort((a, b) => a - b))
    if (expectedSha256 !== '') expect(await digest(destination)).toBe(expectedSha256)
    // A completed transfer leaves no control file behind.
    expect(existsSync(controlFileOf(destination))).toBe(false)
  }, 1_800_000)

  it('resumes an interrupted transfer from the bytes already on disk', async () => {
    const root = await scratch()
    const destination = partialArchivePath(root, NAME, DIGEST)
    const controller = new AbortController()

    // Stop a little way in: enough that a restart would be visible as a second
    // full transfer, early enough that the case stays cheap.
    const stopped = downloadArchive({
      executable: aria2,
      url,
      destination,
      signal: controller.signal,
      stallTimeoutMs: 120_000,
      onProgress: percent => { if (percent >= 3) controller.abort() },
    })
    await expect(stopped).rejects.toBeInstanceOf(Aria2Error)
    await expect(stopped).rejects.toMatchObject({ code: 'cancelled' })

    const partial = (await stat(destination)).size
    expect(partial).toBeGreaterThan(0)
    // The resume metadata is what makes the next attempt a continuation rather
    // than a fresh start; the installer relies on both being kept together.
    expect(existsSync(controlFileOf(destination))).toBe(true)

    await downloadArchive({ executable: aria2, url, destination, stallTimeoutMs: 120_000 })

    expect((await stat(destination)).size).toBeGreaterThan(partial)
    if (expectedSha256 !== '') expect(await digest(destination)).toBe(expectedSha256)
    expect(existsSync(controlFileOf(destination))).toBe(false)
  }, 1_800_000)

  it('cancels a running install, terminal state first, resumable bytes kept', async () => {
    // The regression this whole task exists for: `cancel()` must mean the process
    // is gone, the job stays registered until it is, and the answer afterwards is
    // the truth — `false`, because nothing is running any more (§7.1, §7.3).
    const root = await scratch()
    const installer = new ToolchainInstaller({
      root,
      stallTimeoutMs: 120_000,
      resolveDownloader: async () => aria2,
      // Never reached: the run is stopped during the download.
      resolveExtractor: async () => join(root, 'no-7za-here.exe'),
    })
    const entry = { version: '0.49.1', platform: 'win', arch: 'x64', url, sha256: DIGEST }
    let id = ''
    let signalled = false
    const job = installer.start('solidcraft', entry, {
      onProgress: (snapshot) => {
        if (signalled || snapshot.phase !== 'download' || (snapshot.percent ?? 0) < 2) return
        signalled = true
        // Out of the progress callback: `cancel` aborts the same signal this call
        // stack is publishing on, and the request is the point, not the timing.
        setTimeout(() => { installer.cancel(id) }, 0)
      },
    })
    id = job.snapshot.id
    const outcome = await job.done

    expect(signalled).toBe(true)
    expect(outcome.ok).toBe(false)
    expect(outcome.errorCode).toBe('cancelled')
    const terminal = installer.snapshot(id)
    expect(terminal).toMatchObject({
      phase: 'cancelled', message: 'Installation cancelled', errorCode: 'cancelled',
    })
    expect(terminal?.finishedAt).toBeDefined()
    // Registered no longer: nothing is left for a second cancel to signal.
    expect(installer.activeFor('solidcraft')).toBeUndefined()
    expect(installer.cancel(id)).toBe(false)

    // What a retry needs survives: the bytes and aria2's resume metadata.
    const partial = join(root, '.tmp', `${'solidcraft-0.49.1'}-${DIGEST.slice(0, 12).toLowerCase()}.zip.part`)
    expect(existsSync(partial)).toBe(true)
    expect(existsSync(controlFileOf(partial))).toBe(true)
    expect((await stat(partial)).size).toBeGreaterThan(0)
    // Nothing was promoted, and no staging tree was left behind.
    expect(existsSync(join(root, 'solidcraft', '0.49.1'))).toBe(false)
    expect(await readdir(join(root, '.staging')).catch(() => [])).toEqual([])
  }, 1_800_000)
})
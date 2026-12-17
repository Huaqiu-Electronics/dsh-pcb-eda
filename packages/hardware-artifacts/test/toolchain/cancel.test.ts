/**
 * Cancellation as a lifecycle, not a request.
 *
 * The defect this file pins: `cancel()` used to delete the running entry, so the
 * job vanished from `active()` while aria2 and 7-Zip were still writing, the
 * status poll went quiet before the process did, and the cleanup then ran against
 * a directory the UI had already been told was settled. A second install could
 * start on top of that cleanup.
 *
 * So each case below asks two questions: what does the *caller* see (a terminal
 * `cancelled` snapshot that is not deleted, a `cancel()` that stops answering
 * true), and what does the *disk* see (no half-installed version at the final
 * path, and the partial data a retry needs either kept or removed for a reason).
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Aria2Error, downloadArchive } from '../../src/toolchain/aria2.js'
import { ToolchainInstaller, type InstallJobSnapshot } from '../../src/toolchain/install.js'
import type { ManifestEntry } from '../../src/toolchain/manifest.js'
import { SevenZipError, extractZipWith7za } from '../../src/toolchain/sevenzip.js'

let scratch = ''
let archive = ''
let entry: ManifestEntry

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'huaqiu-cancel-'))
  archive = join(scratch, 'kicad.zip')
  const bytes = zipSync({
    'kicad-huaqiu-1.0.0/': new Uint8Array(0),
    'kicad-huaqiu-1.0.0/bin/': new Uint8Array(0),
    'kicad-huaqiu-1.0.0/bin/kicad-cli.exe': new Uint8Array(512).fill(7),
  })
  await writeFile(archive, bytes)
  entry = {
    version: '1.0.0',
    sha256: createHash('sha256').update(bytes).digest('hex'),
    platform: 'win',
    arch: 'x64',
    url: 'https://example.test/kicad.zip',
  }
})

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true, maxRetries: 5 })
})

/** A root that no other case shares, so scratch state cannot leak between them. */
async function root(): Promise<string> {
  return mkdtemp(join(scratch, 'root-'))
}

/**
 * A downloader that stores the archive only when it is allowed to finish.
 *
 * `mode: 'stall'` writes a first chunk and then waits — what a slow 840 MB
 * transfer looks like from the outside, including the partial file a retry would
 * resume from. `mode: 'complete'` writes the whole archive and returns.
 */
function downloader(mode: 'stall' | 'complete'): typeof downloadArchive {
  return async (options) => {
    if (mode === 'complete') {
      await writeFile(options.destination, await readFile(archive))
      return options.destination
    }
    await writeFile(options.destination, 'first chunk of a much larger archive')
    return new Promise<string>((_resolve, reject) => {
      const abort = (): void => {
        reject(new Aria2Error('cancelled', 'the download was cancelled'))
      }
      if (options.signal?.aborted === true) abort()
      else options.signal?.addEventListener('abort', abort, { once: true })
    })
  }
}

/** An extractor that either produces the payload or waits to be cancelled. */
function extractor(mode: 'stall' | 'complete', calls: { count: number } = { count: 0 }): typeof extractZipWith7za {
  return async (options: { targetDir: string; signal?: AbortSignal }) => {
    calls.count += 1
    if (mode === 'complete') {
      await mkdir(join(options.targetDir, 'bin'), { recursive: true })
      await writeFile(join(options.targetDir, 'bin', 'kicad-cli.exe'), new Uint8Array(512).fill(7))
      return
    }
    return new Promise<void>((_resolve, reject) => {
      const abort = (): void => { reject(new SevenZipError('cancelled', 'extraction was cancelled')) }
      if (options.signal?.aborted === true) abort()
      else options.signal?.addEventListener('abort', abort, { once: true })
    })
  }
}

/** An installer wired to the two stubs, with the packaged helpers resolved. */
function makeInstaller(options: {
  readonly root: string
  readonly download?: typeof downloadArchive
  readonly extract?: typeof extractZipWith7za
}): ToolchainInstaller {
  return new ToolchainInstaller({
    root: options.root,
    resolveDownloader: async () => join(scratch, 'aria2c.exe'),
    resolveExtractor: async () => join(scratch, '7za.exe'),
    ...(options.download === undefined ? {} : { downloadWith: options.download }),
    ...(options.extract === undefined ? {} : { extractWith7za: options.extract }),
    warn: () => {},
  })
}

/** Wait for a job to report one of these phases, or fail the case by timeout. */
async function phaseIs(installer: ToolchainInstaller, id: string, phases: readonly string[]): Promise<InstallJobSnapshot> {
  let seen: InstallJobSnapshot | undefined
  await vi.waitFor(() => {
    seen = installer.snapshot(id)
    expect(seen, 'the job was deleted instead of being kept').toBeDefined()
    expect(phases).toContain(seen?.phase)
  }, { timeout: 5_000 })
  return seen as InstallJobSnapshot
}

describe('cancelling an install', () => {
  it('keeps the job registered until the run itself settles', async () => {
    const rootPath = await root()
    const installer = makeInstaller({ root: rootPath, download: downloader('stall') })
    const { snapshot } = installer.start('kicad', entry, {})
    const id = snapshot.id
    // It is running, and the poll can see it without being told its id.
    expect(installer.active().map(job => job.id)).toEqual([id])
    expect(installer.cancel(id)).toBe(true)
    // The signal is down, but the run owns the registration: it is still live
    // until aria2 has actually exited and the cleanup is done.
    const terminal = await phaseIs(installer, id, ['cancelled'])
    expect(terminal.message).toBe('Installation cancelled')
    expect(terminal.errorCode).toBe('cancelled')
    // Now it is gone from the live set, and cancelling again is a no-op.
    await vi.waitFor(() => { expect(installer.active()).toEqual([]) })
    expect(installer.cancel(id)).toBe(false)
    // The snapshot is retained rather than deleted, so a late poll still explains
    // itself instead of reporting "unknown job".
    expect(installer.snapshot(id)?.phase).toBe('cancelled')
  })

  it('leaves resumable partial data and no installation when cancelled while downloading', async () => {
    const rootPath = await root()
    const installer = makeInstaller({ root: rootPath, download: downloader('stall') })
    const { snapshot } = installer.start('kicad', entry, {})
    expect(snapshot.phase).toBe('download')
    installer.cancel(snapshot.id)
    expect((await phaseIs(installer, snapshot.id, ['cancelled'])).phase).toBe('cancelled')
    expect(existsSync(join(rootPath, 'kicad', '1.0.0'))).toBe(false)
    // Nothing was staged, and no verification ran over a file that never arrived.
    expect(existsSync(join(rootPath, '.staging', 'kicad-1.0.0'))).toBe(false)
    // The partial file survives with aria2's own name, so the retry resumes.
    const partial = (await readdir(join(rootPath, '.tmp'))).filter(name => name.endsWith('.zip.part'))
    expect(partial).toHaveLength(1)
    expect(partial[0]).toContain(entry.sha256.slice(0, 12))
    // Nothing was ever promoted under the verified name.
    expect(existsSync(join(rootPath, '.tmp', 'kicad-1.0.0.zip'))).toBe(false)
  })

  it('removes the extracted tree and still promotes nothing when cancelled during extraction', async () => {
    const rootPath = await root()
    const calls = { count: 0 }
    const installer = makeInstaller({
      root: rootPath,
      download: downloader('complete'),
      extract: extractor('stall', calls),
    })
    const { snapshot } = installer.start('kicad', entry, {})
    await vi.waitFor(() => { expect(installer.snapshot(snapshot.id)?.phase).toBe('extract') })
    installer.cancel(snapshot.id)
    expect((await phaseIs(installer, snapshot.id, ['cancelled'])).phase).toBe('cancelled')
    expect(calls.count).toBe(1)
    // No half-extracted tree is left to be mistaken for a finished one, and the
    // verified archive stays for the retry.
    expect(existsSync(join(rootPath, '.staging', 'kicad-1.0.0'))).toBe(false)
    expect(existsSync(join(rootPath, '.tmp', 'kicad-1.0.0.zip'))).toBe(true)
    expect(existsSync(join(rootPath, 'kicad', '1.0.0'))).toBe(false)
  })

  it('keeps the snapshot and the disk in agreement wherever the cancel lands', async () => {
    // The cancel is raced against a fast install on purpose: the point is not
    // which stage it reaches, but that the two answers can never disagree. A
    // snapshot that says `cancelled` next to a populated final directory is the
    // exact defect this lifecycle exists to prevent.
    for (const delay of [0, 1, 4, 16]) {
      const rootPath = await root()
      const installer = makeInstaller({
        root: rootPath,
        download: downloader('complete'),
        extract: extractor('complete'),
      })
      const { snapshot } = installer.start('kicad', entry, {})
      await new Promise(resolve => setTimeout(resolve, delay))
      installer.cancel(snapshot.id)
      const terminal = await phaseIs(installer, snapshot.id, ['cancelled', 'done'])
      const installed = existsSync(join(rootPath, 'kicad', '1.0.0', 'bin', 'kicad-cli.exe'))
      if (terminal.phase === 'cancelled') expect(installed).toBe(false)
      else {
        expect(terminal.phase).toBe('done')
        expect(installed).toBe(true)
      }
      await vi.waitFor(() => { expect(installer.active()).toEqual([]) })
    }
  })

  it('cannot be cancelled once it has completed', async () => {
    const rootPath = await root()
    const installer = makeInstaller({
      root: rootPath,
      download: downloader('complete'),
      extract: extractor('complete'),
    })
    const { snapshot, done } = installer.start('kicad', entry, {})
    const outcome = await done
    expect(outcome.ok).toBe(true)
    expect(installer.snapshot(snapshot.id)?.phase).toBe('done')
    expect(installer.cancel(snapshot.id)).toBe(false)
    expect(installer.active()).toEqual([])
    expect(installer.snapshot(snapshot.id)?.phase).toBe('done')
    expect(existsSync(join(rootPath, 'kicad', '1.0.0', 'bin', 'kicad-cli.exe'))).toBe(true)
  })

  it('does not disturb the tool when an unknown job is cancelled', async () => {
    const rootPath = await root()
    const installer = makeInstaller({ root: rootPath, download: downloader('stall') })
    const { snapshot } = installer.start('kicad', entry, {})
    expect(installer.cancel('kicad-0-0')).toBe(false)
    // The real job is untouched: a cancel for somebody else's id stops nothing.
    expect(installer.active().map(job => job.id)).toEqual([snapshot.id])
    installer.cancel(snapshot.id)
    await phaseIs(installer, snapshot.id, ['cancelled'])
  })

  it('joins a running job instead of starting a competing one', async () => {
    const rootPath = await root()
    const installer = makeInstaller({ root: rootPath, download: downloader('stall') })
    const first = installer.start('kicad', entry, {})
    const second = installer.start('kicad', entry, {})
    expect(second.snapshot.id).toBe(first.snapshot.id)
    expect((await second.done).ok).toBe(false)
    installer.cancel(first.snapshot.id)
    await phaseIs(installer, first.snapshot.id, ['cancelled'])
  })
})
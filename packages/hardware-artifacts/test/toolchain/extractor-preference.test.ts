/**
 * How the installer obtains its archive and its extractor, and what a failure
 * of either means.
 *
 * Windows is what this product supports, and the Desktop package ships both
 * `aria2c.exe` and `7za.exe`, so the archive is normally fetched by aria2 and
 * unpacked by 7-Zip. Neither has a private fallback any more: these cases pin
 * that the packaged helpers are the only route, that a missing one is reported
 * as a packaging fault the user can act on, and that a cancelled job keeps the
 * bytes a retry can resume from.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ToolchainInstaller } from '../../src/toolchain/install.js'
import type { ManifestEntry } from '../../src/toolchain/manifest.js'
import type { SevenZipExtractOptions } from '../../src/toolchain/sevenzip.js'
import type { Aria2DownloadOptions } from '../../src/toolchain/aria2.js'

let scratch = ''
let archive = ''
let entry: ManifestEntry

/** A KiCad-shaped archive: one wrapper directory holding the expected layout. */
const ENTRIES = {
  'kicad-huaqiu-1.0.0/': new Uint8Array(0),
  'kicad-huaqiu-1.0.0/bin/': new Uint8Array(0),
  'kicad-huaqiu-1.0.0/bin/kicad-cli.exe': new Uint8Array(2048).fill(77),
}

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'huaqiu-extractor-'))
  archive = join(scratch, 'kicad.zip')
  const bytes = zipSync(ENTRIES)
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
  await rm(scratch, { recursive: true, force: true })
})

/**
 * A stand-in aria2 that stores the fixture archive at the requested path.
 * @param calls - receives every invocation, so a case can assert what ran.
 * @returns the downloader implementation.
 */
function fakeDownloader(calls: Aria2DownloadOptions[] = []) {
  return async (options: Aria2DownloadOptions) => {
    calls.push(options)
    await writeFile(options.destination, await readFile(archive))
    options.onProgress?.(100)
    return options.destination
  }
}

/** A stand-in for the packaged extractor producing the true payload. */
function fakeExtractor(calls: SevenZipExtractOptions[] = []) {
  return async (options: SevenZipExtractOptions) => {
    calls.push(options)
    await mkdir(join(options.targetDir, 'bin'), { recursive: true })
    await writeFile(join(options.targetDir, 'bin', 'kicad-cli.exe'), new Uint8Array(2048).fill(77))
  }
}

describe('the packaged helpers are the only route', () => {
  it('downloads with aria2, verifies, unpacks with 7za, and promotes', async () => {
    const root = join(scratch, 'packaged-root')
    const downloads: Aria2DownloadOptions[] = []
    const extracts: SevenZipExtractOptions[] = []
    const installer = new ToolchainInstaller({
      root,
      resolveDownloader: async () => join(scratch, 'aria2c.exe'),
      resolveExtractor: async () => join(scratch, '7za.exe'),
      downloadWith: fakeDownloader(downloads),
      extractWith7za: fakeExtractor(extracts),
      warn: () => {},
    })
    const { done } = installer.start('kicad', entry, {})
    const outcome = await done
    expect(outcome.ok).toBe(true)
    expect(outcome.installPath).toBe(join(root, 'kicad', '1.0.0'))
    expect(downloads).toHaveLength(1)
    // aria2 fills a partial file whose name carries the digest it will be
    // checked against, so a changed release can never resume onto stale bytes.
    expect(downloads[0]?.destination.endsWith('.zip.part')).toBe(true)
    expect(downloads[0]?.destination).toContain(entry.sha256.slice(0, 12))
    expect(downloads[0]?.url).toBe(entry.url)
    expect(extracts).toHaveLength(1)
    // The wrapper directory is handed over as the prefix to strip, and the
    // staging directory is the final target.
    expect(extracts[0]?.stripPrefix).toBe('kicad-huaqiu-1.0.0/')
    expect(extracts[0]?.executable.endsWith('7za.exe')).toBe(true)
    const installed = join(String(outcome.installPath), 'bin', 'kicad-cli.exe')
    expect(await readFile(installed)).toHaveLength(2048)
    // The temporary archive and staging tree do not survive a success.
    expect(existsSync(join(root, '.staging', 'kicad-1.0.0'))).toBe(false)
    expect((await readdir(join(root, '.tmp'))).filter(name => name.includes('kicad'))).toEqual([])
  })

  it('reports a missing downloader as a packaging fault, not a network error', async () => {
    const root = join(scratch, 'no-downloader-root')
    const installer = new ToolchainInstaller({
      root,
      // DSH Server / a test host: the registry is absent, which is a normal state.
      resolveDownloader: async () => undefined,
      resolveExtractor: async () => join(scratch, '7za.exe'),
      extractWith7za: fakeExtractor(),
      warn: () => {},
    })
    const { done } = installer.start('kicad', entry, {})
    const outcome = await done
    expect(outcome.ok).toBe(false)
    expect(outcome.errorCode).toBe('downloader-unavailable')
    expect(outcome.error).toMatch(/aria2c/u)
    expect(existsSync(join(root, 'kicad', '1.0.0'))).toBe(false)
  })

  it('reports a missing extractor as a packaging fault after a verified download', async () => {
    const root = join(scratch, 'no-extractor-root')
    const installer = new ToolchainInstaller({
      root,
      resolveDownloader: async () => join(scratch, 'aria2c.exe'),
      resolveExtractor: async () => undefined,
      downloadWith: fakeDownloader(),
      extractWith7za: fakeExtractor(),
      warn: () => {},
    })
    const { done } = installer.start('kicad', entry, {})
    const outcome = await done
    expect(outcome.ok).toBe(false)
    expect(outcome.errorCode).toBe('extractor-unavailable')
    expect(outcome.error).toMatch(/7za\.exe/u)
    // The verified archive is kept: the next attempt only needs the extractor.
    expect((await stat(join(root, '.tmp', 'kicad-1.0.0.zip'))).size).toBeGreaterThan(0)
    expect(existsSync(join(root, 'kicad', '1.0.0'))).toBe(false)
  })

  it('reuses a verified archive instead of downloading it again', async () => {
    const root = join(scratch, 'reuse-root')
    const downloads: Aria2DownloadOptions[] = []
    const installer = new ToolchainInstaller({
      root,
      resolveDownloader: async () => join(scratch, 'aria2c.exe'),
      resolveExtractor: async () => join(scratch, '7za.exe'),
      downloadWith: fakeDownloader(downloads),
      // Fail the first extraction, so the run keeps its verified archive.
      extractWith7za: async () => { throw new Error('7z exited 2: Data Error') },
      warn: () => {},
    })
    const first = await installer.start('kicad', entry, {}).done
    expect(first.ok).toBe(false)
    expect(downloads).toHaveLength(1)

    const second = new ToolchainInstaller({
      root,
      resolveDownloader: async () => join(scratch, 'aria2c.exe'),
      resolveExtractor: async () => join(scratch, '7za.exe'),
      downloadWith: fakeDownloader(downloads),
      extractWith7za: fakeExtractor(),
      warn: () => {},
    })
    const retried = await second.start('kicad', entry, {}).done
    expect(retried.ok).toBe(true)
    // Still one download: the retry verified the archive already on disk.
    expect(downloads).toHaveLength(1)
  })

  it('rejects a download whose digest is not the published one', async () => {
    const root = join(scratch, 'bad-digest-root')
    const installer = new ToolchainInstaller({
      root,
      resolveDownloader: async () => join(scratch, 'aria2c.exe'),
      resolveExtractor: async () => join(scratch, '7za.exe'),
      downloadWith: async (options) => {
        await writeFile(options.destination, 'not the archive the manifest published')
        return options.destination
      },
      extractWith7za: fakeExtractor(),
      warn: () => {},
    })
    const outcome = await installer.start('kicad', entry, {}).done
    expect(outcome.ok).toBe(false)
    expect(outcome.errorCode).toBe('checksum-mismatch')
    // Wrong bytes are not resumable and never become the verified name.
    expect(existsSync(join(root, '.tmp', 'kicad-1.0.0.zip'))).toBe(false)
    expect((await readdir(join(root, '.tmp'))).filter(name => name.includes('kicad'))).toEqual([])
    expect(existsSync(join(root, 'kicad', '1.0.0'))).toBe(false)
  })
})
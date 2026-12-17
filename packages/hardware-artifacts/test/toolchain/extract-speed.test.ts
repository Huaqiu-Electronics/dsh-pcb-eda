/**
 * Extract the same archive twice and print both durations.
 *
 * The end-to-end numbers in `install-real.test.ts` also contain a checksum over
 * the whole archive, a transfer into `.tmp` and a directory promotion, which
 * blurs what a user actually notices: the extraction stage. This measures that
 * stage alone — the packaged 7-Zip path the installer uses against the built-in
 * reader that stays in the product for other features — on whatever archive
 * `HUAQIU_TOOLCHAIN_ZIP` points at.
 *
 * Skipped unless both variables are set:
 * ```
 * $env:HUAQIU_TOOLCHAIN_ZIP = 'kicad=C:\tmp\dsh-toolchains\kicad-huaqiu-10.0.7-2-x86_64.zip'
 * $env:HUAQIU_7ZA_EXE = '<staged>\7za.exe'
 * pnpm --filter @huaqiu/hardware-artifacts exec vitest run test/toolchain/extract-speed.test.ts
 * ```
 */
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { extractZipWith7za } from '../../src/toolchain/sevenzip.js'
import { commonDirectory, extractZip, readZipDirectory } from '../../src/toolchain/zip.js'

const archive = (process.env.HUAQIU_TOOLCHAIN_ZIP ?? '').split(',')
  .map(pair => pair.trim())
  .map((pair) => {
    const at = pair.indexOf('=')
    return at < 0 ? '' : pair.slice(at + 1)
  })
  .find(path => path !== '' && existsSync(path)) ?? ''
const executable = process.env.HUAQIU_7ZA_EXE ?? ''

const scratchRoots: string[] = []

afterAll(async () => {
  for (const root of scratchRoots) await rm(root, { recursive: true, force: true, maxRetries: 5 })
}, 900_000)

/**
 * Count the files a tree holds.
 *
 * The extractor no longer reports an inventory — its exit code is its verdict —
 * so the comparison counts what actually landed on disk. That is the stronger
 * check anyway: it measures the bytes rather than 7-Zip's own arithmetic.
 * @param root - directory to walk.
 * @returns how many regular files it contains.
 */
async function countFiles(root: string): Promise<number> {
  let total = 0
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.isDirectory()) total += await countFiles(join(root, entry.name))
    else total += 1
  }
  return total
}

describe.skipIf(archive === '' || executable === '')('extraction cost', () => {
  it('measures both extractors on one real archive', async () => {
    const root = await mkdtemp(join(tmpdir(), 'huaqiu-extract-speed-'))
    scratchRoots.push(root)
    const directory = await readZipDirectory(archive)
    const prefix = commonDirectory(directory)
    console.log(`${basename(archive)}: ${String(directory.entries.length)} entries, `
      + `${(directory.totalUncompressed / (1024 * 1024 * 1024)).toFixed(2)} GiB expanded`)

    const withReader = join(root, 'reader')
    const readerStarted = Date.now()
    const readerResult = await extractZip(archive, withReader, {
      directory,
      ...(prefix === undefined ? {} : { stripPrefix: prefix }),
    })
    const readerMs = Date.now() - readerStarted

    const withSevenZip = join(root, '7za')
    const sevenStarted = Date.now()
    await extractZipWith7za({
      executable,
      archivePath: archive,
      targetDir: withSevenZip,
      ...(prefix === undefined ? {} : { stripPrefix: prefix }),
    })
    const sevenMs = Date.now() - sevenStarted
    const sevenFiles = await countFiles(withSevenZip)

    console.log(`built-in reader: ${(readerMs / 1000).toFixed(1)} s (${String(readerResult.files)} files)`)
    console.log(`7za            : ${(sevenMs / 1000).toFixed(1)} s (${String(sevenFiles)} files)`)
    console.log(`speed-up       : ${(readerMs / sevenMs).toFixed(1)}x`)

    // Both must produce the same number of files, or the comparison means nothing.
    expect(sevenFiles).toBe(readerResult.files)
    await rm(withReader, { recursive: true, force: true, maxRetries: 5 })
    await rm(withSevenZip, { recursive: true, force: true, maxRetries: 5 })
  }, 1_800_000)
})

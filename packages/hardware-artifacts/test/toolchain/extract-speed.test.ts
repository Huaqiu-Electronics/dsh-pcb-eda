/**
 * Extract the same archive twice and print both durations.
 *
 * The end-to-end numbers in `install-real.test.ts` also contain a checksum over
 * the whole archive, a streamed download to disk and a directory promotion, which
 * blurs what a user actually notices: the extraction stage. This measures that
 * stage alone, with the two paths the installer can take, on whatever archive
 * `HUAQIU_TOOLCHAIN_ZIP` points at.
 *
 * Skipped unless both variables are set:
 * ```
 * $env:HUAQIU_TOOLCHAIN_ZIP = 'kicad=C:\tmp\dsh-toolchains\kicad-huaqiu-10.0.7-2-x86_64.zip'
 * $env:HUAQIU_7ZA_EXE = '<staged>\7za.exe'
 * pnpm --filter @huaqiu/hardware-artifacts exec vitest run test/toolchain/extract-speed.test.ts
 * ```
 */
import { mkdtemp, rm } from 'node:fs/promises'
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
    const sevenResult = await extractZipWith7za({
      executable,
      archivePath: archive,
      targetDir: withSevenZip,
      directory,
      ...(prefix === undefined ? {} : { stripPrefix: prefix }),
    })
    const sevenMs = Date.now() - sevenStarted

    console.log(`built-in reader: ${(readerMs / 1000).toFixed(1)} s (${String(readerResult.files)} files)`)
    console.log(`7za            : ${(sevenMs / 1000).toFixed(1)} s (${String(sevenResult.files)} files)`)
    console.log(`speed-up       : ${(readerMs / sevenMs).toFixed(1)}x`)

    // Both must produce the same number of files, or the comparison means nothing.
    expect(sevenResult.files).toBe(readerResult.files)
    await rm(withReader, { recursive: true, force: true, maxRetries: 5 })
    await rm(withSevenZip, { recursive: true, force: true, maxRetries: 5 })
  }, 1_800_000)
})

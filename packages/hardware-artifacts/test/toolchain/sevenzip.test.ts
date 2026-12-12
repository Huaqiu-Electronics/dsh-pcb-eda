/**
 * The 7-Zip fast path: what it produces, and everything that sends it back.
 *
 * The extractor process is injected, because the point of these cases is the
 * decision this module makes — where the wrapper directory goes, what a non-zero
 * exit means, when a stalled child is stopped — not 7-Zip's own decoding, which
 * the real-archive suite (`install-real.test.ts`) and the vendor archives cover.
 */
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SevenZipError, extractZipWith7za, type SevenZipRunner } from '../../src/toolchain/sevenzip.js'
import { readZipDirectory } from '../../src/toolchain/zip.js'

let scratch = ''
let archive = ''
/** Stands in for the packaged executable; only its existence is checked here. */
let executable = ''

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'huaqiu-7za-'))
  archive = join(scratch, 'kicad.zip')
  const entries = zipSync({
    'kicad-huaqiu-10.0.7-2/': new Uint8Array(0),
    'kicad-huaqiu-10.0.7-2/bin/': new Uint8Array(0),
    'kicad-huaqiu-10.0.7-2/bin/kicad-cli.exe': new Uint8Array(4096).fill(77),
    'kicad-huaqiu-10.0.7-2/share/kicad/library/Device.kicad_sym': new Uint8Array(1024).fill(65),
  })
  await writeFile(archive, entries)
  executable = join(scratch, '7za.exe')
  await writeFile(executable, 'not really an executable')
})

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true })
})

/**
 * A stand-in extractor that unpacks the same tree 7-Zip would, from the `-o`
 * argument the module passes, and reports the percentages it would print.
 * @param options - what the module asked for.
 * @returns a successful run.
 */
function fakeExtractor(output: string, percentages: readonly number[] = [0, 100]): SevenZipRunner {
  return async options => {
    const target = options.args.find(argument => argument.startsWith('-o'))
    expect(target).toBeDefined()
    expect(options.args[0]).toBe('x')
    expect(options.args).toContain('-y')
    const root = join((target as string).slice(2))
    await mkdir(join(root, 'kicad-huaqiu-10.0.7-2', 'bin'), { recursive: true })
    await mkdir(join(root, 'kicad-huaqiu-10.0.7-2', 'share', 'kicad', 'library'), { recursive: true })
    await writeFile(join(root, 'kicad-huaqiu-10.0.7-2', 'bin', 'kicad-cli.exe'), new Uint8Array(4096).fill(77))
    await writeFile(join(root, 'kicad-huaqiu-10.0.7-2', 'share', 'kicad', 'library', 'Device.kicad_sym'), new Uint8Array(1024).fill(65))
    await writeFile(output, 'ran')
    // 7-Zip prints these while it works; the module must report them live.
    for (const percentage of percentages) options.onOutput?.(`  ${String(percentage)}%\r`)
    return { exitCode: 0, stdout: percentages.map(value => `  ${String(value)}%`).join('\r'), stderr: '', timedOut: false }
  }
}

describe('extracting with 7za', () => {
  it('drops the wrapper directory and reports what the archive declared', async () => {
    const target = join(scratch, 'out-strip')
    await mkdir(target, { recursive: true })
    const directory = await readZipDirectory(archive)
    const progress: number[] = []
    const result = await extractZipWith7za({
      executable,
      archivePath: archive,
      targetDir: target,
      directory,
      stripPrefix: 'kicad-huaqiu-10.0.7-2/',
      onProgress: value => progress.push(value),
      run: fakeExtractor(join(scratch, 'ran-1.txt')),
    })
    // Two files below the wrapper, one directory, and their declared byte totals.
    expect(result).toEqual({ files: 2, directories: 1, bytes: 5120 })
    expect(existsSync(join(target, 'bin', 'kicad-cli.exe'))).toBe(true)
    expect(existsSync(join(target, 'share', 'kicad', 'library', 'Device.kicad_sym'))).toBe(true)
    // The wrapper itself is gone: the tree is already an installation root.
    expect(existsSync(join(target, 'kicad-huaqiu-10.0.7-2'))).toBe(false)
    expect(progress).toEqual([0, 100])
    // The scratch directory is not left beside the result.
    expect((await readdir(scratch)).filter(name => name.includes('.raw-'))).toEqual([])
  })

  it('refuses to treat a failed extractor as a result', async () => {
    const target = join(scratch, 'out-failed')
    await mkdir(target, { recursive: true })
    const directory = await readZipDirectory(archive)
    const run: SevenZipRunner = async () => ({ exitCode: 2, stdout: '', stderr: 'Data Error', timedOut: false })
    await expect(extractZipWith7za({
      executable,
      archivePath: archive,
      targetDir: target,
      directory,
      stripPrefix: 'kicad-huaqiu-10.0.7-2/',
      run,
    })).rejects.toBeInstanceOf(SevenZipError)
    // Nothing was promoted over the staging directory the caller owns.
    expect(await readdir(target)).toEqual([])
  })

  it('separates a stall from a failure, and a cancel from both', async () => {
    const target = join(scratch, 'out-stall')
    await mkdir(target, { recursive: true })
    const directory = await readZipDirectory(archive)
    const stalled: SevenZipRunner = async () => ({ exitCode: null, stdout: '', stderr: '', timedOut: true })
    await expect(extractZipWith7za({
      executable, archivePath: archive, targetDir: target, directory, run: stalled,
    })).rejects.toMatchObject({ code: 'timed-out' })

    const controller = new AbortController()
    controller.abort()
    await expect(extractZipWith7za({
      executable, archivePath: archive, targetDir: target, directory, signal: controller.signal,
      run: fakeExtractor(join(scratch, 'ran-2.txt')),
    })).rejects.toMatchObject({ code: 'cancelled' })
  })

  it('declines when the executable is not on disk instead of failing the install', async () => {
    const directory = await readZipDirectory(archive)
    await expect(extractZipWith7za({
      executable: join(scratch, 'absent-7za.exe'),
      archivePath: archive,
      targetDir: join(scratch, 'out-absent'),
      directory,
    })).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('reports a wrapper the archive does not actually have', async () => {
    const directory = await readZipDirectory(archive)
    const wrongPrefix: SevenZipRunner = async options => {
      const target = options.args.find(argument => argument.startsWith('-o')) as string
      await mkdir(join(target.slice(2), 'other'), { recursive: true })
      await writeFile(join(target.slice(2), 'other', 'file.txt'), 'x')
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
    }
    await expect(extractZipWith7za({
      executable,
      archivePath: archive,
      targetDir: join(scratch, 'out-prefix'),
      directory,
      stripPrefix: 'kicad-huaqiu-10.0.7-2/',
      run: wrongPrefix,
    })).rejects.toMatchObject({ code: 'layout' })
  })
})

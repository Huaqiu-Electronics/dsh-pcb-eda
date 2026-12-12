/**
 * Which extractor the installer picks, and what happens when the fast one fails.
 *
 * Windows is what this product supports, and the Desktop package ships `7za.exe`,
 * so the archive is normally unpacked by 7-Zip. The built-in reader
 * (`toolchain/zip.ts`) is the fallback, not the default: these cases pin that the
 * fast path is actually preferred, that its failure is reported instead of fatal,
 * and that the fallback still produces the same installation.
 */
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ToolchainInstaller } from '../../src/toolchain/install.js'
import type { ManifestEntry } from '../../src/toolchain/manifest.js'
import type { SevenZipExtractOptions } from '../../src/toolchain/sevenzip.js'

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

/** Serve the fixture archive for any `.zip` request. */
const fetchImpl = (async (_input: string | URL | Request) => {
  return new Response(await readFile(archive), { status: 200 })
}) as unknown as typeof fetch

/** Layout check the manager would supply: the CLI has to exist where it belongs. */
async function validate(installPath: string): Promise<{ ok: boolean, error?: string }> {
  try {
    await readFile(join(installPath, 'bin', 'kicad-cli.exe'))
    return { ok: true }
  } catch {
    return { ok: false, error: 'bin/kicad-cli.exe is missing' }
  }
}

describe('extractor preference', () => {
  it('unpacks with the packaged 7za when it is available', async () => {
    const root = join(scratch, 'fast-root')
    const used: SevenZipExtractOptions[] = []
    const installer = new ToolchainInstaller({
      root,
      fetchImpl,
      resolveExtractor: async () => join(scratch, '7za.exe'),
      // The stub writes what 7-Zip would have written, so the rest of the
      // pipeline (layout, promote, validate) runs unchanged.
      extractWith7za: async (options) => {
        used.push(options)
        const { mkdir, writeFile } = await import('node:fs/promises')
        await mkdir(join(options.targetDir, 'bin'), { recursive: true })
        await writeFile(join(options.targetDir, 'bin', 'kicad-cli.exe'), new Uint8Array(2048).fill(77))
        return { files: 1, directories: 1, bytes: 2048 }
      },
      warn: () => {},
    })
    const { done } = installer.start('kicad', entry, { validate })
    const outcome = await done
    expect(outcome.ok).toBe(true)
    expect(used).toHaveLength(1)
    // The wrapper directory is handed over as the prefix to strip, and the
    // staging directory is the final target.
    expect(used[0]?.stripPrefix).toBe('kicad-huaqiu-1.0.0/')
    expect(used[0]?.executable.endsWith('7za.exe')).toBe(true)
    expect(await readFile(join(String(outcome.installPath), 'bin', 'kicad-cli.exe'))).toHaveLength(2048)
  })

  it('falls back to the built-in reader when 7za fails, and says so', async () => {
    const root = join(scratch, 'fallback-root')
    const warn = vi.fn()
    const installer = new ToolchainInstaller({
      root,
      fetchImpl,
      resolveExtractor: async () => join(scratch, '7za.exe'),
      extractWith7za: async () => { throw new Error('7za exited 2: Data Error') },
      warn,
    })
    const { done } = installer.start('kicad', entry, { validate })
    const outcome = await done
    expect(outcome.ok).toBe(true)
    // The warning names the reason, so a support log says why the slow path ran.
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('7za could not unpack KiCad 1.0.0'))
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Data Error'))
    expect(await readFile(join(String(outcome.installPath), 'bin', 'kicad-cli.exe'))).toHaveLength(2048)
  })

  it('uses the built-in reader directly when the deployment has no extractor', async () => {
    const root = join(scratch, 'plain-root')
    const warn = vi.fn()
    let asked = 0
    const installer = new ToolchainInstaller({
      root,
      fetchImpl,
      // DSH Server / a test host: the service is absent, which is not an error.
      resolveExtractor: async () => { asked += 1; return undefined },
      extractWith7za: async () => { throw new Error('the fast path must not run') },
      warn,
    })
    const { done } = installer.start('kicad', entry, { validate })
    expect((await done).ok).toBe(true)
    expect(asked).toBe(1)
    expect(warn).not.toHaveBeenCalled()
    expect(await readdir(root)).toContain('kicad')
  })
})

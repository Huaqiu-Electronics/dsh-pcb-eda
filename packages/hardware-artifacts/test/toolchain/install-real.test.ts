/**
 * The whole install pipeline against the *real* vendor archives.
 *
 * Skipped by default: it needs the actual distribution zips, which cannot live in
 * the repository. Point `HUAQIU_TOOLCHAIN_ZIP` at one or more `tool=path` pairs and
 * `HUAQIU_7ZA_EXE` at the packaged extractor:
 *
 * ```
 * $env:HUAQIU_TOOLCHAIN_ZIP = 'kicad=C:\tmp\dsh-toolchains\kicad-huaqiu-10.0.7-2-x86_64.zip,solidcraft=C:\tmp\dsh-toolchains\solidcraft-0.49.1-windows-x64-portable.zip'
 * $env:HUAQIU_7ZA_EXE = '<staged>\7za.exe'
 * pnpm --filter @huaqiu/hardware-artifacts exec vitest run test/toolchain/install-real.test.ts
 * ```
 *
 * Why it earns its keep: the decoders are verified entry-by-entry elsewhere, but
 * checksum → extract → promote only proves itself on a real archive — the
 * 99k-entry ZIP64 central directory, the vendor's own nesting (or lack of it),
 * and the executables the promoted tree actually has to resolve.
 *
 * The transfer is stubbed from the local file, because aria2's own segmented
 * download is not what this suite is about and pointing it at a fixture takes a
 * network. Everything it feeds is real: the same archive, the same SHA-256, the
 * same 7-Zip, the same promotion.
 *
 * The archives are fixtures, never committed. Every scratch root is tracked and
 * removed, whatever the outcome: a failed case here leaves gigabytes behind.
 */
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { copyFile, mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { ToolchainInstaller, type InstallPhase } from '../../src/toolchain/install.js'
import type { ToolchainId } from '../../src/toolchain/resolve.js'

interface Target {
  readonly tool: ToolchainId
  readonly path: string
  /** The manifest version for *this* archive, not the other tool's. */
  readonly version: string
}

/** The versions these two archives actually are (`solidcraft-0.49.1-…`). */
const VERSIONS: Readonly<Record<ToolchainId, string>> = {
  kicad: '10.0.7-2',
  solidcraft: '0.49.1',
}

/** `tool=path` pairs from the environment; archives that are not on disk are skipped. */
function targets(): Target[] {
  const raw = process.env.HUAQIU_TOOLCHAIN_ZIP ?? ''
  return raw
    .split(',')
    .map(pair => pair.trim())
    .filter(pair => pair !== '')
    .map((pair) => {
      const at = pair.indexOf('=')
      const tool = pair.slice(0, at) as ToolchainId
      return { tool, path: pair.slice(at + 1), version: VERSIONS[tool] }
    })
    .filter(target => (target.tool === 'kicad' || target.tool === 'solidcraft')
      && target.version !== undefined && existsSync(target.path))
}

/** SHA-256 of the archive, computed here so the checksum stage is honestly exercised. */
async function digest(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** The packaged extractor; without it nothing can be installed, so the suite skips. */
const sevenZip = process.env.HUAQIU_7ZA_EXE ?? ''
/** A stand-in downloader that stores a copy of the local archive. */
const aria2 = process.env.HUAQIU_ARIA2_EXE ?? 'aria2c.exe'

const cases = targets()
const scratchRoots: string[] = []

async function scratchRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'hardware-install-real-'))
  scratchRoots.push(root)
  return root
}

/** One install through every stage, from a real archive and the real extractor. */
async function install(
  target: Target,
  root: string,
): Promise<{
  readonly installer: ToolchainInstaller
  readonly phases: InstallPhase[]
  readonly outcome: Awaited<ReturnType<ToolchainInstaller['start']>['done']>
}> {
  const sha256 = await digest(target.path)
  const installer = new ToolchainInstaller({
    root,
    stallTimeoutMs: 60_000,
    resolveDownloader: async () => aria2,
    resolveExtractor: async () => sevenZip,
    // The transfer itself is aria2's business, and it is covered by its own
    // cases; here it only has to put the archive where the pipeline expects it.
    downloadWith: async (options) => {
      await copyFile(target.path, options.destination)
      return options.destination
    },
  })
  const entry = {
    version: target.version,
    platform: 'win',
    arch: 'x64',
    url: `https://example.test/${basename(target.path)}`,
    sha256,
  }
  const phases: InstallPhase[] = []
  const job = installer.start(target.tool, entry, {
    onProgress: snapshot => { phases.push(snapshot.phase) },
  })
  return { installer, phases, outcome: await job.done }
}

describe.skipIf(cases.length === 0 || sevenZip === '')('real archive install', () => {
  afterAll(async () => {
    for (const root of scratchRoots) {
      await rm(root, { recursive: true, force: true, maxRetries: 5 })
    }
  }, 600_000)

  for (const target of cases) {
    it(`installs ${target.tool} ${target.version} from ${basename(target.path)}`, async () => {
      const root = await scratchRoot()
      const { phases, outcome } = await install(target, root)

      expect({ code: outcome.errorCode, message: outcome.error }).toEqual({ code: undefined, message: undefined })
      expect(outcome.ok).toBe(true)
      expect(outcome.reused).toBe(false)
      const installPath = outcome.installPath as string
      expect(installPath).toBe(join(root, target.tool, target.version))

      const promoted = await readdir(installPath, { withFileTypes: true })
      // The distribution's own top level, not a single extracted executable: the
      // KiCad archive keeps `bin`, `etc`, `lib`, `share` side by side.
      expect(promoted.length).toBeGreaterThanOrEqual(2)
      const executable = target.tool === 'kicad' ? join('bin', 'kicad-cli.exe') : 'solidcraft.exe'
      expect(existsSync(join(installPath, executable))).toBe(true)

      // Every stage ran, in order, and none was skipped.
      expect(phases[0]).toBe('download')
      for (const phase of ['verify', 'extract', 'promote', 'done'] as const) {
        expect(phases).toContain(phase)
      }
      expect(phases.at(-1)).toBe('done')
      // Nothing is left in the scratch areas once the tree is promoted.
      const staging = join(root, '.staging')
      if (existsSync(staging)) expect(await readdir(staging)).toEqual([])
    }, 1_800_000)
  }

  it.skipIf(cases.length < 2)('installs both archives into one root', async () => {
    const root = await scratchRoot()
    for (const target of cases) {
      const { outcome } = await install(target, root)
      expect({ code: outcome.errorCode, message: outcome.error }).toEqual({ code: undefined, message: undefined })
      expect(outcome.ok).toBe(true)
    }
    for (const target of cases) {
      expect(existsSync(join(root, target.tool, target.version))).toBe(true)
    }
  }, 1_800_000)

  it('replaces an existing installation and keeps the old copy as a rollback', async () => {
    for (const target of cases) {
      const root = await scratchRoot()
      const first = await install(target, root)
      expect(first.outcome.ok).toBe(true)
      const installPath = first.outcome.installPath as string
      const before = await stat(installPath)

      // Promotion no longer adopts what is already there: it replaces it, because
      // only the resolver can say whether the existing copy is usable.
      const second = await install(target, root)
      expect({ code: second.outcome.errorCode, message: second.outcome.error })
        .toEqual({ code: undefined, message: undefined })
      expect(second.outcome.ok).toBe(true)
      expect(second.outcome.reused).toBe(false)
      expect(second.outcome.installPath).toBe(installPath)
      const after = await stat(installPath)
      // A fresh directory, not the one that was there.
      expect({ ino: after.ino, mtimeMs: after.mtimeMs }).not.toEqual({ ino: before.ino, mtimeMs: before.mtimeMs })
      const previous = (await readdir(join(root, '.trash'), { withFileTypes: true }))
        .filter(entry => entry.isDirectory() && entry.name.includes('previous'))
      expect(previous.length).toBeGreaterThanOrEqual(1)
    }
  }, 1_800_000)
})
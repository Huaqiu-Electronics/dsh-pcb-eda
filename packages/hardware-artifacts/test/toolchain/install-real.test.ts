/**
 * The whole install pipeline against the *real* vendor archives.
 *
 * Skipped by default: it needs the actual distribution zips, which cannot live in
 * the repository. Point `HUAQIU_TOOLCHAIN_ZIP` at one or more `tool=path` pairs:
 *
 * ```
 * $env:HUAQIU_TOOLCHAIN_ZIP = 'kicad=C:\tmp\dsh-toolchains\kicad-huaqiu-10.0.7-2-x86_64.zip,solidcraft=C:\tmp\dsh-toolchains\solidcraft-0.49.1-windows-x64-portable.zip'
 * pnpm --filter @huaqiu/hardware-artifacts exec vitest run test/toolchain/install-real.test.ts
 * ```
 *
 * Why it earns its keep: the decoders are verified entry-by-entry elsewhere, but
 * checksum → extract → layout → promote → validate only proves itself on a real
 * archive — the 99k-entry ZIP64 central directory, the vendor's own nesting (or
 * lack of it), and the executables the promoted tree actually has to resolve.
 *
 * The archives are fixtures, never committed. Every scratch root is tracked and
 * removed, whatever the outcome: a failed case here leaves gigabytes behind.
 *
 * A second pass runs the same archives through the packaged `7za.exe` when
 * `HUAQIU_7ZA_EXE` names one. That is the extraction path a Windows Desktop
 * actually takes (`7-Zip` first, this reader as the fallback), and it is the only
 * way to see the difference: the KiCad archive is ZIP64 with ~99k entries, 83548
 * of them LZMA-in-ZIP, which is exactly where a foreign extractor earns its keep.
 */
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { Readable } from 'node:stream'
import { afterAll, describe, expect, it } from 'vitest'
import { ToolchainInstaller, type InstallPhase } from '../../src/toolchain/install.js'
import { resolveToolchain, type ToolchainId } from '../../src/toolchain/resolve.js'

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

/** Stream a local archive where the download would have come from. */
function localFetch(target: Target, size: number): typeof fetch {
  return (async () => new Response(
    Readable.toWeb(createReadStream(target.path)) as ReadableStream<Uint8Array>,
    { headers: { 'content-length': String(size) } },
  )) as unknown as typeof fetch
}

/** The packaged extractor to prefer, when the environment points at one. */
const sevenZip = process.env.HUAQIU_7ZA_EXE ?? ''

const cases = targets()
const scratchRoots: string[] = []

async function scratchRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'hardware-install-real-'))
  scratchRoots.push(root)
  return root
}

/** One install through every stage, with the manager's own validation. */
async function install(
  target: Target,
  root: string,
  fetchImpl: typeof fetch,
  extractor?: string,
): Promise<{
  readonly installer: ToolchainInstaller
  readonly phases: InstallPhase[]
  readonly outcome: Awaited<ReturnType<ToolchainInstaller['start']>['done']>
}> {
  const identity = await stat(target.path)
  const sha256 = await digest(target.path)
  const installer = new ToolchainInstaller({
    root,
    idleTimeoutMs: 60_000,
    fetchImpl,
    ...(extractor === undefined ? {} : { resolveExtractor: async () => extractor }),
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
    validate: async (installPath) => {
      // The manager probes the real CLI; the test supplies the version it would
      // have printed, so the check is the layout, not the spawn.
      const resolution = resolveToolchain(target.tool, installPath, {
        platform: 'win32',
        probeVersion: () => target.version,
      })
      return resolution.configured ? { ok: true } : { ok: false, error: resolution.error ?? 'not configured' }
    },
    onProgress: snapshot => { phases.push(snapshot.phase) },
  })
  return { installer, phases, outcome: await job.done }
}

describe.skipIf(cases.length === 0)('real archive install', () => {
  afterAll(async () => {
    for (const root of scratchRoots) {
      await rm(root, { recursive: true, force: true, maxRetries: 5 })
    }
  }, 600_000)

  for (const target of cases) {
    it(`installs ${target.tool} ${target.version} from ${basename(target.path)}`, async () => {
      const root = await scratchRoot()
      const size = (await stat(target.path)).size
      const { phases, outcome } = await install(target, root, localFetch(target, size))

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
      for (const phase of ['verify', 'extract', 'layout', 'promote', 'done'] as const) {
        expect(phases).toContain(phase)
      }
      expect(phases.at(-1)).toBe('done')
      // Nothing is left in the scratch areas once the tree is promoted.
      const staging = join(root, '.staging')
      if (existsSync(staging)) expect(await readdir(staging)).toEqual([])
    }, 900_000)
  }

  it.skipIf(cases.length < 2)('installs both archives into one root', async () => {
    const root = await scratchRoot()
    for (const target of cases) {
      const size = (await stat(target.path)).size
      const { outcome } = await install(target, root, localFetch(target, size))
      expect({ code: outcome.errorCode, message: outcome.error }).toEqual({ code: undefined, message: undefined })
      expect(outcome.ok).toBe(true)
    }
    for (const target of cases) {
      expect(existsSync(join(root, target.tool, target.version))).toBe(true)
    }
  }, 1_800_000)

  it.skipIf(sevenZip === '' || !existsSync(sevenZip))('installs every archive through the packaged 7za', async () => {
    for (const target of cases) {
      const root = await scratchRoot()
      const size = (await stat(target.path)).size
      const started = Date.now()
      const { outcome, phases } = await install(target, root, localFetch(target, size), sevenZip)
      const elapsed = Date.now() - started
      expect({ code: outcome.errorCode, message: outcome.error }).toEqual({ code: undefined, message: undefined })
      expect(outcome.ok).toBe(true)
      const executable = target.tool === 'kicad' ? join('bin', 'kicad-cli.exe') : 'solidcraft.exe'
      expect(existsSync(join(outcome.installPath as string, executable))).toBe(true)
      expect(phases).toContain('extract')
      // Recorded so a slow extractor is visible, not merely passing.
      console.log(`${target.tool} ${target.version}: ${(elapsed / 1000).toFixed(1)} s end to end via 7za`)
    }
  }, 1_800_000)

  it('reuses a completed installation instead of replacing it', async () => {
    for (const target of cases) {
      const root = await scratchRoot()
      const size = (await stat(target.path)).size
      const first = await install(target, root, localFetch(target, size))
      expect(first.outcome.ok).toBe(true)
      const installPath = first.outcome.installPath as string
      const before = await stat(installPath)

      // A fetch that throws proves nothing was downloaded: the valid copy is
      // reused before the transfer stage would have started.
      const second = await install(target, root, (async () => {
        throw new Error('the second installation must not download')
      }) as unknown as typeof fetch)
      expect({ code: second.outcome.errorCode, message: second.outcome.error })
        .toEqual({ code: undefined, message: undefined })
      expect(second.outcome.ok).toBe(true)
      expect(second.outcome.reused).toBe(true)
      expect(second.phases).toEqual(['done'])
      expect(second.outcome.installPath).toBe(installPath)
      // The directory was not replaced: same inode identity on disk.
      const after = await stat(installPath)
      expect({ ino: after.ino, mtimeMs: after.mtimeMs }).toEqual({ ino: before.ino, mtimeMs: before.mtimeMs })
    }
  }, 1_800_000)
})

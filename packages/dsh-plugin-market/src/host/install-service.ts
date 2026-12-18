/**
 * Installing one approved version from its immutable ZIP URL.
 *
 * The pipeline is the spec's, step for step, and each step is separately
 * observable so a failure names where it happened:
 *
 * ```
 * metadata → compatibility → download → verify → inspect → extract
 *          → manifest → register → enable → activate
 * ```
 *
 * Three properties are load-bearing:
 *
 * - **Nothing extracts before the digest matches.** Verification runs over the
 *   downloaded bytes and refuses a missing digest; only then is the archive
 *   inspected (spec §9).
 * - **The marketplace's approval does not excuse local validation.** The ZIP is
 *   re-validated here: traversal, duplicates, symlinks, roots, counts, expansion
 *   and compression ratios (spec §9 "The marketplace's approval status does not
 *   remove the need for local archive validation").
 * - **Registration is DSH's.** The extracted artifact becomes a profile
 *   dependency through `pluginManager.installBundle`, so DSH keeps owning the
 *   installed/enabled truth; this plugin only owns the bytes on disk (spec §10
 *   "Avoid creating a second independent source of truth for plugin enabled
 *   state").
 *
 * Configuration and activation are different outcomes: `application:
 * 'applied'` means the rows started; `'restart-required'` means the install
 * succeeded but the user must restart. Both are reported, neither is guessed.
 *
 * @module @huaqiu/dsh-plugin-market/host/install-service
 */
import { readFile, stat, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID, createHash, timingSafeEqual } from 'node:crypto'
import type { DisplayNotice, InstallResult, MarketInstallationMetadata, Version } from '../shared/contracts'
import { downloadArtifact, type DownloadDeps, type DownloadLimits } from './download'
import { compareVersions, satisfies } from './semver'
import {
  commitVersion,
  discardStaging,
  ensurePluginHome,
  hasVersion,
  removeVersion,
  versionDir,
  type PluginHome,
} from './store'
import { extractZip, readZip, UnsafeArchiveError, type ZipLimits } from './zip'

/** Which step refused, so the UI can say "the download failed" instead of "error". */
export type InstallStage =
  | 'metadata'
  | 'compatibility'
  | 'download'
  | 'verify'
  | 'inspect'
  | 'extract'
  | 'manifest'
  | 'register'
  | 'enable'

/** An install that did not complete. */
export class InstallError extends Error {
  override readonly name = 'InstallError'
  readonly stage: InstallStage
  readonly detail: string | undefined

  constructor(stage: InstallStage, message: string, detail?: string) {
    super(message)
    this.stage = stage
    this.detail = detail
  }
}

/** The `ChangeResult` fields this plugin reads; DSH's own type is wider. */
export interface ChangeResultLike {
  readonly changed: boolean
  readonly application: 'applied' | 'restart-required' | 'overridden' | 'failed' | 'cancelled'
  readonly error?: { readonly code: string; readonly diagnostic?: string }
  readonly version?: string
  readonly bundle?: string
  readonly enabled?: boolean
  readonly restartReason?: string
  readonly pendingBuilds?: readonly string[]
  readonly packageResult?: { readonly output?: string }
  readonly logPath?: string
}

/** The `BundleInfo` fields this plugin reads. */
export interface BundleInfoLike {
  readonly name: string
  readonly official: boolean
  readonly availability: 'installation' | 'profile' | 'missing'
  readonly installed: boolean
  readonly enabled: boolean
  readonly removable: boolean
  readonly version?: string
  readonly source?: string
  readonly readOnlyReason?: string
  readonly description?: string
  readonly rows: readonly unknown[]
  readonly error?: { readonly code: string }
}

/**
 * The DSH plugin lifecycle this plugin drives.
 *
 * Deliberately structural rather than the harness's own type: this package is
 * loaded by a Host that may be a different build, and a structural port makes
 * both the shape of the dependency and the tests explicit.
 */
export interface PluginManagerPort {
  listBundles(): Promise<readonly BundleInfoLike[]>
  installBundle(
    spec: string,
    options?: {
      readonly enabled?: boolean
      readonly saveExact?: boolean
      readonly registry?: string | null
      readonly approvedBuilds?: readonly string[]
    },
  ): Promise<ChangeResultLike>
  removeBundle(name: string): Promise<ChangeResultLike>
  setBundleEnabled(name: string, enabled: boolean): Promise<ChangeResultLike>
}

export interface InstallServiceOptions {
  readonly home: PluginHome
  readonly limits: {
    readonly archive: ZipLimits
    readonly download: DownloadLimits
  }
  readonly pluginManager: PluginManagerPort
  /** The running DSH version, for `engines.dsh` compatibility. */
  readonly dshVersion: string | null
  /** This plugin's own version, for `compatibility.minManagerVersion`. */
  readonly managerVersion: string
  readonly platform: string
  readonly fetchImpl?: typeof fetch
}

export interface InstallRequest {
  readonly name: string
  readonly version: Version
  /** Enable the bundle after registering it. Defaults to true. */
  readonly enable?: boolean
  readonly signal?: AbortSignal
}

export interface InstallService {
  /** Fetch one version's installation metadata. */
  metadata(name: string, version: Version): Promise<MarketInstallationMetadata>
  /** Download, verify, extract and register one version. */
  install(request: InstallRequest): Promise<InstallResult>
  /** Whether this exact artifact is already extracted in the store. */
  isStored(name: string, version: Version): Promise<boolean>
}

type MetadataFetcher = (name: string, version: Version) => Promise<MarketInstallationMetadata>

/** Declared platform support, when a manifest carries `dsh.bundle.platforms`. */
function declaredPlatforms(manifest: Readonly<Record<string, unknown>>): readonly string[] | undefined {
  const bundle = (manifest.dsh as { bundle?: unknown } | undefined)?.bundle
  if (typeof bundle !== 'object' || bundle === null) return undefined
  const platforms = (bundle as { platforms?: unknown }).platforms
  if (!Array.isArray(platforms)) return undefined
  const listed = platforms.filter((entry): entry is string => typeof entry === 'string')
  return listed.length === 0 ? undefined : listed
}

/** Read `engines.dsh` out of a manifest, when it is a string range. */
export function declaredDshRange(manifest: Readonly<Record<string, unknown>>): string | undefined {
  const engines = manifest.engines
  if (typeof engines !== 'object' || engines === null) return undefined
  const dsh = (engines as { dsh?: unknown }).dsh
  return typeof dsh === 'string' && dsh.trim() !== '' ? dsh.trim() : undefined
}

/**
 * Check one version against this Host before anything is downloaded.
 *
 * A catalog listing is not installation authorization (spec §6), so the
 * compatibility check runs on the *version* metadata — and again against the
 * manifest inside the ZIP, because the two could disagree.
 */
export function checkCompatibility(
  metadata: { readonly compatibility: { readonly dsh?: string; readonly minManagerVersion?: string } },
  context: { readonly dshVersion: string | null; readonly managerVersion: string },
): void {
  const requested = metadata.compatibility.dsh
  if (requested !== undefined && requested.trim() !== '') {
    if (context.dshVersion === null) {
      throw new InstallError(
        'compatibility',
        'the marketplace requires a DSH version for this plugin, but the running DSH version could not be determined',
      )
    }
    if (!satisfies(context.dshVersion, requested)) {
      throw new InstallError(
        'compatibility',
        `${context.dshVersion} does not satisfy the plugin's DSH requirement (${requested})`,
      )
    }
  }
  const manager = metadata.compatibility.minManagerVersion
  if (manager !== undefined && manager.trim() !== '') {
    const order = compareVersions(context.managerVersion, manager)
    if (order === null || order < 0) {
      throw new InstallError(
        'compatibility',
        `this required Plugin Manager version is ${manager}; the installed one is ${context.managerVersion}`,
      )
    }
  }
}

/** Add one warning in both shapes: the English fallback and its i18n code. */
function addWarning(
  warnings: string[],
  notices: DisplayNotice[],
  code: string,
  text: string,
  params?: Readonly<Record<string, string>>,
): void {
  warnings.push(text)
  notices.push({ code, text, ...(params === undefined ? {} : { params }) })
}

/**
 * Build the installer.
 *
 * @param options - store layout, limits, the DSH lifecycle port and runtime facts.
 * @param fetchMetadata - reads installation metadata; injected by the caller so
 *   the same code installs from the marketplace and from a test fixture.
 */
export function createInstallService(
  options: InstallServiceOptions,
  fetchMetadata: MetadataFetcher,
): InstallService {
  const { home, limits, pluginManager } = options

  async function install(request: InstallRequest): Promise<InstallResult> {
    const warnings: string[] = []
    const notices: DisplayNotice[] = []

    // ── 1. Metadata ────────────────────────────────────────────────────────
    const metadata = await fetchMetadata(request.name, request.version)
    if (metadata.name !== request.name) {
      throw new InstallError(
        'metadata',
        `the marketplace answered for ${metadata.name} when ${request.name} was requested`,
      )
    }
    if (metadata.version !== request.version) {
      throw new InstallError(
        'metadata',
        `the marketplace answered with version ${metadata.version} when ${request.version} was requested`,
      )
    }

    // ── 2. Compatibility ───────────────────────────────────────────────────
    checkCompatibility(metadata, {
      dshVersion: options.dshVersion,
      managerVersion: options.managerVersion,
    })
    const platforms = declaredPlatforms(metadata.manifest)
    if (platforms !== undefined && !platforms.includes(options.platform)) {
      throw new InstallError(
        'compatibility',
        `${request.name} supports ${platforms.join(', ')} but this Host runs on ${options.platform}`,
      )
    }

    await ensurePluginHome(home)

    // Read before anything changes: the register step's rollback needs it, and
    // it also identifies the one cheap case — the requested version is already
    // the installed one.
    const previous = await previousInstalled(request.name)
    const alreadyInstalled = previous !== null && previous.version === request.version

    // A stored artifact is reused rather than downloaded twice: the URL names
    // an *immutable* version, so a second download cannot produce different
    // bytes for the same digest. Only steps 3–7 are skipped — registration is
    // what makes the package part of the profile, and a stored directory alone
    // installs nothing.
    const stored = await hasVersion(home, request.name, request.version)
    if (stored) {
      addWarning(warnings, notices, 'notice.installStored',
        `${request.name}@${request.version} was already extracted locally; the download was skipped`,
        { name: request.name, version: request.version })
    } else {
      // ── 3. Download ──────────────────────────────────────────────────────
      const download = await downloadArtifact(
        metadata.artifact.url,
        limits.download,
        options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl },
        request.signal,
      ).catch((error: unknown) => {
        throw new InstallError('download', messageOf(error), detailOf(error))
      })

      // ── 4. Verify ────────────────────────────────────────────────────────
      verifyArtifact(download.bytes, metadata)

      // ── 5. Inspect ───────────────────────────────────────────────────────
      let archive
      try {
        archive = readZip(download.bytes, limits.archive)
      } catch (error) {
        throw new InstallError('inspect', messageOf(error), detailOf(error))
      }

      // ── 6. Extract ───────────────────────────────────────────────────────
      const staging = join(home.staging, `install-${randomUUID()}`)
      try {
        await mkdir(staging, { recursive: true })
        await extractZip(archive, staging)
        // ── 7. Manifest ────────────────────────────────────────────────────
        await readStagedManifest(staging, metadata)

        const committed = await commitVersion(home, request.name, request.version, staging)
        if (committed.alreadyPresent) {
          addWarning(warnings, notices, 'notice.installConcurrent',
            `${request.name}@${request.version} was stored concurrently; the existing copy was used`,
            { name: request.name, version: request.version })
        }
      } catch (error) {
        await discardStaging(staging)
        if (error instanceof InstallError) throw error
        if (error instanceof UnsafeArchiveError) throw new InstallError('extract', error.message)
        throw new InstallError('extract', messageOf(error), detailOf(error))
      }
    }

    // ── 8. Register ──────────────────────────────────────────────────────────
    // Outside the branch above on purpose: a reused artifact still has to join
    // the profile, and only registration does that.
    if (!alreadyInstalled) {
      const target = versionDir(home, request.name, request.version)
      let change: ChangeResultLike
      try {
        change = await pluginManager.installBundle(`file:${target}`, { enabled: request.enable !== false })
      } catch (error) {
        // The artifact is ours to remove and the previous version is untouched,
        // so a failed registration leaves the machine exactly as it was.
        await removeVersion(home, request.name, request.version)
        await restorePrevious(request.name, previous)
        throw new InstallError('register', messageOf(error), detailOf(error))
      }
      if (change.application === 'failed' || change.application === 'cancelled') {
        await removeVersion(home, request.name, request.version)
        await restorePrevious(request.name, previous)
        throw new InstallError(
          'register',
          `DSH refused to register ${request.name}@${request.version}`,
          change.error === undefined ? undefined : `${change.error.code}${change.error.diagnostic === undefined ? '' : `: ${change.error.diagnostic}`}`,
        )
      }
      if (change.application === 'restart-required') {
        addWarning(warnings, notices, 'notice.installRestart', 'the new version is registered but starts at the next DSH restart')
      }
      if (change.application === 'overridden') {
        addWarning(warnings, notices, 'notice.installOverridden', 'the plugin is enabled in the profile but a running instance kept its previous state')
      }
    } else {
      // Re-registering an installed version is DSH's own `already-installed`
      // refusal, and the rollback after it would delete the bytes the live
      // install is running from. The request is already satisfied, so say so.
      addWarning(warnings, notices, 'notice.installAlready',
        `${request.name}@${request.version} is already installed; registration was skipped`,
        { name: request.name, version: request.version })
    }

    // ── 9. Enable / activate ───────────────────────────────────────────────
    const bundle = (await pluginManager.listBundles()).find((item) => item.name === request.name)
    let enabled = bundle?.enabled ?? false
    if (request.enable !== false && bundle !== undefined && !bundle.enabled) {
      try {
        const result = await pluginManager.setBundleEnabled(request.name, true)
        enabled = result.application !== 'failed'
        if (result.application === 'restart-required') {
          addWarning(warnings, notices, 'notice.enableRestart', 'the plugin is enabled and starts at the next DSH restart')
        }
        if (result.application === 'failed') {
          throw new InstallError(
            'enable',
            `DSH could not enable ${request.name}`,
            result.error === undefined ? undefined : result.error.code,
          )
        }
      } catch (error) {
        if (error instanceof InstallError) throw error
        throw new InstallError('enable', `DSH could not enable ${request.name}`, messageOf(error))
      }
    }

    const settled = await pluginManager.listBundles()
    const final = settled.find((item) => item.name === request.name)
    return {
      name: request.name,
      version: request.version,
      enabled: final?.enabled ?? enabled,
      activated: final?.enabled === true && final?.error === undefined,
      warnings,
      notices,
    }
  }

  /** The version currently recorded for a bundle, so a failed update can go back. */
  async function previousInstalled(name: string): Promise<{ version: string; enabled: boolean } | null> {
    const bundle = (await pluginManager.listBundles()).find((item) => item.name === name)
    if (bundle === undefined || !bundle.installed || bundle.version === undefined) return null
    return { version: bundle.version, enabled: bundle.enabled }
  }

  /**
   * Put the previous version back after a failed registration.
   *
   * Best-effort by design: the failure that brought us here is the one worth
   * reporting, and the previous artifact may not even be on this machine (an
   * update over a registry install). A rollback failure is therefore silent —
   * DSH's own profile manifest still names whatever it named before.
   */
  async function restorePrevious(
    name: string,
    previous: { version: string; enabled: boolean } | null,
  ): Promise<void> {
    if (previous === null) return
    if (!(await hasVersion(home, name, previous.version))) return
    try {
      await pluginManager.installBundle(`file:${versionDir(home, name, previous.version)}`, {
        enabled: previous.enabled,
      })
    } catch {
      // Documented above: the original failure is the one the user sees.
    }
  }

  return {
    metadata: fetchMetadata,
    install,
    isStored: (name, version) => hasVersion(home, name, version),
  }
}

/**
 * Verify the downloaded bytes against the marketplace's own facts.
 *
 * A missing digest is refused rather than skipped: "no checksum" must never
 * mean "trust it" (spec §9 "Reject missing or mismatched checksums").
 */
export function verifyArtifact(
  bytes: Buffer,
  metadata: { readonly artifact: { readonly sha512: string; readonly size: number } },
): void {
  const expected = metadata.artifact.sha512
  if (typeof expected !== 'string' || !/^[a-f0-9]{128}$/.test(expected)) {
    throw new InstallError('verify', 'the marketplace supplied no usable SHA-512 for this artifact')
  }
  if (!Number.isInteger(metadata.artifact.size) || metadata.artifact.size <= 0) {
    throw new InstallError('verify', 'the marketplace supplied no usable artifact size')
  }
  if (bytes.length !== metadata.artifact.size) {
    throw new InstallError(
      'verify',
      `the downloaded artifact is ${bytes.length} bytes but the marketplace recorded ${metadata.artifact.size}`,
    )
  }
  const actual = createHash('sha512').update(bytes).digest()
  const wanted = Buffer.from(expected, 'hex')
  if (actual.length !== wanted.length || !timingSafeEqual(actual, wanted)) {
    throw new InstallError('verify', 'the downloaded artifact does not match the marketplace SHA-512')
  }
}

/** Read and validate the staged manifest against the marketplace's metadata. */
async function readStagedManifest(
  staging: string,
  metadata: MarketInstallationMetadata,
): Promise<Record<string, unknown>> {
  const path = join(staging, 'package.json')
  const info = await stat(path).catch(() => null)
  if (info === null || !info.isFile()) {
    throw new InstallError('manifest', 'the artifact has no package.json at its root')
  }
  let manifest: Record<string, unknown>
  try {
    manifest = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
  } catch {
    throw new InstallError('manifest', 'the artifact package.json is not valid JSON')
  }
  if (manifest.name !== metadata.name) {
    throw new InstallError(
      'manifest',
      `the artifact package.json calls itself ${String(manifest.name)}, but the marketplace lists ${metadata.name}`,
    )
  }
  if (manifest.version !== metadata.version) {
    throw new InstallError(
      'manifest',
      `the artifact package.json declares ${String(manifest.version)}, but the marketplace lists ${metadata.version}`,
    )
  }
  const dsh = manifest.dsh
  if (typeof dsh !== 'object' || dsh === null || (dsh as { bundle?: unknown }).bundle === undefined) {
    throw new InstallError('manifest', 'the artifact package.json declares no DSH bundle patch')
  }
  const patch = ((dsh as { bundle: { patch?: unknown } }).bundle).patch
  if (typeof patch !== 'string' || patch.trim() === '') {
    throw new InstallError('manifest', 'the artifact package.json declares no DSH bundle patch file')
  }
  const patchInfo = await stat(join(staging, patch.replace(/^\.\//, ''))).catch(() => null)
  if (patchInfo === null || !patchInfo.isFile()) {
    throw new InstallError('manifest', `the artifact does not contain the declared bundle patch ${patch}`)
  }
  return manifest
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function detailOf(error: unknown): string | undefined {
  if (error instanceof Error && 'detail' in error && typeof (error as { detail?: unknown }).detail === 'string') {
    return (error as { detail: string }).detail
  }
  return undefined
}

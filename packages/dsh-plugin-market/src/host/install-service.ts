/**
 * Type-aware marketplace installation (v2).
 *
 * ```
 * metadata → compatibility → download → verify SHA-512/size → inspect ZIP
 *          → dispatched installer (plugin | skill) → installed.json
 * ```
 *
 * Plugins are registered through DSH's `pluginManager.installBundle`; skills
 * are extracted into `$DSH_HOME/skills/<name>/` with an ownership marker and
 * updated atomically with backup/restore.
 *
 * @module @huaqiu/dsh-plugin-market/host/install-service
 */
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { randomUUID, createHash, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import type {
  ArtifactType,
  DisplayNotice,
  InstallResult,
  MarketInstallationMetadata,
  RemoveResult,
  Version,
} from '../shared/contracts'
import { downloadArtifact, type DownloadLimits } from './download'
import { compareVersions, satisfies } from './semver'
import {
  commitVersion,
  discardStaging,
  ensurePluginHome,
  hasVersion,
  removeAllVersions,
  removeVersion,
  skillsRoot,
  versionDir,
  type PluginHome,
} from './store'
import { extractZip, readZip, UnsafeArchiveError, type ZipArchive, type ZipLimits } from './zip'
import {
  readSkillDirectory,
  readSkillMarker,
  skillRoots,
  verifySkillArchive,
  writeSkillMarker,
} from './skill'
import type { InstalledStore } from './installed-store'
import { HIDDEN_BUNDLES } from './lifecycle'
import { isSystemSkillSource, type SkillCatalog } from './skill-catalog'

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
  | 'update'
  | 'remove'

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

export interface PluginMetaLike {
  readonly title?: string | Readonly<Record<string, string>>
  readonly description?: string | Readonly<Record<string, string>>
}

/** One runtime plugin entry as the native plugin manager lists it. */
export interface PluginInfoLike {
  /** Stable native Loader entry identity. */
  readonly entryId: string
  readonly moduleName: string
  readonly enabled: boolean
  readonly patchId?: string
  readonly readOnlyReason?: string
  readonly fiberPhase?: string | null
  readonly diagnostic?: string
  readonly meta?: PluginMetaLike
}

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
  listPlugins(): Promise<readonly PluginInfoLike[]>
  setPluginEnabled(entryId: string, enabled: boolean): Promise<ChangeResultLike>
}

export interface InstallServiceOptions {
  /** The marketplace's own state directory. */
  readonly home: PluginHome
  /** The resolved DSH home root (parent of `skills/` and `plugin-market/`). */
  readonly homeRoot: string
  readonly limits: {
    readonly archive: ZipLimits
    readonly download: DownloadLimits
  }
  readonly pluginManager: PluginManagerPort
  readonly installed: InstalledStore
  readonly dshVersion: string | null
  readonly managerVersion: string
  readonly platform: string
  readonly profileDir?: string
  /** Optional DSH skill catalog used for conflict checks and removing non-official skills. */
  readonly skills?: Pick<SkillCatalog, 'list' | 'directoryOf'>
  readonly fetchImpl?: typeof fetch
}

export interface InstallRequest {
  readonly type: ArtifactType
  readonly artifactId: string
  readonly version: Version
}

export interface InstallService {
  metadata(artifactId: string, version: Version): Promise<MarketInstallationMetadata>
  install(request: InstallRequest): Promise<InstallResult>
  remove(type: ArtifactType, name: string): Promise<RemoveResult>
}

export type MetadataFetcher = (artifactId: string, version: Version) => Promise<MarketInstallationMetadata>

function declaredPlatforms(manifest: Readonly<Record<string, unknown>>): readonly string[] | undefined {
  const bundle = (manifest.dsh as { bundle?: unknown } | undefined)?.bundle
  if (typeof bundle !== 'object' || bundle === null) return undefined
  const platforms = (bundle as { platforms?: unknown }).platforms
  if (!Array.isArray(platforms)) return undefined
  const listed = platforms.filter((entry): entry is string => typeof entry === 'string')
  return listed.length === 0 ? undefined : listed
}

export function declaredDshRange(manifest: Readonly<Record<string, unknown>>): string | undefined {
  const engines = manifest.engines
  if (typeof engines !== 'object' || engines === null) return undefined
  const dsh = (engines as { dsh?: unknown }).dsh
  return typeof dsh === 'string' && dsh.trim() !== '' ? dsh.trim() : undefined
}

export function checkCompatibility(
  metadata: { readonly compatibility: { readonly dsh?: string; readonly minManagerVersion?: string } },
  context: { readonly dshVersion: string | null; readonly managerVersion: string },
): void {
  const requested = metadata.compatibility.dsh
  if (requested !== undefined && requested.trim() !== '') {
    if (context.dshVersion === null) {
      throw new InstallError(
        'compatibility',
        'the marketplace requires a DSH version for this artifact, but the running DSH version could not be determined',
      )
    }
    if (!satisfies(context.dshVersion, requested)) {
      throw new InstallError(
        'compatibility',
        `${context.dshVersion} does not satisfy the artifact's DSH requirement (${requested})`,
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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function detailOf(error: unknown): string | undefined {
  if (error instanceof Error && 'detail' in error && typeof (error as { detail?: unknown }).detail === 'string') {
    return (error as { detail: string }).detail
  }
  return undefined
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/** Validate the staged plugin manifest against installation metadata. */
async function readStagedPluginManifest(
  staging: string,
  metadata: MarketInstallationMetadata,
): Promise<Record<string, unknown>> {
  const path = join(staging, 'package.json')
  const info = await stat(path).catch(() => null)
  if (info === null || !info.isFile()) {
    throw new InstallError('manifest', 'the plugin artifact has no package.json at its root')
  }
  let manifest: Record<string, unknown>
  try {
    manifest = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
  } catch {
    throw new InstallError('manifest', 'the plugin artifact package.json is not valid JSON')
  }
  if (manifest.name !== metadata.name) {
    throw new InstallError('manifest', 'the plugin artifact package.json name disagrees with the marketplace metadata')
  }
  if (manifest.version !== metadata.version) {
    throw new InstallError('manifest', 'the plugin artifact package.json version disagrees with the marketplace metadata')
  }
  const dsh = manifest.dsh
  if (typeof dsh !== 'object' || dsh === null || (dsh as { bundle?: unknown }).bundle === undefined) {
    throw new InstallError('manifest', 'the plugin artifact package.json declares no DSH bundle patch')
  }
  const patch = ((dsh as { bundle: { patch?: unknown } }).bundle).patch
  if (typeof patch !== 'string' || patch.trim() === '') {
    throw new InstallError('manifest', 'the plugin artifact package.json declares no DSH bundle patch file')
  }
  const patchInfo = await stat(join(staging, patch.replace(/^\.\//, ''))).catch(() => null)
  if (patchInfo === null || !patchInfo.isFile()) {
    throw new InstallError('manifest', `the plugin artifact does not contain the declared bundle patch ${patch}`)
  }
  return manifest
}

interface PluginInstallerDeps {
  readonly home: PluginHome
  readonly pluginManager: PluginManagerPort
}

function changeDetail(change: ChangeResultLike): string | undefined {
  if (change.error === undefined) return undefined
  return `${change.error.code}${change.error.diagnostic === undefined ? '' : `: ${change.error.diagnostic}`}`
}

function refused(change: ChangeResultLike): boolean {
  return change.application === 'failed' || change.application === 'cancelled'
}

function registerError(metadata: MarketInstallationMetadata, detail: string | undefined): InstallError {
  return new InstallError(
    'register',
    `DSH refused to register ${metadata.name}@${metadata.version}`,
    detail,
  )
}

async function listBundle(deps: PluginInstallerDeps, name: string): Promise<BundleInfoLike | undefined> {
  try {
    return (await deps.pluginManager.listBundles()).find((item) => item.name === name)
  } catch {
    return undefined
  }
}

/**
 * Register an extracted version. While DSH is reloading a profile live (HMR),
 * `installBundle` refuses a package the profile already depends on with
 * `already-installed`; a marketplace update therefore removes the previous
 * version first, installs the new one with the previous enablement, and puts
 * the previous version back when the new one is refused. Older profiles
 * without HMR replace the dependency in place and report the restart.
 */
async function registerPlugin(
  deps: PluginInstallerDeps,
  metadata: MarketInstallationMetadata,
  committedDir: string,
  previousVersion: string | null,
): Promise<ChangeResultLike> {
  let change = await deps.pluginManager.installBundle(`file:${committedDir}`, {
    enabled: true,
    saveExact: false,
  })
  if (!refused(change) || change.error?.code !== 'already-installed') return change

  const before = await listBundle(deps, metadata.name)
  if (before === undefined || !before.removable || before.readOnlyReason !== undefined) {
    throw registerError(metadata, `${changeDetail(change) ?? 'already-installed'} (the installed version cannot be replaced)`)
  }
  const enabled = before.enabled
  const removal = await deps.pluginManager.removeBundle(metadata.name)
  if (refused(removal)) {
    throw registerError(metadata, `remove previous version: ${changeDetail(removal) ?? removal.application}`)
  }
  change = await deps.pluginManager.installBundle(`file:${committedDir}`, {
    enabled,
    saveExact: false,
  })
  if (!refused(change)) return change

  const failedDetail = changeDetail(change) ?? change.application
  const restoreVersion = previousVersion ?? before.version ?? null
  if (restoreVersion !== null && await hasVersion(deps.home, metadata.name, restoreVersion)) {
    let restore: ChangeResultLike
    try {
      restore = await deps.pluginManager.installBundle(`file:${versionDir(deps.home, metadata.name, restoreVersion)}`, {
        enabled,
        saveExact: false,
      })
    } catch (error) {
      throw registerError(metadata, `${failedDetail}; restoring ${restoreVersion} failed: ${messageOf(error)}`)
    }
    if (refused(restore)) {
      throw registerError(metadata, `${failedDetail}; restoring ${restoreVersion} failed: ${changeDetail(restore) ?? restore.application}`)
    }
    throw registerError(metadata, `${failedDetail}; restored ${restoreVersion}`)
  }
  throw registerError(metadata, `${failedDetail}; previous version ${restoreVersion ?? 'unknown'} could not be restored`)
}

async function installPlugin(
  deps: PluginInstallerDeps,
  metadata: MarketInstallationMetadata,
  archive: ZipArchive,
  previousVersion: string | null,
): Promise<{ enabled: boolean; application: string; restartRequired: boolean; warnings: string[]; notices: DisplayNotice[] }> {
  const warnings: string[] = []
  const notices: DisplayNotice[] = []
  await ensurePluginHome(deps.home)
  const staging = join(deps.home.staging, `install-${randomUUID()}`)
  let committedDir: string | null = null
  let committedAlreadyPresent = false
  try {
    await mkdir(staging, { recursive: true })
    await extractZip(archive, staging, { root: archive.root })
    await readStagedPluginManifest(staging, metadata)
    const committed = await commitVersion(deps.home, metadata.name, metadata.version, staging)
    committedDir = committed.directory
    committedAlreadyPresent = committed.alreadyPresent
  } catch (error) {
    await discardStaging(staging)
    if (error instanceof InstallError) throw error
    if (error instanceof UnsafeArchiveError) throw new InstallError('extract', error.message)
    throw new InstallError('extract', messageOf(error), detailOf(error))
  }

  let application: ChangeResultLike['application']
  try {
    const change = await registerPlugin(deps, metadata, committedDir, previousVersion)
    application = change.application
    if (refused(change)) throw registerError(metadata, changeDetail(change))
    if (change.application === 'restart-required') {
      addWarning(
        warnings,
        notices,
        'notice.installRestart',
        'the new version is registered but starts at the next DSH restart',
      )
    }
    if (change.application === 'overridden') {
      addWarning(
        warnings,
        notices,
        'notice.installOverridden',
        'the plugin is installed but a running instance kept its previous state',
      )
    }
  } catch (error) {
    if (!committedAlreadyPresent) await removeVersion(deps.home, metadata.name, metadata.version).catch(() => undefined)
    if (error instanceof InstallError) throw error
    throw new InstallError('register', messageOf(error), detailOf(error))
  }

  let enabled = true
  const bundle = await listBundle(deps, metadata.name)
  enabled = bundle?.enabled ?? true
  return {
    enabled,
    application,
    restartRequired: application === 'restart-required',
    warnings,
    notices,
  }
}

interface SkillInstallerDeps {
  readonly homeRoot: string
  readonly installed: InstalledStore
  readonly profileDir?: string
  readonly skills?: Pick<SkillCatalog, 'list' | 'directoryOf'>
}

async function installSkill(
  deps: SkillInstallerDeps,
  metadata: MarketInstallationMetadata,
  archive: ZipArchive,
  bytes: Buffer,
  existingInstalled: { version: Version; installedAt: string } | null,
): Promise<{ enabled: boolean; application: string; restartRequired: boolean; warnings: string[]; notices: DisplayNotice[] }> {
  const facts = verifySkillArchive(archive, bytes)
  if (facts.name !== metadata.name || facts.version !== metadata.version) {
    throw new InstallError('manifest', 'the skill archive identity disagrees with the marketplace metadata')
  }
  const root = skillsRoot(deps.homeRoot)
  const target = join(root, facts.name)

  // Name conflicts across every root DSH may load from.
  for (const scan of skillRoots(deps.homeRoot, deps.profileDir)) {
    if (scan.label === 'user') continue
    if (await exists(join(scan.path, facts.name))) {
      throw new InstallError(
        'register',
        `a ${scan.label}-level skill named ${facts.name} already exists and is not managed by the marketplace`,
      )
    }
  }
  if (deps.skills !== undefined) {
    const visible = await deps.skills.list().catch(() => [])
    const conflict = visible.find((item) => item.name === facts.name && isSystemSkillSource(item.source))
    if (conflict !== undefined) {
      throw new InstallError(
        'register',
        `a ${conflict.source} skill named ${facts.name} already exists and is not managed by the marketplace`,
      )
    }
  }
  const targetExists = await exists(target)
  const existingMarker = targetExists ? await readSkillMarker(target) : null
  if (targetExists) {
    if (existingMarker === null || existingMarker.name !== facts.name) {
      throw new InstallError(
        'register',
        `a directory named ${facts.name} already exists under skills and is not managed by the marketplace`,
      )
    }
    if (existingMarker.managedBy !== 'huaqiu-plugin-market') {
      throw new InstallError('register', `the existing ${facts.name} skill is not managed by the marketplace`)
    }
  }

  await mkdir(root, { recursive: true })
  const stagingRoot = join(root, `.marketplace-staging-${randomUUID()}`)
  const backup = join(root, `.marketplace-backup-${facts.name}-${randomUUID()}`)
  const stagedSkill = join(stagingRoot, facts.name)
  let movedOld = false
  let movedNew = false
  try {
    await mkdir(stagingRoot, { recursive: true })
    await extractZip(archive, stagingRoot, { root: archive.root })
    // Re-verify the staged skill directory (frontmatter, marker excluded).
    const stagedFacts = await readSkillDirectory(stagedSkill, facts.name)
    if (stagedFacts.description !== facts.description) {
      throw new InstallError('manifest', 'the staged SKILL.md disagrees with the archive metadata')
    }
    await writeSkillMarker(stagedSkill, {
      schemaVersion: 1,
      artifactId: metadata.id,
      name: facts.name,
      version: facts.version,
      managedBy: 'huaqiu-plugin-market',
    })

    if (targetExists) {
      await rename(target, backup)
      movedOld = true
    }
    await rename(stagedSkill, target)
    movedNew = true

    // Verify the final directory and marker.
    const finalFacts = await readSkillDirectory(target, facts.name)
    const marker = await readSkillMarker(target)
    if (finalFacts.name !== facts.name || marker === null || marker.name !== facts.name || marker.version !== facts.version) {
      throw new InstallError('update', 'the installed skill failed final verification')
    }
  } catch (error) {
    if (movedNew) await rm(target, { recursive: true, force: true }).catch(() => undefined)
    if (movedOld) {
      try {
        await rename(backup, target)
      } catch {
        throw new InstallError(
          'update',
          'the update failed and the previous skill could not be restored; the backup directory was preserved',
          backup,
        )
      }
    }
    await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined)
    if (error instanceof InstallError) throw error
    if (error instanceof UnsafeArchiveError) throw new InstallError('extract', error.message)
    throw new InstallError('update', messageOf(error), detailOf(error))
  }
  await rm(backup, { recursive: true, force: true }).catch(() => undefined)
  await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined)
  void existingInstalled
  return {
    enabled: true,
    application: 'applied',
    restartRequired: false,
    warnings: [],
    notices: [],
  }
}

function isOfficialPluginBundle(bundle: BundleInfoLike): boolean {
  return HIDDEN_BUNDLES.has(bundle.name)
    || bundle.official
    || bundle.availability === 'installation'
}

async function removePlugin(
  deps: { home: PluginHome; pluginManager: PluginManagerPort },
  name: string,
  managed: boolean,
): Promise<RemoveResult> {
  const before = (await deps.pluginManager.listBundles()).find((item) => item.name === name)
  if (before === undefined || isOfficialPluginBundle(before)) {
    throw new InstallError('remove', `${name} is an official or unavailable plugin and cannot be removed`)
  }
  if (!before.removable || before.readOnlyReason !== undefined) {
    throw new InstallError(
      'remove',
      `DSH refused to remove ${name}`,
      before.readOnlyReason ?? 'read_only',
    )
  }
  let change: ChangeResultLike
  try {
    change = await deps.pluginManager.removeBundle(name)
  } catch (error) {
    throw new InstallError('remove', messageOf(error), detailOf(error))
  }
  if (change.application === 'failed' || change.application === 'cancelled') {
    throw new InstallError(
      'remove',
      `DSH refused to remove ${name}`,
      change.error === undefined ? undefined : change.error.code,
    )
  }
  const listed = await deps.pluginManager.listBundles()
  const after = listed.find((item) => item.name === name)
  if (after !== undefined && (after.installed || after.enabled || after.availability === 'profile')) {
    throw new InstallError('remove', `DSH reported ${name} still installed after removal`)
  }
  if (managed) await removeAllVersions(deps.home, name).catch(() => undefined)
  return {
    type: 'plugin',
    name,
    removed: true,
    application: change.application,
    restartRequired: change.application === 'restart-required',
  }
}

async function removeSkill(
  deps: { homeRoot: string; installed: InstalledStore; skills?: Pick<SkillCatalog, 'list' | 'directoryOf'> },
  name: string,
  managed: boolean,
): Promise<RemoveResult> {
  if (managed) {
    const target = join(skillsRoot(deps.homeRoot), name)
    const marker = await readSkillMarker(target)
    if (marker === null || marker.name !== name || marker.managedBy !== 'huaqiu-plugin-market') {
      throw new InstallError('remove', `${name} is not owned by the plugin market; refusing to delete it`)
    }
    await rm(target, { recursive: true, force: true })
    if (await exists(target)) throw new InstallError('remove', `${name} could not be removed`)
    return { type: 'skill', name, removed: true }
  }

  if (deps.skills === undefined) {
    throw new InstallError('remove', `${name} is not a marketplace-managed skill`)
  }
  const visible = await deps.skills.list()
  const entry = visible.find((item) => item.name === name)
  if (entry === undefined) throw new InstallError('remove', `${name} is not installed`)
  if (isSystemSkillSource(entry.source)) {
    throw new InstallError('remove', `${name} is an official skill and cannot be removed`)
  }
  const target = entry.directory
  if (target === null || target === '' || !(await exists(join(target, 'SKILL.md')))) {
    throw new InstallError('remove', `${name} has no removable skill directory`)
  }
  await rm(target, { recursive: true, force: true })
  if (await exists(target)) throw new InstallError('remove', `${name} could not be removed`)
  return { type: 'skill', name, removed: true }
}

export function createInstallService(
  options: InstallServiceOptions,
  fetchMetadata: MetadataFetcher,
): InstallService {
  const { home, homeRoot, pluginManager, installed } = options
  void homeRoot

  async function install(request: InstallRequest): Promise<InstallResult> {
    // ── 1. Metadata ────────────────────────────────────────────────────────
    const metadata = await fetchMetadata(request.artifactId, request.version)
    if (metadata.type !== request.type) {
      throw new InstallError('metadata', 'the marketplace answered with a different artifact type')
    }
    if (metadata.version !== request.version) {
      throw new InstallError('metadata', 'the marketplace answered with a different version than requested')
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
        `${metadata.name} supports ${platforms.join(', ')} but this Host runs on ${options.platform}`,
      )
    }

    // ── 3. Download ────────────────────────────────────────────────────────
    const download = await downloadArtifact(
      metadata.artifact.url,
      options.limits.download,
      options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl },
    ).catch((error: unknown) => {
      throw new InstallError('download', messageOf(error), detailOf(error))
    })

    // ── 4. Verify ──────────────────────────────────────────────────────────
    verifyArtifact(download.bytes, metadata)

    // ── 5. Inspect ZIP ─────────────────────────────────────────────────────
    let archive: ZipArchive
    try {
      archive = readZip(download.bytes, options.limits.archive, {
        rootFrom: metadata.type === 'plugin' ? 'package' : 'market',
      })
    } catch (error) {
      throw new InstallError('inspect', messageOf(error), detailOf(error))
    }

    const existingInstalled = await installed.find(metadata.type, metadata.name)

    // ── 6. Dispatch ────────────────────────────────────────────────────────
    const outcome = metadata.type === 'plugin'
      ? await installPlugin(
          { home, pluginManager },
          metadata,
          archive,
          existingInstalled?.version ?? null,
        )
      : await installSkill(
          {
            homeRoot,
            installed,
            ...(options.profileDir === undefined ? {} : { profileDir: options.profileDir }),
            ...(options.skills === undefined ? {} : { skills: options.skills }),
          },
          metadata,
          archive,
          download.bytes,
          existingInstalled === null ? null : { version: existingInstalled.version, installedAt: existingInstalled.installedAt },
        )

    // ── 7. Record only after native installation succeeded ────────────────
    await installed.upsert({
      type: metadata.type,
      name: metadata.name,
      version: metadata.version,
      installedAt: existingInstalled?.installedAt ?? new Date().toISOString(),
      artifactId: metadata.id,
    })

    return {
      type: metadata.type,
      id: metadata.id,
      name: metadata.name,
      version: metadata.version,
      enabled: outcome.enabled,
      application: outcome.application,
      restartRequired: outcome.restartRequired,
      warnings: outcome.warnings,
      notices: outcome.notices,
    }
  }

  async function remove(type: ArtifactType, name: string): Promise<RemoveResult> {
    const entry = await installed.find(type, name)
    const managed = entry !== null
    const result = type === 'plugin'
      ? await removePlugin({ home, pluginManager }, name, managed)
      : await removeSkill(
          { homeRoot, installed, ...(options.skills === undefined ? {} : { skills: options.skills }) },
          name,
          managed,
        )
    if (result.removed && managed) await installed.remove(type, name)
    return result
  }

  return {
    metadata(id, version) {
      return fetchMetadata(id, version)
    },
    install,
    remove,
  }
}

export { hasVersion }
export type { Version }

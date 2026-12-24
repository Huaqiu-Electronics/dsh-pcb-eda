/**
 * Preparing a shareable artifact (plugin or skill) from an installed local copy.
 *
 * The Share workflow packages a distributable artifact; it never uploads a
 * running process, runtime state, or the installation directory wholesale, and
 * it never modifies the local installation.
 *
 * - **Plugins** are walked from the resolved package directory: pruned roots
 *   (`node_modules/`, `.git/`, `.plugin-manager/`), credential files removed by
 *   `selectDistributablePluginFiles`, symlinks escaping the root and
 *   non-regular files refused.
 * - **Skills** are walked from the resolved DSH skill directory (user DSH root,
 *   shared agents root, …): the marketplace ownership marker is excluded, and
 *   the directory is repackaged as `huaqiu-market.json` + `<name>/…`.
 * - Both inject a root `huaqiu-market.json`
 *   (`{schemaVersion: 1, type, name, version}`).
 *
 * The ZIP is built by `createZip` (STORE entries, fixed timestamps) from
 * entries sorted by name, so the same artifact always yields the same bytes.
 *
 * @module @huaqiu/dsh-plugin-market/host/package-service
 */
import { createHash } from 'node:crypto'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import {
  createZip,
  selectDistributablePluginFiles,
  type ArchiveEntry,
  type PluginArchiveEntry,
} from '@huaqiu/dsh-plugin-utils/huaqiu-upload'
import type {
  ArtifactType,
  DisplayNotice,
  MarketCompatibility,
  SharePreview,
  Version,
} from '../shared/contracts'
import { declaredDshRange } from './install-service'
import { isSkillName, readSkillDirectory, SKILL_MARKER_FILENAME } from './skill'
import { skillsRoot } from './store'
import { UnsafeArchiveError } from './zip'

/** Default ceiling on files in one shared artifact. */
export const DEFAULT_MAX_SHARE_FILES = 2_000
/** Default ceiling on the bytes read out of a package directory. */
export const DEFAULT_MAX_SHARE_BYTES = 100 * 1024 * 1024

/** Hidden file name carrying marketplace metadata at the archive root. */
export const MARKET_METADATA_FILENAME = 'huaqiu-market.json'

/**
 * Roots never descended into.
 *
 * `node_modules` is not the package's content, and `.git` / `.plugin-manager`
 * are local state. Everything else — `src/`, `test/`, `docs/`, media, lockfiles
 * — is the publisher's package as they built it, so it ships.
 */
const PRUNED_ANYWHERE: ReadonlySet<string> = new Set(['.git', '.plugin-manager', 'node_modules'])

/** A share that cannot be produced, with a reason the user reads. */
export class ShareError extends Error {
  override readonly name = 'ShareError'
  readonly kind: 'unresolved' | 'invalid-package' | 'invalid-skill' | 'too-large' | 'unsafe' | 'empty'
  /** The artifact kind being packaged; lets the UI name the directory it could not find. */
  readonly artifactType: ArtifactType | undefined
  constructor(kind: ShareError['kind'], message: string, artifactType?: ArtifactType) {
    super(message)
    this.kind = kind
    this.artifactType = artifactType
  }
}

export interface PackageServiceOptions {
  /** Resolve the absolute directory of the installed plugin copy. */
  readonly locatePlugin: (name: string) => Promise<string | undefined>
  /**
   * Resolve the directory of a skill DSH can see (user DSH root, shared
   * agents root, project roots). Defaults to `<homeRoot>/skills/<name>`.
   */
  readonly locateSkill?: (name: string) => Promise<string | null | undefined>
  /** The resolved DSH home root (the managed skill root is `<homeRoot>/skills`). */
  readonly homeRoot: string
  readonly maxFiles?: number
  readonly maxBytes?: number
}

/** Everything the submission step needs, none of it renderer-visible. */
export interface PreparedShare {
  readonly type: ArtifactType
  readonly name: string
  readonly version: Version
  /** Plugin `package.json` or skill frontmatter, as submitted with the artifact. */
  readonly manifest: Readonly<Record<string, unknown>>
  readonly compatibility: MarketCompatibility
  /** Absolute source directory; never leaves the Host. */
  readonly sourceDir: string
  readonly entries: readonly ArchiveEntry[]
  readonly archive: Uint8Array
  readonly preview: SharePreview
}

export interface PackageService {
  prepare(type: ArtifactType, name: string, version: Version): Promise<PreparedShare>
}

/** `sha512-<base64>` is what npm shows; the marketplace wants lowercase hex. */
export function sha512Hex(bytes: Uint8Array): string {
  return createHash('sha512').update(bytes).digest('hex')
}

/** Deterministic artifact filename: `<name>-<version>.zip`, scope flattened. */
export function artifactFilename(name: string, version: Version): string {
  const flattened = name.replace(/^@/, '').replace(/\//g, '-')
  return `${flattened}-${version}.zip`
}

interface WalkedFile {
  /** Path relative to the walk root (POSIX). */
  readonly path: string
  readonly data: Uint8Array
}

interface WalkResult {
  readonly files: WalkedFile[]
  readonly excluded: string[]
  readonly warnings: string[]
  readonly notices: DisplayNotice[]
  readonly bytes: number
}

async function walkDirectory(
  root: string,
  limits: { maxFiles: number; maxBytes: number },
  skipTopLevel?: ReadonlySet<string>,
): Promise<WalkResult> {
  const base = resolve(root)
  const files: WalkedFile[] = []
  const excluded: string[] = []
  const warnings: string[] = []
  const notices: DisplayNotice[] = []
  let bytes = 0

  const visit = async (directory: string, prefix: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries.sort((left, right) => (left.name < right.name ? -1 : 1))) {
      const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      const absolute = join(directory, entry.name)
      if (prefix === '' && skipTopLevel?.has(entry.name) === true) {
        excluded.push(relative)
        continue
      }
      if (entry.isDirectory()) {
        if (PRUNED_ANYWHERE.has(entry.name)) {
          excluded.push(`${relative}/`)
          const reason = 'local state and dependencies are not part of the distributable artifact'
          warnings.push(`${relative}/ was skipped: ${reason}`)
          notices.push({
            code: 'notice.skippedLocalState',
            text: `${relative}/ was skipped: ${reason}`,
            params: { path: `${relative}/` },
          })
          continue
        }
        await visit(absolute, relative)
        continue
      }
      if (entry.isSymbolicLink()) {
        // A link that leaves the package would put a file from elsewhere into
        // the artifact under this package's name, so it is refused.
        const target = await realpath(absolute).catch(() => null)
        if (target === null) {
          excluded.push(relative)
          warnings.push(`${relative} was skipped: it is a broken symbolic link`)
          notices.push({
            code: 'notice.brokenSymlink',
            text: `${relative} was skipped: it is a broken symbolic link`,
            params: { path: relative },
          })
          continue
        }
        if (target !== base && !target.startsWith(`${base}${sep}`)) {
          throw new UnsafeArchiveError(`${relative} is a symbolic link that resolves outside the package directory`)
        }
        const info = await stat(target)
        if (!info.isFile()) {
          throw new UnsafeArchiveError(`${relative} is a symbolic link to a non-file entry`)
        }
        bytes += info.size
        if (bytes > limits.maxBytes) throw new ShareError('too-large', 'the package exceeds the artifact size limit')
        if (files.length >= limits.maxFiles) {
          throw new ShareError('too-large', `the package has more than ${limits.maxFiles} files`)
        }
        files.push({ path: relative, data: new Uint8Array(await readFile(target)) })
        continue
      }
      if (!entry.isFile()) {
        throw new UnsafeArchiveError(`${relative} is not a regular file`)
      }
      const info = await stat(absolute)
      bytes += info.size
      if (bytes > limits.maxBytes) throw new ShareError('too-large', 'the package exceeds the artifact size limit')
      if (files.length >= limits.maxFiles) {
        throw new ShareError('too-large', `the package has more than ${limits.maxFiles} files`)
      }
      files.push({ path: relative, data: new Uint8Array(await readFile(absolute)) })
    }
  }

  await visit(base, '')
  return { files, excluded, warnings, notices, bytes }
}

function assertDistributablePlugin(manifest: Readonly<Record<string, unknown>>, name: string): string {
  const declaredName = manifest.name
  if (typeof declaredName !== 'string' || declaredName === '') {
    throw new ShareError('invalid-package', 'the resolved package has no name in its package.json')
  }
  if (declaredName !== name) {
    throw new ShareError(
      'invalid-package',
      `the resolved package calls itself ${declaredName}, not ${name}; refusing to share a mismatched package`,
    )
  }
  const dsh = manifest.dsh
  if (typeof dsh !== 'object' || dsh === null) {
    throw new ShareError('invalid-package', 'the resolved package declares no DSH bundle metadata')
  }
  const bundle = (dsh as { bundle?: unknown }).bundle
  if (typeof bundle !== 'object' || bundle === null) {
    throw new ShareError('invalid-package', 'the resolved package declares no DSH bundle patch')
  }
  const patch = (bundle as { patch?: unknown }).patch
  if (typeof patch !== 'string' || patch.trim() === '') {
    throw new ShareError('invalid-package', 'the resolved package declares no DSH bundle patch file')
  }
  return patch.replace(/^\.\//, '')
}

async function readManifestAt(dir: string, name: string): Promise<Record<string, unknown>> {
  const text = await readFile(join(dir, 'package.json'), 'utf8').catch(() => undefined)
  if (text === undefined) throw new ShareError('invalid-package', `${name} has no package.json at its root`)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new ShareError('invalid-package', `${name} has a package.json that is not valid JSON`)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ShareError('invalid-package', `${name} has a package.json that is not a JSON object`)
  }
  return parsed as Record<string, unknown>
}

function sortedEntries(entries: readonly ArchiveEntry[]): ArchiveEntry[] {
  return [...entries].sort((left, right) => (left.name < right.name ? -1 : 1))
}

function marketMetadata(type: ArtifactType, name: string, version: Version): Record<string, unknown> {
  return { schemaVersion: 1, type, name, version }
}

function finish(
  type: ArtifactType,
  name: string,
  version: Version,
  entries: ArchiveEntry[],
  excluded: string[],
  warnings: string[],
  notices: DisplayNotice[],
): { entries: ArchiveEntry[]; archive: Uint8Array; preview: SharePreview } {
  const sorted = sortedEntries(entries)
  const archive = createZip(sorted)
  const preview: SharePreview = {
    type,
    name,
    version,
    fileCount: sorted.length,
    byteSize: archive.byteLength,
    sha512: sha512Hex(archive),
    files: sorted.map((entry) => entry.name),
    excluded: [...excluded].sort(),
    warnings,
    notices,
    market: marketMetadata(type, name, version),
  }
  return { entries: sorted, archive, preview }
}

export function createPackageService(options: PackageServiceOptions): PackageService {
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_SHARE_FILES
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_SHARE_BYTES

  async function preparePlugin(name: string, version: Version): Promise<PreparedShare> {
    const packageDir = await options.locatePlugin(name)
    if (packageDir === undefined) {
      throw new ShareError(
        'unresolved',
        `DSH could not resolve a directory for ${name}, so there is nothing to package`,
      )
    }
    const info = await stat(packageDir).catch(() => null)
    if (info === null || !info.isDirectory()) {
      throw new ShareError('unresolved', `${name} resolves to a path that is not a directory`)
    }
    const manifest = await readManifestAt(packageDir, name)
    const patchPath = assertDistributablePlugin(manifest, name)
    const declaredVersion = manifest.version
    if (typeof declaredVersion === 'string' && declaredVersion !== version) {
      throw new ShareError(
        'invalid-package',
        `${name} declares version ${declaredVersion} but is installed as ${version}`,
      )
    }

    const walked = await walkDirectory(packageDir, { maxFiles, maxBytes })
    if (walked.files.length === 0) throw new ShareError('empty', `${name} has no files to package`)

    const candidates: PluginArchiveEntry[] = walked.files.map((file) => ({ path: file.path, data: file.data }))
    const selected = selectDistributablePluginFiles(candidates)
    if (selected.length === 0) {
      throw new ShareError(
        'empty',
        `${name} has no distributable files; every file in the package is a dependency or local state`,
      )
    }
    const byName = new Map(selected.map((entry) => [entry.name, entry]))
    if (!byName.has(patchPath)) {
      throw new ShareError(
        'invalid-package',
        `${name} declares its bundle patch as ${patchPath}, but that file is neither present nor distributable`,
      )
    }

    const selectedNames = new Set(selected.map((entry) => entry.name))
    // An existing root huaqiu-market.json is replaced by the injected one.
    const existingMarket = selected.some((entry) => entry.name === MARKET_METADATA_FILENAME)
    const kept = selected.filter((entry) => entry.name !== MARKET_METADATA_FILENAME)
    const metadataEntry: ArchiveEntry = {
      name: MARKET_METADATA_FILENAME,
      data: `${JSON.stringify(marketMetadata('plugin', name, version), null, 2)}\n`,
    }
    const excluded = [
      ...walked.excluded,
      ...candidates.map((file) => file.path).filter((path) => !selectedNames.has(path)),
      ...(existingMarket ? [MARKET_METADATA_FILENAME] : []),
    ]
    const finished = finish('plugin', name, version, [metadataEntry, ...kept], excluded, [...walked.warnings], walked.notices)
    return {
      type: 'plugin',
      name,
      version,
      manifest,
      compatibility: declaredCompatibility(manifest),
      sourceDir: packageDir,
      entries: finished.entries,
      archive: finished.archive,
      preview: finished.preview,
    }
  }

  async function prepareSkill(name: string, version: Version): Promise<PreparedShare> {
    if (!isSkillName(name)) throw new ShareError('invalid-skill', `${name} is not a valid skill name`)
    const skillDir = options.locateSkill === undefined
      ? join(skillsRoot(options.homeRoot), name)
      : await options.locateSkill(name)
    if (skillDir === undefined || skillDir === null) {
      throw new ShareError('unresolved', `DSH could not resolve a shareable skill directory for ${name}`)
    }
    const info = await stat(skillDir).catch(() => null)
    if (info === null || !info.isDirectory()) {
      throw new ShareError('unresolved', `${name} is not present under a shareable skill directory`)
    }
    let facts
    try {
      facts = await readSkillDirectory(skillDir, name)
    } catch (error) {
      throw new ShareError(
        'invalid-skill',
        error instanceof Error ? error.message : 'the skill directory has no valid SKILL.md',
      )
    }

    // Exclude the marketplace ownership marker from the distributed bytes.
    const walked = await walkDirectory(skillDir, { maxFiles, maxBytes }, new Set([SKILL_MARKER_FILENAME]))
    if (walked.files.length === 0) {
      throw new ShareError('empty', `${name} has no files to package`)
    }
    if (!walked.files.some((file) => file.path === 'SKILL.md')) {
      throw new ShareError('invalid-skill', `${name} does not contain SKILL.md at its root`)
    }
    const metadataEntry: ArchiveEntry = {
      name: MARKET_METADATA_FILENAME,
      data: `${JSON.stringify(marketMetadata('skill', name, version), null, 2)}\n`,
    }
    const skillEntries: ArchiveEntry[] = walked.files.map((file) => ({
      name: `${name}/${file.path}`,
      data: file.data,
    }))
    const warnings = [...walked.warnings]
    const notices = [...walked.notices]
    if (walked.excluded.includes(SKILL_MARKER_FILENAME)) {
      notices.push({
        code: 'notice.excludedMarker',
        text: `${SKILL_MARKER_FILENAME} was excluded: it is marketplace ownership metadata, not skill content`,
        params: { path: SKILL_MARKER_FILENAME },
      })
    }
    const finished = finish('skill', name, version, [metadataEntry, ...skillEntries], walked.excluded, warnings, notices)
    const manifest: Record<string, unknown> = { ...facts.frontmatter, directory: name }
    return {
      type: 'skill',
      name,
      version,
      manifest,
      compatibility: {},
      sourceDir: skillDir,
      entries: finished.entries,
      archive: finished.archive,
      preview: finished.preview,
    }
  }

  return {
    async prepare(type, name, version) {
      try {
        return type === 'plugin' ? await preparePlugin(name, version) : await prepareSkill(name, version)
      } catch (error) {
        if (error instanceof ShareError && error.artifactType === undefined) {
          throw new ShareError(error.kind, error.message, type)
        }
        throw error
      }
    },
  }
}

function declaredCompatibility(manifest: Readonly<Record<string, unknown>>): MarketCompatibility {
  const dsh = declaredDshRange(manifest)
  return dsh === undefined ? {} : { dsh }
}

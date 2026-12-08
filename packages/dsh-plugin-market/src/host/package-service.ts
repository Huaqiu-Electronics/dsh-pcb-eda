/**
 * Preparing a shareable artifact from an *installed* plugin.
 *
 * The Share workflow packages a distributable artifact. It does not upload a
 * running process, runtime state, or the installation directory wholesale
 * (spec §8). Two passes enforce that:
 *
 * 1. **The walk** visits the package directory DSH resolved for the bundle,
 *    prunes only `node_modules/`, `.git/` and `.plugin-manager/`, follows a
 *    symlink only when it resolves inside the package root, and refuses anything
 *    that is not a regular file.
 * 2. **The policy** (`selectDistributablePluginFiles` from
 *    `@huaqiu/dsh-plugin-utils/huaqiu-upload`) ships the package as it is, minus
 *    credential files. It is shared with the plugin-update tooling rather than
 *    re-implemented here.
 *
 * The ZIP is built by `createZip`, which writes STORE entries with fixed
 * timestamps in the order given — so sorting the entries makes the archive
 * byte-for-byte reproducible and its digest stable.
 *
 * @module @huaqiu/dsh-plugin-market/host/package-service
 */
import { createHash } from 'node:crypto'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import {
  createZip,
  selectDistributablePluginFiles,
  uploadArchive,
  type ArchiveEntry,
  type PluginArchiveEntry,
} from '@huaqiu/dsh-plugin-utils/huaqiu-upload'
import type { SharePreview, Version } from '../shared/contracts'
import { UnsafeArchiveError } from './zip'

/** Default ceiling on files in one shared artifact. */
export const DEFAULT_MAX_SHARE_FILES = 2_000
/** Default ceiling on the bytes read out of a package directory. */
export const DEFAULT_MAX_SHARE_BYTES = 100 * 1024 * 1024

/**
 * Roots never descended into.
 *
 * Only three: `node_modules` is not the package's content, and `.git` /
 * `.plugin-manager` are local state. Everything else — `src/`, `test/`, `docs/`,
 * media, lockfiles — is the publisher's package as they built it, so it ships
 * (see `isDistributablePluginFile`). Pruning here keeps the walk cheap and makes
 * the preview say *why* something is missing instead of dropping it silently.
 */
const PRUNED_ROOTS: ReadonlyMap<string, string> = new Map([
  ['node_modules', 'installed dependencies are resolved by DSH, not shipped in the artifact'],
])

const PRUNED_ANYWHERE: ReadonlySet<string> = new Set(['.git', '.plugin-manager', 'node_modules'])

/** A share that cannot be produced, with a reason the user reads. */
export class ShareError extends Error {
  override readonly name = 'ShareError'
  readonly kind: 'unresolved' | 'invalid-package' | 'too-large' | 'unsafe' | 'empty'
  constructor(kind: ShareError['kind'], message: string) {
    super(message)
    this.kind = kind
  }
}

/** Upload transport; injectable so tests never touch the network. */
export interface UploadPort {
  (bytes: Uint8Array, filename: string, signal?: AbortSignal): Promise<{ readonly url: string }>
}

export interface PackageServiceOptions {
  /** Resolve the absolute package directory DSH uses for this bundle. */
  readonly locatePackage: (name: string) => Promise<string | undefined>
  /** Upload transport; defaults to the shared Datastream utility. */
  readonly upload?: UploadPort
  /** Injectable `fetch` for the default transport, so a test can inspect the request. */
  readonly uploadFetch?: typeof fetch
  readonly maxFiles?: number
  readonly maxBytes?: number
}

/** Everything the submission step needs, none of it renderer-visible. */
export interface PreparedShare {
  readonly name: string
  readonly version: Version
  /** The package's own `package.json`, as submitted with the artifact. */
  readonly manifest: Readonly<Record<string, unknown>>
  /** Absolute package directory; never leaves the Host. */
  readonly packageDir: string
  readonly entries: readonly ArchiveEntry[]
  readonly archive: Uint8Array
  readonly preview: SharePreview
}

export interface PackageService {
  /**
   * Resolve, walk, filter, zip and digest one installed plugin.
   *
   * @throws ShareError when the plugin is not a distributable package, exceeds
   *   a limit, or contains something that must not be shipped.
   */
  prepare(name: string, version: Version): Promise<PreparedShare>
  /** Upload a prepared archive through Datastream. */
  upload(prepared: PreparedShare, signal?: AbortSignal): Promise<{ readonly url: string }>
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
  readonly path: string
  readonly data: Uint8Array
}

interface WalkResult {
  readonly files: WalkedFile[]
  readonly excluded: string[]
  readonly warnings: string[]
  readonly bytes: number
}

async function walkPackage(
  root: string,
  limits: { maxFiles: number; maxBytes: number },
): Promise<WalkResult> {
  const base = resolve(root)
  const files: WalkedFile[] = []
  const excluded: string[] = []
  const warnings: string[] = []
  let bytes = 0

  const visit = async (directory: string, prefix: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries.sort((left, right) => (left.name < right.name ? -1 : 1))) {
      const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      const absolute = join(directory, entry.name)
      if (entry.isDirectory()) {
        const pruned = PRUNED_ANYWHERE.has(entry.name)
          ? 'local state and dependencies are not part of the distributable artifact'
          : PRUNED_ROOTS.get(entry.name)
        if (pruned !== undefined) {
          excluded.push(`${relative}/`)
          warnings.push(`${relative}/ was skipped: ${pruned}`)
          continue
        }
        await visit(absolute, relative)
        continue
      }
      if (entry.isSymbolicLink()) {
        // A link that leaves the package would put a file from elsewhere into
        // the artifact under this package's name, so it is refused rather than
        // silently followed or silently dropped.
        const target = await realpath(absolute).catch(() => null)
        if (target === null) {
          excluded.push(relative)
          warnings.push(`${relative} was skipped: it is a broken symbolic link`)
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
  return { files, excluded, warnings, bytes }
}

/**
 * Read one package's manifest and confirm it is a distributable DSH plugin.
 *
 * A resolved runtime directory is not necessarily the published package: a
 * development checkout resolves to a source tree with no built output, and a
 * package without a bundle patch is not a plugin at all. Both are refused here
 * with a sentence the Share panel can show.
 */
function assertDistributable(manifest: Readonly<Record<string, unknown>>, name: string): string {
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

/**
 * Read a package's manifest from disk before selection.
 *
 * Selection needs `main`/`exports`/`dsh.*` to know whether `src/` is publisher
 * source or the runtime, and a package without a readable manifest cannot be
 * distributed at all — so this fails early with a sentence the panel can show.
 */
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

/**
 * Build the packaging service.
 *
 * @param options - package resolution, upload transport and size bounds.
 */
export function createPackageService(options: PackageServiceOptions): PackageService {
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_SHARE_FILES
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_SHARE_BYTES
  const upload: UploadPort = options.upload
    ?? (async (bytes, filename, signal) => {
      // The shared Datastream utility owns transport: it refuses ZIP-slip entry
      // names, requires both HTTP success *and* business code 200000, and never
      // treats an HTTP 200 alone as success.
      //
      // `uploadArchive`, not `uploadZip`: the bytes are already the finished
      // artifact, and the digest and size the submission declares were computed
      // from exactly them. Wrapping them in a second ZIP — `uploadZip([{ name:
      // filename, data: bytes }])` — uploads a zip *containing* a zip, whose
      // length and digest match nothing the marketplace was told to expect, so
      // every share was refused with "the artifact size does not match the
      // submission".
      const result = await uploadArchive(bytes, {
        filename,
        contentType: 'application/zip',
        ...(options.uploadFetch === undefined ? {} : { fetchImpl: options.uploadFetch }),
        ...(signal === undefined ? {} : { signal }),
      })
      return { url: result.url }
    })

  async function prepareFor(name: string, version: Version): Promise<PreparedShare> {
    const packageDir = await options.locatePackage(name)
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

    // Read the manifest first: a package without one cannot be distributed at
    // all, and refusing before a 100 MB walk is a better error.
    const manifest = await readManifestAt(packageDir, name)
    const patchPath = assertDistributable(manifest, name)

    const walked = await walkPackage(packageDir, { maxFiles, maxBytes })
    if (walked.files.length === 0) {
      throw new ShareError('empty', `${name} has no files to package`)
    }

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
    const declaredVersion = manifest.version
    if (typeof declaredVersion === 'string' && declaredVersion !== version) {
      throw new ShareError(
        'invalid-package',
        `${name} declares version ${declaredVersion} but is installed as ${version}`,
      )
    }

    // Sorted by entry name: `createZip` preserves the given order and stamps a
    // fixed 1980-01-01 timestamp, so the same package always yields the same bytes.
    const entries = [...selected].sort((left, right) => (left.name < right.name ? -1 : 1))
    const archive = createZip(entries)
    const sha512 = sha512Hex(archive)

    const selectedNames = new Set(entries.map((entry) => entry.name))
    const excluded = [
      ...walked.excluded,
      ...candidates.map((file) => file.path).filter((path) => !selectedNames.has(path)),
    ].sort()
    const warnings = [...walked.warnings]

    const preview: SharePreview = {
      name,
      version,
      fileCount: entries.length,
      byteSize: archive.byteLength,
      sha512,
      files: entries.map((entry) => entry.name),
      excluded,
      warnings,
    }

    return {
      name,
      version,
      manifest,
      packageDir,
      entries,
      archive,
      preview,
    }
  }

  return {
    prepare: prepareFor,
    async upload(prepared, signal) {
      return upload(prepared.archive, artifactFilename(prepared.name, prepared.version), signal)
    },
  }
}

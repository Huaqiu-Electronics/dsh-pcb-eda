/**
 * Plugin home: where the marketplace plugin keeps its local state.
 *
 * ```
 * <DSH_HOME>/plugin-market/
 *   installed.json             marketplace-managed artifacts
 *   pending-submissions.json   uploads that have not become submissions yet
 *   packages/<encoded>/<ver>/  verified extracted plugin artifacts (native cache)
 *   staging/<uuid>/            staging for extraction and atomic skill updates
 *   downloads/                 transient download buffer (bounded)
 * ```
 *
 * Skills live under `<DSH_HOME>/skills/<skill-name>/`; this plugin owns such a
 * directory only when it contains the marketplace ownership marker.
 *
 * @module @huaqiu/dsh-plugin-market/host/store
 */
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface PluginHome {
  readonly root: string
  readonly packages: string
  readonly staging: string
  readonly downloads: string
  readonly installedFile: string
  readonly pendingFile: string
}

/** Read `<ctx>.profileContext.home`, falling back to `DSH_HOME` then `~/.dsh`. */
export function resolveHome(
  profileContext: { readonly home?: unknown } | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const fromContext = profileContext?.home
  if (typeof fromContext === 'string' && fromContext.trim() !== '') return fromContext
  const fromEnv = env.DSH_HOME?.trim()
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv
  return join(homedir(), '.dsh')
}

/** The plugin's own directory tree under a resolved DSH home. */
export function pluginHome(home: string): PluginHome {
  const root = join(home, 'plugin-market')
  return {
    root,
    packages: join(root, 'packages'),
    staging: join(root, 'staging'),
    downloads: join(root, 'downloads'),
    installedFile: join(root, 'installed.json'),
    pendingFile: join(root, 'pending-submissions.json'),
  }
}

/** The marketplace plugin's managed skill root inside a DSH home. */
export function skillsRoot(home: string): string {
  return join(home, 'skills')
}

/**
 * Filesystem-safe directory name for a package. `@scope/name` becomes
 * `scope__name`; never contains a path separator.
 */
export function encodePackageName(name: string): string {
  const cleaned = name.replace(/^@/, '').replace(/\//g, '__')
  if (!/^[a-z0-9][a-z0-9._~-]*(?:__[a-z0-9][a-z0-9._~-]*)?$/i.test(cleaned)) {
    throw new Error(`plugin-market: refusing an unusable package name: ${JSON.stringify(name)}`)
  }
  return cleaned
}

export function versionDir(home: PluginHome, name: string, version: string): string {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`plugin-market: refusing an unusable version: ${JSON.stringify(version)}`)
  }
  return join(home.packages, encodePackageName(name), version)
}

/** Make sure the store exists; safe to call on every request. */
export async function ensurePluginHome(home: PluginHome): Promise<void> {
  await mkdir(home.packages, { recursive: true })
  await mkdir(home.staging, { recursive: true })
  await mkdir(home.downloads, { recursive: true })
}

/** Every version directory currently stored for a package. */
export async function storedVersions(home: PluginHome, name: string): Promise<string[]> {
  try {
    const entries = await readdir(join(home.packages, encodePackageName(name)), { withFileTypes: true })
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  } catch {
    return []
  }
}

/** Whether this process already extracted this exact plugin artifact. */
export async function hasVersion(home: PluginHome, name: string, version: string): Promise<boolean> {
  try {
    const info = await stat(join(versionDir(home, name, version), 'package.json'))
    return info.isFile()
  } catch {
    return false
  }
}

export interface CommitResult {
  readonly directory: string
  readonly alreadyPresent: boolean
}

/**
 * Move a validated staging directory into its immutable slot. When the slot
 * already exists the staging copy is discarded and the existing artifact is
 * reused.
 */
export async function commitVersion(
  home: PluginHome,
  name: string,
  version: string,
  stagingDir: string,
): Promise<CommitResult> {
  const target = versionDir(home, name, version)
  if (await hasVersion(home, name, version)) {
    await rm(stagingDir, { recursive: true, force: true })
    return { directory: target, alreadyPresent: true }
  }
  await mkdir(join(target, '..'), { recursive: true })
  await rename(stagingDir, target)
  return { directory: target, alreadyPresent: false }
}

export async function removeVersion(home: PluginHome, name: string, version: string): Promise<void> {
  await rm(versionDir(home, name, version), { recursive: true, force: true })
}

export async function removeAllVersions(home: PluginHome, name: string): Promise<void> {
  await rm(join(home.packages, encodePackageName(name)), { recursive: true, force: true })
}

export async function discardStaging(stagingDir: string): Promise<void> {
  await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
}

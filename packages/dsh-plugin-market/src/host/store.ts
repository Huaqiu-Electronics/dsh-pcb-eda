/**
 * Plugin home: where downloaded artifacts live on this machine.
 *
 * Layout, all under the DSH home (never inside an installed plugin, never in the
 * system temp directory):
 *
 * ```
 * <DSH_HOME>/plugin-market/
 *   packages/<encoded-name>/<version>/   immutable extracted artifacts
 *   staging/<uuid>/                     an extraction in progress
 *   pending-submissions.json            artifacts uploaded but not yet submitted
 * ```
 *
 * The version directory is the *artifact*, not the installation: DSH registers
 * it through its own lifecycle and the profile's dependency stays the source of
 * truth for what is installed. Deleting a version directory therefore only
 * removes a cached artifact, which is why uninstall is allowed to do it.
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
  readonly pendingFile: string
}

/** Read `<ctx>.profileContext.home`, falling back to `DSH_HOME` then `~/.dsh`. */
export function resolveHome(profileContext: { readonly home?: unknown } | undefined, env: NodeJS.ProcessEnv = process.env): string {
  const fromContext = profileContext?.home
  if (typeof fromContext === 'string' && fromContext.trim() !== '') return fromContext
  const fromEnv = env.DSH_HOME?.trim()
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv
  return join(homedir(), '.dsh')
}

/** The plugin's own directory tree. */
export function pluginHome(home: string): PluginHome {
  const root = join(home, 'plugin-market')
  return {
    root,
    packages: join(root, 'packages'),
    staging: join(root, 'staging'),
    pendingFile: join(root, 'pending-submissions.json'),
  }
}

/**
 * Filesystem-safe directory name for a package.
 *
 * `@scope/name` becomes `scope__name`; the encoding is reversible by inspection
 * and never contains a path separator, so a package name cannot move the store
 * directory somewhere else.
 */
export function encodePackageName(name: string): string {
  const cleaned = name.replace(/^@/, '').replace(/\//g, '__')
  if (!/^[a-z0-9][a-z0-9._~-]*(?:__[a-z0-9][a-z0-9._~-]*)?$/i.test(cleaned)) {
    throw new Error(`plugin-market: refusing an unusable package name: ${JSON.stringify(name)}`)
  }
  return cleaned
}

/** `packages/<name>/<version>` — the immutable artifact location. */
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

/** Whether this process already extracted this exact artifact. */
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
 * Move a validated staging directory into its immutable slot.
 *
 * `rename` within one filesystem is atomic: a half-copied version can never be
 * observed. When the slot already exists the staging copy is discarded and the
 * existing artifact is reused — installing the same approved version twice is a
 * no-op, not an error.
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

/** Remove one stored artifact; a missing directory is not an error. */
export async function removeVersion(home: PluginHome, name: string, version: string): Promise<void> {
  await rm(versionDir(home, name, version), { recursive: true, force: true })
}

/** Remove every stored artifact of a package. */
export async function removeAllVersions(home: PluginHome, name: string): Promise<void> {
  await rm(join(home.packages, encodePackageName(name)), { recursive: true, force: true })
}

/** Best-effort staging cleanup; never throws. */
export async function discardStaging(stagingDir: string): Promise<void> {
  await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
}

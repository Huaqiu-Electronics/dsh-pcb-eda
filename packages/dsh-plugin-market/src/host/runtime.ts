/**
 * Runtime facts this plugin reports and checks against.
 *
 * Two versions matter and they are not the same number:
 *
 * - the **DSH runtime version**, which plugins declare in `engines.dsh` and the
 *   marketplace records as `compatibility.dsh`;
 * - the **Plugin Manager version** (this package), which a plugin may pin with
 *   `compatibility.minManagerVersion`.
 *
 * The DSH version is resolved the same way `@huaqiu/dsh-huaqiu-about` resolves
 * it — walk up from the CLI entry for an installed `@deepseek-ai/dsh`, accept a
 * workspace checkout that calls itself that, then fall back to the environment.
 * A missing version is reported as `null` and never guessed: a compatibility
 * check against an invented version is worse than one that says "unknown".
 *
 * @module @huaqiu/dsh-plugin-market/host/runtime
 */
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'

const DSH_PACKAGE_REL = join('node_modules', '@deepseek-ai', 'dsh', 'package.json')

function readVersion(packageJsonPath: string): string | null {
  try {
    const manifest = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as { name?: unknown; version?: unknown }
    return typeof manifest.version === 'string' && manifest.version !== '' ? manifest.version : null
  } catch {
    return null
  }
}

function readDshVersion(packageJsonPath: string): string | null {
  try {
    const manifest = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as { name?: unknown; version?: unknown }
    if (manifest.name !== '@deepseek-ai/dsh') return null
    return typeof manifest.version === 'string' && manifest.version !== '' ? manifest.version : null
  } catch {
    return null
  }
}

/** Walk up from `start` looking for the DSH package manifest. */
export function findDshVersionFrom(start: string): string | null {
  let directory = start
  for (let depth = 0; depth < 12; depth += 1) {
    const installed = readVersion(join(directory, DSH_PACKAGE_REL))
    if (installed !== null) return installed
    const workspace = readDshVersion(join(directory, 'package.json'))
    if (workspace !== null) return workspace
    const parent = dirname(directory)
    if (parent === directory) break
    directory = parent
  }
  return null
}

/** The running DSH version, or null when it cannot be established. */
export function resolveDshVersion(env: NodeJS.ProcessEnv = process.env): string | null {
  const entry = typeof process.argv[1] === 'string' ? process.argv[1] : null
  if (entry !== null && entry !== '') {
    const found = findDshVersionFrom(dirname(resolve(entry)))
    if (found !== null) return found
  }
  try {
    const manifestPath = createRequire(import.meta.url).resolve('@deepseek-ai/dsh/package.json')
    if (existsSync(manifestPath)) {
      const version = readVersion(manifestPath)
      if (version !== null) return version
    }
  } catch {
    // Fall through to the environment.
  }
  const fromEnv = env.DSH_CLIENT_VERSION ?? env.DSH_VERSION
  return fromEnv !== undefined && fromEnv !== '' ? fromEnv : null
}

let cachedManagerVersion: string | null | undefined

/**
 * This package's own version.
 *
 * Read from the shipped `package.json` rather than a constant: a version in
 * code drifts from the manifest the moment someone bumps it, and the drift
 * would silently change which plugins declare themselves installable.
 */
export function resolveManagerVersion(): string | null {
  if (cachedManagerVersion !== undefined) return cachedManagerVersion
  try {
    const manifestPath = createRequire(import.meta.url).resolve('@huaqiu/dsh-plugin-market/package.json')
    cachedManagerVersion = readVersion(manifestPath)
  } catch {
    // A bundled build may not resolve its own package by name; try relative.
    try {
      const manifestPath = createRequire(import.meta.url)('../package.json') as string
      cachedManagerVersion = readVersion(manifestPath)
    } catch {
      cachedManagerVersion = null
    }
  }
  return cachedManagerVersion ?? null
}

/** Reset the memoized version; tests only. */
export function __resetManagerVersionCache(): void {
  cachedManagerVersion = undefined
}

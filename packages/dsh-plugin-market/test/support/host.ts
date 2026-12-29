/**
 * Test doubles for the Host boundary.
 *
 * The installer and the lifecycle talk to DSH through narrow ports, so the
 * tests drive the real filesystem (a temp directory) and replace only the
 * process that owns the profile.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  BundleInfoLike,
  ChangeResultLike,
  PluginInfoLike,
  PluginManagerPort,
} from '../../src/host/install-service'
import { createInstalledStore, type InstalledStore } from '../../src/host/installed-store'
import { createPendingStore, type PendingStore } from '../../src/host/pending'
import { pluginHome, type PluginHome } from '../../src/host/store'

export interface TestHome {
  /** The resolved DSH home root (parent of `skills/` and `plugin-market/`). */
  readonly root: string
  readonly home: PluginHome
  readonly installed: InstalledStore
  readonly pending: PendingStore
  cleanup(): Promise<void>
}

export async function createTestHome(): Promise<TestHome> {
  const root = await mkdtemp(join(tmpdir(), 'hqpm-test-'))
  const home = pluginHome(root)
  return {
    root,
    home,
    installed: createInstalledStore(home.installedFile),
    pending: createPendingStore(home.pendingFile),
    cleanup: () => rm(root, { recursive: true, force: true }),
  }
}

export interface FakeManager extends PluginManagerPort {
  readonly installed: Map<string, BundleInfoLike>
  readonly plugins: Map<string, PluginInfoLike>
  readonly calls: string[]
  failInstall(message: string | null): void
  /** Answer a matching install spec with a fixed result instead of registering it. */
  failInstallFor(pattern: RegExp, result: ChangeResultLike): void
  /** Refuse to install a package the profile already depends on, as DSH does while HMR is active. */
  setHmrMode(enabled: boolean): void
  failEnable(message: string | null): void
  failPluginEnable(message: string | null): void
  /** Force the next row-level change outcome (overridden, restart-required, …). */
  setPluginEnableResult(result: ChangeResultLike | null): void
}

/** One runtime plugin entry as the fake manager lists it. */
export function pluginInfoOf(
  entryId: string,
  moduleName: string,
  extra: Partial<PluginInfoLike> = {},
): PluginInfoLike {
  return {
    entryId,
    moduleName,
    enabled: true,
    patchId: entryId.replace(/^include:/, ''),
    ...extra,
  }
}

function bundleOf(name: string, version: string, extra: Partial<BundleInfoLike> = {}): BundleInfoLike {
  return {
    name,
    official: false,
    availability: 'profile',
    installed: true,
    enabled: true,
    removable: true,
    version,
    source: `file:/tmp/${name}`,
    rows: [],
    ...extra,
  }
}

/**
 * A manager that behaves like the real one for the cases this plugin cares
 * about: a local-path install reads the package's own version, registers the
 * bundle and selects it.
 */
export function fakePluginManager(
  initial: readonly BundleInfoLike[] = [],
  initialPlugins: readonly PluginInfoLike[] = [],
): FakeManager {
  const installed = new Map(initial.map((bundle) => [bundle.name, bundle]))
  const plugins = new Map(initialPlugins.map((plugin) => [plugin.entryId, plugin]))
  const calls: string[] = []
  let installFailure: string | null = null
  let conditionalFailure: { readonly pattern: RegExp; readonly result: ChangeResultLike } | null = null
  let hmrMode = false
  let enableFailure: string | null = null
  let pluginEnableFailure: string | null = null
  let pluginEnableResult: ChangeResultLike | null = null

  return {
    installed,
    plugins,
    calls,
    failInstall(message) {
      installFailure = message
    },
    failInstallFor(pattern, result) {
      conditionalFailure = { pattern, result }
    },
    setHmrMode(enabled) {
      hmrMode = enabled
    },
    failEnable(message) {
      enableFailure = message
    },
    failPluginEnable(message) {
      pluginEnableFailure = message
    },
    setPluginEnableResult(result) {
      pluginEnableResult = result
    },

    async listBundles() {
      // A disabled bundle's rows are declared but not live: like the native
      // manager, their entry ids disappear until the bundle is enabled again.
      return [...installed.values()].map((bundle) => bundle.enabled
        ? bundle
        : {
            ...bundle,
            rows: (bundle.rows as readonly Record<string, unknown>[]).map((row) => ({ ...row, entryId: undefined })),
          })
    },

    async listPlugins() {
      return [...plugins.values()]
    },

    async setPluginEnabled(entryId, enabled): Promise<ChangeResultLike> {
      calls.push(`plugin-enable:${entryId}:${enabled}`)
      if (pluginEnableFailure !== null) {
        return { changed: false, application: 'failed', error: { code: 'operation-error', diagnostic: pluginEnableFailure } }
      }
      if (pluginEnableResult !== null) return pluginEnableResult
      const current = plugins.get(entryId)
      if (current === undefined) return { changed: false, application: 'failed', error: { code: 'unknown-plugin' } }
      if (current.readOnlyReason !== undefined) {
        return { changed: false, application: 'failed', error: { code: current.readOnlyReason } }
      }
      plugins.set(entryId, { ...current, enabled })
      return { changed: true, application: 'applied' }
    },

    async installBundle(spec, options): Promise<ChangeResultLike> {
      calls.push(`install:${spec}`)
      if (installFailure !== null) throw new Error(installFailure)
      const dir = spec.replace(/^file:/, '')
      const manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as {
        name: string
        version: string
      }
      if (hmrMode && installed.has(manifest.name)) {
        return { changed: false, application: 'failed', error: { code: 'already-installed' } }
      }
      if (conditionalFailure !== null && conditionalFailure.pattern.test(spec)) {
        return conditionalFailure.result
      }
      installed.set(manifest.name, bundleOf(manifest.name, manifest.version, {
        source: spec,
        enabled: options?.enabled !== false,
      }))
      return { changed: true, application: 'applied' }
    },

    async setBundleEnabled(name, enabled): Promise<ChangeResultLike> {
      calls.push(`enable:${name}:${enabled}`)
      if (enableFailure !== null) return { changed: false, application: 'failed', error: { code: 'operation-error' }, }
      const current = installed.get(name)
      if (current === undefined) return { changed: false, application: 'failed', error: { code: 'unknown-plugin' } }
      installed.set(name, { ...current, enabled })
      return { changed: true, application: 'applied' }
    },

    async removeBundle(name): Promise<ChangeResultLike> {
      calls.push(`remove:${name}`)
      installed.delete(name)
      return { changed: true, application: 'applied' }
    },
  }
}

export interface FakeResponse {
  readonly status?: number
  readonly body?: string | Uint8Array
  readonly headers?: Record<string, string>
}

/** A `fetch` that answers from a fixed table, recording every URL asked. */
export function fakeFetch(table: Record<string, FakeResponse>): typeof fetch & { readonly asked: string[] } {
  const asked: string[] = []
  const impl = async (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    asked.push(url)
    const entry = table[url]
    if (entry === undefined) return new Response('not found', { status: 404 })
    const body = entry.body ?? ''
    // A `Uint8Array` is a valid body at runtime; the DOM lib's `BodyInit`
    // union is narrower than what `Response` accepts from Node, hence the cast.
    const payload = (typeof body === 'string' ? new TextEncoder().encode(body) : body) as unknown as BodyInit
    return new Response(payload, { status: entry.status ?? 200, headers: entry.headers ?? {} })
  }
  return Object.assign(impl as unknown as typeof fetch, { asked })
}

/** A response whose body never finishes, for the cancellation tests. */
export function hangingFetch(): typeof fetch {
  const impl = (_input: string | URL | Request, init?: RequestInit): Promise<Response> =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const error = new Error('aborted')
        error.name = 'AbortError'
        reject(error)
      })
    })
  return impl as unknown as typeof fetch
}

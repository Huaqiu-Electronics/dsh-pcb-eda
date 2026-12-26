/**
 * Huaqiu Plugin Market for DSH — Host (node) half.
 *
 * One bundle row, one prefix route, one store. Everything else is composed:
 *
 * ```
 *   cordis row ──► apply()
 *                    │  config ───────────► resolveConfig (deployment URL)
 *                    │  ctx.huaqiuAuth ───► createAuthBridge   (no second login)
 *                    │  ctx.pluginManager ► lifecycle          (installed/enabled truth)
 *                    │  store ────────────► DSH_HOME/plugin-market (artifacts this plugin owns)
 *                    └─► createMarketHandler (prefix routes for the browser half)
 * ```
 *
 * ── Why the services are read structurally ─────────────────────────────────
 * `ctx.huaqiuAuth`, `ctx.pluginManager`, `ctx.pluginPackages` and
 * `ctx.profileContext` are declared by other packages. This module reads them
 * through a narrow structural cast instead of augmenting `Context`, because a
 * second declaration of the same key in one TypeScript program is a merge
 * conflict — and this package is loaded into Hosts built from different
 * sources. The dependency is still real: it is expressed by `inject` below and
 * by the port interfaces the service layer implements.
 *
 * ── What this plugin does NOT own ──────────────────────────────────────────
 * The installed set and the enabled set are DSH's (profile manifest, plugin
 * manager). The approved set is the marketplace's. This plugin owns the bytes
 * it downloaded and nothing else (spec §10, §11).
 *
 * @module @huaqiu/dsh-plugin-market
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { getLogger, type PluginLogger } from '@huaqiu/dsh-plugin-log'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { HuaqiuAuthServiceLike } from './host/auth'
import { createAuthBridge, tokenResolverOf, userResolverOf } from './host/auth'
import { resolveConfig, type RawPluginConfig } from './host/config'
import type { BundleInfoLike, ChangeResultLike, PluginInfoLike, PluginManagerPort } from './host/install-service'
import {
  managementFailureResult,
  toAddInspection,
  toAddInstallResult,
  toAddRegistries,
  type AddPluginPort,
  type RawInspection,
  type RawRegistries,
} from './host/add-service'
import { createInstallService } from './host/install-service'
import { ServiceError } from './host/errors'
import { createInstalledStore } from './host/installed-store'
import { createLifecycle } from './host/lifecycle'
import { createMarketplaceClient } from './host/marketplace-client'
import { createPackageService } from './host/package-service'
import { createPendingStore } from './host/pending'
import { createReconciler } from './host/reconcile'
import { MARKET_ROUTE_PREFIX, createMarketHandler } from './host/routes'
import { resolveDshVersion, resolveManagerVersion } from './host/runtime'
import { createPluginMarketService } from './host/service'
import { createShareService } from './host/share-service'
import { createSkillCatalog, type SkillRegistryLike } from './host/skill-catalog'
import { ensurePluginHome, hasVersion, pluginHome, resolveHome, versionDir } from './host/store'
import { createUpdateService } from './host/update-service'

/** Plugin id — matches package.json. */
export const name = '@huaqiu/dsh-plugin-market'

/**
 * Cordis services this half depends on.
 *
 * Only `webServer` is declared. `pluginManager`, `huaqiuAuth`, `pluginPackages`
 * and `profileContext` are read lazily through `ctx.get(...)` on every request
 * instead:
 *
 * - declaring `pluginManager` makes the whole row *pending* when the manager is
 *   disabled for a profile, which removes Discover from a Host that could still
 *   browse the catalog. A missing manager is a 503 on the mutations and a
 *   working catalog, not a missing panel;
 * - a service that activates *after* this row must still be usable. A captured
 *   reference would stay `undefined` for the life of the process.
 */
export const inject = ['webServer'] as const

/** The `pluginManager` methods this plugin drives. */
interface PluginManagerLike {
  listBundles(): Promise<readonly BundleInfoLike[]>
  installBundle(
    spec: string,
    options?: {
      enabled?: boolean
      saveExact?: boolean
      registry?: string | null
      approvedBuilds?: readonly string[]
    },
  ): Promise<ChangeResultLike>
  removeBundle(name: string): Promise<ChangeResultLike>
  setBundleEnabled(name: string, enabled: boolean): Promise<ChangeResultLike>
  /** Native DSH plugin managers offer row-level inventory and enablement. */
  listPlugins?(): Promise<readonly PluginInfoLike[]>
  setPluginEnabled?(entryId: string, enabled: boolean): Promise<ChangeResultLike>
  /** Native DSH plugin managers offer spec inspection and registry discovery. */
  inspect?(spec: string, options?: { readonly registry?: string | null }): Promise<RawInspection>
  registries?(): Promise<RawRegistries>
}

/** The package resolver DSH publishes in a profile. */
interface PluginPackagesLike {
  packageOf(specifier: string, parentURL: string): { readonly dir: string } | undefined
}

/** The profile facts a launched profile exposes. */
interface ProfileContextLike {
  readonly dir?: string
  readonly home?: string
  /** Workspace directory DSH resolves project-level skill roots from. */
  readonly cwd?: string
}

/** The one Host service read once, at apply time, through the context object. */
interface HostServices {
  readonly profileContext?: ProfileContextLike
}

/**
 * The `agentPresets` part the skill catalog retains: the default preset scope
 * whose provider layers DSH's web UI lists. Read lazily like the others.
 */
interface AgentPresetsLike {
  acquireScope?(id?: string): Promise<{ readonly key: unknown } & AsyncDisposable>
}

const COMPONENT = 'dsh-plugin-market'

let cachedLog: PluginLogger | null = null
function log(): PluginLogger {
  if (cachedLog === null) cachedLog = getLogger(COMPONENT)
  return cachedLog
}

/**
 * Locate the package directory DSH uses for a bundle.
 *
 * Two paths, in order of authority:
 * 1. `ctx.pluginPackages.packageOf` — the resolver the running profile published,
 *    which is what every other metadata consumer in DSH reads;
 * 2. Node resolution from the profile's own `package.json`, for a Host that did
 *    not publish the service.
 */
function createPackageLocator(
  service: (name: string) => unknown,
  profileDir: string | undefined,
): (packageName: string) => Promise<string | undefined> {
  const parentURL = profileDir === undefined
    ? undefined
    : pathToFileURL(join(profileDir, 'package.json')).href

  return async (packageName: string) => {
    const resolver = service('pluginPackages') as PluginPackagesLike | undefined
    if (resolver !== undefined && parentURL !== undefined) {
      try {
        const found = resolver.packageOf(packageName, parentURL)
        if (found !== undefined && typeof found.dir === 'string') return found.dir
      } catch {
        // Fall through to Node resolution.
      }
    }
    if (profileDir === undefined) return undefined
    try {
      const manifestPath = createRequire(join(profileDir, 'package.json')).resolve(`${packageName}/package.json`)
      return manifestPath.slice(0, manifestPath.length - '/package.json'.length)
    } catch {
      return undefined
    }
  }
}

/**
 * Host plugin body.
 *
 * @param ctx - the real cordis context (node side).
 * @param rawConfig - this row's `config` block, if any.
 * @returns a disposer that unregisters the routes.
 * @throws when the configured marketplace URL is unusable — a plugin that
 *   reports every request as a network failure is worse than one that refuses
 *   to start and says which value is wrong.
 */
export function apply(ctx: Context, rawConfig?: unknown): () => void {
  const config = resolveConfig(rawConfig as RawPluginConfig | undefined)
  // `ctx.get` is the only safe way to read a service this package does not
  // declare: it answers `undefined` instead of throwing when the provider has
  // not activated yet, and it keeps answering later.
  const serviceOf = (name: string): unknown => (ctx as unknown as { get(name: string): unknown }).get(name)
  const services = ctx as unknown as HostServices
  const profile = services.profileContext

  const homeRoot = resolveHome(profile)
  const home = pluginHome(homeRoot)
  const pending = createPendingStore(home.pendingFile)
  const installed = createInstalledStore(home.installedFile)
  const auth = createAuthBridge(() => serviceOf('huaqiuAuth') as HuaqiuAuthServiceLike | undefined)

  /**
   * The live plugin manager, or a refusal.
   *
   * Resolved per call for the same reason as the auth bridge. When it is
   * missing, every mutation answers `manager_unavailable` (503) with a sentence
   * a person can act on, while the catalog stays browsable.
   */
  const manager = (): PluginManagerLike => {
    const current = serviceOf('pluginManager') as PluginManagerLike | undefined
    if (current === undefined) {
      throw new ServiceError(
        'manager_unavailable',
        'this DSH profile has no plugin manager, so plugins cannot be installed, enabled or removed here. ' +
          'The catalog is still browsable.',
      )
    }
    return current
  }
  const managerPort: PluginManagerPort = {
    listBundles: async () => manager().listBundles(),
    installBundle: async (spec, options) => manager().installBundle(spec, options),
    removeBundle: async (name) => manager().removeBundle(name),
    setBundleEnabled: async (name, enabled) => manager().setBundleEnabled(name, enabled),
    listPlugins: async () => {
      const current = manager()
      if (typeof current.listPlugins !== 'function') {
        throw new ServiceError(
          'manager_unavailable',
          'this DSH build cannot list individual plugins, so bundle-contained plugins cannot be managed here',
        )
      }
      return current.listPlugins()
    },
    setPluginEnabled: async (entryId, enabled) => {
      const current = manager()
      if (typeof current.setPluginEnabled !== 'function') {
        throw new ServiceError(
          'manager_unavailable',
          'this DSH build cannot enable individual plugins, so bundle-contained plugins cannot be managed here',
        )
      }
      return current.setPluginEnabled(entryId, enabled)
    },
  }

  /**
   * The Add plugin dialog's host calls: DSH's own plugin manager inspects and
   * installs the spec, so npm packages, git URLs, tarballs, and local paths
   * all follow the same profile rules as the native dialog.
   */
  const addPort: AddPluginPort = {
    async inspect(spec, registry) {
      const current = manager()
      if (typeof current.inspect !== 'function') {
        throw new ServiceError('manager_unavailable', 'this DSH build cannot inspect plugin specs, so plugins cannot be added by package name here')
      }
      const raw = await current.inspect(spec, registry === undefined ? undefined : { registry })
      return toAddInspection(raw)
    },
    async install(spec, registry, options) {
      const current = manager()
      try {
        const raw = await current.installBundle(spec, {
          enabled: options.enable,
          ...(registry === undefined ? {} : { registry }),
          ...(options.approvedBuilds === undefined ? {} : { approvedBuilds: [...options.approvedBuilds] }),
        })
        return toAddInstallResult(raw)
      } catch (error) {
        // A management refusal (already installed, incompatible, …) is an
        // outcome the dialog narrates, not a transport failure.
        const refusal = managementFailureResult(error)
        if (refusal !== null) return refusal
        throw error
      }
    },
    async registries() {
      const current = manager()
      if (typeof current.registries !== 'function') return { defaultUrl: null, urls: [] }
      return toAddRegistries(await current.registries())
    },
  }

  const client = createMarketplaceClient({
    baseUrl: config.marketBaseUrl,
    timeoutMs: config.requestTimeoutMs,
    token: tokenResolverOf(auth),
    user: userResolverOf(auth),
    userAgent: `@huaqiu/dsh-plugin-market/${resolveManagerVersion() ?? '0.0.0'}`,
  })

  const lifecycle = createLifecycle({
    pluginManager: managerPort,
    isManaged: async (name) => (await installed.find('plugin', name)) !== null,
  })
  const locatePackage = createPackageLocator(serviceOf, profile?.dir)
  const dshVersion = resolveDshVersion()
  const managerVersion = resolveManagerVersion() ?? ''

  const skills = createSkillCatalog({
    homeRoot,
    ...(profile?.cwd === undefined ? {} : { cwd: profile.cwd }),
    ...(profile?.dir === undefined ? {} : { profileDir: profile.dir }),
    resolveRegistry: () => serviceOf('skills') as SkillRegistryLike | undefined,
    acquireScope: async () => {
      const presets = serviceOf('agentPresets') as AgentPresetsLike | undefined
      if (presets === undefined || typeof presets.acquireScope !== 'function') return undefined
      try {
        return await presets.acquireScope()
      } catch {
        return undefined
      }
    },
  })

  const installer = createInstallService(
    {
      home,
      homeRoot,
      limits: {
        archive: {
          maxEntries: config.maxArchiveEntries,
          maxExpandedBytes: config.maxExpandedBytes,
          maxCompressionRatio: config.maxCompressionRatio,
        },
        download: {
          maxBytes: config.maxArtifactBytes,
          timeoutMs: config.requestTimeoutMs,
          maxRedirects: 3,
        },
      },
      pluginManager: managerPort,
      installed,
      dshVersion,
      managerVersion,
      platform: process.platform,
      ...(profile?.dir === undefined ? {} : { profileDir: profile.dir }),
      skills,
    },
    (artifactId, version) => client.getInstallationMetadata(artifactId, version),
  )

  /** Marketplace-installed plugins are packaged from their immutable store copy. */
  const locatePlugin = async (name: string): Promise<string | undefined> => {
    const entry = await installed.find('plugin', name)
    if (entry !== null && (await hasVersion(home, name, entry.version))) {
      return versionDir(home, name, entry.version)
    }
    return locatePackage(name)
  }

  const packages = createPackageService({
    locatePlugin,
    locateSkill: (name) => skills.directoryOf(name),
    homeRoot,
    maxBytes: config.maxArtifactBytes,
  })

  const reconciler = createReconciler({ installed, lifecycle, home, homeRoot })
  const updates = createUpdateService({ installed, reconciler, client, installer })
  const shares = createShareService({
    installed,
    lifecycle,
    skills,
    homeRoot,
    ...(profile?.dir === undefined ? {} : { profileDir: profile.dir }),
    packages,
    client,
    pending,
  })

  const service = createPluginMarketService({
    config,
    client,
    auth,
    lifecycle,
    installer,
    add: addPort,
    reconciler,
    updates,
    shares,
    installed,
    pending,
    skills,
    dshVersion,
    managerVersion,
    platform: process.platform,
    pluginHome: home.root,
    ...(profile?.dir === undefined ? {} : { profileDir: profile.dir }),
  })

  // The store is created eagerly so the first install does not race the first
  // status call, and so a permissions problem surfaces at startup rather than
  // mid-download.
  void ensurePluginHome(home).catch((error: unknown) => {
    log().warn('could not create the plugin store', {
      error: error instanceof Error ? error.message : String(error),
      path: home.root,
    })
  })

  if (ctx.webServer === undefined || typeof ctx.webServer.register !== 'function') {
    throw new Error('@huaqiu/dsh-plugin-market requires the DSH webServer: its UI cannot reach the Host without it')
  }

  const handler = createMarketHandler(service)
  const disposer = ctx.effect(() =>
    ctx.webServer.register({ kind: 'prefix', path: MARKET_ROUTE_PREFIX, handler }),
  )

  log().info('applying dsh-plugin-market host half', {
    routePrefix: MARKET_ROUTE_PREFIX,
    marketBaseUrl: config.marketBaseUrl,
    pluginHome: home.root,
    // Both are resolved lazily, so this records what was available at startup —
    // useful when a row mounts before its providers do.
    pluginManager: serviceOf('pluginManager') === undefined ? 'not-yet-available' : 'available',
    huaqiuAuth: auth.available,
  })

  return () => {
    try {
      disposer()
    } catch {
      // Best-effort teardown: the route table is process-local.
    }
  }
}

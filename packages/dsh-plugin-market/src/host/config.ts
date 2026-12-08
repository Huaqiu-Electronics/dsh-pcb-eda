/**
 * Plugin configuration.
 *
 * The marketplace base URL is deployment configuration: it arrives from the
 * bundle row's `config.marketBaseUrl`, from `HUAQIU_PLUGIN_MARKET_URL`, or from
 * the documented product default — never from a renderer constant (spec §6).
 *
 * Loopback HTTP is permitted on purpose: the marketplace's own `pnpm dev` runs at
 * `http://127.0.0.1:3090`, and refusing plain HTTP there would make the local
 * loop impossible. Every non-loopback URL must be HTTPS.
 *
 * @module @huaqiu/dsh-plugin-market/host/config
 */

/** The product default; overridable and documented, never compiled into the UI. */
export const DEFAULT_MARKET_BASE_URL = 'https://market.eda.cn'

/**
 * Hosts an artifact URL may point at, unless configured otherwise.
 *
 * `file.eda.cn` is not cosmetic: the datastream upload endpoint on
 * `www.eda.cn` returns `https://file.eda.cn/web1/…zip`, so the bytes the
 * marketplace publishes are served from a host the upload API never mentions.
 */
export const DEFAULT_ARTIFACT_HOSTS: readonly string[] = Object.freeze(['www.eda.cn', 'file.eda.cn', 'eda.cn'])

export interface RawPluginConfig {
  readonly marketBaseUrl?: string
  readonly artifactAllowedHosts?: readonly string[]
  readonly requestTimeoutMs?: number
  readonly maxArtifactBytes?: number
  readonly maxArchiveEntries?: number
  readonly maxExpandedBytes?: number
  readonly maxCompressionRatio?: number
}

export interface ResolvedConfig {
  readonly marketBaseUrl: string
  readonly artifactAllowedHosts: readonly string[]
  readonly requestTimeoutMs: number
  readonly maxArtifactBytes: number
  readonly maxArchiveEntries: number
  readonly maxExpandedBytes: number
  readonly maxCompressionRatio: number
}

const LOOPBACK = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/

/** True for a base URL a plugin may talk to. */
export function isUsableBaseUrl(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:') return true
    return url.protocol === 'http:' && LOOPBACK.test(url.host)
  } catch {
    return false
  }
}

function positive(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback
}

function hosts(value: unknown): readonly string[] | undefined {
  if (typeof value === 'string') {
    const parsed = value.split(',').map((entry) => entry.trim().toLowerCase()).filter((entry) => entry.length > 0)
    return parsed.length > 0 ? parsed : undefined
  }
  if (Array.isArray(value)) {
    const parsed = value.filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0)
    return parsed.length > 0 ? parsed : undefined
  }
  return undefined
}

/**
 * Resolve the effective configuration.
 *
 * @param raw - the cordis `config` object of this row, if any.
 * @param env - process environment (injectable for tests).
 * @throws when the resolved base URL is not usable — a plugin with a bad URL is
 *   worse than a plugin that refuses to start, because it reports every request
 *   as a network failure and hides the real cause.
 */
export function resolveConfig(raw: unknown, env: NodeJS.ProcessEnv = process.env): ResolvedConfig {
  const config = (typeof raw === 'object' && raw !== null ? raw : {}) as RawPluginConfig
  const fromEnv = env.HUAQIU_PLUGIN_MARKET_URL?.trim()
  const base = config.marketBaseUrl?.trim() || fromEnv || DEFAULT_MARKET_BASE_URL
  const marketBaseUrl = base.replace(/\/$/, '')
  if (!isUsableBaseUrl(marketBaseUrl)) {
    throw new Error(
      `@huaqiu/dsh-plugin-market: ${JSON.stringify(marketBaseUrl)} is not a usable marketplace base URL; ` +
        'use https, or http on a loopback host for local development',
    )
  }
  const configuredHosts = hosts(config.artifactAllowedHosts) ?? hosts(env.HUAQIU_PLUGIN_MARKET_ARTIFACT_HOSTS)
  return {
    marketBaseUrl,
    artifactAllowedHosts: configuredHosts ?? DEFAULT_ARTIFACT_HOSTS,
    requestTimeoutMs: positive(config.requestTimeoutMs, 20_000),
    maxArtifactBytes: positive(config.maxArtifactBytes, 100 * 1024 * 1024),
    maxArchiveEntries: positive(config.maxArchiveEntries, 2_000),
    maxExpandedBytes: positive(config.maxExpandedBytes, 400 * 1024 * 1024),
    maxCompressionRatio: positive(config.maxCompressionRatio, 200),
  }
}

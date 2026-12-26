/**
 * Plugin configuration.
 *
 * The marketplace base URL is deployment configuration: it arrives from the
 * bundle row's `config.marketBaseUrl`, from `HUAQIU_PLUGIN_MARKET_URL`, or from
 * the documented product default — never from a renderer constant.
 *
 * @module @huaqiu/dsh-plugin-market/host/config
 */

/** Path prefix of the marketplace API under the origin. */
export const MARKET_API_PREFIX = '/api/v1'

/** The product default; overridable and documented. */
export const DEFAULT_MARKET_BASE_URL = 'http://www.fdatasheets.com'

export interface RawPluginConfig {
  readonly marketBaseUrl?: string
  readonly requestTimeoutMs?: number
  readonly maxArtifactBytes?: number
  readonly maxArchiveEntries?: number
  readonly maxExpandedBytes?: number
  readonly maxCompressionRatio?: number
}

export interface ResolvedConfig {
  readonly marketBaseUrl: string
  readonly requestTimeoutMs: number
  readonly maxArtifactBytes: number
  readonly maxArchiveEntries: number
  readonly maxExpandedBytes: number
  readonly maxCompressionRatio: number
}

/**
 * The API base for a configured origin.
 *
 * Accepts either the origin (`https://www.eda.cn`) or a URL that already names
 * `/api/v1`, so an operator cannot end up with `/api/v1/api/v1`.
 */
export function apiBaseUrlOf(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '')
  return trimmed.endsWith(MARKET_API_PREFIX) ? trimmed : `${trimmed}${MARKET_API_PREFIX}`
}

function positive(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback
}

export function resolveConfig(raw: unknown, env: NodeJS.ProcessEnv = process.env): ResolvedConfig {
  const config = (typeof raw === 'object' && raw !== null ? raw : {}) as RawPluginConfig
  const fromEnv = env.HUAQIU_PLUGIN_MARKET_URL?.trim()
  const base = config.marketBaseUrl?.trim() || fromEnv || DEFAULT_MARKET_BASE_URL
  return {
    marketBaseUrl: base.replace(/\/+$/, ''),
    requestTimeoutMs: positive(config.requestTimeoutMs, 20_000),
    maxArtifactBytes: positive(config.maxArtifactBytes, 100 * 1024 * 1024),
    maxArchiveEntries: positive(config.maxArchiveEntries, 2_000),
    maxExpandedBytes: positive(config.maxExpandedBytes, 400 * 1024 * 1024),
    maxCompressionRatio: positive(config.maxCompressionRatio, 200),
  }
}

/**
 * Plugin configuration.
 *
 * The marketplace base URL is deployment configuration: it arrives from the
 * bundle row's `config.marketBaseUrl`, from `HUAQIU_PLUGIN_MARKET_URL`, or from
 * the documented product default — never from a renderer constant (spec §6).
 *
 * The product default is the **test environment** (`www.fdatasheets.com`): it
 * is the deployment that serves `/api/plugin` today. That host is plain HTTP,
 * which is why `http` is accepted for a host the operator allow-lists (the
 * artifact allow-list, which ships with `*.fdatasheets.com`) in addition to
 * loopback. A foreign host still requires HTTPS.
 *
 * @module @huaqiu/dsh-plugin-market/host/config
 */
import { hostAllowed } from './download'

/** Path prefix of the plugin-market user API under the origin. */
export const MARKET_API_PREFIX = '/api/plugin'

/** The product default; overridable and documented, never compiled into the UI. */
export const DEFAULT_MARKET_BASE_URL = 'http://www.fdatasheets.com'

/**
 * Hosts an artifact URL may point at, unless configured otherwise.
 *
 * `file.eda.cn` is not cosmetic: the datastream upload endpoint on
 * `www.eda.cn` returns `https://file.eda.cn/web1/…zip`, so the bytes the
 * marketplace publishes are served from a host the upload API never mentions.
 * `*.fdatasheets.com` covers the test deployment, whose artifacts live on
 * `www.fdatasheets.com/data/common/…zip`.
 */
export const DEFAULT_ARTIFACT_HOSTS: readonly string[] = Object.freeze([
  'www.eda.cn',
  'file.eda.cn',
  'eda.cn',
  '*.fdatasheets.com',
  'fdatasheets.com',
])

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
  /**
   * True when the marketplace itself is reached over plain HTTP (the test
   * deployment). Only then may artifacts be fetched over HTTP from an
   * allow-listed host — a marketplace behind HTTPS never weakens to plain HTTP
   * artifacts.
   */
  readonly allowHttp: boolean
  readonly requestTimeoutMs: number
  readonly maxArtifactBytes: number
  readonly maxArchiveEntries: number
  readonly maxExpandedBytes: number
  readonly maxCompressionRatio: number
}

const LOOPBACK = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/

/**
 * True for a base URL a plugin may talk to.
 *
 * HTTPS is always usable. Plain HTTP is usable on loopback (local development)
 * or on a host the deployment allow-lists as a trusted Huaqiu host.
 */
export function isUsableBaseUrl(value: string, allowedHosts: readonly string[] = DEFAULT_ARTIFACT_HOSTS): boolean {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:') return true
    if (url.protocol !== 'http:') return false
    return LOOPBACK.test(url.host) || hostAllowed(url.hostname, allowedHosts)
  } catch {
    return false
  }
}

/**
 * The API base for a configured origin.
 *
 * Accepts either the origin (`http://www.fdatasheets.com`) or a URL that
 * already names the API root (`…/api/plugin`), so an operator cannot end up
 * with `/api/plugin/api/plugin`.
 */
export function apiBaseUrlOf(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '')
  return trimmed.endsWith(MARKET_API_PREFIX) ? trimmed : `${trimmed}${MARKET_API_PREFIX}`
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
  const configuredHosts = hosts(config.artifactAllowedHosts) ?? hosts(env.HUAQIU_PLUGIN_MARKET_ARTIFACT_HOSTS)
  const artifactAllowedHosts = configuredHosts ?? DEFAULT_ARTIFACT_HOSTS
  const fromEnv = env.HUAQIU_PLUGIN_MARKET_URL?.trim()
  const base = config.marketBaseUrl?.trim() || fromEnv || DEFAULT_MARKET_BASE_URL
  const marketBaseUrl = base.replace(/\/+$/, '')
  if (!isUsableBaseUrl(marketBaseUrl, artifactAllowedHosts)) {
    throw new Error(
      `@huaqiu/dsh-plugin-market: ${JSON.stringify(marketBaseUrl)} is not a usable marketplace base URL; ` +
        'use https, or http on a loopback or allow-listed host',
    )
  }
  return {
    marketBaseUrl,
    artifactAllowedHosts,
    allowHttp: marketBaseUrl.startsWith('http://'),
    requestTimeoutMs: positive(config.requestTimeoutMs, 20_000),
    maxArtifactBytes: positive(config.maxArtifactBytes, 100 * 1024 * 1024),
    maxArchiveEntries: positive(config.maxArchiveEntries, 2_000),
    maxExpandedBytes: positive(config.maxExpandedBytes, 400 * 1024 * 1024),
    maxCompressionRatio: positive(config.maxCompressionRatio, 200),
  }
}

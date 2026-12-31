import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export type FeedbackEnvironment = 'web' | 'hq-eda' | 'kicad' | 'desktop'
export interface FeedbackVersions { dshVersion?: string | null; pluginSetVersion?: string | null; clientVersion?: string | null }
export type FeedbackVersionResolver = (environment: FeedbackEnvironment) => Promise<FeedbackVersions>

function version(value: unknown): string | null {
  // Version-only output: never include paths, credentials, multiline values or arbitrary server errors.
  return typeof value === 'string' && /^[0-9A-Za-z][0-9A-Za-z._+() -]{0,127}$/.test(value.trim()) ? value.trim() : null
}

export function appendFeedbackVersions(description: string, environment: FeedbackEnvironment, values: FeedbackVersions): string {
  const lines = [ `DSH版本：${version(values.dshVersion) ?? '未知'}`, `插件集版本：${version(values.pluginSetVersion) ?? '未知'}`]
  const clientLabel = { 'hq-eda': '华秋版本', kicad: 'KiCad版本', desktop: '桌面端版本', web: null }[environment]
  if (clientLabel) lines.push(`${clientLabel}：${version(values.clientVersion) ?? '未知'}`)
  return [description.trim(), lines.join('\n')].filter(Boolean).join('\n\n')
}

export function createFeedbackVersionResolver(options: {
  dshVersion(): string | null; bundledPluginSetVersion?: string; getHqEdgeBaseUrl?: () => string | undefined
  env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch
}): FeedbackVersionResolver {
  const env = options.env ?? process.env, fetcher = options.fetchImpl ?? globalThis.fetch
  const installedSet = (): string | null => {
    // The HQ Edge supervisor writes this exact active-set record, not the remote release offer.
    if (!env.DSH_HOME && !options.getHqEdgeBaseUrl?.()) return null
    try {
      const record = JSON.parse(readFileSync(join(env.DSH_HOME || join(homedir(), '.dsh'), 'hq', 'builtin-plugins', 'current.json'), 'utf8')) as { pluginSetVersion?: unknown }
      return version(record.pluginSetVersion)
    } catch { return null }
  }
  const edgeJson = async (path: string): Promise<Record<string, unknown> | null> => {
    try {
      const base = options.getHqEdgeBaseUrl?.()
      if (!base) return null
      const url = new URL(path, base)
      if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) return null
      const response = await fetcher(url, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(3000) })
      if (!response.ok) return null
      const data: unknown = await response.json()
      return data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : null
    } catch { return null }
  }
  return async environment => {
    let dshVersion: string | null = null
    try { dshVersion = version(options.dshVersion()) } catch { /* Keep unknown. */ }
    let pluginSetVersion = installedSet() ?? version(options.bundledPluginSetVersion), clientVersion: string | null = null
    if (environment === 'desktop') clientVersion = version(env.DSH_CLIENT_VERSION)
    if (environment === 'hq-eda' || environment === 'kicad') {
      const [activity, host] = await Promise.all([edgeJson('/api/v1/plugin-updates/activity'), edgeJson('/api/v1/host/info')])
      pluginSetVersion = version(activity?.setVersion) ?? pluginSetVersion
      const info = host?.info as { identity?: { version?: unknown; hostType?: unknown } } | undefined
      clientVersion = version(info?.identity?.version)
    }
    return { dshVersion, pluginSetVersion, clientVersion }
  }
}

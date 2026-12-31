import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-tools'
import { resolveDshVersion } from '@huaqiu/dsh-huaqiu-about'
import { createFeedbackVersionResolver } from './versions.js'
import { FeedbackService, type FeedbackConfig } from './service.js'
import { createFeedbackHandler, ROUTE_PREFIX } from './routes.js'
import { createFeedbackTools } from './tools.js'

export const name = '@huaqiu/dsh-feedback'
export const inject = ['webServer', 'tools'] as const
export function apply(ctx: Context, config: Pick<FeedbackConfig, 'baseUrl'> & { pluginSetVersion?: string } = {}): () => void {
  const service = new FeedbackService({
    baseUrl: config.baseUrl ?? process.env.HUAQIU_FEEDBACK_URL,
    resolveVersions: createFeedbackVersionResolver({
      dshVersion: resolveDshVersion,
      bundledPluginSetVersion: config.pluginSetVersion,
      getHqEdgeBaseUrl: () => (ctx as unknown as { get?(name: string): { baseUrl?: string } | undefined }).get?.('hqEdge')?.baseUrl ?? process.env.HQ_EDGE_BASE_URL,
    }),
  })
  const disposers = [
    ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler: createFeedbackHandler(service) }),
    ...createFeedbackTools(service).map((tool) => ctx.tools.register(tool)),
  ]
  return () => { for (const dispose of disposers.reverse()) { try { dispose() } catch { /* Already removed by host. */ } }; service.dispose() }
}

/**
 * Node-side entry for the experimental ChatGPT plan presentation plugin.
 *
 * Mounts same-origin host routes on `ctx.webServer` that proxy the narrow,
 * host-owned `ctx.chatgptPlan` capability of the experimental DSH build. This
 * plugin owns no credentials, OAuth flow, model catalog, or inference; it only
 * exposes safe status projections and state changes to its browser half.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { resolveChatgptPlanHost } from './capability.js'
import { createChatgptPlanHandler } from './routes.js'
import { CHATGPT_PLAN_ROUTE_PREFIX } from './types.js'

export const name = '@huaqiu/dsh-chatgpt-plan'
export const inject = ['webServer'] as const

export { resolveChatgptPlanHost, sanitizePlanStatus, toPlanErrorEnvelope, PlanBridgeError } from './capability.js'
export {
  CHATGPT_PLAN_MAX_BODY_BYTES,
  createChatgptPlanHandler,
} from './routes.js'
export {
  CHATGPT_PLAN_CSRF_HEADER,
  CHATGPT_PLAN_PROVIDER_ID,
  CHATGPT_PLAN_ROUTE_PREFIX,
  type PlanAccountState,
  type PlanAccountStatus,
  type PlanErrorEnvelope,
  type PlanHostCapability,
  type PlanMutationResponse,
  type PlanOverallState,
  type PlanPendingStatus,
  type PlanSignInStartResponse,
  type PlanStartSignInInput,
  type PlanStatus,
  type PlanStatusResponse,
} from './types.js'

/** Install the ChatGPT plan host routes on the running context. */
export function apply(ctx: Context): void {
  const handler = createChatgptPlanHandler(() => resolveChatgptPlanHost(ctx))
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'prefix',
      path: CHATGPT_PLAN_ROUTE_PREFIX,
      handler,
    }),
    'chatgpt plan: host capability routes',
  )
}

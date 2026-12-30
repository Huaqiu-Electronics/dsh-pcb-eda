/**
 * Shared contract between this plugin's node half, host capability adapter, and
 * browser half.
 *
 * The browser only ever sees the safe status projection defined here — never a
 * token, authorization URL, code, nonce, or credential record. The host
 * capability adapter (`capability.ts`) narrows the experimental Harness
 * `ctx.chatgptPlan` service to these shapes, and the browser transport
 * (`client/transport.ts`) consumes only the same wire envelope.
 */

/** Provider route id owned by the experimental Harness. */
export const CHATGPT_PLAN_PROVIDER_ID = 'openai-chatgpt-plan'

/** Same-origin host route prefix mounted by the node half on `ctx.webServer`. */
export const CHATGPT_PLAN_ROUTE_PREFIX = '/api/v1/chatgpt-plan'

/**
 * Custom header required on every state-mutating request. A cross-origin page
 * cannot add it without a successful CORS preflight, and the host answers no
 * preflight and sends no CORS headers.
 */
export const CHATGPT_PLAN_CSRF_HEADER = 'x-dsh-chatgpt-plan'

/** Safe per-account state shown to presentation surfaces. */
export type PlanAccountState = 'connected' | 'plan-disabled' | 'reauth-required' | 'signed-out' | 'limit'

/** Safe per-account projection. */
export interface PlanAccountStatus {
  id: string
  label: string
  email?: string
  planEnabled: boolean
  grantedScopes: string[]
  state: PlanAccountState
  selected: boolean
  reauthRequired: boolean
  tokensPresent: boolean
  revocationUnconfirmed: boolean
  limitPausedAt?: number
  lastSignOutAt?: number
}

/** Safe projection of one pending sign-in attempt. */
export interface PlanPendingStatus {
  attemptId: string
  mode: 'register' | 'reauth' | 'enable-plan'
  registrationId?: string
  startedAt: number
  expiresAt: number
}

/** Overall sign-in state for the selected account. */
export type PlanOverallState =
  | 'signed-out'
  | 'connecting'
  | 'connected'
  | 'plan-disabled'
  | 'reauth-required'
  | 'limit'

/** Safe status returned by the host capability and the status route. */
export interface PlanStatus {
  available: boolean
  state: PlanOverallState
  selectedRegistrationId?: string
  selected?: PlanAccountStatus
  accounts: PlanAccountStatus[]
  pending?: PlanPendingStatus
  explanationShown: boolean
  catalogError?: string
  usageUrl: string
  settingsUrl: string
  provider: { id: string; name: string }
}

/** Structured, safe failure returned by a route. */
export interface PlanErrorEnvelope {
  code: string
  message: string
  status?: number
  requestId?: string
  providerErrorCode?: string
}

/** Response of `GET /status`. */
export type PlanStatusResponse =
  | { ok: true; capability: 'available'; status: PlanStatus }
  | { ok: true; capability: 'missing' }
  | { ok: false; error: PlanErrorEnvelope }

/** Response of a capability method that returns the refreshed safe status. */
export type PlanMutationResponse =
  | { ok: true; status: PlanStatus }
  | { ok: false; error: PlanErrorEnvelope }

/** Response of `POST /sign-in/start`. */
export type PlanSignInStartResponse =
  | { ok: true; pending: PlanPendingStatus }
  | { ok: false; error: PlanErrorEnvelope }

/** Options accepted by the host `startSignIn` capability method. */
export interface PlanStartSignInInput {
  registrationId?: string
  forceConsent?: boolean
}

/**
 * Narrow structural face of the experimental Harness `ctx.chatgptPlan`
 * service. Kept structural so the plugin builds against published Harness
 * packages while still matching the experimental capability contract exactly;
 * `capability.ts` resolves and validates it at runtime.
 */
export interface PlanHostCapability {
  getStatus(): Promise<PlanStatus>
  startSignIn(options?: PlanStartSignInInput): Promise<PlanPendingStatus>
  cancelSignIn(attemptId?: string): Promise<PlanStatus>
  submitCallbackUrl(attemptId: string, rawUrl: string): Promise<PlanStatus>
  selectAccount(registrationId: string): Promise<PlanStatus>
  refreshModels(): Promise<PlanStatus>
  acknowledgeExplanation(): Promise<PlanStatus>
  signOut(registrationId: string): Promise<PlanStatus>
}

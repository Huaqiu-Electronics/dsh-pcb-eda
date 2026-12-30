/**
 * Narrow adapter over the experimental Harness `ctx.chatgptPlan` service.
 *
 * The service is looked up structurally by name, so an unmodified Harness
 * build (whose profile does not provide the service) resolves `undefined` and
 * this plugin reports the capability as missing instead of crashing or
 * inventing a fallback. Every value that crosses back to the browser is
 * rebuilt field by field from the safe status projection; nothing else on the
 * host service object can be serialized by accident.
 */
import {
  CHATGPT_PLAN_PROVIDER_ID,
  type PlanAccountState,
  type PlanAccountStatus,
  type PlanErrorEnvelope,
  type PlanHostCapability,
  type PlanOverallState,
  type PlanPendingStatus,
  type PlanStartSignInInput,
  type PlanStatus,
} from './types.js'

/** Official usage settings page; mirrors the Harness constant. */
const DEFAULT_USAGE_URL = 'https://chatgpt.com/settings/usage'
/** Official ChatGPT settings page; mirrors the Harness constant. */
const DEFAULT_SETTINGS_URL = 'https://chatgpt.com/settings'
/** User-facing route label; mirrors the Harness display name. */
const DEFAULT_PROVIDER_NAME = 'ChatGPT plan'

const ACCOUNT_STATES: readonly PlanAccountState[] = ['connected', 'plan-disabled', 'reauth-required', 'signed-out', 'limit']
const OVERALL_STATES: readonly PlanOverallState[] = [
  'signed-out', 'connecting', 'connected', 'plan-disabled', 'reauth-required', 'limit',
]
const PENDING_MODES: readonly PlanPendingStatus['mode'][] = ['register', 'reauth', 'enable-plan']

/** Failure raised by this adapter, carrying a safe machine code. */
export class PlanBridgeError extends Error {
  readonly code: string
  readonly status: number | undefined

  constructor(message: string, code: string, status?: number) {
    super(message)
    this.name = 'PlanBridgeError'
    this.code = code
    this.status = status
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? value as T : fallback
}

function safeHttpsUrl(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.startsWith('https://') && value.length <= 2048 ? value : fallback
}

function sanitizeAccount(raw: unknown): PlanAccountStatus | undefined {
  if (!isRecord(raw) || !isString(raw.id) || !isString(raw.label)) return undefined
  const planEnabled = raw.planEnabled === true
  const account: PlanAccountStatus = {
    id: raw.id,
    label: raw.label,
    ...isString(raw.email) ? { email: raw.email } : {},
    planEnabled,
    grantedScopes: Array.isArray(raw.grantedScopes) ? raw.grantedScopes.filter(isString) : [],
    state: oneOf(raw.state, ACCOUNT_STATES, 'signed-out'),
    selected: raw.selected === true,
    reauthRequired: raw.reauthRequired === true,
    tokensPresent: raw.tokensPresent === true,
    revocationUnconfirmed: raw.revocationUnconfirmed === true,
    ...isFiniteNumber(raw.limitPausedAt) ? { limitPausedAt: raw.limitPausedAt } : {},
    ...isFiniteNumber(raw.lastSignOutAt) ? { lastSignOutAt: raw.lastSignOutAt } : {},
  }
  return account
}

function sanitizePending(raw: unknown): PlanPendingStatus | undefined {
  if (!isRecord(raw) || !isString(raw.attemptId) || !isFiniteNumber(raw.startedAt) || !isFiniteNumber(raw.expiresAt)) {
    return undefined
  }
  return {
    attemptId: raw.attemptId,
    mode: oneOf(raw.mode, PENDING_MODES, 'register'),
    ...isString(raw.registrationId) ? { registrationId: raw.registrationId } : {},
    startedAt: raw.startedAt,
    expiresAt: raw.expiresAt,
  }
}

/** Rebuild the safe status projection from an untrusted host value. */
export function sanitizePlanStatus(raw: unknown): PlanStatus | undefined {
  if (!isRecord(raw)) return undefined
  if (typeof raw.available !== 'boolean' || !Array.isArray(raw.accounts) || typeof raw.state !== 'string') {
    return undefined
  }
  const accounts = Array.isArray(raw.accounts)
    ? raw.accounts.map(sanitizeAccount).filter((account): account is PlanAccountStatus => account !== undefined)
    : []
  const selected = sanitizeAccount(raw.selected)
  const matchingSelected = selected ?? accounts.find(account => account.selected)
  const pending = sanitizePending(raw.pending)
  const provider = isRecord(raw.provider)
    ? {
        id: isString(raw.provider.id) && raw.provider.id.length > 0 ? raw.provider.id : CHATGPT_PLAN_PROVIDER_ID,
        name: isString(raw.provider.name) && raw.provider.name.length > 0 ? raw.provider.name : DEFAULT_PROVIDER_NAME,
      }
    : { id: CHATGPT_PLAN_PROVIDER_ID, name: DEFAULT_PROVIDER_NAME }
  return {
    available: raw.available === true,
    state: oneOf(raw.state, OVERALL_STATES, 'signed-out'),
    ...isString(raw.selectedRegistrationId) ? { selectedRegistrationId: raw.selectedRegistrationId } : {},
    ...matchingSelected === undefined ? {} : { selected: matchingSelected },
    accounts,
    ...pending === undefined ? {} : { pending },
    explanationShown: raw.explanationShown === true,
    ...isString(raw.catalogError) ? { catalogError: raw.catalogError } : {},
    usageUrl: safeHttpsUrl(raw.usageUrl, DEFAULT_USAGE_URL),
    settingsUrl: safeHttpsUrl(raw.settingsUrl, DEFAULT_SETTINGS_URL),
    provider,
  }
}

const REQUIRED_METHODS = ['getStatus', 'startSignIn', 'cancelSignIn', 'selectAccount', 'refreshModels', 'signOut'] as const
const OPTIONAL_METHODS = ['acknowledgeExplanation', 'submitCallbackUrl'] as const

type HostRecord = Record<string, unknown>

function serviceOf(ctx: unknown): HostRecord | undefined {
  if (typeof ctx !== 'object' || ctx === null) return undefined
  const getter = (ctx as { get?: unknown }).get
  let candidate: unknown
  if (typeof getter === 'function') {
    try {
      candidate = (getter as (this: unknown, name: string) => unknown).call(ctx, 'chatgptPlan')
    } catch {
      candidate = undefined
    }
  }
  if (candidate === undefined) {
    candidate = (ctx as { chatgptPlan?: unknown }).chatgptPlan
  }
  return isRecord(candidate) ? candidate : undefined
}

/**
 * Resolve and validate the experimental Harness capability from a Cordis host
 * context. Returns `undefined` on an unmodified build or any shape mismatch.
 */
export function resolveChatgptPlanHost(ctx: unknown): PlanHostCapability | undefined {
  const service = serviceOf(ctx)
  if (service === undefined) return undefined
  const has = (name: string): boolean => typeof service[name] === 'function'
  if (![...REQUIRED_METHODS, ...OPTIONAL_METHODS].every(has)) return undefined

  const invoke = (name: string, ...args: unknown[]): Promise<unknown> => {
    const fn = service[name] as (...callArgs: unknown[]) => unknown
    try {
      return Promise.resolve(fn.apply(service, args))
    } catch (error) {
      return Promise.reject(error)
    }
  }
  const statusOf = async (name: string, ...args: unknown[]): Promise<PlanStatus> => {
    const status = sanitizePlanStatus(await invoke(name, ...args))
    if (status === undefined) {
      throw new PlanBridgeError('The ChatGPT plan host capability returned an unexpected status.', 'PLAN_CAPABILITY_INVALID', 502)
    }
    return status
  }
  const pendingOf = async (options: PlanStartSignInInput | undefined): Promise<PlanPendingStatus> => {
    const pending = sanitizePending(await invoke('startSignIn', options?.registrationId === undefined && options?.forceConsent === undefined
      ? undefined
      : {
          ...options?.registrationId === undefined ? {} : { registrationId: options.registrationId },
          ...options?.forceConsent === true ? { forceConsent: true } : {},
        }))
    if (pending === undefined) {
      throw new PlanBridgeError('The ChatGPT plan host capability returned an unexpected sign-in state.', 'PLAN_CAPABILITY_INVALID', 502)
    }
    return pending
  }
  const capability: PlanHostCapability = {
    getStatus: () => statusOf('getStatus'),
    startSignIn: options => pendingOf(options),
    cancelSignIn: attemptId => statusOf('cancelSignIn', attemptId),
    submitCallbackUrl: (attemptId, rawUrl) => statusOf('submitCallbackUrl', attemptId, rawUrl),
    selectAccount: registrationId => statusOf('selectAccount', registrationId),
    refreshModels: () => statusOf('refreshModels'),
    acknowledgeExplanation: () => statusOf('acknowledgeExplanation'),
    signOut: registrationId => statusOf('signOut', registrationId),
  }
  return capability
}

/** Failure used when the host build does not expose the capability. */
export function capabilityMissingError(): PlanErrorEnvelope {
  return {
    code: 'PLAN_CAPABILITY_MISSING',
    message: 'ChatGPT plan is not available in this DSH build. This experimental feature needs the matching DSH build.',
  }
}

/** Convert any thrown value into a safe, browser-visible error envelope. */
export function toPlanErrorEnvelope(error: unknown): PlanErrorEnvelope {
  if (error instanceof PlanBridgeError) {
    return { code: error.code, message: error.message, ...error.status === undefined ? {} : { status: error.status } }
  }
  if (isRecord(error) && isString(error.code) && error.code.length > 0 && isString(error.message) && error.message.length > 0) {
    return {
      code: error.code,
      message: error.message,
      ...isFiniteNumber(error.status) ? { status: error.status } : {},
      ...isString(error.requestId) && error.requestId.length > 0 ? { requestId: error.requestId } : {},
      ...isString(error.providerErrorCode) && error.providerErrorCode.length > 0
        ? { providerErrorCode: error.providerErrorCode }
        : {},
    }
  }
  return {
    code: 'PLAN_HOST_ERROR',
    message: 'The ChatGPT plan host request failed. Try again, or restart the app if the problem continues.',
  }
}

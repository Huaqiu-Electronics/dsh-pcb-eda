/**
 * Browser→node transport over the plugin's own same-origin routes.
 *
 * Every request is same-origin (`credentials: 'same-origin'`), never uses
 * cross-origin fetch, and mutations carry the custom CSRF marker header plus a
 * JSON content type. No token, authorization URL, or credential ever travels
 * through this channel; only the safe status envelope does.
 */
import {
  CHATGPT_PLAN_CSRF_HEADER,
  CHATGPT_PLAN_ROUTE_PREFIX,
  type PlanErrorEnvelope,
  type PlanMutationResponse,
  type PlanSignInStartResponse,
  type PlanStartSignInInput,
  type PlanStatusResponse,
} from '../types.js'

/** Narrow client transport consumed by the section and billing indicator. */
export interface PlanTransport {
  status(): Promise<PlanStatusResponse>
  startSignIn(input?: PlanStartSignInInput): Promise<PlanSignInStartResponse>
  cancelSignIn(attemptId?: string): Promise<PlanMutationResponse>
  selectAccount(registrationId: string): Promise<PlanMutationResponse>
  signOut(registrationId: string): Promise<PlanMutationResponse>
  refreshModels(): Promise<PlanMutationResponse>
  acknowledgeExplanation(): Promise<PlanMutationResponse>
}

type WireOutcome =
  | { kind: 'ok'; body: Record<string, unknown> }
  | { kind: 'missing' }
  | { kind: 'error'; error: PlanErrorEnvelope }

function transportError(): PlanErrorEnvelope {
  return { code: 'TRANSPORT', message: 'Could not reach the local DSH service.' }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function errorEnvelopeOf(value: unknown): PlanErrorEnvelope {
  if (isRecord(value) && isRecord(value.error)
    && typeof value.error.code === 'string' && typeof value.error.message === 'string') {
    return {
      code: value.error.code,
      message: value.error.message,
      ...typeof value.error.status === 'number' ? { status: value.error.status } : {},
      ...typeof value.error.requestId === 'string' ? { requestId: value.error.requestId } : {},
      ...typeof value.error.providerErrorCode === 'string' ? { providerErrorCode: value.error.providerErrorCode } : {},
    }
  }
  return transportError()
}

/**
 * Create the HTTP transport. `doFetch` is injectable for tests and defaults to
 * the browser's same-origin `fetch`.
 */
export function createHttpTransport(
  doFetch: typeof fetch = ((input, init) => globalThis.fetch(input, init)),
): PlanTransport {
  const call = async (path: string, body?: Record<string, unknown>): Promise<WireOutcome> => {
    const mutating = body !== undefined
    let response: Response
    try {
      response = await doFetch(`${CHATGPT_PLAN_ROUTE_PREFIX}${path}`, {
        method: mutating ? 'POST' : 'GET',
        headers: mutating
          ? {
              accept: 'application/json',
              'content-type': 'application/json',
              [CHATGPT_PLAN_CSRF_HEADER]: '1',
            }
          : { accept: 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        ...mutating ? { body: JSON.stringify(body) } : {},
      })
    } catch {
      return { kind: 'error', error: transportError() }
    }
    if (response.status === 404 || response.status === 405) {
      return { kind: 'missing' }
    }
    let parsed: unknown
    try {
      parsed = await response.json()
    } catch {
      return { kind: 'error', error: transportError() }
    }
    if (!isRecord(parsed) || typeof parsed.ok !== 'boolean') {
      return { kind: 'error', error: transportError() }
    }
    if (!parsed.ok) return { kind: 'error', error: errorEnvelopeOf(parsed) }
    if (!response.ok) return { kind: 'error', error: transportError() }
    return { kind: 'ok', body: parsed }
  }

  const mutation = async (path: string, body: Record<string, unknown>): Promise<PlanMutationResponse> => {
    const outcome = await call(path, body)
    if (outcome.kind === 'ok') return outcome.body as unknown as PlanMutationResponse
    if (outcome.kind === 'missing') {
      return {
        ok: false,
        error: {
          code: 'PLAN_CAPABILITY_MISSING',
          message: 'ChatGPT plan is not available in this DSH build. This experimental feature needs the matching DSH build.',
        },
      }
    }
    return { ok: false, error: outcome.error }
  }

  return {
    async status(): Promise<PlanStatusResponse> {
      const outcome = await call('/status')
      if (outcome.kind === 'ok') return outcome.body as unknown as PlanStatusResponse
      if (outcome.kind === 'missing') return { ok: true, capability: 'missing' }
      return { ok: false, error: outcome.error }
    },
    async startSignIn(input: PlanStartSignInInput = {}): Promise<PlanSignInStartResponse> {
      const outcome = await call('/sign-in/start', {
        ...input.registrationId === undefined ? {} : { registrationId: input.registrationId },
        ...input.forceConsent === true ? { forceConsent: true } : {},
      })
      if (outcome.kind === 'ok') return outcome.body as unknown as PlanSignInStartResponse
      if (outcome.kind === 'missing') {
        return {
          ok: false,
          error: {
            code: 'PLAN_CAPABILITY_MISSING',
            message: 'ChatGPT plan is not available in this DSH build. This experimental feature needs the matching DSH build.',
          },
        }
      }
      return { ok: false, error: outcome.error }
    },
    cancelSignIn: attemptId => mutation('/sign-in/cancel', attemptId === undefined ? {} : { attemptId }),
    selectAccount: registrationId => mutation('/accounts/select', { registrationId }),
    signOut: registrationId => mutation('/accounts/sign-out', { registrationId }),
    refreshModels: () => mutation('/models/refresh', {}),
    acknowledgeExplanation: () => mutation('/explanation/ack', {}),
  }
}

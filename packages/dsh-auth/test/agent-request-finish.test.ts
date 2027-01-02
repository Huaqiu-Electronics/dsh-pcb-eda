import { Context } from '@deepseek-ai/cordis'
import { agentEvents, type RequestFinishPayload } from '@deepseek-ai/dsh-agent'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  apply,
  createHuaqiuMissingCredentialLoginListener,
  type RequestFinishListener,
} from '../src/index.js'
import type { InMemoryHuaqiuAuthService } from '../src/service.js'

// Keep the service constructor away from a real ~/.dsh/auth/session.json.
const TMP = join(tmpdir(), `dsh-auth-request-finish-test-${process.pid}`)
vi.mock('@deepseek-ai/dsh-home-paths', () => ({ dshHomePath: () => TMP }))

function makeService(hostMode = true) {
  const login = vi.fn(async () => {})
  return {
    service: {
      hostMode,
      auth: { login },
    },
    login,
  }
}

/** Fill the actual RC.2 SDK envelope (only the agent and branded id are stubs). */
function payload(overrides: {
  provider?: string
  code?: string
  aborted?: boolean
  reason?: RequestFinishPayload['reason']
} = {}): RequestFinishPayload {
  const controller = new AbortController()
  if (overrides.aborted) controller.abort()
  return {
    agent: {} as RequestFinishPayload['agent'],
    turn: 1,
    step: 1,
    attemptId: 'attempt-1' as RequestFinishPayload['attemptId'],
    config: { provider: overrides.provider ?? 'huaqiu', model: 'auto-model' },
    reason: overrides.reason ?? {
      kind: 'error',
      failure: { code: overrides.code ?? 'MISSING_CREDENTIAL', message: 'test failure' },
    },
    startTime: 100,
    endTime: 101,
    retryPolicy: undefined,
    signal: controller.signal,
  }
}

const terminal = async () => undefined

describe('createHuaqiuMissingCredentialLoginListener', () => {
  beforeEach(() => rmSync(TMP, { recursive: true, force: true }))
  afterEach(() => rmSync(TMP, { recursive: true, force: true }))

  it('opens login for a live huaqiu MISSING_CREDENTIAL and preserves the terminal action', async () => {
    const { service, login } = makeService()
    const next = vi.fn(terminal)
    const listener = createHuaqiuMissingCredentialLoginListener(service)

    const action = await listener(payload(), next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(login).toHaveBeenCalledTimes(1)
    expect(action).toBeUndefined()
  })

  it('delegates to the waterfall before deciding', async () => {
    const { service, login } = makeService()
    const order: string[] = []
    const listener = createHuaqiuMissingCredentialLoginListener(service, () => {
      // no warnings expected on the happy path
      order.push('warn')
    })

    await listener(payload(), async () => {
      order.push('next')
      return undefined
    })
    expect(order).toEqual(['next'])
    expect(login).toHaveBeenCalledTimes(1)
  })

  it('preserves an inner retry action, including beforeResend, without opening login', async () => {
    const { service, login } = makeService()
    const listener = createHuaqiuMissingCredentialLoginListener(service)
    const retry = { kind: 'retry' as const, beforeResend: vi.fn(async () => {}) }
    const action = await listener(payload(), async () => retry)

    expect(action).toBe(retry)
    expect(retry.beforeResend).not.toHaveBeenCalled()
    expect(login).not.toHaveBeenCalled()
  })

  it('ignores success, tool calls, max tokens and an aborted finish', async () => {
    for (const reason of [
      { kind: 'stop' },
      { kind: 'tool-calls' },
      { kind: 'max-tokens' },
      { kind: 'aborted', failure: { code: 'MISSING_CREDENTIAL', message: 'cancelled' } },
    ] satisfies RequestFinishPayload['reason'][]) {
      const { service, login } = makeService()
      const next = vi.fn(terminal)
      expect(await createHuaqiuMissingCredentialLoginListener(service)(payload({ reason }), next)).toBeUndefined()
      expect(next).toHaveBeenCalledOnce()
      expect(login).not.toHaveBeenCalled()
    }
  })

  it('rechecks cancellation after awaiting downstream listeners', async () => {
    const { service, login } = makeService()
    const controller = new AbortController()
    const event = { ...payload(), signal: controller.signal }
    await createHuaqiuMissingCredentialLoginListener(service)(event, async () => {
      controller.abort()
      return undefined
    })
    expect(login).not.toHaveBeenCalled()
  })

  it('does not open login in standalone mode', async () => {
    const { service, login } = makeService(false)
    await createHuaqiuMissingCredentialLoginListener(service)(payload(), terminal)
    expect(login).not.toHaveBeenCalled()
  })

  it('never opens Huaqiu login for another provider', async () => {
    for (const provider of ['deepseek-official', 'openai', 'anthropic', 'unknown']) {
      const { service, login } = makeService()
      await createHuaqiuMissingCredentialLoginListener(service)(payload({ provider }), terminal)
      expect(login).not.toHaveBeenCalled()
    }
  })

  it('never opens login for another failure code, even with Huaqiu wording', async () => {
    for (const code of ['QUOTA', 'PI_AI_ERROR', 'RATE_LIMITED', 'AUTHENTICATION_FAILED']) {
      const { service, login } = makeService()
      await createHuaqiuMissingCredentialLoginListener(service)(payload({ code }), terminal)
      expect(login).not.toHaveBeenCalled()
    }
  })

  it('does not open login for an aborted turn', async () => {
    const { service, login } = makeService()
    await createHuaqiuMissingCredentialLoginListener(service)(payload({ aborted: true }), terminal)
    expect(login).not.toHaveBeenCalled()
  })

  it('coalesces concurrent failures and allows a fresh login once it settles', async () => {
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const login = vi.fn(async () => pending)
    const service = { hostMode: true, auth: { login } }
    const listener = createHuaqiuMissingCredentialLoginListener(service)

    const first = listener(payload(), terminal)
    const second = listener(payload(), terminal)
    // Both failed turns must settle while the native dialog is still open.
    await Promise.all([first, second])
    expect(login).toHaveBeenCalledTimes(1)

    release()
    await new Promise<void>((resolve) => setImmediate(resolve))
    await listener(payload(), terminal)
    expect(login).toHaveBeenCalledTimes(2)
  })

  it('swallows a login failure, logs it, and does not poison later failures', async () => {
    const login = vi.fn(async () => {
      throw new Error('host login not completed: HTTP 502')
    })
    const service = { hostMode: true, auth: { login } }
    const warn = vi.fn()
    const listener = createHuaqiuMissingCredentialLoginListener(service, warn)

    const action = await listener(payload(), terminal)
    expect(action).toBeUndefined()
    // The hook is fire-and-forget: let the rejected promise's catch run.
    await Promise.resolve()
    await Promise.resolve()
    expect(warn).toHaveBeenCalledWith('automatic Huaqiu login failed', {
      error: 'Error: host login not completed: HTTP 502',
    })

    await listener(payload(), terminal)
    expect(login).toHaveBeenCalledTimes(2)
  })
})

/** Minimal Cordis context: enough to observe what the plugin registers. */
function makeCtx() {
  const events: string[] = []
  let listener: RequestFinishListener | undefined
  let provided: InMemoryHuaqiuAuthService | undefined
  let effects = 0
  const ctx = {
    on(event: string, fn: RequestFinishListener) {
      events.push(event)
      if (event === 'agent/request-finish') listener = fn
      return { dispose() {} }
    },
    effect(fn: () => unknown) {
      effects += 1
      // Run only the `ctx.provide` effect. The webServer route registration
      // and the 5 s credential-sync poll are outside this unit's scope.
      if (effects === 1) fn()
      return { dispose() {} }
    },
    provide(key: string, value: unknown) {
      if (key === 'huaqiuAuth') provided = value as InMemoryHuaqiuAuthService
      return { dispose() {} }
    },
    get() {
      return undefined
    },
    inject() {
      return {}
    },
    webServer: {
      register() {
        return { dispose() {} }
      },
    },
  }
  return {
    ctx,
    events,
    get listener() {
      return listener
    },
    get service() {
      return provided
    },
  }
}

describe('live request-finish registration', () => {
  beforeEach(() => rmSync(TMP, { recursive: true, force: true }))
  afterEach(() => rmSync(TMP, { recursive: true, force: true }))

  it('dispatches through the RC.2 SDK and real Cordis waterfall', async () => {
    const ctx = new Context()
    const { service, login } = makeService()
    const dispose = ctx.on('agent/request-finish', createHuaqiuMissingCredentialLoginListener(service))
    const { agent, ...attempt } = payload()
    try {
      const result = await agentEvents(ctx, agent).waterfall('agent/request-finish', attempt, terminal)
      expect(result).toBeUndefined()
      expect(login).toHaveBeenCalledOnce()
    } finally {
      dispose()
    }
  })

  it('registers the live SDK waterfall and the existing attribution hook, never a durable event', async () => {
    const mounted = makeCtx()
    apply(mounted.ctx as unknown as Context, { hqEdgeBaseUrl: 'http://127.0.0.1:32999' })
    expect(mounted.events).toEqual(['llm-pi-ai/request-headers', 'agent/request-finish'])
    expect(mounted.service?.hostMode).toBe(true)
    const login = vi.spyOn(mounted.service!.auth, 'login').mockResolvedValue(undefined)
    expect(mounted.listener).toBeDefined()
    await mounted.listener!(payload(), terminal)
    expect(login).toHaveBeenCalledOnce()
  })
})

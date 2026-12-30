import { describe, expect, it, vi } from 'vitest'
import {
  CHATGPT_PLAN_BILLING_SLOT_ID,
  CHATGPT_PLAN_NS,
  CHATGPT_PLAN_SECTION_ID,
  apply,
  type ClientContext,
} from '../src/client/index.js'
import { ChatgptPlanSectionIcon } from '../src/client/SectionIcon.js'
import { en, zh } from '../src/client/locales.js'

interface Registration {
  name: string
  id?: string
  order?: number
  label?: () => string
  locale?: string
  inject?: (sessionId: string) => Record<string, unknown>
  component?: unknown
}

function fakeClient(options: { withModelDirectories?: boolean; withLocale?: boolean } = {}) {
  const registrations: Registration[] = []
  const dictionaries: Record<string, unknown> = {}
  const effect = vi.fn((fn: () => (() => void) | void) => fn())
  const store = {
    getSnapshot: () => ({ current: { provider: 'openai-chatgpt-plan', model: 'gpt-plan-test' } }),
    subscribe: () => () => {},
  }
  const ctx: ClientContext = {
    effect,
    ...options.withLocale === false ? {} : {
      locale: {
        register: (namespace, dicts) => { dictionaries[namespace] = dicts },
        bind: namespace => (key: string) => {
          const table = namespace === CHATGPT_PLAN_NS ? zh as Record<string, string> : {}
          return table[key] ?? key
        },
      },
    },
    slots: {
      inject: (_key, callback) => callback(),
      register: (spec, component) => {
        registrations.push({ ...spec, component })
        return () => {}
      },
    },
    ...options.withModelDirectories === false ? {} : {
      modelDirectories: {
        directoryFor: (sessionId: string) => {
          if (sessionId === 'throwing') throw new Error('no session scope')
          if (sessionId === 'unknown') return undefined
          return { store }
        },
      },
    },
  }
  return { ctx, registrations, dictionaries, effect, store }
}

describe('client plugin registration', () => {
  it('registers dictionaries, the ChatGPT settings section, its icon, and the billing dock', () => {
    const client = fakeClient()
    apply(client.ctx)
    expect(client.effect).toHaveBeenCalledTimes(1)
    expect(client.dictionaries[CHATGPT_PLAN_NS]).toEqual({ zh, en })

    const section = client.registrations.find(entry => entry.name === 'settings.section')
    expect(section).toMatchObject({
      id: CHATGPT_PLAN_SECTION_ID,
      order: 88,
      locale: CHATGPT_PLAN_NS,
    })
    expect(section?.label?.()).toBe(zh.nav)
    expect(typeof section?.component).toBe('function')

    const icon = client.registrations.find(entry => entry.name === 'settings.section.icon')
    expect(icon).toMatchObject({ id: CHATGPT_PLAN_SECTION_ID, component: ChatgptPlanSectionIcon })

    const dock = client.registrations.find(entry => entry.name === 'conversation.input.dock')
    expect(dock).toMatchObject({
      id: CHATGPT_PLAN_BILLING_SLOT_ID,
      order: 6,
      locale: CHATGPT_PLAN_NS,
    })
    expect(dock?.inject?.('session-1')).toEqual({ sessionId: 'session-1', store: client.store })
  })

  it('hides the billing indicator store when the model directory is absent or unavailable', () => {
    const withThrowingDirectory = fakeClient()
    apply(withThrowingDirectory.ctx)
    const dock = withThrowingDirectory.registrations.find(entry => entry.name === 'conversation.input.dock')
    expect(dock?.inject?.('throwing')).toEqual({ sessionId: 'throwing', store: undefined })
    expect(dock?.inject?.('unknown')).toEqual({ sessionId: 'unknown', store: undefined })

    const withoutDirectory = fakeClient({ withModelDirectories: false })
    apply(withoutDirectory.ctx)
    const bareDock = withoutDirectory.registrations.find(entry => entry.name === 'conversation.input.dock')
    expect(bareDock?.inject?.('session-1')).toEqual({ sessionId: 'session-1', store: undefined })
  })

  it('stays inert without a slots service and tolerates a missing locale service', () => {
    const withoutSlots: ClientContext = { locale: { register: () => undefined, bind: () => (key: string) => key } }
    expect(() => apply(withoutSlots)).not.toThrow()

    const withoutLocale = fakeClient({ withLocale: false })
    expect(() => apply(withoutLocale.ctx)).not.toThrow()
    const section = withoutLocale.registrations.find(entry => entry.name === 'settings.section')
    expect(section?.label?.()).toBe('nav')
  })
})

describe('locales', () => {
  it('keeps zh and en in exact key parity with non-empty copy', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    for (const [key, value] of Object.entries(zh)) {
      expect(value.length, `zh.${key}`).toBeGreaterThan(0)
      expect(en[key as keyof typeof zh].length, `en.${key}`).toBeGreaterThan(0)
    }
    expect(zh.signInCta).toBe('Continue with ChatGPT')
    expect(en.signInCta).toBe('Continue with ChatGPT')
    expect(zh.nav).toBe('ChatGPT')
    expect(en.nav).toBe('ChatGPT')
  })
})

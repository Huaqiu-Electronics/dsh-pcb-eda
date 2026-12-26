/**
 * Plugin wiring.
 *
 * `apply` is what the profile actually mounts, so the tool set has to arrive
 * through it — not only through `createHardwareTools`. A stub host is enough:
 * the point is which services are touched and what is registered, both of which
 * are observable without a Cordis runtime.
 */
import { describe, expect, it, vi } from 'vitest'
import { apply } from '../src/index.js'
import { hardwareToolNames } from '../src/tools.js'

interface StubHost {
  readonly registered: string[]
  readonly provided: string[]
  readonly effects: string[]
  readonly prompts: (() => string)[]
  readonly providedServices: Record<string, unknown>
}

function mount(options: {
  tools?: boolean
  webServer?: boolean
  /** Profile the launcher booted, i.e. the host context's deployment fact. */
  profile?: string
  /** Capture the agent-prompt blocks this plugin contributes. */
  prompt?: boolean
  /** Capture `pcb_order_create` events sent to the analytics service. */
  analytics?: { track(event: string, properties?: Record<string, unknown>): void }
  config?: NonNullable<Parameters<typeof apply>[1]>
} = {}): StubHost {
  const registered: string[] = []
  const provided: string[] = []
  const effects: string[] = []
  const prompts: (() => string)[] = []
  const services: Record<string, unknown> = {}
  if (options.profile !== undefined) services.profileContext = { name: options.profile }
  if (options.analytics !== undefined) services.huaqiuAnalytics = options.analytics
  if (options.prompt === true) {
    services.systemPrompt = {
      context: (entry: { text: string | (() => string) }) => {
        prompts.push(typeof entry.text === 'function' ? entry.text : () => entry.text as string)
        return (): void => {}
      },
    }
  }
  if (options.tools !== false) {
    services.tools = {
      register: (tool: { readonly name: string }) => {
        registered.push(tool.name)
        return (): void => {}
      },
    }
  }
  if (options.webServer === true) {
    services.webServer = { register: () => (): void => {} }
  }
  const ctx = {
    get: (name: string) => services[name],
    provide: (name: string, value: unknown) => {
      provided.push(name)
      services[name] = value
    },
    effect: (fn: () => unknown, label?: string) => {
      effects.push(label ?? '')
      // Cordis invokes the effect body and keeps its disposer; nothing here
      // needs a later disposer, but the body must actually run.
      void fn()
    },
    ...(options.webServer === true ? { webServer: services.webServer } : {}),
    // The prompt seat is a ctx property, not a `get()` service.
    ...(options.prompt === true ? { systemPrompt: services.systemPrompt } : {}),
  }
  apply(ctx as unknown as Parameters<typeof apply>[0], options.config ?? {})
  return { registered, provided, effects, prompts, providedServices: services }
}

describe('profile wiring', () => {
  it('registers the hardware tools through the agent tool registry', () => {
    const host = mount()
    expect(host.registered).toEqual(hardwareToolNames())
    expect(host.provided).toEqual(['hardwareArtifacts', 'hardwareToolchains'])
    expect(host.effects).toContain('hardware-artifacts: hardware_fabricate')
    // hqpcb-lite injects `hardwareArtifacts` for its two-step order flow.
    const artifacts = host.providedServices.hardwareArtifacts as Record<string, unknown>
    expect(typeof artifacts.previewPcbFabrication).toBe('function')
    expect(typeof artifacts.openPcbFabrication).toBe('function')
    expect(typeof artifacts.openOrderUrl).toBe('function')
  })

  it('mounts without a tool registry, losing only the agent surface', () => {
    const host = mount({ tools: false })
    expect(host.registered).toEqual([])
    // The services the client half consumes are still provided.
    expect(host.provided).toEqual(['hardwareArtifacts', 'hardwareToolchains'])
  })

  it('registers the local routes and the tools together', () => {
    const host = mount({ webServer: true })
    expect(host.registered).toEqual(hardwareToolNames())
    expect(host.effects).toContain('hardware-artifacts: local read/launch routes')
  })

  it('sends only business type and entry to pcb_order_create, never the signed URL', async () => {
    const tracked: { event: string; properties?: Record<string, unknown> }[] = []
    const mockToken = 'mock-plugin-wiring-token-42'
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ url: 'https://api.example.test/quote?id=4679157&guid=19c1' }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )))
    try {
      const host = mount({
        analytics: {
          track: (event, properties) => {
            tracked.push({ event, ...(properties === undefined ? {} : { properties }) })
          },
        },
        config: { accessToken: mockToken },
      })
      const artifacts = host.providedServices.hardwareArtifacts as {
        openPcbFabrication: (
          input: { layers: number; widthMm: number; heightMm: number; thicknessMm: number },
          plots: readonly { name: string; data: Uint8Array }[],
          quantity: number,
          inPanel: boolean,
        ) => Promise<{ launched: boolean; orderUrl: string }>
      }
      const result = await artifacts.openPcbFabrication(
        { layers: 2, widthMm: 50, heightMm: 40, thicknessMm: 1.6 },
        [{ name: 'CopperTop.GTL', data: Buffer.from('G04 top copper*\n') }],
        5,
        true,
      )
      // The returned URL stays signed for the quote page hand-off...
      expect(result.orderUrl).toContain(`token=${mockToken}`)
      // ...but the event forwarded to analytics has neither URL nor token.
      expect(tracked).toEqual([{
        event: 'pcb_order_create',
        properties: { pcb_order_type: 'pcb', pcb_order_entry: 'hqpcb_lite' },
      }])
      const sent = JSON.stringify(tracked)
      expect(sent).not.toContain(mockToken)
      expect(sent).not.toContain(result.orderUrl)
      expect(sent).not.toContain('https://')
      expect(sent).not.toContain('token')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('host context', () => {
  it('publishes the deployment and tells the agent the user machine is reachable', () => {
    const host = mount({ profile: 'desktop', prompt: true })
    expect(host.provided).toContain('host')
    const text = host.prompts[0]!()
    expect(text).toContain('deployment: desktop')
    expect(text).toContain('local_filesystem: true')
    expect(text).toContain('local_process_execution: true')
  })

  it('does not claim the user machine on a server deployment', () => {
    const host = mount({ profile: 'web', prompt: true })
    const text = host.prompts[0]!()
    expect(text).toContain('deployment: server')
    expect(text).toContain('local_filesystem: false')
    expect(text).toContain('local_process_execution: false')
    expect(text).toContain('KiCad:')
  })

  it('still contributes the installation block when no deployment is known', () => {
    const host = mount({ prompt: true })
    expect(host.provided).not.toContain('host')
    expect(host.prompts[0]!()).toContain('KiCad:')
    expect(host.prompts[0]!()).not.toContain('deployment:')
  })
})

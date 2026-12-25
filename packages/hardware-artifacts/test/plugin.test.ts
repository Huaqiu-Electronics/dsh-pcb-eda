/**
 * Plugin wiring.
 *
 * `apply` is what the profile actually mounts, so the tool set has to arrive
 * through it — not only through `createHardwareTools`. A stub host is enough:
 * the point is which services are touched and what is registered, both of which
 * are observable without a Cordis runtime.
 */
import { describe, expect, it } from 'vitest'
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
} = {}): StubHost {
  const registered: string[] = []
  const provided: string[] = []
  const effects: string[] = []
  const prompts: (() => string)[] = []
  const services: Record<string, unknown> = {}
  if (options.profile !== undefined) services.profileContext = { name: options.profile }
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
  apply(ctx as unknown as Parameters<typeof apply>[0], {})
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

// @vitest-environment jsdom
/**
 * Answering the installer's handoff, once (`docs/tasks/dedicated-window.md` §5).
 *
 * The rules a bug would break, and therefore the ones asserted here:
 *   - **One owner.** Two surfaces may see the same file; only the one whose
 *     `accept` returns true may start installs, and the loser starts nothing.
 *   - **Once per request.** A status poll re-renders both surfaces every few
 *     seconds; none of that may restart a download the user cancelled.
 *   - **The window first, the wizard second.** A cold start mounts the workspace
 *     step before the dedicated window loads, so the step waits
 *     {@link WIZARD_HANDOFF_GRACE_MS} — and answers anyway if the window never
 *     comes, so a request is never stranded on disk.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { useHandoffAnswer, WIZARD_HANDOFF_GRACE_MS } from '../../src/client/toolchain/use-handoff.js'
import type { ToolchainController, ToolchainId, ToolchainStatus } from '../../src/client/toolchain.js'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function status(request: ToolchainStatus['setupRequest']): ToolchainStatus {
  const tool = (id: 'kicad' | 'solidcraft'): ToolchainStatus['kicad'] =>
    ({ tool: id, state: 'unconfigured', discovery: { tool: id, state: 'done', candidates: [] } })
  return {
    kicad: tool('kicad'),
    solidcraft: tool('solidcraft'),
    setupRequest: request,
    manifest: { state: 'ready', schemaVersion: 1, url: 'https://example.test/manifest.json' },
    target: { platform: 'win32', arch: 'x64', downloadsSupported: true },
    official: { kicad: 'https://www.kicad.org/download/', solidcraft: 'https://example.test/sc' },
  }
}

const pending: ToolchainStatus['setupRequest'] = {
  state: 'pending',
  components: ['kicad', 'solidcraft'] as readonly ToolchainId[],
  remaining: ['solidcraft'] as readonly ToolchainId[],
  requestedAt: '2026-12-11T00:00:00.000Z',
}

/** A controller stub that records the calls the answer makes, in order. */
function fakeController(current: ToolchainStatus, accepted = true): ToolchainController & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    subscribe: () => () => {},
    getSnapshot: () => ({ loading: false, jobs: {}, drafts: { kicad: '', solidcraft: '' }, checks: {}, confirmed: {}, toasts: [], status: current }),
    acceptSetupRequest: async () => { calls.push('accept'); return accepted },
    install: async (tool: string) => { calls.push(`install:${tool}`) },
  } as unknown as ToolchainController & { calls: string[] }
}

function Probe(props: {
  readonly controller: ToolchainController
  readonly status: ToolchainStatus
  readonly delayMs?: number
  readonly onAnswered?: (accepted: boolean) => void
}): ReactNode {
  const answer = useHandoffAnswer({
    controller: props.controller,
    status: props.status,
    ...(props.delayMs === undefined ? {} : { delayMs: props.delayMs }),
    ...(props.onAnswered === undefined ? {} : { onAnswered: props.onAnswered }),
  })
  return createElement('span', { 'data-requested': answer.requested.join(',') })
}

async function render(element: ReactNode): Promise<{ root: ReturnType<typeof createRoot>; flush: () => Promise<void> }> {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const flush = async (): Promise<void> => {
    await act(async () => {
      for (let tick = 0; tick < 6; tick += 1) await Promise.resolve()
    })
  }
  await act(async () => { root.render(element) })
  await flush()
  return { root, flush }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('useHandoffAnswer', () => {
  it('accepts, then starts only the components the Host reports missing', async () => {
    const controller = fakeController(status(pending))
    const { root, flush } = await render(createElement(Probe, { controller, status: status(pending) }))
    await flush()
    expect(controller.calls).toEqual(['accept', 'install:solidcraft'])
    await act(async () => { root.unmount() })
  })

  it('installs nothing when another window won the race', async () => {
    const controller = fakeController(status(pending), false)
    const answered: boolean[] = []
    const { root } = await render(createElement(Probe, {
      controller, status: status(pending), onAnswered: (accepted: boolean) => { answered.push(accepted) },
    }))
    expect(controller.calls).toEqual(['accept'])
    expect(answered).toEqual([false])
    await act(async () => { root.unmount() })
  })

  it('answers each request once, however often the status is polled', async () => {
    const current = status(pending)
    const controller = fakeController(current)
    const { root, flush } = await render(createElement(Probe, { controller, status: current }))
    // Two more polls carrying the same request: a new object, the same content.
    await act(async () => { root.render(createElement(Probe, { controller, status: { ...current } })) })
    await act(async () => { root.render(createElement(Probe, { controller, status: status(pending) })) })
    await flush()
    expect(controller.calls.filter(call => call === 'accept')).toHaveLength(1)
    expect(controller.calls.filter(call => call.startsWith('install'))).toEqual(['install:solidcraft'])
    await act(async () => { root.unmount() })
  })

  it('gives a preferred surface the grace period before answering itself', async () => {
    vi.useFakeTimers()
    const controller = fakeController(status(pending))
    const { root, flush } = await render(createElement(Probe, {
      controller, status: status(pending), delayMs: WIZARD_HANDOFF_GRACE_MS,
    }))
    expect(controller.calls).toEqual([])
    // The dedicated window normally takes the request inside this window of time.
    await act(async () => { vi.advanceTimersByTime(WIZARD_HANDOFF_GRACE_MS - 1) })
    await flush()
    expect(controller.calls).toEqual([])
    // It never came: the workspace answers, so the request is not stranded.
    await act(async () => { vi.advanceTimersByTime(1) })
    await flush()
    expect(controller.calls).toEqual(['accept', 'install:solidcraft'])
    await act(async () => { root.unmount() })
  })

  it('answers a request that arrives while the surface is already open', async () => {
    const controller = fakeController(status(pending))
    const { root, flush } = await render(createElement(Probe, { controller, status: status({ state: 'none' }) }))
    expect(controller.calls).toEqual([])
    await act(async () => { root.render(createElement(Probe, { controller, status: status(pending) })) })
    await flush()
    expect(controller.calls).toEqual(['accept', 'install:solidcraft'])
    await act(async () => { root.unmount() })
  })
})

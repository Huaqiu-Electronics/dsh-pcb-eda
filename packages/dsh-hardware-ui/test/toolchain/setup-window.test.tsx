// @vitest-environment jsdom
/**
 * The dedicated setup window the installer opens (`docs/tasks/dedicated-window.md`).
 *
 * What is asserted here is what the window *is*, not how it is styled: that it
 * shows the tools the installer named, that closing it never cancels a run, that
 * a finished run still offers a retry, and — the part that is a bug if it is ever
 * wrong — that a window which loses the handoff race starts nothing.
 */
import { describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { ToolchainSetupWindow, isSetupWindow } from '../../src/client/toolchain/setup-window.js'
import type {
  InstallJob, ToolchainController, ToolchainId, ToolchainSnapshot, ToolchainStatus,
} from '../../src/client/toolchain.js'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function tool(
  id: 'kicad' | 'solidcraft',
  state: ToolchainStatus['kicad']['state'],
  extra: Partial<ToolchainStatus['kicad']> = {},
): ToolchainStatus['kicad'] {
  return { tool: id, state, discovery: { tool: id, state: 'done', candidates: [] }, ...extra }
}

function job(phase: InstallJob['phase'], extra: Partial<InstallJob> = {}): InstallJob {
  return {
    id: 'job-1', tool: 'kicad', version: '10.0.7', phase,
    received: 68, total: 100, message: '正在从 down.eda.cn 下载…', startedAt: 1,
    ...extra,
  }
}

function snapshot(patch: Partial<ToolchainSnapshot> = {}): ToolchainSnapshot {
  return {
    loading: false,
    jobs: {},
    drafts: { kicad: '', solidcraft: '' },
    checks: {},
    confirmed: {},
    toasts: [],
    cancelling: [],
    status: {
      kicad: tool('kicad', 'configured', { version: '10.0.7', installPath: 'C:\\KiCad\\10.0' }),
      solidcraft: tool('solidcraft', 'unconfigured'),
      setupRequest: { state: 'none' },
      manifest: { state: 'ready', schemaVersion: 1, url: 'https://example.test/manifest.json' },
      target: { platform: 'win32', arch: 'x64', downloadsSupported: true },
      official: { kicad: 'https://www.kicad.org/download/', solidcraft: 'https://example.test/sc' },
    },
    ...patch,
  }
}

/** A controller stub: reads one snapshot, records what the window asked of it. */
function fakeController(initial: ToolchainSnapshot, accepted = true): ToolchainController & { calls: string[] } {
  const calls: string[] = []
  const state = { snapshot: initial }
  return {
    calls,
    subscribe: () => () => {},
    getSnapshot: () => state.snapshot,
    install: async (tool: string) => { calls.push(`install:${tool}`) },
    cancel: async (id: string) => { calls.push(`cancel:${id}`); return true },
    acceptSetupRequest: async () => { calls.push('accept'); return accepted },
  } as unknown as ToolchainController & { calls: string[] }
}

/** A controller stub whose snapshot can move, as the Host's does between polls. */
function liveController(
  initial: ToolchainSnapshot,
  accepted = true,
): ToolchainController & { calls: string[]; update: (next: ToolchainSnapshot) => void } {
  const calls: string[] = []
  const listeners = new Set<() => void>()
  const state = { snapshot: initial }
  return {
    calls,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    getSnapshot: () => state.snapshot,
    install: async (tool: string) => { calls.push(`install:${tool}`) },
    cancel: async (id: string) => { calls.push(`cancel:${id}`); return true },
    acceptSetupRequest: async () => { calls.push('accept'); return accepted },
    update: (next: ToolchainSnapshot) => {
      state.snapshot = next
      for (const listener of listeners) listener()
    },
  } as unknown as ToolchainController & { calls: string[]; update: (next: ToolchainSnapshot) => void }
}

async function render(controller: ToolchainController): Promise<{ root: ReturnType<typeof createRoot>; container: HTMLElement }> {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(ToolchainSetupWindow, { controller })) })
  // The handoff answer runs persist → accept → install; let every step land
  // inside act so nothing updates the tree after the test has moved on.
  await act(async () => {
    for (let tick = 0; tick < 6; tick += 1) await Promise.resolve()
  })
  return { root, container }
}

describe('isSetupWindow', () => {
  it('claims only the flag the shell appends', () => {
    expect(isSetupWindow('?hardware-toolchain-setup=1')).toBe(true)
    expect(isSetupWindow('?hardware-toolchain-setup=1&x=2')).toBe(true)
    // The workspace window must never paint an installation surface.
    expect(isSetupWindow('')).toBe(false)
    expect(isSetupWindow('?hardware-toolchain-setup=0')).toBe(false)
    expect(isSetupWindow('?other=1')).toBe(false)
  })
})

describe('the setup window', () => {
  it('shows the tools the installer named, with per-tool progress', async () => {
    const controller = fakeController(snapshot({
      jobs: { kicad: job('download') },
      status: {
        ...snapshot().status!,
        setupRequest: { state: 'pending', components: ['kicad', 'solidcraft'], remaining: ['solidcraft'] },
      },
    }))
    const { container, root } = await render(controller)
    const rows = [...container.querySelectorAll('[data-hardware-setup-row]')]
    expect(rows.map(row => row.getAttribute('data-hardware-setup-row'))).toEqual(['kicad', 'solidcraft'])
    expect(rows[0]?.getAttribute('data-state')).toBe('running')
    expect(rows[0]?.querySelector('[data-hardware-setup-pill]')?.textContent).toContain('68%')
    expect(rows[1]?.getAttribute('data-state')).toBe('waiting')
    // A run in flight offers to stop it, not to retry it.
    expect(container.textContent).toContain('取消安装')
    expect(container.textContent).not.toContain('重试')
    await act(async () => { root.unmount() })
  })

  it('starts only what the Host reports missing, and only when it wins the request', async () => {
    const pending: ToolchainStatus = {
      ...snapshot().status!,
      setupRequest: {
        state: 'pending',
        components: ['kicad', 'solidcraft'] as readonly ToolchainId[],
        remaining: ['solidcraft'] as readonly ToolchainId[],
      },
    }
    const winner = fakeController(snapshot({ status: pending }), true)
    const first = await render(winner)
    expect(winner.calls).toContain('accept')
    expect(winner.calls).toContain('install:solidcraft')
    expect(winner.calls).not.toContain('install:kicad')
    await act(async () => { first.root.unmount() })

    // The other window consumed it first: installing here would be a second run
    // of the same component (§5, one provisioning owner).
    const loser = fakeController(snapshot({ status: pending }), false)
    const second = await render(loser)
    expect(loser.calls).toContain('accept')
    expect(loser.calls.filter(call => call.startsWith('install'))).toEqual([])
    await act(async () => { second.root.unmount() })
  })

  it('keeps talking about the components the installer named after it consumed them', async () => {
    // The window accepts the request on its first status, so the very next poll
    // reports none: the page must still show one row for a one-tool selection,
    // and must not call a finished single-tool run "partial".
    const pendingStatus: ToolchainStatus = {
      ...snapshot().status!,
      setupRequest: {
        state: 'pending',
        components: ['kicad'] as readonly ToolchainId[],
        remaining: ['kicad'] as readonly ToolchainId[],
        requestedAt: '2026-12-11T00:00:00.000Z',
      },
    }
    const controller = liveController(snapshot({ status: pendingStatus }))
    const { container, root } = await render(controller)
    expect([...container.querySelectorAll('[data-hardware-setup-row]')]
      .map(row => row.getAttribute('data-hardware-setup-row'))).toEqual(['kicad'])

    await act(async () => {
      controller.update(snapshot({
        status: { ...snapshot().status!, setupRequest: { state: 'none' } },
        jobs: { kicad: job('done', { received: 100, total: 100, percent: 100 }) },
      }))
    })
    expect([...container.querySelectorAll('[data-hardware-setup-row]')]
      .map(row => row.getAttribute('data-hardware-setup-row'))).toEqual(['kicad'])
    expect(container.textContent).toContain('工具链已就绪')
    expect(container.textContent).not.toContain('部分组件未完成')
    await act(async () => { root.unmount() })
  })

  it('keeps the card and disables the button while a cancel is in flight', async () => {
    // The Host has only been *asked* to stop; aria2 may still be writing. So the
    // row stays, the bar stays, and a second click is not a new instruction (§8.2).
    const controller = fakeController(snapshot({
      jobs: { kicad: job('download') },
      cancelling: ['job-1'],
    }))
    const { container, root } = await render(controller)
    const row = container.querySelector('[data-hardware-setup-row="kicad"]') as HTMLElement
    expect(row.textContent).toMatch(/正在取消…|Cancelling…/)
    expect(row.querySelector('[role="progressbar"]')).not.toBeNull()
    expect(row.querySelector('[data-hardware-setup-pill="kicad"]')?.textContent).toMatch(/正在取消…|Cancelling…/)
    const cancel = [...row.querySelectorAll('button')].find(button => button.textContent === '取消安装')
    expect(cancel?.disabled).toBe(true)
    await act(async () => { cancel?.click() })
    expect(controller.calls.filter(call => call.startsWith('cancel'))).toEqual([])
    await act(async () => { root.unmount() })
  })

  it('turns a cancelled job into a retryable row, not a stuck bar', async () => {
    const controller = fakeController(snapshot({
      jobs: { kicad: job('cancelled', { received: 40, total: 100, percent: 40 }) },
    }))
    const { container, root } = await render(controller)
    const row = container.querySelector('[data-hardware-setup-row="kicad"]') as HTMLElement
    expect(row.getAttribute('data-state')).toBe('cancelled')
    expect(row.querySelector('[data-hardware-setup-pill="kicad"]')!.textContent).toMatch(/已取消|Cancelled/)
    // No bar: the run is over, so there is no progress left to draw.
    expect(row.querySelector('[role="progressbar"]')).toBeNull()
    const retry = [...row.querySelectorAll('button')].find(button => button.textContent === '重试')
    expect(retry).toBeDefined()
    await act(async () => { retry?.click() })
    expect(controller.calls).toContain('install:kicad')
    // A cancelled run is terminal, so the page offers a way forward.
    expect(container.textContent).toMatch(/重试|Retry/)
    await act(async () => { root.unmount() })
  })

  it('never cancels a run because the window was closed', async () => {
    const bridge = { close: vi.fn(), openWorkspace: vi.fn() }
    ;(window as unknown as { dshDesktop?: unknown }).dshDesktop = { toolchainSetup: bridge }
    try {
      const controller = fakeController(snapshot({ jobs: { kicad: job('download') } }))
      const { root } = await render(controller)
      // Closing the document is the shell's job; nothing in this component
      // listens for unload, so an install survives a closed window.
      await act(async () => { root.unmount() })
      expect(controller.calls.filter(call => call.startsWith('cancel'))).toEqual([])
    } finally {
      delete (window as unknown as { dshDesktop?: unknown }).dshDesktop
    }
  })

  it('reports a partial run as finished, with a retry that starts only the missing tool', async () => {
    const controller = fakeController(snapshot({
      jobs: { solidcraft: job('failed', { tool: 'solidcraft', percent: undefined, error: 'download timed out' }) },
    }))
    const { container, root } = await render(controller)
    expect(container.textContent).toContain('部分组件未完成')
    expect(container.textContent).toContain('download timed out')
    const retry = [...container.querySelectorAll('button')].find(button => button.textContent === '重试')
    expect(retry).toBeDefined()
    await act(async () => { retry?.click() })
    expect(controller.calls).toContain('install:solidcraft')
    expect(controller.calls).not.toContain('install:kicad')
    await act(async () => { root.unmount() })
  })

  it('leaves closing to the window caption instead of drawing a second close button', async () => {
    // In the Desktop window the caption strip already has the system's close
    // button, so the dialog must not draw its own next to it...
    ;(window as unknown as { dshDesktop?: unknown }).dshDesktop = {
      toolchainSetup: { close: vi.fn(), openWorkspace: vi.fn() },
    }
    try {
      const desktop = await render(fakeController(snapshot()))
      expect(desktop.container.querySelector('[data-hardware-setup-close]')).toBeNull()
      await act(async () => { desktop.root.unmount() })
    } finally {
      delete (window as unknown as { dshDesktop?: unknown }).dshDesktop
    }

    // ...but a browser tab has no window chrome at all, so there the dialog is
    // the only place to offer one.
    const host = await render(fakeController(snapshot()))
    expect(host.container.querySelector('[data-hardware-setup-close]')).not.toBeNull()
    await act(async () => { host.root.unmount() })
  })

  it('hands the two exits to the shell instead of guessing what closing means', async () => {
    const bridge = { close: vi.fn(), openWorkspace: vi.fn() }
    ;(window as unknown as { dshDesktop?: unknown }).dshDesktop = { toolchainSetup: bridge }
    try {
      const { container, root } = await render(fakeController(snapshot()))
      const buttons = [...container.querySelectorAll('button')]
      const close = buttons.find(button => button.textContent === '关闭')
      const open = buttons.find(button => button.textContent === '打开 DSH')
      expect(close).toBeDefined()
      expect(open).toBeDefined()
      await act(async () => { close?.click() })
      expect(bridge.close).toHaveBeenCalledTimes(1)
      expect(bridge.openWorkspace).not.toHaveBeenCalled()
      await act(async () => { open?.click() })
      expect(bridge.openWorkspace).toHaveBeenCalledTimes(1)
      // Neither exit stops anything.
      expect(bridge.close).toHaveBeenCalledTimes(1)
      await act(async () => { root.unmount() })
    } finally {
      delete (window as unknown as { dshDesktop?: unknown }).dshDesktop
    }
  })
})

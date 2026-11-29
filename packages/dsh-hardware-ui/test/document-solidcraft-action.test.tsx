// @vitest-environment jsdom
/**
 * `Open in SolidCraft`, decided and then drawn.
 *
 * The gate is tested as a pure function because that is where the three
 * questions of §7.1 live: is this a format SolidCraft opens (the Host's list,
 * not the previewer's), is the GUI validated (independently of the CLI), and is
 * there anything to offer at all. The component tests then cover only what the
 * component adds — that an unavailable action explains itself instead of
 * disappearing silently, and that success is reported from the resolved launch
 * rather than from the click (§7.4).
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { DOCUMENT_COPY } from '../src/client/document/copy.js'
import {
  OpenInSolidCraftAction, solidCraftGate, type SolidCraftActionProps,
} from '../src/client/document/OpenInSolidCraftAction.js'
import type { InstallationsInfo } from '../src/client/model.js'

/** What a validated portable install reports, before any case narrows it. */
function installed(overrides: Partial<NonNullable<InstallationsInfo['solidcraft']>> = {}): InstallationsInfo {
  return {
    solidcraft: {
      configured: true,
      guiAvailable: true,
      cliAvailable: true,
      root: 'C:/Users/dsh/AppData/Local/dsh/toolchains/solidcraft/1.2.0',
      executable: 'C:/Users/dsh/AppData/Local/dsh/toolchains/solidcraft/1.2.0/solidcraft.exe',
      // The list the Host actually reports, from SolidCraft's own CLI surface.
      inputFormats: ['.step', '.stp', '.sc'],
      ...overrides,
    },
  }
}

beforeAll(() => {
  // jsdom does not lay out; the action is a plain button, so nothing else is needed.
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 })
})

async function render(element: ReturnType<typeof createElement>): Promise<{ root: Root; host: HTMLElement }> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => { root.render(element) })
  // The gate resolves in a microtask; one turn of the loop is enough.
  await act(async () => { await Promise.resolve() })
  return { root, host }
}

function props(overrides: Partial<SolidCraftActionProps> = {}): SolidCraftActionProps {
  return {
    absolutePath: '/w/parts/bracket.step',
    installations: async () => installed(),
    open: async () => {},
    notify: () => {},
    ...overrides,
  }
}

describe('solidCraftGate', () => {
  it('offers the action for a format the Host says SolidCraft opens', () => {
    expect(solidCraftGate('/w/parts/bracket.step', installed())).toEqual({ phase: 'supported' })
    expect(solidCraftGate('C:\\w\\parts\\bracket.stp', installed())).toEqual({ phase: 'supported' })
    expect(solidCraftGate('/w/parts/design.sc', installed())).toEqual({ phase: 'supported' })
    // Matching is case-insensitive on both sides: the Host's list and the
    // filename may disagree about capitals.
    expect(solidCraftGate('/w/parts/BRACKET.STEP', installed())).toEqual({ phase: 'supported' })
    expect(solidCraftGate('/w/parts/bracket.step', installed({ inputFormats: ['.STEP'] })))
      .toEqual({ phase: 'supported' })
  })

  it('stays away from documents SolidCraft does not open', () => {
    // The previewer draws an STL, a 3MF and a KiCad board; SolidCraft takes STL
    // and 3MF as export targets and opens neither, so §7.1's "do not infer the
    // list from the previewer" is visible right here.
    expect(solidCraftGate('/w/parts/bracket.stl', installed())).toEqual({ phase: 'unsupported' })
    expect(solidCraftGate('/w/parts/case.3mf', installed())).toEqual({ phase: 'unsupported' })
    expect(solidCraftGate('/w/boards/main.kicad_pcb', installed())).toEqual({ phase: 'unsupported' })
    expect(solidCraftGate('/w/notes/README.md', installed())).toEqual({ phase: 'unsupported' })
    // No suffix is not a suffix this action knows.
    expect(solidCraftGate('/w/parts/Makefile', installed())).toEqual({ phase: 'unsupported' })
    // A dotted directory is not an extension.
    expect(solidCraftGate('/w/v1.2/part', installed())).toEqual({ phase: 'unsupported' })
  })

  it('claims nothing without the Host\'s verified format list', () => {
    expect(solidCraftGate('/w/parts/bracket.step', installed({ inputFormats: undefined })))
      .toEqual({ phase: 'unsupported' })
    expect(solidCraftGate('/w/parts/bracket.step', {})).toEqual({ phase: 'unsupported' })
  })

  it('keeps GUI and CLI independent, and names which one is missing', () => {
    // A validated CLI with no GUI: opening a document is exactly what this
    // installation cannot do, and the reason says so (§6.2).
    const cliOnly = solidCraftGate('/w/parts/bracket.step', installed({
      guiAvailable: false,
      cliAvailable: true,
    }))
    expect(cliOnly).toEqual({ phase: 'unavailable', reason: DOCUMENT_COPY.action.solidcraftNoGui })

    const unconfigured = solidCraftGate('/w/parts/bracket.step', {
      solidcraft: { configured: false, inputFormats: ['.step'] },
    })
    expect(unconfigured).toEqual({ phase: 'unavailable', reason: DOCUMENT_COPY.action.solidcraftNotConfigured })
  })
})

describe('OpenInSolidCraftAction', () => {
  it('renders nothing until the Host has answered', async () => {
    let release: (value: InstallationsInfo) => void = () => {}
    const pending = new Promise<InstallationsInfo>((resolve) => { release = resolve })
    const { root, host } = await render(createElement(OpenInSolidCraftAction, props({
      installations: () => pending,
    })))
    // A guess would flash a button that may not survive the answer.
    expect(host.querySelector('[data-solidcraft-action]')).toBeNull()
    await act(async () => { release(installed()) })
    expect(host.querySelector('[data-solidcraft-action]')).not.toBeNull()
    await act(async () => { root.unmount() })
  })

  it('offers a ready action that names the document it will open', async () => {
    const { root, host } = await render(createElement(OpenInSolidCraftAction, props()))
    const button = host.querySelector('[data-solidcraft-action]') as HTMLButtonElement
    expect(button.getAttribute('data-solidcraft-action')).toBe('ready')
    expect(button.textContent).toBe(DOCUMENT_COPY.action.solidcraft)
    expect(button.getAttribute('title')).toBe(DOCUMENT_COPY.action.solidcraftTitle('bracket.step'))
    expect(button.getAttribute('aria-disabled')).toBe('false')
    await act(async () => { root.unmount() })
  })

  it('launches with the document\'s own absolute path and reports the confirmed start', async () => {
    const open = vi.fn(async () => {})
    const notify = vi.fn()
    const { root, host } = await render(createElement(OpenInSolidCraftAction, props({ open, notify })))
    await act(async () => {
      (host.querySelector('[data-solidcraft-action]') as HTMLButtonElement).click()
      await Promise.resolve()
    })
    // The path arrives as the owner named it: no basename, no re-resolution.
    expect(open).toHaveBeenCalledWith('/w/parts/bracket.step')
    expect(notify).toHaveBeenCalledWith('ok', DOCUMENT_COPY.action.solidcraftLaunched('bracket.step'))
    expect(host.querySelector('[data-solidcraft-action]')?.getAttribute('data-solidcraft-launched')).toBe('true')
    await act(async () => { root.unmount() })
  })

  it('reports a failed launch with the reason, and stays available to retry', async () => {
    const notify = vi.fn()
    const open = vi.fn(async () => { throw new Error('启动 SolidCraft 失败：spawn ENOENT') })
    const { root, host } = await render(createElement(OpenInSolidCraftAction, props({ open, notify })))
    await act(async () => {
      (host.querySelector('[data-solidcraft-action]') as HTMLButtonElement).click()
      await Promise.resolve()
    })
    // Success is never claimed on the click alone (§7.4).
    expect(notify).toHaveBeenCalledWith('error', expect.stringContaining('spawn ENOENT'))
    const button = host.querySelector('[data-solidcraft-action]') as HTMLButtonElement
    expect(button.getAttribute('data-solidcraft-launched')).toBeNull()
    expect(button.getAttribute('aria-busy')).toBeNull()
    expect(button.getAttribute('aria-disabled')).toBe('false')
    await act(async () => { root.unmount() })
  })

  it('draws an unavailable action that explains itself when clicked', async () => {
    const open = vi.fn(async () => {})
    const notify = vi.fn()
    const { root, host } = await render(createElement(OpenInSolidCraftAction, props({
      open,
      notify,
      installations: async () => installed({ guiAvailable: false }),
    })))
    const button = host.querySelector('[data-solidcraft-action]') as HTMLButtonElement
    expect(button.getAttribute('data-solidcraft-action')).toBe('unavailable')
    // Not `disabled`: a disabled control raises no tooltip, and the tooltip is
    // the pointer at Settings → Hardware Engineering (§7.5).
    expect(button.getAttribute('title')).toBe(DOCUMENT_COPY.action.solidcraftNoGui)
    await act(async () => {
      button.click()
      await Promise.resolve()
    })
    expect(open).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith('warn', DOCUMENT_COPY.action.solidcraftNoGui)
    await act(async () => { root.unmount() })
  })

  it('renders nothing for a document SolidCraft cannot open', async () => {
    const { root, host } = await render(createElement(OpenInSolidCraftAction, props({
      absolutePath: '/w/boards/main.kicad_pcb',
    })))
    expect(host.querySelector('[data-solidcraft-action]')).toBeNull()
    await act(async () => { root.unmount() })
  })

  it('renders nothing when the installation report cannot be read', async () => {
    // Offering a launch that would certainly fail is worse than offering none.
    const { root, host } = await render(createElement(OpenInSolidCraftAction, props({
      installations: async () => { throw new Error('route unavailable') },
    })))
    expect(host.querySelector('[data-solidcraft-action]')).toBeNull()
    await act(async () => { root.unmount() })
  })
})

// @vitest-environment jsdom
/**
 * The document actions — routed, decided and then drawn.
 *
 * Three layers, tested separately because they fail differently:
 *
 * - `routeDocument` is the §2 mapping: which application, if any, claims a
 *   suffix. It reads the Host's verified lists, so a suffix nobody lists is
 *   simply not routed rather than guessed from the previewer's adapters.
 * - `applicationGate` is availability: a route plus a validated installation,
 *   with KiCad decided per editor and SolidCraft on its GUI half alone.
 * - The component is the part that talks to a person: an unavailable action
 *   explains itself instead of disappearing, success is reported from the
 *   resolved launch rather than the click, and a configuration change reaches a
 *   mounted action without a restart.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { DOCUMENT_COPY } from '../src/client/document/copy.js'
import {
  APPLICATIONS, OpenInApplicationAction, applicationGate, applicationName, routeDocument,
  type ApplicationActionProps,
} from '../src/client/document/OpenInApplicationAction.js'
import type { InstallationsInfo } from '../src/client/model.js'

const KICAD_FORMATS = ['.kicad_sch', '.kicad_pcb', '.kicad_pro']

/** What a validated KiCad install reports, before any case narrows it. */
function kicadInstalled(overrides: Partial<NonNullable<InstallationsInfo['kicad']>> = {}): InstallationsInfo {
  return {
    kicad: {
      configured: true,
      guiAvailable: true,
      cliAvailable: true,
      root: 'C:/Users/dsh/AppData/Local/dsh/toolchains/kicad/10.0.7',
      version: '10.0.7',
      cli: 'C:/Users/dsh/AppData/Local/dsh/toolchains/kicad/10.0.7/bin/kicad-cli.exe',
      schematicEditor: 'C:/Users/dsh/AppData/Local/dsh/toolchains/kicad/10.0.7/bin/eeschema.exe',
      pcbEditor: 'C:/Users/dsh/AppData/Local/dsh/toolchains/kicad/10.0.7/bin/pcbnew.exe',
      projectManager: 'C:/Users/dsh/AppData/Local/dsh/toolchains/kicad/10.0.7/bin/kicad.exe',
      inputFormats: KICAD_FORMATS,
      ...overrides,
    },
  }
}

/** What a validated portable SolidCraft install reports. */
function solidcraftInstalled(
  overrides: Partial<NonNullable<InstallationsInfo['solidcraft']>> = {},
): InstallationsInfo {
  return {
    solidcraft: {
      configured: true,
      guiAvailable: true,
      cliAvailable: true,
      root: 'C:/Users/dsh/AppData/Local/dsh/toolchains/solidcraft/1.2.0',
      executable: 'C:/Users/dsh/AppData/Local/dsh/toolchains/solidcraft/1.2.0/solidcraft.exe',
      // The list the Host actually reports: the product's SolidCraft inputs,
      // `.stl` included (see `solidcraft-inputs.ts`).
      inputFormats: ['.step', '.stp', '.stl', '.sc'],
      ...overrides,
    },
  }
}

const BOTH = (): InstallationsInfo => ({ ...kicadInstalled(), ...solidcraftInstalled() })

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

function props(overrides: Partial<ApplicationActionProps> = {}): ApplicationActionProps {
  return {
    absolutePath: '/w/boards/main.kicad_pcb',
    application: 'kicad',
    installations: async () => BOTH(),
    open: async () => {},
    notify: () => {},
    ...overrides,
  }
}

describe('routeDocument', () => {
  it('routes KiCad design documents to KiCad', () => {
    expect(routeDocument('/w/boards/main.kicad_sch', BOTH()))
      .toEqual({ application: 'kicad', gate: { phase: 'supported' } })
    expect(routeDocument('C:\\w\\boards\\main.kicad_pcb', BOTH()))
      .toEqual({ application: 'kicad', gate: { phase: 'supported' } })
    expect(routeDocument('/w/boards/main.kicad_pro', BOTH()))
      .toEqual({ application: 'kicad', gate: { phase: 'supported' } })
    // Matching is case-insensitive on both sides (§2 reads suffixes, not names).
    expect(routeDocument('/w/boards/MAIN.KICAD_PCB', BOTH())?.application).toBe('kicad')
  })

  it('routes SolidCraft inputs to SolidCraft', () => {
    for (const path of ['/w/mech/part.step', '/w/mech/part.stp', '/w/mech/part.stl', '/w/mech/part.sc']) {
      expect(routeDocument(path, BOTH())).toEqual({ application: 'solidcraft', gate: { phase: 'supported' } })
    }
  })

  it('routes nothing it cannot verify', () => {
    // The previewer draws 3MF, OBJ, glTF, PLY and AMF; none of them is a
    // SolidCraft input the product hands off, and a KiCad worksheet has no
    // editor resolution, so none of them gets a button (§2, §33 of the task).
    for (const path of [
      '/w/mech/part.3mf', '/w/mech/part.obj', '/w/mech/part.gltf',
      '/w/mech/part.glb', '/w/mech/part.ply', '/w/mech/part.amf',
      '/w/layout.kicad_wks', '/w/notes/README.md', '/w/parts/Makefile', '/w/v1.2/part',
    ]) {
      expect(routeDocument(path, BOTH())).toBeUndefined()
    }
  })

  it('keeps the two applications\' format lists disjoint', () => {
    // If a suffix were claimed twice, one document would offer two editors and
    // `routeDocument`'s order would silently pick one. Today it cannot happen.
    const installed = BOTH()
    const kicad = new Set(installed.kicad?.inputFormats ?? [])
    const solidcraft = installed.solidcraft?.inputFormats ?? []
    expect(solidcraft.filter(format => kicad.has(format))).toEqual([])
    expect(APPLICATIONS).toEqual(['kicad', 'solidcraft'])
  })
})

describe('applicationGate', () => {
  it('offers KiCad for each document type whose editor resolved', () => {
    for (const format of KICAD_FORMATS) {
      // The gate asks about the editor the launch will use, per suffix.
      expect(applicationGate('kicad', `/w/boards/main${format}`, kicadInstalled()))
        .toEqual({ phase: 'supported' })
    }
  })

  it('withholds a document type whose editor is missing, and says which', () => {
    // A schematic editor is not a board editor: offering the pcbnew install for
    // a `.kicad_sch` would open the wrong window, so this is not "configured".
    const gate = applicationGate('kicad', '/w/boards/main.kicad_sch', kicadInstalled({
      schematicEditor: undefined,
    }))
    expect(gate).toEqual({
      phase: 'unavailable',
      reason: DOCUMENT_COPY.action.noEditor('KiCad', '.kicad_sch'),
    })
  })

  it('offers a GUI-only KiCad, which the CLI-anchored verdict calls unconfigured', () => {
    // §3: the GUI and the CLI are distinct capabilities. An installation with
    // editors and no `kicad-cli` can open a document; refusing it would confuse
    // a user whose editor plainly works.
    const gate = applicationGate('kicad', '/w/boards/main.kicad_pcb', kicadInstalled({
      configured: false,
      cliAvailable: false,
      cli: undefined,
      version: undefined,
      error: 'no kicad-cli executable under <path>',
    }))
    expect(gate).toEqual({ phase: 'supported' })
  })

  it('never offers a CLI-only KiCad, and points at the settings', () => {
    const cliOnly = applicationGate('kicad', '/w/boards/main.kicad_pcb', kicadInstalled({
      configured: true,
      guiAvailable: false,
      schematicEditor: undefined,
      pcbEditor: undefined,
      projectManager: undefined,
    }))
    expect(cliOnly).toEqual({
      phase: 'unavailable',
      reason: DOCUMENT_COPY.action.noEditor('KiCad', '.kicad_pcb'),
    })

    const nothing = applicationGate('kicad', '/w/boards/main.kicad_pcb', {
      kicad: { configured: false, guiAvailable: false, inputFormats: KICAD_FORMATS },
    })
    expect(nothing).toEqual({ phase: 'unavailable', reason: DOCUMENT_COPY.action.notConfigured('KiCad') })
  })

  it('claims nothing without the Host\'s verified format list', () => {
    expect(applicationGate('kicad', '/w/boards/main.kicad_pcb', kicadInstalled({ inputFormats: undefined })))
      .toEqual({ phase: 'unsupported' })
    expect(applicationGate('kicad', '/w/boards/main.kicad_pcb', {}))
      .toEqual({ phase: 'unsupported' })
    expect(applicationGate('solidcraft', '/w/mech/part.step', solidcraftInstalled({ inputFormats: undefined })))
      .toEqual({ phase: 'unsupported' })
  })

  it('keeps SolidCraft\'s GUI and CLI independent, and names which one is missing', () => {
    // A validated CLI with no GUI: opening a document is exactly what this
    // installation cannot do, and the reason says so.
    expect(applicationGate('solidcraft', '/w/mech/part.step', solidcraftInstalled({
      guiAvailable: false,
      cliAvailable: true,
      executable: undefined,
    }))).toEqual({ phase: 'unavailable', reason: DOCUMENT_COPY.action.noGui('SolidCraft') })

    expect(applicationGate('solidcraft', '/w/mech/part.step', {
      solidcraft: { configured: false, inputFormats: ['.step'] },
    })).toEqual({ phase: 'unavailable', reason: DOCUMENT_COPY.action.notConfigured('SolidCraft') })
  })

  it('offers a configured portable SolidCraft, which no installer ever recorded', () => {
    // A portable build has no registry key, no Start-menu entry and no file
    // association: the configured GUI executable is the whole evidence there is,
    // and the action must not ask Windows whether SolidCraft is "installed".
    const portable = applicationGate('solidcraft', '/w/mech/part.stl', solidcraftInstalled({
      configured: false,
      guiAvailable: false,
      cliAvailable: false,
      cli: undefined,
      version: undefined,
      root: 'D:/tools/solidcraft-0.49.1-windows-x64-portable',
      executable: 'D:/tools/solidcraft-0.49.1-windows-x64-portable/solidcraft.exe',
    }))
    expect(portable).toEqual({ phase: 'supported' })
  })

  it('names the application the way a person reads it', () => {
    // Product names are not translated; the sentence around them is.
    expect(applicationName('kicad')).toBe('KiCad')
    expect(applicationName('solidcraft')).toBe('SolidCraft')
    expect(DOCUMENT_COPY.action.open('KiCad')).toContain('KiCad')
    expect(DOCUMENT_COPY.action.open('SolidCraft')).toContain('SolidCraft')
  })
})

describe('OpenInApplicationAction', () => {
  it('renders nothing until the Host has answered', async () => {
    let release: (value: InstallationsInfo) => void = () => {}
    const pending = new Promise<InstallationsInfo>((resolve) => { release = resolve })
    const { root, host } = await render(createElement(OpenInApplicationAction, props({
      installations: () => pending,
    })))
    // A guess would flash a button that may not survive the answer.
    expect(host.querySelector('[data-open-in]')).toBeNull()
    await act(async () => { release(BOTH()) })
    expect(host.querySelector('[data-open-in]')).not.toBeNull()
    await act(async () => { root.unmount() })
  })

  it('offers a ready action per application, labelled with its own name', async () => {
    const kicad = await render(createElement(OpenInApplicationAction, props()))
    const kicadButton = kicad.host.querySelector('[data-open-in]') as HTMLButtonElement
    expect(kicadButton.getAttribute('data-open-in')).toBe('kicad')
    expect(kicadButton.getAttribute('data-open-in-state')).toBe('ready')
    expect(kicadButton.textContent).toBe(DOCUMENT_COPY.action.open('KiCad'))
    expect(kicadButton.getAttribute('title')).toBe(DOCUMENT_COPY.action.title('KiCad', 'main.kicad_pcb'))
    await act(async () => { kicad.root.unmount() })

    const solid = await render(createElement(OpenInApplicationAction, props({
      application: 'solidcraft',
      absolutePath: '/w/mech/part.step',
    })))
    const solidButton = solid.host.querySelector('[data-open-in]') as HTMLButtonElement
    expect(solidButton.getAttribute('data-open-in')).toBe('solidcraft')
    expect(solidButton.textContent).toBe(DOCUMENT_COPY.action.open('SolidCraft'))
    await act(async () => { solid.root.unmount() })
  })

  it('leads a .stl document, whatever the system associates it with', async () => {
    // The requirement is that the *configured* SolidCraft is the primary option:
    // the action leads the header (its registration order is below the system
    // default control's) and says so for the one application that owns the file.
    const { root, host } = await render(createElement(OpenInApplicationAction, props({
      application: 'solidcraft',
      absolutePath: '/w/mech/part.stl',
    })))
    const button = host.querySelector('[data-open-in]') as HTMLButtonElement
    expect(button.getAttribute('data-open-in')).toBe('solidcraft')
    expect(button.getAttribute('data-open-in-state')).toBe('ready')
    expect(button.getAttribute('data-open-in-primary')).toBe('')
    await act(async () => { root.unmount() })

    // The KiCad registration is not a primary anything: it speaks for KiCad only.
    const kicad = await render(createElement(OpenInApplicationAction, props()))
    expect(kicad.host.querySelector('[data-open-in]')?.getAttribute('data-open-in-primary')).toBeNull()
    await act(async () => { kicad.root.unmount() })
  })

  it('launches with the document\'s own path, spaces and non-ASCII included', async () => {
    const open = vi.fn(async () => {})
    const notify = vi.fn()
    // Nothing is quoted, escaped or re-based on the way: the Host receives the
    // exact string the document owner published (§6).
    const absolutePath = '/w/结构 外壳/左 支架.kicad_pcb'
    const { root, host } = await render(createElement(OpenInApplicationAction, props({ open, notify, absolutePath })))
    await act(async () => {
      (host.querySelector('[data-open-in]') as HTMLButtonElement).click()
      await Promise.resolve()
    })
    expect(open).toHaveBeenCalledWith(absolutePath)
    expect(notify).toHaveBeenCalledWith('ok', DOCUMENT_COPY.action.launched('KiCad', '左 支架.kicad_pcb'))
    expect(host.querySelector('[data-open-in]')?.getAttribute('data-open-in-launched')).toBe('true')
    await act(async () => { root.unmount() })
  })

  it('reports a failed launch with the reason, and stays available to retry', async () => {
    const notify = vi.fn()
    const open = vi.fn(async () => { throw new Error('spawn ENOENT') })
    const { root, host } = await render(createElement(OpenInApplicationAction, props({ open, notify })))
    await act(async () => {
      (host.querySelector('[data-open-in]') as HTMLButtonElement).click()
      await Promise.resolve()
    })
    // Success is never claimed on the click alone.
    expect(notify).toHaveBeenCalledWith('error', expect.stringContaining('spawn ENOENT'))
    const button = host.querySelector('[data-open-in]') as HTMLButtonElement
    expect(button.getAttribute('data-open-in-launched')).toBeNull()
    expect(button.getAttribute('aria-busy')).toBeNull()
    expect(button.getAttribute('aria-disabled')).toBe('false')
    await act(async () => { root.unmount() })
  })

  it('draws an unavailable action that explains itself when clicked', async () => {
    const open = vi.fn(async () => {})
    const notify = vi.fn()
    const { root, host } = await render(createElement(OpenInApplicationAction, props({
      open,
      notify,
      installations: async () => kicadInstalled({ pcbEditor: undefined }),
    })))
    const button = host.querySelector('[data-open-in]') as HTMLButtonElement
    expect(button.getAttribute('data-open-in-state')).toBe('unavailable')
    // Not `disabled`: a disabled control raises no tooltip, and the tooltip is
    // the pointer at Settings → Hardware Engineering.
    expect(button.getAttribute('title')).toBe(DOCUMENT_COPY.action.noEditor('KiCad', '.kicad_pcb'))
    await act(async () => {
      button.click()
      await Promise.resolve()
    })
    expect(open).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith('warn', DOCUMENT_COPY.action.noEditor('KiCad', '.kicad_pcb'))
    await act(async () => { root.unmount() })
  })

  it('renders nothing for a document the other application owns', async () => {
    // The KiCad registration must not claim a STEP file, and the SolidCraft one
    // must not claim a board: the lists are the Host's, not a shared guess.
    const onStep = await render(createElement(OpenInApplicationAction, props({ absolutePath: '/w/mech/part.step' })))
    expect(onStep.host.querySelector('[data-open-in]')).toBeNull()
    await act(async () => { onStep.root.unmount() })

    const onBoard = await render(createElement(OpenInApplicationAction, props({
      application: 'solidcraft',
      absolutePath: '/w/boards/main.kicad_pcb',
    })))
    expect(onBoard.host.querySelector('[data-open-in]')).toBeNull()
    await act(async () => { onBoard.root.unmount() })
  })

  it('renders nothing when the installation report cannot be read', async () => {
    // Offering a launch that would certainly fail is worse than offering none.
    const { root, host } = await render(createElement(OpenInApplicationAction, props({
      installations: async () => { throw new Error('route unavailable') },
    })))
    expect(host.querySelector('[data-open-in]')).toBeNull()
    await act(async () => { root.unmount() })
  })

  it('re-reads the report when the configuration changes under a mounted action', async () => {
    // §5: a settings write must reach an already-open document. The action does
    // not poll; the Host-reported configuration signature does.
    let installed: InstallationsInfo = kicadInstalled({ pcbEditor: undefined })
    let changed: (() => void) | undefined
    const { root, host } = await render(createElement(OpenInApplicationAction, props({
      installations: async () => installed,
      subscribe: (listener) => { changed = listener; return () => { changed = undefined } },
    })))
    expect(host.querySelector('[data-open-in]')?.getAttribute('data-open-in-state')).toBe('unavailable')

    installed = kicadInstalled()
    await act(async () => {
      changed?.()
      await Promise.resolve()
    })
    // The same document, now with an editor: the button becomes ready without a
    // reload, and `open` will reach the newly validated installation because the
    // Host re-resolves on every launch.
    expect(host.querySelector('[data-open-in]')?.getAttribute('data-open-in-state')).toBe('ready')

    // Removing the installation takes the offer away again, without crashing.
    installed = { kicad: { configured: false, guiAvailable: false, inputFormats: KICAD_FORMATS } }
    await act(async () => {
      changed?.()
      await Promise.resolve()
    })
    expect(host.querySelector('[data-open-in]')?.getAttribute('data-open-in-state')).toBe('unavailable')
    await act(async () => { root.unmount() })
    // Unmount leaves nothing listening.
    expect(changed).toBeUndefined()
  })

  it('re-checks when the same action is asked about a different document', async () => {
    const { root, host } = await render(createElement(OpenInApplicationAction, props()))
    expect(host.querySelector('[data-open-in]')).not.toBeNull()
    // A panel that switches files re-renders this component with a new owner
    // path; the previous document's gate must not survive the switch.
    await act(async () => {
      root.render(createElement(OpenInApplicationAction, props({ absolutePath: '/w/mech/part.step' })))
      await Promise.resolve()
    })
    expect(host.querySelector('[data-open-in]')).toBeNull()
    await act(async () => {
      root.render(createElement(OpenInApplicationAction, props({ absolutePath: '/w/boards/other.kicad_sch' })))
      await Promise.resolve()
    })
    expect(host.querySelector('[data-open-in]')?.getAttribute('title'))
      .toBe(DOCUMENT_COPY.action.title('KiCad', 'other.kicad_sch'))
    await act(async () => { root.unmount() })
  })
})

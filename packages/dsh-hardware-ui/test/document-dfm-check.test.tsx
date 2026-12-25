// @vitest-environment jsdom
/**
 * Document-header `DFM 检查` action: its gate, its export-then-open flow, and
 * its ownership hand-off on failure.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { DOCUMENT_COPY } from '../src/client/document/copy.js'
import { DfmCheckAction, dfmCheckGate, type DfmCheckActionProps } from '../src/client/document/DfmCheckAction.js'
import type { InstallationsInfo } from '../src/client/model.js'
import type { GerberDatasetInfo } from '../src/client/transport.js'

const installed: InstallationsInfo = {
  kicad: {
    configured: true,
    cliAvailable: true,
    guiAvailable: true,
    inputFormats: ['.kicad_pcb', '.kicad_sch'],
    cli: 'C:/kicad/bin/kicad-cli.exe',
  },
}

const dataset: GerberDatasetInfo = {
  datasetId: 'dfm-1',
  directory: 'C:/cache/dfm/dfm-1',
  boardPath: 'C:/ws/main.kicad_pcb',
  revision: 'rev-1',
  generatedAt: '2026-12-25T00:00:00.000Z',
  files: [{ name: 'main-F_Cu.gbr', bytes: 10 }],
  totalBytes: 10,
}

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 })
})

async function render(element: ReturnType<typeof createElement>): Promise<{ root: Root; host: HTMLElement }> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => { root.render(element) })
  await act(async () => { await Promise.resolve() })
  return { root, host }
}

function props(overrides: Partial<DfmCheckActionProps> = {}): DfmCheckActionProps {
  return {
    absolutePath: 'C:/ws/main.kicad_pcb',
    installations: async () => installed,
    canDfm: () => true,
    exportGerber: async () => dataset,
    openDfmTab: () => {},
    releaseGerber: async () => true,
    notify: () => {},
    ...overrides,
  }
}

describe('dfmCheckGate', () => {
  it('offers the action only for .kicad_pcb with kicad-cli and native embedding', () => {
    expect(dfmCheckGate('C:/ws/main.kicad_pcb', installed, true)).toEqual({ phase: 'supported' })
    expect(dfmCheckGate('C:/ws/main.KICAD_PCB', installed, true)).toEqual({ phase: 'supported' })
    expect(dfmCheckGate('C:/ws/main.kicad_sch', installed, true)).toEqual({ phase: 'unsupported' })
    expect(dfmCheckGate('C:/ws/README.md', installed, true)).toEqual({ phase: 'unsupported' })
    expect(dfmCheckGate('C:/ws/main.kicad_pcb', installed, false)).toEqual({
      phase: 'unavailable', reason: DOCUMENT_COPY.dfmCheck.unsupported,
    })
    expect(dfmCheckGate('C:/ws/main.kicad_pcb', { kicad: { configured: false } }, true)).toEqual({
      phase: 'unavailable', reason: DOCUMENT_COPY.dfmCheck.kicadCliMissing,
    })
    expect(dfmCheckGate('C:/ws/main.kicad_pcb', {
      kicad: { configured: true, cliAvailable: false },
    }, true)).toEqual({ phase: 'unavailable', reason: DOCUMENT_COPY.dfmCheck.kicadCliMissing })
  })
})

describe('DfmCheckAction', () => {
  it('renders nothing for non-board documents', async () => {
    const view = await render(createElement(DfmCheckAction, props({ absolutePath: 'C:/ws/main.kicad_sch' })))
    expect(view.host.querySelector('[data-dfm-check]')).toBeNull()
    await act(async () => { view.root.unmount() })
  })

  it('explains unavailability without exporting', async () => {
    const exportGerber = vi.fn(async () => dataset)
    const notify = vi.fn()
    const view = await render(createElement(DfmCheckAction, props({
      canDfm: () => false, exportGerber, notify,
    })))
    const button = view.host.querySelector('[data-dfm-check]') as HTMLButtonElement
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.getAttribute('title')).toBe(DOCUMENT_COPY.dfmCheck.unsupported)
    await act(async () => { button.click() })
    expect(notify).toHaveBeenCalledWith('warn', DOCUMENT_COPY.dfmCheck.unsupported)
    expect(exportGerber).not.toHaveBeenCalled()
    await act(async () => { view.root.unmount() })
  })

  it('exports Gerbers once and hands the dataset to a new tab', async () => {
    const exportGerber = vi.fn(async () => dataset)
    const openDfmTab = vi.fn()
    const notify = vi.fn()
    const view = await render(createElement(DfmCheckAction, props({ exportGerber, openDfmTab, notify })))
    const button = view.host.querySelector('[data-dfm-check]') as HTMLButtonElement
    expect(button.textContent).toBe(DOCUMENT_COPY.dfmCheck.label)
    // Prominent red primary CTA, pinned ahead of the viewer controls.
    expect(button.style.background).toBe('rgb(225, 37, 27)')
    expect(button.style.color).toBe('rgb(255, 255, 255)')
    expect(button.style.order).toBe('-1')
    expect(button.style.fontSize).toBe('12px')
    await act(async () => { button.click() })
    expect(exportGerber).toHaveBeenCalledWith('C:/ws/main.kicad_pcb')
    expect(openDfmTab).toHaveBeenCalledWith('C:/ws/main.kicad_pcb', dataset)
    expect(notify).toHaveBeenCalledWith('ok', DOCUMENT_COPY.dfmCheck.done)
    await act(async () => { view.root.unmount() })
  })

  it('keeps the path on the left and places the CTA before the PCB control', async () => {
    const host = document.createElement('div')
    const header = document.createElement('div')
    const path = document.createElement('span')
    path.setAttribute('data-textpreview-path', '')
    const slot = document.createElement('div')
    slot.style.display = 'contents'
    const pcb = document.createElement('button')
    pcb.textContent = 'PCB'
    header.append(path, pcb, slot)
    host.append(header)
    document.body.append(host)
    const root = createRoot(slot)
    await act(async () => { root.render(createElement(DfmCheckAction, props())) })
    await act(async () => { await Promise.resolve() })
    const button = slot.querySelector('[data-dfm-check]') as HTMLButtonElement
    expect(button.style.order).toBe('-1')
    expect(path.style.order).toBe('-2')
    await act(async () => { root.unmount() })
    expect(path.style.order).toBe('')
    host.remove()
  })

  it('releases the exported dataset when opening the tab fails', async () => {
    const releaseGerber = vi.fn(async () => true)
    const notify = vi.fn()
    const view = await render(createElement(DfmCheckAction, props({
      openDfmTab: () => { throw new Error('no tab service') },
      releaseGerber, notify,
    })))
    const button = view.host.querySelector('[data-dfm-check]') as HTMLButtonElement
    await act(async () => { button.click() })
    expect(releaseGerber).toHaveBeenCalledWith('dfm-1')
    expect(notify).toHaveBeenCalledWith('error', DOCUMENT_COPY.dfmCheck.failed('no tab service'))
    await act(async () => { view.root.unmount() })
  })
})

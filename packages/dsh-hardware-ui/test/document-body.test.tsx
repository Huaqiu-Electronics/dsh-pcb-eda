// @vitest-environment jsdom
/**
 * The document body as the user meets it.
 *
 * Two behaviours are the whole contract of a preview body: it renders the
 * document, and when it cannot, it says so *inside the document*. A thrown error
 * escaping into the MDI shell would take the panel and the conversation with it,
 * so the failure path is asserted as carefully as the success path.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

const calls = { render: 0, symbols: [] as unknown[], footprints: [] as unknown[] }
const RESULT = { canvas: {}, viewer: {}, dispose: () => {} }
vi.mock('@huaqiu/ecad-renderer', () => ({
  renderSchematic: async () => { calls.render += 1; return RESULT },
  renderPcb: async () => { calls.render += 1; return RESULT },
  renderSymbol: async (symbol: unknown) => { calls.render += 1; calls.symbols.push(symbol); return RESULT },
  renderFootprint: async (footprint: unknown) => { calls.render += 1; calls.footprints.push(footprint); return RESULT },
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { EcadBody, decodeDocumentText, type EcadBodyProps } from '../src/client/document/EcadBody.js'
import { sheetReferences } from '../src/client/document/sheets.js'
import {
  EMPTY_SYMBOL_LIBRARY, FOOTPRINT, SINGLE_SYMBOL_LIBRARY, SYMBOL_LIBRARY,
} from './fixtures/ecad.js'

const FLAT = '(kicad_sch (version 20231120) (uuid "root"))'
const HIERARCHICAL = `(kicad_sch (version 20231120) (uuid "root")
  (sheet (at 10 10) (size 20 20)
    (property "Sheetname" "Power")
    (property "Sheet file" ` + '"power.kicad_sch"' + `))
)`

function props(text: string, overrides: Partial<EcadBodyProps> = {}): EcadBodyProps {
  const controller = new AbortController()
  return {
    sessionId: 'session-1',
    resourceAddress: 'dsh-resource://file/session/session-1/boards/main.kicad_sch',
    content: { kind: 'bytes', data: new TextEncoder().encode(text) as Uint8Array<ArrayBuffer> },
    wrap: false,
    scrollportRef: () => {},
    addResource: () => {},
    setResources: () => {},
    useTabInfo: () => ({ tab: { id: 'tab-1', signal: controller.signal } }),
    kind: 'schematic',
    ...overrides,
  }
}

// jsdom never lays anything out, and the mount correctly refuses to render into
// a zero-sized box. Every element is given a box so the real code path runs.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 })
})

async function render(element: ReturnType<typeof createElement>): Promise<{ root: Root; host: HTMLElement }> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => { root.render(element) })
  return { root, host }
}

/** Let the mount's animation-frame and microtask chain settle. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 250))
  })
}

describe('EcadBody', () => {
  it('shows progress, then the rendered document with its interaction hint', async () => {
    const { root, host } = await render(createElement(EcadBody, props(FLAT)))
    expect(host.querySelector('[data-ecad-loading]')).not.toBeNull()
    await settle()
    expect(host.querySelector('[data-ecad-loading]')).toBeNull()
    expect(host.querySelector('[data-ecad-preview]')?.getAttribute('data-ecad-kind')).toBe('schematic')
    expect(host.querySelector('[data-ecad-hint]')?.textContent).toContain('滚轮缩放')
    await act(async () => { root.unmount() })
  })

  it('renders a malformed file as an in-document error, not a crash', async () => {
    const { root, host } = await render(createElement(EcadBody, props('definitely not sexpr')))
    await settle()
    const alert = host.querySelector('[data-ecad-error]')
    expect(alert).not.toBeNull()
    expect(alert?.getAttribute('role')).toBe('alert')
    expect(alert?.textContent).toContain('解析失败')
    await act(async () => { root.unmount() })
  })

  it('discloses declared child sheets and which of them could not be read', async () => {
    const probe = vi.fn(async (path: string) => path.endsWith('power.kicad_sch'))
    const { root, host } = await render(createElement(EcadBody, props(HIERARCHICAL, { probeSheet: probe })))
    await settle()
    const sheets = host.querySelector('[data-ecad-sheets]')
    expect(sheets).not.toBeNull()
    expect(sheets?.textContent).toContain('本图引用 1 个子图')
    expect(sheets?.textContent).toContain('Power')
    // The declared reference is resolved against the document, not the cwd.
    // Forward the source URI as well, retaining the document's execution host.
    expect(probe).toHaveBeenCalledWith('boards/power.kicad_sch', expect.anything(),
      'dsh-resource://file/session/session-1/boards/main.kicad_sch')
    await act(async () => { root.unmount() })
  })

  it('does not claim a hierarchy for a flat schematic', async () => {
    const { root, host } = await render(createElement(EcadBody, props(FLAT)))
    await settle()
    expect(host.querySelector('[data-ecad-sheets]')).toBeNull()
    await act(async () => { root.unmount() })
  })
})

describe('EcadBody - library kinds', () => {
  beforeEach(() => {
    calls.render = 0
    calls.symbols = []
    calls.footprints = []
  })

  const symbolProps = (text: string): EcadBodyProps => props(text, {
    kind: 'symbol',
    resourceAddress: 'dsh-resource://file/session/session-1/lib/Device.kicad_sym',
  })

  it('offers every symbol in the library, and draws the one picked', async () => {
    const { root, host } = await render(createElement(EcadBody, symbolProps(SYMBOL_LIBRARY)))
    await settle()

    const picker = host.querySelector('[data-ecad-symbols] select') as HTMLSelectElement | null
    expect(picker).not.toBeNull()
    // The options are the library's own names, in file order.
    expect(Array.from(picker?.options ?? []).map(option => option.textContent)).toEqual(['R', 'C'])
    expect((calls.symbols[0] as { name: string }).name).toBe('R')

    picker!.value = '1'
    await act(async () => { picker!.dispatchEvent(new Event('change', { bubbles: true })) })
    await settle()
    expect((calls.symbols[calls.symbols.length - 1] as { name: string }).name).toBe('C')
    expect(picker?.value).toBe('1')
    await act(async () => { root.unmount() })
  })

  it('keeps the picker out of the way when there is nothing to pick', async () => {
    const { root, host } = await render(createElement(EcadBody, symbolProps(SINGLE_SYMBOL_LIBRARY)))
    await settle()
    expect(host.querySelector('[data-ecad-symbols]')).toBeNull()
    expect((calls.symbols[0] as { name: string }).name).toBe('R')
    await act(async () => { root.unmount() })
  })

  it('says a library without symbols is empty, in the viewer for that kind', async () => {
    const { root, host } = await render(createElement(EcadBody, symbolProps(EMPTY_SYMBOL_LIBRARY)))
    await settle()
    const alert = host.querySelector('[data-ecad-error]')
    expect(alert?.textContent).toContain('符号')
    expect(alert?.textContent).toContain('没有符号')
    expect(host.querySelector('[data-ecad-symbols]')).toBeNull()
    await act(async () => { root.unmount() })
  })

  it('renders a footprint document like any other flat ECAD view', async () => {
    const { root, host } = await render(createElement(EcadBody, props(FOOTPRINT, {
      kind: 'footprint',
      resourceAddress: 'dsh-resource://file/session/session-1/lib/R_0805.kicad_mod',
    })))
    await settle()
    expect(host.querySelector('[data-ecad-preview]')?.getAttribute('data-ecad-kind')).toBe('footprint')
    expect((calls.footprints[0] as { pads: unknown[] }).pads).toHaveLength(2)
    expect(host.querySelector('[data-ecad-symbols]')).toBeNull()
    // A footprint has no sheet hierarchy, so the pan/zoom hint is the whole overlay.
    expect(host.querySelector('[data-ecad-hint]')).not.toBeNull()
    await act(async () => { root.unmount() })
  })
})

describe('decodeDocumentText', () => {
  it('decodes UTF-8 and drops a byte-order mark', () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, 0x28, 0x61, 0x29])
    expect(decodeDocumentText(withBom)).toBe('(a)')
  })

  it('keeps non-ASCII text intact', () => {
    expect(decodeDocumentText(new TextEncoder().encode('原理图 "R1"'))).toBe('原理图 "R1"')
  })
})

describe('sheetReferences against the same fixture the body uses', () => {
  it('finds the one declared sheet', () => {
    const parsed = { sheets: [{ properties: [{ name: 'Sheetname', text: 'Power' }, { name: 'Sheet file', text: 'power.kicad_sch' }] }] }
    expect(sheetReferences(parsed, 'boards/main.kicad_sch')).toHaveLength(1)
  })
})

describe('complete viewer composition', () => {
  it('passes parsed PCB data to the scene without mounting the legacy layer-only viewer', async () => {
    const count = calls.render
    const renderDocument = vi.fn(() => createElement('span', { 'data-complete-viewer': true }, 'complete'))
    const { root, host } = await render(createElement(EcadBody, props('(kicad_pcb (version 20240108) (generator test))', { kind: 'pcb', renderDocument })))
    expect(host.querySelector('[data-complete-viewer]')).not.toBeNull()
    expect(renderDocument).toHaveBeenCalledWith(expect.objectContaining({ kind: 'pcb', data: expect.any(Object) }))
    expect(calls.render).toBe(count)
    await act(async () => { root.unmount() })
  })

  it('keeps parse errors inside the file preview before creating the complete viewer', async () => {
    const renderDocument = vi.fn(() => null)
    const { root, host } = await render(createElement(EcadBody, props('invalid', { renderDocument })))
    expect(host.querySelector('[data-ecad-error]')).not.toBeNull()
    expect(renderDocument).not.toHaveBeenCalled()
    await act(async () => { root.unmount() })
  })

  it('preserves child-sheet disclosure with the complete schematic viewer', async () => {
    const renderDocument = vi.fn(() => createElement('span', null, 'complete'))
    const { root, host } = await render(createElement(EcadBody, props(HIERARCHICAL, { renderDocument })))
    expect(host.querySelector('[data-ecad-sheets]')?.textContent).toContain('Power')
    expect(renderDocument).toHaveBeenCalled()
    await act(async () => { root.unmount() })
  })
})
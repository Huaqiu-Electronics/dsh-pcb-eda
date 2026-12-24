// @vitest-environment jsdom
/**
 * Prototype layout guards (`dsh_pcb_eda_desktop_web_profile_ui_prototype`):
 * - Symbol Gen: empty card vs. 2-column input summary above the output card.
 * - Footprint Gen: stacked upload + package row; Edit toggle exposes inline
 *   numeric inputs and Generate confirms the edited values; Re-extract works
 *   with the initially displayed package family.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { SymbolGenPage } from '../src/pages/SymbolGenPage.js'
import { FootprintGenPage } from '../src/pages/FootprintGenPage.js'
import { EditFootprint } from '../src/components/editFootprint/EditFootprint.js'
import { translateFor } from '../src/copy/index.js'
import type { ComponentGenPorts, HistoryEntry } from '../src/ports.js'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const t = translateFor('en')

function fakePorts(): ComponentGenPorts {
  return {
    config: async () => ({
      hostMode: true,
      capabilities: { symbol: true, footprint: true },
      limits: { imageBytes: 4 * 1024 * 1024 },
    }),
    auth: {
      isAuthenticated: async () => true,
      getUserInfo: async () => ({ nickname: 'tester' }),
      login: async () => {},
      onAuthStateChanged: () => () => {},
    },
    startJob: async () => { throw new Error('not expected') },
    jobEvents: () => () => {},
    abortJob: async () => {},
    history: async () => ({ entries: [] }),
    historyEntry: async () => null,
    patchHistory: async () => { throw new Error('not expected') },
    deleteHistory: async () => {},
    artifactContent: async () => '(kicad_symbol_lib (version 20231120))',
    inputImage: async () => 'data:image/png;base64,AAAA',
  }
}

let root: Root | undefined
let container: HTMLDivElement

beforeEach(() => {
  document.body.innerHTML = ''
  container = document.createElement('div')
  document.body.appendChild(container)
})

afterEach(() => {
  if (root) {
    act(() => { root!.unmount() })
    root = undefined
  }
  document.body.innerHTML = ''
})

const buttonByText = (text: string): HTMLButtonElement | undefined =>
  [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)

describe('Symbol Gen layouts', () => {
  it('shows the empty card with the instruction row and Generate Symbol button', async () => {
    root = createRoot(container)
    await act(async () => { root!.render(<SymbolGenPage ports={fakePorts()} t={t} />) })
    await act(async () => { await Promise.resolve() })

    expect(container.querySelector('.cga-upload')).not.toBeNull()
    expect(container.querySelector('.cga-upload--compact')).toBeNull()
    expect(container.querySelector('.cga-symbol-input__row')).not.toBeNull()
    expect(buttonByText('Generate Symbol')).toBeTruthy()
  })

  it('replaces the empty card with a compact input summary above the output card', async () => {
    const entry: HistoryEntry = {
      id: 'sym-1',
      kind: 'symbol',
      createdAt: '2026-12-16T10:00:00.000Z',
      status: 'generated',
      input: { imageId: 'img-1', instruction: 'pin 1 is VIN' },
      result: { artifactId: 'art-1', filename: 'LDO.kicad_sym' },
    }
    root = createRoot(container)
    await act(async () => {
      root!.render(<SymbolGenPage ports={fakePorts()} t={t} reopen={{ n: 1, entry }} />)
    })
    await act(async () => { await Promise.resolve() })

    const summary = container.querySelector('.cga-input-summary')
    expect(summary).not.toBeNull()
    expect(summary!.querySelector('.cga-upload--compact .cga-upload__thumb')).not.toBeNull()
    expect(summary!.querySelector('.cga-symbol-input__actions')).not.toBeNull()
    expect((container.querySelector('.cga-input-summary input.cga-field__input') as HTMLInputElement | null)?.value).toBe('pin 1 is VIN')
    expect(buttonByText('Regenerate')).toBeTruthy()
    // No big empty-state dropzone once a result is on screen.
    expect(container.querySelector('.cga-symbol-input__row')).toBeNull()
    // Output card toolbar: Download on the left.
    expect(buttonByText('Download .kicad_sym')).toBeTruthy()
  })

  it('renders the use-default-lib-name checkbox checked and forwards false when unchecked', async () => {
    const placeArtifact = vi.fn(async () => ({ ok: true }))
    const ports: ComponentGenPorts = {
      ...fakePorts(),
      place: { canPlace: () => true, placeArtifact },
    }
    const entry: HistoryEntry = {
      id: 'sym-1',
      kind: 'symbol',
      createdAt: '2026-12-16T10:00:00.000Z',
      status: 'generated',
      input: { imageId: 'img-1' },
      result: { artifactId: 'art-1', filename: 'LDO.kicad_sym', uri: 'file:///LDO.kicad_sym' },
    }
    root = createRoot(container)
    await act(async () => {
      root!.render(<SymbolGenPage ports={ports} t={t} reopen={{ n: 1, entry }} />)
    })
    await act(async () => { await Promise.resolve() })

    const checkbox = container.querySelector<HTMLInputElement>('.cga-checkline input[type="checkbox"]')
    expect(checkbox).not.toBeNull()
    expect(checkbox!.checked).toBe(true)

    await act(async () => { buttonByText('Place in editor')!.click() })
    expect(placeArtifact).toHaveBeenLastCalledWith({
      type: 'symbol',
      artifactUri: 'file:///LDO.kicad_sym',
      filename: 'LDO.kicad_sym',
      useDefaultLibName: true,
    })

    await act(async () => { checkbox!.click() })
    expect(checkbox!.checked).toBe(false)
    await act(async () => { buttonByText('Place in editor')!.click() })
    expect(placeArtifact).toHaveBeenLastCalledWith({
      type: 'symbol',
      artifactUri: 'file:///LDO.kicad_sym',
      filename: 'LDO.kicad_sym',
      useDefaultLibName: false,
    })
  })
})

describe('Footprint Gen layouts', () => {
  it('renders the use-default-lib-name checkbox checked and forwards false when unchecked', async () => {
    const placeArtifact = vi.fn(async () => ({ ok: true }))
    const ports: ComponentGenPorts = {
      ...fakePorts(),
      place: { canPlace: () => true, placeArtifact },
    }
    const entry: HistoryEntry = {
      id: 'fp-1',
      kind: 'footprint',
      createdAt: '2026-12-16T10:00:00.000Z',
      status: 'generated',
      input: { imageId: 'img-1' },
      result: { artifactId: 'art-2', filename: 'SOT23.kicad_mod', uri: 'file:///SOT23.kicad_mod' },
    }
    root = createRoot(container)
    await act(async () => {
      root!.render(<FootprintGenPage ports={ports} t={t} reopen={{ n: 1, entry }} />)
    })
    await act(async () => { await Promise.resolve() })

    const checkbox = container.querySelector<HTMLInputElement>('.cga-checkline input[type="checkbox"]')
    expect(checkbox).not.toBeNull()
    expect(checkbox!.checked).toBe(true)

    await act(async () => { buttonByText('Place in editor')!.click() })
    expect(placeArtifact).toHaveBeenLastCalledWith({
      type: 'footprint',
      artifactUri: 'file:///SOT23.kicad_mod',
      filename: 'SOT23.kicad_mod',
      useDefaultLibName: true,
    })

    await act(async () => { checkbox!.click() })
    expect(checkbox!.checked).toBe(false)
    await act(async () => { buttonByText('Place in editor')!.click() })
    expect(placeArtifact).toHaveBeenLastCalledWith({
      type: 'footprint',
      artifactUri: 'file:///SOT23.kicad_mod',
      filename: 'SOT23.kicad_mod',
      useDefaultLibName: false,
    })
  })
})

describe('Footprint Gen dimension editor', () => {
  const dimensions = { b_min: 1.1, b_max: 1.3, pitch: 0.95, pin_count: 3 }

  it('toggles inline editing with Edit and confirms the edited value with Generate', async () => {
    const onConfirm = vi.fn()
    root = createRoot(container)
    await act(async () => {
      root!.render(
        <EditFootprint
          pkgType="sot23"
          dimensions={dimensions}
          canEdit
          t={t}
          onConfirm={onConfirm}
          onExtract={() => {}}
        />,
      )
    })
    await act(async () => { await Promise.resolve() })

    expect(container.querySelector('.cga-eip__inline')).toBeNull()
    expect(buttonByText('Edit')).toBeTruthy()
    expect(buttonByText('Generate')).toBeTruthy()

    await act(async () => { buttonByText('Edit')!.click() })
    const inline = container.querySelector('.cga-eip__inline')
    expect(inline).not.toBeNull()
    // One input per editable data point; the first is b_min.
    const inputs = [...inline!.querySelectorAll<HTMLInputElement>('.cga-eip__inline-input')]
    expect(inputs.length).toBe(12)
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(inputs[0]!, '1.75')
      inputs[0]!.dispatchEvent(new Event('input', { bubbles: true }))
    })

    await act(async () => { buttonByText('Generate')!.click() })
    expect(onConfirm).toHaveBeenCalledTimes(1)
    const [values, edited] = onConfirm.mock.calls[0]!
    expect(values.b_min).toBe(1.75)
    expect(edited.b_min).toBe(true)
    // The diagram/point value follows the edit.
    expect(container.querySelector('.cga-eip__point')?.textContent).toBe('1.75')
  })

  it('re-extracts with the initially displayed package family without changing the select', async () => {
    const onExtract = vi.fn()
    root = createRoot(container)
    await act(async () => {
      root!.render(
        <EditFootprint
          pkgType="sot23"
          dimensions={dimensions}
          canEdit
          t={t}
          onConfirm={() => {}}
          onExtract={onExtract}
        />,
      )
    })
    await act(async () => { await Promise.resolve() })

    expect(buttonByText('Extract')).toBeTruthy()
    await act(async () => { buttonByText('Extract')!.click() })
    expect(onExtract).toHaveBeenCalledWith('sot23')
  })

  it('shows the read-only pin count until Edit is toggled on', async () => {
    root = createRoot(container)
    await act(async () => {
      root!.render(
        <EditFootprint
          pkgType="sot23"
          dimensions={dimensions}
          canEdit
          t={t}
          onConfirm={() => {}}
          onExtract={() => {}}
        />,
      )
    })
    await act(async () => { await Promise.resolve() })

    expect(container.querySelector('.cga-eip__stat .cga-eip__field-value')?.textContent).toBe('3')
    expect(container.querySelector('.cga-eip__stat .cga-eip__field-input')).toBeNull()
    await act(async () => { buttonByText('Edit')!.click() })
    expect(container.querySelector('.cga-eip__stat .cga-eip__field-input')).not.toBeNull()
  })
})

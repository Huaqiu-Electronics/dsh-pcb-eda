import type { boardProto } from '@huaqiu/kicad-sexpr-parser'
import type { PcbSelectionKind } from './pcb-selection-binding.js'
import { hasPcbRoutingPreview } from './routing-contract.js'

export function mountPcbLayerSelector(
  container: HTMLElement,
  rendered: object,
  boardLayers: readonly boardProto.I_Layer[],
): (() => void) | undefined {
  if (!('routing' in rendered) || !hasPcbRoutingPreview(rendered.routing)) {
    return undefined
  }
  const routing = rendered.routing
  const initial = routing.captureView().layers
  if (initial.size === 0) {
    return undefined
  }

  const doc = container.ownerDocument
  const entries = new Map(boardLayers.map(layer => [layer.canonical_name, layer.user_name]))
  const controls = new Map<string, HTMLInputElement>()
  const picker = doc.createElement('details')
  picker.dataset.pcbLayerSelector = ''
  picker.style.cssText = 'position:absolute;inset:8px;z-index:1;pointer-events:none;font:inherit;color:var(--dsw-alias-label-primary,CanvasText)'
  const summary = doc.createElement('summary')
  summary.textContent = 'PCB 图层'
  const surface = 'background:var(--dsw-alias-bg-layer-1,Canvas);border:1px solid var(--dsw-alias-border-l2,GrayText);border-radius:8px;pointer-events:auto'
  summary.style.cssText = surface + ';width:max-content;max-width:100%;padding:4px 8px;cursor:pointer;font-size:12px'

  const panel = doc.createElement('div')
  panel.setAttribute('role', 'group')
  panel.setAttribute('aria-label', 'PCB 图层可见性')
  panel.style.cssText = surface + ';box-sizing:border-box;width:min(100%,15rem);max-height:min(19rem,calc(100% - 32px));overflow:auto;overscroll-behavior:contain;padding:6px 8px;font-size:12px'
  const presets = doc.createElement('div')
  presets.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;margin-block-end:6px'

  function sync() {
    const current = routing.captureView().layers
    for (const [name, input] of controls) {
      input.checked = current.get(name) === true
    }
  }

  function setVisibility(choose: (layer: string, visible: boolean) => boolean) {
    const current = routing.captureView()
    const layers = new Map(current.layers)
    let changed = false
    for (const [name, visible] of layers) {
      const next = choose(name, visible)
      if (next !== visible) {
        layers.set(name, next)
        changed = true
      }
    }
    if (changed) {
      routing.restoreView({ ...current, layers })
    }
    sync()
  }

  for (const [text, side] of [['顶面', 'F.'], ['底面', 'B.'], ['全部', '']] as const) {
    const button = doc.createElement('button')
    button.type = 'button'
    button.textContent = text
    button.style.cssText = 'font:inherit;color:inherit;background:transparent;border:1px solid var(--dsw-alias-border-l2,GrayText);border-radius:5px;padding:2px 6px;cursor:pointer'
    button.addEventListener('click', () => {
      setVisibility(name => {
        if (side === '') {
          return true
        }
        if (name.startsWith('F.') || name.startsWith('B.')) {
          return name.startsWith(side)
        }
        return !name.endsWith('.Cu')
      })
    })
    presets.append(button)
  }
  panel.append(presets)
  const selection = 'selection' in rendered ? rendered.selection : undefined
  if (
    typeof selection === 'object' &&
    selection !== null &&
    'setBoxSelectionKinds' in selection &&
    typeof selection.setBoxSelectionKinds === 'function'
  ) {
    const setKinds = selection.setBoxSelectionKinds.bind(selection)
    const kinds = new Set<PcbSelectionKind>(['pcb-footprint'])
    const group = doc.createElement('fieldset')
    const legend = doc.createElement('legend')
    legend.textContent = 'Selectable objects'
    group.append(legend)
    for (const [kind, text] of [
      ['pcb-footprint', 'Footprints'],
      ['pcb-track', 'Tracks'],
      ['pcb-pad', 'Pads'],
      ['pcb-via', 'Vias'],
    ] as const) {
      const label = doc.createElement('label')
      label.style.cssText = 'display:flex;align-items:center;gap:6px;min-height:24px;cursor:pointer'
      const input = doc.createElement('input')
      input.type = 'checkbox'
      input.checked = kinds.has(kind)
      input.addEventListener('change', () => {
        if (input.checked) {
          kinds.add(kind)
        } else {
          kinds.delete(kind)
        }
        setKinds([...kinds])
      })
      label.append(input, text)
      group.append(label)
    }
    panel.append(group)
  }

  for (const [name] of initial) {
    const label = doc.createElement('label')
    label.style.cssText = 'display:flex;align-items:center;gap:6px;min-height:24px;overflow-wrap:anywhere;cursor:pointer'
    const input = doc.createElement('input')
    input.type = 'checkbox'
    input.style.margin = '0'
    input.addEventListener('change', () => {
      setVisibility((layer, visible) => layer === name ? input.checked : visible)
    })
    const alias = entries.get(name)
    const layerName = name === 'F.Cu' ? '顶层' : name === 'B.Cu' ? '底层' : alias
    label.append(input, layerName && layerName !== name ? `${layerName}（${name}）` : name)
    controls.set(name, input)
    panel.append(label)
  }

  picker.addEventListener('toggle', () => {
    if (picker.open) {
      sync()
    }
  })
  picker.addEventListener('keydown', event => {
    if (event.key === 'Escape' && picker.open) {
      event.stopPropagation()
      picker.open = false
      summary.focus()
    }
  })
  const lifetime = new AbortController()
  doc.addEventListener('pointerdown', event => {
    if (picker.open && !event.composedPath().includes(picker)) {
      picker.open = false
    }
  }, { signal: lifetime.signal, capture: true })

  picker.append(summary, panel)
  sync()
  container.append(picker)
  return () => {
    lifetime.abort()
    picker.remove()
  }
}

interface Point { readonly x: number; readonly y: number }
interface ViewState {
  readonly center: Point
  readonly zoom: number
  readonly rotation: number
  readonly layers: ReadonlyMap<string, boolean>
}

interface Overlay {
  readonly traces: readonly { readonly layer: string; readonly width: number; readonly points: readonly Point[] }[]
  readonly vias: readonly { readonly position: Point; readonly diameter: number; readonly layers: readonly string[] }[]
}

export interface PcbRoutingPreview {
  setSnapshot(snapshot: Overlay): void
  captureView(): ViewState
  restoreView(state: ViewState): void
}

export function hasPcbRoutingPreview(value: unknown): value is PcbRoutingPreview {
  return value !== null && typeof value === 'object'
    && 'setSnapshot' in value && typeof value.setSnapshot === 'function'
    && 'captureView' in value && typeof value.captureView === 'function'
    && 'restoreView' in value && typeof value.restoreView === 'function'
}

/**
 * Rectangle reported to the desktop host for embedding the native HQDFM window.
 *
 * The right sidebar slides in and out with a CSS `transform: translateX(...)`
 * transition on its docked host. `getBoundingClientRect()` includes that
 * transform, so measuring during the slide yields the off-screen destination
 * instead of where the panel will rest. `ResizeObserver` never fires for a
 * transform (layout width/height do not change), so a stale coordinate would
 * stay pinned forever. Subtracting the accumulated CSS transform translations
 * gives the resting layout rectangle at any point of the animation.
 */

export interface DfmBounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly devicePixelRatio: number
}

function translationOf(style: CSSStyleDeclaration): { x: number; y: number } {
  let x = 0
  let y = 0
  const transform = style.transform
  if (transform !== '' && transform !== 'none') {
    const matrix = /^matrix\(([^)]+)\)$/.exec(transform)
    if (matrix !== null) {
      const parts = matrix[1]!.split(',').map(Number)
      if (parts.length === 6 && parts.every(Number.isFinite)) {
        x += parts[4]!
        y += parts[5]!
      }
    } else {
      const matrix3d = /^matrix3d\(([^)]+)\)$/.exec(transform)
      if (matrix3d !== null) {
        const parts = matrix3d[1]!.split(',').map(Number)
        if (parts.length === 16 && parts.every(Number.isFinite)) {
          x += parts[12]!
          y += parts[13]!
        }
      }
    }
  }
  // Individual `translate` property (equivalent to a pre-transform translation).
  const translate = style.translate
  if (translate !== '' && translate !== 'none') {
    const lengths = translate.match(/-?\d*\.?\d+(?:e[+-]?\d+)?px/gi)
    if (lengths !== null) {
      x += Number.parseFloat(lengths[0] ?? '0')
      y += Number.parseFloat(lengths[1] ?? '0')
    }
  }
  return { x, y }
}

/** Measure the DFM content area in untransformed viewport coordinates. */
export function measureDfmBounds(element: HTMLElement | null): DfmBounds | undefined {
  if (element === null) return undefined
  const rect = element.getBoundingClientRect()
  if (!(rect.width > 0) || !(rect.height > 0)) return undefined
  let offsetX = 0
  let offsetY = 0
  for (let node: HTMLElement | null = element;
    node !== null && node !== document.documentElement;
    node = node.parentElement) {
    const style = window.getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
      return undefined
    }
    const { x, y } = translationOf(style)
    offsetX += x
    offsetY += y
  }
  return {
    x: Math.round(rect.left - offsetX),
    y: Math.round(rect.top - offsetY),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
    devicePixelRatio: window.devicePixelRatio > 0 ? window.devicePixelRatio : 1,
  }
}

export function sameDfmBounds(a: DfmBounds, b: DfmBounds): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && a.devicePixelRatio === b.devicePixelRatio
}

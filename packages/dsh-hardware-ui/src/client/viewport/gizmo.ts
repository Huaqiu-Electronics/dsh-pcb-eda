import {
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  Float32BufferAttribute,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  SRGBColorSpace,
  Vector2,
  Vector3,
  Vector4,
  type Texture,
  type WebGLRenderer,
} from 'three'
import { AXIS_COLORS } from './grid.js'
import type { ViewPreset } from './types.js'

export interface GizmoAxis {
  axis: 'x' | 'y' | 'z'
  sign: 1 | -1
  direction: [number, number, number]
  /** View preset applied when the pill is clicked. */
  view: ViewPreset
  label: string
  color: string
}

/**
 * Six clickable axis pills of the orientation gizmo (Z-up world):
 * +X right, -X left, +Y back, -Y front, +Z top, -Z bottom.
 * Positive pills carry the letter label and full axis colour; the negative
 * ones are smaller and use a lighter tint so the active direction stands out.
 */
export const GIZMO_AXES: readonly GizmoAxis[] = [
  { axis: 'x', sign: 1, direction: [1, 0, 0], view: 'right', label: 'X', color: AXIS_COLORS.x },
  { axis: 'x', sign: -1, direction: [-1, 0, 0], view: 'left', label: '', color: '#e4b1ad' },
  { axis: 'y', sign: 1, direction: [0, 1, 0], view: 'back', label: 'Y', color: AXIS_COLORS.y },
  { axis: 'y', sign: -1, direction: [0, -1, 0], view: 'front', label: '', color: '#afd3b5' },
  { axis: 'z', sign: 1, direction: [0, 0, 1], view: 'top', label: 'Z', color: AXIS_COLORS.z },
  { axis: 'z', sign: -1, direction: [0, 0, -1], view: 'bottom', label: '', color: '#aac8e4' },
]

const GIZMO_DISTANCE = 6
const PILL_RADIUS = 0.34
const NEGATIVE_SCALE = 0.74

function makeLabelTexture(text: string): Texture | null {
  // Headless environments (unit tests) have no 2D canvas: skip the letter label.
  if (typeof document === 'undefined') return null
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.clearRect(0, 0, size, size)
    ctx.fillStyle = '#ffffff'
    ctx.font = '700 36px -apple-system, "Segoe UI", "Helvetica Neue", Arial, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, size / 2, size / 2 + 2)
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.needsUpdate = true
  return texture
}

/**
 * Top-right orientation gizmo: a small overlay scene rendered into a scissor
 * viewport that mirrors the main camera's rotation. Clicking an axis pill
 * returns the matching view preset.
 */
export class OrientationGizmo {
  /** Square size of the gizmo viewport in CSS pixels. */
  readonly size = 96
  /** Gap between the gizmo and the container edges in CSS pixels. */
  readonly margin = 12
  /** Extra top offset in CSS pixels (used when the toolbar is left-aligned on narrow panels). */
  topOffset = 0

  readonly scene = new Scene()
  readonly camera = new PerspectiveCamera(30, 1, 0.1, 20)

  private readonly pickables: Mesh[] = []
  private readonly pills: { mesh: Mesh; direction: Vector3 }[] = []
  private readonly raycaster = new Raycaster()
  private readonly disposables: { dispose(): void }[] = []

  constructor() {
    this.scene.name = 'dsh3d-gizmo'
    this.camera.position.set(0, 0, GIZMO_DISTANCE)
    this.camera.lookAt(0, 0, 0)

    const positions: number[] = []
    const colors: number[] = []
    for (const axis of GIZMO_AXES) {
      const color = new Color(axis.color)
      positions.push(0, 0, 0, axis.direction[0], axis.direction[1], axis.direction[2])
      colors.push(color.r, color.g, color.b, color.r, color.g, color.b)
    }
    const lineGeometry = new BufferGeometry()
    lineGeometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
    lineGeometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
    const lineMaterial = new LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
      depthWrite: false,
    })
    const lines = new LineSegments(lineGeometry, lineMaterial)
    lines.name = 'gizmo-axes'
    lines.renderOrder = 1
    lines.frustumCulled = false
    lines.raycast = () => {}
    this.scene.add(lines)
    this.disposables.push(lineGeometry, lineMaterial)

    const circleGeometry = new CircleGeometry(PILL_RADIUS, 28)
    this.disposables.push(circleGeometry)
    const labelGeometry = new PlaneGeometry(0.6, 0.6)
    this.disposables.push(labelGeometry)

    for (const axis of GIZMO_AXES) {
      const material = new MeshBasicMaterial({
        color: axis.color,
        transparent: true,
        opacity: 1,
        depthTest: false,
        depthWrite: false,
      })
      const pill = new Mesh(circleGeometry, material)
      pill.name = `gizmo-${axis.axis}${axis.sign > 0 ? '+' : '-'}`
      pill.position.set(axis.direction[0], axis.direction[1], axis.direction[2])
      pill.renderOrder = 2
      pill.userData.view = axis.view
      if (axis.sign < 0) pill.scale.setScalar(NEGATIVE_SCALE)
      const labelTexture = axis.label ? makeLabelTexture(axis.label) : null
      if (labelTexture) {
        const labelMaterial = new MeshBasicMaterial({
          map: labelTexture,
          transparent: true,
          depthTest: false,
          depthWrite: false,
        })
        const label = new Mesh(labelGeometry, labelMaterial)
        label.position.set(0, 0, 0.01)
        label.renderOrder = 3
        label.raycast = () => {}
        pill.add(label)
        this.disposables.push(labelTexture, labelMaterial)
      }
      this.scene.add(pill)
      this.pickables.push(pill)
      this.pills.push({ mesh: pill, direction: new Vector3(...axis.direction) })
      this.disposables.push(material)
    }
  }

  /** Align the gizmo camera with the main camera (call before rendering/picking). */
  update(mainCamera: PerspectiveCamera): void {
    const direction = mainCamera.getWorldDirection(new Vector3())
    this.camera.position.copy(direction).multiplyScalar(-GIZMO_DISTANCE)
    this.camera.quaternion.copy(mainCamera.quaternion)
    this.camera.updateMatrixWorld(true)
    for (const pill of this.pills) pill.mesh.quaternion.copy(this.camera.quaternion)
    this.scene.updateMatrixWorld(true)
  }

  /** Render the gizmo into the top-right corner of the main canvas. */
  render(renderer: WebGLRenderer, mainCamera: PerspectiveCamera): void {
    this.update(mainCamera)
    const canvas = renderer.domElement
    const ratio = renderer.getPixelRatio()
    const sizePx = Math.round(this.size * ratio)
    const marginPx = Math.round(this.margin * ratio)
    const x = canvas.width - sizePx - marginPx
    const y = canvas.height - sizePx - marginPx - Math.round(this.topOffset * ratio)

    const previousScissor = renderer.getScissor(new Vector4())
    const previousViewport = renderer.getViewport(new Vector4())
    const previousScissorTest = renderer.getScissorTest()
    const previousAutoClear = renderer.autoClear

    renderer.autoClear = false
    renderer.setScissorTest(true)
    renderer.setScissor(x, y, sizePx, sizePx)
    renderer.setViewport(x, y, sizePx, sizePx)
    renderer.clearDepth()
    renderer.render(this.scene, this.camera)
    renderer.setScissorTest(previousScissorTest)
    renderer.setScissor(previousScissor)
    renderer.setViewport(previousViewport)
    renderer.autoClear = previousAutoClear
  }

  /** True when a client point lies inside the gizmo viewport square. */
  contains(clientX: number, clientY: number, canvasRect: DOMRect): boolean {
    const left = canvasRect.right - this.size - this.margin
    const top = canvasRect.top + this.margin + this.topOffset
    return clientX >= left && clientX <= left + this.size && clientY >= top && clientY <= top + this.size
  }

  /** Return the view preset of the pill under a client point, if any. */
  pick(clientX: number, clientY: number, canvasRect: DOMRect, mainCamera: PerspectiveCamera): ViewPreset | null {
    if (!this.contains(clientX, clientY, canvasRect)) return null
    const left = canvasRect.right - this.size - this.margin
    const top = canvasRect.top + this.margin + this.topOffset
    const ndc = new Vector2(
      ((clientX - left) / this.size) * 2 - 1,
      -((clientY - top) / this.size) * 2 + 1,
    )
    this.update(mainCamera)
    this.raycaster.setFromCamera(ndc, this.camera)
    const hit = this.raycaster.intersectObjects(this.pickables, false)[0]
    return hit ? ((hit.object.userData.view as ViewPreset | undefined) ?? null) : null
  }

  dispose(): void {
    for (const item of this.disposables) item.dispose()
    this.disposables.length = 0
    this.pickables.length = 0
    this.pills.length = 0
  }
}
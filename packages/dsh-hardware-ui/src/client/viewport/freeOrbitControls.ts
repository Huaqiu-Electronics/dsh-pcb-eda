import { Quaternion, Vector3, type PerspectiveCamera } from 'three'

export interface FreeOrbitControlsOptions {
  rotateSpeed?: number
  panSpeed?: number
  zoomSpeed?: number
  /** Called after any camera change so the host can schedule a redraw. */
  onChange?: () => void
}

type DragMode = 'rotate' | 'pan'

/**
 * Quaternion-based orbit controller for the Z-up CAD viewport.
 *
 * Unlike `OrbitControls` — whose spherical polar angle is clamped to [0, π]
 * and therefore stalls at the top/bottom poles — this controller rotates the
 * camera offset and orientation by quaternion deltas around the camera's local
 * right/up axes. Vertical drags can therefore tumble a full 360° past both
 * poles with no gimbal lock and no roll flip.
 *
 * Bindings match the previous viewer: left drag orbits, right/middle (or
 * Shift+left) drag pans, wheel zooms; double-click fit stays with the host.
 */
export class FreeOrbitControls {
  /** Orbit pivot in world space. */
  readonly target = new Vector3()

  enabled = true
  minDistance = 0
  maxDistance = Infinity
  rotateSpeed: number
  panSpeed: number
  zoomSpeed: number

  private readonly camera: PerspectiveCamera
  private readonly domElement: HTMLCanvasElement
  private readonly onChange: (() => void) | undefined
  private readonly offset = new Vector3()
  private readonly right = new Vector3()
  private readonly up = new Vector3()
  private readonly axisQuat = new Quaternion()
  private readonly pitchQuat = new Quaternion()
  private readonly move = new Vector3()

  private activePointer: number | null = null
  private mode: DragMode | null = null
  private lastX = 0
  private lastY = 0

  constructor(camera: PerspectiveCamera, domElement: HTMLCanvasElement, options: FreeOrbitControlsOptions = {}) {
    this.camera = camera
    this.domElement = domElement
    this.rotateSpeed = options.rotateSpeed ?? 1
    this.panSpeed = options.panSpeed ?? 1
    this.zoomSpeed = options.zoomSpeed ?? 1
    this.onChange = options.onChange

    this.domElement.addEventListener('pointerdown', this.onPointerDown)
    this.domElement.addEventListener('pointermove', this.onPointerMove)
    this.domElement.addEventListener('pointerup', this.onPointerUp)
    this.domElement.addEventListener('pointercancel', this.onPointerUp)
    this.domElement.addEventListener('wheel', this.onWheel, { passive: false })
    this.domElement.addEventListener('contextmenu', this.onContextMenu)
  }

  /** Orbit by a screen-space drag delta in CSS pixels. */
  rotate(dx: number, dy: number): void {
    if (!this.enabled) return
    if (dx === 0 && dy === 0) return
    const height = this.viewportHeight()
    const angleScale = (2 * Math.PI * this.rotateSpeed) / height

    // Camera local axes in world space (right = +X, up = +Y in camera space).
    this.right.set(1, 0, 0).applyQuaternion(this.camera.quaternion)
    this.up.set(0, 1, 0).applyQuaternion(this.camera.quaternion)

    // Vertical drag around screen-right, horizontal drag around screen-up.
    this.pitchQuat.setFromAxisAngle(this.right, -dy * angleScale)
    this.axisQuat.setFromAxisAngle(this.up, -dx * angleScale)
    // Apply pitch first, then yaw: q = yaw * pitch.
    this.axisQuat.multiply(this.pitchQuat)

    this.offset.copy(this.camera.position).sub(this.target).applyQuaternion(this.axisQuat)
    this.camera.position.copy(this.target).add(this.offset)
    // Premultiply world orientation and keep camera.up aligned with local +Y.
    this.camera.quaternion.premultiply(this.axisQuat).normalize()
    this.camera.up.set(0, 1, 0).applyQuaternion(this.camera.quaternion)
    this.camera.updateMatrixWorld(true)
    this.onChange?.()
  }

  /** Pan the pivot and camera together by a screen-space drag delta. */
  pan(dx: number, dy: number): void {
    if (!this.enabled) return
    if (dx === 0 && dy === 0) return
    const height = this.viewportHeight()
    const distance = this.camera.position.distanceTo(this.target)
    const fov = (this.camera.fov * Math.PI) / 180
    const worldPerPixel = (2 * distance * Math.tan(fov / 2)) / height
    const scale = worldPerPixel * this.panSpeed

    this.right.set(1, 0, 0).applyQuaternion(this.camera.quaternion)
    this.up.set(0, 1, 0).applyQuaternion(this.camera.quaternion)
    // Drag right moves the scene right → pivot/camera move along -right.
    // Drag down moves the scene down → pivot/camera move along +up.
    this.move.set(0, 0, 0).addScaledVector(this.right, -dx * scale).addScaledVector(this.up, dy * scale)
    this.target.add(this.move)
    this.camera.position.add(this.move)
    this.camera.updateMatrixWorld(true)
    this.onChange?.()
  }

  /** Dolly towards/away from the pivot. Positive deltaY zooms out. */
  dolly(deltaY: number): void {
    if (!this.enabled) return
    if (!Number.isFinite(deltaY) || deltaY === 0) return
    const clamped = Math.max(-300, Math.min(300, deltaY))
    const factor = Math.exp(clamped * 0.0012 * this.zoomSpeed)
    this.offset.copy(this.camera.position).sub(this.target)
    const current = this.offset.length()
    if (current <= 0) return
    const next = Math.min(this.maxDistance, Math.max(this.minDistance, current * factor))
    if (next === current) return
    this.offset.multiplyScalar(next / current)
    this.camera.position.copy(this.target).add(this.offset)
    this.camera.updateMatrixWorld(true)
    this.onChange?.()
  }

  dispose(): void {
    this.domElement.removeEventListener('pointerdown', this.onPointerDown)
    this.domElement.removeEventListener('pointermove', this.onPointerMove)
    this.domElement.removeEventListener('pointerup', this.onPointerUp)
    this.domElement.removeEventListener('pointercancel', this.onPointerUp)
    this.domElement.removeEventListener('wheel', this.onWheel)
    this.domElement.removeEventListener('contextmenu', this.onContextMenu)
    this.activePointer = null
    this.mode = null
  }

  private viewportHeight(): number {
    const rect = this.domElement.getBoundingClientRect()
    return Math.max(rect.height || this.domElement.clientHeight || 600, 1)
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (!this.enabled) return
    if (this.activePointer !== null) return
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return
    this.mode = event.button === 0 && !event.shiftKey ? 'rotate' : 'pan'
    this.activePointer = event.pointerId
    this.lastX = event.clientX
    this.lastY = event.clientY
    const target = event.target as Element | null
    const captureTarget = target && typeof target.setPointerCapture === 'function' ? target : this.domElement
    captureTarget.setPointerCapture?.(event.pointerId)
  }

  private onPointerMove = (event: PointerEvent): void => {
    if (!this.enabled || this.activePointer !== event.pointerId || this.mode === null) return
    const dx = event.clientX - this.lastX
    const dy = event.clientY - this.lastY
    this.lastX = event.clientX
    this.lastY = event.clientY
    if (this.mode === 'rotate') this.rotate(dx, dy)
    else this.pan(dx, dy)
  }

  private onPointerUp = (event: PointerEvent): void => {
    if (this.activePointer !== event.pointerId) return
    const target = event.target as Element | null
    const captureTarget = target && typeof target.hasPointerCapture === 'function' ? target : this.domElement
    if (captureTarget.hasPointerCapture?.(event.pointerId)) {
      captureTarget.releasePointerCapture?.(event.pointerId)
    }
    this.activePointer = null
    this.mode = null
  }

  private onWheel = (event: WheelEvent): void => {
    if (!this.enabled) return
    event.preventDefault()
    this.dolly(event.deltaY)
  }

  private onContextMenu = (event: Event): void => {
    if (this.enabled) event.preventDefault()
  }
}
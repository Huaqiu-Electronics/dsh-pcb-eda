/**
 * The one Three.js scene every 3D document is drawn in.
 *
 * This module is `step.ts`'s scene, camera rig and disposal logic lifted out
 * verbatim so a second format can reuse them instead of shipping a second
 * renderer (§3.3 of the 3D/SolidCraft task). The behaviour is deliberately
 * unchanged: same light rig, same fitted perspective camera, same orbit
 * controls, same single deferred draw, same teardown order — a STEP document
 * must look and cost exactly what it did before.
 *
 * What the caller supplies is only the model: an `Object3D` already built by a
 * format adapter, plus the function that releases whatever GPU resources that
 * model owns. Nothing here knows what a STEP or a 3MF is.
 *
 * Ownership is explicit because a document tab is opened and closed constantly
 * and browsers cap live WebGL contexts (Chrome drops the oldest at ~16): the
 * view owns the renderer, the canvas, the controls and the observers, and calls
 * back into the caller for the geometries, materials and textures it did not
 * create.
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/model/viewer
 */

import {
  AmbientLight, Box3, DirectionalLight, HemisphereLight, PerspectiveCamera, Scene, Vector3, WebGLRenderer,
  type Object3D,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { DocumentRenderError } from '../mount.js'

/** A live 3D view. */
export interface MountedModelView {
  /** Release every GPU resource, listener, observer and element this view created. Idempotent. */
  dispose(): void
  /** Re-fit the camera to the model bounds. */
  fit(): void
}

export interface ModelViewRequest {
  /** The model, already in the viewer's millimetre convention. */
  readonly object: Object3D
  /** Element the canvas is appended to; must have a measurable box. */
  readonly container: HTMLElement
  /**
   * Release the model's own geometries, materials and textures. Called exactly
   * once, on dispose or when the view cannot be created.
   */
  readonly disposeModel: () => void
  /** `dataset` key that marks this canvas (`stepCanvas`, `modelCanvas`). */
  readonly canvasAttribute: string
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : typeof error === 'string' ? error : 'unknown error'
}

/**
 * Create the renderer, camera, controls and light rig, and draw one frame.
 * @param request - model, container, model disposer, canvas marker.
 * @returns the live view; call `dispose()` when the document closes or reloads.
 */
export function mountModelView(request: ModelViewRequest): MountedModelView {
  const { object, container, disposeModel, canvasAttribute } = request
  const scene = new Scene()
  scene.add(object)

  scene.add(new AmbientLight(0xffffff, 0.55))
  scene.add(new HemisphereLight(0xffffff, 0x30343c, 1.1))
  const key = new DirectionalLight(0xffffff, 2.1)
  key.position.set(1, 1.6, 1.1)
  scene.add(key)
  const fill = new DirectionalLight(0xffffff, 0.9)
  fill.position.set(-1.2, -0.8, -0.7)
  scene.add(fill)

  let renderer: WebGLRenderer
  try {
    renderer = new WebGLRenderer({ antialias: true, alpha: true })
  } catch (error) {
    // Nothing else holds the model by this point; leaving it to the caller's
    // `catch` would leak every geometry the adapter just built.
    disposeModel()
    throw new DocumentRenderError('render', `webgl unavailable: ${messageOf(error)}`)
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))

  const bounds = new Box3().setFromObject(object)
  const center = bounds.getCenter(new Vector3())
  const size = bounds.getSize(new Vector3())
  const radius = Math.max(size.x, size.y, size.z, 0.001) / 2
  const camera = new PerspectiveCamera(45, 1, Math.max(radius / 1000, 0.01), radius * 1000)

  let frame = 0
  const draw = (): void => {
    if (frame !== 0) return
    frame = requestAnimationFrame(() => {
      frame = 0
      renderer.render(scene, camera)
    })
  }

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = false
  controls.screenSpacePanning = true

  const fit = (): void => {
    const distance = (radius / Math.sin((camera.fov * Math.PI) / 360)) * 1.15
    const direction = new Vector3(0.9, 0.65, 1).normalize()
    camera.position.copy(center).addScaledVector(direction, distance)
    camera.near = Math.max(radius / 1000, 0.01)
    camera.far = distance * 20
    camera.updateProjectionMatrix()
    controls.target.copy(center)
    controls.update()
    draw()
  }

  const canvas = renderer.domElement
  canvas.style.cssText = 'position:absolute;inset:0;display:block;width:100%;height:100%;outline:none;touch-action:none'
  canvas.dataset[canvasAttribute] = ''
  container.append(canvas)

  const resize = (): void => {
    const width = Math.max(container.clientWidth, 1)
    const height = Math.max(container.clientHeight, 1)
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    draw()
  }
  const onControls = (): void => { draw() }
  const onDoubleClick = (): void => { fit() }
  controls.addEventListener('change', onControls)
  renderer.domElement.addEventListener('dblclick', onDoubleClick)
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resize)
  observer?.observe(container)
  resize()
  fit()

  let disposed = false
  return {
    fit,
    dispose: () => {
      if (disposed) return
      disposed = true
      if (frame !== 0) cancelAnimationFrame(frame)
      observer?.disconnect()
      controls.removeEventListener('change', onControls)
      controls.dispose()
      renderer.domElement.removeEventListener('dblclick', onDoubleClick)
      disposeModel()
      scene.clear()
      // A Group detaches its children here; a Mesh has nothing to detach, so the
      // call is optional rather than required by the type.
      ;(object as { clear?: () => void }).clear?.()
      renderer.dispose()
      canvas.remove()
    },
  }
}

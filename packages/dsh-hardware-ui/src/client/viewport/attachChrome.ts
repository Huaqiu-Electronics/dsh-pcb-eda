/**
 * Enhanced viewport chrome attached to the shared viewer through its optional
 * `enhance` hook.
 *
 * Everything new lives here (and in the sibling `grid`/`gizmo`/`shading`/
 * `section`/`ui` modules) so `document/model/viewer.ts` stays the original
 * renderer/lifecycle implementation with only a small extension point, and
 * `client/glb.ts` is left untouched.
 *
 * Coordinates: the enhanced viewport is Z-up, XY is the ground plane, origin is
 * the centre of the model's footprint with the model resting on Z = 0. Source
 * models whose own up axis differs are rotated into that frame by `upAxis`
 * (`'y'` for glTF/OBJ/PLY, `'z'` for STEP/STL/3MF/AMF/WRL).
 */
import {
  Box3,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  Plane,
  Sphere,
  Vector3,
} from 'three'
import type { ModelViewContext, ModelViewEnhancement } from '../document/model/viewer.js'
import { subscribeCopyLocale } from '../copy.js'
import { getEcadThemeMode, subscribeEcadThemeMode, syncEcadThemeMode, type EcadThemeMode } from '../theme-mode.js'
import { DARK_GRID_THEME, DEFAULT_GRID_THEME, GridFloor } from './grid.js'
import { OrientationGizmo } from './gizmo.js'
import { computeSectionPlane, SECTION_AXES, type SectionAxis } from './section.js'
import { FreeOrbitControls } from './freeOrbitControls.js'
import { FEATURE_EDGE_LAYER, ScreenEdgePass, SHADING_ORDER, ShadingManager, SOLID_EDGE_COLOR, wireEdgeColor, type ShadingMode } from './shading.js'
import { ViewerUI, type ViewerUIState } from './ui.js'
import type { ViewPreset, ViewerState } from './types.js'

export interface ChromeOptions {
  /** Up axis of the source model. `'y'` is rotated into the Z-up viewport. */
  readonly board?:boolean
  readonly upAxis?: 'y' | 'z'
  /** Scene background CSS colour or hex number. Defaults to the host theme palette. */
  readonly background?: number | string
  /** Enable shadow mapping. Default true. */
  readonly shadows?: boolean
  /** Show the floating toolbar and gizmo hit area. Default true. */
  readonly ui?: boolean
  /** Handle keyboard shortcuts (Space, D, S, G, X/Y/Z, 0-3). Default true. */
  readonly keyboard?: boolean
  /** Extra top offset (CSS pixels) reserved for host overlays above the gizmo. */
  readonly gizmoTopOffset?: number
}

const COMPACT_WIDTH = 700

function gridTheme(mode: EcadThemeMode) {
  return mode === 'dark' ? DARK_GRID_THEME : DEFAULT_GRID_THEME
}

const VIEW_DIRECTIONS: Record<ViewPreset, [number, number, number]> = {
  top: [0, -1e-4, 1],
  bottom: [0, -1e-4, -1],
  front: [0, -1, 0],
  back: [0, 1, 0],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  iso: [1, -1, 1],
  'iso-back': [-1, 1, -1],
}

function clampPercent(percent: number): number {
  if (!Number.isFinite(percent)) return 50
  return Math.min(100, Math.max(0, percent))
}

/**
 * Clip planes for a perspective view at `distance` from the model.
 *
 * `fit()` used to set a fixed far plane (≈ 104 × model radius) while the orbit
 * controller allows zooming out to 100 × radius. When the user zoomed out and
 * raised the view angle, the ground visible in the upper half of the viewport
 * sat beyond that far plane and was clipped away. Deriving the far plane from
 * the current distance keeps the whole grid fade radius in range while the
 * lower bound (`radius * 50`) still covers the model when zoomed in close.
 *
 * @param distance - camera distance from the orbit target, in world units.
 * @param radius - bounding sphere radius of the model, in world units.
 * @returns near and far clip distances.
 */
export function computeClipPlanes(distance: number, radius: number): { near: number; far: number } {
  return {
    near: Math.max(distance / 1000, radius * 1e-3, 1e-4),
    far: Math.max(distance * 30 + radius * 20, radius * 50),
  }
}

export function attachViewportChrome(context: ModelViewContext, options: ChromeOptions = {}): ModelViewEnhancement {
  const { scene, camera, renderer, controls, canvas, container, object, invalidate } = context
  const upAxis = options.upAxis ?? 'y'
  let disposed = false

  // Resolve the host (DSH) theme before building the scene palette. `sync`
  // refreshes the module cache in case the host flipped before this viewport
  // subscribed to theme changes.
  syncEcadThemeMode()
  let theme: EcadThemeMode = getEcadThemeMode()

  // Replace the base viewer's polar-clamped OrbitControls with a free 360°
  // quaternion orbit controller. The original controls stay owned (and later
  // disposed) by viewer.ts; we only detach its DOM listeners and disable it.
  controls.enabled = false
  ;(controls as { disconnect?: () => void }).disconnect?.()
  const orbit = new FreeOrbitControls(camera, canvas, { onChange: () => requestRender() })

  const sceneBackground = new Color(options.background ?? gridTheme(theme).background)
  scene.background = sceneBackground
  camera.up.set(0, 0, 1)
  // Layer 1 carries the feature-edge overlays; the screen-space edge pass
  // renders only layer 0 so those lines never contaminate the normal buffer.
  camera.layers.enable(FEATURE_EDGE_LAYER)

  // Use a three-point mechanical-viewport light rig: soft sky/ground
  // hemisphere fill, a warm-neutral key from the upper front-right and a cool
  // rim/fill from the opposite side.
  for (const child of [...scene.children]) {
    if ((child as { isLight?: boolean }).isLight === true) scene.remove(child)
  }

  // --- Normalize the model into the viewport frame: Z-up, centred in XY, resting on Z=0.
  scene.remove(object)
  const modelRoot = new Group()
  modelRoot.name = 'model-root'
  modelRoot.add(object)
  if (upAxis === 'y') modelRoot.rotation.x = Math.PI / 2
  const aligned = new Group()
  aligned.name = 'model-aligned'
  aligned.add(modelRoot)
  scene.add(aligned)
  aligned.updateMatrixWorld(true)
  const rawBounds = new Box3().setFromObject(aligned)
  const hasBounds = !rawBounds.isEmpty()
  if (hasBounds) {
    const rawCenter = rawBounds.getCenter(new Vector3())
    aligned.position.set(-rawCenter.x, -rawCenter.y, -rawBounds.min.z)
    aligned.updateMatrixWorld(true)
  }
  const rawSize = hasBounds ? rawBounds.getSize(new Vector3()) : new Vector3(1, 1, 1)
  const span = Math.max(rawSize.x, rawSize.y, rawSize.z, 1e-6)
  const normalizedBounds = new Box3().setFromObject(aligned)
  const modelRadius = normalizedBounds.isEmpty()
    ? Math.max(span * 0.5, 1e-4)
    : Math.max(normalizedBounds.getBoundingSphere(new Sphere()).radius, 1e-4)
  const floorOffset = hasBounds ? Math.max(span * 0.0005, 1e-6) : 0

  // Every model mesh participates in the key light's shadow map.
  modelRoot.traverse((node) => {
    if ((node as Mesh).isMesh === true) {
      node.castShadow = true
      node.receiveShadow = true
    }
  })

  // --- Top chrome state.
  let shadingMode: ShadingMode = 'render'
  let surface:string|undefined
  let lighting=true
  let sectionAxis: SectionAxis | null = null
  let sectionPercent = 50
  let sectionFlipped = false
  let lastSectionAxis: SectionAxis = 'x'
  const sectionPlane = new Plane()
  let gridVisible = true
  let axesVisible = true
  let shadowsVisible = options.shadows !== false
  let gizmoVisible = true
  let activeView: ViewPreset | null = null
  let gridReach = 1

  renderer.shadowMap.enabled = shadowsVisible

  // --- Lighting rig: hemisphere ambient + directional key + cool fill.
  scene.add(new HemisphereLight(0xf4f7fb, 0xb7b9b4, 1.08))
  const keyLight = new DirectionalLight(0xffffff, 2.15)
  keyLight.position.set(80, -90, 160)
  keyLight.castShadow = shadowsVisible
  keyLight.shadow.mapSize.set(2048, 2048)
  keyLight.shadow.bias = -0.0003
  keyLight.shadow.normalBias = Math.max(span * 0.0012, 1e-5)
  scene.add(keyLight)
  scene.add(keyLight.target)
  const fillLight = new DirectionalLight(0x9db4ef, 0.42)
  fillLight.position.set(-120, 100, -60)
  scene.add(fillLight)

  // --- Grid, orientation gizmo, shading / clipping.
  const grid = new GridFloor(gridTheme(theme))
  grid.setVisible(gridVisible)
  grid.setAxesVisible(axesVisible)
  grid.setFloorHeight(-floorOffset)
  scene.add(grid.group)

  const gizmo = new OrientationGizmo()
  const shade = new ShadingManager()
  shade.setTheme(theme)
  const screenEdges = new ScreenEdgePass()
  scene.updateMatrixWorld(true)
  shade.collect(modelRoot)

  // --- Functions shared by UI, keyboard and lifecycle.
  function contentBounds(): Box3 | null {
    aligned.updateMatrixWorld(true)
    const box = new Box3().setFromObject(aligned)
    return box.isEmpty() ? null : box
  }

  function requestRender(): void {
    if (!disposed) invalidate()
  }

  function updateClipPlanes(distance = camera.position.distanceTo(orbit.target), radius = modelRadius): void {
    const { near, far } = computeClipPlanes(distance, radius)
    if (camera.near === near && camera.far === far) return
    camera.near = near
    camera.far = far
    camera.updateProjectionMatrix()
  }

  function fit(direction?: [number, number, number]): void {
    const box = contentBounds()
    if (!box) {
      requestRender()
      return
    }
    const sphere = box.getBoundingSphere(new Sphere())
    const radius = Math.max(sphere.radius, 1e-4)
    const center = sphere.center
    const fov = (camera.fov * Math.PI) / 180
    const aspectFactor = Math.min(Math.max(camera.aspect, 0.1), 1)
    const dist = (radius / Math.sin(fov / 2)) * 1.2 / aspectFactor
    const dir = new Vector3(...(direction ?? VIEW_DIRECTIONS.iso)).normalize()
    camera.position.copy(center).addScaledVector(dir, dist)
    camera.up.set(0, 0, 1)
    camera.lookAt(center)
    camera.updateMatrixWorld(true)
    updateClipPlanes(dist, radius)
    orbit.target.copy(center)
    orbit.minDistance = radius * 0.02
    orbit.maxDistance = radius * 100

    gridReach = radius * 2.6

    // Keep the key light and its shadow frustum tight around the model.
    const lightDistance = radius * 3
    keyLight.position.copy(center).add(new Vector3(0.45, -0.35, 0.85).normalize().multiplyScalar(lightDistance))
    keyLight.target.position.copy(center)
    keyLight.target.updateMatrixWorld()
    const shadow = keyLight.shadow.camera
    shadow.left = -radius * 1.4
    shadow.right = radius * 1.4
    shadow.top = radius * 1.4
    shadow.bottom = -radius * 1.4
    shadow.near = Math.max(radius * 0.05, 1e-4)
    shadow.far = lightDistance * 2 + radius * 2
    shadow.updateProjectionMatrix()
    keyLight.shadow.bias = -0.0003
    keyLight.shadow.normalBias = Math.max(radius * 0.0012, 1e-5)
    fillLight.position.copy(center).add(new Vector3(-0.6, 0.5, -0.4).normalize().multiplyScalar(lightDistance))

    requestRender()
  }

  function getState(): ViewerState {
    return {
      shading: shadingMode,
      section: {
        axis: sectionAxis,
        percent: sectionPercent,
        flipped: sectionFlipped,
      },
      gridVisible,
      axesVisible,
      shadowsVisible,
      gizmoVisible,
      view: activeView,
    }
  }

  function setView(preset: ViewPreset): void {
    const dir = VIEW_DIRECTIONS[preset] ?? VIEW_DIRECTIONS.iso
    activeView = preset
    fit(dir)
    syncUI()
  }

  function setShading(mode: ShadingMode): void {
    if (!SHADING_ORDER.includes(mode)) throw new Error(`Unknown shading mode: ${mode}`)
    surface=undefined
    shadingMode = mode
    shade.setMode(mode)
    syncUI()
    requestRender()
  }

  function cycleShading(step = 1): void {
    const index = SHADING_ORDER.indexOf(shadingMode)
    const next = SHADING_ORDER[(index + step + SHADING_ORDER.length) % SHADING_ORDER.length] ?? 'render'
    setShading(next)
  }

  function applySection(sync: boolean): void {
    if (sectionAxis === null) {
      shade.setClippingPlanes([])
      renderer.localClippingEnabled = false
    } else {
      const bounds = contentBounds() ?? new Box3(new Vector3(-5, -5, -5), new Vector3(5, 5, 5))
      computeSectionPlane(bounds, sectionAxis, sectionPercent, sectionFlipped, sectionPlane)
      renderer.localClippingEnabled = true
      shade.setClippingPlanes([sectionPlane])
    }
    if (sync) syncUI()
    requestRender()
  }

  function setSection(axis: SectionAxis | null, percent?: number): void {
    if (axis !== null && !SECTION_AXES.includes(axis)) throw new Error(`Unknown section axis: ${axis}`)
    const changedAxis = axis !== sectionAxis
    sectionAxis = axis
    if (axis !== null) {
      lastSectionAxis = axis
      if (percent !== undefined) sectionPercent = clampPercent(percent)
      else if (changedAxis) sectionPercent = 50
      if (changedAxis) sectionFlipped = false
    } else if (percent !== undefined) {
      sectionPercent = clampPercent(percent)
    }
    applySection(true)
  }

  function setSectionPercent(percent: number): void {
    if (sectionAxis === null) return
    sectionPercent = clampPercent(percent)
    applySection(true)
  }

  function flipSection(): void {
    if (sectionAxis === null) return
    sectionFlipped = !sectionFlipped
    applySection(true)
  }

  function resetSectionPosition(): void {
    if (sectionAxis === null) return
    sectionPercent = 50
    applySection(true)
  }

  function toggleSection(): void {
    setSection(sectionAxis ? null : lastSectionAxis)
  }

  function setGridVisible(visible: boolean): void {
    gridVisible = visible
    grid.setVisible(visible)
    syncUI()
    requestRender()
  }

  function toggleGrid(): void {
    setGridVisible(!gridVisible)
  }

  function setAxesVisible(visible: boolean): void {
    axesVisible = visible
    grid.setAxesVisible(visible)
    syncUI()
    requestRender()
  }

  function setShadowsVisible(visible: boolean): void {
    shadowsVisible = visible
    renderer.shadowMap.enabled = visible
    keyLight.castShadow = visible
    shade.markMaterialsDirty()
    syncUI()
    requestRender()
  }

  function setGizmoVisible(visible: boolean): void {
    gizmoVisible = visible
    syncUI()
    requestRender()
  }

  function gizmoPick(clientX: number, clientY: number): ViewPreset | null {
    if (!gizmoVisible) return null
    const rect = canvas.getBoundingClientRect()
    return gizmo.pick(clientX, clientY, rect, camera)
  }

  function handleGizmoPointer(clientX: number, clientY: number): void {
    const view = gizmoPick(clientX, clientY)
    if (view) setView(view)
  }

  let ui: ViewerUI | null = null

  /** Apply a host light/dark flip without rebuilding the WebGL scene or camera. */
  function applyTheme(): void {
    const next = getEcadThemeMode()
    if (next === theme) return
    theme = next
    if (options.background === undefined) sceneBackground.set(gridTheme(theme).background)
    grid.setTheme(gridTheme(theme))
    shade.setTheme(theme)
    ui?.setTheme(theme)
    requestRender()
  }

  const unsubscribeTheme = subscribeEcadThemeMode(applyTheme)

  function syncUI(): void {
    if (!ui) return
    const state = getState()
    const uiState: ViewerUIState = {
      shading: state.shading, surface, lighting,
      sectionAxis: state.section.axis,
      sectionPercent: state.section.percent,
      sectionFlipped: state.section.flipped,
      gridVisible: state.gridVisible,
      axesVisible: state.axesVisible,
      shadowsVisible: state.shadowsVisible,
      view: state.view,
    }
    ui.sync(uiState)
    // Section controls can wrap the compact toolbar; keep the gizmo below it.
    updateChromeLayout()
  }

  function updateChromeLayout(): void {
    const compact = Math.max(container.clientWidth || 1, 1) < COMPACT_WIDTH
    ui?.setCompact(compact)
    const compactOffset = compact ? Math.max(ui?.toolbarHeight() ?? 0, 36) + 8 : 0
    gizmo.topOffset = (options.gizmoTopOffset ?? 0) + compactOffset
    ui?.setGizmoTop(gizmo.margin + gizmo.topOffset)
  }

  if (options.ui !== false && typeof document !== 'undefined') {
    ui = new ViewerUI(container, {
      onFit: () => setView('iso'),
      onSurface: color=>{
        surface=color
        shadingMode='render'
        shade.setSurface(color)
        syncUI()
        requestRender()
      },
      onLight: ()=>{
        lighting=!lighting
        keyLight.visible=lighting
        fillLight.visible=lighting
        syncUI()
        requestRender()
      },
      onShading: (mode) => setShading(mode),
      onSectionAxis: (axis) => setSection(axis),
      onSectionPercent: (percent) => setSectionPercent(percent),
      onSectionFlip: () => flipSection(),
      onSectionReset: () => resetSectionPosition(),
      onView: (view) => setView(view),
      onToggleGrid: () => toggleGrid(),
      onToggleAxes: () => setAxesVisible(!axesVisible),
      onToggleShadows: () => setShadowsVisible(!shadowsVisible),
      onGizmoPointer: (clientX, clientY) => handleGizmoPointer(clientX, clientY),
    },options.board)
    ui.setTheme(theme)
  }

  // DSH publishes language changes through its locale service; refresh this
  // DOM-owned toolbar so an open 3D view follows the host language live.
  const unsubscribeCopy = subscribeCopyLocale(() => {
    if (!ui) return
    ui.refreshCopy()
    updateChromeLayout()
  })

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return
    if (activeView !== null) {
      activeView = null
      syncUI()
    }
  }
  canvas.addEventListener('pointerdown', onPointerDown)

  const handleKeyDown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
    const target = event.target as HTMLElement | null
    if (target) {
      const tag = target.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return
    }
    // Ignore shortcuts aimed at hidden/inactive tabs when several 3D views are alive.
    const rect = container.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return
    const key = event.key
    const lower = key.toLowerCase()
    if (key === ' ' || lower === 'spacebar') {
      event.preventDefault()
      fit()
    } else if (lower === 'd') {
      cycleShading(1)
    } else if (lower === 'g') {
      toggleGrid()
    } else if (lower === 's') {
      toggleSection()
    } else if (lower === 'x' || lower === 'y' || lower === 'z') {
      if (sectionAxis !== null) setSection(lower as SectionAxis)
    } else if (key === '0') {
      event.preventDefault()
      setView('iso')
    } else if (key === '1') {
      event.preventDefault()
      setView('front')
    } else if (key === '2') {
      event.preventDefault()
      setView('top')
    } else if (key === '3') {
      event.preventDefault()
      setView('right')
    }
  }
  if (options.keyboard !== false && typeof window !== 'undefined') {
    window.addEventListener('keydown', handleKeyDown)
  }

  syncUI()

  return {
    beforeRender: () => {
      // Dolly/rotate/pan change the camera distance without touching the
      // projection; refresh near/far before the base viewer draws so the grid
      // near the horizon is never cut off by a stale far plane.
      updateClipPlanes()
      if (gridVisible) grid.update(camera, orbit.target, gridReach)
    },
    afterRender: () => {
      const mode = shade.getMode()
      // Add crisp screen-space silhouettes and creases on top of the geometric
      // feature edges for Solid / Glass / Wireframe. Outline keeps only its
      // depth-test-free feature edges for an X-ray look.
      if (mode === 'solid' || mode === 'glass' || mode === 'wireframe') {
        screenEdges.render(renderer, scene, camera, {
          color: mode === 'wireframe' ? wireEdgeColor(theme) : SOLID_EDGE_COLOR,
          planes: shade.planes,
          hide: grid.group,
        })
      }
      if (gizmoVisible) gizmo.render(renderer, camera)
    },
    resize: () => {
      updateChromeLayout()
    },
    fit: () => {
      fit()
      return true
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      unsubscribeTheme()
      unsubscribeCopy()
      if (typeof window !== 'undefined') window.removeEventListener('keydown', handleKeyDown)
      ui?.dispose()
      ui = null
      canvas.removeEventListener('pointerdown', onPointerDown)
      orbit.dispose()
      screenEdges.dispose()
      shade.dispose()
      grid.dispose()
      gizmo.dispose()
    },
  }
}
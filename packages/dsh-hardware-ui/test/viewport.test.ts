// @vitest-environment jsdom
/**
 * The Embedr-style viewport primitives used by every 3D document: zoom-adaptive
 * grid spacing, section-plane math, shading / clipping ownership and the
 * floating toolbar wiring. These use real three.js classes (no WebGL context is
 * needed to build geometries, materials or the DOM toolbar).
 */
import { describe, expect, it, vi } from 'vitest'
import { Box3, BoxGeometry, Group, Mesh, MeshStandardMaterial, PerspectiveCamera, Plane, Vector3 } from 'three'
import { DARK_GRID_THEME, gridSpacing, GridFloor } from '../src/client/viewport/grid.js'
import { computeSectionPlane } from '../src/client/viewport/section.js'
import { FEATURE_EDGE_LAYER, ScreenEdgePass, ShadingManager } from '../src/client/viewport/shading.js'
import { Color, Scene } from 'three'
import type { LineSegments, MeshBasicMaterial, WebGLRenderer } from 'three'
import { ViewerUI, type ViewerUIState } from '../src/client/viewport/ui.js'
import { installCopyLocale, subscribeCopyLocale } from '../src/client/copy.js'
import { en, zh, type HardwareCopyKey } from '../src/client/locales.js'
import { FreeOrbitControls } from '../src/client/viewport/freeOrbitControls.js'
import { computeClipPlanes } from '../src/client/viewport/attachChrome.js'

function uiState(overrides: Partial<ViewerUIState> = {}): ViewerUIState {
  return {
    shading: 'render',
    sectionAxis: null,
    sectionPercent: 50,
    sectionFlipped: false,
    gridVisible: true,
    axesVisible: true,
    shadowsVisible: true,
    view: null,
    ...overrides,
  }
}

describe('gridSpacing', () => {
  it('snaps the minor spacing to a power of ten with a fade in [0, 1)', () => {
    const normal = gridSpacing(50)
    expect(normal.spacing).toBe(1)
    expect(normal.fade).toBeGreaterThan(0)
    expect(normal.fade).toBeLessThan(1)

    const coarse = gridSpacing(60)
    expect(coarse.spacing).toBe(10)
    expect(coarse.fade).toBeCloseTo(0, 6)

    const level = Math.log10(10 / 12)
    const finer = gridSpacing(5)
    expect(finer.spacing).toBeCloseTo(0.1, 6)
    expect(finer.fade).toBeCloseTo(level - Math.floor(level), 6)
  })

  it('never drops below the floor spacing for microscopic models', () => {
    const tiny = gridSpacing(1e-9)
    expect(tiny.spacing).toBe(1e-6)
    expect(tiny.fade).toBe(0)
  })
})

describe('computeClipPlanes', () => {
  it('keeps the zoomed-out grid fade range inside the far plane', () => {
    const radius = 30
    const distance = radius * 100 // orbit.maxDistance
    const { near, far } = computeClipPlanes(distance, radius)
    expect(near).toBeGreaterThan(0)
    expect(near).toBeLessThan(distance)
    // Grid fade radius can reach ~22.7x the camera distance around the target.
    expect(far).toBeGreaterThan(distance * 24)
  })

  it('still covers the model when zoomed in close to the target', () => {
    const radius = 30
    const { near, far } = computeClipPlanes(radius * 0.02, radius) // orbit.minDistance
    expect(near).toBeGreaterThan(0)
    expect(far).toBeGreaterThan(radius * 20)
    expect(far / near).toBeLessThan(100_000)
  })
})

describe('computeSectionPlane', () => {
  it('places the cut at the requested percentage of the bounds', () => {
    const bounds = new Box3(new Vector3(0, 0, 0), new Vector3(10, 2, 4))
    const plane = computeSectionPlane(bounds, 'x', 25)
    expect(plane.normal.toArray()).toEqual([1, 0, 0])
    expect(plane.constant).toBeCloseTo(-2.5, 6)

    computeSectionPlane(bounds, 'x', 25, true, plane)
    expect(plane.normal.x).toBe(-1)
    expect(plane.normal.y).toBeCloseTo(0, 6)
    expect(plane.normal.z).toBeCloseTo(0, 6)
    expect(plane.constant).toBeCloseTo(7.5, 6)
  })

  it('clamps percentages outside 0..100', () => {
    const bounds = new Box3(new Vector3(0, 0, 0), new Vector3(10, 2, 4))
    expect(computeSectionPlane(bounds, 'z', -50).constant).toBeCloseTo(0, 6)
    expect(computeSectionPlane(bounds, 'z', 150).constant).toBeCloseTo(-4, 6)
  })
})

describe('ShadingManager', () => {
  function model(): { root: Group; mesh: Mesh; original: MeshStandardMaterial } {
    const root = new Group()
    const original = new MeshStandardMaterial({ color: 0x3f8f5c, metalness: 0.8 })
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), original)
    root.add(mesh)
    return { root, mesh, original }
  }

  it('shows Embedr-style feature edges in Solid / Glass while clamping the surface material', () => {
    const { root, mesh, original } = model()
    const manager = new ShadingManager()
    manager.collect(root)
    expect(mesh.material).not.toBe(original)
    // Materials mode keeps the source look and draws no edge overlay.
    expect(mesh.getObjectByName('dsh3d-edges')).toBeUndefined()

    manager.setMode('solid')
    const solid = mesh.material as MeshStandardMaterial
    expect(solid.roughness).toBe(0.68)
    expect(solid.metalness).toBeCloseTo(0.45, 6)
    expect(solid.color.getHexString()).toBe('3f8f5c')
    expect(solid.map).toBeNull()
    const solidEdges = mesh.getObjectByName('dsh3d-edges') as LineSegments
    expect(solidEdges).toBeDefined()
    expect(solidEdges.visible).toBe(true)
    expect(solidEdges.layers.mask).toBe(1 << FEATURE_EDGE_LAYER)
    expect(solidEdges.material).toMatchObject({ depthTest: true, transparent: true, opacity: 0.75 })
    expect((solidEdges.material as MeshBasicMaterial).color.getHexString()).toBe('1d2229')

    manager.setMode('glass')
    const glass = mesh.material as MeshStandardMaterial
    expect(glass.transparent).toBe(true)
    expect(glass.opacity).toBe(0.2)
    expect(solidEdges.visible).toBe(true)
    expect(solidEdges.material).toMatchObject({ depthTest: true, transparent: true, opacity: 0.9 })
    expect((solidEdges.material as MeshBasicMaterial).color.getHexString()).toBe('1d2229')

    manager.setMode('render')
    expect(solidEdges.visible).toBe(false)
    expect((mesh.material as MeshStandardMaterial).color.getHexString()).toBe('3f8f5c')
    manager.dispose()
  })

  it('switches modes on cloned materials and restores the originals on dispose', () => {
    const { root, mesh, original } = model()
    const manager = new ShadingManager()
    manager.collect(root)
    expect(mesh.material).not.toBe(original)

    manager.setMode('wireframe')
    expect((mesh.material as MeshBasicMaterial).colorWrite).toBe(false)
    expect((mesh.material as MeshBasicMaterial).depthWrite).toBe(true)
    const edges = mesh.getObjectByName('dsh3d-edges') as LineSegments
    expect(edges).toBeDefined()
    expect(edges.visible).toBe(true)
    expect(edges.userData.dsh3dHelper).toBe(true)
    expect(edges.material).toMatchObject({ depthTest: true, transparent: true, opacity: 0.9 })
    expect((edges.material as MeshBasicMaterial).color.getHexString()).toBe('2b3038')

    manager.setMode('outline')
    expect((mesh.material as MeshBasicMaterial).colorWrite).toBe(false)
    expect((mesh.material as MeshBasicMaterial).depthWrite).toBe(false)
    expect(edges.material).toMatchObject({ depthTest: false, transparent: true, opacity: 0.9 })
    expect((edges.material as MeshBasicMaterial).color.getHexString()).toBe('2b3038')

    manager.dispose()
    expect(mesh.material).toBe(original)
    expect(mesh.getObjectByName('dsh3d-edges')).toBeUndefined()
  })

  it('switches wireframe/outline edge colours with the theme while keeping solid edges dark', () => {
    const { root, mesh } = model()
    const manager = new ShadingManager()
    manager.collect(root)
    manager.setTheme('dark')
    manager.setMode('wireframe')
    const edges = mesh.getObjectByName('dsh3d-edges') as LineSegments
    expect((edges.material as MeshBasicMaterial).color.getHexString()).toBe('d4dae4')

    manager.setMode('solid')
    expect((edges.material as MeshBasicMaterial).color.getHexString()).toBe('1d2229')

    manager.setMode('outline')
    expect((edges.material as MeshBasicMaterial).color.getHexString()).toBe('d4dae4')
    manager.setTheme('light')
    expect((edges.material as MeshBasicMaterial).color.getHexString()).toBe('2b3038')

    manager.setMode('solid')
    expect((edges.material as MeshBasicMaterial).color.getHexString()).toBe('1d2229')
    manager.dispose()
  })

  it('attaches clipping planes to applied materials and edges, and clears them with the section', () => {
    const { root, mesh } = model()
    const manager = new ShadingManager()
    manager.collect(root)
    manager.setMode('solid')
    const plane = new Plane(new Vector3(1, 0, 0), 0)
    manager.setClippingPlanes([plane])
    expect((mesh.material as MeshStandardMaterial).clippingPlanes).toHaveLength(1)
    const edges = mesh.getObjectByName('dsh3d-edges') as LineSegments
    expect((edges.material as MeshBasicMaterial).clippingPlanes).toHaveLength(1)
    manager.setMode('glass')
    expect((mesh.material as MeshStandardMaterial).clippingPlanes).toHaveLength(1)
    manager.setClippingPlanes([])
    expect((mesh.material as MeshStandardMaterial).clippingPlanes).toBeNull()
    expect((edges.material as MeshBasicMaterial).clippingPlanes).toBeNull()
    manager.dispose()
  })
})

describe('ScreenEdgePass', () => {
  it('renders normal/depth offscreen then overlays the quad, restoring renderer state', () => {
    const pass = new ScreenEdgePass()
    const scene = new Scene()
    scene.background = new Color(0xe8e8e5)
    const camera = new PerspectiveCamera(45, 1, 0.1, 100)
    camera.layers.enable(FEATURE_EDGE_LAYER)
    const maskBefore = camera.layers.mask
    const hide = new Group()
    const hideBefore = hide.visible
    const clearColor = new Color()
    const calls: { target: unknown; mask: number; background: unknown; override: unknown }[] = []
    const renderer = {
      shadowMap: { autoUpdate: true },
      autoClear: true,
      getRenderTarget: () => null,
      getClearAlpha: () => 1,
      getClearColor: (target: Color) => target.copy(clearColor),
      getDrawingBufferSize: (target: Vector3) => target.set(800, 600, 1),
      getPixelRatio: () => 2,
      setRenderTarget() {},
      setClearColor() {},
      render: () => {
        calls.push({ target: null, mask: camera.layers.mask, background: scene.background, override: scene.overrideMaterial })
      },
    } as unknown as WebGLRenderer
    pass.render(renderer, scene, camera, { color: '#1d2229', planes: [], hide })
    expect(calls).toHaveLength(2)
    // Normal/depth pass: grid hidden, edges layer excluded, scene background cleared.
    expect(calls[0]).toMatchObject({ mask: 1, background: null })
    expect(calls[0]!.override).not.toBeNull()
    // Overlay pass renders the post scene; all renderer/scene state is restored.
    expect(calls[1]!.background).toBeNull()
    expect(scene.background).toBeInstanceOf(Color)
    expect(camera.layers.mask).toBe(maskBefore)
    expect(hide.visible).toBe(hideBefore)
    expect(renderer.autoClear).toBe(true)
    expect(renderer.shadowMap.autoUpdate).toBe(true)
    pass.dispose()
    pass.dispose()
  })
})

describe('ViewerUI', () => {
  it('renders the Embedr toolbar and forwards every control to the viewer', () => {
    // Simulate a stale style left in the host document by a hot reload.
    const styleId = 'dsh3d-viewport-ui-style'
    document.getElementById(styleId)?.remove()
    const stale = document.createElement('style')
    stale.id = styleId
    stale.textContent = '.dsh3d-toolbar { background: #fdfdfc; }'
    document.head.appendChild(stale)

    const container = document.createElement('div')
    document.body.append(container)
    const actions = {
      onFit: vi.fn(), onShading: vi.fn(), onSectionAxis: vi.fn(), onSectionPercent: vi.fn(),
      onSectionFlip: vi.fn(), onSectionReset: vi.fn(), onView: vi.fn(), onToggleGrid: vi.fn(),
      onToggleAxes: vi.fn(), onToggleShadows: vi.fn(), onGizmoPointer: vi.fn(),
    }
    const ui = new ViewerUI(container, actions)
    ui.sync(uiState({ sectionAxis: 'x', sectionPercent: 30 }))

    expect(container.querySelectorAll('.dsh3d-toolbar')).toHaveLength(1)
    expect(document.getElementById(styleId)?.textContent).toContain('.dsh3d-ui[data-theme="dark"]')
    expect(container.querySelectorAll('[data-shading]')).toHaveLength(5)
    expect(container.querySelectorAll('[data-section-axis]')).toHaveLength(4)
    expect(container.querySelectorAll('[data-view]')).toHaveLength(4)
    expect(container.querySelector('[data-label="section"]')?.textContent).toBe('剖切 X')
    expect(container.querySelector<HTMLInputElement>('.dsh3d-section-slider')?.value).toBe('30')

    const click = (selector: string): void => {
      const element = container.querySelector<HTMLElement>(selector)
      expect(element, selector).not.toBeNull()
      element!.click()
    }
    click('[data-action="fit"]')
    click('[data-shading="glass"]')
    click('[data-section-axis="z"]')
    click('[data-view="top"]')
    click('[data-action="grid"]')
    click('[data-action="flip"]')
    click('[data-action="section-reset"]')

    expect(actions.onFit).toHaveBeenCalledTimes(1)
    expect(actions.onShading).toHaveBeenCalledWith('glass')
    expect(actions.onSectionAxis).toHaveBeenCalledWith('z')
    expect(actions.onView).toHaveBeenCalledWith('top')
    expect(actions.onToggleGrid).toHaveBeenCalledTimes(1)
    expect(actions.onSectionFlip).toHaveBeenCalledTimes(1)
    expect(actions.onSectionReset).toHaveBeenCalledTimes(1)

    const slider = container.querySelector<HTMLInputElement>('.dsh3d-section-slider')!
    slider.value = '75'
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    expect(actions.onSectionPercent).toHaveBeenCalledWith(75)

    ui.setGizmoTop(56)
    expect(container.querySelector<HTMLElement>('.dsh3d-gizmo-hit')?.style.top).toBe('56px')

    expect(container.querySelector<HTMLElement>('.dsh3d-ui')?.dataset.theme).toBe('light')
    ui.setTheme('dark')
    expect(container.querySelector<HTMLElement>('.dsh3d-ui')?.dataset.theme).toBe('dark')

    ui.dispose()
    expect(container.querySelector('.dsh3d-ui')).toBeNull()
    container.remove()
  })

  it('follows host language changes without rebuilding the toolbar', () => {
    let language: 'zh' | 'en' = 'zh'
    const listeners = new Set<() => void>()
    const disposeLocale = installCopyLocale({
      register: () => () => {},
      bind: () => (key, params) => {
        const template = (language === 'en' ? en : zh)[key as HardwareCopyKey] ?? key
        return template.replace(/\{([A-Za-z][\w.-]*)\}/gu, (match, name: string) =>
          params?.[name] === undefined ? match : String(params[name]))
      },
      subscribe: (listener) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    })
    const container = document.createElement('div')
    document.body.append(container)
    const actions = {
      onFit: vi.fn(), onShading: vi.fn(), onSectionAxis: vi.fn(), onSectionPercent: vi.fn(),
      onSectionFlip: vi.fn(), onSectionReset: vi.fn(), onView: vi.fn(), onToggleGrid: vi.fn(),
      onToggleAxes: vi.fn(), onToggleShadows: vi.fn(), onGizmoPointer: vi.fn(),
    }
    const ui = new ViewerUI(container, actions)
    const unsubscribe = subscribeCopyLocale(() => ui.refreshCopy())
    try {
      ui.sync(uiState({ shading: 'solid', sectionAxis: 'x' }))
      expect(container.querySelector('[data-label="shading"]')?.textContent).toBe('实体')
      expect(container.querySelector('[data-menu="shading"] [data-menu-toggle]')?.getAttribute('aria-label')).toBe('渲染模式')
      expect(container.querySelector('[data-label="section"]')?.textContent).toBe('剖切 X')
      expect(container.querySelector('[data-view="front"]')?.textContent).toBe('前视图')
      expect(container.querySelector('[data-setting-label="grid"]')?.textContent).toBe('网格')
      expect(container.querySelector('.dsh3d-hint')?.textContent).toContain('左键拖动旋转')

      language = 'en'
      for (const listener of [...listeners]) listener()
      expect(container.querySelector('[data-label="shading"]')?.textContent).toBe('Solid')
      expect(container.querySelector('[data-menu="shading"] [data-menu-toggle]')?.getAttribute('aria-label')).toBe('Shading')
      expect(container.querySelector('[data-label="section"]')?.textContent).toBe('Cut X')
      expect(container.querySelector('[data-view="front"]')?.textContent).toBe('Front')
      expect(container.querySelector('[data-section-axis="z"] span')?.textContent).toBe('Cut across Z')
      expect(container.querySelector('[data-setting-label="grid"]')?.textContent).toBe('Grid')
      expect(container.querySelector('.dsh3d-hint')?.textContent).toContain('Left drag orbit')

      language = 'zh'
      for (const listener of [...listeners]) listener()
      expect(container.querySelector('[data-label="shading"]')?.textContent).toBe('实体')
      expect(container.querySelector('[data-view="front"]')?.textContent).toBe('前视图')
    } finally {
      unsubscribe()
      ui.dispose()
      container.remove()
      disposeLocale()
    }
  })
})

describe('GridFloor', () => {
  it('tracks the camera target and scales the grid with the visible half height', () => {
    const grid = new GridFloor()
    const camera = { fov: 45, position: new Vector3(0, 0, 100), distanceTo: () => 100 } as never
    grid.update(camera, new Vector3(3, 4, 0), 50)
    expect(grid.floor.position.x).toBe(3)
    expect(grid.floor.position.y).toBe(4)
    expect(grid.zAxis.scale.z).toBeGreaterThan(0)
    grid.setFloorHeight(-0.05)
    expect(grid.group.position.z).toBe(-0.05)
    grid.setVisible(false)
    expect(grid.floor.visible).toBe(false)

    grid.setTheme(DARK_GRID_THEME)
    const uniforms = grid.material.uniforms as unknown as {
      minorColor: { value: Color }
      majorColor: { value: Color }
    }
    expect(uniforms.minorColor.value.getHexString()).toBe('22262e')
    expect(uniforms.majorColor.value.getHexString()).toBe('3a3f49')
    grid.dispose()
  })

  it('covers the far screen corners before starting to fade in an oblique view', () => {
    const grid = new GridFloor()
    const camera = new PerspectiveCamera(45, 16 / 9, 0.1, 1000)
    camera.position.set(30, -30, 60)
    camera.up.set(0, 0, 1)
    camera.lookAt(0, 0, 0)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld(true)
    grid.update(camera, new Vector3(0, 0, 0), 10)

    let maxCorner = 0
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      const dir = new Vector3(x, y, 0.5).unproject(camera).sub(camera.position)
      const t = -camera.position.z / dir.z
      const ground = camera.position.clone().addScaledVector(dir, t)
      maxCorner = Math.max(maxCorner, Math.hypot(ground.x, ground.y))
    }
    const uniforms = grid.material.uniforms as unknown as {
      fadeStart: { value: number }
      fadeDistance: { value: number }
    }
    expect(maxCorner).toBeGreaterThan(0)
    expect(uniforms.fadeStart.value).toBeGreaterThan(maxCorner)
    expect(uniforms.fadeDistance.value).toBeGreaterThan(uniforms.fadeStart.value)
    // Plane half-size must extend past the fade end so no square edge shows up.
    expect(grid.floor.scale.x * 0.5).toBeGreaterThan(uniforms.fadeDistance.value)
    grid.dispose()
  })
})

describe('FreeOrbitControls', () => {
  function rig(): { camera: PerspectiveCamera; controls: FreeOrbitControls } {
    const canvas = document.createElement('canvas')
    canvas.getBoundingClientRect = () => ({
      x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600,
      toJSON: () => ({}),
    }) as DOMRect
    const camera = new PerspectiveCamera(45, 800 / 600, 0.1, 1000)
    camera.position.set(0, -10, 0)
    camera.up.set(0, 0, 1)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld(true)
    const controls = new FreeOrbitControls(camera, canvas)
    return { camera, controls }
  }

  it('tumbles a full 360° past both Z poles without sticking', () => {
    const { camera, controls } = rig()
    const start = camera.position.clone()
    const heights: number[] = []
    for (let step = 0; step < 4; step += 1) {
      controls.rotate(0, 150)
      heights.push(camera.position.z)
      expect(Number.isFinite(camera.position.x + camera.position.y + camera.position.z)).toBe(true)
      expect(camera.position.distanceTo(controls.target)).toBeCloseTo(10, 6)
      expect(camera.up.length()).toBeCloseTo(1, 6)
    }
    expect(Math.max(...heights)).toBeGreaterThan(5)
    expect(Math.min(...heights)).toBeLessThan(-5)
    expect(camera.position.distanceTo(start)).toBeLessThan(1e-5)
    controls.dispose()
  })

  it('wraps horizontal orbit around Z a full 360°', () => {
    const { camera, controls } = rig()
    const start = camera.position.clone()
    const xs: number[] = []
    for (let step = 0; step < 4; step += 1) {
      controls.rotate(150, 0)
      xs.push(camera.position.x)
      expect(camera.position.distanceTo(controls.target)).toBeCloseTo(10, 6)
    }
    expect(Math.max(...xs)).toBeGreaterThan(5)
    expect(Math.min(...xs)).toBeLessThan(-5)
    expect(camera.position.distanceTo(start)).toBeLessThan(1e-5)
    controls.dispose()
  })

  it('pans the camera and target together in screen space', () => {
    const { camera, controls } = rig()
    controls.pan(100, 0)
    expect(controls.target.x).toBeLessThan(-0.1)
    expect(camera.position.x).toBeCloseTo(controls.target.x, 6)
    const zBefore = controls.target.z
    controls.pan(0, 100)
    expect(controls.target.z).toBeGreaterThan(zBefore + 0.1)
    controls.dispose()
  })

  it('dollies with clamps and reports changes for redraw', () => {
    const { camera, controls } = rig()
    const change = vi.fn()
    const next = new FreeOrbitControls(camera, document.createElement('canvas'), { onChange: change })
    next.target.copy(controls.target)
    next.minDistance = 5
    next.maxDistance = 12
    next.dolly(100)
    expect(camera.position.distanceTo(next.target)).toBeGreaterThan(10)
    expect(change).toHaveBeenCalledTimes(1)
    for (let i = 0; i < 40; i += 1) next.dolly(300)
    expect(camera.position.distanceTo(next.target)).toBeCloseTo(12, 6)
    for (let i = 0; i < 80; i += 1) next.dolly(-300)
    expect(camera.position.distanceTo(next.target)).toBeCloseTo(5, 6)
    next.dispose()
    controls.dispose()
  })
})
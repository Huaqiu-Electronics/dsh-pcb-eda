import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
  type PerspectiveCamera,
} from 'three'

/** Axis colours shared by the grid plane, the vertical axis and the orientation gizmo. */
export const AXIS_COLORS = { x: '#e5534b', y: '#57ab5a', z: '#539bf5' } as const

export interface GridTheme {
  /** Minor grid lines. */
  minor: string
  /** Every tenth line. */
  major: string
  axisX: string
  axisY: string
  axisZ: string
}

/** Light theme palette sampled from Embedr's CAD viewport. */
export const LIGHT_GRID_THEME: GridTheme = {
  minor: '#bdbdb6',
  major: '#9a9a94',
  axisX: AXIS_COLORS.x,
  axisY: AXIS_COLORS.y,
  axisZ: AXIS_COLORS.z,
}

/** Dark palette sampled from Embedr's CAD viewport. */
export const DARK_GRID_THEME: GridTheme = {
  minor: '#22262e',
  major: '#3a3f49',
  axisX: AXIS_COLORS.x,
  axisY: AXIS_COLORS.y,
  axisZ: AXIS_COLORS.z,
}

export const DEFAULT_GRID_THEME = LIGHT_GRID_THEME

const MIN_SPACING = 1e-6
const VIEW_DIVISIONS = 12

/**
 * Zoom-adaptive grid spacing: aims for about 12 minor cells across the visible
 * half height, snapped down to a power of ten. `fade` (0..1) blends the minor
 * grid out while the next decade fades in, so spacing changes are seamless.
 */
export function gridSpacing(halfHeight: number): { spacing: number; fade: number } {
  const raw = Math.max(MIN_SPACING, (2 * halfHeight) / VIEW_DIVISIONS)
  const level = Math.log10(raw)
  const decade = Math.floor(level)
  const spacing = Math.max(MIN_SPACING, 10 ** decade)
  const fade = spacing === MIN_SPACING && raw <= MIN_SPACING ? 0 : level - decade
  return { spacing, fade }
}

const VERTEX_SHADER = /* glsl */ `
  varying vec3 worldPosition;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    worldPosition = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

// XY-plane variant of a screen-space anti-aliased infinite grid: minor lines at
// `spacing`, heavy lines every 10x, coarse lines every 100x faded in by `fade`.
// The X axis is the line y = 0, the Y axis is the line x = 0 (Z-up world).
const FRAGMENT_SHADER = /* glsl */ `
  uniform float spacing;
  uniform float fade;
  uniform float fadeStart;
  uniform float fadeDistance;
  uniform float axisAlpha;
  uniform vec2 center;
  uniform vec3 minorColor;
  uniform vec3 majorColor;
  uniform vec3 axisX;
  uniform vec3 axisY;
  varying vec3 worldPosition;
  float lineAt(vec2 coord, float size) {
    vec2 scaled = coord / size;
    vec2 width = fwidth(scaled);
    vec2 distanceToLine = abs(fract(scaled - 0.5) - 0.5) / max(width, vec2(1e-6));
    return 1.0 - min(min(distanceToLine.x, distanceToLine.y), 1.0);
  }
  void main() {
    vec2 coord = worldPosition.xy;
    float minor = lineAt(coord, spacing) * (1.0 - fade);
    float major = lineAt(coord, spacing * 10.0);
    float coarse = lineAt(coord, spacing * 100.0) * fade;
    float heavy = max(major * mix(1.0, 0.55, fade), coarse);
    vec3 color = mix(minorColor, majorColor, step(minor, heavy));
    float alpha = max(minor * 0.55, heavy * 0.85);
    vec2 width = fwidth(coord) * 1.4;
    float onX = (1.0 - min(abs(coord.y) / max(width.y, 1e-9), 1.0)) * axisAlpha;
    float onY = (1.0 - min(abs(coord.x) / max(width.x, 1e-9), 1.0)) * axisAlpha;
    color = mix(color, axisX, onX);
    color = mix(color, axisY, onY * (1.0 - onX));
    alpha = max(alpha, max(onX, onY));
    float distanceFade = 1.0 - smoothstep(fadeStart, fadeDistance, length(coord - center));
    gl_FragColor = vec4(color, alpha * distanceFade);
    if (gl_FragColor.a < 0.01) discard;
    #include <colorspace_fragment>
  }
`

interface GridUniforms {
  spacing: { value: number }
  fade: { value: number }
  fadeStart: { value: number }
  fadeDistance: { value: number }
  axisAlpha: { value: number }
  center: { value: number[] }
  minorColor: { value: Color }
  majorColor: { value: Color }
  axisX: { value: Color }
  axisY: { value: Color }
}

/**
 * Ground grid on the XY plane (Z = 0 by default) with the X/Y axes drawn into
 * the shader and the Z axis as a vertical line through the origin.
 */
export class GridFloor {
  readonly group = new Group()
  readonly floor: Mesh
  readonly material: ShaderMaterial
  readonly zAxis: Line

  private readonly zAxisMaterial: LineBasicMaterial
  private gridVisible = true
  private axesVisible = true
  private readonly probe = new Vector3()
  private readonly screenSamples: readonly (readonly [number, number])[] = [
    [-1, -1], [1, -1], [-1, 1], [1, 1],
    [0, -1], [0, 1], [-1, 0], [1, 0],
  ]

  private get uniforms(): GridUniforms {
    return this.material.uniforms as unknown as GridUniforms
  }

  constructor(theme: GridTheme = DEFAULT_GRID_THEME) {
    this.group.name = 'dsh3d-grid'
    this.group.userData.dsh3dHelper = true

    this.material = new ShaderMaterial({
      uniforms: {
        spacing: { value: 1 },
        fade: { value: 0 },
        fadeStart: { value: 45 },
        fadeDistance: { value: 100 },
        axisAlpha: { value: 1 },
        center: { value: [0, 0] },
        minorColor: { value: new Color(theme.minor) },
        majorColor: { value: new Color(theme.major) },
        axisX: { value: new Color(theme.axisX) },
        axisY: { value: new Color(theme.axisY) },
      },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    })
    this.floor = new Mesh(new PlaneGeometry(1, 1), this.material)
    this.floor.name = 'grid-floor'
    this.floor.renderOrder = -1
    this.floor.frustumCulled = false
    this.floor.raycast = () => {}
    this.group.add(this.floor)

    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0, 0, 1], 3))
    this.zAxisMaterial = new LineBasicMaterial({
      color: theme.axisZ,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    })
    this.zAxis = new Line(geometry, this.zAxisMaterial)
    this.zAxis.name = 'grid-z-axis'
    this.zAxis.frustumCulled = false
    this.zAxis.raycast = () => {}
    this.group.add(this.zAxis)
  }

  /** Move the grid plane to `z` (world units). */
  setFloorHeight(z: number): void {
    this.group.position.z = z
  }

  setVisible(visible: boolean): void {
    this.gridVisible = visible
    this.applyVisibility()
  }

  setAxesVisible(visible: boolean): void {
    this.axesVisible = visible
    this.applyVisibility()
  }

  private applyVisibility(): void {
    this.floor.visible = this.gridVisible
    this.zAxis.visible = this.axesVisible
    this.uniforms.axisAlpha.value = this.gridVisible && this.axesVisible ? 1 : 0
  }

  setTheme(theme: GridTheme): void {
    const uniforms = this.uniforms
    uniforms.minorColor.value.set(theme.minor)
    uniforms.majorColor.value.set(theme.major)
    uniforms.axisX.value.set(theme.axisX)
    uniforms.axisY.value.set(theme.axisY)
    this.zAxisMaterial.color.set(theme.axisZ)
  }

  /**
   * Re-fit the plane and the Z axis around the current view and target.
   * Call once per rendered frame.
   */
  update(camera: PerspectiveCamera, target: Vector3, reach: number): void {
    const distance = camera.position.distanceTo(target)
    const halfHeight = Math.tan((camera.fov * Math.PI) / 360) * distance
    const { spacing, fade } = gridSpacing(halfHeight)
    const base = Math.max(reach, halfHeight * 2.6, 1e-6)
    const extent = this.visibleGroundExtent(camera, target, distance, base)
    const fadeStart = Math.max(extent * 1.05, base)
    const fadeDistance = Math.max(fadeStart * 1.8, base * 2.6)
    const uniforms = this.uniforms
    uniforms.spacing.value = spacing
    uniforms.fade.value = fade
    uniforms.fadeStart.value = fadeStart
    uniforms.fadeDistance.value = fadeDistance
    const center = uniforms.center.value
    center[0] = target.x
    center[1] = target.y

    // The plane must outlive the entire fade so its edge is never visible.
    const size = fadeDistance * 2.2
    this.floor.scale.set(size, size, 1)
    this.floor.position.set(target.x, target.y, 0)
    this.zAxis.position.set(0, 0, 0)
    this.zAxis.scale.set(1, 1, Math.max(reach * 0.75, halfHeight * 2.4, 1e-6))
  }

  /**
   * Horizontal radius around `target` that covers the ground plane visible
   * through the viewport. Using the vertical FOV alone underestimates the far
   * corners of an oblique perspective view (top-left/top-right), which used to
   * fade the grid out inside the canvas.
   */
  private visibleGroundExtent(
    camera: PerspectiveCamera,
    target: Vector3,
    cameraDistance: number,
    fallback: number,
  ): number {
    const probeCamera = camera as unknown as {
      matrixWorld?: unknown
      projectionMatrixInverse?: unknown
      updateMatrixWorld?: () => void
    }
    if (probeCamera.matrixWorld === undefined || probeCamera.projectionMatrixInverse === undefined) return fallback
    probeCamera.updateMatrixWorld?.()
    const cam = camera.position
    let maxRadius = 0
    let sawFinite = false
    let missed = false
    for (const [ndcX, ndcY] of this.screenSamples) {
      this.probe.set(ndcX, ndcY, 0.5).unproject(camera).sub(cam)
      // Intersect the screen ray with the grid plane z = 0.
      if (Math.abs(this.probe.z) < 1e-9) {
        missed = true
        continue
      }
      const t = -cam.z / this.probe.z
      if (!(t > 0) || !Number.isFinite(t)) {
        missed = true
        continue
      }
      const x = cam.x + this.probe.x * t
      const y = cam.y + this.probe.y * t
      const radius = Math.hypot(x - target.x, y - target.y)
      if (Number.isFinite(radius)) {
        sawFinite = true
        maxRadius = Math.max(maxRadius, radius)
      } else {
        missed = true
      }
    }
    // Rays pointing at/above the horizon have no finite intersection; keep a
    // generous horizon-sized plane so the visible ground near it still fades
    // smoothly instead of ending at a hard square edge.
    if (missed) maxRadius = Math.max(maxRadius, fallback * 6, cameraDistance * 12)
    if (!sawFinite && !missed) return fallback
    return Math.max(maxRadius, fallback)
  }

  dispose(): void {
    this.floor.geometry.dispose()
    this.material.dispose()
    this.zAxis.geometry.dispose()
    this.zAxisMaterial.dispose()
  }
}
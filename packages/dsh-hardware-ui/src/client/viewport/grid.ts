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
export const AXIS_COLORS = { x: '#d9534f', y: '#4f9d5d', z: '#4b8fd8' } as const

export interface GridTheme {
  /** Canvas background that matches the grid palette. */
  background: string
  /** Minor grid lines. */
  minor: string
  /** Every tenth line. */
  major: string
  axisX: string
  axisY: string
  axisZ: string
}

/** Neutral warm-grey palette for the light CAD canvas. */
export const LIGHT_GRID_THEME: GridTheme = {
  background: '#eceae6',
  minor: '#c2c1ba',
  major: '#9f9f98',
  axisX: AXIS_COLORS.x,
  axisY: AXIS_COLORS.y,
  axisZ: AXIS_COLORS.z,
}

/** Cool slate palette for the dark CAD canvas. */
export const DARK_GRID_THEME: GridTheme = {
  background: '#10141a',
  minor: '#252a33',
  major: '#3d4450',
  axisX: AXIS_COLORS.x,
  axisY: AXIS_COLORS.y,
  axisZ: AXIS_COLORS.z,
}

export const DEFAULT_GRID_THEME = LIGHT_GRID_THEME

const MIN_SPACING = 1e-6
const GRID_DIVISIONS = 16

/**
 * Choose a power-of-ten cell size for the current camera distance. The target
 * cell covers 1/16 of the visible height (2 * halfHeight), then snaps down to a
 * decade; `fade` (0..1) drives the cross-fade between neighbouring decades.
 */
export function gridSpacing(halfHeight: number): { spacing: number; fade: number } {
  const rawCell = Math.max((halfHeight * 2) / GRID_DIVISIONS, MIN_SPACING)
  const magnitude = Math.log10(rawCell)
  const power = Math.floor(magnitude)
  const snapped = Math.max(10 ** power, MIN_SPACING)
  const atFloor = snapped <= MIN_SPACING && rawCell <= MIN_SPACING
  const blend = atFloor ? 0 : magnitude - power
  return { spacing: snapped, fade: blend }
}

const VERTEX_SHADER = /* glsl */ `
  varying vec3 gridWorldPos;
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    gridWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`

// XY-plane infinite lattice with screen-space anti-aliasing: minor lines at
// `spacing`, heavy lines every 10x and an intermediate coarse lattice every
// 100x blended in by `fade`. X/Y axes are drawn as coloured bands on y = 0 and
// x = 0 respectively, and a radial mask fades the plane toward the horizon.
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
  varying vec3 gridWorldPos;

  // Screen-space anti-aliased lattice coverage. Each cell boundary is softened
  // over about 1.8 pixels total so thin lines remain crisp at every zoom level.
  float latticeCoverage(vec2 position, float cellSize) {
    vec2 cell = position / cellSize;
    vec2 pixel = max(fwidth(cell), vec2(1e-5));
    vec2 cellDistance = abs(fract(cell - 0.5) - 0.5);
    vec2 coverage = 1.0 - smoothstep(vec2(0.0), pixel * 0.9, cellDistance);
    return max(coverage.x, coverage.y);
  }

  float axisBand(float coordinate, float pixelSize) {
    return 1.0 - smoothstep(0.0, pixelSize * 1.5 + 1e-6, abs(coordinate));
  }

  void main() {
    vec2 planePos = gridWorldPos.xy;
    float minorCoverage = latticeCoverage(planePos, spacing) * (1.0 - fade);
    float majorCoverage = latticeCoverage(planePos, spacing * 10.0);
    float coarseCoverage = latticeCoverage(planePos, spacing * 100.0) * fade;
    float heavyCoverage = max(majorCoverage * mix(1.0, 0.55, fade), coarseCoverage);

    float majorMix = smoothstep(0.05, 0.35, heavyCoverage);
    vec3 gridColor = mix(minorColor, majorColor, majorMix);
    float gridAlpha = max(minorCoverage * 0.55, heavyCoverage * 0.85);

    vec2 pixelSize = fwidth(planePos);
    float xBand = axisBand(planePos.y, pixelSize.y) * axisAlpha;
    float yBand = axisBand(planePos.x, pixelSize.x) * axisAlpha;
    gridColor = mix(gridColor, axisX, xBand);
    gridColor = mix(gridColor, axisY, yBand * (1.0 - xBand));
    gridAlpha = max(gridAlpha, max(xBand, yBand));

    float radialMask = 1.0 - smoothstep(fadeStart, fadeDistance, distance(planePos, center));
    gl_FragColor = vec4(gridColor, gridAlpha * radialMask);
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
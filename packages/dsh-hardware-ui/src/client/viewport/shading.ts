import {
  Color,
  DoubleSide,
  EdgesGeometry,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Material,
  type Object3D,
  type Plane,
} from 'three'
import type { EcadThemeMode } from '../theme-mode.js'
import { DARK_WIRE_EDGE_COLOR, LIGHT_WIRE_EDGE_COLOR, SOLID_EDGE_COLOR } from './outlinePass.js'

/** Display modes offered by the shading menu. */
export type ShadingMode = 'render' | 'solid' | 'glass' | 'wireframe' | 'outline'

export interface ShadingModeInfo {
  id: ShadingMode
  label: string
}

export const SHADING_MODES: readonly ShadingModeInfo[] = [
  { id: 'render', label: 'Materials' },
  { id: 'solid', label: 'Solid' },
  { id: 'glass', label: 'Glass' },
  { id: 'wireframe', label: 'Wireframe' },
  { id: 'outline', label: 'Outline' },
]

export const SHADING_ORDER: readonly ShadingMode[] = SHADING_MODES.map((mode) => mode.id)

export function shadingLabel(mode: ShadingMode): string {
  return SHADING_MODES.find((entry) => entry.id === mode)?.label ?? mode
}

export * from './outlinePass.js'

const DEFAULT_SOLID = '#c9cdd2'
const GLASS_COLOR = '#dce9f4'
const EDGE_ANGLE = 24

/** Layer that holds feature-edge overlays, excluded from the normal/depth pass. */
export const FEATURE_EDGE_LAYER = 1

/** Wireframe/Outline edge colour for the active viewport theme. */
export function wireEdgeColor(theme: EcadThemeMode): string {
  return theme === 'dark' ? DARK_WIRE_EDGE_COLOR : LIGHT_WIRE_EDGE_COLOR
}

interface EdgeStyle {
  readonly color: string
  readonly opacity: number
  readonly depthTest: boolean
}

/** Per-mode feature-edge style for the active viewport theme. */
function edgeStyle(mode: Exclude<ShadingMode, 'render'>, theme: EcadThemeMode): EdgeStyle {
  switch (mode) {
    case 'solid':
      return { color: SOLID_EDGE_COLOR, opacity: 0.7, depthTest: true }
    case 'glass':
      return { color: SOLID_EDGE_COLOR, opacity: 0.85, depthTest: true }
    case 'wireframe':
      return { color: wireEdgeColor(theme), opacity: 0.9, depthTest: true }
    case 'outline':
      return { color: wireEdgeColor(theme), opacity: 0.9, depthTest: false }
  }
}

interface ShadingEntry {
  mesh: Mesh
  original: Material | Material[]
  applied: Material | Material[] | null
  edges: LineSegments | null
  edgeMaterial: LineBasicMaterial | null
}

function isMesh(node: Object3D): node is Mesh {
  return (node as Mesh).isMesh === true
}

function getSourceColor(material: Material): Color {
  const color = (material as MeshStandardMaterial).color
  return color ? color.clone() : new Color(DEFAULT_SOLID)
}

/** Materials that already read as glass keep their look (and tint) in glass modes. */
function isGlassy(material: Material): boolean {
  const standard = material as MeshStandardMaterial
  const transmission = (standard as unknown as { transmission?: number }).transmission ?? 0
  if (transmission > 0.2) return true
  return standard.transparent === true && (standard.opacity ?? 1) < 0.7
}

function disposeUnique(materials: Material | Material[] | null): void {
  if (!materials) return
  const seen = new Set<Material>()
  for (const material of Array.isArray(materials) ? materials : [materials]) {
    if (seen.has(material)) continue
    seen.add(material)
    material.dispose()
  }
}

/**
 * Applies the viewer display mode (Materials / Solid / Glass / Wireframe /
 * Outline) and section clipping planes to every registered mesh.
 *
 * Original materials stay untouched: each mode builds fresh materials (and
 * lazily built edge overlays for wireframe/outline) that are disposed when the
 * mode changes. The clipping plane array is mutated in place, so sliding a
 * section updates every material without rebuilding them.
 */
export class ShadingManager {
  /** Single plane list shared by all applied materials (mutated in place). */
  readonly planes: Plane[] = []

  private readonly entries = new Map<Mesh, ShadingEntry>()
  private surface?:string
  setSurface(color?:string):void {
    this.surface=color
    this.setMode('render')
  }

  private mode: ShadingMode = 'render'
  private theme: EcadThemeMode = 'light'

  getMode(): ShadingMode {
    return this.mode
  }

  /** Update the feature-edge palette when the host switches light/dark theme. */
  setTheme(theme: EcadThemeMode): void {
    if (theme === this.theme) return
    this.theme = theme
    for (const entry of this.entries.values()) {
      if (this.mode !== 'render' && entry.edges && entry.edgeMaterial) {
        this.applyEdgeStyle(entry, this.isClipping ? this.planes : null)
      }
    }
  }

  get isClipping(): boolean {
    return this.planes.length > 0
  }

  /** Register every mesh below `root` and apply the current mode to it. */
  collect(root: Object3D): void {
    root.traverse((node) => {
      if (!isMesh(node)) return
      if (node.userData?.dsh3dHelper) return
      if (!this.entries.has(node)) {
        this.entries.set(node, {
          mesh: node,
          original: node.material,
          applied: null,
          edges: null,
          edgeMaterial: null,
        })
      }
    })
    this.applyAll()
  }

  /** Restore original materials and remove every helper created by the manager. */
  reset(): void {
    for (const entry of this.entries.values()) {
      entry.mesh.material = entry.original
      disposeUnique(entry.applied)
      entry.applied = null
      if (entry.edges) {
        entry.edges.removeFromParent()
        entry.edges.geometry.dispose()
        entry.edgeMaterial?.dispose()
        entry.edges = null
        entry.edgeMaterial = null
      }
    }
    this.entries.clear()
  }

  dispose(): void {
    this.reset()
    this.planes.length = 0
  }

  /** Force every applied material to recompile (e.g. after toggling shadows). */
  markMaterialsDirty(): void {
    for (const entry of this.entries.values()) {
      const applied = entry.applied
      if (!applied) continue
      for (const material of Array.isArray(applied) ? applied : [applied]) material.needsUpdate = true
      if (entry.edgeMaterial) entry.edgeMaterial.needsUpdate = true
    }
  }

  setMode(mode: ShadingMode): void {
    if (!SHADING_ORDER.includes(mode)) throw new Error(`Unknown shading mode: ${mode}`)
    if(mode!=='render')this.surface=undefined
    this.mode = mode
    this.applyAll()
  }

  /**
   * Set the active clipping planes. When only the planes' contents moved while
   * clipping stayed active, materials keep their references and just pick up
   * the new constant on the next frame; toggling clipping on/off rebuilds.
   */
  setClippingPlanes(planes: readonly Plane[]): void {
    const wasActive = this.planes.length > 0
    this.planes.length = 0
    this.planes.push(...planes)
    const isActive = this.planes.length > 0
    if (wasActive !== isActive) this.applyAll()
  }

  private applyAll(): void {
    for (const entry of this.entries.values()) this.applyEntry(entry)
  }

  private applyEntry(entry: ShadingEntry): void {
    const { mesh } = entry
    disposeUnique(entry.applied)
    entry.applied = null
    const planeList = this.isClipping ? this.planes : null

    if (this.mode === 'wireframe' || this.mode === 'outline') {
      const hiddenFor = (): MeshBasicMaterial => {
        const material = new MeshBasicMaterial({
          colorWrite: false,
          depthWrite: this.mode === 'wireframe',
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
        })
        material.clippingPlanes = planeList
        if (planeList) material.needsUpdate = true
        material.name = 'dsh3d-hidden-surface'
        return material
      }
      const hidden = Array.isArray(entry.original)
        ? entry.original.map(() => hiddenFor())
        : hiddenFor()
      mesh.material = hidden
      entry.applied = hidden
      this.applyEdgeStyle(entry, planeList)
      return
    }

    if (this.mode === 'render') {
      if (entry.edges) entry.edges.visible = false
    } else {
      // Solid and Glass combine geometric feature edges with the screen-space
      // silhouette overlay built by outlinePass.ts.
      this.applyEdgeStyle(entry, planeList)
    }
    const applied = Array.isArray(entry.original)
      ? entry.original.map((material) => this.buildSurfaceMaterial(material))
      : this.buildSurfaceMaterial(entry.original)
    mesh.material = applied
    entry.applied = applied
  }

  private applyEdgeStyle(entry: ShadingEntry, planeList: Plane[] | null): void {
    if (this.mode === 'render') return
    const style = edgeStyle(this.mode, this.theme)
    const edges = this.ensureEdges(entry)
    edges.visible = true
    const edgeMaterial = entry.edgeMaterial!
    edgeMaterial.color.set(style.color)
    edgeMaterial.transparent = true
    edgeMaterial.opacity = style.opacity
    edgeMaterial.depthTest = style.depthTest
    edgeMaterial.clippingPlanes = planeList
    edgeMaterial.needsUpdate = true
  }

  private buildSurfaceMaterial(original: Material): Material {
    if (this.mode === 'render') {
      if(this.surface && !isGlassy(original)){
        return this.decorate(new MeshStandardMaterial({color:this.surface,roughness:.64,metalness:.15}),true)
      }
      return this.decorate(original.clone(), true)
    }

    const source = original as MeshStandardMaterial
    const color = getSourceColor(original)
    const glassy = isGlassy(original)

    if (this.mode === 'solid') {
      // Matte CAD surface: preserve the source colour, damp metallic response
      // and use a fairly rough dielectric finish so every face reads clearly.
      const sourceMetalness = typeof source.metalness === 'number' ? source.metalness : 0
      const material = new MeshStandardMaterial({
        color: glassy ? new Color(GLASS_COLOR) : color,
        metalness: Math.min(0.4, sourceMetalness),
        roughness: 0.74,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      })
      if (glassy) {
        material.transparent = true
        material.opacity = 0.26
        material.depthWrite = false
        material.side = DoubleSide
      }
      return this.decorate(material, true)
    }

    const vertexColors = source.vertexColors === true
    // glass
    const material = new MeshStandardMaterial({
      color: glassy ? new Color(GLASS_COLOR) : color,
      metalness: 0.05,
      roughness: 0.24,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: DoubleSide,
      vertexColors,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    })
    return this.decorate(material, true)
  }

  private decorate<T extends Material>(material: T, doubleSidedForClip: boolean): T {
    if (this.isClipping) {
      material.clippingPlanes = this.planes
      if (doubleSidedForClip && material.side !== DoubleSide) material.side = DoubleSide
    } else {
      material.clippingPlanes = null
    }
    material.needsUpdate = true
    return material
  }

  private ensureEdges(entry: ShadingEntry): LineSegments {
    if (entry.edges) return entry.edges
    const geometry = new EdgesGeometry(entry.mesh.geometry, EDGE_ANGLE)
    const material = new LineBasicMaterial({ color: SOLID_EDGE_COLOR, transparent: true, opacity: 0.9 })
    const lines = new LineSegments(geometry, material)
    lines.name = 'dsh3d-edges'
    lines.userData.dsh3dHelper = true
    lines.layers.set(FEATURE_EDGE_LAYER)
    lines.renderOrder = 2
    lines.raycast = () => {}
    entry.mesh.add(lines)
    entry.edges = lines
    entry.edgeMaterial = material
    return lines
  }
}
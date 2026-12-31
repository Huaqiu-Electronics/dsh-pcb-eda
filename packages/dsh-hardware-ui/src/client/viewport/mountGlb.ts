/**
 * Enhanced Three.js viewer for the host-generated PCB GLB.
 *
 * `client/glb.ts` is the original, untouched loader/renderer. This module keeps
 * the same mount contract for the PCB 3D tab but replaces only the rendering
 * step with the shared enhanced viewport, so the tab gets the grid, axes,
 * orientation gizmo, toolbar, shading modes, section cuts and standard views
 * without modifying `glb.ts`.
 */
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mountModelView, type MountedModelView } from './mountModelView.js'

export interface MountedGlb {
  dispose(): void
}

export interface GlbViewerOptions {
  readonly signal: AbortSignal
  readonly background?: string
  /** Extra top offset for the orientation gizmo, e.g. to clear host pills. */
  readonly gizmoTopOffset?: number
}

function aborted(signal: AbortSignal): DOMException {
  return new DOMException('3D view abandoned: navigation changed', 'AbortError')
}

/**
 * Load and display one GLB URL inside `container`.
 *
 * Disposal removes the canvas and frees GPU resources; an aborted mount never
 * installs a listener or leaves a canvas behind.
 */
export async function mountGlb(url: string, container: HTMLElement, options: GlbViewerOptions): Promise<MountedGlb> {
  if (options.signal.aborted) throw aborted(options.signal)

  const loader = new GLTFLoader()
  const gltf = await loader.loadAsync(url)
  if (options.signal.aborted) {
    disposeGltf(gltf.scene)
    throw aborted(options.signal)
  }

  // glTF is Y-up by specification; the shared viewport is Z-up (KiCad frame).
  // When WebGL is unavailable mountModelView disposes the model before throwing.
  const view: MountedModelView = mountModelView({
    object: gltf.scene,
    container,
    disposeModel: () => disposeGltf(gltf.scene),
    canvasAttribute: 'glbCanvas',
    board:true,
    upAxis: 'y',
    gizmoTopOffset: options.gizmoTopOffset ?? 26,
    ...(options.background === undefined ? {} : { background: options.background }),
  })

  return {
    dispose: () => {
      view.dispose()
    },
  }
}

/** Release geometries, materials and textures owned by the loaded scene. */
function disposeGltf(root: { traverse(callback: (object: unknown) => void): void }): void {
  root.traverse((object) => {
    const mesh = object as {
      geometry?: { dispose(): void }
      material?: { dispose(): void } | readonly { dispose(): void }[]
    }
    mesh.geometry?.dispose()
    const material = mesh.material
    if (Array.isArray(material)) for (const entry of material) entry.dispose()
    else (material as { dispose(): void } | undefined)?.dispose()
  })
}
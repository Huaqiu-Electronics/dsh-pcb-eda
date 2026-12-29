/**
 * Screen-space silhouette and crease overlay for Solid / Glass / Wireframe.
 *
 * Geometric feature edges only cover hard creases and open boundaries, so
 * curved surfaces still need an image-space pass to pick up their silhouettes.
 * The model is rendered to an offscreen target with a normal override material
 * and a depth texture; a fullscreen shader then inspects a 3x3 neighbourhood of
 * linear view depth and decoded view normals to draw the boundary pixels.
 *
 * The pass runs in `afterRender`, after the base viewer has drawn the model,
 * grid and lights to the canvas. It does not touch the shared viewer and leaves
 * the canvas / renderer state exactly as it found it.
 *
 * @module @huaqiu/dsh-hardware-ui/client/viewport/outlinePass
 */

import {
  Color,
  DepthTexture,
  DoubleSide,
  Mesh,
  MeshNormalMaterial,
  NearestFilter,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  UnsignedIntType,
  Vector2,
  WebGLRenderTarget,
  type Object3D,
  type PerspectiveCamera,
  type Plane,
  type Texture,
  type WebGLRenderer,
} from 'three'

export interface ScreenEdgePassOptions {
  /** CSS colour of the edge lines. */
  readonly color: string
  /** Active section planes; the normal/depth pass is clipped by them too. */
  readonly planes: readonly Plane[]
  /** Helper scene object excluded from the normal/depth pass (the ground grid). */
  readonly hide?: Object3D | null
}

/** Default colour for Solid and Glass feature edges. */
export const SOLID_EDGE_COLOR = '#20262e'
/** Wireframe / Outline edge colour on the light theme. */
export const LIGHT_WIRE_EDGE_COLOR = '#2e353f'
/** Wireframe / Outline edge colour on the dark theme. */
export const DARK_WIRE_EDGE_COLOR = '#d6dde8'

const EDGE_FRAGMENT = /* glsl */ `
  #include <packing>
  uniform sampler2D normalTexture;
  uniform sampler2D depthTexture;
  uniform vec2 viewport;
  uniform vec3 edgeTint;
  uniform float nearClip;
  uniform float farClip;
  uniform float orthoMode;
  uniform float lineScale;
  varying vec2 vUv;

  const float BACKGROUND_DEPTH = 500000.0;

  float sceneDepth(vec2 uv) {
    float raw = texture2D(depthTexture, uv).x;
    if (raw >= 0.99999) return BACKGROUND_DEPTH;
    float viewZ = orthoMode > 0.5
      ? orthographicDepthToViewZ(raw, nearClip, farClip)
      : perspectiveDepthToViewZ(raw, nearClip, farClip);
    return -viewZ;
  }

  vec3 viewNormal(vec2 uv) {
    return normalize(texture2D(normalTexture, uv).xyz * 2.0 - 1.0);
  }

  void main() {
    vec2 stepUv = lineScale / max(viewport, vec2(1.0));
    float centerDepth = sceneDepth(vUv);
    vec3 centerNormal = viewNormal(vUv);
    float closest = centerDepth;
    float farthest = centerDepth;
    float sharpestTurn = 0.0;

    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 sampleUv = vUv + vec2(float(x), float(y)) * stepUv;
        float sampleDepth = sceneDepth(sampleUv);
        closest = min(closest, sampleDepth);
        farthest = max(farthest, sampleDepth);
        if (centerDepth < BACKGROUND_DEPTH && sampleDepth < BACKGROUND_DEPTH) {
          vec3 sampleNormal = viewNormal(sampleUv);
          float turn = 1.0 - clamp(dot(centerNormal, sampleNormal), -1.0, 1.0);
          sharpestTurn = max(sharpestTurn, turn);
        }
      }
    }

    float depthEdge = 0.0;
    if (centerDepth < BACKGROUND_DEPTH) {
      float depthRange = farthest - closest;
      depthEdge = smoothstep(0.012 * centerDepth + 1e-5, 0.04 * centerDepth + 1e-4, depthRange);
    }
    float creaseEdge = smoothstep(0.18, 0.45, sharpestTurn);
    float edge = max(depthEdge, creaseEdge);

    if (edge < 0.06) discard;
    gl_FragColor = vec4(edgeTint, edge * 0.86);
    #include <colorspace_fragment>
  }
`

const EDGE_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

interface EdgeUniforms {
  normalTexture: { value: Texture | null }
  depthTexture: { value: Texture | null }
  viewport: { value: Vector2 }
  edgeTint: { value: Color }
  nearClip: { value: number }
  farClip: { value: number }
  orthoMode: { value: number }
  lineScale: { value: number }
}

export class ScreenEdgePass {
  private readonly target: WebGLRenderTarget
  private readonly overrideMaterial = new MeshNormalMaterial({ side: DoubleSide })
  private readonly postScene = new Scene()
  private readonly postCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly quadGeometry = new PlaneGeometry(2, 2)
  private readonly quadMaterial: ShaderMaterial
  private readonly quad: Mesh
  private readonly size = new Vector2()
  private readonly clearColor = new Color()
  private disposed = false

  constructor() {
    const depthTexture = new DepthTexture(1, 1, UnsignedIntType)
    this.target = new WebGLRenderTarget(1, 1, {
      minFilter: NearestFilter,
      magFilter: NearestFilter,
      depthBuffer: true,
      depthTexture,
    })
    this.quadMaterial = new ShaderMaterial({
      uniforms: {
        normalTexture: { value: null },
        depthTexture: { value: null },
        viewport: { value: new Vector2(1, 1) },
        edgeTint: { value: new Color(SOLID_EDGE_COLOR) },
        nearClip: { value: 0.1 },
        farClip: { value: 100 },
        orthoMode: { value: 0 },
        lineScale: { value: 1 },
      } satisfies EdgeUniforms,
      vertexShader: EDGE_VERTEX,
      fragmentShader: EDGE_FRAGMENT,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    })
    this.quad = new Mesh(this.quadGeometry, this.quadMaterial)
    this.quad.frustumCulled = false
    this.postScene.add(this.quad)
  }

  /**
   * Draw the edge overlay on top of the canvas that was just rendered.
   * @param renderer - the view's renderer.
   * @param scene - the main scene (model, lights, grid).
   * @param camera - the main perspective camera.
   * @param options - edge colour, clipping planes, and helper to exclude.
   */
  render(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, options: ScreenEdgePassOptions): void {
    if (this.disposed) return
    const previousTarget = renderer.getRenderTarget()
    const previousAutoClear = renderer.autoClear
    const previousBackground = scene.background
    const previousOverride = scene.overrideMaterial
    const previousMask = camera.layers.mask
    const previousShadowAuto = renderer.shadowMap.autoUpdate
    const previousClearAlpha = renderer.getClearAlpha()
    renderer.getClearColor(this.clearColor)
    const hide = options.hide ?? null
    const hideWasVisible = hide?.visible

    try {
      const drawingSize = renderer.getDrawingBufferSize(this.size)
      const width = Math.max(1, Math.floor(drawingSize.x))
      const height = Math.max(1, Math.floor(drawingSize.y))
      const targetWidth = this.target.width
      const targetHeight = this.target.height
      if (targetWidth !== width || targetHeight !== height) this.target.setSize(width, height)

      if (hide) hide.visible = false
      scene.background = null
      scene.overrideMaterial = this.overrideMaterial
      camera.layers.set(0)
      renderer.shadowMap.autoUpdate = false

      const planes = options.planes.length > 0 ? [...options.planes] : null
      const wasClipping = this.overrideMaterial.clippingPlanes !== null
      if (wasClipping !== (planes !== null)) this.overrideMaterial.needsUpdate = true
      this.overrideMaterial.clippingPlanes = planes

      renderer.setRenderTarget(this.target)
      renderer.setClearColor(0x000000, 0)
      renderer.autoClear = true
      renderer.render(scene, camera)

      renderer.setRenderTarget(previousTarget)
      const uniforms = this.quadMaterial.uniforms as unknown as EdgeUniforms
      uniforms.normalTexture.value = this.target.texture
      uniforms.depthTexture.value = this.target.depthTexture
      uniforms.viewport.value.set(width, height)
      uniforms.edgeTint.value.set(options.color)
      uniforms.nearClip.value = camera.near
      uniforms.farClip.value = camera.far
      uniforms.orthoMode.value = 0 // viewer cameras are perspective
      uniforms.lineScale.value = Math.max(1, renderer.getPixelRatio())

      renderer.autoClear = false
      renderer.render(this.postScene, this.postCamera)
    } finally {
      renderer.setRenderTarget(previousTarget)
      renderer.autoClear = previousAutoClear
      renderer.shadowMap.autoUpdate = previousShadowAuto
      renderer.setClearColor(this.clearColor, previousClearAlpha)
      scene.background = previousBackground
      scene.overrideMaterial = previousOverride
      camera.layers.mask = previousMask
      if (hide) hide.visible = hideWasVisible ?? true
    }
  }

  /** Release render targets, materials and geometry. Idempotent. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.target.depthTexture?.dispose()
    this.target.dispose()
    this.overrideMaterial.dispose()
    this.quadGeometry.dispose()
    this.quadMaterial.dispose()
    this.postScene.remove(this.quad)
  }
}

/**
 * Embedr-style screen-space edge pass for Solid / Glass / Wireframe.
 *
 * `EdgesGeometry` only finds hard creases and open boundaries; a smooth cylinder
 * or filleted shell has no such edges, so its silhouette needs a screen-space
 * pass. This mirrors Embedr's MechanicalViewport: render the model into an
 * offscreen target with a normal override material and a depth texture, then
 * composite edges wherever neighbouring pixels differ in view depth or normal.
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
  type WebGLRenderer,
} from 'three'

export interface ScreenEdgePassOptions {
  /** CSS colour of the edge lines (Embedr uses `#1d2229` / `#2b3038`). */
  readonly color: string
  /** Active section planes; the normal/depth pass is clipped by them too. */
  readonly planes: readonly Plane[]
  /** Helper scene object excluded from the normal/depth pass (the ground grid). */
  readonly hide?: Object3D | null
}

/** Colour Embedr uses for Solid and Glass feature edges. */
export const SOLID_EDGE_COLOR = '#1d2229'
/** Colour Embedr uses for Wireframe / Outline edges in the light theme. */
export const LIGHT_WIRE_EDGE_COLOR = '#2b3038'
/** Colour Embedr uses for Wireframe / Outline edges in the dark theme. */
export const DARK_WIRE_EDGE_COLOR = '#d4dae4'

const EDGE_FRAGMENT = /* glsl */`
  #include <packing>
  uniform sampler2D normalBuffer;
  uniform sampler2D depthBuffer;
  uniform vec2 resolution;
  uniform vec3 lineColor;
  uniform float cameraNear;
  uniform float cameraFar;
  uniform float orthographic;
  uniform float thickness;
  varying vec2 vUv;

  float viewDepth(vec2 uv) {
    float depth = texture2D(depthBuffer, uv).x;
    if (depth >= 1.0) return 1e9;
    float z = orthographic > 0.5
      ? orthographicDepthToViewZ(depth, cameraNear, cameraFar)
      : perspectiveDepthToViewZ(depth, cameraNear, cameraFar);
    return -z;
  }

  void main() {
    vec2 texel = thickness / resolution;
    float center = viewDepth(vUv);
    vec3 normal = texture2D(normalBuffer, vUv).xyz;
    float edge = 0.0;

    for (int i = 0; i < 4; i++) {
      vec2 offset = i == 0 ? vec2(texel.x, 0.0)
        : i == 1 ? vec2(-texel.x, 0.0)
        : i == 2 ? vec2(0.0, texel.y)
        : vec2(0.0, -texel.y);
      float depth = viewDepth(vUv + offset);
      vec3 other = texture2D(normalBuffer, vUv + offset).xyz;
      float near = min(center, depth);
      float depthJump = step(0.012 * near + 1e-6, abs(depth - center));
      if (center > 1e8 && depth > 1e8) depthJump = 0.0;
      float normalJump = smoothstep(0.35, 0.6, length(other - normal));
      edge = max(edge, max(depthJump, normalJump));
    }

    if (edge < 0.05) discard;
    gl_FragColor = vec4(lineColor, edge * 0.9);
    #include <colorspace_fragment>
  }
`

const EDGE_VERTEX = /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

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
        normalBuffer: { value: null },
        depthBuffer: { value: null },
        resolution: { value: new Vector2(1, 1) },
        lineColor: { value: new Color(SOLID_EDGE_COLOR) },
        cameraNear: { value: 0.1 },
        cameraFar: { value: 100 },
        orthographic: { value: 0 },
        thickness: { value: 1 },
      },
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
      const uniforms = this.quadMaterial.uniforms
      if (uniforms.normalBuffer !== undefined) uniforms.normalBuffer.value = this.target.texture
      if (uniforms.depthBuffer !== undefined) uniforms.depthBuffer.value = this.target.depthTexture
      if (uniforms.resolution !== undefined) (uniforms.resolution.value as Vector2).set(width, height)
      if (uniforms.lineColor !== undefined) (uniforms.lineColor.value as Color).set(options.color)
      if (uniforms.cameraNear !== undefined) uniforms.cameraNear.value = camera.near
      if (uniforms.cameraFar !== undefined) uniforms.cameraFar.value = camera.far
      if (uniforms.orthographic !== undefined) uniforms.orthographic.value = 0 // viewer cameras are perspective
      if (uniforms.thickness !== undefined) uniforms.thickness.value = Math.max(1, renderer.getPixelRatio())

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
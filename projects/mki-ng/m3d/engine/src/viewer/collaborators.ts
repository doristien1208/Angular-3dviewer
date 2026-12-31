import {
  AmbientLight,
  DirectionalLight,
  type Material,
  type Object3D,
  type PerspectiveCamera,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from 'three';
import type { CameraSettings } from './camera-math';
import { INITIAL_MODEL_METRICS, measureModel, type ModelMetrics } from './model-measure';

/*
 * The viewer drives lighting and post-processing through these two interfaces. The simple
 * implementations below keep the viewer usable until the full light rig and render pipeline
 * exist; the interfaces may still change with them.
 */

/** The part of the renderer the viewer and its collaborators rely on. */
export type ViewerRenderer = Pick<
  WebGLRenderer,
  | 'domElement'
  | 'shadowMap'
  | 'capabilities'
  | 'outputColorSpace'
  | 'setSize'
  | 'getSize'
  | 'setPixelRatio'
  | 'getPixelRatio'
  | 'getDrawingBufferSize'
  | 'getRenderTarget'
  | 'setRenderTarget'
  | 'autoClear'
  | 'getClearColor'
  | 'getClearAlpha'
  | 'setClearColor'
  | 'clear'
  | 'getScissor'
  | 'getScissorTest'
  | 'setScissor'
  | 'setScissorTest'
  | 'render'
  | 'forceContextLoss'
  | 'dispose'
>;

export interface LightRig {
  /** Adds the rig to the scene. A rig that draws into buffers of its own also needs the renderer. */
  attach(scene: Scene, renderer?: ViewerRenderer): void;
  /** Measures the model and moves lights and ground to fit it. */
  alignToModel(root: Object3D): ModelMetrics;
  beginAccumulation(): void;
  endAccumulation(): void;
  /** Puts the key light back on its base position before an interactive frame. */
  resetJitter(): void;
  invalidateContactShadows(): void;
  /** Called before every drawn frame; `hidden` lists objects to keep out of shadow captures. */
  prepareFrame(hidden: readonly Object3D[]): void;
  dispose(): void;
}

export interface RenderPipeline {
  init(renderer: ViewerRenderer, scene: Scene, camera: PerspectiveCamera): void;
  setSize(width: number, height: number): void;
  readonly accumulationEnabled: boolean;
  /** Milliseconds of stillness before accumulation starts. */
  readonly idleDelayMs: number;
  readonly converged: boolean;
  readonly shadowSoftness: number;
  resetAccumulation(): void;
  setFocusDepth(depth: number): void;
  setModelRadius(radius: number): void;
  setCameraSettings(settings: Readonly<CameraSettings>): void;
  renderInteractive(): void;
  renderAccumulationSample(): void;
  replayFrozen(): void;
  dispose(): void;
}

/**
 * What the material engine tells the render pipeline, which keeps its own adjustments on every
 * material in step.
 */
export interface MaterialHandOff {
  /** New materials were put on a part or a subtree. */
  materialMounted(target: Object3D): void;
  /** The numbers of a material were written in place; they are raw, without any adjustment. */
  materialRewritten(material: Material): void;
  /** Textures were put on a material; its numbers are as they were. */
  texturesChanged(material: Material): void;
  /** The material is about to be freed. */
  materialReleased(material: Material): void;
}

/** What the viewer hands to its lighting when the scene exists. */
export interface LightingContext {
  renderer: ViewerRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  /** Asks for the scene to be drawn again. */
  requestRender(): void;
  /** Marks the shadow map for a redraw with the next drawn frame. */
  invalidateShadows(): void;
}

/**
 * Lighting and rendering as one unit. It owns a rig and a pipeline, which the viewer drives frame
 * by frame, and is told when the scene exists and when a model arrives or leaves.
 */
export interface ViewerLighting {
  readonly rig: LightRig;
  readonly pipeline: RenderPipeline;
  /** Where material changes are reported, when the lighting adjusts materials. */
  readonly surface?: MaterialHandOff;
  init(context: LightingContext): void;
  /** The model is in the scene. Returns its measurements. */
  modelReady(root: Object3D): ModelMetrics;
  modelRemoved(): void;
  /** The graphics context was lost and has come back. */
  contextRestored?(): void;
  dispose(): void;
}

/** One ambient light and one directional light. */
export class BasicLightRig implements LightRig {
  private readonly ambient = new AmbientLight(0xffffff, 1.1);
  private readonly key = new DirectionalLight(0xffffff, 2.4);
  private scene: Scene | null = null;
  private metrics: ModelMetrics = INITIAL_MODEL_METRICS;

  constructor() {
    // About 50 degrees of azimuth away from the load pose, so shapes read as three-dimensional.
    this.key.position.set(-1.7, 8, -9.8);
  }

  attach(scene: Scene): void {
    this.scene = scene;
    scene.add(this.ambient, this.key);
  }

  alignToModel(root: Object3D): ModelMetrics {
    this.metrics = measureModel(root, this.metrics);
    return this.metrics;
  }

  beginAccumulation(): void {}
  endAccumulation(): void {}
  resetJitter(): void {}
  invalidateContactShadows(): void {}
  prepareFrame(): void {}

  dispose(): void {
    this.scene?.remove(this.ambient, this.key);
    this.ambient.dispose();
    this.key.dispose();
    this.scene = null;
  }
}

/** Draws the scene directly: no post-processing and no accumulation. */
export class BasicRenderPipeline implements RenderPipeline {
  readonly accumulationEnabled = false;
  readonly idleDelayMs = 180;
  readonly converged = true;
  readonly shadowSoftness = 0;

  private renderer: ViewerRenderer | null = null;
  private scene: Scene | null = null;
  private camera: PerspectiveCamera | null = null;

  /** `devicePixelRatio` is read once; the quality cap keeps the ratio at 1 or below. */
  constructor(private readonly devicePixelRatio = globalThis.devicePixelRatio ?? 1) {}

  init(renderer: ViewerRenderer, scene: Scene, camera: PerspectiveCamera): void {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    renderer.setPixelRatio(Math.min(this.devicePixelRatio, 1));
  }

  setSize(): void {}
  resetAccumulation(): void {}
  setFocusDepth(): void {}
  setModelRadius(): void {}
  setCameraSettings(): void {}

  renderInteractive(): void {
    if (this.renderer && this.scene && this.camera) this.renderer.render(this.scene, this.camera);
  }

  renderAccumulationSample(): void {
    this.renderInteractive();
  }

  replayFrozen(): void {
    this.renderInteractive();
  }

  dispose(): void {
    this.renderer = this.scene = this.camera = null;
  }
}

/** What the viewer gives the material engine once the scene exists. */
export interface MaterialViewLink {
  /** Where material changes are reported; `null` when nothing adjusts materials. */
  surface: MaterialHandOff | null;
  /** The look of a part changed: shadows are drawn again, then the frame. */
  appearanceChanged(): void;
  /** A material being edited changed in a way that leaves shadows as they are: only a redraw. */
  previewChanged(): void;
}

/** The material engine as the viewer sees it. Every member is optional. */
export interface MaterialEngineHooks {
  /** The scene exists. Called once per view, before any model is registered. */
  attachView?(link: MaterialViewLink): void;
  /** The view is going away. */
  detachView?(): void;
  registerModel?(root: Object3D, info: { unitCm: number }): void;
  /** The model is about to be released. Called before its resources are freed. */
  sceneWillUnload?(): void;
  /**
   * Takes back a texture of a model that is being released. Returns true when the texture was
   * the engine's; the viewer frees every other texture itself.
   */
  releaseTexture?(texture: Texture): boolean;
  /** Receives the renderer's maximum anisotropy once, right after the renderer is created. */
  setMaxAnisotropy?(value: number): void;
  /** Whether a material is still loading. While it is, the active part cannot change. */
  isLoading?(): boolean;
  /** Whether an editor asked that the active part stays as it is, for example while it saves. */
  isEditLocked?(): boolean;
  /** Whether the material edit in progress may be left. Used when the host gives no hook of its own. */
  confirmLeave?(): boolean | Promise<boolean>;
  /** Shows a message to the user. Used when the host gives no hook of its own. */
  notifyUser?(message: { tone: 'success' | 'error' | 'warning' | 'info'; text: string; code?: string }): void;
}

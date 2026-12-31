import {
  Color,
  GridHelper,
  PCFSoftShadowMap,
  PerspectiveCamera,
  Raycaster,
  Scene,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Mesh,
  type Object3D,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  cloneCameraSettings,
  loadPosePosition,
  mergeCameraSettings,
  millimetersPerWorldUnit,
  verticalFovDeg,
  viewPresetOffset,
  worldCenterDepth,
  type CameraSettings,
  type CameraSettingsPatch,
} from './camera-math';
import {
  BasicLightRig,
  BasicRenderPipeline,
  type LightRig,
  type ViewerLighting,
  type MaterialEngineHooks,
  type RenderPipeline,
  type ViewerRenderer,
} from './collaborators';
import { resolveViewerConfig, type ViewerConfig } from './config';
import { StudioLighting, type StudioLightingOptions } from '../lighting/studio-lighting';
import { createLoopState, decideFrame, type FrameAction, type LoopState } from './frame-decision';
import { decideFormat } from './model-format';
import { createDefaultModelLoaders, resolveUnitCm, type ModelLoaderRegistry } from './model-loaders';
import { applyModelTransform, type ModelMetrics } from './model-measure';
import {
  assignPartKeys,
  BASE_VISIBLE_FIELD,
  collectParts,
  disposeModel,
  getPartKey,
  INTERACTIVE_FIELD,
  nameUnnamedParts,
  prepareParts,
} from './model-prepare';
import {
  acquireModelBytes,
  isAbortError,
  isObject3D,
  ModelLoadError,
  progressPercent,
  toModelDescriptor,
  type DownloadProgress,
  type ModelDescriptor,
  type ModelSource,
} from './model-source';
import { OutlineRenderer, type OutlineLayer } from './outline-renderer';
import { ensureBoundsTrees, isWorldVisible, pickPart, pointerToNdc } from './picking';
import { createThrottle, type Throttle, type TimerApi } from './throttle';
import { FEATURE_MATERIAL, FEATURE_PART_INFO, PanelStateStore, type PanelState } from '../selection/panel-state';
import { SelectionStore } from '../selection/selection-store';
import {
  deriveViewSelection,
  isHideEffective,
  outlineKinds,
  partVisibility,
  sameViewSelection,
  type OutlineKind,
  type ViewSelection,
} from '../selection/view-selection';

/** What the viewer exposes about itself. A new object is published on every change. */
export interface ViewerState {
  hasModel: boolean;
  loading: boolean;
  /** Load progress, 0 to 100. */
  progress: number;
  gridVisible: boolean;
  cameraSettings: CameraSettings;
  /** Distance of the world origin along the view direction, in world units. */
  worldCenterDepth: number;
  /** Centimeters per model unit of the current model; `null` without a model. */
  unitCm: number | null;
  /** Scale applied to the current model at load; `null` without a model. */
  scaleFactor: number | null;
  millimetersPerUnit: number;
  /** Whether parts outside the selection are hidden while something is selected. */
  hideUnselected: boolean;
}

/** What the 3D view shows as selected. */
export interface SelectionChange {
  activeKey: string | null;
  selectedKeys: string[];
}

/** A message for the user. The viewer hands it over and draws nothing itself. */
export interface ViewerNotice {
  level: 'info';
  code: 'material-loading';
  message: string;
}

export interface ViewerHooks {
  /** Asks whether the material edit in progress may be left. Absent means it may. */
  confirmLeaveEdit?: () => boolean | Promise<boolean>;
  /** Shows a message to the user. */
  notify?: (notice: ViewerNotice) => void;
}

export interface ModelLoadedInfo {
  /** Part keys in traversal order. */
  partKeys: string[];
  unitCm: number;
  scaleFactor: number;
  millimetersPerUnit: number;
}

export interface ViewerEventMap {
  stateChange: Readonly<ViewerState>;
  loadProgress: DownloadProgress;
  loadComplete: ModelLoadedInfo;
  loadError: ModelLoadError;
  selectionChange: SelectionChange;
  /** Keys of the parts that are not shown, sent only when the set changes. */
  hiddenPartsChange: string[];
  notice: ViewerNotice;
}

export interface ModelLoadOptions {
  /** Centimeters per model unit for this load; wins over what the source declares. */
  unitCm?: number | null;
}

export interface ViewerCoreOptions {
  config?: Partial<ViewerConfig> | null;
  loaders?: ModelLoaderRegistry;
  /**
   * Lighting and rendering. Absent: the viewer creates the studio lighting. `null`: a plain
   * stand-in with two lights and no post-processing, also used when `lightRig` or `pipeline` is given.
   */
  lighting?: ViewerLighting | null;
  /** Options for the studio lighting the viewer creates itself. */
  lightingOptions?: StudioLightingOptions;
  lightRig?: LightRig;
  pipeline?: RenderPipeline;
  materialEngine?: MaterialEngineHooks;
  /** Replaces the WebGL renderer, for environments without WebGL. */
  createRenderer?: () => ViewerRenderer;
  requestFrame?: (callback: () => void) => number;
  cancelFrame?: (handle: number) => void;
  now?: () => number;
  fetch?: typeof fetch;
  /** Selection shared with panels. The viewer creates its own when absent. */
  selection?: SelectionStore;
  /** Panel state shared with the host. The viewer creates its own when absent. */
  panels?: PanelStateStore;
  hooks?: ViewerHooks;
  outline?: OutlineLayer;
  timers?: TimerApi;
  /** Runs work when the browser is idle; `null` turns idle scheduling off. */
  requestIdle?: ((callback: () => void) => unknown) | null;
  cancelIdle?: (handle: unknown) => void;
}

function defaultRequestIdle(): ((callback: () => void) => unknown) | null {
  return typeof requestIdleCallback === 'function' ? (callback) => requestIdleCallback(callback) : null;
}

function defaultCancelIdle(handle: unknown): void {
  if (typeof cancelIdleCallback === 'function') cancelIdleCallback(handle as number);
}

const NO_SELECTION: ViewSelection = { activeKey: null, keys: new Set<string>() };

type Listener<K extends keyof ViewerEventMap> = (payload: ViewerEventMap[K]) => void;

/**
 * The 3D view without any UI framework: scene, camera, orbit controls, render-on-demand loop and
 * model loading. Create it once its container element is in the document, call `init`, and call
 * `dispose` when the view goes away.
 */
export class ViewerCore {
  readonly config: ViewerConfig;
  readonly loaders: ModelLoaderRegistry;
  /** The selection the view and the panels share (VW-14). */
  readonly selection: SelectionStore;
  readonly panels: PanelStateStore;

  /** Lighting and rendering as one unit; `null` when the plain stand-ins are in use. */
  readonly lighting: ViewerLighting | null;
  private readonly rig: LightRig;
  private readonly pipeline: RenderPipeline;
  private readonly materialEngine: MaterialEngineHooks;
  private readonly createRenderer: () => ViewerRenderer;
  private readonly requestFrame: (callback: () => void) => number;
  private readonly cancelFrame: (handle: number) => void;
  private readonly now: () => number;
  private readonly fetchFn: typeof fetch | undefined;
  private readonly hooks: ViewerHooks;
  private readonly outline: OutlineLayer;
  private readonly requestIdle: ((callback: () => void) => unknown) | null;
  private readonly cancelIdle: (handle: unknown) => void;
  private readonly hoverThrottle: Throttle<{ x: number; y: number }>;
  private readonly raycaster = new Raycaster();
  private readonly ndcScratch = new Vector2();
  private readonly unsubscribe: (() => void)[] = [];

  private readonly loop: LoopState = createLoopState();
  private readonly listeners = new Map<keyof ViewerEventMap, Set<Listener<never>>>();
  private readonly sizeScratch = new Vector2();
  private readonly positionScratch = new Vector3();
  private readonly directionScratch = new Vector3();

  private currentState: ViewerState;
  private sceneRef: Scene | null = null;
  private cameraRef: PerspectiveCamera | null = null;
  private rendererRef: ViewerRenderer | null = null;
  private controlsRef: OrbitControls | null = null;
  private grid: GridHelper | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private modelRoot: Object3D | null = null;
  /** Root transform of the current model as it was handed over, before scaling and centering. */
  private modelBase: { position: Vector3; scale: Vector3 } | null = null;
  private partIndex = new Map<string, Mesh>();

  private initialized = false;
  private destroyed = false;
  private frameHandle: number | null = null;
  private drawn = 0;
  private pending: { source: ModelSource | null; options: ModelLoadOptions } | null = null;
  private loadSequence = 0;
  private activeLoad: AbortController | null = null;

  private viewSelectionRef: ViewSelection = NO_SELECTION;
  private hoverPart: Mesh | null = null;
  /** Pointers that are down on the canvas now. */
  private readonly pressedPointers = new Set<number>();
  /** Where the primary button of the primary pointer went down. */
  private press: { id: number; x: number; y: number } | null = null;
  private hiddenKeys: string[] = [];
  private hideSuspended = false;
  private contextLost = false;
  private boundsReady = false;
  private idleHandle: unknown = null;

  constructor(
    private readonly container: HTMLElement,
    options: ViewerCoreOptions = {},
  ) {
    this.config = resolveViewerConfig(options.config);
    this.loaders = options.loaders ?? createDefaultModelLoaders();
    this.lighting =
      options.lighting !== undefined
        ? options.lighting
        : options.lightRig || options.pipeline
          ? null
          : new StudioLighting(options.lightingOptions);
    this.rig = this.lighting?.rig ?? options.lightRig ?? new BasicLightRig();
    this.pipeline = this.lighting?.pipeline ?? options.pipeline ?? new BasicRenderPipeline();
    this.materialEngine = options.materialEngine ?? {};
    this.createRenderer =
      options.createRenderer ??
      (() => new WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false }));
    this.requestFrame = options.requestFrame ?? ((callback) => requestAnimationFrame(callback));
    this.cancelFrame = options.cancelFrame ?? ((handle) => cancelAnimationFrame(handle));
    this.now = options.now ?? (() => performance.now());
    this.fetchFn = options.fetch;
    this.hooks = options.hooks ?? {};
    this.panels = options.panels ?? new PanelStateStore();
    this.selection = options.selection ?? this.createSelection();
    this.outline =
      options.outline ?? new OutlineRenderer({ colors: this.config.outlineColors, widthPx: this.config.outlineWidthPx });
    this.requestIdle = options.requestIdle !== undefined ? options.requestIdle : defaultRequestIdle();
    this.cancelIdle = options.cancelIdle ?? defaultCancelIdle;
    this.hoverThrottle = createThrottle(
      this.config.hoverThrottleMs,
      (point) => this.processHover(point.x, point.y),
      options.timers,
    );
    this.currentState = {
      hasModel: false,
      loading: false,
      progress: 0,
      gridVisible: this.config.gridShownInitially,
      cameraSettings: cloneCameraSettings(this.config.cameraDefaults),
      worldCenterDepth: 0,
      unitCm: null,
      scaleFactor: null,
      millimetersPerUnit: this.config.millimetersPerUnit,
      hideUnselected: this.config.hideUnselectedInitially,
    };
    // Selection and panel changes are followed from the start; without a scene or a model there
    // is simply nothing to update yet (VW-19).
    this.viewSelectionRef = deriveViewSelection(this.panels.state.runningFeature, this.selection.state);
    this.unsubscribe.push(
      this.selection.subscribe(() => this.syncViewSelection()),
      this.panels.subscribe((state, previous) => this.onPanelsChanged(state, previous)),
    );
  }

  // ---------------------------------------------------------------------------------------------
  // Public surface

  get state(): Readonly<ViewerState> {
    return this.currentState;
  }

  get scene(): Scene | null {
    return this.sceneRef;
  }

  get camera(): PerspectiveCamera | null {
    return this.cameraRef;
  }

  get renderer(): ViewerRenderer | null {
    return this.rendererRef;
  }

  get controls(): OrbitControls | null {
    return this.controlsRef;
  }

  /** Root of the model in the scene, or `null`. */
  get model(): Object3D | null {
    return this.modelRoot;
  }

  get partKeys(): string[] {
    return [...this.partIndex.keys()];
  }

  /** Frames drawn so far. Stays constant while nothing changes. */
  get drawCount(): number {
    return this.drawn;
  }

  get isInitialized(): boolean {
    return this.initialized;
  }

  getPart(partKey: string): Mesh | null {
    return this.partIndex.get(partKey) ?? null;
  }

  /** What the view shows as selected, given the feature in effect (VW-150). */
  get viewSelection(): ViewSelection {
    return this.viewSelectionRef;
  }

  /** Key of the part under the mouse, or `null`. */
  get hoverPartKey(): string | null {
    return this.hoverPart ? getPartKey(this.hoverPart) : null;
  }

  /** Keys of the parts that are not shown now (VW-199). */
  get hiddenPartKeys(): string[] {
    return [...this.hiddenKeys];
  }

  /** Whether a part can be clicked (VW-12, VW-13). */
  isPartInteractive(partKey: string): boolean {
    const part = this.partIndex.get(partKey);
    return part !== undefined && part.userData[INTERACTIVE_FIELD] !== false;
  }

  /**
   * Asks again which parts can be clicked. Call it when the data behind `partInteractiveCheck`
   * changes: at load time that data may not have been there yet (VW-93).
   */
  refreshPartFlags(): void {
    this.flagParts();
    this.updateCursor();
  }

  /** Hides every part outside the selection while something is selected (VW-190 to VW-193). */
  setHideUnselected(enabled: boolean): void {
    if (enabled === this.currentState.hideUnselected) return;
    this.setState({ hideUnselected: enabled });
    this.applyHideUnselected();
  }

  toggleHideUnselected(): void {
    this.setHideUnselected(!this.currentState.hideUnselected);
  }

  /** Shows every part again for the length of a capture, without touching the switch (VW-191). */
  suspendHideUnselected(suspended: boolean): void {
    if (suspended === this.hideSuspended) return;
    this.hideSuspended = suspended;
    this.applyHideUnselected();
  }

  on<K extends keyof ViewerEventMap>(type: K, listener: Listener<K>): () => void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(listener as Listener<never>);
    return () => void set.delete(listener as Listener<never>);
  }

  /**
   * Builds the scene and starts the loop (VW-17). Does nothing outside a browser (VW-16).
   *
   * @throws when no WebGL context can be created.
   */
  init(): void {
    if (this.initialized || this.destroyed || typeof document === 'undefined') return;

    // 1. Container size. A hidden container reports 0; 1 keeps the aspect ratio valid until the
    //    first real size arrives.
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);

    // 2. Scene.
    const scene = (this.sceneRef = new Scene());
    scene.background = new Color(this.config.canvasBackground);

    // 3. Camera.
    const aspect = width / height;
    const camera = (this.cameraRef = new PerspectiveCamera(
      verticalFovDeg(this.currentState.cameraSettings, aspect),
      aspect,
      this.config.cameraNear,
      this.config.cameraFar,
    ));
    const start = this.config.cameraInitialPosition;
    camera.position.set(start.x, start.y, start.z);
    camera.lookAt(0, 0, 0);

    // 4. Renderer. Tone mapping, exposure and pixel ratio belong to the render pipeline.
    const renderer = (this.rendererRef = this.createRenderer());
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.setSize(width, height);
    this.container.appendChild(renderer.domElement);

    // 5. Hardware capabilities for the texture cache.
    this.materialEngine.setMaxAnisotropy?.(renderer.capabilities.getMaxAnisotropy());

    // 6. Lights. A lighting unit adds its own rig when it is initialized, further down.
    if (!this.lighting) this.rig.attach(scene, renderer);

    // 7. Grid.
    const grid = (this.grid = new GridHelper(
      this.config.gridSize,
      this.config.gridDivisions,
      this.config.gridAxisColor,
      this.config.gridLineColor,
    ));
    grid.position.y = this.config.gridInitialHeight;
    grid.visible = this.currentState.gridVisible;
    scene.add(grid);

    // 8. Orbit controls.
    const controls = (this.controlsRef = new OrbitControls(camera, renderer.domElement));
    controls.enableDamping = true;
    controls.dampingFactor = this.config.orbitDampingFactor;
    controls.screenSpacePanning = true;
    controls.addEventListener('start', this.onControlsStart);
    controls.addEventListener('change', this.onControlsChange);
    controls.addEventListener('end', this.onControlsEnd);

    // Hover and click. These are the only pointer listeners of the viewer itself.
    const canvas = renderer.domElement;
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointerup', this.onPointerUp);

    canvas.addEventListener('webglcontextlost', this.onContextLost);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);

    // 9. Render pipeline.
    if (this.lighting) {
      this.lighting.init({
        renderer,
        scene,
        camera,
        requestRender: () => this.requestRender(),
        invalidateShadows: () => {
          this.loop.shadowsDirty = true;
        },
      });
    } else {
      this.pipeline.init(renderer, scene, camera);
    }
    this.pipeline.setSize(width, height);
    this.pipeline.setCameraSettings(this.currentState.cameraSettings);

    // 10. Material engine: where it reports changes, and what the view does about them.
    this.materialEngine.attachView?.({
      surface: this.lighting?.surface ?? null,
      appearanceChanged: () => {
        this.loop.shadowsDirty = true;
        this.rig.invalidateContactShadows();
        this.requestRender();
      },
      previewChanged: () => this.requestRender(),
    });

    this.initialized = true;
    this.publishWorldCenterDepth();

    // 13. Loop. 14. Container size. 15. Tab visibility.
    this.loop.tabVisible = document.visibilityState !== 'hidden';
    this.startLoop();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.syncSize());
      this.resizeObserver.observe(this.container);
    }
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    // 17. A model source that arrived before the scene existed.
    const pending = this.pending;
    this.pending = null;
    if (pending && pending.source !== null) this.applySource(pending.source, pending.options);
  }

  /**
   * Sets the model to show; `null` clears it. Before `init` only the latest source is kept and it
   * is loaded once the scene exists (VW-18).
   */
  setModel(source: ModelSource | null | undefined, options: ModelLoadOptions = {}): void {
    if (this.destroyed) return;
    const value = source ?? null;
    if (!this.initialized) {
      this.pending = { source: value, options };
      return;
    }
    this.applySource(value, options);
  }

  /** Lets the host show progress before it has a model source to hand over (VW-07). */
  setLoading(loading: boolean, progress?: number): void {
    const patch: Partial<ViewerState> = { loading };
    if (progress !== undefined && Number.isFinite(progress)) {
      patch.progress = Math.min(100, Math.max(0, Math.round(progress)));
    }
    this.setState(patch);
  }

  toggleGrid(): void {
    const visible = !this.currentState.gridVisible;
    if (this.grid) this.grid.visible = visible;
    this.setState({ gridVisible: visible });
    this.requestRender();
  }

  /** Merges a partial lens update, clamps it and applies it to the camera (VW-219 to VW-224). */
  updateCameraSettings(patch: CameraSettingsPatch): void {
    const depth = this.cameraRef ? this.computeWorldCenterDepth() : this.currentState.worldCenterDepth;
    const next = mergeCameraSettings(this.currentState.cameraSettings, patch, depth, this.config.cameraFar);
    this.setState({ cameraSettings: next });
    const camera = this.cameraRef;
    if (!camera) return;
    camera.fov = verticalFovDeg(next, camera.aspect);
    camera.updateProjectionMatrix();
    this.pipeline.setCameraSettings(next);
    this.requestRender();
  }

  /**
   * Returns to the pose of the last model load, or to the initial pose when no model was loaded
   * yet (VW-214 to VW-218).
   */
  resetView(): void {
    const controls = this.controlsRef;
    if (!controls) return;
    this.clearInertia();
    // Restoring the saved state emits a change, which asks for a redraw.
    controls.reset();
    this.publishWorldCenterDepth();
  }

  /**
   * Moves the camera to one of the six view presets around the current orbit target (VW-208 to
   * VW-213). Unknown names are ignored.
   */
  setViewPreset(preset: string): void {
    const camera = this.cameraRef;
    const controls = this.controlsRef;
    if (!camera || !controls) return;
    const offset = viewPresetOffset(preset, this.config.viewPresetDistance, this.config.viewPresetPoleOffset);
    if (!offset) return;
    camera.position.set(controls.target.x + offset.x, controls.target.y + offset.y, controls.target.z + offset.z);
    camera.lookAt(controls.target);
    controls.update();
    this.requestRender();
  }

  /** Asks for the scene to be drawn again on the next frame. */
  requestRender(): void {
    this.loop.needsRender = true;
  }

  /** Re-reads the container size. Called automatically when the container resizes. */
  syncSize(): void {
    const camera = this.cameraRef;
    const renderer = this.rendererRef;
    if (!camera || !renderer || this.destroyed) return;
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (width === 0 || height === 0) return;
    const current = renderer.getSize(this.sizeScratch);
    if (current.x === width && current.y === height) return;
    camera.aspect = width / height;
    camera.fov = verticalFovDeg(this.currentState.cameraSettings, camera.aspect);
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    this.pipeline.setSize(width, height);
    this.requestRender();
  }

  /** Releases everything the viewer created (VW-340). Safe to call more than once. */
  dispose(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopLoop();
    this.cancelBoundsSchedule();
    this.abortActiveLoad();
    this.pending = null;

    const controls = this.controlsRef;
    controls?.removeEventListener('start', this.onControlsStart);
    controls?.removeEventListener('change', this.onControlsChange);
    controls?.removeEventListener('end', this.onControlsEnd);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibilityChange);

    this.hoverThrottle.cancel();
    for (const stop of this.unsubscribe.splice(0)) stop();
    // Stand-ins share the geometry of the parts, so they go before the model does.
    this.resetOutlineState();
    this.outline.dispose();
    const canvas = this.rendererRef?.domElement;
    if (canvas) {
      canvas.removeEventListener('pointermove', this.onPointerMove);
      canvas.removeEventListener('pointerleave', this.onPointerLeave);
      canvas.removeEventListener('pointerdown', this.onPointerDown);
      canvas.removeEventListener('pointerup', this.onPointerUp);
      canvas.removeEventListener('webglcontextlost', this.onContextLost);
      canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    }

    // The engine hears about the unload first, then the model goes (VW-341).
    if (this.initialized && !this.modelRoot) this.materialEngine.sceneWillUnload?.();
    this.removeModel();
    this.materialEngine.detachView?.();
    controls?.dispose();
    // After the model's resources, before the renderer: pipeline, rig, environment.
    if (this.lighting) {
      this.lighting.dispose();
    } else {
      this.pipeline.dispose();
      this.rig.dispose();
    }

    const renderer = this.rendererRef;
    if (renderer) {
      renderer.forceContextLoss();
      renderer.domElement.remove();
      renderer.dispose();
    }
    if (this.grid) {
      this.sceneRef?.remove(this.grid);
      this.grid.dispose();
    }
    this.sceneRef?.clear();

    this.grid = null;
    this.controlsRef = null;
    this.rendererRef = null;
    this.cameraRef = null;
    this.sceneRef = null;
    this.listeners.clear();
  }

  // ---------------------------------------------------------------------------------------------
  // State and events

  private setState(patch: Partial<ViewerState>): void {
    let changed = false;
    for (const key of Object.keys(patch) as (keyof ViewerState)[]) {
      if (patch[key] !== undefined && patch[key] !== this.currentState[key]) changed = true;
    }
    if (!changed) return;
    this.currentState = { ...this.currentState, ...patch };
    this.emit('stateChange', this.currentState);
  }

  private emit<K extends keyof ViewerEventMap>(type: K, payload: ViewerEventMap[K]): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const listener of [...set]) (listener as Listener<K>)(payload);
  }

  // ---------------------------------------------------------------------------------------------
  // Loop

  private startLoop(): void {
    if (this.frameHandle === null && !this.destroyed && this.loop.tabVisible) {
      this.frameHandle = this.requestFrame(this.tick);
    }
  }

  private stopLoop(): void {
    if (this.frameHandle !== null) this.cancelFrame(this.frameHandle);
    this.frameHandle = null;
  }

  private readonly tick = (): void => {
    this.frameHandle = null;
    if (this.destroyed || !this.initialized) return;
    // A hidden tab ends the loop; it restarts when the tab is shown again.
    if (!this.loop.tabVisible) return;
    // Damping only settles when the controls are updated every frame, drawn or not.
    this.controlsRef?.update();
    // Nothing can be drawn without a graphics context; pending work waits for it to return.
    if (this.contextLost) {
      this.frameHandle = this.requestFrame(this.tick);
      return;
    }
    this.performFrame(
      decideFrame(this.loop, {
        now: this.now(),
        accumulationEnabled: this.pipeline.accumulationEnabled,
        idleDelayMs: this.pipeline.idleDelayMs,
        converged: this.pipeline.converged,
      }),
    );
    this.frameHandle = this.requestFrame(this.tick);
  };

  private performFrame(action: FrameAction): void {
    switch (action) {
      case 'stop':
      case 'idle':
        // Nothing drawn: a pending overlay update stays pending.
        return;
      case 'interactive':
        this.loop.needsRender = false;
        this.loop.lastInteractionTime = this.now();
        if (this.loop.accumulating) {
          this.loop.accumulating = false;
          this.rig.endAccumulation();
          // The key light returns from its jittered position.
          this.loop.shadowsDirty = true;
        }
        this.pipeline.resetAccumulation();
        this.drawInteractive();
        return;
      case 'overlay':
        this.drawInteractive();
        return;
      case 'beginAccumulation':
        this.loop.accumulating = true;
        this.rig.beginAccumulation();
        this.drawSample();
        return;
      case 'accumulate':
        this.drawSample();
        return;
      case 'replay':
        this.pipeline.replayFrozen();
        this.afterDraw();
        return;
    }
  }

  private beforeDraw(): void {
    const renderer = this.rendererRef;
    if (renderer && this.loop.shadowsDirty) {
      this.loop.shadowsDirty = false;
      renderer.shadowMap.needsUpdate = true;
    }
    this.rig.prepareFrame(this.grid ? [this.grid] : []);
    this.pipeline.setFocusDepth(this.computeWorldCenterDepth());
  }

  private drawInteractive(): void {
    this.rig.resetJitter();
    this.beforeDraw();
    this.pipeline.renderInteractive();
    this.afterDraw();
  }

  private drawSample(): void {
    this.beforeDraw();
    // Every sample has its own light position when shadows are soft.
    if (this.rendererRef && this.pipeline.shadowSoftness > 0) this.rendererRef.shadowMap.needsUpdate = true;
    this.pipeline.renderAccumulationSample();
    this.afterDraw();
  }

  private afterDraw(): void {
    this.drawn++;
    this.loop.overlayDirty = false;
    // The outline goes on top of the finished frame, straight onto the screen (VW-64).
    const renderer = this.rendererRef;
    const camera = this.cameraRef;
    if (renderer && camera && this.outline.targetCount > 0) this.outline.render(renderer, camera);
  }

  private readonly onControlsStart = (): void => {
    this.loop.pointerActive = true;
  };

  private readonly onControlsChange = (): void => {
    this.loop.needsRender = true;
  };

  private readonly onControlsEnd = (): void => {
    this.loop.pointerActive = false;
    this.loop.needsRender = true;
    this.publishWorldCenterDepth();
  };

  /** Keeps the browser from giving up on the context, so that it can come back. */
  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    this.contextLost = true;
  };

  private readonly onContextRestored = (): void => {
    this.contextLost = false;
    this.lighting?.contextRestored?.();
    this.outline.invalidate();
    this.loop.shadowsDirty = true;
    this.rig.invalidateContactShadows();
    this.requestRender();
  };

  private readonly onVisibilityChange = (): void => {
    const visible = document.visibilityState !== 'hidden';
    this.loop.tabVisible = visible;
    if (!visible) {
      this.stopLoop();
      return;
    }
    this.loop.needsRender = true;
    this.startLoop();
  };

  // ---------------------------------------------------------------------------------------------
  // Camera

  private computeWorldCenterDepth(): number {
    const camera = this.cameraRef;
    if (!camera) return this.currentState.worldCenterDepth;
    camera.updateMatrixWorld();
    return worldCenterDepth(
      camera.getWorldPosition(this.positionScratch),
      camera.getWorldDirection(this.directionScratch),
    );
  }

  private publishWorldCenterDepth(): void {
    this.setState({ worldCenterDepth: this.computeWorldCenterDepth() });
  }

  /** Drops the inertia left from a drag, so the next pose is exact (VW-215). */
  private clearInertia(): void {
    const controls = this.controlsRef;
    if (!controls) return;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = true;
  }

  /** Puts the camera on the load pose and stores it as the state a view reset returns to. */
  private applyLoadPose(): void {
    const camera = this.cameraRef;
    const controls = this.controlsRef;
    if (!camera || !controls) return;
    this.clearInertia();
    const pose = loadPosePosition(this.config.loadPoseRadius, this.config.loadPoseAzimuthDeg, this.config.loadPoseHeight);
    controls.target.set(0, 0, 0);
    camera.position.set(pose.x, pose.y, pose.z);
    camera.lookAt(controls.target);
    controls.update();
    controls.saveState();
    this.publishWorldCenterDepth();
  }

  // ---------------------------------------------------------------------------------------------
  // Model

  private applySource(source: ModelSource | null, options: ModelLoadOptions): void {
    if (source === null) {
      // A source cleared while its load is still running: stop that load.
      if (this.abortActiveLoad()) this.setState({ loading: false, progress: 0 });
      if (this.modelRoot) this.clearModel();
      return;
    }
    this.abortActiveLoad();
    const sequence = ++this.loadSequence;
    const controller = (this.activeLoad = new AbortController());
    this.setState({ loading: true, progress: 0 });
    void this.runLoad(sequence, toModelDescriptor(source), options, controller);
  }

  /** Stops the load in progress, if any. Its result is discarded when it still arrives. */
  private abortActiveLoad(): boolean {
    const active = this.activeLoad;
    if (!active) return false;
    this.activeLoad = null;
    this.loadSequence++;
    active.abort();
    return true;
  }

  private isStale(sequence: number): boolean {
    return this.destroyed || sequence !== this.loadSequence;
  }

  private async runLoad(
    sequence: number,
    descriptor: ModelDescriptor,
    options: ModelLoadOptions,
    controller: AbortController,
  ): Promise<void> {
    try {
      let root: Object3D;
      let format: string | null = null;
      if (isObject3D(descriptor.src)) {
        root = descriptor.src;
      } else {
        const bytes = await acquireModelBytes(
          descriptor,
          controller.signal,
          (progress) => this.onDownloadProgress(sequence, progress),
          this.fetchFn,
        );
        if (this.isStale(sequence)) return;
        format = decideFormat({ explicit: descriptor.format, name: bytes.name, data: bytes.data }, (name) =>
          this.loaders.has(name),
        );
        const loader = format === null ? undefined : this.loaders.get(format);
        if (format === null || !loader) {
          throw new ModelLoadError('unsupported-format', 'The model format is not supported.');
        }
        try {
          root = await loader.load(bytes.data, { basePath: bytes.basePath, signal: controller.signal });
        } catch (error) {
          if (isAbortError(error)) throw error;
          throw new ModelLoadError('parse', `The ${format} model could not be read.`, error);
        }
      }
      // A load that was superseded, or finished after the viewer was destroyed, is released
      // without touching the scene.
      if (this.isStale(sequence)) {
        if (root !== this.modelRoot) disposeModel(root);
        return;
      }
      this.activeLoad = null;
      this.installModel(root, format, descriptor, options);
    } catch (error) {
      if (this.isStale(sequence) || isAbortError(error)) return;
      this.activeLoad = null;
      this.setState({ loading: false });
      this.emit(
        'loadError',
        error instanceof ModelLoadError ? error : new ModelLoadError('parse', 'The model could not be loaded.', error),
      );
    }
  }

  private onDownloadProgress(sequence: number, progress: DownloadProgress): void {
    if (this.isStale(sequence)) return;
    const percent = progressPercent(progress);
    if (percent !== null) this.setState({ progress: percent });
    this.emit('loadProgress', progress);
  }

  /** Puts a loaded model into the scene (VW-79). */
  private installModel(
    root: Object3D,
    format: string | null,
    descriptor: ModelDescriptor,
    options: ModelLoadOptions,
  ): void {
    const scene = this.sceneRef;
    if (!scene) return;

    // 1-2. The previous model leaves the scene and is released.
    if (root === this.modelRoot) {
      // The host handed over the object that is already shown: start again from the transform it
      // had, so that it is not scaled twice.
      scene.remove(root);
      if (this.modelBase) {
        root.position.copy(this.modelBase.position);
        root.scale.copy(this.modelBase.scale);
      }
      this.cancelBoundsSchedule();
      this.resetOutlineState();
      this.modelRoot = null;
    } else {
      this.removeModel();
    }
    root.removeFromParent();
    this.modelBase = { position: root.position.clone(), scale: root.scale.clone() };

    // 3. Length unit, scale and position.
    const unitCm = resolveUnitCm(options.unitCm, descriptor.unitCm, format, this.config.formatUnitCm, this.loaders);
    const scaleFactor = applyModelTransform(root, this.config);
    const millimetersPerUnit = millimetersPerWorldUnit(unitCm, scaleFactor);

    // 4. Camera.
    this.applyLoadPose();

    // 5-6. Part names, keys, materials, shadows, base visibility.
    const parts = collectParts(root);
    nameUnnamedParts(parts, this.config.unnamedPartPrefix);
    this.partIndex = assignPartKeys(parts, this.config.partKeyResolver);
    prepareParts(parts, this.config.keepModelMaterials);
    this.flagParts();

    // 7. Scene.
    scene.add(root);
    this.modelRoot = root;

    // Ray casting gets its acceleration structure when the browser is idle, not now (VW-109).
    this.scheduleBounds();

    // Selections of parts the new model does not have are dropped (VW-149). A material panel
    // whose part is gone closes (VW-323).
    const activeBefore = this.selection.state.activeKey;
    this.selection.setModelParts(this.partIndex.keys());
    if (activeBefore !== null && this.selection.state.activeKey === null) this.leaveMaterialEdit();
    this.applyHideUnselected();
    this.syncOutline();

    // 9-10. Public state and redraw.
    this.setState({ hasModel: true, loading: false, progress: 100, unitCm, scaleFactor, millimetersPerUnit });
    this.loop.shadowsDirty = true;
    this.requestRender();

    // 11. Material engine.
    this.materialEngine.registerModel?.(root, { unitCm });

    // 13-14. Lights and grid follow the model.
    let metrics: ModelMetrics;
    if (this.lighting) {
      metrics = this.lighting.modelReady(root);
    } else {
      metrics = this.rig.alignToModel(root);
      this.pipeline.setModelRadius(metrics.radius);
    }
    if (this.grid) this.grid.position.y = metrics.floorY + metrics.radius * this.config.gridLiftRatio;

    this.emit('loadComplete', { partKeys: this.partKeys, unitCm, scaleFactor, millimetersPerUnit });
  }

  private removeModel(): void {
    const root = this.modelRoot;
    if (!root) return;
    // While the model is still whole, the engine frees the materials it made.
    this.materialEngine.sceneWillUnload?.();
    this.cancelBoundsSchedule();
    // Outline stand-ins share the geometry that is about to be released (VW-188).
    this.resetOutlineState();
    this.sceneRef?.remove(root);
    // Textures that came out of the engine's cache go back to it (VW-345).
    disposeModel(root, (texture) => this.materialEngine.releaseTexture?.(texture) === true);
    this.modelRoot = null;
    this.modelBase = null;
  }

  /** Removes the model (VW-100). Camera, orbit target and grid stay as they are (VW-101). */
  private clearModel(): void {
    const activeBefore = this.selection.state.activeKey;
    this.removeModel();
    this.selection.clearModelParts();
    this.rig.invalidateContactShadows();
    this.lighting?.modelRemoved();
    this.setState({
      hasModel: false,
      loading: false,
      progress: 0,
      unitCm: null,
      scaleFactor: null,
      millimetersPerUnit: this.config.millimetersPerUnit,
      hideUnselected: false,
    });
    // The part being edited is gone, so its panel closes (VW-323).
    if (activeBefore !== null) this.leaveMaterialEdit();
    this.applyHideUnselected();
    this.syncOutline();
    this.loop.shadowsDirty = true;
    this.requestRender();
  }

  // ---------------------------------------------------------------------------------------------
  // Parts: flags and ray casting

  private createSelection(): SelectionStore {
    const store = new SelectionStore();
    store.isMaterialLocked = () =>
      this.materialEngine.isLoading?.() === true || this.materialEngine.isEditLocked?.() === true;
    return store;
  }

  private flagParts(): void {
    const check = this.config.partInteractiveCheck;
    for (const [key, part] of this.partIndex) part.userData[INTERACTIVE_FIELD] = check ? check(key) === true : true;
  }

  private scheduleBounds(): void {
    this.boundsReady = false;
    const root = this.modelRoot;
    if (!this.requestIdle || !root) return;
    this.idleHandle = this.requestIdle(() => {
      this.idleHandle = null;
      if (!this.destroyed && this.modelRoot === root) this.ensureBounds();
    });
  }

  private cancelBoundsSchedule(): void {
    if (this.idleHandle !== null) this.cancelIdle(this.idleHandle);
    this.idleHandle = null;
  }

  /** Builds the acceleration structures of the current model, once (VW-111, VW-112). */
  private ensureBounds(): void {
    if (this.boundsReady || !this.modelRoot) return;
    ensureBoundsTrees(this.modelRoot);
    this.boundsReady = true;
  }

  /** The visible part under a window position, or `null`. */
  private pick(clientX: number, clientY: number): Mesh | null {
    const root = this.modelRoot;
    const camera = this.cameraRef;
    const canvas = this.rendererRef?.domElement;
    if (!root || !camera || !canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    this.ensureBounds();
    return pickPart(this.raycaster, camera, pointerToNdc(clientX, clientY, rect, this.ndcScratch), root);
  }

  // ---------------------------------------------------------------------------------------------
  // Hover and click

  private readonly onPointerMove = (event: PointerEvent): void => {
    // Only a mouse hovers (VW-122).
    if (event.pointerType !== 'mouse') return;
    if (event.buttons === 0) this.pressedPointers.clear();
    if (!this.modelRoot || this.pressedPointers.size > 0) return;
    this.hoverThrottle.push({ x: event.clientX, y: event.clientY });
  };

  private readonly onPointerLeave = (): void => {
    this.hoverThrottle.cancel();
    this.setHover(null);
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.pressedPointers.add(event.pointerId);
    // Only the primary button of the primary pointer can become a click (VW-380).
    if (!event.isPrimary) return;
    this.press = event.button === 0 ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    this.pressedPointers.delete(event.pointerId);
    const press = this.press;
    if (!press || press.id !== event.pointerId) return;
    this.press = null;
    if (event.button !== 0) return;
    // A press that travelled is a drag of the camera, not a click (VW-125).
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) >= this.config.clickMoveThresholdPx) return;
    this.handleClick(event.clientX, event.clientY, event.shiftKey, event.ctrlKey || event.metaKey);
  };

  private processHover(clientX: number, clientY: number): void {
    if (this.destroyed || !this.modelRoot || this.pressedPointers.size > 0) return;
    this.setHover(this.pick(clientX, clientY));
  }

  private setHover(part: Mesh | null): void {
    if (part === this.hoverPart) return;
    this.hoverPart = part;
    this.updateCursor();
    this.syncOutline();
  }

  private updateCursor(): void {
    const canvas = this.rendererRef?.domElement;
    if (!canvas) return;
    const part = this.hoverPart;
    canvas.style.cursor = part && part.userData[INTERACTIVE_FIELD] !== false ? 'pointer' : '';
  }

  private isMaterialLocked(): boolean {
    return this.selection.isMaterialLocked();
  }

  /** The part that was being edited no longer exists: nothing of the edit stays (VW-323). */
  private leaveMaterialEdit(): void {
    this.selection.clearMaterial();
    this.selection.setTreeSelection(null);
    this.panels.hideMaterialPanel();
  }

  private notifyMaterialLoading(): void {
    const notice: ViewerNotice = { level: 'info', code: 'material-loading', message: this.config.materialLoadingMessage };
    // The host's own hook wins; without one the material engine shows the message.
    if (this.hooks.notify) this.hooks.notify(notice);
    else this.materialEngine.notifyUser?.({ tone: 'info', text: notice.message, code: notice.code });
    this.emit('notice', notice);
  }

  /** Runs `proceed` once the edit in progress may be left: the host decides, else the material engine. */
  private throughLeaveGate(proceed: () => void): void {
    const answer = this.hooks.confirmLeaveEdit
      ? this.hooks.confirmLeaveEdit()
      : (this.materialEngine.confirmLeave?.() ?? true);
    if (typeof answer === 'boolean') {
      if (answer) proceed();
      return;
    }
    void answer.then(
      (allowed) => {
        if (allowed && !this.destroyed) proceed();
      },
      () => undefined,
    );
  }

  /** What a click does depends on the feature in effect, not on which tab is expanded (VW-319). */
  private handleClick(clientX: number, clientY: number, shift: boolean, ctrlOrMeta: boolean): void {
    if (!this.modelRoot) return;
    const part = this.pick(clientX, clientY);
    const feature = this.panels.state.runningFeature;
    if (!part) {
      this.handleBlankClick(feature);
      return;
    }
    const key = getPartKey(part);
    if (key === null || part.userData[INTERACTIVE_FIELD] === false) return;
    if (feature === FEATURE_MATERIAL) {
      // Shift wins when both modifiers are held (VW-134).
      if (shift) {
        this.selection.add(key);
        this.afterMaterialPick(part, key);
      } else if (ctrlOrMeta) {
        this.selection.remove(key);
        this.afterMaterialPick(part, key);
      } else {
        this.switchActivePart(part, key);
      }
    } else if (feature === FEATURE_PART_INFO) {
      this.panels.openPartList();
      this.selection.setPartInfo(key);
    }
  }

  private handleBlankClick(feature: string | null): void {
    if (feature === FEATURE_MATERIAL) {
      if (this.isMaterialLocked()) return;
      this.throughLeaveGate(() => {
        this.selection.clearMaterial();
        this.panels.hideMaterialPanel();
        this.selection.setTreeSelection(null);
      });
    } else if (feature !== FEATURE_PART_INFO) {
      this.selection.setPartInfo(null);
      this.selection.setTreeSelection(null);
    }
    // In part-info mode a click on nothing keeps the selection, so the panel keeps its content.
  }

  private switchActivePart(part: Mesh, key: string): void {
    const select = (): void => {
      if (!this.selection.select(key)) {
        if (this.isMaterialLocked()) this.notifyMaterialLoading();
        return;
      }
      this.afterMaterialPick(part, key);
    };
    if (key === this.selection.state.activeKey) {
      select();
      return;
    }
    // The loading lock is checked before the host is asked about unsaved edits (VW-131).
    if (this.isMaterialLocked()) {
      this.notifyMaterialLoading();
      return;
    }
    this.throughLeaveGate(select);
  }

  private afterMaterialPick(part: Mesh, key: string): void {
    if (this.selection.state.activeKey !== null) this.panels.showMaterialPanel();
    if (this.selection.state.activeKey === key) this.selection.setTreeSelection(part.uuid);
  }

  // ---------------------------------------------------------------------------------------------
  // Selection, outline and hidden parts

  private onPanelsChanged(state: PanelState, previous: PanelState): void {
    // Going from one feature to another starts from a clean selection. Collapsing a tab, or
    // entering the first feature, does not (VW-152, VW-153).
    if (
      previous.runningFeature !== null &&
      state.runningFeature !== null &&
      previous.runningFeature !== state.runningFeature
    ) {
      this.selection.clearMaterial();
      this.selection.setPartInfo(null);
      this.selection.setTreeSelection(null);
    }
    if (previous.partListOpen && !state.partListOpen) {
      this.selection.setPartInfo(null);
      this.selection.setTreeSelection(null);
    }
    // Hiding the material panel keeps the selection, so the same parts can be edited again (VW-155).
    this.syncViewSelection();
  }

  private syncViewSelection(): void {
    const next = deriveViewSelection(this.panels.state.runningFeature, this.selection.state);
    if (sameViewSelection(next, this.viewSelectionRef)) return;
    this.viewSelectionRef = next;
    this.applyHideUnselected();
    this.syncOutline();
    this.emit('selectionChange', { activeKey: next.activeKey, selectedKeys: [...next.keys] });
  }

  /** Hands the outline its parts: the selection plus the hovered part (VW-151, VW-167). */
  private syncOutline(): void {
    const targets = new Map<Mesh, OutlineKind>();
    for (const [key, kind] of outlineKinds(this.viewSelectionRef, this.hoverPartKey)) {
      const part = this.partIndex.get(key);
      if (part) targets.set(part, kind);
    }
    // Only the overlay changed: the scene itself is not drawn again for this (VW-67).
    if (this.outline.setTargets(targets)) this.loop.overlayDirty = true;
  }

  /** Forgets hover, outline targets and the part index (VW-187). */
  private resetOutlineState(): void {
    this.hoverPart = null;
    this.hoverThrottle.cancel();
    this.updateCursor();
    this.outline.clear();
    this.partIndex = new Map();
    this.loop.overlayDirty = true;
  }

  /** Shows or hides each part; group nodes are never touched (VW-192 to VW-197). */
  private applyHideUnselected(): void {
    const view = this.viewSelectionRef;
    const effective = isHideEffective(this.currentState.hideUnselected, view, this.hideSuspended);
    const hidden: string[] = [];
    let changed = false;
    for (const [key, part] of this.partIndex) {
      const visible = partVisibility(part.userData[BASE_VISIBLE_FIELD] !== false, key, view, effective);
      if (part.visible !== visible) {
        part.visible = visible;
        changed = true;
      }
      if (!visible) hidden.push(key);
    }
    if (changed) {
      if (this.hoverPart && !isWorldVisible(this.hoverPart)) this.setHover(null);
      this.outline.invalidate();
      this.loop.shadowsDirty = true;
      this.rig.invalidateContactShadows();
      this.requestRender();
    }
    const same = hidden.length === this.hiddenKeys.length && hidden.every((key, i) => key === this.hiddenKeys[i]);
    if (!same) {
      this.hiddenKeys = hidden;
      this.emit('hiddenPartsChange', [...hidden]);
    }
  }
}

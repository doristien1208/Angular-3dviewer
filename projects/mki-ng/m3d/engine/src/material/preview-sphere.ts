import {
  ACESFilmicToneMapping,
  AmbientLight,
  Color,
  DirectionalLight,
  Mesh,
  PMREMGenerator,
  PerspectiveCamera,
  RectAreaLight,
  SRGBColorSpace,
  Scene,
  SphereGeometry,
  WebGLRenderer,
  type DataTexture,
  type WebGLRenderTarget,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import type { MaterialRecord } from '@mki-ng/m3d/data';
import { createEquirectTexture, decodeHdr, type HdrImageData } from '../lighting/environment-manager';
import type { GrayscaleTextureOptions } from './grayscale-texture';
import { LiveMaterial } from './live-material';
import type { BaseTextureSlot, MaterialBuildSettings, TextureTask } from './material-build';
import { DEFAULT_MATERIAL_ENGINE_CONFIG } from './material-config';
import { ValueStore, type ReadableValue } from './observable-value';
import { ensureAxisTangents, restoreTangents, usesAnisotropy } from './tangents';
import type { TextureCache } from './texture-cache';

/** The environment every preview has. It needs no file. */
export const PREVIEW_STUDIO = 'studio';

/** An extra environment for the preview, supplied by the host. */
export interface PreviewEnvironment {
  key: string;
  label: string;
  /** Address of an equirectangular Radiance (`.hdr`) image. */
  url: string;
}

export interface PreviewSphereConfig {
  radius: number;
  segments: number;
  /** Vertical field of view, in degrees. */
  fov: number;
  near: number;
  far: number;
  cameraDistance: number;
  exposure: number;
  damping: number;
  minDistance: number;
  maxDistance: number;
  /** Background of the studio environment. */
  background: string;
  /** Blur of the studio environment when it is prefiltered. */
  studioBlur: number;
  /** World direction the tangents of the sphere circle around. */
  tangentAxis: readonly [number, number, number];
}

export const DEFAULT_PREVIEW_SPHERE_CONFIG: Readonly<PreviewSphereConfig> = Object.freeze({
  radius: 1.5,
  segments: 64,
  fov: 45,
  near: 0.1,
  far: 1000,
  cameraDistance: 5,
  exposure: 1,
  damping: 0.05,
  minDistance: 2,
  maxDistance: 10,
  background: '#1c1c1e',
  studioBlur: 0.04,
  tangentAxis: [0, 1, 0] as const,
});

export interface PreviewSphereOptions {
  /** Where textures come from. Share the material engine's cache so nothing is downloaded twice. */
  cache: TextureCache;
  config?: Partial<PreviewSphereConfig>;
  /** The engine's material settings, so the sphere and the scene follow the same rules. */
  materialSettings?: Partial<MaterialBuildSettings>;
  grayscale?: GrayscaleTextureOptions;
  environments?: readonly PreviewEnvironment[];
  /** Reads and decodes an environment image. */
  loadEnvironment?: (url: string) => Promise<HdrImageData>;
  createRenderer?: (canvas: HTMLCanvasElement) => WebGLRenderer;
  requestFrame?: (callback: () => void) => number;
  cancelFrame?: (handle: number) => void;
  pixelRatio?: number;
  onTextureFailed?: (task: TextureTask, error: unknown) => void;
  /** A texture started loading, arrived or failed: what `slotStatus` answers may have changed. */
  onTextureStateChange?: () => void;
}

export interface PreviewSphereState {
  environment: string;
  /** True while an environment image is on its way. */
  environmentLoading: boolean;
}

async function fetchEnvironment(url: string): Promise<HdrImageData> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The environment image answered ${response.status}.`);
  return decodeHdr(await response.arrayBuffer());
}

/**
 * A sphere that shows one material record under its own lights. It follows the rules of the
 * material engine, with one centimeter per unit and no part scale, so what it shows is what
 * the record looks like once applied.
 */
export class PreviewSphere {
  readonly config: Readonly<PreviewSphereConfig>;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly sphere: Mesh;
  readonly controls: OrbitControls;
  readonly renderer: WebGLRenderer;
  readonly state: ReadableValue<PreviewSphereState>;

  private readonly live: LiveMaterial;
  private readonly store = new ValueStore<PreviewSphereState>({ environment: PREVIEW_STUDIO, environmentLoading: false });
  private readonly pmrem: PMREMGenerator;
  private readonly environments: readonly PreviewEnvironment[];
  private readonly requestFrame: (callback: () => void) => number;
  private readonly cancelFrame: (handle: number) => void;
  private environmentTarget: WebGLRenderTarget | null = null;
  private backdrop: DataTexture | null = null;
  /** Counts environment switches; an image that arrives for an older one is thrown away. */
  private environmentTicket = 0;
  private frame: number | null = null;
  private disposed = false;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly options: PreviewSphereOptions,
  ) {
    const config = { ...DEFAULT_PREVIEW_SPHERE_CONFIG, ...options.config };
    this.config = config;
    this.state = this.store;
    this.environments = options.environments ?? [];
    this.requestFrame = options.requestFrame ?? ((callback) => requestAnimationFrame(callback));
    this.cancelFrame = options.cancelFrame ?? ((handle) => cancelAnimationFrame(handle));

    const renderer =
      options.createRenderer?.(canvas) ?? new WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(options.pixelRatio ?? (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1));
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = config.exposure;
    this.renderer = renderer;
    this.pmrem = new PMREMGenerator(renderer);

    this.camera = new PerspectiveCamera(config.fov, 1, config.near, config.far);
    this.camera.position.set(0, 0, config.cameraDistance);
    this.camera.lookAt(0, 0, 0);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = config.damping;
    this.controls.minDistance = config.minDistance;
    this.controls.maxDistance = config.maxDistance;
    this.controls.screenSpacePanning = true;

    this.addLights();

    this.live = new LiveMaterial({
      cache: options.cache,
      context: () => ({ unitCm: 1, partScale: 1, settings: { ...DEFAULT_MATERIAL_ENGINE_CONFIG, ...options.materialSettings } }),
      grayscale: options.grayscale,
      onTextureFailed: (task, error) => {
        options.onTextureFailed?.(task, error);
        options.onTextureStateChange?.();
      },
      onTextureMounted: () => options.onTextureStateChange?.(),
      onPendingChange: () => options.onTextureStateChange?.(),
    });
    this.sphere = new Mesh(new SphereGeometry(config.radius, config.segments, config.segments), this.live.material);
    this.sphere.name = 'm3d-preview-sphere';
    this.scene.add(this.sphere);

    this.useStudio();
  }

  /** The material on the sphere. */
  get material(): LiveMaterial['material'] {
    return this.live.material;
  }

  /** How a texture slot of the sphere stands, for a mark next to the control. */
  slotStatus(slot: BaseTextureSlot): ReturnType<LiveMaterial['slotStatus']> {
    return this.live.slotStatus(slot);
  }

  /** Resolves once no texture of the sphere is on its way. */
  whenSettled(): Promise<void> {
    return this.live.whenSettled();
  }

  /** Shows `record` on the sphere, at once. */
  setRecord(record: MaterialRecord): void {
    if (this.disposed) return;
    this.live.sync(record);
    // Anisotropy needs per-vertex tangents; without it they would only cost a shader variant.
    if (usesAnisotropy(this.live.material)) {
      if (ensureAxisTangents(this.sphere, this.config.tangentAxis) === 'created') this.live.material.needsUpdate = true;
    } else if (restoreTangents(this.sphere.geometry)) {
      this.live.material.needsUpdate = true;
    }
  }

  /**
   * Switches the environment. Resolves to whether the sphere shows it now; a failed download
   * keeps the environment that was there.
   */
  async setEnvironment(key: string): Promise<boolean> {
    if (this.disposed) return false;
    const ticket = ++this.environmentTicket;
    if (key === PREVIEW_STUDIO) {
      this.useStudio();
      return true;
    }
    const environment = this.environments.find((item) => item.key === key);
    if (!environment) return false;
    this.store.set({ ...this.store.value, environmentLoading: true });
    let image: DataTexture;
    try {
      image = createEquirectTexture(await (this.options.loadEnvironment ?? fetchEnvironment)(environment.url));
    } catch (error) {
      if (ticket === this.environmentTicket && !this.disposed) {
        this.store.set({ ...this.store.value, environmentLoading: false });
      }
      throw error;
    }
    if (ticket !== this.environmentTicket || this.disposed) {
      // Another switch came first: this image is no longer wanted.
      image.dispose();
      return false;
    }
    const target = this.pmrem.fromEquirectangular(image);
    this.releaseEnvironment();
    this.environmentTarget = target;
    this.backdrop = image;
    this.scene.environment = target.texture;
    this.scene.background = image;
    this.store.set({ environment: key, environmentLoading: false });
    return true;
  }

  /** Follows the size of the canvas on the page. A size of zero is skipped. */
  resize(width: number, height: number): void {
    if (this.disposed || !(width > 0) || !(height > 0)) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    // The style sheet decides how big the canvas is on the page.
    this.renderer.setSize(width, height, false);
  }

  /** Draws one frame. */
  render(): void {
    if (this.disposed) return;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  /** Draws every animation frame until `stop` or `dispose`. */
  start(): void {
    if (this.disposed || this.frame !== null) return;
    const tick = (): void => {
      this.frame = this.requestFrame(tick);
      this.render();
    };
    this.frame = this.requestFrame(tick);
  }

  stop(): void {
    if (this.frame === null) return;
    this.cancelFrame(this.frame);
    this.frame = null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
    this.controls.dispose();
    this.live.dispose();
    restoreTangents(this.sphere.geometry);
    this.sphere.geometry.dispose();
    this.releaseEnvironment();
    this.scene.environment = null;
    this.scene.background = null;
    this.pmrem.dispose();
    // A page may only hold a few drawing contexts; this one is given back at once (ME-478).
    this.renderer.forceContextLoss();
    this.renderer.dispose();
  }

  private addLights(): void {
    // Area lights need their lookup tables before the first one exists.
    RectAreaLightUniformsLib.init();
    this.scene.add(new AmbientLight(0xffffff, 0.5));
    const key = new DirectionalLight(0xffffff, 0.8);
    key.position.set(5, 5, 5);
    const rim = new DirectionalLight(0x4fc3f7, 0.3);
    rim.position.set(-5, 3, -5);
    this.scene.add(key, rim);
    const panels: [number, number, number, number, number, number][] = [
      [40, 40, 40, 3, 20, 20],
      [40, 20, -40, 2.5, 20, 20],
      [-50, 30, 0, 2, 10, 40],
    ];
    for (const [x, y, z, intensity, width, height] of panels) {
      const light = new RectAreaLight(0xffffff, intensity, width, height);
      light.position.set(x, y, z);
      light.lookAt(0, 0, 0);
      this.scene.add(light);
    }
  }

  private useStudio(): void {
    const room = new RoomEnvironment();
    let target: WebGLRenderTarget;
    try {
      target = this.pmrem.fromScene(room, this.config.studioBlur);
    } finally {
      room.dispose();
    }
    this.releaseEnvironment();
    this.environmentTarget = target;
    this.scene.environment = target.texture;
    this.scene.background = new Color(this.config.background);
    this.store.set({ environment: PREVIEW_STUDIO, environmentLoading: false });
  }

  private releaseEnvironment(): void {
    this.environmentTarget?.dispose();
    this.environmentTarget = null;
    this.backdrop?.dispose();
    this.backdrop = null;
  }
}

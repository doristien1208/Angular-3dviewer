import {
  ACESFilmicToneMapping,
  AmbientLight,
  Color,
  DirectionalLight,
  RectAreaLight,
  SRGBColorSpace,
  SphereGeometry,
  type Texture,
} from 'three';
import type { HdrImageData } from '../lighting/environment-manager';
import { baseRecord, createEngine, flush } from './material-kit.spec';
import { PREVIEW_STUDIO, PreviewSphere, type PreviewSphereOptions } from './preview-sphere';

const OUTDOOR = { key: 'outdoor', label: 'Outdoor', url: 'outdoor.hdr' };
const hdr = (): HdrImageData => ({ width: 4, height: 2, data: new Uint16Array(4 * 2 * 4) });

class Frames {
  private next = 1;
  readonly waiting = new Map<number, () => void>();
  readonly request = (callback: () => void): number => {
    const id = this.next++;
    this.waiting.set(id, callback);
    return id;
  };
  readonly cancel = (handle: number): void => void this.waiting.delete(handle);
  step(): void {
    const batch = [...this.waiting];
    this.waiting.clear();
    for (const [, callback] of batch) callback();
  }
}

describe('PreviewSphere', () => {
  const made: PreviewSphere[] = [];

  function create(options: Partial<PreviewSphereOptions> = {}): { sphere: PreviewSphere; frames: Frames; kit: ReturnType<typeof createEngine> } {
    const kit = createEngine();
    const frames = new Frames();
    const canvas = document.createElement('canvas');
    const sphere = new PreviewSphere(canvas, {
      cache: kit.engine.cache,
      requestFrame: frames.request,
      cancelFrame: frames.cancel,
      pixelRatio: 1,
      ...options,
    });
    made.push(sphere);
    return { sphere, frames, kit };
  }

  afterEach(() => {
    for (const sphere of made.splice(0)) sphere.dispose();
  });

  it('ME-59, ME-60: a sphere of radius 1.5 with 64 segments, seen by a 45 degree camera 5 units away', () => {
    const { sphere } = create();
    const geometry = sphere.sphere.geometry as SphereGeometry;
    expect([geometry.parameters.radius, geometry.parameters.widthSegments, geometry.parameters.heightSegments]).toEqual([1.5, 64, 64]);
    expect([sphere.camera.fov, sphere.camera.near, sphere.camera.far]).toEqual([45, 0.1, 1000]);
    const [x, y, z] = sphere.camera.position.toArray();
    expect([x, y].every((value) => Math.abs(value) < 1e-9)).toBe(true);
    expect(z).toBeCloseTo(5, 9);
  });

  it('ME-61: the renderer writes sRGB with filmic tone mapping at exposure 1', () => {
    const { sphere } = create();
    expect(sphere.renderer.outputColorSpace).toBe(SRGBColorSpace);
    expect(sphere.renderer.toneMapping).toBe(ACESFilmicToneMapping);
    expect(sphere.renderer.toneMappingExposure).toBe(1);
    expect(sphere.renderer.getPixelRatio()).toBe(1);
    expect(sphere.renderer.getContextAttributes().antialias).toBe(true);
    expect(sphere.renderer.getContextAttributes().alpha).toBe(true);
  });

  it('ME-62: the sphere can be turned with damping 0.05, from 2 to 10 units away, panning in the plane of the screen', () => {
    const { sphere } = create();
    const { controls } = sphere;
    expect([controls.enableDamping, controls.dampingFactor, controls.minDistance, controls.maxDistance, controls.screenSpacePanning]).toEqual([
      true,
      0.05,
      2,
      10,
      true,
    ]);
  });

  it('ME-63, ME-64: one ambient light, two directional lights and three area lights that face the sphere', () => {
    const { sphere } = create();
    const lights = sphere.scene.children;
    const ambient = lights.filter((light): light is AmbientLight => light instanceof AmbientLight);
    const directional = lights.filter((light): light is DirectionalLight => light instanceof DirectionalLight);
    const area = lights.filter((light): light is RectAreaLight => light instanceof RectAreaLight);
    expect(ambient.map((light) => light.intensity)).toEqual([0.5]);
    expect(directional.map((light) => [light.intensity, light.color.getHexString(), ...light.position.toArray()])).toEqual([
      [0.8, 'ffffff', 5, 5, 5],
      [0.3, '4fc3f7', -5, 3, -5],
    ]);
    expect(area.map((light) => [...light.position.toArray(), light.intensity, light.width, light.height]).slice(0, 2)).toEqual([
      [40, 40, 40, 3, 20, 20],
      [40, 20, -40, 2.5, 20, 20],
    ]);
    expect(area.length).toBe(3);
  });

  it('ME-65, ME-66: the built-in studio needs no file: an environment for lighting and a plain dark background', () => {
    const { sphere } = create();
    expect(sphere.state.value).toEqual({ environment: PREVIEW_STUDIO, environmentLoading: false });
    expect(sphere.scene.environment).not.toBeNull();
    expect((sphere.scene.background as Color).getHexString()).toBe('1c1c1e');
  });

  it('ME-67: an environment of the host lights the sphere and is shown behind it', async () => {
    const urls: string[] = [];
    const { sphere } = create({
      environments: [OUTDOOR],
      loadEnvironment: async (url) => {
        urls.push(url);
        return hdr();
      },
    });
    const studio = sphere.scene.environment;
    expect(await sphere.setEnvironment('outdoor')).toBe(true);
    expect(urls).toEqual(['outdoor.hdr']);
    expect(sphere.state.value).toEqual({ environment: 'outdoor', environmentLoading: false });
    expect(sphere.scene.environment).not.toBe(studio);
    expect((sphere.scene.background as Texture).isTexture).toBe(true);
  });

  it('ME-65: an environment the host did not give cannot be chosen', async () => {
    const { sphere } = create();
    expect(await sphere.setEnvironment('outdoor')).toBe(false);
    expect(sphere.state.value.environment).toBe(PREVIEW_STUDIO);
  });

  it('ME-70: an image that arrives after another choice was made is dropped', async () => {
    let finish: (data: HdrImageData) => void = () => undefined;
    const { sphere } = create({
      environments: [OUTDOOR],
      loadEnvironment: () => new Promise<HdrImageData>((resolve) => (finish = resolve)),
    });
    const slow = sphere.setEnvironment('outdoor');
    expect(sphere.state.value.environmentLoading).toBe(true);
    expect(await sphere.setEnvironment(PREVIEW_STUDIO)).toBe(true);
    finish(hdr());
    expect(await slow).toBe(false);
    expect(sphere.state.value).toEqual({ environment: PREVIEW_STUDIO, environmentLoading: false });
    expect((sphere.scene.background as Color).isColor).toBe(true);
  });

  it('ME-71: an image that cannot be loaded leaves the environment as it was', async () => {
    const { sphere } = create({
      environments: [OUTDOOR],
      loadEnvironment: async () => {
        throw new Error('missing');
      },
    });
    const before = sphere.scene.environment;
    await expectAsync(sphere.setEnvironment('outdoor')).toBeRejectedWithError('missing');
    expect(sphere.scene.environment).toBe(before);
    expect(sphere.state.value).toEqual({ environment: PREVIEW_STUDIO, environmentLoading: false });
  });

  it('ME-72: switching frees the background image of the environment that is left', async () => {
    const { sphere } = create({ environments: [OUTDOOR], loadEnvironment: async () => hdr() });
    await sphere.setEnvironment('outdoor');
    const backdrop = sphere.scene.background as Texture;
    let freed = false;
    backdrop.addEventListener('dispose', () => (freed = true));
    await sphere.setEnvironment(PREVIEW_STUDIO);
    expect(freed).toBe(true);
  });

  it('ME-75: a new size updates the camera and the drawing size without writing styles; a size of zero is skipped', () => {
    const { sphere } = create();
    sphere.resize(400, 200);
    expect(sphere.camera.aspect).toBe(2);
    expect([sphere.canvas.width, sphere.canvas.height]).toEqual([400, 200]);
    // The layout size of the canvas belongs to the style sheet.
    expect([sphere.canvas.style.width, sphere.canvas.style.height]).toEqual(['', '']);
    sphere.resize(0, 200);
    sphere.resize(300, 0);
    expect(sphere.camera.aspect).toBe(2);
    expect([sphere.canvas.width, sphere.canvas.height]).toEqual([400, 200]);
  });

  it('ME-76: once started it draws on every frame until stopped', () => {
    const { sphere, frames } = create();
    const render = spyOn(sphere.renderer, 'render').and.callThrough();
    sphere.start();
    sphere.start();
    expect(frames.waiting.size).toBe(1);
    frames.step();
    frames.step();
    expect(render.calls.count()).toBe(2);
    sphere.stop();
    expect(frames.waiting.size).toBe(0);
    frames.step();
    expect(render.calls.count()).toBe(2);
  });

  it('ME-77, ME-79, ME-89: a record shows on the sphere at once, with the numbers as they are', () => {
    const { sphere } = create();
    sphere.setRecord(
      baseRecord({
        baseColor: { color: '#336699' },
        normal: { value: 2 },
        roughness: { value: 0.25 },
        metalness: { value: 0.75 },
        occlusion: { value: 0.5 },
        sheen: { value: 0.4, color: '#ff0000' },
        sheenRoughness: { value: 0.3 },
        clearcoat: { value: 0.6 },
        clearcoatRoughness: { value: 0.2 },
      }),
    );
    const material = sphere.material;
    expect(material.color.getHexString()).toBe('336699');
    expect([material.roughness, material.metalness, material.aoMapIntensity]).toEqual([0.25, 0.75, 0.5]);
    expect([material.normalScale.x, material.normalScale.y]).toEqual([2, 2]);
    expect([material.sheen, material.sheenRoughness, material.clearcoat, material.clearcoatRoughness]).toEqual([0.4, 0.3, 0.6, 0.2]);
    expect(material.sheenColor.getHexString()).toBe('ff0000');
  });

  it('ME-80: the height of the record is the depth of the relief, centered on the surface', () => {
    const { sphere } = create();
    sphere.setRecord(baseRecord({ height: { value: 0.4 } }));
    expect(sphere.material.displacementScale).toBeCloseTo(0.4, 6);
    expect(sphere.material.displacementBias).toBeCloseTo(-0.2, 6);
  });

  it('ME-90: anisotropy gives the sphere tangents, and they go away again without it', () => {
    const { sphere } = create();
    sphere.setRecord(baseRecord({ anisotropy: { value: 0.5 }, anisotropyRotation: { value: 0.25 } }));
    expect(sphere.material.anisotropy).toBe(0.5);
    expect(sphere.material.anisotropyRotation).toBeCloseTo(Math.PI / 2, 6);
    expect(sphere.sphere.geometry.getAttribute('tangent')).toBeDefined();
    sphere.setRecord(baseRecord({}));
    expect(sphere.sphere.geometry.hasAttribute('tangent')).toBe(false);
  });

  it('ME-183, ME-542: textures of the record are loaded by the sphere and their state can be read per slot', async () => {
    let changes = 0;
    const { sphere } = create({ onTextureStateChange: () => (changes += 1) });
    sphere.setRecord(baseRecord({ roughness: { value: 1, texture: 'r.png' } }));
    expect(sphere.slotStatus('roughnessMap')).toBe('loading');
    await sphere.whenSettled();
    expect(sphere.slotStatus('roughnessMap')).toBe('ready');
    expect(sphere.material.roughnessMap).not.toBeNull();
    expect(changes).toBeGreaterThan(1);
  });

  it('ME-184: a texture that cannot be loaded is reported and the slot says it failed', async () => {
    const failed: string[] = [];
    const { sphere, kit } = create({ onTextureFailed: (task) => failed.push(task.slot) });
    kit.loader.fail('bad.png');
    sphere.setRecord(baseRecord({ metalness: { value: 1, texture: 'bad.png' } }));
    await sphere.whenSettled();
    await flush();
    expect(failed).toEqual(['metalnessMap']);
    expect(sphere.slotStatus('metalnessMap')).toBe('failed');
  });

  it('ME-478: after it is freed the loop is stopped and later calls are ignored', async () => {
    const { sphere, frames } = create({ environments: [OUTDOOR], loadEnvironment: async () => hdr() });
    sphere.start();
    sphere.dispose();
    expect(frames.waiting.size).toBe(0);
    expect(() => {
      sphere.setRecord(baseRecord({ roughness: { value: 0.5 } }));
      sphere.resize(100, 100);
      sphere.render();
      sphere.start();
      sphere.dispose();
    }).not.toThrow();
    expect(await sphere.setEnvironment('outdoor')).toBe(false);
    expect(frames.waiting.size).toBe(0);
    expect(sphere.scene.environment).toBeNull();
  });
});

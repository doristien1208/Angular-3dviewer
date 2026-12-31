import { Matrix3, MeshPhysicalMaterial, NoColorSpace, RepeatWrapping, SRGBColorSpace, Texture } from 'three';
import { uvToMatrix3, type UvSettings } from '@mki-ng/m3d/data';
import { buildMaterial, type TextureTask } from './material-build';
import { FakeLoader, baseRecord, diagnostics, pixelCanvas, solidCanvas, texturePixels } from './material-kit.spec';
import { TEXTURE_SOURCE_FIELD, TextureCache } from './texture-cache';
import {
  applyLayerUv,
  createTaskTexture,
  listEngineTextures,
  loadMaterialTextures,
  mountTaskTexture,
  releaseBuiltMaterial,
  returnTexture,
} from './texture-task';

const uvOf = (values: Partial<UvSettings>): UvSettings => ({ offsetX: 0, offsetY: 0, repeatX: 1, repeatY: 1, repeatMax: 10, rotation: 0, ...values });

function task(overrides: Partial<TextureTask> = {}): TextureTask {
  return { ref: 'a.png', colorSpace: NoColorSpace, postProcess: null, layerIndex: 0, slot: 'normalMap', uv: null, ...overrides };
}

describe('texture tasks', () => {
  let loader: FakeLoader;
  let cache: TextureCache;

  beforeEach(() => {
    loader = new FakeLoader();
    cache = new TextureCache({ loadUrl: loader.loadUrl });
  });

  it('MA-101 MA-102 MA-103 a material gets its own copy with the color space of the task', async () => {
    const shared = await cache.acquire('a.png');
    const key = cache.keyOf('a.png') as string;
    const color = createTaskTexture(shared, key, task({ colorSpace: SRGBColorSpace, slot: 'map' }));
    const data = createTaskTexture(shared, key, task());

    expect(color).not.toBe(shared);
    expect(data).not.toBe(color);
    expect(color.source).toBe(shared.source);
    expect([color.colorSpace, data.colorSpace]).toEqual([SRGBColorSpace, NoColorSpace]);
    expect(shared.colorSpace).toBe(NoColorSpace);
    expect([color.wrapS, color.wrapT]).toEqual([RepeatWrapping, RepeatWrapping]);
    expect(color.userData[TEXTURE_SOURCE_FIELD]).toBe(key);
    expect(color.version).toBeGreaterThan(0);

    // Changing one copy leaves the others and the shared texture alone.
    color.repeat.set(4, 4);
    expect(data.repeat.toArray()).toEqual([1, 1]);
    expect(shared.repeat.toArray()).toEqual([1, 1]);
  });

  it('MA-107 MA-108 MA-111 turns UV settings into the texture transform (scenarios 21, 24)', async () => {
    const shared = await cache.acquire('a.png');
    const uv = uvOf({ repeatX: 2, repeatY: 3, offsetX: 0.1, offsetY: -0.2, rotation: 90 });
    const texture = createTaskTexture(shared, 'url:a.png', task({ uv }));
    expect(texture.center.toArray()).toEqual([0.5, 0.5]);
    expect(texture.rotation).toBeCloseTo(Math.PI / 2, 12);
    expect(texture.repeat.toArray()).toEqual([2, 3]);
    expect(texture.offset.x).toBeCloseTo(0.6, 12);
    expect(texture.offset.y).toBeCloseTo(0.8, 12);

    // What three.js makes of it is the transform the data contract defines.
    texture.updateMatrix();
    const expected = uvToMatrix3(uv);
    const actual = texture.matrix.clone().transpose().toArray();
    actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i] as number, 12));

    const identity = createTaskTexture(shared, 'url:a.png', task({ uv: uvOf({}) }));
    expect(identity.offset.toArray()).toEqual([0, 0]);
    expect(identity.repeat.toArray()).toEqual([1, 1]);
    expect(identity.rotation).toBe(0);
  });

  it('MA-109 a rotation that is missing or not a number counts as 0 (scenario 23)', () => {
    for (const rotation of [undefined, Number.NaN, Number.POSITIVE_INFINITY, '90' as unknown as number]) {
      const texture = new Texture();
      applyLayerUv({ ...uvOf({ repeatX: 2, repeatY: 2, offsetX: 0.25 }), rotation }, texture);
      expect(texture.rotation).toBe(0);
      expect(texture.repeat.toArray()).toEqual([2, 2]);
      expect(texture.offset.toArray()).toEqual([0.75, 0.5]);
    }
  });

  it('MA-110 the matrix for upper layers equals the texture matrix three.js computes (scenario 22)', () => {
    const uv = uvOf({ repeatX: 2, repeatY: 0.5, offsetX: 0.25, offsetY: -0.1, rotation: 30 });
    const texture = new Texture();
    applyLayerUv(uv, texture);
    texture.updateMatrix();
    const viaThree = new Matrix3()
      .setUvTransform(texture.offset.x, texture.offset.y, texture.repeat.x, texture.repeat.y, texture.rotation, 0.5, 0.5)
      .transpose()
      .toArray();
    const viaTexture = texture.matrix.clone().transpose().toArray();
    const direct = uvToMatrix3(uv);
    direct.forEach((value, i) => {
      expect(value).toBeCloseTo(viaTexture[i] as number, 12);
      expect(value).toBeCloseTo(viaThree[i] as number, 12);
    });
  });

  it('MA-113 a task without UV settings leaves the texture untransformed', async () => {
    const shared = await cache.acquire('a.png');
    const texture = createTaskTexture(shared, 'url:a.png', task({ uv: null }));
    const untouched = new Texture();
    expect(texture.repeat.toArray()).toEqual(untouched.repeat.toArray());
    expect(texture.offset.toArray()).toEqual(untouched.offset.toArray());
    expect(texture.center.toArray()).toEqual(untouched.center.toArray());
    expect(texture.rotation).toBe(0);
  });

  it('MA-106 MA-114 every texture of a layer, derived ones too, shares the layer UV and the first UV set (scenario 25)', async () => {
    const uv = uvOf({ repeatX: 3, repeatY: 2, offsetX: 0.2, rotation: 15 });
    const record = baseRecord(
      {
        baseColor: { color: '#3366cc', texture: 'c.png' },
        normal: { value: 1, texture: 'n.png' },
        occlusion: { value: 1, texture: 'ao.png' },
        opacity: { value: 0.5, texture: 'o.png' },
      },
      { uv, grayscaleTint: true },
    );
    const { material, tasks } = buildMaterial(record);
    expect(await loadMaterialTextures(material, tasks, cache)).toEqual([]);
    const textures = [material.map, material.normalMap, material.aoMap, material.alphaMap] as Texture[];
    for (const texture of textures) {
      expect(texture.repeat.toArray()).toEqual([3, 2]);
      expect(texture.offset.x).toBeCloseTo(1.2, 12);
      expect(texture.rotation).toBeCloseTo((15 * Math.PI) / 180, 12);
      expect(texture.channel).toBe(0);
    }
    // The tinted base color is a canvas of its own, in gray.
    const pixels = texturePixels(material.map as Texture);
    expect(pixels[0]).toBe(pixels[1] as number);
    expect((material.map as Texture).colorSpace).toBe(SRGBColorSpace);
  });

  it('MA-37 MA-195 loads the textures of a material all at once, the same way the queue does', async () => {
    loader.image('o.png', solidCanvas(64, 64, 64)).fail('broken.png');
    const record = baseRecord({
      baseColor: { color: '#ffffff', texture: 'c.png' },
      roughness: { value: 1, texture: 'broken.png' },
      opacity: { value: 1, texture: 'o.png' },
    });
    const { material, tasks } = buildMaterial(record);
    expect(material.transparent).toBe(false);
    const version = material.version;
    const failures = await loadMaterialTextures(material, tasks, cache);

    expect(material.map).toBeTruthy();
    expect(material.alphaMap).toBeTruthy();
    expect(material.roughnessMap).toBeNull();
    // An alpha texture makes the material transparent once it is on.
    expect([material.transparent, material.depthWrite]).toEqual([true, false]);
    expect(material.version).toBeGreaterThan(version);
    expect(failures.map((failure) => failure.task.slot)).toEqual(['roughnessMap']);
    expect(cache.size).toBe(2);

    releaseBuiltMaterial(material, cache);
    expect(cache.size).toBe(0);
  });

  it('MA-414 a conversion that fails leaves the unconverted copy in use', async () => {
    const log = diagnostics();
    const shared = await cache.acquire('a.png');
    const broken = (): HTMLCanvasElement => {
      throw new Error('no canvas');
    };
    const texture = createTaskTexture(shared, 'url:a.png', task({ postProcess: 'delitGrayscale', slot: 'map' }), { log: log.log, createCanvas: broken });
    expect(texture.source).toBe(shared.source);
    expect(texture.userData[TEXTURE_SOURCE_FIELD]).toBe('url:a.png');
    expect(log.codes()).toEqual(['grayscale-unreadable']);
  });

  it('MA-394 MA-395 MA-396 MA-397 frees a material with every texture the engine put on it', async () => {
    loader.image('c.png', pixelCanvas(8, 8, (x) => [x * 30, 80, 40, 255]));
    const record = baseRecord(
      {
        baseColor: { color: '#aa5500', texture: 'c.png' },
        normal: { value: 1, texture: 'n.png' },
        roughness: { value: 1, texture: 'n.png' },
        opacity: { value: 0.5, texture: 'o.png' },
      },
      { grayscaleTint: true },
    );
    const { material, tasks } = buildMaterial(record);
    await loadMaterialTextures(material, tasks, cache);
    const own = new Texture(solidCanvas(1, 1, 1));
    material.emissiveMap = own;

    const listed = listEngineTextures(material);
    expect(listed.length).toBe(4);
    expect(listed).not.toContain(own);
    expect(cache.refCount(cache.keyOf('n.png') as string)).toBe(2);

    const disposed: Texture[] = [];
    for (const texture of [...listed, own]) texture.addEventListener('dispose', () => disposed.push(texture));
    let materialDisposed = 0;
    material.addEventListener('dispose', () => (materialDisposed += 1));
    releaseBuiltMaterial(material, cache);

    expect(cache.size).toBe(0);
    expect(disposed.length).toBe(4);
    expect(disposed).not.toContain(own);
    expect(materialDisposed).toBe(1);
    expect([material.map, material.normalMap, material.roughnessMap, material.alphaMap]).toEqual([null, null, null, null]);

    // A texture that never came from the cache is simply freed.
    const loose = new Texture(solidCanvas(1, 1, 1));
    let looseDisposed = 0;
    loose.addEventListener('dispose', () => (looseDisposed += 1));
    expect(() => returnTexture(loose, cache)).not.toThrow();
    expect(looseDisposed).toBe(1);
  });

  it('MA-195 MA-390 a slot that fills marks the material for a new shader', () => {
    const material = new MeshPhysicalMaterial();
    const version = material.version;
    mountTaskTexture(material, task({ slot: 'roughnessMap' }), new Texture());
    expect(material.roughnessMap).toBeTruthy();
    expect(material.version).toBe(version + 1);
    expect(material.transparent).toBe(false);
    mountTaskTexture(material, task({ slot: 'alphaMap' }), new Texture());
    expect([material.transparent, material.depthWrite]).toEqual([true, false]);
  });
});

import { BackSide, Color, DoubleSide, MeshPhysicalMaterial, NoColorSpace, SRGBColorSpace } from 'three';
import { createBlankLayer, type ChannelSet, type MaterialLayer, type MaterialRecord } from '@mki-ng/m3d/data';
import {
  MaterialRecordError,
  buildMaterial,
  listTextureTasks,
  updateTransparency,
  usedLayers,
  type TextureTask,
} from './material-build';
import { baseRecord, solidCanvas } from './material-kit.spec';

const hex = (color: Color): string => `#${color.getHexString()}`;
const slots = (tasks: readonly TextureTask[]): string[] => tasks.map((task) => task.slot);
const build = (channels: ChannelSet, layer: Partial<MaterialLayer> = {}, context = {}): ReturnType<typeof buildMaterial> =>
  buildMaterial(baseRecord(channels, layer), context);

describe('buildMaterial', () => {
  it('MA-31 MA-33 MA-34 MA-39 an empty layer gives a white, double-sided physical material with the default numbers', () => {
    const { material, tasks } = build({});
    expect(material).toBeInstanceOf(MeshPhysicalMaterial);
    expect(material.side).toBe(DoubleSide);
    expect(hex(material.color)).toBe('#ffffff');
    expect([material.roughness, material.metalness, material.aoMapIntensity]).toEqual([0, 0, 0]);
    expect(material.normalScale.toArray()).toEqual([0, 0]);
    expect([material.displacementScale, Math.abs(material.displacementBias)]).toEqual([0, 0]);
    expect([material.opacity, material.ior, material.transmission, material.thickness]).toEqual([1, 1, 0, 0]);
    expect([material.sheen, material.sheenRoughness, hex(material.sheenColor)]).toEqual([0, 0.5, '#ffffff']);
    expect([material.clearcoat, material.clearcoatRoughness, material.anisotropy, material.anisotropyRotation]).toEqual([0, 0, 0, 0]);
    expect(tasks).toEqual([]);
    expect(build({}, {}, { settings: { materialSide: BackSide } }).material.side).toBe(BackSide);
  });

  it('MA-51 MA-52 MA-76 writes the numbers of a plain record (scenario 1)', () => {
    const { material, tasks } = build({
      roughness: { value: 0.35 },
      metalness: { value: 0.8 },
      baseColor: { color: '#ff0000' },
    });
    expect(hex(material.color)).toBe('#ff0000');
    expect(material.roughness).toBe(0.35);
    expect(material.metalness).toBe(0.8);
    expect([material.transparent, material.depthWrite, material.alphaTest]).toEqual([false, true, 0]);
    expect(tasks.length).toBe(0);
  });

  it('MA-36 MA-42 MA-46 builds without loading anything; the task list can be had on its own', () => {
    let resolved = 0;
    const record = baseRecord({
      baseColor: { color: '#ffffff', texture: () => (resolved++, solidCanvas(1, 1, 1)) },
      normal: { value: 1, texture: 'n.png' },
      height: { value: 0.2, texture: 'h.png' },
    });
    const { material, tasks } = buildMaterial(record);
    expect(resolved).toBe(0);
    expect([material.map, material.normalMap, material.displacementMap]).toEqual([null, null, null]);
    expect(listTextureTasks(record)).toEqual(tasks);
    // Nothing of the scene goes in: the same record builds the same material twice.
    const again = buildMaterial(record);
    expect(again.material).not.toBe(material);
    expect(again.tasks).toEqual(tasks);
  });

  it('MA-38 MA-66 keeps a number of 0 next to a texture (scenario 2)', () => {
    const { material, tasks } = build({
      roughness: { value: 0, texture: 'r.png' },
      metalness: { value: 0, texture: 'm.png' },
      normal: { value: 0, texture: 'n.png' },
      occlusion: { value: 0, texture: 'ao.png' },
      transmission: { value: 0, texture: 't.png' },
    });
    expect([material.roughness, material.metalness, material.aoMapIntensity, material.transmission]).toEqual([0, 0, 0, 0]);
    expect(material.normalScale.toArray()).toEqual([0, 0]);
    expect(slots(tasks)).toEqual(['normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']);
    expect(tasks.every((task) => task.colorSpace === NoColorSpace)).toBe(true);
  });

  it('MA-40 clamps opacity and the index of refraction and nothing else', () => {
    const { material } = build({
      opacity: { value: 1.7 },
      ior: { value: 0.2 },
      roughness: { value: 1.4 },
      metalness: { value: -0.3 },
      normal: { value: 25 },
      clearcoat: { value: 3 },
      transmission: { value: 1.6 },
    });
    expect([material.opacity, material.ior]).toEqual([1, 1]);
    expect([material.roughness, material.metalness, material.clearcoat, material.transmission]).toEqual([1.4, -0.3, 3, 1.6]);
    expect(material.normalScale.toArray()).toEqual([25, 25]);
    expect(build({ opacity: { value: -2 } }).material.opacity).toBe(0);
  });

  it('MA-41 refuses a record without a usable layer', () => {
    expect(() => buildMaterial({ version: 1, layers: [] })).toThrowError(MaterialRecordError);
    expect(() => listTextureTasks({ version: 1 } as unknown as MaterialRecord)).toThrowError(MaterialRecordError);
    expect(() => buildMaterial({ version: 1, layers: [null as unknown as MaterialLayer] })).toThrowError(/no layer/);
  });

  it('MA-43 MA-44 MA-45 MA-35 lists the textures of the base layer in loading order, each with its layer UV', () => {
    const uv = { offsetX: 0.1, offsetY: 0, repeatX: 2, repeatY: 2, repeatMax: 10, rotation: 45 };
    const record = baseRecord(
      {
        height: { value: 0.1, texture: 'h.png' },
        opacity: { value: 0.5, texture: 'o.png' },
        occlusion: { value: 1, texture: 'ao.png' },
        metalness: { value: 1, texture: 'm.png' },
        roughness: { value: 1, texture: 'r.png' },
        normal: { value: 1, texture: 'n.png' },
        baseColor: { color: '#ffffff', texture: 'c.png' },
        clearcoat: { value: 1 },
      },
      { uv },
    );
    record.layers.push({ ...createBlankLayer('upper'), channels: { baseColor: { color: '#000000', texture: 'upper.png' } } });
    const tasks = listTextureTasks(record);
    expect(slots(tasks)).toEqual(['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap', 'displacementMap']);
    expect(tasks.map((task) => task.ref)).toEqual(['c.png', 'n.png', 'r.png', 'm.png', 'ao.png', 'o.png', 'h.png']);
    expect(tasks.every((task) => task.layerIndex === 0 && task.uv === uv)).toBe(true);
    expect(tasks.map((task) => task.postProcess)).toEqual([null, null, null, null, null, 'grayscale', null]);
    // An upper layer never writes to the material itself.
    expect(hex(buildMaterial(record).material.color)).toBe('#ffffff');
  });

  it('MA-47 MA-48 MA-49 MA-50 MA-103 a base color texture shows untinted unless the layer is tinted (scenarios 3, 4)', () => {
    const plain = build({ baseColor: { color: '#3366cc' } });
    expect(hex(plain.material.color)).toBe('#3366cc');

    const textured = build({ baseColor: { color: '#3366cc', texture: 'c.png' } });
    expect(hex(textured.material.color)).toBe('#ffffff');
    expect(textured.tasks).toEqual([jasmine.objectContaining({ slot: 'map', colorSpace: SRGBColorSpace, postProcess: null })]);

    const tinted = build({ baseColor: { color: '#3366cc', texture: 'c.png' } }, { grayscaleTint: true });
    expect(hex(tinted.material.color)).toBe('#3366cc');
    expect(tinted.tasks).toEqual([jasmine.objectContaining({ slot: 'map', colorSpace: SRGBColorSpace, postProcess: 'delitGrayscale' })]);

    const tintedPlain = build({ baseColor: { color: '#3366cc' } }, { grayscaleTint: true });
    expect(hex(tintedPlain.material.color)).toBe('#3366cc');
    // A tinted layer without a color is tinted white.
    expect(hex(build({ baseColor: { texture: 'c.png' } as ChannelSet['baseColor'] }, { grayscaleTint: true }).material.color)).toBe('#ffffff');
    expect(hex(build({}, { grayscaleTint: true }).material.color)).toBe('#ffffff');

    // A texture given as a function counts as a texture too.
    const viaFunction = build({ baseColor: { color: '#3366cc', texture: (() => 'c.png') as unknown as string } });
    expect(hex(viaFunction.material.color)).toBe('#ffffff');
    expect(slots(viaFunction.tasks)).toEqual(['map']);
  });

  it('MA-53 MA-54 writes normal strength to both components and occlusion to its intensity', () => {
    const { material, tasks } = build({ normal: { value: 1.5, texture: 'n.png' }, occlusion: { value: 0.7, texture: 'ao.png' } });
    expect(material.normalScale.toArray()).toEqual([1.5, 1.5]);
    expect(material.aoMapIntensity).toBe(0.7);
    expect(tasks.map((task) => [task.slot, task.colorSpace])).toEqual([
      ['normalMap', NoColorSpace],
      ['aoMap', NoColorSpace],
    ]);
  });

  it('MA-55 MA-56 height is in centimeters, converted to the units of the part (scenario 5)', () => {
    const channels: ChannelSet = { height: { value: 0.2, texture: 'h.png' } };
    const plain = build(channels);
    expect(plain.material.displacementScale).toBeCloseTo(0.2, 12);
    expect(plain.material.displacementBias).toBeCloseTo(-0.1, 12);
    expect(plain.tasks).toEqual([jasmine.objectContaining({ slot: 'displacementMap', colorSpace: NoColorSpace })]);

    // A model in meters, and a part drawn at twice its size.
    const meters = build(channels, {}, { unitCm: 100 });
    expect(meters.material.displacementScale).toBeCloseTo(0.002, 12);
    const scaled = build(channels, {}, { unitCm: 100, partScale: 2 });
    expect(scaled.material.displacementScale).toBeCloseTo(0.001, 12);
    expect(scaled.material.displacementBias).toBeCloseTo(-0.0005, 12);
    // Values that are no use count as 1.
    expect(build(channels, {}, { unitCm: 0, partScale: Number.NaN }).material.displacementScale).toBeCloseTo(0.2, 12);
  });

  it('MA-57 MA-58 MA-59 writes sheen, its color and roughness, and clearcoat (scenario 7)', () => {
    const { material } = build({
      sheen: { value: 0.5, color: '' },
      clearcoat: { value: 0.4 },
      clearcoatRoughness: { value: 0.25 },
    });
    expect([material.sheen, hex(material.sheenColor), material.sheenRoughness]).toEqual([0.5, '#ffffff', 0.5]);
    expect([material.clearcoat, material.clearcoatRoughness]).toEqual([0.4, 0.25]);
    const colored = build({ sheen: { value: 1, color: '#804020' }, sheenRoughness: { value: 0.1 } });
    expect([hex(colored.material.sheenColor), colored.material.sheenRoughness]).toEqual(['#804020', 0.1]);
  });

  it('MA-60 MA-61 writes anisotropy, with its rotation converted from turns (scenario 6)', () => {
    const { material } = build({ anisotropy: { value: 0.6 }, anisotropyRotation: { value: 0.25 } });
    expect(material.anisotropy).toBe(0.6);
    expect(material.anisotropyRotation).toBeCloseTo(Math.PI / 2, 12);
  });

  it('MA-62 MA-63 ignores textures on channels that are numbers only (scenario 8)', () => {
    const texture = 'x.png';
    const { material, tasks } = build({
      ior: { value: 1, texture },
      sheen: { value: 1, color: '#ffffff', texture } as ChannelSet['sheen'],
      sheenRoughness: { value: 0.5, texture },
      clearcoat: { value: 1, texture },
      clearcoatRoughness: { value: 0.5, texture },
      anisotropy: { value: 0.5, texture },
      anisotropyRotation: { value: 0.5, texture },
    });
    expect(tasks).toEqual([]);
    expect([material.anisotropyMap, material.clearcoatMap, material.sheenColorMap, material.sheenRoughnessMap]).toEqual([null, null, null, null]);
  });

  it('MA-64 MA-65 leaves everything it does not support at the three.js defaults', () => {
    const { material } = build({ roughness: { value: 0.5 } });
    const untouched = new MeshPhysicalMaterial();
    expect(material.envMapIntensity).toBe(untouched.envMapIntensity);
    expect(material.emissive.getHex()).toBe(untouched.emissive.getHex());
    expect(material.emissiveIntensity).toBe(untouched.emissiveIntensity);
    expect(material.specularIntensity).toBe(untouched.specularIntensity);
    expect(material.specularColor.getHex()).toBe(untouched.specularColor.getHex());
    expect(material.iridescence).toBe(untouched.iridescence);
    expect(material.attenuationColor.getHex()).toBe(untouched.attenuationColor.getHex());
    expect(material.attenuationDistance).toBe(untouched.attenuationDistance);
    expect([material.bumpMap, material.clearcoatMap, material.sheenColorMap, material.emissiveMap]).toEqual([null, null, null, null]);
  });

  it('MA-67 MA-68 clamps the index of refraction and picks the mode from it (scenario 11)', () => {
    const modes = [0.5, 1.001, 1.002, 5].map((ior) => {
      const { material } = build({ ior: { value: ior }, opacity: { value: 0.5 } });
      // A refracting surface shows through transmission, never through opacity.
      return [material.ior, material.opacity === 1];
    });
    expect(modes).toEqual([
      [1, false],
      [1.001, false],
      [1.002, true],
      [2.333, true],
    ]);
    const custom = build({ ior: { value: 1.2 }, opacity: { value: 0.5 } }, {}, { settings: { glassIorThreshold: 1.3, iorMax: 1.1 } });
    expect([custom.material.ior, custom.material.opacity]).toEqual([1.1, 0.5]);
  });

  it('MA-69 MA-70 MA-72 a fading surface: opacity, transmission and the least thickness (scenarios 9, 14)', () => {
    const { material, tasks } = build({
      ior: { value: 1 },
      opacity: { value: 0.4, texture: 'o.png' },
      transmission: { value: 0.3, texture: 't.png' },
    });
    expect([material.opacity, material.transmission]).toEqual([0.4, 0.3]);
    expect(material.thickness).toBeCloseTo(0.3, 12);
    // It fades, so it is blended; it transmits, so it still writes depth.
    expect([material.transparent, material.depthWrite, material.alphaTest]).toEqual([true, true, 0]);
    expect(tasks.map((task) => [task.slot, task.postProcess, task.colorSpace])).toEqual([
      ['alphaMap', 'grayscale', NoColorSpace],
      ['transmissionMap', null, NoColorSpace],
    ]);

    const thin = build({ transmission: { value: 0.005 } });
    expect([thin.material.transmission, thin.material.thickness]).toEqual([0.005, 0.01]);
    // Thickness is a length: a model in meters holds a hundredth of the number.
    expect(build({ transmission: { value: 0.3 } }, {}, { unitCm: 100, partScale: 2 }).material.thickness).toBeCloseTo(0.0015, 12);
    expect(build({ transmission: { value: 0 } }).material.thickness).toBe(0);

    // Without transmission three.js ignores the texture, so it is not even loaded.
    const idle = build({ transmission: { value: 0, texture: 't.png' } });
    expect(idle.tasks).toEqual([]);
    expect(idle.material.transparent).toBe(false);
  });

  it('MA-71 MA-73 MA-75 a refracting surface: transmission from opacity, never an alpha texture (scenarios 10, 12)', () => {
    const { material, tasks } = build({
      ior: { value: 1.5 },
      opacity: { value: 0.2, texture: 'o.png' },
      transmission: { value: 0.9, texture: 't.png' },
    });
    expect([material.ior, material.opacity]).toEqual([1.5, 1]);
    expect(material.transmission).toBeCloseTo(0.8, 12);
    expect(material.thickness).toBe(1.5);
    // Glass is not blended: it would not write depth, and the ground would be drawn over it.
    expect([material.transparent, material.depthWrite]).toEqual([false, true]);
    expect(tasks).toEqual([jasmine.objectContaining({ slot: 'transmissionMap', ref: 'o.png', postProcess: 'invertedGrayscale', colorSpace: NoColorSpace })]);

    const solid = build({ ior: { value: 1.5 }, opacity: { value: 1, texture: 'o.png' }, transmission: { value: 1, texture: 't.png' } });
    expect([solid.material.transmission, solid.material.thickness]).toEqual([0, 0.1]);
    expect([solid.material.transparent, solid.material.depthWrite]).toEqual([false, true]);
    expect(solid.tasks).toEqual([]);

    const meters = build({ ior: { value: 1.5 }, opacity: { value: 0 } }, {}, { unitCm: 100 });
    expect(meters.material.thickness).toBeCloseTo(0.015, 12);
    const custom = build({ ior: { value: 1.5 }, opacity: { value: 0.5 } }, {}, { settings: { glassThickness: 4 } });
    expect(custom.material.thickness).toBe(4);
  });

  it('MA-74 a refracting surface without an opacity texture uses the transmission texture as it is (scenario 13)', () => {
    const { tasks } = build({ ior: { value: 1.5 }, opacity: { value: 0.3 }, transmission: { value: 0, texture: 't.png' } });
    expect(tasks).toEqual([jasmine.objectContaining({ slot: 'transmissionMap', ref: 't.png', postProcess: null, colorSpace: NoColorSpace })]);
  });

  it('MA-76 MA-77 MA-78 works out the transparency flags from what the material holds', () => {
    const material = new MeshPhysicalMaterial();
    material.alphaTest = 0.5;
    const version = material.version;
    updateTransparency(material);
    expect([material.transparent, material.depthWrite, material.alphaTest]).toEqual([false, true, 0]);
    expect(material.version).toBeGreaterThan(version);
    expect(material.alphaToCoverage).toBe(false);

    // What the material holds, whether it is blended, whether it writes depth.
    const cases: [(m: MeshPhysicalMaterial) => void, boolean, boolean][] = [
      [(m) => (m.opacity = 0.99), true, false],
      [(m) => (m.alphaMap = {} as never), true, false],
      [(m) => (m.opacity = 1), false, true],
      // Light passing through is not blending: such a surface is drawn before every blended
      // object and must hide what is behind it.
      [(m) => (m.transmission = 0.01), false, true],
      [(m) => ((m.transmission = 0.5), (m.transmissionMap = {} as never)), false, true],
      [(m) => ((m.transmission = 0.5), (m.opacity = 0.5)), true, true],
      [(m) => ((m.transmission = 0.5), (m.alphaMap = {} as never)), true, true],
    ];
    for (const [change, transparent, depthWrite] of cases) {
      const fresh = new MeshPhysicalMaterial();
      change(fresh);
      updateTransparency(fresh);
      expect([fresh.transparent, fresh.depthWrite]).toEqual([transparent, depthWrite]);
    }
  });

  it('MA-426 uses the first layers up to the limit and names the rest', () => {
    const record = baseRecord({});
    for (const id of ['second', 'third', 'fourth', 'fifth']) record.layers.push(createBlankLayer('upper', { id }));
    const limited = usedLayers(record, 3);
    expect(limited.used.map((layer) => layer.id)).toEqual(['base', 'second', 'third']);
    expect(limited.ignored.map((layer) => layer.id)).toEqual(['fourth', 'fifth']);
    expect(usedLayers(record).ignored.length).toBe(2);
    expect(usedLayers(record, 0).used.length).toBe(1);
    expect(usedLayers({ version: 1 } as unknown as MaterialRecord).used).toEqual([]);
  });
});

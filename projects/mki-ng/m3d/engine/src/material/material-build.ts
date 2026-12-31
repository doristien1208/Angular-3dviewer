import { MeshPhysicalMaterial, NoColorSpace, SRGBColorSpace, type ColorSpace } from 'three';
import {
  DEFAULT_COLOR,
  getChannelColor,
  getChannelValue,
  resolveBaseColorShading,
  type MaterialLayer,
  type MaterialRecord,
  type TextureChannelName,
  type UvSettings,
} from '@mki-ng/m3d/data';
import { DEFAULT_MATERIAL_ENGINE_CONFIG, type MaterialEngineConfig } from './material-config';
import type { TexturePostProcess } from './grayscale-texture';
import { isEngineTextureRef, type EngineTextureRef } from './texture-cache';

/** The texture slots of a material that the engine fills from the base layer. */
export const BASE_TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'aoMap',
  'metalnessMap',
  'alphaMap',
  'displacementMap',
  'transmissionMap',
  'anisotropyMap',
] as const;

export type BaseTextureSlot = (typeof BASE_TEXTURE_SLOTS)[number];

/** One texture a material still needs: where it comes from and how it is put on (MA-44). */
export interface TextureTask {
  ref: EngineTextureRef;
  colorSpace: ColorSpace;
  postProcess: TexturePostProcess | null;
  /** Index of the layer the texture belongs to; 0 is the base layer. */
  layerIndex: number;
  slot: BaseTextureSlot;
  /** UV settings of the layer; `null` leaves the texture untransformed (MA-113). */
  uv: UvSettings | null;
}

export type MaterialBuildSettings = Pick<
  MaterialEngineConfig,
  | 'materialSide'
  | 'maxLayers'
  | 'glassIorThreshold'
  | 'iorMax'
  | 'glassThickness'
  | 'glassIdleThickness'
  | 'minTransmissionThickness'
>;

export interface MaterialBuildContext {
  /** Centimeters per model unit; 1 when unknown. */
  unitCm?: number;
  /** Scale of the part relative to the model root; 1 when unknown. */
  partScale?: number;
  settings?: Partial<MaterialBuildSettings>;
}

export interface MaterialBuild {
  /** The material with every number set and no texture yet. */
  material: MeshPhysicalMaterial;
  tasks: TextureTask[];
}

/** Thrown for a record the engine cannot build a material from. */
export class MaterialRecordError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MaterialRecordError';
  }
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const positive = (value: number | undefined): number => (value !== undefined && Number.isFinite(value) && value > 0 ? value : 1);

function settingsOf(context: MaterialBuildContext): MaterialBuildSettings {
  return { ...DEFAULT_MATERIAL_ENGINE_CONFIG, ...context.settings };
}

/** The layers of a record that are used: the first ones, up to the limit (MA-426). */
export function usedLayers(
  record: MaterialRecord,
  maxLayers: number = DEFAULT_MATERIAL_ENGINE_CONFIG.maxLayers,
): { used: MaterialLayer[]; ignored: MaterialLayer[] } {
  const layers = Array.isArray(record?.layers) ? record.layers : [];
  const limit = Math.max(1, Math.floor(maxLayers));
  return { used: layers.slice(0, limit), ignored: layers.slice(limit) };
}

function baseLayerOf(record: MaterialRecord, settings: MaterialBuildSettings): MaterialLayer {
  const base = usedLayers(record, settings.maxLayers).used[0];
  if (base === undefined || base === null || typeof base !== 'object') {
    throw new MaterialRecordError('The material record has no layer.');
  }
  return base;
}

/** Texture reference of a channel, or `null`. Only the channels that may carry one are read (MA-63). */
function channelTexture(layer: MaterialLayer, channel: TextureChannelName): EngineTextureRef | null {
  const texture: unknown = (layer.channels as Record<string, { texture?: unknown } | undefined> | undefined)?.[channel]?.texture;
  return isEngineTextureRef(texture) ? texture : null;
}

interface Transparency {
  ior: number;
  /** True when the surface refracts; false when it fades. */
  glass: boolean;
  opacity: number;
  transmission: number;
  /** Centimeters. */
  thickness: number;
}

/** Opacity, transmission and thickness of the base layer, in either of its two modes (MA-67 to MA-71). */
function transparencyOf(layer: MaterialLayer, settings: MaterialBuildSettings): Transparency {
  const ior = clamp(getChannelValue(layer, 'ior'), 1, settings.iorMax);
  const opacity = clamp(getChannelValue(layer, 'opacity'), 0, 1);
  if (ior > settings.glassIorThreshold) {
    const transmission = clamp(1 - opacity, 0, 1);
    return {
      ior,
      glass: true,
      opacity: 1,
      transmission,
      thickness: transmission > 0 ? settings.glassThickness : settings.glassIdleThickness,
    };
  }
  const transmission = getChannelValue(layer, 'transmission');
  return {
    ior,
    glass: false,
    opacity,
    transmission,
    thickness: transmission > 0 ? Math.max(transmission, settings.minTransmissionThickness) : 0,
  };
}

function tasksOf(layer: MaterialLayer, settings: MaterialBuildSettings): TextureTask[] {
  const tasks: TextureTask[] = [];
  const uv = layer.uv ?? null;
  const add = (ref: EngineTextureRef | null, slot: BaseTextureSlot, colorSpace: ColorSpace, postProcess: TexturePostProcess | null = null): void => {
    if (ref !== null) tasks.push({ ref, colorSpace, postProcess, layerIndex: 0, slot, uv });
  };

  // A tinted base color is shown in gray, so the color alone sets hue and saturation (MA-50).
  add(channelTexture(layer, 'baseColor'), 'map', SRGBColorSpace, layer.grayscaleTint === true ? 'delitGrayscale' : null);
  add(channelTexture(layer, 'normal'), 'normalMap', NoColorSpace);
  add(channelTexture(layer, 'roughness'), 'roughnessMap', NoColorSpace);
  add(channelTexture(layer, 'metalness'), 'metalnessMap', NoColorSpace);
  add(channelTexture(layer, 'occlusion'), 'aoMap', NoColorSpace);

  const transparency = transparencyOf(layer, settings);
  const opacityTexture = channelTexture(layer, 'opacity');
  const transmissionTexture = channelTexture(layer, 'transmission');
  if (transparency.glass) {
    // Alpha blending and refraction together would show two layers of transparency, so a
    // refracting surface never gets an alpha texture (MA-73). Without transmission three.js
    // ignores the transmission texture, so none is loaded.
    if (transparency.transmission > 0) {
      if (opacityTexture !== null) add(opacityTexture, 'transmissionMap', NoColorSpace, 'invertedGrayscale');
      else add(transmissionTexture, 'transmissionMap', NoColorSpace);
    }
  } else {
    add(opacityTexture, 'alphaMap', NoColorSpace, 'grayscale');
    if (transparency.transmission > 0) add(transmissionTexture, 'transmissionMap', NoColorSpace);
  }

  add(channelTexture(layer, 'height'), 'displacementMap', NoColorSpace);
  return tasks;
}

/**
 * The textures a record needs, in loading order, without building anything (MA-42). Channels
 * without a texture add nothing (MA-43). Only the base layer is listed for now.
 */
export function listTextureTasks(record: MaterialRecord, context: MaterialBuildContext = {}): TextureTask[] {
  const settings = settingsOf(context);
  return tasksOf(baseLayerOf(record, settings), settings);
}

/**
 * Sets the transparency flags from what the material holds. A material is blended when it fades
 * or has an alpha texture; alpha blending only, never a cut-off (MA-76, MA-78).
 *
 * A surface that transmits light is not blended for that alone: the renderer draws it from a
 * copy of what is behind it. It is drawn before every blended object, the ground included, so
 * it has to write depth, or whatever is blended behind it would be painted over it.
 */
export function updateTransparency(material: MeshPhysicalMaterial): void {
  const transparent = material.opacity < 1 || material.alphaMap !== null;
  material.transparent = transparent;
  material.depthWrite = !transparent || material.transmission > 0;
  material.alphaTest = 0;
  material.needsUpdate = true;
}

/**
 * The same flags as `updateTransparency`, for a material that is already on screen: a new shader
 * is asked for only when a flag changed. Returns whether one did.
 */
export function refreshTransparency(material: MeshPhysicalMaterial): boolean {
  const transparent = material.opacity < 1 || material.alphaMap !== null;
  const depthWrite = !transparent || material.transmission > 0;
  const changed = material.transparent !== transparent || material.depthWrite !== depthWrite || material.alphaTest !== 0;
  material.transparent = transparent;
  material.depthWrite = depthWrite;
  material.alphaTest = 0;
  if (changed) material.needsUpdate = true;
  return changed;
}

/** A material with nothing set yet, ready for `writeMaterialValues`. */
export function createRecordMaterial(context: MaterialBuildContext = {}): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({ color: 0xffffff, side: settingsOf(context).materialSide });
}

/**
 * Writes every number and color of a record onto a material and touches no texture. The numbers
 * are exactly the record's, with no neutral factor filled in (MA-38). A new material and one that
 * is edited in place go through this one function, so they cannot drift apart (MA-281).
 */
export function writeMaterialValues(
  material: MeshPhysicalMaterial,
  record: MaterialRecord,
  context: MaterialBuildContext = {},
): void {
  const settings = settingsOf(context);
  const layer = baseLayerOf(record, settings);
  // Displacement and thickness are lengths in the part's own space.
  const unitsPerCm = 1 / positive(context.unitCm) / positive(context.partScale);

  // A base color texture given as a function is one the data layer cannot see.
  const shading = resolveBaseColorShading(layer);
  const untintedMap = layer.grayscaleTint !== true && channelTexture(layer, 'baseColor') !== null;
  material.color.set(untintedMap ? DEFAULT_COLOR : shading.color);
  material.roughness = getChannelValue(layer, 'roughness');
  material.metalness = getChannelValue(layer, 'metalness');
  const normalStrength = getChannelValue(layer, 'normal');
  material.normalScale.set(normalStrength, normalStrength);
  material.aoMapIntensity = getChannelValue(layer, 'occlusion');

  // Mid gray of the height texture means no displacement (MA-56).
  material.displacementScale = getChannelValue(layer, 'height') * unitsPerCm;
  material.displacementBias = -material.displacementScale / 2;

  const transparency = transparencyOf(layer, settings);
  material.ior = transparency.ior;
  material.opacity = transparency.opacity;
  material.transmission = transparency.transmission;
  material.thickness = transparency.thickness * unitsPerCm;

  material.sheen = getChannelValue(layer, 'sheen');
  material.sheenColor.set(getChannelColor(layer, 'sheen'));
  material.sheenRoughness = getChannelValue(layer, 'sheenRoughness');
  material.clearcoat = getChannelValue(layer, 'clearcoat');
  material.clearcoatRoughness = getChannelValue(layer, 'clearcoatRoughness');
  material.anisotropy = getChannelValue(layer, 'anisotropy');
  // Stored in turns.
  material.anisotropyRotation = getChannelValue(layer, 'anisotropyRotation') * 2 * Math.PI;
}

/**
 * Builds the material of one part from a record. It sets numbers only and starts no download:
 * the textures come back as a task list for the caller to schedule (MA-36).
 */
export function buildMaterial(record: MaterialRecord, context: MaterialBuildContext = {}): MaterialBuild {
  const material = createRecordMaterial(context);
  writeMaterialValues(material, record, context);
  updateTransparency(material);
  return { material, tasks: listTextureTasks(record, context) };
}

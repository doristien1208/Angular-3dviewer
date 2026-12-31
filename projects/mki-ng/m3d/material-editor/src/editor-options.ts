import type { TextureChannelName, TextureOrigin } from '@mki-ng/m3d/data';
import {
  DEFAULT_EDIT_SESSION_TEXTS,
  DEFAULT_LEAVE_TEXTS,
  type EditSessionTexts,
  type LeaveTexts,
  type ReadableValue,
} from '@mki-ng/m3d/engine';

/** One color of a palette. */
export interface PaletteColor {
  id: string;
  /** The code the color is known by. */
  code: string;
  name: string;
  /** A second code some palettes carry. */
  secondaryCode?: string;
  /** The color itself, as a hex code. */
  hex: string;
}

export interface PaletteState {
  colors: readonly PaletteColor[];
  loading: boolean;
  /** What went wrong while loading, or `null`. */
  error: string | null;
  /** What the colors belong to, for example a season; `null` hides the line. */
  contextLabel: string | null;
  /** False while there is nothing the palette could list colors for. */
  hasContext: boolean;
}

/** Where the colors of the palette come from. The host supplies it; without one there is no palette. */
export interface PaletteSource {
  /** Asked for whenever the palette opens. The source itself avoids loading twice. */
  load(): void | Promise<void>;
  readonly state: ReadableValue<PaletteState>;
}

export type EditorIconName =
  | 'close'
  | 'chevron'
  | 'reset'
  | 'upload'
  | 'remove'
  | 'check'
  | 'studio'
  | 'environment'
  | 'image'
  | 'success'
  | 'error'
  | 'warning'
  | 'info';

/** Every text the editor shows. Replace any of them through the `labels` input. */
export const DEFAULT_EDITOR_LABELS = Object.freeze({
  panel: 'Material Setting',
  close: 'Close',
  unsaved: 'Unsaved',
  unsavedHint: 'The changes are shown in the view but are not applied yet.',
  partName: 'Mesh',
  partLabel: 'Component',
  preview: 'Material preview',
  studio: 'Studio',
  loading: 'Loading material…',
  readOnlyNote: 'Materials cannot be changed here.',

  basic: 'Basic Channel',
  uv: 'UV',
  advanced: 'Extra Effect',

  baseColor: 'Base Color',
  tint: 'Color Enhancement',
  palettePlaceholder: 'Choose a color',
  paletteFilter: 'Search colors',
  paletteCount: (count: number) => `${count} ${count === 1 ? 'color' : 'colors'}`,
  paletteNoContext: 'No palette is available here.',
  paletteEmpty: 'No color found.',
  paletteClear: 'Clear',
  normal: 'Normal Map',
  normalValue: 'Scale',
  roughness: 'Roughness',
  metalness: 'Metallic',
  occlusion: 'AO Map',
  occlusionValue: 'Intensity',
  height: 'Height Scale',
  opacity: 'Opacity',
  opacityRefractive: 'Transparency',
  opacityHint: 'Alpha blending. 1 is fully opaque.',
  opacityRefractiveHint: 'Controls how much light passes through. 0 is fully clear.',
  transmission: 'Translucent',
  ior: 'IOR',

  texture: 'Texture',
  textureUpload: 'Upload',
  textureReplace: 'Replace',
  textureRemove: 'Remove',
  textureLoading: 'Loading',
  textureFailed: 'Could not be loaded',
  textureOriginLoaded: 'Loaded',
  textureOriginUploaded: 'Uploaded',
  textureOriginGenerated: 'Generated',
  textureLoadFailed: (channel: string) => `The ${channel} texture could not be loaded.`,
  environmentFailed: (name: string) => `The "${name}" environment could not be loaded.`,

  offsetX: 'Offset X',
  offsetY: 'Offset Y',
  repeatMax: 'Scale Max',
  linkRepeat: 'Link X / Y',
  repeatX: 'Scale X',
  repeatY: 'Scale Y',
  rotation: 'Rotation',
  tileSize: 'Tile size (cm)',
  tileWidth: 'Width',
  tileHeight: 'Height',
  autoFill: 'Auto-fill Repeat',
  autoFillMissing: 'Needs the size of the part and of the texture',
  autoFillOutOfRange: 'The size of the part or texture cannot be used',
  surfaceEstimated: 'The size of the part is estimated from its mesh.',

  sheen: 'Sheen',
  sheenColor: 'Sheen Color',
  sheenRoughness: 'Sheen Roughness',
  clearcoat: 'Clear Coat',
  clearcoatRoughness: 'CC Roughness',
  anisotropy: 'Anisotropy',
  anisotropyRotation: 'Aniso Rotation',

  scope: 'Apply to',
  scopePart: 'This mesh',
  scopeSelected: 'Selected',
  scopeGroup: 'This group',
  scopePartHint: 'Only the mesh being edited',
  scopeSelectedHint: (count: number) => `${count} selected meshes, this one included`,
  scopeGroupHint: 'Every mesh of the same group',
  scopeNote: (partName: string, count: number) =>
    `The material of "${partName}" goes to ${count} meshes. Repeat counts are filled in for the size of each.`,

  reset: 'Reset',
  resetHint: 'Back to the material that was applied last',
  cancel: 'Cancel',
  apply: 'Apply to Scene',
  applyMany: (count: number) => `Apply to ${count} Meshes`,
  saving: 'Saving…',

  dialogTitle: 'Please Confirm',
  dialogConfirm: 'Confirm',
  dialogCancel: 'Cancel',
  dismiss: 'Dismiss',

  session: DEFAULT_EDIT_SESSION_TEXTS as EditSessionTexts,
  leave: DEFAULT_LEAVE_TEXTS as LeaveTexts,
});

type LabelValue<T> = T extends (...args: infer A) => string ? (...args: A) => string : T extends string ? string : T;
export type EditorLabels = { [K in keyof typeof DEFAULT_EDITOR_LABELS]: LabelValue<(typeof DEFAULT_EDITOR_LABELS)[K]> };
/** What the `labels` input takes: any of the texts, and any of the two nested tables. */
export type EditorLabelOverrides = Partial<Omit<EditorLabels, 'session' | 'leave'>> & {
  session?: Partial<EditSessionTexts>;
  leave?: Partial<LeaveTexts>;
};

export function resolveEditorLabels(overrides: EditorLabelOverrides | null | undefined): EditorLabels {
  const { session, leave, ...rest } = overrides ?? {};
  const merged = { ...DEFAULT_EDITOR_LABELS } as Record<string, unknown>;
  for (const [key, value] of Object.entries(rest)) {
    if (value !== undefined && value !== null) merged[key] = value;
  }
  merged['session'] = { ...DEFAULT_EDIT_SESSION_TEXTS, ...session };
  merged['leave'] = { ...DEFAULT_LEAVE_TEXTS, ...leave };
  return merged as unknown as EditorLabels;
}

export interface EditorConfig {
  /** Above this index of refraction, opacity controls how much light passes through. */
  refractionThreshold: number;
  /** A repeat limit above this makes the repeat counts step in whole numbers. */
  coarseStepThreshold: number;
  textureAcceptTypes: readonly string[];
  /** Largest file that can be used as a texture, in bytes. */
  textureMaxBytes: number;
  /** Longest side of an image that can be used as a texture, in pixels. */
  textureMaxDimension: number;
  /** How long after the last change the preview event is sent, in milliseconds. */
  previewEventDelay: number;
}

export const DEFAULT_EDITOR_CONFIG: Readonly<EditorConfig> = Object.freeze({
  refractionThreshold: 1.001,
  coarseStepThreshold: 100,
  textureAcceptTypes: ['image/png', 'image/jpeg', 'image/webp'] as readonly string[],
  textureMaxBytes: 32 * 1024 * 1024,
  textureMaxDimension: 8192,
  previewEventDelay: 250,
});

export type TextureRowStatus = 'loading' | 'ready' | 'failed';

/** The name of a channel on screen. */
export function channelLabel(labels: EditorLabels, channel: TextureChannelName): string {
  switch (channel) {
    case 'baseColor':
      return labels.baseColor;
    case 'normal':
      return labels.normal;
    case 'roughness':
      return labels.roughness;
    case 'metalness':
      return labels.metalness;
    case 'occlusion':
      return labels.occlusion;
    case 'height':
      return labels.height;
    case 'opacity':
      return labels.opacity;
    case 'transmission':
      return labels.transmission;
  }
}

export function originLabel(labels: EditorLabels, origin: TextureOrigin | null | undefined): string | null {
  if (origin === 'uploaded') return labels.textureOriginUploaded;
  if (origin === 'generated') return labels.textureOriginGenerated;
  return origin === 'loaded' ? labels.textureOriginLoaded : null;
}

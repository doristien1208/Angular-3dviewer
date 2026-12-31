import {
  DEFAULT_COLOR,
  NEUTRAL_FACTORS,
  RECORD_VERSION,
  REPEAT_MIN,
  SCALAR_CHANNEL_SPECS,
  TEXTURE_CHANNEL_NAMES,
  applyAutoFill,
  clampRepeatMaxInput,
  cloneValue,
  computeAutoFill,
  createBlankLayer,
  getChannelColor,
  getChannelTexture,
  getChannelValue,
  isAxisSwapped,
  isNeutralFactorChannel,
  matchSavedAssignments,
  mergeSavedAssignment,
  normalizeHexColor,
  normalizeRecord,
  parseImageDpi,
  tileSizeFromImage,
  toSerializableRecord,
  verifySavedAssignment,
  type BaseColorChannel,
  type MaterialLayer,
  type MaterialRecord,
  type MaterialStorage,
  type PartAssignment,
  type ResolvedSurfaceSize,
  type ScalarChannelName,
  type TextureChannelName,
  type TextureOrigin,
} from '@mki-ng/m3d/data';
import type { PanelStateStore } from '../selection/panel-state';
import type { SelectionState, SelectionStore } from '../selection/selection-store';
import type { EditHandler, LeaveTexts } from './edit-gate';
import type { BatchApplyResult, MaterialEngine } from './material-engine';
import { ValueStore, type ReadableValue } from './observable-value';

/** Which parts an apply reaches: the edited one, the multi-selection, or the edited part's group. */
export type ApplyScope = 'part' | 'selected' | 'group';

export type AutoFillStatus = 'ready' | 'missingSize' | 'outOfRange';

/** Something that shows the record being edited, such as the preview sphere. */
export interface EditPreviewTarget {
  setRecord(record: MaterialRecord): void;
  /** Resolves once every texture of the record arrived or failed. */
  whenSettled(): Promise<void>;
}

export interface EditSessionConfig {
  /** Above this index of refraction, opacity controls how much light passes through. */
  refractionThreshold: number;
  textureAcceptTypes: readonly string[];
  /** Largest file that can be used as a texture, in bytes. */
  textureMaxBytes: number;
  /** Longest side of an image that can be used as a texture, in pixels. */
  textureMaxDimension: number;
  /** How long after the last change the preview event is sent, in milliseconds. */
  previewEventDelay: number;
}

export const DEFAULT_EDIT_SESSION_CONFIG: Readonly<EditSessionConfig> = Object.freeze({
  refractionThreshold: 1.001,
  textureAcceptTypes: ['image/png', 'image/jpeg', 'image/webp'] as readonly string[],
  textureMaxBytes: 32 * 1024 * 1024,
  textureMaxDimension: 8192,
  previewEventDelay: 250,
});

const EXTENSION_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

/** Every message the session shows. Replace any of them through the `texts` option. */
export const DEFAULT_EDIT_SESSION_TEXTS = Object.freeze({
  readOnly: 'Materials cannot be changed here.',
  queryFailed: 'The material of this part could not be loaded.',
  saveFailed: 'The material could not be saved.',
  saveIncomplete: 'The material was not stored completely. Apply it again.',
  saveException: 'The material could not be saved. Check the connection and try again.',
  batchException: 'The material was applied to this part, but not to the other parts.',
  batchNone: 'No other part could be updated. The model may have changed.',
  batchSkipped: (names: readonly string[]) => `Not in the model, so left as they are: ${names.join(', ')}`,
  batchNotSaved: (names: readonly string[], reason: string) =>
    `Shown in the view but not saved: ${names.join(', ')}${reason ? ` (${reason})` : ''}`,
  batchSaved: (count: number) => `Material applied to ${count} ${count === 1 ? 'part' : 'parts'}.`,
  confirmBatchTitle: 'Apply to several parts',
  confirmBatchMessage: (partName: string, count: number) =>
    `The material of "${partName}" will be applied to ${count} parts and replace what they have now.`,
  confirmBatchApply: 'Apply',
  confirmBatchCancel: 'Cancel',
  textureType: 'Only PNG, JPEG and WebP images can be used as a texture.',
  textureTooLarge: (megabytes: number) => `The file is larger than ${megabytes} MB.`,
  textureTooBig: (width: number, height: number, limit: number) =>
    `The image is ${width} × ${height} px. The longest side may be ${limit} px.`,
  textureUnreadable: 'The file could not be read as an image.',
  autoFillOutOfRange: 'The size of the part or of the texture gives repeat counts that cannot be used.',
});

type TextValue<T> = T extends (...args: infer A) => string ? (...args: A) => string : string;
export type EditSessionTexts = { [K in keyof typeof DEFAULT_EDIT_SESSION_TEXTS]: TextValue<(typeof DEFAULT_EDIT_SESSION_TEXTS)[K]> };

export interface DecodedImageSize {
  width: number;
  height: number;
}

export interface EditSessionOptions {
  engine: MaterialEngine;
  selection: SelectionStore;
  panels: PanelStateStore;
  /** Where applied materials are saved. Without one they stay in memory. */
  storage?: MaterialStorage | null;
  /** Looks up the stored material of a part the engine holds no record for. */
  loadMaterial?: ((partKey: string) => Promise<PartAssignment | null | undefined>) | null;
  readOnly?: boolean;
  /** Names what the host is working on. A save that returns after it changed is dropped. */
  contextId?: (() => string | null) | null;
  config?: Partial<EditSessionConfig>;
  texts?: Partial<EditSessionTexts>;
  leaveTexts?: Partial<LeaveTexts>;
  /** A material was applied to a part and stored. */
  onApplied?: (assignment: PartAssignment) => void;
  /** The unsaved material on screen changed. Sent a moment after the last change, not on every frame. */
  onPreviewChanged?: (partKey: string, record: MaterialRecord) => void;
  onDirtyChange?: (dirty: boolean) => void;
  /** Reads the pixel size of an image file. */
  measureImage?: (file: Blob) => Promise<DecodedImageSize>;
  requestFrame?: (callback: () => void) => number;
  cancelFrame?: (handle: number) => void;
  setTimer?: (callback: () => void, milliseconds: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  now?: () => number;
}

export interface EditSessionState {
  /** The part being edited; `null` when the selection names none that is in the model. */
  partKey: string | null;
  partName: string | null;
  partLabel: string | null;
  /** A lookup, an upload, the first textures of a part or a batch is in progress. */
  loading: boolean;
  saving: boolean;
  /** The panel differs from what was loaded or last applied. */
  dirty: boolean;
  readOnly: boolean;
  /** Looking up the stored material failed, so applying could store a second record. */
  queryFailed: boolean;
  /** Whether the part has a material record already. */
  hasRecord: boolean;
  /** The layer being edited. A new object after every change. */
  layer: MaterialLayer;
  /** How the texture of each channel got there. Not part of the record. */
  origins: Readonly<Partial<Record<TextureChannelName, TextureOrigin>>>;
  /** Opacity controls transmission instead of fading. */
  refractive: boolean;
  surfaceSize: ResolvedSurfaceSize | null;
  autoFill: AutoFillStatus;
  scope: ApplyScope;
  /** Size of the multi-selection, the edited part included. */
  selectedTotal: number;
  selectedAvailable: boolean;
  groupAvailable: boolean;
  /** The other parts an apply reaches. */
  batchTargets: readonly string[];
  canApply: boolean;
}

async function measureWithBitmap(file: Blob): Promise<DecodedImageSize> {
  const bitmap = await createImageBitmap(file);
  try {
    return { width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const SCALAR_NAMES = Object.keys(SCALAR_CHANNEL_SPECS) as ScalarChannelName[];

/**
 * One material edit: the layer on the panel, whether it differs from what is stored, the preview
 * in the view, and applying. It draws nothing and knows no framework; a panel shows `state` and
 * calls the methods.
 */
export class MaterialEditSession implements EditHandler {
  readonly state: ReadableValue<EditSessionState>;
  readonly config: Readonly<EditSessionConfig>;
  readonly texts: Readonly<EditSessionTexts>;

  private readonly engine: MaterialEngine;
  private readonly store: ValueStore<EditSessionState>;
  private readonly unsubscribe: (() => void)[] = [];
  private readonly objectIds = new WeakMap<object, number>();
  private nextObjectId = 1;

  private partKey: string | null = null;
  private layer: MaterialLayer = createBlankLayer('base');
  /** Layers above the edited one. They are kept and stored as they are. */
  private otherLayers: MaterialLayer[] = [];
  /** Fields of the record that are not layers. */
  private recordRest: Record<string, unknown> = {};
  private assignmentRest: Record<string, unknown> = {};
  private origins: Partial<Record<TextureChannelName, TextureOrigin>> = {};
  private recordId = '';
  /** Fingerprint of what was loaded or last applied; `null` while a part is loading. */
  private baseline: string | null = null;
  private awaitingBaseline = false;
  /** Goes up whenever work in progress stops mattering. */
  private generation = 0;
  private querying = false;
  private settling = false;
  private processing = 0;
  private batching = false;
  private saving = false;
  private queryFailed = false;
  private readOnly: boolean;
  private manualScope: ApplyScope | null = null;
  private lastSelectedTotal = 0;
  private preview: EditPreviewTarget | null = null;
  private previewExpected = false;
  private frame: number | null = null;
  private previewTimer: unknown = null;
  private lastDirty = false;
  private destroyed = false;

  constructor(private readonly options: EditSessionOptions) {
    this.engine = options.engine;
    this.config = { ...DEFAULT_EDIT_SESSION_CONFIG, ...options.config };
    this.texts = { ...DEFAULT_EDIT_SESSION_TEXTS, ...options.texts } as EditSessionTexts;
    this.readOnly = options.readOnly === true;
    this.store = new ValueStore<EditSessionState>(this.snapshot());
    this.state = this.store;
  }

  // ---------------------------------------------------------------------------------------------
  // Life cycle

  /** Starts following the selection and takes the place of the editor at the leave gate. */
  start(): void {
    this.engine.editGate.register(this, this.options.leaveTexts);
    this.unsubscribe.push(this.options.selection.subscribe((state) => this.onSelection(state)));
    this.onSelection(this.options.selection.state);
  }

  /**
   * Ends the edit. An unsaved preview never stays in the view, and the lock is always let go,
   * or switching parts would stay blocked. A save that is on its way still completes.
   */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.engine.editGate.unregister(this);
    for (const stop of this.unsubscribe.splice(0)) stop();
    this.dropViewPreview();
    this.generation++;
    this.cancelFrameRequest();
    this.cancelPreviewEvent();
    this.engine.editGate.setLocked(false);
    this.preview = null;
  }

  setReadOnly(readOnly: boolean): void {
    if (this.readOnly === readOnly) return;
    this.readOnly = readOnly;
    this.publish();
  }

  /**
   * Says that something will show the record, so syncing to the view waits for it. Call before
   * `start` when a preview sphere is built a moment later.
   */
  expectPreview(): void {
    this.previewExpected = true;
  }

  /** Connects what shows the record. It gets everything the panel holds, at once. */
  attachPreview(preview: EditPreviewTarget | null): void {
    this.preview = preview;
    if (!preview || this.destroyed) return;
    preview.setRecord(this.record());
    if (this.settling) this.waitForTextures(this.generation);
    this.scheduleSync();
  }

  // ---------------------------------------------------------------------------------------------
  // What the leave gate asks

  partName(): string | null {
    return this.partKey === null ? null : (this.engine.partInfo(this.partKey)?.name ?? this.partKey);
  }

  hasUnsavedChanges(): boolean {
    return this.baseline !== null && this.baseline !== this.fingerprint();
  }

  isSaving(): boolean {
    return this.saving;
  }

  isLoading(): boolean {
    return this.querying || this.settling || this.processing > 0 || this.batching;
  }

  /** Takes the unsaved preview off the view. What the panel holds stays as it is. */
  discard(): void {
    this.dropViewPreview();
  }

  /** There is one editor and one preview at a time, so a preview in the view is this session's. */
  private dropViewPreview(): void {
    if (this.engine.previewPartKey !== null) this.engine.discardPreview();
  }

  // ---------------------------------------------------------------------------------------------
  // Reading

  /** The complete record as it would be applied now. */
  record(): MaterialRecord {
    return { ...cloneValue(this.recordRest), version: RECORD_VERSION, layers: [cloneValue(this.layer), ...this.otherLayers] };
  }

  // ---------------------------------------------------------------------------------------------
  // Channels

  setScalar(name: ScalarChannelName, value: number): void {
    if (!Number.isFinite(value)) return;
    const spec = SCALAR_CHANNEL_SPECS[name];
    const next = clamp(value, spec.min, spec.max);
    this.mutate((layer) => {
      const channel = layer.channels[name] as { value: number; color?: string } | undefined;
      if (channel) channel.value = next;
      else if (name === 'sheen') layer.channels.sheen = { value: next, color: DEFAULT_COLOR };
      else layer.channels[name] = { value: next };
    });
  }

  /** A color picked by hand: it no longer stands for a swatch. */
  setBaseColor(color: string): void {
    const hex = normalizeHexColor(color);
    if (hex === null) return;
    this.mutate((layer) => {
      const channel = this.baseColor(layer);
      channel.color = hex;
      delete channel.swatchId;
    });
  }

  /** A color from the palette. Returns false for a color that is not a valid hex code. */
  selectSwatch(swatchId: string, color: string): boolean {
    const hex = normalizeHexColor(color);
    if (hex === null) return false;
    this.mutate((layer) => {
      const channel = this.baseColor(layer);
      channel.color = hex;
      if (swatchId === '') delete channel.swatchId;
      else channel.swatchId = swatchId;
    });
    return true;
  }

  /** Forgets which swatch the color came from. The color stays. */
  clearSwatch(): void {
    this.mutate((layer) => {
      delete this.baseColor(layer).swatchId;
    });
  }

  setGrayscaleTint(enabled: boolean): void {
    this.mutate((layer) => {
      layer.grayscaleTint = enabled;
    });
  }

  setSheenColor(color: string): void {
    const hex = normalizeHexColor(color);
    if (hex === null) return;
    this.mutate((layer) => {
      const channel = layer.channels.sheen;
      if (channel) channel.color = hex;
      else layer.channels.sheen = { value: SCALAR_CHANNEL_SPECS.sheen.defaultValue, color: hex };
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Textures

  /**
   * Uses an image file as the texture of a channel. The file is checked first; a file that does
   * not pass is not used and the user is told why. Resolves to whether the channel has it now.
   */
  async uploadTexture(channel: TextureChannelName, file: File): Promise<boolean> {
    if (this.blocked()) return false;
    const config = this.config;
    const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? '';
    const type = file.type !== '' ? file.type : (EXTENSION_TYPES[extension] ?? '');
    if (!config.textureAcceptTypes.includes(type)) {
      this.notify('error', this.texts.textureType, 'texture-type');
      return false;
    }
    if (file.size > config.textureMaxBytes) {
      const megabytes = Math.round((config.textureMaxBytes / (1024 * 1024)) * 10) / 10;
      this.notify('error', this.texts.textureTooLarge(megabytes), 'texture-too-large');
      return false;
    }

    const generation = this.generation;
    this.processing++;
    this.publish();
    try {
      let size: DecodedImageSize;
      try {
        size = await (this.options.measureImage ?? measureWithBitmap)(file);
      } catch {
        if (generation === this.generation) this.notify('error', this.texts.textureUnreadable, 'texture-unreadable');
        return false;
      }
      if (generation !== this.generation) return false;
      if (Math.max(size.width, size.height) > config.textureMaxDimension) {
        this.notify(
          'error',
          this.texts.textureTooBig(size.width, size.height, config.textureMaxDimension),
          'texture-too-big',
        );
        return false;
      }
      // A base color image can carry its print resolution, which gives the real size of one tile.
      let tileSize: MaterialLayer['tileSize'] = null;
      if (channel === 'baseColor' && this.layer.tileSize === null) {
        try {
          tileSize = tileSizeFromImage(size.width, size.height, parseImageDpi(await file.arrayBuffer()));
        } catch {
          tileSize = null;
        }
        if (generation !== this.generation) return false;
      }

      this.origins = { ...this.origins, [channel]: 'uploaded' };
      this.change((layer) => {
        if (channel === 'baseColor') this.baseColor(layer).texture = file;
        else {
          const existing = layer.channels[channel];
          const target = existing ?? (layer.channels[channel] = { value: SCALAR_CHANNEL_SPECS[channel].defaultValue });
          target.texture = file;
          // A texture times zero shows nothing: a newly given texture starts at its neutral factor.
          if (isNeutralFactorChannel(channel) && target.value === 0) target.value = NEUTRAL_FACTORS[channel];
        }
        if (tileSize && layer.tileSize === null) layer.tileSize = tileSize;
      });
      return true;
    } finally {
      this.processing--;
      this.publish();
      this.scheduleSync();
    }
  }

  /** Takes the texture off a channel. The number of the channel stays. */
  removeTexture(channel: TextureChannelName): void {
    if (getChannelTexture(this.layer, channel) === null) return;
    if (this.blocked()) return;
    const { [channel]: _removed, ...rest } = this.origins;
    this.origins = rest;
    this.change((layer) => {
      delete (layer.channels[channel] as { texture?: unknown } | undefined)?.texture;
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Placement

  setOffset(axis: 'x' | 'y', value: number): void {
    if (!Number.isFinite(value)) return;
    const next = clamp(value, -0.5, 0.5);
    this.mutate((layer) => {
      if (axis === 'x') layer.uv.offsetX = next;
      else layer.uv.offsetY = next;
    });
  }

  /**
   * Sets the repeat count of one axis. With `linked`, the other axis follows so that the
   * proportion between the two stays. A count set by hand is no longer an auto-filled one.
   */
  setRepeat(axis: 'x' | 'y', value: number, linked = false): void {
    this.mutate((layer) => {
      const uv = layer.uv;
      const max = uv.repeatMax;
      const limit = (candidate: number): number => (Number.isFinite(candidate) ? clamp(candidate, REPEAT_MIN, max) : REPEAT_MIN);
      const own = axis === 'x' ? uv.repeatX : uv.repeatY;
      const other = axis === 'x' ? uv.repeatY : uv.repeatX;
      let nextOwn = limit(value);
      let nextOther = other;
      if (linked) {
        const ratio = own > 0 ? other / own : 1;
        if (!(Number.isFinite(ratio) && ratio > 0)) {
          nextOther = nextOwn;
        } else {
          nextOther = nextOwn * ratio;
          if (nextOther > max) {
            nextOther = max;
            nextOwn = limit(max / ratio);
          } else if (nextOther < REPEAT_MIN) {
            nextOther = REPEAT_MIN;
            nextOwn = limit(REPEAT_MIN / ratio);
          }
        }
      }
      uv.repeatX = axis === 'x' ? nextOwn : nextOther;
      uv.repeatY = axis === 'x' ? nextOther : nextOwn;
      layer.seamless.autoFilled = false;
    });
  }

  /** Sets the upper limit of the repeat counts and returns the limit that was taken. */
  commitRepeatMax(value: number): number {
    const next = clampRepeatMaxInput(value);
    this.mutate((layer) => {
      layer.uv.repeatMax = next;
      layer.uv.repeatX = Math.min(layer.uv.repeatX, next);
      layer.uv.repeatY = Math.min(layer.uv.repeatY, next);
    });
    return this.layer.uv.repeatMax;
  }

  setRotation(degrees: number): void {
    if (!Number.isFinite(degrees)) return;
    const next = clamp(degrees, 0, 360);
    this.mutate((layer) => {
      const swappedBefore = isAxisSwapped(layer.uv.rotation);
      layer.uv.rotation = next;
      // A quarter turn swaps which side of the tile runs along which direction of the part.
      if (layer.seamless.autoFilled === true && swappedBefore !== isAxisSwapped(next)) this.refill(layer);
    });
  }

  /**
   * Sets the real size of one texture tile, in centimeters. Two positive numbers set it, an
   * empty field clears it, anything else changes nothing. Returns whether something changed.
   */
  setTileSize(x: number | null, y: number | null): boolean {
    if (x === null || y === null) {
      if (this.layer.tileSize === null) return false;
      this.mutate((layer) => {
        layer.tileSize = null;
      });
      return true;
    }
    if (!(Number.isFinite(x) && x > 0 && Number.isFinite(y) && y > 0)) return false;
    this.mutate((layer) => {
      layer.tileSize = { ...layer.tileSize, x, y };
      if (layer.seamless.autoFilled === true) this.refill(layer);
    });
    return true;
  }

  /** Sets both repeat counts so the texture shows at its real size on the part. */
  autoFill(): boolean {
    const result = this.computeFill(this.layer);
    if (!result.ok) {
      if (result.reason === 'outOfRange') this.reportFill(result.diagnostics);
      return false;
    }
    this.mutate((layer) => {
      Object.assign(layer, applyAutoFill(layer, result));
    });
    return this.layer.seamless.autoFilled === true;
  }

  // ---------------------------------------------------------------------------------------------
  // Scope

  /** Chooses which parts an apply reaches. A choice that is not available is ignored. */
  setScope(scope: ApplyScope): void {
    const state = this.store.value;
    if (scope === 'selected' && !state.selectedAvailable) return;
    if (scope === 'group' && !state.groupAvailable) return;
    this.manualScope = scope;
    this.publish();
  }

  // ---------------------------------------------------------------------------------------------
  // Reset, cancel, apply

  /** Back to what the part had when it was last applied. Asks nothing. */
  reset(): void {
    if (this.partKey === null || this.isLoading() || this.saving) return;
    void this.loadPart(this.partKey);
  }

  /** Closes the panel, once the leave gate lets the edit go. */
  async cancel(): Promise<boolean> {
    if (!(await this.engine.editGate.confirmLeave())) return false;
    this.options.panels.hideMaterialPanel();
    return true;
  }

  /** Applies and closes the panel. Several parts are asked about first. */
  async apply(): Promise<boolean> {
    const state = this.store.value;
    if (!state.canApply) {
      if (this.readOnly) this.notify('warning', this.texts.readOnly, 'read-only');
      return false;
    }
    if (state.batchTargets.length > 0) {
      const answer = await this.engine.askUser({
        tone: 'warning',
        title: this.texts.confirmBatchTitle,
        message: this.texts.confirmBatchMessage(state.partName ?? '', state.batchTargets.length + 1),
        confirmLabel: this.texts.confirmBatchApply,
        cancelLabel: this.texts.confirmBatchCancel,
      });
      if (answer !== 'confirm' || this.destroyed) return false;
    }
    if (!(await this.save())) return false;
    this.options.panels.hideMaterialPanel();
    return true;
  }

  /**
   * Applies the material to the edited part and stores it, then to the other parts in scope.
   * The panel stays open. Resolves to whether the edited part was applied.
   */
  async save(): Promise<boolean> {
    if (this.isLoading() || this.saving) return false;
    const partKey = this.partKey;
    if (partKey === null) return false;
    if (this.readOnly) {
      this.notify('warning', this.texts.readOnly, 'read-only');
      return false;
    }
    if (this.previewExpected && !this.preview) return false;

    // Fixed now: changing the multi-selection while the save runs does not change this save.
    const targets = [...this.store.value.batchTargets];
    this.syncToView(true);
    const local = this.assignment(partKey);
    const storage = this.options.storage ?? null;
    const context = this.options.contextId?.() ?? null;

    this.saving = true;
    this.publish();
    let stored: PartAssignment | null = null;
    let told = false;
    try {
      if (!storage) {
        stored = local;
      } else {
        const sent = storage.serializeTexture
          ? { ...local, record: await toSerializableRecord(local.record, storage.serializeTexture) }
          : local;
        const [pair] = matchSavedAssignments([sent], await storage.save([sent]));
        const returned = pair?.returned ?? null;
        const merged = returned ? mergeSavedAssignment(sent, returned) : sent;
        if (returned && !verifySavedAssignment(sent, returned).ok) {
          // The next try updates the record that exists now instead of making another one.
          if (typeof merged.recordId === 'string' && merged.recordId !== '') this.recordId = merged.recordId;
          told = true;
          this.notify('error', this.texts.saveIncomplete, 'save-incomplete');
        } else {
          stored = merged;
        }
      }
    } catch (error) {
      if (!told) {
        const reason = error instanceof Error && error.message !== '' ? error.message : '';
        this.notify('error', reason !== '' ? `${this.texts.saveFailed} ${reason}` : this.texts.saveException, 'save-failed');
      }
    } finally {
      this.saving = false;
    }

    if (stored === null || (this.options.contextId && (this.options.contextId() ?? null) !== context)) {
      this.publish();
      // Without unsaved changes the preview that was forced on goes away again.
      this.syncToView(false);
      return false;
    }

    // The preview becomes the part's material. If the panel is gone, so is the preview.
    if (this.engine.previewPartKey === partKey && this.engine.commitPreview(partKey)) {
      this.engine.writeSnapshot(stored);
    } else {
      void this.engine.applyRecords([stored]);
    }
    this.options.onApplied?.(stored);

    if (!this.destroyed && this.partKey === partKey) {
      this.recordId = typeof stored.recordId === 'string' ? stored.recordId : '';
      this.adoptLayers(stored.record);
      this.baseline = this.fingerprint();
      this.queryFailed = false;
      this.preview?.setRecord(this.record());
    }
    this.publish();

    if (targets.length > 0) await this.applyToOthers(stored, targets, storage);
    return true;
  }

  // ---------------------------------------------------------------------------------------------
  // Internals: the part being edited

  private onSelection(state: SelectionState): void {
    if (this.destroyed) return;
    const key = state.activeKey !== null && this.engine.getPart(state.activeKey) ? state.activeKey : null;
    if (key === null) {
      this.dropViewPreview();
      this.generation++;
      this.partKey = null;
      this.querying = false;
      this.settling = false;
      this.publish();
      // Nothing to edit: the panel closes without asking. The preview goes with the session.
      if (this.options.panels.state.materialPanelVisible) this.options.panels.resetPanels();
      return;
    }
    if (key !== this.partKey) {
      this.manualScope = null;
      void this.loadPart(key);
      return;
    }
    // Picked "this part", then selected more: the scope must not stay at one part.
    const total = this.selectedTotal(state);
    if (total !== this.lastSelectedTotal && this.manualScope === 'part') this.manualScope = null;
    this.publish();
  }

  /** Puts the stored material of a part on the panel, or blank values when it has none. */
  private async loadPart(partKey: string): Promise<void> {
    this.dropViewPreview();
    this.baseline = null;
    this.awaitingBaseline = true;
    const generation = ++this.generation;
    this.partKey = partKey;
    this.layer = createBlankLayer('base');
    this.otherLayers = [];
    this.recordRest = {};
    this.assignmentRest = {};
    this.origins = {};
    this.recordId = '';
    this.queryFailed = false;
    this.querying = true;
    this.settling = false;
    this.pushPreview();
    this.publish();

    let found: PartAssignment | null = this.engine.getSnapshot(partKey);
    if (!found && this.options.loadMaterial) {
      try {
        found = (await this.options.loadMaterial(partKey)) ?? null;
      } catch {
        if (generation !== this.generation) return;
        this.queryFailed = true;
        this.notify('error', this.texts.queryFailed, 'material-query-failed');
      }
      // The answer is for a part that is no longer the one being edited.
      if (generation !== this.generation) return;
    }
    if (found) {
      const { record, partKey: _key, recordId, ...rest } = found;
      this.assignmentRest = cloneValue(rest);
      this.recordId = typeof recordId === 'string' ? recordId : '';
      // A stored record is shown exactly as stored: no neutral factor is filled in here.
      this.adoptLayers(normalizeRecord(record).record);
      const origins: Partial<Record<TextureChannelName, TextureOrigin>> = {};
      for (const name of TEXTURE_CHANNEL_NAMES) {
        if (getChannelTexture(this.layer, name) !== null) origins[name] = 'loaded';
      }
      this.origins = origins;
    }
    this.querying = false;
    this.settling = true;
    this.pushPreview();
    this.publish();
    this.waitForTextures(generation);
  }

  /** The panel counts as loaded once the textures of the stored material arrived. */
  private waitForTextures(generation: number): void {
    const done = (): void => {
      if (generation !== this.generation || !this.settling) return;
      this.settling = false;
      if (this.awaitingBaseline) {
        this.awaitingBaseline = false;
        this.baseline = this.fingerprint();
      }
      this.publish();
      this.scheduleSync();
    };
    if (this.previewExpected && !this.preview) return;
    if (!this.preview) {
      done();
      return;
    }
    void this.preview.whenSettled().then(done, done);
  }

  private adoptLayers(record: MaterialRecord): void {
    const { layers, version: _version, ...rest } = record;
    this.recordRest = cloneValue(rest);
    const [base, ...others] = layers;
    this.layer = base ? cloneValue(base) : createBlankLayer('base');
    this.otherLayers = others.map((layer) => cloneValue(layer));
  }

  private assignment(partKey: string): PartAssignment {
    return {
      ...cloneValue(this.assignmentRest),
      partKey,
      recordId: this.recordId,
      record: this.record(),
      updatedAt: new Date((this.options.now ?? Date.now)()).toISOString(),
    };
  }

  private async applyToOthers(source: PartAssignment, targets: string[], storage: MaterialStorage | null): Promise<void> {
    this.batching = true;
    this.publish();
    let result: BatchApplyResult | null = null;
    try {
      result = await this.engine.batchApply(source, targets, { storage });
    } catch {
      this.notify('error', this.texts.batchException, 'batch-failed');
    } finally {
      this.batching = false;
      this.publish();
    }
    if (!result) return;
    const names = (keys: readonly string[]): string[] => keys.map((key) => this.engine.partInfo(key)?.name ?? key);
    if (result.applied.length === 0) {
      this.notify('warning', this.texts.batchNone, 'batch-none');
      return;
    }
    if (result.skipped.length > 0) this.notify('warning', this.texts.batchSkipped(names(result.skipped)), 'batch-skipped');
    if (result.failed.length > 0) {
      this.notify('error', this.texts.batchNotSaved(names(result.failed), result.errors.join('; ')), 'batch-not-saved');
    }
    if (result.saved.length > 0) {
      this.notify('success', this.texts.batchSaved(result.saved.length + 1), 'batch-saved');
      for (const key of result.saved) {
        const snapshot = this.engine.getSnapshot(key);
        if (snapshot) this.options.onApplied?.(snapshot);
      }
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Internals: changing the layer

  private blocked(): boolean {
    return this.destroyed || this.readOnly || this.partKey === null || this.isLoading() || this.saving;
  }

  /** A change by the user. Ignored while the panel is busy or read-only. */
  private mutate(change: (layer: MaterialLayer) => void): void {
    if (this.blocked()) return;
    this.change(change);
  }

  private change(change: (layer: MaterialLayer) => void): void {
    const layer = cloneValue(this.layer);
    change(layer);
    this.layer = layer;
    this.pushPreview();
    this.publish();
    this.scheduleSync();
  }

  private baseColor(layer: MaterialLayer): BaseColorChannel {
    return layer.channels.baseColor ?? (layer.channels.baseColor = { color: DEFAULT_COLOR });
  }

  private computeFill(layer: MaterialLayer): ReturnType<typeof computeAutoFill> {
    return computeAutoFill({
      surfaceSize: this.partKey === null ? null : this.engine.surfaceSizeOf(this.partKey),
      tileSize: layer.tileSize,
      rotation: layer.uv.rotation,
    });
  }

  /** Works the repeat counts out again for a layer that is flagged as auto-filled. */
  private refill(layer: MaterialLayer): void {
    const result = this.computeFill(layer);
    if (result.ok) Object.assign(layer, applyAutoFill(layer, result));
    else if (result.reason === 'outOfRange') this.reportFill(result.diagnostics);
  }

  private reportFill(diagnostics: unknown): void {
    this.notify('warning', this.texts.autoFillOutOfRange, 'auto-fill-out-of-range');
    console.warn('[m3d] Auto-fill gave repeat counts outside the usable range.', diagnostics);
  }

  private pushPreview(): void {
    this.preview?.setRecord(this.record());
  }

  private notify(tone: 'success' | 'error' | 'warning' | 'info', text: string, code: string): void {
    this.engine.notifyUser({ tone, text, code });
  }

  // ---------------------------------------------------------------------------------------------
  // Internals: fingerprint

  private identity(ref: unknown): string {
    if (ref === null || ref === undefined) return '';
    const key = this.engine.cache.keyOf(ref);
    if (key !== null) return key;
    if (typeof ref !== 'object') return String(ref);
    let id = this.objectIds.get(ref);
    if (id === undefined) {
      id = this.nextObjectId++;
      this.objectIds.set(ref, id);
    }
    return `object:${id}`;
  }

  /**
   * Everything that counts as the material, as one text (ME-308, ME-315). A layer counts by its
   * values, not by how they are written down: a channel that is missing and one that holds the
   * default are the same, so a value that is set back is no longer a change (ME-321). Textures
   * count by what they are, not by instance (ME-310).
   */
  private fingerprint(): string {
    return JSON.stringify([this.layer, ...this.otherLayers].map((layer) => this.layerPrint(layer)));
  }

  private layerPrint(layer: MaterialLayer): unknown[] {
    const { uv, seamless } = layer;
    const tile = layer.tileSize;
    return [
      layer.id,
      layer.sourceId,
      getChannelColor(layer, 'baseColor').toLowerCase(),
      layer.channels.baseColor?.swatchId ?? '',
      layer.grayscaleTint === true,
      SCALAR_NAMES.map((name) => getChannelValue(layer, name)),
      getChannelColor(layer, 'sheen').toLowerCase(),
      [uv.offsetX, uv.offsetY, uv.repeatX, uv.repeatY, uv.repeatMax, uv.rotation],
      [seamless.method, seamless.blendWidth, seamless.applied === true, seamless.autoFilled === true],
      TEXTURE_CHANNEL_NAMES.map((name) => this.identity(getChannelTexture(layer, name))),
      tile ? [tile.x, tile.y] : null,
      layer.mix ?? null,
      this.identity(layer.mask),
    ];
  }

  // ---------------------------------------------------------------------------------------------
  // Internals: the view

  private scheduleSync(): void {
    if (this.destroyed || this.frame !== null) return;
    const request = this.options.requestFrame ?? ((callback: () => void) => requestAnimationFrame(callback));
    this.frame = request(() => {
      this.frame = null;
      this.syncToView(false);
    });
  }

  private cancelFrameRequest(): void {
    if (this.frame === null) return;
    (this.options.cancelFrame ?? ((handle: number) => cancelAnimationFrame(handle)))(this.frame);
    this.frame = null;
  }

  /**
   * Makes the view show what the panel holds. Without unsaved changes the view shows the part's
   * own material, so opening the panel alone changes nothing. `forced` puts the preview on
   * regardless, for the moment before a save.
   */
  private syncToView(forced: boolean): void {
    if (this.destroyed) return;
    const partKey = this.partKey;
    if (partKey === null) return;
    if (this.saving && !forced) return;
    if (this.previewExpected && !this.preview) return;
    const previewing = this.engine.previewPartKey === partKey;
    if (!forced && !this.hasUnsavedChanges()) {
      if (previewing) this.engine.discardPreview();
      return;
    }
    const record = this.record();
    if (previewing) this.engine.updatePreview(record);
    else this.engine.beginPreview(partKey, record);
    if (!forced) this.schedulePreviewEvent();
  }

  private schedulePreviewEvent(): void {
    if (!this.options.onPreviewChanged) return;
    this.cancelPreviewEvent();
    const setTimer = this.options.setTimer ?? ((callback: () => void, milliseconds: number) => setTimeout(callback, milliseconds));
    this.previewTimer = setTimer(() => {
      this.previewTimer = null;
      if (this.destroyed || this.partKey === null || !this.hasUnsavedChanges()) return;
      this.options.onPreviewChanged?.(this.partKey, this.record());
    }, this.config.previewEventDelay);
  }

  private cancelPreviewEvent(): void {
    if (this.previewTimer === null) return;
    (this.options.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>)))(this.previewTimer);
    this.previewTimer = null;
  }

  // ---------------------------------------------------------------------------------------------
  // Internals: state

  private selectedTotal(state: SelectionState): number {
    const inSet = this.partKey !== null && state.selectedKeys.has(this.partKey);
    return state.selectedKeys.size + (this.partKey !== null && !inSet ? 1 : 0);
  }

  private snapshot(): EditSessionState {
    const partKey = this.partKey;
    const selection = this.options.selection.state;
    const loading = this.isLoading();
    const dirty = this.hasUnsavedChanges();
    const info = partKey === null ? null : this.engine.partInfo(partKey);

    const selectedTotal = partKey === null ? 0 : this.selectedTotal(selection);
    const selectedOthers = partKey === null ? [] : [...selection.selectedKeys].filter((key) => key !== partKey);
    const groupOthers = partKey === null ? [] : this.engine.sameGroupParts(partKey);
    const selectedAvailable = selectedTotal > 1;
    const groupAvailable = groupOthers.length > 0;
    const automatic: ApplyScope = selectedAvailable ? 'selected' : 'part';
    const manual = this.manualScope;
    const scope =
      manual === null || (manual === 'selected' && !selectedAvailable) || (manual === 'group' && !groupAvailable)
        ? automatic
        : manual;
    const batchTargets = scope === 'selected' ? selectedOthers : scope === 'group' ? groupOthers : [];

    const fill = this.computeFill(this.layer);
    const hasRecord = partKey !== null && this.engine.getSnapshot(partKey) !== null;
    return {
      partKey,
      partName: partKey === null ? null : (info?.name ?? partKey),
      partLabel: info?.label ?? null,
      loading,
      saving: this.saving,
      dirty,
      readOnly: this.readOnly,
      queryFailed: this.queryFailed,
      hasRecord,
      layer: this.layer,
      origins: this.origins,
      refractive: getChannelValue(this.layer, 'ior') > this.config.refractionThreshold,
      surfaceSize: partKey === null ? null : this.engine.surfaceSizeOf(partKey),
      autoFill: fill.ok ? 'ready' : fill.reason === 'outOfRange' ? 'outOfRange' : 'missingSize',
      scope,
      selectedTotal,
      selectedAvailable,
      groupAvailable,
      batchTargets,
      canApply:
        partKey !== null && !loading && !this.saving && !this.readOnly && !this.queryFailed && (dirty || hasRecord),
    };
  }

  private publish(): void {
    if (this.destroyed) return;
    const state = this.snapshot();
    this.lastSelectedTotal = state.selectedTotal;
    // The lock keeps the edited part from changing while it loads or saves.
    this.engine.editGate.setLocked(state.loading || state.saving);
    this.store.set(state);
    if (state.dirty !== this.lastDirty) {
      this.lastDirty = state.dirty;
      this.options.onDirtyChange?.(state.dirty);
    }
  }
}

import type { MeshPhysicalMaterial, Texture } from 'three';
import type { MaterialRecord } from '@mki-ng/m3d/data';
import type { GrayscaleTextureOptions } from './grayscale-texture';
import {
  BASE_TEXTURE_SLOTS,
  createRecordMaterial,
  listTextureTasks,
  refreshTransparency,
  writeMaterialValues,
  type BaseTextureSlot,
  type MaterialBuildContext,
  type TextureTask,
} from './material-build';
import type { TextureCache } from './texture-cache';
import { applyLayerUv, createTaskTexture, mountTaskTexture, returnTexture } from './texture-task';

export type LiveSlotStatus = 'empty' | 'loading' | 'ready' | 'failed';

export interface LiveMaterialOptions {
  cache: TextureCache;
  /** Length unit, part scale and settings. Read again at every update. */
  context?: () => MaterialBuildContext;
  grayscale?: GrayscaleTextureOptions;
  /** A texture arrived and is on the material now. */
  onTextureMounted?: (slot: BaseTextureSlot) => void;
  onTextureFailed?: (task: TextureTask, error: unknown) => void;
  /** The number of textures on their way changed. */
  onPendingChange?: (pending: number) => void;
}

/** What an update changed beyond plain numbers. */
export interface LiveSyncResult {
  /** The silhouette may differ: opacity, displacement, or the textures behind them (MA-430). */
  shadowsChanged: boolean;
  /** A texture slot was emptied or is waiting for another texture. */
  slotsChanged: boolean;
}

interface SlotState {
  /** Cache key, conversion and color space: what the slot is meant to hold. */
  signature: string;
  key: string;
  /** The latest task for this texture. Its UV settings are the ones a late texture gets. */
  task: TextureTask;
  texture: Texture | null;
  failed: boolean;
  /** Set when the slot moved on before the texture arrived. */
  cancelled: boolean;
}

type SlotHolder = Record<BaseTextureSlot, Texture | null>;

/**
 * One material that follows a record. Every update writes the record's numbers in place and
 * changes only the texture slots whose texture differs, so dragging a slider never builds a new
 * material (MA-429, MA-432). The rules are those of a material built from the same record.
 */
export class LiveMaterial {
  readonly material: MeshPhysicalMaterial;

  private readonly slots = new Map<BaseTextureSlot, SlotState>();
  private readonly waiters: (() => void)[] = [];
  private loading = 0;
  private disposed = false;
  /** Set once someone else owns the material; late textures are then mounted only while `keep` agrees. */
  private keep: (() => boolean) | null = null;

  constructor(private readonly options: LiveMaterialOptions) {
    this.material = createRecordMaterial(options.context?.() ?? {});
    refreshTransparency(this.material);
  }

  /** Textures that are still on their way. */
  get pending(): number {
    return this.loading;
  }

  slotStatus(slot: BaseTextureSlot): LiveSlotStatus {
    const state = this.slots.get(slot);
    if (!state) return 'empty';
    if (state.failed) return 'failed';
    return state.texture ? 'ready' : 'loading';
  }

  /** Resolves once no texture is on its way. */
  whenSettled(): Promise<void> {
    if (this.loading === 0) return Promise.resolve();
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  /** Makes the material show `record`. */
  sync(record: MaterialRecord): LiveSyncResult {
    if (this.disposed || this.keep) return { shadowsChanged: false, slotsChanged: false };
    const material = this.material;
    const context = this.options.context?.() ?? {};
    const opacity = material.opacity;
    const displacement = material.displacementScale;
    writeMaterialValues(material, record, context);

    const wanted = new Map<BaseTextureSlot, { task: TextureTask; key: string; signature: string }>();
    for (const task of listTextureTasks(record, context)) {
      const key = this.options.cache.keyOf(task.ref);
      if (key !== null) wanted.set(task.slot, { task, key, signature: `${key}|${task.postProcess ?? ''}|${task.colorSpace}` });
    }

    let slotsChanged = false;
    let shadowsChanged = false;
    for (const slot of BASE_TEXTURE_SLOTS) {
      const want = wanted.get(slot);
      const have = this.slots.get(slot);
      if (want && have && want.signature === have.signature) {
        // Same texture: only its placement can have changed.
        have.task = want.task;
        if (have.texture && want.task.uv) applyLayerUv(want.task.uv, have.texture);
        continue;
      }
      if (!want && !have) continue;
      slotsChanged = true;
      if (slot === 'alphaMap' || slot === 'displacementMap') shadowsChanged = true;
      if (have) this.drop(slot, have);
      if (want) this.request(slot, want.task, want.key, want.signature);
    }

    if (slotsChanged) material.needsUpdate = true;
    if (refreshTransparency(material)) shadowsChanged = true;
    if (material.opacity !== opacity || material.displacementScale !== displacement) shadowsChanged = true;
    return { shadowsChanged, slotsChanged };
  }

  /**
   * Gives the material away, for example when a preview becomes the real thing. Textures that
   * are still on their way are mounted when they arrive, as long as `keep` says the material is
   * still in use; the new owner frees the material and its textures.
   */
  handOver(keep: () => boolean): MeshPhysicalMaterial {
    this.keep = keep;
    return this.material;
  }

  /** Frees the material and gives every texture back. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.keep) return;
    for (const [slot, state] of [...this.slots]) this.drop(slot, state);
    this.material.dispose();
  }

  private drop(slot: BaseTextureSlot, state: SlotState): void {
    this.slots.delete(slot);
    state.cancelled = true;
    if (!state.texture) return;
    (this.material as unknown as SlotHolder)[slot] = null;
    returnTexture(state.texture, this.options.cache);
    state.texture = null;
  }

  private request(slot: BaseTextureSlot, task: TextureTask, key: string, signature: string): void {
    const state: SlotState = { signature, key, task, texture: null, failed: false, cancelled: false };
    this.slots.set(slot, state);
    this.setLoading(this.loading + 1);
    const cache = this.options.cache;
    cache
      .acquire(task.ref)
      .then(
        (shared) => {
          const wantedStill = !state.cancelled && (this.keep ? this.keep() : !this.disposed);
          if (!wantedStill) {
            cache.release(key);
            return;
          }
          try {
            const texture = createTaskTexture(shared, key, state.task, this.options.grayscale);
            state.texture = texture;
            mountTaskTexture(this.material, state.task, texture);
          } catch (error) {
            cache.release(key);
            throw error;
          }
          this.options.onTextureMounted?.(slot);
        },
      )
      .catch((error: unknown) => {
        if (state.cancelled || this.disposed) return;
        state.failed = true;
        this.options.onTextureFailed?.(state.task, error);
      })
      .finally(() => this.setLoading(this.loading - 1));
  }

  private setLoading(value: number): void {
    this.loading = Math.max(0, value);
    this.options.onPendingChange?.(this.loading);
    if (this.loading > 0) return;
    for (const resolve of this.waiters.splice(0)) resolve();
  }
}

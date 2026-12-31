import type { Material, MeshPhysicalMaterial, Object3D } from 'three';
import type { MaterialStorage, PartAssignment } from '@mki-ng/m3d/data';
import type { MaterialHandOff, MaterialViewLink } from '../viewer/collaborators';
import type { ConfirmRequest, UserMessage } from './interaction';
import { LiveMaterial } from './live-material';
import { assign, baseRecord, createEngine, flush, materialOf, partsModel } from './material-kit.spec';

const physical = (material: Material): MeshPhysicalMaterial => material as MeshPhysicalMaterial;
const red = baseRecord({ baseColor: { color: '#ff0000' }, roughness: { value: 0.35 } });
const blue = baseRecord({ baseColor: { color: '#0000ff' }, roughness: { value: 0.8 }, metalness: { value: 0.5 } });

class Surface implements MaterialHandOff {
  readonly calls: string[] = [];
  materialMounted(_target: Object3D): void {
    this.calls.push('mounted');
  }
  materialRewritten(_material: Material): void {
    this.calls.push('rewritten');
  }
  texturesChanged(_material: Material): void {
    this.calls.push('textures');
  }
  materialReleased(_material: Material): void {
    this.calls.push('released');
  }
}

function link(surface: MaterialHandOff | null = null): MaterialViewLink & { appearance: number; preview: number } {
  const state = {
    surface,
    appearance: 0,
    preview: 0,
    appearanceChanged: () => void (state.appearance += 1),
    previewChanged: () => void (state.preview += 1),
  };
  return state;
}

function setup(names: readonly string[] = ['A', 'B', 'C']) {
  const kit = createEngine();
  kit.engine.registerModel(partsModel(names), { unitCm: 1 });
  return kit;
}

/** How many holders the cache counts for a texture address. */
function refs(kit: { engine: { cache: { keyOf(ref: unknown): string | null; refCount(key: string): number } } }, url: string): number {
  return kit.engine.cache.refCount(kit.engine.cache.keyOf(url) ?? '');
}

/** Whether a material was freed. */
function watchDispose(material: Material): { disposed: boolean } {
  const state = { disposed: false };
  material.addEventListener('dispose', () => (state.disposed = true));
  return state;
}

describe('MaterialEngine preview', () => {
  it('MA-428, MA-425: a preview is built from a record by the rules of a stored record', async () => {
    const kit = setup();
    await kit.engine.applyRecords([assign('B', blue)]);
    await kit.idle();
    expect(kit.engine.beginPreview('A', blue)).toBe(true);
    const preview = physical(materialOf(kit.engine, 'A'));
    const stored = physical(materialOf(kit.engine, 'B'));
    expect(preview).not.toBe(stored);
    expect(preview.color.getHexString()).toBe(stored.color.getHexString());
    expect([preview.roughness, preview.metalness, preview.transparent, preview.depthWrite]).toEqual([
      stored.roughness,
      stored.metalness,
      stored.transparent,
      stored.depthWrite,
    ]);
    expect(kit.engine.previewPartKey).toBe('A');
    expect(kit.engine.previewState.value).toEqual({ partKey: 'A', pending: 0 });
  });

  it('MA-423: a preview does not change the snapshots', () => {
    const kit = setup();
    kit.engine.beginPreview('A', blue);
    kit.engine.updatePreview(red);
    expect(kit.engine.getSnapshot('A')).toBeNull();
    expect(kit.engine.snapshots.value).toEqual([]);
  });

  it('MA-243: starting a preview on another part ends the one that was running', () => {
    const kit = setup();
    const initial = materialOf(kit.engine, 'A');
    kit.engine.beginPreview('A', blue);
    kit.engine.beginPreview('B', red);
    expect(kit.engine.previewPartKey).toBe('B');
    expect(materialOf(kit.engine, 'A')).toBe(initial);
    expect(physical(materialOf(kit.engine, 'B')).color.getHexString()).toBe('ff0000');
  });

  it('MA-245: a preview on a part that is not in the model fails and changes nothing', () => {
    const kit = setup();
    const view = link();
    kit.engine.attachView(view);
    expect(kit.engine.beginPreview('Missing', blue)).toBe(false);
    expect(kit.engine.previewPartKey).toBeNull();
    expect(view.appearance).toBe(0);
  });

  it('MA-246, MA-249: the material the part had is kept during the preview and comes back when it is discarded', async () => {
    const kit = setup();
    await kit.engine.applyRecords([assign('A', red)]);
    await kit.idle();
    const base = materialOf(kit.engine, 'A');
    const watch = watchDispose(base);
    const view = link();
    kit.engine.attachView(view);

    kit.engine.beginPreview('A', blue);
    const preview = materialOf(kit.engine, 'A');
    const previewWatch = watchDispose(preview);
    expect(preview).not.toBe(base);
    expect(watch.disposed).toBe(false);

    const before = view.appearance;
    kit.engine.discardPreview();
    expect(materialOf(kit.engine, 'A')).toBe(base);
    expect(watch.disposed).toBe(false);
    expect(previewWatch.disposed).toBe(true);
    expect(kit.engine.previewPartKey).toBeNull();
    expect(view.appearance).toBe(before + 1);

    // Nothing to discard: nothing happens.
    kit.engine.discardPreview();
    expect(view.appearance).toBe(before + 1);
  });

  it('MA-250: discarding does not adjust again a material that was there all along', async () => {
    const kit = setup();
    await kit.engine.applyRecords([assign('A', red)]);
    await kit.idle();
    const surface = new Surface();
    kit.engine.attachView(link(surface));
    kit.engine.beginPreview('A', blue);
    surface.calls.length = 0;
    kit.engine.discardPreview();
    expect(surface.calls).toEqual(['released']);
  });

  it('MA-249: a part whose material was replaced during the preview shows the new one after the discard, adjusted', async () => {
    const kit = setup();
    const surface = new Surface();
    kit.engine.attachView(link(surface));
    kit.engine.beginPreview('A', blue);
    await kit.engine.applyRecords([assign('A', red)]);
    await kit.idle();
    // The preview stays on top of what was applied below it.
    expect(physical(materialOf(kit.engine, 'A')).color.getHexString()).toBe('0000ff');
    surface.calls.length = 0;
    kit.engine.discardPreview();
    expect(physical(materialOf(kit.engine, 'A')).color.getHexString()).toBe('ff0000');
    expect(surface.calls).toContain('mounted');
  });

  it('MA-248: committing makes the preview the material of the part and frees the one it replaces', async () => {
    const kit = setup();
    await kit.engine.applyRecords([assign('A', red)]);
    await kit.idle();
    const base = watchDispose(materialOf(kit.engine, 'A'));
    const view = link();
    kit.engine.attachView(view);
    kit.engine.beginPreview('A', blue);
    const preview = materialOf(kit.engine, 'A');
    const before = view.appearance;

    expect(kit.engine.commitPreview('A')).toBe(true);
    expect(materialOf(kit.engine, 'A')).toBe(preview);
    expect(base.disposed).toBe(true);
    expect(kit.engine.previewPartKey).toBeNull();
    expect(view.appearance).toBe(before + 1);
    // The snapshot is the caller's to write.
    expect(kit.engine.getSnapshot('A')?.record).toEqual(red);

    // Discarding now has nothing to take off.
    kit.engine.discardPreview();
    expect(materialOf(kit.engine, 'A')).toBe(preview);
  });

  it('MA-248: committing a part that has no preview fails', () => {
    const kit = setup();
    expect(kit.engine.commitPreview('A')).toBe(false);
    kit.engine.beginPreview('A', blue);
    expect(kit.engine.commitPreview('B')).toBe(false);
    expect(kit.engine.previewPartKey).toBe('A');
  });

  it('MA-429: an update rewrites the same material and only asks for the textures that differ', async () => {
    const kit = setup();
    kit.engine.beginPreview('A', baseRecord({ normal: { value: 1, texture: 'n.png' }, roughness: { value: 1, texture: 'r1.png' } }));
    await kit.engine.whenPreviewSettled();
    const material = physical(materialOf(kit.engine, 'A'));
    const normal = material.normalMap;
    expect(normal).not.toBeNull();

    kit.engine.updatePreview(
      baseRecord({ normal: { value: 0.5, texture: 'n.png' }, roughness: { value: 0.2, texture: 'r2.png' }, metalness: { value: 0.9 } }),
    );
    await kit.engine.whenPreviewSettled();
    expect(materialOf(kit.engine, 'A')).toBe(material);
    expect(material.normalMap).toBe(normal);
    expect(material.normalScale.x).toBe(0.5);
    expect([material.roughness, material.metalness]).toEqual([0.2, 0.9]);
    expect([kit.loader.count('n.png'), kit.loader.count('r1.png'), kit.loader.count('r2.png')]).toEqual([1, 1, 1]);
    // The texture that is no longer wanted went back to the cache.
    expect(refs(kit, 'r1.png')).toBe(0);
    expect(refs(kit, 'r2.png')).toBe(1);
  });

  it('MA-429: an update puts the placement of the record on the textures that stay', async () => {
    const kit = setup();
    kit.engine.beginPreview('A', baseRecord({ normal: { value: 1, texture: 'n.png' } }));
    await kit.engine.whenPreviewSettled();
    const texture = physical(materialOf(kit.engine, 'A')).normalMap;
    const record = baseRecord({ normal: { value: 1, texture: 'n.png' } });
    record.layers[0]!.uv.repeatX = 3;
    record.layers[0]!.uv.repeatY = 2;
    kit.engine.updatePreview(record);
    expect([texture?.repeat.x, texture?.repeat.y]).toEqual([3, 2]);
    expect(kit.loader.count('n.png')).toBe(1);
  });

  it('MA-430: an update asks for a redraw, and for new shadows only when the outline of the part may change', () => {
    const kit = setup();
    const surface = new Surface();
    const view = link(surface);
    kit.engine.attachView(view);
    kit.engine.beginPreview('A', red);
    const appearance = view.appearance;

    kit.engine.updatePreview(baseRecord({ baseColor: { color: '#00ff00' }, roughness: { value: 0.1 } }));
    expect([view.appearance - appearance, view.preview]).toEqual([0, 1]);
    expect(surface.calls.at(-1)).toBe('rewritten');

    kit.engine.updatePreview(baseRecord({ baseColor: { color: '#00ff00' }, opacity: { value: 0.4 } }));
    expect([view.appearance - appearance, view.preview]).toEqual([1, 1]);

    kit.engine.updatePreview(baseRecord({ baseColor: { color: '#00ff00' }, opacity: { value: 0.4 }, height: { value: 0.2 } }));
    expect(view.appearance - appearance).toBe(2);
  });

  it('MA-430: without a preview an update does nothing', () => {
    const kit = setup();
    const view = link();
    kit.engine.attachView(view);
    expect(kit.engine.updatePreview(red)).toBe(false);
    expect([view.appearance, view.preview]).toEqual([0, 0]);
  });

  it('MA-431: a texture that arrives after the commit is mounted on the committed material', async () => {
    const kit = setup();
    const release = kit.loader.hold('late.png');
    const surface = new Surface();
    kit.engine.attachView(link(surface));
    kit.engine.beginPreview('A', baseRecord({ roughness: { value: 1, texture: 'late.png' } }));
    const material = physical(materialOf(kit.engine, 'A'));
    kit.engine.commitPreview('A');
    expect(material.roughnessMap).toBeNull();
    release();
    await flush();
    await flush();
    expect(material.roughnessMap).not.toBeNull();
    expect(surface.calls).toContain('textures');
    expect(refs(kit, 'late.png')).toBe(1);
  });

  it('MA-431: a texture that arrives after the discard is handed back', async () => {
    const kit = setup();
    const release = kit.loader.hold('late.png');
    kit.engine.beginPreview('A', baseRecord({ roughness: { value: 1, texture: 'late.png' } }));
    const material = physical(materialOf(kit.engine, 'A'));
    kit.engine.discardPreview();
    release();
    await flush();
    await flush();
    expect(material.roughnessMap).toBeNull();
    expect(refs(kit, 'late.png')).toBe(0);
  });

  it('MA-431, MA-427: one texture that fails does not stop the others, and is listed until the preview ends', async () => {
    const kit = setup();
    kit.loader.fail('bad.png');
    kit.engine.beginPreview('A', baseRecord({ roughness: { value: 1, texture: 'bad.png' }, metalness: { value: 1, texture: 'good.png' } }));
    await kit.engine.whenPreviewSettled();
    await flush();
    const material = physical(materialOf(kit.engine, 'A'));
    expect(material.roughnessMap).toBeNull();
    expect(material.metalnessMap).not.toBeNull();
    expect(kit.engine.failedTextures.value.map((failure) => [failure.partKey, failure.slot])).toEqual([['A', 'roughnessMap']]);
    kit.engine.discardPreview();
    expect(kit.engine.failedTextures.value).toEqual([]);
  });

  it('MA-295: unloading the scene ends the preview', () => {
    const kit = setup();
    kit.engine.beginPreview('A', blue);
    kit.engine.sceneWillUnload();
    expect(kit.engine.previewPartKey).toBeNull();
    expect(kit.engine.previewState.value.partKey).toBeNull();
  });
});

describe('LiveMaterial', () => {
  it('MA-432: it works by itself, and with a unit of 1 cm and no scale the height is the number of the record', async () => {
    const kit = createEngine();
    const live = new LiveMaterial({ cache: kit.engine.cache, context: () => ({ unitCm: 1, partScale: 1 }) });
    const result = live.sync(baseRecord({ height: { value: 0.3, texture: 'h.png' }, roughness: { value: 0.6 } }));
    expect(result.slotsChanged).toBe(true);
    expect(live.slotStatus('displacementMap')).toBe('loading');
    await live.whenSettled();
    expect(live.slotStatus('displacementMap')).toBe('ready');
    expect(live.material.displacementScale).toBeCloseTo(0.3, 6);
    expect(live.material.roughness).toBe(0.6);
    expect(live.pending).toBe(0);
    live.dispose();
    expect(refs(kit, 'h.png')).toBe(0);
  });

  it('MA-429: the same record again changes no slot and asks for nothing', async () => {
    const kit = createEngine();
    const live = new LiveMaterial({ cache: kit.engine.cache });
    const record = baseRecord({ normal: { value: 1, texture: 'n.png' } });
    live.sync(record);
    await live.whenSettled();
    expect(live.sync(record)).toEqual({ shadowsChanged: false, slotsChanged: false });
    expect(kit.loader.count('n.png')).toBe(1);
    live.dispose();
  });

  it('MA-431: a slot whose texture failed says so, and an empty slot says it is empty', async () => {
    const kit = createEngine();
    kit.loader.fail('bad.png');
    const failed: string[] = [];
    const live = new LiveMaterial({ cache: kit.engine.cache, onTextureFailed: (task) => failed.push(task.slot) });
    live.sync(baseRecord({ roughness: { value: 1, texture: 'bad.png' } }));
    await live.whenSettled();
    await flush();
    expect(live.slotStatus('roughnessMap')).toBe('failed');
    expect(live.slotStatus('map')).toBe('empty');
    expect(failed).toEqual(['roughnessMap']);
    live.dispose();
  });
});

describe('MaterialEngine batch apply', () => {
  const source = (extra: Partial<PartAssignment> = {}): PartAssignment => assign('A', red, extra);

  class Storage implements MaterialStorage {
    readonly saved: PartAssignment[][] = [];
    reply: (sent: readonly PartAssignment[]) => PartAssignment[] | Promise<PartAssignment[]> = (sent) =>
      sent.map((item) => ({ ...item, recordId: `stored-${item.partKey}` }));
    loadAll = async (): Promise<PartAssignment[]> => [];
    save = async (assignments: readonly PartAssignment[]): Promise<PartAssignment[]> => {
      this.saved.push([...assignments]);
      return this.reply(assignments);
    };
    remove = async (): Promise<void> => undefined;
  }

  it('MA-337: a read-only engine changes nothing and stores nothing', async () => {
    const kit = createEngine({ config: { readOnly: true } });
    kit.engine.registerModel(partsModel(['A', 'B']), { unitCm: 1 });
    const storage = new Storage();
    const result = await kit.engine.batchApply(source(), ['B'], { storage });
    expect(result).toEqual({ applied: [], saved: [], failed: [], skipped: [], errors: [] });
    expect(storage.saved).toEqual([]);
    expect(kit.engine.getSnapshot('B')).toBeNull();
  });

  it('MA-338: targets are counted once and the source is left out; with none left nothing happens', async () => {
    const kit = setup();
    const storage = new Storage();
    const none = await kit.engine.batchApply(source(), ['A', 'A'], { storage });
    expect(none.applied).toEqual([]);
    expect(storage.saved).toEqual([]);
    const result = await kit.engine.batchApply(source(), ['B', 'A', 'B', 'C'], { storage });
    expect(result.applied).toEqual(['B', 'C']);
    expect(storage.saved[0]?.map((item) => item.partKey)).toEqual(['B', 'C']);
  });

  it('MA-339, MA-355: a target that is not in the model is skipped and the others go on', async () => {
    const kit = setup();
    const result = await kit.engine.batchApply(source(), ['Ghost', 'B'], { storage: new Storage() });
    expect(result).toEqual({ applied: ['B'], saved: ['B'], failed: [], skipped: ['Ghost'], errors: [] });
  });

  it('MA-342: every target of one batch gets the same time and keeps the record id it already has', async () => {
    let now = 1_800_000_000_000;
    const kit = createEngine({ now: () => now++ });
    kit.engine.registerModel(partsModel(['A', 'B', 'C']), { unitCm: 1 });
    await kit.engine.applyRecords([assign('C', blue, { recordId: 'keep-me' })]);
    const storage = new Storage();
    storage.reply = (sent) => [...sent];
    await kit.engine.batchApply(source(), ['B', 'C'], { storage });
    const [b, c] = storage.saved[0] as PartAssignment[];
    expect(b?.updatedAt).toBe(c?.updatedAt);
    expect([b?.recordId, c?.recordId]).toEqual(['', 'keep-me']);
    expect([b?.partKey, c?.partKey]).toEqual(['B', 'C']);
  });

  it('MA-349: the scene is changed before storage is asked', async () => {
    const kit = setup();
    const storage = new Storage();
    let seen: unknown = null;
    storage.reply = (sent) => {
      seen = kit.engine.getSnapshot('B')?.record.layers[0]?.channels.baseColor;
      return [...sent];
    };
    await kit.engine.batchApply(source(), ['B'], { storage });
    expect(seen).toEqual({ color: '#ff0000' });
  });

  it('MA-350: the engine says a batch is running while it runs, and stops saying so even when storage throws', async () => {
    const kit = setup();
    const storage = new Storage();
    const during: boolean[] = [];
    storage.reply = () => {
      during.push(kit.engine.batchRunning.value);
      throw new Error('offline');
    };
    expect(kit.engine.batchRunning.value).toBe(false);
    const result = await kit.engine.batchApply(source(), ['B'], { storage });
    expect(during).toEqual([true]);
    expect(kit.engine.batchRunning.value).toBe(false);
    expect(result.failed).toEqual(['B']);
    expect(result.errors).toEqual(['offline']);
  });

  it('MA-356: a part whose save fails keeps the material it was given on screen', async () => {
    const kit = setup();
    const storage = new Storage();
    storage.reply = () => {
      throw new Error('offline');
    };
    const result = await kit.engine.batchApply(source(), ['B'], { storage });
    await kit.idle();
    expect(result.applied).toEqual(['B']);
    expect(result.saved).toEqual([]);
    expect(physical(materialOf(kit.engine, 'B')).color.getHexString()).toBe('ff0000');
  });

  it('MA-357: a returned record with another number of layers counts as not saved and is not kept', async () => {
    const kit = setup();
    const storage = new Storage();
    storage.reply = (sent) => sent.map((item) => ({ ...item, recordId: 'x', record: { ...item.record, layers: [] } }));
    const result = await kit.engine.batchApply(source(), ['B'], { storage });
    expect(result.failed).toEqual(['B']);
    expect(result.saved).toEqual([]);
    expect(result.errors.length).toBe(1);
    expect(kit.engine.getSnapshot('B')?.recordId).toBe('');
    expect(kit.engine.getSnapshot('B')?.record.layers.length).toBe(1);
  });

  it('MA-358: the record storage returns becomes the snapshot of the part', async () => {
    const kit = setup();
    const result = await kit.engine.batchApply(source(), ['B', 'C'], { storage: new Storage() });
    expect(result.saved).toEqual(['B', 'C']);
    expect(kit.engine.getSnapshot('B')?.recordId).toBe('stored-B');
    expect(kit.engine.getSnapshot('C')?.recordId).toBe('stored-C');
  });

  it('MA-335: parts of the same group are those with the same group key, and parts without one count as one group', () => {
    const kit = setup(['A', 'B', 'C', 'D']);
    expect(kit.engine.sameGroupParts('A')).toEqual(['B', 'C', 'D']);
    kit.engine.setPartInfoSource((key) => ({ groupKey: key === 'A' || key === 'C' ? 'upper' : key === 'B' ? 'sole' : null }));
    expect(kit.engine.sameGroupParts('A')).toEqual(['C']);
    expect(kit.engine.sameGroupParts('B')).toEqual([]);
    expect(kit.engine.sameGroupParts('D')).toEqual([]);
    expect(kit.engine.sameGroupParts('Ghost')).toEqual([]);
  });
});

describe('MaterialEngine and the user', () => {
  it('ME-547: without anything to show them, messages go to the diagnostics and a question is answered "cancel"', async () => {
    const kit = createEngine();
    kit.engine.notifyUser({ tone: 'error', text: 'Broken', code: 'broken' });
    kit.engine.notifyUser({ tone: 'info', text: 'Fine' });
    expect(kit.log.entries.map((entry) => [entry.level, entry.code, entry.message])).toEqual([
      ['error', 'broken', 'Broken'],
      ['warn', 'user-message', 'Fine'],
    ]);
    expect(await kit.engine.askUser({ message: 'Sure?' })).toBe('cancel');
  });

  it('ME-417: messages and questions go to the interaction the host gives', async () => {
    const kit = createEngine();
    const messages: UserMessage[] = [];
    const questions: ConfirmRequest[] = [];
    kit.engine.setInteraction({
      notify: (message) => void messages.push(message),
      ask: (request) => {
        questions.push(request);
        return 'confirm' as const;
      },
    });
    kit.engine.notifyUser({ tone: 'success', text: 'Done' });
    expect(await kit.engine.askUser({ message: 'Sure?' })).toBe('confirm');
    expect(messages).toEqual([{ tone: 'success', text: 'Done' }]);
    expect(questions).toEqual([{ message: 'Sure?' }]);
    expect(kit.log.entries).toEqual([]);
  });

  it('MA-282, MA-296, MA-297: the engine holds the leave gate, its lock and the question about unsaved changes', async () => {
    const kit = createEngine();
    expect(await kit.engine.confirmLeave()).toBe(true);
    expect(kit.engine.isEditLocked()).toBe(false);
    kit.engine.editGate.setLocked(true);
    expect(kit.engine.isEditLocked()).toBe(true);
    kit.engine.editGate.register({
      partName: () => 'A',
      hasUnsavedChanges: () => true,
      isSaving: () => false,
      isLoading: () => false,
      save: async () => true,
      discard: () => undefined,
    });
    expect(kit.engine.editGate.hasUnsavedChanges()).toBe(true);
    // Nobody can be asked, so the answer is "keep editing".
    expect(await kit.engine.confirmLeave()).toBe(false);
  });
});

import type { Material, MeshPhysicalMaterial } from 'three';
import {
  getChannelColor,
  getChannelTexture,
  getChannelValue,
  type MaterialRecord,
  type MaterialStorage,
  type PartAssignment,
} from '@mki-ng/m3d/data';
import { PanelStateStore } from '../selection/panel-state';
import { SelectionStore } from '../selection/selection-store';
import type { MaterialViewLink } from '../viewer/collaborators';
import { MaterialEditSession, type EditSessionOptions } from './edit-session';
import type { ConfirmAnswer, ConfirmRequest, UserMessage } from './interaction';
import type { MaterialEngineOptions } from './material-engine';
import { assign, baseRecord, createEngine, flush, materialOf, partsModel } from './material-kit.spec';

const physical = (material: Material): MeshPhysicalMaterial => material as MeshPhysicalMaterial;
const red = baseRecord({ baseColor: { color: '#ff0000' }, roughness: { value: 0.35 } });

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

class Timers {
  private next = 1;
  readonly waiting = new Map<number, { callback: () => void; milliseconds: number }>();
  readonly set = (callback: () => void, milliseconds: number): unknown => {
    const id = this.next++;
    this.waiting.set(id, { callback, milliseconds });
    return id;
  };
  readonly clear = (handle: unknown): void => void this.waiting.delete(handle as number);
  fire(): void {
    const batch = [...this.waiting];
    this.waiting.clear();
    for (const [, timer] of batch) timer.callback();
  }
}

/** Storage that hands every record back with an id, unless a test says otherwise. */
class Storage implements MaterialStorage {
  readonly saved: PartAssignment[][] = [];
  reply: (sent: readonly PartAssignment[]) => PartAssignment[] | Promise<PartAssignment[]> = (sent) =>
    sent.map((item) => ({ ...item, recordId: item.recordId || `stored-${item.partKey}` }));
  loadAll = async (): Promise<PartAssignment[]> => [];
  save = async (assignments: readonly PartAssignment[]): Promise<PartAssignment[]> => {
    this.saved.push([...assignments]);
    return this.reply(assignments);
  };
  remove = async (): Promise<void> => undefined;
}

interface SetupOptions {
  parts?: readonly string[];
  select?: string | null;
  engine?: MaterialEngineOptions;
  session?: Partial<EditSessionOptions>;
  /** Records the parts have before the panel opens. */
  applied?: PartAssignment[];
  start?: boolean;
}

async function setup(options: SetupOptions = {}) {
  const parts = options.parts ?? ['A', 'B', 'C'];
  const kit = createEngine(options.engine);
  kit.engine.registerModel(partsModel(parts), { unitCm: 1 });
  if (options.applied) {
    await kit.engine.applyRecords(options.applied);
    await kit.idle();
  }
  const selection = new SelectionStore();
  selection.setModelParts(parts);
  const panels = new PanelStateStore();
  const frames = new Frames();
  const timers = new Timers();
  const messages: UserMessage[] = [];
  const questions: ConfirmRequest[] = [];
  const view: MaterialViewLink & { appearance: number; preview: number } = {
    surface: null,
    appearance: 0,
    preview: 0,
    appearanceChanged: () => void (view.appearance += 1),
    previewChanged: () => void (view.preview += 1),
  };
  kit.engine.attachView(view);
  const state = { answer: 'confirm' as ConfirmAnswer | (() => ConfirmAnswer | Promise<ConfirmAnswer>) };
  kit.engine.setInteraction({
    notify: (message) => void messages.push(message),
    ask: (request) => {
      questions.push(request);
      return typeof state.answer === 'function' ? state.answer() : state.answer;
    },
  });
  const applied: PartAssignment[] = [];
  const previews: [string, MaterialRecord][] = [];
  const dirty: boolean[] = [];
  const session = new MaterialEditSession({
    engine: kit.engine,
    selection,
    panels,
    requestFrame: frames.request,
    cancelFrame: frames.cancel,
    setTimer: timers.set,
    clearTimer: timers.clear,
    now: () => Date.UTC(2026, 11, 31),
    measureImage: async () => ({ width: 64, height: 64 }),
    onApplied: (assignment) => void applied.push(assignment),
    onPreviewChanged: (partKey, record) => void previews.push([partKey, record]),
    onDirtyChange: (value) => void dirty.push(value),
    ...options.session,
  });
  const select = options.select === undefined ? 'A' : options.select;
  if (select !== null) {
    selection.select(select);
    panels.showMaterialPanel();
  }
  if (options.start !== false) {
    session.start();
    await flush();
  }
  return {
    ...kit,
    selection,
    panels,
    frames,
    timers,
    messages,
    questions,
    view,
    state,
    applied,
    previews,
    dirty,
    session,
    codes: () => messages.map((message) => message.code),
    value: () => session.state.value,
  };
}

const png = (name = 'tile.png', size = 8): File => new File([new Uint8Array(size)], name, { type: 'image/png' });

describe('MaterialEditSession', () => {
  describe('the edited part', () => {
    it('ME-405, ME-406: the edited part is the active part of the selection, if the model has it', async () => {
      const kit = await setup({ select: null });
      expect(kit.value().partKey).toBeNull();
      kit.selection.select('B');
      await flush();
      expect(kit.value().partKey).toBe('B');
      expect(kit.value().partName).toBe('B');
    });

    it('ME-406: a part the engine does not know counts as no part', async () => {
      const kit = await setup({ select: null });
      kit.selection.setModelParts(['A', 'B', 'C', 'Ghost']);
      kit.selection.select('Ghost');
      await flush();
      expect(kit.value().partKey).toBeNull();
    });

    it('ME-06: when the edited part goes away the panels are closed without asking', async () => {
      const kit = await setup();
      kit.session.setScalar('roughness', 0.5);
      kit.frames.step();
      expect(kit.engine.previewPartKey).toBe('A');
      kit.selection.clearMaterial();
      expect(kit.panels.state.materialPanelVisible).toBe(false);
      expect(kit.questions).toEqual([]);
      expect(kit.engine.previewPartKey).toBeNull();
      expect(kit.value().partKey).toBeNull();
    });

    it('ME-10, ME-382: the session stands at the leave gate while it lives', async () => {
      const kit = await setup();
      expect(kit.engine.editGate.hasEditor).toBe(true);
      expect(kit.session.partName()).toBe('A');
      expect([kit.session.hasUnsavedChanges(), kit.session.isSaving(), kit.session.isLoading()]).toEqual([false, false, false]);
      kit.session.destroy();
      expect(kit.engine.editGate.hasEditor).toBe(false);
    });

    it('ME-39, ME-415: a part without a material shows blank values and is not an error', async () => {
      const kit = await setup();
      const { layer } = kit.value();
      expect(getChannelColor(layer, 'baseColor')).toBe('#ffffff');
      expect(layer.grayscaleTint).toBe(false);
      expect(['roughness', 'metalness', 'normal', 'opacity', 'ior'].map((name) => getChannelValue(layer, name as 'ior'))).toEqual([0, 0, 0, 1, 1]);
      expect([kit.value().hasRecord, kit.value().dirty, kit.value().loading]).toEqual([false, false, false]);
      expect(kit.messages).toEqual([]);
    });

    it('ME-300: the record the engine already holds for the part is taken, and the material source is not asked', async () => {
      const asked: string[] = [];
      const kit = await setup({
        applied: [assign('A', red)],
        session: { loadMaterial: async (key) => (asked.push(key), null) },
      });
      expect(getChannelColor(kit.value().layer, 'baseColor')).toBe('#ff0000');
      expect(getChannelValue(kit.value().layer, 'roughness')).toBe(0.35);
      expect(kit.value().hasRecord).toBe(true);
      expect(asked).toEqual([]);
    });

    it('ME-300, ME-515: without one the material source is asked, and "no record" leaves blank values without a message', async () => {
      const asked: string[] = [];
      const kit = await setup({
        select: null,
        session: {
          loadMaterial: async (key) => {
            asked.push(key);
            return key === 'A' ? assign('A', red) : null;
          },
        },
      });
      kit.selection.select('A');
      expect(kit.value().loading).toBe(true);
      await flush();
      expect(getChannelColor(kit.value().layer, 'baseColor')).toBe('#ff0000');
      kit.selection.select('B');
      await flush();
      expect(getChannelColor(kit.value().layer, 'baseColor')).toBe('#ffffff');
      expect(asked).toEqual(['A', 'B']);
      expect(kit.messages).toEqual([]);
    });

    it('ME-300: an answer for a part that is no longer edited is dropped', async () => {
      const answers = new Map<string, (value: PartAssignment | null) => void>();
      const kit = await setup({
        select: null,
        session: { loadMaterial: (key) => new Promise((resolve) => answers.set(key, resolve)) },
      });
      kit.selection.select('A');
      await flush();
      kit.engine.editGate.setLocked(false);
      kit.selection.select('B');
      await flush();
      answers.get('A')?.(assign('A', red));
      await flush();
      expect(kit.value().partKey).toBe('B');
      expect(kit.value().loading).toBe(true);
      answers.get('B')?.(null);
      await flush();
      expect(getChannelColor(kit.value().layer, 'baseColor')).toBe('#ffffff');
      expect(kit.value().loading).toBe(false);
    });

    it('ME-300, ME-360: a failed query shows an error and keeps apply off until the part is loaded again', async () => {
      let fail = true;
      const kit = await setup({
        session: {
          loadMaterial: async () => {
            if (fail) throw new Error('offline');
            return null;
          },
        },
      });
      expect(kit.codes()).toEqual(['material-query-failed']);
      expect(kit.messages[0]?.tone).toBe('error');
      expect(kit.value().queryFailed).toBe(true);
      kit.session.setScalar('roughness', 0.5);
      expect([kit.value().dirty, kit.value().canApply]).toEqual([true, false]);
      fail = false;
      kit.session.reset();
      await flush();
      expect(kit.value().queryFailed).toBe(false);
    });

    it('ME-304: a stored value of zero is shown as zero, also on a channel that has a texture', async () => {
      const kit = await setup({ applied: [assign('A', baseRecord({ normal: { value: 0, texture: 'n.png' } }))] });
      expect(getChannelValue(kit.value().layer, 'normal')).toBe(0);
      expect(kit.value().origins).toEqual({ normal: 'loaded' });
    });

    it('ME-298: selecting the edited part again does not load it again', async () => {
      const kit = await setup();
      kit.session.setScalar('roughness', 0.5);
      kit.selection.select('A');
      await flush();
      expect(getChannelValue(kit.value().layer, 'roughness')).toBe(0.5);
      expect(kit.value().dirty).toBe(true);
    });

    it('ME-410: another part is loaded by the same session, and what was unsaved on the first is gone from the view', async () => {
      const kit = await setup({ applied: [assign('B', red)] });
      const initial = materialOf(kit.engine, 'A');
      kit.session.setScalar('roughness', 0.5);
      kit.frames.step();
      expect(materialOf(kit.engine, 'A')).not.toBe(initial);
      kit.selection.select('B');
      await flush();
      expect(kit.value().partKey).toBe('B');
      expect(getChannelColor(kit.value().layer, 'baseColor')).toBe('#ff0000');
      expect(kit.value().dirty).toBe(false);
      expect(materialOf(kit.engine, 'A')).toBe(initial);
      expect(kit.engine.editGate.hasEditor).toBe(true);
    });

    it('ME-513, ME-51: the name and the label of the part come from the part information of the host', async () => {
      const kit = await setup({ select: null });
      kit.engine.setPartInfoSource((key) => (key === 'A' ? { name: 'Outsole', label: 'Rubber' } : null));
      kit.selection.select('A');
      await flush();
      expect([kit.value().partName, kit.value().partLabel]).toEqual(['Outsole', 'Rubber']);
      kit.engine.editGate.setLocked(false);
      kit.selection.select('B');
      await flush();
      expect([kit.value().partName, kit.value().partLabel]).toEqual(['B', null]);
    });
  });

  describe('busy states', () => {
    it('ME-29, ME-30, ME-31: the panel is loading while the material is asked for, and the lock follows', async () => {
      let answer: (value: PartAssignment | null) => void = () => undefined;
      const kit = await setup({
        select: null,
        session: { loadMaterial: () => new Promise((resolve) => (answer = resolve)) },
      });
      kit.selection.select('A');
      expect([kit.value().loading, kit.value().saving, kit.engine.isEditLocked()]).toEqual([true, false, true]);
      // Nothing can be changed while the part loads.
      kit.session.setScalar('roughness', 0.5);
      expect(getChannelValue(kit.value().layer, 'roughness')).toBe(0);
      answer(null);
      await flush();
      expect([kit.value().loading, kit.engine.isEditLocked()]).toEqual([false, false]);
    });

    it('ME-185: the panel stays loading until every texture of the stored material arrived or failed', async () => {
      let settle: () => void = () => undefined;
      const kit = await setup({ start: false });
      kit.session.expectPreview();
      kit.session.start();
      await flush();
      expect(kit.value().loading).toBe(true);
      kit.session.attachPreview({
        setRecord: () => undefined,
        whenSettled: () => new Promise<void>((resolve) => (settle = resolve)),
      });
      await flush();
      expect([kit.value().loading, kit.session.hasUnsavedChanges()]).toEqual([true, false]);
      settle();
      await flush();
      expect(kit.value().loading).toBe(false);
    });

    it('ME-38: without a part nothing can be applied and reset does nothing', async () => {
      const kit = await setup({ select: null });
      expect(kit.value().canApply).toBe(false);
      kit.session.reset();
      kit.session.setScalar('roughness', 0.5);
      expect(await kit.session.save()).toBe(false);
      expect(kit.value().partKey).toBeNull();
    });

    it('ME-41, ME-43, ME-44: read-only changes nothing, and a save is stopped with a warning', async () => {
      const kit = await setup({ applied: [assign('A', red)], session: { readOnly: true } });
      expect([kit.value().readOnly, kit.value().canApply]).toEqual([true, false]);
      kit.session.setScalar('roughness', 0.9);
      kit.session.setBaseColor('#00ff00');
      kit.session.setOffset('x', 0.2);
      kit.session.setGrayscaleTint(true);
      expect(await kit.session.uploadTexture('normal', png())).toBe(false);
      expect(kit.session.autoFill()).toBe(false);
      expect(getChannelValue(kit.value().layer, 'roughness')).toBe(0.35);
      expect(getChannelColor(kit.value().layer, 'baseColor')).toBe('#ff0000');
      expect(kit.value().dirty).toBe(false);
      expect(await kit.session.save()).toBe(false);
      expect(await kit.session.apply()).toBe(false);
      expect(kit.messages.map((message) => [message.tone, message.code])).toEqual([
        ['warning', 'read-only'],
        ['warning', 'read-only'],
      ]);
      kit.session.setReadOnly(false);
      expect(kit.value().canApply).toBe(true);
    });
  });

  describe('unsaved changes', () => {
    it('ME-316, ME-317, ME-319: nothing counts as unsaved while the part loads', async () => {
      let answer: (value: PartAssignment | null) => void = () => undefined;
      const kit = await setup({ select: null, session: { loadMaterial: () => new Promise((resolve) => (answer = resolve)) } });
      kit.selection.select('A');
      expect(kit.session.hasUnsavedChanges()).toBe(false);
      answer(assign('A', red));
      await flush();
      expect(kit.session.hasUnsavedChanges()).toBe(false);
    });

    it('ME-306, ME-318, ME-321: a change is unsaved until it is taken back or applied', async () => {
      const kit = await setup({ applied: [assign('A', red)] });
      expect(kit.value().dirty).toBe(false);
      kit.session.setScalar('roughness', 0.6);
      expect(kit.value().dirty).toBe(true);
      kit.session.setScalar('roughness', 0.35);
      expect(kit.value().dirty).toBe(false);
      kit.session.setScalar('metalness', 1);
      expect(await kit.session.save()).toBe(true);
      expect(kit.value().dirty).toBe(false);
      expect(kit.dirty).toEqual([true, false, true, false]);
    });

    it('ME-309: colors that differ only in letter case are the same', async () => {
      const kit = await setup({ applied: [assign('A', baseRecord({ baseColor: { color: '#AABBCC' }, sheen: { value: 0.5, color: '#DDEEFF' } }))] });
      kit.session.setBaseColor('#aabbcc');
      kit.session.setSheenColor('#ddeeff');
      expect(kit.value().dirty).toBe(false);
      kit.session.setSheenColor('#ddeefe');
      expect(kit.value().dirty).toBe(true);
    });

    it('ME-310, ME-540, ME-541: a texture counts by what it is: uploading one is a change, taking it off again is not', async () => {
      const kit = await setup({ applied: [assign('A', baseRecord({ roughness: { value: 1, texture: 'r.png' } }))] });
      const file = png();
      expect(await kit.session.uploadTexture('metalness', file)).toBe(true);
      expect(kit.value().dirty).toBe(true);
      kit.session.removeTexture('metalness');
      // The neutral factor that came with the upload stays, so the number still differs.
      expect(getChannelValue(kit.value().layer, 'metalness')).toBe(1);
      kit.session.setScalar('metalness', 0);
      expect(kit.value().dirty).toBe(false);
      kit.session.removeTexture('roughness');
      expect(kit.value().dirty).toBe(true);
    });

    it('ME-322: the apply scope is not part of the material', async () => {
      const kit = await setup();
      kit.selection.add('B');
      kit.session.setScope('part');
      kit.session.setScope('group');
      expect(kit.value().dirty).toBe(false);
    });

    it('ME-530: the host hears when unsaved changes appear and disappear', async () => {
      const kit = await setup();
      kit.session.setScalar('roughness', 0.4);
      kit.session.setScalar('roughness', 0.5);
      kit.session.setScalar('roughness', 0);
      expect(kit.dirty).toEqual([true, false]);
    });
  });

  describe('the view', () => {
    it('ME-325, MA-251: opening the panel without changing anything leaves the view alone', async () => {
      const kit = await setup({ applied: [assign('A', red)] });
      const material = materialOf(kit.engine, 'A');
      const appearance = kit.view.appearance;
      kit.frames.step();
      kit.frames.step();
      expect(materialOf(kit.engine, 'A')).toBe(material);
      expect(kit.engine.previewPartKey).toBeNull();
      expect(kit.view.appearance).toBe(appearance);
    });

    it('ME-323, ME-248: changes reach the view on the next frame, once for all changes of that frame', async () => {
      const kit = await setup();
      const begin = spyOn(kit.engine, 'beginPreview').and.callThrough();
      const update = spyOn(kit.engine, 'updatePreview').and.callThrough();
      kit.session.setScalar('roughness', 0.2);
      kit.session.setScalar('roughness', 0.4);
      kit.session.setBaseColor('#00ff00');
      expect(kit.engine.previewPartKey).toBeNull();
      expect(kit.frames.waiting.size).toBe(1);
      kit.frames.step();
      expect([begin.calls.count(), update.calls.count()]).toEqual([1, 0]);
      const material = physical(materialOf(kit.engine, 'A'));
      expect([material.roughness, material.color.getHexString()]).toEqual([0.4, '00ff00']);

      kit.session.setScalar('roughness', 0.6);
      kit.session.setScalar('roughness', 0.7);
      kit.frames.step();
      expect([begin.calls.count(), update.calls.count()]).toEqual([1, 1]);
      // The same material, rewritten.
      expect(materialOf(kit.engine, 'A')).toBe(material);
      expect(material.roughness).toBe(0.7);
    });

    it('ME-321, MA-252: when the values are back to what was stored the preview leaves the view', async () => {
      const kit = await setup({ applied: [assign('A', red)] });
      const stored = materialOf(kit.engine, 'A');
      kit.session.setScalar('roughness', 0.9);
      kit.frames.step();
      expect(materialOf(kit.engine, 'A')).not.toBe(stored);
      kit.session.setScalar('roughness', 0.35);
      kit.frames.step();
      expect(materialOf(kit.engine, 'A')).toBe(stored);
      expect(kit.engine.previewPartKey).toBeNull();
    });

    it('ME-324: nothing is synced to the view before the preview sphere exists', async () => {
      const kit = await setup({ start: false });
      kit.session.expectPreview();
      kit.session.start();
      await flush();
      kit.frames.step();
      expect(kit.engine.previewPartKey).toBeNull();
      const shown: MaterialRecord[] = [];
      kit.session.attachPreview({ setRecord: (record) => void shown.push(record), whenSettled: () => Promise.resolve() });
      await flush();
      expect(shown.length).toBeGreaterThan(0);
      kit.session.setScalar('roughness', 0.5);
      kit.frames.step();
      expect(kit.engine.previewPartKey).toBe('A');
      // The sphere gets every change at once, not on the next frame.
      expect(shown.at(-1)?.layers[0]?.channels.roughness?.value).toBe(0.5);
    });

    it('ME-77: what shows the record gets each change in the same call', async () => {
      const kit = await setup();
      const shown: number[] = [];
      kit.session.attachPreview({
        setRecord: (record) => void shown.push(record.layers[0]?.channels.roughness?.value ?? -1),
        whenSettled: () => Promise.resolve(),
      });
      const before = shown.length;
      kit.session.setScalar('roughness', 0.1);
      kit.session.setScalar('roughness', 0.2);
      expect(shown.slice(before)).toEqual([0.1, 0.2]);
    });

    it('ME-529: the preview event comes a moment after the last change, not on every frame', async () => {
      const kit = await setup();
      kit.session.setScalar('roughness', 0.2);
      kit.frames.step();
      kit.session.setScalar('roughness', 0.3);
      kit.frames.step();
      expect(kit.previews).toEqual([]);
      expect([...kit.timers.waiting.values()].map((timer) => timer.milliseconds)).toEqual([250]);
      kit.timers.fire();
      expect(kit.previews.length).toBe(1);
      expect(kit.previews[0]?.[0]).toBe('A');
      expect(kit.previews[0]?.[1].layers[0]?.channels.roughness?.value).toBe(0.3);
    });

    it('ME-529: no preview event once the changes were taken back', async () => {
      const kit = await setup();
      kit.session.setScalar('roughness', 0.2);
      kit.frames.step();
      kit.session.setScalar('roughness', 0);
      kit.frames.step();
      kit.timers.fire();
      expect(kit.previews).toEqual([]);
    });

    it('MA-295, ME-469: ending the session takes the preview off the view and lets the lock go', async () => {
      const kit = await setup();
      const initial = materialOf(kit.engine, 'A');
      kit.session.setScalar('roughness', 0.5);
      kit.frames.step();
      kit.engine.editGate.setLocked(true);
      kit.session.destroy();
      expect(materialOf(kit.engine, 'A')).toBe(initial);
      expect(kit.engine.isEditLocked()).toBe(false);
      expect(kit.frames.waiting.size).toBe(0);
      // Nothing more comes from the session.
      kit.session.setScalar('roughness', 0.9);
      kit.selection.select('B');
      expect(kit.engine.previewPartKey).toBeNull();
    });
  });

  describe('channels', () => {
    it('ME-243: a number is kept inside the range of its channel', async () => {
      const kit = await setup();
      kit.session.setScalar('roughness', 1.4);
      kit.session.setScalar('normal', 12);
      kit.session.setScalar('ior', 0.2);
      kit.session.setScalar('metalness', Number.NaN);
      const { layer } = kit.value();
      expect([getChannelValue(layer, 'roughness'), getChannelValue(layer, 'normal'), getChannelValue(layer, 'ior'), getChannelValue(layer, 'metalness')]).toEqual([1, 10, 1, 0]);
    });

    it('ME-148, ME-149: a color picked by hand replaces the base color and forgets the swatch', async () => {
      const kit = await setup();
      expect(kit.session.selectSwatch('teal', '#1F8A8C')).toBe(true);
      expect(kit.value().layer.channels.baseColor).toEqual({ color: '#1f8a8c', swatchId: 'teal' });
      kit.session.setBaseColor('#112233');
      expect(kit.value().layer.channels.baseColor).toEqual({ color: '#112233' });
    });

    it('ME-168, ME-169: a swatch sets color and swatch id; one without a valid color is refused; an empty id means no swatch', async () => {
      const kit = await setup();
      expect(kit.session.selectSwatch('bad', 'not-a-color')).toBe(false);
      expect(kit.value().dirty).toBe(false);
      expect(kit.session.selectSwatch('', '#abcdef')).toBe(true);
      expect(kit.value().layer.channels.baseColor).toEqual({ color: '#abcdef' });
    });

    it('ME-170: clearing the swatch keeps the color', async () => {
      const kit = await setup();
      kit.session.selectSwatch('teal', '#1f8a8c');
      kit.session.clearSwatch();
      expect(kit.value().layer.channels.baseColor).toEqual({ color: '#1f8a8c' });
    });

    it('ME-173: the swatch id is stored with the layer and comes back when the part is loaded', async () => {
      const kit = await setup();
      kit.session.selectSwatch('teal', '#1f8a8c');
      await kit.session.save();
      expect(kit.engine.getSnapshot('A')?.record.layers[0]?.channels.baseColor).toEqual({ color: '#1f8a8c', swatchId: 'teal' });
      kit.session.reset();
      await flush();
      expect(kit.value().layer.channels.baseColor?.swatchId).toBe('teal');
    });

    it('ME-174, ME-178: above the threshold the panel is in refraction mode; the number is kept as entered', async () => {
      const kit = await setup();
      kit.session.setScalar('ior', 1.0005);
      expect([kit.value().refractive, getChannelValue(kit.value().layer, 'ior')]).toEqual([false, 1.0005]);
      kit.session.setScalar('ior', 1.5);
      expect(kit.value().refractive).toBe(true);
    });

    it('ME-177: the transmission number is kept while the panel is in refraction mode', async () => {
      const kit = await setup();
      kit.session.setScalar('transmission', 0.4);
      kit.session.setScalar('ior', 1.5);
      expect(getChannelValue(kit.value().layer, 'transmission')).toBe(0.4);
      await kit.session.save();
      expect(kit.engine.getSnapshot('A')?.record.layers[0]?.channels.transmission?.value).toBe(0.4);
    });

    it('ME-233: the sheen color is set by itself and starts a sheen channel when there is none', async () => {
      const kit = await setup();
      kit.session.setSheenColor('#FF8800');
      expect(kit.value().layer.channels.sheen).toEqual({ value: 0, color: '#ff8800' });
      kit.session.setScalar('sheen', 0.7);
      expect(kit.value().layer.channels.sheen).toEqual({ value: 0.7, color: '#ff8800' });
    });
  });

  describe('textures', () => {
    it('ME-540: an uploaded file becomes the texture of the channel, marked as uploaded, with the neutral factor when the number was 0', async () => {
      const kit = await setup();
      const file = png();
      expect(await kit.session.uploadTexture('normal', file)).toBe(true);
      expect(getChannelTexture(kit.value().layer, 'normal')).toBe(file);
      expect(getChannelValue(kit.value().layer, 'normal')).toBe(1);
      expect(kit.value().origins).toEqual({ normal: 'uploaded' });
      expect(kit.value().dirty).toBe(true);

      await kit.session.uploadTexture('height', png());
      expect(getChannelValue(kit.value().layer, 'height')).toBe(0.001);
    });

    it('ME-540: a number that is not 0 is left alone by an upload', async () => {
      const kit = await setup();
      kit.session.setScalar('roughness', 0.3);
      await kit.session.uploadTexture('roughness', png());
      expect(getChannelValue(kit.value().layer, 'roughness')).toBe(0.3);
    });

    it('ME-540: a base color file leaves the color as it is', async () => {
      const kit = await setup();
      kit.session.setBaseColor('#123456');
      const file = png();
      await kit.session.uploadTexture('baseColor', file);
      expect(kit.value().layer.channels.baseColor).toEqual({ color: '#123456', texture: file });
    });

    it('ME-541: removing takes the texture and its origin away and keeps the number', async () => {
      const kit = await setup({ applied: [assign('A', baseRecord({ occlusion: { value: 0.8, texture: 'ao.png' } }))] });
      kit.session.removeTexture('occlusion');
      expect(getChannelTexture(kit.value().layer, 'occlusion')).toBeNull();
      expect(getChannelValue(kit.value().layer, 'occlusion')).toBe(0.8);
      expect(kit.value().origins).toEqual({});
      expect(kit.value().dirty).toBe(true);
    });

    it('ME-537: only PNG, JPEG and WebP are taken; with no type given the file name decides', async () => {
      const kit = await setup();
      expect(await kit.session.uploadTexture('normal', new File(['x'], 'note.txt', { type: 'text/plain' }))).toBe(false);
      expect(await kit.session.uploadTexture('normal', new File(['x'], 'tile.gif', { type: '' }))).toBe(false);
      expect(kit.messages.map((message) => [message.tone, message.code])).toEqual([
        ['error', 'texture-type'],
        ['error', 'texture-type'],
      ]);
      expect(await kit.session.uploadTexture('normal', new File(['x'], 'tile.JPG', { type: '' }))).toBe(true);
      expect(await kit.session.uploadTexture('roughness', new File(['x'], 'tile.webp', { type: 'image/webp' }))).toBe(true);
      expect(kit.value().dirty).toBe(true);
    });

    it('ME-538: a file over the size limit is refused, and the message names the limit', async () => {
      const kit = await setup({ session: { config: { textureMaxBytes: 1024 * 1024 } } });
      expect(await kit.session.uploadTexture('normal', png('big.png', 1024 * 1024 + 1))).toBe(false);
      expect(kit.codes()).toEqual(['texture-too-large']);
      expect(kit.messages[0]?.text).toContain('1 MB');
      expect(kit.value().dirty).toBe(false);
    });

    it('ME-539: an image with a side over the limit is refused with both sizes, and so is a file that is no image', async () => {
      let size: { width: number; height: number } | Error = { width: 9000, height: 100 };
      const kit = await setup({
        session: {
          measureImage: async () => {
            if (size instanceof Error) throw size;
            return size;
          },
        },
      });
      expect(await kit.session.uploadTexture('normal', png())).toBe(false);
      expect(kit.messages[0]?.text).toContain('9000');
      expect(kit.messages[0]?.text).toContain('8192');
      size = new Error('broken');
      expect(await kit.session.uploadTexture('normal', png())).toBe(false);
      expect(kit.codes()).toEqual(['texture-too-big', 'texture-unreadable']);
      expect(getChannelTexture(kit.value().layer, 'normal')).toBeNull();
      expect(kit.value().loading).toBe(false);
    });

    it('ME-481: a file that was still being read when the part changed is not used', async () => {
      let done: (size: { width: number; height: number }) => void = () => undefined;
      const kit = await setup({ session: { measureImage: () => new Promise((resolve) => (done = resolve)) } });
      const upload = kit.session.uploadTexture('normal', png());
      await flush();
      expect(kit.value().loading).toBe(true);
      kit.engine.editGate.setLocked(false);
      kit.selection.select('B');
      await flush();
      done({ width: 8, height: 8 });
      expect(await upload).toBe(false);
      expect(getChannelTexture(kit.value().layer, 'normal')).toBeNull();
      expect(kit.value().partKey).toBe('B');
    });

    it('ME-543: a base color file with a print resolution gives the tile its real size, unless the layer has one', async () => {
      // A PNG header with a pHYs chunk of 11811 pixels per meter, which is 300 DPI.
      const bytes = (...parts: number[][]): number[] => parts.flat();
      const chunk = (type: string, data: number[]): number[] =>
        bytes([0, 0, 0, data.length], [...type].map((letter) => letter.charCodeAt(0)), data, [0, 0, 0, 0]);
      const u32 = (value: number): number[] => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
      const header = bytes(
        [137, 80, 78, 71, 13, 10, 26, 10],
        chunk('IHDR', bytes(u32(1181), u32(2362), [8, 6, 0, 0, 0])),
        chunk('pHYs', bytes(u32(11811), u32(11811), [1])),
        chunk('IEND', []),
      );
      const file = new File([new Uint8Array(header)], 'print.png', { type: 'image/png' });
      const kit = await setup({ session: { measureImage: async () => ({ width: 1181, height: 2362 }) } });
      await kit.session.uploadTexture('baseColor', file);
      const size = kit.value().layer.tileSize;
      expect(size?.x).toBeCloseTo(10, 1);
      expect(size?.y).toBeCloseTo(20, 1);

      kit.session.setTileSize(3, 3);
      await kit.session.uploadTexture('baseColor', file);
      expect(kit.value().layer.tileSize).toEqual(jasmine.objectContaining({ x: 3, y: 3 }));
      // Other channels never set the size.
      kit.session.setTileSize(null, null);
      await kit.session.uploadTexture('normal', file);
      expect(kit.value().layer.tileSize).toBeNull();
    });
  });

  describe('placement', () => {
    it('ME-189, ME-197: offsets stay within half a tile and the rotation within one turn', async () => {
      const kit = await setup();
      kit.session.setOffset('x', 0.9);
      kit.session.setOffset('y', -2);
      kit.session.setRotation(400);
      const { uv } = kit.value().layer;
      expect([uv.offsetX, uv.offsetY, uv.rotation]).toEqual([0.5, -0.5, 360]);
      kit.session.setRotation(-5);
      expect(kit.value().layer.uv.rotation).toBe(0);
    });

    it('ME-195: a repeat count stays between 0.1 and the limit, and something that is no number becomes 0.1', async () => {
      const kit = await setup();
      kit.session.setRepeat('x', 25);
      kit.session.setRepeat('y', 0);
      expect([kit.value().layer.uv.repeatX, kit.value().layer.uv.repeatY]).toEqual([10, 0.1]);
      kit.session.setRepeat('x', Number.NaN);
      expect(kit.value().layer.uv.repeatX).toBe(0.1);
    });

    it('ME-191: a new limit is kept between 1 and 10000, and both counts are pulled back under it', async () => {
      const kit = await setup();
      kit.session.setRepeat('x', 8);
      kit.session.setRepeat('y', 3);
      expect(kit.session.commitRepeatMax(5)).toBe(5);
      const { uv } = kit.value().layer;
      expect([uv.repeatMax, uv.repeatX, uv.repeatY]).toEqual([5, 5, 3]);
      expect(kit.session.commitRepeatMax(0)).toBe(1);
      expect(kit.session.commitRepeatMax(99999)).toBe(10000);
      expect(kit.session.commitRepeatMax(Number.NaN)).toBe(10);
    });

    it('ME-196: with the axes linked the other count follows in proportion', async () => {
      const kit = await setup();
      kit.session.setRepeat('x', 2);
      kit.session.setRepeat('y', 4);
      kit.session.setRepeat('x', 3, true);
      expect([kit.value().layer.uv.repeatX, kit.value().layer.uv.repeatY]).toEqual([3, 6]);
      // The other axis would pass the limit: it stops there and this axis gives way.
      kit.session.setRepeat('x', 8, true);
      expect([kit.value().layer.uv.repeatX, kit.value().layer.uv.repeatY]).toEqual([5, 10]);
      // The other axis would fall under 0.1.
      kit.session.setRepeat('y', 0.1, true);
      expect([kit.value().layer.uv.repeatX, kit.value().layer.uv.repeatY]).toEqual([0.1, 0.2]);
    });

    it('ME-545: two positive numbers set the tile size, an empty field clears it, anything else changes nothing', async () => {
      const kit = await setup();
      expect(kit.session.setTileSize(2, 4)).toBe(true);
      expect(kit.value().layer.tileSize).toEqual(jasmine.objectContaining({ x: 2, y: 4 }));
      expect(kit.value().dirty).toBe(true);
      expect(kit.session.setTileSize(0, 4)).toBe(false);
      expect(kit.session.setTileSize(-1, 4)).toBe(false);
      expect(kit.session.setTileSize(Number.NaN, 4)).toBe(false);
      expect(kit.value().layer.tileSize).toEqual(jasmine.objectContaining({ x: 2, y: 4 }));
      expect(kit.session.setTileSize(null, 4)).toBe(true);
      expect(kit.value().layer.tileSize).toBeNull();
      expect(kit.session.setTileSize(null, null)).toBe(false);
    });
  });

  describe('auto-fill', () => {
    async function sized(surface: { u: number; v: number } | null = { u: 20, v: 10 }) {
      const kit = await setup({ select: null });
      kit.engine.setPartInfoSource(() => ({ surfaceSize: surface }));
      kit.selection.select('A');
      kit.panels.showMaterialPanel();
      await flush();
      return kit;
    }

    it('ME-205, ME-514: without the size of the part or of the tile the button says what is missing', async () => {
      const kit = await sized();
      expect(kit.value().autoFill).toBe('missingSize');
      expect(kit.session.autoFill()).toBe(false);
      kit.session.setTileSize(2, 2);
      expect(kit.value().autoFill).toBe('ready');
    });

    it('ME-203, ME-206: filling writes both counts, raises the limit to hold them and marks the layer as auto-filled', async () => {
      const kit = await sized({ u: 40, v: 10 });
      kit.session.setTileSize(2, 2);
      expect(kit.session.autoFill()).toBe(true);
      const { layer } = kit.value();
      expect([layer.uv.repeatX, layer.uv.repeatY]).toEqual([20, 5]);
      expect(layer.uv.repeatMax).toBeGreaterThanOrEqual(20);
      expect(layer.seamless.autoFilled).toBe(true);
    });

    it('ME-204, ME-210: counts outside the usable range are not written and a warning is shown', async () => {
      const kit = await sized({ u: 20, v: 10 });
      kit.session.setTileSize(0.0001, 2);
      expect(kit.value().autoFill).toBe('outOfRange');
      const warn = spyOn(console, 'warn');
      expect(kit.session.autoFill()).toBe(false);
      expect(kit.codes()).toEqual(['auto-fill-out-of-range']);
      expect(warn).toHaveBeenCalled();
      expect([kit.value().layer.uv.repeatX, kit.value().layer.uv.repeatY]).toEqual([1, 1]);
    });

    it('ME-200: a count set by hand is no longer an auto-filled one', async () => {
      const kit = await sized();
      kit.session.setTileSize(2, 2);
      kit.session.autoFill();
      kit.session.setRepeat('x', 3);
      expect(kit.value().layer.seamless.autoFilled).toBe(false);
      // From now on a quarter turn leaves the counts alone.
      kit.session.setRotation(90);
      expect([kit.value().layer.uv.repeatX, kit.value().layer.uv.repeatY]).toEqual([3, 5]);
    });

    it('ME-208: a rotation that swaps the axes works auto-filled counts out again', async () => {
      const kit = await sized({ u: 20, v: 10 });
      kit.session.setTileSize(2, 2);
      kit.session.autoFill();
      expect([kit.value().layer.uv.repeatX, kit.value().layer.uv.repeatY]).toEqual([10, 5]);
      kit.session.setRotation(30);
      expect([kit.value().layer.uv.repeatX, kit.value().layer.uv.repeatY]).toEqual([10, 5]);
      kit.session.setRotation(90);
      expect([kit.value().layer.uv.repeatX, kit.value().layer.uv.repeatY]).toEqual([5, 10]);
    });

    it('ME-545: a new tile size works auto-filled counts out again', async () => {
      const kit = await sized({ u: 20, v: 10 });
      kit.session.setTileSize(2, 2);
      kit.session.autoFill();
      kit.session.setTileSize(4, 5);
      expect([kit.value().layer.uv.repeatX, kit.value().layer.uv.repeatY]).toEqual([5, 2]);
    });

    it('ME-212: the flag comes from the stored layer, and is off for a part without a material', async () => {
      const record = baseRecord({});
      record.layers[0]!.seamless.autoFilled = true;
      const kit = await setup({ applied: [assign('A', record)] });
      expect(kit.value().layer.seamless.autoFilled).toBe(true);
      kit.selection.select('B');
      await flush();
      expect(kit.value().layer.seamless.autoFilled).toBe(false);
    });
  });

  describe('apply scope', () => {
    it('ME-347, ME-349: with several parts selected the scope is "selected" by itself, and counts the edited part', async () => {
      const kit = await setup();
      expect([kit.value().scope, kit.value().selectedTotal, kit.value().selectedAvailable]).toEqual(['part', 1, false]);
      kit.selection.add('B');
      kit.selection.add('C');
      expect([kit.value().scope, kit.value().selectedTotal, kit.value().selectedAvailable]).toEqual(['selected', 3, true]);
      expect(kit.value().batchTargets).toEqual(['B', 'C']);
    });

    it('ME-411: adding parts to the selection keeps the edited part and what the panel holds', async () => {
      const kit = await setup();
      kit.session.setScalar('roughness', 0.5);
      kit.selection.add('B');
      await flush();
      expect(kit.value().partKey).toBe('A');
      expect(getChannelValue(kit.value().layer, 'roughness')).toBe(0.5);
      expect(kit.questions).toEqual([]);
    });

    it('ME-348, ME-350: a scope that is not available cannot be chosen', async () => {
      const kit = await setup();
      kit.engine.setPartInfoSource((key) => ({ groupKey: key }));
      kit.selection.select('A');
      kit.session.setScope('selected');
      kit.session.setScope('group');
      expect([kit.value().scope, kit.value().selectedAvailable, kit.value().groupAvailable]).toEqual(['part', false, false]);
    });

    it('ME-350, ME-354: a chosen scope decides the other parts: the selection, the group, or none', async () => {
      const kit = await setup({ parts: ['A', 'B', 'C', 'D'], select: null });
      kit.engine.setPartInfoSource((key) => ({ groupKey: key === 'D' ? 'other' : 'upper' }));
      kit.selection.select('A');
      await flush();
      kit.selection.add('D');
      expect(kit.value().batchTargets).toEqual(['D']);
      kit.session.setScope('group');
      expect([kit.value().scope, kit.value().batchTargets]).toEqual(['group', ['B', 'C']]);
      kit.session.setScope('part');
      expect([kit.value().scope, kit.value().batchTargets]).toEqual(['part', []]);
    });

    it('ME-351: a chosen scope that stops being available falls back to the automatic one', async () => {
      const kit = await setup();
      kit.selection.add('B');
      kit.session.setScope('selected');
      kit.selection.remove('B');
      expect(kit.value().scope).toBe('part');
    });

    it('ME-353: "this part" is forgotten when the number of selected parts changes', async () => {
      const kit = await setup();
      kit.selection.add('B');
      kit.session.setScope('part');
      expect(kit.value().scope).toBe('part');
      kit.selection.add('C');
      expect(kit.value().scope).toBe('selected');
    });

    it('ME-297, ME-352: another edited part starts without a chosen scope', async () => {
      const kit = await setup();
      kit.selection.add('B');
      kit.session.setScope('part');
      kit.selection.select('B');
      await flush();
      expect([kit.value().partKey, kit.value().scope]).toEqual(['B', 'selected']);
    });

    it('ME-40: with several parts selected the panel still shows the material of the edited part only', async () => {
      const kit = await setup({ applied: [assign('A', red), assign('B', baseRecord({ baseColor: { color: '#00ff00' } }))] });
      kit.selection.add('B');
      await flush();
      expect(getChannelColor(kit.value().layer, 'baseColor')).toBe('#ff0000');
    });
  });

  describe('saving', () => {
    it('ME-531, ME-528: without storage the preview becomes the material, the record is kept by the engine and the event is sent', async () => {
      const kit = await setup();
      kit.session.setScalar('roughness', 0.6);
      kit.frames.step();
      const preview = materialOf(kit.engine, 'A');
      expect(await kit.session.save()).toBe(true);
      expect(materialOf(kit.engine, 'A')).toBe(preview);
      expect(kit.engine.previewPartKey).toBeNull();
      expect(kit.engine.getSnapshot('A')?.record.layers[0]?.channels.roughness?.value).toBe(0.6);
      expect(kit.applied.map((item) => item.partKey)).toEqual(['A']);
      expect([kit.value().dirty, kit.value().hasRecord]).toEqual([false, true]);
    });

    it('ME-344: the view shows what is about to be stored even when the frame had not come yet', async () => {
      const kit = await setup();
      kit.session.setScalar('roughness', 0.6);
      // No frame ran: the change is not in the view.
      expect(kit.engine.previewPartKey).toBeNull();
      expect(await kit.session.save()).toBe(true);
      expect(physical(materialOf(kit.engine, 'A')).roughness).toBe(0.6);
    });

    it('ME-359, ME-371: apply saves and then hides the panel, without a message for one part', async () => {
      const storage = new Storage();
      const kit = await setup({ session: { storage } });
      kit.session.setScalar('roughness', 0.6);
      expect(await kit.session.apply()).toBe(true);
      expect(kit.panels.state.materialPanelVisible).toBe(false);
      expect(storage.saved.length).toBe(1);
      expect(storage.saved[0]?.[0]?.partKey).toBe('A');
      expect(kit.engine.getSnapshot('A')?.recordId).toBe('stored-A');
      expect(kit.messages).toEqual([]);
      expect(kit.applied.map((item) => item.recordId)).toEqual(['stored-A']);
    });

    it('ME-359, ME-368: a save that fails says so and leaves the panel, the preview and the changes as they are', async () => {
      const storage = new Storage();
      storage.reply = () => {
        throw new Error('offline');
      };
      const kit = await setup({ session: { storage } });
      kit.session.setScalar('roughness', 0.6);
      kit.frames.step();
      expect(await kit.session.apply()).toBe(false);
      expect(kit.panels.state.materialPanelVisible).toBe(true);
      expect(kit.messages.map((message) => [message.tone, message.code])).toEqual([['error', 'save-failed']]);
      expect(kit.messages[0]?.text).toContain('offline');
      expect([kit.value().dirty, kit.value().saving]).toEqual([true, false]);
      expect(kit.engine.previewPartKey).toBe('A');
      expect(kit.engine.getSnapshot('A')).toBeNull();
      expect(kit.applied).toEqual([]);
    });

    it('ME-360: apply is off for a part without a record until something changes, and on for a part that has one', async () => {
      const kit = await setup({ applied: [assign('B', red)] });
      expect(kit.value().canApply).toBe(false);
      expect(await kit.session.apply()).toBe(false);
      kit.session.setScalar('roughness', 0.2);
      expect(kit.value().canApply).toBe(true);
      kit.session.setScalar('roughness', 0);
      expect(kit.value().canApply).toBe(false);
      kit.selection.select('B');
      await flush();
      expect([kit.value().dirty, kit.value().canApply]).toEqual([false, true]);
    });

    it('ME-36, ME-362, ME-363: while a save runs the panel says so, a second save is refused and the part cannot change', async () => {
      const storage = new Storage();
      let finish: (value: PartAssignment[]) => void = () => undefined;
      storage.reply = () => new Promise((resolve) => (finish = resolve));
      const kit = await setup({ session: { storage } });
      kit.session.setScalar('roughness', 0.6);
      const first = kit.session.save();
      await flush();
      expect([kit.value().saving, kit.value().canApply, kit.engine.isEditLocked()]).toEqual([true, false, true]);
      expect(await kit.session.save()).toBe(false);
      kit.session.reset();
      kit.session.setScalar('roughness', 0.9);
      expect(getChannelValue(kit.value().layer, 'roughness')).toBe(0.6);
      finish(storage.saved[0]!.map((item) => ({ ...item, recordId: 'r1' })));
      expect(await first).toBe(true);
      expect([kit.value().saving, kit.engine.isEditLocked()]).toEqual([false, false]);
      expect(storage.saved.length).toBe(1);
    });

    it('ME-365, ME-366: a record that came back incomplete is an error, and its id is used for the next try', async () => {
      const storage = new Storage();
      storage.reply = (sent) => sent.map((item) => ({ ...item, recordId: 'r7', record: { ...item.record, layers: [] } }));
      const kit = await setup({ session: { storage } });
      kit.session.setScalar('roughness', 0.6);
      expect(await kit.session.save()).toBe(false);
      expect(kit.codes()).toEqual(['save-incomplete']);
      expect(kit.value().dirty).toBe(true);
      storage.reply = (sent) => [...sent];
      expect(await kit.session.save()).toBe(true);
      expect(storage.saved[1]?.[0]?.recordId).toBe('r7');
    });

    it('ME-369, ME-524: what storage returns replaces what the panel holds', async () => {
      const storage = new Storage();
      storage.reply = (sent) =>
        sent.map((item) => ({
          ...item,
          recordId: 'r1',
          record: { ...item.record, layers: item.record.layers.map((layer) => ({ ...layer, channels: { ...layer.channels, normal: { value: 1, texture: 'stored/normal.png' } } })) },
        }));
      const kit = await setup({ session: { storage } });
      await kit.session.uploadTexture('normal', png());
      expect(await kit.session.save()).toBe(true);
      expect(getChannelTexture(kit.value().layer, 'normal')).toBe('stored/normal.png');
      expect(kit.value().dirty).toBe(false);
      // The next save updates the record that exists now.
      kit.session.setScalar('roughness', 0.2);
      await kit.session.save();
      expect(storage.saved[1]?.[0]?.recordId).toBe('r1');
    });

    it('ME-364, ME-486: a save that is on its way when the session ends still completes, through the record', async () => {
      const storage = new Storage();
      let finish: (value: PartAssignment[]) => void = () => undefined;
      storage.reply = () => new Promise((resolve) => (finish = resolve));
      const kit = await setup({ session: { storage } });
      kit.session.setScalar('roughness', 0.6);
      const saving = kit.session.save();
      await flush();
      kit.session.destroy();
      expect(kit.engine.previewPartKey).toBeNull();
      finish(storage.saved[0]!.map((item) => ({ ...item, recordId: 'r1' })));
      expect(await saving).toBe(true);
      await kit.idle();
      expect(kit.engine.getSnapshot('A')?.recordId).toBe('r1');
      expect(physical(materialOf(kit.engine, 'A')).roughness).toBe(0.6);
      expect(kit.applied.map((item) => item.partKey)).toEqual(['A']);
    });

    it('ME-361: a save does nothing while loading, and waits for the preview sphere', async () => {
      const kit = await setup({ start: false });
      kit.session.expectPreview();
      kit.session.start();
      await flush();
      expect(await kit.session.save()).toBe(false);
      kit.session.attachPreview({ setRecord: () => undefined, whenSettled: () => Promise.resolve() });
      await flush();
      kit.session.setScalar('roughness', 0.4);
      expect(await kit.session.save()).toBe(true);
    });

    it('ME-361: a save that returns after the host moved on to other work is dropped', async () => {
      const storage = new Storage();
      let context = 'one';
      storage.reply = (sent) => {
        context = 'two';
        return [...sent];
      };
      const kit = await setup({ session: { storage, contextId: () => context } });
      kit.session.setScalar('roughness', 0.6);
      expect(await kit.session.save()).toBe(false);
      expect(kit.engine.getSnapshot('A')).toBeNull();
      expect(kit.applied).toEqual([]);
    });
  });

  describe('several parts', () => {
    async function several(storage: Storage | null = new Storage()) {
      const kit = await setup({ session: { storage } });
      kit.selection.add('B');
      kit.selection.add('C');
      kit.session.setBaseColor('#00ff00');
      return kit;
    }

    it('ME-358: with other parts in scope, apply asks once and does nothing when the answer is no', async () => {
      const kit = await several();
      kit.state.answer = 'cancel';
      expect(await kit.session.apply()).toBe(false);
      expect(kit.questions.length).toBe(1);
      expect(kit.questions[0]?.message).toContain('3 parts');
      expect(kit.questions[0]?.message).toContain('"A"');
      expect(kit.panels.state.materialPanelVisible).toBe(true);
      expect(kit.value().dirty).toBe(true);
      expect(kit.engine.getSnapshot('A')).toBeNull();
    });

    it('ME-374, ME-377, ME-528: after a yes the other parts get the material, one success message and one event each', async () => {
      const kit = await several();
      expect(await kit.session.apply()).toBe(true);
      await kit.idle();
      expect(['A', 'B', 'C'].map((key) => kit.engine.getSnapshot(key)?.record.layers[0]?.channels.baseColor?.color)).toEqual([
        '#00ff00',
        '#00ff00',
        '#00ff00',
      ]);
      expect(kit.messages.map((message) => [message.tone, message.code])).toEqual([['success', 'batch-saved']]);
      expect(kit.messages[0]?.text).toContain('3 parts');
      expect(kit.applied.map((item) => item.partKey)).toEqual(['A', 'B', 'C']);
      expect(kit.panels.state.materialPanelVisible).toBe(false);
    });

    it('ME-372: with only the edited part in scope nobody is asked and no batch runs', async () => {
      const kit = await several();
      kit.session.setScope('part');
      const batch = spyOn(kit.engine, 'batchApply').and.callThrough();
      expect(await kit.session.apply()).toBe(true);
      expect(kit.questions).toEqual([]);
      expect(batch).not.toHaveBeenCalled();
      expect(kit.engine.getSnapshot('B')).toBeNull();
    });

    it('ME-361: the parts in scope are fixed when the save starts', async () => {
      const storage = new Storage();
      const kit = await several(storage);
      storage.reply = (sent) => {
        kit.selection.remove('C');
        return [...sent];
      };
      expect(await kit.session.save()).toBe(true);
      await kit.idle();
      expect(kit.engine.getSnapshot('C')).not.toBeNull();
    });

    it('ME-373: the panel is loading and locked while the other parts are written', async () => {
      const storage = new Storage();
      const kit = await several(storage);
      const during: [boolean, boolean][] = [];
      storage.reply = (sent) => {
        if (sent.length > 1) during.push([kit.value().loading, kit.engine.isEditLocked()]);
        return [...sent];
      };
      await kit.session.save();
      expect(during).toEqual([[true, true]]);
      expect([kit.value().loading, kit.engine.isEditLocked()]).toEqual([false, false]);
    });

    it('ME-376, ME-377, ME-379: parts that were changed on screen but not stored are named in an error, and the save still counts', async () => {
      const storage = new Storage();
      const kit = await several(storage);
      storage.reply = (sent) => {
        if (sent.length > 1) throw new Error('offline');
        return [...sent];
      };
      expect(await kit.session.apply()).toBe(true);
      await kit.idle();
      expect(kit.messages.map((message) => [message.tone, message.code])).toEqual([['error', 'batch-not-saved']]);
      expect(kit.messages[0]?.text).toContain('B, C');
      expect(kit.messages[0]?.text).toContain('offline');
      expect(physical(materialOf(kit.engine, 'B')).color.getHexString()).toBe('00ff00');
      expect(kit.panels.state.materialPanelVisible).toBe(false);
      expect(kit.applied.map((item) => item.partKey)).toEqual(['A']);
    });

    it('ME-377: when no other part could be changed there is one warning and nothing else', async () => {
      const kit = await several();
      spyOn(kit.engine, 'batchApply').and.resolveTo({ applied: [], saved: [], failed: [], skipped: ['B', 'C'], errors: [] });
      expect(await kit.session.save()).toBe(true);
      expect(kit.messages.map((message) => [message.tone, message.code])).toEqual([['warning', 'batch-none']]);
    });

    it('ME-377: skipped parts are named in a warning next to the success message', async () => {
      const kit = await several();
      spyOn(kit.engine, 'batchApply').and.resolveTo({ applied: ['B'], saved: ['B'], failed: [], skipped: ['C'], errors: [] });
      await kit.session.save();
      expect(kit.messages.map((message) => [message.tone, message.code])).toEqual([
        ['warning', 'batch-skipped'],
        ['success', 'batch-saved'],
      ]);
      expect(kit.messages[0]?.text).toContain('C');
      expect(kit.messages[1]?.text).toContain('2 parts');
    });

    it('ME-378, ME-379: a batch that throws is an error of its own, and the edited part stays saved', async () => {
      const kit = await several();
      spyOn(kit.engine, 'batchApply').and.rejectWith(new Error('boom'));
      expect(await kit.session.apply()).toBe(true);
      expect(kit.messages.map((message) => [message.tone, message.code])).toEqual([['error', 'batch-failed']]);
      expect(kit.engine.getSnapshot('A')).not.toBeNull();
      expect(kit.value().loading).toBe(false);
    });

    it('ME-375: every other part gets a record of its own, with offsets at zero', async () => {
      const kit = await several(null);
      kit.session.setOffset('x', 0.25);
      await kit.session.save();
      await kit.idle();
      const a = kit.engine.getSnapshot('A');
      const b = kit.engine.getSnapshot('B');
      expect(a?.record.layers[0]?.uv.offsetX).toBe(0.25);
      expect(b?.record.layers[0]?.uv.offsetX).toBe(0);
      expect(b?.record).not.toBe(a?.record);
      expect(b?.partKey).toBe('B');
    });
  });

  describe('cancel, leave and reset', () => {
    it('ME-380: cancel hides the panel at once when nothing is unsaved', async () => {
      const kit = await setup();
      expect(await kit.session.cancel()).toBe(true);
      expect(kit.panels.state.materialPanelVisible).toBe(false);
      expect(kit.questions).toEqual([]);
    });

    it('ME-380, ME-387: with unsaved changes cancel asks, and "keep editing" changes nothing', async () => {
      const kit = await setup();
      kit.session.setScalar('roughness', 0.5);
      kit.frames.step();
      kit.state.answer = 'cancel';
      expect(await kit.session.cancel()).toBe(false);
      expect(kit.questions.length).toBe(1);
      expect(kit.panels.state.materialPanelVisible).toBe(true);
      expect([kit.value().dirty, kit.engine.previewPartKey]).toEqual([true, 'A']);
    });

    it('ME-388: "discard" takes the preview off the view and the panel closes', async () => {
      const kit = await setup();
      const initial = materialOf(kit.engine, 'A');
      kit.session.setScalar('roughness', 0.5);
      kit.frames.step();
      kit.state.answer = 'secondary';
      expect(await kit.session.cancel()).toBe(true);
      expect(materialOf(kit.engine, 'A')).toBe(initial);
      expect(kit.panels.state.materialPanelVisible).toBe(false);
      expect(kit.engine.getSnapshot('A')).toBeNull();
    });

    it('ME-389: "apply" saves first; the panel closes when that worked', async () => {
      const storage = new Storage();
      const kit = await setup({ session: { storage } });
      kit.session.setScalar('roughness', 0.5);
      kit.state.answer = 'confirm';
      expect(await kit.session.cancel()).toBe(true);
      expect(storage.saved.length).toBe(1);
      expect(kit.panels.state.materialPanelVisible).toBe(false);

      kit.panels.showMaterialPanel();
      storage.reply = () => {
        throw new Error('offline');
      };
      kit.session.setScalar('roughness', 0.7);
      expect(await kit.session.cancel()).toBe(false);
      expect(kit.panels.state.materialPanelVisible).toBe(true);
      expect(kit.value().dirty).toBe(true);
    });

    it('ME-383: discarding only takes the preview off: the changes still count, and the next change shows them again', async () => {
      const kit = await setup();
      kit.session.setScalar('roughness', 0.5);
      kit.frames.step();
      kit.session.discard();
      expect(kit.engine.previewPartKey).toBeNull();
      expect(kit.value().dirty).toBe(true);
      expect(getChannelValue(kit.value().layer, 'roughness')).toBe(0.5);
      kit.session.setScalar('metalness', 0.5);
      kit.frames.step();
      expect(kit.engine.previewPartKey).toBe('A');
      const material = physical(materialOf(kit.engine, 'A'));
      expect([material.roughness, material.metalness]).toEqual([0.5, 0.5]);
    });

    it('ME-399, ME-401, ME-402: reset goes back to what was last applied and takes the preview off the view', async () => {
      const kit = await setup({ applied: [assign('A', red)] });
      const stored = materialOf(kit.engine, 'A');
      kit.session.setScalar('roughness', 0.9);
      await kit.session.uploadTexture('normal', png());
      kit.frames.step();
      kit.session.reset();
      await flush();
      expect(getChannelValue(kit.value().layer, 'roughness')).toBe(0.35);
      expect(getChannelTexture(kit.value().layer, 'normal')).toBeNull();
      expect(kit.value().dirty).toBe(false);
      expect(materialOf(kit.engine, 'A')).toBe(stored);
      expect(kit.value().origins).toEqual({});
    });

    it('ME-399: a part that was never applied goes back to blank values', async () => {
      const kit = await setup();
      kit.session.setBaseColor('#123456');
      kit.session.reset();
      await flush();
      expect(getChannelColor(kit.value().layer, 'baseColor')).toBe('#ffffff');
      expect(kit.value().dirty).toBe(false);
    });

    it('ME-400, ME-403, ME-404: reset asks nothing, keeps the scope and the panel, and also works when read-only', async () => {
      const kit = await setup({ applied: [assign('A', red)] });
      kit.selection.add('B');
      kit.session.setScope('part');
      kit.session.setScalar('roughness', 0.9);
      kit.session.setReadOnly(true);
      kit.session.reset();
      await flush();
      expect(kit.questions).toEqual([]);
      expect(kit.value().scope).toBe('part');
      expect(kit.panels.state.materialPanelVisible).toBe(true);
      expect(getChannelValue(kit.value().layer, 'roughness')).toBe(0.35);
      expect([...kit.selection.state.selectedKeys]).toEqual(['A', 'B']);
    });

    it('ME-212: reset turns the auto-filled flag back to what was stored', async () => {
      const kit = await setup({ select: null });
      kit.engine.setPartInfoSource(() => ({ surfaceSize: { u: 20, v: 10 } }));
      kit.selection.select('A');
      await flush();
      kit.session.setTileSize(2, 2);
      kit.session.autoFill();
      expect(kit.value().layer.seamless.autoFilled).toBe(true);
      kit.session.reset();
      await flush();
      expect(kit.value().layer.seamless.autoFilled).toBe(false);
    });
  });

  describe('texts', () => {
    it('ME-546: the messages of the session can be replaced by the host', async () => {
      const kit = await setup({ session: { texts: { textureType: 'Wrong kind of file.' } } });
      await kit.session.uploadTexture('normal', new File(['x'], 'a.txt', { type: 'text/plain' }));
      expect(kit.messages[0]?.text).toBe('Wrong kind of file.');
    });
  });
});

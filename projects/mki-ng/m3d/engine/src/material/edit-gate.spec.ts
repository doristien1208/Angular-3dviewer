import { DEFAULT_LEAVE_TEXTS, EditGate, type EditHandler } from './edit-gate';
import type { ConfirmAnswer, ConfirmRequest, UserMessage } from './interaction';

interface Kit {
  gate: EditGate;
  messages: UserMessage[];
  questions: ConfirmRequest[];
  /** What the next question is answered with; a function is called when the question is asked. */
  answer: ConfirmAnswer | (() => ConfirmAnswer);
}

function createGate(): Kit {
  const kit: Kit = {
    messages: [],
    questions: [],
    answer: 'cancel',
    gate: new EditGate({
      notify: (message) => void kit.messages.push(message),
      ask: (request) => {
        kit.questions.push(request);
        return typeof kit.answer === 'function' ? kit.answer() : kit.answer;
      },
    }),
  };
  return kit;
}

class Handler implements EditHandler {
  name: string | null = 'Sole';
  dirty = false;
  saving = false;
  loading = false;
  saveResult = true;
  readonly calls: string[] = [];
  partName = (): string | null => this.name;
  hasUnsavedChanges = (): boolean => this.dirty;
  isSaving = (): boolean => this.saving;
  isLoading = (): boolean => this.loading;
  save = async (): Promise<boolean> => {
    this.calls.push('save');
    return this.saveResult;
  };
  discard = (): void => void this.calls.push('discard');
}

describe('EditGate', () => {
  it('MA-285, ME-384: without an editor the edit may be left and nobody is asked', async () => {
    const kit = createGate();
    expect(await kit.gate.confirmLeave()).toBe(true);
    expect(kit.questions.length + kit.messages.length).toBe(0);
    expect(kit.gate.hasEditor).toBe(false);
  });

  it('MA-283: a new editor replaces the old one, and only the registered editor can be removed', async () => {
    const kit = createGate();
    const first = new Handler();
    const second = new Handler();
    kit.gate.register(first);
    kit.gate.register(second);
    second.dirty = true;
    expect(kit.gate.hasUnsavedChanges()).toBe(true);
    kit.gate.unregister(first);
    expect(kit.gate.hasEditor).toBe(true);
    kit.gate.unregister(second);
    expect(kit.gate.hasEditor).toBe(false);
  });

  it('MA-296: unsaved changes are those of the editor, and there are none without an editor', () => {
    const kit = createGate();
    expect(kit.gate.hasUnsavedChanges()).toBe(false);
    const handler = new Handler();
    kit.gate.register(handler);
    expect(kit.gate.hasUnsavedChanges()).toBe(false);
    handler.dirty = true;
    expect(kit.gate.hasUnsavedChanges()).toBe(true);
  });

  it('MA-286: while a save is running the edit cannot be left, and a message says so', async () => {
    const kit = createGate();
    const handler = new Handler();
    handler.saving = true;
    handler.dirty = true;
    kit.gate.register(handler);
    expect(await kit.gate.confirmLeave()).toBe(false);
    expect(kit.messages).toEqual([{ tone: 'info', text: DEFAULT_LEAVE_TEXTS.saving, code: 'material-saving' }]);
    expect(kit.questions.length).toBe(0);
    expect(handler.calls).toEqual([]);
  });

  it('MA-287: without unsaved changes the preview is discarded once and the edit is left, even while loading', async () => {
    const kit = createGate();
    const handler = new Handler();
    handler.loading = true;
    kit.gate.register(handler);
    expect(await kit.gate.confirmLeave()).toBe(true);
    expect(handler.calls).toEqual(['discard']);
    expect(kit.questions.length + kit.messages.length).toBe(0);
  });

  it('MA-288: unsaved changes while loading keep the edit, with a message and no question', async () => {
    const kit = createGate();
    const handler = new Handler();
    handler.dirty = true;
    handler.loading = true;
    kit.gate.register(handler);
    expect(await kit.gate.confirmLeave()).toBe(false);
    expect(kit.messages.map((message) => message.code)).toEqual(['material-loading']);
    expect(kit.questions.length).toBe(0);
    expect(handler.calls).toEqual([]);
  });

  it('MA-289: saving is checked before unsaved changes, and unsaved changes before loading', async () => {
    const kit = createGate();
    const handler = new Handler();
    kit.gate.register(handler);
    // Saving wins over everything else.
    Object.assign(handler, { saving: true, dirty: false, loading: true });
    expect(await kit.gate.confirmLeave()).toBe(false);
    expect(kit.messages.map((message) => message.code)).toEqual(['material-saving']);
    // No unsaved changes wins over loading.
    Object.assign(handler, { saving: false, dirty: false, loading: true });
    expect(await kit.gate.confirmLeave()).toBe(true);
    expect(kit.messages.length).toBe(1);
  });

  it('MA-290, ME-385, ME-386: unsaved changes ask a warning question with three answers that names the part', async () => {
    const kit = createGate();
    const handler = new Handler();
    handler.dirty = true;
    kit.gate.register(handler);
    await kit.gate.confirmLeave();
    const [question] = kit.questions;
    expect(question?.tone).toBe('warning');
    expect(question?.message).toContain('"Sole"');
    expect([question?.cancelLabel, question?.secondaryLabel, question?.confirmLabel]).toEqual(['Keep Editing', 'Discard', 'Apply']);

    handler.name = null;
    await kit.gate.confirmLeave();
    expect(kit.questions[1]?.message).toBe(DEFAULT_LEAVE_TEXTS.message(null));
    expect(kit.questions[1]?.message).not.toContain('"');
  });

  it('MA-291, ME-389: "apply" saves, and leaving depends on whether the save worked', async () => {
    const kit = createGate();
    const handler = new Handler();
    handler.dirty = true;
    kit.gate.register(handler);
    kit.answer = 'confirm';
    expect(await kit.gate.confirmLeave()).toBe(true);
    handler.saveResult = false;
    expect(await kit.gate.confirmLeave()).toBe(false);
    expect(handler.calls).toEqual(['save', 'save']);
  });

  it('MA-292, ME-388: "discard" drops the changes and leaves', async () => {
    const kit = createGate();
    const handler = new Handler();
    handler.dirty = true;
    kit.gate.register(handler);
    kit.answer = 'secondary';
    expect(await kit.gate.confirmLeave()).toBe(true);
    expect(handler.calls).toEqual(['discard']);
  });

  it('MA-293, ME-387: "keep editing" stays and touches nothing', async () => {
    const kit = createGate();
    const handler = new Handler();
    handler.dirty = true;
    kit.gate.register(handler);
    kit.answer = 'cancel';
    expect(await kit.gate.confirmLeave()).toBe(false);
    expect(handler.calls).toEqual([]);
  });

  it('MA-294, ME-390: an editor that went away while the question was open lets the edit go and does nothing more', async () => {
    const kit = createGate();
    const handler = new Handler();
    handler.dirty = true;
    kit.gate.register(handler);
    kit.answer = () => {
      kit.gate.unregister(handler);
      return 'confirm';
    };
    expect(await kit.gate.confirmLeave()).toBe(true);
    expect(handler.calls).toEqual([]);
  });

  it('MA-297: the lock is set and released by the editor, and listeners hear each change once', () => {
    const kit = createGate();
    const heard: boolean[] = [];
    const stop = kit.gate.onLockChange((locked) => heard.push(locked));
    expect(kit.gate.isLocked()).toBe(false);
    kit.gate.setLocked(true);
    kit.gate.setLocked(true);
    expect(kit.gate.isLocked()).toBe(true);
    kit.gate.setLocked(false);
    stop();
    kit.gate.setLocked(true);
    expect(heard).toEqual([true, false]);
  });

  it('ME-546: the texts of the question can be replaced one by one', async () => {
    const kit = createGate();
    const handler = new Handler();
    handler.dirty = true;
    kit.gate.register(handler, { title: 'Leave?', apply: 'Save' });
    await kit.gate.confirmLeave();
    expect(kit.questions[0]?.title).toBe('Leave?');
    expect(kit.questions[0]?.confirmLabel).toBe('Save');
    expect(kit.questions[0]?.cancelLabel).toBe('Keep Editing');
  });
});

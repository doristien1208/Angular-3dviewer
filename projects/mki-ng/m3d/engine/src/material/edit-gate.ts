import type { ConfirmAnswer, ConfirmRequest, UserMessage } from './interaction';

/** What an editor tells the gate about the edit in progress, and what the gate may ask of it. */
export interface EditHandler {
  /** Name of the part being edited, for the question put to the user. */
  partName(): string | null;
  hasUnsavedChanges(): boolean;
  isSaving(): boolean;
  isLoading(): boolean;
  /** Saves without closing the editor. Resolves to whether it worked. */
  save(): Promise<boolean>;
  /** Takes the unsaved preview off the scene. */
  discard(): void;
}

export interface LeaveTexts {
  saving: string;
  loading: string;
  title: string;
  /** The question; `partName` is `null` when it is not known. */
  message(partName: string | null): string;
  keepEditing: string;
  discard: string;
  apply: string;
}

export const DEFAULT_LEAVE_TEXTS: Readonly<LeaveTexts> = Object.freeze({
  saving: 'The material is being saved. Please wait.',
  loading: 'The material is still loading. Please wait.',
  title: 'Unapplied material changes',
  message: (partName: string | null) =>
    partName === null
      ? 'The material changes are not applied yet. Apply them before leaving?'
      : `The material changes to "${partName}" are not applied yet. Apply them before leaving?`,
  keepEditing: 'Keep Editing',
  discard: 'Discard',
  apply: 'Apply',
});

export interface EditGateOptions {
  notify(message: UserMessage): void;
  ask(request: ConfirmRequest): Promise<ConfirmAnswer> | ConfirmAnswer;
}

/**
 * Stands between the user and everything that would end a material edit: closing the editor,
 * picking another part, clicking empty space (MA-284). It also holds the lock that keeps the
 * part being edited from changing while its material loads or saves (MA-297).
 */
export class EditGate {
  private handler: EditHandler | null = null;
  private texts: Readonly<LeaveTexts> = DEFAULT_LEAVE_TEXTS;
  private locked = false;
  private readonly lockListeners = new Set<(locked: boolean) => void>();

  constructor(private readonly options: EditGateOptions) {}

  /** One editor at a time: a new one replaces the one before (MA-283). */
  register(handler: EditHandler, texts: Partial<LeaveTexts> = {}): void {
    this.handler = handler;
    this.texts = { ...DEFAULT_LEAVE_TEXTS, ...texts };
  }

  /** Only the editor that is registered can sign off. */
  unregister(handler: EditHandler): void {
    if (this.handler !== handler) return;
    this.handler = null;
    this.texts = DEFAULT_LEAVE_TEXTS;
  }

  get hasEditor(): boolean {
    return this.handler !== null;
  }

  /** For the browser's own leave warning; false without an editor (MA-296). */
  hasUnsavedChanges(): boolean {
    return this.handler?.hasUnsavedChanges() === true;
  }

  isLocked(): boolean {
    return this.locked;
  }

  setLocked(locked: boolean): void {
    if (this.locked === locked) return;
    this.locked = locked;
    for (const listener of [...this.lockListeners]) listener(locked);
  }

  onLockChange(listener: (locked: boolean) => void): () => void {
    this.lockListeners.add(listener);
    return () => void this.lockListeners.delete(listener);
  }

  /**
   * Whether the edit in progress may be left. The order matters: an editor at all, saving,
   * unsaved changes, loading, and only then the question (MA-289).
   */
  async confirmLeave(): Promise<boolean> {
    const handler = this.handler;
    if (!handler) return true;
    const texts = this.texts;
    if (handler.isSaving()) {
      // Leaving now would write the result to another part.
      this.options.notify({ tone: 'info', text: texts.saving, code: 'material-saving' });
      return false;
    }
    if (!handler.hasUnsavedChanges()) {
      // Nothing to lose; make sure no preview stays behind. Loading does not hold this up.
      handler.discard();
      return true;
    }
    if (handler.isLoading()) {
      // Saving is not possible yet, so the question would offer an answer that does nothing.
      this.options.notify({ tone: 'info', text: texts.loading, code: 'material-loading' });
      return false;
    }
    const answer = await this.options.ask({
      title: texts.title,
      message: texts.message(handler.partName()),
      tone: 'warning',
      confirmLabel: texts.apply,
      secondaryLabel: texts.discard,
      cancelLabel: texts.keepEditing,
    });
    // The editor was closed from outside while the question was open (MA-294).
    if (this.handler !== handler) return true;
    if (answer === 'confirm') return handler.save();
    if (answer === 'secondary') {
      handler.discard();
      return true;
    }
    return false;
  }
}

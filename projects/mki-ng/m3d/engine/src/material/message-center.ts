import type { ConfirmAnswer, ConfirmRequest, MessageTone, UserInteraction, UserMessage } from './interaction';
import { ValueStore, type ReadableValue } from './observable-value';

/** A message on screen. */
export interface ToastItem {
  id: number;
  tone: MessageTone;
  text: string;
}

/** The question on screen, with every text filled in. */
export interface DialogItem {
  id: number;
  tone: MessageTone;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  /** `null` for a question with two answers. */
  secondaryLabel: string | null;
}

export interface MessageCenterOptions {
  /** How long a message stays, in milliseconds. Zero or less keeps it until it is closed. */
  toastDuration?: number;
  dialogTitle?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  setTimer?: (callback: () => void, milliseconds: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/**
 * Keeps the messages and the one question that are on screen. It draws nothing: a component
 * shows what the two lists hold and reports what the user pressed.
 */
export class MessageCenter implements UserInteraction {
  readonly toasts: ReadableValue<readonly ToastItem[]>;
  readonly dialog: ReadableValue<DialogItem | null>;

  private readonly toastStore = new ValueStore<readonly ToastItem[]>([]);
  private readonly dialogStore = new ValueStore<DialogItem | null>(null);
  private readonly timers = new Map<number, unknown>();
  private resolveDialog: ((answer: ConfirmAnswer) => void) | null = null;
  private nextId = 1;

  constructor(private readonly options: MessageCenterOptions = {}) {
    this.toasts = this.toastStore;
    this.dialog = this.dialogStore;
  }

  /** Adds a message below the ones already shown. Returns its id. */
  notify(message: UserMessage): number {
    const id = this.nextId++;
    this.toastStore.set([...this.toastStore.value, { id, tone: message.tone, text: message.text }]);
    const duration = this.options.toastDuration ?? 3000;
    if (duration > 0) {
      const setTimer = this.options.setTimer ?? ((callback, milliseconds) => setTimeout(callback, milliseconds));
      this.timers.set(
        id,
        setTimer(() => this.dismiss(id), duration),
      );
    }
    return id;
  }

  /** Takes one message away. */
  dismiss(id: number): void {
    const timer = this.timers.get(id);
    if (timer !== undefined) {
      (this.options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)))(timer);
      this.timers.delete(id);
    }
    const next = this.toastStore.value.filter((toast) => toast.id !== id);
    if (next.length !== this.toastStore.value.length) this.toastStore.set(next);
  }

  /** Opens a question. One at a time: the question before is answered "cancel". */
  ask(request: ConfirmRequest): Promise<ConfirmAnswer> {
    this.answer('cancel');
    return new Promise((resolve) => {
      this.resolveDialog = resolve;
      this.dialogStore.set({
        id: this.nextId++,
        tone: request.tone ?? 'warning',
        title: request.title ?? this.options.dialogTitle ?? 'Please Confirm',
        message: request.message,
        confirmLabel: request.confirmLabel ?? this.options.confirmLabel ?? 'Confirm',
        cancelLabel: request.cancelLabel ?? this.options.cancelLabel ?? 'Cancel',
        secondaryLabel: request.secondaryLabel ?? null,
      });
    });
  }

  /** Closes the open question with the given answer. */
  answer(answer: ConfirmAnswer): void {
    const resolve = this.resolveDialog;
    if (!resolve) return;
    this.resolveDialog = null;
    this.dialogStore.set(null);
    resolve(answer);
  }

  /** Removes everything and answers an open question "cancel". */
  clear(): void {
    for (const toast of [...this.toastStore.value]) this.dismiss(toast.id);
    this.answer('cancel');
  }
}

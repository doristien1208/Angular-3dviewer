import { MessageCenter } from './message-center';

/** Timers that only fire when a test says so. */
class Timers {
  private next = 1;
  readonly pending = new Map<number, { callback: () => void; milliseconds: number }>();
  readonly set = (callback: () => void, milliseconds: number): unknown => {
    const id = this.next++;
    this.pending.set(id, { callback, milliseconds });
    return id;
  };
  readonly clear = (handle: unknown): void => void this.pending.delete(handle as number);
  fireAll(): void {
    for (const [id, timer] of [...this.pending]) {
      this.pending.delete(id);
      timer.callback();
    }
  }
}

function createCenter(toastDuration?: number): { center: MessageCenter; timers: Timers } {
  const timers = new Timers();
  const center = new MessageCenter({ toastDuration, setTimer: timers.set, clearTimer: timers.clear });
  return { center, timers };
}

describe('MessageCenter', () => {
  it('ME-418, ME-422: messages keep their tone and stack in the order they came', () => {
    const { center } = createCenter();
    center.notify({ tone: 'success', text: 'one' });
    center.notify({ tone: 'error', text: 'two' });
    center.notify({ tone: 'warning', text: 'three' });
    center.notify({ tone: 'info', text: 'four' });
    expect(center.toasts.value.map((toast) => [toast.tone, toast.text])).toEqual([
      ['success', 'one'],
      ['error', 'two'],
      ['warning', 'three'],
      ['info', 'four'],
    ]);
    expect(new Set(center.toasts.value.map((toast) => toast.id)).size).toBe(4);
  });

  it('ME-420: a message goes away by itself after 3000 ms', () => {
    const { center, timers } = createCenter();
    center.notify({ tone: 'info', text: 'one' });
    expect([...timers.pending.values()].map((timer) => timer.milliseconds)).toEqual([3000]);
    timers.fireAll();
    expect(center.toasts.value).toEqual([]);
  });

  it('ME-420: a duration of zero or less keeps the message until it is closed', () => {
    for (const duration of [0, -1]) {
      const { center, timers } = createCenter(duration);
      center.notify({ tone: 'info', text: 'stays' });
      expect(timers.pending.size).toBe(0);
      expect(center.toasts.value.length).toBe(1);
    }
  });

  it('ME-421: closing a message removes that one at once and stops its timer', () => {
    const { center, timers } = createCenter();
    const first = center.notify({ tone: 'info', text: 'one' });
    center.notify({ tone: 'info', text: 'two' });
    center.dismiss(first);
    expect(center.toasts.value.map((toast) => toast.text)).toEqual(['two']);
    expect(timers.pending.size).toBe(1);
    center.dismiss(999);
    expect(center.toasts.value.length).toBe(1);
  });

  it('ME-425: a question shows its tone, title, message and two or three answers', async () => {
    const { center } = createCenter();
    const answer = center.ask({
      tone: 'error',
      title: 'Title',
      message: 'Message',
      confirmLabel: 'Yes',
      cancelLabel: 'No',
      secondaryLabel: 'Maybe',
    });
    expect(center.dialog.value).toEqual(
      jasmine.objectContaining({
        tone: 'error',
        title: 'Title',
        message: 'Message',
        confirmLabel: 'Yes',
        cancelLabel: 'No',
        secondaryLabel: 'Maybe',
      }),
    );
    center.answer('secondary');
    expect(await answer).toBe('secondary');
    expect(center.dialog.value).toBeNull();
  });

  it('ME-429: a question without title, labels or tone gets the default ones', () => {
    const { center } = createCenter();
    void center.ask({ message: 'Sure?' });
    expect(center.dialog.value).toEqual(
      jasmine.objectContaining({
        tone: 'warning',
        title: 'Please Confirm',
        confirmLabel: 'Confirm',
        cancelLabel: 'Cancel',
        secondaryLabel: null,
      }),
    );
  });

  it('ME-427: a new question ends the one that was open with "cancel"', async () => {
    const { center } = createCenter();
    const first = center.ask({ message: 'first' });
    const second = center.ask({ message: 'second' });
    expect(await first).toBe('cancel');
    expect(center.dialog.value?.message).toBe('second');
    center.answer('confirm');
    expect(await second).toBe('confirm');
    // An answer with no question open does nothing.
    center.answer('confirm');
    expect(center.dialog.value).toBeNull();
  });

  it('ME-417: clearing removes every message and cancels the open question', async () => {
    const { center, timers } = createCenter();
    center.notify({ tone: 'info', text: 'one' });
    const answer = center.ask({ message: 'Sure?' });
    center.clear();
    expect(center.toasts.value).toEqual([]);
    expect(timers.pending.size).toBe(0);
    expect(await answer).toBe('cancel');
  });
});

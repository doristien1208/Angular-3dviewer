import { Component } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { MessageCenter, type ConfirmAnswer } from '@mki-ng/m3d/engine';
import { M3dMessagesComponent } from './messages.component';

@Component({
  imports: [M3dMessagesComponent],
  template: `
    <button type="button" class="before">before</button>
    <m3d-messages [center]="center" />
  `,
})
class HostComponent {
  center = new MessageCenter({ toastDuration: 0 });
}

describe('M3dMessagesComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const toasts = (): HTMLElement[] => [...root().querySelectorAll<HTMLElement>('.m3d-messages__toast')];
  const dialog = (): HTMLElement | null => root().querySelector('.m3d-messages__dialog');
  const button = (answer: ConfirmAnswer): HTMLButtonElement =>
    root().querySelector(`[data-answer="${answer}"]`) as HTMLButtonElement;

  beforeEach(() => {
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    document.body.appendChild(fixture.nativeElement as HTMLElement);
    fixture.detectChanges();
  });

  afterEach(() => (fixture.nativeElement as HTMLElement).remove());

  it('ME-418: each of the four tones has its own mark, and errors and warnings are announced at once', () => {
    for (const tone of ['success', 'error', 'warning', 'info'] as const) host.center.notify({ tone, text: tone });
    fixture.detectChanges();
    expect(toasts().map((toast) => [toast.dataset['tone'], toast.getAttribute('role')])).toEqual([
      ['success', 'status'],
      ['error', 'alert'],
      ['warning', 'alert'],
      ['info', 'status'],
    ]);
    expect(toasts().every((toast) => toast.querySelector('.m3d-messages__tone svg') !== null)).toBe(true);
  });

  it('ME-421, ME-422: messages stack in the order they came, and each has a button that takes it away', () => {
    host.center.notify({ tone: 'info', text: 'first' });
    host.center.notify({ tone: 'info', text: 'second' });
    fixture.detectChanges();
    expect(toasts().map((toast) => toast.querySelector('.m3d-messages__text')?.textContent)).toEqual(['first', 'second']);
    const close = toasts()[0]?.querySelector('.m3d-messages__dismiss') as HTMLButtonElement;
    expect(close.getAttribute('aria-label')).toBe('Dismiss');
    close.click();
    fixture.detectChanges();
    expect(toasts().map((toast) => toast.querySelector('.m3d-messages__text')?.textContent)).toEqual(['second']);
  });

  it('ME-425, ME-429: a question shows mark, title, text and the buttons from cancel to confirm, with default texts', async () => {
    const answer = host.center.ask({ message: 'Go on?' });
    fixture.detectChanges();
    const box = dialog() as HTMLElement;
    expect(box.dataset['tone']).toBe('warning');
    expect(box.querySelector('.m3d-messages__tone')).not.toBeNull();
    expect(box.querySelector('.m3d-messages__title')?.textContent).toBe('Please Confirm');
    expect(box.querySelector('.m3d-messages__message')?.textContent).toBe('Go on?');
    expect([...box.querySelectorAll('button')].map((item) => [item.dataset['answer'], item.textContent?.trim()])).toEqual([
      ['cancel', 'Cancel'],
      ['confirm', 'Confirm'],
    ]);
    expect(box.getAttribute('aria-labelledby')).toBe(box.querySelector('.m3d-messages__title')?.id ?? '');
    button('confirm').click();
    expect(await answer).toBe('confirm');
    fixture.detectChanges();
    expect(dialog()).toBeNull();
  });

  it('ME-425: a question with three answers has the second choice between the two others', async () => {
    const answer = host.center.ask({ message: 'Leave?', title: 'Unsaved', confirmLabel: 'Apply', cancelLabel: 'Stay', secondaryLabel: 'Discard' });
    fixture.detectChanges();
    expect([...(dialog() as HTMLElement).querySelectorAll('button')].map((item) => item.textContent?.trim())).toEqual(['Stay', 'Discard', 'Apply']);
    button('secondary').click();
    expect(await answer).toBe('secondary');
  });

  it('ME-426: the question does not shut the rest of the page off', () => {
    void host.center.ask({ message: 'Go on?' });
    fixture.detectChanges();
    expect(dialog()?.getAttribute('aria-modal')).toBe('false');
    expect(getComputedStyle(root().querySelector('m3d-messages') as HTMLElement).pointerEvents).toBe('none');
  });

  it('ME-427: a new question ends the one before it as cancelled, and only the new one is shown', async () => {
    const first = host.center.ask({ message: 'One?' });
    const second = host.center.ask({ message: 'Two?' });
    fixture.detectChanges();
    expect(await first).toBe('cancel');
    expect(root().querySelectorAll('.m3d-messages__dialog').length).toBe(1);
    expect(dialog()?.querySelector('.m3d-messages__message')?.textContent).toBe('Two?');
    button('cancel').click();
    expect(await second).toBe('cancel');
  });

  it('ME-425: the safe answer has the focus when the question opens, Esc gives it, and the focus goes back afterwards', async () => {
    const before = root().querySelector('.before') as HTMLButtonElement;
    before.focus();
    const answer = host.center.ask({ message: 'Go on?' });
    fixture.detectChanges();
    expect(document.activeElement).toBe(button('cancel'));
    button('cancel').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await answer).toBe('cancel');
    fixture.detectChanges();
    expect(document.activeElement).toBe(before);
  });

  it('ME-417: another message center can be given later, and the old one is no longer shown', () => {
    host.center.notify({ tone: 'info', text: 'old' });
    fixture.detectChanges();
    const old = host.center;
    host.center = new MessageCenter({ toastDuration: 0 });
    fixture.detectChanges();
    expect(toasts()).toEqual([]);
    old.notify({ tone: 'info', text: 'still old' });
    host.center.notify({ tone: 'info', text: 'new' });
    fixture.detectChanges();
    expect(toasts().map((toast) => toast.querySelector('.m3d-messages__text')?.textContent)).toEqual(['new']);
  });
});

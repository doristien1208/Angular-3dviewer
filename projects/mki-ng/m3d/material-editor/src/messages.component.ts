import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  HostListener,
  inject,
  Input,
  NgZone,
  OnChanges,
  OnDestroy,
  signal,
  ViewChild,
} from '@angular/core';
import type { ConfirmAnswer, DialogItem, MessageCenter, MessageTone, ToastItem } from '@mki-ng/m3d/engine';
import { M3dEditorIconComponent } from './editor-icon.component';
import type { EditorIconName } from './editor-options';

let nextId = 0;

/**
 * Shows the messages and the question of a message center: short notes that go away by
 * themselves, and one dialog with two or three answers. Put it on the page once. A host with
 * its own message display does not need it.
 */
@Component({
  selector: 'm3d-messages',
  imports: [M3dEditorIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './messages.component.css',
  host: { class: 'm3d-messages' },
  template: `
    <div class="m3d-messages__toasts">
      @for (toast of toasts(); track toast.id) {
        <div class="m3d-messages__toast" [attr.data-tone]="toast.tone" [attr.role]="roleOf(toast.tone)">
          <m3d-editor-icon class="m3d-messages__tone" [name]="iconOf(toast.tone)" />
          <span class="m3d-messages__text">{{ toast.text }}</span>
          <button type="button" class="m3d-messages__dismiss" [attr.aria-label]="dismissLabel" (click)="dismiss(toast)">
            <m3d-editor-icon name="close" />
          </button>
        </div>
      }
    </div>
    @if (dialog(); as item) {
      <div
        class="m3d-messages__dialog"
        role="dialog"
        aria-modal="false"
        [attr.data-tone]="item.tone"
        [attr.aria-labelledby]="titleId"
        [attr.aria-describedby]="textId"
      >
        <m3d-editor-icon class="m3d-messages__tone" [name]="iconOf(item.tone)" />
        <div class="m3d-messages__body">
          <h2 class="m3d-messages__title" [id]="titleId">{{ item.title }}</h2>
          <p class="m3d-messages__message" [id]="textId">{{ item.message }}</p>
          <div class="m3d-messages__buttons">
            <button #cancelButton type="button" class="m3d-messages__button" data-answer="cancel" (click)="answer('cancel')">
              {{ item.cancelLabel }}
            </button>
            @if (item.secondaryLabel) {
              <button type="button" class="m3d-messages__button" data-answer="secondary" (click)="answer('secondary')">
                {{ item.secondaryLabel }}
              </button>
            }
            <button
              type="button"
              class="m3d-messages__button m3d-messages__button--primary"
              data-answer="confirm"
              (click)="answer('confirm')"
            >
              {{ item.confirmLabel }}
            </button>
          </div>
        </div>
      </div>
    }
  `,
})
export class M3dMessagesComponent implements OnChanges, OnDestroy {
  /** What to show. The same center is given to the material engine, so everything speaks through it. */
  @Input({ required: true }) center!: MessageCenter;
  /** Name of the button that closes a message. */
  @Input() dismissLabel = 'Dismiss';

  protected readonly toasts = signal<readonly ToastItem[]>([]);
  protected readonly dialog = signal<DialogItem | null>(null);
  protected readonly titleId = `m3d-messages-title-${nextId}`;
  protected readonly textId = `m3d-messages-text-${nextId++}`;

  @ViewChild('cancelButton') private cancelButton?: ElementRef<HTMLButtonElement>;

  private readonly zone = inject(NgZone);
  private readonly changes = inject(ChangeDetectorRef);
  private stops: (() => void)[] = [];
  /** What had the focus before the dialog took it. */
  private restoreFocus: HTMLElement | null = null;

  ngOnChanges(): void {
    this.disconnect();
    const center = this.center;
    this.toasts.set(center.toasts.value);
    this.dialog.set(center.dialog.value);
    this.stops = [
      center.toasts.subscribe((list) => this.zone.run(() => this.toasts.set(list))),
      center.dialog.subscribe((item) => this.zone.run(() => this.showDialog(item))),
    ];
  }

  ngOnDestroy(): void {
    this.disconnect();
  }

  protected roleOf(tone: MessageTone): 'alert' | 'status' {
    // Only problems interrupt what a screen reader is saying.
    return tone === 'error' || tone === 'warning' ? 'alert' : 'status';
  }

  protected iconOf(tone: MessageTone): EditorIconName {
    return tone;
  }

  protected dismiss(toast: ToastItem): void {
    this.center.dismiss(toast.id);
  }

  protected answer(answer: ConfirmAnswer): void {
    this.center.answer(answer);
  }

  @HostListener('keydown.escape', ['$event'])
  protected onEscape(event: Event): void {
    if (!this.dialog()) return;
    event.stopPropagation();
    this.answer('cancel');
  }

  private showDialog(item: DialogItem | null): void {
    const opening = item !== null && this.dialog() === null;
    if (opening) {
      const active = typeof document === 'undefined' ? null : document.activeElement;
      this.restoreFocus = active instanceof HTMLElement ? active : null;
    }
    this.dialog.set(item);
    this.changes.detectChanges();
    if (item) {
      // The answer that changes nothing gets the focus.
      this.cancelButton?.nativeElement.focus();
    } else {
      const target = this.restoreFocus;
      this.restoreFocus = null;
      if (target?.isConnected) target.focus();
    }
  }

  private disconnect(): void {
    for (const stop of this.stops.splice(0)) stop();
  }
}

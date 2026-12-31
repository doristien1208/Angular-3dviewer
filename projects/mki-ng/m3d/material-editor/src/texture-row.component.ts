import { booleanAttribute, ChangeDetectionStrategy, Component, Input, output } from '@angular/core';
import { M3dEditorIconComponent } from './editor-icon.component';
import type { TextureRowStatus } from './editor-options';

/**
 * The texture of one channel: a thumbnail, where it came from, and the buttons that upload,
 * replace and remove it.
 */
@Component({
  selector: 'm3d-texture-row',
  imports: [M3dEditorIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './texture-row.component.css',
  host: {
    class: 'm3d-editor__texture',
    '[attr.data-has-texture]': "hasTexture ? 'true' : 'false'",
    '[attr.data-status]': 'hasTexture ? status : null',
  },
  template: `
    @if (hasTexture) {
      <span class="m3d-editor__texture-thumb" [attr.title]="status === 'failed' ? failedLabel : null">
        @if (status === 'failed') {
          <m3d-editor-icon name="warning" />
          <span class="m3d-editor__sr">{{ failedLabel }}</span>
        } @else if (thumbUrl) {
          <img [src]="thumbUrl" alt="" (error)="thumbFailed = true" [hidden]="thumbFailed" />
          @if (thumbFailed) {
            <m3d-editor-icon name="image" />
          }
        } @else {
          <m3d-editor-icon name="image" />
        }
        @if (status === 'loading') {
          <span class="m3d-editor__spinner m3d-editor__spinner--small" role="status" [attr.aria-label]="loadingLabel"></span>
        }
      </span>
      @if (originText) {
        <span class="m3d-editor__texture-origin">{{ originText }}</span>
      }
    }
    <span class="m3d-editor__texture-space"></span>
    <button
      type="button"
      class="m3d-editor__texture-button"
      [disabled]="disabled"
      [attr.aria-label]="(hasTexture ? replaceLabel : uploadLabel) + ': ' + channel"
      (click)="picker.click()"
    >
      <m3d-editor-icon name="upload" />
      {{ hasTexture ? replaceLabel : uploadLabel }}
    </button>
    @if (hasTexture) {
      <button
        type="button"
        class="m3d-editor__texture-button m3d-editor__texture-button--remove"
        [disabled]="disabled"
        [attr.aria-label]="removeLabel + ': ' + channel"
        [attr.title]="removeLabel"
        (click)="remove.emit()"
      >
        <m3d-editor-icon name="remove" />
      </button>
    }
    <input #picker type="file" hidden tabindex="-1" [accept]="accept" [disabled]="disabled" (change)="picked($event)" />
  `,
})
export class M3dTextureRowComponent {
  /** Name of the channel, for the names of the buttons. */
  @Input({ required: true }) channel!: string;
  @Input({ transform: booleanAttribute }) hasTexture = false;
  /** Address the thumbnail shows; `null` draws a generic picture. */
  @Input() set thumbUrl(value: string | null) {
    this.thumb = value;
    this.thumbFailed = false;
  }
  get thumbUrl(): string | null {
    return this.thumb;
  }
  @Input() status: TextureRowStatus = 'ready';
  /** Where the texture came from, in words; `null` shows nothing. */
  @Input() originText: string | null = null;
  @Input({ transform: booleanAttribute }) disabled = false;
  /** File types the file dialog offers. */
  @Input() accept = '';
  @Input() uploadLabel = 'Upload';
  @Input() replaceLabel = 'Replace';
  @Input() removeLabel = 'Remove';
  @Input() loadingLabel = 'Loading';
  @Input() failedLabel = 'Could not be loaded';

  readonly upload = output<File>();
  readonly remove = output<void>();

  protected thumbFailed = false;
  private thumb: string | null = null;

  protected picked(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    // Emptied so that choosing the same file again is reported again.
    input.value = '';
    if (file) this.upload.emit(file);
  }
}

import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import type { EditorIconName } from './editor-options';

/**
 * The line icons of the material editor, drawn for this package on a 24 × 24 grid. They take
 * the text color of their surroundings and are decorative: the control around them carries
 * the name.
 */
@Component({
  selector: 'm3d-editor-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'm3d-editor-icon', 'aria-hidden': 'true', '[attr.data-icon]': 'name' },
  template: `
    <svg viewBox="0 0 24 24" focusable="false">
      @switch (name) {
        @case ('close') {
          <path d="M6 6l12 12M18 6 6 18" />
        }
        @case ('chevron') {
          <path d="M9 5.5 15.5 12 9 18.5" />
        }
        @case ('reset') {
          <path d="M5 8A8 8 0 1 1 4 12" />
          <path d="M5 3.5V8h4.5" />
        }
        @case ('upload') {
          <path d="M12 16V5M7.5 9.5 12 5l4.5 4.5" />
          <path d="M5 15.5V19h14v-3.5" />
        }
        @case ('remove') {
          <path d="M5 7h14M10 7V4.5h4V7M7 7l.8 12.5h8.4L17 7" />
        }
        @case ('check') {
          <path d="M5 12.5 10 17.5 19 7" />
        }
        @case ('studio') {
          <path d="M4 20V9.5L12 4l8 5.5V20" />
          <path d="M9 20v-6h6v6" />
        }
        @case ('environment') {
          <circle cx="12" cy="12" r="8.5" />
          <path d="M3.5 12h17M12 3.5c3 3 3 14 0 17M12 3.5c-3 3-3 14 0 17" />
        }
        @case ('image') {
          <rect x="4" y="5" width="16" height="14" rx="1.5" />
          <path d="M4 16l4.5-4.5 4 4 2.5-2.5 5 5" />
          <circle cx="15.5" cy="9.5" r="1.2" />
        }
        @case ('success') {
          <circle cx="12" cy="12" r="8.5" />
          <path d="M8 12.3l2.8 2.8L16 9.5" />
        }
        @case ('error') {
          <circle cx="12" cy="12" r="8.5" />
          <path d="M9 9l6 6M15 9l-6 6" />
        }
        @case ('warning') {
          <path d="M12 4 21 19.5H3L12 4Z" />
          <path d="M12 10v4.5M12 17v.2" />
        }
        @case ('info') {
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 11v5.5M12 7.6v.2" />
        }
      }
    </svg>
  `,
  styles: `
    :host {
      display: inline-flex;
      flex: 0 0 auto;
      width: var(--m3d-editor-icon-size, 16px);
      height: var(--m3d-editor-icon-size, 16px);
    }
    svg {
      width: 100%;
      height: 100%;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.7;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
  `,
})
export class M3dEditorIconComponent {
  @Input({ required: true }) name!: EditorIconName;
}

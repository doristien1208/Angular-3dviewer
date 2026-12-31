import { booleanAttribute, ChangeDetectionStrategy, Component, Input, output } from '@angular/core';
import { commitEditorNumber, formatEditorNumber, fromIntegerStop, toIntegerStop } from './number-format';

let nextId = 0;

/**
 * One number of the material: a title, a number box and, below them, a slider. The slider acts
 * while it moves; the number box acts when it is left or Enter is pressed.
 */
@Component({
  selector: 'm3d-number-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'm3d-editor__field', '[attr.data-disabled]': "disabled ? 'true' : null" },
  styleUrl: './number-field.component.css',
  template: `
    <div class="m3d-editor__field-head">
      <label class="m3d-editor__field-label" [attr.for]="slider ? sliderId : numberId">
        {{ label }}
        @if (sublabel) {
          <span class="m3d-editor__field-sublabel">{{ sublabel }}</span>
        }
      </label>
      <span class="m3d-editor__number-wrap">
        <input
          class="m3d-editor__number"
          type="number"
          inputmode="decimal"
          [class.m3d-editor__number--spin]="spinner"
          [id]="numberId"
          [attr.aria-label]="slider ? label + (sublabel ? ' ' + sublabel : '') : null"
          [min]="min"
          [max]="max"
          [step]="step"
          [disabled]="disabled"
          [value]="text"
          (change)="commit($event)"
          (keydown.enter)="commit($event)"
        />
        @if (suffix) {
          <span class="m3d-editor__number-suffix" aria-hidden="true">{{ suffix }}</span>
        }
      </span>
    </div>
    @if (slider) {
      <input
        class="m3d-editor__slider"
        type="range"
        [id]="sliderId"
        [min]="integerStops ? 0 : min"
        [max]="max"
        [step]="integerStops ? 1 : step"
        [disabled]="disabled"
        [value]="integerStops ? stop : value"
        [attr.aria-valuetext]="text + (suffix ?? '')"
        (input)="slide($event)"
      />
    }
  `,
})
export class M3dNumberFieldComponent {
  @Input({ required: true }) label!: string;
  /** A second, quieter word after the title. */
  @Input() sublabel: string | null = null;
  @Input({ required: true }) value!: number;
  @Input() min = 0;
  @Input() max = 1;
  @Input() step = 0.01;
  /** Decimal places the number box shows. */
  @Input() decimals = 2;
  /** Shown after the number, for example a degree sign. */
  @Input() suffix: string | null = null;
  @Input({ transform: booleanAttribute }) disabled = false;
  /** False for a number that has no slider. */
  @Input({ transform: booleanAttribute }) slider = true;
  /** Keeps the up and down arrows of the number box. */
  @Input({ transform: booleanAttribute }) spinner = false;
  /** The slider stops at the lower limit and at whole numbers only. */
  @Input({ transform: booleanAttribute }) integerStops = false;

  /** The value the user set, already inside the range. */
  readonly valueChange = output<number>();

  protected readonly sliderId = `m3d-editor-slider-${nextId}`;
  protected readonly numberId = `m3d-editor-number-${nextId++}`;

  protected get text(): string {
    return formatEditorNumber(this.value, this.decimals);
  }

  protected get stop(): number {
    return toIntegerStop(this.value, this.min);
  }

  protected slide(event: Event): void {
    const raw = Number((event.target as HTMLInputElement).value);
    if (!Number.isFinite(raw)) return;
    this.valueChange.emit(this.integerStops ? fromIntegerStop(raw, this.min, this.max) : raw);
  }

  /** Takes what was typed, kept inside the range; anything that is not a number changes nothing. */
  protected commit(event: Event): void {
    const input = event.target as HTMLInputElement;
    const next = commitEditorNumber(input.value, this.value, this.min, this.max);
    // The box shows the result with the full number of decimals, even when the value did not change.
    input.value = formatEditorNumber(next, this.decimals);
    if (next !== this.value) this.valueChange.emit(next);
  }
}

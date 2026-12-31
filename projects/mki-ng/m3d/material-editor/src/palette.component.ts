import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  inject,
  Input,
  output,
  signal,
  ViewChild,
} from '@angular/core';
import { M3dEditorIconComponent } from './editor-icon.component';
import type { EditorLabels, PaletteColor, PaletteState } from './editor-options';

let nextId = 0;

/** The colors that match a filter text: by code, name or second code, case ignored. */
export function filterPaletteColors(colors: readonly PaletteColor[], filter: string): PaletteColor[] {
  const needle = filter.trim().toLowerCase();
  if (needle === '') return [...colors];
  return colors.filter((color) =>
    [color.code, color.name, color.secondaryCode ?? ''].some((text) => text.toLowerCase().includes(needle)),
  );
}

/**
 * The palette below the base color: a button that shows the chosen swatch and opens a list to
 * search and pick from. The swatch is a note on the color; what is drawn is always the color.
 */
@Component({
  selector: 'm3d-palette',
  imports: [M3dEditorIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './palette.component.css',
  host: { class: 'm3d-editor__palette', '[attr.data-open]': "open() ? 'true' : 'false'" },
  template: `
    <button
      #trigger
      type="button"
      class="m3d-editor__palette-trigger"
      [disabled]="disabled"
      [attr.aria-expanded]="open()"
      [attr.aria-controls]="listId"
      (click)="toggle()"
    >
      @if (current; as color) {
        <span class="m3d-editor__palette-chip" [style.background]="color.hex"></span>
        <span class="m3d-editor__palette-code">{{ color.code }}</span>
        <span class="m3d-editor__palette-name">{{ color.name }}</span>
      } @else {
        <span class="m3d-editor__palette-name m3d-editor__palette-name--empty">{{ labels.palettePlaceholder }}</span>
      }
      <m3d-editor-icon class="m3d-editor__palette-arrow" name="chevron" />
    </button>
    @if (open()) {
      <div class="m3d-editor__palette-panel" [id]="listId">
        <input
          #filterBox
          class="m3d-editor__palette-filter"
          type="search"
          [attr.aria-label]="labels.paletteFilter"
          [placeholder]="labels.paletteFilter"
          [value]="filter()"
          (input)="filter.set(filterBox.value)"
        />
        @if (state.contextLabel) {
          <div class="m3d-editor__palette-context">
            <span>{{ state.contextLabel }}</span>
            <span>{{ labels.paletteCount(shown.length) }}</span>
          </div>
        }
        <div class="m3d-editor__palette-list" role="listbox" [attr.aria-label]="labels.palettePlaceholder">
          @if (state.loading) {
            <div class="m3d-editor__palette-note"><span class="m3d-editor__spinner" role="status"></span></div>
          } @else if (!state.hasContext) {
            <div class="m3d-editor__palette-note">{{ labels.paletteNoContext }}</div>
          } @else if (state.error) {
            <div class="m3d-editor__palette-note">{{ state.error }}</div>
          } @else if (shown.length === 0) {
            <div class="m3d-editor__palette-note">{{ labels.paletteEmpty }}</div>
          } @else {
            @for (color of shown; track color.id) {
              <button
                type="button"
                class="m3d-editor__palette-item"
                role="option"
                [attr.aria-selected]="color.id === swatchId"
                [attr.data-selected]="color.id === swatchId ? 'true' : 'false'"
                (click)="choose(color)"
              >
                <span class="m3d-editor__palette-chip" [style.background]="color.hex"></span>
                <span class="m3d-editor__palette-code">{{ color.code }}</span>
                <span class="m3d-editor__palette-name">{{ color.name }}</span>
                <span class="m3d-editor__palette-hex">{{ color.hex }}</span>
              </button>
            }
          }
        </div>
        @if (swatchId) {
          <button type="button" class="m3d-editor__palette-clear" (click)="clear.emit()">{{ labels.paletteClear }}</button>
        }
      </div>
    }
  `,
})
export class M3dPaletteComponent {
  @Input({ required: true }) state!: PaletteState;
  @Input({ required: true }) labels!: EditorLabels;
  /** The swatch the color came from; `null` or empty for none. */
  @Input() swatchId: string | null = null;
  @Input({ transform: booleanAttribute }) set disabled(value: boolean) {
    this.isDisabled = value;
    if (value) this.open.set(false);
  }
  get disabled(): boolean {
    return this.isDisabled;
  }

  /** The list opened: the colors should be loaded. */
  readonly opened = output<void>();
  /** A color was picked. The list stays open until `close()` is called, so a color that is not valid can be refused. */
  readonly pick = output<PaletteColor>();
  readonly clear = output<void>();

  @ViewChild('trigger') private trigger?: ElementRef<HTMLButtonElement>;

  protected readonly open = signal(false);
  protected readonly filter = signal('');
  protected readonly listId = `m3d-editor-palette-${nextId++}`;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private isDisabled = false;

  /** The chosen swatch, looked up in the list. Not finding it shows the placeholder and nothing else. */
  protected get current(): PaletteColor | null {
    if (!this.swatchId) return null;
    return this.state.colors.find((color) => color.id === this.swatchId) ?? null;
  }

  protected get shown(): PaletteColor[] {
    return filterPaletteColors(this.state.colors, this.filter());
  }

  /** Closes the list. The panel calls this when the part or the layer changes. */
  close(): void {
    this.open.set(false);
  }

  protected toggle(): void {
    if (this.open()) {
      this.open.set(false);
      return;
    }
    // Every opening starts without a filter and asks for the colors.
    this.filter.set('');
    this.open.set(true);
    this.opened.emit();
  }

  protected choose(color: PaletteColor): void {
    this.pick.emit(color);
  }

  @HostListener('document:pointerdown', ['$event'])
  protected onOutside(event: Event): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) this.open.set(false);
  }

  @HostListener('keydown.escape', ['$event'])
  protected onEscape(event: Event): void {
    if (!this.open()) return;
    event.stopPropagation();
    this.open.set(false);
    this.trigger?.nativeElement.focus();
  }
}

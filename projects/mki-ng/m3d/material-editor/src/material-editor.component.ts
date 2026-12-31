import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  inject,
  Input,
  NgZone,
  OnChanges,
  OnDestroy,
  output,
  signal,
  SimpleChanges,
} from '@angular/core';
import type { MaterialRecord, MaterialStorage, PartAssignment } from '@mki-ng/m3d/data';
import type { MaterialEngine, PanelStateStore, PreviewEnvironment, SelectionStore } from '@mki-ng/m3d/engine';
import {
  DEFAULT_EDITOR_CONFIG,
  resolveEditorLabels,
  type EditorConfig,
  type EditorLabelOverrides,
  type EditorLabels,
  type PaletteSource,
} from './editor-options';
import { M3dMaterialPanelComponent } from './material-panel.component';

/** The preview of an unsaved material, as the `previewChange` event reports it. */
export interface MaterialPreviewChange {
  partKey: string;
  record: MaterialRecord;
}

/**
 * The material editor: a panel that edits the material of the part picked in the viewer and
 * applies it.
 *
 * It shares three things with the viewer: the material engine, the selection and the panel
 * state. The panel exists only while the panel state says it is visible; it never opens by
 * itself. Where materials are stored, which palette is offered and how messages are shown all
 * come from the host, and each of them may be left out.
 */
@Component({
  selector: 'm3d-material-editor',
  imports: [M3dMaterialPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'm3d-material-editor' },
  styles: `
    :host {
      display: contents;
    }
  `,
  template: `
    @if (visible()) {
      <m3d-material-panel
        [engine]="engine"
        [selection]="selection"
        [panels]="panels"
        [storage]="storage ?? null"
        [loadMaterial]="loadMaterial ?? null"
        [readOnly]="readOnly"
        [contextId]="contextId ?? null"
        [paletteSource]="paletteSource ?? null"
        [previewEnvironments]="previewEnvironments ?? []"
        [labels]="text"
        [config]="settings"
        (applied)="materialApply.emit($event)"
        (previewChanged)="previewChange.emit($event)"
        (dirtyChange)="unsavedChange.emit($event)"
      />
    }
  `,
})
export class M3dMaterialEditorComponent implements OnChanges, OnDestroy {
  /** The material engine of the viewer. */
  @Input({ required: true }) engine!: MaterialEngine;
  /** The selection shared with the viewer: it names the part being edited. */
  @Input({ required: true }) selection!: SelectionStore;
  /** The panel state shared with the viewer: it says when the panel is visible. */
  @Input({ required: true }) panels!: PanelStateStore;
  /** Where applied materials are saved. Without one they stay in memory. */
  @Input() storage: MaterialStorage | null | undefined = null;
  /** Looks up the stored material of a part the engine holds no record for. */
  @Input() loadMaterial: ((partKey: string) => Promise<PartAssignment | null | undefined>) | null | undefined = null;
  /** While true the panel shows a material but changes nothing. */
  @Input({ transform: booleanAttribute }) readOnly = false;
  /** Names what the host is working on. A save that returns after it changed is dropped. */
  @Input() contextId: (() => string | null) | null | undefined = null;
  /** The colors offered below the base color. Without one there is only the color picker. */
  @Input() paletteSource: PaletteSource | null | undefined = null;
  /** Extra environments for the preview sphere. Without any it uses the built-in studio. */
  @Input() previewEnvironments: readonly PreviewEnvironment[] | null | undefined = [];
  /** Replaces any of the texts. */
  @Input() labels: EditorLabelOverrides | null | undefined = null;
  /** Replaces any of the settings. */
  @Input() config: Partial<EditorConfig> | null | undefined = null;

  /** A material was applied to a part. Sent once per part. */
  readonly materialApply = output<PartAssignment>();
  /** The unsaved material in the view changed. Sent a moment after the last change. */
  readonly previewChange = output<MaterialPreviewChange>();
  /** Whether the panel holds changes that are not applied. */
  readonly unsavedChange = output<boolean>();

  protected readonly visible = signal(false);
  protected text: EditorLabels = resolveEditorLabels(null);
  protected settings: Readonly<EditorConfig> = DEFAULT_EDITOR_CONFIG;

  private readonly zone = inject(NgZone);
  private stop: (() => void) | null = null;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['labels']) this.text = resolveEditorLabels(this.labels);
    if (changes['config']) {
      const given = Object.fromEntries(Object.entries(this.config ?? {}).filter(([, value]) => value !== undefined && value !== null));
      this.settings = { ...DEFAULT_EDITOR_CONFIG, ...given };
    }
    if (changes['panels']) {
      this.stop?.();
      this.stop = this.panels.subscribe((state) => this.zone.run(() => this.visible.set(state.materialPanelVisible)));
      this.visible.set(this.panels.state.materialPanelVisible);
    }
  }

  ngOnDestroy(): void {
    this.stop?.();
    this.stop = null;
  }
}

import {
  AfterViewInit,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  HostListener,
  inject,
  Input,
  NgZone,
  OnChanges,
  OnDestroy,
  OnInit,
  output,
  signal,
  SimpleChanges,
  ViewChild,
} from '@angular/core';
import {
  SCALAR_CHANNEL_SPECS,
  getChannelColor,
  getChannelTexture,
  getChannelValue,
  type MaterialRecord,
  type MaterialStorage,
  type PartAssignment,
  type ScalarChannelName,
  type TextureChannelName,
} from '@mki-ng/m3d/data';
import {
  MaterialEditSession,
  PREVIEW_STUDIO,
  PreviewSphere,
  type ApplyScope,
  type BaseTextureSlot,
  type EditSessionState,
  type MaterialEngine,
  type PanelStateStore,
  type PreviewEnvironment,
  type SelectionStore,
} from '@mki-ng/m3d/engine';
import { M3dEditorIconComponent } from './editor-icon.component';
import {
  DEFAULT_EDITOR_CONFIG,
  DEFAULT_EDITOR_LABELS,
  channelLabel,
  originLabel,
  type EditorConfig,
  type EditorLabels,
  type PaletteColor,
  type PaletteSource,
  type PaletteState,
  type TextureRowStatus,
} from './editor-options';
import { M3dNumberFieldComponent } from './number-field.component';
import { repeatStep } from './number-format';
import { M3dPaletteComponent } from './palette.component';
import { M3dTextureRowComponent } from './texture-row.component';

type SectionName = 'basic' | 'uv' | 'advanced';

interface ScalarRow {
  name: ScalarChannelName;
  label: string;
  sublabel: string | null;
  value: number;
  min: number;
  max: number;
  step: number;
  decimals: number;
  /** The texture channel shown below the number; `null` for a channel without textures. */
  texture: TextureChannelName | null;
  hint: string | null;
  warning: boolean;
}

interface TextureView {
  has: boolean;
  thumb: string | null;
  status: TextureRowStatus;
  origin: string | null;
}

const NO_PALETTE: PaletteState = Object.freeze({ colors: [], loading: false, error: null, contextLabel: null, hasContext: true });

const SLOT_OF: Readonly<Record<TextureChannelName, BaseTextureSlot>> = {
  baseColor: 'map',
  normal: 'normalMap',
  roughness: 'roughnessMap',
  metalness: 'metalnessMap',
  occlusion: 'aoMap',
  height: 'displacementMap',
  opacity: 'alphaMap',
  transmission: 'transmissionMap',
};

const BASIC_SCALARS: readonly ScalarChannelName[] = ['normal', 'roughness', 'metalness', 'occlusion', 'height', 'opacity', 'transmission', 'ior'];
const ADVANCED_BEFORE_COLOR: readonly ScalarChannelName[] = ['sheen'];
const ADVANCED_AFTER_COLOR: readonly ScalarChannelName[] = ['sheenRoughness', 'clearcoat', 'clearcoatRoughness', 'anisotropy', 'anisotropyRotation'];

function decimalsOf(step: number): number {
  return step < 0.01 ? 3 : 2;
}

/**
 * The material panel itself. It exists only while the panel is visible: the editor component
 * around it creates and destroys it. Everything it knows about the material comes from an edit
 * session; it shows the session's state and passes on what the user does.
 */
@Component({
  selector: 'm3d-material-panel',
  imports: [M3dEditorIconComponent, M3dNumberFieldComponent, M3dPaletteComponent, M3dTextureRowComponent],
  templateUrl: './material-panel.component.html',
  // Four files, so that none of them is larger than the default style budget of an application.
  styleUrls: [
    './material-panel.component.css',
    './material-panel-sections.css',
    './material-panel-controls.css',
    './material-panel-actions.css',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'm3d-editor',
    role: 'complementary',
    '[attr.aria-label]': 'labels.panel',
    '[attr.aria-busy]': "state().loading || state().saving ? 'true' : null",
    '[attr.data-loading]': "state().loading ? 'true' : 'false'",
    '[attr.data-saving]': "state().saving ? 'true' : 'false'",
    '[attr.data-dirty]': "state().dirty ? 'true' : 'false'",
    '[attr.data-readonly]': "state().readOnly ? 'true' : 'false'",
    '[attr.data-has-part]': "state().partKey !== null ? 'true' : 'false'",
    '[attr.data-transparency]': "state().refractive ? 'refraction' : 'opacity'",
    'data-layer-kind': 'base',
  },
})
export class M3dMaterialPanelComponent implements OnInit, OnChanges, AfterViewInit, OnDestroy {
  @Input({ required: true }) engine!: MaterialEngine;
  @Input({ required: true }) selection!: SelectionStore;
  @Input({ required: true }) panels!: PanelStateStore;
  @Input() storage: MaterialStorage | null = null;
  @Input() loadMaterial: ((partKey: string) => Promise<PartAssignment | null | undefined>) | null = null;
  @Input({ transform: booleanAttribute }) readOnly = false;
  @Input() contextId: (() => string | null) | null = null;
  @Input() paletteSource: PaletteSource | null = null;
  @Input() previewEnvironments: readonly PreviewEnvironment[] = [];
  @Input() labels: EditorLabels = DEFAULT_EDITOR_LABELS as EditorLabels;
  @Input() config: Readonly<EditorConfig> = DEFAULT_EDITOR_CONFIG;

  readonly applied = output<PartAssignment>();
  readonly previewChanged = output<{ partKey: string; record: MaterialRecord }>();
  readonly dirtyChange = output<boolean>();

  @ViewChild('canvas', { static: true }) private canvas!: ElementRef<HTMLCanvasElement>;
  @ViewChild(M3dPaletteComponent) private palette?: M3dPaletteComponent;

  protected readonly studioKey = PREVIEW_STUDIO;
  protected readonly state = signal<EditSessionState>(null as unknown as EditSessionState);
  protected readonly paletteState = signal<PaletteState>(NO_PALETTE);
  protected readonly environment = signal<string>(PREVIEW_STUDIO);
  protected readonly open = signal<Record<SectionName, boolean>>({ basic: true, uv: false, advanced: false });
  /** Not part of the material: kept while the panel lives, never stored. */
  protected readonly linked = signal(false);
  /** Goes up when a texture of the preview starts, arrives or fails. */
  private readonly textureTick = signal(0);

  protected readonly baseColor = computed(() => getChannelColor(this.state().layer, 'baseColor'));
  protected readonly sheenColor = computed(() => getChannelColor(this.state().layer, 'sheen'));
  protected readonly swatchId = computed(() => this.state().layer.channels.baseColor?.swatchId ?? null);
  protected readonly editingOff = computed(() => {
    const s = this.state();
    return s.readOnly || s.partKey === null || s.saving;
  });
  protected readonly colorOff = computed(
    () => this.editingOff() || (this.textures().baseColor.has && this.state().layer.grayscaleTint !== true),
  );
  protected readonly basic = computed(() => BASIC_SCALARS.filter((name) => !(name === 'transmission' && this.state().refractive)).map((name) => this.row(name)));
  protected readonly sheen = computed(() => ADVANCED_BEFORE_COLOR.map((name) => this.row(name)));
  protected readonly effects = computed(() => ADVANCED_AFTER_COLOR.map((name) => this.row(name)));
  protected readonly textures = computed(() => {
    this.textureTick();
    const s = this.state();
    const result = {} as Record<TextureChannelName, TextureView>;
    for (const channel of Object.keys(SLOT_OF) as TextureChannelName[]) {
      const ref = getChannelTexture(s.layer, channel);
      result[channel] = {
        has: ref !== null,
        thumb: ref === null ? null : this.thumbOf(ref),
        status: ref === null ? 'ready' : this.statusOf(channel, s.refractive),
        origin: originLabel(this.labels, s.origins[channel]),
      };
    }
    return result;
  });
  protected readonly repeatStep = computed(() => repeatStep(this.state().layer.uv.repeatMax, this.config.coarseStepThreshold));
  protected readonly applyText = computed(() => {
    const s = this.state();
    if (s.saving) return this.labels.saving;
    return s.batchTargets.length > 0 ? this.labels.applyMany(s.batchTargets.length + 1) : this.labels.apply;
  });
  protected readonly autoFillText = computed(() => {
    const status = this.state().autoFill;
    if (status === 'ready') return this.labels.autoFill;
    return status === 'outOfRange' ? this.labels.autoFillOutOfRange : this.labels.autoFillMissing;
  });
  protected readonly acceptTypes = computed(() => this.config.textureAcceptTypes.join(','));

  private readonly zone = inject(NgZone);
  private session!: MaterialEditSession;
  private sphere: PreviewSphere | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private buildTimer: ReturnType<typeof setTimeout> | null = null;
  private environmentTicket = 0;
  private readonly stops: (() => void)[] = [];
  private readonly objectUrls = new Map<object, string>();
  private lastPartKey: string | null = null;
  private destroyed = false;

  ngOnInit(): void {
    const session = new MaterialEditSession({
      engine: this.engine,
      selection: this.selection,
      panels: this.panels,
      storage: this.storage,
      loadMaterial: this.loadMaterial,
      readOnly: this.readOnly,
      contextId: this.contextId,
      config: {
        refractionThreshold: this.config.refractionThreshold,
        textureAcceptTypes: this.config.textureAcceptTypes,
        textureMaxBytes: this.config.textureMaxBytes,
        textureMaxDimension: this.config.textureMaxDimension,
        previewEventDelay: this.config.previewEventDelay,
      },
      texts: this.labels.session,
      leaveTexts: this.labels.leave,
      onApplied: (assignment) => this.zone.run(() => this.applied.emit(assignment)),
      onPreviewChanged: (partKey, record) => this.zone.run(() => this.previewChanged.emit({ partKey, record })),
      onDirtyChange: (dirty) => this.zone.run(() => this.dirtyChange.emit(dirty)),
    });
    this.session = session;
    this.state.set(session.state.value);
    this.stops.push(session.state.subscribe((state) => this.zone.run(() => this.onState(state))));
    // The sphere is built a moment later; syncing to the view waits for it.
    session.expectPreview();
    this.zone.runOutsideAngular(() => session.start());
    this.onState(session.state.value);

    const palette = this.paletteSource;
    if (palette) {
      this.paletteState.set(palette.state.value);
      this.stops.push(palette.state.subscribe((state) => this.zone.run(() => this.paletteState.set(state))));
      void palette.load();
    }
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['readOnly'] && this.session) this.session.setReadOnly(this.readOnly);
  }

  ngAfterViewInit(): void {
    // Built once the page has laid the panel out, so the canvas has its size.
    this.zone.runOutsideAngular(() => {
      this.buildTimer = setTimeout(() => {
        this.buildTimer = null;
        this.buildPreview();
      }, 0);
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    if (this.buildTimer !== null) clearTimeout(this.buildTimer);
    for (const stop of this.stops.splice(0)) stop();
    this.session.destroy();
    this.resizeObserver?.disconnect();
    this.sphere?.dispose();
    this.sphere = null;
    for (const url of this.objectUrls.values()) URL.revokeObjectURL(url);
    this.objectUrls.clear();
  }

  /** The browser's own warning when the page is left with unsaved changes. */
  @HostListener('window:beforeunload', ['$event'])
  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    if (!this.session.hasUnsavedChanges()) return;
    event.preventDefault();
    event.returnValue = '';
  }

  // ---------------------------------------------------------------------------------------------
  // What the template calls

  protected toggle(section: SectionName): void {
    this.open.update((value) => ({ ...value, [section]: !value[section] }));
  }

  protected setScalar(name: ScalarChannelName, value: number): void {
    this.session.setScalar(name, value);
  }

  protected setBaseColor(event: Event): void {
    this.session.setBaseColor((event.target as HTMLInputElement).value);
  }

  protected setSheenColor(event: Event): void {
    this.session.setSheenColor((event.target as HTMLInputElement).value);
  }

  protected setTint(event: Event): void {
    this.session.setGrayscaleTint((event.target as HTMLInputElement).checked);
  }

  protected loadPalette(): void {
    void this.paletteSource?.load();
  }

  protected pickSwatch(color: PaletteColor): void {
    if (this.session.selectSwatch(color.id, color.hex)) {
      this.palette?.close();
      return;
    }
    console.warn('[m3d] A palette color without a valid hex code was ignored.', color);
  }

  protected clearSwatch(): void {
    this.session.clearSwatch();
  }

  protected upload(channel: TextureChannelName, file: File): void {
    void this.session.uploadTexture(channel, file);
  }

  protected removeTexture(channel: TextureChannelName): void {
    this.session.removeTexture(channel);
  }

  protected setOffset(axis: 'x' | 'y', value: number): void {
    this.session.setOffset(axis, value);
  }

  protected setRepeat(axis: 'x' | 'y', value: number): void {
    this.session.setRepeat(axis, value, this.linked());
  }

  protected setRepeatMax(value: number): void {
    this.session.commitRepeatMax(value);
  }

  protected setLinked(event: Event): void {
    this.linked.set((event.target as HTMLInputElement).checked);
  }

  protected setRotation(value: number): void {
    this.session.setRotation(value);
  }

  /** Takes both size boxes when either is left: two positive numbers set the size, an empty box clears it. */
  protected commitTileSize(width: HTMLInputElement, height: HTMLInputElement): void {
    const read = (input: HTMLInputElement): number | null | undefined => {
      const text = input.value.trim();
      if (text === '') return null;
      const value = Number(text);
      return Number.isFinite(value) ? value : undefined;
    };
    const x = read(width);
    const y = read(height);
    if (x !== undefined && y !== undefined) this.session.setTileSize(x, y);
    // Whatever was typed, the boxes show what the layer holds now.
    const size = this.state().layer.tileSize;
    width.value = size ? String(size.x) : '';
    height.value = size ? String(size.y) : '';
  }

  protected autoFill(): void {
    this.session.autoFill();
  }

  protected setScope(scope: ApplyScope): void {
    this.session.setScope(scope);
  }

  protected reset(): void {
    this.palette?.close();
    this.session.reset();
  }

  protected cancel(): void {
    void this.session.cancel();
  }

  protected apply(): void {
    void this.session.apply();
  }

  protected selectEnvironment(key: string): void {
    const sphere = this.sphere;
    if (!sphere || key === this.environment()) return;
    const ticket = ++this.environmentTicket;
    const name = key === PREVIEW_STUDIO ? this.labels.studio : (this.previewEnvironments.find((item) => item.key === key)?.label ?? key);
    this.zone.runOutsideAngular(() => {
      sphere.setEnvironment(key).then(
        (shown) => {
          if (shown && ticket === this.environmentTicket && !this.destroyed) this.zone.run(() => this.environment.set(key));
        },
        () => {
          // The environment that was there stays; the user is told why nothing changed.
          if (!this.destroyed) this.engine.notifyUser({ tone: 'warning', text: this.labels.environmentFailed(name), code: 'preview-environment-failed' });
        },
      );
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Internals

  private onState(state: EditSessionState): void {
    if (state.partKey !== this.lastPartKey) {
      this.lastPartKey = state.partKey;
      this.palette?.close();
    }
    this.state.set(state);
  }

  private row(name: ScalarChannelName): ScalarRow {
    const s = this.state();
    const spec = SCALAR_CHANNEL_SPECS[name];
    const labels = this.labels;
    const refractive = s.refractive;
    const titles: Record<ScalarChannelName, [string, string | null]> = {
      normal: [labels.normal, labels.normalValue],
      roughness: [labels.roughness, null],
      metalness: [labels.metalness, null],
      occlusion: [labels.occlusion, labels.occlusionValue],
      height: [labels.height, null],
      opacity: [refractive ? labels.opacityRefractive : labels.opacity, null],
      transmission: [labels.transmission, null],
      ior: [labels.ior, null],
      sheen: [labels.sheen, null],
      sheenRoughness: [labels.sheenRoughness, null],
      clearcoat: [labels.clearcoat, null],
      clearcoatRoughness: [labels.clearcoatRoughness, null],
      anisotropy: [labels.anisotropy, null],
      anisotropyRotation: [labels.anisotropyRotation, null],
    };
    const [label, sublabel] = titles[name];
    return {
      name,
      label,
      sublabel,
      value: getChannelValue(s.layer, name),
      min: spec.min,
      max: spec.max,
      step: spec.step,
      decimals: decimalsOf(spec.step),
      texture: name in SLOT_OF ? (name as TextureChannelName) : null,
      hint: name === 'opacity' ? (refractive ? labels.opacityRefractiveHint : labels.opacityHint) : null,
      warning: name === 'opacity' && refractive,
    };
  }

  protected channelName(channel: TextureChannelName): string {
    return channelLabel(this.labels, channel);
  }

  private statusOf(channel: TextureChannelName, refractive: boolean): TextureRowStatus {
    // In refraction mode the opacity texture is drawn as a transmission texture.
    const slot = channel === 'opacity' && refractive ? 'transmissionMap' : SLOT_OF[channel];
    const status = this.sphere?.slotStatus(slot);
    return status === 'failed' || status === 'loading' ? status : 'ready';
  }

  /** An address the thumbnail can show: the reference itself, or one made for a file in memory. */
  private thumbOf(ref: unknown): string | null {
    if (typeof ref === 'string') return ref;
    if (typeof Blob !== 'undefined' && ref instanceof Blob) {
      let url = this.objectUrls.get(ref);
      if (url === undefined) {
        url = URL.createObjectURL(ref);
        this.objectUrls.set(ref, url);
      }
      return url;
    }
    return null;
  }

  private buildPreview(): void {
    if (this.destroyed) return;
    const canvas = this.canvas.nativeElement;
    let sphere: PreviewSphere | null = null;
    try {
      sphere = new PreviewSphere(canvas, {
        cache: this.engine.cache,
        materialSettings: this.engine.config,
        environments: this.previewEnvironments,
        onTextureFailed: (task) => {
          const channel = (Object.keys(SLOT_OF) as TextureChannelName[]).find((name) => SLOT_OF[name] === task.slot);
          const name = channel ? this.channelName(channel) : task.slot;
          this.engine.notifyUser({ tone: 'error', text: this.labels.textureLoadFailed(name), code: 'texture-load-failed' });
        },
        onTextureStateChange: () => this.zone.run(() => this.textureTick.update((value) => value + 1)),
      });
    } catch (error) {
      // Without WebGL the panel still edits and applies; only the sphere is missing.
      console.warn('[m3d] The material preview could not be created.', error);
    }
    this.sphere = sphere;
    if (!sphere) {
      this.session.attachPreview({ setRecord: () => undefined, whenSettled: () => Promise.resolve() });
      return;
    }
    const fit = (): void => {
      const box = canvas.getBoundingClientRect();
      sphere.resize(box.width || 800, box.height || 600);
    };
    fit();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        const box = canvas.getBoundingClientRect();
        sphere.resize(box.width, box.height);
      });
      this.resizeObserver.observe(canvas);
    }
    sphere.start();
    this.session.attachPreview({
      setRecord: (record) => sphere.setRecord(record),
      whenSettled: () => sphere.whenSettled(),
    });
  }
}

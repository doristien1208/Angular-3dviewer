import { Component } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { createBlankLayer, type MaterialRecord, type MaterialStorage, type PartAssignment } from '@mki-ng/m3d/data';
import {
  MaterialEngine,
  PanelStateStore,
  SelectionStore,
  ValueStore,
  type ConfirmAnswer,
  type ConfirmRequest,
  type PartInfo,
  type PreviewEnvironment,
  type UserMessage,
} from '@mki-ng/m3d/engine';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three';
import type { EditorConfig, EditorLabelOverrides, PaletteColor, PaletteSource, PaletteState } from './editor-options';
import { M3dMaterialEditorComponent, type MaterialPreviewChange } from './material-editor.component';

const COLORS: PaletteColor[] = [
  { id: 'teal', code: 'B-02', name: 'Teal', hex: '#1F8A8C' },
  { id: 'broken', code: 'X-00', name: 'Broken', hex: 'nothing' },
];

class Palette implements PaletteSource {
  loads = 0;
  readonly store = new ValueStore<PaletteState>({ colors: COLORS, loading: false, error: null, contextLabel: 'Test', hasContext: true });
  readonly state = this.store;
  load = async (): Promise<void> => void (this.loads += 1);
}

@Component({
  imports: [M3dMaterialEditorComponent],
  template: `
    <m3d-material-editor
      [engine]="engine"
      [selection]="selection"
      [panels]="panels"
      [storage]="storage"
      [loadMaterial]="loadMaterial"
      [readOnly]="readOnly"
      [paletteSource]="palette"
      [previewEnvironments]="environments"
      [labels]="labels"
      [config]="config"
      (materialApply)="applied.push($event)"
      (previewChange)="previews.push($event)"
      (unsavedChange)="unsaved.push($event)"
    />
  `,
})
class HostComponent {
  engine = new MaterialEngine();
  selection = new SelectionStore();
  panels = new PanelStateStore();
  storage: MaterialStorage | null = null;
  loadMaterial: ((partKey: string) => Promise<PartAssignment | null | undefined>) | null = null;
  readOnly = false;
  palette: PaletteSource | null = null;
  environments: PreviewEnvironment[] = [];
  labels: EditorLabelOverrides | null = null;
  config: Partial<EditorConfig> | null = null;
  applied: PartAssignment[] = [];
  previews: MaterialPreviewChange[] = [];
  unsaved: boolean[] = [];
}

function model(names: readonly string[]): Group {
  const group = new Group();
  for (const name of names) {
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
    mesh.name = name;
    group.add(mesh);
  }
  return group;
}

const wait = (milliseconds = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function pngFile(name = 'tile.png'): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 4;
  const context = canvas.getContext('2d') as CanvasRenderingContext2D;
  context.fillStyle = '#808080';
  context.fillRect(0, 0, 4, 4);
  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value as Blob), 'image/png'));
  return new File([blob], name, { type: 'image/png' });
}

/** A Radiance picture of 4 by 2 pixels, small enough to be stored without compression. */
function hdrBytes(): Uint8Array {
  const header = '#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 4\n';
  const bytes = new Uint8Array(header.length + 4 * 2 * 4);
  for (let i = 0; i < header.length; i += 1) bytes[i] = header.charCodeAt(i);
  for (let i = header.length; i < bytes.length; i += 4) bytes.set([128, 128, 128, 129], i);
  return bytes;
}

describe('M3dMaterialEditorComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;
  let messages: UserMessage[];
  let questions: ConfirmRequest[];
  let answer: ConfirmAnswer;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const panel = (): HTMLElement | null => root().querySelector('m3d-material-panel');
  const one = <T extends Element = HTMLElement>(selector: string): T => root().querySelector(selector) as T;
  const all = <T extends Element = HTMLElement>(selector: string): T[] => [...root().querySelectorAll<T>(selector)];
  const text = (element: Element | null | undefined): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const headers = (): HTMLButtonElement[] => all<HTMLButtonElement>('.m3d-editor__section-header');
  const footerButtons = (): HTMLButtonElement[] => all<HTMLButtonElement>('.m3d-editor__buttons button');
  const scopeOptions = (): HTMLButtonElement[] => all<HTMLButtonElement>('.m3d-editor__scope-option');
  const field = (label: string): HTMLElement =>
    all('m3d-number-field').find((item) => text(item.querySelector('label')).startsWith(label)) as HTMLElement;
  const slider = (label: string): HTMLInputElement => field(label).querySelector('input[type=range]') as HTMLInputElement;
  const box = (label: string): HTMLInputElement => field(label).querySelector('input[type=number]') as HTMLInputElement;
  const codes = (): (string | undefined)[] => messages.map((message) => message.code);

  async function settle(): Promise<void> {
    for (let i = 0; i < 4; i += 1) {
      await wait();
      fixture.detectChanges();
    }
  }

  /** Waits until the panel is no longer loading. */
  async function ready(): Promise<void> {
    await settle();
    for (let i = 0; i < 60 && panel()?.dataset['loading'] !== 'false'; i += 1) await settle();
    expect(panel()?.dataset['loading']).toBe('false');
  }

  async function open(partKey = 'A'): Promise<void> {
    host.selection.select(partKey);
    host.panels.showMaterialPanel();
    fixture.detectChanges();
    await ready();
  }

  async function slide(label: string, value: string): Promise<void> {
    const input = slider(label);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle();
  }

  async function type(input: HTMLInputElement, value: string): Promise<void> {
    input.value = value;
    input.dispatchEvent(new Event('change'));
    await settle();
  }

  async function toggleSection(index: number): Promise<void> {
    headers()[index]?.click();
    await settle();
  }

  async function upload(channel: string, file: File): Promise<void> {
    const row = all('m3d-texture-row').find((item) => item.querySelector('button')?.getAttribute('aria-label')?.endsWith(`: ${channel}`));
    const input = row?.querySelector('input[type=file]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change'));
    await settle();
    await ready();
  }

  function setup(parts: readonly string[] = ['A', 'B', 'C'], info?: (key: string) => PartInfo | null): void {
    host.engine.registerModel(model(parts), { unitCm: 1 });
    if (info) host.engine.setPartInfoSource(info);
    host.selection.setModelParts(parts);
    host.engine.setInteraction({
      notify: (message) => void messages.push(message),
      ask: (request) => {
        questions.push(request);
        return answer;
      },
    });
    fixture.detectChanges();
  }

  beforeEach(() => {
    messages = [];
    questions = [];
    answer = 'confirm';
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    document.body.appendChild(fixture.nativeElement as HTMLElement);
  });

  afterEach(() => {
    fixture.destroy();
    (fixture.nativeElement as HTMLElement).remove();
    host.engine.clearAll();
  });

  describe('lifetime and layout', () => {
    it('ME-01, ME-08: the panel exists only while the shared state says it is visible', async () => {
      setup();
      expect(panel()).toBeNull();
      await open();
      expect(panel()).not.toBeNull();
      host.panels.hideMaterialPanel();
      fixture.detectChanges();
      expect(panel()).toBeNull();
      expect(host.engine.editGate.hasEditor).toBe(false);
    });

    it('ME-11, ME-12, ME-13, ME-14, ME-28: a fixed column against the right edge, below the bar of the host', async () => {
      setup();
      await open();
      const style = getComputedStyle(panel() as HTMLElement);
      expect([style.position, style.width, style.top, style.right, style.overflow]).toEqual(['fixed', '384px', '50px', '0px', 'hidden']);
      expect(style.height).toBe(`${window.innerHeight - 50}px`);
      expect(style.borderLeftStyle).toBe('solid');
      expect(style.boxShadow).not.toBe('none');
      expect(style.userSelect).toBe('none');
    });

    it('ME-17, ME-18, ME-19, ME-20: a top area, the one scrolling area for the properties, and the actions at the bottom', async () => {
      setup();
      await open();
      expect([...(panel() as HTMLElement).children].map((child) => child.className).slice(0, 2)).toEqual(['m3d-editor__top', 'm3d-editor__work']);
      expect([...one('.m3d-editor__top').children].map((child) => child.className)).toEqual([
        'm3d-editor__header',
        'm3d-editor__part-card',
        'm3d-editor__preview',
      ]);
      const body = getComputedStyle(one('.m3d-editor__body'));
      expect([body.overflowY, body.minHeight]).toEqual(['auto', '0px']);
      expect(getComputedStyle(one('.m3d-editor__actions')).flexShrink).toBe('0');
      expect(getComputedStyle(one('.m3d-editor__top')).flexShrink).toBe('0');
    });

    it('ME-21, ME-22, ME-25: three sections that fold, in order, with only the basic channels open', async () => {
      setup();
      await open();
      expect(headers().map((header) => text(header))).toEqual(['Basic Channel', 'UV', 'Extra Effect']);
      expect(headers().map((header) => header.getAttribute('aria-expanded'))).toEqual(['true', 'false', 'false']);
      expect(headers().every((header) => header.querySelector('.m3d-editor__section-arrow') !== null)).toBe(true);
      expect(getComputedStyle(headers()[0] as HTMLElement).width).toBe(getComputedStyle(one('.m3d-editor__section')).width);
    });

    it('ME-23, ME-24: sections fold on their own, and folding is no change to the material', async () => {
      setup();
      await open();
      await toggleSection(1);
      await toggleSection(2);
      expect(headers().map((header) => header.getAttribute('aria-expanded'))).toEqual(['true', 'true', 'true']);
      await toggleSection(0);
      expect(headers().map((header) => header.getAttribute('aria-expanded'))).toEqual(['false', 'true', 'true']);
      expect(panel()?.dataset['dirty']).toBe('false');
      // Another part keeps the sections as they are.
      host.selection.select('B');
      await ready();
      expect(headers().map((header) => header.getAttribute('aria-expanded'))).toEqual(['false', 'true', 'true']);
    });

    it('ME-46, ME-47, ME-48: the header holds a close button, the title and, with changes, the unsaved mark', async () => {
      setup();
      await open();
      const header = one('.m3d-editor__header');
      expect([...header.children].map((child) => child.className)).toEqual(['m3d-editor__close', 'm3d-editor__title']);
      const close = one<HTMLButtonElement>('.m3d-editor__close');
      expect([close.getAttribute('aria-label'), close.title, text(close)]).toEqual(['Close', 'Close', '']);
      await slide('Roughness', '0.4');
      const mark = one('.m3d-editor__unsaved');
      expect(text(mark)).toBe('Unsaved');
      expect(mark.title).toContain('not applied yet');
      expect(mark.querySelector('.m3d-editor__unsaved-dot')).not.toBeNull();
      await slide('Roughness', '0');
      expect(one('.m3d-editor__unsaved')).toBeNull();
    });

    it('ME-51, ME-52, ME-53, ME-55: the part card shows the name and the label of the part, cut off when too long, and nothing to edit', async () => {
      setup(['A', 'B'], (key) => (key === 'A' ? { name: 'Outsole', label: 'Rubber' } : null));
      await open();
      const rows = all('.m3d-editor__part-row');
      expect(rows.map((row) => [text(row.querySelector('dt')), text(row.querySelector('dd'))])).toEqual([
        ['Mesh', 'Outsole'],
        ['Component', 'Rubber'],
      ]);
      const value = getComputedStyle(rows[0]?.querySelector('dd') as HTMLElement);
      expect([value.textOverflow, value.whiteSpace]).toEqual(['ellipsis', 'nowrap']);
      expect(one('.m3d-editor__part-card').querySelector('input, button')).toBeNull();
      host.selection.select('B');
      await ready();
      expect(all('.m3d-editor__part-row').map((row) => text(row.querySelector('dd')))).toEqual(['B']);
    });

    it('ME-56, ME-57, ME-73: the preview sits at the bottom of the top area, 192 pixels high, and is drawn once the layout is done', async () => {
      setup();
      await open();
      const preview = one('.m3d-editor__preview');
      const style = getComputedStyle(preview);
      expect([style.height, style.borderBottomWidth]).toEqual(['192px', '2px']);
      const canvas = one<HTMLCanvasElement>('.m3d-editor__preview-canvas');
      expect([canvas.getAttribute('role'), canvas.getAttribute('aria-label')]).toEqual(['img', 'Material preview']);
      expect(canvas.width).toBeGreaterThan(300);
      expect(canvas.height).toBeGreaterThan(100);
    });

    it('ME-546, ME-512: the host can replace any text, and settings it leaves out keep their defaults', async () => {
      host.labels = { panel: 'Finish', roughness: 'Rough' };
      host.config = { coarseStepThreshold: 5, textureMaxBytes: undefined };
      setup();
      await open();
      expect(text(one('.m3d-editor__title'))).toBe('Finish');
      expect(panel()?.getAttribute('aria-label')).toBe('Finish');
      expect(field('Rough')).toBeDefined();
      expect(text(headers()[0])).toBe('Basic Channel');
    });
  });

  describe('basic channels', () => {
    it('ME-135, ME-179, ME-536: base color first, then the eight numbers in order, each texture channel with a texture row under it', async () => {
      setup();
      await open();
      const section = one('.m3d-editor__section-body');
      expect(section.firstElementChild?.classList.contains('m3d-editor__base-color')).toBe(true);
      expect(all('.m3d-editor__channel').map((item) => item.dataset['channel'])).toEqual([
        'normal',
        'roughness',
        'metalness',
        'occlusion',
        'height',
        'opacity',
        'transmission',
        'ior',
      ]);
      expect(all('.m3d-editor__channel').map((item) => item.querySelector('m3d-texture-row') !== null)).toEqual([
        true,
        true,
        true,
        true,
        true,
        true,
        true,
        false,
      ]);
      expect(all('m3d-texture-row').length).toBe(8);
      expect(all('m3d-texture-row button').map((button) => text(button))).toEqual(new Array<string>(8).fill('Upload'));
    });

    it('ME-136, ME-137, ME-138, ME-139, ME-140, ME-141, ME-142, ME-143: range, step, blank value and decimals of each number', async () => {
      setup();
      await open();
      const read = (label: string): string[] => [slider(label).min, slider(label).max, slider(label).step, box(label).value];
      expect(read('Normal Map')).toEqual(['0', '10', '0.01', '0.00']);
      expect(text(field('Normal Map').querySelector('.m3d-editor__field-sublabel'))).toBe('Scale');
      expect(read('Roughness')).toEqual(['0', '1', '0.01', '0.00']);
      expect(read('Metallic')).toEqual(['0', '1', '0.01', '0.00']);
      expect(read('AO Map')).toEqual(['0', '1', '0.01', '0.00']);
      expect(text(field('AO Map').querySelector('.m3d-editor__field-sublabel'))).toBe('Intensity');
      expect(read('Height Scale')).toEqual(['0', '1', '0.001', '0.000']);
      expect(read('Opacity')).toEqual(['0', '1', '0.01', '1.00']);
      expect(read('Translucent')).toEqual(['0', '1', '0.01', '0.00']);
      expect(read('IOR')).toEqual(['1', '2.333', '0.001', '1.000']);
    });

    it('ME-145, ME-146, ME-150: the base color row holds a color input, the hex text and the tint switch, white and off when blank', async () => {
      setup();
      await open();
      const row = one('.m3d-editor__base-color .m3d-editor__color-row');
      expect([...row.children].map((child) => child.className)).toEqual(['m3d-editor__color', 'm3d-editor__hex', 'm3d-editor__check']);
      expect(one<HTMLInputElement>('.m3d-editor__color').value).toBe('#ffffff');
      expect(text(one('.m3d-editor__hex'))).toBe('#ffffff');
      const tint = row.querySelector('input[type=checkbox]') as HTMLInputElement;
      expect([tint.checked, text(row.querySelector('label'))]).toEqual([false, 'Color Enhancement']);
      expect(row.querySelector('input[type=text]')).toBeNull();
    });

    it('ME-148, ME-240, ME-241: dragging in the color picker and moving a slider change the material at once', async () => {
      setup();
      await open();
      const color = one<HTMLInputElement>('.m3d-editor__color');
      color.value = '#336699';
      color.dispatchEvent(new Event('input'));
      await settle();
      expect(text(one('.m3d-editor__hex'))).toBe('#336699');
      expect(panel()?.dataset['dirty']).toBe('true');
      await slide('Metallic', '0.7');
      expect(box('Metallic').value).toBe('0.70');
      expect(host.unsaved).toEqual([true]);
    });

    it('ME-147, ME-534, ME-542: with a base color texture and the tint off the color input is off; the row shows thumbnail and origin', async () => {
      setup();
      await open();
      await upload('Base Color', await pngFile());
      const row = one('.m3d-editor__base-color m3d-texture-row');
      expect(text(row.querySelector('.m3d-editor__texture-origin'))).toBe('Uploaded');
      expect(row.querySelector('img')?.getAttribute('src')).toMatch(/^blob:/);
      expect(all<HTMLButtonElement>('.m3d-editor__base-color m3d-texture-row button').map((button) => button.getAttribute('aria-label'))).toEqual([
        'Replace: Base Color',
        'Remove: Base Color',
      ]);
      expect(one<HTMLInputElement>('.m3d-editor__color').disabled).toBe(true);
      const tint = one<HTMLInputElement>('.m3d-editor__base-color input[type=checkbox]');
      tint.checked = true;
      tint.dispatchEvent(new Event('change'));
      await settle();
      expect(one<HTMLInputElement>('.m3d-editor__color').disabled).toBe(false);
      expect(one('.m3d-editor__base-color').dataset['tint']).toBe('on');
      expect(codes()).toEqual([]);
    });

    it('ME-540, ME-541: an uploaded normal map brings its neutral strength, and removing it keeps the number', async () => {
      setup();
      await open();
      await upload('Normal Map', await pngFile());
      expect(box('Normal Map').value).toBe('1.00');
      expect(panel()?.dataset['dirty']).toBe('true');
      (all<HTMLButtonElement>('[data-channel=normal] m3d-texture-row button')[1] as HTMLButtonElement).click();
      await settle();
      expect(all('[data-channel=normal] m3d-texture-row button').map((button) => text(button))).toEqual(['Upload']);
      expect(box('Normal Map').value).toBe('1.00');
    });

    it('ME-537: a file of another type is refused with an error message', async () => {
      setup();
      await open();
      await upload('Roughness', new File(['x'], 'note.txt', { type: 'text/plain' }));
      expect(messages.map((message) => [message.tone, message.code])).toEqual([['error', 'texture-type']]);
      expect(panel()?.dataset['dirty']).toBe('false');
      expect(one<HTMLInputElement>('[data-channel=roughness] input[type=file]').accept).toBe('image/png,image/jpeg,image/webp');
    });

    it('ME-174, ME-175: in opacity mode the control is called opacity and says what 1 means', async () => {
      setup();
      await open();
      expect(panel()?.dataset['transparency']).toBe('opacity');
      const channel = one('[data-channel=opacity]');
      expect(text(channel.querySelector('label'))).toBe('Opacity');
      expect(text(channel.querySelector('.m3d-editor__mode-hint'))).toContain('1 is fully opaque');
      expect(channel.dataset['warning']).toBeUndefined();
    });

    it('ME-176, ME-177: in refraction mode it is called transparency, marked, and the translucency control with its texture row is gone', async () => {
      setup();
      await open();
      await slide('Translucent', '0.4');
      await slide('IOR', '1.5');
      expect(panel()?.dataset['transparency']).toBe('refraction');
      const channel = one('[data-channel=opacity]');
      expect(text(channel.querySelector('label'))).toBe('Transparency');
      expect(text(channel.querySelector('.m3d-editor__mode-hint'))).toContain('0 is fully clear');
      expect(channel.dataset['warning']).toBe('true');
      expect(one('[data-channel=transmission]')).toBeNull();
      expect(all('m3d-texture-row').length).toBe(7);
      await slide('IOR', '1');
      expect(box('Translucent').value).toBe('0.40');
    });
  });

  describe('palette', () => {
    it('ME-522: without a palette source there is only the color input', async () => {
      setup();
      await open();
      expect(one('m3d-palette')).toBeNull();
    });

    it('ME-161, ME-160, ME-521: the colors are asked for when the panel is made and each time the list opens', async () => {
      const palette = new Palette();
      host.palette = palette;
      setup();
      await open();
      expect(palette.loads).toBe(1);
      one<HTMLButtonElement>('.m3d-editor__palette-trigger').click();
      await settle();
      expect(palette.loads).toBe(2);
      expect(all('.m3d-editor__palette-item').length).toBe(2);
      // The list follows the source.
      palette.store.set({ ...palette.store.value, colors: [COLORS[0] as PaletteColor] });
      await settle();
      expect(all('.m3d-editor__palette-item').length).toBe(1);
    });

    it('ME-169, ME-149, ME-172: a picked color sets color and swatch and closes the list; a color set by hand forgets the swatch', async () => {
      host.palette = new Palette();
      setup();
      await open();
      one<HTMLButtonElement>('.m3d-editor__palette-trigger').click();
      await settle();
      (all<HTMLButtonElement>('.m3d-editor__palette-item')[0] as HTMLButtonElement).click();
      await settle();
      expect(one('.m3d-editor__palette-panel')).toBeNull();
      expect(text(one('.m3d-editor__hex'))).toBe('#1f8a8c');
      expect(text(one('.m3d-editor__palette-trigger .m3d-editor__palette-code'))).toBe('B-02');
      expect(text(one('.m3d-editor__palette-trigger .m3d-editor__palette-name'))).toBe('Teal');
      const color = one<HTMLInputElement>('.m3d-editor__color');
      color.value = '#000000';
      color.dispatchEvent(new Event('input'));
      await settle();
      expect(text(one('.m3d-editor__palette-trigger'))).toBe('Choose a color');
    });

    it('ME-168: a color without a valid hex code is ignored with a diagnostic, and the list stays open', async () => {
      host.palette = new Palette();
      setup();
      await open();
      const warn = spyOn(console, 'warn');
      one<HTMLButtonElement>('.m3d-editor__palette-trigger').click();
      await settle();
      (all<HTMLButtonElement>('.m3d-editor__palette-item')[1] as HTMLButtonElement).click();
      await settle();
      expect(one('.m3d-editor__palette-panel')).not.toBeNull();
      expect(text(one('.m3d-editor__hex'))).toBe('#ffffff');
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('ME-159, ME-171: the list opens with the tint off, and closes on reset and when another part is edited', async () => {
      host.palette = new Palette();
      setup();
      await open();
      const trigger = (): HTMLButtonElement => one<HTMLButtonElement>('.m3d-editor__palette-trigger');
      trigger().click();
      await settle();
      expect(one('.m3d-editor__palette-panel')).not.toBeNull();
      (footerButtons()[0] as HTMLButtonElement).click();
      await ready();
      expect(one('.m3d-editor__palette-panel')).toBeNull();
      trigger().click();
      await settle();
      host.selection.select('B');
      await ready();
      expect(one('.m3d-editor__palette-panel')).toBeNull();
    });
  });

  describe('placement', () => {
    async function openUv(info?: (key: string) => PartInfo | null): Promise<void> {
      setup(['A', 'B', 'C'], info);
      await open();
      await toggleSection(1);
    }

    it('ME-188, ME-201, ME-545: offsets, the limit with the link, both repeat counts, the rotation, the tile size and auto-fill, in that order', async () => {
      await openUv();
      const body = one('#m3d-editor-uv');
      const names = [...body.children].map((child) =>
        child.matches('m3d-number-field') ? text(child.querySelector('label')) : (child.className.split(' ')[0] ?? ''),
      );
      expect(names).toEqual([
        'Offset X',
        'Offset Y',
        'm3d-editor__repeat-limit',
        'Scale X',
        'Scale Y',
        'Rotation',
        'm3d-editor__tile',
        'm3d-editor__auto-fill',
        // The size of this part comes from its mesh, and the panel says so.
        'm3d-editor__note',
      ]);
      expect(text(one('#m3d-editor-uv .m3d-editor__note'))).toContain('estimated');
      expect(text(one('.m3d-editor__repeat-limit'))).toContain('Scale Max');
      expect(text(one('.m3d-editor__repeat-limit'))).toContain('Link X / Y');
    });

    it('ME-189, ME-190, ME-193, ME-197, ME-250: ranges, steps and decimals of the placement numbers', async () => {
      await openUv();
      expect([slider('Offset X').min, slider('Offset X').max, slider('Offset X').step, box('Offset X').value]).toEqual(['-0.5', '0.5', '0.01', '0.00']);
      expect([slider('Scale X').min, slider('Scale X').max, slider('Scale X').step, box('Scale X').value]).toEqual(['0.1', '10', '0.1', '1.0']);
      expect([slider('Rotation').min, slider('Rotation').max, slider('Rotation').step, box('Rotation').value]).toEqual(['0', '360', '1', '0']);
      expect(text(field('Rotation').querySelector('.m3d-editor__number-suffix'))).toBe('°');
      const limit = field('Scale Max');
      expect(limit.querySelector('input[type=range]')).toBeNull();
      expect([box('Scale Max').min, box('Scale Max').max, box('Scale Max').step, box('Scale Max').value]).toEqual(['1', '10000', '1', '10']);
      expect(box('Scale Max').classList.contains('m3d-editor__number--spin')).toBe(true);
      expect(box('Scale X').classList.contains('m3d-editor__number--spin')).toBe(false);
    });

    it('ME-191, ME-194: a committed limit pulls the counts under it, and above the threshold the sliders step by whole numbers', async () => {
      await openUv();
      await slide('Scale X', '8');
      await type(box('Scale Max'), '5');
      expect([box('Scale Max').value, box('Scale X').value, slider('Scale X').max]).toEqual(['5', '5.0', '5']);
      await type(box('Scale Max'), '200');
      expect([slider('Scale X').min, slider('Scale X').step, slider('Scale X').value]).toEqual(['0', '1', '5']);
      await slide('Scale X', '0');
      expect(box('Scale X').value).toBe('0.1');
      await slide('Scale X', '42');
      expect(box('Scale X').value).toBe('42.0');
    });

    it('ME-192, ME-196: the link is a checkbox that is off, is no change by itself, and makes the other axis follow', async () => {
      await openUv();
      const link = one<HTMLInputElement>('.m3d-editor__repeat-limit input[type=checkbox]');
      expect(link.checked).toBe(false);
      await slide('Scale X', '2');
      await slide('Scale Y', '4');
      await slide('Scale X', '0');
      await slide('Scale X', '2');
      expect(box('Scale Y').value).toBe('4.0');
      link.checked = true;
      link.dispatchEvent(new Event('change'));
      await settle();
      await slide('Scale X', '3');
      expect([box('Scale X').value, box('Scale Y').value]).toEqual(['3.0', '6.0']);
      // The link survives a change of part.
      host.selection.select('B');
      await ready();
      expect(one<HTMLInputElement>('.m3d-editor__repeat-limit input[type=checkbox]').checked).toBe(true);
    });

    it('ME-545, ME-211: the tile size is two number boxes that start empty; two positive numbers set it, anything else is put back', async () => {
      await openUv();
      const boxes = (): HTMLInputElement[] => all<HTMLInputElement>('.m3d-editor__tile input');
      expect(text(one('.m3d-editor__tile legend'))).toBe('Tile size (cm)');
      expect(boxes().map((input) => input.value)).toEqual(['', '']);
      (boxes()[0] as HTMLInputElement).value = '2';
      await type(boxes()[1] as HTMLInputElement, '4');
      expect(boxes().map((input) => input.value)).toEqual(['2', '4']);
      expect(panel()?.dataset['dirty']).toBe('true');
      await type(boxes()[0] as HTMLInputElement, '-1');
      expect(boxes().map((input) => input.value)).toEqual(['2', '4']);
      await type(boxes()[0] as HTMLInputElement, '');
      expect(boxes().map((input) => input.value)).toEqual(['', '']);
    });

    it('ME-203, ME-205, ME-206: auto-fill is off with a reason until both sizes are known, then fills both counts', async () => {
      await openUv(() => ({ surfaceSize: { u: 40, v: 10 } }));
      const button = (): HTMLButtonElement => one<HTMLButtonElement>('.m3d-editor__auto-fill');
      expect([button().disabled, button().dataset['status'], text(button())]).toEqual([
        true,
        'missingSize',
        'Needs the size of the part and of the texture',
      ]);
      const boxes = all<HTMLInputElement>('.m3d-editor__tile input');
      (boxes[0] as HTMLInputElement).value = '2';
      await type(boxes[1] as HTMLInputElement, '2');
      expect([button().disabled, button().dataset['status'], text(button())]).toEqual([false, 'ready', 'Auto-fill Repeat']);
      button().click();
      await settle();
      expect([box('Scale X').value, box('Scale Y').value, box('Scale Max').value]).toEqual(['20.0', '5.0', '20']);
    });

    it('ME-204: sizes that give unusable counts keep auto-fill off with another reason', async () => {
      await openUv(() => ({ surfaceSize: { u: 40, v: 10 } }));
      const boxes = all<HTMLInputElement>('.m3d-editor__tile input');
      (boxes[0] as HTMLInputElement).value = '0.0001';
      await type(boxes[1] as HTMLInputElement, '2');
      const button = one<HTMLButtonElement>('.m3d-editor__auto-fill');
      expect([button.disabled, button.dataset['status'], text(button)]).toEqual([
        true,
        'outOfRange',
        'The size of the part or texture cannot be used',
      ]);
    });
  });

  describe('extra effects', () => {
    it('ME-231, ME-239: sheen, sheen color, sheen roughness, clear coat, its roughness, anisotropy and its rotation, without texture rows', async () => {
      setup();
      await open();
      await toggleSection(2);
      const body = one('#m3d-editor-advanced');
      expect([...body.children].map((child) => text(child.querySelector('label, .m3d-editor__field-label')))).toEqual([
        'Sheen',
        'Sheen Color',
        'Sheen Roughness',
        'Clear Coat',
        'CC Roughness',
        'Anisotropy',
        'Aniso Rotation',
      ]);
      expect(body.querySelector('m3d-texture-row')).toBeNull();
    });

    it('ME-232, ME-234, ME-235, ME-236, ME-237, ME-238: every effect runs from 0 to 1 in steps of 0.01; sheen roughness starts at 0.5', async () => {
      setup();
      await open();
      await toggleSection(2);
      const labels = ['Sheen', 'Sheen Roughness', 'Clear Coat', 'CC Roughness', 'Anisotropy', 'Aniso Rotation'];
      const fields = all('#m3d-editor-advanced m3d-number-field');
      expect(fields.map((item) => text(item.querySelector('label')))).toEqual(labels);
      for (const item of fields) {
        const range = item.querySelector('input[type=range]') as HTMLInputElement;
        expect([range.min, range.max, range.step]).toEqual(['0', '1', '0.01']);
      }
      expect(fields.map((item) => (item.querySelector('input[type=number]') as HTMLInputElement).value)).toEqual([
        '0.00',
        '0.50',
        '0.00',
        '0.00',
        '0.00',
        '0.00',
      ]);
    });

    it('ME-233: the sheen color is a color input with its hex text, white at first, without a palette', async () => {
      host.palette = new Palette();
      setup();
      await open();
      await toggleSection(2);
      const color = one<HTMLInputElement>('#m3d-editor-advanced .m3d-editor__color');
      expect([color.value, text(one('#m3d-editor-advanced .m3d-editor__hex'))]).toEqual(['#ffffff', '#ffffff']);
      color.value = '#ff8800';
      color.dispatchEvent(new Event('input'));
      await settle();
      expect(text(one('#m3d-editor-advanced .m3d-editor__hex'))).toBe('#ff8800');
      expect(one('#m3d-editor-advanced m3d-palette')).toBeNull();
    });
  });

  describe('preview environments', () => {
    it('ME-65: without environments from the host there is nothing to switch', async () => {
      setup();
      await open();
      expect(one('.m3d-editor__env-switch')).toBeNull();
    });

    it('ME-67, ME-68, ME-69: a button per environment over the preview; the chosen one is marked, and choosing is no change to the material', async () => {
      host.environments = [{ key: 'outdoor', label: 'Outdoor', url: 'test/outdoor.hdr' }];
      const fetched: string[] = [];
      spyOn(window, 'fetch').and.callFake(async (input) => {
        fetched.push(String(input));
        return new Response(hdrBytes());
      });
      setup();
      await open();
      const buttons = (): HTMLButtonElement[] => all<HTMLButtonElement>('.m3d-editor__env-option');
      expect(buttons().map((button) => [text(button), button.getAttribute('aria-pressed')])).toEqual([
        ['Studio', 'true'],
        ['Outdoor', 'false'],
      ]);
      expect(buttons().every((button) => button.querySelector('svg') !== null)).toBe(true);
      (buttons()[1] as HTMLButtonElement).click();
      for (let i = 0; i < 40 && buttons()[1]?.getAttribute('aria-pressed') !== 'true'; i += 1) await settle();
      expect(buttons().map((button) => button.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
      expect(fetched).toEqual(['test/outdoor.hdr']);
      expect(panel()?.dataset['dirty']).toBe('false');
      expect(codes()).toEqual([]);
    });

    it('ME-71: an environment that cannot be loaded leaves the old one chosen and shows a warning', async () => {
      host.environments = [{ key: 'outdoor', label: 'Outdoor', url: 'test/missing.hdr' }];
      spyOn(window, 'fetch').and.resolveTo(new Response('', { status: 404 }));
      setup();
      await open();
      (all<HTMLButtonElement>('.m3d-editor__env-option')[1] as HTMLButtonElement).click();
      for (let i = 0; i < 40 && messages.length === 0; i += 1) await settle();
      expect(messages.map((message) => [message.tone, message.code])).toEqual([['warning', 'preview-environment-failed']]);
      expect(messages[0]?.text).toContain('Outdoor');
      expect(all('.m3d-editor__env-option').map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    });
  });

  describe('actions', () => {
    it('ME-395, ME-396, ME-397: the scope row, then the buttons reset, cancel and apply, the last one widest and the main one', async () => {
      setup();
      await open();
      expect([...one('.m3d-editor__actions').children].map((child) => child.className)).toEqual(['m3d-editor__scope', 'm3d-editor__buttons']);
      expect(footerButtons().map((button) => text(button))).toEqual(['Reset', 'Cancel', 'Apply to Scene']);
      const reset = footerButtons()[0] as HTMLButtonElement;
      expect(reset.querySelector('svg')).not.toBeNull();
      expect(reset.title).toBe('Back to the material that was applied last');
      expect((footerButtons()[2] as HTMLButtonElement).classList.contains('m3d-editor__button--primary')).toBe(true);
      const widths = [...one('.m3d-editor__buttons').children].map((child) => child.getBoundingClientRect().width);
      expect((widths[0] as number) / (widths[1] as number)).toBeCloseTo(1, 1);
      expect((widths[2] as number) / (widths[0] as number)).toBeCloseTo(1.6, 1);
    });

    it('ME-345, ME-346, ME-348, ME-357: three scope options with hints; "selected" shows the count and needs more than one part', async () => {
      setup(['A', 'B', 'C'], (key) => ({ groupKey: key }));
      await open();
      expect(scopeOptions().map((option) => text(option))).toEqual(['This mesh', 'Selected 1', 'This group']);
      expect(scopeOptions().map((option) => option.disabled)).toEqual([false, true, true]);
      expect(scopeOptions().map((option) => option.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
      expect(scopeOptions().map((option) => option.title)).toEqual([
        'Only the mesh being edited',
        '1 selected meshes, this one included',
        'Every mesh of the same group',
      ]);
      expect(one('.m3d-editor__scope-hint')).toBeNull();
    });

    it('ME-349, ME-350, ME-355, ME-356: more selected parts switch the scope, add a note and rename the apply button', async () => {
      setup();
      await open();
      host.selection.add('B');
      host.selection.add('C');
      await settle();
      expect(scopeOptions().map((option) => option.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
      expect(text(scopeOptions()[1])).toBe('Selected 3');
      expect(text(one('.m3d-editor__scope-hint'))).toContain('"A"');
      expect(text(one('.m3d-editor__scope-hint'))).toContain('3');
      expect(text(footerButtons()[2])).toBe('Apply to 3 Meshes');
      (scopeOptions()[0] as HTMLButtonElement).click();
      await settle();
      expect(one('.m3d-editor__scope-hint')).toBeNull();
      expect(text(footerButtons()[2])).toBe('Apply to Scene');
      expect([...one('.m3d-editor__actions').children].map((child) => child.className)).toEqual(['m3d-editor__scope', 'm3d-editor__buttons']);
    });

    it('ME-360, ME-359, ME-528: apply is off until something changed; applying stores the material, tells the host and closes the panel', async () => {
      setup();
      await open();
      const apply = (): HTMLButtonElement => footerButtons()[2] as HTMLButtonElement;
      expect(apply().disabled).toBe(true);
      await slide('Roughness', '0.6');
      expect(apply().disabled).toBe(false);
      apply().click();
      await settle();
      expect(panel()).toBeNull();
      expect(host.applied.map((item) => [item.partKey, item.record.layers[0]?.channels.roughness?.value])).toEqual([['A', 0.6]]);
      expect(host.engine.getSnapshot('A')).not.toBeNull();
      expect(host.unsaved).toEqual([true, false]);
      expect(messages).toEqual([]);
      // The selection stays, so the same part can be opened again.
      expect(host.selection.state.activeKey).toBe('A');
    });

    it('ME-358: applying to several parts asks first, and a no leaves everything as it was', async () => {
      setup();
      await open();
      host.selection.add('B');
      await slide('Roughness', '0.6');
      answer = 'cancel';
      (footerButtons()[2] as HTMLButtonElement).click();
      await settle();
      expect(questions.length).toBe(1);
      expect(questions[0]?.message).toContain('2 parts');
      expect(panel()).not.toBeNull();
      expect(panel()?.dataset['dirty']).toBe('true');
      expect(host.applied).toEqual([]);
    });

    it('ME-380: the close button and the cancel button both hide the panel when nothing is unsaved', async () => {
      setup();
      await open();
      one<HTMLButtonElement>('.m3d-editor__close').click();
      await settle();
      expect(panel()).toBeNull();
      await open();
      (footerButtons()[1] as HTMLButtonElement).click();
      await settle();
      expect(panel()).toBeNull();
      expect(questions).toEqual([]);
    });

    it('ME-380, ME-387, ME-388: with unsaved changes closing asks; staying keeps the panel, discarding closes it without storing', async () => {
      setup();
      await open();
      await slide('Roughness', '0.6');
      answer = 'cancel';
      one<HTMLButtonElement>('.m3d-editor__close').click();
      await settle();
      expect(questions.length).toBe(1);
      expect(questions[0]?.secondaryLabel).toBeDefined();
      expect(panel()).not.toBeNull();
      answer = 'secondary';
      (footerButtons()[1] as HTMLButtonElement).click();
      await settle();
      expect(panel()).toBeNull();
      expect(host.engine.getSnapshot('A')).toBeNull();
      expect(host.applied).toEqual([]);
    });

    it('ME-399, ME-402: reset puts the stored values back and the unsaved mark goes away', async () => {
      setup();
      await open();
      await slide('Roughness', '0.6');
      (footerButtons()[2] as HTMLButtonElement).click();
      await settle();
      await open();
      expect(box('Roughness').value).toBe('0.60');
      await slide('Roughness', '0.1');
      await slide('Metallic', '1');
      (footerButtons()[0] as HTMLButtonElement).click();
      await ready();
      expect([box('Roughness').value, box('Metallic').value]).toEqual(['0.60', '0.00']);
      expect(panel()?.dataset['dirty']).toBe('false');
      expect(questions).toEqual([]);
    });

    it('ME-529: the host hears of the preview a moment after the last change', async () => {
      host.config = { previewEventDelay: 400 };
      setup();
      await open();
      await slide('Roughness', '0.2');
      await slide('Roughness', '0.3');
      expect(host.previews).toEqual([]);
      for (let i = 0; i < 100 && host.previews.length === 0; i += 1) await wait(20);
      expect(host.previews.map((item) => [item.partKey, item.record.layers[0]?.channels.roughness?.value])).toEqual([['A', 0.3]]);
    });

    it('ME-394: leaving the page asks the browser to warn only while changes are unsaved', async () => {
      setup();
      await open();
      // The test runner takes this event for a page reload, so its own handler is set aside.
      const runner = window.onbeforeunload;
      window.onbeforeunload = null;
      const leave = (): boolean => {
        const event = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      };
      expect(leave()).toBe(false);
      await slide('Roughness', '0.6');
      expect(leave()).toBe(true);
      host.panels.hideMaterialPanel();
      fixture.detectChanges();
      // ME-482: the listener goes away with the panel.
      expect(leave()).toBe(false);
      window.onbeforeunload = runner;
    });
  });

  describe('busy and read-only', () => {
    it('ME-32, ME-33, ME-34: while loading both areas are covered and inert, the panel says it is busy, and the close button still works', async () => {
      let finish: (value: PartAssignment | null) => void = () => undefined;
      host.loadMaterial = () => new Promise((resolve) => (finish = resolve));
      host.environments = [{ key: 'outdoor', label: 'Outdoor', url: 'test/outdoor.hdr' }];
      setup();
      host.selection.select('A');
      host.panels.showMaterialPanel();
      fixture.detectChanges();
      await settle();
      expect([panel()?.dataset['loading'], panel()?.getAttribute('aria-busy')]).toEqual(['true', 'true']);
      expect(one('.m3d-editor__preview .m3d-editor__loading')).not.toBeNull();
      expect(one('.m3d-editor__env-switch').hasAttribute('inert')).toBe(true);
      expect(text(one('.m3d-editor__loading--work'))).toBe('Loading material…');
      expect(getComputedStyle(one('.m3d-editor__loading--work')).cursor).toBe('wait');
      expect([one('.m3d-editor__body').hasAttribute('inert'), one('.m3d-editor__actions').hasAttribute('inert')]).toEqual([true, true]);
      expect(one('.m3d-editor__header').closest('[inert]')).toBeNull();
      expect(one<HTMLButtonElement>('.m3d-editor__close').disabled).toBe(false);
      finish(null);
      await ready();
      expect(one('.m3d-editor__loading')).toBeNull();
      expect(one('.m3d-editor__body').hasAttribute('inert')).toBe(false);
      expect(panel()?.hasAttribute('aria-busy')).toBe(false);
    });

    it('ME-36, ME-381, ME-398: while saving there is no cover; apply reads "Saving…" and the three buttons are off', async () => {
      let finish: (value: PartAssignment[]) => void = () => undefined;
      const sent: PartAssignment[][] = [];
      host.storage = {
        loadAll: async () => [],
        save: (items) => {
          sent.push([...items]);
          return new Promise((resolve) => (finish = resolve));
        },
        remove: async () => undefined,
      };
      setup();
      await open();
      await slide('Roughness', '0.6');
      (footerButtons()[2] as HTMLButtonElement).click();
      await settle();
      expect([panel()?.dataset['saving'], panel()?.getAttribute('aria-busy')]).toEqual(['true', 'true']);
      expect(one('.m3d-editor__loading')).toBeNull();
      expect(footerButtons().map((button) => [text(button), button.disabled])).toEqual([
        ['Reset', true],
        ['Cancel', true],
        ['Saving…', true],
      ]);
      expect(one<HTMLButtonElement>('.m3d-editor__close').disabled).toBe(false);
      finish((sent[0] as PartAssignment[]).map((item) => ({ ...item, recordId: 'r1' })));
      await settle();
      expect(panel()).toBeNull();
      expect(host.applied.map((item) => item.recordId)).toEqual(['r1']);
    });

    it('ME-41, ME-42, ME-44: read-only shows the material without letting it change; reset, cancel and folding still work', async () => {
      const record: MaterialRecord = { version: 1, layers: [{ ...createBlankLayer('base'), channels: { roughness: { value: 0.3 } } }] };
      host.readOnly = true;
      host.palette = new Palette();
      setup();
      await host.engine.applyRecords([{ partKey: 'A', recordId: 'r1', record }]);
      await open();
      await toggleSection(1);
      await toggleSection(2);
      expect(panel()?.dataset['readonly']).toBe('true');
      expect(box('Roughness').value).toBe('0.30');
      const controls = all<HTMLInputElement | HTMLButtonElement>(
        '.m3d-editor__body input, .m3d-editor__body m3d-texture-row button, .m3d-editor__palette-trigger, .m3d-editor__auto-fill',
      );
      expect(controls.length).toBeGreaterThan(40);
      expect(controls.filter((control) => !control.disabled && !control.closest('fieldset:disabled'))).toEqual([]);
      const apply = footerButtons()[2] as HTMLButtonElement;
      expect(apply.disabled).toBe(true);
      expect(getComputedStyle(apply).cursor).toBe('not-allowed');
      expect(Number(getComputedStyle(apply).opacity)).toBeLessThan(0.6);
      expect(one('.m3d-editor__apply-wrap').title).toBe('Materials cannot be changed here.');
      expect(apply.getAttribute('aria-describedby')).toBe('m3d-editor-read-only');
      expect(text(one('#m3d-editor-read-only'))).toBe('Materials cannot be changed here.');
      expect(footerButtons().slice(0, 2).map((button) => button.disabled)).toEqual([false, false]);
      expect(headers().every((header) => !header.disabled)).toBe(true);

      host.readOnly = false;
      fixture.detectChanges();
      await settle();
      expect(panel()?.dataset['readonly']).toBe('false');
      expect(slider('Roughness').disabled).toBe(false);
      expect(apply.disabled).toBe(false);
    });

    it('ME-184: a texture of the stored material that cannot be loaded is named in an error message and marked in its row', async () => {
      const record: MaterialRecord = {
        version: 1,
        layers: [{ ...createBlankLayer('base'), channels: { roughness: { value: 1, texture: 'data:image/png;base64,AAAA' } } }],
      };
      setup();
      spyOn(console, 'warn');
      spyOn(console, 'error');
      await host.engine.applyRecords([{ partKey: 'A', recordId: 'r1', record }]);
      await settle();
      messages.length = 0;
      await open();
      expect(messages.map((message) => [message.tone, message.code])).toEqual([['error', 'texture-load-failed']]);
      expect(messages[0]?.text).toContain('Roughness');
      const row = one('[data-channel=roughness] m3d-texture-row');
      expect(text(row.querySelector('.m3d-editor__texture-origin'))).toBe('Loaded');
      expect(text(row.querySelector('.m3d-editor__sr'))).toBe('Could not be loaded');
      // The reference stays until the user removes it.
      expect(all('[data-channel=roughness] m3d-texture-row button').length).toBe(2);
    });
  });
});

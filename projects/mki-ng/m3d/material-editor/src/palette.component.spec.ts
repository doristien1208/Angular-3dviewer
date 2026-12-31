import { Component, ViewChild } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { DEFAULT_EDITOR_LABELS, resolveEditorLabels, type PaletteColor, type PaletteState } from './editor-options';
import { filterPaletteColors, M3dPaletteComponent } from './palette.component';

const COLORS: PaletteColor[] = [
  { id: 'teal', code: 'B-02', name: 'Teal', hex: '#1f8a8c', secondaryCode: 'TX-7' },
  { id: 'navy', code: 'B-05', name: 'Navy', hex: '#1b2a49' },
  { id: 'sand', code: 'N-01', name: 'Sand', hex: '#d8c9a3' },
];

const state = (patch: Partial<PaletteState> = {}): PaletteState => ({
  colors: COLORS,
  loading: false,
  error: null,
  contextLabel: 'Demo palette',
  hasContext: true,
  ...patch,
});

@Component({
  imports: [M3dPaletteComponent],
  template: `
    <button type="button" class="outside">outside</button>
    <m3d-palette
      [state]="state"
      [labels]="labels"
      [swatchId]="swatchId"
      [disabled]="disabled"
      (opened)="opened = opened + 1"
      (pick)="picks.push($event)"
      (clear)="clears = clears + 1"
    />
  `,
})
class HostComponent {
  @ViewChild(M3dPaletteComponent) palette!: M3dPaletteComponent;
  state = state();
  labels = resolveEditorLabels(null);
  swatchId: string | null = null;
  disabled = false;
  opened = 0;
  picks: PaletteColor[] = [];
  clears = 0;
}

describe('filterPaletteColors', () => {
  it('ME-166: keeps colors whose code, name or second code holds the trimmed, lower-cased text', () => {
    expect(filterPaletteColors(COLORS, '  b-0 ').map((color) => color.id)).toEqual(['teal', 'navy']);
    expect(filterPaletteColors(COLORS, 'SAND').map((color) => color.id)).toEqual(['sand']);
    expect(filterPaletteColors(COLORS, 'tx-7').map((color) => color.id)).toEqual(['teal']);
    expect(filterPaletteColors(COLORS, '   ').length).toBe(3);
    expect(filterPaletteColors(COLORS, '#1f8a8c')).toEqual([]);
  });
});

describe('M3dPaletteComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const trigger = (): HTMLButtonElement => root().querySelector('.m3d-editor__palette-trigger') as HTMLButtonElement;
  const panel = (): HTMLElement | null => root().querySelector('.m3d-editor__palette-panel');
  const items = (): HTMLButtonElement[] => [...root().querySelectorAll<HTMLButtonElement>('.m3d-editor__palette-item')];
  const note = (): string | undefined => root().querySelector('.m3d-editor__palette-note')?.textContent?.trim();

  function open(): void {
    trigger().click();
    fixture.detectChanges();
  }

  function filter(text: string): void {
    const box = root().querySelector('.m3d-editor__palette-filter') as HTMLInputElement;
    box.value = text;
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  beforeEach(() => {
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    document.body.appendChild(fixture.nativeElement as HTMLElement);
    fixture.detectChanges();
  });

  afterEach(() => (fixture.nativeElement as HTMLElement).remove());

  it('ME-158: the trigger shows a placeholder without a swatch, and chip, code and name with one', () => {
    expect(trigger().textContent?.trim()).toBe(DEFAULT_EDITOR_LABELS.palettePlaceholder);
    host.swatchId = 'teal';
    fixture.detectChanges();
    expect(trigger().querySelector('.m3d-editor__palette-code')?.textContent).toBe('B-02');
    expect(trigger().querySelector('.m3d-editor__palette-name')?.textContent).toBe('Teal');
    expect((trigger().querySelector('.m3d-editor__palette-chip') as HTMLElement).style.background).toContain('rgb(31, 138, 140)');
    expect(trigger().querySelector('.m3d-editor__palette-arrow')).not.toBeNull();
  });

  it('ME-172: a swatch that is not in the list shows the placeholder', () => {
    host.swatchId = 'gone';
    fixture.detectChanges();
    expect(trigger().textContent?.trim()).toBe(DEFAULT_EDITOR_LABELS.palettePlaceholder);
  });

  it('ME-160: the trigger opens and closes the list; every opening clears the filter and asks for the colors', () => {
    open();
    expect(panel()).not.toBeNull();
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect((root().querySelector('m3d-palette') as HTMLElement).dataset['open']).toBe('true');
    expect(host.opened).toBe(1);
    filter('navy');
    open();
    expect(panel()).toBeNull();
    open();
    expect(host.opened).toBe(2);
    expect((root().querySelector('.m3d-editor__palette-filter') as HTMLInputElement).value).toBe('');
    expect(items().length).toBe(3);
  });

  it('ME-162, ME-163: the open list holds the filter, the context line, the colors and, with a swatch, the clear button', () => {
    host.swatchId = 'navy';
    fixture.detectChanges();
    open();
    const order = [...(panel() as HTMLElement).children].map((child) => child.className);
    expect(order).toEqual([
      'm3d-editor__palette-filter',
      'm3d-editor__palette-context',
      'm3d-editor__palette-list',
      'm3d-editor__palette-clear',
    ]);
    expect(root().querySelector('.m3d-editor__palette-context')?.textContent).toContain('Demo palette');
    expect(root().querySelector('.m3d-editor__palette-context')?.textContent).toContain('3 colors');
  });

  it('ME-163: without a context label the context line is left out', () => {
    host.state = state({ contextLabel: null });
    fixture.detectChanges();
    open();
    expect(root().querySelector('.m3d-editor__palette-context')).toBeNull();
  });

  it('ME-165: the list shows the first that holds: loading, no context, an error, nothing found, the colors', () => {
    host.state = state({ loading: true, hasContext: false, error: 'Offline' });
    fixture.detectChanges();
    open();
    expect(root().querySelector('.m3d-editor__palette-note .m3d-editor__spinner')).not.toBeNull();
    host.state = state({ hasContext: false, error: 'Offline' });
    fixture.detectChanges();
    expect(note()).toBe(DEFAULT_EDITOR_LABELS.paletteNoContext);
    host.state = state({ error: 'Offline' });
    fixture.detectChanges();
    expect(note()).toBe('Offline');
    host.state = state();
    fixture.detectChanges();
    filter('zzz');
    expect(note()).toBe(DEFAULT_EDITOR_LABELS.paletteEmpty);
    filter('');
    expect(items().length).toBe(3);
  });

  it('ME-166: the filter works on every keystroke and the count follows', () => {
    open();
    filter('b-0');
    expect(items().map((item) => item.querySelector('.m3d-editor__palette-code')?.textContent)).toEqual(['B-02', 'B-05']);
    expect(root().querySelector('.m3d-editor__palette-context')?.textContent).toContain('2 colors');
    filter('sand');
    expect(root().querySelector('.m3d-editor__palette-context')?.textContent).toContain('1 color');
  });

  it('ME-167: a row holds chip, code, name and hex, and the chosen row is marked', () => {
    host.swatchId = 'navy';
    fixture.detectChanges();
    open();
    const row = items()[1] as HTMLElement;
    expect([...row.children].map((child) => child.className)).toEqual([
      'm3d-editor__palette-chip',
      'm3d-editor__palette-code',
      'm3d-editor__palette-name',
      'm3d-editor__palette-hex',
    ]);
    expect(row.querySelector('.m3d-editor__palette-hex')?.textContent).toBe('#1b2a49');
    expect(items().map((item) => item.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
    expect(row.dataset['selected']).toBe('true');
  });

  it('ME-168, ME-169: a click reports the color and leaves the list open until the owner closes it', () => {
    open();
    items()[0]?.click();
    fixture.detectChanges();
    expect(host.picks).toEqual([COLORS[0] as PaletteColor]);
    expect(panel()).not.toBeNull();
    host.palette.close();
    fixture.detectChanges();
    expect(panel()).toBeNull();
  });

  it('ME-170: the clear button is there only with a swatch, and it leaves the list open', () => {
    open();
    expect(root().querySelector('.m3d-editor__palette-clear')).toBeNull();
    host.swatchId = 'teal';
    fixture.detectChanges();
    (root().querySelector('.m3d-editor__palette-clear') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(host.clears).toBe(1);
    expect(panel()).not.toBeNull();
  });

  it('ME-171: pressing somewhere else closes the list, pressing inside it does not', () => {
    open();
    (root().querySelector('.m3d-editor__palette-filter') as HTMLElement).dispatchEvent(new Event('pointerdown', { bubbles: true }));
    fixture.detectChanges();
    expect(panel()).not.toBeNull();
    (root().querySelector('.outside') as HTMLElement).dispatchEvent(new Event('pointerdown', { bubbles: true }));
    fixture.detectChanges();
    expect(panel()).toBeNull();
  });

  it('ME-171: Esc closes the list, puts the focus back on the trigger and does not travel further', () => {
    let outer = 0;
    root().addEventListener('keydown', () => (outer += 1));
    open();
    const box = root().querySelector('.m3d-editor__palette-filter') as HTMLInputElement;
    box.focus();
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(trigger());
    expect(outer).toBe(0);
    // With the list closed the key is not taken.
    trigger().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(outer).toBe(1);
  });

  it('ME-44: a disabled palette cannot be opened, and an open one closes', () => {
    open();
    host.disabled = true;
    fixture.detectChanges();
    expect(panel()).toBeNull();
    expect(trigger().disabled).toBe(true);
  });
});

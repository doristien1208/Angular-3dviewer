import { Component } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { M3dNumberFieldComponent } from './number-field.component';

@Component({
  imports: [M3dNumberFieldComponent],
  template: `
    <m3d-number-field
      label="Roughness"
      [sublabel]="sublabel"
      [value]="value"
      [min]="min"
      [max]="max"
      [step]="step"
      [decimals]="decimals"
      [suffix]="suffix"
      [disabled]="disabled"
      [slider]="slider"
      [spinner]="spinner"
      [integerStops]="integerStops"
      (valueChange)="changes.push($event); feedback && (value = $event)"
    />
  `,
})
class HostComponent {
  sublabel: string | null = null;
  value = 0.5;
  min = 0;
  max = 1;
  step = 0.01;
  decimals = 2;
  suffix: string | null = null;
  disabled = false;
  slider = true;
  spinner = false;
  integerStops = false;
  feedback = true;
  changes: number[] = [];
}

describe('M3dNumberFieldComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const slider = (): HTMLInputElement => root().querySelector('input[type=range]') as HTMLInputElement;
  const box = (): HTMLInputElement => root().querySelector('input[type=number]') as HTMLInputElement;

  function type(text: string, event: 'change' | 'keydown' = 'change'): void {
    box().value = text;
    box().dispatchEvent(event === 'change' ? new Event('change') : new KeyboardEvent('keydown', { key: 'Enter' }));
    fixture.detectChanges();
  }

  function slide(text: string): void {
    slider().value = text;
    slider().dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  beforeEach(() => {
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('ME-240, ME-246: a slider and a number box show the same value, the box with padded decimals', () => {
    expect(slider().value).toBe('0.5');
    expect(box().value).toBe('0.50');
    expect([slider().min, slider().max, slider().step]).toEqual(['0', '1', '0.01']);
    expect(root().querySelector('label')?.getAttribute('for')).toBe(slider().id);
    expect(box().getAttribute('aria-label')).toBe('Roughness');
  });

  it('ME-241, ME-247: every move of the slider is reported at once and the box follows', () => {
    slide('0.2');
    slide('0.3');
    expect(host.changes).toEqual([0.2, 0.3]);
    expect(box().value).toBe('0.30');
  });

  it('ME-242: typing alone changes nothing; leaving the box or pressing Enter commits', () => {
    box().value = '0.8';
    box().dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(host.changes).toEqual([]);
    type('0.8');
    expect(host.changes).toEqual([0.8]);
    type('0.9', 'keydown');
    expect(host.changes).toEqual([0.8, 0.9]);
    expect(slider().value).toBe('0.9');
  });

  it('ME-243: a committed number outside the range becomes the nearest end', () => {
    type('7');
    expect(host.changes).toEqual([1]);
    expect(box().value).toBe('1.00');
    type('-2');
    expect(host.changes).toEqual([1, 0]);
    expect(box().value).toBe('0.00');
  });

  it('ME-244: empty text or text that is no number puts the current value back and reports nothing', () => {
    type('');
    expect(box().value).toBe('0.50');
    expect(host.changes).toEqual([]);
  });

  it('ME-245: the box is rewritten with padded decimals, also when the value did not change', () => {
    type('0.5');
    expect(box().value).toBe('0.50');
    expect(host.changes).toEqual([]);
    type('0.3');
    expect(box().value).toBe('0.30');
  });

  it('ME-250: only a box that asks for it keeps the spin buttons of the browser', () => {
    expect(box().classList.contains('m3d-editor__number--spin')).toBe(false);
    host.spinner = true;
    fixture.detectChanges();
    expect(box().classList.contains('m3d-editor__number--spin')).toBe(true);
  });

  it('ME-190: a field can be a number box alone, and the label then names the box', () => {
    host.slider = false;
    fixture.detectChanges();
    expect(slider()).toBeNull();
    expect(root().querySelector('label')?.getAttribute('for')).toBe(box().id);
    expect(box().hasAttribute('aria-label')).toBe(false);
  });

  it('ME-194: with whole-number stops the slider runs from 0 and reports the lower end or a whole number', () => {
    Object.assign(host, { min: 0.1, max: 200, step: 1, decimals: 1, value: 3, integerStops: true });
    fixture.detectChanges();
    expect([slider().min, slider().step, slider().value]).toEqual(['0', '1', '3']);
    slide('0');
    expect(host.changes).toEqual([0.1]);
    expect(slider().value).toBe('0');
    slide('7');
    expect(host.changes).toEqual([0.1, 7]);
    expect(box().value).toBe('7.0');
  });

  it('ME-197: a unit is shown after the number and read out with the slider', () => {
    Object.assign(host, { min: 0, max: 360, step: 1, decimals: 0, value: 45, suffix: '°' });
    fixture.detectChanges();
    expect(root().querySelector('.m3d-editor__number-suffix')?.textContent).toBe('°');
    expect(slider().getAttribute('aria-valuetext')).toBe('45°');
  });

  it('ME-44: a disabled field cannot be changed', () => {
    host.disabled = true;
    fixture.detectChanges();
    expect([slider().disabled, box().disabled]).toEqual([true, true]);
    expect((root().querySelector('m3d-number-field') as HTMLElement).dataset['disabled']).toBe('true');
  });
});

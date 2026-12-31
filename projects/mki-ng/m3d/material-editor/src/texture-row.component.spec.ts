import { Component } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { TextureRowStatus } from './editor-options';
import { M3dTextureRowComponent } from './texture-row.component';

@Component({
  imports: [M3dTextureRowComponent],
  template: `
    <m3d-texture-row
      channel="Normal Map"
      [hasTexture]="hasTexture"
      [thumbUrl]="thumbUrl"
      [status]="status"
      [originText]="originText"
      [disabled]="disabled"
      accept="image/png,image/jpeg,image/webp"
      (upload)="uploads.push($event)"
      (remove)="removes = removes + 1"
    />
  `,
})
class HostComponent {
  hasTexture = false;
  thumbUrl: string | null = null;
  status: TextureRowStatus = 'ready';
  originText: string | null = null;
  disabled = false;
  uploads: File[] = [];
  removes = 0;
}

describe('M3dTextureRowComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const buttons = (): HTMLButtonElement[] => [...root().querySelectorAll('button')];
  const picker = (): HTMLInputElement => root().querySelector('input[type=file]') as HTMLInputElement;

  function choose(file: File | null): void {
    const input = picker();
    Object.defineProperty(input, 'files', { configurable: true, value: file ? [file] : [] });
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  }

  beforeEach(() => {
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('ME-536: without a texture there is only an upload button', () => {
    expect(buttons().map((button) => button.textContent?.trim())).toEqual(['Upload']);
    expect(buttons()[0]?.getAttribute('aria-label')).toBe('Upload: Normal Map');
    expect(root().querySelector('.m3d-editor__texture-thumb')).toBeNull();
    expect(root().querySelector('.m3d-editor__texture-origin')).toBeNull();
  });

  it('ME-536: with a texture the row holds thumbnail, origin, a replace button and a remove button, in that order', () => {
    Object.assign(host, { hasTexture: true, thumbUrl: 'data:image/png;base64,AAAA', originText: 'Uploaded' });
    fixture.detectChanges();
    const row = root().querySelector('m3d-texture-row') as HTMLElement;
    const order = [...row.children].map((child) => child.className.split(' ')[0] ?? child.tagName);
    expect(order.slice(0, 2)).toEqual(['m3d-editor__texture-thumb', 'm3d-editor__texture-origin']);
    expect(root().querySelector('.m3d-editor__texture-origin')?.textContent).toBe('Uploaded');
    expect(buttons().map((button) => button.getAttribute('aria-label'))).toEqual(['Replace: Normal Map', 'Remove: Normal Map']);
    expect(root().querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,AAAA');
  });

  it('ME-537: the file dialog offers the accepted types', () => {
    expect(picker().accept).toBe('image/png,image/jpeg,image/webp');
    const click = spyOn(picker(), 'click');
    buttons()[0]?.click();
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('ME-544: a chosen file is reported, closing the dialog without one is not, and the same file can be chosen twice', () => {
    const file = new File(['x'], 'n.png', { type: 'image/png' });
    choose(null);
    expect(host.uploads).toEqual([]);
    choose(file);
    expect(picker().value).toBe('');
    choose(file);
    expect(host.uploads).toEqual([file, file]);
  });

  it('ME-541: the remove button asks for the texture to be taken off', () => {
    host.hasTexture = true;
    fixture.detectChanges();
    buttons()[1]?.click();
    expect(host.removes).toBe(1);
  });

  it('ME-544: while busy or read-only both buttons and the file input are off', () => {
    Object.assign(host, { hasTexture: true, disabled: true });
    fixture.detectChanges();
    expect(buttons().map((button) => button.disabled)).toEqual([true, true]);
    expect(picker().disabled).toBe(true);
  });

  it('ME-542: a texture that is loading shows a spinner over its thumbnail', () => {
    Object.assign(host, { hasTexture: true, thumbUrl: 'a.png', status: 'loading' });
    fixture.detectChanges();
    expect(root().querySelector('.m3d-editor__spinner')?.getAttribute('aria-label')).toBe('Loading');
  });

  it('ME-542: a texture that failed shows a mark with a text instead of the picture, and can still be removed', () => {
    Object.assign(host, { hasTexture: true, thumbUrl: 'a.png', status: 'failed' });
    fixture.detectChanges();
    expect(root().querySelector('img')).toBeNull();
    expect(root().querySelector('.m3d-editor__sr')?.textContent).toBe('Could not be loaded');
    expect(buttons().length).toBe(2);
  });

  it('ME-542: a thumbnail that cannot be drawn falls back to a generic picture, and a new address is tried again', () => {
    Object.assign(host, { hasTexture: true, thumbUrl: 'broken.png' });
    fixture.detectChanges();
    root().querySelector('img')?.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect((root().querySelector('img') as HTMLImageElement).hidden).toBe(true);
    host.thumbUrl = 'data:image/png;base64,AAAA';
    fixture.detectChanges();
    expect((root().querySelector('img') as HTMLImageElement).hidden).toBe(false);
  });
});

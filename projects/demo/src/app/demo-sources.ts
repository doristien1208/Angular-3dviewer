import type { MaterialStorage, PartAssignment } from '@mki-ng/m3d/data';
import { ValueStore, type PreviewEnvironment } from '@mki-ng/m3d/engine';
import type { PaletteColor, PaletteSource, PaletteState } from '@mki-ng/m3d/material-editor';

/**
 * Storage that keeps part assignments in memory, to show that the editor needs no server. A
 * real host would write to a file, to the browser's storage or to an API here.
 */
export class MemoryMaterialStorage implements MaterialStorage {
  private readonly records = new Map<string, PartAssignment>();
  private nextId = 1;

  async loadAll(): Promise<PartAssignment[]> {
    return [...this.records.values()];
  }

  async save(assignments: readonly PartAssignment[]): Promise<PartAssignment[]> {
    return assignments.map((assignment) => {
      // A new record gets an id, as a database would give it one.
      const stored = { ...assignment, recordId: assignment.recordId || `demo-${this.nextId++}` };
      this.records.set(stored.partKey, stored);
      return stored;
    });
  }

  async remove(partKey: string): Promise<void> {
    this.records.delete(partKey);
  }

  clear(): void {
    this.records.clear();
  }

  get size(): number {
    return this.records.size;
  }
}

const DEMO_COLORS: readonly PaletteColor[] = [
  { id: 'chalk', code: 'N-01', name: 'Chalk', hex: '#f2efe8' },
  { id: 'ash', code: 'N-04', name: 'Ash', hex: '#9a9c9d' },
  { id: 'graphite', code: 'N-08', name: 'Graphite', hex: '#3a3d42' },
  { id: 'ink', code: 'N-10', name: 'Ink', hex: '#15171a' },
  { id: 'brick', code: 'R-03', name: 'Brick', hex: '#b5432e' },
  { id: 'coral', code: 'R-06', name: 'Coral', hex: '#f0705a' },
  { id: 'amber', code: 'Y-02', name: 'Amber', hex: '#e9a23b' },
  { id: 'lemon', code: 'Y-05', name: 'Lemon', hex: '#f4dc5a' },
  { id: 'moss', code: 'G-03', name: 'Moss', hex: '#5f7a3a' },
  { id: 'mint', code: 'G-07', name: 'Mint', hex: '#8fd6b0' },
  { id: 'teal', code: 'B-02', name: 'Teal', hex: '#1f8a8c' },
  { id: 'sky', code: 'B-05', name: 'Sky', hex: '#6cb6e8' },
  { id: 'navy', code: 'B-09', name: 'Navy', hex: '#1f2f5c' },
  { id: 'violet', code: 'P-04', name: 'Violet', hex: '#7a5cc2' },
  { id: 'rose', code: 'P-07', name: 'Rose', hex: '#e58fb1' },
  { id: 'cocoa', code: 'W-06', name: 'Cocoa', hex: '#6b4a35' },
];

/** A fixed palette made up for this demo. */
export class DemoPalette implements PaletteSource {
  private readonly store = new ValueStore<PaletteState>({
    colors: [],
    loading: false,
    error: null,
    contextLabel: 'Demo palette',
    hasContext: true,
  });
  readonly state = this.store;

  load(): void {
    if (this.store.value.colors.length > 0) return;
    this.store.set({ ...this.store.value, colors: DEMO_COLORS });
  }
}

/** One of the site's own environment images, offered to the preview sphere as a second look. */
export const DEMO_PREVIEW_ENVIRONMENTS: readonly PreviewEnvironment[] = [
  { key: 'outdoor', label: 'Outdoor', url: 'hdri/venice_sunset_1k.hdr' },
];

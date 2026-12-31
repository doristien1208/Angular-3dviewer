import { Component, NgZone, computed, inject, signal, type OnDestroy } from '@angular/core';
import type { PartAssignment } from '@mki-ng/m3d/data';
import {
  FEATURE_MATERIAL,
  MaterialEngine,
  MessageCenter,
  PanelStateStore,
  SelectionStore,
  environmentSourceFromBaseUrl,
  type EnvironmentError,
  type MaterialLoadingState,
  type ModelLoadedInfo,
  type ModelLoadError,
  type ModelSource,
  type SelectionChange,
} from '@mki-ng/m3d/engine';
import { M3dMaterialEditorComponent, M3dMessagesComponent } from '@mki-ng/m3d/material-editor';
import { M3dToolbarComponent } from '@mki-ng/m3d/toolbar';
import { M3dViewerComponent } from '@mki-ng/m3d/viewer';
import { DEMO_PREVIEW_ENVIRONMENTS, DemoPalette, MemoryMaterialStorage } from './demo-sources';
import { createSampleMaterials, type SampleMaterial } from './sample-materials';
import { createSampleModel } from './sample-model';

@Component({
  selector: 'demo-root',
  imports: [M3dMaterialEditorComponent, M3dMessagesComponent, M3dToolbarComponent, M3dViewerComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent implements OnDestroy {
  private readonly zone = inject(NgZone);

  readonly model = signal<ModelSource | null>(null);
  readonly status = signal('');
  readonly error = signal<string | null>(null);
  readonly picked = signal('');

  /** Environment images are static files of this site, fetched when a preset is first chosen. */
  readonly environmentSource = environmentSourceFromBaseUrl('hdri');

  /** Selection and panel state, shared with the viewer. */
  readonly selection = new SelectionStore();
  readonly panels = new PanelStateStore();

  /**
   * Turns material records into materials on the parts. It lives outside the viewer, so what was
   * assigned survives the viewer being rebuilt.
   */
  readonly materials = new MaterialEngine();
  readonly sampleMaterials: readonly SampleMaterial[] = createSampleMaterials();

  /** Messages and questions of the viewer and the editor all go through this one place. */
  readonly messages = new MessageCenter();
  /** What the material editor needs from a host, all of it kept in memory. */
  readonly storage = new MemoryMaterialStorage();
  readonly palette = new DemoPalette();
  readonly previewEnvironments = DEMO_PREVIEW_ENVIRONMENTS;

  private readonly partKeys = signal<readonly string[]>([]);
  private readonly selectedKeys = signal<readonly string[]>([]);
  private readonly assignedKeys = signal<ReadonlySet<string>>(new Set());
  readonly materialLoading = signal<MaterialLoadingState>(this.materials.loadingState.value);
  readonly failedTextures = signal(0);

  /** The parts the material buttons act on: the selection, or every part when nothing is selected. */
  readonly targets = computed(() => (this.selectedKeys().length > 0 ? this.selectedKeys() : this.partKeys()));
  readonly targetLabel = computed(() => {
    const count = this.selectedKeys().length;
    return count === 0 ? 'all parts' : count === 1 ? (this.selectedKeys()[0] as string) : `${count} selected parts`;
  });
  readonly canRemove = computed(() => this.targets().some((key) => this.assignedKeys().has(key)));

  private readonly unsubscribe: (() => void)[];

  constructor() {
    // Part picking belongs to the material feature, so the demo runs with that feature on.
    this.panels.expand(FEATURE_MATERIAL);
    this.materials.setInteraction(this.messages);
    // The engine reports from animation frames and downloads; signals are set inside the zone.
    this.unsubscribe = [
      this.materials.loadingState.subscribe((state) => this.zone.run(() => this.materialLoading.set(state))),
      this.materials.failedTextures.subscribe((failures) => this.zone.run(() => this.failedTextures.set(failures.length))),
      this.materials.snapshots.subscribe((snapshots) =>
        this.zone.run(() => this.assignedKeys.set(new Set(snapshots.map((snapshot) => snapshot.partKey)))),
      ),
    ];
  }

  ngOnDestroy(): void {
    for (const stop of this.unsubscribe) stop();
  }

  onFileSelected(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.error.set(null);
    this.forgetMaterials();
    this.model.set(file);
  }

  loadSample(): void {
    this.error.set(null);
    this.forgetMaterials();
    // The viewer takes ownership of the object, so every load gets a fresh one.
    this.model.set({ src: createSampleModel(), unitCm: 1 });
  }

  clear(): void {
    this.error.set(null);
    this.status.set('');
    this.forgetMaterials();
    this.model.set(null);
  }

  /** Gives the target parts a sample material. Each part gets an assignment of its own. */
  async applyMaterial(sample: SampleMaterial): Promise<void> {
    if (!(await this.leaveEditor())) return;
    const assignments: PartAssignment[] = this.targets().map((partKey) => ({
      partKey,
      recordId: this.materials.getSnapshot(partKey)?.recordId ?? '',
      record: sample.record,
    }));
    await this.materials.applyRecords(assignments);
    await this.storage.save(assignments.map((item) => this.materials.getSnapshot(item.partKey) ?? item));
  }

  /** Puts the target parts back to the material they came with. */
  async removeMaterial(): Promise<void> {
    if (!(await this.leaveEditor())) return;
    for (const partKey of this.targets()) {
      this.materials.removePartMaterial(partKey);
      await this.storage.remove(partKey);
    }
  }

  /**
   * The buttons above the view change materials behind the editor's back, so an edit in
   * progress is left first: the editor asks about unsaved changes, then its panel closes. The
   * selection stays, and a click on the part opens the panel again.
   */
  private async leaveEditor(): Promise<boolean> {
    if (!this.panels.state.materialPanelVisible) return true;
    if (!(await this.materials.confirmLeave())) return false;
    this.panels.hideMaterialPanel();
    return true;
  }

  /** Assignments belong to one model; another model starts without any. */
  private forgetMaterials(): void {
    this.storage.clear();
    this.materials.clearAll();
    this.partKeys.set([]);
    this.selectedKeys.set([]);
  }

  onLoad(info: ModelLoadedInfo): void {
    this.partKeys.set(info.partKeys);
    const parts = info.partKeys.length;
    this.status.set(
      `${parts} ${parts === 1 ? 'part' : 'parts'} · 1 model unit = ${info.unitCm} cm · scale × ${info.scaleFactor.toPrecision(3)}`,
    );
  }

  onError(error: ModelLoadError): void {
    this.error.set(error.message);
  }

  onEnvironmentError(error: EnvironmentError): void {
    this.error.set(`Could not load the "${error.key}" environment.`);
  }

  onSelection(change: SelectionChange): void {
    this.selectedKeys.set(change.selectedKeys);
    const others = change.selectedKeys.filter((key) => key !== change.activeKey);
    this.picked.set(
      change.activeKey === null ? '' : `Selected: ${change.activeKey}${others.length ? `, ${others.join(', ')}` : ''}`,
    );
  }
}

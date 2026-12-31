# Angular-3dviewer

An angular 3D viewer tool. Features include model previewing, color swapping, and material changes. I developed and optimized this viewer in collaboration with IMTDGo. Throughout our previous platform projects, we focused on maximizing visual fidelity while simultaneously minimizing performance demands. Feel free to try it out on GitHub Pages or share your feedback!

> **Status:** early development. Everything below describes what is in this repository today.

## What is here today

### Model viewing

The `m3d-viewer` component shows one 3D model in a canvas that fills its container.

- **Formats:** GLB, glTF, FBX and OBJ. Each loader is downloaded the first time its format is used.
- **Sources:** a URL, a `File` or `Blob`, an `ArrayBuffer`, or a three.js object you built yourself. The format comes from the file name, or from the first bytes when there is no name.
- **Camera:** orbit, pan and zoom with damping, six view presets, and a reset to the pose of the last load.
- **Fit to view:** every model is scaled and centered so that it fits, whatever its size. This can be turned off.
- **Real-world size:** the viewer tracks how many centimeters one model unit is. glTF counts as meters, FBX and OBJ as centimeters, and a load can state its own unit.
- **Parts:** every mesh gets a unique part key, also when names repeat or are missing.
- **Picking:** hover and click parts. A plain click makes a part the active one, Shift-click adds a part to the selection, Ctrl-click or Cmd-click removes one. A drag that orbits the camera never selects.
- **Outline:** the active part, the other selected parts and the hovered part each get an outline in their own color, also where other parts cover them.
- **Hide unselected:** one switch hides every part outside the selection.
- **Shared selection:** selection lives in a small store that your own panels can read and write; the view follows it.
- **Materials:** the materials that come with the model are kept, and each part can be given a material of your own. See [Materials](#materials) below. Non-standard materials of a model are converted to a standard PBR material.
- **Lighting:** four looks to choose from (standard studio, dark studio, dramatic, clean white). Each one sets the lights, the ground, the shadows, the exposure and the tone curve together.
- **Environments:** a studio that is generated in code and needs no image file, plus presets that light the scene from an HDR image and show it as the background.
- **Ground and shadows:** a paper backdrop that fades out, one shadow-casting key light, and a soft contact shadow under the model. With an image environment the ground shows only the shadows.
- **Tone mapping:** AgX, ACES, neutral, Cineon or linear, with exposure, applied once at the end together with anti-aliasing.
- **Loading:** download progress, typed errors, and safe replacement. A new source aborts the load in progress, and the model on screen stays until the new one is ready.
- **Rendering on demand:** a still scene draws nothing, and a hidden tab stops the loop.
- **Robustness:** a lost graphics context is picked up again when the browser restores it, and a device without half-float render targets falls back to direct drawing.
- **Layout:** the canvas follows the size of its container.
- **No backend:** the host page supplies the model. The viewer opens no dialog and calls no server on its own.

### Toolbar

The `m3d-toolbar` component is a bar of seven tools at the bottom of the window.

- **Tools:** reset the view, show or hide the grid, hide the unselected parts, pick a view preset, camera settings, pick an environment, pick a light set.
- **Stateless:** the toolbar shows what its inputs say and reports what the user asked for. It does not talk to the viewer itself, so it also works with your own state.
- **Menus:** open above their button, one at a time, and shift sideways where they would leave the window. A click elsewhere closes the menu and still does what it would have done without one: pick a part, orbit the view, open another menu.
- **Camera panel:** focal length, sensor fit and sensor size change the field of view as you drag. The depth-of-field fields are stored with the camera settings.
- **Keyboard:** arrow keys, Home and End move through a menu, Enter or Space picks, Escape closes and returns to the button.
- **Tooltips:** every tool has one, on hover and on keyboard focus.
- **Narrow windows:** the bar never gets wider than the window; it scrolls sideways instead of squeezing its tools.

### Materials

The `MaterialEngine` turns material records, which are plain data, into physically based materials on the parts of the model.

- **Per part:** every part gets a material of its own, also when two parts use the same record. Removing a record puts back the material the part came with.
- **Channels:** base color, normal, roughness, metalness, ambient occlusion, height, opacity, transmission, index of refraction, sheen, clearcoat and anisotropy. Each one is a number, a color, a texture, or a number and a texture together.
- **Tinting:** a base color texture is shown as it is, or, when the record says so, turned into grayscale and colored with the base color. Uneven lighting in the photo is evened out first, so one texture serves every colorway.
- **Glass and fading:** an index of refraction above 1 makes a part refract what is behind it; otherwise opacity fades it. Opacity can come from a texture, for example for perforations.
- **Real lengths:** height and glass thickness are given in centimeters and converted with the unit of the model and the scale of the part.
- **Texture placement:** offset, repeat and rotation, shared by all textures of a record.
- **Textures from anywhere:** a URL, a data URL, a `File` or `Blob`, an image, canvas or bitmap in memory, a function that produces one of these, or a key that your own code resolves.
- **Shared textures:** an image is downloaded and uploaded once however many parts use it, and freed when the last one lets go.
- **Stays responsive:** a part shows its colors and numbers at once and its textures as they arrive. Parts are done a few per frame and downloads a few at a time.
- **Progress and failures:** the engine reports whether materials are still loading, how far the textures are, and which textures failed. A failed texture leaves its part usable.
- **Outlives the view:** what was assigned is kept when the viewer is destroyed, and shown again on the next model with the same parts.
- **Brushed surfaces:** parts with anisotropy get tangents that run around the vertical axis, and lose them again when they no longer need them.

### Material editor

The `m3d-material-editor` component is a panel for the material of the part the user clicked.

- **Live preview:** every change shows at once on a preview sphere in the panel and, a frame later, on the part in the view. Nothing is stored until the user applies it; closing the panel puts the part back as it was.
- **Channels:** base color with a color picker, and sliders with number boxes for normal strength, roughness, metalness, ambient occlusion, height, opacity, translucency and index of refraction. Sheen, clear coat and anisotropy sit in a section of their own.
- **Textures:** each of the eight texture channels takes a PNG, JPEG or WebP file, shows a thumbnail and where the texture came from, and can be replaced or removed. Files that are too large or of another type are refused with a message.
- **Tinting and palettes:** a switch colors a base color texture with the base color. When your code provides a palette, a searchable list of its colors appears under the color picker.
- **Glass mode:** above an index of refraction of 1.001 the opacity slider becomes a transparency slider and says so.
- **Placement:** offset, repeat and rotation of the textures, with an optional link between the two repeat counts.
- **Real size:** when the size of the part and of one texture tile are known, one button sets the repeat counts so that the texture shows at its real size. The tile size is read from the print resolution of an uploaded base color file, or typed in.
- **Apply to several parts:** the material goes to the edited part, to every selected part, or to every part of the same group. The repeat counts are worked out again for each part. Applying to several parts asks first.
- **Unsaved changes:** the panel marks them, asks before it closes or before another part is edited, and asks the browser to warn before the page is left.
- **Reset:** one button goes back to what was applied last.
- **Storage is yours:** the panel hands applied materials to a storage object you provide. Without one, materials are kept in memory.
- **Read-only mode:** the panel shows a material without letting it change.
- **Messages:** short messages and confirmation dialogs come from a small `m3d-messages` component, or from your own.
- **Your wording:** every text of the panel can be replaced.

### Plain TypeScript utilities

`@mki-ng/m3d/data` and `@mki-ng/m3d/seamless` have no DOM, three.js or Angular dependency.

- `data` holds a serializable material record (layers, channels, UV settings) and the functions around it: `normalizeRecord` repairs a record and reports every fix, and there are helpers for colors, UV transforms, repeat counts from physical sizes, and reading the DPI of PNG and JPEG files.
- `seamless` works on pixel buffers: `delight` evens out the lighting of a photographed texture, and `toGrayscale` turns a texture into the grayscale that tinting uses.

## Requirements

- Angular 19.2
- Angular CDK 19.2, only for the toolbar
- three.js 0.174.0, pinned to that exact version
- three-mesh-bvh 0.9.9
- Node.js 20.11 or later, or 22, for development

## Run the demo

```bash
git clone https://github.com/doristien1208/Angular-3dviewer.git
cd Angular-3dviewer
npm install
npm start
```

Open `http://localhost:4200`, then open a model file from your computer or load the built-in sample model. The toolbar at the bottom switches the view, the camera, the environment and the lighting.

Once a model is loaded, a row of sample materials appears: lacquer, a tinted weave, a checker, brushed steel, glass and a perforated sheet. A click gives the material to the selected parts, or to every part when nothing is selected. Their textures are drawn in code, so the demo ships no image for them.

Click a part to open the material panel on the right. Change its channels, upload textures, pick a color from the made-up palette of the demo, and apply. Shift-click more parts first to apply to all of them. The demo keeps applied materials in memory, so a reload starts over.

The environment images of the demo are in `projects/demo/public/hdri`. They come from Poly Haven under CC0; [ASSETS.md](ASSETS.md) lists every file with its source.

## Use the component

The package is not on npm yet. Build it with `npm run build:lib`; the result is in `dist/mki-ng/m3d`.

```ts
import { Component, signal } from '@angular/core';
import type { ModelLoadedInfo, ModelLoadError, ModelSource } from '@mki-ng/m3d/engine';
import { M3dViewerComponent } from '@mki-ng/m3d/viewer';

@Component({
  selector: 'app-root',
  imports: [M3dViewerComponent],
  template: `
    <div style="height: 480px">
      <m3d-viewer
        [model]="model()"
        (modelRequest)="askForFile()"
        (modelLoad)="onLoad($event)"
        (modelError)="onError($event)"
      />
    </div>
  `,
})
export class AppComponent {
  readonly model = signal<ModelSource | null>('models/chair.glb');

  askForFile(): void {
    // Open your own file picker, then call this.model.set(file).
  }

  onLoad(info: ModelLoadedInfo): void {
    console.log(info.partKeys, info.unitCm);
  }

  onError(error: ModelLoadError): void {
    console.warn(error.kind, error.message);
  }
}
```

The viewer takes the size of its container, so give the container a height.

### Model sources

| Value | Notes |
| --- | --- |
| `string` | A URL. Files the model refers to are fetched relative to it. |
| `File`, `Blob`, `ArrayBuffer`, `Uint8Array` | The model must be self-contained. |
| three.js `Object3D` | Used as it is. The viewer takes ownership and disposes it. |
| `{ src, format?, fileName?, unitCm? }` | Any of the above plus an explicit format or length unit. |
| `null` | Clears the model. |

### Inputs

| Input | Purpose |
| --- | --- |
| `model` | The model to show. |
| `unitCm` | Centimeters per model unit for the next load. |
| `config` | Settings, read once when the view is created. See below. |
| `loaders` | A loader registry, to add or replace formats. |
| `selection` | A `SelectionStore` to share with your panels. The viewer creates its own when absent. |
| `panels` | A `PanelStateStore` to share with your page. The viewer creates its own when absent. |
| `hooks` | Callbacks: `confirmLeaveEdit` is asked before the active part changes, `notify` receives messages for the user. |
| `environment` | Key of the environment preset, for example `'studio'` or `'sunset'`. |
| `lightGroup` | Key of the light group: `'studio-standard'`, `'studio-dark'`, `'dramatic'` or `'clean-white'`. |
| `environmentSource` | Where environment images come from, read once. See [Lighting and environments](#lighting-and-environments). |
| `materialEngine` | A `MaterialEngine` that gives parts their materials, read once. See [Give parts a material](#give-parts-a-material). |
| `emptyTitle`, `emptyDescription`, `emptyActionLabel` | Texts shown while there is no model. |

### Outputs

| Output | Payload |
| --- | --- |
| `modelRequest` | None. The user pressed the button of the empty state. |
| `modelLoad` | `{ partKeys, unitCm, scaleFactor, millimetersPerUnit }` |
| `modelProgress` | `{ loaded, total }` in bytes; `total` is `null` when unknown. |
| `modelError` | A `ModelLoadError` whose `kind` is `'unsupported-format'`, `'download'` or `'parse'`. |
| `selectionChange` | `{ activeKey, selectedKeys }`: what the view shows as selected. |
| `hiddenPartsChange` | Keys of the parts that are not shown. |
| `notice` | A message for the user, for example that a part switch has to wait. |
| `lightingChange` | `{ environment, lightGroup, environmentLoading, degraded }` |
| `environmentError` | `{ key, error }`: the image of an environment could not be loaded. The earlier environment stays. |

### Methods and state

Get the component with a template reference or `viewChild`.

| Member | Purpose |
| --- | --- |
| `state()` | A signal with `hasModel`, `loading`, `progress`, `gridVisible`, `hideUnselected`, `cameraSettings`, `worldCenterDepth`, `unitCm`, `scaleFactor` and `millimetersPerUnit`. |
| `resetView()` | Returns to the pose of the last load. |
| `setViewPreset(name)` | `'top'`, `'bottom'`, `'left'`, `'right'`, `'front'` or `'back'`. |
| `toggleGrid()` | Shows or hides the grid. |
| `toggleHideUnselected()`, `setHideUnselected(on)` | Hides or shows the parts outside the selection. |
| `refreshPartFlags()` | Asks `partInteractiveCheck` again, after the data behind it changed. |
| `updateCameraSettings(patch)` | Changes focal length, sensor size or sensor fit, and stores the depth-of-field settings. |
| `setLoading(loading, progress?)` | Shows progress before you have a model to hand over. |
| `requestRender()` | Asks for a redraw after you changed the scene yourself. |
| `lighting()` | A signal with the environment and light group in use, whether an image is loading, and whether post-processing is unavailable. |
| `environments()`, `lightGroups()` | What a menu can offer: key, label and category or description. |
| `selectEnvironment(key)`, `selectLightGroup(key)` | Switch. Both return a promise that resolves to whether the choice is now in use. |
| `core` | The framework-free viewer behind the component, with `scene`, `camera`, `lighting`, `partKeys`, `getPart(key)`, `selection`, `panels`, `hoverPartKey` and `hiddenPartKeys`. |

### Settings

Pass any subset as `[config]`.

| Setting | Default | Purpose |
| --- | --- | --- |
| `normalizeModel` | `true` | Scale and center every model to fit the view. |
| `normalizedRadius` | `6` | Bounding-sphere radius of a fitted model, in world units. |
| `keepModelMaterials` | `true` | Keep the materials that come with the model. |
| `formatUnitCm` | `{}` | Centimeters per model unit by format, for example `{ obj: 100 }`. |
| `gridShownInitially` | `true` | Whether the grid starts visible. |
| `canvasBackground` | `0x1e1e1e` | Background color of the scene when the studio lighting is switched off. With it, the light group sets the background. |
| `orbitDampingFactor` | `0.25` | Damping of the orbit controls. |
| `partKeyResolver` | none | A function that derives a part key from a part name. |
| `partInteractiveCheck` | none | A function that says, by part key, whether a part can be clicked. Every part can when absent. |
| `hideUnselectedInitially` | `false` | Whether hiding unselected parts starts switched on. |
| `outlineColors` | white, dark orange, bright orange | Color and opacity of the hover, selected and active outlines. |
| `outlineWidthPx` | `2` | Outline width in CSS pixels. |
| `hoverThrottleMs` | `80` | Least time between two hover tests. |
| `clickMoveThresholdPx` | `10` | A press that moves less than this before release is a click. |

### Select parts

Picking follows the feature that is running. Nothing is selectable until a feature is switched on, so a page that only shows a model stays click-free.

```ts
import { FEATURE_MATERIAL, PanelStateStore, SelectionStore } from '@mki-ng/m3d/engine';

readonly selection = new SelectionStore();
readonly panels = new PanelStateStore();

constructor() {
  // Multi-selection with one active part.
  this.panels.expand(FEATURE_MATERIAL);
  this.selection.subscribe((state) => console.log(state.activeKey, [...state.selectedKeys]));
}
```

```html
<m3d-viewer [model]="model()" [selection]="selection" [panels]="panels" (selectionChange)="onSelection($event)" />
```

| Feature | Click on a part | Click on nothing |
| --- | --- | --- |
| `FEATURE_MATERIAL` | Makes it the active part. Shift adds, Ctrl or Cmd removes. | Clears the selection. |
| `FEATURE_PART_INFO` | Selects that one part. | Keeps the selection. |

Your own part list can drive the same store: `selection.select(key)`, `selection.add(key)`, `selection.remove(key)` and `selection.clearMaterial()`. The outline in the view follows.

### Lighting and environments

The viewer lights the scene on its own: the generated studio with the standard look. A light group changes the look and keeps the environment; an environment changes where the light comes from and keeps the look.

```html
<m3d-viewer
  #viewer
  [model]="model()"
  [environmentSource]="environmentSource"
  environment="sunset"
  lightGroup="dramatic"
  (environmentError)="onEnvironmentError($event)"
/>

<select #menu (change)="viewer.selectEnvironment(menu.value)">
  @for (option of viewer.environments(); track option.key) {
    <option [value]="option.key" [selected]="option.key === viewer.lighting()?.environment">{{ option.label }}</option>
  }
</select>
```

```ts
import { environmentSourceFromBaseUrl } from '@mki-ng/m3d/engine';

// Each preset names a file; this looks for it below one address.
readonly environmentSource = environmentSourceFromBaseUrl('assets/hdri');
```

The package ships no images. The built-in presets expect these Radiance `.hdr` files, which you host yourself:

| Key | File |
| --- | --- |
| `studio` | None. Generated in code. |
| `photo-studio` | `monochrome_studio_02_1k.hdr` |
| `sunset` | `venice_sunset_1k.hdr` |
| `forest-sunrise` | `spruit_sunrise_1k.hdr` |
| `overcast` | `pedestrian_overpass_1k.hdr` |
| `sunny` | `quarry_01_1k.hdr` |
| `beach-sunrise` | `blouberg_sunrise_2_1k.hdr` |
| `night` | `moonless_golf_1k.hdr` |

Without an environment source only `studio` is offered. An image is downloaded the first time its preset is chosen and kept for later switches. While it downloads the picture stays as it was; lights, ground and environment then switch together. When the download fails, `environmentError` fires and the earlier environment stays in use.

An environment source is a function `(key, preset) => string | Blob | ArrayBuffer | null`, so images can also come from memory. To use your own presets or looks, provide `M3D_VIEWER_OPTIONS` with `lightingOptions: { environments, lightGroups }`; `DEFAULT_ENVIRONMENT_PRESETS` and `DEFAULT_LIGHT_GROUPS` show the shape.

Single values can be changed without switching the look:

```ts
import { StudioLighting } from '@mki-ng/m3d/engine';

const lighting = this.viewer().core?.lighting;
if (lighting instanceof StudioLighting) {
  lighting.updateSettings((settings) => {
    settings.tone.exposure = 1.3;
    settings.rig.shadow.strength = 0.5;
    // Draw at up to twice the CSS resolution on high-density screens.
    settings.quality.tier = 'high';
  });
}
```

### Toolbar

`m3d-toolbar` and `m3d-viewer` do not know each other. Your template connects them:

```ts
import { M3dToolbarComponent } from '@mki-ng/m3d/toolbar';
import { M3dViewerComponent } from '@mki-ng/m3d/viewer';

// In the component: imports: [M3dViewerComponent, M3dToolbarComponent]
```

```html
<div style="height: 480px">
  <m3d-viewer #viewer [model]="model()" [environmentSource]="environmentSource" />
</div>

<m3d-toolbar
  [disabled]="!viewer.state().hasModel"
  [gridVisible]="viewer.state().gridVisible"
  [hideUnselected]="viewer.state().hideUnselected"
  [environment]="viewer.lighting()?.environment"
  [lightGroup]="viewer.lighting()?.lightGroup"
  [cameraSettings]="viewer.state().cameraSettings"
  [worldCenterDepth]="viewer.state().worldCenterDepth"
  [millimetersPerUnit]="viewer.state().millimetersPerUnit"
  [environments]="viewer.environments()"
  [lightGroups]="viewer.lightGroups()"
  (resetView)="viewer.resetView()"
  (gridToggle)="viewer.toggleGrid()"
  (hideUnselectedToggle)="viewer.toggleHideUnselected()"
  (viewPresetSelect)="viewer.setViewPreset($event)"
  (environmentSelect)="viewer.selectEnvironment($event)"
  (lightGroupSelect)="viewer.selectLightGroup($event)"
  (cameraSettingsChange)="viewer.updateCameraSettings($event)"
/>
```

The toolbar needs `@angular/cdk` for its menus. It places itself at the bottom center of the window, so it can sit anywhere in your template.

| Input | Default | Purpose |
| --- | --- | --- |
| `gridVisible` | `true` | Whether the grid is shown. Decides the icon of the grid tool. |
| `hideUnselected` | `false` | Whether unselected parts are hidden. Decides the icon of that tool. |
| `environment` | `'studio'` | Key of the environment in use; it is marked in the menu. |
| `lightGroup` | `'studio-standard'` | Key of the light set in use; it is marked in the menu. |
| `cameraSettings` | `null` | What the camera panel shows. The panel does not open while this is `null`. |
| `worldCenterDepth` | `0` | Distance from the camera to the world origin, shown as the focus distance while the camera focuses on the subject. |
| `millimetersPerUnit` | `null` | Millimeters per world unit, to show the focus distance in meters. 25 is used when absent. |
| `disabled` | `false` | Switches all seven tools off and closes an open menu. |
| `environments` | built-in list | Options of the environment menu: `{ key, label, category }`. |
| `lightGroups` | built-in list | Options of the light set menu: `{ key, label, description }`. |
| `labels` | English | Any subset of the texts, to translate or reword them. `DEFAULT_TOOLBAR_LABELS` lists the keys. |
| `config` | see `DEFAULT_TOOLBAR_CONFIG` | Gap between a menu and its button, its margin to the edge of the window, and the limits of the focus distance field. |

| Output | Payload |
| --- | --- |
| `resetView`, `gridToggle`, `hideUnselectedToggle` | None. The toolbar does not flip anything itself; feed the new state back through the inputs. |
| `viewPresetSelect` | `'top'`, `'bottom'`, `'left'`, `'right'`, `'front'` or `'back'`. |
| `environmentSelect`, `lightGroupSelect` | The key of the chosen option, also when it is the one in use. |
| `cameraSettingsChange` | A patch with the one field that changed, for example `{ focalLengthMm: 50 }` or `{ dof: { enabled: true } }`. Sliders report while they move; number boxes on Enter or when they lose focus. |

`openOverlay()` is a signal that tells which menu is open, and `closeOverlay()` closes it.

### Give parts a material

Create one `MaterialEngine`, hand it to the viewer, and give it records:

```ts
import { createBlankLayer, type MaterialRecord } from '@mki-ng/m3d/data';
import { MaterialEngine } from '@mki-ng/m3d/engine';

const materials = new MaterialEngine();

const leather: MaterialRecord = {
  version: 1,
  layers: [
    {
      ...createBlankLayer('base'),
      channels: {
        baseColor: { color: '#7a4a2b', texture: 'textures/leather-color.jpg' },
        normal: { value: 1, texture: 'textures/leather-normal.jpg' },
        roughness: { value: 0.7 },
      },
    },
  ],
};

// Resolves when every part has its material. Textures keep arriving after that.
const result = await materials.applyRecords([{ partKey: 'Seat', recordId: 'leather', record: leather }]);
console.log(result.applied, result.skipped, result.failed);

await materials.whenIdle(); // every texture arrived or failed
materials.removePartMaterial('Seat'); // back to the material the model came with
```

```html
<m3d-viewer [model]="model" [materialEngine]="materials" />
```

Part keys are the ones the viewer reports in `modelLoad`. A record for a part the model does not have is skipped and listed in `skipped`.

**Records are data.** A record can be stored as JSON and applied again later. `normalizeRecord` from `@mki-ng/m3d/data` repairs a record that comes from outside. A texture in a record is one of these:

| Texture | Example |
| --- | --- |
| A URL or data URL | `'textures/oak.jpg'` |
| A key that your code resolves | `{ key: 'oak-color' }`, with a `textureSource` given to the engine |
| An object in memory | a `File`, `Blob`, image, canvas or `ImageBitmap` |
| A function | `() => fetchTheImage()`, called when the texture is first needed |

Textures are requested in cross-origin mode, because tinting has to read their pixels. An image on another origin therefore needs CORS headers, or it does not load.

**Channels of a layer:**

| Channel | Value | Texture |
| --- | --- | --- |
| `baseColor` | `color`, a hex string | yes |
| `normal` | strength | yes |
| `roughness`, `metalness` | 0 to 1 | yes |
| `occlusion` | strength | yes |
| `height` | displacement in centimeters | yes |
| `opacity` | 0 to 1 | yes |
| `transmission` | 0 to 1 | yes |
| `ior` | 1 to 2.333; above 1.001 the part refracts | no |
| `sheen` (with a `color`), `sheenRoughness` | 0 to 1 | no |
| `clearcoat`, `clearcoatRoughness` | 0 to 1 | no |
| `anisotropy`, `anisotropyRotation` | 0 to 1; the rotation is in turns | no |

A channel with a texture multiplies the texture by its value, so a value of 0 hides the texture. Set `grayscaleTint: true` on the layer to color a base color texture with `baseColor.color`. The layer's `uv` holds offset, repeat and rotation in degrees.

**What the engine reports:**

```ts
materials.loadingState.subscribe(({ loading, progress }) => showSpinner(loading, progress));
materials.failedTextures.subscribe((failures) => console.table(failures));
materials.snapshots.subscribe((assignments) => save(assignments));
```

Each of the three also has a `value` to read at any time. `progress` is a whole percent, or `null` when no textures are expected. The engine calls these from animation frames and downloads; in an Angular component, set your signals inside `NgZone.run`.

**Saved assignments.** `loadAssignments(list)` takes everything that was saved for a model and replaces what the engine holds. It may be called before or after the model is loaded. Pass `{ requestedAt }` with the time the list was requested, and a material the user applied in the meantime is not overwritten by the older list. Use `externalLoadStarted()` and `externalLoadEnded()` around your own request so that `loadingState` covers it.

**Options** of `new MaterialEngine({ ... })`:

| Option | Purpose |
| --- | --- |
| `textureSource` | Resolves `{ key }` references to an image, a file or a URL. Set `expires: true` on it when its URLs stop working after a while; a failed download is then resolved once more. |
| `textureKey` | Gives a texture reference a cache key of your choosing. |
| `resolvePartKey` | Finds the part of a saved assignment that has no part key. |
| `log` | Receives every skipped, dropped or degraded step. Defaults to the console. |
| `config.readOnly` | Refuses every change. |
| `config.textureConcurrency` | Downloads under way at one time, 4 by default. |
| `config.partsPerFrame` | Parts that get their material in one frame, 3 by default. |
| `config.textureCrossOrigin` | Cross-origin mode of texture downloads, `'anonymous'` by default. |

The engine does not belong to the viewer. One engine can serve a viewer that is destroyed and created again: the next model with the same part keys gets its materials back without any call from you. `clearAll()` forgets everything, for example when another product is opened.

### Edit materials

Create one selection store and one panel state, and give them to the viewer and to the editor together with the engine. The editor shows itself when a part is clicked and hides again when the user applies or cancels.

```ts
import { Component } from '@angular/core';
import type { MaterialStorage, PartAssignment } from '@mki-ng/m3d/data';
import { FEATURE_MATERIAL, MaterialEngine, MessageCenter, PanelStateStore, SelectionStore } from '@mki-ng/m3d/engine';
import { M3dMaterialEditorComponent, M3dMessagesComponent } from '@mki-ng/m3d/material-editor';
import { M3dViewerComponent } from '@mki-ng/m3d/viewer';

@Component({
  imports: [M3dViewerComponent, M3dMaterialEditorComponent, M3dMessagesComponent],
  template: `
    <m3d-viewer [model]="model" [materialEngine]="materials" [selection]="selection" [panels]="panels" />
    <m3d-material-editor
      [engine]="materials"
      [selection]="selection"
      [panels]="panels"
      [storage]="storage"
      (materialApply)="onApplied($event)"
    />
    <m3d-messages [center]="messages" />
  `,
})
export class ProductPage {
  model = 'models/chair.glb';
  readonly materials = new MaterialEngine();
  readonly selection = new SelectionStore();
  readonly panels = new PanelStateStore();
  readonly messages = new MessageCenter();
  storage: MaterialStorage | null = null; // your own; without one, materials stay in memory

  constructor() {
    // Clicks in the view select parts for material editing.
    this.panels.expand(FEATURE_MATERIAL);
    // Messages and questions of the editor go to the built-in component.
    this.materials.setInteraction(this.messages);
  }

  onApplied(assignment: PartAssignment): void {
    console.log(assignment.partKey, assignment.record);
  }
}
```

| Input | Type | Purpose |
| --- | --- | --- |
| `engine` | `MaterialEngine` | The engine that the viewer uses. Required. |
| `selection` | `SelectionStore` | The selection of the viewer. The active part is the one being edited. Required. |
| `panels` | `PanelStateStore` | Says whether the panel is visible. Required. |
| `storage` | `MaterialStorage` | Where applied materials are saved. Without it they stay in memory. |
| `loadMaterial` | `(partKey) => Promise<PartAssignment \| null>` | Asked for the material of a part that the engine holds none for. |
| `readOnly` | `boolean` | Shows materials without letting them change. |
| `paletteSource` | `PaletteSource` | Colors for the palette list. Without it only the color picker is shown. |
| `previewEnvironments` | `PreviewEnvironment[]` | Extra environments for the preview sphere, each a key, a label and the URL of an equirectangular `.hdr` image. |
| `labels` | `EditorLabelOverrides` | Replaces any text of the panel. |
| `config` | `Partial<EditorConfig>` | Limits for uploads (`textureMaxBytes`, 32 MB; `textureMaxDimension`, 8192 pixels), the accepted file types, and timing. |

| Output | Payload |
| --- | --- |
| `materialApply` | The `PartAssignment` of each part that got the material, after it was stored. |
| `previewChange` | `{ partKey, record }`, a moment after the last unsaved change. |
| `unsavedChange` | `true` when unsaved changes appear, `false` when they are gone. |

**Storage.** A `MaterialStorage` has three methods: `loadAll()`, `save(assignments)` and `remove(partKey)`. `save` returns the assignments as they were stored, and the editor continues with what comes back, so a record can get its id there and a file can become a URL. An uploaded texture is a `File` in the record until your storage turns it into something lasting.

**Part information.** `materials.setPartInfoSource((partKey) => ({ name, label, groupKey, surfaceSize }))` gives the panel a display name, a second line, the group a part belongs to, and the real size of the part's UV tile in centimeters. All of them are optional. Without a size the engine estimates one from the mesh.

**Messages.** `m3d-messages` draws what a `MessageCenter` holds. To use your own toasts and dialogs instead, pass any object with `notify(message)` and `ask(request)` to `materials.setInteraction(...)` and leave `m3d-messages` out. Without either, messages go to the console and questions are answered with "cancel".

**Leaving the page of your app.** `materials.confirmLeave()` resolves to `true` when nothing is unsaved or the user agreed to leave. Call it before you navigate away or switch what the page shows.

### Styling

The empty state reads these CSS variables: `--m3d-viewer-bg`, `--m3d-viewer-fg`, `--m3d-viewer-fg-muted`, `--m3d-viewer-accent`, `--m3d-viewer-accent-fg` and `--m3d-font-family`.

The toolbar reads variables that start with `--m3d-toolbar-`, among them `--m3d-toolbar-bg`, `--m3d-toolbar-fg`, `--m3d-toolbar-surface`, `--m3d-toolbar-selected-bg`, `--m3d-toolbar-info`, `--m3d-toolbar-bottom` and `--m3d-toolbar-layer`, plus `--m3d-tooltip-bg` and `--m3d-tooltip-fg`. Menus, the camera panel and tooltips are drawn in an overlay at the end of the page, outside the toolbar element, so set these variables on `:root` or `body`.

The material panel reads variables that start with `--m3d-editor-`, among them `--m3d-editor-bg`, `--m3d-editor-fg`, `--m3d-editor-accent`, `--m3d-editor-border`, `--m3d-editor-width` (24rem) and `--m3d-editor-preview-height` (192px). By default it is fixed to the right edge of the window, below a bar of `--m3d-editor-top-inset` (3.125rem). To keep it inside a box of your own, give that box `position: relative` and set `--m3d-editor-position: absolute`, `--m3d-editor-top-inset: 0px` and `--m3d-editor-height: 100%` on it. Messages and dialogs read variables that start with `--m3d-messages-`.

### More formats

```ts
import { createDefaultModelLoaders } from '@mki-ng/m3d/engine';
import { Mesh, MeshStandardMaterial } from 'three';

const loaders = createDefaultModelLoaders();
loaders.register(
  'stl',
  async (data) => {
    const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
    return new Mesh(new STLLoader().parse(data), new MeshStandardMaterial());
  },
  { unitCm: 0.1 },
);
```

Pass the registry as `[loaders]="loaders"`.

## Use the viewer without Angular

```ts
import { ViewerCore } from '@mki-ng/m3d/engine';

const viewer = new ViewerCore(document.querySelector<HTMLElement>('#stage')!);
viewer.on('loadComplete', (info) => console.log(info.partKeys));
viewer.init();
viewer.setModel('models/chair.glb');

// When the view goes away:
viewer.dispose();
```

To drive the lighting, create it yourself and hand it over:

```ts
import { StudioLighting, ViewerCore, environmentSourceFromBaseUrl } from '@mki-ng/m3d/engine';

const lighting = new StudioLighting({ environmentSource: environmentSourceFromBaseUrl('hdri') });
const viewer = new ViewerCore(document.querySelector<HTMLElement>('#stage')!, { lighting });
viewer.init();

lighting.subscribe((state) => console.log(state.environment, state.lightGroup));
await lighting.selectLightGroup('clean-white');
await lighting.selectEnvironment('sunset');
```

Pass `lighting: null` for a plain scene with two lights and no post-processing.

A `MaterialEngine` is handed over the same way:

```ts
import { MaterialEngine, ViewerCore } from '@mki-ng/m3d/engine';

const materials = new MaterialEngine();
const viewer = new ViewerCore(document.querySelector<HTMLElement>('#stage')!, { materialEngine: materials });
```

The parts of the engine can be used on their own as well: `buildMaterial(record)` returns a three.js material with its numbers set and the list of textures it still needs, `loadMaterialTextures` loads those, and `TextureCache` shares images between materials.

## Known limits

- Compressed glTF (Draco, KTX2, Meshopt) is not supported.
- There is no ambient occlusion, bloom, depth of field or progressive refinement yet, so shadows keep a narrow edge. The depth-of-field fields of the camera panel are stored but change nothing on screen.
- The default quality draws at the CSS resolution, also on high-density screens. Set `quality.tier` to `'high'` for up to twice that.
- Screenshots are not available yet.
- Animations, skeletons, and the cameras inside a model file are ignored. The outline follows a part's position, not skinning or morph targets.
- There is no part list and no material library yet; parts are selected by clicks in the view or by your own code.
- A material record is applied with its first layer only, and the material panel edits that layer. Further layers and masks are ignored.
- The material panel does not make textures seamless and does not derive one texture from another.
- A part that came with a material from the model file opens in the panel with blank values, not with the values of that material.
- Glass is drawn before everything that is see-through, so through glass you do not see the floor backdrop, the shadows on the floor, or other glass. Glass also casts a full shadow.
- A mesh that uses several materials is one part: a record replaces all of them.
- Height moves vertices, so it needs a mesh with enough of them, and it opens gaps along hard edges.

## Project layout

| Path | Contents |
| --- | --- |
| `projects/mki-ng/m3d/data` | `@mki-ng/m3d/data`: material data utilities, plain TypeScript. |
| `projects/mki-ng/m3d/seamless` | `@mki-ng/m3d/seamless`: texture pixel processing, plain TypeScript. |
| `projects/mki-ng/m3d/engine` | `@mki-ng/m3d/engine`: the viewer core, lighting and rendering, and the material engine, three.js only. |
| `projects/mki-ng/m3d/viewer` | `@mki-ng/m3d/viewer`: the viewer component. |
| `projects/mki-ng/m3d/toolbar` | `@mki-ng/m3d/toolbar`: the toolbar component. |
| `projects/mki-ng/m3d/material-editor` | `@mki-ng/m3d/material-editor`: the material panel and the messages component. |
| `projects/demo` | The demo application, with its environment images in `public/hdri`. |
| `ASSETS.md` | Source and license of every third-party file in the repository. |
| `scripts` | Checks run by the npm scripts below. |

## Development

| Command | What it does |
| --- | --- |
| `npm start` | Serves the demo at `http://localhost:4200`. |
| `npm test` | Runs the unit tests in headless Chrome with software WebGL. |
| `npm run check:pure` | Checks that each layer imports only what it may. |
| `npm run check:requirements` | Checks that every requirement id in `requirements.json` is named in a test title. |
| `npm run build` | Builds the library and the demo. |

Ids such as `VW-40` in test titles refer to the project's internal requirement list.

## Feedback

Questions, bug reports and ideas are welcome in the [issues](https://github.com/doristien1208/Angular-3dviewer/issues).

## License

[MIT](LICENSE)

import { BufferGeometry, Group, Raycaster, type Vector2 } from 'three';
import { FEATURE_MATERIAL, FEATURE_PART_INFO } from '../selection/panel-state';
import { SelectionStore } from '../selection/selection-store';
import { OUTLINE_ACTIVE, OUTLINE_HOVER, OUTLINE_SELECTED } from '../selection/view-selection';
import { pointerToNdc } from './picking';
import {
  boxMesh,
  click,
  createHarness,
  disposeHarnesses,
  partPoint,
  pointer,
  rowModel,
  type Harness,
} from './test-kit.spec';
import type { ViewerCoreOptions } from './viewer-core';

/** A corner of the view where there is no part. */
const BLANK: [number, number] = [8, 8];

/** A viewer showing three parts in a row, seen from the front, with its first frame drawn. */
function ready(options: ViewerCoreOptions = {}, model: Group = rowModel()): Harness {
  const h = createHarness(options);
  h.core.init();
  h.core.setModel(model);
  h.core.setViewPreset('front');
  h.frames.step();
  return h;
}

function materialMode(h: Harness): void {
  h.core.panels.expand(FEATURE_MATERIAL);
}

/** Moves the mouse onto a part and lets the throttle interval pass. */
function hover(h: Harness, key: string): void {
  const [x, y] = partPoint(h, key);
  pointer(h, 'pointermove', x, y);
  h.timers.advance(80);
}

function clickPart(h: Harness, key: string, init: PointerEventInit = {}): void {
  const [x, y] = partPoint(h, key);
  click(h, x, y, init);
}

function selected(h: Harness): string[] {
  return [...h.core.selection.state.selectedKeys];
}

function setTabVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('Viewer interaction', () => {
  afterEach(() => {
    disposeHarnesses();
    delete (document as unknown as Record<string, unknown>)['visibilityState'];
  });

  describe('hover', () => {
    it('VW-114 VW-115 finds the part under the mouse, also one that cannot be clicked', () => {
      const h = ready({ config: { partInteractiveCheck: (key) => key !== 'B' } });
      hover(h, 'A');
      expect(h.core.hoverPartKey).toBe('A');
      hover(h, 'B');
      expect(h.core.hoverPartKey).toBe('B');
      pointer(h, 'pointermove', ...BLANK);
      expect(h.core.hoverPartKey).toBeNull();
    });

    it('VW-116 shows a hand cursor only over a part that can be clicked', () => {
      const h = ready({ config: { partInteractiveCheck: (key) => key !== 'B' } });
      const canvas = h.renderer.domElement;
      expect(canvas.style.cursor).toBe('');
      hover(h, 'A');
      expect(canvas.style.cursor).toBe('pointer');
      hover(h, 'B');
      expect(canvas.style.cursor).toBe('');
      hover(h, 'C');
      expect(canvas.style.cursor).toBe('pointer');
    });

    it('VW-117 tests the first move at once and the last one after 80 ms (scenario 9)', () => {
      const h = ready();
      const rays = spyOn(Raycaster.prototype, 'setFromCamera').and.callThrough();
      pointer(h, 'pointermove', ...partPoint(h, 'A'));
      pointer(h, 'pointermove', ...partPoint(h, 'B'));
      pointer(h, 'pointermove', ...partPoint(h, 'C'));
      expect(rays.calls.count()).toBe(1);
      expect(h.core.hoverPartKey).toBe('A');
      h.timers.advance(79);
      expect(rays.calls.count()).toBe(1);
      h.timers.advance(1);
      expect(rays.calls.count()).toBe(2);
      expect(h.core.hoverPartKey).toBe('C');
      expect(h.outline.kinds()).toEqual({ C: OUTLINE_HOVER });
      expect(h.renderer.domElement.style.cursor).toBe('pointer');
    });

    it('VW-117 takes the interval from the settings', () => {
      const h = ready({ config: { hoverThrottleMs: 200 } });
      pointer(h, 'pointermove', ...partPoint(h, 'A'));
      pointer(h, 'pointermove', ...partPoint(h, 'B'));
      h.timers.advance(199);
      expect(h.core.hoverPartKey).toBe('A');
      h.timers.advance(1);
      expect(h.core.hoverPartKey).toBe('B');
    });

    it('VW-118 does no hover test between pointer down and pointer up', () => {
      const h = ready();
      hover(h, 'A');
      const rays = spyOn(Raycaster.prototype, 'setFromCamera').and.callThrough();
      const [bx, by] = partPoint(h, 'B');
      pointer(h, 'pointerdown', bx, by);
      pointer(h, 'pointermove', bx + 30, by, { buttons: 1 });
      h.timers.advance(80);
      expect(rays.calls.count()).toBe(0);
      expect(h.core.hoverPartKey).toBe('A');
      // A move that was waiting when the button went down is not tested either.
      pointer(h, 'pointerup', bx + 30, by);
      rays.calls.reset();
      pointer(h, 'pointermove', ...partPoint(h, 'B'));
      pointer(h, 'pointermove', ...partPoint(h, 'C'));
      pointer(h, 'pointerdown', ...partPoint(h, 'C'));
      h.timers.advance(80);
      expect(rays.calls.count()).toBe(1);
      expect(h.core.hoverPartKey).toBe('B');
    });

    it('VW-119 leaving the canvas clears the hover, the waiting move and the cursor', () => {
      const h = ready();
      pointer(h, 'pointermove', ...partPoint(h, 'A'));
      pointer(h, 'pointermove', ...partPoint(h, 'B'));
      expect(h.core.hoverPartKey).toBe('A');
      pointer(h, 'pointerleave', 0, 0);
      expect(h.core.hoverPartKey).toBeNull();
      expect(h.renderer.domElement.style.cursor).toBe('');
      expect(h.outline.targetCount).toBe(0);
      h.timers.advance(200);
      expect(h.core.hoverPartKey).toBeNull();
      expect(h.timers.size).toBe(0);
    });

    it('VW-120 does not hand the outline its targets again while the hover stays the same', () => {
      const h = ready();
      hover(h, 'A');
      const calls = h.outline.setCalls;
      const [x, y] = partPoint(h, 'A');
      pointer(h, 'pointermove', x + 1, y);
      h.timers.advance(80);
      pointer(h, 'pointermove', x - 1, y + 1);
      h.timers.advance(80);
      expect(h.core.hoverPartKey).toBe('A');
      expect(h.outline.setCalls).toBe(calls);
    });

    it('VW-121 ignores mouse moves while there is no model', () => {
      const h = createHarness();
      h.core.init();
      const rays = spyOn(Raycaster.prototype, 'setFromCamera').and.callThrough();
      pointer(h, 'pointermove', 600, 400);
      h.timers.advance(80);
      expect(rays.calls.count()).toBe(0);
      expect(h.timers.size).toBe(0);
    });

    it('VW-122 only a mouse hovers: touch and pen moves are ignored', () => {
      const h = ready();
      const [x, y] = partPoint(h, 'A');
      pointer(h, 'pointermove', x, y, { pointerType: 'touch' });
      pointer(h, 'pointermove', x, y, { pointerType: 'pen' });
      h.timers.advance(80);
      expect(h.core.hoverPartKey).toBeNull();
      pointer(h, 'pointermove', x, y);
      expect(h.core.hoverPartKey).toBe('A');
    });

    it('VW-123 drops the hover at once when its part gets hidden', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'A');
      hover(h, 'B');
      expect(h.core.hoverPartKey).toBe('B');
      h.core.setHideUnselected(true);
      expect(h.core.hoverPartKey).toBeNull();
      expect(h.outline.kinds()).toEqual({ A: OUTLINE_ACTIVE });
    });
  });

  describe('click', () => {
    it('VW-124 VW-125 a press that moves less than 10 pixels is a click, 10 or more is a drag (scenario 10)', () => {
      const h = ready();
      materialMode(h);
      const [ax, ay] = partPoint(h, 'A');
      pointer(h, 'pointerdown', ax, ay);
      pointer(h, 'pointerup', ax + 9, ay);
      expect(h.core.selection.state.activeKey).toBe('A');

      const [bx, by] = partPoint(h, 'B');
      pointer(h, 'pointerdown', bx, by);
      pointer(h, 'pointerup', bx + 10, by);
      expect(h.core.selection.state.activeKey).toBe('A');

      // The distance is the straight line, not one axis.
      pointer(h, 'pointerdown', bx, by);
      pointer(h, 'pointerup', bx + 8, by + 8);
      expect(h.core.selection.state.activeKey).toBe('A');

      // The browser's own click event is not used.
      h.renderer.domElement.dispatchEvent(new MouseEvent('click', { clientX: bx, clientY: by, bubbles: true }));
      expect(h.core.selection.state.activeKey).toBe('A');
    });

    it('VW-125 takes the click distance from the settings', () => {
      const h = ready({ config: { clickMoveThresholdPx: 4 } });
      materialMode(h);
      const [ax, ay] = partPoint(h, 'A');
      pointer(h, 'pointerdown', ax, ay);
      pointer(h, 'pointerup', ax + 4, ay);
      expect(h.core.selection.state.activeKey).toBeNull();
      pointer(h, 'pointerdown', ax, ay);
      pointer(h, 'pointerup', ax + 3, ay);
      expect(h.core.selection.state.activeKey).toBe('A');
    });

    it('VW-126 tests the position of the release, not of the press', () => {
      const h = ready();
      materialMode(h);
      const rays = spyOn(Raycaster.prototype, 'setFromCamera').and.callThrough();
      const [ax, ay] = partPoint(h, 'A');
      pointer(h, 'pointerdown', ax, ay);
      pointer(h, 'pointerup', ax + 6, ay - 5);
      expect(rays.calls.count()).toBe(1);
      const used = (rays.calls.mostRecent().args[0] as Vector2).toArray();
      const expected = pointerToNdc(ax + 6, ay - 5, h.renderer.domElement.getBoundingClientRect()).toArray();
      expect(used[0]).toBeCloseTo(expected[0]!, 10);
      expect(used[1]).toBeCloseTo(expected[1]!, 10);
    });

    it('VW-127 a click does nothing while there is no model', () => {
      const h = createHarness();
      h.core.init();
      materialMode(h);
      h.core.selection.setTreeSelection('node');
      const rays = spyOn(Raycaster.prototype, 'setFromCamera').and.callThrough();
      click(h, 600, 400);
      expect(rays.calls.count()).toBe(0);
      expect(h.core.selection.state.treeNodeId).toBe('node');
    });

    it('VW-128 a click on a part that cannot be clicked changes nothing', () => {
      const h = ready({ config: { partInteractiveCheck: (key) => key !== 'B' } });
      materialMode(h);
      clickPart(h, 'A');
      clickPart(h, 'B');
      expect(h.core.selection.state.activeKey).toBe('A');
      expect(selected(h)).toEqual(['A']);
      expect(h.core.panels.state.materialPanelVisible).toBeTrue();
    });

    it('VW-129 VW-144 VW-161 a plain click makes the part active and opens its panel (scenario 11)', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'A');
      expect(h.core.selection.state.activeKey).toBe('A');
      expect(selected(h)).toEqual(['A']);
      expect(h.core.panels.state.materialPanelVisible).toBeTrue();
      expect(h.core.selection.state.treeNodeId).toBe(h.core.getPart('A')!.uuid);
      expect(h.outline.kinds()).toEqual({ A: OUTLINE_ACTIVE });
      expect(h.core.config.outlineColors.active).toEqual({ color: 0xffaa40, opacity: 1 });
      expect(h.events.selectionChange.at(-1)).toEqual({ activeKey: 'A', selectedKeys: ['A'] });
    });

    it('VW-129 asks the host before leaving the part being edited, and stays when refused (scenario 14)', () => {
      let allow = false;
      let asked = 0;
      const h = ready({
        hooks: {
          confirmLeaveEdit: () => {
            asked++;
            return allow;
          },
        },
      });
      materialMode(h);
      allow = true;
      clickPart(h, 'A');
      expect(asked).toBe(1);
      allow = false;
      clickPart(h, 'B');
      expect(asked).toBe(2);
      expect(h.core.selection.state.activeKey).toBe('A');
      // Clicking the active part again is no switch, so nobody is asked.
      clickPart(h, 'A');
      expect(asked).toBe(2);
      click(h, ...BLANK);
      expect(asked).toBe(3);
      expect(h.core.selection.state.activeKey).toBe('A');
      expect(h.core.panels.state.materialPanelVisible).toBeTrue();
    });

    it('VW-129 waits for a host that answers later', async () => {
      const h = ready({ hooks: { confirmLeaveEdit: () => Promise.resolve(true) } });
      materialMode(h);
      clickPart(h, 'A');
      expect(h.core.selection.state.activeKey).toBeNull();
      await Promise.resolve();
      await Promise.resolve();
      expect(h.core.selection.state.activeKey).toBe('A');
      expect(h.core.panels.state.materialPanelVisible).toBeTrue();
    });

    it('VW-15 VW-130 VW-131 VW-136 a loading material blocks the switch and tells the user (scenario 15)', () => {
      let locked = false;
      let asked = 0;
      const notices: string[] = [];
      const h = ready({
        materialEngine: { isLoading: () => locked },
        hooks: {
          confirmLeaveEdit: () => {
            asked++;
            return true;
          },
          notify: (notice) => notices.push(`${notice.level}:${notice.code}:${notice.message}`),
        },
      });
      materialMode(h);
      clickPart(h, 'A');
      asked = 0;
      locked = true;
      const children = h.container.childElementCount;

      clickPart(h, 'B');
      expect(notices).toEqual([`info:material-loading:${h.core.config.materialLoadingMessage}`]);
      expect(h.events.notice.length).toBe(1);
      // The lock is checked first: the host is never asked about unsaved edits.
      expect(asked).toBe(0);
      expect(h.core.selection.state.activeKey).toBe('A');
      // The viewer hands the message over and draws nothing itself.
      expect(h.container.childElementCount).toBe(children);

      click(h, ...BLANK);
      expect(asked).toBe(0);
      expect(notices.length).toBe(1);
      expect(h.core.selection.state.activeKey).toBe('A');
      expect(h.core.panels.state.materialPanelVisible).toBeTrue();
    });

    it('ME-407 ME-408 ME-409 the edit lock of the material engine blocks the switch, and the engine shows the notice', () => {
      let locked = false;
      let asked = 0;
      const shown: { tone: string; text: string; code?: string }[] = [];
      const h = ready({
        materialEngine: {
          isEditLocked: () => locked,
          confirmLeave: () => {
            asked++;
            return true;
          },
          notifyUser: (message) => void shown.push(message),
        },
      });
      materialMode(h);
      clickPart(h, 'A');
      asked = 0;
      locked = true;
      clickPart(h, 'B');
      expect(h.core.selection.state.activeKey).toBe('A');
      expect(shown).toEqual([{ tone: 'info', text: h.core.config.materialLoadingMessage, code: 'material-loading' }]);
      // The lock comes before the question about unsaved changes.
      expect(asked).toBe(0);
      // Selecting the edited part again is not a switch.
      clickPart(h, 'A');
      expect(shown.length).toBe(1);
      locked = false;
      clickPart(h, 'B');
      expect(asked).toBe(1);
      expect(h.core.selection.state.activeKey).toBe('B');
    });

    it('ME-391 ME-413 without a hook of the host the material engine decides whether the edit may be left', async () => {
      let answer: boolean | Promise<boolean> = false;
      let asked = 0;
      const h = ready({
        materialEngine: {
          confirmLeave: () => {
            asked++;
            return answer;
          },
        },
      });
      materialMode(h);
      answer = true;
      clickPart(h, 'A');
      answer = false;
      clickPart(h, 'B');
      click(h, ...BLANK);
      expect(asked).toBe(3);
      expect(h.core.selection.state.activeKey).toBe('A');
      expect(h.core.panels.state.materialPanelVisible).toBeTrue();
      // An answer that comes later is waited for.
      answer = Promise.resolve(true);
      click(h, ...BLANK);
      expect(h.core.selection.state.activeKey).toBe('A');
      await Promise.resolve();
      await Promise.resolve();
      expect(h.core.selection.state.activeKey).toBeNull();
      expect(selected(h)).toEqual([]);
      expect(h.core.panels.state.materialPanelVisible).toBeFalse();
    });

    it('ME-391 the hook of the host is asked instead of the material engine when both are there', () => {
      let engineAsked = 0;
      let hostAsked = 0;
      const h = ready({
        materialEngine: { confirmLeave: () => (engineAsked++, false) },
        hooks: { confirmLeaveEdit: () => (hostAsked++, true) },
      });
      materialMode(h);
      clickPart(h, 'A');
      clickPart(h, 'B');
      expect([hostAsked, engineAsked]).toEqual([2, 0]);
      expect(h.core.selection.state.activeKey).toBe('B');
    });

    it('VW-132 VW-133 VW-145 VW-146 Shift adds a part, Ctrl or Meta removes one (scenario 12)', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'A');
      clickPart(h, 'B', { shiftKey: true });
      expect(selected(h)).toEqual(['A', 'B']);
      expect(h.core.selection.state.activeKey).toBe('A');
      expect(h.outline.kinds()).toEqual({ A: OUTLINE_ACTIVE, B: OUTLINE_SELECTED });
      expect(h.core.config.outlineColors.selected).toEqual({ color: 0xf15800, opacity: 1 });
      // The tree follows the active part only.
      expect(h.core.selection.state.treeNodeId).toBe(h.core.getPart('A')!.uuid);

      clickPart(h, 'B', { ctrlKey: true });
      expect(selected(h)).toEqual(['A']);
      clickPart(h, 'B', { shiftKey: true });
      clickPart(h, 'B', { metaKey: true });
      expect(selected(h)).toEqual(['A']);

      const before = h.core.selection.state;
      clickPart(h, 'A', { ctrlKey: true });
      expect(h.core.selection.state).toBe(before);
    });

    it('VW-132 Shift on the first part selects it and opens the panel', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'B', { shiftKey: true });
      expect(h.core.selection.state.activeKey).toBe('B');
      expect(h.core.panels.state.materialPanelVisible).toBeTrue();
      expect(h.core.selection.state.treeNodeId).toBe(h.core.getPart('B')!.uuid);
    });

    it('VW-134 Shift wins when Shift and Ctrl are held together', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'A');
      clickPart(h, 'B', { shiftKey: true, ctrlKey: true });
      expect(selected(h)).toEqual(['A', 'B']);
      clickPart(h, 'B', { shiftKey: true, metaKey: true });
      expect(selected(h)).toEqual(['A', 'B']);
    });

    it('VW-135 a click on nothing clears the material selection and hides the panel', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'A');
      clickPart(h, 'B', { shiftKey: true });
      click(h, ...BLANK);
      expect(h.core.selection.state.activeKey).toBeNull();
      expect(selected(h)).toEqual([]);
      expect(h.core.selection.state.treeNodeId).toBeNull();
      expect(h.core.panels.state.materialPanelVisible).toBeFalse();
      expect(h.outline.targetCount).toBe(0);
    });

    it('VW-137 VW-138 part-info mode selects one part and keeps it on a click on nothing (scenario 16)', () => {
      const h = ready();
      h.core.panels.expand(FEATURE_PART_INFO);
      clickPart(h, 'A');
      expect(h.core.panels.state.partListOpen).toBeTrue();
      expect(h.core.selection.state.partInfoKey).toBe('A');
      expect(h.outline.kinds()).toEqual({ A: OUTLINE_ACTIVE });
      click(h, ...BLANK);
      expect(h.core.selection.state.partInfoKey).toBe('A');
      expect(h.core.panels.state.partListOpen).toBeTrue();
      clickPart(h, 'B');
      expect(h.core.selection.state.partInfoKey).toBe('B');
      expect(h.outline.kinds()).toEqual({ B: OUTLINE_ACTIVE });
      // Modifier keys mean nothing here.
      clickPart(h, 'C', { shiftKey: true });
      expect(h.core.selection.state.partInfoKey).toBe('C');
      expect(h.core.selection.state.activeKey).toBeNull();
    });

    it('VW-139 VW-140 without a material or part-info feature a part click does nothing and a blank click clears', () => {
      const h = ready();
      clickPart(h, 'A');
      expect(h.core.selection.state.activeKey).toBeNull();
      expect(h.core.selection.state.partInfoKey).toBeNull();
      expect(h.core.panels.state.materialPanelVisible).toBeFalse();

      h.core.panels.expand('somethingElse');
      h.core.selection.setPartInfo('A');
      h.core.selection.setTreeSelection('node');
      clickPart(h, 'B');
      expect(h.core.selection.state.partInfoKey).toBe('A');
      click(h, ...BLANK);
      expect(h.core.selection.state.partInfoKey).toBeNull();
      expect(h.core.selection.state.treeNodeId).toBeNull();
    });

    it('VW-141 reads the modifier keys once, at the release', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'A');
      const [bx, by] = partPoint(h, 'B');
      pointer(h, 'pointerdown', bx, by);
      pointer(h, 'pointerup', bx, by, { shiftKey: true });
      expect(selected(h)).toEqual(['A', 'B']);
      const [cx, cy] = partPoint(h, 'C');
      pointer(h, 'pointerdown', cx, cy, { shiftKey: true });
      pointer(h, 'pointerup', cx, cy);
      expect(h.core.selection.state.activeKey).toBe('C');
      expect(selected(h)).toEqual(['C']);
    });

    it('VW-319 a collapsed tab still lets the user pick parts (scenario 45)', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'A');
      h.core.panels.collapse();
      expect(h.outline.kinds()).toEqual({ A: OUTLINE_ACTIVE });
      clickPart(h, 'B');
      expect(h.core.selection.state.activeKey).toBe('B');
      expect(h.outline.kinds()).toEqual({ B: OUTLINE_ACTIVE });
    });

    it('VW-380 only the primary button of the primary pointer clicks (scenario 46)', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'A');
      clickPart(h, 'B', { button: 2, buttons: 2 });
      clickPart(h, 'B', { button: 1, buttons: 4 });
      expect(h.core.selection.state.activeKey).toBe('A');
      // A second finger is ignored altogether. The camera controls are off for this step: they
      // would try to capture a pointer the browser does not know.
      h.core.controls!.enabled = false;
      clickPart(h, 'B', { pointerId: 7, pointerType: 'touch', isPrimary: false });
      h.core.controls!.enabled = true;
      expect(h.core.selection.state.activeKey).toBe('A');
      // A single finger or a pen tip clicks like the left mouse button.
      clickPart(h, 'B', { pointerType: 'touch' });
      expect(h.core.selection.state.activeKey).toBe('B');
      clickPart(h, 'C', { pointerType: 'pen' });
      expect(h.core.selection.state.activeKey).toBe('C');
    });
  });

  describe('parts', () => {
    it('VW-12 VW-13 asks the host which parts can be clicked, by part key; all can without a check', () => {
      const asked: string[] = [];
      const h = ready(
        {
          config: {
            partInteractiveCheck: (key) => {
              asked.push(key);
              return key === 'Leg#2';
            },
          },
        },
        rowModel(['Leg', 'Leg', 'Top']),
      );
      expect(asked).toEqual(['Leg', 'Leg#2', 'Top']);
      expect(h.core.isPartInteractive('Leg')).toBeFalse();
      expect(h.core.isPartInteractive('Leg#2')).toBeTrue();
      expect(h.core.isPartInteractive('nothing')).toBeFalse();

      const open = ready();
      expect(open.core.partKeys.every((key) => open.core.isPartInteractive(key))).toBeTrue();
    });

    it('VW-92 VW-93 records the answer on each part and asks again on request', () => {
      const allowed = new Set<string>();
      const h = ready({ config: { partInteractiveCheck: (key) => allowed.has(key) } });
      expect(h.core.getPart('A')!.userData['m3dInteractive']).toBeFalse();
      hover(h, 'A');
      expect(h.renderer.domElement.style.cursor).toBe('');
      // The data arrives after the model did.
      allowed.add('A');
      h.core.refreshPartFlags();
      expect(h.core.getPart('A')!.userData['m3dInteractive']).toBeTrue();
      expect(h.core.getPart('B')!.userData['m3dInteractive']).toBeFalse();
      expect(h.renderer.domElement.style.cursor).toBe('pointer');
    });

    it('VW-109 VW-110 builds the acceleration structure when the browser is idle, not at load', () => {
      const h = ready();
      const geometry = h.core.getPart('A')!.geometry;
      expect(geometry.boundsTree).toBeUndefined();
      expect(h.idle.pending).toBe(1);
      h.idle.run();
      expect(geometry.boundsTree).toBeDefined();
      expect(h.core.getPart('C')!.geometry.boundsTree).toBeDefined();
    });

    it('VW-110 VW-111 without idle scheduling the first ray test builds it', () => {
      const h = ready({ requestIdle: null });
      const geometry = h.core.getPart('A')!.geometry;
      expect(geometry.boundsTree).toBeUndefined();
      hover(h, 'B');
      expect(geometry.boundsTree).toBeDefined();
    });

    it('VW-112 walks a model once: later ray tests build nothing', () => {
      const h = ready();
      const build = spyOn(BufferGeometry.prototype, 'computeBoundsTree').and.callThrough();
      hover(h, 'A');
      expect(build.calls.count()).toBe(3);
      hover(h, 'B');
      hover(h, 'C');
      h.idle.run();
      expect(build.calls.count()).toBe(3);
    });

    it('VW-110 a model that is replaced before the browser got idle is not walked', () => {
      const h = ready();
      const build = spyOn(BufferGeometry.prototype, 'computeBoundsTree').and.callThrough();
      h.core.setModel(rowModel());
      expect(h.idle.cancelled).toBe(1);
      expect(h.idle.pending).toBe(1);
      h.idle.run();
      // Only the three geometries of the model that is shown now.
      expect(build.calls.count()).toBe(3);
      expect(h.core.getPart('A')!.geometry.boundsTree).toBeDefined();
    });
  });

  describe('selection', () => {
    it('VW-14 VW-156 a selection made by a panel shows in the view without any other signal', () => {
      const selection = new SelectionStore();
      const h = ready({ selection });
      expect(h.core.selection).toBe(selection);
      materialMode(h);
      selection.select('B');
      selection.add('C');
      expect(h.outline.kinds()).toEqual({ B: OUTLINE_ACTIVE, C: OUTLINE_SELECTED });
      expect(h.events.selectionChange.at(-1)).toEqual({ activeKey: 'B', selectedKeys: ['B', 'C'] });
    });

    it('VW-19 follows selection and panel changes made before the scene exists', () => {
      const selection = new SelectionStore();
      const h = createHarness({ selection });
      // No scene and no model yet: nothing to update, nothing to break.
      h.core.panels.expand(FEATURE_MATERIAL);
      h.core.setHideUnselected(true);
      h.core.refreshPartFlags();
      selection.setModelParts(['A', 'B', 'C']);
      selection.select('B');
      expect(h.core.viewSelection.activeKey).toBe('B');
      h.core.init();
      h.core.setModel(rowModel());
      expect(h.outline.kinds()).toEqual({ B: OUTLINE_ACTIVE });
      expect(h.core.getPart('A')!.visible).toBeFalse();
      expect(h.core.getPart('B')!.visible).toBeTrue();
    });

    it('VW-150 shows the material selection or the part-info selection, by the running feature', () => {
      const h = ready();
      h.core.selection.select('A');
      h.core.selection.add('B');
      h.core.selection.setPartInfo('C');
      expect(h.outline.targetCount).toBe(0);
      h.core.panels.expand(FEATURE_MATERIAL);
      expect(h.outline.kinds()).toEqual({ A: OUTLINE_ACTIVE, B: OUTLINE_SELECTED });
      h.core.panels.endFeature();
      expect(h.outline.targetCount).toBe(0);
      expect([...h.core.viewSelection.keys]).toEqual([]);
    });

    it('VW-151 works the outline out again when a model loads and when it is cleared', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'A');
      const oldPart = h.core.getPart('A')!;
      h.core.setModel(rowModel());
      const newPart = h.core.getPart('A')!;
      expect(newPart).not.toBe(oldPart);
      expect([...h.outline.targets.keys()]).toEqual([newPart]);
      expect(h.outline.kinds()).toEqual({ A: OUTLINE_ACTIVE });
      h.core.setModel(null);
      expect(h.outline.targetCount).toBe(0);
    });

    it('VW-149 VW-323 a new model without the edited part drops it and closes the material panel', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'A');
      clickPart(h, 'C', { shiftKey: true });
      h.core.setModel(rowModel(['C', 'X']));
      expect(h.core.selection.state.activeKey).toBeNull();
      expect(selected(h)).toEqual([]);
      expect(h.core.panels.state.materialPanelVisible).toBeFalse();
      expect(h.outline.targetCount).toBe(0);
    });

    it('VW-323 clearing the model closes the material panel of the part that is gone', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'A');
      h.core.setModel(null);
      expect(h.core.panels.state.materialPanelVisible).toBeFalse();
      expect(h.core.selection.state.activeKey).toBeNull();
    });

    it('VW-102 clearing the model leaves a part-info selection to the host', () => {
      const h = ready();
      h.core.panels.expand(FEATURE_PART_INFO);
      clickPart(h, 'A');
      h.core.setModel(null);
      expect(h.core.selection.state.partInfoKey).toBe('A');
      expect(h.outline.targetCount).toBe(0);
    });

    it('VW-152 VW-153 switching features clears every selection, collapsing a tab does not (scenario 18)', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'A');
      clickPart(h, 'B', { shiftKey: true });
      h.core.panels.collapse();
      expect(selected(h)).toEqual(['A', 'B']);
      expect(h.outline.kinds()).toEqual({ A: OUTLINE_ACTIVE, B: OUTLINE_SELECTED });

      h.core.panels.expand(FEATURE_PART_INFO);
      expect(h.core.selection.state.activeKey).toBeNull();
      expect(selected(h)).toEqual([]);
      expect(h.core.selection.state.treeNodeId).toBeNull();
      expect(h.outline.targetCount).toBe(0);
    });

    it('VW-153 entering the first feature keeps what was selected before', () => {
      const h = ready();
      h.core.selection.setPartInfo('B');
      h.core.panels.expand(FEATURE_PART_INFO);
      expect(h.core.selection.state.partInfoKey).toBe('B');
      expect(h.outline.kinds()).toEqual({ B: OUTLINE_ACTIVE });
    });

    it('VW-154 closing the part list clears the part-info selection (scenario 17)', () => {
      const h = ready();
      h.core.panels.expand(FEATURE_PART_INFO);
      clickPart(h, 'A');
      h.core.selection.setTreeSelection('node');
      h.core.panels.closePartList();
      expect(h.core.selection.state.partInfoKey).toBeNull();
      expect(h.core.selection.state.treeNodeId).toBeNull();
      expect(h.outline.targetCount).toBe(0);
    });

    it('VW-155 hiding the material panel keeps the selection, and a click on the active part shows it again', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'A');
      clickPart(h, 'B', { shiftKey: true });
      const tree = h.core.selection.state.treeNodeId;
      h.core.panels.hideMaterialPanel();
      expect(h.core.selection.state.activeKey).toBe('A');
      expect(selected(h)).toEqual(['A', 'B']);
      expect(h.core.selection.state.treeNodeId).toBe(tree);
      expect(h.outline.targetCount).toBe(2);

      clickPart(h, 'A');
      expect(h.core.panels.state.materialPanelVisible).toBeTrue();
      expect(selected(h)).toEqual(['A', 'B']);
    });

    it('VW-84 VW-363 parts with the same name are selected one by one, by part key', () => {
      const h = ready({}, rowModel(['Leg', 'Leg', 'Top']));
      materialMode(h);
      clickPart(h, 'Leg#2');
      expect(h.core.selection.state.activeKey).toBe('Leg#2');
      expect([...h.outline.targets.keys()]).toEqual([h.core.getPart('Leg#2')!]);
      expect(h.events.selectionChange.at(-1)).toEqual({ activeKey: 'Leg#2', selectedKeys: ['Leg#2'] });
      h.core.setHideUnselected(true);
      expect(h.core.getPart('Leg')!.visible).toBeFalse();
      expect(h.core.hiddenPartKeys).toEqual(['Leg', 'Top']);
    });
  });

  describe('outline and the frame loop', () => {
    it('VW-64 VW-185 draws the outline after the frame, and only while something is outlined', () => {
      const order: string[] = [];
      const h = ready();
      const drawFrame = h.pipeline.renderInteractive.bind(h.pipeline);
      h.pipeline.renderInteractive = () => {
        order.push('frame');
        drawFrame();
      };
      const drawOutline = h.outline.render.bind(h.outline);
      h.outline.render = () => {
        order.push('outline');
        return drawOutline();
      };
      h.core.requestRender();
      h.frames.step();
      expect(order).toEqual(['frame']);
      hover(h, 'A');
      h.frames.step();
      expect(order).toEqual(['frame', 'frame', 'outline']);
    });

    it('VW-67 an outline change draws one frame without asking for the scene to be drawn again', () => {
      const h = ready();
      h.frames.step(3);
      const draws = h.pipeline.draws.length;
      const resets = h.pipeline.calls.filter((call) => call === 'resetAccumulation').length;
      hover(h, 'A');
      h.frames.step();
      expect(h.pipeline.draws.length).toBe(draws + 1);
      // A scene redraw would have reset the accumulation; an overlay frame does not.
      expect(h.pipeline.calls.filter((call) => call === 'resetAccumulation').length).toBe(resets);
      h.frames.step(3);
      expect(h.pipeline.draws.length).toBe(draws + 1);
    });

    it('VW-65 an outline change made while nothing is drawn is drawn later', () => {
      const h = ready();
      h.frames.step(2);
      const renders = h.outline.renders;
      setTabVisibility('hidden');
      h.core.panels.expand(FEATURE_MATERIAL);
      h.core.selection.select('A');
      h.frames.step(2);
      expect(h.outline.renders).toBe(renders);
      setTabVisibility('visible');
      h.frames.step();
      expect(h.outline.renders).toBe(renders + 1);
    });

    it('VW-71 hover and selection outlines leave accumulation and shadows alone (scenario 21)', () => {
      const h = ready();
      h.pipeline.accumulationEnabled = true;
      h.clock.now += 300;
      h.frames.step();
      h.pipeline.converged = true;
      h.frames.step(2);
      expect(h.pipeline.draws.at(-1)).toBe('sample');
      const calls = h.pipeline.calls.length;
      const rigCalls = h.rig.calls.length;

      hover(h, 'A');
      h.frames.step();
      expect(h.pipeline.calls.slice(calls)).toEqual(['replay']);
      expect(h.outline.renders).toBe(1);
      expect(h.renderer.shadowMap.needsUpdate).toBeFalse();
      expect(h.rig.calls.slice(rigCalls)).toEqual([]);

      // A selection made in a panel: no pointer touches the camera controls.
      materialMode(h);
      h.core.selection.select('B');
      h.frames.step();
      expect(h.pipeline.calls.slice(calls)).toEqual(['replay', 'replay']);
      expect(h.rig.calls.slice(rigCalls)).toEqual([]);
      expect(h.renderer.shadowMap.needsUpdate).toBeFalse();
    });

    it('VW-100 VW-187 VW-188 clearing the model drops hover, outline and cursor before the model is released', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'A');
      hover(h, 'B');
      const geometry = h.core.getPart('B')!.geometry;
      const order: string[] = [];
      const clear = h.outline.clear.bind(h.outline);
      h.outline.clear = () => {
        order.push('outline');
        clear();
      };
      geometry.addEventListener('dispose', () => order.push('geometry'));
      pointer(h, 'pointermove', ...partPoint(h, 'C'));

      h.core.setModel(null);
      expect(order).toEqual(['outline', 'geometry']);
      expect(h.core.hoverPartKey).toBeNull();
      expect(h.renderer.domElement.style.cursor).toBe('');
      expect(h.outline.targetCount).toBe(0);
      expect(h.core.partKeys).toEqual([]);
      // The move that was waiting for the throttle is gone as well.
      expect(h.timers.size).toBe(0);
      h.frames.step();
      expect(h.pipeline.draws.at(-1)).toBe('interactive');
    });

    it('VW-340 VW-350 destroying the viewer cancels its timers and releases the outline', () => {
      const h = ready();
      pointer(h, 'pointermove', ...partPoint(h, 'A'));
      pointer(h, 'pointermove', ...partPoint(h, 'B'));
      expect(h.timers.size).toBe(1);
      expect(h.idle.pending).toBe(1);
      const canvas = h.renderer.domElement;
      const removed: string[] = [];
      const remove = canvas.removeEventListener.bind(canvas);
      canvas.removeEventListener = ((type: string, listener: EventListener, options?: boolean) => {
        removed.push(type);
        remove(type, listener, options);
      }) as typeof canvas.removeEventListener;

      h.core.dispose();
      expect(h.timers.size).toBe(0);
      expect(h.idle.cancelled).toBe(1);
      expect(h.outline.disposed).toBeTrue();
      for (const type of ['pointermove', 'pointerleave', 'pointerdown', 'pointerup']) expect(removed).toContain(type);
      // Changes to the shared stores no longer reach the viewer.
      const calls = h.outline.setCalls;
      h.core.panels.expand(FEATURE_MATERIAL);
      expect(h.outline.setCalls).toBe(calls);
    });
  });

  describe('hide unselected', () => {
    function withHiddenPart(): Group {
      const model = rowModel();
      const hidden = boxMesh('D', [-1, 3, -1], [1, 5, 1]);
      hidden.visible = false;
      const group = new Group();
      group.name = 'Extras';
      group.add(hidden);
      model.add(group);
      return model;
    }

    function shown(h: Harness): string[] {
      return h.core.partKeys.filter((key) => h.core.getPart(key)!.visible);
    }

    it('VW-190 is off at first, unless the settings turn it on', () => {
      expect(ready().core.state.hideUnselected).toBeFalse();
      expect(ready({ config: { hideUnselectedInitially: true } }).core.state.hideUnselected).toBeTrue();
    });

    it('VW-191 VW-193 with the switch on and nothing selected every part shows (scenario 24)', () => {
      const h = ready();
      materialMode(h);
      h.core.setHideUnselected(true);
      expect(h.core.state.hideUnselected).toBeTrue();
      expect(shown(h)).toEqual(['A', 'B', 'C']);
    });

    it('VW-192 VW-198 shows only the selection; hidden parts cannot be hovered or clicked (scenario 23)', () => {
      const h = ready({}, withHiddenPart());
      h.core.panels.expand(FEATURE_PART_INFO);
      clickPart(h, 'A');
      const b = partPoint(h, 'B');
      h.core.setHideUnselected(true);
      expect(shown(h)).toEqual(['A']);

      pointer(h, 'pointermove', ...b);
      expect(h.core.hoverPartKey).toBeNull();
      click(h, ...b);
      expect(h.core.selection.state.partInfoKey).toBe('A');

      h.core.setHideUnselected(false);
      // The part that was hidden when the model loaded stays hidden.
      expect(shown(h)).toEqual(['A', 'B', 'C']);
      expect(h.core.getPart('D')!.visible).toBeFalse();
    });

    it('VW-192 keeps the active part and every selected part', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'A');
      clickPart(h, 'C', { shiftKey: true });
      h.core.setHideUnselected(true);
      expect(shown(h)).toEqual(['A', 'C']);
    });

    it('VW-191 a capture can suspend it without touching the switch', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'A');
      h.core.setHideUnselected(true);
      h.core.suspendHideUnselected(true);
      expect(shown(h)).toEqual(['A', 'B', 'C']);
      expect(h.core.state.hideUnselected).toBeTrue();
      h.core.suspendHideUnselected(false);
      expect(shown(h)).toEqual(['A']);
    });

    it('VW-194 only parts are shown or hidden, never a group', () => {
      const h = ready({}, withHiddenPart());
      materialMode(h);
      clickPart(h, 'A');
      h.core.setHideUnselected(true);
      const groups: boolean[] = [];
      h.core.model!.traverse((object) => {
        if ((object as Group).isGroup) groups.push(object.visible);
      });
      expect(groups.length).toBe(2);
      expect(groups.every(Boolean)).toBeTrue();
    });

    it('VW-195 applies again when the switch, the selection or the model changes', () => {
      const h = ready();
      materialMode(h);
      h.core.setHideUnselected(true);
      clickPart(h, 'A');
      expect(shown(h)).toEqual(['A']);
      h.core.selection.select('B');
      expect(shown(h)).toEqual(['B']);
      h.core.setModel(rowModel());
      expect(shown(h)).toEqual(['B']);
      h.core.setHideUnselected(false);
      expect(shown(h)).toEqual(['A', 'B', 'C']);
    });

    it('VW-66 VW-68 VW-69 VW-196 a visibility change redraws the scene and renews mask and shadows', () => {
      const h = ready();
      materialMode(h);
      clickPart(h, 'A');
      h.frames.step(2);
      const draws = h.pipeline.draws.length;
      const invalidations = h.outline.invalidations;
      const contact = h.rig.calls.filter((call) => call === 'invalidateContact').length;

      h.core.setHideUnselected(true);
      expect(h.outline.invalidations).toBe(invalidations + 1);
      expect(h.rig.calls.filter((call) => call === 'invalidateContact').length).toBe(contact + 1);
      h.frames.step();
      expect(h.pipeline.draws.length).toBe(draws + 1);
      expect(h.pipeline.draws.at(-1)).toBe('interactive');
      expect(h.pipeline.shadowUpdateAtDraw.at(-1)).toBeTrue();
      expect(h.pipeline.calls.at(-2)).toBe('resetAccumulation');
    });

    it('VW-197 asks for no redraw when no part changed', () => {
      const h = ready();
      materialMode(h);
      h.frames.step(2);
      const draws = h.pipeline.draws.length;
      const contact = h.rig.calls.filter((call) => call === 'invalidateContact').length;
      // On, but nothing is selected: nothing gets hidden.
      h.core.setHideUnselected(true);
      h.frames.step(2);
      expect(h.pipeline.draws.length).toBe(draws);
      expect(h.rig.calls.filter((call) => call === 'invalidateContact').length).toBe(contact);
    });

    it('VW-199 publishes the keys of the parts that are not shown, only when the set changes', () => {
      const h = ready({}, withHiddenPart());
      expect(h.core.hiddenPartKeys).toEqual(['D']);
      expect(h.events.hiddenPartsChange).toEqual([['D']]);
      materialMode(h);
      clickPart(h, 'A');
      h.core.setHideUnselected(true);
      expect(h.core.hiddenPartKeys).toEqual(['B', 'C', 'D']);
      h.core.selection.add('C');
      expect(h.events.hiddenPartsChange).toEqual([['D'], ['B', 'C', 'D'], ['B', 'D']]);
      // Hovering changes the outline, not what is hidden.
      hover(h, 'C');
      h.core.setHideUnselected(true);
      expect(h.events.hiddenPartsChange.length).toBe(3);
    });

    it('VW-103 a replaced model keeps the switch, a cleared model turns it off', () => {
      const h = ready();
      h.core.setHideUnselected(true);
      h.core.setModel(rowModel());
      expect(h.core.state.hideUnselected).toBeTrue();
      h.core.setModel(null);
      expect(h.core.state.hideUnselected).toBeFalse();
    });
  });
});

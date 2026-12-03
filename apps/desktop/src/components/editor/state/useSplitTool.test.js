// The split tool on the editor's own history: what an undo leaves of the
// region, and what counts as an edit.

import { beforeEach, describe, expect, it, vi } from "vitest";

// There is no DOM here, so no React to render with. These are the hooks the
// two hooks under test use: each call keeps its slot, an effect runs after a
// render in which its deps changed, and a state change renders again.
const react = vi.hoisted(() => {
  let slots = [];
  let at = 0;
  let due = [];
  let dirty = false;
  const changed = (before, after) => !before || before.some((value, i) => !Object.is(value, after[i]));
  const slot = (make) => (slots[at++] ??= make());
  const hooks = {
    useState(initial) {
      const own = slot(() => ({ value: initial }));
      return [own.value, (next) => {
        if (Object.is(own.value, next)) return;
        own.value = next;
        dirty = true;
      }];
    },
    useRef: (initial) => slot(() => ({ current: initial })),
    useMemo(make, deps) {
      const own = slot(() => ({ deps: null, value: null }));
      if (changed(own.deps, deps)) Object.assign(own, { deps, value: make() });
      return own.value;
    },
    useEffect(run, deps) {
      const own = slot(() => ({ deps: null }));
      if (changed(own.deps, deps)) due.push(run);
      own.deps = deps;
    },
  };
  function render(component) {
    for (let i = 0; i < 20; i++) {
      at = 0;
      due = [];
      dirty = false;
      const result = component();
      for (const run of due) run();
      if (!dirty) return result;
    }
    throw new Error("the effects never settle");
  }
  hooks.useLayoutEffect = hooks.useEffect;
  return { hooks, render, reset: () => { slots = []; } };
});
vi.mock("react", async (original) => ({ ...(await original()), ...react.hooks }));

import { clampImagePlacement, getBasePlacement, getImageRect, getNormalizedCrop } from "../imageMath";
import { BASE_STATE, cloneState, stateEquals } from "./editorStateModel";
import { centreCrop } from "./transformCrop";
import { useEditorHistory } from "./useEditorHistory";
import { useSplitTool } from "./useSplitTool";

const VIEWPORT = { width: 1000, height: 700 };
// Three 3:4 panels are 2250 of its 2600 px, so the default region can move.
const PHOTO = { width: 2600, height: 1000 };
const PLACEMENT = getBasePlacement(VIEWPORT, PHOTO);
const PHOTO_RECT = getImageRect(BASE_STATE, PHOTO, PLACEMENT);
// The crop tool's left half: the box half as wide, the photo moved under it.
const LEFT_HALF = {
  cropRect: { ...PHOTO_RECT, x: PHOTO_RECT.x + PHOTO_RECT.width / 4, width: PHOTO_RECT.width / 2 },
  imageOffsetX: PHOTO_RECT.width / 4,
};
// The default regions: three 3:4 panels across the whole photo, two in its left
// half (1300 of the 2600 px, so 867 of the 1000 high).
const near = (rect) => Object.fromEntries(Object.entries(rect).map(([side, value]) => [side, expect.closeTo(value, 9)]));
const IN_PHOTO = near({ x: 175 / 2600, y: 0, width: 2250 / 2600, height: 1 });
const IN_LEFT_HALF = near({ x: 0, y: 1 / 15, width: 0.5, height: 13 / 15 });

const pointer = (x, y) => ({
  clientX: x, clientY: y, pointerId: 1, currentTarget: {}, preventDefault() {}, stopPropagation() {},
});

function openEditor(photo = PHOTO, viewport = VIEWPORT) {
  react.reset();
  // One object per turn, as the editor's memoised preview and placement are.
  const views = [photo, { width: photo.height, height: photo.width }]
    .map((preview) => ({ preview, placement: getBasePlacement(viewport, preview) }));
  let tool = "crop";
  let now;
  const Editor = () => {
    const history = useEditorHistory();
    const { editorState, editorStateRef, apply, record, commitCurrent } = history;
    const { preview, placement } = views[editorState.quarterTurns % 2];
    const split = useSplitTool({
      active: tool === "split", transformedPreview: preview, placement, sourceDims: preview,
      normalizedCrop: getNormalizedCrop(editorState, getImageRect(editorState, preview, placement)),
      editorState, editorStateRef, pointFromClient: (x, y) => ({ x, y }),
      apply, record, commitCurrent,
    });
    return { ...history, split };
  };
  const render = () => { now = react.render(Editor); };
  const run = (act) => { act(now); render(); };
  render();
  run(({ baseSnapshotRef, record }) => {
    baseSnapshotRef.current = cloneState({ ...BASE_STATE, cropRect: getImageRect(BASE_STATE, photo, views[0].placement) });
    record(baseSnapshotRef.current);
  });
  return {
    get state() { return now.editorState; },
    get region() { return now.split.rect; },
    get regionPx() { return now.split.rectPx; },
    get count() { return now.split.count; },
    get steps() { return now.history.length; },
    get step() { return now.historyIndex; },
    get canRedo() { return now.historyIndex < now.history.length - 1; },
    // The header's "Edited".
    get edited() { return !stateEquals(now.editorState, now.baseSnapshotRef.current); },
    selectTool: (next) => { tool = next; render(); },
    record: (patch) => run((e) => e.record({ ...e.editorStateRef.current, ...patch })),
    // A quarter turn, which leaves the whole of the turned photo in the crop box.
    turn: () => run((e) => e.record(centreCrop(e.editorStateRef.current, { quarterTurns: 1 }, photo, viewport))),
    // What a click on a layer that does not move it ends with.
    commitCurrent: () => run((e) => e.commitCurrent()),
    undo: () => run((e) => e.undo()),
    redo: () => run((e) => e.redo()),
    setAspect: (key) => run((e) => e.split.commitAspect(key)),
    setCount: (count) => run((e) => e.split.commitCount(count)),
    resetRegion: () => run((e) => e.split.resetRegion()),
    pressRegion: () => run((e) => e.split.beginMove(pointer(0, 0))),
    moveRegion: (dx, dy = 0) => run((e) => e.split.handlePointerMove(pointer(dx, dy))),
    releaseRegion: () => run((e) => e.split.handlePointerEnd(pointer(0, 0))),
    // Its last move and the release come before the next render, as they can.
    dragCorner(x, y) {
      run((e) => e.split.beginResize("se", pointer(0, 0)));
      run((e) => {
        e.split.handlePointerMove(pointer(x, y));
        e.split.handlePointerEnd(pointer(x, y));
      });
    },
    dragRegion(dx, dy = 0) {
      this.pressRegion();
      this.moveRegion(dx / 2, dy / 2);
      this.moveRegion(dx, dy);
      this.releaseRegion();
    },
  };
}

let editor;
beforeEach(() => { editor = openEditor(); });

describe("undo in the split tool", () => {
  it("of a crop keeps a region, and the crop can be redone", () => {
    editor.record(LEFT_HALF);
    editor.selectTool("split");
    expect(editor.region).toEqual(IN_LEFT_HALF);
    editor.undo();
    expect(editor.state.imageOffsetX).toBe(0);
    expect(editor.region).toEqual(IN_PHOTO);
    expect(editor.canRedo).toBe(true);
    editor.redo();
    expect(editor.state.imageOffsetX).toBe(LEFT_HALF.imageOffsetX);
    expect(editor.region).toEqual(IN_LEFT_HALF);
  });

  it("of a drag goes back to the default region, and redo to the dragged one", () => {
    editor.selectTool("split");
    const made = editor.region;
    editor.dragRegion(-500);
    const dragged = editor.region;
    expect(dragged.x).toBeLessThan(made.x - 0.05);
    editor.undo();
    expect(editor.region).toEqual(made);
    editor.redo();
    expect(editor.region).toEqual(dragged);
  });

  it("does not bring back a region made before the photo was turned", () => {
    editor.selectTool("split");
    editor.dragRegion(-500);
    const upright = editor.region;
    editor.turn();
    const made = editor.region;
    expect(made).not.toEqual(upright);
    editor.dragRegion(0, -500);
    expect(editor.region).not.toEqual(made);
    editor.undo();
    expect(editor.state.quarterTurns).toBe(1);
    expect(editor.region).toEqual(made);
    editor.undo();
    expect(editor.state.quarterTurns).toBe(0);
    expect(editor.region).toEqual(upright);
  });

  // The angle set in the crop tool is a step of its own, and the region in it
  // is still the one from before: it follows the angle once it is looked at.
  it("does not bring back a default region made at another angle", () => {
    editor.selectTool("split");
    const level = editor.region;
    editor.selectTool("crop");
    editor.record({ freeAngle: 30 });
    editor.selectTool("split");
    const small = editor.region;
    expect(small.width).toBeLessThan(level.width - 0.1);
    editor.dragRegion(-500, 20);
    expect(editor.region).not.toEqual(small);
    editor.undo();
    expect(editor.state.freeAngle).toBe(30);
    expect(editor.region).toEqual(small);

    editor.selectTool("crop");
    editor.record({ freeAngle: 0 });
    editor.selectTool("split");
    expect(editor.region).toEqual(level);
    editor.dragRegion(-500);
    editor.undo();
    expect(editor.state.freeAngle).toBe(0);
    expect(editor.region).toEqual(level);
  });

  it("of a crop does not either", () => {
    editor.selectTool("split");
    editor.selectTool("crop");
    editor.record({ freeAngle: 30 });
    editor.selectTool("split");
    const small = editor.region;
    editor.selectTool("crop");
    editor.record(LEFT_HALF);
    editor.selectTool("split");
    editor.undo();
    expect(editor.region).toEqual(small);
  });

  it("does not bring back a dragged region that does not fit at the angle", () => {
    editor.selectTool("split");
    editor.dragRegion(-500);
    editor.selectTool("crop");
    editor.record({ freeAngle: 30 });
    editor.selectTool("split");
    const fitted = editor.region;
    editor.dragRegion(50);
    expect(editor.region).not.toEqual(fitted);
    editor.undo();
    expect(editor.state.freeAngle).toBe(30);
    expect(editor.region).toEqual(fitted);
    expect(editor.state.split.auto).toBe(false);
  });

  it("twice, of a Reset and a drag at an angle, goes back to the default region", () => {
    editor.selectTool("split");
    editor.setCount(2);
    editor.selectTool("crop");
    editor.record({ freeAngle: 30 });
    editor.selectTool("split");
    const small = editor.region;
    editor.dragRegion(-30);
    editor.resetRegion();
    editor.undo();
    editor.undo();
    expect(editor.state.freeAngle).toBe(30);
    expect(editor.region).toEqual(small);
  });

  describe("while the region is held", () => {
    const there = () => editor.moveRegion(-200);
    const thereAndBack = () => { there(); editor.moveRegion(0); };
    const undoHeld = (held) => {
      editor.pressRegion();
      held();
      editor.undo();
      editor.releaseRegion();
    };

    // The default region goes with the crop, a dragged one stays.
    const undoTheCrop = (held) => {
      editor.record(LEFT_HALF);
      editor.selectTool("split");
      const before = editor.region;
      const { auto } = editor.state.split;
      undoHeld(held);
      expect(editor.state.imageOffsetX).toBe(0);
      expect(editor.region).toEqual(auto ? IN_PHOTO : before);
      expect(editor.state.split.auto).toBe(auto);
      expect([editor.step, editor.steps]).toEqual([editor.steps - 2, editor.steps]);
    };
    it("stays undone when it is let go", () => undoTheCrop(() => {}));
    it("stays undone after a drag so far", () => undoTheCrop(there));
    it("stays undone after a drag there and back", () => undoTheCrop(thereAndBack));
    it("stays undone with a dragged region too", () => {
      editor.selectTool("split");
      editor.dragRegion(20);
      undoTheCrop(thereAndBack);
    });

    // The step it goes back to holds a region from before the photo was turned
    // or straightened, which is made again or fitted.
    const undoADrag = (change, held) => {
      editor.selectTool("split");
      editor.dragRegion(-500);
      change();
      const shown = editor.region;
      editor.dragRegion(50, -500);
      expect(editor.region).not.toEqual(shown);
      undoHeld(held);
      expect(editor.region).toEqual(shown);
      expect([editor.step, editor.steps]).toEqual([2, 4]);
    };
    it("leaves the undone step to be redone", () => undoADrag(() => editor.turn(), () => {}));
    it("leaves it after a drag so far too", () => undoADrag(() => editor.turn(), () => editor.moveRegion(0, 200)));
    it("leaves it on a straightened photo", () => undoADrag(() => editor.record({ freeAngle: 30 }), () => {}));
  });
});

describe("looking at a split", () => {
  it("is not an edit, and adds no step to the next commit", () => {
    editor.selectTool("split");
    expect(editor.region).toBeTruthy();
    expect(editor.edited).toBe(false);
    editor.selectTool("text");
    editor.commitCurrent();
    expect(editor.steps).toBe(1);
  });

  it("leaves what was undone to be redone", () => {
    editor.record(LEFT_HALF);
    editor.undo();
    editor.selectTool("split");
    editor.selectTool("text");
    editor.commitCurrent();
    expect(editor.steps).toBe(2);
    expect(editor.canRedo).toBe(true);
  });

  it("of a straightened photo is not an edit either", () => {
    editor.record({ freeAngle: 30 });
    editor.selectTool("split");
    const small = editor.region;
    expect(small.width).toBeLessThan(0.8);
    editor.commitCurrent();
    expect(editor.steps).toBe(2);
  });

  it("makes the default region again for each angle", () => {
    editor.selectTool("split");
    const level = editor.region;
    editor.record({ freeAngle: 30 });
    const small = editor.region;
    expect(small.width).toBeLessThan(level.width - 0.1);
    editor.record({ freeAngle: 0 });
    expect(editor.region).toEqual(level);
    editor.undo();
    expect(editor.region).toEqual(small);
  });
});

describe("the default region of a cropped photo", () => {
  const inLeftHalf = ({ x, width }) => x > -1e-9 && x + width < 0.5 + 1e-9;
  // Of one panel, in the photo's pixels.
  const panelRatio = () => (editor.region.width * PHOTO.width) / editor.count / (editor.region.height * PHOTO.height);

  it("is the largest in the crop, with as many panels as go into the crop", () => {
    editor.record(LEFT_HALF);
    editor.selectTool("split");
    expect(editor.region).toEqual(IN_LEFT_HALF);
    expect(editor.count).toBe(2);
    expect(panelRatio()).toBeCloseTo(3 / 4);
    expect(editor.state.split.auto).toBe(true);
  });

  it("is the photo's again when there is no crop", () => {
    editor.record(LEFT_HALF);
    editor.selectTool("split");
    editor.selectTool("crop");
    editor.record({ cropRect: PHOTO_RECT, imageOffsetX: 0 });
    editor.selectTool("split");
    expect(editor.region).toEqual(IN_PHOTO);
    expect(editor.count).toBe(3);
  });

  it("follows the crop through another ratio or count, undone and redone too", () => {
    editor.selectTool("split");
    editor.setCount(4);
    expect(editor.region).toEqual(near({ x: 0, y: 1 / 15, width: 1, height: 13 / 15 }));
    editor.selectTool("crop");
    editor.record(LEFT_HALF);
    editor.selectTool("split");
    const four = near({ x: 0, y: 17 / 60, width: 0.5, height: 13 / 30 });
    expect(editor.region).toEqual(four);
    editor.setCount(null);
    expect(editor.region).toEqual(IN_LEFT_HALF);
    editor.undo();
    expect(editor.region).toEqual(four);
    editor.undo();
    expect(editor.region).toEqual(near({ x: 0, y: 1 / 15, width: 1, height: 13 / 15 }));
    editor.undo();
    expect(editor.region).toEqual(IN_PHOTO);
  });

  it("stays in the crop and the default one whatever its ratio and count", () => {
    editor.record(LEFT_HALF);
    editor.selectTool("split");
    for (const [key, ratio] of [["1:1", 1], ["4:5", 4 / 5], ["9:16", 9 / 16], ["2:3", 2 / 3], ["3:4", 3 / 4]]) {
      for (const count of [null, 4, 2, 10]) {
        editor.setAspect(key);
        editor.setCount(count);
        expect(inLeftHalf(editor.region), `${key} × ${count}`).toBe(true);
        expect(panelRatio()).toBeCloseTo(ratio);
        expect(editor.state.split.auto).toBe(true);
      }
    }
  });

  it("is made in the crop by Reset, with the crop's count", () => {
    editor.selectTool("split");
    editor.dragRegion(20);
    editor.record(LEFT_HALF);
    expect(editor.count).toBe(3);
    editor.resetRegion();
    expect(editor.region).toEqual(IN_LEFT_HALF);
    expect(editor.count).toBe(2);
    expect(editor.state.split.auto).toBe(true);
  });

  // A narrow crop: 260 of the 2600 px, the full height.
  it("is as wide as a narrow crop, in its middle", () => {
    const width = PHOTO_RECT.width / 10;
    editor.record({ cropRect: { ...PHOTO_RECT, x: PLACEMENT.centerX - width / 2, width }, imageOffsetX: PHOTO_RECT.width * 0.3 });
    editor.selectTool("split");
    expect(editor.count).toBe(2);
    expect(editor.region).toEqual(near({ x: 0.15, y: 0.5 - 0.26 / 3, width: 0.1, height: 0.52 / 3 }));
  });

  // The photo turns about the middle of the crop box, and of the region: the
  // same one, so what the region shows is of what the crop does. Up against the
  // photo's edges too, where the crop tool leaves it once it is straightened.
  it("of a straightened photo is in the middle of the turned crop", () => {
    for (const angle of [5, -20, 45]) {
      for (const crop of [LEFT_HALF, { ...LEFT_HALF, imageZoom: 1.6 }, {}]) {
        editor = openEditor();
        editor.record(clampImagePlacement({ ...editor.state, ...crop, freeAngle: angle }, PHOTO, PLACEMENT));
        const box = getNormalizedCrop(editor.state, getImageRect(editor.state, PHOTO, PLACEMENT));
        expect(box.width).toBeLessThan(0.95);
        editor.selectTool("split");
        const { x, y, width, height } = editor.region;
        expect(x + width / 2).toBeCloseTo(box.x + box.width / 2, 9);
        expect(y + height / 2).toBeCloseTo(box.y + box.height / 2, 9);
        expect(Math.max(width / box.width, height / box.height)).toBeCloseTo(1, 9);
        expect(Math.min(width / box.width, height / box.height)).toBeLessThan(1);
        expect(panelRatio()).toBeCloseTo(3 / 4, 9);
      }
    }
  });

  // Two 3:4 panels are the whole of a 3:2 photo, and of what straightening leaves.
  it("of a straightened photo is all of a crop of its shape", () => {
    const photo = { width: 1200, height: 800 };
    for (const angle of [5, -20, 45]) {
      editor = openEditor(photo);
      const placement = getBasePlacement(VIEWPORT, photo);
      editor.record(clampImagePlacement({ ...editor.state, freeAngle: angle }, photo, placement));
      editor.selectTool("split");
      expect(editor.count).toBe(2);
      expect(editor.region).toEqual(near(getNormalizedCrop(editor.state, getImageRect(editor.state, photo, placement))));
    }
  });

  // Turned, a long crop lies in a photo its upright box is wider than.
  it("of a straightened photo can be wider than the photo is", () => {
    const tall = { width: 1000, height: 3000 };
    const placement = getBasePlacement(VIEWPORT, tall);
    editor = openEditor(tall);
    const { width } = editor.state.cropRect;
    const cropRect = { x: placement.centerX - width / 2, y: placement.centerY - width / 16, width, height: width / 8 };
    editor.record(clampImagePlacement({ ...editor.state, cropRect, imageZoom: 0.82, freeAngle: 45 }, tall, placement));
    editor.selectTool("split");
    editor.setCount(10);
    const region = editor.region;
    expect(region.width).toBeGreaterThan(1.1);
    expect(region.x).toBeLessThan(-0.05);
    expect((region.width * tall.width) / (region.height * tall.height)).toBeCloseTo(7.5, 9);
    editor.dragRegion(0, 100);
    expect(editor.region.width).toBeCloseTo(region.width, 9);
    expect(editor.region.y).toBeGreaterThan(region.y + 0.02);
    editor.setCount(9);
    expect(editor.region.x).toBeLessThan(0);
    expect((editor.region.width * tall.width) / (editor.region.height * tall.height)).toBeCloseTo(6.75, 9);
  });
});

describe("a dragged region of a cropped photo", () => {
  it("stays where it is, and as many panels, when the crop changes", () => {
    editor.selectTool("split");
    editor.dragRegion(-500);
    const dragged = editor.region;
    editor.record(LEFT_HALF);
    expect(editor.region).toEqual(dragged);
    expect(editor.count).toBe(3);
    editor.selectTool("crop");
    editor.record({ cropRect: PHOTO_RECT, imageOffsetX: 0 });
    editor.selectTool("split");
    expect(editor.region).toEqual(dragged);
    expect(editor.state.split.auto).toBe(false);
  });

  it("goes out of the crop, as far as the photo's edge", () => {
    editor.record(LEFT_HALF);
    editor.selectTool("split");
    editor.dragRegion(5000);
    expect(editor.region.x + editor.region.width).toBeCloseTo(1);
    expect(editor.count).toBe(2);
  });

  it("in the crop takes another ratio or count in there, out of it in the photo", () => {
    editor.record(LEFT_HALF);
    editor.selectTool("split");
    editor.dragRegion(0, -20);
    const inCrop = (region) => region.x > -1e-9 && region.x + region.width < 0.5 + 1e-9;
    expect(inCrop(editor.region)).toBe(true);
    editor.setAspect("1:1");
    expect(editor.region).toMatchObject(near({ x: 0, width: 0.5, height: 0.65 }));
    editor.setCount(4);
    expect(editor.region).toMatchObject(near({ x: 0, width: 0.5, height: 0.325 }));
    editor.setCount(null);
    expect(editor.count).toBe(2);
    editor.dragRegion(50);
    expect(inCrop(editor.region)).toBe(false);
    editor.setCount(2);
    expect(editor.region).toMatchObject(near({ width: 2 / 2.6, height: 1 }));
    expect(editor.state.split.auto).toBe(false);
  });
});

describe("the split's own edits", () => {
  beforeEach(() => editor.selectTool("split"));

  it("a drag is one", () => {
    editor.dragRegion(-500);
    expect(editor.state.split.auto).toBe(false);
    expect(editor.edited).toBe(true);
    expect(editor.steps).toBe(2);
  });

  it("a press on the region is not one", () => {
    editor.dragRegion(0);
    expect(editor.state.split.auto).toBe(true);
    expect(editor.edited).toBe(false);
    expect(editor.steps).toBe(1);
  });

  it("a drag there and back is not one", () => {
    const made = editor.region;
    editor.pressRegion();
    editor.moveRegion(-500);
    editor.moveRegion(0);
    editor.releaseRegion();
    expect(editor.region).toEqual(made);
    expect(editor.state.split.auto).toBe(true);
    expect(editor.edited).toBe(false);
    expect(editor.steps).toBe(1);
  });

  // Two 3:4 panels are the whole of a 3:2 photo. Held at its edge, the region
  // comes back a rounding error away from where it was (2e-16, in this window).
  it("a drag of a region that fills the photo is not one", () => {
    editor = openEditor({ width: 1200, height: 800 }, { width: 1010, height: 670 });
    editor.selectTool("split");
    expect(editor.region).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    editor.dragRegion(40, 30);
    expect(editor.state.split.auto).toBe(true);
    expect(editor.edited).toBe(false);
    expect(editor.steps).toBe(1);
  });

  it("Reset makes the region the default one again, and can be undone", () => {
    const made = editor.region;
    editor.dragRegion(-500);
    const dragged = editor.region;
    editor.resetRegion();
    expect(editor.region).toEqual(made);
    expect(editor.state.split.auto).toBe(true);
    expect(editor.edited).toBe(false);
    expect(editor.steps).toBe(3);
    editor.undo();
    expect(editor.region).toEqual(dragged);
    expect(editor.state.split.auto).toBe(false);
  });

  it("a ratio or a count is one, and leaves the region default or dragged as it was", () => {
    editor.setCount(2);
    editor.setAspect("1:1");
    expect(editor.state.split.auto).toBe(true);
    expect(editor.edited).toBe(true);
    expect(editor.steps).toBe(3);
    editor.dragRegion(-500);
    editor.setCount(3);
    editor.setAspect("9:16");
    expect(editor.state.split.auto).toBe(false);
    expect(editor.steps).toBe(6);
  });

  it("the ratio it already has is not one", () => {
    editor.setAspect("3:4");
    expect(editor.edited).toBe(false);
    expect(editor.steps).toBe(1);
  });

  // Out past the photo's edge, where the region has to shrink to fit.
  it("a drag at an angle is recorded as it is shown, and is one step", () => {
    editor.record({ freeAngle: 30 });
    const { x, y } = editor.regionPx;
    editor.dragCorner(x + 150, y + 70);
    editor.dragCorner(x + 2000, y + 2000);
    expect(editor.steps).toBe(4);
    const shown = editor.region;
    editor.commitCurrent();
    expect(editor.steps).toBe(4);
    editor.undo();
    expect(editor.region).not.toEqual(shown);
    editor.redo();
    expect(editor.region).toEqual(shown);
  });

  it("the angle moves a dragged region only as far as it must", () => {
    editor.dragRegion(-500);
    const dragged = editor.region;
    editor.record({ freeAngle: 0.5 });
    const fitted = editor.region;
    expect(fitted.width).toBeLessThan(dragged.width);
    expect(fitted.width).toBeGreaterThan(dragged.width - 0.1);
    editor.record({ freeAngle: 0 });
    expect(editor.region).toEqual(fitted);
  });
});

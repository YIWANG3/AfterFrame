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

import { getBasePlacement, getImageRect } from "../imageMath";
import { BASE_STATE, cloneState, stateEquals } from "./editorStateModel";
import { useEditorHistory } from "./useEditorHistory";
import { useSplitTool } from "./useSplitTool";

const VIEWPORT = { width: 1000, height: 700 };
// Three 3:4 panels are 2250 of its 2600 px, so the default region can move.
const PHOTO = { width: 2600, height: 1000 };
const PHOTO_RECT = getImageRect(BASE_STATE, PHOTO, getBasePlacement(VIEWPORT, PHOTO));
// The crop tool's left half: the box half as wide, the photo moved under it.
const LEFT_HALF = {
  cropRect: { ...PHOTO_RECT, x: PHOTO_RECT.x + PHOTO_RECT.width / 4, width: PHOTO_RECT.width / 2 },
  imageOffsetX: PHOTO_RECT.width / 4,
};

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
    get steps() { return now.history.length; },
    get step() { return now.historyIndex; },
    get canRedo() { return now.historyIndex < now.history.length - 1; },
    // The header's "Edited".
    get edited() { return !stateEquals(now.editorState, now.baseSnapshotRef.current); },
    selectTool: (next) => { tool = next; render(); },
    record: (patch) => run((e) => e.record({ ...e.editorStateRef.current, ...patch })),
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
    const made = editor.region;
    expect(made).toBeTruthy();
    editor.undo();
    expect(editor.state.imageOffsetX).toBe(0);
    expect(editor.region).toEqual(made);
    expect(editor.canRedo).toBe(true);
    editor.redo();
    expect(editor.state.imageOffsetX).toBe(LEFT_HALF.imageOffsetX);
    expect(editor.region).toEqual(made);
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
    editor.record({ quarterTurns: 1 });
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

    // The region is the same before and after the undo.
    const undoTheCrop = (held) => {
      editor.record(LEFT_HALF);
      editor.selectTool("split");
      const before = editor.region;
      const { auto } = editor.state.split;
      undoHeld(held);
      expect(editor.state.imageOffsetX).toBe(0);
      expect(editor.region).toEqual(before);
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
    const undoADrag = (patch, held) => {
      editor.selectTool("split");
      editor.dragRegion(-500);
      editor.record(patch);
      const shown = editor.region;
      editor.dragRegion(50, -500);
      expect(editor.region).not.toEqual(shown);
      undoHeld(held);
      expect(editor.region).toEqual(shown);
      expect([editor.step, editor.steps]).toEqual([2, 4]);
    };
    it("leaves the undone step to be redone", () => undoADrag({ quarterTurns: 1 }, () => {}));
    it("leaves it after a drag so far too", () => undoADrag({ quarterTurns: 1 }, () => editor.moveRegion(0, 200)));
    it("leaves it on a straightened photo", () => undoADrag({ freeAngle: 30 }, () => {}));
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

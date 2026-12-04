// The split tool on the editor's own history: what an undo leaves of the
// region, and what counts as an edit.

import { useLayoutEffect } from "react";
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
    useReducer(reduce, initial) {
      const [value, set] = hooks.useState(initial);
      return [value, (action) => set(reduce(value, action))];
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

import { turnGeometry } from "../../../../shared/editGeometry.mjs";
import { getBasePlacement, getNormalizedCrop } from "../imageMath";
import { carryCrop, cropFromScreen, panCrop, screenCrop, turnEdit } from "./cropGestures";
import { BASE_STATE } from "./editorStateModel";
import { useCarriedCrop } from "./useCarriedCrop";
import { useEditDocument } from "./useEditDocument";
import { useEditorView } from "./useEditorView";
import { useSplitTool } from "./useSplitTool";

const VIEWPORT = { width: 1000, height: 700 };
// Three 3:4 panels are 2250 of its 2600 px, so the default region can move.
const PHOTO = { width: 2600, height: 1000 };
const WHOLE = { crop: BASE_STATE.crop };
const LEFT_HALF = { crop: { cx: 0.25, cy: 0.5, w: 0.5, h: 1 } };
// The default regions: three 3:4 panels across the whole photo, two in its left
// half (1300 of the 2600 px, so 867 of the 1000 high).
const near = (rect) => Object.fromEntries(Object.entries(rect).map(([side, value]) => [side, expect.closeTo(value, 9)]));
const IN_PHOTO = near({ x: 175 / 2600, y: 0, width: 2250 / 2600, height: 1 });
const IN_LEFT_HALF = near({ x: 0, y: 1 / 15, width: 0.5, height: 13 / 15 });
const LUT = { id: "L", name: "L", strength: 1 };

const pointer = (x, y) => ({
  clientX: x, clientY: y, pointerId: 1, currentTarget: {}, preventDefault() {}, stopPropagation() {},
});

function openEditor(photo = PHOTO, viewport = VIEWPORT) {
  react.reset();
  // One object per turn, as the editor's memoised preview and placement are.
  const viewsOf = (source) => [source, { width: source.height, height: source.width }]
    .map((preview) => ({ preview, placement: getBasePlacement(viewport, preview) }));
  let source = photo;
  let views = viewsOf(photo);
  const photoNow = () => ({ s1: { w: source.width, h: source.height }, source: null });
  let tool = "crop";
  let now;
  const Editor = () => {
    const edits = useEditDocument(useEditorView());
    const { editorState, editorStateRef, apply, record, commitCurrent, mapHistory, baseSnapshotRef, setPhoto } = edits;
    const { preview, placement } = views[editorState.quarterTurns % 2];
    const carried = useCarriedCrop({ previewSource: source, editorStateRef, apply, mapHistory });
    useLayoutEffect(() => {
      if (baseSnapshotRef.current) setPhoto(photoNow());
    }, [source]); // eslint-disable-line react-hooks/exhaustive-deps
    const split = useSplitTool({
      active: tool === "split", previewSource: source, transformedPreview: preview, placement, sourceDims: preview,
      normalizedCrop: getNormalizedCrop(editorState),
      editorState, editorStateRef, pointFromClient: (x, y) => ({ x, y }),
      apply, record, commitCurrent,
    });
    return { ...edits, split, carried };
  };
  const render = () => { now = react.render(Editor); };
  const run = (act) => { act(now); render(); };
  const seed = () => run((e) => {
    e.end();
    e.seed(BASE_STATE, photoNow());
    e.carried.begin(source);
  });
  render();
  seed();
  return {
    get state() { return now.editorState; },
    get region() { return now.split.rect; },
    get regionPx() { return now.split.rectPx; },
    get count() { return now.split.count; },
    get held() { return now.split.activeInteraction; },
    // How many panels there were, and those of the edit in the same tick as `write`.
    panelsAt(write) {
      let panels;
      run((e) => {
        write(e);
        panels = { before: e.split.count, ...e.split.panelsOf(e.editorStateRef.current) };
      });
      return panels;
    },
    get steps() { return now.history.length; },
    get step() { return now.historyIndex; },
    get canRedo() { return now.historyIndex < now.history.length - 1; },
    // The header's "Edited".
    get edited() { return now.edited; },
    selectTool: (next) => { tool = next; render(); },
    // Another rendition of the photo.
    show(next) {
      source = next;
      views = viewsOf(next);
      render();
    },
    // The editor closed and opened on another photo: in the crop tool, seeded anew.
    openNext() {
      this.selectTool("crop");
      seed();
    },
    record: (patch) => run((e) => e.record({ ...e.editorStateRef.current, ...patch })),
    // A quarter turn, which leaves the whole of the turned photo in the crop box.
    turn: () => run(({ geometryRef: { current: geometry }, recordGeometry }) => (
      recordGeometry(turnEdit({ geometry, zoom: 1 }, turnGeometry(geometry, 1), photo, viewport).geometry)
    )),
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
    pressCorner: () => run((e) => e.split.beginResize("se", pointer(0, 0))),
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

// A crop of the photo straightened by `freeAngle`, the photo zoomed under the box and
// moved by dx, dy, as far as the crop tool lets it.
function straightened(photo, freeAngle, { crop = WHOLE.crop, zoom = 1, dx = 0, dy = 0 } = {}) {
  const placement = getBasePlacement(VIEWPORT, photo);
  const zoomed = cropFromScreen({ ...screenCrop({ crop, zoom: 1 }, photo, placement), imageZoom: zoom }, photo, placement);
  return { freeAngle, crop: panCrop({ crop: zoomed, zoom, angle: freeAngle }, dx, dy, photo, placement).crop };
}

let editor;
beforeEach(() => { editor = openEditor(); });

// What an export takes before the panels are rendered (useSplitExport).
describe("the panels of the edit", () => {
  const record = (patch) => (e) => e.record({ ...e.editorStateRef.current, ...patch });
  // A region the user dragged: 1500 px of a photo 1000 high, two of 3:4.
  const drag = (e) => {
    const { split } = e.editorStateRef.current;
    e.record({ ...e.editorStateRef.current, split: { ...split, auto: false, rect: { x: 0, y: 0, width: 1500 / 2600, height: 1 } } });
  };

  // [what is written, how many panels there were, how many there are, their ratio]
  function expectPanels(rows) {
    for (const [write, before, after, ratio = 3 / 4] of rows) {
      const { before: was, count, region } = editor.panelsAt(write);
      expect([was, count]).toEqual([before, after]);
      expect((region.width * PHOTO.width) / (region.height * PHOTO.height) / count).toBeCloseTo(ratio, 9);
      expect({ count, region }).toEqual({ count: editor.count, region: editor.region });
    }
  }

  it("are those of the next render", () => {
    editor.selectTool("split");
    expectPanels([
      [(e) => e.split.commitCount(2), 3, 2],
      [(e) => e.split.commitCount(null), 2, 3],
      [(e) => e.split.commitAspect("1:1"), 3, 2, 1],
      [(e) => e.split.commitAspect("3:4"), 2, 3],
      [record(LEFT_HALF), 3, 2],
      [(e) => e.undo(), 2, 3],
      [record({ freeAngle: 30 }), 3, 3],
      [(e) => e.undo(), 3, 3],
      [drag, 3, 2],
      [record({ freeAngle: 30 }), 2, 2],
    ]);
  });

  it("are of the crop a redo brings back, the region in the history being of the one before", () => {
    editor.selectTool("split");
    editor.selectTool("crop");
    editor.record(LEFT_HALF);
    editor.selectTool("split");
    editor.undo();
    expectPanels([[(e) => e.redo(), 3, 2]]);
  });

  // The crop made in the crop tool, where no region is made again.
  it("are of the crop in another tool too", () => {
    editor.selectTool("split");
    editor.selectTool("crop");
    const { count, region } = editor.panelsAt(record(LEFT_HALF));
    expect({ count, region }).toEqual({ count: 2, region: IN_LEFT_HALF });
    expect(editor.region).toEqual(IN_PHOTO);
  });

  it("are none before there is a region", () => {
    expect(editor.panelsAt(record(LEFT_HALF)).region).toBe(null);
  });

  // As while the other rendition of a RAW is decoded.
  it("of a dragged region are counted as the default ones while there is no picture", () => {
    react.reset();
    const split = { ...BASE_STATE.split, rect: { x: 0.1, y: 0, width: 0.5, height: 1 }, basis: PHOTO, auto: false };
    const editorState = { ...BASE_STATE, split };
    const { count, panelsOf } = react.render(() => useSplitTool({
      active: true, previewSource: null, transformedPreview: null, placement: null, sourceDims: PHOTO,
      normalizedCrop: getNormalizedCrop(editorState), editorState, editorStateRef: { current: editorState },
      pointFromClient: (x, y) => ({ x, y }), apply() {}, record() {}, commitCurrent() {},
    }));
    expect([count, panelsOf(editorState)]).toEqual([3, { region: split.rect, count: 3 }]);
  });
});

describe("undo in the split tool", () => {
  it("of a crop keeps a region, and the crop can be redone", () => {
    editor.record(LEFT_HALF);
    editor.selectTool("split");
    expect(editor.region).toEqual(IN_LEFT_HALF);
    editor.undo();
    expect(editor.state.crop).toEqual(WHOLE.crop);
    expect(editor.region).toEqual(IN_PHOTO);
    expect(editor.canRedo).toBe(true);
    editor.redo();
    expect(editor.state.crop).toEqual(LEFT_HALF.crop);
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
    // To the right: the left half's region fills it to the photo's left edge.
    const there = () => editor.moveRegion(200);
    const thereAndBack = () => { there(); editor.moveRegion(0); };
    const undoHeld = (held, then = () => {}) => {
      editor.pressRegion();
      held();
      editor.undo();
      then();
      editor.releaseRegion();
    };

    // The default region goes with the crop, a dragged one stays.
    const undoTheCrop = (held, then) => {
      editor.record(LEFT_HALF);
      editor.selectTool("split");
      const before = editor.region;
      const { auto } = editor.state.split;
      undoHeld(held, then);
      expect(editor.state.crop).toEqual(WHOLE.crop);
      expect(editor.region).toEqual(auto ? IN_PHOTO : before);
      expect(editor.state.split.auto).toBe(auto);
      expect([editor.step, editor.steps]).toEqual([editor.steps - 2, editor.steps]);
    };
    it("stays undone when it is let go", () => undoTheCrop(() => {}));
    it("stays undone after a drag so far", () => undoTheCrop(there));
    it("stays undone after a drag there and back", () => undoTheCrop(thereAndBack));
    it("stays undone through a move by nothing", () => undoTheCrop(() => {}, () => editor.moveRegion(0)));
    it("stays undone through one after a drag there and back", () => undoTheCrop(thereAndBack, () => editor.moveRegion(0)));
    it("stays undone with a dragged region too", () => {
      editor.selectTool("split");
      editor.dragRegion(20);
      undoTheCrop(thereAndBack);
    });

    // The LUT leaves the region where it is, so back where it was pressed there
    // is nothing of the drag to put back.
    const undoTheLut = () => {
      editor.record({ lut: LUT });
      editor.selectTool("split");
      const before = editor.region;
      const { auto } = editor.state.split;
      undoHeld(there, () => {
        editor.moveRegion(0);
        expect(editor.state.lut).toBe(null);
      });
      expect(editor.state.lut).toBe(null);
      expect(editor.region).toEqual(before);
      expect(editor.state.split.auto).toBe(auto);
      expect([editor.step, editor.steps]).toEqual([editor.steps - 2, editor.steps]);
      editor.redo();
      expect(editor.state.lut).toEqual(LUT);
    };
    it("stays undone back where it was pressed", undoTheLut);
    it("stays undone there with a dragged region too", () => {
      editor.selectTool("split");
      editor.dragRegion(20);
      undoTheLut();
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

// What ends a drag is in the viewport, and out of Split that is the crop tool's.
describe("a drag of the region cut off before its end", () => {
  for (const [what, press, held] of [
    ["the region", () => editor.pressRegion(), "split-move"],
    ["a corner of it", () => editor.pressCorner(), "split-resize"],
  ]) {
    it(`${what}, by closing the editor: it is over on the next photo, which the mouse leaves alone`, () => {
      editor.record({ flipX: true, lut: LUT });
      editor.selectTool("split");
      press();
      editor.moveRegion(40, 20);
      expect(editor.held).toBe(held);
      editor.openNext();
      expect(editor.held).toBe(null);
      editor.selectTool("split");
      editor.moveRegion(10);
      editor.releaseRegion();
      expect(editor.region).toEqual(IN_PHOTO);
      expect(editor.state).toMatchObject({ flipX: false, lut: null, split: { auto: true } });
      expect(editor.steps).toBe(1);
    });

    it(`${what}, by another tool: it is over back in Split, the region where it was left`, () => {
      editor.selectTool("split");
      press();
      editor.moveRegion(40, 20);
      const left = editor.region;
      editor.selectTool("crop");
      expect(editor.held).toBe(null);
      editor.selectTool("split");
      editor.moveRegion(10);
      editor.releaseRegion();
      expect(editor.region).toEqual(left);
      expect(editor.steps).toBe(1);
    });
  }
});

// A RAW's embedded JPEG, and its own render of another shape.
describe("another rendition of the photo while the region is held", () => {
  const EMBEDDED = { width: 2200, height: 1238 };
  const RENDER = { width: 2200, height: 1467 };
  const SQUARE = { aspectKey: "1:1", crop: { cx: 0.4, cy: 0.5, w: 1238 / 2200, h: 1 } };
  // Where the pointer goes: so far from where it was pressed, and where the corner is to be.
  const PRESSES = [
    ["the region", () => editor.pressRegion(), [[-10, 0], [-20, 0], [-30, 0]]],
    ["a corner of it", () => editor.pressCorner(), [[500, 400], [490, 390], [480, 380]]],
  ];
  beforeEach(() => {
    editor = openEditor(EMBEDDED);
    editor.record(SQUARE);
    editor.selectTool("split");
    editor.setCount(1);
  });

  for (const [what, press, path] of PRESSES) {
    it(`${what}: let go of, in the crop as it is on that`, () => {
      const carried = carryCrop({ ...BASE_STATE, ...SQUARE }, EMBEDDED, RENDER, true);
      const before = editor.region;
      press();
      editor.moveRegion(...path[0]);
      expect(editor.region).not.toEqual(before);
      editor.show(RENDER);
      const region = editor.region;
      expect(editor.state.split).toMatchObject({ auto: true, basis: RENDER });
      for (const to of path.slice(1)) {
        editor.moveRegion(...to);
        expect(editor.held).toBe(null);
        expect([editor.state.crop, editor.region]).toEqual([carried.crop, region]);
      }
      editor.releaseRegion();
      expect((editor.state.crop.w * RENDER.width) / (editor.state.crop.h * RENDER.height)).toBeCloseTo(1, 9);
      expect([editor.step, editor.steps]).toEqual([2, 3]);
      // The next drag is one.
      editor.dragRegion(5);
      expect([editor.step, editor.steps]).toEqual([3, 4]);
    });

    it(`${what}, of the same size: the drag goes on`, () => {
      press();
      editor.moveRegion(...path[0]);
      editor.show({ ...EMBEDDED });
      const region = editor.region;
      editor.moveRegion(...path[1]);
      expect(editor.region).not.toEqual(region);
      editor.releaseRegion();
      expect([editor.step, editor.steps]).toEqual([3, 4]);
    });
  }
});

// The default region is in the same place then, but made for that: else one dragged
// next would be taken for the default one, and made again.
it("a region is dragged on another rendition of the same shape", () => {
  editor.selectTool("split");
  const made = editor.region;
  const larger = { width: 2 * PHOTO.width, height: 2 * PHOTO.height };
  editor.show(larger);
  expect(editor.region).toEqual(near(made));
  expect(editor.state.split.basis).toEqual(larger);
  editor.dragRegion(-500);
  expect(editor.region.x).toBeLessThan(made.x - 0.05);
  expect(editor.state.split.auto).toBe(false);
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
    editor.record(WHOLE);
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

  it("has some slack in its count, an uncropped photo has none", () => {
    editor = openEditor({ width: 2995, height: 1000 });
    editor.selectTool("split");
    expect(editor.count).toBe(3);
    editor = openEditor();
    // 2246 of the 2600 px: 4 px short of three panels.
    editor.record({ crop: { ...WHOLE.crop, w: 2246 / 2600 } });
    editor.selectTool("split");
    expect(editor.count).toBe(3);
  });

  // A narrow crop: 260 of the 2600 px, the full height.
  it("is as wide as a narrow crop, in its middle", () => {
    editor.record({ crop: { cx: 0.2, cy: 0.5, w: 0.1, h: 1 } });
    editor.selectTool("split");
    expect(editor.count).toBe(2);
    expect(editor.region).toEqual(near({ x: 0.15, y: 0.5 - 0.26 / 3, width: 0.1, height: 0.52 / 3 }));
  });

  // The photo turns about the middle of the crop box, and of the region: the
  // same one, so what the region shows is of what the crop does. Up against the
  // photo's edges too, where the crop tool leaves it once it is straightened.
  it("of a straightened photo is in the middle of the turned crop", () => {
    for (const angle of [5, -20, 45]) {
      for (const crop of [LEFT_HALF, { ...LEFT_HALF, zoom: 1.6 }, {}]) {
        editor = openEditor();
        editor.record(straightened(PHOTO, angle, crop));
        const box = getNormalizedCrop(editor.state);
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
      editor.record(straightened(photo, angle));
      editor.selectTool("split");
      expect(editor.count).toBe(2);
      expect(editor.region).toEqual(near(getNormalizedCrop(editor.state)));
    }
  });

  // Turned, a long crop lies in a photo its upright box is wider than.
  it("of a straightened photo can be wider than the photo is", () => {
    const tall = { width: 1000, height: 3000 };
    editor = openEditor(tall);
    editor.record(straightened(tall, 45, { crop: { cx: 0.5, cy: 0.5, w: 1, h: 1 / 24 }, zoom: 0.82 }));
    editor.selectTool("split");
    editor.setCount(10);
    const region = editor.region;
    expect(region.width).toBeGreaterThan(1.1);
    expect(region.x).toBeLessThan(-0.05);
    expect((region.width * tall.width) / (region.height * tall.height)).toBeCloseTo(7.5, 9);
    editor.dragRegion(0, 100);
    expect(editor.region.width).toBeCloseTo(region.width, 9);
    expect(editor.region.y).toBeGreaterThan(region.y + 0.02);
    // Out of the crop: as wide as the photo.
    editor.setCount(9);
    expect(editor.region).toMatchObject(near({ x: 0, width: 1 }));
    expect((editor.region.width * tall.width) / (editor.region.height * tall.height)).toBeCloseTo(6.75, 9);
  });
});

function openStraightened(photo, freeAngle, crop) {
  const opened = openEditor(photo);
  opened.record(straightened(photo, freeAngle, crop));
  opened.selectTool("split");
  return opened;
}

describe("a dragged region of a cropped photo", () => {
  it("stays where it is, and as many panels, when the crop changes", () => {
    editor.selectTool("split");
    editor.dragRegion(-500);
    const dragged = editor.region;
    editor.record(LEFT_HALF);
    expect(editor.region).toEqual(dragged);
    expect(editor.count).toBe(3);
    editor.selectTool("crop");
    editor.record(WHOLE);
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

  it("out of the crop is counted by the photo, for another ratio", () => {
    editor.record(LEFT_HALF);
    editor.selectTool("split");
    editor.dragRegion(50);
    editor.setAspect("9:16");
    expect(editor.count).toBe(4);
    expect(editor.region.height).toBeCloseTo(1, 9);
  });

  // Straight down the turned crop, which is down and to the right on the photo.
  it("that lies in the turned crop takes another count in there", () => {
    editor = openStraightened(PHOTO, 30, { ...LEFT_HALF, zoom: 1.6 });
    const box = getNormalizedCrop(editor.state);
    editor.setCount(6);
    editor.dragRegion(Math.sin(Math.PI / 6) * 20, Math.cos(Math.PI / 6) * 20);
    editor.setCount(5);
    expect(editor.region.width).toBeCloseTo(box.width, 9);
  });

  // The crop is up against two edges, so the region that fills it is moved off
  // them, out of it by most of a pixel: it is in there all the same.
  it("stays in a straightened crop in the photo's corner, whatever is clicked again", () => {
    editor = openStraightened(PHOTO, -2, { zoom: 2.5, dx: 1e4, dy: 1e4 });
    const { x, y, width, height } = editor.regionPx;
    editor.dragCorner(x + width * 0.6, y + height * 0.6);
    editor.setAspect("1:1");
    const reshaped = editor.regionPx;
    expect(reshaped.width).toBeGreaterThan(150);
    for (let i = 0; i < 3; i++) {
      editor.setAspect("1:1");
      expect(editor.regionPx.width).toBeCloseTo(reshaped.width, 6);
      expect(Math.abs(editor.regionPx.x - reshaped.x)).toBeLessThan(0.5);
      expect(Math.abs(editor.regionPx.y - reshaped.y)).toBeLessThan(0.5);
    }
  });

  // A 9:1 strip of a portrait photo: nine panels 39 px high on the stage, less
  // than the crop tool's minimum, which is wider than the photo.
  it("keeps its panels, however small it is", () => {
    const portrait = { width: 2000, height: 3000 };
    editor = openStraightened(portrait, 0, { crop: { cx: 0.5, cy: 0.5, w: 1, h: 2000 / 9 / 3000 } });
    editor.setAspect("1:1");
    expect(editor.count).toBe(9);
    const strip = editor.region;
    const px = editor.regionPx;
    expect(px.height).toBeLessThan(40);
    editor.dragCorner(px.x + px.width - 60, px.y + px.height);
    editor.dragCorner(px.x + px.width, px.y + px.height);
    expect(editor.region).toEqual(near(strip));
    expect(editor.count).toBe(9);
  });

  describe("turned, past the photo's edge", () => {
    const tall = { width: 1000, height: 3000 };
    const ratio = () => (editor.region.width * tall.width) / (editor.region.height * tall.height);

    it("keeps its shape when another angle moves it", () => {
      editor = openEditor(tall);
      editor.selectTool("split");
      editor.setCount(10);
      editor.record({ freeAngle: 45 });
      editor.dragRegion(-10);
      const { x } = editor.region;
      expect(x).toBeLessThan(-0.05);
      editor.record({ freeAngle: 30 });
      expect(editor.region.x).toBeGreaterThan(x + 0.01);
      expect(editor.region.x).toBeLessThan(-0.01);
      expect(ratio()).toBeCloseTo(7.5, 9);
    });

    // However little that is: a panel would have a column of nothing.
    it("is inside again without the angle", () => {
      for (const by of [-0.4, 0.4]) {
        editor = openEditor(tall);
        editor.selectTool("split");
        editor.setCount(8);
        editor.record({ freeAngle: 45 });
        editor.dragRegion(by);
        expect(editor.region.x * by).toBeGreaterThan(0.0005);
        expect(editor.region.width).toBeCloseTo(1, 9);
        editor.record({ freeAngle: 0 });
        expect(editor.state.split.auto).toBe(false);
        expect(editor.region.x).toBeCloseTo(0, 9);
        expect(editor.region.width).toBeCloseTo(1, 9);
        expect(ratio()).toBeCloseTo(6, 9);
      }
    });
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

  // The default region of this crop is nearer the photo's edge than a drag may
  // leave it, so a move would shift it, were it only by 0.
  it("nor is either, of a straightened crop at the photo's edge", () => {
    editor = openStraightened({ width: 1200, height: 800 }, -45, { dx: 1e4 });
    const made = editor.region;
    const { steps } = editor;
    for (const move of [[], [[0, 0]], [[3, 2], [0, 0]], [[3, 2], [0, 0], [0, 0]]]) {
      editor.pressRegion();
      for (const [dx, dy] of move) editor.moveRegion(dx, dy);
      editor.releaseRegion();
      expect(editor.region).toEqual(made);
      expect(editor.state.split.auto).toBe(true);
      expect(editor.steps).toBe(steps);
    }
    // Back where it was pressed is not the end of a drag that is still held.
    editor.pressRegion();
    editor.moveRegion(3, 2);
    editor.moveRegion(0, 0);
    editor.moveRegion(30, 20);
    editor.releaseRegion();
    expect(editor.region.x).toBeGreaterThan(made.x + 0.01);
    expect(editor.steps).toBe(steps + 1);
  });

  it("nor is a press on a corner, which is bigger than a point", () => {
    const made = editor.region;
    for (const move of [[], [[0, 0]], [[-30, -20], [0, 0]]]) {
      editor.pressCorner();
      for (const [dx, dy] of move) editor.moveRegion(dx, dy);
      editor.releaseRegion();
      expect(editor.region).toEqual(made);
      expect(editor.state.split.auto).toBe(true);
      expect(editor.steps).toBe(1);
    }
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

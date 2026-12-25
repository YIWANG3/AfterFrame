// The split tool on the editor's own history: the slices it writes, what an undo leaves
// of the region, and what counts as an edit.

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
const prefs = vi.hoisted(() => ({ written: [] }));
vi.mock("../../../utils/prefs", async (original) => ({
  ...(await original()), writePref: (key, value) => prefs.written.push([key, value]), readPref: (key, fallback) => fallback,
}));

import { boardOf } from "../doc/commands";
import { getBasePlacement } from "../imageMath";
import { exportPixelsOf } from "../render/renderPlan";
import { BASE_STATE } from "../doc/testing/v1Edit";
import { splitBoxOf } from "./editorView";
import { useCarriedCrop } from "./useCarriedCrop";
import { useEditDocument } from "./useEditDocument";
import { useEditorView } from "./useEditorView";
import { rememberedSlices, useSplitTool } from "./useSplitTool";

const VIEWPORT = { width: 1000, height: 700 };
// Three 3:4 panels are 2250 of its 2600 px, so the default region can move.
const PHOTO = { width: 2600, height: 1000 };
const LEFT_HALF = { crop: { cx: 0.25, cy: 0.5, w: 0.5, h: 1 } };
const near = (rect, digits = 9) => Object.fromEntries(Object.entries(rect).map(([side, value]) => [side, expect.closeTo(value, digits)]));
// The default regions, normalized to the artboard: three 3:4 panels across the whole
// photo; two across its left half (1300 × 1000, so 867 of the 1000 high).
const IN_PHOTO = near({ x: 175 / 2600, y: 0, width: 2250 / 2600, height: 1 });
const IN_LEFT_HALF = near({ x: 0, y: 1 / 15, width: 1, height: 13 / 15 });
const LUT = { id: "lut-1", name: "Warm", strength: 0.8 };

const pointer = (x, y) => ({
  clientX: x, clientY: y, pointerId: 1, currentTarget: {}, preventDefault() {}, stopPropagation() {},
});

function openEditor(photo = PHOTO, viewport = VIEWPORT) {
  react.reset();
  prefs.written = [];
  let source = photo;
  const photoNow = () => ({ s1: { w: source.width, h: source.height }, source: null });
  let tool = "crop";
  let now;
  const Editor = () => {
    const edits = useEditDocument(useEditorView());
    const {
      edit, layout, editRef, apply, mapHistory, hasBegunRef, setPhoto, command, applyDoc, commitCurrent, layoutOf, historyIndexRef,
    } = edits;
    const carried = useCarriedCrop({ previewSource: source, editRef, apply, mapHistory });
    useLayoutEffect(() => {
      if (hasBegunRef.current) setPhoto(photoNow());
    }, [source]); // eslint-disable-line react-hooks/exhaustive-deps
    const box = layout?.size ? splitBoxOf(layout.size, viewport, getBasePlacement(viewport, source)) : null;
    const board = layout?.size ? exportPixelsOf(edit.doc, layout, { w: source.width, h: source.height }, { native: true }) : null;
    const split = useSplitTool({
      active: tool === "split", doc: edit.doc, layout, board, box,
      history: { command, applyDoc, commitCurrent, layoutOf, live: () => editRef.current, index: () => historyIndexRef.current },
      pointFromClient: (x, y) => ({ x, y }),
    });
    return { ...edits, split, carried, box };
  };
  const render = () => { now = react.render(Editor); };
  const run = (act) => { act(now); render(); };
  const seed = (slices = rememberedSlices()) => run((e) => {
    e.end();
    e.seed(BASE_STATE, { ...photoNow(), slices });
    e.carried.begin(source);
  });
  render();
  seed();
  // A point of the region on the stage, from its top left corner by fractions of it.
  const at = (fx = 0.5, fy = 0.5) => {
    const { x, y, width, height } = now.split.rectPx;
    return { x: x + fx * width, y: y + fy * height };
  };
  return {
    get split() { return now.split; },
    get region() { return now.split.rect; },
    get regionPx() { return now.split.rectPx; },
    get count() { return now.split.count; },
    get held() { return now.split.activeInteraction; },
    get box() { return now.box; },
    get slices() { return boardOf(now.edit.doc).slices; },
    get state() { return now.editorState; },
    get steps() { return now.history.length; },
    get step() { return now.historyIndex; },
    get canRedo() { return now.historyIndex < now.history.length - 1; },
    // The header's "Edited".
    get edited() { return now.edited; },
    selectTool: (next) => { tool = next; render(); },
    // Several things done before the next render.
    inOneTick: run,
    // Another rendition of the photo.
    show(next) {
      source = next;
      render();
    },
    // The editor closed: nothing is open, and no tool has been picked yet.
    close: () => run((e) => e.end()),
    // The editor closed and opened on another photo: in the crop tool, seeded anew.
    openNext() {
      this.selectTool("crop");
      seed();
    },
    record: (patch) => run((e) => e.record({ ...e.editorStateRef.current, ...patch })),
    // Written live, no step, as useCarriedCrop writes.
    applyLive: (patch) => run((e) => e.apply({ ...e.editorStateRef.current, ...patch })),
    commitCurrent: () => run((e) => e.commitCurrent()),
    undo: () => run((e) => e.undo()),
    redo: () => run((e) => e.redo()),
    setAspect: (key, custom) => run((e) => e.split.commitAspect(key, custom)),
    setCount: (count) => run((e) => e.split.commitCount(count)),
    resetRegion: () => run((e) => e.split.resetRegion()),
    // Pressed at a point of it, moved by px on the stage, let go of.
    pressRegion(from = at()) {
      this.from = from;
      run((e) => e.split.beginMove(pointer(from.x, from.y)));
    },
    moveRegion(dx, dy = 0) {
      const { x, y } = this.from;
      run((e) => e.split.handlePointerMove(pointer(x + dx, y + dy)));
    },
    releaseRegion: () => run((e) => e.split.handlePointerEnd(pointer(0, 0))),
    dragRegion(dx, dy = 0) {
      this.pressRegion();
      this.moveRegion(dx / 2, dy / 2);
      this.moveRegion(dx, dy);
      this.releaseRegion();
    },
    pressCorner() {
      this.from = at(1, 1);
      run((e) => e.split.beginResize("se", pointer(this.from.x, this.from.y)));
    },
    // The bottom right corner dragged by px; its last move and the release come before the
    // next render, as they can.
    dragCorner(dx, dy) {
      this.pressCorner();
      const { x, y } = this.from;
      run((e) => {
        e.split.handlePointerMove(pointer(x + dx, y + dy));
        e.split.handlePointerEnd(pointer(x + dx, y + dy));
      });
    },
  };
}

let editor;
beforeEach(() => { editor = openEditor(); });

describe("looking at a split", () => {
  it("is not an edit, and adds no step to the next commit", () => {
    editor.selectTool("split");
    expect(editor.region).toEqual(IN_PHOTO);
    expect([editor.steps, editor.edited, editor.slices.auto, editor.slices.region]).toEqual([1, false, true, null]);
    editor.commitCurrent();
    expect([editor.steps, editor.edited]).toEqual([1, false]);
  });

  it("leaves what was undone to be redone", () => {
    editor.record(LEFT_HALF);
    editor.undo();
    editor.selectTool("split");
    editor.commitCurrent();
    expect(editor.canRedo).toBe(true);
  });

  it("opens with the ratio last picked, a step of none", () => {
    editor.setAspect("1:1");
    expect(prefs.written.at(-1)).toEqual(["split.aspect", { aspectKey: "1:1", custom: { width: 3, height: 4 } }]);
    editor = openEditor();
    expect(editor.split.aspectKey).toBe("3:4"); // readPref is the default's here
  });
});

describe("the panels", () => {
  it("are of the artboard: as many as fit across it, in its middle, cut on its whole pixels", () => {
    editor.selectTool("split");
    expect([editor.count, editor.split.isAutoCount, editor.split.auto]).toEqual([3, true, true]);
    expect(editor.split.board).toEqual({ w: 2600, h: 1000 });
    expect(editor.split.windows).toEqual([175, 925, 1675].map((left) => ({ left, top: 0, width: 750, height: 1000 })));
    // On the artboard's box on the stage.
    const { box } = editor;
    expect(editor.regionPx).toEqual(near({ x: box.x + (175 / 2600) * box.width, y: box.y, width: (2250 / 2600) * box.width, height: box.height }, 6));
  });

  it("of a cropped photo are of the crop: the artboard is", () => {
    editor.record(LEFT_HALF);
    editor.selectTool("split");
    expect([editor.count, editor.region]).toEqual([2, IN_LEFT_HALF]);
    expect(editor.split.board).toEqual({ w: 1300, h: 1000 });
  });

  it("are none under a pixel wide", () => {
    editor = openEditor({ width: 1, height: 1000 });
    editor.selectTool("split");
    expect(editor.split.windows).toBeNull();
  });
});

describe("the split's own edits", () => {
  beforeEach(() => editor.selectTool("split"));

  it("a ratio is one, and writes the ratio it opens with next", () => {
    editor.setAspect("1:1");
    expect([editor.steps, editor.edited, editor.slices.aspectKey, editor.count]).toEqual([2, true, "1:1", 2]);
    editor.setAspect("custom", { width: 5, height: 7 });
    expect(editor.slices).toMatchObject({ aspectKey: "custom", custom: { w: 5, h: 7 } });
    expect(editor.split.custom).toEqual({ width: 5, height: 7 });
    expect(prefs.written.at(-1)).toEqual(["split.aspect", { aspectKey: "custom", custom: { width: 5, height: 7 } }]);
    editor.undo();
    expect(editor.slices.aspectKey).toBe("1:1");
  });

  it("the ratio it already has is not one", () => {
    editor.setAspect("3:4");
    expect(editor.steps).toBe(1);
  });

  it("a count is one, and none is back to as many as fit", () => {
    editor.setCount(5);
    expect([editor.steps, editor.count, editor.split.isAutoCount]).toEqual([2, 5, false]);
    editor.setCount(null);
    expect([editor.steps, editor.count, editor.split.isAutoCount]).toEqual([3, 3, true]);
  });

  it("a drag is one: live while it is held, a step as it is let go of", () => {
    editor.pressRegion();
    editor.moveRegion(-40);
    expect([editor.held, editor.steps, editor.slices.auto]).toEqual(["split-move", 1, false]);
    editor.releaseRegion();
    expect([editor.held, editor.steps, editor.step, editor.edited]).toEqual([null, 2, 1, true]);
    expect(editor.region.x).toBeLessThan(175 / 2600);
  });

  it("undone goes back to the default region, and redo to the dragged one", () => {
    editor.dragRegion(-40);
    const dragged = editor.region;
    editor.undo();
    expect([editor.region, editor.slices.auto, editor.edited]).toEqual([IN_PHOTO, true, false]);
    editor.redo();
    expect(editor.region).toEqual(dragged);
  });

  it("a press on the region is not one, nor on a corner", () => {
    editor.pressRegion();
    editor.releaseRegion();
    editor.pressCorner();
    editor.releaseRegion();
    expect([editor.steps, editor.slices.auto]).toEqual([1, true]);
  });

  it("a drag there and back is not one, of the default region nor of a dragged one", () => {
    editor.pressRegion();
    editor.moveRegion(-40);
    editor.moveRegion(0);
    editor.releaseRegion();
    expect([editor.steps, editor.slices.auto]).toEqual([1, true]);
    editor.dragRegion(-40);
    const dragged = editor.slices;
    editor.pressRegion();
    editor.moveRegion(30);
    editor.moveRegion(0);
    editor.releaseRegion();
    expect([editor.steps, editor.slices]).toEqual([2, dragged]);
  });

  it("a drag stops at the artboard's edge (D4)", () => {
    editor.dragRegion(-5000, 3000);
    expect(editor.region).toEqual(near({ x: 0, y: 0, width: 2250 / 2600, height: 1 }));
    editor.dragRegion(5000);
    expect(editor.region.x + editor.region.width).toBeCloseTo(1, 9);
  });

  it("a corner drag keeps the panels' shape, and a ratio then takes the largest of its shape about the region's centre", () => {
    editor.dragCorner(-200, -200);
    const small = editor.region;
    expect(small.width).toBeLessThan(2250 / 2600);
    expect((small.width * 2600) / (small.height * 1000)).toBeCloseTo(2.25, 9);
    expect(editor.count).toBe(3);
    editor.setAspect("1:1");
    expect(editor.region.height).toBeCloseTo(1, 9);
    expect(editor.region.width).toBeCloseTo(2000 / 2600, 9);
    // About its centre, which is too near the left edge for that: at the edge.
    expect(small.x + small.width / 2).toBeLessThan(1000 / 2600);
    expect(editor.region.x).toBeCloseTo(0, 9);
  });

  it("a ratio or a count in the tick of an undo is of the artboard that is back by then, not of the one shown", () => {
    for (const pick of [(e) => e.split.commitAspect("1:1"), (e) => e.split.commitCount(2)]) {
      const [apart, together] = [(undo) => { editor.inOneTick(undo); editor.inOneTick(pick); }, (undo) => editor.inOneTick((e) => { undo(e); pick(e); })].map((run) => {
        editor = openEditor();
        editor.selectTool("split");
        editor.dragRegion(-40);
        editor.record(LEFT_HALF); // of another shape: the region is the default one
        expect(editor.slices.auto).toBe(true);
        run((e) => e.undo());
        return editor.slices;
      });
      expect(apart).toMatchObject({ auto: false, region: expect.anything() });
      expect(together).toEqual(apart);
    }
  });

  it("Reset makes the region the default one again, and can be undone", () => {
    editor.dragRegion(-40);
    editor.resetRegion();
    expect([editor.region, editor.slices.auto, editor.steps]).toEqual([IN_PHOTO, true, 3]);
    editor.undo();
    expect(editor.slices.auto).toBe(false);
  });

  it("an undo while it is held leaves no step at its release", () => {
    editor.dragRegion(-40);
    editor.pressRegion();
    editor.moveRegion(30);
    editor.undo();
    editor.releaseRegion();
    expect([editor.steps, editor.step, editor.slices.auto]).toEqual([2, 0, true]);
  });
});

// ⌘Z with the mouse still down: the undo stands, and the drag is over. Taking the region
// back to where it was pressed, or letting it go there, puts back nothing the undo took.
describe("an undo or a redo while the region is held", () => {
  beforeEach(() => editor.selectTool("split"));

  it("a LUT undone stays undone back where the region was pressed", () => {
    editor.record({ lut: LUT });
    editor.pressRegion();
    editor.moveRegion(-40);
    editor.undo();
    expect([editor.state.lut, editor.step, editor.steps]).toEqual([null, 0, 2]);
    editor.moveRegion(0);
    editor.moveRegion(-60);
    editor.releaseRegion();
    expect([editor.state.lut, editor.step, editor.steps, editor.held, editor.slices.auto]).toEqual([null, 0, 2, null, true]);
    editor.redo();
    expect(editor.state.lut).toEqual(LUT);
  });

  it("a LUT undone stays undone with a dragged region, let go of where it began", () => {
    editor.dragRegion(-40);
    const dragged = editor.slices;
    editor.record({ lut: LUT });
    editor.pressRegion();
    editor.moveRegion(30);
    editor.undo();
    expect([editor.state.lut, editor.step, editor.steps]).toEqual([null, 1, 3]);
    editor.releaseRegion();
    expect([editor.state.lut, editor.step, editor.steps, editor.slices]).toEqual([null, 1, 3, dragged]);
    editor.redo();
    expect([editor.state.lut, editor.step]).toEqual([LUT, 2]);
  });

  it("a LUT redone stays redone, and the drag is no step", () => {
    editor.record({ lut: LUT });
    editor.undo();
    editor.pressRegion();
    editor.moveRegion(-40);
    editor.redo();
    expect([editor.state.lut, editor.step, editor.steps]).toEqual([LUT, 1, 2]);
    editor.moveRegion(0);
    editor.releaseRegion();
    expect([editor.state.lut, editor.step, editor.steps, editor.slices.auto]).toEqual([LUT, 1, 2, true]);
  });

  // Held where the step before has it: the document is that step's, the undo another step
  // all the same.
  it("an undo to the step whose region is held stands, back where the region was pressed too", () => {
    editor.dragRegion(-40);
    const before = editor.slices;
    editor.dragRegion(30);
    const after = editor.slices;
    editor.pressRegion();
    editor.moveRegion(-30);
    expect(editor.slices.region).toEqual(before.region);
    editor.undo();
    editor.moveRegion(0);
    editor.releaseRegion();
    expect([editor.held, editor.step, editor.steps, editor.slices]).toEqual([null, 1, 3, before]);
    editor.redo();
    expect(editor.slices).toEqual(after);
  });
});

describe("a drag of the region cut off before its end", () => {
  it.each([
    ["the region, by another tool", (e) => e.pressRegion(), () => editor.selectTool("crop")],
    ["a corner of it, by another tool", (e) => e.pressCorner(), () => editor.selectTool("crop")],
    ["the region, by closing the editor", (e) => e.pressRegion(), () => editor.openNext()],
  ])("%s: it is over, and the mouse leaves the region alone", (_what, press, cut) => {
    editor.selectTool("split");
    press(editor);
    editor.moveRegion(-40);
    cut();
    editor.selectTool("split");
    const { region, steps } = editor;
    editor.moveRegion(-80);
    editor.releaseRegion();
    expect([editor.held, editor.region, editor.steps]).toEqual([null, region, steps]);
  });

  it("by another tool, where it was moved to is a step of its own, as at its release", () => {
    editor.selectTool("split");
    editor.record({ lut: LUT });
    editor.pressRegion();
    editor.moveRegion(-40);
    const { region } = editor;
    editor.selectTool("crop");
    expect([editor.held, editor.steps, editor.step, editor.slices.auto, editor.region]).toEqual([null, 3, 2, false, region]);
    editor.undo();
    expect([editor.slices.auto, editor.state.lut]).toEqual([true, LUT]);
  });

  it("by another tool after another rendition of another shape, where it was moved to is a step all the same", () => {
    editor.selectTool("split");
    editor.record({ lut: LUT });
    editor.pressRegion();
    editor.moveRegion(-40);
    editor.show({ width: 2601, height: 1000 });
    const { region } = editor;
    editor.selectTool("crop");
    expect([editor.held, editor.steps, editor.step, editor.slices.auto, editor.region]).toEqual([null, 3, 2, false, region]);
    editor.undo();
    expect([editor.slices.auto, editor.state.lut]).toEqual([true, LUT]);
    editor.redo();
    expect([editor.slices.auto, editor.region]).toEqual([false, region]);
  });

  // The document is no longer the drag's, the artboard where it was: the drag is over at
  // the next move, and is a step with what was written, not left out of every step.
  it("by something else written live while it is held, a step at the next move", () => {
    editor.selectTool("split");
    editor.pressRegion();
    editor.moveRegion(-40);
    const { region } = editor;
    editor.applyLive({ lut: LUT });
    editor.moveRegion(-80);
    expect([editor.held, editor.steps, editor.step, editor.region, editor.state.lut]).toEqual([null, 2, 1, region, LUT]);
    editor.undo();
    expect([editor.slices.auto, editor.state.lut]).toEqual([true, null]);
  });

  it("by closing the editor, nothing of it is a step of what is open next", () => {
    editor.selectTool("split");
    editor.pressRegion();
    editor.moveRegion(-40);
    editor.close();
    editor.selectTool("crop");
    expect([editor.held, editor.steps]).toEqual([null, 0]);
  });
});

describe("another rendition of the photo", () => {
  beforeEach(() => editor.selectTool("split"));

  it("of the same shape while the region is held: the drag goes on", () => {
    editor.pressRegion();
    editor.moveRegion(-20);
    editor.show({ width: 1300, height: 500 });
    editor.moveRegion(-40);
    editor.releaseRegion();
    expect([editor.steps, editor.slices.auto]).toEqual([2, false]);
  });

  it("of another shape while it is held: let go of, the region as it is", () => {
    editor.pressRegion();
    editor.moveRegion(-20);
    const { slices } = editor;
    editor.show({ width: 2600, height: 1300 });
    editor.moveRegion(-60);
    expect([editor.held, editor.slices]).toEqual([null, slices]);
  });

  // Let go of where it was, that is a step of its own: undone, it is gone, and redone it
  // is back. Not left to join the next step, which would take it past the 0.5% rule.
  it("of another shape while it is held: where it was let go of is a step, which undo and redo take", () => {
    editor.record({ lut: LUT });
    editor.pressRegion();
    editor.moveRegion(-40);
    editor.show({ width: 2600, height: 1300 });
    editor.moveRegion(-60);
    const { region } = editor;
    expect([editor.held, editor.steps, editor.step, editor.slices.auto]).toEqual([null, 3, 2, false]);
    editor.undo();
    expect([editor.step, editor.slices.auto, editor.state.lut]).toEqual([1, true, LUT]);
    editor.redo();
    expect([editor.step, editor.slices.auto, editor.region]).toEqual([2, false, region]);
  });

  it.each([
    ["far", { width: 2600, height: 1300 }],
    ["by a few pixels", { width: 2604, height: 1001 }],
  ])("of another shape (%s) while it is held, let go of with no move after it: where it was is a step all the same", (_what, shape) => {
    editor.record({ lut: LUT });
    editor.pressRegion();
    editor.moveRegion(-40);
    editor.show(shape);
    editor.releaseRegion();
    const { region } = editor;
    expect([editor.held, editor.steps, editor.step, editor.slices.auto]).toEqual([null, 3, 2, false]);
    editor.undo();
    expect([editor.step, editor.slices.auto, editor.state.lut]).toEqual([1, true, LUT]);
    editor.redo();
    expect([editor.step, editor.slices.auto, editor.region]).toEqual([2, false, region]);
  });

  it("of another shape while it is held, then a crop of another shape: the crop's step makes the region the default", () => {
    editor.pressRegion();
    editor.moveRegion(-40);
    editor.show({ width: 2600, height: 1300 });
    editor.moveRegion(-60);
    expect([editor.steps, editor.slices.auto]).toEqual([2, false]);
    editor.selectTool("crop");
    editor.record(LEFT_HALF);
    expect([editor.steps, editor.slices.auto]).toEqual([3, true]);
    editor.undo();
    expect([editor.step, editor.slices.auto]).toEqual([1, false]);
  });

  it("leaves a dragged region where it is (N5)", () => {
    editor.dragRegion(-40);
    const { slices } = editor;
    editor.show({ width: 2600, height: 1300 });
    expect(editor.slices).toBe(slices);
  });
});

describe("a dragged region when the crop changes", () => {
  beforeEach(() => editor.selectTool("split"));

  it("stays where it is on the artboard while the artboard's shape is the same", () => {
    editor.dragRegion(-40);
    const { slices } = editor;
    editor.record({ crop: { cx: 0.45, cy: 0.5, w: 1, h: 1 }, aspectKey: "free" });
    editor.record({ crop: { cx: 0.5, cy: 0.5, w: 1, h: 1 } });
    expect(editor.slices).toBe(slices);
  });

  it("is the default one again in the step that changes its shape past 0.5%, and back with its undo", () => {
    editor.dragRegion(-40);
    const { slices } = editor;
    editor.record(LEFT_HALF);
    expect([editor.slices.auto, editor.region, editor.count]).toEqual([true, IN_LEFT_HALF, 2]);
    editor.undo();
    expect(editor.slices).toBe(slices);
  });
});

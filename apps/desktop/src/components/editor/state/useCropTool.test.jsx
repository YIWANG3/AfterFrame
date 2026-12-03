// The crop tool on its own: the gestures as the history sees them, whose geometry is
// cropGestures.js's (cropGestures.test.js, cropTurns.test.js), what is left of a drag
// that did not get to its end, and a window made another size.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => []);
vi.mock("./useViewportWheel", () => ({
  useViewportWheel: () => ({ flushCommit: () => calls.push("wheel"), cancelCommit: () => {} }),
}));

import { getBasePlacement } from "../imageMath";
import { centreTurn, editOf, keepTurn, panCrop, resizeCrop, straighten, zoomCrop } from "./cropGestures";
import { BASE_STATE, stateEquals } from "./editorStateModel";
import { useCropTool } from "./useCropTool";
import { useEditorHistory } from "./useEditorHistory";
import { useEditorView } from "./useEditorView";

const viewportSize = { width: 1440, height: 860 };
const previewSource = { width: 2200, height: 1467 };
const state = { ...BASE_STATE, crop: { cx: 0.46, cy: 0.47, w: 0.22, h: 0.21 } };
const ZOOM = 1.5;

// Just enough of a document for a component that draws nothing.
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root;
let result; // what the host's hooks returned last
beforeEach(() => {
  calls.length = 0;
  root = createRoot(stubDocument());
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function Host(props) {
  result = useCropTool(props);
  return null;
}
function CropTool(over = {}) {
  const props = {
    open: true, previewSource, viewportSize, editorStateRef: { current: state }, cropViewRef: { current: { zoom: ZOOM } },
    apply: () => calls.push("apply"), commitCurrent: () => calls.push("commit"),
    record: (next, view) => calls.push({ state: next, ...view }), layersRef: { current: [] }, ...over,
  };
  act(() => root.render(<Host {...props} />));
  return result;
}

describe("commitTransform", () => {
  const from = { state, zoom: ZOOM };

  it("is one step, after a wheel pan still waiting to be one", () => {
    const patch = { quarterTurns: 1, freeAngle: 0 };
    CropTool().commitTransform(patch);
    expect(calls).toEqual(["wheel", keepTurn(from, patch, previewSource, viewportSize)]);
  });

  it("starts from the crop and the zoom the wheel left, not from the ones last rendered", () => {
    const wheeled = { ...state, crop: { ...state.crop, cx: 0.6 } };
    const patch = { flipX: true };
    CropTool({ editorStateRef: { current: wheeled }, cropViewRef: { current: { zoom: 2 } } }).commitTransform(patch);
    expect(calls[1]).toEqual(keepTurn({ state: wheeled, zoom: 2 }, patch, previewSource, viewportSize));
    expect([calls[1].zoom, calls[1].state.crop.cx]).toEqual([2, 0.4]);
  });

  it("puts the crop back to a centred one when the photo has a layer, which does not follow a turn yet", () => {
    for (const layer of [{ type: "text" }, { type: "sticker" }, { type: "overlay" }]) {
      calls.length = 0;
      const patch = { quarterTurns: 1, freeAngle: 0 };
      CropTool({ layersRef: { current: [layer] } }).commitTransform(patch);
      expect(calls).toEqual(["wheel", centreTurn(from, patch, previewSource, viewportSize)]);
      expect(calls[1]).not.toEqual(keepTurn(from, patch, previewSource, viewportSize));
    }
  });

  it("does nothing until the photo is decoded", () => {
    CropTool({ previewSource: null }).commitTransform({ flipX: true });
    expect(calls).toEqual([]);
  });
});

// On the editor's own history, with the hooks as the editor calls them.
const transformed = { ...previewSource };
function Editor({ open, size = viewportSize }) {
  const view = useEditorView();
  const history = useEditorHistory(view);
  const { editorStateRef, apply, record, layersRef } = history;
  const crop = useCropTool({
    open, previewSource, transformedPreview: transformed, viewportSize: size, placement: getBasePlacement(size, transformed),
    viewportRef: { current: null }, editorStateRef, cropViewRef: view.cropViewRef, setCropView: view.setCropView,
    pointFromClient: (x, y) => ({ x, y }), apply, record, layersRef,
    commitCurrent: () => {
      calls.push("commit");
      history.commitCurrent();
    },
  });
  result = { ...crop, ...history, ...view };
  return null;
}
const pointer = (x, y) => ({ pointerId: 1, clientX: x, clientY: y, currentTarget: {}, preventDefault() {}, stopPropagation() {} });

for (const mode of ["plain", "StrictMode"]) {
  describe(`a drag cut off before its end (${mode})`, () => {
    const show = (open) => act(() => {
      const editor = <Editor open={open} />;
      root.render(mode === "StrictMode" ? <StrictMode>{editor}</StrictMode> : editor);
    });
    // A photo just opened, as the editor seeds it.
    const seed = (patch) => act(() => {
      result.syncHistory([], -1);
      result.record({ ...state, ...patch }, { zoom: ZOOM });
    });
    const now = () => ({
      edit: result.editorStateRef.current, shown: result.editorState, length: result.history.length, index: result.historyIndex,
    });
    const LAST = { flipX: true, lut: { id: "L", strength: 1 } };
    const drags = {
      "a handle of the box": { begin: () => result.beginCropResize("e", pointer(800, 400)), during: "crop-resize" },
      "the photo under it": { begin: () => result.beginImagePan(pointer(800, 400)), during: "image-pan" },
    };

    for (const [name, { begin, during }] of Object.entries(drags)) {
      it(`${name}, by closing the editor: it is over on the next photo, which the mouse leaves alone`, () => {
        show(true);
        seed(LAST);
        act(begin);
        act(() => result.handlePointerMove(pointer(770, 400)));
        expect(result.activeInteraction).toBe(during);
        expect(result.editorState).not.toEqual({ ...state, ...LAST });

        show(false);
        show(true);
        seed({});
        const before = now();
        expect(result.activeInteraction).toBe(null);
        act(() => result.handlePointerMove(pointer(700, 380)));
        expect(now()).toEqual(before);
        act(() => result.handlePointerEnd(pointer(700, 380)));
        expect(now()).toEqual(before);
        expect(before).toMatchObject({ edit: { flipX: false, lut: null }, length: 1, index: 0 });
      });

      it(`${name}, by the Split tool: it is over back in Crop, the photo where it was left`, () => {
        show(true);
        seed(LAST);
        act(begin);
        act(() => result.handlePointerMove(pointer(770, 400)));
        show(false);
        const left = now();
        show(true);
        expect(result.activeInteraction).toBe(null);
        act(() => result.handlePointerMove(pointer(700, 380)));
        act(() => result.handlePointerEnd(pointer(700, 380)));
        expect(now()).toEqual(left);
      });
    }

    it("the angle ruler, by closing the editor: Done on the next photo has nothing of it to record", () => {
      show(true);
      seed(LAST);
      act(() => result.beginAngleDrag());
      act(() => result.updateAngle(5));

      show(false);
      show(true);
      seed({});
      act(() => result.record({ ...state, flipY: true }));
      act(() => result.undo());
      const before = now();
      calls.length = 0;
      act(() => result.endAngleDrag());
      expect(calls).toEqual([]);
      expect(now()).toEqual(before);
      expect(before).toMatchObject({ length: 2, index: 0 });
    });

    it("one that ends as it should is a step, and so is the ruler's", () => {
      show(true);
      seed({});
      act(drags["a handle of the box"].begin);
      act(() => result.handlePointerMove(pointer(770, 400)));
      act(() => result.handlePointerEnd(pointer(770, 400)));
      expect(result.activeInteraction).toBe(null);
      expect(now()).toMatchObject({ length: 2, index: 1 });
      act(() => result.beginAngleDrag());
      act(() => result.updateAngle(5));
      act(() => result.endAngleDrag());
      expect(now()).toMatchObject({ length: 3, index: 2 });
    });
  });
}

for (const mode of ["plain", "StrictMode"]) {
  const show = (size) => act(() => {
    const editor = <Editor open size={size} />;
    root.render(mode === "StrictMode" ? <StrictMode>{editor}</StrictMode> : editor);
  });
  const placement = getBasePlacement(viewportSize, transformed);
  const start = editOf(state, { zoom: ZOOM });
  // A photo opened and cropped, two steps.
  function open(patch = {}) {
    show(viewportSize);
    act(() => {
      result.syncHistory([], -1);
      result.record(BASE_STATE, { zoom: 1 });
    });
    act(() => result.record({ ...state, ...patch }, { zoom: ZOOM }));
    calls.length = 0;
  }
  const at = () => [result.historyIndex, result.history.length];
  const move = (x, y) => act(() => result.handlePointerMove(pointer(x, y)));
  const release = (x, y) => act(() => result.handlePointerEnd(pointer(x, y)));
  const press = {
    "a handle of the box": () => act(() => result.beginCropResize("e", pointer(800, 400))),
    "the photo under it": () => act(() => result.beginImagePan(pointer(800, 400))),
  };

  describe(`a drag (${mode})`, () => {
    it("is the gesture from where it began, at every move", () => {
      open();
      press["the photo under it"]();
      for (const [x, y] of [[830, 380], [700, 500], [803, 402]]) {
        move(x, y);
        expect(result.editorState.crop).toEqual(panCrop(start, x - 800, y - 400, transformed, placement).crop);
        expect(result.cropView.zoom).toBe(ZOOM);
      }
      release(803, 402);
      expect(at()).toEqual([2, 3]);
      const edit = editOf(result.editorStateRef.current, result.cropViewRef.current);
      press["a handle of the box"]();
      for (const x of [820, 1300, 760]) {
        move(x, 400);
        const to = resizeCrop(edit, "e", { x, y: 400 }, "free", transformed, placement);
        expect(result.editorState.crop).toEqual(to.crop);
        expect(result.cropView.zoom).toBe(to.zoom);
      }
      release(760, 400);
      expect(at()).toEqual([3, 4]);
    });

    it("pressed and let go of is no step, and the edit as it was", () => {
      for (const begin of Object.values(press)) {
        open();
        const before = result.editorStateRef.current;
        begin();
        release(800, 400);
        expect(result.editorStateRef.current).toBe(before);
        expect([at(), calls]).toEqual([[1, 2], []]);
      }
      // Moved and moved back, too: to the bit.
      open();
      press["the photo under it"]();
      move(900, 300);
      move(800, 400);
      release(800, 400);
      expect([at(), calls, result.editorState]).toEqual([[1, 2], [], state]);
    });

    it("undone in the middle of it and let go of: the steps there were, and the redo", () => {
      for (const begin of Object.values(press)) {
        for (const moved of [false, true]) {
          open();
          begin();
          if (moved) move(830, 380);
          act(() => result.undo());
          release(830, 380);
          expect(at()).toEqual([0, 2]);
          expect(stateEquals(result.editorState, BASE_STATE)).toBe(true);
          act(() => result.redo());
          expect([at(), result.editorState, result.cropView]).toEqual([[1, 2], state, { zoom: ZOOM }]);
        }
      }
    });

    it("goes on in a window made another size, by what the pointer says in that one", () => {
      const other = { width: 1080, height: 720 };
      const there = getBasePlacement(other, transformed);
      open();
      press["the photo under it"]();
      move(830, 380);
      const before = result.editorStateRef.current;
      show(other);
      expect(result.editorStateRef.current).toBe(before);
      move(840, 390);
      expect(result.editorState.crop).toEqual(panCrop(start, 40, -10, transformed, there).crop);
      release(840, 390);
      expect(at()).toEqual([2, 3]);

      const edit = editOf(result.editorStateRef.current, result.cropViewRef.current);
      press["a handle of the box"]();
      show(viewportSize);
      move(850, 400);
      const to = resizeCrop(edit, "e", { x: 850, y: 400 }, "free", transformed, placement);
      expect([result.editorState.crop, result.cropView.zoom]).toEqual([to.crop, to.zoom]);
    });
  });

  describe(`a window made another size (${mode})`, () => {
    const SIZES = [{ width: 1600, height: 900 }, { width: 1080, height: 720 }, { width: 390, height: 700 }];

    for (const [name, patch] of Object.entries({
      "the whole photo": { crop: BASE_STATE.crop, flipX: true }, "a part of it": {}, "a part of it, straightened": { freeAngle: 8 },
    })) {
      it(`changes nothing of the edit, its steps or its zoom: ${name}`, () => {
        open(patch);
        act(() => result.undo());
        const { editorStateRef: { current: edit }, historyRef: { current: steps }, cropViewRef: { current: view } } = result;
        for (const size of SIZES) {
          show(size);
          expect(result.editorStateRef.current).toBe(edit);
          expect(result.historyRef.current).toBe(steps);
          expect(result.cropViewRef.current).toBe(view);
        }
        act(() => result.commitCurrent());
        expect(at()).toEqual([0, 2]);
        act(() => result.redo());
        expect([result.editorState, result.cropView]).toEqual([{ ...state, ...patch }, { zoom: ZOOM }]);
      });
    }
  });

  describe(`the panel (${mode})`, () => {
    it("the ratio is one step, and none when it has it already", () => {
      for (const freeAngle of [0, 6]) {
        open({ crop: { ...state.crop, cx: 0.5, cy: 0.5 }, freeAngle });
        act(() => result.commitAspect("1:1"));
        expect(at()).toEqual([2, 3]);
        const { editorStateRef: { current: edit }, cropViewRef: { current: view } } = result;
        expect((edit.crop.w * transformed.width) / (edit.crop.h * transformed.height)).toBeCloseTo(1, 9);
        expect(edit).toMatchObject({ aspectKey: "1:1", freeAngle });
        // Zoomed in on it: that stays too.
        act(() => result.setCropView({ zoom: view.zoom * 1.2 }));
        for (let i = 0; i < 3; i++) act(() => result.commitAspect("1:1"));
        expect([at(), result.editorState, result.cropView.zoom]).toEqual([[2, 3], edit, view.zoom * 1.2]);
      }
    });

    it("the zoom slider and the ruler are live, and from where they are, not from where they began", () => {
      open();
      act(() => result.updateZoom(2));
      act(() => result.updateZoom(3));
      let to = zoomCrop(zoomCrop(start, 2, transformed), 3, transformed);
      expect([result.editorState.crop, result.cropView.zoom]).toEqual([to.crop, to.zoom]);
      expect(at()).toEqual([1, 2]);
      act(() => result.beginAngleDrag());
      act(() => result.updateAngle(10));
      act(() => result.updateAngle(4));
      to = straighten(straighten(to, 10, transformed), 4, transformed);
      expect(result.editorState).toMatchObject({ crop: to.crop, freeAngle: 4 });
      expect(result.cropView.zoom).toBe(to.zoom);
      act(() => result.endAngleDrag());
      expect(at()).toEqual([2, 3]);
    });
  });
}

it("waits for a stage: there is none to put a crop on before it is measured", () => {
  const tool = CropTool({ transformedPreview: transformed, placement: null, pointFromClient: () => ({ x: 0, y: 0 }) });
  act(() => {
    tool.beginImagePan(pointer(0, 0));
    tool.handlePointerMove(pointer(9, 9));
    tool.handlePointerEnd(pointer(9, 9));
    tool.updateZoom(2);
    tool.updateAngle(2);
    tool.commitAspect("1:1");
  });
  expect(calls).toEqual([]);
});

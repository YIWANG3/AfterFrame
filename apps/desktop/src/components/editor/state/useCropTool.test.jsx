// The crop tool on its own: the turn and mirror as the history sees them, whose
// geometry is transformCrop's (transformCrop.test.js), what is left of a drag
// that did not get to its end, and the crop on a stage of another size.

import { act, StrictMode, useEffect, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => []);
vi.mock("./useViewportWheel", () => ({
  useViewportWheel: () => ({ flushCommit: () => calls.push("wheel"), cancelCommit: () => {} }),
}));

import { getBasePlacement, getImageRect, getNormalizedCrop } from "../imageMath";
import { BASE_STATE } from "./editorStateModel";
import { centreCrop, transformCrop } from "./transformCrop";
import { useCropTool } from "./useCropTool";
import { useEditorHistory } from "./useEditorHistory";
import { useEditorView } from "./useEditorView";

const viewportSize = { width: 1440, height: 860 };
const previewSource = { width: 2200, height: 1467 };
const state = {
  ...BASE_STATE, cropRect: { x: 500, y: 300, width: 300, height: 200 }, imageZoom: 1.5, imageOffsetX: 60, imageOffsetY: 30,
};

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
    open: true, previewSource, viewportSize, editorState: state, editorStateRef: { current: state },
    apply: () => calls.push("apply"), commitCurrent: () => calls.push("commit"),
    record: (next) => calls.push(next), layersRef: { current: [] }, ...over,
  };
  act(() => root.render(<Host {...props} />));
  return result;
}

describe("commitTransform", () => {
  it("is one step, after a wheel zoom still waiting to be one", () => {
    const patch = { quarterTurns: 1, freeAngle: 0 };
    CropTool().commitTransform(patch);
    expect(calls).toEqual(["wheel", transformCrop(state, patch, previewSource, viewportSize)]);
  });

  it("starts from the state the wheel left, not from the one last rendered", () => {
    const wheeled = { ...state, imageZoom: 2 };
    CropTool({ editorStateRef: { current: wheeled } }).commitTransform({ flipX: true });
    expect(calls[1].imageZoom).toBe(2);
  });

  it("puts the crop back to a centred one when the photo has a layer, which does not follow a turn yet", () => {
    for (const layer of [{ type: "text" }, { type: "sticker" }, { type: "overlay" }]) {
      calls.length = 0;
      const patch = { quarterTurns: 1, freeAngle: 0 };
      CropTool({ layersRef: { current: [layer] } }).commitTransform(patch);
      expect(calls).toEqual(["wheel", centreCrop(state, patch, previewSource, viewportSize)]);
      expect(calls[1]).not.toEqual(transformCrop(state, patch, previewSource, viewportSize));
    }
  });

  it("does nothing until the photo is decoded", () => {
    CropTool({ previewSource: null }).commitTransform({ flipX: true });
    expect(calls).toEqual([]);
  });
});

// On the editor's own history, with the hooks as the editor calls them.
const transformed = { ...previewSource };
function Editor({ open }) {
  const history = useEditorHistory(useEditorView());
  const { editorState, editorStateRef, apply, record, mapHistory, layersRef } = history;
  const placement = getBasePlacement(viewportSize, transformed);
  const crop = useCropTool({
    open, previewSource, transformedPreview: transformed, viewportSize, placement,
    imageRect: getImageRect(editorState, transformed, placement), viewportRef: { current: null },
    editorState, editorStateRef, pointFromClient: (x, y) => ({ x, y }), apply, record, mapHistory, layersRef,
    commitCurrent: () => {
      calls.push("commit");
      history.commitCurrent();
    },
  });
  result = { ...crop, ...history };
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
      result.record({ ...state, ...patch });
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
      act(() => result.record({ ...state, imageOffsetX: 40 }));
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

// The same with a stage of `size`. The browser may paint between a commit and its
// passive effects: what the edit is by the first of those is what can be seen.
let seen; // the part of the photo the crop keeps on each stage
let renders; // and in each render, with whether the crop is said to be in its place
function Stage({ size }) {
  const { editorState, editorStateRef, apply, record, mapHistory, layersRef, commitCurrent } = useEditorHistory(useEditorView());
  const placement = useMemo(() => getBasePlacement(size, transformed), [size]);
  const keeps = (edit) => edit.cropRect && getNormalizedCrop(edit, getImageRect(edit, transformed, placement));
  useEffect(() => { seen.push(keeps(editorStateRef.current)); }, [size]); // eslint-disable-line react-hooks/exhaustive-deps
  const { cropPlaced } = useCropTool({
    open: true, previewSource, transformedPreview: transformed, viewportSize: size, placement,
    imageRect: getImageRect(editorState, transformed, placement), viewportRef: { current: null },
    editorState, editorStateRef, pointFromClient: (x, y) => ({ x, y }), apply, record, mapHistory, layersRef, commitCurrent,
  });
  result = { record, editorState, editorStateRef, keeps };
  renders.push({ cropPlaced, kept: keeps(editorState) });
  return null;
}

describe("a stage of another size", () => {
  const SIZES = [{ width: 1600, height: 900 }, { width: 1080, height: 720 }, { width: 1300, height: 860 }];
  const whole = getImageRect(BASE_STATE, transformed, getBasePlacement(viewportSize, transformed));
  const crops = {
    "the whole photo": { cropRect: whole },
    "a part of it": { cropRect: state.cropRect, imageZoom: 1.5, imageOffsetX: 60, imageOffsetY: 30 },
    "a part of it, straightened": { cropRect: state.cropRect, imageZoom: 1.5, imageOffsetX: 60, imageOffsetY: 30, freeAngle: 8 },
  };

  for (const mode of ["plain", "StrictMode"]) {
    for (const [name, crop] of Object.entries(crops)) {
      it(`has ${name} in the crop before anything of it is seen (${mode})`, () => {
        const show = (size) => act(() => {
          const stage = <Stage size={size} />;
          root.render(mode === "StrictMode" ? <StrictMode>{stage}</StrictMode> : stage);
        });
        seen = [];
        renders = [];
        show(viewportSize);
        act(() => result.record({ ...BASE_STATE, ...crop }));
        const kept = result.keeps(result.editorState);
        for (const size of SIZES) {
          seen = [];
          renders = [];
          show(size);
          expect(seen).toHaveLength(1);
          // What is drawn while rendering goes by it: the crop it renders is the crop,
          // or it says so.
          expect(renders[0].cropPlaced, `${size.width}`).toBe(false);
          expect(renders.at(-1).cropPlaced).toBe(true);
          for (const { cropPlaced, kept: now } of renders) {
            const off = Math.max(...["x", "y", "width", "height"].map((side) => Math.abs(now[side] - kept[side])));
            if (cropPlaced) expect(off, `${size.width}`).toBeLessThan(1e-9);
          }
          for (const now of [seen[0], result.keeps(result.editorState)]) {
            for (const side of ["x", "y", "width", "height"]) expect(now[side], `${size.width}: ${side}`).toBeCloseTo(kept[side], 9);
          }
        }
      });
    }
  }
});

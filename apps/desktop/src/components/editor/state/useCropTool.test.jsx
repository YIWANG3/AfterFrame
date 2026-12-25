// The crop tool on its own: the gestures as the history sees them, whose geometry is
// cropGestures.js's (cropGestures.test.js, cropTurns.test.js), what is left of a drag
// that did not get to its end, and a window made another size or another rendition of
// the photo in the middle of one.

import { act, StrictMode, useLayoutEffect, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => []);
const cancelCommit = vi.hoisted(() => vi.fn());
vi.mock("./useViewportWheel", () => ({
  useViewportWheel: () => ({ flushCommit: () => calls.push("wheel"), cancelCommit }),
}));

import { geometryFromLegacy, mirrorGeometry, turnGeometry } from "../../../../shared/editGeometry.mjs";
import { photoOf as photoNodeOf } from "../doc/commands";
import { componentFromBuiltin } from "../doc/components";
import { frameOf, placedOf } from "../doc/frameCommands";
import { getBasePlacement } from "../imageMath";
import {
  carryCrop, editOf, minZoomOf, panCrop, resizeCrop, screenCrop, straighten, turnedSize, turnEdit, zoomCrop,
} from "./cropGestures";
import { stateEquals } from "./editorStateModel";
import { BASE_STATE } from "../doc/testing/v1Edit";
import { useCarriedCrop } from "./useCarriedCrop";
import { useCropTool } from "./useCropTool";
import { useEditDocument } from "./useEditDocument";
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
  cancelCommit.mockClear();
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
    recordGeometry: (geometry, view) => calls.push({ geometry, ...view }),
    geometryRef: { current: geometryFromLegacy(state) }, ...over,
  };
  act(() => root.render(<Host {...props} />));
  return result;
}

const LEFT = (geometry) => turnGeometry(geometry, -1);
const RIGHT = (geometry) => turnGeometry(geometry, 1);
const FLIP_H = (geometry) => mirrorGeometry(geometry, "h");

describe("commitTurn", () => {
  const from = { geometry: geometryFromLegacy(state), zoom: ZOOM };
  const turnOf = (edit, change) => turnEdit(edit, change(edit.geometry), previewSource, viewportSize);

  it("is one step, after a wheel pan still waiting to be one", () => {
    CropTool().commitTurn(RIGHT);
    expect(calls).toEqual(["wheel", turnOf(from, RIGHT)]);
  });

  it("starts from the crop and the zoom the wheel left, not from the ones last rendered", () => {
    const wheeled = { geometry: geometryFromLegacy({ ...state, crop: { ...state.crop, cx: 0.6 } }), zoom: 2 };
    CropTool({ geometryRef: { current: wheeled.geometry }, cropViewRef: { current: { zoom: 2 } } }).commitTurn(FLIP_H);
    expect(calls[1]).toEqual(turnOf(wheeled, FLIP_H));
    expect([calls[1].zoom, calls[1].geometry.crop.cx]).toEqual([2, 0.4]);
  });

  it("does nothing until the photo is decoded", () => {
    CropTool({ previewSource: null }).commitTurn(FLIP_H);
    expect(calls).toEqual([]);
  });
});

// On the editor's own history, with the hooks as the editor calls them.
const transformed = { ...previewSource };
const photoOf = ({ width, height }) => ({ s1: { w: width, h: height }, source: null });
const applied = []; // what the crop tool gave the history with each state it applied
function Editor({ open, size = viewportSize, source = previewSource }) {
  const view = useEditorView();
  const edits = useEditDocument(view);
  const {
    editorState: { quarterTurns }, editorStateRef, geometryRef, editRef, apply, record, recordGeometry, mapHistory,
    baseSnapshotRef, setPhoto,
  } = edits;
  const transformedPreview = useMemo(() => source && turnedSize({ quarterTurns }, source), [source, quarterTurns]);
  const carried = useCarriedCrop({ previewSource: source, editRef, apply, mapHistory });
  useLayoutEffect(() => {
    if (baseSnapshotRef.current && source) setPhoto(photoOf(source));
  }, [source]); // eslint-disable-line react-hooks/exhaustive-deps
  const crop = useCropTool({
    open, previewSource: source, transformedPreview, viewportSize: size, placement: getBasePlacement(size, transformedPreview),
    viewportRef: { current: null }, editorStateRef, cropViewRef: view.cropViewRef, setCropView: view.setCropView,
    pointFromClient: (x, y) => ({ x, y }), record, recordGeometry, geometryRef, editRef,
    apply: (next, options) => {
      applied.push(options);
      apply(next, options);
    },
    commitCurrent: () => {
      calls.push("commit");
      edits.commitCurrent();
    },
  });
  result = { ...crop, ...edits, ...view, carried };
  return null;
}
// A photo just opened, as the editor seeds it, and zoomed in on.
function seedAt(zoom, first, source = previewSource) {
  result.end();
  result.seed(first, photoOf(source));
  if (zoom !== 1) result.setCropView({ zoom });
}
const pointer = (x, y) => ({ pointerId: 1, clientX: x, clientY: y, currentTarget: {}, preventDefault() {}, stopPropagation() {} });

for (const mode of ["plain", "StrictMode"]) {
  describe(`a drag cut off before its end (${mode})`, () => {
    const show = (open) => act(() => {
      const editor = <Editor open={open} />;
      root.render(mode === "StrictMode" ? <StrictMode>{editor}</StrictMode> : editor);
    });
    const seed = (patch) => act(() => seedAt(ZOOM, { ...state, ...patch }));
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
  const show = (size, source) => act(() => {
    const editor = <Editor open size={size} source={source} />;
    root.render(mode === "StrictMode" ? <StrictMode>{editor}</StrictMode> : editor);
  });
  const placement = getBasePlacement(viewportSize, transformed);
  const start = editOf(state, { zoom: ZOOM });
  // A photo opened and cropped, two steps.
  function open(patch = {}) {
    show(viewportSize);
    act(() => seedAt(1, BASE_STATE));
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
        const to = resizeCrop(edit, "e", { x, y: 400 }, { aspectKey: "free" }, transformed, placement);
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
      const to = resizeCrop(edit, "e", { x: 850, y: 400 }, { aspectKey: "free" }, transformed, placement);
      expect([result.editorState.crop, result.cropView.zoom]).toEqual([to.crop, to.zoom]);
    });
  });

  // The largest box of a ratio: pulled out by a corner there is no more of the photo to
  // take, and only the zoom changes.
  describe(`a handle of the largest box of its ratio (${mode})`, () => {
    // What the crop was made at, and the zoom the wheel made of it since.
    const WHEELED = 1.1;
    let square, corner;
    function openSquare() {
      open({ crop: BASE_STATE.crop });
      act(() => result.setCropView({ zoom: 1 }));
      act(() => result.commitAspect("1:1"));
      act(() => result.setCropView({ zoom: WHEELED }));
      square = result.editorState;
      expect(at()).toEqual([1, 2]);
      const { cropRect } = screenCrop(editOf(square, { zoom: WHEELED }), transformed, placement);
      corner = { x: cropRect.x + cropRect.width, y: cropRect.y + cropRect.height };
      act(() => result.beginCropResize("se", pointer(corner.x, corner.y)));
    }
    const pull = (by) => move(corner.x + by, corner.y + by);

    it("out and in again past where it was: undo is the box, at the zoom from before the drag", () => {
      for (const path of [[20, -15], [30, 90, 150, 60, -40, -100]]) {
        openSquare();
        path.forEach(pull);
        release(0, 0);
        expect(at()).toEqual([2, 3]);
        const smaller = result.editorState.crop;
        expect(smaller.w).toBeLessThan(square.crop.w);
        act(() => result.undo());
        expect([result.editorState, result.cropView]).toEqual([square, { zoom: WHEELED }]);
        act(() => result.redo());
        expect(result.editorState.crop).toEqual(smaller);
      }
    });

    it("out, and let go of there: the view is zoomed, which is no step, and undo takes back the edit before it", () => {
      openSquare();
      pull(100);
      release(0, 0);
      const { zoom } = result.cropView;
      expect(zoom).toBeGreaterThan(WHEELED * 1.1);
      expect([at(), result.editorState]).toEqual([[1, 2], square]);
      act(() => result.undo());
      expect([at(), result.editorState.crop, result.editorState.aspectKey]).toEqual([[0, 2], BASE_STATE.crop, "free"]);
      act(() => result.redo());
      expect([at(), result.editorState, result.cropView]).toEqual([[1, 2], square, { zoom }]);
    });
  });

  describe(`in the middle of a drag (${mode})`, () => {
    // A RAW's embedded JPEG, and its own render of another shape.
    const EMBEDDED = { width: 2200, height: 1238 };
    const RENDER = { width: 2200, height: 1467 };
    const shapeOn = ({ crop }, { width, height }) => (crop.w * width) / (crop.h * height);
    const SMALL_SQUARE = { ...BASE_STATE, aspectKey: "1:1", crop: { cx: 0.4, cy: 0.5, w: (0.5 * 1238) / 2200, h: 0.5 } };

    function openEmbedded() {
      show(viewportSize, EMBEDDED);
      act(() => {
        result.carried.end();
        seedAt(1, BASE_STATE, EMBEDDED);
        result.carried.begin(EMBEDDED);
      });
      act(() => result.record(SMALL_SQUARE, { zoom: ZOOM }));
      calls.length = 0;
    }
    const swap = () => {
      show(viewportSize, null); // while it is decoded
      move(500, 500); // nothing to put a crop on
      show(viewportSize, RENDER);
    };

    for (const [name, begin] of Object.entries(press)) {
      it(`another rendition of the photo: ${name} goes on from the crop on that`, () => {
        for (const onwards of [true, false]) {
          openEmbedded();
          begin();
          move(780, 400);
          const carried = carryCrop(result.editorState, EMBEDDED, RENDER, true);
          swap();
          expect(result.editorState).toEqual(carried);
          if (onwards) {
            move(770, 400);
            move(760, 400);
            expect(result.editorState.crop).not.toEqual(carried.crop);
          }
          release(760, 400);
          const dragged = result.editorState;
          expect(at()).toEqual([2, 3]);
          act(() => result.undo());
          expect(result.editorState).toEqual(carryCrop(SMALL_SQUARE, EMBEDDED, RENDER, true));
          act(() => result.redo());
          expect(result.editorState).toEqual(dragged);
        }
      });

    }

    it("another rendition of the photo: what was moved before it came is a step, and nothing moved is none", () => {
      openEmbedded();
      press["the photo under it"]();
      move(780, 400);
      swap();
      move(760, 400); // from here it goes on
      release(760, 400);
      expect(at()).toEqual([2, 3]);
      openEmbedded();
      press["the photo under it"]();
      swap();
      move(760, 400);
      release(760, 400);
      expect(at()).toEqual([1, 2]);
    });

    // A camera's margins are worked out from the document the drag began on
    // (transition.writeState): once another rendition has come, from the one on that.
    it("another rendition of the photo: the moves after it go by the document on that", () => {
      for (const begin of Object.values(press)) {
        openEmbedded();
        const began = result.editRef.current.doc;
        applied.length = 0;
        begin();
        move(780, 400);
        swap();
        const carried = result.editRef.current.doc;
        expect(carried).not.toBe(began);
        move(770, 400);
        move(760, 400);
        release(760, 400);
        expect(applied.length).toBe(3);
        expect(applied[0].from).toBe(began);
        for (const { from } of applied.slice(1)) expect(from).toBe(carried);
      }
    });

    it("a 1:1 crop is 1:1 on the other rendition, by a handle too", () => {
      for (const begin of Object.values(press)) {
        openEmbedded();
        begin();
        move(790, 395);
        swap();
        move(780, 390);
        move(775, 385);
        release(775, 385);
        expect(shapeOn(result.editorState, RENDER)).toBeCloseTo(1, 9);
        expect(result.editorState.aspectKey).toBe("1:1");
      }
    });

    it("an undone turn: the next move is of the box as the drag has it turned", () => {
      for (const moves of [1, 2]) {
        open({ crop: BASE_STATE.crop });
        act(() => result.commitAspect("1:1"));
        act(() => result.commitTurn(RIGHT));
        const turned = turnedSize({ quarterTurns: 1 }, previewSource);
        const edit = editOf(result.editorState, result.cropView);
        const there = getBasePlacement(viewportSize, turned);
        const { cropRect } = screenCrop(edit, turned, there);
        const [x, y] = [cropRect.x + cropRect.width, cropRect.y + cropRect.height];
        act(() => result.beginCropResize("se", pointer(x, y)));
        move(x - 60, y - 60);
        act(() => result.undo());
        for (let i = 0; i < moves; i += 1) move(x - 61 - i, y - 61 - i);
        release(0, 0);
        const at61 = resizeCrop(edit, "se", { x: x - 60 - moves, y: y - 60 - moves }, { aspectKey: "1:1" }, turned, there);
        expect(result.editorState).toMatchObject({ quarterTurns: 1, aspectKey: "1:1", crop: at61.crop });
        expect(shapeOn(result.editorState, turned)).toBeCloseTo(1, 9);
      }
    });

    // As it always was: a drag puts back the whole of the state it began in.
    it("another edit that lands: the next move is of the state the drag began in", () => {
      const expected = {
        "a handle of the box": resizeCrop(start, "e", { x: 770, y: 390 }, { aspectKey: "free" }, transformed, placement),
        "the photo under it": panCrop(start, -30, -10, transformed, placement),
      };
      for (const [name, begin] of Object.entries(press)) {
        open();
        begin();
        move(780, 400);
        act(() => result.apply({ ...result.editorStateRef.current, aspectKey: "1:1", lut: { id: "L", name: "L", strength: 1 } }));
        move(770, 390);
        expect(result.editorState).toEqual({ ...state, crop: expected[name].crop });
      }
    });

    it("a wheel pan that waits to be a step makes none", () => {
      for (const begin of Object.values(press)) {
        open();
        cancelCommit.mockClear();
        begin();
        expect(cancelCommit).toHaveBeenCalledTimes(1);
        release(800, 400);
      }
    });
  });

  it(`a handle of the box is not the photo under it, too (${mode})`, () => {
    open();
    const event = { ...pointer(800, 400), stopPropagation: vi.fn() };
    act(() => result.beginCropResize("e", event));
    expect(event.stopPropagation).toHaveBeenCalled();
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

    it("the zoom slider out and back where it began is no step, and keeps the redo steps", () => {
      for (const freeAngle of [0, 4]) {
        for (const aspectKey of ["free", "1:1", "3:2", "4:5", "16:9", "2.35:1", "original"]) {
          open({ crop: BASE_STATE.crop });
          act(() => result.setCropView({ zoom: 1 }));
          act(() => result.commitAspect(aspectKey));
          if (freeAngle) {
            act(() => result.beginAngleDrag());
            act(() => result.updateAngle(freeAngle));
            act(() => result.endAngleDrag());
          }
          act(() => result.record({ ...result.editorStateRef.current, flipX: true }));
          act(() => result.undo());
          const [before, edit, view] = [at(), result.editorState, result.cropView];
          expect(before[0]).toBe(before[1] - 2);
          // As the panel does it, from the slider's left end.
          const smallest = () => minZoomOf(editOf(result.editorState, result.cropView), transformed);
          const from = editOf(result.editorStateRef.current, result.cropViewRef.current);
          const slid = [1.1, 1.2, 1.3, 1.2, 1.1];
          for (const by of slid) act(() => result.updateZoom(view.zoom * by, from));
          expect(result.editorState.crop).not.toEqual(edit.crop);
          act(() => result.updateZoom(smallest(), from));
          act(() => result.commitCurrent());
          expect([at(), result.editorState, result.cropView], `${aspectKey} at ${freeAngle}`).toEqual([before, edit, view]);
        }
      }
    });

    it("the zoom slider goes on from where it is, and at the angle there is now", () => {
      open();
      const from = editOf(result.editorStateRef.current, result.cropViewRef.current);
      act(() => result.updateZoom(2, from));
      act(() => result.updateAngle(6)); // without the slider's release
      const live = editOf(result.editorStateRef.current, result.cropViewRef.current);
      act(() => result.updateZoom(4, from));
      const to = zoomCrop(live, 4, transformed);
      expect(result.editorState).toMatchObject({ crop: to.crop, freeAngle: 6 });
      expect(result.cropView.zoom).toBe(to.zoom);
    });
  });

  describe(`turns and mirrors (${mode})`, () => {
    // Before there is a render between them.
    it("pressed twice at once, a turn is two of them, each a step", () => {
      open();
      act(() => {
        result.commitTurn(RIGHT);
        result.commitTurn(RIGHT);
      });
      expect(at()).toEqual([3, 4]);
      const { cx, cy, w, h } = state.crop;
      expect(result.editorState).toMatchObject({ quarterTurns: 2, flipX: false, flipY: false });
      const turned = result.editorState.crop;
      for (const [key, value] of Object.entries({ cx: 1 - cx, cy: 1 - cy, w, h })) expect(turned[key], key).toBeCloseTo(value, 12);
      act(() => result.undo());
      expect(result.editorState.quarterTurns).toBe(1);
      act(() => result.undo());
      expect(result.editorState).toEqual(state);
    });

    it("leave the rest of the edit alone", () => {
      open({ lut: { id: "a", name: "A", strength: 0.5 } });
      const text = { id: "t1", type: "text", text: "Hi", x: 0.5, y: 0.3, fontSize: 60 };
      const frames = { id: "f1", type: "text", text: "Hi", x: 0.5, y: 0.9, fontSize: 60 };
      const attached = () => photoNodeOf(result.editRef.current.doc).children;
      // The frame's is a node on the artboard, which a turn leaves where it is. Its layer is
      // where that is as a fraction of the photo, which is turned: other numbers.
      const onBoard = () => placedOf(result.editRef.current.doc);
      for (const layers of [[], [text], [text, frames]]) {
        act(() => result.commitLayers(() => layers, { onBoard: [frames.id] }));
        const before = result.editorState;
        const [nodes, framesBefore] = [attached(), onBoard()];
        expect(framesBefore.length).toBe(layers.filter((layer) => layer === frames).length);
        for (const change of [RIGHT, FLIP_H]) {
          act(() => result.commitTurn(change));
          for (const slot of ["lut", "canvas", "split"]) expect(result.editorState[slot]).toBe(before[slot]);
          expect(attached()).toBe(nodes);
          onBoard().forEach((node, i) => expect(node).toBe(framesBefore[i]));
          expect(onBoard().length).toBe(framesBefore.length);
        }
      }
    });

    // The frame is laid out again around what the crop keeps (12-03): nothing puts the crop
    // back to a centred one, or the angle to none.
    it("keep the crop and the angle of a photo in a frame", () => {
      open({ freeAngle: 4 });
      act(() => result.applyTemplate(componentFromBuiltin({ id: "bar-full" }), { exif: {} }));
      expect(frameOf(result.editRef.current.doc)).not.toBe(null);
      for (const change of [RIGHT, FLIP_H, LEFT]) {
        const from = { geometry: result.geometryRef.current, zoom: result.cropView.zoom };
        const to = turnEdit(from, change(from.geometry), previewSource, viewportSize);
        act(() => result.commitTurn(change));
        expect(result.geometryRef.current).toEqual(to.geometry);
        expect(result.cropView.zoom).toBe(to.zoom);
        expect(Math.abs(result.editorState.freeAngle)).toBe(4);
      }
    });

    it("take the layers along, where they are on the photo and as large against it", () => {
      open({ crop: { cx: 0.46, cy: 0.47, w: 0.4, h: 0.5 } });
      act(() => result.commitLayers(() => [{ id: "t1", type: "text", text: "Hi", x: 0.5, y: 0.4, fontSize: 60, rotation: 10 }]));
      const { crop } = result.editorState;
      act(() => result.commitTurn(RIGHT));
      const [text] = result.layers;
      expect(text).toMatchObject({ x: expect.closeTo(0.6, 12), y: 0.5, rotation: 10 });
      expect(text.fontSize * previewSource.height).toBeCloseTo(60 * previewSource.width, 6);
      expect(result.editorState.crop).toEqual({ cx: expect.closeTo(1 - crop.cy, 12), cy: expect.closeTo(crop.cx, 12), w: crop.h, h: crop.w });
      act(() => result.commitTurn(FLIP_H));
      expect(result.layers).toEqual([{ ...text, x: expect.closeTo(0.4, 12) }]);
      act(() => result.undo());
      expect(result.layers).toEqual([text]);
    });

    // No preset is 1:2.35.
    it("of 2.35:1: on its side it is a ratio of its own, which holds until another is chosen or it is turned back", () => {
      open({ crop: BASE_STATE.crop });
      act(() => result.commitAspect("2.35:1"));
      const wide = result.editorState;
      act(() => result.commitTurn(RIGHT));
      const ratio = { aspectKey: "custom", customAspect: { w: 1, h: 2.35 } };
      const turned = turnedSize({ quarterTurns: 1 }, previewSource);
      const there = getBasePlacement(viewportSize, turned);
      const shape = () => (result.editorState.crop.w * turned.width) / (result.editorState.crop.h * turned.height);
      expect(result.editorState).toMatchObject(ratio);
      expect(shape()).toBeCloseTo(1 / 2.35, 9);

      // Other edits go through the v1 state, and leave it.
      act(() => result.record({ ...result.editorState, lut: { id: "a", name: "A", strength: 0.5 } }));
      expect(result.editorState).toMatchObject(ratio);
      const { cropRect } = screenCrop(editOf(result.editorState, result.cropView), turned, there);
      const [x, y] = [cropRect.x + cropRect.width, cropRect.y + cropRect.height];
      act(() => result.beginCropResize("se", pointer(x, y)));
      move(x - 20, y - 70);
      release(x - 20, y - 70);
      expect(result.editorState).toMatchObject(ratio);
      expect(shape()).toBeCloseTo(1 / 2.35, 9);
      expect(result.editorState.crop.h).toBeLessThan(0.9);

      act(() => result.commitTurn(LEFT));
      expect(result.editorState).toMatchObject({ aspectKey: "2.35:1", customAspect: null });
      for (let i = 0; i < 3; i += 1) act(() => result.undo());
      act(() => result.commitAspect("1:1"));
      expect(result.editorState).toMatchObject({ aspectKey: "1:1", customAspect: null });
      for (let i = 0; i < 2; i += 1) act(() => result.undo());
      expect(result.editorState).toEqual(wide);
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

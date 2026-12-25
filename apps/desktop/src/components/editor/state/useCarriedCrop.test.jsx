// The crop over the same of the picture when another rendition of it is shown
// (cropGestures.carryCrop, cropGestures.test.js): when it is carried, and what with it.
// The document hears of the rendition in the same commit, as in the editor.

import { act, StrictMode, useEffect, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_FEATHER } from "../../../../shared/editDocument.mjs";
import { setCrop } from "../doc/canvasCommands";
import { featherOf, photoOf as photoNodeOf, setGeometry } from "../doc/commands";
import { placedOf } from "../doc/frameCommands";
import { UPRIGHT } from "../doc/photoDoc";
import { sourceIdOf, switchSource, takeSource } from "../doc/photoSources";
import { shownBasisOf } from "../doc/shownBasis";
import { carryCrop } from "./cropGestures";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { useCarriedCrop } from "./useCarriedCrop";
import { useEditDocument } from "./useEditDocument";
import { useEditorView } from "./useEditorView";

// A RAW's embedded JPEG, its own render of another shape, and one of the same.
const EMBEDDED = { width: 2200, height: 1238 };
const RENDER = { width: 2200, height: 1467 };
const LARGER = { width: 1100, height: 619 };
const SQUARE = { ...UPRIGHT, aspect: "1:1", crop: { cx: 0.4, cy: 0.5, w: 1238 / 2200, h: 1 } };
const TURNED = { ...SQUARE, orient: { q: 1, flop: false }, crop: { cx: 0.5, cy: 0.4, w: 1, h: 1238 / 2200 } };
const SMALL = { ...UPRIGHT, angle: 5, crop: { cx: 0.3, cy: 0.6, w: 0.2, h: 0.3 } };
const LAYERS = [
  createDefaultLayer({ id: "t", text: "t", x: 0.3, y: 0.4, rotation: 10, glow: true }),
  createStickerLayer({ stickerPath: "/l/cat.png", naturalWidth: 900, naturalHeight: 600, sourceLabel: "cat" }, { id: "s", x: 0.7, y: 0.2, scale: 0.2 }),
  createOverlayLayer({ id: "o", sourceLabel: "w", edge: "left", coverage: 0.4 }),
  createDefaultLayer({ id: "f", text: "f", x: 0.5, y: 0.95 }),
];
// The last is put on the artboard, as the user's own.
const ON_BOARD = { onBoard: ["f"] };
// The frame's is a node on the artboard, which is in R: another rendition, of the same
// photo, leaves it as it is. Its layer is where it is on the artboard, as a fraction of
// the photo it is drawn around, and so its numbers are others.
const isSame = (a, b) => a.length === b.length && a.every((node, i) => node === b[i]);

// Just enough of a document for a component that draws nothing.
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root, result, mapped, applied, commits;
beforeEach(() => {
  mapped = 0;
  applied = [];
  commits = [];
  root = createRoot(stubDocument());
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const to = (geometry) => (doc, { head }) => setCrop(doc, geometry, { head });
const geometryOf = ({ doc }) => photoNodeOf(doc).geometry;
// The photo at full size, whose preview is `preview`.
const photoOf = (preview) => ({ s1: { w: preview.width * 3, h: preview.height * 3 }, source: { assetId: 1, path: "/a.dng" } });

function Editor({ previewSource }) {
  const edits = useEditDocument(useEditorView());
  const { editRef, apply, mapHistory, hasBegunRef, setPhoto } = edits;
  const carried = useCarriedCrop({
    previewSource, editRef,
    apply: (...args) => {
      applied.push(args);
      apply(...args);
    },
    mapHistory: (...maps) => {
      mapped += 1;
      mapHistory(...maps);
    },
  });
  useLayoutEffect(() => {
    if (hasBegunRef.current && previewSource) setPhoto(photoOf(previewSource));
  }, [previewSource]); // eslint-disable-line react-hooks/exhaustive-deps
  result = { ...edits, carried };
  useEffect(() => {
    if (previewSource) commits.push({ edit: edits.edit, layers: edits.layers });
  });
  return null;
}

describe.each(["plain", "StrictMode"])("another rendition (%s)", (mode) => {
  const show = (previewSource) => act(() => {
    const editor = <Editor previewSource={previewSource} />;
    root.render(mode === "StrictMode" ? <StrictMode>{editor}</StrictMode> : editor);
  });
  // A photo opened on `previewSource`, with these steps after the first.
  function open(previewSource, steps = []) {
    show(previewSource);
    act(() => {
      result.carried.end();
      result.end();
      result.seed(photoOf(previewSource));
      result.carried.begin(previewSource);
    });
    for (const step of steps) act(() => result.record(to(step)));
  }
  const layersOf = ({ doc }) => result.editRef.current.transition.layers(doc);
  const steps = () => result.history.map(geometryOf);
  // What the documents say of the photo's shape.
  const shapes = () => [result.edit, ...result.history].flatMap(({ doc }) => Object.values(doc.sources).map((source) => source.s1Aspect));
  const shapeOf = ({ width, height }) => width / height;
  const at = () => [result.historyIndex, result.history.length];
  const geometries = [UPRIGHT, SQUARE, TURNED, SMALL];

  it("takes the live crop, every step and Reset's with it, each by its own turns, and is no step", () => {
    open(EMBEDDED, geometries.slice(1));
    act(() => result.undo());
    show(null); // while it is decoded
    expect(steps()).toEqual(geometries);
    show(RENDER);
    const expected = geometries.map((geometry) => carryCrop(geometry, EMBEDDED, RENDER, true));
    expect(expected[2].crop.w).toBeLessThan(0.9); // its sides are the other way round
    expect(expected[1].crop.h).toBeLessThan(0.9);
    expect(steps()).toEqual(expected);
    // As a carry, which cuts the same of the picture: a camera's margins stay as they are.
    expect(applied).toEqual([[expect.any(Function), { carried: true }]]);
    expect(geometryOf(result.edit)).toEqual(expected[2]);
    expect(result.geometryRef.current).toEqual(expected[2]);
    expect(result.untouchedGeometryRef.current).toEqual(expected[0]);
    expect(at()).toEqual([2, 4]);
    // So the live edit is the step it is on: nothing to record.
    act(() => result.commitCurrent());
    expect(at()).toEqual([2, 4]);
  });

  it("and back, the crop is where it was", () => {
    open(EMBEDDED, geometries.slice(1));
    show(RENDER);
    show(null);
    show(EMBEDDED);
    for (const [i, { crop, ...rest }] of steps().entries()) {
      const { crop: was, ...others } = geometries[i];
      expect(rest).toEqual(others);
      for (const key of ["cx", "cy", "w", "h"]) expect(crop[key]).toBeCloseTo(was[key], 12);
    }
    expect(at()).toEqual([3, 4]);
  });

  it.each(["command", "apply"])("a crop past the photo is over the same of it, and may be there still: by %s", (write) => {
    const past = { ...UPRIGHT, crop: { cx: 0.1, cy: 0.5, w: 0.5, h: 0.5 }, overflow: true };
    open(EMBEDDED);
    act(() => result[write]((doc) => setGeometry(doc, past)));
    show(RENDER);
    const carried = carryCrop(past, EMBEDDED, RENDER, true);
    expect(carried).toMatchObject({ overflow: true, crop: { cx: expect.closeTo(0.1, 12), w: 0.5 } });
    expect(carried.crop.h).toBeLessThan(0.45);
    expect(geometryOf(result.edit)).toEqual(carried);
    // Its step: the one there was, or the one made now.
    act(() => result.commitCurrent());
    expect([steps()[1], at()]).toEqual([carried, [1, 2]]);
  });

  it("of the same shape leaves all of it as it is, to the object", () => {
    open(EMBEDDED, geometries.slice(1));
    const { geometryRef: { current: live }, untouchedGeometryRef: { current: untouched } } = result;
    const before = steps();
    show(LARGER);
    expect(result.geometryRef.current).toBe(live);
    expect(result.untouchedGeometryRef.current).toBe(untouched);
    steps().forEach((geometry, i) => expect(geometry).toBe(before[i]));
    expect(new Set(shapes())).toEqual(new Set([shapeOf(LARGER)]));
  });

  // The preview is of the photo not turned: a turn makes no other one of it.
  it("not for a turn undone or made on one, nor for the same one decoded again", () => {
    open(EMBEDDED, [SQUARE, TURNED]);
    show(RENDER);
    const before = steps();
    expect(mapped).toBe(1);
    for (const go of ["undo", "redo", "undo"]) act(() => result[go]());
    show({ ...RENDER });
    expect(mapped).toBe(1);
    steps().forEach((geometry, i) => expect(geometry).toBe(before[i]));
    expect(geometryOf(result.edit)).toEqual(before[1]);
  });

  it("not on the next photo, of another shape, nor before its edit has begun", () => {
    open(EMBEDDED, [SQUARE]);
    act(() => result.carried.end());
    show(null);
    show(RENDER);
    expect(steps()).toEqual([UPRIGHT, SQUARE]);
    open(RENDER, [SMALL]);
    expect(steps()).toEqual([UPRIGHT, SMALL]);
    show(EMBEDDED);
    expect(steps()[1]).toEqual(carryCrop(SMALL, RENDER, EMBEDDED, true));
  });

  // Where on the picture what is attached to the photo is, from its middle, and how large:
  // in px of the embedded JPEG, of which there are `px` to one of this rendition.
  function onPicture({ doc }, { width, height }, px = 1) {
    return photoNodeOf(doc).children.map(({ id, anchor, fontSize, scale, glowBlur }) => ({
      id,
      ...(anchor && { x: ((anchor.u - 0.5) * width) / px, y: ((anchor.v - 0.5) * height) / px }),
      ...Object.fromEntries(Object.entries({ fontSize, scale, glowBlur }).filter(([, size]) => size).map(([key, size]) => [key, (size * width) / px])),
    }));
  }
  const close = (nodes) => nodes.map((node) => Object.fromEntries(Object.entries(node).map(([key, value]) => [key, key === "id" ? value : expect.closeTo(value, 6)])));

  it("leaves the layers on the same of the picture, as large, of every step and of an edit that is none yet", () => {
    open(EMBEDDED, [SQUARE]);
    act(() => result.commitLayers(() => LAYERS, ON_BOARD));
    act(() => result.record(to(SMALL)));
    act(() => result.record(to({ ...TURNED, angle: 8 })));
    act(() => result.undo());
    act(() => result.applyLayers((now) => now.map((layer) => (layer.id === "t" ? { ...layer, x: 0.35 } : layer))));
    const all = () => [...result.history, result.edit];
    const before = all().map((edit) => onPicture(edit, EMBEDDED));
    expect(before.map((nodes) => nodes.length)).toEqual([0, 0, 3, 3, 3, 3]);
    const onBoard = all().map(({ doc }) => placedOf(doc));
    expect(onBoard.map((nodes) => nodes.map(({ id }) => id))).toEqual([[], [], ["f"], ["f"], ["f"], ["f"]]);
    let carried = SMALL;
    let from = EMBEDDED;
    let px;
    for (const next of [RENDER, LARGER, RENDER, EMBEDDED]) {
      show(null);
      show(next);
      carried = carryCrop(carried, from, next, from === EMBEDDED);
      from = next;
      // As much larger as the crop is.
      px = (carried.crop.w * next.width) / (SMALL.crop.w * EMBEDDED.width);
      expect(all().map((edit) => onPicture(edit, next, px))).toEqual(before.map(close));
      expect(result.layersRef.current).toBe(result.layers);
      // The wash, and the frame's, are as they were.
      for (const edit of all().slice(2)) expect(layersOf(edit)[2]).toEqual(LAYERS[2]);
      all().forEach(({ doc }, i) => expect(isSame(placedOf(doc), onBoard[i])).toBe(true));
      expect(geometryOf(result.edit)).toEqual(carried);
      expect(new Set(shapes())).toEqual(new Set([shapeOf(next)]));
      expect(result.edit).toBe(result.editRef.current);
      expect(at()).toEqual([3, 5]);
      // The steps go on sharing what nothing was done to in between.
      const [, , cropped, small, turned] = result.history.map(({ doc }) => photoNodeOf(doc).children);
      expect([small, turned]).toEqual([cropped, cropped]);
      expect([small === cropped, turned === cropped]).toEqual([true, true]);
    }
    const { layers } = result;
    act(() => result.commitCurrent());
    expect([at(), geometryOf(result.history[4]), layersOf(result.history[4])]).toEqual([[4, 5], geometryOf(result.edit), layers]);
    act(() => result.undo());
    expect(onPicture(result.edit, EMBEDDED, px)).toEqual(close(before[3]));
  });

  // As the tools read them: of a photo on its side the width is the picture's height.
  it("leaves the layers of a photo on its side on the same of the picture too", () => {
    open(EMBEDDED, [TURNED]);
    act(() => result.commitLayers(() => LAYERS, ON_BOARD));
    const onBoard = placedOf(result.edit.doc);
    expect(onBoard.map(({ id }) => id)).toEqual(["f"]);
    show(RENDER);
    const taller = EMBEDDED.height / RENDER.height;
    expect(result.layers[0]).toMatchObject({
      x: expect.closeTo(0.5 + (0.3 - 0.5) * taller, 12), y: expect.closeTo(0.4, 12),
      fontSize: expect.closeTo(LAYERS[0].fontSize * taller, 9), rotation: 10,
    });
    expect(result.layers[1].scale).toBeCloseTo(0.2 * taller, 12);
    expect(result.layers[2]).toEqual(LAYERS[2]);
    expect(isSame(placedOf(result.edit.doc), onBoard)).toBe(true);
  });

  // It goes by what it shows from one commit to the next: the rendition comes in one, and
  // in the next the layers as they read on it.
  it.each([["upright", SMALL], ["on its side", TURNED]])("is no other look of a text to the panel, the photo %s", (_name, geometry) => {
    open(RENDER, [geometry]);
    act(() => result.commitLayers(() => LAYERS, ON_BOARD));
    commits = [];
    for (const next of [EMBEDDED, { width: 2200, height: 1239 }, RENDER]) {
      show(null);
      show(next);
    }
    // As the editor reads them (EditorOverlay's styleBasis and displayLayers).
    const shown = commits.map(({ edit: { transition, doc }, layers }) => {
      const basis = shownBasisOf({ geometry: photoNodeOf(doc).geometry, s1: transition.s1, layout: transition.layoutOf(doc) });
      return [[transition.sizeBasis(doc), basis.k].join(), basis.toDisplay(layers)[0].fontSize];
    });
    expect(new Set(shown.map(([, size]) => size)).size).toBeGreaterThan(1);
    shown.slice(1).forEach(([basis, size], i) => {
      if (basis === shown[i][0]) expect(size).toBe(shown[i][1]);
    });
  });

  it("of nearly the same shape leaves the layers at their points of the photo, as it does the crop", () => {
    open(EMBEDDED, [SQUARE]);
    act(() => result.commitLayers(() => LAYERS, ON_BOARD));
    const nodes = photoNodeOf(result.edit.doc).children;
    const onBoard = placedOf(result.edit.doc);
    expect(onBoard.map(({ id }) => id)).toEqual(["f"]);
    show({ width: 2200, height: 1243 });
    expect(photoNodeOf(result.edit.doc).children).toBe(nodes);
    expect(isSame(placedOf(result.edit.doc), onBoard)).toBe(true);
    expect([result.layers.slice(0, 3), geometryOf(result.edit)]).toEqual([LAYERS.slice(0, 3), SQUARE]);
  });

  it("leaves the depth's softness, of every step and of a drag of it that goes on", () => {
    open(EMBEDDED, [SQUARE]);
    act(() => result.setDepthFeather(0.3));
    act(() => result.record(to(TURNED)));
    act(() => result.setDepthFeather(0.2));
    const read = () => result.history.map(({ doc }) => featherOf(doc));
    for (const next of [RENDER, LARGER, EMBEDDED]) {
      show(null);
      show(next);
      expect(read()).toEqual([DEFAULT_FEATHER, DEFAULT_FEATHER, 0.3, 0.3]);
      expect([result.depthFeather, result.depthFeatherRef.current, at()]).toEqual([0.2, 0.2, [3, 4]]);
    }
    act(() => result.setDepthFeather(0.1));
    act(() => result.flushLayerCommit()); // let go of
    expect([read(), at()]).toEqual([[DEFAULT_FEATHER, DEFAULT_FEATHER, 0.3, 0.3, 0.1], [4, 5]]);
    act(() => result.undo());
    expect(result.depthFeather).toBe(0.3);
  });

  it("is no step for a layer, either", () => {
    open(EMBEDDED, [SMALL]);
    act(() => result.commitLayers(() => LAYERS, ON_BOARD));
    show(RENDER);
    const { layers } = result;
    act(() => result.commitCurrent());
    expect(at()).toEqual([2, 3]);
    act(() => result.undo());
    act(() => result.redo());
    expect([at(), geometryOf(result.edit)]).toEqual([[2, 3], carryCrop(SMALL, EMBEDDED, RENDER, true)]);
    expect(result.layers).toBe(layers);
  });

  // A square picture made of the photo (doc/photoSources.js), in its place.
  describe("while the photo is drawn from a picture made of it", () => {
    const take = () => act(() => {
      const sid = result.newSid();
      const source = { assetId: 2, path: `/${sid}.png`, s1Aspect: 1 };
      result.changeSource((doc) => takeSource(doc, { sid, source, via: "repaint", at: "2026-12-23T09:00:00.000Z" }));
    });
    const use = (sid) => act(() => result.changeSource((doc) => switchSource(doc, sid)));
    const nodes = () => result.history.map(({ doc }) => photoNodeOf(doc));
    const cropOf = (edit) => geometryOf(edit).crop;
    const [whole, cropped] = [UPRIGHT, SQUARE].map((geometry) => carryCrop(geometry, EMBEDDED, RENDER, true).crop);

    // Whether the caller hears of the photo's own next picture at once or on the way back.
    it.each([["at once", true], ["once it is shown again", false]])("the photo's own rendition that comes late changes the steps on the photo alone: %s", (_, atOnce) => {
      open(EMBEDDED, [SQUARE]);
      act(() => result.commitLayers(() => LAYERS, ON_BOARD));
      take();
      show(null);
      act(() => result.applyLayers((now) => now.map((layer) => (layer.id === "t" ? { ...layer, x: 0.35 } : layer))));
      act(() => result.commitCurrent());
      const [before, layers, geometry] = [nodes(), result.layers, geometryOf(result.edit)];
      if (atOnce) {
        show(RENDER);
        expect(result.layers).toBe(layers);
        expect(geometryOf(result.edit)).toBe(geometry);
      }
      act(() => result.undo());
      act(() => result.undo());
      expect(sourceIdOf(result.edit.doc)).toBe("s1");
      show(RENDER);
      expect(result.history.slice(0, 3).map(cropOf)).toEqual([whole, cropped, cropped]);
      expect(cropOf(result.edit)).toEqual(cropped);
      expect(mapped).toBe(1);
      act(() => result.redo());
      act(() => result.redo());
      nodes().slice(3).forEach((node, i) => expect(node).toBe(before[i + 3]));
      expect(result.layers).toBe(layers);
      expect(at()).toEqual([4, 5]);
    });

    // The new picture is on the stage where the photo was: that is no rendition of the photo.
    it("nothing is carried by its coming and going, nor by the photo that is shown again", () => {
      open(EMBEDDED, [SQUARE]);
      const before = result.history[1].doc;
      for (let i = 0; i < 2; i += 1) {
        take();
        show(null);
        use("s1");
        show({ ...EMBEDDED });
      }
      expect([mapped, applied]).toEqual([0, []]);
      expect(photoNodeOf(result.history[1].doc)).toBe(photoNodeOf(before));
      expect(cropOf(result.edit)).toBe(cropOf(result.history[1]));
    });

    // The photo is another file by now, or is shown by another rendition than it was saved by.
    describe.each([["the photo's own picture is not known yet", null], ["it is the one of the edit", EMBEDDED]])("in an edit that begins on it, where %s", (_name, first) => {
      it.each([["in the commit that shows it", false], ["before there is a step on the photo", true]])("the crop is over the same of another, heard of %s", (_when, before) => {
        open(EMBEDDED, [SQUARE]);
        take();
        const saved = JSON.parse(JSON.stringify(result.edit.doc));
        act(() => {
          result.carried.end();
          result.end();
        });
        show(null);
        act(() => {
          result.reopen(saved, photoOf(EMBEDDED));
          result.carried.begin(first);
        });
        if (before) act(() => result.setPhoto(photoOf(RENDER)));
        use("s1");
        show(RENDER);
        const crop = cropOf(result.edit);
        expect(crop).toEqual({ cx: 0.4, cy: 0.5, w: expect.closeTo(cropped.w, 6), h: expect.closeTo(cropped.h, 3) });
        expect((crop.w * RENDER.width) / (crop.h * RENDER.height)).toBeCloseTo(1, 3);
        expect(applied.length).toBe(before ? 0 : 1);
      });
    });

    it("an edit that begins on it has the photo's first own picture as the one its steps are on", () => {
      open(EMBEDDED, [SQUARE]);
      take();
      const saved = JSON.parse(JSON.stringify(result.edit.doc));
      act(() => {
        result.carried.end();
        result.end();
        result.reopen(saved, photoOf(EMBEDDED));
        result.carried.begin(null);
      });
      show(null);
      use("s1");
      show({ ...EMBEDDED });
      expect(mapped).toBe(0);
      expect(cropOf(result.edit)).toEqual({ ...SQUARE.crop, w: expect.closeTo(SQUARE.crop.w, 9) });
      show(RENDER);
      expect(mapped).toBe(1);
      expect(cropOf(result.edit).h).toBeCloseTo(cropped.h, 9);
      expect(sourceIdOf(result.history[0].doc)).toBe("s2");
      expect(cropOf(result.history[0])).toEqual(cropOf({ doc: saved }));
    });
  });
});

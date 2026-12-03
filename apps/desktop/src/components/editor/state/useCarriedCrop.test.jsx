// The crop over the same of the picture when another rendition of it is shown
// (cropGestures.carryCrop, cropGestures.test.js): when it is carried, and what with it.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { carryCrop } from "./cropGestures";
import { BASE_STATE } from "./editorStateModel";
import { useCarriedCrop } from "./useCarriedCrop";
import { useEditorHistory } from "./useEditorHistory";
import { useEditorView } from "./useEditorView";

// A RAW's embedded JPEG, its own render of another shape, and one of the same.
const EMBEDDED = { width: 2200, height: 1238 };
const RENDER = { width: 2200, height: 1467 };
const LARGER = { width: 1100, height: 619 };
const SQUARE = { ...BASE_STATE, aspectKey: "1:1", crop: { cx: 0.4, cy: 0.5, w: 1238 / 2200, h: 1 } };
const TURNED = { ...SQUARE, quarterTurns: 1, crop: { cx: 0.5, cy: 0.4, w: 1, h: 1238 / 2200 } };
const SMALL = { ...BASE_STATE, freeAngle: 5, crop: { cx: 0.3, cy: 0.6, w: 0.2, h: 0.3 } };

// Just enough of a document for a component that draws nothing.
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root, result;
beforeEach(() => {
  root = createRoot(stubDocument());
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function Editor({ previewSource }) {
  const history = useEditorHistory(useEditorView());
  const { editorStateRef, apply, mapHistory } = history;
  result = { ...history, carried: useCarriedCrop({ previewSource, editorStateRef, apply, mapHistory }) };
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
      result.syncHistory([], -1);
      result.baseSnapshotRef.current = { ...BASE_STATE };
      result.record(BASE_STATE, { zoom: 1 });
      result.carried.begin(previewSource);
    });
    for (const step of steps) act(() => result.record(step));
  }
  const steps = () => result.history.map((entry) => entry.state);
  const at = () => [result.historyIndex, result.history.length];
  const states = [BASE_STATE, SQUARE, TURNED, SMALL];

  it("takes the live crop, every step and Reset's with it, each by its own turns, and is no step", () => {
    open(EMBEDDED, states.slice(1));
    act(() => result.undo());
    show(null); // while it is decoded
    expect(steps()).toEqual(states);
    show(RENDER);
    const expected = states.map((state) => carryCrop(state, EMBEDDED, RENDER, true));
    expect(expected[2].crop.w).toBeLessThan(0.9); // its sides are the other way round
    expect(expected[1].crop.h).toBeLessThan(0.9);
    expect(steps()).toEqual(expected);
    expect(result.editorState).toEqual(expected[2]);
    expect(result.editorStateRef.current).toEqual(expected[2]);
    expect(result.baseSnapshotRef.current).toEqual(expected[0]);
    expect(at()).toEqual([2, 4]);
    // So the live edit is the step it is on: nothing to record.
    act(() => result.commitCurrent());
    expect(at()).toEqual([2, 4]);
  });

  it("and back, the crop is where it was", () => {
    open(EMBEDDED, states.slice(1));
    show(RENDER);
    show(null);
    show(EMBEDDED);
    for (const [i, { crop, ...rest }] of steps().entries()) {
      const { crop: was, ...others } = states[i];
      expect(rest).toEqual(others);
      for (const key of ["cx", "cy", "w", "h"]) expect(crop[key]).toBeCloseTo(was[key], 12);
    }
    expect(at()).toEqual([3, 4]);
  });

  it("of the same shape leaves all of it as it is, to the object", () => {
    open(EMBEDDED, states.slice(1));
    const { editorStateRef: { current: live }, baseSnapshotRef: { current: baseline } } = result;
    const before = steps();
    show(LARGER);
    expect(result.editorStateRef.current).toBe(live);
    expect(result.baseSnapshotRef.current).toBe(baseline);
    steps().forEach((state, i) => expect(state).toBe(before[i]));
  });

  // The preview is of the photo not turned: a turn makes no other one of it.
  it("not for a turn undone or made on one, nor for the same one decoded again", () => {
    open(EMBEDDED, [SQUARE, TURNED]);
    show(RENDER);
    const before = steps();
    for (const go of ["undo", "redo", "undo"]) act(() => result[go]());
    const { history } = result;
    show({ ...RENDER });
    expect(result.history).toBe(history);
    expect(steps()).toEqual(before);
    expect(result.editorState).toEqual(before[1]);
  });

  it("not on the next photo, of another shape, nor before its edit has begun", () => {
    open(EMBEDDED, [SQUARE]);
    act(() => result.carried.end());
    show(null);
    show(RENDER);
    expect(steps()).toEqual([BASE_STATE, SQUARE]);
    open(RENDER, [SMALL]);
    expect(steps()).toEqual([BASE_STATE, SMALL]);
    show(EMBEDDED);
    expect(steps()[1]).toEqual(carryCrop(SMALL, RENDER, EMBEDDED, true));
  });
});

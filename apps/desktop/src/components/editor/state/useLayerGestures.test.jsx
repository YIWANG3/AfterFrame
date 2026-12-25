// The drags, the handles and the arrow keys on the editor's own history, on React itself:
// what is live on the way, what is a step, and where the next goes on from.
// (What a move makes of a document: doc/transformNodes.test.js.)

import { act, StrictMode, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { photoOf, setNodeFields, setOcclusion } from "../doc/commands";
import { placeIn, topmost } from "../doc/nodeTree";
import { measure, stubbedDocument } from "../doc/testing/todaysFrame";
import { BASE_STATE } from "../doc/testing/v1Edit";
import { createDefaultLayer } from "../textState";
import { useEditDocument } from "./useEditDocument";
import { useEditorView } from "./useEditorView";
import { useLayerGestures } from "./useLayerGestures";

// Just enough of a document for a component that draws nothing.
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9, createElement: stubbedDocument().createElement };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root;
let h; // the edit, and `gestures` on it, as of the last render
let begun; // how many gestures: each asks once what the document is laid out as
function Host() {
  const edit = useEditDocument(useEditorView(), { measureRef: useRef(measure) });
  const contextOf = (of) => {
    begun += 1;
    return edit.contextOf(of);
  };
  h = { ...edit, gestures: useLayerGestures({ ...edit, contextOf }) };
  return null;
}

const run = (write) => act(() => { write(h); });
const doc = () => h.editRef.current.doc;
const nodeOf = (id) => placeIn(doc(), id).node;
const sideOf = (id) => placeIn(doc(), id).side;
const u = (id) => nodeOf(id).anchor.u;
const at = () => [h.historyIndex, h.history.length];
const text = (id, more) => createDefaultLayer({ id, text: id, x: 0.5, y: 0.5, fontSize: 40, ...more });

// A photo with two texts on it and one in the margin under it.
beforeEach(() => {
  vi.useFakeTimers();
  begun = 0;
  root = createRoot(stubDocument());
  act(() => root.render(<StrictMode><Host /></StrictMode>));
  run(() => h.seed(BASE_STATE, { s1: { w: 6000, h: 4000 }, source: { assetId: 1, path: "/a.jpg" } }));
  run(() => h.record({ ...BASE_STATE, canvas: { ...BASE_STATE.canvas, pad: { top: 0, right: 0, bottom: 0.5, left: 0 } } }));
  run(() => h.commitLayers(() => [text("a"), text("b", { x: 0.3 }), text("own", { y: 1.25 })], { onBoard: ["own"] }));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const drag = (move) => run(() => h.gestures.move(move, { moving: true }));
const DOWN = { dx: 0, dy: 0.5 };

describe("a gesture", () => {
  it("is live on its way, all of it from where it began, and one step once it is let go of", () => {
    run(() => h.gestures.start(["a"]));
    drag({ dx: 0.1, dy: 0 });
    drag({ dx: 0.2, dy: 0 });
    expect(u("a")).toBeCloseTo(0.7, 12);
    expect([at(), h.onItsWay]).toEqual([[2, 3], true]);
    run(() => h.gestures.end());
    expect([at(), h.onItsWay]).toEqual([[3, 4], false]);
    run(() => h.undo());
    expect(u("a")).toBe(0.5);
  });

  it("moves all that was pressed the same way, as one step", () => {
    run(() => h.gestures.start(["a", "b"]));
    drag({ dx: 0.1, dy: 0 });
    drag({ dx: 0.2, dy: 0 });
    run(() => h.gestures.end());
    expect([u("a"), u("b"), at()]).toEqual([expect.closeTo(0.7, 12), expect.closeTo(0.5, 12), [3, 4]]);
  });

  it("scales and turns all of it about one point, as one step, and takes none of it to the other side", () => {
    run(() => h.gestures.start(["a", "own"]));
    // The photo is the upper three quarters of the artboard: its middle, and what is under it.
    const about = { x: 0.5, y: 1 };
    run(() => h.gestures.move({ k: 1.2, about }));
    run(() => h.gestures.move({ k: 0.4, about }));
    expect([u("a"), nodeOf("a").anchor.v, nodeOf("a").fontSize]).toEqual([0.5, expect.closeTo(1.1, 9), 16]);
    run(() => h.gestures.end());
    expect([sideOf("a"), sideOf("own"), at()]).toEqual(["photo", "board", [3, 4]]);
    run(() => h.gestures.start(["a", "own"]));
    run(() => h.gestures.move({ turn: 90, about }));
    run(() => h.gestures.end());
    expect([nodeOf("a").rotation, nodeOf("own").rotation, at()]).toEqual([90, 90, [4, 5]]);
  });

  it("is no step where it went nowhere, or came back", () => {
    run(() => h.gestures.end());
    run(() => h.gestures.start(["a"]));
    drag({ dx: 0.1, dy: 0.1 });
    drag({ dx: 0, dy: 0 });
    run(() => h.gestures.end());
    expect(at()).toEqual([2, 3]);
  });

  it("is nothing before it begins and once it has ended", () => {
    const before = doc();
    drag({ dx: 0.1, dy: 0 });
    run(() => h.gestures.start(["a"]));
    run(() => h.gestures.end());
    drag({ dx: 0.1, dy: 0 });
    expect(doc()).toBe(before);
  });

  it("makes what was typed before it a step of its own, and none of its own half way", () => {
    run(() => h.commandCoalesced("a:opacity", (now) => setNodeFields(now, "a", { opacity: 50 })));
    run(() => h.gestures.start(["a"]));
    expect(at()).toEqual([3, 4]);
    drag({ dx: 0.1, dy: 0 });
    act(() => vi.advanceTimersByTime(1000));
    expect(at()).toEqual([3, 4]);
    run(() => h.gestures.end());
    run(() => h.undo());
    expect([u("a"), nodeOf("a").opacity]).toEqual([0.5, 50]);
  });

  it("is of the document there is at each move: an undo in the middle of it stays", () => {
    run(() => h.command((now) => setNodeFields(now, "a", { opacity: 50 })));
    run(() => h.gestures.start(["a"]));
    drag({ dx: 0.1, dy: 0 });
    run(() => h.undo());
    drag({ dx: 0.2, dy: 0 });
    expect([u("a"), nodeOf("a").opacity]).toEqual([expect.closeTo(0.7, 12), 100]);
  });

  it("dragged takes a layer off the photo and back as deep as it was, and onto it what was in the margin", () => {
    run(() => h.command((now) => setOcclusion(now, "a", 0.4)));
    run(() => h.gestures.start(["a"]));
    drag(DOWN);
    run(() => h.gestures.end());
    expect([sideOf("a"), h.crossings.wasDragged("a")]).toEqual(["board", true]);
    run(() => h.gestures.start(["a"]));
    drag({ dx: 0, dy: -0.5 });
    // Over the others now.
    expect([photoOf(doc()).children.map(({ id }) => id), nodeOf("a").occlusion.z]).toEqual([["b", "a"], 0.4]);
    run(() => h.gestures.end());
    run(() => h.gestures.start(["own"]));
    drag({ dx: 0, dy: -0.5 });
    expect([sideOf("own"), nodeOf("own").occlusion]).toEqual(["photo", null]);
    // Not once half of it is on it: the photo's lower edge is two thirds down the artboard.
    drag({ dx: 0, dy: -0.5 / 3 });
    expect(sideOf("own")).toBe("board");
  });

  it("that scales or turns takes nothing to the other side, wherever that leaves it", () => {
    run(() => h.gestures.start(["a"]));
    run(() => h.gestures.move({ ...DOWN, turn: 90 }));
    run(() => h.gestures.move({ ...DOWN, k: 0.5 }));
    expect([sideOf("a"), nodeOf("a").fontSize]).toEqual(["photo", 20]);
  });
});

describe("the arrow keys", () => {
  const nudge = (ids, dx) => run(() => h.gestures.nudge(ids, { dx, dy: 0 }));
  const letGo = () => run(() => h.gestures.endNudge());

  it("held down move all that is selected on and on, as one step", () => {
    for (let i = 0; i < 8; i += 1) {
      nudge(["a", "b"], 0.01);
      act(() => vi.advanceTimersByTime(1000));
    }
    expect([at(), begun]).toEqual([[2, 3], 1]);
    letGo();
    expect(at()).toEqual([3, 4]);
    expect([u("a"), u("b")]).toEqual([expect.closeTo(0.58, 12), expect.closeTo(0.38, 12)]);
    // Another press is another step.
    nudge(["a", "b"], 0.01);
    letGo();
    expect(begun).toBe(2);
    run(() => h.undo());
    expect([at(), u("a")]).toEqual([[3, 5], expect.closeTo(0.58, 12)]);
  });

  it("there and back is no step, not even by a last digit", () => {
    const way = [0.1, 0.2, -0.3];
    expect(way.reduce((sum, dx) => sum + dx)).not.toBe(0);
    for (const dx of way) nudge(["a"], dx);
    letGo();
    expect([at(), u("a")]).toEqual([[2, 3], 0.5]);
  });

  it("go on from what an undo with the key still down left, not from as far as they had come", () => {
    nudge(["a"], 0.1);
    nudge(["a"], 0.1);
    run(() => h.undo());
    expect(u("a")).toBe(0.5);
    nudge(["a"], 0.1);
    expect(u("a")).toBeCloseTo(0.6, 12);
    run(() => h.command((now) => setNodeFields(now, "a", { anchor: { u: 0.1, v: 0.5 } })));
    nudge(["a"], 0.1);
    expect(u("a")).toBeCloseTo(0.2, 12);
  });

  it("move what is selected by then, each time from where that is", () => {
    nudge(["a"], 0.1);
    nudge(["a", "b"], 0.1);
    nudge(["b"], 0.1);
    letGo();
    expect([u("a"), u("b"), at()]).toEqual([expect.closeTo(0.7, 12), expect.closeTo(0.5, 12), [5, 6]]);
  });

  it("held down are one step though what they move changes places on the way", () => {
    run(() => h.command((now) => setNodeFields(now, "b", { anchor: { u: 0.3, v: 0.2 } })));
    for (let i = 0; i < 5; i += 1) run(() => h.gestures.nudge(topmost(doc(), ["a", "b"]), { dx: 0, dy: 0.1 }));
    // The one that was under the other is drawn over it now, in the margin.
    expect([sideOf("a"), sideOf("b"), topmost(doc(), ["a", "b"])]).toEqual(["board", "photo", ["b", "a"]]);
    letGo();
    expect([begun, at()]).toEqual([1, [4, 5]]);
  });

  it("take a layer into the margin as a drag does", () => {
    for (let i = 0; i < 5; i += 1) run(() => h.gestures.nudge(["a"], { dx: 0, dy: 0.1 }));
    letGo();
    expect([sideOf("a"), h.crossings.wasDragged("a"), photoOf(doc()).children.length]).toEqual(["board", true, 1]);
  });
});

// What is put into the edit by itself waits for the hand that is on it.
describe("whether a gesture is on its way", () => {
  it("is so from the first move of a drag until it is let go of, and while an arrow key is held", () => {
    const { isActive } = h.gestures;
    expect(isActive()).toBe(false);
    run(() => h.gestures.start(["a"]));
    expect(isActive()).toBe(true);
    run(() => h.gestures.end());
    expect(isActive()).toBe(false);
    run(() => h.gestures.nudge(["a"], { dx: 0.01, dy: 0 }));
    expect(isActive()).toBe(true);
    run(() => h.gestures.endNudge());
    expect(isActive()).toBe(false);
  });

  it("is over with a press that moved nothing", () => {
    run(() => h.gestures.end());
    expect(h.gestures.isActive()).toBe(false);
  });
});

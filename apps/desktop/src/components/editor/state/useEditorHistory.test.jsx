// The editor's history, on React itself: held step by step to the plain model of
// it (doc/legacyHistory.reference.js), over long runs of what the tools do.

import { env } from "node:process";
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { legacyHistory } from "../doc/legacyHistory.reference";
import { layersEqual } from "../layerStack";
import { createDefaultLayer, createStickerLayer } from "../textState";
import { BASE_STATE, stateEquals, withGeometryOf } from "./editorStateModel";
import { sameView, useEditorHistory } from "./useEditorHistory";
import { useEditorView } from "./useEditorView";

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
let editor; // what the hooks returned last
beforeEach(() => {
  vi.useFakeTimers();
  root = createRoot(stubDocument());
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function Host() {
  const view = useEditorView();
  editor = { ...view, ...useEditorHistory(view) };
  return null;
}
function mount(strict = false) {
  act(() => root.render(strict ? <StrictMode><Host /></StrictMode> : <Host />));
}

// Numbers from a seed (a linear congruential generator), and choices by them.
function randomFrom(seed) {
  let s = seed;
  const random = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  return { random, pick: (list) => list[Math.floor(random() * list.length)] };
}

// What a tool hands the history: whole states and whole arrays of layers, the
// changed part new and the rest as it was read.
function editsFrom({ random, pick }) {
  let made = 0;
  const layer = () => {
    made += 1;
    if (random() < 0.5) {
      return { ...createStickerLayer({ stickerPath: "data:x", naturalWidth: 9, naturalHeight: 6, sourceLabel: "c" }, { x: random(), y: random(), scale: 0.1 }), id: `s${made}` };
    }
    const frameText = random() < 0.4 ? { fromPreset: true, tokenSource: { template: "{camera_model}" } } : null;
    return { ...createDefaultLayer({ text: "t", x: random(), y: random(), fontSize: 40, ...frameText }), id: `t${made}` };
  };
  const layers = (now) => {
    if (!now.length) return [layer()];
    const last = now.length - 1;
    return pick([
      () => [...now, layer()].slice(-12),
      () => now.filter((l) => l !== now[0]),
      () => now.map((l) => ({ ...l })), // put back as it was: no edit
      () => now.map((l) => (l.type === "text" ? { ...l, text: `${l.text}a` } : l)),
      () => now.map((l, i) => (i === last ? { ...l, x: l.x + 0.01 } : l)),
      () => [now[last], ...now.slice(0, last)],
    ])();
  };
  const state = (now) => pick([
    () => ({ ...now, freeAngle: pick([0, 3, 7]) }),
    () => ({ ...now, crop: { ...now.crop, cx: 0.4 + random() * 0.1 } }),
    () => ({ ...now, crop: pick([BASE_STATE.crop, { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 }]) }),
    () => ({ ...now, quarterTurns: (now.quarterTurns + 1) % 4 }),
    () => ({ ...now, flipX: !now.flipX }),
    () => ({ ...now, flipY: !now.flipY, quarterTurns: (now.quarterTurns + 2) % 4, flipX: !now.flipX }), // the same on screen
    () => ({ ...now, aspectKey: pick(["free", "1:1", "3:2"]) }),
    () => ({ ...now, canvas: { ...now.canvas, aspect: pick([null, "4:5"]), pad: { ...now.canvas.pad, top: pick([0, 0.1]) } } }),
    () => ({ ...now, lut: pick([null, { id: "L", name: "L", strength: 0.5 }]) }),
    () => ({ ...now, split: { ...now.split, auto: pick([true, false]), rect: { x: pick([0, 0.2]), y: 0, width: 0.5, height: 1 } } }),
  ])();
  // What some of them say the crop tool's zoom is from then on.
  const zoom = () => pick([1, 1.5, 2.2, 8]);
  const view = () => pick([undefined, undefined, { zoom: zoom() }]);
  return { layers, state, view, zoom };
}

// Each of these does one thing to the hook and the same to the model.
function operations(chance, model) {
  const { pick } = chance;
  const edits = editsFrom(chance);
  let stale = model.state; // what a closure from a while ago would still write
  const both = (run) => {
    act(() => run(editor));
    run(model);
  };
  const ops = {
    record() {
      const next = edits.state(model.state);
      const view = edits.view();
      both((h) => h.record(next, view));
    },
    live() {
      const next = edits.state(model.state);
      const view = edits.view();
      both((h) => h.apply(next, view));
    },
    dragged() {
      const next = edits.state(model.state);
      const view = { zoom: edits.zoom(), stash: pick([true, false]) };
      both((h) => h.apply(next, view));
    },
    zoomed() {
      const zoom = edits.zoom();
      act(() => editor.setCropView({ zoom }));
      model.setZoom(zoom);
    },
    recordStale() {
      const next = edits.state(stale);
      stale = model.state;
      both((h) => h.record(next));
    },
    commitLayers() {
      const next = edits.layers(model.layers);
      both((h) => h.commitLayers(next));
    },
    liveLayers() {
      const next = edits.layers(model.layers);
      both((h) => h.applyLayers(next));
    },
    coalesced() {
      const next = edits.layers(model.layers);
      const signature = pick(["a", "b"]);
      both((h) => h.commitLayersCoalesced(next, signature));
    },
    commitCurrent: () => both((h) => h.commitCurrent()),
    undo: () => both((h) => h.undo()),
    redo: () => both((h) => h.redo()),
    flush: () => both((h) => h.flushLayerCommit()),
    wait() {
      act(() => vi.advanceTimersByTime(351));
      model.flushLayerCommit();
    },
    burst() {
      for (let i = 0; i < 6; i += 1) ops.record();
    },
    mapped() {
      const map = (state) => ({ ...state, crop: { ...state.crop, cy: 1 - state.crop.cy, h: state.crop.h / 2 } });
      const live = map(model.state);
      both((h) => h.mapHistory(map));
      both((h) => h.apply(live));
    },
    open() {
      const base = { ...BASE_STATE, split: { ...BASE_STATE.split, aspectKey: "1:1" } };
      act(() => {
        editor.flushLayerCommit();
        editor.syncHistory([], -1);
        editor.apply(base, { zoom: 1 });
        editor.applyLayers([]);
        editor.baseSnapshotRef.current = base;
        editor.record(base);
      });
      model.open(base);
      stale = base;
    },
  };
  return ops;
}

const USUAL = [
  "record", "record", "commitLayers", "commitLayers", "coalesced", "coalesced", "live", "liveLayers", "recordStale",
  "dragged", "zoomed", "commitCurrent", "undo", "undo", "redo", "wait", "flush", "burst",
];

function expectSame(model, at) {
  const fail = (what, detail) => { throw new Error(`${at}: ${what} ${detail ?? ""}`); };
  const { historyRef, historyIndexRef, history, historyIndex, layersRef, editorStateRef, cropViewRef, cropView } = editor;
  if (historyIndexRef.current !== model.index || historyRef.current.length !== model.entries.length) {
    fail("position", `${[historyIndexRef.current, historyRef.current.length]}, expected ${[model.index, model.entries.length]}`);
  }
  if (historyIndex !== model.index || history !== historyRef.current) fail("rendered position");
  for (const layers of [layersRef.current, editor.layers]) if (!layersEqual(layers, model.layers)) fail("layers");
  for (const state of [editorStateRef.current, editor.editorState]) if (!stateEquals(state, model.state)) fail("state");
  for (const { zoom } of [cropViewRef.current, cropView]) if (zoom !== model.zoom) fail("zoom", `${zoom}, expected ${model.zoom}`);
}

function expectSameEntries(model, at) {
  editor.historyRef.current.forEach((entry, i) => {
    const expected = model.entries[i];
    if (!stateEquals(entry.state, expected.state) || !layersEqual(entry.layers, expected.layers)) throw new Error(`${at}: entry ${i}`);
    if (entry.cropView.zoom !== expected.zoom) throw new Error(`${at}: the zoom of entry ${i}`);
  });
  if (!stateEquals(editor.baseSnapshotRef.current, model.base)) throw new Error(`${at}: baseline`);
}

// Two runs of it; EDIT_FUZZ_RUNS=12 makes more.
const RUNS = Number(env.EDIT_FUZZ_RUNS) || 2;
const STEPS = 1500;

describe("the history, step by step as its model", () => {
  for (const strict of [false, true]) {
    for (let seed = 1; seed <= RUNS; seed += 1) {
      it(`run ${seed}${strict ? ", in StrictMode" : ""}`, () => {
        const chance = randomFrom(seed * 7919);
        const model = legacyHistory();
        const run = operations(chance, model);
        mount(strict);
        run.open();
        let atCap = 0;
        for (let i = 0; i < STEPS; i += 1) {
          // Now and then something an edit is not.
          const name = chance.random() < 0.02 ? "mapped" : chance.random() < 0.002 ? "open" : chance.pick(USUAL);
          run[name]();
          expectSame(model, `step ${i}, ${name}`);
          if (i % 25 === 0) expectSameEntries(model, `step ${i}, ${name}`);
          if (model.entries.length === 80) atCap += 1;
        }
        expectSameEntries(model, "the end");
        expect(atCap).toBeGreaterThan(0); // or the cap was not reached
      });
    }
  }
});

// ── The zoom beside the crop, case by case ───────────────────────────────────

const HALF = { ...BASE_STATE, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } };
const CORNER = { ...BASE_STATE, crop: { cx: 0.25, cy: 0.25, w: 0.5, h: 0.5 } };
const TEXT = [createDefaultLayer({ text: "a", x: 0.5, y: 0.5, fontSize: 40 })];
const at = () => [editor.historyIndexRef.current, editor.historyRef.current.length];
const zoomNow = () => editor.cropViewRef.current.zoom;
const run = (change) => act(() => change(editor));
const zoomTo = (zoom) => run((h) => h.setCropView({ zoom }));

describe("the crop tool's zoom beside the history", () => {
  beforeEach(() => {
    mount();
    run((h) => h.record(BASE_STATE));
  });

  it("is there for a handler at once, and rendered", () => {
    act(() => {
      editor.setCropView({ zoom: 3 });
      expect(zoomNow()).toBe(3);
    });
    expect(editor.cropView).toEqual({ zoom: 3 });
  });

  it("is no step by itself", () => {
    run((h) => h.record(HALF));
    zoomTo(3);
    run((h) => h.commitCurrent());
    run((h) => h.record(HALF, { zoom: 4 }));
    expect(at()).toEqual([1, 2]);
    expect(zoomNow()).toBe(4);
  });

  it("goes back with the crop it was changed with, and on with it", () => {
    run((h) => h.apply(HALF, { zoom: 8 }));
    run((h) => h.commitCurrent());
    run((h) => h.undo());
    expect(zoomNow()).toBe(1);
    run((h) => h.redo());
    expect(zoomNow()).toBe(8);
  });

  it("stays through the undo of what is not the crop", () => {
    const { canvas } = BASE_STATE;
    const others = [
      (h) => h.commitLayers(TEXT),
      (h) => h.record({ ...HALF, aspectKey: "1:1" }),
      (h) => h.record({ ...HALF, canvas: { ...canvas, pad: { ...canvas.pad, top: 0.1 } } }),
      (h) => h.record({ ...HALF, lut: { id: "L", name: "L", strength: 0.5 } }),
    ];
    for (const other of others) {
      run((h) => h.record(HALF));
      zoomTo(3);
      run(other);
      run((h) => h.undo());
      expect(zoomNow()).toBe(3);
      zoomTo(2);
      run((h) => h.redo());
      expect(zoomNow()).toBe(2);
      run((h) => h.undo());
    }
  });

  it("is, coming back to a crop, the last it was seen at", () => {
    run((h) => h.record(HALF));
    zoomTo(3);
    run((h) => h.record(CORNER, { zoom: 1 }));
    run((h) => h.undo());
    expect(zoomNow()).toBe(3);
    // Left by a step over it, not by an edit.
    zoomTo(5);
    run((h) => h.undo());
    expect(zoomNow()).toBe(1);
    run((h) => h.redo());
    expect(zoomNow()).toBe(5);
  });

  it("is kept with its entry without a step, and without what can be done again", () => {
    run((h) => h.record(HALF));
    run((h) => h.record(CORNER, { zoom: 2 }));
    run((h) => h.undo());
    zoomTo(3);
    run((h) => h.apply(editor.editorStateRef.current));
    run((h) => h.applyLayers([]));
    expect(at()).toEqual([1, 3]);
    run((h) => h.redo());
    expect(zoomNow()).toBe(2);
    run((h) => h.undo());
    expect(zoomNow()).toBe(3);
  });

  it("is not the entry's while the crop is another one", () => {
    run((h) => h.record(HALF));
    run((h) => h.apply(CORNER, { zoom: 7 })); // a drag, not let go of
    run((h) => h.apply({ ...CORNER, freeAngle: 3 }, { zoom: 9 }));
    expect(editor.historyRef.current[1].cropView).toEqual({ zoom: 1 });
    run((h) => h.undo());
    expect(zoomNow()).toBe(1);
  });

  // The box that cannot grow any more: the drag zooms, and the crop is the same.
  it("that a drag changes on its way is not the entry's it began on, which keeps the one it began at", () => {
    run((h) => h.record(HALF));
    zoomTo(3);
    run((h) => h.apply(HALF, { zoom: 4 }));
    run((h) => h.apply(HALF, { zoom: 5, stash: false }));
    run((h) => h.apply(CORNER, { zoom: 3, stash: false }));
    run((h) => h.commitCurrent());
    run((h) => h.undo());
    expect([at(), zoomNow()]).toEqual([[1, 3], 3]);
  });

  it("costs a drag of a layer nothing as long as the layers", () => {
    const sticker = createStickerLayer({ stickerPath: "data:x", naturalWidth: 9, naturalHeight: 6, sourceLabel: "c" }, { x: 0.5, y: 0.5, scale: 0.1 });
    run((h) => h.commitLayers([sticker]));
    const stringify = vi.spyOn(JSON, "stringify");
    run((h) => {
      for (let i = 0; i < 100; i += 1) h.applyLayers(h.layersRef.current.map((layer) => ({ ...layer, x: 0.5 + i / 1000 })));
    });
    expect(stringify).not.toHaveBeenCalled();
    run((h) => h.commitCurrent());
    expect(stringify).toHaveBeenCalled(); // which is what a commit does
    stringify.mockRestore();
  });
});

describe("the geometry put back to what the photo was opened with", () => {
  const pad = { ...BASE_STATE.canvas.pad, top: 0.1 };
  const EDITED = {
    ...CORNER, aspectKey: "1:1", freeAngle: 12, quarterTurns: 1, flipX: true,
    canvas: { ...BASE_STATE.canvas, pad, aspect: "9:16" },
    split: { ...BASE_STATE.split, aspectKey: "1:1", rect: { x: 0, y: 0, width: 0.5, height: 1 }, auto: false },
    lut: { id: "L", name: "L", strength: 0.5 },
  };

  it("is one step, which takes nothing else and whose undo brings all of it back", () => {
    mount();
    run((h) => h.record(BASE_STATE));
    run((h) => h.commitLayers(TEXT));
    run((h) => h.record(EDITED));
    zoomTo(3);
    const reset = { ...BASE_STATE, canvas: EDITED.canvas, split: EDITED.split, lut: EDITED.lut };
    run((h) => h.record(withGeometryOf(h.editorStateRef.current, BASE_STATE), { zoom: 1 }));
    expect([at(), zoomNow()]).toEqual([[3, 4], 1]);
    expect(editor.editorState).toEqual(reset);
    expect(editor.layers).toEqual(TEXT);
    run((h) => h.undo());
    expect([at(), zoomNow()]).toEqual([[2, 4], 3]);
    expect(editor.editorState).toEqual(EDITED);
    expect(editor.layers).toEqual(TEXT);
    run((h) => h.redo());
    expect([at(), zoomNow()]).toEqual([[3, 4], 1]);
    expect(editor.editorState).toEqual(reset);
  });
});

describe("the orientation, the angle and the box", () => {
  it("are what one zoom is of", () => {
    expect(sameView(HALF, { ...HALF, crop: { ...HALF.crop } })).toBe(true);
    expect(sameView(HALF, { ...HALF, aspectKey: "1:1", lut: { id: "L", name: "L", strength: 1 } })).toBe(true);
    // Turned over both ways and round: the same picture.
    expect(sameView(HALF, { ...HALF, quarterTurns: 2, flipX: true, flipY: true })).toBe(true);
    expect(sameView(HALF, { ...HALF, flipX: true })).toBe(false);
    expect(sameView(HALF, { ...HALF, quarterTurns: 1 })).toBe(false);
    expect(sameView(HALF, { ...HALF, freeAngle: 0.1 })).toBe(false);
    for (const key of ["cx", "cy", "w", "h"]) expect(sameView(HALF, { ...HALF, crop: { ...HALF.crop, [key]: 0.4 } })).toBe(false);
  });
});

describe("what is not an edit, made to the history", () => {
  it("changes every entry and the baseline, and neither the position nor the zooms", () => {
    mount();
    run((h) => {
      h.baseSnapshotRef.current = BASE_STATE;
      h.record(BASE_STATE);
    });
    run((h) => h.record(HALF, { zoom: 2 }));
    run((h) => h.record(CORNER, { zoom: 3 }));
    run((h) => h.undo());
    const narrower = (state) => ({ ...state, crop: { ...state.crop, w: state.crop.w / 2 } });
    run((h) => h.mapHistory(narrower));
    run((h) => h.apply(narrower(h.editorStateRef.current)));
    expect(at()).toEqual([1, 3]);
    expect(editor.historyRef.current.map((entry) => [entry.state.crop.w, entry.cropView.zoom])).toEqual([[0.5, 1], [0.25, 2], [0.25, 3]]);
    expect(editor.baseSnapshotRef.current.crop.w).toBe(0.5);
    run((h) => h.redo());
    expect(editor.editorState.crop).toEqual({ ...CORNER.crop, w: 0.25 });
    expect(zoomNow()).toBe(3);
  });
});

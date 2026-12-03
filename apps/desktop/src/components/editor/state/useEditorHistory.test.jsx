// The editor's history, on React itself: held step by step to the plain model of
// it (doc/legacyHistory.reference.js), over long runs of what the tools do.

import { env } from "node:process";
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { legacyHistory } from "../doc/legacyHistory.reference";
import { createDefaultLayer, createStickerLayer } from "../textState";
import { BASE_STATE, stateEquals } from "./editorStateModel";
import { layersEqual, useEditorHistory } from "./useEditorHistory";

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
let editor; // what the hook returned last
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
  editor = useEditorHistory();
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
  return { layers, state };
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
      both((h) => h.record(next));
    },
    live() {
      const next = edits.state(model.state);
      both((h) => h.apply(next));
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
    rebased() {
      const map = (state) => ({ ...state, crop: { ...state.crop, cy: 1 - state.crop.cy, h: state.crop.h / 2 } });
      const live = map(model.state);
      act(() => editor.rebaseHistory(map));
      model.mapHistory(map);
      both((h) => h.apply(live));
    },
    open() {
      const base = { ...BASE_STATE, split: { ...BASE_STATE.split, aspectKey: "1:1" } };
      act(() => {
        editor.flushLayerCommit();
        editor.syncHistory([], -1);
        editor.apply(base);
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
  "commitCurrent", "undo", "undo", "redo", "wait", "flush", "burst",
];

function expectSame(model, at) {
  const fail = (what, detail) => { throw new Error(`${at}: ${what} ${detail ?? ""}`); };
  const { historyRef, historyIndexRef, history, historyIndex, layersRef, editorStateRef } = editor;
  if (historyIndexRef.current !== model.index || historyRef.current.length !== model.entries.length) {
    fail("position", `${[historyIndexRef.current, historyRef.current.length]}, expected ${[model.index, model.entries.length]}`);
  }
  if (historyIndex !== model.index || history !== historyRef.current) fail("rendered position");
  for (const layers of [layersRef.current, editor.layers]) if (!layersEqual(layers, model.layers)) fail("layers");
  for (const state of [editorStateRef.current, editor.editorState]) if (!stateEquals(state, model.state)) fail("state");
}

function expectSameEntries(model, at) {
  editor.historyRef.current.forEach((entry, i) => {
    const expected = model.entries[i];
    if (!stateEquals(entry.state, expected.state) || !layersEqual(entry.layers, expected.layers)) throw new Error(`${at}: entry ${i}`);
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
          const name = chance.random() < 0.02 ? "rebased" : chance.random() < 0.002 ? "open" : chance.pick(USUAL);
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

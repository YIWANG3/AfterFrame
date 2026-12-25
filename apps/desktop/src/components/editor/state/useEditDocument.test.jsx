// The editor's history, on React itself: held step by step to the history without it
// (doc/editHistory.js), over long runs of what the tools do.

import { env } from "node:process";
import { act, StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_FEATHER, createGroup, valueEquals } from "../../../../shared/editDocument.mjs";
import { mirrorGeometry, turnGeometry } from "../../../../shared/editGeometry.mjs";
import { setLut, setMargins } from "../doc/canvasCommands";
import { boardOf, featherOf, patchFeather, photoOf, removeNode, setNodeFields } from "../doc/commands";
import { componentFromBuiltin, componentFromUserTemplate } from "../doc/components";
import { createEditHistory } from "../doc/editHistory";
import { frameOf, placedOf } from "../doc/frameCommands";
import { layoutKey } from "../doc/layout";
import { gathered, placeIn } from "../doc/nodeTree";
import { takeSource } from "../doc/photoSources";
import { convertNode, placeOnBoard, putConverted } from "../doc/sides";
import { shownView } from "../doc/testing/shownView";
import { EXIF, envOf, measure, savedTemplate, stubbedDocument } from "../doc/testing/todaysFrame";
import { BASE_STATE } from "../doc/testing/v1Edit";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { patchLayers } from "../layerEdits";
import { MOCKUPS } from "../mockups";
import { createDefaultLayer, createStickerLayer } from "../textState";
import { withGeometryOf } from "./editorStateModel";
import { useEditDocument } from "./useEditDocument";
import { useEditorView } from "./useEditorView";

// Just enough of a document for a component that draws nothing, and a canvas that
// measures a frame's words.
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9, createElement: stubbedDocument().createElement };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root;
let editor; // what the hooks returned last
let rendered; // how often they came to the screen
let firstEnv; // what the edit is laid out with when the host comes
let giveEnv; // and another, from then on
let pageMeasure; // a text's width while nothing is laid out (useLayoutEnv's measure)
let giveFonts; // how many times fonts have loaded (useLayoutEnv's fonts)
beforeEach(() => {
  vi.useFakeTimers();
  rendered = 0;
  firstEnv = null;
  pageMeasure = null;
  root = createRoot(stubDocument());
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// As EditorOverlay has it: the env, the measure and the fonts are useLayoutEnv's, made of
// the edit further down.
function Host() {
  const view = useEditorView();
  const envRef = useRef(null);
  const measureRef = useRef(null);
  const fontsRef = useRef(0);
  const [given, setGiven] = useState(() => firstEnv);
  const [fonts, setFonts] = useState(0);
  editor = { ...view, ...useEditDocument(view, { envRef, measureRef, fontsRef }) };
  envRef.current = given;
  measureRef.current = pageMeasure;
  fontsRef.current = fonts;
  giveEnv = (next) => act(() => setGiven(next));
  giveFonts = (next) => act(() => setFonts(next));
  useEffect(() => {
    rendered += 1;
  });
  return null;
}
function mount(strict = false) {
  act(() => root.render(strict ? <StrictMode><Host /></StrictMode> : <Host />));
}

// A step, as the tools' state, layers and softness.
function readOf({ doc }) {
  const { transition } = editor.editRef.current;
  return { state: transition.state(doc), layers: transition.layers(doc), feather: featherOf(doc) };
}

// The photo in each of its renditions: of one shape, nearly, and not at all.
const RENDITIONS = [{ w: 6048, h: 4024 }, { w: 3024, h: 2012 }, { w: 1620, h: 1080 }, { w: 800, h: 1200 }, { w: 900, h: 900 }];
const photo = (s1, path = "/a.jpg") => ({ s1, source: { assetId: 1, path } });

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
  // The ids of the user's own on the artboard: a write puts one there (`onBoard`).
  const toBoard = new Set();
  const layer = () => {
    made += 1;
    if (random() < 0.5) {
      return { ...createStickerLayer({ stickerPath: "data:x", naturalWidth: 9, naturalHeight: 6, sourceLabel: "c" }, { x: random(), y: random(), scale: 0.1 }), id: `s${made}` };
    }
    const frameText = random() < 0.4 ? { tokenSource: { template: "{camera_model}" } } : null;
    if (frameText) toBoard.add(`t${made}`);
    return { ...createDefaultLayer({ text: "t", x: random(), y: random(), fontSize: 40, ...frameText }), id: `t${made}` };
  };
  const written = (given) => ({ onBoard: given.filter(({ id }) => toBoard.has(id)).map(({ id }) => id) });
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
    () => ({ ...now, aspectKey: pick(["free", "1:1", "2.35:1"]), customAspect: null }),
    () => ({ ...now, canvas: { ...now.canvas, aspect: pick([null, "4:5"]), pad: { ...now.canvas.pad, top: pick([0, 0.1]) } } }),
    () => ({ ...now, lut: pick([null, { id: "L", name: "L", strength: 0.5 }]) }),
  ])();
  // What some of them say the crop tool's zoom is from then on.
  const zoom = () => pick([1, 1.5, 2.2, 8]);
  const view = () => pick([undefined, undefined, { zoom: zoom() }]);
  return { layers, written, state, view, zoom };
}

// The history by itself, with a zoom beside it, and what it is laid out with.
function plainHistory() {
  let cropView = { zoom: 1 };
  let given = null;
  const setCropView = (next) => { cropView = next; };
  const history = createEditHistory({ get: () => cropView, set: setCropView }, { env: () => given });
  return Object.assign(history, {
    getCropView: () => cropView, setCropView,
    setEnv: (next) => { given = next; },
  });
}

// What useLayoutEnv gives: another frozen object, of a higher version, for anything else.
let versions = 0;
const laidOutWith = (exif, more) => Object.freeze({ ...envOf(exif), ...more, version: (versions += 1) });
const TEMPLATES = [
  ...FRAME_TEMPLATES.map(componentFromBuiltin),
  componentFromUserTemplate({ ...savedTemplate({ aspect: "4:5" }), id: "user:2" }),
];

// Each of these does one thing to the hook and the same to the plain history.
function operations(chance, plain) {
  const { pick } = chance;
  const edits = editsFrom(chance);
  let stale = plain.state; // what a closure from a while ago would still write
  let timed = false; // whether the hook has a timer, to end a run of layer edits by
  const both = (run) => {
    act(() => run(editor, (layers) => () => layers)); // written by a function of those there are
    run(plain, (layers) => layers);
  };
  const ops = {
    record() {
      const next = edits.state(plain.state);
      const view = edits.view();
      both((h) => h.record(next, view));
    },
    live() {
      const next = edits.state(plain.state);
      const view = edits.view();
      both((h) => h.apply(next, view));
    },
    dragged() {
      const next = edits.state(plain.state);
      const view = { zoom: edits.zoom(), stash: pick([true, false]) };
      both((h) => h.apply(next, view));
    },
    // A button of the crop panel's, which makes it of the geometry there is.
    turned() {
      const turn = pick([(from) => turnGeometry(from, 1), (from) => turnGeometry(from, -1), (from) => mirrorGeometry(from, "h"), (from) => mirrorGeometry(from, "v")]);
      const view = edits.view();
      plain.recordGeometry(turn(photoOf(plain.live.doc).geometry), view);
      act(() => editor.recordGeometry(turn(editor.geometryRef.current), view));
    },
    zoomed() {
      const zoom = edits.zoom();
      act(() => editor.setCropView({ zoom }));
      plain.setCropView({ zoom });
    },
    recordStale() {
      const next = edits.state(stale);
      stale = plain.state;
      both((h) => h.record(next));
    },
    commitLayers() {
      const next = edits.layers(plain.layers);
      both((h, as) => h.commitLayers(as(next), edits.written(next)));
    },
    liveLayers() {
      const next = edits.layers(plain.layers);
      both((h, as) => h.applyLayers(as(next), edits.written(next)));
    },
    coalesced() {
      const next = edits.layers(plain.layers);
      const signature = pick(["a", "b"]);
      both((h, as) => h.commitLayersCoalesced(as(next), signature, edits.written(next)));
      timed = true;
    },
    softened() {
      const feather = pick([DEFAULT_FEATHER, DEFAULT_FEATHER, 0, 0.2, 0.3]);
      act(() => editor.setDepthFeather(feather));
      plain.setFeather(feather);
      timed = false;
    },
    // The arrow keys in the list of LUTs, which no timer of the hook's ends.
    browsed() {
      const next = { ...plain.state, lut: pick([null, { id: "L", name: "L", strength: 0.5 }, { id: "M", name: "M", strength: 1 }]) };
      both((h) => h.browse(next));
      timed = false;
    },
    browseEnds: () => both((h) => h.endBrowse()),
    commitCurrent: () => both((h) => h.commitCurrent()),
    undo: () => both((h) => h.undo()),
    redo: () => both((h) => h.redo()),
    flush: () => both((h) => h.flushLayerCommit()),
    photoCleared() {
      const keepsFeather = pick([true, false]);
      both((h) => h.command((doc) => {
        const bare = photoOf(doc).children.reduce((left, { id }) => removeNode(left, id), doc);
        return patchFeather(bare, keepsFeather ? featherOf(bare) : DEFAULT_FEATHER);
      }));
    },
    wait() {
      act(() => vi.advanceTimersByTime(351));
      if (timed) plain.flushLayerCommit();
      timed = false;
    },
    burst() {
      for (let i = 0; i < 6; i += 1) ops.record();
    },
    mapped() {
      const map = (state) => ({ ...state, crop: { ...state.crop, cy: 1 - state.crop.cy, h: state.crop.h / 2 } });
      const mapNode = pick([undefined, () => (node) => (node.anchor ? { ...node, anchor: { u: node.anchor.u, v: 1 - node.anchor.v } } : node)]);
      const live = map(plain.state);
      both((h) => h.mapHistory(map, mapNode?.()));
      both((h) => h.apply(live));
    },
    // Another rendition of the photo.
    photo() {
      const s1 = pick(RENDITIONS);
      both((h) => h.setPhoto(photo(s1)));
    },
    // A template on, of the photo's EXIF as the env has it or another.
    template(component = pick(TEMPLATES)) {
      const options = chance.random() < 0.5 ? [] : [{ exif: pick(Object.values(EXIF)) }];
      both((h) => h.applyTemplate(component, ...options));
    },
    noTemplate: () => both((h) => h.removeFrame()),
    camera() {
      const patch = pick([{ id: pick(MOCKUPS).id }, { fit: pick(["fill", "contain"]) }, { rotation: pick([0, 90, "auto"]) }, { layout: pick(["screen", "stack"]) }]);
      both((h) => h.setMockup(patch));
    },
    // A slider of the camera's, on its way or let go of.
    cameraSlider() {
      const patch = pick([{ radius: pick([0, 12, 40, 100]) }, { exposure: pick([-100, -30, 0, 55]) }]);
      const live = chance.random() < 0.7;
      both((h) => h.setMockup(patch, { live }));
    },
    // Another env: a picture or the EXIF came, a font loaded, or nothing is laid out.
    surroundings() {
      const { edit, history, historyIndex } = editor;
      const next = pick([
        () => null,
        () => laidOutWith(pick(Object.values(EXIF))),
        () => laidOutWith(EXIF["Canon R5"], { measure: (text, { fontPx }) => [...(text || " ")].length * fontPx * 0.6 }),
        () => laidOutWith(EXIF["Sony α7C II"], { logoImage: () => null }),
      ])();
      giveEnv(next);
      plain.setEnv(next);
      if (editor.edit !== edit || editor.history !== history || editor.historyIndex !== historyIndex) throw new Error("another env is an edit");
    },
    open() {
      const base = BASE_STATE;
      const s1 = pick(RENDITIONS);
      act(() => {
        editor.end();
        editor.seed(base, photo(s1));
      });
      plain.end();
      plain.setPhoto(photo(s1));
      plain.setBaseline(base);
      plain.record(base, { zoom: 1 });
      stale = base;
    },
  };
  return ops;
}

const USUAL = [
  "record", "record", "commitLayers", "commitLayers", "coalesced", "coalesced", "softened", "live", "liveLayers", "recordStale",
  "dragged", "turned", "zoomed", "commitCurrent", "undo", "undo", "redo", "wait", "flush", "burst", "photoCleared",
  "browsed", "browsed", "browseEnds",
];

function expectSame(plain, at) {
  const fail = (what, detail) => { throw new Error(`${at}: ${what} ${detail ?? ""}`); };
  const { historyRef, historyIndexRef, history, historyIndex, layersRef, editorStateRef, cropViewRef, cropView } = editor;
  if (editor.edit !== editor.editRef.current) fail("rendered edit");
  if (historyIndexRef.current !== plain.index || historyRef.current.length !== plain.steps.length) {
    fail("position", `${[historyIndexRef.current, historyRef.current.length]}, expected ${[plain.index, plain.steps.length]}`);
  }
  if (historyIndex !== plain.index || history !== historyRef.current) fail("rendered position");
  for (const layers of [layersRef.current, editor.layers]) if (!valueEquals(layers, plain.layers)) fail("layers");
  for (const state of [editorStateRef.current, editor.editorState]) if (!valueEquals(state, plain.state)) fail("state");
  // Its key names pixels by each history's own blob keys (blobStore.js), which differ where a
  // picture is on the artboard: a sticker dragged into a margin.
  const named = boardOf(plain.live.doc).children.some((node) => node.source?.kind === "blob");
  const { key, ...laidOut } = editor.layout;
  const { key: plainKey, ...asPlain } = plain.layoutOf(plain.live.doc);
  if (!valueEquals(laidOut, asPlain) || (!named && key !== plainKey)) fail("layout");
  if (!valueEquals(editor.geometryRef.current, photoOf(plain.live.doc).geometry)) fail("geometry");
  for (const feather of [editor.depthFeatherRef.current, editor.depthFeather]) if (feather !== plain.feather) fail("softness", `${feather}, expected ${plain.feather}`);
  const { zoom: expected } = plain.getCropView();
  for (const { zoom } of [cropViewRef.current, cropView]) if (zoom !== expected) fail("zoom", `${zoom}, expected ${expected}`);
}

function expectSameEntries(plain, at) {
  editor.historyRef.current.forEach((entry, i) => {
    const step = plain.steps[i];
    const expected = { state: plain.stateOf(step), layers: plain.layersOf(step), feather: featherOf(step.doc) };
    if (!valueEquals(readOf(entry), expected)) throw new Error(`${at}: entry ${i}`);
    if (entry.cropView.zoom !== step.cropView.zoom) throw new Error(`${at}: the zoom of entry ${i}`);
  });
  if (!valueEquals(editor.baseSnapshotRef.current, plain.stateOf(plain.baseline))) throw new Error(`${at}: baseline`);
}

// Four runs of it, each short enough for a slow machine; EDIT_FUZZ_RUNS=24 makes more.
const RUNS = Number(env.EDIT_FUZZ_RUNS) || 4;
const STEPS = 500;
// Each run is at the history's cap for ten steps at least: one that undid too much to come to
// it by chance goes on with edits until it has been. Run 7 is one, and is always made.
const LATE_AT_CAP = 7;
const AT_CAP = 10;
const LONGEST = STEPS + 200;

describe("the history, step by step as it is without React", () => {
  const seeds = Array.from({ length: RUNS }, (_, i) => i + 1);
  if (RUNS < LATE_AT_CAP) seeds.push(LATE_AT_CAP);
  for (const strict of [false, true]) {
    for (const seed of seeds) {
      it(`run ${seed}${strict ? ", in StrictMode" : ""}`, () => {
        const chance = randomFrom(seed * 7919);
        const plain = plainHistory();
        const run = operations(chance, plain);
        mount(strict);
        run.open();
        let atCap = 0;
        for (let i = 0; i < STEPS || (atCap < AT_CAP && i < LONGEST); i += 1) {
          // Now and then something an edit is not.
          const name = i >= STEPS ? "record" : chance.random() < 0.04 ? chance.pick(["mapped", "photo"]) : chance.random() < 0.002 ? "open" : chance.pick(USUAL);
          run[name]();
          expectSame(plain, `step ${i}, ${name}`);
          if (i % 25 === 0) expectSameEntries(plain, `step ${i}, ${name}`);
          if (plain.steps.length === 80) atCap += 1;
        }
        expectSameEntries(plain, "the end");
        expect(atCap).toBeGreaterThanOrEqual(AT_CAP);
      });
    }
  }
});

// What a frame's panels do besides, and what it is laid out with. Shorter: each step lays
// a frame out.
const FRAMED = [...USUAL, "template", "template", "noTemplate", "camera", "cameraSlider", "surroundings", "surroundings"];
const FRAMED_STEPS = 150;
const CAMERA = componentFromBuiltin({ id: "camera-screen" });

describe("the history with a frame, step by step as it is without React", () => {
  for (const strict of [false, true]) {
    for (let seed = 1; seed <= RUNS; seed += 1) {
      it(`run ${seed}${strict ? ", in StrictMode" : ""}`, () => {
        const chance = randomFrom(seed * 104729);
        const plain = plainHistory();
        const run = operations(chance, plain);
        mount(strict);
        run.open();
        run.surroundings();
        // A camera at least once, whatever comes after.
        run.template(CAMERA);
        run.camera();
        expectSame(plain, "a camera");
        for (let i = 0; i < FRAMED_STEPS; i += 1) {
          const name = chance.random() < 0.04 ? chance.pick(["mapped", "photo"]) : chance.pick(FRAMED);
          run[name]();
          expectSame(plain, `step ${i}, ${name}`);
          if (i % 25 === 0) expectSameEntries(plain, `step ${i}, ${name}`);
        }
        expectSameEntries(plain, "the end");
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
      (h) => h.commitLayers(() => TEXT),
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
    run((h) => h.applyLayers(() => []));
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
    run((h) => h.commitLayers(() => [sticker]));
    const stringify = vi.spyOn(JSON, "stringify");
    run((h) => {
      for (let i = 0; i < 100; i += 1) h.applyLayers((now) => now.map((layer) => ({ ...layer, x: 0.5 + i / 1000 })));
    });
    expect(stringify).not.toHaveBeenCalled();
    run((h) => h.commitCurrent());
    expect(stringify).not.toHaveBeenCalled();
    stringify.mockRestore();
  });
});

describe("the geometry put back to what the photo was opened with", () => {
  const pad = { ...BASE_STATE.canvas.pad, top: 0.1 };
  const EDITED = {
    ...CORNER, aspectKey: "1:1", freeAngle: 12, quarterTurns: 1, flipX: true,
    canvas: { ...BASE_STATE.canvas, pad, aspect: "9:16" },
    lut: { id: "L", name: "L", strength: 0.5 },
  };

  it("is one step, which takes nothing else and whose undo brings all of it back", () => {
    mount();
    run((h) => h.record(BASE_STATE));
    run((h) => h.commitLayers(() => TEXT));
    run((h) => h.record(EDITED));
    const { layers } = editor;
    const nodes = () => photoOf(editor.edit.doc).children;
    const before = nodes();
    zoomTo(3);
    const reset = { ...BASE_STATE, canvas: EDITED.canvas, lut: EDITED.lut };
    run((h) => h.record(withGeometryOf(h.editorStateRef.current, BASE_STATE), { zoom: 1 }));
    expect([at(), zoomNow()]).toEqual([[3, 4], 1]);
    expect(editor.editorState).toEqual(reset);
    expect(editor.layers).toEqual(TEXT);
    run((h) => h.undo());
    expect([at(), zoomNow()]).toEqual([[2, 4], 3]);
    expect(editor.editorState).toEqual(EDITED);
    expect(editor.layers).toEqual(layers);
    expect(nodes()).toBe(before);
    run((h) => h.redo());
    expect([at(), zoomNow()]).toEqual([[3, 4], 1]);
    expect(editor.editorState).toEqual(reset);
  });
});

describe("what is not an edit, made to the history", () => {
  it("changes every entry and the baseline, and neither the position nor the zooms", () => {
    mount();
    run((h) => h.seed(BASE_STATE, photo(RENDITIONS[0])));
    run((h) => h.record(HALF, { zoom: 2 }));
    run((h) => h.record(CORNER, { zoom: 3 }));
    run((h) => h.undo());
    const narrower = (state) => ({ ...state, crop: { ...state.crop, w: state.crop.w / 2 } });
    run((h) => h.mapHistory(narrower));
    expect(editor.history).toBe(editor.historyRef.current);
    run((h) => h.apply(narrower(h.editorStateRef.current)));
    expect(at()).toEqual([1, 3]);
    expect(editor.historyRef.current.map((entry) => [readOf(entry).state.crop.w, entry.cropView.zoom])).toEqual([[0.5, 1], [0.25, 2], [0.25, 3]]);
    expect(editor.baseSnapshotRef.current.crop.w).toBe(0.5);
    run((h) => h.redo());
    expect(editor.editorState.crop).toEqual({ ...CORNER.crop, w: 0.25 });
    expect(zoomNow()).toBe(3);
  });
});

// ── What the history by itself has none of ───────────────────────────────────────────────

for (const strict of [false, true]) {
  const [S1, , OTHER_SHAPE] = RENDITIONS;
  const ANGLED = { ...HALF, freeAngle: 7 };
  const movedTo = (x) => (h) => h.commitLayersCoalesced(() => [{ ...TEXT[0], x }], "x");
  const wait = (ms) => act(() => vi.advanceTimersByTime(ms));
  const open = () => run((h) => {
    h.end();
    h.seed(BASE_STATE, photo(S1));
  });
  const imagesOf = ({ doc }) => Object.values(doc.sources).map(({ path, s1Aspect }) => [path, s1Aspect]);

  describe(`the edit there is${strict ? " (StrictMode)" : ""}`, () => {
    beforeEach(() => {
      mount(strict);
      open();
    });

    it("is there for a handler at once, and rendered", () => {
      const refs = Object.keys(editor).filter((key) => key.endsWith("Ref"));
      const before = { ...editor };
      act(() => {
        editor.record(ANGLED);
        editor.commitLayers(() => TEXT);
        expect(editor.editorStateRef.current).toEqual(ANGLED);
        expect(editor.layersRef.current).toEqual(TEXT);
        expect([editor.historyIndexRef.current, editor.historyRef.current.length]).toEqual([2, 3]);
        expect(editor.editRef.current).not.toBe(before.edit);
        expect(editor.geometryRef.current).toBe(photoOf(editor.editRef.current.doc).geometry);
        expect([editor.editorState, editor.layers, editor.historyIndex]).toEqual([BASE_STATE, [], 0]);
      });
      expect([editor.editorState, editor.layers, editor.historyIndex]).toEqual([ANGLED, TEXT, 2]);
      expect(editor.history).toBe(editor.historyRef.current);
      expect(editor.edit).toBe(editor.editRef.current);
      expect(editor.layoutRef.current).toEqual(editor.layout);
      expect(editor.offBoardRef.current).toEqual(editor.offBoard);
      expect(refs).toHaveLength(12);
      for (const key of refs) expect(editor[key]).toBe(before[key]);
    });

    it("of an edit that was saved is that, opened again, and gives what the file is made of, as opened and as it is", () => {
      const TURNED = { ...HALF, quarterTurns: 1 };
      run((h) => {
        h.record(TURNED);
        h.commitLayers(() => TEXT);
      });
      const saved = structuredClone(editor.edit.doc);
      run((h) => {
        h.end();
        h.reopen(saved, photo(S1, "/moved.jpg"));
      });
      expect([editor.editorState, editor.layers, editor.historyIndex, editor.history.length]).toEqual([TURNED, TEXT, 0, 1]);
      expect(imagesOf(editor.edit)[0][0]).toBe("/moved.jpg");
      expect(editor.baseSnapshotRef.current).toEqual(TURNED);
      expect(editor.untouchedRef.current).toEqual(BASE_STATE);
      const asSaved = editor.partsNow();
      expect(asSaved).toEqual({
        doc: editor.edit.doc, state: TURNED, layers: TEXT, depthFeather: editor.depthFeatherRef.current,
        layout: editor.layoutRef.current, offBoard: editor.offBoardRef.current,
      });
      run((h) => h.commitLayers(() => []));
      expect(editor.partsNow().layers).toEqual([]);
      expect(editor.partsNow({ asOpened: true })).toEqual(asSaved);
      run((h) => {
        h.end();
        h.reopen(saved, photo(OTHER_SHAPE), { resetsCrop: true });
      });
      expect(editor.editorState).toMatchObject({ quarterTurns: 0, crop: BASE_STATE.crop });
      expect(editor.layers).toHaveLength(1);
    });

    // Each is read by the picture it is on: what it was opened as by the photo's shape, though
    // another is live.
    it("on another picture of the photo is one step, and what it was opened as is read as it was", () => {
      const HALF_SQUARE = { ...HALF, aspectKey: "1:1", crop: { cx: 0.5, cy: 0.5, w: S1.h / S1.w / 2, h: 0.5 } };
      const doc = (() => {
        run((h) => {
          h.record(HALF_SQUARE);
          h.commitLayers(() => TEXT);
        });
        return structuredClone(editor.edit.doc);
      })();
      run((h) => {
        h.end();
        h.reopen(doc, photo(S1));
      });
      const asOpened = editor.partsNow();
      const sid = editor.newSid();
      const source = { assetId: 2, path: "/r.png", s1Aspect: 1 };
      run((h) => h.changeSource((now) => takeSource(now, { sid, source, via: "repaint", at: "2026-12-23T09:00:00.000Z" })));
      expect([editor.historyIndex, editor.history.length, editor.edited]).toEqual([1, 2, true]);
      expect(editor.editorState.crop).toEqual({ cx: 0.5, cy: 0.5, w: expect.closeTo(S1.h / S1.w / 2, 9), h: expect.closeTo(S1.h / S1.w / 2, 9) });
      const now = editor.partsNow();
      expect([now.state, now.layers, now.layout, now.offBoard]).toEqual([editor.editorState, editor.layers, editor.layout, editor.offBoard]);
      expect(editor.offBoardRef.current).toBe(editor.offBoard);
      const parts = editor.partsNow({ asOpened: true });
      for (const key of Object.keys(asOpened)) expect(parts[key], key).toBe(asOpened[key]);
      expect(editor.sourceFiles().sort()).toEqual(["/a.jpg", "/r.png"]);
      run((h) => h.undo());
      expect(editor.editorState).toBe(asOpened.state);
      expect(editor.newSid()).not.toBe(sid);
    });

    // A RAW opened on its embedded JPEG begins with the crop of that, and has it on any
    // picture of the photo.
    it("is reset to what the photo began as, on the picture it is drawn from by now", () => {
      const s1 = { w: S1.w, h: S1.w / 1.6 };
      const began = { ...BASE_STATE, crop: { cx: 0.5, cy: 0.5, w: 1, h: 0.9 } };
      run((h) => {
        h.end();
        h.seed(BASE_STATE, photo(s1));
        h.mapHistory(() => began);
        h.apply(began, { carried: true });
        h.record({ ...began, aspectKey: "1:1", crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.8 } });
      });
      expect(editor.untouchedRef.current.crop).toEqual(began.crop);
      const source = { assetId: 2, path: "/r.png", s1Aspect: 1 };
      run((h) => h.changeSource((now) => takeSource(now, { sid: h.newSid(), source, via: "repaint", at: "2026-12-23T09:00:00.000Z" })));
      const { crop } = editor.untouchedRef.current;
      expect(crop).toEqual({ cx: 0.5, cy: 0.5, w: 1, h: expect.closeTo(0.9 / 1.6, 9) });
      run((h) => h.record(withGeometryOf(h.editorStateRef.current, h.untouchedRef.current)));
      expect(editor.editorState).toMatchObject({ aspectKey: "free", crop });
    });

    it("renders again for what is known of a picture's file, which is no step", () => {
      const [before, { edit, historyIndex }] = [rendered, editor];
      const facts = { w: 1536, h: 1024, version: "v1", rendition: "original" };
      run((h) => h.knowSource("s2", facts));
      expect(rendered).toBeGreaterThan(before);
      expect(editor.knownSources()).toEqual({ s2: facts });
      expect([editor.edit, editor.historyIndex]).toEqual([edit, historyIndex]);
    });

    it("says how what is copied is grouped, and groups what is pasted so, in one step", () => {
      run((h) => h.commitLayers(() => TEXT));
      const [{ id }] = TEXT;
      run((h) => h.command((doc) => gathered(doc, [id], createGroup({ id: "g", name: "Sky" }))));
      editor.copyNodes(["g"]);
      expect(editor.getCopiedTrees()).toEqual([{ group: { name: "Sky", opacity: 100, visible: true, locked: false }, children: [{ leaf: 0, visible: true, locked: false }] }]);
      const { historyIndex } = editor;
      const regroup = [{ id: "g2", ids: ["pasted"], group: editor.getCopiedTrees()[0].group, leaves: { pasted: { visible: false, locked: true } } }];
      run((h) => h.commitLayers((now) => [...now, { ...h.getCopiedLayers()[0], id: "pasted" }], { regroup }));
      expect(editor.historyIndex).toBe(historyIndex + 1);
      expect(placeIn(editor.edit.doc, "pasted")).toMatchObject({ groups: ["g2"], node: { visible: false, locked: true } });
      expect(editor.layers).toEqual(TEXT);
    });

    it("renders what it was before as what it was, and nothing for a write of nothing", () => {
      run((h) => h.record(ANGLED));
      run((h) => h.commitLayers(() => TEXT));
      const { edit, layers, editorState } = editor;
      const nodes = () => photoOf(editor.edit.doc).children;
      const [before, attached] = [rendered, nodes()];
      run((h) => {
        h.apply({ ...editorState });
        h.applyLayers(() => layers.map((layer) => ({ ...layer })));
        h.record(structuredClone(editorState));
        h.commitLayers(() => structuredClone(layers));
        h.commitCurrent();
        h.flushLayerCommit();
        h.redo();
      });
      expect(rendered).toBe(before);
      run((h) => h.record({ ...ANGLED, flipX: true }));
      expect(editor.edit).not.toBe(edit);
      expect(nodes()).toBe(attached);
      run((h) => h.undo());
      expect(editor.editorState).toBe(editorState);
      expect(editor.layers.map((layer, i) => layer === layers[i])).toEqual([true]);
      expect(rendered).toBe(before + 2);
    });

    it("is what was copied too, at once and wherever the photo is by then, which renders nothing", () => {
      run((h) => h.commitLayers(() => TEXT));
      const before = rendered;
      act(() => {
        editor.commitLayers((now) => now.map((layer) => ({ ...layer, x: 0.3 })));
        editor.copyNodes([TEXT[0].id]);
        expect(editor.getCopiedLayers()).toEqual([{ ...TEXT[0], x: 0.3 }]);
      });
      expect(rendered).toBe(before + 1);
      run((h) => h.recordGeometry(turnGeometry(h.geometryRef.current, 1)));
      expect(editor.getCopiedLayers()).toEqual(editor.layers);
      expect(editor.layers[0].y).toBeCloseTo(0.3, 12);
      run((h) => h.end());
      expect(editor.getCopiedLayers()).toEqual([{ ...TEXT[0], x: 0.3 }]);
    });

    // Where a paste goes (useTextTool.pasteClipboard): where what it is a copy of was.
    it("says which of what was copied was on the artboard", () => {
      const own = createDefaultLayer({ id: "own", text: "own", x: 0.5, y: 0.5, fontSize: 40 });
      run((h) => h.commitLayers(() => [...TEXT, own], { onBoard: ["own"] }));
      expect(photoOf(editor.edit.doc).children.map(({ id }) => id)).toEqual([TEXT[0].id]);
      editor.copyNodes(["own"]);
      expect(editor.getCopiedOnBoard()).toEqual(new Set(["own"]));
      editor.copyNodes([TEXT[0].id, "own"]);
      expect(editor.getCopiedOnBoard()).toEqual(new Set(["own"]));
      editor.copyNodes([TEXT[0].id]);
      expect(editor.getCopiedOnBoard()).toEqual(new Set());
    });

    // The layers panel's menu offers Copy by the same rule copyNodes copies by.
    it("says whether a copy of these would copy something", () => {
      run((h) => h.commitLayers(() => TEXT));
      expect([editor.canCopy([TEXT[0].id]), editor.canCopy(["photo", "artboard"]), editor.canCopy(["gone"]), editor.canCopy([])]).toEqual([true, false, false, false]);
    });

    // What a drag took off the photo into a margin goes back onto it (docs/edit-document.md,
    // 13.3 item 8): the session remembers it, whatever is rendered, until another photo.
    it("remembers what a drag took off the photo, until another photo is open", () => {
      const dropAt = (y) => (h) => {
        h.applyLayers((now) => now.map((layer) => ({ ...layer, y })));
        h.commitCurrent();
      };
      const placed = () => placedOf(editor.edit.doc).map(({ id }) => id);
      const { id } = TEXT[0];
      run((h) => h.record({ ...BASE_STATE, canvas: { ...BASE_STATE.canvas, pad: { top: 0, right: 0, bottom: 0.3, left: 0 } } }));
      run((h) => h.commitLayers(() => TEXT));
      run(dropAt(1.1));
      expect(placed()).toEqual([id]);
      mount(strict);
      run(dropAt(0.5));
      expect([placed(), photoOf(editor.edit.doc).children.map((node) => node.id)]).toEqual([[], [id]]);
      run(dropAt(1.1));
      open();
      run((h) => h.record({ ...BASE_STATE, canvas: { ...BASE_STATE.canvas, pad: { top: 0, right: 0, bottom: 0.3, left: 0 } } }));
      run((h) => h.commitLayers(() => [{ ...TEXT[0], y: 1.1 }], { onBoard: [id] }));
      run(dropAt(0.5));
      expect(placed()).toEqual([id]);
    });
  });

  describe(`a change of the layers${strict ? " (StrictMode)" : ""}`, () => {
    const WRITES = ["applyLayers", "commitLayers", "commitLayersCoalesced"];

    beforeEach(() => {
      mount(strict);
      open();
    });

    it("is a function of those there are and of the current step's, asked once", () => {
      run((h) => h.commitLayers(() => TEXT));
      for (const write of WRITES) {
        const change = vi.fn((now) => now.map((layer) => ({ ...layer, x: layer.x + 0.1 })));
        let before;
        act(() => {
          editor.applyLayers((now) => now.map((layer) => ({ ...layer, text: `${layer.text}.` }))); // no render yet
          before = [editor.layersRef.current, readOf(editor.historyRef.current[editor.historyIndexRef.current]).layers];
          editor[write](change, "x");
        });
        expect(change.mock.calls).toEqual([before]);
        expect(editor.layers).toEqual([{ ...before[0][0], x: before[0][0].x + 0.1 }]);
      }
    });

    it("is no array: one that was read a while ago would take back what was done since", () => {
      for (const write of WRITES) expect(() => run((h) => h[write](TEXT, "x")), write).toThrow("a function of those there are");
      expect([at(), editor.layers]).toEqual([[0, 1], []]);
    });

    it("that gives those there are is no edit: no run ends by it or waits longer, and what was undone can be done again", () => {
      const nothing = () => WRITES.forEach((write) => run((h) => h[write]((now) => now, "y")));
      run(movedTo(0.1));
      wait(200);
      nothing();
      expect(at()).toEqual([0, 1]);
      wait(150);
      expect(at()).toEqual([1, 2]);
      run(movedTo(0.2));
      nothing();
      run(movedTo(0.3));
      wait(350);
      expect(at()).toEqual([2, 3]);
      run((h) => h.undo());
      nothing();
      wait(350);
      expect(at()).toEqual([1, 3]);
      run((h) => h.redo());
      expect([at(), editor.layers[0].x]).toEqual([[2, 3], 0.3]);
    });

    // A drag hands over where it has come to, whatever became of the edit on its way.
    it("in the middle of a drag leaves what was done meanwhile as it is", () => {
      const shown = () => shownView({ s1: { w: 3024, h: 2012 }, crop: editor.editorState.crop });
      const view = {
        toDisplay: (layers) => shown().toDisplay(layers),
        fromDisplay: (layers) => shown().fromDisplay(layers),
      };
      const patched = (patches) => (now, head) => patchLayers(now, patches, view, head);
      for (let seed = 1; seed <= 12; seed += 1) {
        const { random, pick } = randomFrom(seed * 7919);
        const crop = () => {
          const [w, h] = [0.3 + random() * 0.5, 0.3 + random() * 0.5];
          return { ...editor.editorState, crop: { cx: w / 2 + random() * (1 - w), cy: h / 2 + random() * (1 - h), w, h } };
        };
        const dragTo = (x, y) => run((h) => h.applyLayers(patched({ a: { x, y } })));
        open();
        run((h) => h.commitLayers(() => ["a", "b", "c"].map((id) => ({ ...TEXT[0], id, x: random(), y: random(), fontSize: 50 + random() * 100 }))));
        run((h) => h.record(crop()));
        run((h) => h.commitLayers(patched({ b: { x: random(), fontSize: 30 } })));
        const { x, y } = view.toDisplay(editor.layers)[0];
        dragTo(x + 0.1, y);
        run(pick([
          (h) => h.undo(),
          (h) => h.record(crop()),
          (h) => h.commitLayers((now) => now.filter(({ id }) => id !== "b")),
          (h) => h.commitLayersCoalesced(patched({ c: { text: "meanwhile" } }), "c"),
        ]));
        const before = editor.layers;
        dragTo(x + 0.2, y + 0.05);
        expect(editor.layers.map(({ id }) => id)).toEqual(before.map(({ id }) => id));
        before.forEach((layer, i) => {
          const now = editor.layers[i];
          if (layer.id === "a") expect({ ...now, x: layer.x, y: layer.y }).toEqual(layer);
          else expect(now).toBe(layer);
        });
        expect(view.toDisplay(editor.layers)[0]).toMatchObject({ x: expect.closeTo(x + 0.2, 9), y: expect.closeTo(y + 0.05, 9) });
      }
    });
  });

  describe(`a run of layer edits${strict ? " (StrictMode)" : ""}`, () => {
    beforeEach(() => {
      mount(strict);
      open();
    });

    it("is one step, when nothing more has come for a while", () => {
      run(movedTo(0.1));
      wait(349);
      run(movedTo(0.2));
      wait(349);
      run(movedTo(0.3));
      wait(349);
      expect([at(), editor.history.length, editor.layers[0].x]).toEqual([[0, 1], 1, 0.3]);
      wait(1);
      expect([at(), editor.history.length, editor.historyIndex]).toEqual([[1, 2], 2, 1]);
    });

    it("that something else has ended has nothing left to become a step", () => {
      for (const end of [(h) => h.flushLayerCommit(), (h) => h.commitCurrent(), (h) => h.record(HALF), (h) => h.undo()]) {
        open();
        run(movedTo(0.1));
        run(end);
        const position = at();
        run((h) => h.applyLayers(() => [{ ...TEXT[0], x: 0.7 }])); // a drag that has begun since
        wait(1000);
        expect(at()).toEqual(position);
      }
    });

    it("goes on over another rendition of the photo", () => {
      run(movedTo(0.1));
      run((h) => h.setPhoto(photo(OTHER_SHAPE)));
      expect(at()).toEqual([0, 1]);
      run(movedTo(0.2));
      wait(350);
      expect([at(), editor.layers[0].x]).toEqual([[1, 2], 0.2]);
    });

    it("that waits when the photo is closed is no edit of the next one", () => {
      run(movedTo(0.1));
      run((h) => h.end());
      run((h) => h.seed(BASE_STATE, photo(OTHER_SHAPE, "/b.jpg")));
      wait(1000);
      expect([at(), editor.layers]).toEqual([[0, 1], []]);
    });
  });

  // The inspector's writes of a node its eye hides (U2), as commands.
  describe(`a run of commands${strict ? " (StrictMode)" : ""}`, () => {
    const sized = (fontSize) => (h) => h.commandCoalesced("a:fontSize", (doc) => setNodeFields(doc, photoOf(doc).children[0].id, { fontSize }));
    const sizeNow = () => photoOf(editor.edit.doc).children[0].fontSize;
    beforeEach(() => {
      mount(strict);
      open();
      run((h) => h.commitLayers(() => TEXT));
    });

    it("is one step, when nothing more has come for a while", () => {
      for (const size of [70, 80, 90]) {
        run(sized(size));
        wait(349);
      }
      expect([at(), sizeNow()]).toEqual([[1, 2], 90]);
      wait(1);
      expect(at()).toEqual([2, 3]);
      run((h) => h.undo());
      expect(sizeNow()).not.toBe(90);
    });

    // A softness dragged is a run that no time ends: a write of nothing does not start one.
    it("waits no longer for a write of nothing, and none begins by it", () => {
      const nothing = (h) => h.commandCoalesced("a:fontSize", (doc) => doc, { ifChanged: true });
      run(sized(70));
      wait(200);
      run(nothing);
      wait(150);
      expect(at()).toEqual([2, 3]);
      run((h) => h.setDepthFeather(0.3));
      run(nothing);
      wait(1000);
      expect([at(), editor.onItsWay]).toEqual([[2, 3], true]);
    });

    it("is ended by a run of layer edits, whose own wait then counts", () => {
      run(sized(70));
      run(movedTo(0.2));
      expect(at()).toEqual([2, 3]);
      wait(350);
      expect(at()).toEqual([3, 4]);
    });
  });

  describe(`the depth's softness${strict ? " (StrictMode)" : ""}`, () => {
    const softened = (feather) => (h) => h.setDepthFeather(feather);
    const letGo = (h) => h.flushLayerCommit();
    beforeEach(() => {
      mount(strict);
      open();
    });

    it("is there for a handler at once, and rendered", () => {
      act(() => {
        editor.setDepthFeather(0.3);
        expect([editor.depthFeatherRef.current, editor.depthFeather]).toEqual([0.3, DEFAULT_FEATHER]);
      });
      expect(editor.depthFeather).toBe(0.3);
      const before = rendered;
      run(softened(0.3));
      expect(rendered).toBe(before);
    });

    it("is one step of a drag, however long it rests before it is let go of", () => {
      for (const feather of [0.1, 0.2, 0.3]) {
        run(softened(feather));
        wait(1000);
        expect([at(), editor.depthFeather]).toEqual([[0, 1], feather]);
      }
      run(letGo);
      expect([at(), editor.history.length, editor.historyIndex]).toEqual([[1, 2], 2, 1]);
      run((h) => h.undo());
      expect([editor.depthFeather, editor.depthFeatherRef.current]).toEqual([DEFAULT_FEATHER, DEFAULT_FEATHER]);
      run((h) => h.redo());
      expect(editor.depthFeather).toBe(0.3);
    });

    it("there and back is none", () => {
      for (const feather of [0.1, 0.3, DEFAULT_FEATHER]) {
        run(softened(feather));
        wait(1000);
      }
      run(letGo);
      expect([at(), editor.depthFeather]).toEqual([[0, 1], DEFAULT_FEATHER]);
    });

    it("let go of where nothing was dragged is no step, and what was undone is still there", () => {
      run(softened(0.3));
      run(letGo);
      run((h) => h.undo());
      run(letGo);
      expect(at()).toEqual([0, 2]);
    });

    // However it ended, the timer of a run of a layer's has not come to its end yet.
    it.each([
      ["that goes on", () => {}],
      ["that is a step already", (h) => h.commitCurrent()],
      ["of the photo before", (h) => {
        h.end();
        h.seed(BASE_STATE, photo(OTHER_SHAPE, "/b.jpg"));
      }],
    ])("is not ended by the timer of a run of a layer's %s", (_what, end) => {
      run(movedTo(0.1));
      run(end);
      wait(100);
      run(softened(0.2));
      const [index] = at();
      wait(1000);
      run(softened(0.3));
      wait(1000);
      expect(at()).toEqual([index, index + 1]);
      run(letGo);
      expect([at(), editor.history.map(readOf).map(({ feather }) => feather).slice(-2)]).toEqual([[index + 1, index + 2], [DEFAULT_FEATHER, 0.3]]);
    });

    it("is a step of its own between a run of a layer's and another", () => {
      run(movedTo(0.1));
      run(softened(0.2));
      run(softened(0.3));
      run(movedTo(0.4));
      wait(350);
      expect(editor.history.map(readOf).map(({ layers, feather }) => [layers[0]?.x, feather]))
        .toEqual([[undefined, DEFAULT_FEATHER], [0.1, DEFAULT_FEATHER], [0.1, 0.3], [0.4, 0.3]]);
    });

    it("that something else has ended has nothing left to become a step", () => {
      for (const end of [(h) => h.flushLayerCommit(), (h) => h.commitCurrent(), (h) => h.record(HALF), (h) => h.commitLayers(() => TEXT), (h) => h.undo()]) {
        open();
        run(softened(0.3));
        run(end);
        expect(editor.history.map(readOf).map(({ feather }) => feather).slice(0, 2)).toEqual([DEFAULT_FEATHER, 0.3]);
        const position = at();
        run((h) => h.applyLayers(() => [{ ...TEXT[0], x: 0.7 }])); // a drag that has begun since
        wait(1000);
        expect(at()).toEqual(position);
      }
    });

    it("goes on being dragged over another rendition of the photo", () => {
      run(softened(0.2));
      run((h) => h.setPhoto(photo(OTHER_SHAPE)));
      expect([at(), editor.depthFeather]).toEqual([[0, 1], 0.2]);
      run(softened(0.3));
      run(letGo);
      expect([at(), editor.depthFeather]).toEqual([[1, 2], 0.3]);
    });

    it("is no other photo's", () => {
      run(softened(0.2));
      run(letGo);
      run(softened(0.3)); // not let go of when the photo is closed
      run((h) => h.end());
      expect(editor.depthFeather).toBe(DEFAULT_FEATHER);
      run((h) => h.seed(BASE_STATE, photo(OTHER_SHAPE, "/b.jpg")));
      wait(1000);
      expect([at(), editor.depthFeather, editor.depthFeatherRef.current]).toEqual([[0, 1], DEFAULT_FEATHER, DEFAULT_FEATHER]);
    });
  });

  describe(`what the arrow keys move${strict ? " (StrictMode)" : ""}`, () => {
    const nudged = (h) => h.nudge([TEXT[0].id], (doc) => {
      const [{ id, anchor }] = photoOf(doc).children;
      return setNodeFields(doc, id, { anchor: { ...anchor, u: anchor.u + 0.125 } });
    });
    const letGo = (h) => h.endNudge();
    beforeEach(() => {
      mount(strict);
      open();
      run((h) => h.commitLayers(() => TEXT));
    });

    it("held down is one step however long, and the key's release ends it", () => {
      run(nudged);
      wait(1000);
      run(nudged);
      wait(1000);
      expect([at(), editor.layers[0].x]).toEqual([[1, 2], 0.75]);
      run(letGo);
      expect(at()).toEqual([2, 3]);
      run((h) => h.undo());
      expect(editor.layers[0].x).toBe(0.5);
    });

    it("is not ended by the timer of a run of a layer's before it", () => {
      run(movedTo(0.1));
      run(nudged);
      const [index] = at();
      wait(1000);
      run(nudged);
      expect(at()).toEqual([index, index + 1]);
      run(letGo);
      expect(at()).toEqual([index + 1, index + 2]);
    });
  });

  describe(`the LUTs the arrow keys pass${strict ? " (StrictMode)" : ""}`, () => {
    const passed = (id) => (h) => h.browse({ ...h.editorStateRef.current, lut: { id, name: id, strength: 1 } });
    beforeEach(() => {
      mount(strict);
      open();
      run((h) => h.commitLayers(() => TEXT));
    });

    it("are no step however long they rest, until it is said that they have stopped", () => {
      run(passed("x"));
      run(passed("y"));
      wait(5000);
      expect([at(), editor.editorState.lut.id]).toEqual([[1, 2], "y"]);
      run((h) => h.endBrowse());
      expect(at()).toEqual([2, 3]);
      run((h) => h.undo());
      expect(editor.editorState.lut).toBe(null);
    });

    it("are not ended by the timer of a run of a layer's before them", () => {
      run(movedTo(0.1));
      run(passed("x"));
      const [index] = at();
      wait(1000);
      run(passed("y"));
      expect(at()).toEqual([index, index + 1]);
      run((h) => h.endBrowse());
      expect(at()).toEqual([index + 1, index + 2]);
    });
  });

  describe(`the mark that says the photo is edited${strict ? " (StrictMode)" : ""}`, () => {
    beforeEach(() => {
      mount(strict);
      open();
    });

    it.each([
      ["a layer", (h) => h.commitLayers(() => TEXT)],
      ["a layer that is being dragged in", (h) => h.applyLayers(() => TEXT)],
      ["a crop", (h) => h.record(HALF)],
      ["a margin", (h) => h.record({ ...BASE_STATE, canvas: { ...BASE_STATE.canvas, pad: { top: 0.1, right: 0, bottom: 0, left: 0 } } })],
      ["the softness", (h) => h.setDepthFeather(0.3)],
    ])("is rendered with %s, and gone with its undo", (_what, write) => {
      expect(editor.edited).toBe(false);
      run(write);
      expect(editor.edited).toBe(true);
      run((h) => h.commitCurrent());
      run((h) => h.undo());
      expect(editor.edited).toBe(false);
      run((h) => h.redo());
      expect(editor.edited).toBe(true);
      run((h) => h.end());
      expect(editor.edited).toBe(false);
    });

    it("is not, for turns and mirrors that end where they began", () => {
      run((h) => h.record({ ...BASE_STATE, flipX: true }));
      expect(editor.edited).toBe(true);
      run((h) => h.record({ ...BASE_STATE, flipX: true, flipY: true }));
      run((h) => h.record({ ...BASE_STATE, flipX: true, flipY: true, quarterTurns: 2 }));
      expect([at(), editor.edited]).toEqual([[3, 4], false]);
    });
  });

  // ── What the artboard is laid out with ───────────────────────────────────

  const BAR = componentFromBuiltin({ id: "bar-id" });
  const CANON = laidOutWith(EXIF["Canon R5"]);
  // The same edit on the history by itself, laid out with this env.
  const byItself = (laidOut, edit) => {
    const plain = plainHistory();
    plain.setEnv(laidOut);
    plain.setPhoto(photo(S1));
    plain.setBaseline(BASE_STATE);
    plain.record(BASE_STATE);
    edit(plain);
    return plain;
  };
  const framed = (h) => h.applyTemplate(BAR, { exif: EXIF["Canon R5"] });
  const wordsOf = (layers) => layers.filter(({ type }) => type === "text").map(({ text }) => text);
  // Without what is attached to the photo there is nothing that one lays out otherwise.
  const keyOf = (laidOut) => layoutKey(editor.edit.doc, laidOut);

  describe(`what the artboard is laid out with${strict ? " (StrictMode)" : ""}`, () => {
    beforeEach(() => {
      mount(strict);
      open();
    });

    it("is given further down the render, and the edit is read again with it at once: no edit, and no step", () => {
      run(framed);
      const { edit, history, historyIndex, layers } = editor;
      expect(wordsOf(layers)).not.toContain(EXIF["Canon R5"].camera_model); // nothing known of the photo
      const before = rendered;
      giveEnv(CANON);
      expect(rendered - before).toBeLessThanOrEqual(2);
      expect([editor.edit, editor.history, editor.historyIndex]).toEqual([edit, history, historyIndex]);
      expect(editor.edit).toBe(edit);
      const plain = byItself(CANON, framed);
      expect(editor.layers).toEqual(plain.layers);
      expect(editor.layersRef.current).toEqual(plain.layers);
      expect(wordsOf(editor.layers)).toContain(EXIF["Canon R5"].camera_model);
      expect(editor.layout).toEqual(plain.layoutOf(plain.live.doc));
      expect(editor.layout.key).toBe(keyOf(CANON));
      // The same env is no render.
      const now = rendered;
      giveEnv(CANON);
      expect(rendered).toBe(now);
    });

    it("is what the edit goes on being laid out with, and another one is no step", () => {
      giveEnv(CANON);
      run(framed);
      const model = (layers) => layers.find(({ id }) => id === "frame/model");
      run((h) => h.commitLayers((now) => now.map((layer) => (layer === model(now) ? { ...layer, y: layer.y + 0.01 } : layer))));
      const at2 = at();
      const ricoh = laidOutWith(EXIF["Ricoh GR"]);
      giveEnv(ricoh);
      expect(at()).toEqual(at2);
      const plain = byItself(CANON, (h) => {
        framed(h);
        h.commitLayers(h.layers.map((layer) => (layer === model(h.layers) ? { ...layer, y: layer.y + 0.01 } : layer)));
        h.setEnv(ricoh);
      });
      expect(editor.layers).toEqual(plain.layers);
      expect(model(editor.layers).text).toBe(model(plain.layers).text);
      expect(model(editor.layers).text).not.toBe(EXIF["Canon R5"].camera_model);
      run((h) => h.undo());
      plain.undo();
      expect([at(), editor.layers, editor.layout]).toEqual([[1, 3], plain.layers, plain.layoutOf(plain.live.doc)]);
      // Nothing laid out: nothing is known of the photo.
      giveEnv(null);
      expect(editor.layout.key).toBe(layoutKey(editor.edit.doc, { version: 0 }));
    });

    it("is where the frame's commands take the photo's EXIF from", () => {
      const cameraOf = () => frameOf(editor.edit.doc).params.mockup.id;
      const iPhone = laidOutWith(EXIF.iPhone);
      giveEnv(iPhone);
      run((h) => h.applyTemplate(CAMERA));
      expect(cameraOf()).toBe(frameOf(byItself(null, (h) => h.applyTemplate(CAMERA, { exif: EXIF.iPhone })).live.doc).params.mockup.id);
      const theIPhones = cameraOf();
      giveEnv(CANON);
      run((h) => h.applyTemplate(CAMERA));
      expect(cameraOf()).not.toBe(theIPhones);
      expect(at()).toEqual([2, 3]);
    });

    // While nothing is laid out, what is attached to the photo is off the artboard or not by
    // the page's widths: one function for as long as the editor is open, which a font that
    // loaded makes answer otherwise. That is told at once, to Overwrite's ref too.
    it("is, while it is nothing, the page's widths, told again once fonts have loaded: no edit, and no step", () => {
      let wider = 1;
      pageMeasure = (text, font) => measure(text, font) * wider;
      mount(strict);
      run((h) => h.commitLayers(() => [createDefaultLayer({ id: "away", text: "Away", x: 1.9, y: 0.5, fontSize: 20 })]));
      const ids = editor.layers.map(({ id }) => id);
      expect(ids).toHaveLength(1);
      expect([editor.offBoard, editor.offBoardRef.current]).toEqual([ids, ids]);
      const { edit, history } = editor;
      wider = 400;
      giveFonts(1);
      expect([editor.offBoard, editor.offBoardRef.current]).toEqual([[], []]);
      expect([editor.edit, editor.history, at()]).toEqual([edit, history, [1, 2]]);
    });

    // Nothing is laid out while the photo is alone on the artboard, with margins or without,
    // and a text dragged is told where it belongs, and pinned there, by its width all the same.
    describe("is, while it is nothing, the page's widths for a text that is dragged:", () => {
      const moveTo = (x, y) => run((h) => h.commitLayers((now) => now.map((layer) => ({ ...layer, x, y }))));
      beforeEach(() => {
        pageMeasure = measure;
        mount(strict);
        run((h) => h.record({ ...BASE_STATE, canvas: { ...BASE_STATE.canvas, pad: { top: 0, right: 0.5, bottom: 0.5, left: 0 } } }));
        run((h) => h.commitLayers(() => [createDefaultLayer({ id: "title", text: "A title here", x: 0.4, y: 0.4, fontSize: 80 })]));
      });

      it("into the margin, it is where it was let go of once the artboard is laid out", () => {
        moveTo(0.3, 1.15);
        expect(placedOf(editor.edit.doc)).toHaveLength(1);
        giveEnv(CANON);
        expect(editor.layers).toHaveLength(1);
        expect(editor.layers[0].x).toBeCloseTo(0.3, 9);
        expect(editor.layers[0].y).toBeCloseTo(1.15, 9);
      });

      it("half of it off the photo, it is the photo's", () => {
        moveTo(1.02, 0.4);
        expect(placedOf(editor.edit.doc)).toHaveLength(0);
      });

      it("the history's own record says that a drag took it there", () => {
        const { crossings, contextOf } = editor;
        expect([crossings.wasDragged("title"), contextOf(editor.edit.doc).crossings]).toEqual([false, crossings]);
        moveTo(0.3, 1.15);
        expect([crossings.wasDragged("title"), crossings.depthOf("title")]).toEqual([true, null]);
        expect([editor.crossings, editor.contextOf(editor.edit.doc).crossings].map((record) => record === crossings)).toEqual([true, true]);
      });

      // The words' widths are told anew; where the photo is has nothing to do with them, and a
      // layout that is another is all of the artboard drawn and measured again.
      it("fonts that load are no other layout while the photo is alone, and are one with a text beside it", () => {
        const { layout, contextOf, edit } = editor;
        const { env } = contextOf(edit.doc);
        expect(contextOf(edit.doc).env).toBe(env);
        for (const fonts of [1, 2]) {
          giveFonts(fonts);
          expect(editor.layout).toBe(layout);
          expect(editor.contextOf(edit.doc).env).not.toBe(env);
          expect(editor.contextOf(edit.doc).env).toBe(editor.contextOf(edit.doc).env);
        }
        moveTo(0.3, 1.15);
        const beside = editor.layout;
        giveFonts(3);
        expect(editor.layout).not.toBe(beside);
      });

      it.each([["with margins", { right: 0.5, bottom: 0.5 }], ["with none", {}]])("taken off the photo by a command, it is where it was, pinned by its width: %s", (_name, pad) => {
        run((h) => h.record({ ...BASE_STATE, canvas: { ...BASE_STATE.canvas, pad: { top: 0, right: 0, bottom: 0, left: 0, ...pad } } }));
        run((h) => {
          const [node] = photoOf(editor.edit.doc).children;
          const { node: made } = convertNode(node, "board", editor.contextOf(editor.edit.doc));
          h.command((doc) => {
            const without = removeNode(doc, node.id);
            return putConverted(without, made, placeOnBoard(without));
          });
        });
        const [node] = placedOf(editor.edit.doc);
        const width = measure("A title here", { fontPx: node.fontSize / 1920, tracking: node.tracking }); // in R
        expect(node.place.h).toEqual({ edge: "left", d: expect.closeTo(0.4 * S1.w / S1.h - width / 2, 9) });
        giveEnv(CANON);
        expect([editor.layers[0].x, editor.layers[0].y]).toEqual([expect.closeTo(0.4, 9), expect.closeTo(0.4, 9)]);
      });
    });

    it("is the layout of the photo alone where there is no frame", () => {
      expect(editor.layout.size.w / editor.layout.size.h).toBeCloseTo(S1.w / S1.h, 12);
      expect(editor.layout.pad).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
      run(framed);
      expect(editor.layout.pad.bottom).toBeGreaterThan(0);
      run((h) => h.removeFrame());
      expect([at(), editor.layout.pad.bottom]).toEqual([[2, 3], 0]);
    });
  });

  describe(`what the artboard is laid out with, when the host comes${strict ? " (StrictMode)" : ""}`, () => {
    beforeEach(() => {
      firstEnv = CANON;
      mount(strict);
      open();
    });

    // StrictMode runs the effects twice: neither is another step, nor takes the env away.
    it("is there from the first render on, and stays through every render after", () => {
      expect(editor.layout.key).toBe(keyOf(CANON));
      run(framed);
      expect(at()).toEqual([1, 2]);
      const { layout, layers } = editor;
      expect(layers).toEqual(byItself(CANON, framed).layers);
      expect(layout.key).toBe(keyOf(CANON));
      mount(strict);
      expect([at(), editor.layout, editor.layers]).toEqual([[1, 2], layout, layers]);
      expect(editor.layout).toBe(layout);
    });
  });

  describe(`a photo${strict ? " (StrictMode)" : ""}`, () => {
    beforeEach(() => mount(strict));

    it("that is closed leaves nothing", () => {
      open();
      run((h) => h.record({ ...BASE_STATE, freeAngle: 7 })); // a box past the photo: wrong
      run((h) => h.commitLayers(() => TEXT));
      zoomTo(3);
      expect(editor.getProblems()).toEqual([{ code: "crop-fits", path: expect.any(String) }]);
      run((h) => h.end());
      expect([at(), editor.editorState, editor.layers, editor.cropView]).toEqual([[-1, 0], BASE_STATE, [], { zoom: 1 }]);
      expect([editor.history, editor.historyIndex, editor.baseSnapshotRef.current, editor.getProblems()]).toEqual([[], -1, null, []]);
      run((h) => h.undo());
      expect(at()).toEqual([-1, 0]);
    });

    it("that is open is one step and the baseline, whatever was made before it came", () => {
      const base = { ...HALF, aspectKey: "1:1" };
      run((h) => h.applyLayers(() => TEXT)); // a text can be there before the picture is
      zoomTo(3);
      run((h) => h.seed(base, photo(OTHER_SHAPE)));
      expect([at(), editor.editorState, editor.layers, editor.cropView]).toEqual([[0, 1], base, TEXT, { zoom: 1 }]);
      expect(editor.baseSnapshotRef.current).toEqual(base);
      expect(readOf(editor.history[0])).toEqual({ state: base, layers: TEXT, feather: DEFAULT_FEATHER });
      expect(imagesOf(editor.edit)).toEqual([["/a.jpg", 1.5]]);
    });

    it("that is open with nothing done to it is what it is opened as with today's first state", () => {
      const early = (h) => h.applyLayers(() => TEXT);
      const docs = () => [editor.edit, ...editor.history].map(({ doc }) => doc);
      run(early);
      run((h) => h.seed(BASE_STATE, photo(OTHER_SHAPE)));
      const before = [docs(), at(), editor.edited, editor.untouchedRef.current];
      run((h) => h.end());
      run(early);
      zoomTo(3);
      run((h) => h.seed(photo(OTHER_SHAPE)));
      expect([docs(), at(), editor.edited, editor.untouchedRef.current]).toEqual(before);
      expect([editor.cropView, editor.baseSnapshotRef.current]).toEqual([{ zoom: 1 }, BASE_STATE]);
    });

    it("is changed by a command as by a state, live and as a step, and laid out in any of its documents", () => {
      open();
      const lut = (strength) => (doc, { head }) => setLut(doc, { id: "l", name: "L", strength }, head);
      run((h) => h.apply(lut(0.4)));
      expect([at(), editor.onItsWay, editor.editorState.lut.strength]).toEqual([[0, 1], true, 0.4]);
      run((h) => h.record(lut(0.5), { zoom: 2 }));
      expect([at(), editor.onItsWay, editor.cropView]).toEqual([[1, 2], false, { zoom: 2 }]);
      run((h) => h.browse(lut(0.6)));
      run((h) => h.endBrowse());
      expect(at()).toEqual([2, 3]);
      const { doc } = editor.edit;
      expect(editor.layoutOf(doc)).toBe(editor.layout);
      const wide = setMargins(doc, { top: 0, right: 0.5, bottom: 0, left: 0 });
      expect(editor.layoutOf(wide).size.w).toBeCloseTo(editor.layout.size.w + 0.5, 9);
    });

    it("in another rendition is the same steps, with the shape of that one", () => {
      open();
      run((h) => h.record(ANGLED));
      run((h) => h.commitLayers(() => [{ ...TEXT[0], x: 0.1 }]));
      run((h) => h.record({ ...ANGLED, quarterTurns: 1, freeAngle: 12 }, { zoom: 2 }));
      run((h) => h.undo());
      const read = () => [at(), editor.editorState, editor.cropView, editor.history.map((step) => readOf(step).state), editor.baseSnapshotRef.current];
      const nodes = () => [editor.edit, ...editor.history].map(({ doc }) => photoOf(doc).children);
      const [before, attached, { layers }] = [read(), nodes(), editor];
      for (const s1 of [...RENDITIONS, S1]) {
        run((h) => h.setPhoto(photo(s1)));
        expect(read()).toEqual(before);
        expect(nodes().every((own, i) => own === attached[i])).toBe(true);
        for (const step of [editor.edit, ...editor.history]) expect(imagesOf(step)).toEqual([["/a.jpg", s1.w / s1.h]]);
        expect(editor.edit).toBe(editor.editRef.current);
        // What the tools read of where a layer is goes by that shape.
        expect(Math.abs(editor.layers[0].x - layers[0].x) < 1e-9).toBe(s1.w / s1.h === S1.w / S1.h);
      }
    });

    it("in another rendition keeps what is on the artboard as it is: it is in R", () => {
      giveEnv(CANON);
      open();
      run(framed);
      run((h) => h.commitLayers((now) => [
        ...now.map((layer) => (layer.id === "frame/lens" ? { ...layer, text: "Mine" } : layer)),
        { ...createDefaultLayer({ text: "own", x: 0.5, y: 1.05, fontSize: 30 }), id: "own" },
      ], { onBoard: ["own"] }));
      const onBoard = ({ doc }) => [doc.components, ...boardOf(doc).children.filter((node) => node !== photoOf(doc))];
      const before = [editor.edit, ...editor.history].map(onBoard);
      expect(before.at(-1)).toHaveLength(3); // the components, the frame and the user's own
      expect(frameOf(editor.edit.doc).overrides).toEqual({ lens: { text: "Mine" } });
      for (const s1 of [OTHER_SHAPE, RENDITIONS[1], S1]) {
        run((h) => h.setPhoto(photo(s1)));
        const after = [editor.edit, ...editor.history].map(onBoard);
        expect(after.every((parts, i) => parts.every((part, j) => part === before[i][j]))).toBe(true);
        expect(at()).toEqual([2, 3]);
      }
    });
  });
}

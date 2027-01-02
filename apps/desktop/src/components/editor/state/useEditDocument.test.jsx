// The editor's history, on React itself: held step by step to the history without it
// (doc/editHistory.js), over long runs of what the tools do.

import { env } from "node:process";
import { act, StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_FEATHER, createGroup, valueEquals } from "../../../../shared/editDocument.mjs";
import { affine, d4FromLegacy, mirrorGeometry, turnGeometry } from "../../../../shared/editGeometry.mjs";
import { lutOf, setCrop, setLut, setMargins, setRatio } from "../doc/canvasCommands";
import { boardOf, featherOf, patchFeather, photoOf, removeNode, setNodeFields } from "../doc/commands";
import { componentFromBuiltin, componentFromUserTemplate } from "../doc/components";
import { createEditHistory } from "../doc/editHistory";
import { setWords } from "../doc/fieldCommands";
import { frameOf } from "../doc/frameCommands";
import { deleteNodes, moveSiblings } from "../doc/layerCommands";
import { layoutKey } from "../doc/layout";
import { anchoredAt, attachNode, newPicture, newText, placeNew, placeOfAnchor, placedAt } from "../doc/newNodes";
import { gathered, placeIn } from "../doc/nodeTree";
import { UPRIGHT } from "../doc/photoDoc";
import { switchSource, takeSource } from "../doc/photoSources";
import { pictureRef } from "../doc/pictures";
import { seenLeaves } from "../doc/seenNodes";
import { convertNode, placeOnBoard, putConverted } from "../doc/sides";
import { resolveSlices, setSliceAspect, setSliceRegion } from "../doc/slices";
import { adding, atPlace, boardPoint, copiedOf, drag, grab, having, numbersOf, placedOf, put } from "../doc/testing/edit";
import { EXIF, envOf, measure, savedTemplate, stubbedDocument } from "../doc/testing/todaysFrame";
import { asOne, startGesture, transformed } from "../doc/transformNodes";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { MOCKUPS } from "../mockups";
import { carriedFromRender } from "./cropGestures";
import { PREVIEW_MAX_EDGE } from "../render/canvasHelpers";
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

// What the tools set of the photo and of the artboard, as they give it (edit.js having).
function partsOf(doc) {
  const { geometry, adjustments, style } = photoOf(doc);
  const { size: { pad, aspect }, fill } = boardOf(doc);
  return { geometry, lut: lutOf(adjustments), style, pad, aspect, fill };
}
// All of them with these otherwise, of the geometry too.
const withParts = (parts, { geometry, ...others }) => ({ ...parts, ...others, geometry: { ...parts.geometry, ...geometry } });
const NO_MARGINS = { top: 0, right: 0, bottom: 0, left: 0 };
const OPENED = { geometry: UPRIGHT, lut: null, style: null, pad: NO_MARGINS, aspect: null, fill: null };

// What a document says, but for the keys it names pixels by, which are each history's own
// (blobStore.js). Of a document that is live, or a step, none are let go of.
function withPixels(value, blobs) {
  if (Array.isArray(value)) return value.map((one) => withPixels(one, blobs));
  if (value === null || typeof value !== "object") return value;
  if (value.kind === "blob") {
    if (!blobs.get(value.sha1)) throw new Error(`no pixels for ${value.sha1}`);
    return { ...value, sha1: blobs.get(value.sha1) };
  }
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, withPixels(one, blobs)]));
}

// What the edit was opened as (the baseline).
const openedAs = () => partsOf(editor.partsNow({ asOpened: true }).doc);

// The photo in each of its renditions: of one shape, nearly, and not at all.
const RENDITIONS = [{ w: 6048, h: 4024 }, { w: 3024, h: 2012 }, { w: 1620, h: 1080 }, { w: 800, h: 1200 }, { w: 900, h: 900 }];
const photo = (s1, path = "/a.jpg") => ({ s1, source: { assetId: 1, path } });
// As buildPreviewSource makes them: whole px.
const previewOf = ({ w, h }) => {
  const scale = Math.min(1, PREVIEW_MAX_EDGE / Math.max(w, h));
  return { width: Math.round(w * scale), height: Math.round(h * scale) };
};
// What EditorOverlay gives to an edit that was saved on a RAW's render of another shape.
const carryTo = (doc, s1, isJpeg = false) => carriedFromRender(doc.sources.s1.s1Aspect, s1, previewOf(s1), { isJpeg });

// Numbers from a seed (a linear congruential generator), and choices by them.
function randomFrom(seed) {
  let s = seed;
  const random = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  return { random, pick: (list) => list[Math.floor(random() * list.length)] };
}

// What a tool hands the history: some of the parts there are, and commands on what is drawn,
// each chosen once for all the histories it is given to.
function editsFrom({ random, pick }) {
  let made = 0;
  // A picture or a text on the photo, or one of the camera's name on the artboard. (By the
  // tools' own commands: edit.js puts nothing on a crop that is past the photo, as some here are.)
  const added = () => {
    made += 1;
    if (random() < 0.5) {
      const [id, anchor] = [`s${made}`, { u: random(), v: random() }];
      return (h) => (doc) => attachNode(doc, anchoredAt(newPicture({ source: pictureRef("data:x", h.blobs), natural: { w: 9, h: 6 }, name: "c" }, { scale: 0.1 }, { id }), anchor));
    }
    const bind = random() < 0.4 ? { template: "{camera_model}" } : null;
    const text = newText({ text: "t", fontSize: 40, bind }, { id: `t${made}` });
    const [x, y] = [random(), random()];
    if (!bind) return () => (doc) => attachNode(doc, anchoredAt(text, { u: x, v: y }));
    return (h) => (doc) => {
      const { layout: { size }, measure: ofText } = h.contextOf(doc);
      return placeNew(doc, placedAt(text, { x: x * size.w, y: y * size.h }, size, { measure: ofText }));
    };
  };
  const over = (ids) => {
    const add = added();
    return (h) => (doc) => add(h)(deleteNodes(doc, ids));
  };
  const moved = (h, id) => (doc) => {
    const gesture = startGesture(doc, [id], h.contextOf(doc));
    const next = transformed(doc, gesture, asOne(gesture, { dx: 0.01, dy: 0 }), { judges: "drag" });
    h.crossings.note(doc, next, { dragged: true });
    return next;
  };
  // Of what is drawn, the lowest first: (h) => (doc, head) => what is made of it.
  const layers = (now) => {
    if (!now.length) return over([]);
    const ids = now.map(({ id }) => id);
    const last = ids.at(-1);
    return pick([
      () => over(ids.slice(0, -11)),
      () => () => (doc) => deleteNodes(doc, ids.slice(0, 1)),
      () => () => (doc) => ids.filter((id) => placeIn(doc, id)) // put back as it was: no edit
        .reduce((out, id) => setNodeFields(out, id, structuredClone(placeIn(doc, id).node)), doc),
      () => (h) => (doc, head) => now.filter(({ type }) => type === "text")
        .reduce((out, { id, text }) => setWords(out, id, `${text}a`, { ctx: h.contextOf(out), head }), doc),
      () => (h) => moved(h, last),
      () => () => (doc) => (placeIn(doc, last) ? moveSiblings(doc, [last], { parentId: placeIn(doc, last).parent.id }) : doc),
    ])();
  };
  const state = ({ geometry: { crop, orient }, pad }) => pick([
    () => ({ geometry: { angle: pick([0, 3, 7]) } }),
    () => ({ geometry: { crop: { ...crop, cx: 0.4 + random() * 0.1 } } }),
    () => ({ geometry: { crop: pick([UPRIGHT.crop, { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 }]) } }),
    () => ({ geometry: { orient: { ...orient, q: (orient.q + 1) % 4 } } }),
    () => ({ geometry: { orient: { ...orient, flop: !orient.flop } } }),
    () => ({ geometry: { orient: { ...orient } } }), // the same on screen
    () => ({ geometry: { aspect: pick(["free", "1:1", "2.35:1"]), customAspect: null } }),
    () => ({ aspect: pick([null, "4:5"]), pad: { ...pad, top: pick([0, 0.1]) } }),
    () => ({ lut: pick([null, { id: "L", name: "L", strength: 0.5 }]) }),
  ])();
  // What some of them say the crop tool's zoom is from then on.
  const zoom = () => pick([1, 1.5, 2.2, 8]);
  const view = () => pick([undefined, undefined, { zoom: zoom() }]);
  return { layers, state, view, zoom };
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
  const partsNow = () => partsOf(plain.live.doc);
  const drawn = () => seenLeaves(plain.live.doc, plain.layoutOf(plain.live.doc));
  let stale = partsNow(); // what a closure from a while ago would still write
  let timed = false; // whether the hook has a timer, to end a run of layer edits by
  const both = (run) => {
    act(() => run(editor));
    run(plain);
  };
  const ops = {
    record() {
      const next = having(edits.state(partsNow()));
      const view = edits.view();
      both((h) => h.record(next, view));
    },
    live() {
      const next = having(edits.state(partsNow()));
      const view = edits.view();
      both((h) => h.apply(next, view));
    },
    dragged() {
      const next = having(edits.state(partsNow()));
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
      const next = having(withParts(stale, edits.state(stale)));
      stale = partsNow();
      both((h) => h.record(next));
    },
    command() {
      const next = edits.layers(drawn());
      both((h) => h.command((doc, { head }) => next(h)(doc, head)));
    },
    liveDoc() {
      const next = edits.layers(drawn());
      both((h) => h.applyDoc((doc, { head }) => next(h)(doc, head)));
    },
    coalesced() {
      const next = edits.layers(drawn());
      const signature = pick(["a", "b"]);
      both((h) => h.commandCoalesced(signature, next(h)));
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
      const next = having({ lut: pick([null, { id: "L", name: "L", strength: 0.5 }, { id: "M", name: "M", strength: 1 }]) });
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
      const mapGeometry = (geometry) => ({ ...geometry, crop: { ...geometry.crop, cy: 1 - geometry.crop.cy, h: geometry.crop.h / 2 } });
      const mapNode = pick([undefined, () => (node) => (node.anchor ? { ...node, anchor: { u: node.anchor.u, v: 1 - node.anchor.v } } : node)]);
      const live = mapGeometry(photoOf(plain.live.doc).geometry);
      both((h) => h.mapHistory({ mapGeometry, mapNode: mapNode?.() }));
      both((h) => h.apply(having({ geometry: live })));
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
      const s1 = pick(RENDITIONS);
      both((h) => {
        h.end();
        h.seed(photo(s1));
      });
      stale = OPENED;
    },
  };
  return ops;
}

const USUAL = [
  "record", "record", "command", "command", "coalesced", "coalesced", "softened", "live", "liveDoc", "recordStale",
  "dragged", "turned", "zoomed", "commitCurrent", "undo", "undo", "redo", "wait", "flush", "burst", "photoCleared",
  "browsed", "browsed", "browseEnds",
];

const saysTheSame = (doc, plainDoc, plain) => valueEquals(withPixels(doc, editor.blobs), withPixels(plainDoc, plain.blobs));

function expectSame(plain, at) {
  const fail = (what, detail) => { throw new Error(`${at}: ${what} ${detail ?? ""}`); };
  const { historyRef, historyIndexRef, history, historyIndex, cropViewRef, cropView } = editor;
  if (editor.edit !== editor.editRef.current) fail("rendered edit");
  if (historyIndexRef.current !== plain.index || historyRef.current.length !== plain.steps.length) {
    fail("position", `${[historyIndexRef.current, historyRef.current.length]}, expected ${[plain.index, plain.steps.length]}`);
  }
  if (historyIndex !== plain.index || history !== historyRef.current) fail("rendered position");
  if (!saysTheSame(editor.edit.doc, plain.live.doc, plain)) fail("document");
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
    if (!saysTheSame(entry.doc, step.doc, plain)) throw new Error(`${at}: entry ${i}`);
    if (entry.cropView.zoom !== step.cropView.zoom) throw new Error(`${at}: the zoom of entry ${i}`);
  });
  if (!saysTheSame(editor.partsNow({ asOpened: true }).doc, plain.baseline.doc, plain)) throw new Error(`${at}: baseline`);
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

const HALF = { geometry: { crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } } };
const CORNER = { geometry: { crop: { cx: 0.25, cy: 0.25, w: 0.5, h: 0.5 } } };
const TEXT = anchoredAt(newText({ text: "a", fontSize: 40 }, { id: "a" }), { u: 0.5, v: 0.5 });
// It this far along the photo: put there, where it is not on it.
const textAt = (u) => (doc) => {
  const anchor = { u, v: 0.5 };
  return placeIn(doc, TEXT.id) ? setNodeFields(doc, TEXT.id, { anchor }) : attachNode(doc, { ...TEXT, anchor });
};
const nodesNow = () => photoOf(editor.edit.doc).children;
const lutNow = () => partsOf(editor.edit.doc).lut;
const at = () => [editor.historyIndexRef.current, editor.historyRef.current.length];
const zoomNow = () => editor.cropViewRef.current.zoom;
const run = (change) => act(() => change(editor));
const zoomTo = (zoom) => run((h) => h.setCropView({ zoom }));

describe("the crop tool's zoom beside the history", () => {
  beforeEach(() => {
    mount();
    run((h) => h.record((doc) => doc));
  });

  it("is there for a handler at once, and rendered", () => {
    act(() => {
      editor.setCropView({ zoom: 3 });
      expect(zoomNow()).toBe(3);
    });
    expect(editor.cropView).toEqual({ zoom: 3 });
  });

  it("is no step by itself", () => {
    run((h) => h.record(having(HALF)));
    zoomTo(3);
    run((h) => h.commitCurrent());
    run((h) => h.record(having(HALF), { zoom: 4 }));
    expect(at()).toEqual([1, 2]);
    expect(zoomNow()).toBe(4);
  });

  it("goes back with the crop it was changed with, and on with it", () => {
    run((h) => h.apply(having(HALF), { zoom: 8 }));
    run((h) => h.commitCurrent());
    run((h) => h.undo());
    expect(zoomNow()).toBe(1);
    run((h) => h.redo());
    expect(zoomNow()).toBe(8);
  });

  it("stays through the undo of what is not the crop", () => {
    const others = [
      (h) => h.command(textAt(0.5)),
      (h) => h.record(having({ geometry: { aspect: "1:1" } })),
      (h) => h.record(having({ pad: { ...NO_MARGINS, top: 0.1 } })),
      (h) => h.record(having({ lut: { id: "L", name: "L", strength: 0.5 } })),
    ];
    for (const other of others) {
      run((h) => h.record(having(HALF)));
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
    run((h) => h.record(having(HALF)));
    zoomTo(3);
    run((h) => h.record(having(CORNER), { zoom: 1 }));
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
    run((h) => h.record(having(HALF)));
    run((h) => h.record(having(CORNER), { zoom: 2 }));
    run((h) => h.undo());
    zoomTo(3);
    run((h) => h.apply(having(partsOf(h.editRef.current.doc))));
    run((h) => h.applyDoc((doc) => doc));
    expect(at()).toEqual([1, 3]);
    run((h) => h.redo());
    expect(zoomNow()).toBe(2);
    run((h) => h.undo());
    expect(zoomNow()).toBe(3);
  });

  it("is not the entry's while the crop is another one", () => {
    run((h) => h.record(having(HALF)));
    run((h) => h.apply(having(CORNER), { zoom: 7 })); // a drag, not let go of
    run((h) => h.apply(having({ geometry: { ...CORNER.geometry, angle: 3 } }), { zoom: 9 }));
    expect(editor.historyRef.current[1].cropView).toEqual({ zoom: 1 });
    run((h) => h.undo());
    expect(zoomNow()).toBe(1);
  });

  // The box that cannot grow any more: the drag zooms, and the crop is the same.
  it("that a drag changes on its way is not the entry's it began on, which keeps the one it began at", () => {
    run((h) => h.record(having(HALF)));
    zoomTo(3);
    run((h) => h.apply(having(HALF), { zoom: 4 }));
    run((h) => h.apply(having(HALF), { zoom: 5, stash: false }));
    run((h) => h.apply(having(CORNER), { zoom: 3, stash: false }));
    run((h) => h.commitCurrent());
    run((h) => h.undo());
    expect([at(), zoomNow()]).toEqual([[1, 3], 3]);
  });

  it("costs a drag of a layer nothing as long as the layers", () => {
    const sticker = newPicture({ src: "data:x", natural: { w: 9, h: 6 }, name: "c" }, { scale: 0.1, anchor: { u: 0.5, v: 0.5 } }, { id: "s" });
    run((h) => put(h, [sticker]));
    const stringify = vi.spyOn(JSON, "stringify");
    run((h) => {
      const moveBy = grab(h, ["s"]);
      for (let i = 0; i < 100; i += 1) moveBy({ dx: i / 1000, dy: 0 });
    });
    expect(stringify).not.toHaveBeenCalled();
    run((h) => h.commitCurrent());
    expect(stringify).not.toHaveBeenCalled();
    stringify.mockRestore();
  });
});

describe("the geometry put back to what the photo was opened with", () => {
  const KEPT = { pad: { ...NO_MARGINS, top: 0.1 }, aspect: "9:16", lut: { id: "L", name: "L", strength: 0.5 } };
  const EDITED = { ...KEPT, geometry: { ...CORNER.geometry, aspect: "1:1", angle: 12, orient: { q: 1, flop: true } } };

  it("is one step, which takes nothing else and whose undo brings all of it back", () => {
    mount();
    run((h) => h.record((doc) => doc));
    run((h) => h.command(textAt(0.5)));
    run((h) => h.record(having(EDITED)));
    const { doc } = editor.edit;
    const before = nodesNow();
    zoomTo(3);
    const reset = withParts(OPENED, KEPT);
    run((h) => h.record((now, { head }) => setCrop(now, UPRIGHT, { head }), { zoom: 1 }));
    expect([at(), zoomNow()]).toEqual([[3, 4], 1]);
    expect(partsOf(editor.edit.doc)).toEqual(reset);
    expect(nodesNow()).toEqual([TEXT]);
    run((h) => h.undo());
    expect([at(), zoomNow()]).toEqual([[2, 4], 3]);
    expect(partsOf(editor.edit.doc)).toEqual(withParts(OPENED, EDITED));
    expect(editor.edit.doc).toBe(doc);
    expect(nodesNow()).toBe(before);
    run((h) => h.redo());
    expect([at(), zoomNow()]).toEqual([[3, 4], 1]);
    expect(partsOf(editor.edit.doc)).toEqual(reset);
  });
});

describe("what is not an edit, made to the history", () => {
  it("changes every entry and the baseline, and neither the position nor the zooms", () => {
    mount();
    run((h) => h.seed(photo(RENDITIONS[0])));
    run((h) => h.record(having(HALF), { zoom: 2 }));
    run((h) => h.record(having(CORNER), { zoom: 3 }));
    run((h) => h.undo());
    const narrower = (geometry) => ({ ...geometry, crop: { ...geometry.crop, w: geometry.crop.w / 2 } });
    const cropOf = ({ doc }) => photoOf(doc).geometry.crop;
    run((h) => h.mapHistory({ mapGeometry: narrower }));
    expect(editor.history).toBe(editor.historyRef.current);
    run((h) => h.apply(having({ geometry: narrower(h.geometryRef.current) })));
    expect(at()).toEqual([1, 3]);
    expect(editor.historyRef.current.map((entry) => [cropOf(entry).w, entry.cropView.zoom])).toEqual([[0.5, 1], [0.25, 2], [0.25, 3]]);
    expect(cropOf(editor.partsNow({ asOpened: true })).w).toBe(0.5);
    run((h) => h.redo());
    expect(cropOf(editor.edit)).toEqual({ ...CORNER.geometry.crop, w: 0.25 });
    expect(zoomNow()).toBe(3);
  });
});

// ── What the history by itself has none of ───────────────────────────────────────────────

for (const strict of [false, true]) {
  const [S1, , OTHER_SHAPE] = RENDITIONS;
  const ANGLED = { geometry: { ...HALF.geometry, angle: 7 } };
  const movedTo = (u) => (h) => h.commandCoalesced("x", textAt(u));
  const wait = (ms) => act(() => vi.advanceTimersByTime(ms));
  const open = () => run((h) => {
    h.end();
    h.seed(photo(S1));
  });
  // What is drawn of it, with the words and the logos it is laid out with; and of the history
  // without React.
  const seen = () => seenLeaves(editor.edit.doc, editor.layout);
  const copied = () => {
    let copies;
    run((h) => { copies = copiedOf(h); });
    return copies;
  };
  const seenBy = ({ live: { doc }, layoutOf }) => seenLeaves(doc, layoutOf(doc));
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
        editor.record(having(ANGLED));
        put(editor, [atPlace(editor, TEXT, { x: 0.5, y: 0.5 })]);
        const { doc } = editor.editRef.current;
        expect([partsOf(doc), photoOf(doc).children]).toEqual([withParts(OPENED, ANGLED), [TEXT]]);
        expect([editor.historyIndexRef.current, editor.historyRef.current.length]).toEqual([2, 3]);
        expect(editor.editRef.current).not.toBe(before.edit);
        expect(editor.geometryRef.current).toBe(photoOf(editor.editRef.current.doc).geometry);
        expect([partsOf(editor.edit.doc), nodesNow(), editor.historyIndex]).toEqual([OPENED, [], 0]);
      });
      expect([partsOf(editor.edit.doc), nodesNow(), editor.historyIndex]).toEqual([withParts(OPENED, ANGLED), [TEXT], 2]);
      expect(editor.history).toBe(editor.historyRef.current);
      expect(editor.edit).toBe(editor.editRef.current);
      expect(editor.layoutRef.current).toEqual(editor.layout);
      expect(editor.offBoardRef.current).toEqual(editor.offBoard);
      expect(refs).toHaveLength(10);
      for (const key of refs) expect(editor[key]).toBe(before[key]);
    });

    it("of an edit that was saved is that, opened again, and gives what the file is made of, as opened and as it is", () => {
      const TURNED = { geometry: { ...HALF.geometry, orient: { q: 1, flop: false } } };
      run((h) => {
        h.record(having(TURNED));
        put(h, [atPlace(h, TEXT, { x: 0.5, y: 0.5 })]);
      });
      const saved = structuredClone(editor.edit.doc);
      run((h) => {
        h.end();
        h.reopen(saved, photo(S1, "/moved.jpg"));
      });
      expect([partsOf(editor.edit.doc), nodesNow(), editor.historyIndex, editor.history.length]).toEqual([withParts(OPENED, TURNED), photoOf(saved).children, 0, 1]);
      expect(imagesOf(editor.edit)[0][0]).toBe("/moved.jpg");
      expect(openedAs()).toEqual(withParts(OPENED, TURNED));
      expect(editor.untouchedGeometryRef.current).toEqual(UPRIGHT);
      const asSaved = editor.partsNow();
      expect(asSaved).toEqual({
        doc: editor.edit.doc, layout: editor.layoutRef.current, offBoard: editor.offBoardRef.current, depthFeather: editor.depthFeatherRef.current,
      });
      run((h) => {
        h.command((doc) => deleteNodes(doc, [TEXT.id]));
        h.setDepthFeather(0.3);
        expect(h.partsNow()).toMatchObject({ doc: h.editRef.current.doc, depthFeather: 0.3 }); // not rendered yet
      });
      expect(photoOf(editor.partsNow().doc).children).toEqual([]);
      expect(editor.partsNow({ asOpened: true })).toEqual(asSaved);
      run((h) => {
        h.end();
        h.reopen(saved, photo(OTHER_SHAPE), { resetsCrop: true });
      });
      expect(photoOf(editor.edit.doc).geometry).toMatchObject({ orient: { q: 0, flop: false }, crop: UPRIGHT.crop });
      expect(nodesNow()).toHaveLength(1);
    });

    it("saved on a picture of another shape is opened over the same of this one, and Reset goes to all of it", () => {
      run((h) => {
        h.record(having({ geometry: { crop: { cx: 0.5, cy: 0.4, w: 0.3, h: 0.3 } } }));
        put(h, [atPlace(h, TEXT, { x: 0.3, y: 0.3 })]);
      });
      const saved = structuredClone(editor.edit.doc);
      const LONGER = { w: 2048, h: 1152 };
      const to = { width: LONGER.w, height: LONGER.h };
      run((h) => {
        h.end();
        h.reopen(saved, photo(LONGER), { carry: carryTo(saved, LONGER, true) });
      });
      const { crop } = photoOf(editor.edit.doc).geometry;
      expect(crop).not.toEqual(photoOf(saved).geometry.crop);
      expect((crop.w * to.width) / (crop.h * to.height)).toBeCloseTo((photoOf(saved).geometry.crop.w * S1.w) / (photoOf(saved).geometry.crop.h * S1.h), 9);
      expect(nodesNow()[0].anchor).not.toEqual(photoOf(saved).children[0].anchor);
      expect([editor.historyIndex, editor.history.length, editor.edited]).toEqual([0, 1, false]);
      expect(editor.edit.doc.sources.s1.s1Aspect).toBe(LONGER.w / LONGER.h);
      expect(editor.untouchedGeometryRef.current).toEqual(UPRIGHT);
      expect(editor.partsNow({ asOpened: true }).doc).toBe(editor.edit.doc);
    });

    // The same RAW, rendered by a Mac and by a PC: a few px apart, as they mostly are, or one of
    // them whole and the other with the cut the camera was set to.
    it.each([
      ["a few px apart", { w: 6240, h: 4160 }, { w: 6240, h: 4155 }],
      ["whole there", { w: 6240, h: 3510 }, { w: 6240, h: 4160 }],
      ["whole here", { w: 6240, h: 4160 }, { w: 6240, h: 3510 }],
      // Apart by just over what is taken for the same shape, and by just under it in a preview.
      ["as good as the same by their previews", { w: 6048, h: 4024 }, { w: 6088, h: 4072 }],
    ])("saved on two computers by turns, whose renders are of different sizes (%s), it stays where it was, and Reset goes to all of it", (_name, HERE, THERE) => {
      run((h) => {
        h.end();
        h.seed(photo(HERE));
        h.record(having({ geometry: { crop: { cx: 0.45, cy: 0.4, w: 0.3, h: 0.3 } } }));
        put(h, [atPlace(h, TEXT, { x: 0.3, y: 0.3 })]);
      });
      const opened = { here: [], there: [] };
      let saved = structuredClone(editor.edit.doc);
      for (let i = 0; i < 6; i += 1) {
        const at = i % 2 ? HERE : THERE;
        run((h) => {
          h.end();
          h.reopen(saved, photo(at), { carry: carryTo(saved, at) });
        });
        const { geometry, children: [{ anchor, fontSize }] } = photoOf(editor.edit.doc);
        opened[i % 2 ? "here" : "there"].push([geometry.crop.cx, geometry.crop.cy, geometry.crop.w, geometry.crop.h, anchor.u, anchor.v, fontSize]);
        expect([editor.edited, editor.history.length]).toEqual([false, 1]);
        expect(editor.untouchedGeometryRef.current).toEqual(UPRIGHT);
        run((h) => h.record((doc) => setCrop(doc, editor.untouchedGeometryRef.current)));
        expect(photoOf(editor.edit.doc).geometry.crop).toEqual({ cx: 0.5, cy: 0.5, w: 1, h: 1 });
        run((h) => h.undo());
        // Changed, as it is there to be written over.
        run((h) => h.command((doc) => patchFeather(doc, 0.1 * (i + 1))));
        saved = structuredClone(editor.edit.doc);
        expect(saved.sources.s1.s1Aspect).toBe(at.w / at.h);
      }
      const as = (numbers) => numbers.map((n) => expect.closeTo(n, 9));
      for (const side of [opened.here, opened.there]) for (const at of side) expect(at).toEqual(as(side[0]));
      expect(opened.here[0].slice(0, 4)).toEqual(as([0.45, 0.4, 0.3, 0.3]));
    });

    describe("saved on a render of another shape", () => {
      const WIDE = { w: 6000, h: 3375 };
      const FULL = { w: 6000, h: 4000 };
      // `make` makes the edit on a picture `from`; → it, opened on `to`.
      const openedOn = (from, to, make) => {
        run((h) => {
          h.end();
          h.seed(photo(from));
          make(h);
        });
        const saved = structuredClone(editor.edit.doc);
        run((h) => {
          h.end();
          h.reopen(saved, photo(to), { carry: carryTo(saved, to) });
        });
        return saved;
      };

      it("the artboard's ratio stays, also in numbers that are near the turned photo's here", () => {
        openedOn(FULL, WIDE, (h) => h.command((doc) => setRatio(doc, { w: 9, h: 16 })));
        expect(boardOf(editor.edit.doc).size.aspect).toEqual({ w: 9, h: 16 });
      });

      it("a region that was dragged reads the same, and stays when the crop changes a little", () => {
        const wider = { w: 6024, h: 4000 };
        openedOn(FULL, wider, (h) => {
          h.command((doc) => setSliceAspect(doc, "3:4", null, h.layoutRef.current));
          h.command((doc) => setSliceRegion(doc, { x: 0.1, y: 0.25, w: 0.5, h: 0.5 }));
        });
        const { region } = resolveSlices(editor.edit.doc, editor.layout);
        expect((region.w * wider.w) / (region.h * wider.h)).toBeCloseTo(1.5, 9);
        run((h) => h.command((doc) => setCrop(doc, { ...photoOf(doc).geometry, crop: { cx: 0.5, cy: 0.5, w: 1, h: 0.998 } })));
        expect(boardOf(editor.edit.doc).slices).toMatchObject({ auto: false, region: { x: 0.1, y: 0.25, w: 0.5, h: 0.5 } });
        // The steps of less add up from there, as ever.
        run((h) => h.command((doc) => setCrop(doc, { ...photoOf(doc).geometry, crop: { cx: 0.5, cy: 0.5, w: 1, h: 0.994 } })));
        expect(boardOf(editor.edit.doc).slices).toMatchObject({ auto: true, region: null });
      });

      // Saves `make`'s edit on HERE, then THERE and HERE again by turns with something else
      // changed in it, and `change` done to it. → what `read` reads of it each time it is opened HERE.
      const byTurns = (HERE, THERE, make, read, change = () => {}) => {
        run((h) => {
          h.end();
          h.seed(photo(HERE));
          make(h);
        });
        const was = [read()];
        for (let i = 0; i < 6; i += 1) {
          const saved = structuredClone(editor.edit.doc);
          const at = i % 2 ? HERE : THERE;
          run((h) => {
            h.end();
            h.reopen(saved, photo(at), { carry: carryTo(saved, at) });
          });
          expect([editor.edited, editor.history.length]).toEqual([false, 1]);
          if (i % 2) was.push(read());
          change();
          run((h) => h.command((doc) => patchFeather(doc, 0.1 * (i + 1))));
        }
        return was;
      };
      const slicesNow = () => {
        const { region, count } = resolveSlices(editor.edit.doc, editor.layout);
        return { count, region: Object.fromEntries(Object.entries(region).map(([side, n]) => [side, expect.closeTo(n, 9)])) };
      };

      it.each([["a few px wider", { w: 6024, h: 4000 }], ["a few px narrower", { w: 5976, h: 4000 }], ["with the camera's cut", WIDE]])(
        "a region that was dragged is where it was after any number of saves by turns with one %s",
        (_name, there) => {
          const was = byTurns(FULL, there, (h) => {
            h.command((doc) => setSliceAspect(doc, "3:4", null, h.layoutRef.current));
            h.command((doc) => setSliceRegion(doc, { x: 0.1, y: 0.25, w: 0.5, h: 0.5 }));
          }, slicesNow);
          expect(was[0].count).toBe(2);
          for (const at of was) expect(at).toEqual(was[0]);
        },
      );

      // The zoom keeps the artboard's shape but for a float, and the box here all but 0.3% of it.
      it("a region that was dragged is where it was where the photo is zoomed in on, and Reset, each time", () => {
        const was = byTurns(FULL, { w: 6024, h: 4000 }, (h) => {
          h.command((doc) => setSliceAspect(doc, "3:4", null, h.layoutRef.current));
          h.command((doc) => setSliceRegion(doc, { x: 0.1, y: 0.25, w: 0.5, h: 0.5 }));
        }, slicesNow, () => {
          for (const zoom of [1.1, 1.4, 1.7, 2.3, 3.1]) {
            for (const h of [1, 0.997]) {
              run((history) => history.record((doc) => setCrop(doc, { ...UPRIGHT, crop: { cx: 0.5, cy: 0.5, w: 1 / zoom, h: h / zoom } })));
              run((history) => history.record((doc) => setCrop(doc, editor.untouchedGeometryRef.current)));
            }
          }
          expect(editor.edited).toBe(false);
        });
        for (const at of was) expect(at).toEqual(was[0]);
      });

      // Of a shape it is 0.5% off by here, and by less where it was dragged: a step that leaves it
      // alone without the other computer does so with it.
      it("a region that was dragged stays where a margin is made a little other, and as it was", () => {
        openedOn({ w: 5976, h: 4000 }, { w: 6000, h: 4000 }, (h) => {
          h.command((doc) => setMargins(doc, { top: 0, right: 0.25, bottom: 0, left: 0.25 }));
          h.command((doc) => setSliceAspect(doc, "1:1", null, h.layoutRef.current));
          h.command((doc) => setSliceRegion(doc, { x: 0.1, y: 0.25, w: 0.5, h: 0.4985 }));
        });
        for (const left of [0.24, 0.25, 0.26, 0.25]) {
          run((h) => h.command((doc) => setMargins(doc, { ...boardOf(doc).size.pad, left })));
          expect(boardOf(editor.edit.doc).slices.region, String(left)).toEqual({ x: 0.1, y: 0.25, w: 0.5, h: 0.4985 });
        }
        expect(editor.edited).toBe(false);
      });

      it("all of the photo is all of it after any number of saves by turns, and as many panels", () => {
        const was = byTurns({ w: 9504, h: 5346 }, { w: 9504, h: 6336 }, (h) => {
          h.command((doc) => setMargins(doc, { top: 0.07, right: 0.07, bottom: 0.07, left: 0.07 }));
          h.command((doc) => setSliceAspect(doc, "9:16", null, h.layoutRef.current));
        }, () => ({ crop: photoOf(editor.edit.doc).geometry.crop, count: resolveSlices(editor.edit.doc, editor.layout).count }));
        expect(was[0]).toEqual({ crop: { cx: 0.5, cy: 0.5, w: 1, h: 1 }, count: 2 });
        for (const at of was) expect(at).toEqual(was[0]);
      });

      // Of shapes that are 0.5% apart to a float, by which a turned picture was carried over the
      // one way and not the other.
      it.each([["turned", d4FromLegacy({ quarterTurns: 1 })], ["not turned", UPRIGHT.orient]])("a crop that is %s is where it was after any number of saves by turns, at the edge of what is another shape", (_name, orient) => {
        const was = byTurns({ w: 8040, h: 5200 }, { w: 8040, h: 5226 }, (h) => {
          h.record(having({ geometry: { orient, crop: { cx: 0.45, cy: 0.4, w: 0.695, h: 0.2 } } }));
          h.command((doc) => setSliceAspect(doc, "3:4", null, h.layoutRef.current));
        }, () => ({ crop: photoOf(editor.edit.doc).geometry.crop, count: resolveSlices(editor.edit.doc, editor.layout).count }));
        for (const { crop, count } of was) {
          expect(crop).toEqual({ cx: expect.closeTo(0.45, 9), cy: expect.closeTo(0.4, 9), w: expect.closeTo(0.695, 9), h: expect.closeTo(0.2, 9) });
          expect(count).toBe(was[0].count);
        }
      });

      it("a repaint that was made on it is gone back to where it was", () => {
        const [here, there] = [{ w: 2048, h: 1152 }, { w: 2048, h: 1366 }];
        const made = { assetId: 2, path: "/r.png", s1Aspect: here.w / here.h };
        const at = "2026-12-23T09:00:00.000Z";
        let sid;
        const saved = openedOn(here, there, (h) => {
          h.record(having({ geometry: { crop: { cx: 0.45, cy: 0.5, w: 0.3, h: 0.3 } } }));
          put(h, [atPlace(h, { ...TEXT, fontSize: 90 }, { x: 0.5, y: 0.5 })]);
          sid = h.newSid();
          h.changeSource((now) => takeSource(now, { sid, source: made, via: "repaint", at }));
          h.changeSource((now) => switchSource(now, "s1"));
        });
        const was = photoOf(saved);
        expect(photoOf(editor.edit.doc).geometry.crop.h).not.toBeCloseTo(0.3, 3);
        run((h) => h.changeSource((now) => switchSource(now, sid)));
        const now = photoOf(editor.edit.doc);
        for (const key of ["cx", "cy", "w", "h"]) expect(now.geometry.crop[key], key).toBeCloseTo(was.geometry.crop[key], 9);
        expect(now.children[0].fontSize).toBeCloseTo(was.children[0].fontSize, 6);
        expect(now.children[0].anchor.v).toBeCloseTo(was.children[0].anchor.v, 9);
      });
    });

    // Each is read by the picture it is on: what it was opened as by the photo's shape, though
    // another is live.
    it("on another picture of the photo is one step, and what it was opened as is read as it was", () => {
      const HALF_SQUARE = { geometry: { aspect: "1:1", crop: { cx: 0.5, cy: 0.5, w: S1.h / S1.w / 2, h: 0.5 } } };
      const doc = (() => {
        run((h) => {
          h.record(having(HALF_SQUARE));
          h.command(textAt(0.5));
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
      expect(photoOf(editor.edit.doc).geometry.crop).toEqual({ cx: 0.5, cy: 0.5, w: expect.closeTo(S1.h / S1.w / 2, 9), h: expect.closeTo(S1.h / S1.w / 2, 9) });
      const now = editor.partsNow();
      expect(now.doc).toBe(editor.edit.doc);
      expect([now.layout, now.offBoard]).toEqual([editor.layout, editor.offBoard]);
      expect(editor.offBoardRef.current).toBe(editor.offBoard);
      const parts = editor.partsNow({ asOpened: true });
      for (const key of Object.keys(asOpened)) expect(parts[key], key).toBe(asOpened[key]);
      expect(editor.sourceFiles().sort()).toEqual(["/a.jpg", "/r.png"]);
      run((h) => h.undo());
      expect(editor.edit.doc).toBe(asOpened.doc);
      expect(editor.newSid()).not.toBe(sid);
    });

    // A RAW opened on its embedded JPEG begins with the crop of that, and has it on any
    // picture of the photo.
    it("is reset to what the photo began as, on the picture it is drawn from by now", () => {
      const s1 = { w: S1.w, h: S1.w / 1.6 };
      const began = { ...UPRIGHT, crop: { cx: 0.5, cy: 0.5, w: 1, h: 0.9 } };
      run((h) => {
        h.end();
        h.seed(photo(s1));
        h.mapHistory({ mapGeometry: () => began });
        h.apply((doc, { head }) => setCrop(doc, began, { head, carried: true }), { carried: true });
        h.record(having({ geometry: { aspect: "1:1", crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.8 } } }));
      });
      expect(editor.untouchedGeometryRef.current.crop).toEqual(began.crop);
      const source = { assetId: 2, path: "/r.png", s1Aspect: 1 };
      run((h) => h.changeSource((now) => takeSource(now, { sid: h.newSid(), source, via: "repaint", at: "2026-12-23T09:00:00.000Z" })));
      const { crop } = editor.untouchedGeometryRef.current;
      expect(crop).toEqual({ cx: 0.5, cy: 0.5, w: 1, h: expect.closeTo(0.9 / 1.6, 9) });
      run((h) => h.record((doc, { head }) => setCrop(doc, h.untouchedGeometryRef.current, { head })));
      expect(photoOf(editor.edit.doc).geometry).toMatchObject({ aspect: "free", crop });
    });

    it("renders again for what is known of a picture's file, which is no step", () => {
      const [before, { edit, historyIndex }] = [rendered, editor];
      const facts = { w: 1536, h: 1024, version: "v1", rendition: "original" };
      run((h) => h.knowSource("s2", facts));
      expect(rendered).toBeGreaterThan(before);
      expect(editor.knownSources()).toEqual({ s2: facts });
      expect([editor.edit, editor.historyIndex]).toEqual([edit, historyIndex]);
    });

    it("pastes what was copied, grouped as it was, in one step, and says what of it to select", () => {
      let pasted;
      const paste = () => run((h) => { pasted = h.paste({ idOf: () => "pasted", groupIdOf: () => "g2" }); });
      run((h) => h.command(textAt(0.5)));
      const [before, { historyIndex }] = [rendered, editor];
      expect(editor.hasCopied()).toBe(false);
      paste();
      expect([pasted, editor.historyIndex, rendered]).toEqual([[], historyIndex, before]);

      const { id } = TEXT;
      run((h) => h.command((doc) => gathered(setNodeFields(doc, id, { visible: false, locked: true }), [id], createGroup({ id: "g", name: "Sky" }))));
      editor.copyNodes(["g"]);
      expect(editor.hasCopied()).toBe(true);
      paste();
      expect([pasted, editor.historyIndex, rendered]).toEqual([["g2"], historyIndex + 2, before + 2]);
      expect(placeIn(editor.edit.doc, "g2").node).toMatchObject({ name: "Sky", opacity: 100, visible: true, locked: false });
      expect(placeIn(editor.edit.doc, "pasted")).toMatchObject({ groups: ["g2"], node: { visible: false, locked: true } });
    });

    it("renders what it was before as what it was, and nothing for a write of nothing", () => {
      run((h) => h.record(having(ANGLED)));
      run((h) => h.command(textAt(0.5)));
      const { edit } = editor;
      const { doc } = edit;
      const same = structuredClone({ parts: partsOf(doc), text: nodesNow()[0] });
      const [before, attached] = [rendered, nodesNow()];
      run((h) => {
        h.apply(having({ ...same.parts }));
        h.applyDoc((now) => setNodeFields(now, TEXT.id, { ...same.text }));
        h.record(having(structuredClone(same.parts)));
        h.command((now) => setNodeFields(now, TEXT.id, structuredClone(same.text)));
        h.commitCurrent();
        h.flushLayerCommit();
        h.redo();
      });
      expect(rendered).toBe(before);
      run((h) => h.record(having({ geometry: { orient: { q: 0, flop: true } } })));
      expect(editor.edit).not.toBe(edit);
      expect(nodesNow()).toBe(attached);
      run((h) => h.undo());
      expect(editor.edit.doc).toBe(doc);
      expect(nodesNow()).toBe(attached);
      expect(rendered).toBe(before + 2);
    });

    it("is what was copied too, at once and wherever the photo is by then, which renders nothing", () => {
      run((h) => h.command(textAt(0.5)));
      const before = rendered;
      act(() => {
        editor.command(textAt(0.3));
        editor.copyNodes([TEXT.id]);
      });
      expect(rendered).toBe(before + 1);
      const was = numbersOf(editor, TEXT.id);
      expect(was).toMatchObject({ side: "photo", x: 0.3, y: 0.5, text: "a", fontSize: 40 });
      expect(copied()).toEqual([was]);
      run((h) => h.recordGeometry(turnGeometry(h.geometryRef.current, 1)));
      const turned = numbersOf(editor, TEXT.id);
      expect(turned.y).toBeCloseTo(0.3, 12);
      expect(copied()).toEqual([turned]);
      open();
      expect(copied()).toEqual([was]);
    });

    // Where a paste goes: where what it is a copy of was.
    it("is on the artboard where it was there, by what was copied last", () => {
      const sides = () => copied().map(({ id, side }) => [id, side]);
      run((h) => put(h, [TEXT, newText({ text: "own", at: [0.5, 0.5], fontSize: 40 }, { id: "own" })]));
      expect(nodesNow().map(({ id }) => id)).toEqual([TEXT.id]);
      editor.copyNodes(["own"]);
      expect(sides()).toEqual([["own", "board"]]);
      editor.copyNodes([TEXT.id, "own"]);
      expect(sides()).toEqual([[TEXT.id, "photo"], ["own", "board"]]);
      editor.copyNodes([TEXT.id]);
      expect(sides()).toEqual([[TEXT.id, "photo"]]);
    });

    // The layers panel's menu offers Copy by the same rule copyNodes copies by.
    it("says whether a copy of these would copy something", () => {
      run((h) => h.command(textAt(0.5)));
      expect([editor.canCopy([TEXT.id]), editor.canCopy(["photo", "artboard"]), editor.canCopy(["gone"]), editor.canCopy([])]).toEqual([true, false, false, false]);
    });

    // What a drag took off the photo into a margin goes back onto it (docs/edit-document.md,
    // 13.3 item 8): the session remembers it, whatever is rendered, until another photo.
    it("remembers what a drag took off the photo, until another photo is open", () => {
      const { id } = TEXT;
      // From one height of the photo to another, as a button of the panel's takes it: onto the
      // photo goes only what is remembered to have been dragged off it.
      const moved = (from, to) => (h) => {
        const [[, was], [, is]] = [from, to].map((y) => boardPoint(h, { x: 0.5, y }));
        drag(h, [id], { dx: 0, dy: is - was }, { judges: "panel" });
      };
      const placed = () => placedOf(editor.edit.doc).map((node) => node.id);
      const margin = (h) => h.record(having({ pad: { ...NO_MARGINS, bottom: 0.3 } }));
      run(margin);
      run((h) => h.command(textAt(0.5)));
      run(moved(0.5, 1.1));
      expect(placed()).toEqual([id]);
      mount(strict);
      run(moved(1.1, 0.5));
      expect([placed(), nodesNow().map((node) => node.id)]).toEqual([[], [id]]);
      run(moved(0.5, 1.1));
      open();
      run(margin);
      run((h) => put(h, [newText({ text: "a", fontSize: 40, at: boardPoint(h, { x: 0.5, y: 1.1 }) }, { id })]));
      run(moved(1.1, 0.5));
      expect(placed()).toEqual([id]);
    });
  });

  describe(`a change of the layers${strict ? " (StrictMode)" : ""}`, () => {
    // Each way a command is given: `make` gets the document there is and the current step's.
    const WRITES = {
      applyDoc: (make, options) => (h) => h.applyDoc((doc, { head }) => make(doc, head), options),
      command: (make, options) => (h) => h.command((doc, { head }) => make(doc, head), options),
      commandCoalesced: (make, options) => (h) => h.commandCoalesced("x", make, options),
    };

    beforeEach(() => {
      mount(strict);
      open();
    });

    it("is a function of those there are and of the current step's, asked once", () => {
      run((h) => h.command(textAt(0.5)));
      for (const write of Object.values(WRITES)) {
        const further = ({ anchor: { u, v } }) => ({ u: u + 0.1, v });
        const change = vi.fn((doc) => setNodeFields(doc, TEXT.id, { anchor: further(placeIn(doc, TEXT.id).node) }));
        let before;
        act(() => {
          editor.applyDoc((doc) => setNodeFields(doc, TEXT.id, { text: `${placeIn(doc, TEXT.id).node.text}.` })); // no render yet
          before = [editor.editRef.current.doc, editor.historyRef.current[editor.historyIndexRef.current].doc];
          write(change)(editor);
        });
        expect(change.mock.calls).toEqual([before]);
        for (const [i, doc] of before.entries()) expect(change.mock.calls[0][i]).toBe(doc);
        const [was] = photoOf(before[0]).children;
        expect(nodesNow()).toEqual([{ ...was, anchor: further(was) }]);
      }
    });

    it("that gives those there are is no edit: no run ends by it or waits longer, and what was undone can be done again", () => {
      const nothing = () => Object.values(WRITES).forEach((write) => run(write((doc) => doc, { ifChanged: true })));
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
      expect([at(), nodesNow()[0].anchor.u]).toEqual([[2, 3], 0.3]);
    });

    // A drag hands over how far it has come, whatever became of the edit on its way.
    it("in the middle of a drag leaves what was done meanwhile as it is", () => {
      const ids = ["a", "b", "c"];
      for (let seed = 1; seed <= 12; seed += 1) {
        const { random, pick } = randomFrom(seed * 7919);
        const crop = () => {
          const [w, h] = [0.3 + random() * 0.5, 0.3 + random() * 0.5];
          return having({ geometry: { crop: { cx: w / 2 + random() * (1 - w), cy: h / 2 + random() * (1 - h), w, h } } });
        };
        open();
        run((h) => put(h, ids.map((id) => ({ ...TEXT, id, anchor: { u: random(), v: random() }, fontSize: 50 + random() * 100 }))));
        run((h) => h.record(crop()));
        run((h) => h.command((doc) => setNodeFields(doc, "b", { anchor: { ...placeIn(doc, "b").node.anchor, u: random() }, fontSize: 30 })));
        // Where it is on the artboard as that was when the drag began.
        const { layout: { size, photo: { toS1n } } } = editor.contextOf(editor.edit.doc);
        const placeOnIt = ({ anchor: { u, v } }) => {
          const [left, top] = affine.apply(affine.invert(toS1n), [u, v]);
          return { x: left / size.w, y: top / size.h };
        };
        const { x, y } = placeOnIt(nodesNow()[0]);
        let moveBy;
        run((h) => { moveBy = grab(h, ["a"]); });
        run(() => moveBy({ dx: 0.1, dy: 0 }));
        run(pick([
          (h) => h.undo(),
          (h) => h.record(crop()),
          (h) => h.command((doc) => deleteNodes(doc, ["b"])),
          (h) => h.commandCoalesced("c", (doc) => setNodeFields(doc, "c", { text: "meanwhile" })),
        ]));
        const before = nodesNow();
        run(() => moveBy({ dx: 0.2, dy: 0.05 }));
        expect(nodesNow().map(({ id }) => id)).toEqual(before.map(({ id }) => id));
        before.forEach((node, i) => {
          const now = nodesNow()[i];
          if (node.id === "a") expect({ ...now, anchor: node.anchor }).toEqual(node);
          else expect(now).toBe(node);
        });
        expect(placeOnIt(nodesNow()[0])).toEqual({ x: expect.closeTo(x + 0.2, 9), y: expect.closeTo(y + 0.05, 9) });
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
      expect([at(), editor.history.length, nodesNow()[0].anchor.u]).toEqual([[0, 1], 1, 0.3]);
      wait(1);
      expect([at(), editor.history.length, editor.historyIndex]).toEqual([[1, 2], 2, 1]);
    });

    it("that something else has ended has nothing left to become a step", () => {
      for (const end of [(h) => h.flushLayerCommit(), (h) => h.commitCurrent(), (h) => h.record(having(HALF)), (h) => h.undo()]) {
        open();
        run(movedTo(0.1));
        run(end);
        const position = at();
        run((h) => h.applyDoc(textAt(0.7))); // a drag that has begun since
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
      expect([at(), nodesNow()[0].anchor.u]).toEqual([[1, 2], 0.2]);
    });

    it("that waits when the photo is closed is no edit of the next one", () => {
      run(movedTo(0.1));
      run((h) => h.end());
      run((h) => h.seed(photo(OTHER_SHAPE, "/b.jpg")));
      wait(1000);
      expect([at(), nodesNow()]).toEqual([[0, 1], []]);
    });
  });

  // The inspector's writes of a node its eye hides (U2), as commands.
  describe(`a run of commands${strict ? " (StrictMode)" : ""}`, () => {
    const sized = (fontSize) => (h) => h.commandCoalesced("a:fontSize", (doc) => setNodeFields(doc, photoOf(doc).children[0].id, { fontSize }));
    const sizeNow = () => photoOf(editor.edit.doc).children[0].fontSize;
    beforeEach(() => {
      mount(strict);
      open();
      run((h) => h.command(textAt(0.5)));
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
        h.seed(photo(OTHER_SHAPE, "/b.jpg"));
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
      expect([at(), editor.history.map(({ doc }) => featherOf(doc)).slice(-2)]).toEqual([[index + 1, index + 2], [DEFAULT_FEATHER, 0.3]]);
    });

    it("is a step of its own between a run of a layer's and another", () => {
      run(movedTo(0.1));
      run(softened(0.2));
      run(softened(0.3));
      run(movedTo(0.4));
      wait(350);
      expect(editor.history.map(({ doc }) => [photoOf(doc).children[0]?.anchor.u, featherOf(doc)]))
        .toEqual([[undefined, DEFAULT_FEATHER], [0.1, DEFAULT_FEATHER], [0.1, 0.3], [0.4, 0.3]]);
    });

    it("that something else has ended has nothing left to become a step", () => {
      for (const end of [(h) => h.flushLayerCommit(), (h) => h.commitCurrent(), (h) => h.record(having(HALF)), (h) => h.command(textAt(0.5)), (h) => h.undo()]) {
        open();
        run(softened(0.3));
        run(end);
        expect(editor.history.map(({ doc }) => featherOf(doc)).slice(0, 2)).toEqual([DEFAULT_FEATHER, 0.3]);
        const position = at();
        run((h) => h.applyDoc(textAt(0.7))); // a drag that has begun since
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
      run((h) => h.seed(photo(OTHER_SHAPE, "/b.jpg")));
      wait(1000);
      expect([at(), editor.depthFeather, editor.depthFeatherRef.current]).toEqual([[0, 1], DEFAULT_FEATHER, DEFAULT_FEATHER]);
    });
  });

  describe(`what the arrow keys move${strict ? " (StrictMode)" : ""}`, () => {
    const nudged = (h) => h.nudge([TEXT.id], (doc) => {
      const [{ id, anchor }] = photoOf(doc).children;
      return setNodeFields(doc, id, { anchor: { ...anchor, u: anchor.u + 0.125 } });
    });
    const letGo = (h) => h.endNudge();
    beforeEach(() => {
      mount(strict);
      open();
      run((h) => h.command(textAt(0.5)));
    });

    it("held down is one step however long, and the key's release ends it", () => {
      run(nudged);
      wait(1000);
      run(nudged);
      wait(1000);
      expect([at(), nodesNow()[0].anchor.u]).toEqual([[1, 2], 0.75]);
      run(letGo);
      expect(at()).toEqual([2, 3]);
      run((h) => h.undo());
      expect(nodesNow()[0].anchor.u).toBe(0.5);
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
    const passed = (id) => (h) => h.browse(having({ lut: { id, name: id, strength: 1 } }));
    beforeEach(() => {
      mount(strict);
      open();
      run((h) => h.command(textAt(0.5)));
    });

    it("are no step however long they rest, until it is said that they have stopped", () => {
      run(passed("x"));
      run(passed("y"));
      wait(5000);
      expect([at(), lutNow().id]).toEqual([[1, 2], "y"]);
      run((h) => h.endBrowse());
      expect(at()).toEqual([2, 3]);
      run((h) => h.undo());
      expect(lutNow()).toBe(null);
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
      ["a layer", (h) => h.command(textAt(0.5))],
      ["a layer that is being dragged in", (h) => h.applyDoc(textAt(0.5))],
      ["a crop", (h) => h.record(having(HALF))],
      ["a margin", (h) => h.record(having({ pad: { ...NO_MARGINS, top: 0.1 } }))],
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
      const turned = (turns) => (h) => h.record(having({ geometry: { orient: d4FromLegacy(turns) } }));
      run(turned({ flipX: true }));
      expect(editor.edited).toBe(true);
      run(turned({ flipX: true, flipY: true }));
      run(turned({ flipX: true, flipY: true, quarterTurns: 2 }));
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
    plain.seed(photo(S1));
    edit(plain);
    return plain;
  };
  const framed = (h) => h.applyTemplate(BAR, { exif: EXIF["Canon R5"] });
  const wordsOf = (leaves) => leaves.filter(({ type }) => type === "text").map(({ text }) => text);
  // Without what is attached to the photo there is nothing that one lays out otherwise.
  const keyOf = (laidOut) => layoutKey(editor.edit.doc, laidOut);

  describe(`what the artboard is laid out with${strict ? " (StrictMode)" : ""}`, () => {
    beforeEach(() => {
      mount(strict);
      open();
    });

    it("is given further down the render, and the edit is read again with it at once: no edit, and no step", () => {
      run(framed);
      const { edit, history, historyIndex } = editor;
      expect(wordsOf(seen())).not.toContain(EXIF["Canon R5"].camera_model); // nothing known of the photo
      const before = rendered;
      giveEnv(CANON);
      expect(rendered - before).toBeLessThanOrEqual(2);
      expect([editor.edit, editor.history, editor.historyIndex]).toEqual([edit, history, historyIndex]);
      expect(editor.edit).toBe(edit);
      const plain = byItself(CANON, framed);
      expect(seen()).toEqual(seenBy(plain));
      expect(editor.layoutRef.current).toBe(editor.layout);
      expect(wordsOf(seen())).toContain(EXIF["Canon R5"].camera_model);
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
      const model = (leaves) => leaves.find(({ id }) => id === "frame/model");
      const lower = (h) => drag(h, ["frame/model"], { dx: 0, dy: 0.01 });
      run(lower);
      const at2 = at();
      const ricoh = laidOutWith(EXIF["Ricoh GR"]);
      giveEnv(ricoh);
      expect(at()).toEqual(at2);
      const plain = byItself(CANON, (h) => {
        framed(h);
        lower(h);
        h.setEnv(ricoh);
      });
      expect(seen()).toEqual(seenBy(plain));
      expect(model(seen()).text).toBe(model(seenBy(plain)).text);
      expect(model(seen()).text).not.toBe(EXIF["Canon R5"].camera_model);
      run((h) => h.undo());
      plain.undo();
      expect([at(), seen(), editor.layout]).toEqual([[1, 3], seenBy(plain), plain.layoutOf(plain.live.doc)]);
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
      run((h) => put(h, [newText({ text: "Away", anchor: { u: 1.9, v: 0.5 }, fontSize: 20 }, { id: "away" })]));
      const ids = seen().map(({ id }) => id);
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
      const moveTo = (x, y) => run((h) => {
        const [from, to] = [{ x: 0.4, y: 0.4 }, { x, y }].map((place) => boardPoint(h, place));
        drag(h, ["title"], { dx: to[0] - from[0], dy: to[1] - from[1] });
      });
      // Where the middle of it is on the artboard, in fractions of that.
      const middle = () => {
        const { boxes, size } = editor.layout;
        const [x, y] = affine.apply(boxes.title.matrix, [0.5, 0.5]);
        return [x / size.w, y / size.h];
      };
      const near = (numbers) => numbers.map((number) => expect.closeTo(number, 9));
      beforeEach(() => {
        pageMeasure = measure;
        mount(strict);
        run((h) => h.record(having({ pad: { ...NO_MARGINS, right: 0.5, bottom: 0.5 } })));
        run((h) => put(h, [newText({ text: "A title here", anchor: { u: 0.4, v: 0.4 }, fontSize: 80 }, { id: "title" })]));
      });

      it("into the margin, it is where it was let go of once the artboard is laid out", () => {
        moveTo(0.3, 1.15);
        expect(placedOf(editor.edit.doc)).toHaveLength(1);
        giveEnv(CANON);
        expect(seen()).toHaveLength(1);
        expect(middle()).toEqual(near(boardPoint(editor, { x: 0.3, y: 1.15 })));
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
        run((h) => h.record(having({ pad: { ...NO_MARGINS, ...pad } })));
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
        expect(middle()).toEqual(near(boardPoint(editor, { x: 0.4, y: 0.4 })));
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
      const { layout } = editor;
      const leaves = seen();
      expect(leaves).toEqual(seenBy(byItself(CANON, framed)));
      expect(layout.key).toBe(keyOf(CANON));
      mount(strict);
      expect([at(), editor.layout, seen()]).toEqual([[1, 2], layout, leaves]);
      expect(editor.layout).toBe(layout);
    });
  });

  describe(`a photo${strict ? " (StrictMode)" : ""}`, () => {
    beforeEach(() => mount(strict));

    it("that is closed leaves nothing", () => {
      open();
      run((h) => h.record(having({ geometry: { angle: 7 } }))); // a box past the photo: wrong
      run((h) => h.command(textAt(0.5)));
      zoomTo(3);
      expect(editor.getProblems()).toEqual([{ code: "crop-fits", path: expect.any(String) }]);
      run((h) => h.end());
      expect([at(), partsOf(editor.edit.doc), nodesNow(), editor.cropView]).toEqual([[-1, 0], OPENED, [], { zoom: 1 }]);
      expect([editor.history, editor.historyIndex, editor.hasBegunRef.current, editor.untouchedGeometryRef.current, editor.getProblems()]).toEqual([[], -1, false, null, []]);
      run((h) => h.undo());
      expect(at()).toEqual([-1, 0]);
    });

    it("that is open is one step and the baseline, whatever was made before it came", () => {
      run((h) => h.apply(having({ geometry: { ...HALF.geometry, aspect: "1:1" } })));
      run((h) => h.applyDoc(textAt(0.5))); // a text can be there before the picture is
      zoomTo(3);
      run((h) => h.seed(photo(OTHER_SHAPE)));
      const [{ doc: first }] = editor.history;
      expect([at(), partsOf(editor.edit.doc), nodesNow(), editor.cropView]).toEqual([[0, 1], OPENED, [TEXT], { zoom: 1 }]);
      expect([editor.hasBegunRef.current, editor.edited, editor.untouchedGeometryRef.current]).toEqual([true, true, UPRIGHT]);
      const { doc: opened } = editor.partsNow({ asOpened: true });
      expect([partsOf(opened), photoOf(opened).children]).toEqual([OPENED, []]);
      expect([partsOf(first), photoOf(first).children, featherOf(first)]).toEqual([OPENED, [TEXT], DEFAULT_FEATHER]);
      expect(imagesOf(editor.edit)).toEqual([["/a.jpg", 1.5]]);
    });

    it("is changed by a command, live and as a step, and laid out in any of its documents", () => {
      open();
      const lut = (strength) => (doc, { head }) => setLut(doc, { id: "l", name: "L", strength }, head);
      run((h) => h.apply(lut(0.4)));
      expect([at(), editor.onItsWay, lutNow().strength]).toEqual([[0, 1], true, 0.4]);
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
      run((h) => h.record(having(ANGLED)));
      run((h) => put(h, [atPlace(h, TEXT, { x: 0.1, y: 0.5 })]));
      run((h) => h.record(having({ geometry: { orient: { q: 1, flop: false }, angle: 12 } }), { zoom: 2 }));
      run((h) => h.undo());
      const read = () => [at(), partsOf(editor.edit.doc), editor.cropView, editor.history.map((step) => partsOf(step.doc)), partsOf(editor.partsNow({ asOpened: true }).doc)];
      const placeNow = () => placeOfAnchor(nodesNow()[0].anchor, editor.contextOf(editor.edit.doc).frames);
      const nodes = () => [editor.edit, ...editor.history].map(({ doc }) => photoOf(doc).children);
      const [before, attached, { x }] = [read(), nodes(), placeNow()];
      expect(x).toBeCloseTo(0.1, 12);
      for (const s1 of [...RENDITIONS, S1]) {
        run((h) => h.setPhoto(photo(s1)));
        expect(read()).toEqual(before);
        expect(nodes().every((own, i) => own === attached[i])).toBe(true);
        for (const step of [editor.edit, ...editor.history]) expect(imagesOf(step)).toEqual([["/a.jpg", s1.w / s1.h]]);
        expect(editor.edit).toBe(editor.editRef.current);
        // What the tools read of where a layer is goes by that shape.
        expect(Math.abs(placeNow().x - x) < 1e-9).toBe(s1.w / s1.h === S1.w / S1.h);
      }
    });

    it("in another rendition keeps what is on the artboard as it is: it is in R", () => {
      giveEnv(CANON);
      open();
      run(framed);
      run((h) => {
        const own = newText({ text: "own", at: boardPoint(h, { x: 0.5, y: 1.05 }), fontSize: 30 }, { id: "own" });
        h.command((doc, { head }) => adding(h, [own])(setWords(doc, "frame/lens", "Mine", { ctx: h.contextOf(doc), head })));
      });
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

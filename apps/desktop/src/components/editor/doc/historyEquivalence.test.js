// The history over documents is held step by step to the plain model of today's
// (legacyHistory.reference.js): the same writes to both, by everything the tools do
// and by what they can do at a bad moment.

import { env } from "node:process";
import { describe, expect, it } from "vitest";
import { DEFAULT_FEATHER, deepFreeze, validateDoc, valueEquals } from "../../../../shared/editDocument.mjs";
import { BASE_STATE, withGeometryOf } from "../state/editorStateModel";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { blobKeysOf } from "./blobStore";
import { featherOf, photoOf } from "./commands";
import { createEditHistory } from "./editHistory";
import { legacyFromDoc } from "./legacy";
import { legacyHistory } from "./legacyHistory.reference";
import { isBehindSubject } from "./legacyLayers";

const S1 = { w: 6048, h: 4024 };
// Other renditions of it: of its shape, nearly, and not at all.
const RENDITIONS = [S1, { w: 3024, h: 2012 }, { w: 1620, h: 1078 }, { w: 6000, h: 4000 }, { w: 4024, h: 6048 }];
const pixels = (what) => `data:image/png;base64,${what}`;

// Numbers from a seed (a linear congruential generator), and choices by them.
function randomFrom(seed) {
  let s = seed >>> 0;
  const random = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  return { random, pick: (list) => list[Math.floor(random() * list.length)] };
}

// ── What a tool hands the history: whole arrays of layers and whole states, the
//    changed part new and the rest as it was read ────────────────────────────

function layersFrom({ random, pick }) {
  let count = 0;
  const id = (letter) => {
    count += 1;
    return `${letter}${count}`;
  };
  const text = (more) => createDefaultLayer({
    id: id("t"), text: "t", x: random(), y: random(), fontSize: Math.round(20 + random() * 200),
    ...(random() < 0.3 ? { glow: true, glowBlur: 31 } : null), ...more,
  });
  const sticker = () => createStickerLayer(
    { stickerPath: random() < 0.5 ? pixels(count % 7) : `/l/${count}.png`, naturalWidth: 900, naturalHeight: 600, sourceLabel: "cat" },
    { id: id("s"), x: random(), y: random(), scale: 0.05 + random() * 0.3 },
  );
  const wash = () => createOverlayLayer({ id: id("o"), sourceLabel: "w", edge: "left", coverage: 0.4 });
  const ofFrame = () => ({ ...text(), fromPreset: true, presetId: "p", presetKey: `k${count}`, tokenSource: { content: "{camera_model}" } });
  const newLayer = () => pick([text, sticker, sticker, wash, ofFrame])();

  const one = (layers, edit) => {
    const chosen = pick(layers);
    return layers.map((layer) => (layer === chosen ? edit(layer) : layer));
  };
  const placed = (edit) => (layer) => (layer.type === "overlay" ? layer : { ...layer, ...edit(layer) });
  const sized = (layer) => {
    if (layer.type === "text") return { ...layer, fontSize: layer.fontSize + 1 };
    if (layer.type === "sticker") return { ...layer, scale: layer.scale * 1.01 };
    return { ...layer, opacity: (layer.opacity + 1) % 100 };
  };
  const move = placed(({ x, y }) => ({ x: x + 0.0037, y: y - 0.0011 }));
  const edits = {
    same: (layers) => layers,
    copied: (layers) => layers.map((layer) => ({ ...layer })),
    copiedAndMoved: (layers) => edits.copied(one(layers, move)),
    moved: (layers) => one(layers, move),
    sized: (layers) => one(layers, sized),
    typed: (layers) => one(layers, (layer) => (layer.type === "text" ? { ...layer, text: `${layer.text}a` } : layer)),
    recoloured: (layers) => one(layers, (layer) => (layer.type === "sticker" ? { ...layer, stickerPath: pixels(`c${Math.floor(random() * 5)}`) } : layer)),
    putBehind: (layers) => one(layers, placed(() => ({ zPosition: pick([0, 0.3, 1]) }))),
    rotated: (layers) => one(layers, placed(() => ({ rotation: pick([0, 12.5, 90]) }))),
    reordered(layers) {
      const chosen = pick(layers);
      const rest = layers.filter((layer) => layer !== chosen);
      const at = Math.floor(random() * layers.length);
      return chosen ? [...rest.slice(0, at), chosen, ...rest.slice(at)] : layers;
    },
    added: (layers) => [...layers, newLayer()].slice(-14),
    inserted: (layers) => [newLayer(), ...layers].slice(0, 14),
    deleted(layers) {
      const chosen = pick(layers);
      return layers.filter((layer) => layer !== chosen);
    },
    cleared: (layers) => (random() < 0.2 ? [] : layers),
    framed: (layers) => [...layers.filter((layer) => !layer.fromPreset), ofFrame(), ofFrame()],
    // No tool does it, but a layer can leave the frame, and join it.
    halfFramed: (layers) => layers.map((layer, i) => {
      if (i > 0 || layer.type !== "text") return layer;
      const { fromPreset, presetId: _id, presetKey: _key, ...own } = layer;
      return fromPreset ? own : { ...layer, fromPreset: true };
    }),
  };
  const often = [...Object.keys(edits), ...Array(6).fill("added"), ...Array(4).fill("inserted")];
  return { edits, any: (layers) => edits[pick(often)](layers), first: () => [text(), wash(), ofFrame(), sticker(), text()] };
}

function statesFrom({ random, pick }) {
  const canvasWith = (state, patch) => ({ ...state, canvas: { ...state.canvas, ...patch } });
  const splitWith = (state, patch) => ({ ...state, split: { ...state.split, ...patch } });
  const FILLS = [
    null, { mode: "solid", color: "#fff" }, { mode: "blur", blur: 30 }, { mode: "palette", color: "#123456" },
    { mode: "gradient", gradient: { from: "#000", to: "#fff", angle: 45 } },
  ];
  const region = () => ({ rect: { x: random() * 0.3, y: 0.1, width: 0.4, height: 0.4 }, basis: { width: 100, height: 90 } });
  return {
    margins: (state) => canvasWith(state, { pad: { top: random(), right: 0.1, bottom: 0.1, left: 0.1 } }),
    canvasAspect: (state, aspect = pick([null, "4:5", "9:16"])) => canvasWith(state, { aspect, photo: pick([null, { radius: 3, shadow: 4 }]) }),
    splitMade: (state) => splitWith(state, { ...region(), auto: true }),
    splitDragged: (state) => splitWith(state, { ...region(), auto: false }),
    slots: [
      (state) => canvasWith(state, { bg: pick(FILLS) }),
      (state) => canvasWith(state, { scrim: pick([null, { mode: "solid", color: "#000", opacity: 50, edge: "top", coverage: 0.2 }]) }),
      (state) => canvasWith(state, { mockup: pick([null, { id: "m", fit: "cover", rotation: 0 }, { id: "m", fit: "cover", rotation: 90, reflection: true }]) }),
      (state) => ({ ...state, lut: pick([null, { id: "a", name: "A", strength: 0.5 }, { id: "a", name: "A", strength: 1 }, { id: "b", name: "B", strength: 0 }]) }),
      (state) => splitWith(state, { count: pick([null, 2, 3]), aspectKey: pick(["3:4", "1:1"]) }),
      // Regions of a photo at an angle reach past its edges.
      (state) => splitWith(state, { rect: { x: -0.07 + random() * 0.2, y: 0, width: 1.1, height: 0.5 }, basis: { width: 10, height: 10 }, auto: random() < 0.5 }),
    ],
    geometry: {
      turned: (state) => ({ ...state, quarterTurns: (state.quarterTurns + 1) % 4, freeAngle: 0, crop: { cx: 1 - state.crop.cy, cy: state.crop.cx, w: state.crop.h, h: state.crop.w } }),
      straightened: (state) => ({ ...state, freeAngle: pick([3, 7, -12.5]), crop: { ...state.crop, w: state.crop.w * 0.9, h: state.crop.h * 0.9 } }),
      flippedX: (state) => ({ ...state, flipX: !state.flipX }),
      flippedY: (state) => ({ ...state, flipY: !state.flipY }),
      sameOnScreen: (state) => ({ ...state, flipY: !state.flipY, flipX: !state.flipX, quarterTurns: (state.quarterTurns + 2) % 4 }),
      cropped: (state) => ({ ...state, aspectKey: pick(["free", "1:1", "4:5"]), crop: { cx: 0.5, cy: 0.5, w: 0.2 + random() * 0.3, h: 0.2 + random() * 0.3 } }),
    },
    // What today's comparison leaves out.
    unsaid: ({ lut, canvas, ...state }) => ({
      ...state,
      lut: lut && { ...lut, name: `${lut.name}2` },
      canvas: {
        ...canvas,
        bg: canvas.bg && { ...canvas.bg, gradient: canvas.bg.gradient ?? null },
        photo: canvas.photo && { ...canvas.photo, name: "soft" },
        mockup: canvas.mockup && { layout: "screen", exposure: 0, ...canvas.mockup },
        scrim: canvas.scrim && { ...canvas.scrim, gradient: canvas.scrim.gradient ?? null },
      },
    }),
  };
}

// ── What is done: each does one thing to the history and the same to the model ─

function operations(chance, { model, history, view, photo }) {
  const { random, pick } = chance;
  const layers = layersFrom(chance);
  const states = statesFrom(chance);
  const { edits } = layers;
  const { geometry } = states;
  const both = (run) => {
    run(model);
    run(history);
  };
  const zoomTo = (zoom) => {
    model.setZoom(zoom);
    view.zoom = zoom;
  };
  // What a closure from a while ago would still write.
  let stale = null;

  const commit = () => both((h) => h.commitCurrent());
  const apply = (state, options) => both((h) => h.apply(state, options));
  const record = (state, options) => both((h) => h.record(state, options));
  const applyLayers = (given) => both((h) => h.applyLayers(given));
  const commitLayers = (given) => both((h) => h.commitLayers(given));
  const copies = (given) => given.map((layer) => ({ ...layer }));
  const firstMoved = (given, by) => given.map((layer, i) => (i === 0 && layer.type !== "overlay" ? { ...layer, x: layer.x + by * 0.01 } : layer));
  const soften = (feather = pick([DEFAULT_FEATHER, DEFAULT_FEATHER, 0, 0.2, 0.3])) => both((h) => h.setFeather(feather));
  const anyState = () => pick([states.margins, states.canvasAspect, ...states.slots]);
  // Another rendition's crop, of every step and of the baseline.
  const carry = (state) => ({ ...state, crop: { ...state.crop, cy: 0.5 + (state.crop.cy - 0.5) * 0.9, h: state.crop.h * 0.9 } });
  const carryAll = () => {
    const live = carry(model.state);
    both((h) => h.mapHistory(carry));
    apply(live);
  };
  const toRendition = () => {
    photo.s1 = pick(RENDITIONS);
    history.setPhoto({ s1: photo.s1, source: { path: `/p${photo.s1.w}.jpg` } });
  };

  const usual = {
    layers: () => commitLayers(layers.any(model.layers)),
    coalesced() {
      const given = edits[pick(["sized", "moved", "copiedAndMoved", "typed", "putBehind", "recoloured", "same"])](model.layers);
      const signature = pick(["a", "b"]);
      both((h) => h.commitLayersCoalesced(given, signature));
    },
    softened: () => soften(),
    waited: () => both((h) => h.flushLayerCommit()),
    drag() {
      const from = model.layers;
      for (let i = 1; i < 4; i += 1) applyLayers(firstMoved(from, i));
      commit();
    },
    dragBack() {
      const from = model.layers;
      applyLayers(firstMoved(from, 1));
      applyLayers(copies(from));
      commit();
    },
    state: () => record(anyState()(model.state)),
    liveState: () => apply(anyState()(model.state)),
    commit,
    geometry: () => record(pick(Object.values(geometry))(model.state)),
    ruler() {
      const by = random();
      for (let i = 1; i < 5; i += 1) {
        const { freeAngle, crop, ...state } = model.state;
        apply({ ...state, freeAngle: freeAngle + by, crop: { ...crop, w: crop.w * 0.99, h: crop.h * 0.99 } }, { zoom: 1 + by, stash: i === 1 });
      }
      commit();
    },
    rulerBack() {
      const by = random();
      const from = model.state;
      for (let i = 1; i < 5; i += 1) apply({ ...from, freeAngle: from.freeAngle + i * by });
      apply(from);
      commit();
    },
    pan() {
      const by = random();
      const from = model.state;
      for (let i = 1; i < 4; i += 1) apply({ ...from, crop: { ...from.crop, cx: from.crop.cx + i * 0.01 * by } }, { stash: i === 1 });
      commit();
    },
    // The box that cannot grow any more: the drag zooms, and the crop is the same.
    zoomingDrag() {
      const by = random();
      const from = model.state;
      apply(from, { zoom: 1 + by });
      apply(from, { zoom: 2 + by, stash: false });
      apply({ ...from, crop: { ...from.crop, cx: from.crop.cx - 0.01 * by } }, { zoom: 1.5 + by, stash: false });
      commit();
    },
    wheel: () => zoomTo(1 + random() * 3),
    undo: () => both((h) => h.undo()),
    redo: () => both((h) => h.redo()),
    stateOfBefore() {
      const before = model.state;
      commitLayers(edits.moved(model.layers));
      apply(states.canvasAspect(before, "1:1"));
    },
    preset() {
      apply(states.margins(model.state));
      applyLayers(edits.framed(model.layers));
      commit();
    },
  };

  const unusual = {
    remember() {
      stale = { layers: model.layers, state: model.state };
    },
    staleLayers: () => commitLayers(edits[pick(["moved", "sized", "typed", "putBehind", "same", "copied", "added", "deleted"])](stale.layers)),
    staleLive() {
      applyLayers(stale.layers);
      commit();
    },
    staleState: () => record(pick([anyState(), geometry.turned, geometry.flippedX])(stale.state)),
    dragUndone() {
      const from = model.layers;
      applyLayers(firstMoved(from, 1));
      both((h) => h.undo());
      applyLayers(firstMoved(from, 2));
      commit();
    },
    dragTurned() {
      const from = model.layers;
      applyLayers(firstMoved(from, 1));
      record(geometry.turned(model.state));
      applyLayers(firstMoved(from, 2));
      commit();
    },
    clearedAndBack() {
      const from = model.layers;
      applyLayers([]);
      applyLayers(pick([(given) => given, copies])(from));
      commit();
    },
    behindAndBack() {
      const from = model.layers;
      applyLayers(from.map((layer) => (layer.type === "overlay" ? layer : { ...layer, zPosition: 0.2 })));
      applyLayers(copies(from));
      commit();
    },
    softenedAndBack() {
      const { feather } = model;
      for (const value of [0.11, 0.25, feather]) soften(value);
      commit();
    },
    cleared: () => both((h) => h.clearLayers()),
    // While it waits, layers go behind the subject or come in front again.
    softenedInARun() {
      soften();
      if (random() < 0.5) applyLayers(edits.putBehind(model.layers));
      if (random() < 0.5) soften();
      if (random() < 0.3) carryAll();
    },
    // Layers there and back while the photo is, too.
    movedAndBackAtAnAngle() {
      const [from, state] = [model.layers, model.state];
      apply({ ...state, freeAngle: state.freeAngle + 3.3 });
      applyLayers(firstMoved(from, 1));
      applyLayers(copies(from));
      apply(state);
      commit();
    },
    clearedAndBackTurned() {
      const [from, state] = [model.layers, model.state];
      apply({ ...state, quarterTurns: (state.quarterTurns + 1) % 4 });
      applyLayers([]);
      applyLayers(copies(from));
      apply(state);
      commit();
    },
    ratioUndone() {
      zoomTo(1 + random() * 3);
      record({ ...model.state, aspectKey: pick(["free", "1:1", "4:5"]) });
      zoomTo(1);
      both((h) => h.undo());
    },
    zoomedPanUndone() {
      const by = random();
      zoomTo(1 + by * 5);
      const { crop } = model.state;
      apply({ ...model.state, crop: { ...crop, cx: crop.cx + 0.001 * by } });
      commit();
      both((h) => h.undo());
    },
    // Another layer, or another field of it: the run before it is a step of its own.
    // How far is at random. Two ways to one place are a last bit apart, and on a photo at
    // an angle that can be the same node: no change, where today it is one.
    twoRuns() {
      for (const signature of ["a", "b"]) {
        const given = firstMoved(model.layers, 1 + random());
        both((h) => h.commitLayersCoalesced(given, signature));
      }
      commit();
    },
    // Another rendition's crop, while a run is waiting.
    carriedInARun() {
      const given = firstMoved(model.layers, 1 + random());
      both((h) => h.commitLayersCoalesced(given, "a"));
      carryAll();
      if (random() < 0.5) both((h) => h.flushLayerCommit());
    },
    // Zoomed while a crop is on its way: that zoom is not the step's it began on.
    zoomedOnTheWay() {
      const { crop, ...state } = model.state;
      apply({ ...state, crop: { ...crop, cx: crop.cx + 0.01 } });
      zoomTo(1 + random() * 3);
      apply({ ...state, crop: { ...crop, cx: crop.cx + 0.02 } });
      commit();
      both((h) => h.undo());
    },
    // EditorOverlay's: with nothing to reset only the zoom goes back.
    reset() {
      const next = withGeometryOf(model.state, model.base);
      if (next === model.state) zoomTo(1);
      else record(next, { zoom: 1 });
    },
    // Said to the documents only: to them it is no change either.
    unsaid() {
      const state = model.state;
      model.record(state);
      history.record(states.unsaid(state));
    },
    splitMade: () => apply(states.splitMade(model.state)),
    splitDragged: () => record(states.splitDragged(model.state)),
  };

  const rare = {
    carried: carryAll,
    rendition: () => pick([
      toRendition,
      () => { toRendition(); carryAll(); },
      () => { carryAll(); toRendition(); },
    ])(),
    burst() {
      for (let i = 0; i < 8; i += 1) record({ ...model.state, crop: { cx: 0.4 + random() * 0.2, cy: 0.5, w: 0.3, h: 0.3 } });
    },
    open() {
      const base = { ...BASE_STATE, split: { ...BASE_STATE.split, aspectKey: pick(["3:4", "1:1"]) } };
      model.open(base);
      photo.s1 = S1;
      history.end();
      history.setPhoto(photo);
      history.setBaseline(base);
      history.record(base);
      if (random() < 0.9) commitLayers(layers.first());
      stale ??= { layers: model.layers, state: model.state };
    },
  };
  return { usual, unusual, rare };
}

// What leaves today's tools the same array of layers, and the same state.
const SAME_LAYERS = new Set([
  "geometry", "ruler", "rulerBack", "pan", "zoomingDrag", "state", "liveState", "wheel", "commit", "reset", "unsaid", "splitMade", "splitDragged", "staleState",
  "carried", "burst", "softened", "softenedAndBack",
]);
const SAME_STATE = new Set(["softened", "softenedAndBack", "cleared", "drag", "dragBack", "waited", "layers", "coalesced", "twoRuns", "staleLayers", "staleLive", "clearedAndBack", "behindAndBack"]);

// ── The two beside each other ────────────────────────────────────────────────

// Where two values differ first, or null.
function difference(actual, expected, path = "") {
  if (valueEquals(actual, expected)) return null;
  if (actual && expected && typeof actual === "object" && typeof expected === "object") {
    for (const key of Object.keys({ ...actual, ...expected })) {
      const found = difference(actual[key], expected[key], `${path}.${key}`);
      if (found) return found;
    }
  }
  return `${path}: ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`;
}

function expectSame({ model, history, view, photo }, report, fail) {
  const same = (what, actual, expected) => {
    const found = difference(actual, expected);
    if (found) fail(`${what}${found}`);
  };
  const { live, layers, state } = history;
  same("position", [history.index, history.steps.length], [model.index, model.entries.length]);
  same("layers", layers, model.layers);
  same("state", state, model.state);
  same("softness", history.feather, model.feather);
  same("zoom", view.zoom, model.zoom);
  if (history.layers !== layers || history.state !== state) fail("read twice, it is another object");

  // The boxes are at random, so of a photo at an angle some are not all in it.
  const wrong = validateDoc(live.doc, { transition: true }).filter(({ code }) => code !== "crop-fits");
  same("sound", [...wrong, ...history.problems.filter(({ code }) => code !== "crop-fits")], []);

  // As the whole conversion has it, the numbers of layers to their last digits.
  const whole = legacyFromDoc(live.doc, { s1: photo.s1, blobs: history.blobs });
  for (const slot of ["canvas", "split", "lut"]) same(`converted ${slot}`, whole.state[slot], state[slot]);
  const needsMask = layers.some(isBehindSubject) || model.feather !== DEFAULT_FEATHER;
  same("mask", photoOf(live.doc).masks, needsMask ? [{ id: "depth", kind: "depth", v: 1, feather: model.feather, model: null }] : []);
  layers.forEach((layer, i) => {
    for (const key of Object.keys(layer)) {
      if (typeof layer[key] === "number") report.furthest = Math.max(report.furthest, Math.abs(layer[key] - whole.layers[i][key]));
    }
  });

  // Every key has its pixels, and little is kept that no document has.
  const keys = new Set([live, ...history.steps].flatMap(({ doc }) => [...blobKeysOf(photoOf(doc).children)]));
  if ([...keys].some((key) => !history.blobs.get(key))) fail("pixels that are gone");
  if (history.blobs.size() > keys.size + 1) fail(`${history.blobs.size()} blobs kept of ${keys.size}`);
  report.blobs = Math.max(report.blobs, keys.size);
}

function expectSameSteps({ model, history }, fail) {
  const same = (what, actual, expected) => {
    const found = difference(actual, expected);
    if (found) fail(`${what}${found}`);
  };
  history.steps.forEach((step, i) => {
    const { state, layers, feather, zoom } = model.entries[i];
    same(
      `step ${i}`,
      { state: history.stateOf(step), layers: history.layersOf(step), feather: featherOf(step.doc), zoom: step.cropView.zoom },
      { state, layers, feather, zoom },
    );
  });
  same("baseline", history.stateOf(history.baseline), model.base);
}

const STEPS = 200;

function runEdit(seed, report) {
  const chance = randomFrom(seed);
  const view = { zoom: 1 };
  const sides = {
    model: legacyHistory(),
    history: createEditHistory({ get: () => ({ ...view }), set: (next) => Object.assign(view, next) }),
    view,
    photo: { s1: S1 },
  };
  const { history } = sides;
  const { usual, unusual, rare } = operations(chance, sides);
  const ops = { ...usual, ...unusual, ...rare };
  const often = [...Object.keys(usual), ...Array(3).fill("layers"), ...Array(3).fill("coalesced"), "undo", ...Object.keys(unusual)];
  const trail = [];
  const fail = (what) => { throw new Error(`seed ${seed}, step ${trail.length}, ${trail.slice(-6).join(" > ")}: ${what}`); };

  rare.open();
  for (let i = 0; i < STEPS; i += 1) {
    const name = chance.random() < 0.03 ? chance.pick(Object.keys(rare)) : chance.pick(often);
    trail.push(name);
    const before = { layers: history.layers, state: history.state };
    deepFreeze(history.live.doc);
    ops[name]();
    expectSame(sides, report, fail);
    if (SAME_LAYERS.has(name) && history.layers !== before.layers) fail("the layers are another array");
    if (SAME_STATE.has(name) && history.state !== before.state) fail("the state is another object");
    if (i % 40 === 39) expectSameSteps(sides, fail);
    report.steps += 1;
    if (history.steps.length === 80) report.atCap += 1;
    report.done.add(name);
  }
  return Object.keys(ops);
}

// 4,000 steps; EDIT_FUZZ_RUNS=40 makes it 160,000, EDIT_FUZZ_SEED others.
const EDITS = 20 * (Number(env.EDIT_FUZZ_RUNS) || 1);
const SEED = Number(env.EDIT_FUZZ_SEED) || 1;

describe("the history over documents, step by step as today's", () => {
  const report = { steps: 0, atCap: 0, furthest: 0, blobs: 0, done: new Set() };
  let ops = [];

  it.each(Array.from({ length: EDITS }, (_, i) => [i + 1]))("edit %i", (n) => {
    const before = report.steps;
    ops = runEdit(((SEED - 1) * EDITS + n) * 7919, report);
    expect(report.steps - before).toBe(STEPS);
  });

  it("did everything there is, and came to the most steps that are kept", ({ skip }) => {
    skip(report.steps < EDITS * STEPS, "not all the edits ran");
    expect([...report.done].sort()).toEqual(ops.sort());
    expect(report.atCap).toBeGreaterThan(0);
    expect(report.blobs).toBeGreaterThan(1);
    expect(report.furthest).toBeLessThan(1e-9);
  });
});

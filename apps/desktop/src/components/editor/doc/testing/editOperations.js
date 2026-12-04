// Everything the editor's tools do to the history, and what they can do at a bad moment,
// as operations at random, for the test that runs long edits of them
// (editHistory.sequences.test.js). Only tests import this.

import { DEFAULT_FEATHER, deepFreeze, docEquals, validateDoc, valueEquals } from "../../../../../shared/editDocument.mjs";
import { geometryFromLegacy, mirrorGeometry, turnGeometry } from "../../../../../shared/editGeometry.mjs";
import { carriedNodes, carryCrop } from "../../state/cropGestures";
import { BASE_STATE, withGeometryOf } from "../../state/editorStateModel";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../../textState";
import { blobKeysOf } from "../blobStore";
import { photoOf } from "../commands";
import { createEditHistory } from "../editHistory";
import { legacyFromDoc } from "../legacy";
import { isBehindSubject } from "../legacyLayers";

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
  const pastedOf = (layer) => ({ ...layer, id: id("p"), x: layer.x + 0.03, y: layer.y + 0.03 });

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
  return { edits, pastedOf, any: (layers) => edits[pick(often)](layers), first: () => [text(), wash(), ofFrame(), sticker(), text()] };
}

function statesFrom({ random, pick }) {
  const canvasWith = (state, patch) => ({ ...state, canvas: { ...state.canvas, ...patch } });
  const splitWith = (state, patch) => ({ ...state, split: { ...state.split, ...patch } });
  const FILLS = [
    null, { mode: "solid", color: "#fff" }, { mode: "blur", blur: 30 }, { mode: "palette", color: "#123456" },
    { mode: "gradient", gradient: { from: "#000", to: "#fff", angle: 45 } },
  ];
  const region = () => ({ rect: { x: random() * 0.3, y: 0.1, width: 0.4, height: 0.4 }, basis: { width: 100, height: 90 } });
  // One that turns into another preset, one that is no preset on its side, one that is none.
  const ratio = () => pick([
    ...["free", "1:1", "4:5", "2.35:1"].map((aspectKey) => ({ aspectKey, customAspect: null })),
    { aspectKey: "custom", customAspect: { w: 1, h: 2.35 } },
  ]);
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
      cropped: (state) => ({ ...state, ...ratio(), crop: { cx: 0.5, cy: 0.5, w: 0.2 + random() * 0.3, h: 0.2 + random() * 0.3 } }),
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

// ── What is done ─────────────────────────────────────────────────────────────

/**
 * @param {object} sides
 *   history: createEditHistory()
 *   view: { zoom }, the crop tool's
 *   photo: { s1 }, which the photo is at the time
 *   clip: { layers, nodes }, what was copied last; no nodes once they are not those any more
 */
function operations(chance, { history, view, photo, clip }) {
  const { random, pick } = chance;
  const layers = layersFrom(chance);
  const states = statesFrom(chance);
  const { edits } = layers;
  const { geometry } = states;
  const zoomTo = (zoom) => {
    view.zoom = zoom;
  };
  // What a closure from a while ago would still write.
  let stale = null;

  const commit = () => history.commitCurrent();
  const apply = (state, options) => history.apply(state, options);
  const record = (state, options) => history.record(state, options);
  const applyLayers = (given) => history.applyLayers(given);
  const commitLayers = (given) => history.commitLayers(given);
  const copies = (given) => given.map((layer) => ({ ...layer }));
  const firstMoved = (given, by) => given.map((layer, i) => (i === 0 && layer.type !== "overlay" ? { ...layer, x: layer.x + by * 0.01 } : layer));
  const soften = (feather = pick([DEFAULT_FEATHER, DEFAULT_FEATHER, 0, 0.2, 0.3])) => history.setFeather(feather);
  const anyState = () => pick([states.margins, states.canvasAspect, ...states.slots]);
  // The crop and the layers carried over to another rendition (useCarriedCrop), of every
  // step and of the baseline.
  const carryTo = (s1 = pick(RENDITIONS)) => {
    const [from, to] = [photo.s1, s1].map(({ w, h }) => ({ width: w / 4, height: h / 4 }));
    const first = random() < 0.5;
    const carry = (state) => carryCrop(state, from, to, first);
    const live = carry(history.state);
    history.mapHistory(carry, carriedNodes(from, to, first));
    apply(live);
    clip.nodes = null;
  };
  const showRendition = (s1) => {
    photo.s1 = s1;
    history.setPhoto({ s1, source: { path: `/p${s1.w}.jpg` } });
  };

  const usual = {
    layers: () => commitLayers(layers.any(history.layers)),
    coalesced() {
      const given = edits[pick(["sized", "moved", "copiedAndMoved", "typed", "putBehind", "recoloured", "same"])](history.layers);
      const signature = pick(["a", "b"]);
      history.commitLayersCoalesced(given, signature);
    },
    softened: () => soften(),
    waited: () => history.flushLayerCommit(),
    copied() {
      const ids = new Set(history.layers.filter(({ type }) => type === "text" && random() < 0.4).map(({ id }) => id));
      history.copyLayers(ids);
      if (!ids.size) return;
      clip.layers = history.layers.filter((layer) => ids.has(layer.id));
      clip.nodes = new Map(photoOf(history.live.doc).children.filter((node) => ids.has(node.id)).map((node) => [node.id, node]));
    },
    pasted: () => commitLayers([...history.layers, ...history.copiedLayers.map(layers.pastedOf)].slice(-14)),
    drag() {
      const from = history.layers;
      for (let i = 1; i < 4; i += 1) applyLayers(firstMoved(from, i));
      commit();
    },
    dragBack() {
      const from = history.layers;
      applyLayers(firstMoved(from, 1));
      applyLayers(copies(from));
      commit();
    },
    state: () => record(anyState()(history.state)),
    liveState: () => apply(anyState()(history.state)),
    commit,
    geometry: () => record(pick(Object.values(geometry))(history.state)),
    // The crop panel's buttons.
    turnedByCommand() {
      const command = pick([(from) => turnGeometry(from, 1), (from) => turnGeometry(from, -1), (from) => mirrorGeometry(from, "h"), (from) => mirrorGeometry(from, "v")]);
      const to = command(geometryFromLegacy(history.state));
      const options = pick([undefined, { zoom: 1 + random() }]);
      history.recordGeometry(to, options);
    },
    ruler() {
      const by = random();
      for (let i = 1; i < 5; i += 1) {
        const { freeAngle, crop, ...state } = history.state;
        apply({ ...state, freeAngle: freeAngle + by, crop: { ...crop, w: crop.w * 0.99, h: crop.h * 0.99 } }, { zoom: 1 + by, stash: i === 1 });
      }
      commit();
    },
    rulerBack() {
      const by = random();
      const from = history.state;
      for (let i = 1; i < 5; i += 1) apply({ ...from, freeAngle: from.freeAngle + i * by });
      apply(from);
      commit();
    },
    pan() {
      const by = random();
      const from = history.state;
      for (let i = 1; i < 4; i += 1) apply({ ...from, crop: { ...from.crop, cx: from.crop.cx + i * 0.01 * by } }, { stash: i === 1 });
      commit();
    },
    // The box that cannot grow any more: the drag zooms, and the crop is the same.
    zoomingDrag() {
      const by = random();
      const from = history.state;
      apply(from, { zoom: 1 + by });
      apply(from, { zoom: 2 + by, stash: false });
      apply({ ...from, crop: { ...from.crop, cx: from.crop.cx - 0.01 * by } }, { zoom: 1.5 + by, stash: false });
      commit();
    },
    wheel: () => zoomTo(1 + random() * 3),
    undo: () => history.undo(),
    redo: () => history.redo(),
    stateOfBefore() {
      const before = history.state;
      commitLayers(edits.moved(history.layers));
      apply(states.canvasAspect(before, "1:1"));
    },
    preset() {
      apply(states.margins(history.state));
      applyLayers(edits.framed(history.layers));
      commit();
    },
  };

  const unusual = {
    remember() {
      stale = { layers: history.layers, state: history.state };
    },
    staleLayers: () => commitLayers(edits[pick(["moved", "sized", "typed", "putBehind", "same", "copied", "added", "deleted"])](stale.layers)),
    staleLive() {
      applyLayers(stale.layers);
      commit();
    },
    staleState: () => record(pick([anyState(), geometry.turned, geometry.flippedX])(stale.state)),
    dragUndone() {
      const from = history.layers;
      applyLayers(firstMoved(from, 1));
      history.undo();
      applyLayers(firstMoved(from, 2));
      commit();
    },
    dragTurned() {
      const from = history.layers;
      applyLayers(firstMoved(from, 1));
      record(geometry.turned(history.state));
      applyLayers(firstMoved(from, 2));
      commit();
    },
    clearedAndBack() {
      const from = history.layers;
      applyLayers([]);
      applyLayers(pick([(given) => given, copies])(from));
      commit();
    },
    behindAndBack() {
      const from = history.layers;
      applyLayers(from.map((layer) => (layer.type === "overlay" ? layer : { ...layer, zPosition: 0.2 })));
      applyLayers(copies(from));
      commit();
    },
    softenedAndBack() {
      const { feather } = history;
      for (const value of [0.11, 0.25, feather]) soften(value);
      commit();
    },
    // The text panel's Reset.
    photoLayersReset() {
      const frame = history.layers.filter(({ fromPreset }) => fromPreset);
      history.resetPhotoLayers({ keepFeather: random() < 0.5 });
      const { layers: left } = history;
      if (left.length !== frame.length || left.some((layer, i) => layer !== frame[i])) throw new Error("other layers are left than the frame's");
    },
    // While it waits, layers go behind the subject or come in front again.
    softenedInARun() {
      soften();
      if (random() < 0.5) applyLayers(edits.putBehind(history.layers));
      if (random() < 0.5) soften();
      if (random() < 0.3) carryTo();
    },
    // Layers there and back while the photo is, too.
    movedAndBackAtAnAngle() {
      const { state } = history;
      apply({ ...state, freeAngle: state.freeAngle + 3.3 });
      const from = history.layers;
      applyLayers(firstMoved(from, 1));
      applyLayers(copies(from));
      apply(state);
      commit();
    },
    clearedAndBackTurned() {
      const { state } = history;
      apply({ ...state, quarterTurns: (state.quarterTurns + 1) % 4 });
      const from = history.layers;
      applyLayers([]);
      applyLayers(copies(from));
      apply(state);
      commit();
    },
    ratioUndone() {
      zoomTo(1 + random() * 3);
      record({ ...history.state, aspectKey: pick(["free", "1:1", "4:5"]), customAspect: null });
      zoomTo(1);
      history.undo();
    },
    zoomedPanUndone() {
      const by = random();
      zoomTo(1 + by * 5);
      const { crop } = history.state;
      apply({ ...history.state, crop: { ...crop, cx: crop.cx + 0.001 * by } });
      commit();
      history.undo();
    },
    // Another layer, or another field of it: the run before it is a step of its own.
    twoRuns() {
      for (const signature of ["a", "b"]) {
        const given = firstMoved(history.layers, 1 + random());
        history.commitLayersCoalesced(given, signature);
      }
      commit();
    },
    carriedInARun() {
      const given = firstMoved(history.layers, 1 + random());
      history.commitLayersCoalesced(given, "a");
      carryTo();
      if (random() < 0.5) history.flushLayerCommit();
    },
    // Zoomed while a crop is on its way: that zoom is not the step's it began on.
    zoomedOnTheWay() {
      const { crop, ...state } = history.state;
      apply({ ...state, crop: { ...crop, cx: crop.cx + 0.01 } });
      zoomTo(1 + random() * 3);
      apply({ ...state, crop: { ...crop, cx: crop.cx + 0.02 } });
      commit();
      history.undo();
    },
    // EditorOverlay's: with nothing to reset only the zoom goes back.
    reset() {
      const next = withGeometryOf(history.state, history.stateOf(history.baseline));
      if (next === history.state) zoomTo(1);
      else record(next, { zoom: 1 });
    },
    unsaid: () => record(states.unsaid(history.state)),
    splitMade: () => apply(states.splitMade(history.state)),
    splitDragged: () => record(states.splitDragged(history.state)),
  };

  const rare = {
    carried: () => carryTo(),
    rendition() {
      const s1 = pick(RENDITIONS);
      if (random() < 0.7) carryTo(s1);
      showRendition(s1);
    },
    burst() {
      for (let i = 0; i < 8; i += 1) record({ ...history.state, crop: { cx: 0.4 + random() * 0.2, cy: 0.5, w: 0.3, h: 0.3 } });
    },
    open() {
      const base = { ...BASE_STATE, split: { ...BASE_STATE.split, aspectKey: pick(["3:4", "1:1"]) } };
      photo.s1 = S1;
      history.end();
      clip.nodes = null;
      history.setPhoto(photo);
      history.setBaseline(base);
      history.record(base);
      if (random() < 0.9) commitLayers(layers.first());
      stale ??= { layers: history.layers, state: history.state };
    },
  };
  return { usual, unusual, rare };
}

// What leaves what is attached to the photo alone, whichever way up it is, and what leaves
// the tools the same array of layers, and the same state.
const SAME_NODES = new Set(["geometry", "turnedByCommand", "ruler", "rulerBack", "pan", "zoomingDrag", "reset", "staleState", "burst"]);
const SAME_LAYERS = new Set(["state", "liveState", "wheel", "commit", "unsaid", "splitMade", "splitDragged", "softened", "softenedAndBack", "copied"]);
const SAME_STATE = new Set([
  "softened", "softenedAndBack", "photoLayersReset", "drag", "dragBack", "waited", "layers", "coalesced", "twoRuns", "staleLayers", "staleLive",
  "clearedAndBack", "behindAndBack", "copied", "pasted",
]);
// What is no step, where nothing was waiting to be one.
const NO_STEP = new Set([
  "dragBack", "rulerBack", "clearedAndBack", "behindAndBack", "softenedAndBack", "movedAndBackAtAnAngle", "clearedAndBackTurned", "unsaid",
  "commit", "waited", "wheel", "copied", "carried", "rendition",
]);

// ── What holds of a history, whatever was done to it ─────────────────────────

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

/** @param {object} report  furthest, blobs: the most there was of it, kept up to date */
function expectSound({ history, photo, clip }, report, fail) {
  const same = (what, actual, expected) => {
    const found = difference(actual, expected);
    if (found) fail(`${what}${found}`);
  };
  const { live, layers, state } = history;
  if (history.layers !== layers || history.state !== state) fail("read twice, it is another object");
  if (state.flipY) fail("an orientation written in two ways");

  // The boxes are at random, so of a photo at an angle some are not all in it.
  const wrong = validateDoc(live.doc, { transition: true }).filter(({ code }) => code !== "crop-fits");
  same("sound", [...wrong, ...history.problems.filter(({ code }) => code !== "crop-fits")], []);

  // As the whole conversion has it, the numbers of layers to their last digits.
  const whole = legacyFromDoc(live.doc, { s1: photo.s1, blobs: history.blobs });
  same("converted state", whole.state, state);
  const needsMask = layers.some(isBehindSubject) || history.feather !== DEFAULT_FEATHER;
  same("mask", photoOf(live.doc).masks, needsMask ? [{ id: "depth", kind: "depth", v: 1, feather: history.feather, model: null }] : []);
  layers.forEach((layer, i) => {
    for (const key of Object.keys(layer)) {
      if (typeof layer[key] === "number") report.furthest = Math.max(report.furthest, Math.abs(layer[key] - whole.layers[i][key]));
    }
  });

  // A copy is what it was. On the photo it was copied on it is where the layer is, as long
  // as that is the same one.
  const { copiedLayers } = history;
  same("copied", copiedLayers.map(({ id }) => id), clip.layers.map(({ id }) => id));
  const now = new Map(layers.map((layer) => [layer.id, layer]));
  for (const node of photoOf(live.doc).children) {
    if (clip.nodes?.get(node.id) !== node) continue;
    same(`copy of ${node.id}`, copiedLayers.find(({ id }) => id === node.id), now.get(node.id));
  }

  // Every key has its pixels, and little is kept that no document has.
  const keys = new Set([live, ...history.steps].flatMap(({ doc }) => [...blobKeysOf(photoOf(doc).children)]));
  if ([...keys].some((key) => !history.blobs.get(key))) fail("pixels that are gone");
  if (history.blobs.size() > keys.size + 1) fail(`${history.blobs.size()} blobs kept of ${keys.size}`);
  report.blobs = Math.max(report.blobs, keys.size);
}

// ── One long edit ────────────────────────────────────────────────────────────

/** How many operations there are in one. */
export const STEPS = 200;

/** What the edits of a run came to, for a run to see that it did what it is for. */
export const newReport = () => ({ steps: 0, atCap: 0, furthest: 0, blobs: 0, done: new Set() });

/**
 * @returns {object} its sides (operations), the names of all operations as `ops`, and `fail`
 */
export function runEdit(seed, report) {
  const chance = randomFrom(seed);
  const view = { zoom: 1 };
  const history = createEditHistory({ get: () => ({ ...view }), set: (next) => Object.assign(view, next) });
  const sides = { history, view, photo: { s1: S1 }, clip: { layers: [], nodes: null } };
  const { usual, unusual, rare } = operations(chance, sides);
  const ops = { ...usual, ...unusual, ...rare };
  const often = [...Object.keys(usual), ...Array(3).fill("layers"), ...Array(3).fill("coalesced"), "undo", ...Object.keys(unusual)];
  const trail = [];
  const fail = (what) => { throw new Error(`seed ${seed}, step ${trail.length}, ${trail.slice(-6).join(" > ")}: ${what}`); };

  rare.open();
  for (let i = 0; i < STEPS; i += 1) {
    const name = chance.random() < 0.03 ? chance.pick(Object.keys(rare)) : chance.pick(often);
    trail.push(name);
    const { layers, state, index, steps, live: { doc } } = history;
    const settled = docEquals(doc, steps[index].doc);
    deepFreeze(doc);
    ops[name]();
    expectSound(sides, report, fail);
    if (SAME_NODES.has(name) && photoOf(history.live.doc).children !== photoOf(doc).children) fail("the layers are other nodes");
    if (SAME_LAYERS.has(name) && history.layers !== layers) fail("the layers are another array");
    if (SAME_STATE.has(name) && history.state !== state) fail("the state is another object");
    if (NO_STEP.has(name) && settled && (history.index !== index || history.steps.length !== steps.length)) fail("a step of nothing");
    report.steps += 1;
    if (history.steps.length === 80) report.atCap += 1;
    report.done.add(name);
  }
  return { ...sides, ops: Object.keys(ops), fail };
}

// A gesture's move as fields of nodes (transformNodes.js), held against what the same one made
// of the layers when it was written by transition.writeLayers, on documents and gestures made
// at random; and what no layer has: groups, several at once, what an undo does in the middle.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGroup, deepFreeze, docEquals, validateDoc } from "../../../../shared/editDocument.mjs";
import { affine, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { patchLayers } from "../layerEdits";
import { createDefaultLayer, createStickerLayer } from "../textState";
import { addAttached, boardOf, patchBoard, photoOf, removeNode, setBoardChildren, setGeometry, setNodeFields, setOcclusion } from "./commands";
import { componentFromBuiltin, componentFromUserTemplate } from "./components";
import { addPlaced, applyTemplate, frameOf, patchOverride, setHidden } from "./frameCommands";
import { resolveArtboard } from "./layout";
import { attachedAt, newText, newWash, placedAt } from "./newNodes";
import { childrenOf, gathered, placeIn } from "./nodeTree";
import { takeSource } from "./photoSources";
import { shownBasisOf } from "./shownBasis";
import { convertNode, placeOnBoard, putConverted } from "./sides";
import { opened as openedPhoto } from "./testing/edit";
import { pictured } from "./testing/givenNodes";
import { pictureOf } from "./testing/overPhoto";
import { EXIF, envOf, measure, savedTemplate, stubbedDocument } from "./testing/todaysFrame";
import { asOne, perLeaf, startGesture, transformed } from "./transformNodes";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const S1 = { w: 6000, h: 4000 };
const R5 = EXIF["Canon R5"];
const FULL = { ...envOf(R5), version: 1 };
// While the photo is alone on the artboard, nothing is known but a text's width.
const BARE = { measure, version: "page-0" };

// ── Two edits of one photo, the same in all but how a gesture is written ─────

const opened = (env = FULL) => openedPhoto({ s1: S1, env });

const basisOf = (h) => shownBasisOf({ geometry: photoOf(h.live.doc).geometry, s1: S1, layout: h.layoutOf(h.live.doc) });
const shownOf = (h) => new Map(basisOf(h).toDisplay(h.layers).map((layer) => [layer.id, layer]));

// As it was written: the fields of a layer as it is shown, from where it was at the press.
function asLayers(h, ids) {
  const basis = basisOf(h);
  const press = shownOf(h);
  return (moves) => {
    const patches = Object.fromEntries(ids.filter((id) => moves[id]).map((id) => {
      const was = press.get(id);
      const { dx, dy, k, turn } = moves[id];
      return [id, {
        ...(dx === undefined ? null : { x: was.x + dx, y: was.y + dy }),
        ...(k === undefined ? null : was.type === "text" ? { fontSize: was.fontSize * k } : { scale: was.scale * k }),
        ...(turn === undefined ? null : { rotation: (was.rotation ?? 0) + turn }),
      }];
    }));
    h.applyLayers(patchLayers(h.layers, patches, basis, h.headLayers));
  };
}

// And as it is.
function asNodes(h, ids, judges) {
  const { doc } = h.live;
  const gesture = startGesture(deepFreeze(doc), ids, h.contextOf(doc));
  return (moves) => {
    const before = h.live.doc;
    h.applyDoc((now) => transformed(deepFreeze(now), gesture, moves, { judges }));
    h.crossings.note(before, h.live.doc, { dragged: true });
  };
}

// ── What they are held to ────────────────────────────────────────────────────

// Where two values are not the same to a last digit, by their path.
function differences(a, b, path = "") {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)) ? [] : [`${path}: ${a}, ${b}`];
  if (a && b && typeof a === "object" && typeof b === "object") return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) => differences(a[key], b[key], `${path}.${key}`));
  return (a ?? null) === (b ?? null) ? [] : [`${path}: ${JSON.stringify(a)}, ${JSON.stringify(b)}`];
}

// A document, but for what an element that is on the photo has of a place in its override along
// an axis it was not moved along: scaled, turned or moved along the other, today's layers pinned
// it there, where it is, as they don't say where its template has it.
function withoutPins(doc, h) {
  const frame = frameOf(doc);
  if (!frame) return doc;
  const parts = h.layoutOf(doc).resolved[frame.id];
  const isOnPhoto = (key) => parts.some((part) => part.element === key && !part.place);
  const overrides = Object.fromEntries(Object.entries(frame.overrides).flatMap(([key, { place, ...rest }]) => {
    if (!isOnPhoto(key)) return [[key, { place, ...rest }]];
    return Object.keys(rest).length ? [[key, rest]] : [];
  }));
  return { ...doc, artboards: doc.artboards.map((board) => ({ ...board, children: board.children.map((node) => (node === frame ? { ...frame, overrides } : node)) })) };
}

// A blob by its pixels: what it is called is the store's.
const withPixels = (value, blobs) => JSON.parse(JSON.stringify(value, (_key, at) => (at?.kind === "blob" ? { kind: "blob", pixels: blobs.get(at.sha1) } : at)));

function expectSame(now, then, what) {
  const [a, b] = [now, then].map((h) => withPixels(withoutPins(h.live.doc, h), h.blobs));
  expect(differences(a, b), what).toEqual([]);
  // Where each is seen, of which that says nothing.
  expect(differences(now.layers, then.layers), what).toEqual([]);
}

function sound(h, env = FULL) {
  expect(validateDoc(h.live.doc)).toEqual([]);
  resolveArtboard(h.live.doc, env);
}

// Numbers from a seed, the same on every computer.
function randomFrom(seed) {
  let s = (seed * 2654435761) >>> 0;
  const random = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  return { random, pick: (list) => list[Math.floor(random() * list.length)], between: (a, b) => a + random() * (b - a) };
}

// ── At random ────────────────────────────────────────────────────────────────

const GEOMETRIES = [
  {}, {}, { crop: { cx: 0.45, cy: 0.55, w: 0.6, h: 0.5 } }, { quarterTurns: 1 }, { quarterTurns: 3, flipX: true, crop: { cx: 0.5, cy: 0.4, w: 0.7, h: 0.5 } },
  { freeAngle: 7, crop: { cx: 0.5, cy: 0.5, w: 0.6, h: 0.6 } }, { quarterTurns: 1, freeAngle: -11, flipY: true, crop: { cx: 0.52, cy: 0.5, w: 0.5, h: 0.5 } },
];
const PADS = [{}, { bottom: 0.3, left: 0.1 }, { top: 0.25, right: 0.2, bottom: 0.25, left: 0.2 }];
const FILE_ONLY = savedTemplate({}).layers.map((layer) => (layer.stickerPath?.startsWith("data:") && !layer.logoRef ? { ...layer, stickerPath: "/s/0.png" } : layer));
const TEMPLATES = [
  null, null, null, ...["bar-full", "bar-id", "overlay-exif", "palette-45"].map((id) => componentFromBuiltin({ id })),
  componentFromUserTemplate({ ...savedTemplate({}), layers: FILE_ONLY }),
];
const WORDMARK = { variant: "wordmark", kind: null, strict: false, scope: "brand" };
const CAMERAS = [{ naturalWidth: 480, naturalHeight: 400 }, { naturalWidth: 1912, naturalHeight: 400 }];

// An edit at random as what is done to a history, for two of them to have the same; with
// little known, of the photo and what is attached to it alone.
function scriptOf({ random, pick, between }, isBare) {
  const steps = [];
  const geometry = pick(GEOMETRIES);
  const [pad, template] = [pick(PADS), isBare ? null : pick(TEMPLATES)];
  steps.push((h) => h.record({ ...h.state, ...geometry }));
  if (template) steps.push((h) => h.applyTemplate(template, { exif: R5 }));
  if (Object.keys(pad).length) steps.push((h) => h.record({ ...h.state, canvas: { ...h.state.canvas, pad: { ...h.state.canvas.pad, ...pad } } }));
  const style = () => ({
    rotation: pick([0, 0, 0, 90, -30, 12.5]), opacity: pick([100, 60]),
    ...(random() < 0.3 ? { shadow: true, shadowX: 3, shadowBlur: 9, glow: true, glowBlur: 31 } : null),
    ...(random() < 0.2 ? { zPosition: pick([0, 0.3, 0.6]) } : null),
  });
  const text = (id) => createDefaultLayer({
    id, text: pick(["Tokyo", "a\nlonger one", "W"]), x: between(0.05, 0.95), y: between(0.05, 0.95), fontSize: pick([24, 40, 97, 61.3]), ...style(),
    ...(random() < 0.3 ? { textCase: "upper" } : null), ...(random() < 0.2 ? { tokenSource: { content: "{camera_model}" } } : null),
  });
  const sticker = (id) => createStickerLayer({ stickerPath: `data:image/png;base64,${id}`, naturalWidth: 900, naturalHeight: 300, sourceLabel: "c" }, { id, x: between(0.05, 0.95), y: between(0.05, 0.95), scale: between(0.03, 0.2), ...style() });
  const ink = (id) => ({ ...sticker(id), handwriting: { text: "hi", rawPath: "/raw.png", fill: { mode: "solid", color: "#102030" } } });
  const camera = (id) => createStickerLayer(
    { stickerPath: "data:canon", ...pick(CAMERAS), sourceLabel: "Canon" },
    { id, x: between(0.1, 0.9), y: between(0.1, 0.9), scale: between(0.03, 0.12), rotation: pick([0, 90]), logoRef: { ...WORDMARK, color: pick(["#141414", "#ffffff"]) } },
  );
  const make = (id) => pick([text, text, text, sticker, sticker, ink, isBare ? text : camera])(id);
  const attached = Array.from({ length: 5 }, (_, i) => make(`p${i}`));
  const placed = Array.from({ length: isBare ? 0 : 4 }, (_, i) => make(`b${i}`));
  steps.push((h) => h.commitLayers([...h.layers, ...attached]));
  steps.push((h) => h.commitLayers([...h.layers, ...placed.map(({ zPosition: _z, ...layer }) => layer)], { onBoard: placed.map(({ id }) => id) }));
  for (const field of ["visible", "locked"]) {
    const id = pick([...attached, ...placed]).id;
    if (random() < 0.5) steps.push((h) => h.command((doc) => setNodeFields(doc, id, { [field]: field === "locked" })));
  }
  return steps;
}

// A gesture at random of one layer, or of what the arrow keys move: what it is at each move.
function gestureOf({ random, pick, between }, h) {
  const { size, photo: { box } } = h.layoutOf(h.live.doc);
  const shown = shownOf(h);
  const ids = [...shown.keys()].filter((id) => shown.get(id).type !== "overlay");
  if (!ids.length) return { ids, judges: false, moves: [] };
  const id = pick(ids);
  const kind = pick(["drag", "drag", "drag", "axis", "keys", "scale", "scale", "turn"]);
  if (kind === "scale") return { ids: [id], judges: false, moves: [1.21, between(0.4, 2.2), pick([1, between(0.4, 2.2)])].map((k) => ({ [id]: { k } })) };
  if (kind === "turn") return { ids: [id], judges: false, moves: [between(-80, 80), 90 - (shown.get(id).rotation ?? 0), pick([0, between(-80, 80)])].map((turn) => ({ [id]: { turn } })) };
  const { x, y } = shown.get(id);
  // To a margin, over the photo, over its edge, past the artboard's, and back where it was. Not
  // to the very middle nor the very edge: there a last digit says which it is pinned to, or
  // whether it is on the photo.
  const points = [
    [between(0, 1), 0.021], [between(0, 1), 0.978], [0.019, between(0, 1)], [0.981, between(0, 1)],
    [(box.x + box.w * between(0.49, 0.51)) / size.w, (box.y + box.h * between(0.49, 0.51)) / size.h],
    [(box.x + box.w + between(0.001, 0.002)) / size.w, between(0.2, 0.8)], [between(0.3, 0.7), 1.4],
  ];
  // (None that is none but for its last digits: as layers that was a step of its own.)
  const to = (from, target) => (Math.abs(target - from) < 1e-9 ? 0 : target - from);
  const way = () => { const [px, py] = pick(points); return { dx: to(x, px), dy: to(y, py) }; };
  if (kind === "keys") {
    // The arrow keys go one way at a time, with all that is selected.
    const chosen = ids.filter((other) => other === id || random() < 0.4);
    const { dx, dy } = way();
    return { ids: chosen, judges: "panel", moves: [0.25, 0.5, 0.75, 1].map((part) => Object.fromEntries(chosen.map((other) => [other, { dx: dx * part, dy: dy * part }]))) };
  }
  const ways = [way(), way(), way(), pick([{ dx: 0, dy: 0 }, way()])].map(({ dx, dy }) => (kind === "axis" ? pick([{ dx, dy: 0 }, { dx: 0, dy }]) : { dx, dy }));
  return { ids: [id], judges: "panel", moves: ways.map((one) => ({ [id]: one })) };
}

// (One thing is another, too rare for these to meet: several that the arrow keys took off the
// photo and back in one press came back in another order as layers now and then.)
describe("a gesture of layers that are in no group", () => {
  it.each(Array.from({ length: 40 }, (_, i) => [i + 1]))("is what it was when it was written as layers, on an edit at random (%i)", (seed) => {
    const chance = randomFrom(seed);
    const env = seed % 5 ? FULL : BARE;
    const [now, then] = [opened(env), opened(env)];
    for (const step of scriptOf(chance, env === BARE)) for (const h of [now, then]) step(h);
    expectSame(now, then, "as it is made");
    for (let i = 0; i < 8; i += 1) {
      const { ids, judges, moves } = gestureOf(chance, now);
      const writes = [asNodes(now, ids, judges), asLayers(then, ids)];
      for (const move of moves) {
        for (const write of writes) write(move);
        expectSame(now, then, `${i}: ${JSON.stringify(move)}`);
      }
      for (const h of [now, then]) h.commitCurrent();
      expectSame(now, then, `${i}: let go of`);
      sound(now, env);
      expect([now.steps.length, now.index]).toEqual([then.steps.length, then.index]);
      if (chance.random() < 0.2) for (const h of [now, then]) h.undo();
    }
  });
});

// ── What no layer is ─────────────────────────────────────────────────────────

const MARGINS = { top: 0.2, right: 0.2, bottom: 0.4, left: 0.2 };
const text = (id, more) => newText({ text: id, fontSize: 40, ...more }, { id });
const sticker = (id, more) => pictureOf({ src: `data:${id}`, natural: { w: 900, h: 300 }, name: id }, { scale: 0.1, ...more }, { id });
const cameraLogo = (id, natural, more) => pictureOf(
  { src: "data:canon", natural, name: "Canon", logo: { ...WORDMARK, color: "#141414" } }, { scale: 0.1, ...more }, { id },
);

// A photo with margins and these on it and beside it, each with its middle at a fraction of
// the photo (and how far behind the subject), its sizes of the photo's width, or of the artboard,
// its sizes in R, and `groups`, id → what is in it, the innermost first.
function made({ photo = [], board = [], groups = {}, template = null, geometry = null, env = FULL } = {}) {
  const h = opened(env);
  h.command((doc) => {
    let out = template ? applyTemplate(doc, componentFromBuiltin({ id: template }), { exif: R5 }) : patchBoard(doc, { size: { ...boardOf(doc).size, pad: MARGINS } });
    if (geometry) out = setGeometry(out, geometryFromLegacy(geometry));
    const { size } = resolveArtboard(out, env);
    const frames = makeFrames(photoOf(out).geometry, { s1: S1 });
    for (const [thing, x, y, z = null] of photo) {
      const attached = thing.type === "shape" ? thing : attachedAt(pictured(thing, h.blobs), { x, y }, frames);
      out = addAttached(out, { layerId: photoOf(out).id, node: attached });
      if (z !== null) out = setOcclusion(out, thing.id, z);
    }
    for (const [thing, x, y, more] of board) {
      const placed = placedAt(pictured(thing, h.blobs), { x: x * size.w, y: y * size.h }, size, { width: thing.scale, measure });
      out = addPlaced(out, { ...placed, ...more });
    }
    for (const [id, ids] of Object.entries(groups)) out = gathered(out, ids, createGroup({ id }));
    return out;
  });
  sound(h, env);
  return h;
}

const node = (h, id) => placeIn(h.live.doc, id).node;
const nodeIn = (doc, id) => placeIn(doc, id).node;
const sideOf = (h, id) => placeIn(h.live.doc, id).side;
const idsIn = (h, parentId) => childrenOf(h.live.doc, parentId).map(({ id }) => id);
const photoId = (h) => photoOf(h.live.doc).id;

// Where the middle of one is, as a fraction of the artboard.
function middle(h, id) {
  const { size, boxes, photo } = resolveArtboard(h.live.doc, FULL);
  const { node: { anchor } } = placeIn(h.live.doc, id) ?? { node: {} };
  const [x, y] = anchor ? affine.apply(affine.invert(photo.toS1n), [anchor.u, anchor.v]) : affine.apply(boxes[id].matrix, [0.5, 0.5]);
  return [x / size.w, y / size.h].map((value) => Math.round(value * 1e9) / 1e9);
}
const moved = ([x, y], { dx = 0, dy = 0 }) => [x + dx, y + dy].map((value) => Math.round(value * 1e9) / 1e9);

// One gesture of `ids`, all that is in them by the same `move`: → what makes a move of it.
function gesture(h, ids, judges = "drag") {
  const write = asNodes(h, ids, judges);
  const begun = startGesture(h.live.doc, ids, h.contextOf(h.live.doc));
  return (move) => {
    write(perLeaf(h.live.doc, Object.fromEntries(ids.map((id) => [id, move]))));
    sound(h);
    return begun;
  };
}
const atOnce = (h, ids, move, judges) => gesture(h, ids, judges)(move);

const TO_MARGIN = { dx: 0, dy: 0.5 };

describe("what a gesture is of", () => {
  const h = () => made({
    template: "bar-full",
    photo: [[newWash({}, { id: "wash" }), 0.5, 0.5], [text("on"), 0.5, 0.5], [text("bound", { bind: { content: "{camera_model}" } }), 0.5, 0.3]],
    board: [[text("own"), 0.5, 0.4], [sticker("cat"), 0.2, 0.4], [cameraLogo("cam", { w: 480, h: 400 }), 0.8, 0.4], [text("b1"), 0.3, 0.5], [text("b2"), 0.4, 0.5]],
    groups: { inner: ["b1"], outer: ["inner", "b2"] },
  });
  const begun = (edit, ids) => startGesture(edit.live.doc, ids, edit.contextOf(edit.live.doc));

  it("is of texts and pictures, each once, and of all that is in a group", () => {
    const edit = h();
    const { id: frame } = frameOf(edit.live.doc);
    const { units, items } = begun(edit, ["b1", "outer", "own", photoId(edit), boardOf(edit.live.doc).id, frame, "wash", "gone", "on"]);
    expect(units.map(({ id, side }) => [id, side])).toEqual([["on", "photo"], ["own", "board"], ["outer", "board"]]);
    expect(items.map(({ id, unit, kind }) => [id, unit, kind])).toEqual([["on", 0, "node"], ["own", 1, "node"], ["b1", 2, "node"], ["b2", 2, "node"]]);
  });

  it("can take across what a drag may, whole, and nothing in a group nor of a template", () => {
    const edit = h();
    const judged = (ids) => begun(edit, ids).units.map(({ isJudged }) => isJudged);
    expect(judged(["on", "own", "cat", "outer"])).toEqual([true, true, true, true]);
    expect(judged(["bound", "cam", "b2", "frame/lens"])).toEqual([false, false, false, false]);
    // On the photo nothing can be on a picture: an agent's that has something on it stays.
    edit.command((doc) => setBoardChildren(doc, boardOf(doc).children.map((child) => (child.id === "cat" ? { ...child, children: [{ ...node(edit, "on"), id: "on-cat" }] } : child))));
    expect(judged(["cat"])).toEqual([false]);
  });

  it("moves nothing by the id of a group, but by those of what is in it", () => {
    const edit = h();
    const { doc } = edit.live;
    expect(transformed(doc, begun(edit, ["outer"]), { outer: { dx: 0.1, dy: 0 } }, { judges: "drag" })).toBe(doc);
    expect(perLeaf(doc, { outer: { dx: 0.1 }, own: { k: 2 }, "frame/lens": { turn: 3 } })).toEqual({ b1: { dx: 0.1 }, b2: { dx: 0.1 }, own: { k: 2 }, "frame/lens": { turn: 3 } });
  });
});

describe("a group", () => {
  const board = [[text("a"), 0.3, 0.9], [text("b"), 0.5, 0.92], [sticker("c"), 0.65, 0.9], [text("other"), 0.1, 0.1]];
  const photo = [[text("p"), 0.4, 0.4, 0.3], [sticker("q"), 0.6, 0.6], [text("r"), 0.5, 0.5], [text("top"), 0.2, 0.2]];

  it("goes with what is hidden and what is locked in it", () => {
    const h = made({ board, groups: { g: ["a", "b", "c"] } });
    h.command((doc) => setNodeFields(setNodeFields(doc, "a", { visible: false }), "b", { locked: true }));
    // Seen again where the others are, not where it was hidden.
    const shown = () => { h.command((doc) => setNodeFields(doc, "a", { visible: true })); const all = ["a", "b", "c"].map((id) => middle(h, id)); h.undo(); return all; };
    const before = shown();
    atOnce(h, ["g"], { dx: 0.05, dy: -0.01 });
    h.commitCurrent();
    expect(shown()).toEqual(before.map((at) => moved(at, { dx: 0.05, dy: -0.01 })));
    expect(node(h, "a").visible).toBe(false);
    expect(node(h, "b").locked).toBe(true);
  });

  it("goes onto the photo whole, once all that is seen of it is on it, over what is there", () => {
    // c, which is hidden, is then still beside the photo.
    const h = made({ board: board.map(([thing, x, y]) => [thing, thing.id === "c" ? 0.98 : x, y]), photo, groups: { g: ["a", "b", "c"] } });
    h.command((doc) => setNodeFields(doc, "c", { visible: false }));
    const before = ["a", "b"].map((id) => middle(h, id));
    const drag = gesture(h, ["g"]);
    drag({ dx: 0, dy: -0.15 });
    expect(sideOf(h, "g")).toBe("board"); // over the photo's edge
    drag({ dx: 0, dy: -0.4 });
    expect(idsIn(h, photoId(h))).toEqual(["p", "q", "r", "top", "g"]);
    expect(["a", "b"].map((id) => middle(h, id))).toEqual(before.map((at) => moved(at, { dy: -0.4 })));
    expect(node(h, "c").anchor).toBeTruthy();
    drag({ dx: 0, dy: 0 });
    expect(docEquals(h.live.doc, h.steps.at(-1).doc)).toBe(true);
  });

  it("goes off it whole, and back as deep and where it was", () => {
    const h = made({ board, photo, groups: { g: ["p", "q"] } });
    const drag = gesture(h, ["g"]);
    drag(TO_MARGIN);
    expect(sideOf(h, "g")).toBe("board");
    expect(idsIn(h, "g")).toEqual(["p", "q"]);
    // Under what the user has there, as it was under it on the photo.
    expect(idsIn(h, boardOf(h.live.doc).id)).toEqual([photoId(h), "g", "a", "b", "c", "other"]);
    h.commitCurrent();
    expect(h.steps).toHaveLength(3);
    // Another drag brings it back as deep as it was.
    atOnce(h, ["g"], { dx: 0, dy: -0.5 });
    expect(sideOf(h, "g")).toBe("photo");
    expect([node(h, "p").occlusion?.z, node(h, "q").occlusion]).toEqual([0.3, null]);
    h.undo();
    drag({ dx: 0, dy: 0 });
    expect(docEquals(h.live.doc, h.steps[1].doc)).toBe(true);
  });

  it("stays where a thing in it does not go across, and a part of it stays in it", () => {
    const h = made({ photo: [...photo, [text("bound", { bind: { content: "{camera_model}" } }), 0.5, 0.45]], groups: { g: ["p", "bound"], k: ["q", "r"] } });
    atOnce(h, ["g"], TO_MARGIN);
    expect([sideOf(h, "g"), sideOf(h, "p")]).toEqual(["photo", "photo"]);
    atOnce(h, ["q"], TO_MARGIN);
    expect(idsIn(h, "k")).toEqual(["q", "r"]);
    expect(sideOf(h, "k")).toBe("photo");
  });

  it("is scaled and turned about where each of it is said to be, and changes no side", () => {
    const h = made({ photo, groups: { g: ["p", "q"] } });
    const before = ["p", "q"].map((id) => [middle(h, id), node(h, id)]);
    const write = asNodes(h, ["g"], false);
    write({ p: { dx: 0.1, dy: 0.5, k: 2, turn: 30, effects: true }, q: { dx: 0, dy: 0.5, k: 0.5, turn: 30, effects: true } });
    sound(h);
    expect(sideOf(h, "g")).toBe("photo");
    const [[atP, p], [atQ, q]] = before;
    expect([middle(h, "p"), middle(h, "q")]).toEqual([moved(atP, { dx: 0.1, dy: 0.5 }), moved(atQ, { dy: 0.5 })]);
    expect(node(h, "p")).toMatchObject({ fontSize: p.fontSize * 2, shadowY: p.shadowY * 2, shadowBlur: p.shadowBlur * 2, glowBlur: p.glowBlur * 2, rotation: 30 });
    expect(node(h, "q")).toMatchObject({ scale: q.scale / 2, shadowBlur: q.shadowBlur / 2, rotation: 30 });
    write({ p: { dx: 0, dy: 0, k: 1, turn: 0, effects: true }, q: { dx: 0, dy: 0, k: 1, turn: 0, effects: true } });
    expect(docEquals(h.live.doc, h.steps.at(-1).doc)).toBe(true);
  });

  it("is scaled or turned about one point as one thing: how far each corner is from it, and all sizes", () => {
    const h = made({ photo, board: [[text("a", { strokeWidth: 3, rotation: 20 }), 0.2, 0.8], [sticker("b"), 0.7, 0.85]], groups: { g: ["p", "q"] } });
    const ids = ["p", "q", "a", "b"];
    const about = { x: 0.1, y: 0.3 };
    const { size } = resolveArtboard(h.live.doc, FULL);
    const point = [about.x * size.w, about.y * size.h];
    const cornersNow = () => Object.fromEntries(startGesture(h.live.doc, ids, h.contextOf(h.live.doc)).items.map(({ id, typedQuad }) => [id, typedQuad]));
    const before = [ids.map((id) => node(h, id)), cornersNow()];
    const write = asNodes(h, ["g", "a", "b"], false);
    const begun = startGesture(h.live.doc, ["g", "a", "b"], h.contextOf(h.live.doc));
    const expectBy = (matrix) => {
      for (const id of ids) {
        const want = before[1][id].map(([x, y]) => affine.apply(matrix, [x - point[0], y - point[1]]).map((v, i) => v + point[i]));
        cornersNow()[id].forEach((corner, i) => corner.forEach((v, axis) => expect(v, `${id}, corner ${i}`).toBeCloseTo(want[i][axis], 9)));
      }
    };
    write(asOne(begun, { turn: 35, about }));
    expectBy(affine.rotateDeg(35));
    expect(ids.map((id) => node(h, id).rotation)).toEqual(before[0].map(({ rotation }) => (rotation ?? 0) + 35));
    write(asOne(begun, { turn: 0, about }));
    write(asOne(begun, { k: 1.5, about }));
    expectBy(affine.scale(1.5));
    const [p, , a] = before[0];
    expect(node(h, "p")).toMatchObject({ fontSize: p.fontSize * 1.5, shadowY: p.shadowY * 1.5, shadowBlur: p.shadowBlur * 1.5, glowBlur: p.glowBlur * 1.5 });
    expect(node(h, "a")).toMatchObject({ fontSize: a.fontSize * 1.5, strokeWidth: 4.5 });
    expect(ids.map((id) => sideOf(h, id))).toEqual(["photo", "photo", "board", "board"]);
    write(asOne(begun, { k: 1, about }));
    expect(docEquals(h.live.doc, h.steps.at(-1).doc)).toBe(true);
  });

  it("keeps its outline, shadow and glow where they are not asked for", () => {
    const h = made({ photo });
    const p = node(h, "p");
    atOnce(h, ["p"], { k: 2 }, false);
    expect(node(h, "p")).toEqual({ ...p, fontSize: p.fontSize * 2 });
  });

  it("is the very size and angle asked for, where that is a whole one", () => {
    const h = made({ photo: [[text("p", { fontSize: 61.3, rotation: 12.3 }), 0.5, 0.5]] });
    const [scale, turn] = [gesture(h, ["p"], false), gesture(h, ["p"], false)];
    const sizes = Array.from({ length: 60 }, (_, i) => i + 8);
    expect(sizes.map((size) => { scale({ k: size / 61.3 }); return node(h, "p").fontSize; })).toEqual(sizes);
    expect(sizes.map((angle) => { turn({ turn: angle - 12.3 }); return node(h, "p").rotation; })).toEqual(sizes);
  });

  it("is nowhere else for what somebody took out of it in the middle of a drag", () => {
    const h = made({ photo, groups: { g: ["p", "q"] } });
    const drag = gesture(h, ["g"]);
    drag({ dx: 0.1, dy: 0 });
    h.applyDoc((doc) => removeNode(doc, "p"));
    drag(TO_MARGIN);
    expect(sideOf(h, "g")).toBe("board");
    expect(idsIn(h, "g")).toEqual(["q"]);
    // Nor is one taken across that is in another group by now, or has something in it the
    // gesture knows nothing of.
    for (const ids of [["g", "r"], ["p", "r"]]) {
      const other = made({ photo, groups: { g: ["p", "q"] } });
      const second = gesture(other, ["g"]);
      other.applyDoc((doc) => gathered(doc, ids, createGroup({ id: "since" })));
      second(TO_MARGIN);
      expect([sideOf(other, "g"), middle(other, "q")[1]]).toEqual(["photo", 1]);
    }
  });
});

describe("several at once", () => {
  it("each go where they are, in the order they are drawn", () => {
    const h = made({
      photo: [[text("p"), 0.5, 0.8], [text("q"), 0.3, 0.8], [text("up"), 0.5, 0.15]],
      board: [[text("a"), 0.3, 0.9], [text("b"), 0.5, 0.9], [text("left"), 0.02, 0.5]],
    });
    const drag = gesture(h, ["b", "a", "up", "q", "p"]);
    drag({ dx: 0, dy: 0.35 });
    expect(idsIn(h, photoId(h))).toEqual(["up"]);
    expect(idsIn(h, boardOf(h.live.doc).id)).toEqual([photoId(h), "p", "q", "a", "b", "left"]);
    drag({ dx: 0, dy: -0.2 });
    expect(idsIn(h, photoId(h))).toEqual(["p", "q", "a", "b"]);
    expect(idsIn(h, boardOf(h.live.doc).id)).toEqual([photoId(h), "up", "left"]);
    drag({ dx: 0, dy: 0 });
    expect(docEquals(h.live.doc, h.steps.at(-1).doc)).toBe(true);
  });
});

describe("which side a drag takes something to", () => {
  const ON = { dx: 0, dy: -0.4 };
  const h = (more) => made({ board: [[text("a"), 0.5, 0.9]], ...more });

  it("is the photo once all of it is on it, but for a panel only of what a drag took off it", () => {
    const edit = h();
    atOnce(edit, ["a"], ON, "panel");
    expect(sideOf(edit, "a")).toBe("board");
    atOnce(edit, ["a"], { dx: 0, dy: 0.4 }, "panel");
    atOnce(edit, ["a"], ON);
    expect(sideOf(edit, "a")).toBe("photo");
    atOnce(edit, ["a"], { dx: 0, dy: 0.4 });
    expect(sideOf(edit, "a")).toBe("board");
    atOnce(edit, ["a"], ON, "panel");
    expect(sideOf(edit, "a")).toBe("photo");
  });

  it("is still the artboard for what a command has on the photo's middle, wherever on it that is moved", () => {
    const edit = h({ board: [[text("a"), 0.5, 0.4]] });
    const drag = gesture(edit, ["a"]);
    drag({ dx: 0.05, dy: 0 });
    expect(sideOf(edit, "a")).toBe("board");
    // Out into the margin, and in again with another drag.
    drag(TO_MARGIN);
    edit.commitCurrent();
    atOnce(edit, ["a"], ON);
    expect(sideOf(edit, "a")).toBe("photo");
  });

  it("is still the photo for what a command put on it off it, wherever off it that is moved", () => {
    const edit = made({ photo: [[text("p"), 0.5, 1.2]] });
    edit.crossings.note(h().live.doc, edit.live.doc, { dragged: false });
    expect(edit.crossings.keptOnPhoto("p")).toBe(false);
    const away = gesture(edit, ["p"]);
    away({ dx: 0.05, dy: 0 });
    expect(sideOf(edit, "p")).toBe("board");
    away({ dx: 0, dy: 0 });
    // As a command of the menu's leaves it.
    const onBoard = made({ board: [[text("p"), 0.5, 0.9]] });
    edit.crossings.note(onBoard.live.doc, edit.live.doc, { dragged: false });
    expect(edit.crossings.keptOnPhoto("p")).toBe(true);
    const drag = gesture(edit, ["p"]);
    drag({ dx: 0.05, dy: 0 });
    expect(sideOf(edit, "p")).toBe("photo");
    // Back over the photo it is as anything there: the next drag can take it off.
    drag({ dx: 0, dy: -0.4 });
    edit.commitCurrent();
    atOnce(edit, ["p"], { dx: 0, dy: 0.4 });
    expect(sideOf(edit, "p")).toBe("board");
  });

  it("is none while it is scaled or turned", () => {
    const edit = made({ photo: [[text("p"), 0.5, 0.9]], board: [[text("a"), 0.5, 0.72, {}]] });
    atOnce(edit, ["a"], { k: 0.2 }, false);
    atOnce(edit, ["p"], { dx: 0, dy: 0.3, turn: 90 }, false);
    expect([sideOf(edit, "a"), sideOf(edit, "p")]).toEqual(["board", "photo"]);
  });

  it("is by the words as they are typed too, and never past the artboard's edge", () => {
    const edit = made({ photo: [[text("p"), 0.5, 0.5]] });
    const drag = gesture(edit, ["p"]);
    drag({ dx: 0, dy: 0.9 });
    expect(sideOf(edit, "p")).toBe("photo");
    // What only capitals put in a margin is in none: ß is two letters wide in them.
    const wide = made({ photo: [[text("p", { text: "ßßßßßßßß", textCase: "upper", fontSize: 100 }), 0.5, 0.5]] });
    const { items: [{ quad, typedQuad }] } = startGesture(wide.live.doc, ["p"], wide.contextOf(wide.live.doc));
    const [inCapitals, typed] = [quad, typedQuad].map((corners) => Math.min(...corners.map(([x]) => x)) / resolveArtboard(wide.live.doc, FULL).size.w);
    expect(inCapitals).toBeLessThan(typed - 0.01);
    const out = gesture(wide, ["p"]);
    out({ dx: 1 - (inCapitals + typed) / 2, dy: 0 });
    expect(sideOf(wide, "p")).toBe("photo");
    out({ dx: 1 - typed - 0.001, dy: 0 });
    expect(sideOf(wide, "p")).toBe("board");
    // Nor what only the capitals it is typed in would: a W is wider than a w.
    const env = { ...FULL, measure: (words, options) => measure(words, options) * (/[A-Z]/.test(words) ? 2 : 1) };
    const small = made({ photo: [[text("p", { text: "WWWWWWWW", textCase: "lower", fontSize: 100 }), 0.5, 0.5]], env });
    const begun = startGesture(small.live.doc, ["p"], small.contextOf(small.live.doc)).items[0];
    const [shown, inWs] = [begun.quad, begun.typedQuad].map((corners) => Math.min(...corners.map(([x]) => x)) / resolveArtboard(small.live.doc, env).size.w);
    expect(shown).toBeGreaterThan(inWs + 0.01);
    atOnce(small, ["p"], { dx: 1 - (shown + inWs) / 2, dy: 0 });
    expect(sideOf(small, "p")).toBe("photo");
  });
});

describe("what is done to something in the middle of a drag", () => {
  it("stays, on either side, a size as large there as here", () => {
    const h = made({ photo: [[text("p", { strokeWidth: 3 }), 0.5, 0.5]] });
    const drag = gesture(h, ["p"]);
    drag({ dx: 0.1, dy: 0 });
    h.applyDoc((doc) => setNodeFields(doc, "p", { opacity: 40 }));
    drag({ dx: 0.12, dy: 0 });
    expect(node(h, "p").opacity).toBe(40);
    drag(TO_MARGIN);
    expect([sideOf(h, "p"), node(h, "p").opacity]).toEqual(["board", 40]);
    const { strokeWidth } = node(h, "p");
    h.applyDoc((doc) => setNodeFields(doc, "p", { strokeWidth: strokeWidth * 2, fillColor: "#ff0000", textCase: undefined, fontSize: node(h, "p").fontSize * 1.5 }));
    drag({ dx: 0.05, dy: 0 });
    expect(sideOf(h, "p")).toBe("photo");
    expect(node(h, "p")).toMatchObject({ opacity: 40, fillColor: "#ff0000", autoColor: false });
    expect(node(h, "p").strokeWidth).toBeCloseTo(6, 9);
    expect(node(h, "p").fontSize).toBeCloseTo(60, 9);
    expect(node(h, "p")).not.toHaveProperty("place");
  });

  it("is an undo that takes the drag back, or the thing away: nothing is thrown", () => {
    const h = made({ photo: [[text("p"), 0.5, 0.5]], board: [[text("a"), 0.5, 0.9]] });
    const before = h.live.doc;
    const drag = gesture(h, ["p", "a"]);
    drag(TO_MARGIN);
    h.applyDoc(() => before);
    drag({ dx: 0.01, dy: 0 });
    expect(sideOf(h, "p")).toBe("photo");
    h.applyDoc((doc) => removeNode(doc, "p"));
    drag({ dx: 0.02, dy: 0 });
    expect(placeIn(h.live.doc, "p")).toBeNull();
    expect(middle(h, "a")).toEqual([0.52, 0.9]);
  });

  // On another picture of the photo what is attached has other numbers: what the gesture began
  // at is nowhere there.
  it("is an undo that takes the picture back the photo is drawn from: nothing is written any more", () => {
    const h = made({ photo: [[text("p"), 0.5, 0.5]], board: [[text("a"), 0.5, 0.9]] });
    h.commitCurrent();
    const picture = { sid: h.newSid(), source: { path: "/s2.png", s1Aspect: 1 }, via: "repaint", at: "2026-12-23T09:00:00.000Z" };
    h.recordGeometry({ ...photoOf(h.live.doc).geometry, aspect: "1:1", crop: { cx: 0.5, cy: 0.5, w: 2 / 3, h: 1 } });
    h.changeSource((doc) => takeSource(doc, picture));
    for (const [back, move] of [[h.undo, { dx: 0.1, dy: 0 }], [h.redo, { k: 2 }]]) {
      const drag = gesture(h, ["p", "a"], move.k ? false : "drag");
      drag(move);
      back();
      const { index, live: { doc }, steps } = h;
      drag(move);
      expect(h.live.doc).toBe(doc);
      h.commitCurrent();
      expect([h.index, h.steps]).toEqual([index, steps]);
    }
  });

  it("is only what the gesture says nothing of: an undo of a move stays while it is scaled", () => {
    const h = made({ photo: [[text("p"), 0.5, 0.5]] });
    const [scale, turn] = [gesture(h, ["p"], false), gesture(h, ["p"], false)];
    h.applyDoc((doc) => setNodeFields(doc, "p", { anchor: { u: 0.2, v: 0.2 } }));
    scale({ k: 2 });
    expect(node(h, "p")).toMatchObject({ anchor: { u: 0.2, v: 0.2 }, fontSize: 80 });
    turn({ turn: 10 });
    expect(node(h, "p")).toMatchObject({ anchor: { u: 0.2, v: 0.2 }, fontSize: 80, rotation: 10 });
  });

  it("is what it came back over that is gone: it is over the next one under that", () => {
    const h = made({ photo: [[text("p"), 0.3, 0.5], [text("q"), 0.4, 0.5], [text("r"), 0.5, 0.5], [text("top"), 0.6, 0.5]] });
    const drag = gesture(h, ["r"]);
    drag(TO_MARGIN);
    h.applyDoc((doc) => removeNode(doc, "q"));
    drag({ dx: 0.01, dy: 0 });
    expect(idsIn(h, photoId(h))).toEqual(["p", "r", "top"]);
  });

  it("is a command that has put on the other side what a drag cannot: it is left where it is", () => {
    const h = made({ photo: [[text("bound", { bind: { content: "{camera_model}" } }), 0.5, 0.5]] });
    const drag = gesture(h, ["bound"]);
    drag({ dx: 0.1, dy: 0 });
    h.applyDoc((doc) => putConverted(removeNode(doc, "bound"), convertNode(node(h, "bound"), "board", h.contextOf(doc)).node, placeOnBoard(doc)));
    const { doc } = h.live;
    drag({ dx: 0.2, dy: 0 });
    expect(h.live.doc).toBe(doc);
  });

  it("words of a binding that are stored otherwise are not written by a move", () => {
    const h = made({ board: [[text("mine", { text: "x", bind: { content: "{camera_model}" } }), 0.5, 0.9]] });
    const { text: words, bind } = node(h, "mine");
    const before = middle(h, "mine");
    expect(h.layoutOf(h.live.doc).texts.mine).toBe("Canon EOS R5");
    atOnce(h, ["mine"], { dx: -0.3, dy: 0 });
    h.commitCurrent();
    expect([words, node(h, "mine").text]).toEqual(["x", "x"]);
    expect(node(h, "mine").bind).toBe(bind);
    // And it is where it was put, by the words it is seen in.
    expect(middle(h, "mine")).toEqual(moved(before, { dx: -0.3 }));
  });

  it("does not take a colour the app gives for one the user picked", () => {
    const h = made({ board: [[text("a", { fillColor: "#ffffff" }), 0.5, 0.95, { autoColor: true }]] });
    expect(node(h, "a").autoColor).toBe(true);
    const drag = gesture(h, ["a"]);
    drag({ dx: 0, dy: -0.5 });
    expect([sideOf(h, "a"), node(h, "a").autoColor]).toEqual(["photo", false]);
    drag({ dx: -0.42, dy: -0.4 });
    expect([sideOf(h, "a"), node(h, "a").autoColor, node(h, "a").fillColor]).toEqual(["board", true, "#ffffff"]);
    // One the user picks on the way is theirs on either side.
    drag({ dx: 0, dy: -0.5 });
    h.applyDoc((doc) => setNodeFields(doc, "a", { fillColor: "#ff0000" }));
    drag({ dx: 0.01, dy: 0 });
    expect([sideOf(h, "a"), node(h, "a").autoColor, node(h, "a").fillColor]).toEqual(["board", false, "#ff0000"]);
    h.applyDoc(() => h.steps.at(-1).doc);
    drag({ dx: 0, dy: 0 });
    expect(docEquals(h.live.doc, h.steps.at(-1).doc)).toBe(true);
    // And on the photo the app gives none.
    const back = made({ photo: [[text("p"), 0.5, 0.5]] });
    const dragBack = gesture(back, ["p"]);
    dragBack(TO_MARGIN);
    back.applyDoc((doc) => setNodeFields(doc, "p", { autoColor: true }));
    dragBack({ dx: 0.01, dy: 0 });
    expect([sideOf(back, "p"), node(back, "p").autoColor]).toEqual(["photo", false]);
  });

  it("is made for the other side once, for all the moves there", () => {
    const h = made({ photo: [[text("p"), 0.5, 0.5]] });
    const { doc } = h.live;
    const begun = startGesture(doc, ["p"], h.contextOf(doc));
    const goTo = (dy) => transformed(doc, begun, { p: { dx: 0, dy } }, { judges: "drag" });
    goTo(0.1);
    expect(begun.across.size).toBe(0);
    goTo(0.5);
    const there = begun.across.get("p");
    expect(there.node.place).toBeTruthy();
    goTo(0.51);
    expect(begun.across.get("p")).toBe(there);
  });
});

// The app's colours are of what is behind a thing: on its way it is seen in others.
describe("a colour the layout gives", () => {
  const DARK = { kind: "solid", color: "#101010" };
  const PHONE = { ...envOf(EXIF.iPhone), version: 1 }; // whose logo is black, and white on a dark ground
  const own = {
    "a text": [text("one", { fillColor: "#1a1a1a" }), 0.5, 0.95, { autoColor: true }],
    "a camera's logo": [cameraLogo("one", { w: 324, h: 400 }), 0.5, 0.93], // the shape the phone's has
  };

  it.each(Object.entries(own))("makes no step of a drag that comes back with the colour it had on its way: %s", (_what, thing) => {
    const h = made({ board: [thing], env: PHONE });
    h.command((doc) => patchBoard(doc, { fill: DARK }));
    const colorsNow = () => h.layoutOf(h.live.doc).colors.one;
    const [{ index }, colors, was] = [h, colorsNow(), node(h, "one")];
    expect(colors).toBeTruthy();
    const drag = gesture(h, ["one"], "panel");
    drag({ dx: -0.1, dy: -0.5 });
    expect(colorsNow()).not.toEqual(colors);
    drag({ dx: 0, dy: 0 });
    expect(colorsNow()).toEqual(colors);
    h.commitCurrent();
    expect(h.index).toBe(index);
    expect(node(h, "one")).toEqual(was);
  });

  it.each(Object.entries(own))("is not in the way of one that comes back along one axis, whose pin there is the head's: %s", (_what, thing) => {
    const h = made({ board: [thing], env: PHONE });
    h.command((doc) => patchBoard(doc, { fill: DARK }));
    const { place } = node(h, "one");
    const drag = gesture(h, ["one"], "panel");
    drag({ dx: -0.1, dy: -0.5 });
    drag({ dx: -0.1, dy: 0 });
    expect(node(h, "one").place.v).toEqual(place.v);
    expect(node(h, "one").place.h).not.toEqual(place.h);
  });
});

describe("a way there and back that is off in its last digit", () => {
  it("is none: what is pinned to the artboard's middle stays so", () => {
    const h = made({ board: [[text("own"), 0.4, 0.4]] });
    h.command((doc) => setNodeFields(doc, "own", { place: { h: { edge: "center", d: -0.1 }, v: { edge: "center", d: 0.1 }, of: "parent" } }));
    const { doc } = h.live;
    const way = 0.1 + 0.2 - 0.3;
    expect(way).not.toBe(0);
    atOnce(h, ["own"], { dx: way, dy: -way });
    expect(h.live.doc).toBe(doc);
  });
});

describe("on a photo that is cut otherwise than the step has it", () => {
  const board = [[text("own"), 0.5, 0.95]];
  const photo = [[text("t", { rotation: 12 }), 0.4, 0.3], [sticker("cat", { rotation: 20 }), 0.7, 0.6]];
  const ON = { quarterTurns: 1, freeAngle: 7, flipX: true, normalizedCrop: { x: 0.2, y: 0.25, width: 0.5, height: 0.5 } };
  const cut = (h, geometry) => h.applyDoc((doc) => setGeometry(doc, geometry));

  it.each(["t", "cat"])("one moved and moved back is as the step has it, once the photo is so again: %s", (id) => {
    const h = made({ photo, board });
    const { doc } = h.live;
    const { index } = h;
    cut(h, geometryFromLegacy(ON));
    const drag = gesture(h, [id], "panel");
    drag({ dx: 0.05, dy: -0.04 });
    expect(node(h, id).anchor).not.toEqual(nodeIn(doc, id).anchor);
    drag({ dx: 0, dy: 0 });
    expect(node(h, id)).toEqual(nodeIn(doc, id));
    cut(h, photoOf(doc).geometry);
    expect(docEquals(h.live.doc, doc)).toBe(true);
    h.commitCurrent();
    expect(h.index).toBe(index);
  });

  it("one that was moved meanwhile stays where it was moved to, once the photo is as it was", () => {
    const h = made({ photo, board });
    const { doc } = h.live;
    cut(h, geometryFromLegacy(ON));
    atOnce(h, ["t"], { dx: 0.05, dy: -0.04 }, "panel");
    const away = node(h, "t");
    expect(away.anchor).not.toEqual(nodeIn(doc, "t").anchor);
    cut(h, photoOf(doc).geometry);
    expect(node(h, "t")).toBe(away);
    expect(node(h, "cat")).toBe(nodeIn(doc, "cat"));
  });
});

describe("an element of a template", () => {
  const overrideOf = (h, key) => frameOf(h.live.doc).overrides[key];

  it("on the photo has of a place what it was moved along, and nothing of it but its size when that is all", () => {
    const h = made({ template: "overlay-exif" });
    const frame = frameOf(h.live.doc);
    const { element, id } = h.layoutOf(h.live.doc).resolved[frame.id].find((part) => part.anchor && part.type === "text");
    const { fontSize } = h.contextOf(h.live.doc).layout.resolved[frame.id].find((part) => part.id === id);
    const before = middle(h, id);
    const scale = gesture(h, [id], false);
    scale({ k: 1.5 });
    expect(Object.keys(overrideOf(h, element))).toEqual(["fontSize"]);
    expect(overrideOf(h, element).fontSize).toBeCloseTo(fontSize * h.layoutOf(h.live.doc).photo.unit * 1.5, 9);
    scale({ k: 1 });
    expect(frameOf(h.live.doc).overrides).toEqual({});
    atOnce(h, [id], { dx: 0.1, dy: 0 });
    expect(Object.keys(overrideOf(h, element).place)).toEqual(["h", "of"]);
    expect(middle(h, id)).toEqual(moved(before, { dx: 0.1 }));
  });

  it("goes on following its band along the axis it was not moved along", () => {
    const [h, untouched] = [made({ template: "bar-full" }), made({ template: "bar-full" })];
    atOnce(h, ["frame/model"], { dx: 0.02, dy: 0 });
    for (const edit of [h, untouched]) {
      edit.command((doc) => {
        const { size } = boardOf(doc);
        const deeper = patchBoard(doc, { size: { ...size, pad: { ...size.pad, bottom: size.pad.bottom * 2 } } });
        return setGeometry(deeper, geometryFromLegacy({ quarterTurns: 1 }));
      });
    }
    const [[x, y], [atX, atY]] = [middle(h, "frame/model"), middle(untouched, "frame/model")];
    expect(y).toBe(atY);
    expect(x).not.toBeCloseTo(atX, 3);
  });

  it("moved, and back along one axis, has the pin of the other alone; along the other too, has both", () => {
    const h = made({ template: "bar-full" });
    const { doc } = h.live;
    const drag = gesture(h, ["frame/model"]);
    drag({ dx: 0.1, dy: -0.2 });
    expect(Object.keys(overrideOf(h, "model").place).sort()).toEqual(["h", "of", "v"]);
    drag({ dx: 0.05, dy: 0 });
    expect(Object.keys(overrideOf(h, "model").place).sort()).toEqual(["h", "of"]);
    // And on from there, there and back, is what it was.
    const { place } = overrideOf(h, "model");
    const again = gesture(h, ["frame/model"]);
    again({ dx: 0.1, dy: 0.01 });
    again({ dx: 0, dy: 0 });
    expect(overrideOf(h, "model")).toEqual({ place });
    drag({ dx: 0, dy: 0 });
    expect(docEquals(h.live.doc, doc)).toBe(true);
  });

  it("keeps what else is changed of it, and is left alone once the template is another", () => {
    const h = made({ template: "bar-full" });
    h.command((doc) => patchOverride(doc, "lens", { text: "a lens", locked: true }));
    const before = middle(h, "frame/lens");
    const drag = gesture(h, ["frame/lens"]);
    drag({ dx: 0.03, dy: 0.01 });
    expect(overrideOf(h, "lens")).toMatchObject({ text: "a lens", locked: true });
    expect(middle(h, "frame/lens")).toEqual(moved(before, { dx: 0.03, dy: 0.01 }));
    drag({ dx: 0, dy: 0 });
    expect(overrideOf(h, "lens")).toEqual({ text: "a lens", locked: true });
    // Deleted, or made a layer of the user's own.
    for (const gone of [(doc) => setHidden(doc, "lens", true), (doc) => setNodeFields(setHidden(doc, "lens", false), "frame", { detached: ["lens"] })]) {
      h.applyDoc(gone);
      const { doc } = h.live;
      drag({ dx: 0.1, dy: 0 });
      expect(h.live.doc).toBe(doc);
    }
    h.applyDoc((doc) => applyTemplate(doc, componentFromBuiltin({ id: "bar-id" }), { exif: R5 }));
    const other = h.live.doc;
    drag({ dx: 0.2, dy: 0 });
    expect(h.live.doc).toBe(other);
  });
});

describe("a camera's logo that is another than it was put there as", () => {
  // The photo's camera has one 1912 × 400; it was put there at another shape.
  const h = () => made({ board: [[cameraLogo("cam", { w: 480, h: 400 }), 0.5, 0.9]] });

  it("is stored in the colour it is seen in, for what is behind it", () => {
    const edit = made({ board: [[cameraLogo("cam", { w: 480, h: 400 }), 0.5, 0.9]], env: { ...envOf(EXIF.iPhone), version: 1 } });
    edit.command((doc) => patchBoard(doc, { fill: { kind: "solid", color: "#101010" } }));
    const { colors, logos } = edit.layoutOf(edit.live.doc);
    expect(colors.cam.src).toBeTruthy();
    expect(colors.cam.src).not.toBe(logos.cam.src);
    atOnce(edit, ["cam"], { dx: 0.1, dy: 0 });
    expect(edit.blobs.get(node(edit, "cam").pixels.sha1)).toBe(colors.cam.src);
  });

  it("is stored as it is seen once it is moved, turned or scaled, and as it was with none", () => {
    for (const [move, judges] of [[{ dx: 0.1, dy: 0 }, "drag"], [{ turn: 20 }, false], [{ k: 2 }, false]]) {
      const edit = h();
      const [before, was] = [middle(edit, "cam"), node(edit, "cam")];
      const { matrix } = resolveArtboard(edit.live.doc, FULL).boxes.cam;
      const drag = gesture(edit, ["cam"], judges);
      drag(move);
      expect(node(edit, "cam").natural).toEqual({ w: 1912, h: 400 });
      expect(edit.blobs.get(node(edit, "cam").pixels.sha1)).not.toBe(edit.blobs.get(was.pixels.sha1));
      expect(node(edit, "cam").height).toBeCloseTo(Math.hypot(matrix[1], matrix[4]) * (move.k ?? 1), 9);
      expect(middle(edit, "cam")).toEqual(moved(before, move));
      drag({ ...(judges ? { dx: 0, dy: 0 } : move.k ? { k: 1 } : { turn: 0 }) });
      expect(docEquals(edit.live.doc, edit.steps.at(-1).doc)).toBe(true);
    }
  });
});

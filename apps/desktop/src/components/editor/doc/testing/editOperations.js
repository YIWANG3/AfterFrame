// Everything the editor's tools do to the history, and what they can do at a bad moment,
// as operations at random, for the test that runs long edits of them
// (editHistory.sequences.test.js). What holds after each of them is held against what
// is worked out anew of the document. Only tests import this.

import { DEFAULT_FEATHER, createGroup, deepFreeze, docEquals, validateDoc, valueEquals } from "../../../../../shared/editDocument.mjs";
import { cropFits, d4Dims, geometryFromLegacy, makeFrames, mirrorGeometry, turnGeometry } from "../../../../../shared/editGeometry.mjs";
import { FRAME_TEMPLATES } from "../../frameTemplates";
import { MOCKUPS } from "../../mockups";
import { carriedNodes, carryCrop } from "../../state/cropGestures";
import { BASE_STATE, cloneState, withGeometryOf } from "../../state/editorStateModel";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../../textState";
import { blobKeysOf } from "../blobStore";
import { quadOfLayer } from "../boardLayers";
import { rotateArtboard, setExportScale } from "../artboardCommands";
import { boardOf, isTaken, patchBoard, photoOf, setOcclusion } from "../commands";
import { componentFromBuiltin, componentFromUserTemplate } from "../components";
import { regroupOf } from "../copiedTrees";
import { createEditHistory } from "../editHistory";
import { deleteNodes, kindOf, orderSiblings, renameNode, setLocked, setShown, stepSiblings } from "../layerCommands";
import { componentOf, detachableOf, detachElement, frameOf, restoreAll, restoreElement, unitOf } from "../frameCommands";
import { resolveArtboard } from "../layout";
import { legacyFromDoc } from "../legacy";
import { childrenOf, gathered, groupDepthOf, isShownIn, leafIdsOf, leavesOn, placeIn, withChildren } from "../nodeTree";
import { ORIGINAL, addSource, isOnOriginal, sourceEntry, sourceIdOf, sourceRowsOf, switchSource, takeSource } from "../photoSources";
import { elementKeys } from "../resolveInstance";
import { initialSlices, isWholeCrop, keepSlices, resetSliceRegion, setSliceAspect, setSliceCount, setSliceRegion } from "../slices";
import { boardOf as boardBox, centreOnBoard } from "../legacyLayers";
import { createTransition, layOutColoured } from "../transition";
import { EXIF, envOf, logoOfNeed, measure, savedTemplate } from "./todaysFrame";

// What the artboard is laid out with, which changes while there is an edit: a font, a logo or
// the photo's EXIF comes late, a logo or a name in the settings is another. `version` with it.
const newEnv = () => ({ ...envOf(EXIF["Canon R5"]), marginLight: ({ x }) => (x < 0.5 ? 0.1 : 0.9), version: 1 });
const TEMPLATES = [
  ...FRAME_TEMPLATES.map((tpl) => componentFromBuiltin(tpl)),
  ...[{}, { aspect: "4:5" }, { bg: { color: "#101010" } }, { photo: { radius: 0.03 } }].map((canvas, i) => componentFromUserTemplate({
    ...savedTemplate(canvas), id: `user:${i}`,
    layers: savedTemplate(canvas).layers.map((layer) => (layer.stickerPath?.startsWith("data:") && !layer.logoRef ? { ...layer, stickerPath: "/s/0.png" } : layer)),
  })),
];

// What is attached to the photo, and what the user put on the artboard, in groups there too.
const attachedOf = (doc) => leavesOn(doc, "photo");
const ownOf = (doc) => leavesOn(doc, "board").filter(({ place }) => place);
// These nodes with all that is in their groups, each group before what is in it.
const treeOf = (nodes) => nodes.flatMap((node) => (node.type === "group" ? [node, ...treeOf(node.children)] : [node]));
const isGroup = ({ type }) => type === "group";
// What the user put on the artboard, and the groups of it.
const ownTreeOf = (doc) => treeOf(boardOf(doc).children).filter((node) => isGroup(node) || (node.place && node.type !== "instance"));
const groupsOf = (doc) => [...treeOf(photoOf(doc).children), ...treeOf(boardOf(doc).children)].filter(isGroup);

const S1 = { w: 6048, h: 4024 };
// Other renditions of it: of its shape, nearly, and not at all.
const RENDITIONS = [S1, { w: 3024, h: 2012 }, { w: 1620, h: 1078 }, { w: 6000, h: 4000 }, { w: 4024, h: 6048 }];
// The shapes of the pictures that are made of it: another ratio, and the photo's own to half a
// percent, which 3:2 is too.
const PICTURES = [3 / 2, 4 / 3, 1, 2 / 3, (S1.w / S1.h) * 1.004];
// The size a document's photo is read at: of a picture made of it only the shape is known.
const readSize = (doc, { s1 }) => (isOnOriginal(doc) ? s1 : { w: sourceEntry(doc).s1Aspect, h: 1 });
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

// `isFrames`: whether a layer read now is the frame's, not attached to the photo.
function layersFrom({ random, pick }, isFrames) {
  let count = 0;
  // The ids of those made to be the user's own on the artboard: a write puts one there if
  // there is no node of it (writeLayers' `onBoard`).
  const toBoard = new Set();
  const onBoard = (layer) => {
    toBoard.add(layer.id);
    return layer;
  };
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
  const ofFrame = () => onBoard(text({ tokenSource: { content: "{camera_model}" } }));
  const cameraLogo = () => onBoard(createStickerLayer(
    { stickerPath: pixels("canon"), naturalWidth: pick([480, 1912]), naturalHeight: 400, sourceLabel: "Canon" },
    { id: id("c"), x: random(), y: random() * 1.2, scale: 0.03 + random() * 0.1, rotation: pick([0, 0, 90]), logoRef: { variant: "wordmark", kind: null, strict: false, color: pick(["#141414", "#ffffff"]), ...pick([null, { scope: "brand" }]) } },
  ));
  const newLayer = () => pick([text, sticker, sticker, wash, ofFrame, cameraLogo])();
  // A copy goes where what it is a copy of was (useTextTool.pasteClipboard).
  const pastedOf = (layer, wasOnBoard) => {
    const pasted = { ...layer, id: id("p"), x: layer.x + 0.03, y: layer.y + 0.03 };
    return wasOnBoard ? onBoard(pasted) : pasted;
  };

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
    coloured: (layers) => one(layers, (layer) => (layer.type === "text" ? { ...layer, fillColor: pick(["#ff0000", "#1a1a1a"]) } : layer)),
    emptied: (layers) => one(layers, (layer) => (layer.type === "text" ? { ...layer, text: "", tokenSource: undefined } : layer)),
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
    framed: (layers) => [...layers.filter((layer) => !isFrames(layer)), ofFrame(), ofFrame()],
    // No tool does it, but a layer can be said to be the artboard's, and not: that is
    // nothing while there is a node of it.
    halfFramed(layers) {
      const [first] = layers;
      if (first?.type === "text" && !toBoard.delete(first.id)) toBoard.add(first.id);
      return layers;
    },
  };
  const often = [...Object.keys(edits), ...Array(6).fill("added"), ...Array(4).fill("inserted")];
  return {
    edits, pastedOf, any: (layers) => edits[pick(often)](layers), first: () => [text(), wash(), ofFrame(), sticker(), text()],
    /** A write's options for `given`. */
    written: (given) => ({ onBoard: given.filter(({ id }) => toBoard.has(id)).map(({ id }) => id) }),
  };
}

function statesFrom({ random, pick }) {
  const canvasWith = (state, patch) => ({ ...state, canvas: { ...state.canvas, ...patch } });
  const FILLS = [
    null, { mode: "solid", color: "#fff" }, { mode: "blur", blur: 30 }, { mode: "palette", color: "#123456" },
    { mode: "gradient", gradient: { from: "#000", to: "#fff", angle: 45 } },
  ];
  // One that turns into another preset, one that is no preset on its side, one that is none.
  const ratio = () => pick([
    ...["free", "1:1", "4:5", "2.35:1"].map((aspectKey) => ({ aspectKey, customAspect: null })),
    { aspectKey: "custom", customAspect: { w: 1, h: 2.35 } },
  ]);
  return {
    margins: (state) => canvasWith(state, { pad: { top: random(), right: 0.1, bottom: 0.1, left: 0.1 } }),
    canvasAspect: (state, aspect = pick([null, "4:5", "9:16"])) => canvasWith(state, { aspect, photo: pick([null, { radius: 3, shadow: 4 }]) }),
    slots: [
      (state) => canvasWith(state, { bg: pick(FILLS) }),
      (state) => canvasWith(state, { scrim: pick([null, { mode: "solid", color: "#000", opacity: 50, edge: "top", coverage: 0.2 }]) }),
      (state) => canvasWith(state, { mockup: pick([null, { id: "m", fit: "cover", rotation: 0 }, { id: "m", fit: "cover", rotation: 90, reflection: true }]) }),
      (state) => ({ ...state, lut: pick([null, { id: "a", name: "A", strength: 0.5 }, { id: "a", name: "A", strength: 1 }, { id: "b", name: "B", strength: 0 }]) }),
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

// ── Where a layer is drawn, roughly (docs/edit-document.md, 13.3 item 8) ─────
//
// A circle about what is drawn of a v1 layer on the artboard, in R, has all of it: clear
// of a box, none of it is in the box; its middle in a box, some of it is.

// Its middle, and how far its farthest corner is from that.
function roundOf(layer, { frames, layout, measure }) {
  const quad = quadOfLayer(layer, { frames, layout, measure });
  const [cx, cy] = [0, 1].map((k) => quad.reduce((sum, corner) => sum + corner[k], 0) / 4);
  return { cx, cy, r: Math.max(...quad.map(([x, y]) => Math.hypot(x - cx, y - cy))) };
}
const isClearOf = ({ cx, cy, r }, box) => Math.hypot(Math.max(box.x - cx, 0, cx - box.x - box.w), Math.max(box.y - cy, 0, cy - box.y - box.h)) > r + 1e-6;
const isWellIn = ({ cx, cy, r }, box) => Math.min(cx - box.x, box.x + box.w - cx, cy - box.y, box.y + box.h - cy) > r + 1e-6;
const isMiddleIn = ({ cx, cy }, box) => isWellIn({ cx, cy, r: 0 }, box);
const isMiddleOff = ({ cx, cy }, box) => isClearOf({ cx, cy, r: 0 }, box);
const artboardOf = ({ size }) => ({ x: 0, y: 0, ...size });

// ── What is done ─────────────────────────────────────────────────────────────

/**
 * @param {object} sides
 *   history: createEditHistory()
 *   view: { zoom }, the crop tool's
 *   photo: { s1 }, which the photo is at the time
 *   clip: { layers, nodes, keys, sid }, what was copied last, and on which of the photo's
 *     pictures; no nodes once they are not those any more. `keys`: the blobs of the copied
 *     nodes, which the history keeps for them
 *   files: Map, the name of each picture there ever was → its file
 * @returns { usual, unusual, rare }, and what only some edits have (runEdit's options):
 *   `ofGroups`, what makes groups, and `ofPictures`, what the photo is drawn from
 */
function operations(chance, sides) {
  const { history, view, photo, clip, env, moved } = sides;
  const { random, pick } = chance;
  // What is the frame's: an element of the template's, or one of the user's own on the
  // artboard, as the document has it now.
  const isFrames = ({ id }) => !isAttached(id);
  const layers = layersFrom(chance, isFrames);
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
  const applyLayers = (given) => history.applyLayers(given, layers.written(given));
  const commitLayers = (given) => history.commitLayers(given, layers.written(given));
  const coalesce = (given, signature) => history.commitLayersCoalesced(given, signature, layers.written(given));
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
    const were = [history.live, ...history.steps];
    history.mapHistory(carry, carriedNodes(from, to, first));
    apply(live, { carried: true });
    clip.nodes = null;
    [history.live, ...history.steps].forEach(({ doc }, i) => {
      if (!isOnOriginal(were[i].doc) && doc !== were[i].doc) throw new Error("another rendition of the photo is another edit on a picture made of it");
    });
  };
  const showRendition = (s1) => {
    photo.s1 = s1;
    sides.files.set(ORIGINAL, `/p${s1.w}.jpg`);
    const were = [history.live, ...history.steps];
    history.setPhoto({ s1, source: { path: `/p${s1.w}.jpg` } });
    [history.live, ...history.steps].forEach(({ doc }, i) => {
      if (!isOnOriginal(were[i].doc) && photoOf(doc) !== photoOf(were[i].doc)) throw new Error("another rendition of the photo is another edit on a picture made of it");
    });
  };
  // The photo's EXIF is that of every picture made of it, and there before one is.
  const knowExif = (exif) => Object.assign(env, { exif: Object.fromEntries([...sides.files.keys()].map((sid) => [sid, exif])), version: env.version + 1 });

  // ── Between the photo and a margin (docs/edit-document.md, 13.3 item 8) ──
  const isAttached = (id) => placeIn(history.live.doc, id)?.side === "photo";
  const layerNow = (id) => history.layers.find((layer) => layer.id === id);
  // Where a v1 layer's middle is on the artboard, in R, and back: along each axis a scale
  // and a shift (legacyLayers.centreOnBoard), whatever the photo's angle.
  const onBoard = () => {
    const { doc } = history.live;
    const frames = makeFrames(photoOf(doc).geometry, { s1: readSize(doc, photo) });
    const layout = history.layoutOf(doc);
    const board = boardBox(layout);
    const [o, one] = [{ x: 0, y: 0 }, { x: 1, y: 1 }].map((at) => centreOnBoard(at, frames, board));
    return { frames, layout, measure: env.measure, toLayer: ([x, y]) => ({ x: (x - o.x) / (one.x - o.x), y: (y - o.y) / (one.y - o.y) }) };
  };
  // The widest margin, or null where there is none: its middle, and the middle of its far
  // edge, the artboard's, a hair inside it (a layer there is half past the artboard's edge).
  const marginOf = ({ layout: { pad, size, photo: { box } } }) => {
    const side = ["top", "right", "bottom", "left"].reduce((most, one) => (pad[one] > pad[most] ? one : most), "top");
    if (!(pad[side] > 0)) return null;
    const [mx, my] = [box.x + box.w / 2, box.y + box.h / 2];
    const hair = pad[side] * 1e-3;
    return {
      top: { middle: [mx, box.y - pad.top / 2], edge: [mx, hair] },
      bottom: { middle: [mx, box.y + box.h + pad.bottom / 2], edge: [mx, size.h - hair] },
      left: { middle: [box.x - pad.left / 2, my], edge: [hair, my] },
      right: { middle: [box.x + box.w + pad.right / 2, my], edge: [size.w - hair, my] },
    }[side];
  };
  const marginPoint = (board) => marginOf(board)?.middle ?? null;
  // Where a middle puts a layer as large as a circle of `r` all past the artboard's edge,
  // on any side of it: in no margin.
  const pastPoint = ({ layout: { size } }, r) => {
    const out = r * (1.1 + random()) + 0.01;
    const [x, y] = [random() * size.w, random() * size.h];
    return pick([[x, -out], [x, size.h + out], [-out, y], [size.w + out, y]]);
  };
  const pastOf = (id) => {
    const board = onBoard();
    return board.toLayer(pastPoint(board, roundOf(layerNow(id), board).r));
  };
  // What may go off the photo and back: no wash, no words bound to the photo's data, no logo,
  // nor what is in a group.
  const isGrouped = (id) => !!placeIn(history.live.doc, id)?.groups.length;
  const mayGo = (layer) => layer.type !== "overlay" && !layer.tokenSource && !layer.logoRef && !layer.id.startsWith("frame/") && !isGrouped(layer.id);
  const dragTo = (chosen, to, moves = 3) => {
    for (let i = 1; i <= moves; i += 1) {
      const at = { x: chosen.x + ((to.x - chosen.x) * i) / moves, y: chosen.y + ((to.y - chosen.y) * i) / moves };
      applyLayers(history.layers.map((layer) => (layer.id === chosen.id ? { ...layer, ...at } : layer)));
    }
  };

  // What is copied of what is attached to the photo is read again: its node and its pixels.
  const clipNodes = (ids) => {
    const nodes = attachedOf(history.live.doc).filter((node) => ids.has(node.id));
    clip.nodes = new Map(nodes.map((node) => [node.id, node]));
    clip.keys = blobKeysOf(nodes);
    clip.sid = sourceIdOf(history.live.doc);
  };

  // ── The layers panel's, by its rows (doc/layerCommands.js) ──
  const idsOf = (items) => items.map(({ id }) => id);
  const nodeIn = (doc, id) => placeIn(doc, id)?.node;
  // Every row: the artboard, what is on it, what is attached to the photo, in groups there
  // too, a template's elements (not those deleted), hidden ones too.
  const rowIds = () => {
    const { doc } = history.live;
    const frame = frameOf(doc);
    const elements = frame ? idsOf(history.layoutOf(doc).resolved[frame.id] ?? []) : [];
    return [boardOf(doc).id, ...idsOf(treeOf(boardOf(doc).children)), ...idsOf(treeOf(photoOf(doc).children)), ...elements];
  };
  const someOf = (ids) => {
    const chosen = ids.filter(() => random() < 0.25);
    return chosen.length || !ids.length ? chosen : [pick(ids)];
  };
  const shuffled = (ids) => {
    const out = [...ids];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  // What has an order: [parent, ids], the children of the photo, what is on the artboard over
  // it, and what each group has in it.
  const orders = (doc) => [
    [photoOf(doc).id, idsOf(photoOf(doc).children)],
    [boardOf(doc).id, idsOf(boardOf(doc).children).filter((id) => id !== photoOf(doc).id)],
    ...groupsOf(doc).map(({ id, children }) => [id, idsOf(children)]),
  ];
  const overrideOf = (frame, key) => (Object.hasOwn(frame.overrides, key) ? frame.overrides[key] : undefined);
  // A field a row says yes or no of: its node's, or its element's override's.
  const flagged = (command, field) => () => {
    const ids = someOf(rowIds());
    const value = random() < 0.5;
    sides.touched = new Set(ids);
    history.command((doc) => command(doc, ids, value));
    const { doc } = history.live;
    const frame = frameOf(doc);
    for (const id of ids) {
      const kind = kindOf(doc, id);
      const is = ["attached", "placed", "instance", "group"].includes(kind) ? nodeIn(doc, id)[field]
        : kind === "element" && !ids.includes(frame.id) ? overrideOf(frame, id.slice("frame/".length))?.[field] ?? (field === "visible") : value;
      if (is !== value) throw new Error(`${id} is ${field} ${is}, not ${value}`);
    }
  };

  const usual = {
    layers: () => commitLayers(layers.any(history.layers)),
    // Off the photo: all of it in the widest margin, or half past that margin's far edge, or
    // its middle on the photo's edge, or all of it past the artboard's edge.
    dragOut() {
      commit();
      const chosen = pick(history.layers.filter((layer) => isAttached(layer.id) && layer.type !== "overlay"));
      if (!chosen) return;
      const board = onBoard();
      const { box } = board.layout.photo;
      const margin = marginOf(board);
      const roll = random();
      const where = margin && roll < 0.45 ? "middle" : margin && roll < 0.65 ? "edge" : roll < 0.8 ? "past" : "photo";
      const to = {
        middle: () => board.toLayer(margin.middle),
        edge: () => board.toLayer(margin.edge),
        past: () => pastOf(chosen.id),
        photo: () => board.toLayer([box.x + random() * box.w, box.y + box.h]),
      }[where]();
      dragTo(chosen, to);
      commit();
      // Half on the photo, all past the artboard's edge, or what never goes, is the photo's;
      // all off the photo and some of it in a margin is not.
      const round = roundOf(layerNow(chosen.id), board);
      const isPast = where === "past" && isClearOf(round, artboardOf(board.layout));
      const stays = !mayGo(chosen) || where === "photo" || isPast;
      const goes = !stays && where !== "past" && isClearOf(round, box);
      if ((stays || goes) && isAttached(chosen.id) !== stays) {
        throw new Error(`${chosen.id} dragged ${{ middle: "into a margin", edge: "onto a margin's far edge", past: "past the artboard's edge", photo: "onto the photo's edge" }[where]} is ${stays ? "not" : "still"} the photo's`);
      }
      if (goes) moved.dragged += 1;
      if (goes && where === "edge") moved.edges += 1;
      if (isPast && mayGo(chosen)) moved.beyond += 1;
    },
    // Onto the middle of the photo: the photo's again if it came from there while it is open.
    dragIn() {
      commit();
      const chosen = pick(history.layers.filter((layer) => !isAttached(layer.id) && layer.type !== "overlay"));
      if (!chosen) return;
      const board = onBoard();
      const { box } = board.layout.photo;
      dragTo(chosen, board.toLayer([box.x + box.w / 2, box.y + box.h / 2]));
      commit();
      // What came off the photo while it is open goes back, margins or none (2a).
      const mayCome = moved.fromPhoto.has(chosen.id) && mayGo(chosen);
      const comes = mayCome && isWellIn(roundOf(layerNow(chosen.id), board), box);
      if ((comes || !mayCome) && isAttached(chosen.id) !== comes) throw new Error(`${chosen.id} dragged onto the photo is ${comes ? "not " : ""}the photo's`);
      if (comes) moved.dragged += 1;
    },
    // Into a margin and back where it was, in one drag, by way of past the artboard's edge or
    // not: the head's own nodes, in their order. Past the edge it is the photo's on the way.
    outAndBack() {
      commit();
      const chosen = pick(history.layers.filter((layer) => isAttached(layer.id) && mayGo(layer)));
      const into = chosen && marginPoint(onBoard());
      if (!into) return;
      const { children } = photoOf(history.live.doc);
      dragTo(chosen, onBoard().toLayer(into), 2);
      if (!isAttached(chosen.id)) moved.away += 1;
      if (random() < 0.5) {
        dragTo(layerNow(chosen.id), pastOf(chosen.id), 1);
        if (!isAttached(chosen.id)) throw new Error(`${chosen.id} dragged on past the artboard's edge is not the photo's`);
        moved.beyond += 1;
      }
      applyLayers(history.layers.map((layer) => (layer.id === chosen.id ? { ...layer, x: chosen.x, y: chosen.y } : layer)));
      commit();
      const now = photoOf(history.live.doc).children;
      if (now.length !== children.length || now.some((node, i) => node !== children[i])) throw new Error(`${chosen.id} there and back is not the head's own, where it was`);
    },
    // Into a margin, maybe past the artboard's edge in a drag of its own, where it is the
    // artboard's still, and back in a drag of its own: the photo's again, as deep as it was.
    outThenIn() {
      commit();
      const chosen = pick(history.layers.filter((layer) => isAttached(layer.id) && mayGo(layer)));
      const into = chosen && marginPoint(onBoard());
      if (!into) return;
      const deep = pick([0.3, 0.6, 1]);
      commitLayers(history.layers.map((layer) => (layer.id === chosen.id ? { ...layer, zPosition: deep } : layer)));
      const was = layerNow(chosen.id);
      dragTo(was, onBoard().toLayer(into));
      commit();
      if (isAttached(chosen.id)) return;
      if (random() < 0.5) {
        dragTo(layerNow(chosen.id), pastOf(chosen.id));
        commit();
        if (isAttached(chosen.id)) throw new Error(`${chosen.id} of the artboard's, dragged past its edge, is the photo's`);
        moved.beyond += 1;
      }
      const back = onBoard();
      dragTo(layerNow(chosen.id), { x: was.x, y: was.y });
      commit();
      if (!isWellIn(roundOf(layerNow(chosen.id), back), back.layout.photo.box)) return;
      moved.depths += 1;
      const node = attachedOf(history.live.doc).find(({ id }) => id === chosen.id);
      if ((node?.occlusion?.z ?? (node ? 1 : null)) !== deep) throw new Error(`${chosen.id} back on the photo is ${node ? `${node.occlusion?.z ?? 1} deep` : "not on it"}, not ${deep}`);
    },
    coalesced() {
      const given = edits[pick(["sized", "moved", "copiedAndMoved", "typed", "putBehind", "recoloured", "same"])](history.layers);
      const signature = pick(["a", "b"]);
      coalesce(given, signature);
    },
    softened: () => soften(),
    template() {
      const component = pick(TEMPLATES);
      const before = componentOf(history.live.doc)?.def.canvas;
      const { canvas: was } = history.state;
      history.applyTemplate(component, { exif: env.exif.s1 });
      // What the template says, else the user's own, but not what the one before said (N14).
      for (const key of ["aspect", "photo"]) {
        const says = component.def.canvas?.[key];
        const is = was[key] ?? null;
        const ofBefore = before?.[key] !== undefined && valueEquals(before[key] ?? null, is);
        const expected = says !== undefined ? says : ofBefore ? null : is;
        if (!valueEquals(history.state.canvas[key] ?? null, expected ?? null)) throw new Error(`${key} is ${JSON.stringify(history.state.canvas[key])}, not ${JSON.stringify(expected)}`);
      }
      if (valueEquals(frameOf(history.live.doc).overrides, {}) === false) throw new Error("a template put on has changes");
    },
    noTemplate() {
      if (random() > 0.3) return;
      history.removeFrame();
      if (Object.keys(history.live.doc.components).length) throw new Error("a template nothing is of stays in the document");
    },
    camera() {
      const at = history.index;
      history.setMockup(pick([{ id: pick(MOCKUPS).id }, { fit: pick(["fill", "contain"]) }, { rotation: pick([0, 90, "auto"]) }, { layout: pick(["screen", "stack"]) }]), { exif: env.exif.s1 });
      if (!frameOf(history.live.doc)?.params.mockup && history.index > at + 1) throw new Error("a camera without one is a step");
    },
    // Outside the document: never a step.
    surroundings() {
      history.commitCurrent();
      const { index, live: { doc } } = history;
      const version = env.version + 1;
      Object.assign(env, pick([
        () => {
          knowExif(pick(Object.values(EXIF)));
          return null;
        },
        () => { const k = pick([1, 1.07]); return { measure: (...args) => measure(...args) * k }; },
        () => ({ logoImage: pick([logoOfNeed, () => null, (need) => (need.brandId ? { src: "data:mine", naturalWidth: 1200, naturalHeight: 200 } : logoOfNeed(need))]) }),
        () => ({ registry: pick([newEnv().registry, undefined]) }),
        () => ({ profile: { author: pick(["A", "B"]) } }),
      ])(), { version });
      void history.layers;
      commit();
      if (history.index !== index || history.live.doc !== doc) throw new Error("the surroundings are a step");
    },
    boardMoved() {
      const { layers: now } = history;
      const chosen = pick(now.filter((l) => isFrames(l) && l.type !== "overlay"));
      if (!chosen) return;
      for (let i = 1; i < 4; i += 1) applyLayers(now.map((l) => (l.id === chosen.id ? { ...l, x: l.x + 0.01 * i, y: l.y - 0.02 * i } : l)));
      commit();
    },
    boardBack() {
      const { layers: now } = history;
      const chosen = pick(now.filter((l) => isFrames(l) && l.type !== "overlay"));
      if (!chosen) return;
      commit();
      const { index, live: { doc } } = history;
      for (let i = 1; i < 4; i += 1) {
        const [dx, dy] = [random() - 0.5, random() - 0.5];
        applyLayers(history.layers.map((l) => (l.id === chosen.id ? { ...l, x: chosen.x + dx, y: chosen.y + dy } : l)));
      }
      applyLayers(history.layers.map((l) => (l.id === chosen.id ? { ...l, x: chosen.x, y: chosen.y } : l)));
      commit();
      if (history.index !== index || !docEquals(history.live.doc, doc)) throw new Error(`a board layer dragged there and back is a step: ${chosen.id} ${difference(history.live.doc, doc)}`);
    },
    undoRedo() {
      commit();
      const { doc } = history.live;
      if (history.index === 0) return;
      history.undo();
      history.redo();
      if (!docEquals(history.live.doc, doc)) throw new Error("redo gives another document");
    },
    waited: () => history.flushLayerCommit(),
    // Texts, stickers, washes, the user's own on the artboard and a template's elements.
    copied() {
      const ids = new Set(history.layers.filter(() => random() < 0.3).map(({ id }) => id));
      history.copyNodes([...ids]);
      if (!ids.size) return;
      clip.layers = history.layers.filter((layer) => ids.has(layer.id));
      clipNodes(ids);
    },
    pasted() {
      const wasOnBoard = history.copiedOnBoard;
      commitLayers([...history.layers, ...history.copiedLayers.map((layer) => layers.pastedOf(layer, wasOnBoard.has(layer.id)))].slice(-14));
    },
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
    // The crop tool's drags give the document they began on too (useCropTool).
    pan() {
      const by = random();
      const [from, doc] = [history.state, history.live.doc];
      for (let i = 1; i < 4; i += 1) apply({ ...from, crop: { ...from.crop, cx: from.crop.cx + i * 0.01 * by } }, { stash: i === 1, from: doc });
      commit();
    },
    // The crop tool's drag of a side: the state it began with, a copy of it, with a crop
    // of another shape on every move. No state is the live one.
    cropDrag() {
      const [from, doc] = [cloneState(history.state), history.live.doc];
      for (let i = 0; i < 2 + Math.floor(random() * 2); i += 1) {
        apply({ ...from, crop: { ...from.crop, w: 0.2 + random() * 0.8, h: 0.2 + random() * 0.8 } }, { stash: i === 0, from: doc });
      }
      commit();
    },
    // And back to where it began: no step, and the step's own margins.
    cropDragBack() {
      commit();
      const { doc } = history.live;
      const from = cloneState(history.state);
      for (let i = 0; i < 3; i += 1) apply({ ...from, crop: { ...from.crop, w: 0.2 + random() * 0.8, h: 0.2 + random() * 0.8 } }, { stash: i === 0, from: doc });
      apply(cloneState(from), { stash: false, from: doc });
      commit();
      if (doc.artboards[0].size.pad !== history.live.doc.artboards[0].size.pad) throw new Error("a crop dragged there and back has other margins");
    },
    // The box that cannot grow any more: the drag zooms, and the crop is the same.
    zoomingDrag() {
      const by = random();
      const [from, doc] = [history.state, history.live.doc];
      apply(from, { zoom: 1 + by, from: doc });
      apply(from, { zoom: 2 + by, stash: false, from: doc });
      apply({ ...from, crop: { ...from.crop, cx: from.crop.cx - 0.01 * by } }, { zoom: 1.5 + by, stash: false, from: doc });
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
    shown: flagged(setShown, "visible"),
    locked: flagged(setLocked, "locked"),
    renamed() {
      const id = pick(rowIds());
      const name = pick(["", "  Sky ", "Sky", null, "天空"]);
      sides.touched = new Set([id]);
      history.command((doc) => renameNode(doc, id, name));
      const { doc } = history.live;
      const kind = kindOf(doc, id);
      const expected = (name ?? "").trim() || null;
      if (["photo", "attached", "placed", "instance", "group"].includes(kind) && nodeIn(doc, id).name !== expected) throw new Error(`${id} is called ${nodeIn(doc, id).name}`);
    },
    // Dragged in the panel: all of a parent's children, in another order.
    orderedNodes() {
      const { doc } = history.live;
      const [parent, ids] = pick(orders(doc));
      const order = shuffled(ids);
      history.command((now) => orderSiblings(now, parent, order));
      const [, after] = orders(history.live.doc).find(([id]) => id === parent);
      if (!valueEquals(after, order)) throw new Error(`${parent}'s children are ${after}, not ${order}`);
    },
    stepped() {
      const { doc } = history.live;
      const ids = someOf(rowIds());
      history.command((now) => stepSiblings(now, ids, pick([1, -1])));
      const was = new Map(orders(doc));
      orders(history.live.doc).forEach(([parent, after]) => {
        const before = was.get(parent);
        if (!valueEquals([...after].sort(), [...before].sort())) throw new Error(`stepped, ${before} are ${after}`);
        const chosen = (order) => order.filter((id) => ids.includes(id));
        if (!valueEquals(chosen(after), chosen(before))) throw new Error(`stepped, ${chosen(before)} are in another order`);
      });
    },
    // By kind: the template and one of its elements together, either first, too.
    deletedNodes() {
      const { doc } = history.live;
      const frame = frameOf(doc);
      const rows = rowIds();
      const of = (kind) => rows.filter((id) => kindOf(doc, id) === kind);
      const elements = of("element");
      const ids = pick([
        () => someOf(of("attached")),
        () => someOf(of("placed")),
        () => someOf(elements),
        () => (frame ? [frame.id] : []),
        () => (frame && elements.length ? shuffled([frame.id, pick(elements)]) : []),
        () => someOf(rows),
      ])();
      sides.touched = new Set(ids);
      history.command((now) => deleteNodes(now, ids));
      const after = history.live.doc;
      for (const id of ids) {
        const kind = kindOf(doc, id);
        if (["attached", "placed", "group"].includes(kind) && nodeIn(after, id)) throw new Error(`${id} is still there`);
        if (kind === "instance" && frameOf(after)) throw new Error("the template is still there");
        if (kind === "element" && !ids.includes(frame.id) && !frameOf(after).hidden.includes(id.slice("frame/".length))) throw new Error(`${id} is not deleted`);
        if (kind === "photo" && !nodeIn(after, id)) throw new Error("the photo is gone");
      }
    },
    // The panel's Copy: hidden ones too.
    // U2's inspectors: an element as its template has it, a deleted one back too; all of them.
    restoredElement() {
      const { doc } = history.live;
      const frame = frameOf(doc);
      const keys = frame ? elementKeys(componentOf(doc)).filter((key) => !(frame.detached ?? []).includes(key)) : [];
      if (!keys.length) return;
      const key = pick(keys);
      history.command((now) => restoreElement(now, key));
      const after = frameOf(history.live.doc);
      const flags = Object.keys(after.overrides[key] ?? {}).filter((field) => !["visible", "locked"].includes(field));
      if (after.hidden.includes(key) || flags.length) throw new Error(`${key} is not restored: ${flags}`);
    },
    restoredAll() {
      if (!frameOf(history.live.doc)) return;
      history.command(restoreAll);
      const after = frameOf(history.live.doc);
      if (after.hidden.length) throw new Error(`${after.hidden} are still deleted`);
    },
    // The layer inspector's place in front of the subject or behind it.
    occluded() {
      const nodes = attachedOf(history.live.doc);
      if (!nodes.length) return;
      const { id } = pick(nodes);
      const z = pick([1, 1, 0, 0.2, 0.5, 0.8]);
      sides.touched = new Set([id]);
      history.command((doc) => setOcclusion(doc, id, z));
      const node = nodeIn(history.live.doc, id);
      if ((node.occlusion?.z ?? 1) !== z) throw new Error(`${id} is at ${node.occlusion?.z}, not ${z}`);
    },
    copiedNodes() {
      const ids = someOf(rowIds());
      const { doc } = history.live;
      const read = new Set(idsOf(history.layers));
      const { logos } = history.layoutOf(doc);
      const copyable = (id) => {
        const kind = kindOf(doc, id);
        return kind === "attached" || (kind === "element" && read.has(id)) || (kind === "placed" && logos[id] !== null);
      };
      const was = history.copiedLayers;
      history.copyNodes(ids);
      const expected = leafIdsOf(doc, ids).filter(copyable);
      if (!expected.length) {
        if (!valueEquals(idsOf(history.copiedLayers), idsOf(was))) throw new Error("nothing copied, and the clipboard is another");
        return;
      }
      if (!valueEquals(idsOf(history.copiedLayers).sort(), [...expected].sort())) throw new Error(`copied ${idsOf(history.copiedLayers)}, not ${expected}`);
      clip.layers = history.copiedLayers;
      clipNodes(new Set(expected));
    },
  };

  const unusual = {
    remember() {
      stale = { layers: history.layers, state: history.state };
    },
    // Hidden after a tool read the layers, and the tool writes what it read: a node, a group,
    // the template's instance (one of its elements deleted first, at times) or an element.
    staleHidden() {
      const read = history.layers;
      const { doc } = history.live;
      const frame = frameOf(doc);
      const elements = idsOf(read).filter((id) => kindOf(doc, id) === "element");
      const chosen = pick([
        ...idsOf([...treeOf(photoOf(doc).children), ...ownTreeOf(doc)]).filter((id) => isShownIn(doc, id)),
        ...(frame?.visible ? [frame.id] : []),
        ...elements,
      ]);
      if (!chosen) return;
      if (chosen === frame?.id && elements.length && random() < 0.5) history.command((now) => deleteNodes(now, [pick(elements)]));
      sides.touched = new Set([chosen]);
      history.command((now) => setShown(now, [chosen], false));
      // As it is now, of what is hidden: the node, the instance, or the element's change and
      // whether it is deleted.
      const kind = kindOf(history.live.doc, chosen);
      const key = chosen.slice("frame/".length);
      const hiddenOf = (now) => (kind === "instance" ? frameOf(now)
        : kind === "element" ? [frameOf(now)?.overrides[key], frameOf(now)?.hidden.includes(key)] : nodeIn(now, chosen));
      const hidden = hiddenOf(history.live.doc);
      commitLayers(edits[pick(["moved", "sized", "typed", "same", "copied", "added", "deleted", "reordered"])](read));
      const now = hiddenOf(history.live.doc);
      if (!valueEquals(now, hidden)) throw new Error(`${chosen}, hidden, is written: ${difference(now, hidden)}`);
      if (history.layers.some(({ id }) => id === chosen || (kind === "instance" && kindOf(history.live.doc, id) === "element") || placeIn(history.live.doc, id)?.groups.includes(chosen))) throw new Error(`${chosen} is hidden and read`);
      moved.stale += 1;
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
      const frame = history.layers.filter(isFrames);
      history.resetPhotoLayers({ keepFeather: random() < 0.5 });
      const { layers: left } = history;
      if (left.length !== frame.length || left.some((layer, i) => layer !== frame[i])) {
        throw new Error(`other layers are left than the frame's: ${difference(left, frame)}`);
      }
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
        coalesce(given, signature);
      }
      commit();
    },
    carriedInARun() {
      const given = firstMoved(history.layers, 1 + random());
      coalesce(given, "a");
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
    // The artboard section's export size: whatever is asked is kept (it is capped as it is saved).
    exportScaled() {
      const scale = pick([{ mode: "native" }, { mode: "long-edge", px: 2048 }, { mode: "long-edge", px: 4096 }, { mode: "long-edge", px: 1 + Math.floor(random() * 9000) }]);
      history.command((doc) => setExportScale(doc, scale));
      if (!valueEquals(boardOf(history.live.doc).export.scale, scale)) throw new Error(`the export's scale is not ${JSON.stringify(scale)}`);
    },
    // The split tool's (useSplitTool): a ratio, a count, the default region again, each a
    // step; and a region dragged, live and then a step as it is let go. The artboard's shape
    // changed later puts a dragged one back to the default (slices.keepSlices).
    sliceAspect() {
      const aspectKey = pick(["3:4", "1:1", "9:16", "custom"]);
      const custom = aspectKey === "custom" && random() < 0.5 ? { w: 1 + Math.floor(random() * 20), h: 1 + Math.floor(random() * 20) } : null;
      history.command((doc) => setSliceAspect(doc, aspectKey, custom, history.layoutOf(doc)));
    },
    sliceCount: () => history.command((doc) => setSliceCount(doc, pick([null, 2, 3, 5]), history.layoutOf(doc))),
    sliceReset: () => history.command((doc) => resetSliceRegion(doc)),
    sliceDragged() {
      const x = random() * 0.3;
      const y = random() * 0.3;
      for (const by of [0.1, 0.2, 0.3]) history.applyDoc((doc) => setSliceRegion(doc, { x, y, w: 0.3 + by * random(), h: 0.4 + by * random() }));
      commit();
    },
  };

  const rare = {
    carried: () => carryTo(),
    // The artboard section's landscape and portrait, of an artboard that hugs its photo.
    turnedArtboard() {
      const { doc } = history.live;
      if (boardOf(doc).size.mode !== "hug" || !resolveArtboard(doc, env).photo) return;
      history.command((now) => rotateArtboard(now, resolveArtboard(now, env)));
    },
    // An element made one's own, where it is (detachElement); one of no picture or a wash is not.
    detached() {
      const { doc } = history.live;
      const frame = frameOf(doc);
      if (!frame) return;
      const layout = resolveArtboard(doc, env);
      // Not a text on the photo bound to its data: the tools read one attached to the photo
      // with the words it has stored, the layout with the EXIF there is now, which a late
      // EXIF makes others. Today's, as of photo info added on the photo; for its own fix.
      const isBoundOnPhoto = (part) => !part.place && part.type === "text" && !!part.bind;
      const keys = (layout.resolved[frame.id] ?? []).filter((part) => !isBoundOnPhoto(part) && detachableOf(doc, layout, part.element).ok).map(({ element }) => element);
      if (!keys.length) return;
      const key = pick(keys);
      let id;
      do {
        id = `detached-${(sides.detachedIds += 1)}`;
      } while (isTaken(doc, id));
      sides.touched = new Set([`${frame.id}/${key}`]);
      history.command((now) => detachElement(now, key, { env, seen: layOutColoured(now, env), id, blobs: history.blobs }));
      const { doc: after } = history.live;
      if (!frameOf(after).detached.includes(key) || !isTaken(after, id)) throw new Error(`${key} is not detached as ${id}`);
    },
    rendition() {
      const s1 = pick(RENDITIONS);
      if (random() < 0.7) carryTo(s1);
      showRendition(s1);
    },
    burst() {
      for (let i = 0; i < 8; i += 1) record({ ...history.state, crop: { cx: 0.4 + random() * 0.2, cy: 0.5, w: 0.3, h: 0.3 } });
    },
    open() {
      const base = { ...BASE_STATE };
      photo.s1 = S1;
      sides.files = new Map([[ORIGINAL, null]]);
      history.end();
      moved.fromPhoto.clear();
      clip.nodes = null;
      clip.keys = new Set();
      history.setPhoto({ ...photo, slices: initialSlices({ aspectKey: pick(["3:4", "1:1"]) }) });
      history.setBaseline(base);
      history.record(base);
      if (random() < 0.9) commitLayers(layers.first());
      stale ??= { layers: history.layers, state: history.state };
    },
  };

  // What makes groups: some of one side in one, a group's own put in its place, and one with
  // nothing in it, as an edit that was saved can have.
  let count = 0;
  const newId = () => {
    count += 1;
    return `group-${count}`;
  };
  const newGroup = () => createGroup({ id: newId(), name: pick([null, "Sky"]), opacity: pick([100, 100, 40, 0]), visible: random() < 0.9, locked: random() < 0.1 });
  const ofGroups = {
    grouped() {
      const { doc } = history.live;
      const [, ids] = pick(orders(doc));
      const chosen = ids.filter((id) => ["attached", "placed", "group"].includes(kindOf(doc, id)) && groupDepthOf(nodeIn(doc, id)) < 3 && random() < 0.5);
      if (!chosen.length) return;
      const group = newGroup();
      history.command((now) => gathered(now, chosen, group));
      const made = nodeIn(history.live.doc, group.id);
      if (!valueEquals(idsOf(made.children), chosen)) throw new Error(`${group.id} has ${idsOf(made.children)}, not ${chosen}`);
      if (placeIn(history.live.doc, group.id).side === "photo") moved.groupedOnPhoto += 1;
      else moved.groupedOnBoard += 1;
      if (made.children.some(isGroup)) moved.nested += 1;
    },
    ungrouped() {
      const { doc } = history.live;
      const group = pick(groupsOf(doc));
      if (!group || random() < 0.5) return;
      const { parent } = placeIn(doc, group.id);
      history.command((now) => withChildren(now, parent.id, childrenOf(now, parent.id).flatMap((node) => (node.id === group.id ? group.children : [node]))));
    },
    groupEmpty() {
      if (random() < 0.7) return;
      const { doc } = history.live;
      const [parent] = pick(orders(doc));
      const group = newGroup();
      history.command((now) => withChildren(now, parent, [...childrenOf(now, parent), group]));
    },
    // Copied, with groups or not, and pasted as the Text tool does it: what it was grouped as,
    // but for the groups that are empty.
    pastedGrouped() {
      usual.copiedNodes();
      const { doc } = history.live;
      if (history.layers.length > 14) return;
      const pasted = history.copiedLayers.map((layer) => layers.pastedOf(layer, history.copiedOnBoard.has(layer.id)));
      const { regroup, top } = regroupOf(history.copiedTrees, idsOf(pasted), newId);
      const given = [...history.layers, ...pasted];
      history.commitLayers(given, { ...layers.written(given), regroup });
      const now = history.live.doc;
      const asTree = (tree) => (tree.group ? { ...tree.group, children: tree.children.map(asTree) } : { visible: tree.visible, locked: tree.locked });
      const nodeTree = (node) => (isGroup(node)
        ? { name: node.name, opacity: node.opacity, visible: node.visible, locked: node.locked, children: node.children.map(nodeTree) }
        : { visible: node.visible, locked: node.locked });
      const found = difference(top.map((id) => nodeTree(nodeIn(now, id))), history.copiedTrees.map((tree) => ({ ...asTree(tree), visible: true, locked: false })));
      if (found) throw new Error(`pasted, it is grouped in another way: ${found}`);
      const made = new Set(idsOf(pasted));
      for (const { id } of [...attachedOf(now), ...ownOf(now)]) if (!made.has(id) && !valueEquals(placeIn(now, id).groups, placeIn(doc, id).groups)) throw new Error(`${id} is in another group`);
      moved.pasted += regroup.length;
    },
  };

  // What the photo is drawn from: a repaint that has come, a version with what was on it, and
  // back to those there are.
  const newPicture = (s1Aspect) => {
    const sid = history.newSid();
    if (sides.files.has(sid)) throw new Error(`${sid} is another picture's name`);
    sides.files.set(sid, `/made/${sid}.png`);
    knowExif(env.exif[ORIGINAL]);
    return { sid, source: { assetId: null, path: sides.files.get(sid), s1Aspect }, via: pick(["repaint", "flatten"]), at: "2026-12-23T09:00:00.000Z", job: null };
  };
  const anotherSid = () => pick(sourceRowsOf(history.live.doc).filter(({ inUse }) => !inUse))?.sid;
  // Whether the crop is all in the photo: those here are at random. And as it is on another.
  const isInside = (doc) => {
    const { geometry } = photoOf(doc);
    const { w, h } = readSize(doc, photo);
    const s2 = d4Dims(geometry.orient, w, h);
    return cropFits(geometry, s2, 1e-9 * Math.min(s2.w, s2.h));
  };
  const change = (make) => {
    history.changeSource(make);
    if (!docEquals(history.live.doc, history.steps[history.index].doc)) throw new Error("another picture that is no step");
  };
  const take = (picture) => {
    change((doc) => takeSource(doc, picture));
    if (sourceIdOf(history.live.doc) !== picture.sid) throw new Error(`${picture.sid} is not taken`);
  };
  const ofPictures = {
    tookPicture: () => take(newPicture(pick(PICTURES))),
    // Taken, undone and another one taken: that is another picture's name.
    tookAnother() {
      commit(); // what the undo is to come back to
      ofPictures.tookPicture();
      history.undo();
      ofPictures.tookPicture();
    },
    // One that came too late to be used: it is only there to be.
    addedPicture() {
      const picture = newPicture(pick(PICTURES));
      const { layers: read, state } = history;
      commit();
      change((doc) => addSource(doc, picture));
      if (history.state !== state || (boardOf(history.live.doc).children.length === 1 && history.layers !== read)) throw new Error("a picture that is not used is another edit");
    },
    usedPicture() {
      const { sid } = pick(sourceRowsOf(history.live.doc));
      change((doc) => switchSource(doc, sid));
      if (sourceIdOf(history.live.doc) !== sid) throw new Error(`${sid} is not used`);
    },
    // Its file is another by now, of another shape.
    usedReplaced() {
      const sid = anotherSid();
      if (!sid) return;
      const w = 1200 * pick(PICTURES);
      clip.nodes = null;
      change((doc) => switchSource(doc, sid, { size: { w, h: 1200 } }));
      if (sid !== ORIGINAL && Math.abs(sourceEntry(history.live.doc).s1Aspect / (w / 1200) - 1) > 0.00501) throw new Error(`${sid} has the shape it had`);
    },
    // Another picture and home again: every number that is there. (A box that was all of a
    // picture, held inside another, is none that is all of one any more.)
    pictureAndBack() {
      commit();
      const { doc } = history.live;
      const [own, other] = [sourceIdOf(doc), anotherSid()];
      if (!other) return;
      change((now) => switchSource(now, other));
      const there = history.live.doc;
      change((now) => switchSource(now, own));
      if (isWholeCrop(photoOf(doc).geometry.crop) !== isWholeCrop(photoOf(there).geometry.crop)) return;
      const [was, is] = [doc, history.live.doc].map(photoOf);
      const nodes = difference(is.children, was.children);
      if (nodes) throw new Error(`on ${other} and back on ${own}, what is attached is elsewhere: ${nodes}`);
      const crop = own === ORIGINAL && isInside(doc) && difference(is.geometry, was.geometry);
      if (crop) throw new Error(`on ${other} and back, the crop is another: ${crop}`);
      moved.home += 1;
    },
    // What EditorOverlay does once the new picture is shown, and an undo and a redo after it.
    // (The photo's own rendition is the one there was: a picture made of it is none.)
    pictureUndone() {
      commit();
      // The same edit as the step, as another object: an undo gives the step's.
      if (history.live.doc !== history.steps[history.index].doc) return;
      const picture = newPicture(pick(PICTURES));
      const seen = () => [history.live.doc, history.state, history.layers, history.layoutOf(history.live.doc)];
      // On one basis after another of the same picture (this crop is at random, and is held
      // inside) the layers are read anew, as after any crop: then only what they say is the same.
      const { transition } = history.live;
      const expectSeen = (were, when) => seen().forEach((part, i) => {
        const isSame = part === were[i] || (i === 2 && isShared && valueEquals(part, were[i]));
        if (!isSame) throw new Error(`${when}, the ${["document", "state", "layers", "layout"][i]} is another`);
      });
      const before = seen();
      const { index } = history;
      take(picture);
      history.setPhoto({ s1: photo.s1, source: { path: sides.files.get(ORIGINAL) } });
      const after = seen();
      const isShared = history.live.transition === transition;
      if (history.index !== Math.min(index + 1, 79)) throw new Error("a picture taken is not one step");
      history.undo();
      expectSeen(before, "undone");
      history.redo();
      expectSeen(after, "done again");
    },
  };
  return { usual, unusual, rare, ofGroups, ofPictures };
}

// What leaves what is attached to the photo alone, whichever way up it is, and what leaves
// the tools the same array of layers, and the same state.
const SLICE_OPS = ["sliceAspect", "sliceCount", "sliceReset", "sliceDragged"];
const PICTURE_OPS = ["tookPicture", "tookAnother", "addedPicture", "usedPicture", "usedReplaced", "pictureAndBack", "pictureUndone"];
const SAME_NODES = new Set([
  "geometry", "turnedByCommand", "ruler", "rulerBack", "pan", "cropDrag", "cropDragBack", "zoomingDrag", "reset", "staleState", "burst",
  "restoredElement", "restoredAll", "exportScaled", "turnedArtboard", ...SLICE_OPS,
]);
const SAME_LAYERS = new Set(["state", "liveState", "wheel", "commit", "unsaid", ...SLICE_OPS, "softened", "softenedAndBack", "copied", "copiedNodes"]);
const SAME_STATE = new Set([
  "softened", "softenedAndBack", "photoLayersReset", "drag", "dragBack", "waited", "layers", "coalesced", "twoRuns", "staleLayers", "staleLive",
  "clearedAndBack", "behindAndBack", "copied", "pasted", "copiedNodes", ...SLICE_OPS,
]);
// What leaves one's own on the artboard alone, and what is changed of the template.
const SAME_OWN = new Set([
  "template", "noTemplate", "camera", "surroundings", "geometry", "turnedByCommand", "ruler", "rulerBack", "pan", "cropDrag", "cropDragBack", "zoomingDrag",
  "reset", "burst", "state", "liveState", "softened", "restoredElement", "restoredAll", "occluded", "exportScaled", "turnedArtboard", ...SLICE_OPS, ...PICTURE_OPS,
]);
const SAME_CHANGES = new Set([
  "camera", "surroundings", "geometry", "turnedByCommand", "ruler", "rulerBack", "pan", "cropDrag", "cropDragBack", "zoomingDrag", "reset", "burst",
  "state", "liveState", "softened", "occluded", "exportScaled", "turnedArtboard", ...SLICE_OPS, ...PICTURE_OPS,
]);
// What changes the photo's geometry and nothing else, or the picture it is drawn from: a
// frame around a camera has as many of its units of margin after it (9.2 #2). And what
// carries the crop over to another rendition, which cuts the same of the picture: the very
// margins there were.
const UNITS_KEPT = new Set(["geometry", "turnedByCommand", "ruler", "rulerBack", "pan", "cropDrag", "cropDragBack", "zoomingDrag", "burst", "reset", ...PICTURE_OPS]);
const PAD_KEPT = new Set(["carried", "rendition"]);
// What is no step, where nothing was waiting to be one.
const NO_STEP = new Set([
  "dragBack", "outAndBack", "rulerBack", "cropDragBack", "clearedAndBack", "behindAndBack", "softenedAndBack", "movedAndBackAtAnAngle", "clearedAndBackTurned", "unsaid",
  "commit", "waited", "wheel", "copied", "copiedNodes", "carried", "rendition",
]);

// What takes nothing off the photo and puts nothing onto it: no layer is written, and a
// crop, a turn or other margins are not a move.
const NEVER_MOVES = new Set([
  ...SAME_NODES, ...SAME_LAYERS, "template", "noTemplate", "camera", "surroundings", "carried", "rendition", "waited",
  "shown", "locked", "renamed", "orderedNodes", "stepped", "deletedNodes", "occluded", "detached", ...PICTURE_OPS,
]);
// What a hidden node, of the photo's or on the artboard, is there after (it is not drawn, and
// no write of the layers sees it): all but going back and forth in the steps, the text
// panel's Reset, a photo opened, and what the panel does to those it names (`touched`).
// What it is: all but those, and a crop carried over to another rendition or picture.
const LOSES_HIDDEN = new Set(["ungrouped", "undo", "redo", "undoRedo", "dragUndone", "ratioUndone", "zoomedPanUndone", "zoomedOnTheWay", "photoLayersReset", "open"]);
const TOUCHES = new Set(["shown", "locked", "renamed", "deletedNodes", "occluded", "detached"]);
// What puts another template on, takes it away or changes its camera: the template's and
// its elements' hidden ones go with it.
const CHANGES_FRAME = new Set(["template", "noTemplate", "camera"]);
// Restored, an element hidden by its own eye stays hidden, with nothing else changed of it.
const ALTERS_HIDDEN = new Set([...LOSES_HIDDEN, "carried", "rendition", "softenedInARun", "carriedInARun", "restoredElement", "restoredAll", ...PICTURE_OPS]);

// ── What holds of a history, whatever was done to it ─────────────────────────

// Texts, stickers and handwriting go between the photo and the artboard; words bound to
// the photo's data, logos and washes never do.
const mayMove = (node) => ["text", "image"].includes(node.type) && !node.bind && !["brand-logo", "personal-logo"].includes(node.source?.kind);

// What a write took off the photo, or put onto it (docs/edit-document.md, 13.3 item 8): a
// node of the artboard's is the photo's only if a write took it off the photo while it is
// open (`moved.fromPhoto`). Whose a layer is goes by the step the drag began on (`head`):
// one the photo has there goes off it into a margin only, none of it on the photo and some
// of it on the artboard, and else is the photo's, also on the way back where it was; one
// the artboard has there comes onto the photo only all of it.
// @param drawn  (id) → the layer as the live document draws it, roughly; null where that is not known
function expectMoves(was, now, moved, report, fail, { head, drawn }) {
  const of = (doc) => [attachedOf(doc), ownOf(doc)].map((nodes) => new Map(nodes.map((node) => [node.id, node])));
  const [[wasOn, wasOff], [nowOn, nowOff]] = [of(was), of(now)];
  const [headsOn, headsOff] = head ? of(head) : [new Map(), new Map()];
  for (const [id, node] of wasOn) {
    if (!nowOff.has(id)) continue;
    if (!mayMove(node)) fail(`${id} went off the photo, which a ${node.type} like it never does`);
    if (nowOff.get(id).autoColor) fail(`${id} came off the photo and takes the ground's colour`);
    const at = !headsOff.has(id) && drawn(id);
    if (at && isClearOf(at, at.artboard)) fail(`${id} went off the photo all past the artboard's edge, in no margin`);
    if (at && isMiddleIn(at, at.photo)) fail(`${id} went off the photo with its middle on it`);
    moved.fromPhoto.add(id);
    report.off += 1;
  }
  for (const [id, node] of wasOff) {
    if (!nowOn.has(id)) continue;
    if (!moved.fromPhoto.has(id)) fail(`${id} came onto the photo, which no drag took it off`);
    if (!mayMove(node)) fail(`${id} came onto the photo, which a ${node.type} like it never does`);
    const at = drawn(id);
    if (at && !headsOn.has(id) && isMiddleOff(at, at.photo)) fail(`${id} came onto the photo with its middle off it`);
    // Where the head has it, it is the head's; elsewhere all off the photo with its middle
    // on the artboard, it is in a margin.
    const heads = headsOn.get(id)?.anchor;
    const isHeads = !!heads && Math.hypot(heads.u - nowOn.get(id).anchor?.u, heads.v - nowOn.get(id).anchor?.v) < 1e-6;
    if (at && heads && !isHeads && isClearOf(at, at.photo) && isMiddleIn(at, at.artboard)) fail(`${id} came back onto the photo from a margin`);
    report.on += 1;
  }
}

// What is on the artboard is in front.
function expectParents(name, was, now, fail) {
  for (const node of ownOf(now)) {
    if (node.occlusion) fail(`${node.id} is behind the subject on the artboard`);
  }
  if (!NEVER_MOVES.has(name)) return;
  const attached = (doc) => new Set(attachedOf(doc).map(({ id }) => id));
  const [before, after] = [attached(was), attached(now)];
  for (const node of [...ownOf(was), ...ownOf(now)]) {
    if (before.has(node.id) || after.has(node.id)) fail(`${name} took ${node.id} between the photo and the artboard`);
  }
}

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

// Where two values differ first by more than the last digits, or null.
function farApart(actual, expected, path = "") {
  if (typeof actual === "number" && typeof expected === "number") {
    return Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)) ? null : `${path}: ${actual}, expected ${expected}`;
  }
  if (actual && expected && typeof actual === "object" && typeof expected === "object") {
    for (const key of Object.keys({ ...actual, ...expected })) {
      const found = farApart(actual[key], expected[key], `${path}.${key}`);
      if (found) return found;
    }
    return null;
  }
  return valueEquals(actual, expected) ? null : `${path}: ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`;
}

// The document with what is in its groups in their place, hidden with them.
function ungrouped(doc) {
  const out = (nodes) => nodes.flatMap((node) => {
    if (!isGroup(node)) return node.id === photoOf(doc).id ? [{ ...node, children: out(node.children) }] : [node];
    return out(node.children).map((child) => (node.visible ? child : { ...child, visible: false }));
  });
  return groupsOf(doc).length ? { ...doc, artboards: [{ ...boardOf(doc), children: out(boardOf(doc).children) }] } : doc;
}

/** @param {object} report  furthest, blobs: the most there was of it, kept up to date */
function expectSound({ history, photo, clip, env, files }, report, fail) {
  const same = (what, actual, expected) => {
    const found = difference(actual, expected);
    if (found) fail(`${what}${found}`);
  };
  const { live, layers, state } = history;
  if (history.layers !== layers || history.state !== state) fail("read twice, it is another object");
  if (state.flipY) fail("an orientation written in two ways");

  // The boxes are at random, so of a photo at an angle some are not all in it.
  const wrong = validateDoc(live.doc).filter(({ code }) => code !== "crop-fits");
  same("sound", [...wrong, ...history.problems.filter(({ code }) => code !== "crop-fits")], []);

  // As the whole conversion has it, the numbers of layers to their last digits. Of what is in
  // a group, as it would be out of it.
  const flat = ungrouped(live.doc);
  const layout = layOutColoured(flat, env);
  const s1 = readSize(live.doc, photo);
  const whole = legacyFromDoc(flat, { s1, blobs: history.blobs, layout });
  same("order", layers.map(({ id }) => id), whole.layers.map(({ id }) => id));
  const attached = new Set(attachedOf(live.doc).map(({ id }) => id));
  layers.forEach((layer, i) => {
    for (const key of ["type", "text", "fillColor", "shadowColor", "stickerPath", "logoRef", "tokenSource"]) {
      if (!valueEquals(layer[key], whole.layers[i][key])) fail(`${layer.id} ${key} ${JSON.stringify(layer[key])}, laid out anew ${JSON.stringify(whole.layers[i][key])}`);
    }
    // Whose it is: the editor's layer says nothing of it, it is where its node is, and
    // the v1 conversion says the same.
    if (["fromPreset", "presetId", "presetKey"].some((key) => key in layer)) fail(`${layer.id} says whose it is`);
    const { fromPreset, presetKey } = whole.layers[i];
    const key = layer.id.startsWith("frame/") ? layer.id.slice("frame/".length) : undefined;
    if (!!fromPreset !== !attached.has(layer.id) || presetKey !== key) fail(`${layer.id} is the frame's ${!attached.has(layer.id)}, converted ${fromPreset} ${presetKey}`);
  });
  // What a tool gave is read as it was given; read anew it is that but for the last digits.
  const anew = createTransition({ s1, blobs: history.blobs, env: () => env });
  const far = farApart(anew.layers(live.doc), layers);
  if (far) fail(`read anew${far}`);
  // An artboard around a camera is around one.
  const frame = frameOf(live.doc);
  if (frame && live.doc.artboards[0].size.target === frame.id && !frame.params.mockup) fail("an artboard around a camera that is none");
  same("converted state", { ...whole.state, canvas: { ...whole.state.canvas, scrim: null } }, { ...state, canvas: { ...state.canvas, scrim: null } });
  // A layer behind the subject, hidden or not, has the mask (commands.hasLayerBehind).
  const needsMask = attachedOf(live.doc).some(({ occlusion }) => occlusion?.mask === "depth") || history.feather !== DEFAULT_FEATHER;
  same("mask", photoOf(live.doc).masks, needsMask ? [{ id: "depth", kind: "depth", v: 1, feather: history.feather, model: null }] : []);
  layers.forEach((layer) => {
    const other = whole.layers.find(({ id }) => id === layer.id);
    for (const key of Object.keys(layer)) {
      if (typeof layer[key] === "number" && typeof other[key] === "number" && Number.isNaN(layer[key] - other[key])) fail(`NaN ${key} ${layer[key]} ${other[key]} ${JSON.stringify(layer)}`);
      if (typeof layer[key] === "number" && typeof other[key] === "number") report.furthest = Math.max(report.furthest, Math.abs(layer[key] - other[key]));
    }
  });

  // Every step has the photo there is, and each of the pictures made of it by the name it
  // was given: a name is one file's, whatever was undone since.
  for (const { doc } of [live, ...history.steps, history.baseline, history.untouched]) {
    const named = [ORIGINAL, ...photoOf(doc).sourceVersions.map(({ source }) => source.sid)];
    same("the pictures there are", Object.keys(doc.sources), named);
    if (doc.sources[ORIGINAL].s1Aspect !== photo.s1.w / photo.s1.h) fail("a step on a photo of another shape");
    for (const sid of named) if (doc.sources[sid].path !== files.get(sid)) fail(`${sid} is ${doc.sources[sid].path}, not ${files.get(sid)}`);
  }

  // A copy is what it was. On the picture of the photo it was copied on it is where its node
  // is, as long as that is the same one, hidden or not.
  const { copiedLayers } = history;
  same("copied", copiedLayers.map(({ id }) => id), clip.layers.map(({ id }) => id));
  for (const node of attachedOf(live.doc)) {
    if (clip.nodes?.get(node.id) !== node || clip.sid !== sourceIdOf(live.doc)) continue;
    same(`copy of ${node.id}`, copiedLayers.find(({ id }) => id === node.id), live.transition.read(live.doc, node));
  }

  // Every key has its pixels, and little is kept that no document or copy has.
  const keys = new Set([live, ...history.steps].flatMap(({ doc }) => [...blobKeysOf(doc.artboards[0].children)]));
  if ([...keys].some((key) => !history.blobs.get(key))) fail("pixels that are gone");
  const copiedKeys = [...clip.keys].filter((key) => !keys.has(key));
  if (copiedKeys.some((key) => clip.nodes && !history.blobs.get(key))) fail("pixels of a copy that are gone");
  if (history.blobs.size() > keys.size + copiedKeys.length + 1) fail(`${history.blobs.size()} blobs kept of ${keys.size} and ${copiedKeys.length} copied`);
  report.blobs = Math.max(report.blobs, keys.size);
}

// What is hidden of the photo's and on the artboard, by itself or in a group that is, the
// template's instance, and its elements hidden by their changes: id → { where, node } (an
// element's: its change). A group is what it says of itself: what is in it is there too.
function hiddenIn(doc) {
  const of = (where, nodes) => nodes.filter(({ id }) => !isShownIn(doc, id)).map((node) => [node.id, { where, node: isGroup(node) ? { ...node, children: null } : node }]);
  const frame = frameOf(doc);
  const changes = Object.entries(frame?.overrides ?? {}).filter(([, change]) => change.visible === false);
  return new Map([
    ...of("photo", treeOf(photoOf(doc).children)), ...of("board", ownTreeOf(doc)), ...of("frame", frame ? [frame] : []),
    ...changes.map(([key, change]) => [`${frame.id}/${key}`, { where: "element", node: change }]),
  ]);
}

// These, with all that is in the groups of them, and the groups they are in, which go with the
// last of them.
const withTheirs = (ids, doc) => new Set([...ids].flatMap((id) => {
  const { node, groups } = placeIn(doc, id) ?? { groups: [] };
  return [id, ...groups, ...(node && isGroup(node) ? treeOf(node.children).map((own) => own.id) : [])];
}));

// Hidden, a node stays where it is (`same`: and as it is) but where it was named, or, of
// the template and its elements, where the template was (`frames`: it was not, a command of
// the frame's put another on, took it away or changed its camera).
function expectHidden(hidden, now, { exempt, same, frames = true }, fail) {
  const frame = frameOf(now);
  const there = {
    photo: treeOf(photoOf(now).children), board: ownTreeOf(now), frame: frame ? [frame] : [],
    element: Object.entries(frame?.overrides ?? {}).map(([key, change]) => ({ ...change, id: `${frame.id}/${key}` })),
  };
  for (const [id, { where, node }] of hidden) {
    if (exempt.has(id)) continue;
    // The template's id, of it or of one of its elements.
    const of = where === "frame" ? id : where === "element" ? id.slice(0, id.indexOf("/")) : null;
    if (of && (!frames || exempt.has(of) || (where === "frame" && [...exempt].some((touched) => touched.startsWith(`${of}/`))))) continue;
    const found = there[where].find((other) => other.id === id);
    if (!found) fail(`${id}, hidden, is gone`);
    if (where === "element" ? found.visible !== false : isShownIn(now, id)) fail(`${id}, hidden, is shown`);
    const as = where === "element" ? (({ id: _id, ...change }) => change)(found) : isGroup(found) ? { ...found, children: null } : found;
    if (same && !valueEquals(as, node)) fail(`${id}, hidden, is another: ${difference(as, node)}`);
  }
}

// ── What is in groups ────────────────────────────────────────────────────────

// What takes groups apart or brings others: back and forth in the steps, the text panel's
// Reset, a photo opened, and what is done to the groups themselves.
const MAKES_GROUPS = new Set([...LOSES_HIDDEN, "grouped", "ungrouped", "groupEmpty", "pastedGrouped"]);
const ORDERS = new Set(["orderedNodes", "stepped"]);
const NAMES = new Set(["shown", "locked", "renamed", "staleHidden"]);

// Whatever was done, a group is where it was with what was in it, in its order, but for what
// is no more; it goes with the last of that, and one that had nothing in it stays. What it
// says of itself is the panel's to change (`touched`).
function expectGroups(name, was, now, touched, fail) {
  const ids = (nodes) => nodes.map(({ id }) => id);
  for (const group of groupsOf(was)) {
    const left = ids(group.children).filter((id) => placeIn(now, id));
    const place = placeIn(now, group.id);
    const isDeleted = name === "deletedNodes" && [group.id, ...placeIn(was, group.id).groups].some((id) => touched.has(id));
    if (isDeleted || (group.children.length && !left.length)) {
      if (place) fail(`${group.id} is still there`);
      continue;
    }
    if (!place) fail(`${group.id} is gone, with ${left} there`);
    if (place.parent.id !== placeIn(was, group.id).parent.id) fail(`${group.id} is in ${place.parent.id}`);
    const now_ = ids(place.node.children);
    if (!valueEquals(ORDERS.has(name) ? [...now_].sort() : now_, ORDERS.has(name) ? [...left].sort() : left)) fail(`${group.id} has ${now_} in it, not ${left}`);
    if (NAMES.has(name) && touched.has(group.id)) continue;
    const found = difference({ ...place.node, children: null }, { ...group, children: null });
    if (found) fail(`${group.id} is another: ${found}`);
  }
  const known = new Set(ids(groupsOf(was)));
  for (const { id } of groupsOf(now)) if (!known.has(id)) fail(`${id} is new`);
}

// What a write of `given` leaves of the order on a side: what it read as it is given, and
// all of it, with what it did not read (groups, what is hidden, the template), as it was
// where it is given as it was. What changed sides is where the head had it. `seen`: the ids
// there were to read, which a logo has none of while the photo's camera has no such one: a
// tool can give it as it read it with another camera.
function expectOrders(was, given, now, seen, fail) {
  const read = given.map(({ id }) => id);
  for (const parentOf of [photoOf, boardOf]) {
    const [before, after] = [was, now].map((doc) => parentOf(doc).children.map(({ id }) => id));
    const kept = (order) => order.filter((id) => before.includes(id) && after.includes(id));
    const isRead = (id) => read.includes(id) && seen.has(id);
    const [a, b] = [kept(before), kept(after)];
    const [readBefore, readAfter] = [a, b].map((order) => order.filter(isRead));
    const asGiven = read.filter((id) => readAfter.includes(id));
    if (!valueEquals(readAfter, asGiven)) fail(`given as ${asGiven}, they are ${readAfter}`);
    if (valueEquals(asGiven, readBefore) && !valueEquals(b, a)) fail(`given in the order there was, ${a} are ${b}`);
  }
}

// The layers as they were read, written again, are the document itself, and so are copies.
function expectEmptyWrite({ history }, fail) {
  const { live: { doc, transition }, layers } = history;
  const head = history.steps[history.index]?.doc ?? null;
  for (const given of [layers, layers.map((layer) => ({ ...layer }))]) {
    if (transition.writeLayers(doc, given, head) !== doc) fail(`what was read, written, is another document: ${difference(transition.writeLayers(doc, given, head), doc)}`);
  }
}

// The margins of a frame around a camera, from `was` to `now`, by what `name` is.
function expectCameraMargins(name, was, now, fail) {
  const frame = frameOf(was);
  if (!frame?.params.mockup || frameOf(now) !== frame || now.components !== was.components) return;
  const [before, after] = [was, now].map((doc) => doc.artboards[0].size.pad);
  if (PAD_KEPT.has(name) && !valueEquals(after, before)) fail(`other margins over another rendition: ${difference(after, before)}`);
  if (!UNITS_KEPT.has(name)) return;
  const [unitWas, unitNow] = [was, now].map((doc) => unitOf(doc, componentOf(doc), frame.params.mockup));
  for (const edge of ["top", "right", "bottom", "left"]) {
    const [a, b] = [before[edge] / unitWas, after[edge] / unitNow];
    if (Math.abs(a - b) > 1e-9 * Math.max(1, a)) fail(`the ${edge} margin is ${b} of the camera's units, not ${a}`);
  }
}

// ── One long edit ────────────────────────────────────────────────────────────

/** How many operations there are in one. */
export const STEPS = 200;

/** What the edits of a run came to, for a run to see that it did what it is for. */
export const newReport = () => ({
  steps: 0, atCap: 0, furthest: 0, blobs: 0, done: new Set(), off: 0, on: 0, dragged: 0, away: 0, depths: 0, edges: 0, beyond: 0, hidden: 0, stale: 0,
  regionsBack: 0, groupedOnPhoto: 0, groupedOnBoard: 0, nested: 0, pasted: 0, home: 0,
});

// What goes back and forth in the steps, sets the slices, or makes the steps anew: the
// slices after it are none of the rule's.
const SLICES_FREE = new Set([...LOSES_HIDDEN, ...SLICE_OPS, "carried", "carriedInARun", "rendition"]);

/**
 * The 0.5% rule worked out beside the history (slices.keepSlices). What sets no slices
 * leaves the very slices there were, or, in the one step it makes, those the rule gives of
 * the step before and the document as it was made (with the slices there were).
 * @param {object} before  doc: the live document before it; head, index, length: the steps'
 */
function expectSlices(name, before, { history }, report, fail) {
  if (SLICES_FREE.has(name)) return;
  const [was, now] = [before.doc, history.live.doc].map((one) => boardOf(one).slices);
  const head = history.steps[history.index].doc;
  if (head === before.head && history.index === before.index && history.steps.length === before.length) {
    if (now !== was) fail("the slices are others, with no step made");
    return;
  }
  const pushedOnce = (history.index === before.index + 1 && history.steps[before.index].doc === before.head)
    || (history.index === before.index && history.steps.length === before.length && history.steps[history.index - 1]?.doc === before.head);
  if (!pushedOnce) return;
  // Of the step made (what is live may have been changed after it, the slices not).
  const made = boardOf(head).slices;
  const expected = boardOf(keepSlices(before.head, patchBoard(head, { slices: was }), history.layoutOf)).slices;
  if (expected === was ? made !== was : !valueEquals(made, expected)) fail(`the slices ${JSON.stringify(made)}, by the rule ${JSON.stringify(expected)}`);
  if (now !== made) fail("the slices live are not the step's");
  if (expected !== was) report.regionsBack += 1;
}

// Whose groups are not there again: all the layers taken away and given back are no more in
// one (writeLayers).
const NOT_WITH_GROUPS = ["clearedAndBack", "clearedAndBackTurned"];

/**
 * @param {{ groups: boolean, pictures: boolean }} options  whether some of the operations make
 *   groups, on the photo and on the artboard (`ofGroups`), and whether some draw the photo
 *   from pictures made of it (`ofPictures`). Without, an edit has none, and is the same one
 *   of the same seed whatever those are
 * @returns {object} its sides (operations), the names of all operations as `ops`, and `fail`
 */
export function runEdit(seed, report, { groups = false, pictures = false } = {}) {
  const chance = randomFrom(seed);
  const view = { zoom: 1 };
  const env = newEnv();
  const history = createEditHistory({ get: () => ({ ...view }), set: (next) => Object.assign(view, next) }, { env: () => env });
  // The ids of what a write took off the photo since it was opened, how often a drag of the
  // ones for it was sure to take something off or onto the photo, how often there and back
  // was on the artboard on the way, how often a depth was looked at on the way back, how
  // often one half past a margin's far edge went, and how often one that may go was dragged
  // all past the artboard's edge and stayed whose it was.
  // `stale`: how often one was hidden after a tool read the layers that wrote them then.
  // `groupedOnPhoto` …: how many groups were made there, with one in them, and pasted.
  // `home`: how often the photo was drawn from another picture and again from its own.
  const moved = { fromPhoto: new Set(), dragged: 0, away: 0, depths: 0, edges: 0, beyond: 0, stale: 0, groupedOnPhoto: 0, groupedOnBoard: 0, nested: 0, pasted: 0, home: 0 };
  // `touched`: the ids the layers panel's last operation named.
  // `detachedIds`: how many ids detached elements have been given.
  const sides = { history, view, photo: { s1: S1 }, clip: { layers: [], nodes: null, keys: new Set(), sid: null }, files: new Map(), env, moved, touched: new Set(), detachedIds: 0 };
  const { usual, unusual, rare, ofGroups, ofPictures } = operations(chance, sides);
  for (const name of groups ? NOT_WITH_GROUPS : []) delete unusual[name];
  const ops = { ...usual, ...unusual, ...rare, ...(groups ? ofGroups : null), ...(pictures ? ofPictures : null) };
  const often = [
    ...Object.keys(usual), ...Array(3).fill("layers"), ...Array(3).fill("coalesced"), "undo", ...Object.keys(unusual),
    ...(groups ? [...Object.keys(ofGroups), ...Array(4).fill("grouped")] : []),
    ...(pictures ? [...Object.keys(ofPictures), ...Array(2).fill("usedPicture")] : []),
  ];
  const trail = [];
  const fail = (what) => { throw new Error(`seed ${seed}, step ${trail.length}, ${trail.slice(-6).join(" > ")}: ${what}`); };
  // Of a layer as the live document draws it: a circle about it, the photo's box and the
  // artboard's, in R; null on an artboard of its own size, which has no photo's box.
  const drawnNow = (id) => {
    const { doc } = history.live;
    const layout = history.layoutOf(doc);
    const layer = history.layers.find((one) => one.id === id);
    if (!layout.photo || !layer) return null;
    const frames = makeFrames(photoOf(doc).geometry, { s1: readSize(doc, sides.photo) });
    return { ...roundOf(layer, { frames, layout, measure: env.measure }), photo: layout.photo.box, artboard: artboardOf(layout) };
  };
  for (const write of ["applyLayers", "commitLayers", "commitLayersCoalesced"]) {
    const own = history[write];
    history[write] = (...args) => {
      const { doc } = history.live;
      // The step before the write. A commit makes a run of edits waiting a step first, but the
      // checks of expectMoves that go by this hold of either.
      const head = history.steps[history.index]?.doc ?? null;
      const seen = new Set(history.layers.map(({ id }) => id));
      own(...args);
      expectMoves(doc, history.live.doc, moved, report, fail, { head, drawn: drawnNow });
      if (groups) expectOrders(doc, args[0], history.live.doc, seen, fail);
    };
  }

  rare.open();
  for (let i = 0; i < STEPS; i += 1) {
    const name = chance.random() < 0.03 ? chance.pick(Object.keys(rare)) : chance.pick(often);
    trail.push(name);
    const { layers, state, index, steps, live: { doc } } = history;
    const settled = docEquals(doc, steps[index].doc);
    const before = { doc, head: steps[index].doc, index, length: steps.length };
    deepFreeze(doc);
    sides.touched = new Set();
    const hidden = hiddenIn(doc);
    ops[name]();
    expectSound(sides, report, fail);
    expectSlices(name, before, sides, report, fail);
    if (!LOSES_HIDDEN.has(name)) {
      const exempt = TOUCHES.has(name) ? withTheirs(sides.touched, doc) : new Set();
      expectHidden(hidden, history.live.doc, { exempt, same: !ALTERS_HIDDEN.has(name), frames: !CHANGES_FRAME.has(name) }, fail);
    }
    if (hidden.size && !LOSES_HIDDEN.has(name)) report.hidden += 1;
    if (groups) {
      if (!MAKES_GROUPS.has(name)) expectGroups(name, doc, history.live.doc, sides.touched, fail);
      expectEmptyWrite(sides, fail);
    }
    expectCameraMargins(name, doc, history.live.doc, fail);
    expectParents(name, doc, history.live.doc, fail);
    if (SAME_OWN.has(name) && !(ownOf(history.live.doc).length === ownOf(doc).length && ownOf(doc).every((node, n) => node === ownOf(history.live.doc)[n]))) fail("one's own on the artboard are other nodes");
    if (SAME_CHANGES.has(name) && frameOf(doc) && frameOf(history.live.doc)?.overrides !== frameOf(doc).overrides) fail("the changes of the template are others");
    if (SAME_NODES.has(name) && photoOf(history.live.doc).children !== photoOf(doc).children) fail("the layers are other nodes");
    if (SAME_LAYERS.has(name) && doc.artboards[0].children.length === 1 && history.layers !== layers) fail("the layers are another array");
    if (SAME_STATE.has(name) && history.state !== state) fail("the state is another object");
    if (NO_STEP.has(name) && settled && (history.index !== index || history.steps.length !== steps.length)) fail(`a step of nothing: ${difference(history.live.doc, doc)}`);
    report.steps += 1;
    if (history.steps.length === 80) report.atCap += 1;
    report.done.add(name);
  }
  report.dragged += moved.dragged;
  report.away += moved.away;
  report.depths += moved.depths;
  report.edges += moved.edges;
  report.beyond += moved.beyond;
  report.stale += moved.stale;
  report.groupedOnPhoto += moved.groupedOnPhoto;
  report.groupedOnBoard += moved.groupedOnBoard;
  report.nested += moved.nested;
  report.pasted += moved.pasted;
  report.home += moved.home;
  return { ...sides, ops: Object.keys(ops), fail };
}

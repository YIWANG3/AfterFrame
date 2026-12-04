// Today's edit (editorState and its array of layers, "v1" here) as it is read from a
// document, and what today's tools write of it as changes of that document, for as
// long as the tools are v1's and the document is the truth (docs/edit-document.md,
// 3.13). It takes documents in the transition's form (legacy.js).
//
// No document is converted as a whole. On a straightened photo the numbers do not
// come back to the last digit, so every write would be a change of everything. What
// was read is kept with the parts of the document it was read from: the same part is
// the same object to the tools, and a write changes the parts that were written.
// Written back to what the history's current entry has, the `head`, a part is the
// head's own again, so that there and back is no step.

import { valueEquals } from "../../../../shared/editDocument.mjs";
import { geometryFromLegacy, legacyFromGeometry, makeFrames } from "../../../../shared/editGeometry.mjs";
import { isFrameLayer } from "../layerStack";
import { bgEquals, cloneState, cropEquals, lutEquals, mockupEquals, padEquals, photoStyleEquals, scrimEquals } from "../state/editorStateModel";
import {
  addAttached, boardOf, featherOf, orderOf, patchBoard, patchFeather, patchPhoto, photoOf, removeNode, reorderChildren, sameItems,
  setGeometry, setNodeFields,
} from "./commands";
import {
  adjustmentsFromLegacy, canvasToLegacy, fillFromLegacy, lutToLegacy, slicesFromLegacy, slicesToLegacy, withOwnIds,
} from "./legacy";
import { attachedFromLegacy, legacyFromAttached } from "./legacyLayers";

const NONE = {};

// make() once for the same objects, each by identity; null is one of them.
function memoizedBy() {
  const root = { next: new WeakMap() };
  return (keys, make) => {
    let at = root;
    for (const key of keys) {
      const own = key ?? NONE;
      if (!at.next.has(own)) at.next.set(own, { next: new WeakMap() });
      at = at.next.get(own);
    }
    if (!("value" in at)) at.value = make();
    return at.value;
  };
}

// The way to a fraction of the photo and back rounds: a number that is only off in
// its last digits is the one that was given.
function settled(read, given) {
  const out = { ...read };
  for (const [key, a] of Object.entries(read)) {
    const b = given[key];
    if (typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b))) out[key] = b;
  }
  return out;
}

// ── The parts of a document the state is read from ───────────────────────────

function partsOf(doc) {
  const { size, fill, slices, legacyFrame } = boardOf(doc);
  const { style, adjustments } = photoOf(doc);
  return { size, fill, style, mockup: legacyFrame.mockup, scrim: legacyFrame.scrim, slices, adjustments };
}

// Whether a part says the same of two states, as stateEquals has it: a LUT's
// name, a camera's layout that is left out, make no difference.
const SAME = {
  size: (a, b) => padEquals(a.canvas.pad, b.canvas.pad) && a.canvas.aspect === b.canvas.aspect,
  fill: (a, b) => bgEquals(a.canvas.bg, b.canvas.bg),
  style: (a, b) => photoStyleEquals(a.canvas.photo, b.canvas.photo),
  mockup: (a, b) => mockupEquals(a.canvas.mockup, b.canvas.mockup),
  scrim: (a, b) => scrimEquals(a.canvas.scrim, b.canvas.scrim),
  // But the default region, which is no edit to it, has to be read back as it was
  // written: the split tool makes it, and goes by it.
  slices: (a, b) => valueEquals(a.split, b.split),
  adjustments: (a, b) => lutEquals(a.lut, b.lut),
};

// And what it is for a state that says something else.
const MADE = {
  size: ({ canvas: { pad, aspect } }, { size }) => ({ ...size, pad, aspect }),
  fill: ({ canvas }) => fillFromLegacy(canvas.bg),
  style: ({ canvas }) => canvas.photo,
  mockup: ({ canvas }) => canvas.mockup,
  scrim: ({ canvas }) => canvas.scrim,
  slices: ({ split }) => slicesFromLegacy(split),
  adjustments: ({ lut }) => adjustmentsFromLegacy(lut),
};

// ── What is attached to the photo ────────────────────────────────────────────

// A child of the photo, in place of the one of this id if there is one.
function putNode(doc, node) {
  const { id, children } = photoOf(doc);
  const rest = children.some((child) => child.id === node.id) ? removeNode(doc, node.id) : doc;
  return addAttached(rest, { layerId: id, node });
}

// The frame's layers are in the document as they are given.
function withFrameLayers(doc, given, head) {
  const { legacyFrame } = boardOf(doc);
  const known = [legacyFrame, ...(head ? [boardOf(head).legacyFrame] : [])].map(({ layers }) => new Map(layers.map((layer) => [layer.id, layer])));
  const layers = sameItems(legacyFrame.layers, given.map((layer) => (
    known.map((byId) => byId.get(layer.id)).find((own) => own && valueEquals(own, layer)) ?? layer
  )));
  return layers === legacyFrame.layers ? doc : patchBoard(doc, { legacyFrame: { ...legacyFrame, layers } });
}

/**
 * Reads and writes the documents of one photo. What writes returns the next document,
 * which is the same one where nothing of it is changed.
 * @param {object} options
 *   s1: the photo's size { w, h }, as in docFromLegacy
 *   blobs: createBlobStore()
 */
export function createTransition({ s1, blobs }) {
  // ── What of a geometry a v1 layer's numbers depend on ───────────────────────

  // geometry → { key, frames, k }: k is the turned photo's width, in widths of the photo.
  const bases = new WeakMap();
  function basisOf(geometry) {
    let basis = bases.get(geometry);
    if (!basis) {
      const { orient, angle, crop } = geometry;
      const { cx, cy } = angle ? crop : { cx: 0.5, cy: 0.5 };
      // Without the crop's own size, whose only say in it would be in the last digit.
      const frames = makeFrames({ ...geometry, crop: { cx, cy, w: 1, h: 1 } }, { s1 });
      // The centre in pixels: two that are a last bit apart can be on the same ones.
      const key = [orient.q, orient.flop, angle, frames.crop.cx, frames.crop.cy].join();
      basis = { key, frames, k: frames.s2.w / frames.s1.w };
      bases.set(geometry, basis);
    }
    return basis;
  }
  // A wash covers the photo, whichever way up.
  const keyOf = (node, basis) => (node.anchor ? basis.key : "");

  // node → { written, read }, so that on one basis a node always reads the same.
  //   written  { key, k, layer }: the layer as a tool gave it, on the basis it gave it on.
  //            Null for a node no tool wrote
  //   read     { key, layer }: as it reads on the last other basis it was asked for on
  const seen = new WeakMap();
  function remember(node, basis, layer) {
    seen.set(node, { written: { key: keyOf(node, basis), k: basis.k, layer }, read: null });
  }
  function layerOf(node, basis) {
    if (!seen.has(node)) seen.set(node, { written: null, read: null });
    const memo = seen.get(node);
    const { written } = memo;
    const key = keyOf(node, basis);
    if (written?.key === key) return written.layer;
    if (memo.read?.key !== key) {
      const layer = legacyFromAttached(node, basis.frames, { blobs });
      // The sizes go by the turned photo's width alone. On one as wide they are the numbers
      // that were given, to the bit: the 97 a tool gave is no 96.99999999999999 once the
      // photo is straightened.
      memo.read = { key, layer: written?.k === basis.k ? { ...written.layer, x: layer.x, y: layer.y } : layer };
    }
    return memo.read.layer;
  }

  // ── Reading ─────────────────────────────────────────────────────────────────

  // By the order too: where the frame's layers are between the others is only there.
  const arraysFor = memoizedBy();
  const arrayOf = (doc) => {
    const { layers: own, order } = boardOf(doc).legacyFrame;
    return arraysFor([photoOf(doc).children, own, order], () => ({ key: null, array: [] }));
  };

  /** The v1 layers. */
  function layers(doc) {
    const { geometry, children } = photoOf(doc);
    const basis = basisOf(geometry);
    const memo = arrayOf(doc);
    if (memo.key !== basis.key) {
      const own = boardOf(doc).legacyFrame.layers.map((layer) => [layer.id, layer]);
      const byId = new Map([...children.map((node) => [node.id, layerOf(node, basis)]), ...own]);
      memo.key = basis.key;
      memo.array = sameItems(memo.array, orderOf(doc).map((id) => byId.get(id)));
    }
    return memo.array;
  }

  /** The v1 layer of one attached node, in this document or not, on its photo. */
  const read = (doc, node) => layerOf(node, basisOf(photoOf(doc).geometry));

  /** What the layers' sizes go by: where it is another, the same ones can be other numbers. */
  const sizeBasis = (doc) => [s1.w / s1.h, basisOf(photoOf(doc).geometry).k].join();

  const canvasFor = memoizedBy();
  const splitFor = memoizedBy();
  const lutFor = memoizedBy();
  function slotsOf(doc) {
    const { size, fill, style, mockup, scrim, slices, adjustments } = partsOf(doc);
    return {
      canvas: canvasFor([size, fill, style, mockup, scrim], () => canvasToLegacy({ size, fill }, { style }, { mockup, scrim })),
      split: splitFor([slices], () => slicesToLegacy(slices)),
      lut: lutFor([adjustments], () => lutToLegacy(adjustments)),
    };
  }

  const statesFor = memoizedBy();

  /** The v1 state. Its turns and mirrors are the orientation's: a mirror left to right,
   *  then quarter turns. */
  function state(doc) {
    const { geometry } = photoOf(doc);
    const { canvas, split, lut } = slotsOf(doc);
    return statesFor([geometry, canvas, split, lut], () => {
      const { normalizedCrop: _box, ...read } = legacyFromGeometry(geometry);
      return { ...read, crop: geometry.crop, canvas, split, lut };
    });
  }

  // ── Writing ─────────────────────────────────────────────────────────────────

  // `head` below is the document of the history's current entry, if there is one yet.

  function geometryOf(given, { geometry }, head) {
    const read = geometryFromLegacy(given);
    const made = cropEquals(read.crop, geometry.crop) ? { ...read, crop: geometry.crop } : read;
    const own = head && photoOf(head).geometry;
    return own && valueEquals(own, made) ? own : made;
  }

  /** The v1 state is `given`. */
  function writeState(doc, given, head = null) {
    const out = setGeometry(doc, geometryOf(given, photoOf(doc), head));
    const was = slotsOf(doc);
    if (given.canvas === was.canvas && given.split === was.split && given.lut === was.lut) return out;

    const now = cloneState(given);
    const { legacyFrame } = boardOf(doc);
    const parts = partsOf(doc);
    const known = [[was, parts], ...(head ? [[slotsOf(head), partsOf(head)]] : [])];
    const part = (name) => {
      const same = known.find(([slots]) => SAME[name](now, slots));
      return same ? same[1][name] : MADE[name](now, parts);
    };
    const [mockup, scrim] = [part("mockup"), part("scrim")];
    return patchBoard(patchPhoto(out, { style: part("style"), adjustments: part("adjustments") }), {
      size: part("size"),
      fill: part("fill"),
      slices: part("slices"),
      legacyFrame: mockup === parts.mockup && scrim === parts.scrim ? legacyFrame : { ...legacyFrame, mockup, scrim },
    });
  }

  // The fields of a layer's node that `now` has otherwise than `was`; the others are
  // left as they are. Or all of it, where it is a node of another kind.
  function changesOf(was, now, { frames }) {
    const [before, after] = [was, now].map((layer) => attachedFromLegacy(layer, frames, { blobs }));
    if (before.type !== after.type) return { whole: after };
    const fields = {};
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (!valueEquals(before[key], after[key])) fields[key] = after[key];
    }
    return { fields };
  }

  /** The v1 layers are `given`. */
  function writeLayers(doc, given, head = null) {
    const photo = photoOf(doc);
    const basis = basisOf(photo.geometry);
    const named = withOwnIds(given, [photo.id]);
    const attached = named.filter((layer) => !isFrameLayer(layer));
    const ids = attached.map(({ id }) => id);
    const live = new Map(photo.children.map((node) => [node.id, node]));
    // Wherever the head has the photo turned: its nodes are read on the basis there is now.
    const before = new Map(head ? photoOf(head).children.map((node) => [node.id, node]) : []);

    let out = doc;
    const kept = new Set(ids);
    for (const id of live.keys()) if (!kept.has(id)) out = removeNode(out, id);
    // First the frame's, so that a layer that has left it has its id to itself.
    out = withFrameLayers(out, named.filter(isFrameLayer), head);
    for (const layer of attached) {
      const node = live.get(layer.id);
      const was = node && layerOf(node, basis);
      if (was === layer) continue;
      const own = before.get(layer.id);
      // The head's, of a layer taken out and put back too.
      if (own && own !== node && valueEquals(layerOf(own, basis), layer)) {
        out = putNode(out, own);
        continue;
      }
      // A copy, as tools hand over the layers they leave alone.
      if (was && valueEquals(was, layer)) continue;
      const { fields, whole } = node ? changesOf(was, layer, basis) : { whole: attachedFromLegacy(layer, basis.frames, { blobs }) };
      out = whole ? putNode(out, whole) : setNodeFields(out, layer.id, fields);
      const now = photoOf(out).children.find(({ id }) => id === layer.id);
      // The same node, of what it has no place for, or of a number that is a last bit away
      // at an angle: it goes on being read as it was.
      if (now !== node) remember(now, basis, settled(legacyFromAttached(now, basis.frames, { blobs }), layer));
    }
    out = reorderChildren(out, photo.id, ids, named.map(({ id }) => id));
    // The depth mask comes and goes with the layers behind the subject.
    return out === doc ? doc : patchFeather(out, featherOf(out));
  }

  return { layers, read, sizeBasis, state, writeLayers, writeState };
}

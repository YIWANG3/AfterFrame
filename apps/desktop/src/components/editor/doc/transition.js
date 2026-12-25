// Today's edit (editorState and its array of layers, "v1" here) as it is read from a
// document, and what today's tools write of it as changes of that document, for as
// long as the tools are v1's and the document is the truth (docs/edit-document.md,
// 3.13). What is attached to the photo is this file's; what is on the artboard, the
// template's elements and what the user put there, is boardTransition.js's.
//
// No document is converted as a whole. On a straightened photo the numbers do not
// come back to the last digit, so every write would be a change of everything. What
// was read is kept with the parts of the document it was read from: the same part is
// the same object to the tools, and a write changes the parts that were written.
// Written back to what the history's current entry has, the `head`, a part is the
// head's own again, so that there and back is no step.

import { valueEquals } from "../../../../shared/editDocument.mjs";
import { geometryFromLegacy, legacyFromGeometry } from "../../../../shared/editGeometry.mjs";
import { aspectWords } from "../imageMath";
import { scaledSizes } from "../layerSizeFields";
import { photoStyleEquals } from "../photoStyle";
import { bgEquals, cloneState, cropEquals, lutEquals, padEquals } from "../state/editorStateModel";
import { followTurn } from "./artboardCommands";
import { attachedWordsOf, createBoardLayers, near } from "./boardTransition";
import {
  addAttached, boardOf, featherOf, patchBoard, patchFeather, patchPhoto, photoOf, putBack, removeNode, reorderChildren,
  sameItems, setGeometry, setNodeFields,
} from "./commands";
import { withColors } from "./frameColors";
import { frameOf, withCameraPad } from "./frameCommands";
import { resolveArtboard } from "./layout";
import {
  FRAME_ID, adjustmentsFromLegacy, canvasToLegacy, fillFromLegacy, lutToLegacy, withOwnIds,
} from "./legacy";
import { attachedFromLegacy, legacyFromAttached, withLaidOutWords } from "./legacyLayers";
import { idsOn, leavesOn, placeIn, shownLeaves, withChildren, withoutEmptyGroups } from "./nodeTree";
import { basisKeyOf, storedFramesOf } from "./shownBasis";

const NONE = {};

// On the artboard a layer says every size it is drawn with (boardLayers), so one that
// has been there and back says what it left without: the same as drawn.
const asDrawn = (layer) => ({ ...layer, ...scaledSizes(layer, 1) });
const nearAsDrawn = (a, b) => near(asDrawn(a), asDrawn(b));

const idsOf = (items) => items.map(({ id }) => id);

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

/** What is on the artboard laid out, with the colours the app gives it. */
export const layOutColoured = (doc, env) => withColors(doc, resolveArtboard(doc, env), env);

// ── The parts of a document the state is read from ───────────────────────────

// The camera is the template's, which only its commands change (frameCommands.js); an
// old scrim is one of its elements by now. With its instance hidden there is none: the
// layout draws no camera and has none of its body in the margins (layout.js cameraAround),
// as the whole conversion reads it (legacy.js). So an undo or a redo of the hiding is
// another shape, and the view is fitted again (outputShapeEquals). The slices are no part of the state: the split tool writes them
// into the document itself (doc/slices.js).
function partsOf(doc) {
  const { size, fill } = boardOf(doc);
  const { style, adjustments } = photoOf(doc);
  const frame = frameOf(doc);
  const mockup = frame && frame.visible !== false ? frame.params.mockup ?? null : null;
  return { size, fill, style, mockup, adjustments };
}

// Whether a part says the same of two states, as stateEquals has it: a LUT's
// name makes no difference.
const SAME = {
  size: (a, b) => padEquals(a.canvas.pad, b.canvas.pad) && aspectWords(a.canvas.aspect) === aspectWords(b.canvas.aspect),
  fill: (a, b) => bgEquals(a.canvas.bg, b.canvas.bg),
  style: (a, b) => photoStyleEquals(a.canvas.photo, b.canvas.photo),
  adjustments: (a, b) => lutEquals(a.lut, b.lut),
};

// And what it is for a state that says something else.
const MADE = {
  size: ({ canvas: { pad, aspect } }, { size }) => ({ ...size, pad, aspect }),
  fill: ({ canvas }) => fillFromLegacy(canvas.bg),
  style: ({ canvas }) => canvas.photo,
  adjustments: ({ lut }) => adjustmentsFromLegacy(lut),
};

// ── What is attached to the photo ────────────────────────────────────────────

// The node attached to the photo, in place of the one of this id if there is one, in a group
// there too.
function putNode(doc, node) {
  const { side, parent } = placeIn(doc, node.id) ?? {};
  if (side !== "photo") return addAttached(doc, { layerId: photoOf(doc).id, node });
  return withChildren(doc, parent.id, parent.children.map((other) => (other.id === node.id ? node : other)));
}

// The ids in their order, but those of `back`, each of which is again above what it was
// above in `before` (or at the bottom).
function inPlaceOf(ids, back, before) {
  let out = ids;
  for (const id of back) {
    const rest = out.filter((other) => other !== id);
    const below = before.slice(0, before.indexOf(id)).reverse().find((other) => rest.includes(other));
    const at = below === undefined ? 0 : rest.indexOf(below) + 1;
    out = [...rest.slice(0, at), id, ...rest.slice(at)];
  }
  return out;
}

/**
 * Reads and writes the documents of one photo. What writes returns the next document,
 * which is the same one where nothing of it is changed.
 * @param {object} options
 *   s1: the photo's size { w, h }, as in docFromLegacy
 *   blobs: createBlobStore()
 *   env: () => what the artboard is laid out with now, as in createBoardLayers
 *   layOut: as in createBoardLayers; by default with the colours the app gives
 *   fromPhoto: as in createBoardLayers, which this keeps up to date
 */
export function createTransition({ s1, blobs, env, layOut = layOutColoured, fromPhoto = new Map() }) {
  const board = createBoardLayers({ s1, blobs, env, layOut, fromPhoto });
  // The photo's EXIF, which a template's camera is settled by.
  const exifOf = (doc) => env().exif?.[photoOf(doc).source.sid];

  // ── What of a geometry a v1 layer's numbers depend on ───────────────────────

  // geometry → { key, frames, k }: k is the turned photo's width, in widths of the photo.
  // (shownBasis.js has the key and the frames: what the editor shows of the numbers is read
  // on the same.)
  const bases = new WeakMap();
  function basisOf(geometry) {
    let basis = bases.get(geometry);
    if (!basis) {
      const frames = storedFramesOf(geometry, s1);
      basis = { key: basisKeyOf(geometry, s1), frames, k: frames.s2.w / frames.s1.w };
      bases.set(geometry, basis);
    }
    return basis;
  }
  // A wash covers the photo, whichever way up. A text bound to the photo's data reads as
  // the words it is laid out with, `texts` (layoutOf's): those, not the words it last
  // stored, are what the stage and the file draw (review N43).
  function keyOf(node, basis, texts) {
    const key = node.anchor ? basis.key : "";
    const words = node.type === "text" && node.bind ? texts?.[node.id] : undefined;
    return words === undefined ? key : `${key}\u0000${words}`;
  }
  const isBound = (node) => node.type === "text" && !!node.bind;

  // What has been to the artboard and back since the current step, or is made of what has:
  // its numbers have been through R and back, and are only the same to the last digits.
  const travelled = new WeakSet();

  // node → { written, read }, so that on one basis a node always reads the same.
  //   written  { key, k, layer }: the layer as a tool gave it, on the basis it gave it on.
  //            Null for a node no tool wrote
  //   read     { key, layer }: as it reads on the last other basis it was asked for on
  const seen = new WeakMap();
  function remember(node, basis, layer, texts) {
    seen.set(node, { written: { key: keyOf(node, basis, texts), k: basis.k, layer }, read: null });
  }
  function layerOf(node, basis, texts) {
    if (!seen.has(node)) seen.set(node, { written: null, read: null });
    const memo = seen.get(node);
    const { written } = memo;
    const key = keyOf(node, basis, texts);
    if (written?.key === key) return written.layer;
    if (memo.read?.key !== key) {
      const layer = legacyFromAttached(withLaidOutWords(node, texts), basis.frames, { blobs });
      // The sizes go by the turned photo's width alone. On one as wide they are the numbers
      // that were given, to the bit: the 97 a tool gave is no 96.99999999999999 once the
      // photo is straightened. A bound text's words are the layout's as they are now.
      const words = isBound(node) ? { text: layer.text } : null;
      memo.read = { key, layer: written?.k === basis.k ? { ...written.layer, x: layer.x, y: layer.y, ...words } : layer };
    }
    return memo.read.layer;
  }

  // The words the texts attached to the photo and bound to its data are laid out with,
  // where it has any: of the layout that has them (boardTransition.js attachedWords). The
  // same object for the same words, whatever else is laid out anew.
  const textsOf = (doc) => board.attachedWords(doc);

  // ── Reading ─────────────────────────────────────────────────────────────────

  // By what is read of the artboard too, which is the same object for as long as it reads
  // the same.
  const arraysFor = memoizedBy();

  /** The v1 layers, in the order they are drawn: what the template has on the photo,
   *  what is attached to it, what is on the artboard. What is in a group is there each by
   *  itself. What is hidden, or in a group that is, is in none. */
  function layers(doc) {
    const { geometry, children } = photoOf(doc);
    const basis = basisOf(geometry);
    const ofBoard = board.read(doc);
    const texts = textsOf(doc);
    const memo = arraysFor([children, ofBoard, texts], () => ({ key: null, array: [] }));
    if (memo.key !== basis.key) {
      memo.key = basis.key;
      const attached = shownLeaves(children).map((node) => layerOf(node, basis, texts));
      memo.array = sameItems(memo.array, [...ofBoard.onPhoto, ...attached, ...ofBoard.onBoard]);
    }
    return memo.array;
  }

  /** The v1 layer of one attached node, in this document or not, on its photo. */
  const read = (doc, node) => layerOf(node, basisOf(photoOf(doc).geometry), isBound(node) ? board.layoutOf(doc).texts : null);

  /** What the layers' sizes go by: where it is another, the same ones can be other numbers. */
  const sizeBasis = (doc) => [s1.w / s1.h, basisOf(photoOf(doc).geometry).k].join();

  const canvasFor = memoizedBy();
  const lutFor = memoizedBy();
  function slotsOf(doc) {
    const { size, fill, style, mockup, adjustments } = partsOf(doc);
    return {
      canvas: canvasFor([size, fill, style, mockup], () => canvasToLegacy({ size, fill }, { style }, { mockup, scrim: null })),
      lut: lutFor([adjustments], () => lutToLegacy(adjustments)),
    };
  }

  const statesFor = memoizedBy();

  /** The v1 state. Its turns and mirrors are the orientation's: a mirror left to right,
   *  then quarter turns. `overflow` is there, and true, only where the crop may leave the
   *  photo (an agent's). It is read, never written: a tool's state has it from the one it
   *  is made of, and geometryOf says whether the crop still may. */
  function state(doc) {
    const { geometry } = photoOf(doc);
    const { canvas, lut } = slotsOf(doc);
    return statesFor([geometry, canvas, lut], () => {
      const { normalizedCrop: _box, ...read } = legacyFromGeometry(geometry);
      return { ...read, crop: geometry.crop, canvas, lut };
    });
  }

  // ── Writing ─────────────────────────────────────────────────────────────────

  // `head` below is the document of the history's current entry, if there is one yet.

  // A crop an agent has out past the photo (`overflow`) stays where it is, and may, for as
  // long as it is that box at that angle: the document's, the head's, or that of the one a
  // drag began on. Any other is a tool's, which are all inside the photo. Carried over to
  // another rendition it is still the one it was.
  function geometryOf(given, doc, head, { carried, from }) {
    const { geometry } = photoOf(doc);
    const own = head && photoOf(head).geometry;
    const read = geometryFromLegacy(given);
    const mayLeave = (known) => !!known?.overflow && known.angle === read.angle && cropEquals(known.crop, read.crop);
    const overflow = carried ? geometry.overflow : [geometry, own, from && photoOf(from).geometry].some(mayLeave);
    const made = { ...read, overflow, ...(cropEquals(read.crop, geometry.crop) ? { crop: geometry.crop } : null) };
    return own && valueEquals(own, made) ? own : made;
  }

  // The margins of a frame around a camera, on the photo's geometry in `out`.
  const cameraPadOf = (out, doc, head) => withCameraPad(out, doc, { head, exif: exifOf(doc) });

  // The photo's own ratio turned, of the photo as it is written (artboardCommands.followTurn).
  const turned = (out, doc, head) => (out === doc ? out : followTurn(out, [head, doc], board.layoutOf));

  /** The photo on another geometry, as a command makes it (turnGeometry …). */
  const writeGeometry = (doc, geometry, head = null) => turned(cameraPadOf(setGeometry(doc, geometry), doc, head), doc, head);

  /** The photo drawn from another of its pictures: `make`, a command of photoSources.js, of
   *  the document. One of another shape changes the content as another crop does, and what
   *  goes by that follows it as it follows a crop. */
  const writeSource = (doc, make, head = null) => {
    const out = make(doc);
    return turned(cameraPadOf(out, doc, head), doc, head);
  };

  /** The v1 state is `given`. Its camera and old scrim are not written: the template's
   *  commands change those. `carried`: the crop carried over to another rendition of the
   *  photo (useCarriedCrop), which cuts the same of the picture: the camera's margins stay
   *  as they are. The document still has the old rendition's shape, so a unit worked out
   *  now would be neither's. `from`: the document a drag of the crop began on, which gives
   *  the state it began with again and again (useCropTool). */
  function writeState(doc, given, head = null, { carried = false, from = null } = {}) {
    const cameraPad = carried ? (out) => turned(out, doc, head) : (out, at = doc) => turned(cameraPadOf(out, at, head), doc, head);
    const out = setGeometry(doc, geometryOf(given, doc, head, { carried, from }));
    const was = slotsOf(doc);
    if (given.canvas === was.canvas && given.lut === was.lut) return cameraPad(out, doc, head);

    const now = cloneState(given);
    const parts = partsOf(doc);
    const known = [[was, parts], ...(head ? [[slotsOf(head), partsOf(head)]] : [])];
    const part = (name) => {
      const same = known.find(([slots]) => SAME[name](now, slots));
      return same ? same[1][name] : MADE[name](now, parts);
    };
    const written = patchBoard(patchPhoto(out, { style: part("style"), adjustments: part("adjustments") }), {
      size: part("size"),
      fill: part("fill"),
    });
    // The margins as they are, or as they were at the current step (a drag of the crop
    // gives the state it began with again and again), are none the user gave.
    if (known.some(([slots]) => padEquals(now.canvas.pad, slots.canvas.pad))) return cameraPad(written);
    // Nor are those of the document the drag began on, which neither has any more: a move
    // after the first has them live for another crop, and an undo or a redo in the middle
    // of the drag puts another step under it. They are worked out from that document.
    const isDrags = !carried && !!from && padEquals(now.canvas.pad, slotsOf(from).canvas.pad);
    return isDrags ? cameraPad(written, from) : turned(written, doc, head);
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

  /** The v1 layers are `given`. A layer stays where it is, on the photo or on the
   *  artboard, but where a move takes it to the other side (boardTransition.parentsOf). A
   *  new one is attached to the photo, but those of `onBoard` (their ids), which are put on
   *  the artboard as the user's own. What is hidden was not read (layers): it is neither
   *  changed nor taken away, and a layer by its id, of an array read before it was hidden,
   *  is none. Neither is a group, which no layer is of: what is in it is written where it is,
   *  whatever its place in `given`, and the group stays where it is among the others. It goes
   *  only with the last thing in it that is taken away. `keepsPins`: a text on the artboard
   *  given another size grows from the edges it is pinned to (boardLayers.js), as one typed
   *  in the inspector does, and not about its middle, as one a corner is dragged of. */
  function writeLayers(doc, given, head = null, { onBoard = [], keepsPins = false } = {}) {
    const photo = photoOf(doc);
    const basis = basisOf(photo.geometry);
    const toBoard = new Set(onBoard);
    const read = new Set(idsOf(shownLeaves(photo.children)));
    const hidden = idsOn(doc, "photo").filter((id) => !read.has(id));
    const shown = hidden.length ? given.filter(({ id }) => !hidden.includes(id)) : given;
    const texts = textsOf(doc);
    const headTexts = head && textsOf(head);
    const sids = given.some((layer) => layer.tokenSource) ? board.layoutOf(doc).sids : null;
    const moves = board.parentsOf(doc, shown, head, (node) => layerOf(node, basis, texts));
    const goes = (id, to) => moves.get(id) === to;
    const isBoards = (layer) => (moves.has(layer.id) ? goes(layer.id, "board") : board.owns(doc, layer, head, toBoard));
    const live = new Map(leavesOn(doc, "photo").map((node) => [node.id, node]));
    // Wherever the head has the photo turned: its nodes are read on the basis there is now.
    const before = new Map(head ? leavesOn(head, "photo").map((node) => [node.id, node]) : []);
    // Off the artboard and onto the photo, a layer is as deep as it was when it left it,
    // which the head need not have yet (a depth set just before is no step until nothing
    // more comes); on the artboard nothing is behind the subject.
    const deep = (layer) => ({ ...layer, zPosition: fromPhoto.get(layer.id) ?? before.get(layer.id)?.occlusion?.z ?? 1 });
    const offBoard = shown.filter((layer) => !isBoards(layer)).map((layer) => (goes(layer.id, "photo") ? deep(layer) : layer));
    // An id of the artboard's, or that a template's elements have, is none of these, and
    // a new one is not named as what is hidden is.
    const reserved = idsOn(doc, "board").filter((id) => !goes(id, "photo"));
    const attached = withOwnIds(offBoard, [photo.id, FRAME_ID, ...reserved], `${FRAME_ID}/`, hidden);
    const ids = idsOf(attached);

    let out = doc;
    for (const [id, to] of moves) {
      if (to === "photo") out = removeNode(out, id);
      else fromPhoto.set(id, live.get(id).occlusion?.z ?? 1);
    }
    const kept = new Set(ids);
    for (const id of live.keys()) if (!kept.has(id) && !hidden.includes(id)) out = removeNode(out, id);
    out = withoutEmptyGroups(out, doc);
    for (const layer of attached) {
      const node = live.get(layer.id);
      const was = node && layerOf(node, basis, texts);
      if (was === layer) continue;
      const own = before.get(layer.id);
      // What has been to the artboard and back is the head's to the last digits, and as
      // drawn.
      const travels = goes(layer.id, "photo") || (!!node && travelled.has(node));
      // The head's, of a layer taken out and put back too; not one the head has hidden.
      if (own && own !== node && own.visible && (travels ? nearAsDrawn : valueEquals)(layerOf(own, basis, headTexts), layer)) {
        out = putNode(out, own);
        continue;
      }
      // A copy, as tools hand over the layers they leave alone.
      if (was && valueEquals(was, layer)) continue;
      const { fields, whole } = node ? changesOf(was, layer, basis) : { whole: attachedFromLegacy(layer, basis.frames, { blobs }) };
      // A lock is none of a v1 layer's fields: what comes off the artboard keeps its own.
      const locked = !node && goes(layer.id, "photo") && placeIn(doc, layer.id).node.locked === true;
      out = whole ? putNode(out, locked ? { ...whole, locked: true } : whole) : setNodeFields(out, layer.id, fields);
      const now = placeIn(out, layer.id).node;
      if (travels) travelled.add(now);
      // The same node, of what it has no place for, or of a number that is a last bit away
      // at an angle: it goes on being read as it was.
      if (now !== node) {
        const words = attachedWordsOf(now, photo, sids, env());
        const own = words === undefined ? null : { [now.id]: words };
        remember(now, basis, settled(legacyFromAttached(withLaidOutWords(now, own), basis.frames, { blobs }), layer), own);
      }
    }
    // The photo's own children: what is in a group has its place there.
    const top = new Set(idsOf(photoOf(out).children));
    const headsOrder = head ? idsOf(photoOf(head).children) : [];
    // What came back onto the photo is again where the head has it among the others.
    const back = [...moves.keys()].filter((id) => goes(id, "photo") && headsOrder.includes(id));
    const order = inPlaceOf(ids.filter((id) => top.has(id)), back, headsOrder);
    // What was not read, hidden or a group, is above what it was above where the head has it,
    // or here.
    const unread = hidden.filter((id) => top.has(id));
    out = reorderChildren(out, photo.id, unread.length ? putBack(order, unread, [...headsOrder, ...idsOf(photo.children)]) : order);
    const onTheBoard = shown.filter(isBoards).map((layer) => (goes(layer.id, "board") ? { ...layer, zPosition: 1 } : layer));
    const offPhoto = new Set([...moves.keys()].filter((id) => goes(id, "board")));
    // And what goes onto it keeps the lock it had on the photo.
    const locked = new Set([...offPhoto].filter((id) => live.get(id)?.locked === true));
    out = board.write(out, onTheBoard, head, { offPhoto, locked, keepsPins });
    // The depth mask comes and goes with the layers behind the subject.
    return out === doc ? doc : patchFeather(out, featherOf(out));
  }

  return {
    layers, read, sizeBasis, state, writeLayers, writeState, writeGeometry, writeSource, layoutOf: board.layoutOf, offBoardOf: board.offBoardOf,
    placedLayer: board.placedLayer,
    /** What a document is laid out as, and what where something is on it is told by
     *  (boardTransition.contextOf): { frames, layout, measure, blobs, pictureSize }. */
    contextOf: board.contextOf,
    /** The photo's pixels the layers are read with: what the editor shows them on too
     *  (shownBasis.js). */
    s1,
  };
}

// The layers of the frame as today's tools read them from a document in its final form,
// and what the tools write of them (docs/edit-document.md, 3.13). It is for what is on
// the artboard what transition.js is for what is attached to the photo, and by the same
// rules: the same part is the same layer to the tools, a write changes what was written,
// and what is written back to what the history's current entry has, the `head`, is the
// head's own again.
//
// Where things on the artboard are is the layout's to say and in no document, and so are
// a bound text's words, which of a camera's logos is shown, and colours the layout has
// given (layout.colors). A layer has all of that, as it is seen; only what a tool made
// otherwise is written.

import { valueEquals, walkNodes } from "../../../../shared/editDocument.mjs";
import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { isOverlayLayer } from "../layerStack";
import { apart, elementFields, isLayer, layersOnBoard, offBoardIds, placedFields, quadOfBox, quadOfLayer, within } from "./boardLayers";
import { boardOf, photoOf, putBack, removeNode, sameItems, setBoardChildren, setNodeFields } from "./commands";
import { addPlaced, componentOf, frameOf, placedOf, replaceOnBoard, setHidden, setOverride } from "./frameCommands";
import { boundSidOf, boundTextOf, resolveArtboard } from "./layout";
import { FRAME_ID, withOwnIds } from "./legacy";
import { boardOf as boardBox, isOnPhoto, legacyFromNode, placedFromLegacy } from "./legacyLayers";
import { isShownIn, leavesOf, leavesOn, placeIn, withoutEmptyGroups } from "./nodeTree";

// As many as a gesture goes back and forth between: the live document, the head, and the
// live one with the head's own of something.
const KEPT = 8;
// As many sets of a bound text's words as are kept: a gesture goes between a few.
const KEPT_WORDS = 16;

const NOTHING = Object.freeze({ onPhoto: Object.freeze([]), onBoard: Object.freeze([]) });
const NO_IDS = new Set();
// The templates an element's layer was read of, on the layer: templates have elements by
// the same keys (model, lens, logo), and one layer can be of two that lay it out alike.
// Under a symbol, a copy of the layer ({ ...layer }) has it too, and neither JSON nor a
// comparison of values (valueEquals) sees it.
const TEMPLATES = Symbol("templates");
// A text whose colour was picked (no `autoColor`, or a colour in its element's override), or
// a camera's logo that keeps the one it has (`autoColor` false), on its layer as TEMPLATES
// is: a copy of it keeps that colour wherever it is pasted, as the text does (F5).
const PICKED = Symbol("picked");
const keepsColour = ({ autoColor }) => autoColor === false;
// Pictures that are a camera's logo or the user's.
const LOGOS = ["brand-logo", "personal-logo"];
// What an element's id is, and its key.
const ELEMENT = `${FRAME_ID}/`;
const isElementId = (id) => typeof id === "string" && id.startsWith(ELEMENT);
const keyOf = (id) => id.slice(ELEMENT.length);

const idsOf = (items) => items.map(({ id }) => id);

// ── Comparing ────────────────────────────────────────────────────────────────

// The same, but for the last digits, which a number loses on its way to the artboard and
// back. One that is left out is the same as none.
export function near(a, b) {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return valueEquals(a ?? null, b ?? null);
  return Object.keys({ ...a, ...b }).every((key) => near(a[key], b[key]));
}

// What of a layer may be the layout's doing (its colours, which logo it is and that one's
// name), and the fields of a node that say the same as it is stored.
const SEEN = ["sourceLabel", "fillColor", "shadowColor", "logoRef", "stickerPath", "naturalWidth", "naturalHeight"];
const STORED = ["name", "fillColor", "shadowColor", "source", "tint", "pixels", "autoColor"];

const nearButSeen = (a, b) => Object.keys({ ...a, ...b }).every((key) => SEEN.includes(key) || near(a[key], b[key]));
// The pixels of a camera's logo are those it was last drawn with, whichever it is now.
const sameStored = (a, b) => STORED.every((key) => (key === "pixels" && a.source?.kind === "brand-logo") || valueEquals(a[key], b[key]));

// Which of a layer's fields say of an override's field whether it is as it was; the one of
// its name, if it is not here.
const SAID_BY = {
  name: ["sourceLabel"], text: ["text", "tokenSource"], bind: ["text", "tokenSource"], height: ["scale"], source: ["logoRef"], tint: ["logoRef"],
};

// ─────────────────────────────────────────────────────────────────────────────

/** The words a text attached to `photo` and bound to a photo's data is laid out with
 *  (layout.js boundTextOf, as the whole layout has them); undefined for any other node.
 *  `sids`: the layout's, of a photo it is bound to that is not this one. */
export function attachedWordsOf(node, photo, sids, env) {
  if (node.type !== "text" || !node.bind) return undefined;
  return boundTextOf(node, boundSidOf(node.bind.from, photo.id, { ...sids, [photo.id]: photo.source.sid }), env);
}

/** The ids of all there is on one side, "photo" or "board" (nodeTree.js), hidden or not, the
 *  groups with what is in them. */
export function idsOn(doc, side) {
  const ids = [];
  walkNodes(doc, ({ id }) => { if (placeIn(doc, id)?.side === side) ids.push(id); });
  return ids;
}

/**
 * Reads and writes the frame's layers of one photo's documents. What writes returns the
 * next document, which is the same one where nothing of it is changed.
 * @param {object} options
 *   s1: the photo's size { w, h }, as in docFromLegacy
 *   blobs: createBlobStore()
 *   env: () => resolveArtboard's, as it is now. Its data (exif, profile, label, renditions)
 *     is another object when it is otherwise
 *   layOut: (doc, env) => resolveArtboard's, or with more to it (`colors`)
 *   fromPhoto: Map, id → how deep it was (`occlusion.z`, 1 for in front), of what a drag
 *     took off the photo onto the artboard while the photo is open. Kept up to date by
 *     transition.js; it is not the document's (docs/edit-document.md, 13.3 item 8)
 */
export function createBoardLayers({ s1, blobs, env, layOut = resolveArtboard, fromPhoto = new Map() }) {
  const framesOf = (doc) => makeFrames(photoOf(doc).geometry, { s1 });

  // ── Laying out ──────────────────────────────────────────────────────────────

  // What is laid out, but not what is attached to the photo: that is at its points of it
  // wherever the photo is, and dragging it is no reason to lay anything out.
  function withoutAttached(doc) {
    const photo = photoOf(doc);
    return setBoardChildren(doc, boardOf(doc).children.map((node) => (node === photo ? { ...photo, children: [] } : node)));
  }

  // All it depends on, each by identity: a command leaves what it does not change, and
  // env's data is given anew when it is another. `version` stands for the rest of env: how
  // wide a text is, and what the pictures and logos are. With nothing beside the photo none of
  // it is asked, and a font that loaded, there the version of the page's (useEditDocument's
  // envOf), is no other layout.
  function partsOf(doc) {
    const { version, exif, profile, label, renditions } = env();
    const { size, fill, children, export: output, driver } = boardOf(doc);
    const photo = photoOf(doc);
    return [
      children.length > 1 ? version : null, exif, profile, label, renditions, doc.sources, doc.components, size, fill, output, driver,
      photo.source, photo.geometry, photo.style, photo.visible, ...children.filter((node) => node !== photo),
    ];
  }

  let laidOut = []; // [{ parts, layout }], the last few, the newest first
  const byDoc = new WeakMap(); // doc → { parts, layout }

  // The words of the texts attached to the photo that are bound to its data, as the whole
  // layout has them (layout.js boundTextOf), in `texts`: the tools, the stage and the file
  // read them there (legacyLayers.withLaidOutWords), not the words last stored (review
  // N43). Those words, { [id]: words }, are the same object for as long as they are the
  // same words, whatever else is laid out anew (KEPT_WORDS sets of them), and a layout with
  // them the same object for as long as it and they are: transition.js reads them so
  // (attachedWords), one cache for both (R5's C4b, audit R5H-15).
  const wordSets = new Map(); // their words, said as one string → { [id]: words }
  const worded = new WeakMap(); // layout → WeakMap(their words → the layout with them)
  const wordsIn = new WeakMap(); // a layout with them → their words
  function withAttachedWords(doc, layout) {
    const photo = photoOf(doc);
    const now = env();
    const texts = {};
    let key = "";
    for (const node of leavesOf(photo.children)) {
      const words = attachedWordsOf(node, photo, layout.sids, now);
      if (words === undefined) continue;
      texts[node.id] = words;
      key += `${node.id}\u0000${words}\u0001`;
    }
    if (!key) return layout;
    if (!wordSets.has(key)) {
      if (wordSets.size >= KEPT_WORDS) wordSets.delete(wordSets.keys().next().value);
      wordSets.set(key, texts);
    }
    const words = wordSets.get(key);
    if (!worded.has(layout)) worded.set(layout, new WeakMap());
    const made = worded.get(layout);
    if (!made.has(words)) {
      const withWords = { ...layout, texts: { ...layout.texts, ...words } };
      made.set(words, withWords);
      wordsIn.set(withWords, words);
    }
    return made.get(words);
  }

  /** Where everything on the artboard is, without what is attached to the photo but the
   *  words of its texts bound to the photo's data (withAttachedWords). The same object for
   *  as long as nothing of it is another. */
  function layoutOf(doc) {
    const parts = partsOf(doc);
    const isKnown = (item) => !!item && sameItems(item.parts, parts) === item.parts;
    const known = byDoc.get(doc);
    // One known by its document is the newest again: the next document, which shares its
    // parts, is laid out as it is (a command right after a read).
    const hit = (isKnown(known) ? known : laidOut.find(isKnown)) ?? { parts, layout: layOut(withoutAttached(doc), env()) };
    if (laidOut[0] !== hit) laidOut = [hit, ...laidOut.filter((item) => item !== hit)].slice(0, KEPT);
    byDoc.set(doc, hit);
    return withAttachedWords(doc, hit.layout);
  }

  /** The words the texts attached to the photo and bound to its data are laid out with,
   *  { [id]: words }, or null where there are none: the same object for the same words
   *  (withAttachedWords). Nothing is laid out for a photo with none bound. */
  const attachedWords = (doc) => (leavesOf(photoOf(doc).children).some((node) => node.type === "text" && node.bind) ? wordsIn.get(layoutOf(doc)) ?? null : null);

  // ── Reading ─────────────────────────────────────────────────────────────────

  const lastById = new Map(); // id → the layer it was read as last
  function sameLayer(layer) {
    const last = lastById.get(layer.id);
    if (last && valueEquals(last, layer) && last[PICKED] === layer[PICKED]) return last;
    lastById.set(layer.id, layer);
    return layer;
  }

  let reads = []; // { onPhoto, onBoard }, the last few, the newest first
  function readAnew(doc, layout) {
    const { onPhoto, onBoard } = layersOnBoard(doc, framesOf(doc), layout, blobs);
    // Picked: a text of the user's that says so, or a logo, and a template's line with a
    // colour of the user's, which what is behind it no longer colours (frameColors). A copy
    // of one is the user's own, and keeps that colour.
    const overrides = frameOf(doc)?.overrides ?? {};
    const picked = new Set([
      ...idsOf(leavesOn(doc, "board").filter(keepsColour)),
      ...Object.keys(overrides).filter((key) => overrides[key]?.autoColor === false || overrides[key]?.fillColor != null).map((key) => `${ELEMENT}${key}`),
    ]);
    for (const layer of [...onPhoto, ...onBoard]) if (picked.has(layer.id) && (layer.type === "text" || !isElementId(layer.id))) layer[PICKED] = true;
    const made = { onPhoto: onPhoto.map(sameLayer), onBoard: onBoard.map(sameLayer) };
    const isSame = (read) => ["onPhoto", "onBoard"].every((part) => sameItems(read[part], made[part]) === read[part]);
    const found = reads.find(isSame) ?? made;
    const frame = frameOf(doc);
    for (const layer of frame ? [...found.onPhoto, ...found.onBoard] : []) {
      if (!isElementId(layer.id)) continue;
      layer[TEMPLATES] ??= new Set();
      layer[TEMPLATES].add(componentOf(doc, frame).id);
    }
    keepRead(found);
    return found;
  }

  // The newest of the reads, whose layers the next one's are held against.
  function keepRead(read) {
    if (reads[0] === read) return;
    reads = [read, ...reads.filter((other) => other !== read)].slice(0, KEPT);
    for (const layer of [...read.onPhoto, ...read.onBoard]) lastById.set(layer.id, layer);
    // A layer none of these has is forgotten: a sticker's has its pixels.
    const kept = new Set(reads.flatMap(({ onPhoto, onBoard }) => idsOf([...onPhoto, ...onBoard])));
    for (const id of lastById.keys()) if (!kept.has(id)) lastById.delete(id);
  }

  const readOf = new WeakMap(); // layout → what was read of it: all there is to say of it

  /** The frame's v1 layers, in the order they are drawn: those on the photo, under what is
   *  attached to it, and those on the artboard, over it. A layer, and an array of them, is
   *  the same object for as long as it is the same. */
  function read(doc) {
    if (boardOf(doc).children.length === 1) return NOTHING;
    const layout = layoutOf(doc);
    if (!readOf.has(layout)) readOf.set(layout, readAnew(doc, layout));
    const found = readOf.get(layout);
    // One known by its layout is the newest again, as in layoutOf: a layout kept for longer
    // than the reads are would else have layers the next document's are not held against.
    keepRead(found);
    return found;
  }

  function layersOf(doc) {
    const { onPhoto, onBoard } = read(doc);
    return [...onPhoto, ...onBoard];
  }
  const layerIn = (doc, id) => layersOf(doc).find((layer) => layer.id === id);

  /** The v1 layer of one the user put on the artboard, shown or hidden: what is read of it,
   *  and of one that is hidden, or in a group that is, what would be. Null for none, for what
   *  today's tools have nothing like, and for a logo with no picture. */
  function placedLayer(doc, id) {
    const node = nodeIn(doc, id);
    if (!node || !isLayer(node)) return null;
    if (isShownIn(doc, id)) return layerIn(doc, id) ?? null;
    const layout = layoutOf(doc);
    if (layout.logos[id] === null) return null;
    const layer = legacyFromNode(node, framesOf(doc), layout, { blobs });
    if (keepsColour(node)) layer[PICKED] = true;
    return layer;
  }

  // ── Whose a layer is ────────────────────────────────────────────────────────

  /** Whether a layer a tool writes is the frame's: an element's, what is on the artboard,
   *  in a group there too, or was at the current step, and of what is new what the tool puts
   *  there (`onBoard`, their ids). A wash the user has is always the photo's. */
  function owns(doc, layer, head = null, onBoard = NO_IDS) {
    const { id } = layer;
    if (isElementId(id)) return true;
    if (isOverlayLayer(layer)) return false;
    for (const at of head ? [doc, head] : [doc]) {
      const { side, node } = placeIn(at, id) ?? {};
      if (side === "photo") return false;
      if (nodeIn(at, id) || node?.type === "group") return true;
    }
    return onBoard.has(id);
  }

  // ── Where a layer a drag moves belongs (docs/edit-document.md, 13.3 item 8) ──

  // Texts, stickers and handwriting go between the photo and the artboard. A wash, words
  // bound to the photo's data and a logo stay where they are, and so do elements.
  const canMove = (node) => node.type !== "shape" && !node.bind && !LOGOS.includes(node.source?.kind);
  const atPoint = (seen, layer) => !!seen && near(seen.x, layer.x) && near(seen.y, layer.y);

  /**
   * Of the layers a tool gives, those a move takes to the other side: id → "board" or
   * "photo". Only what moved counts, never a crop, a turn or other margins. What is in a
   * group stays in it, wherever it is moved.
   * @param attachedLayer  (node) → the layer one attached to the photo reads as on it now
   */
  function parentsOf(doc, given, head, attachedLayer) {
    const moves = new Map();
    for (const layer of given) {
      const isAttached = !!attachedIn(doc, layer.id);
      const node = attachedIn(doc, layer.id) ?? nodeIn(doc, layer.id);
      if (!node || placeIn(doc, node.id).groups.length || isElementId(layer.id) || isOverlayLayer(layer) || !canMove(node)) continue;
      const before = isAttached ? attachedLayer(node) : layerIn(doc, layer.id);
      if (!before || (before.x === layer.x && before.y === layer.y)) continue;
      const to = parentOf(doc, layer, head, { isAttached, attachedLayer });
      if (to !== (isAttached ? "photo" : "board")) moves.set(layer.id, to);
    }
    return moves;
  }

  // Where the head has it, it is where the head has it: there and back is no step. Else
  // one of the photo's is the artboard's once nothing of it is on the photo and some of it
  // is in a margin (by the corners of what is drawn: a turned one's box around it is
  // larger), and one that came off the photo while it is open is the photo's again once
  // all of it is on it. Wholly past the artboard's edge it is in no margin and stays the
  // photo's, as it always was. Without margins nothing goes off the photo.
  function parentOf(doc, layer, head, { isAttached, attachedLayer }) {
    const { id } = layer;
    const headsAttached = head && attachedIn(head, id);
    const headsPlaced = !headsAttached && head && nodeIn(head, id);
    const wasAttached = headsAttached ? true : headsPlaced ? false : isAttached;
    if (headsAttached && atPoint(attachedLayer(headsAttached), layer)) return "photo";
    if (!wasAttached && !fromPhoto.has(id)) return "board";
    if (headsPlaced && atPoint(isAttached ? layerIn(head, id) : asHeadsOf(doc, id, head), layer)) return "board";
    // What has its middle on the photo is not all off it, and what has not is not all on
    // it: neither needs the artboard laid out, which a drag on a bare photo never is.
    const isCentreOn = isOnPhoto(layer, framesOf(doc), { hasMargins: true });
    if (wasAttached === isCentreOn) return wasAttached ? "photo" : "board";
    const layout = layoutOf(doc);
    const box = layout.photo?.box;
    if (!box) return wasAttached ? "photo" : "board";
    // What came off it goes back all the same once the margins are gone (2a).
    if (wasAttached && !Object.values(layout.pad).some((value) => value > 0)) return "photo";
    const ctx = contextOf(doc, layout);
    const quad = quadOfLayer(layer, ctx);
    if (!wasAttached) return within(quad, box) ? "photo" : "board";
    // On the artboard as it is drawn, and by the words as they are typed too: a save leaves
    // out what is off the artboard by those (isOffBoard), and would leave out what only
    // capitals put in a margin.
    const board = quadOfBox({ x: 0, y: 0, ...layout.size });
    const typed = layer.type === "text" && layer.textCase ? quadOfLayer({ ...layer, textCase: null }, ctx) : quad;
    return apart(quad, quadOfBox(box)) && !apart(quad, board) && !apart(typed, board) ? "board" : "photo";
  }

  // ── Writing ─────────────────────────────────────────────────────────────────

  // `head` below is the document of the history's current entry, if there is one yet.

  // A sticker resized or put down, and where it goes, is by the shape the layout has it in,
  // which it is drawn in (pictureShapeOf).
  const contextOf = (doc, layout) => ({ frames: framesOf(doc), layout, measure: env().measure, blobs, pictureSize: env().pictureSize });

  // The document with the head's own nodes and, where the template is the same, the head's
  // changes of its elements: where each of the head's would be seen here, as the photo may
  // be on another geometry and the camera turned or hidden. The instance keeps this one's
  // camera and whether it is shown, which size the artboard the user's own are pinned to,
  // and the user's own do not lay each other out: so this is one layout for all of them. A
  // group is this one's, with the head's of what is in it, and the head's very object where
  // that makes it the same: a drag of what is in it is one layout too.
  function asHeadsIn(doc, head) {
    const frame = frameOf(doc);
    const headFrame = frameOf(head);
    const asHeads = (node) => {
      if (node === frame) return headFrame?.component === frame.component ? laidOutAs(headFrame, frame) : node;
      if (node.type !== "group") return nodeIn(head, node.id) ?? node;
      const children = sameItems(node.children, node.children.map(asHeads));
      const own = placeIn(head, node.id)?.node;
      const isHeads = own?.type === "group" && sameItems(own.children, children) === own.children && valueEquals({ ...own, children }, { ...node, children });
      if (isHeads) return own;
      return children === node.children ? node : { ...node, children };
    };
    return setBoardChildren(doc, boardOf(doc).children.map(asHeads));
  }
  const asHeadsOf = (doc, id, head) => layerIn(asHeadsIn(doc, head), id);

  // The head's instance with the params (the camera) of `frame` and whether that is shown.
  // The same object for as long as those are the same, so that a move is laid out once.
  const madeOf = new WeakMap(); // the head's instance → { params, visible, made }
  function laidOutAs(headFrame, { params, visible }) {
    if (headFrame.params === params && headFrame.visible === visible) return headFrame;
    const known = madeOf.get(headFrame);
    if (known && known.params === params && known.visible === visible) return known.made;
    const made = { ...headFrame, params, visible };
    madeOf.set(headFrame, { params, visible, made });
    return made;
  }

  // An element of the template is as it is given. A field of it that is again as the head
  // has it is what the head has of it, which may be nothing: the template's own.
  function writeElement(doc, was, now, { layout, head }) {
    const key = keyOf(now.id);
    const frame = frameOf(doc);
    const part = layout.resolved[frame.id].find(({ element }) => element === key);
    const before = overrideOf(frame, key);
    const { place, ...fields } = elementFields(part, was, now, contextOf(doc, layout));
    const override = { ...before, ...fields, ...(place ? { place: { ...before?.place, ...place } } : null) };
    const headFrame = head && frameOf(head);
    const asHeads = headFrame?.component === frame.component && asHeadsOf(doc, now.id, head);
    for (const field of asHeads ? Object.keys(override) : []) {
      const isBack = field !== "place" && (SAID_BY[field] ?? [field]).every((name) => near(now[name], asHeads[name]));
      if (isBack) override[field] = overrideOf(headFrame, key)?.[field];
    }
    return setOverride(doc, key, defined(override));
  }

  // Along an axis it is seen where the head's is, an element has the head's pin.
  function elementBack(doc, seen, head) {
    const [frame, headFrame] = [frameOf(doc), frameOf(head)];
    const key = keyOf(seen.id);
    const override = overrideOf(frame, key);
    if (!override?.place || headFrame?.component !== frame.component) return doc;
    const asHeads = asHeadsOf(doc, seen.id, head);
    const place = asHeads && placeWithHeads(override.place, overrideOf(headFrame, key)?.place, seen, asHeads);
    if (!place) return doc;
    const back = setOverride(doc, key, defined({ ...override, place: place.h || place.v ? place : undefined }));
    return nearButSeen(layerIn(back, seen.id) ?? {}, seen) ? back : doc;
  }

  // With the head's very instance, where what was written of this one makes it the same.
  function withHeadsFrame(doc, before, head) {
    const [frame, own] = [frameOf(doc), head && frameOf(head)];
    return own && frame !== frameOf(before) && valueEquals(frame, own) ? replaceOnBoard(doc, own) : doc;
  }

  // A place with the pins of the axes along which a layer is where the head's is as the
  // head has them, which may be none; null where that is none of them. A drag that came
  // back to the line it began on has changed one axis.
  function placeWithHeads(place, own, now, asHeads) {
    const axes = [["h", "x"], ["v", "y"]].filter(([axis, key]) => near(now[key], asHeads[key]) && !valueEquals(place[axis] ?? null, own?.[axis] ?? null));
    return axes.length ? defined({ ...place, ...Object.fromEntries(axes.map(([axis]) => [axis, own?.[axis]])) }) : null;
  }

  // With the head's very node, where this one of it is the same, or is seen as `now` is:
  // with the colours it is seen in there too, or with its own as they are stored.
  function withHeads(doc, now, head) {
    const own = head && nodeIn(head, now.id);
    const node = nodeIn(doc, now.id);
    if (!own || own === node) return doc;
    const back = replaceOnBoard(doc, own);
    if (valueEquals(own, node)) return back;
    const layer = asHeadsOf(doc, now.id, head);
    return layer && (near(layer, now) || (sameStored(own, node) && nearButSeen(layer, now))) ? back : doc;
  }

  // Else, along an axis it is seen where the head's is, it has the head's pin.
  function placedBack(doc, seen, head) {
    const out = withHeads(doc, seen, head);
    const own = nodeIn(head, seen.id);
    const node = nodeIn(out, seen.id);
    if (!own || node === own) return out;
    const asHeads = asHeadsOf(out, seen.id, head);
    const place = asHeads && placeWithHeads(node.place, own.place, seen, asHeads);
    if (!place) return out;
    const back = setNodeFields(out, node.id, { place });
    return nearButSeen(layerIn(back, node.id) ?? {}, seen) ? back : out;
  }

  // A text the user puts on the artboard, a pasted copy too, goes by what is behind it until
  // a colour is picked for it: a copy of one that has a colour picked has it too, and one a
  // drag takes off the photo keeps the colour it had there. A copy of an element's layer is
  // a node of the user's own: it keeps nothing of which template that was of. `locked`: it
  // was locked on the photo, which no v1 layer says.
  function add(doc, layer, head, { offPhoto = false, locked = false } = {}) {
    if (isOverlayLayer(layer)) throw new RangeError("A wash is the photo's");
    const { [TEMPLATES]: _templates, [PICKED]: picked, ...own } = layer;
    const node = placedFromLegacy(own, framesOf(doc), boardBox(layoutOf(doc)), { measure: env().measure, blobs, pictureSize: env().pictureSize });
    const isLogoAsSeen = picked && node.source?.kind === "brand-logo";
    const placed = node.type === "text" || isLogoAsSeen ? { ...node, autoColor: !picked && !offPhoto } : node;
    return withHeads(addPlaced(doc, locked ? { ...placed, locked: true } : placed), layer, head);
  }

  /**
   * The frame's layers are `given`: all of them that were read of `doc` and are still
   * there, and new ones (`owns`). What was not read, a logo this camera has none of, is
   * neither changed nor taken away. What is in a group is written where it is; the group is
   * nothing a tool gives, stays where it is among the others, and goes with the last thing
   * that is taken out of it. An element that is none of this template's, one it does not have
   * or another template's by the same key, is nothing: there is nothing of this one it could
   * change.
   *
   * All else is taken as it is given, as transition.js takes its own: a tool makes its
   * array of what is read of `doc` now (layerEdits), and one it read before an undo or a
   * redo takes back what that brought. One read with no template on, given once an undo
   * has put the template back, hides every element of it.
   *
   * `offPhoto`: the ids of those a drag takes off the photo onto the artboard (parentsOf),
   * no longer on `doc`'s photo; `locked`: those of them that were locked there.
   */
  function write(doc, given, head = null, { offPhoto = NO_IDS, locked = NO_IDS } = {}) {
    const was = new Map(layersOf(doc).map((layer) => [layer.id, layer]));
    const named = given.filter(({ id }) => isElementId(id));
    // Templates have elements by the same keys (model, lens, logo): those of another, which
    // was put on in this one's place and undone, change nothing of this one, nor do copies
    // of them, changed or not. Nor do they of one that is hidden, whose elements were not
    // read: one deleted since it was is not brought back.
    const frame = frameOf(doc);
    const isOfAnother = !frame || !frame.visible || named.some((layer) => layer[TEMPLATES] && !layer[TEMPLATES].has(componentOf(doc, frame).id));
    const elements = isOfAnother ? [] : named;
    const taken = [FRAME_ID, photoOf(doc).id, ...idsOn(doc, "photo")];
    const inDoc = [];
    walkNodes(doc, ({ id }) => inDoc.push(id));
    const own = withOwnIds(given.filter(({ id }) => !isElementId(id)), taken, ELEMENT, inDoc);
    const kept = new Set(idsOf([...elements, ...own]));

    let out = doc;
    for (const id of was.keys()) {
      if (kept.has(id)) continue;
      if (!isElementId(id)) out = removeNode(out, id);
      else if (!isOfAnother) out = setHidden(out, keyOf(id), true);
    }
    out = withoutEmptyGroups(out, doc);
    const written = [];
    for (const layer of elements) {
      out = setHidden(out, keyOf(layer.id), false);
      const layout = layoutOf(was.has(layer.id) ? doc : out);
      const before = was.get(layer.id) ?? layerIn(out, layer.id);
      if (!before || valueEquals(before, layer)) continue;
      out = writeElement(out, before, layer, { layout, head });
      written.push(layer);
    }
    for (const layer of own) {
      const before = was.get(layer.id);
      if (!before) {
        if (!placeIn(out, layer.id)) out = add(out, layer, head, { offPhoto: offPhoto.has(layer.id), locked: locked.has(layer.id) });
      } else if (!valueEquals(before, layer)) {
        out = setNodeFields(out, layer.id, placedFields(nodeIn(out, layer.id), before, layer, contextOf(doc, layoutOf(doc))));
        written.push(layer);
      }
    }
    return inOrder(head ? backToHeads(out, written, { doc, head }) : out, idsOf(own), { doc, was, head, offPhoto });
  }

  // What was written that is seen where the head has it again is the head's own again.
  // Where it is seen is read off the document with all of it written: one layout, and what
  // grows from the edge it is pinned to (words, a font, tracking) is not where it was given.
  function backToHeads(out, written, { doc, head }) {
    const shown = written.length ? new Map(layersOf(out).map((layer) => [layer.id, layer])) : new Map();
    const seen = (now) => ({ ...now, x: shown.get(now.id)?.x ?? now.x, y: shown.get(now.id)?.y ?? now.y });
    let back = out;
    for (const layer of written.filter(({ id }) => isElementId(id))) back = elementBack(back, seen(layer), head);
    back = withHeadsFrame(back, doc, head);
    for (const layer of written.filter(({ id }) => !isElementId(id))) back = placedBack(back, seen(layer), head);
    return back;
  }

  // The user's own in the order they are given, but for what is in a group, which has its
  // place there. One that was not read is again above what it was above, a group with them,
  // and so is one of the head's that a drag took to the photo and back, and the template's
  // instance, which no layer is of: the layers panel can have the user's own under it.
  function inOrder(out, given, { doc, was, head, offPhoto }) {
    const frame = frameOf(out);
    const unread = overPhoto(doc).filter((id) => !was.has(id) && id !== frame?.id);
    const before = [...(head ? overPhoto(head) : []), ...overPhoto(doc)];
    const again = [...unread, ...(frame ? [frame.id] : []), ...(head ? idsOf(placedOf(head)).filter((id) => offPhoto.has(id)) : [])];
    const { driver, children } = boardOf(out);
    const byId = new Map(children.map((node) => [node.id, node]));
    const order = putBack(given, again, before).filter((id) => byId.has(id) && id !== driver);
    return setBoardChildren(out, [...children.filter((node) => node.id === driver), ...order.map((id) => byId.get(id))]);
  }

  // What of the user's is wholly off the artboard (offBoardIds), by document, its layout and
  // the env's version (a font or a logo that came is another, and no other layout with the
  // photo alone): a save leaves it out, and Overwrite has nothing of it to write.
  const offBoardByDoc = new WeakMap();
  // `measure`: a text's width, by default the env's; another (the page's, while nothing is
  // laid out and the env's are none) is told anew. `fonts`: how many times fonts have loaded,
  // after which the same measure answers otherwise; where nothing is laid out, nothing else
  // says so.
  function offBoardOf(doc, measure = env().measure, fonts = null) {
    const layout = layoutOf(doc);
    const { version } = env();
    const known = offBoardByDoc.get(doc);
    if (known?.measure === measure && known.fonts === fonts && known.version === version && known.layout === layout) return known.ids;
    const ids = offBoardIds(doc, { ...contextOf(doc, layout), measure });
    offBoardByDoc.set(doc, { measure, fonts, version, layout, ids });
    return ids;
  }

  return { layoutOf, attachedWords, contextOf: (doc) => contextOf(doc, layoutOf(doc)), offBoardOf, read, placedLayer, owns, parentsOf, write };
}

// What the user attached to the photo, and put on the artboard, by its id, in a group there
// too: a layer, never the group.
function leafIn(doc, id, side) {
  const place = placeIn(doc, id);
  return place?.side === side && place.node.type !== "group" ? place.node : undefined;
}
const attachedIn = (doc, id) => leafIn(doc, id, "photo");
function nodeIn(doc, id) {
  const node = leafIn(doc, id, "board");
  return node?.place && node.type !== "instance" ? node : undefined;
}
// What is on the artboard over its photo, hidden or not.
const overPhoto = (doc) => boardOf(doc).children.filter((node) => node.id !== boardOf(doc).driver).map(({ id }) => id);
const overrideOf = ({ overrides }, key) => (Object.hasOwn(overrides, key) ? overrides[key] : undefined);

function defined(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
}

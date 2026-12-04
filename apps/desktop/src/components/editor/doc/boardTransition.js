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

import { valueEquals } from "../../../../shared/editDocument.mjs";
import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { isFrameLayer, isOverlayLayer } from "../layerStack";
import { elementFields, layersOnBoard, placedFields } from "./boardLayers";
import { boardOf, photoOf, removeNode, sameItems, setBoardChildren, setNodeFields } from "./commands";
import { addPlaced, frameOf, orderPlaced, placedOf, replaceOnBoard, setHidden, setOverride } from "./frameCommands";
import { resolveArtboard } from "./layout";
import { FRAME_ID, withOwnIds } from "./legacy";
import { boardOf as boardBox, placedFromLegacy } from "./legacyLayers";

// As many as a gesture goes back and forth between: the live document, the head, and the
// live one with the head's own of something.
const KEPT = 8;

const NOTHING = Object.freeze({ onPhoto: Object.freeze([]), onBoard: Object.freeze([]) });
// What an element's id is, and its key.
const ELEMENT = `${FRAME_ID}/`;
const isElementId = (id) => typeof id === "string" && id.startsWith(ELEMENT);
const keyOf = (id) => id.slice(ELEMENT.length);

const idsOf = (items) => items.map(({ id }) => id);

// ── Comparing ────────────────────────────────────────────────────────────────

// The same, but for the last digits, which a number loses on its way to the artboard and
// back. One that is left out is the same as none.
function near(a, b) {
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

/**
 * Reads and writes the frame's layers of one photo's documents. What writes returns the
 * next document, which is the same one where nothing of it is changed.
 * @param {object} options
 *   s1: the photo's size { w, h }, as in docFromLegacy
 *   blobs: createBlobStore()
 *   env: () => resolveArtboard's, as it is now
 *   layOut: (doc, env) => resolveArtboard's, or with more to it (`colors`)
 */
export function createBoardLayers({ s1, blobs, env, layOut = resolveArtboard }) {
  const framesOf = (doc) => makeFrames(photoOf(doc).geometry, { s1 });

  // ── Laying out ──────────────────────────────────────────────────────────────

  // What is laid out, but not what is attached to the photo: that is at its points of it
  // wherever the photo is, and dragging it is no reason to lay anything out.
  function withoutAttached(doc) {
    const photo = photoOf(doc);
    return setBoardChildren(doc, boardOf(doc).children.map((node) => (node === photo ? { ...photo, children: [] } : node)));
  }

  // All it depends on, each by identity: a command leaves what it does not change.
  function partsOf(doc) {
    const { size, fill, children, export: output, driver } = boardOf(doc);
    const photo = photoOf(doc);
    return [
      env().version, doc.sources, doc.components, size, fill, output, driver, photo.geometry, photo.style, ...children.filter((node) => node !== photo),
    ];
  }

  let laidOut = []; // [{ parts, layout }], the last few, the newest first
  const byDoc = new WeakMap(); // doc → { version, layout }

  /** Where everything on the artboard is, without what is attached to the photo. The same
   *  object for as long as nothing of it is another. */
  function layoutOf(doc) {
    const { version } = env();
    const known = byDoc.get(doc);
    if (known && known.version === version) return known.layout;
    const parts = partsOf(doc);
    const hit = laidOut.find((item) => sameItems(item.parts, parts) === item.parts) ?? { parts, layout: layOut(withoutAttached(doc), env()) };
    laidOut = [hit, ...laidOut.filter((item) => item !== hit)].slice(0, KEPT);
    byDoc.set(doc, { version, layout: hit.layout });
    return hit.layout;
  }

  // ── Reading ─────────────────────────────────────────────────────────────────

  const lastById = new Map(); // id → the layer it was read as last
  function sameLayer(layer) {
    const last = lastById.get(layer.id);
    if (last && valueEquals(last, layer)) return last;
    lastById.set(layer.id, layer);
    return layer;
  }

  let reads = []; // { onPhoto, onBoard }, the last few, the newest first
  function readAnew(doc, layout) {
    const { onPhoto, onBoard } = layersOnBoard(doc, framesOf(doc), layout, blobs);
    const made = { onPhoto: onPhoto.map(sameLayer), onBoard: onBoard.map(sameLayer) };
    const isSame = (read) => ["onPhoto", "onBoard"].every((part) => sameItems(read[part], made[part]) === read[part]);
    const found = reads.find(isSame) ?? made;
    reads = [found, ...reads.filter((read) => read !== found)].slice(0, KEPT);
    return found;
  }

  const readOf = new WeakMap(); // layout → what was read of it: all there is to say of it

  /** The frame's v1 layers, in the order they are drawn: those on the photo, under what is
   *  attached to it, and those on the artboard, over it. A layer, and an array of them, is
   *  the same object for as long as it is the same. */
  function read(doc) {
    if (boardOf(doc).children.length === 1) return NOTHING;
    const layout = layoutOf(doc);
    if (!readOf.has(layout)) readOf.set(layout, readAnew(doc, layout));
    return readOf.get(layout);
  }

  function layersOf(doc) {
    const { onPhoto, onBoard } = read(doc);
    return [...onPhoto, ...onBoard];
  }
  const layerIn = (doc, id) => layersOf(doc).find((layer) => layer.id === id);

  // ── Whose a layer is ────────────────────────────────────────────────────────

  /** Whether a layer a tool writes is the frame's: an element's, what is on the artboard,
   *  or was at the current step, and of what is new the frame's own layers. A wash the
   *  user has is always the photo's. */
  function owns(doc, layer, head = null) {
    const { id } = layer;
    if (isElementId(id)) return true;
    if (isOverlayLayer(layer)) return false;
    const has = (nodes) => nodes.some((node) => node.id === id);
    for (const at of head ? [doc, head] : [doc]) {
      if (has(placedOf(at))) return true;
      if (has(photoOf(at).children)) return false;
    }
    return isFrameLayer(layer);
  }

  // ── Writing ─────────────────────────────────────────────────────────────────

  // `head` below is the document of the history's current entry, if there is one yet.

  const contextOf = (doc, layout) => ({ frames: framesOf(doc), layout, measure: env().measure, blobs });

  // An element of the template is as it is given. What of it is again as the head has it
  // is what the head has of it, which may be nothing: the template's own.
  function writeElement(doc, was, now, { layout, head }) {
    const key = keyOf(now.id);
    const frame = frameOf(doc);
    const part = layout.resolved[frame.id].find(({ element }) => element === key);
    const before = overrideOf(frame, key);
    const { place, ...fields } = elementFields(part, was, now, contextOf(doc, layout));
    const override = { ...before, ...fields, ...(place ? { place: { ...before?.place, ...place } } : null) };
    const headFrame = head && frameOf(head);
    if (headFrame?.component !== frame.component) return setOverride(doc, key, defined(override));

    // As the head's would be seen here: its photo may be on another geometry.
    const own = overrideOf(headFrame, key);
    const asHeads = layerIn(replaceOnBoard(doc, headFrame), now.id);
    if (!asHeads) return setOverride(doc, key, defined(override));
    for (const field of Object.keys(override)) {
      const isBack = field !== "place" && (SAID_BY[field] ?? [field]).every((name) => near(now[name], asHeads[name]));
      if (isBack) override[field] = own?.[field];
    }
    const headsPlace = override.place && placeWithHeads(override.place, own?.place, now, asHeads);
    if (headsPlace) {
      const out = setOverride(doc, key, defined({ ...override, place: headsPlace.h || headsPlace.v ? headsPlace : undefined }));
      if (nearButSeen(layerIn(out, now.id) ?? {}, now)) return out;
    }
    return setOverride(doc, key, defined(override));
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

  function writePlaced(doc, was, now, { layout, head }) {
    const node = nodeIn(doc, now.id);
    const fields = placedFields(node, was, now, contextOf(doc, layout));
    const out = withHeads(setNodeFields(doc, node.id, fields), now, head);
    const written = nodeIn(out, node.id);
    const own = head && nodeIn(head, node.id);
    if (!own || written === own) return out;
    const asHeads = layerIn(replaceOnBoard(out, own), node.id);
    const place = asHeads && placeWithHeads(written.place, own.place, now, asHeads);
    if (!place) return out;
    const back = setNodeFields(out, node.id, { place });
    return nearButSeen(layerIn(back, node.id) ?? {}, now) ? back : out;
  }

  // With the head's very node, where this one of it is the same, or is what is given: with
  // the colours it is seen in there too, or with its own as they are stored.
  function withHeads(doc, now, head) {
    const own = head && nodeIn(head, now.id);
    const node = nodeIn(doc, now.id);
    if (!own || own === node) return doc;
    const back = replaceOnBoard(doc, own);
    if (valueEquals(own, node)) return back;
    const layer = layerIn(back, now.id);
    return layer && (near(layer, now) || (sameStored(own, node) && nearButSeen(layer, now))) ? back : doc;
  }

  function add(doc, layer, head) {
    if (isOverlayLayer(layer)) throw new RangeError("A wash is the photo's");
    const node = placedFromLegacy(layer, framesOf(doc), boardBox(layoutOf(doc)), { measure: env().measure, blobs });
    return withHeads(addPlaced(doc, node.type === "text" ? { ...node, autoColor: isFrameLayer(layer) } : node), layer, head);
  }

  /**
   * The frame's layers are `given`: all of them that were read and are still there, and
   * new ones (`owns`). What was not read, a logo this camera has none of, is neither
   * changed nor taken away; and what is called like a template's and is none of it, as of
   * a drag that went on over an undo, is nothing.
   */
  function write(doc, given, head = null) {
    const was = new Map(layersOf(doc).map((layer) => [layer.id, layer]));
    const elements = frameOf(doc) ? given.filter(({ id }) => isElementId(id)) : [];
    const taken = [FRAME_ID, photoOf(doc).id, ...idsOf(photoOf(doc).children)];
    const own = withOwnIds(given.filter(({ id }) => !isElementId(id)), taken, ELEMENT);
    const kept = new Set(idsOf([...elements, ...own]));

    let out = doc;
    for (const id of was.keys()) {
      if (!kept.has(id)) out = isElementId(id) ? setHidden(out, keyOf(id), true) : removeNode(out, id);
    }
    for (const layer of elements) {
      out = setHidden(out, keyOf(layer.id), false);
      const layout = layoutOf(was.has(layer.id) ? doc : out);
      const before = was.get(layer.id) ?? layerIn(out, layer.id);
      if (before && !valueEquals(before, layer)) out = writeElement(out, before, layer, { layout, head });
    }
    out = withHeadsFrame(out, doc, head);
    for (const layer of own) {
      const before = was.get(layer.id);
      if (before && !valueEquals(before, layer)) out = writePlaced(out, before, layer, { layout: layoutOf(doc), head });
      else if (!before && !nodeIn(out, layer.id)) out = add(out, layer, head);
    }
    return inOrder(out, idsOf(own), { doc, was, head });
  }

  // The user's own in the order they are given. One that was not read is again above what
  // it was above.
  function inOrder(out, given, { doc, was, head }) {
    const unread = idsOf(placedOf(doc)).filter((id) => !was.has(id));
    const before = [...(head ? idsOf(placedOf(head)) : []), ...idsOf(placedOf(doc))];
    let order = given.filter((id) => !unread.includes(id));
    for (const id of unread) {
      const below = before.slice(0, before.indexOf(id)).reverse().find((other) => order.includes(other));
      const at = order.indexOf(below) + 1;
      order = [...order.slice(0, at), id, ...order.slice(at)];
    }
    return orderPlaced(out, order);
  }

  return { layoutOf, read, owns, write };
}

const nodeIn = (doc, id) => placedOf(doc).find((node) => node.id === id);
const overrideOf = ({ overrides }, key) => (Object.hasOwn(overrides, key) ? overrides[key] : undefined);

function defined(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
}

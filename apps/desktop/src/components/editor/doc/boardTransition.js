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
import { elementFields, layersOnBoard, placedFields } from "./boardLayers";
import { boardOf, photoOf, removeNode, sameItems, setBoardChildren, setNodeFields } from "./commands";
import { addPlaced, componentOf, frameOf, orderPlaced, placedOf, replaceOnBoard, setHidden, setOverride } from "./frameCommands";
import { resolveArtboard } from "./layout";
import { FRAME_ID, withOwnIds } from "./legacy";
import { boardOf as boardBox, placedFromLegacy } from "./legacyLayers";

// As many as a gesture goes back and forth between: the live document, the head, and the
// live one with the head's own of something.
const KEPT = 8;

const NOTHING = Object.freeze({ onPhoto: Object.freeze([]), onBoard: Object.freeze([]) });
const NO_IDS = new Set();
// The templates an element's layer was read of, on the layer: templates have elements by
// the same keys (model, lens, logo), and one layer can be of two that lay it out alike.
// Under a symbol, a copy of the layer ({ ...layer }) has it too, and neither JSON nor a
// comparison of values (valueEquals) sees it.
const TEMPLATES = Symbol("templates");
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
 *   env: () => resolveArtboard's, as it is now. Its data (exif, profile, label, renditions)
 *     is another object when it is otherwise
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

  // All it depends on, each by identity: a command leaves what it does not change, and
  // env's data is given anew when it is another. `version` stands for the rest of env.
  function partsOf(doc) {
    const { version, exif, profile, label, renditions } = env();
    const { size, fill, children, export: output, driver } = boardOf(doc);
    const photo = photoOf(doc);
    return [
      version, exif, profile, label, renditions, doc.sources, doc.components, size, fill, output, driver,
      photo.source, photo.geometry, photo.style, photo.visible, ...children.filter((node) => node !== photo),
    ];
  }

  let laidOut = []; // [{ parts, layout }], the last few, the newest first
  const byDoc = new WeakMap(); // doc → { parts, layout }

  /** Where everything on the artboard is, without what is attached to the photo. The same
   *  object for as long as nothing of it is another. */
  function layoutOf(doc) {
    const parts = partsOf(doc);
    const isKnown = (item) => !!item && sameItems(item.parts, parts) === item.parts;
    const known = byDoc.get(doc);
    // One known by its document is the newest again: the next document, which shares its
    // parts, is laid out as it is (a command right after a read).
    const hit = (isKnown(known) ? known : laidOut.find(isKnown)) ?? { parts, layout: layOut(withoutAttached(doc), env()) };
    if (laidOut[0] !== hit) laidOut = [hit, ...laidOut.filter((item) => item !== hit)].slice(0, KEPT);
    byDoc.set(doc, hit);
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
    const frame = frameOf(doc);
    for (const layer of frame ? [...found.onPhoto, ...found.onBoard] : []) {
      if (!isElementId(layer.id)) continue;
      layer[TEMPLATES] ??= new Set();
      layer[TEMPLATES].add(componentOf(doc, frame).id);
    }
    reads = [found, ...reads.filter((read) => read !== found)].slice(0, KEPT);
    // A layer none of these has is forgotten: a sticker's has its pixels.
    const kept = new Set(reads.flatMap((read) => idsOf([...read.onPhoto, ...read.onBoard])));
    for (const id of lastById.keys()) if (!kept.has(id)) lastById.delete(id);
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
   *  or was at the current step, and of what is new what the tool puts there (`onBoard`,
   *  their ids). A wash the user has is always the photo's. */
  function owns(doc, layer, head = null, onBoard = NO_IDS) {
    const { id } = layer;
    if (isElementId(id)) return true;
    if (isOverlayLayer(layer)) return false;
    const has = (nodes) => nodes.some((node) => node.id === id);
    for (const at of head ? [doc, head] : [doc]) {
      if (has(placedOf(at))) return true;
      if (has(photoOf(at).children)) return false;
    }
    return onBoard.has(id);
  }

  // ── Writing ─────────────────────────────────────────────────────────────────

  // `head` below is the document of the history's current entry, if there is one yet.

  const contextOf = (doc, layout) => ({ frames: framesOf(doc), layout, measure: env().measure, blobs });

  // The document with the head's own nodes and, where the template is the same, the head's
  // changes of its elements: where each of the head's would be seen here, as the photo may
  // be on another geometry and the camera turned or hidden. The instance keeps this one's
  // camera and whether it is shown, which size the artboard the user's own are pinned to,
  // and the user's own do not lay each other out: so this is one layout for all of them.
  function asHeadsIn(doc, head) {
    const frame = frameOf(doc);
    const headFrame = frameOf(head);
    const heads = new Map(placedOf(head).map((node) => [node.id, node]));
    return setBoardChildren(doc, boardOf(doc).children.map((node) => {
      if (node !== frame) return heads.get(node.id) ?? node;
      return headFrame?.component === frame.component ? laidOutAs(headFrame, frame) : node;
    }));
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
  // a colour is picked for it. A copy of an element's layer is a node of the user's own: it
  // keeps nothing of which template that was of.
  function add(doc, layer, head) {
    if (isOverlayLayer(layer)) throw new RangeError("A wash is the photo's");
    const { [TEMPLATES]: _templates, ...own } = layer;
    const node = placedFromLegacy(own, framesOf(doc), boardBox(layoutOf(doc)), { measure: env().measure, blobs });
    return withHeads(addPlaced(doc, node.type === "text" ? { ...node, autoColor: true } : node), layer, head);
  }

  /**
   * The frame's layers are `given`: all of them that were read of `doc` and are still
   * there, and new ones (`owns`). What was not read, a logo this camera has none of, is
   * neither changed nor taken away. An element that is none of this template's, one it
   * does not have or another template's by the same key, is nothing: there is nothing of
   * this one it could change.
   *
   * All else is taken as it is given, as transition.js takes its own: a tool makes its
   * array of what is read of `doc` now (layerEdits), and one it read before an undo or a
   * redo takes back what that brought. One read with no template on, given once an undo
   * has put the template back, hides every element of it.
   */
  function write(doc, given, head = null) {
    const was = new Map(layersOf(doc).map((layer) => [layer.id, layer]));
    const named = given.filter(({ id }) => isElementId(id));
    // Templates have elements by the same keys (model, lens, logo): those of another, which
    // was put on in this one's place and undone, change nothing of this one, nor do copies
    // of them, changed or not.
    const frame = frameOf(doc);
    const isOfAnother = !frame || named.some((layer) => layer[TEMPLATES] && !layer[TEMPLATES].has(componentOf(doc, frame).id));
    const elements = isOfAnother ? [] : named;
    const taken = [FRAME_ID, photoOf(doc).id, ...idsOf(photoOf(doc).children)];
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
        if (!nodeIn(out, layer.id)) out = add(out, layer, head);
      } else if (!valueEquals(before, layer)) {
        out = setNodeFields(out, layer.id, placedFields(nodeIn(out, layer.id), before, layer, contextOf(doc, layoutOf(doc))));
        written.push(layer);
      }
    }
    return inOrder(head ? backToHeads(out, written, { doc, head }) : out, idsOf(own), { doc, was, head });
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

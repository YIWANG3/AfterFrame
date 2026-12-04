// What can be done to a document: functions from one document to the next that
// never write in the one they are given. A part a command leaves alone is the
// same object in both, and a command that changes nothing returns the document
// itself: the history goes by that, and so does what is memoized by a part of a
// document. Asking for what cannot be done is a bug of the caller's and throws a
// RangeError.
//
// In the transition's form (docs/edit-document.md, 3.13) the order of today's
// layers is in two places: the photo's children, and `legacyFrame.order`, which
// has the frame's layers among them. legacyFromDoc reads the second and docEquals
// sees both, so a command that changes one changes the other with it.

import { DEFAULT_FEATHER, findNode, isSoundId, slotTargets, valueEquals, walkNodes } from "../../../../shared/editDocument.mjs";
import { depthMaskFromLegacy } from "./legacy";
import { DEPTH_MASK_ID, isBehindSubject } from "./legacyLayers";

export const boardOf = (doc) => doc.artboards[0];

/** The photo the artboard hugs. An artboard of a fixed size may have none. */
export function photoOf(doc) {
  const { driver, children } = boardOf(doc);
  const photo = children.find((node) => node.id === driver);
  if (!photo) throw new RangeError("The artboard has no photo to hug");
  return photo;
}

// ── Sharing what stays ───────────────────────────────────────────────────────

/** `before`, where `after` has the same items. */
export function sameItems(before, after) {
  return before.length === after.length && after.every((item, i) => item === before[i]) ? before : after;
}

// `object` with the members of `patch`, undefined taking one away.
function patched(object, patch, same = Object.is) {
  const keys = Object.keys(patch).filter((key) => !same(object[key], patch[key]));
  if (!keys.length) return object;
  const next = { ...object };
  for (const key of keys) {
    if (patch[key] === undefined) delete next[key];
    else next[key] = patch[key];
  }
  return next;
}

// What a node, or the artboard, is and what is in it are not fields to set: the
// commands for nodes keep today's order with the children.
const FIXED = ["id", "type", "children"];

// A node, or the artboard, with these fields.
function withFields(node, fields, same) {
  const fixed = FIXED.find((key) => key in fields && !same(node[key], fields[key]));
  if (fixed) throw new RangeError(`Not a field to set: ${fixed}`);
  return patched(node, fields, same);
}

function withBoard(doc, next) {
  const board = boardOf(doc);
  return next === board ? doc : { ...doc, artboards: doc.artboards.map((item) => (item === board ? next : item)) };
}

// `doc` with what `edit` makes of one node; null takes it away.
function editNode(doc, id, edit) {
  const below = (holder) => {
    const nodes = holder.children.map((node) => {
      if (node.id === id) return edit(node);
      return Array.isArray(node.children) ? below(node) : node;
    });
    return patched(holder, { children: sameItems(holder.children, nodes.filter((node) => node !== null)) });
  };
  return withBoard(doc, below(boardOf(doc)));
}

// In the artboard editNode goes through.
function nodeOf(doc, id) {
  const found = findNode({ artboards: [boardOf(doc)] }, id);
  if (!found) throw new RangeError(`No such node: ${id}`);
  return found.node;
}

// ── The slots of the artboard and the photo ──────────────────────────────────

/** The artboard, or the photo, with the members of `patch` (size, fill, style,
 *  masks …), compared by identity: to keep a slot's object, pass that object. Not
 *  for `id`, `type` and `children`. */
export function patchBoard(doc, patch) {
  return withBoard(doc, withFields(boardOf(doc), patch, Object.is));
}

export function patchPhoto(doc, patch) {
  return editNode(doc, photoOf(doc).id, (photo) => withFields(photo, patch, Object.is));
}

/** The artboard with these nodes on it, in this order. */
export function setBoardChildren(doc, nodes) {
  const board = boardOf(doc);
  return withBoard(doc, patched(board, { children: sameItems(board.children, nodes) }));
}

/** Sets the photo's geometry to this very object, unless the one there is equal. What is
 *  attached to the photo stays at its points of it. */
export function setGeometry(doc, geometry) {
  return valueEquals(photoOf(doc).geometry, geometry) ? doc : patchPhoto(doc, { geometry });
}

/**
 * What is attached to the photo, each made what `map` makes of it.
 * @param {object} like  a document whose array of them it is, where that has the same
 */
export function mapAttached(doc, map, like = null) {
  const { id, children } = photoOf(doc);
  const mapped = sameItems(children, children.map(map));
  if (mapped === children) return doc;
  const next = like ? sameItems(photoOf(like).children, mapped) : mapped;
  return editNode(doc, id, (photo) => ({ ...photo, children: next }));
}

// ── The depth mask ───────────────────────────────────────────────────────────

const depthMaskOf = (doc) => photoOf(doc).masks.find(({ id }) => id === DEPTH_MASK_ID);

/** How softly what is behind the subject goes behind it: the depth mask's say. */
export const featherOf = (doc) => depthMaskOf(doc)?.feather ?? DEFAULT_FEATHER;

const hasLayerBehind = (doc) => photoOf(doc).children.some(({ occlusion }) => occlusion?.mask === DEPTH_MASK_ID)
  || !!boardOf(doc).legacyFrame?.layers.some(isBehindSubject);

/** Sets that softness, and nothing else of the mask. There is a depth mask while a
 *  layer is behind the subject, and for a softness that is not the default: either
 *  there and back, the edit is what it was. */
export function patchFeather(doc, feather) {
  const { masks } = photoOf(doc);
  const mask = depthMaskOf(doc);
  if (feather === DEFAULT_FEATHER && !hasLayerBehind(doc)) {
    return mask ? patchPhoto(doc, { masks: masks.filter((item) => item !== mask) }) : doc;
  }
  if (!mask) return patchPhoto(doc, { masks: [...masks, depthMaskFromLegacy({ feather })] });
  if (mask.feather === feather) return doc;
  return patchPhoto(doc, { masks: masks.map((item) => (item === mask ? { ...mask, feather } : item)) });
}

// ── Today's order ────────────────────────────────────────────────────────────

const hasOrder = (doc, id) => id === boardOf(doc).driver && !!boardOf(doc).legacyFrame;

/** The ids of today's layers as legacyFromDoc reads them: what there is of what
 *  `order` names, then the rest. The two differ between the writing of the frame's
 *  layers, which are written as a whole, and the command that puts them in order. */
export function orderOf(doc) {
  const { legacyFrame } = boardOf(doc);
  const ids = new Set([...photoOf(doc).children, ...legacyFrame.layers].map(({ id }) => id));
  return [...new Set([...legacyFrame.order.filter((id) => ids.has(id)), ...ids])];
}

function withOrder(doc, order) {
  const { legacyFrame } = boardOf(doc);
  return patchBoard(doc, { legacyFrame: patched(legacyFrame, { order: sameItems(legacyFrame.order, order) }) });
}

// `of` has each once.
function isPermutation(ids, of) {
  const all = new Set(ids);
  return ids.length === of.length && of.every((id) => all.has(id));
}

// ── Nodes ────────────────────────────────────────────────────────────────────

/** Any node's, a frame layer's, and what starts as an instance's do, which what it
 *  resolves to is called by ("frame/model"). */
export function isTaken(doc, id) {
  let taken = !!boardOf(doc).legacyFrame?.layers.some((layer) => layer.id === id);
  walkNodes(doc, (node) => { taken ||= node.id === id || (node.type === "instance" && id.startsWith(`${node.id}/`)); });
  return taken;
}

const ATTACHABLE = ["image", "text", "shape"];

/** Attaches a node to a photo as its child `index`, by default the last. In
 *  `legacyFrame.order` it comes right after the child before it, or else right
 *  before the one after it. */
export function addAttached(doc, { layerId, node, index = null }) {
  const { type, children: before } = nodeOf(doc, layerId);
  if (type !== "image" || !Array.isArray(before)) throw new RangeError(`Nothing is attached to ${layerId}`);
  if (!ATTACHABLE.includes(node.type) || node.children !== undefined) throw new RangeError(`Not a node to attach: ${node.type}`);
  if (!isSoundId(node.id) || isTaken(doc, node.id)) throw new RangeError(`Not an id of its own: ${node.id}`);
  const at = index ?? before.length;
  if (!Number.isInteger(at) || at < 0 || at > before.length) throw new RangeError(`No such place among the children: ${at}`);

  const children = [...before.slice(0, at), node, ...before.slice(at)];
  const next = editNode(doc, layerId, (layer) => ({ ...layer, children }));
  if (!hasOrder(doc, layerId)) return next;
  const order = orderOf(doc);
  let place = order.length;
  if (at > 0) place = order.indexOf(before[at - 1].id) + 1;
  else if (before.length) place = order.indexOf(before[0].id);
  return withOrder(next, [...order.slice(0, place), node.id, ...order.slice(place)]);
}

// What an artboard refers to: its photo, what it hugs, and what its instances show.
function referredTo(board) {
  const instances = [];
  walkNodes({ artboards: [board] }, (node) => { if (node.type === "instance") instances.push(node); });
  return [board.driver, board.size.mode === "hug" ? board.size.target : null, ...slotTargets(instances)];
}

/** Takes a node away, with what is in it. What refers to one of them is changed
 *  first: the size that hugs an instance, the slot that shows a photo. The photos an
 *  instance showed stay, for the caller to place or to take away. */
export function removeNode(doc, id) {
  const gone = new Set([id]);
  walkNodes({ artboards: [nodeOf(doc, id)] }, (node) => gone.add(node.id));
  const inUse = referredTo(boardOf(doc)).find((of) => gone.has(of));
  if (inUse !== undefined) throw new RangeError(`Still in use: ${inUse}`);
  const next = editNode(doc, id, () => null);
  const { legacyFrame } = boardOf(doc);
  return legacyFrame ? withOrder(next, legacyFrame.order.filter((item) => item !== id)) : next;
}

/** Sets fields of a node; undefined takes one away. They are compared by value:
 *  an equal one stays the object it was. */
export function setNodeFields(doc, id, fields) {
  nodeOf(doc, id);
  return editNode(doc, id, (node) => withFields(node, fields, valueEquals));
}

/**
 * Puts a node's children in another order.
 * @param {string[]} ids    of all of them
 * @param {string[]} order  of all of today's layers, the frame's among them, for
 *   `legacyFrame.order`. Without it the frame's keep their places in it, and a
 *   stored order that reads as this one is left as it is
 */
export function reorderChildren(doc, parentId, ids, order = null) {
  const children = nodeOf(doc, parentId).children ?? [];
  const byId = new Map(children.map((node) => [node.id, node]));
  if (!isPermutation(ids, [...byId.keys()])) throw new RangeError(`Not the children of ${parentId}`);
  const nodes = sameItems(children, ids.map((id) => byId.get(id)));
  const next = nodes === children ? doc : editNode(doc, parentId, (parent) => ({ ...parent, children: nodes }));
  if (!hasOrder(doc, parentId)) {
    if (order) throw new RangeError("There is no order but that of the children");
    return next;
  }
  const all = orderOf(doc);
  const reads = (layers) => layers.filter((id) => byId.has(id)).every((id, i) => id === ids[i]);
  if (order) {
    if (!isPermutation(order, all) || !reads(order)) throw new RangeError("Not an order of these layers");
    return withOrder(next, order);
  }
  if (next === doc && reads(all)) return doc;
  const left = [...ids];
  return withOrder(next, all.map((id) => (byId.has(id) ? left.shift() : id)));
}

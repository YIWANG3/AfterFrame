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

import { findNode, isSoundId, valueEquals } from "../../../../shared/editDocument.mjs";

export const boardOf = (doc) => doc.artboards[0];

/** The photo the artboard hugs. */
export function photoOf(doc) {
  const { driver, children } = boardOf(doc);
  return children.find((node) => node.id === driver);
}

// ── Sharing what stays ───────────────────────────────────────────────────────

// `before`, where `after` has the same items.
function sameItems(before, after) {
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

// `doc` with what `edit` makes of one node; null takes it away.
function editNode(doc, id, edit) {
  const below = (holder) => {
    const nodes = holder.children.map((node) => {
      if (node.id === id) return edit(node);
      return Array.isArray(node.children) ? below(node) : node;
    });
    return patched(holder, { children: sameItems(holder.children, nodes.filter((node) => node !== null)) });
  };
  return patchBoard(doc, below(boardOf(doc)));
}

function nodeOf(doc, id) {
  const found = findNode(doc, id);
  if (!found) throw new RangeError(`No such node: ${id}`);
  return found.node;
}

// ── The slots of the artboard and the photo ──────────────────────────────────

/** The artboard, or the photo, with the members of `patch` (size, fill, style,
 *  masks …), compared by identity: to keep a slot's object, pass that object. Not
 *  for `children`: the commands for nodes keep today's order with them. */
export function patchBoard(doc, patch) {
  const board = boardOf(doc);
  const next = patched(board, patch);
  return next === board ? doc : { ...doc, artboards: doc.artboards.map((item) => (item === board ? next : item)) };
}

export function patchPhoto(doc, patch) {
  return editNode(doc, boardOf(doc).driver, (photo) => patched(photo, patch));
}

/**
 * Sets the photo's geometry to this very object, unless the one there is equal.
 * @param {(node: object) => object} rebase  what becomes of each node attached to
 *   the photo, in the same step. Without it they stay at their points of the photo
 */
export function setGeometry(doc, geometry, rebase = (node) => node) {
  const { geometry: before, children } = photoOf(doc);
  if (valueEquals(before, geometry)) return doc;
  return patchPhoto(doc, { geometry, children: sameItems(children, children.map((node) => rebase(node))) });
}

// ── Today's order ────────────────────────────────────────────────────────────

const hasOrder = (doc, id) => id === boardOf(doc).driver && !!boardOf(doc).legacyFrame;

// The ids of today's layers as legacyFromDoc reads them: what there is of what
// `order` names, then the rest. The two differ between the writing of the frame's
// layers, which are written as a whole, and the command that puts them in order.
function orderOf(doc) {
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

/** Attaches a node to a photo as its child `index`, by default the last. In
 *  `legacyFrame.order` it comes right after the child before it, or else right
 *  before the one after it. */
export function addAttached(doc, { layerId, node, index = null }) {
  const { type, children: before } = nodeOf(doc, layerId);
  if (type !== "image" || !Array.isArray(before)) throw new RangeError(`Nothing is attached to ${layerId}`);
  const taken = findNode(doc, node.id) || boardOf(doc).legacyFrame?.layers.some(({ id }) => id === node.id);
  if (!isSoundId(node.id) || taken) throw new RangeError(`Not an id of its own: ${node.id}`);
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

/** Takes a node away, with what is in it. */
export function removeNode(doc, id) {
  nodeOf(doc, id);
  if (id === boardOf(doc).driver) throw new RangeError("An artboard is not without its photo");
  const next = editNode(doc, id, () => null);
  const { legacyFrame } = boardOf(doc);
  return legacyFrame ? withOrder(next, legacyFrame.order.filter((item) => item !== id)) : next;
}

// What a node is, and what is in it, is for the other commands.
const NOT_FIELDS = ["id", "type", "children"];

/** Sets fields of a node; undefined takes one away. They are compared by value:
 *  an equal one stays the object it was. */
export function setNodeFields(doc, id, fields) {
  const node = nodeOf(doc, id);
  const fixed = NOT_FIELDS.find((key) => key in fields && !valueEquals(node[key], fields[key]));
  if (fixed) throw new RangeError(`Not a field of a node: ${fixed}`);
  return editNode(doc, id, (it) => patched(it, fields, valueEquals));
}

/**
 * Puts a node's children in another order.
 * @param {string[]} ids    of all of them
 * @param {string[]} order  of all of today's layers, the frame's among them, for
 *   `legacyFrame.order`. Without it the frame's keep their places in it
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
  if (order) {
    const attached = order.filter((id) => byId.has(id));
    if (!isPermutation(order, all) || attached.some((id, i) => id !== ids[i])) throw new RangeError("Not an order of these layers");
    return withOrder(next, order);
  }
  if (next === doc) return doc;
  const left = [...ids];
  return withOrder(next, all.map((id) => (byId.has(id) ? left.shift() : id)));
}

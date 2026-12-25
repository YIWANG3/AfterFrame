// What can be done to a document: functions from one document to the next that
// never write in the one they are given. A part a command leaves alone is the
// same object in both, and a command that changes nothing returns the document
// itself: the history goes by that, and so does what is memoized by a part of a
// document. Asking for what cannot be done is a bug of the caller's and throws a
// RangeError.

import { DEFAULT_FEATHER, findNode, isSoundId, slotTargets, valueEquals, walkNodes } from "../../../../shared/editDocument.mjs";
import { leavesOn } from "./nodeTree";

export const boardOf = (doc) => doc.artboards[0];

/** The photo the artboard hugs. An artboard of a fixed size may have none. */
export function photoOf(doc) {
  const { driver, children } = boardOf(doc);
  const photo = children.find((node) => node.id === driver);
  if (!photo) throw new RangeError("The artboard has no photo to hug");
  return photo;
}

/** The instance of the template on the artboard, or null. */
export const frameOf = (doc) => boardOf(doc).children.find(({ type }) => type === "instance") ?? null;

// ── Sharing what stays ───────────────────────────────────────────────────────

/** `before`, where `after` has the same items. */
export function sameItems(before, after) {
  return before.length === after.length && after.every((item, i) => item === before[i]) ? before : after;
}

/** The ids of `order`, with each of `again` above what it was above in `before` (or at
 *  the bottom): where a write puts back what it did not read. */
export function putBack(order, again, before) {
  let out = order.filter((id) => !again.includes(id));
  for (const id of again) {
    const below = before.slice(0, before.indexOf(id)).reverse().find((other) => out.includes(other));
    const at = out.indexOf(below) + 1;
    out = [...out.slice(0, at), id, ...out.slice(at)];
  }
  return out;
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

// What a node, or the artboard, is and what is in it are not fields to set: what is
// in it is the commands' for nodes.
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

// These nodes, each made what `map` makes of it, and a group's by what is in it.
const mapLeaves = (nodes, map) => sameItems(nodes, nodes.map((node) => (
  node.type === "group" ? patched(node, { children: mapLeaves(node.children, map) }) : map(node)
)));

// `after`, or the array `before` where that has the same: the same nodes, and groups that are
// as they were with the same in them.
function likeBefore(before, after) {
  return sameItems(before, after.map((node) => {
    const was = node.type === "group" ? before.find(({ id }) => id === node.id) : null;
    if (was?.type !== "group") return node;
    const next = { ...node, children: likeBefore(was.children, node.children) };
    return Object.keys(was).length === Object.keys(next).length && patched(was, next) === was ? was : next;
  }));
}

/**
 * What is attached to the photo, in groups there too, each made what `map` makes of it: a
 * group is what is in it, and another only where that is.
 * @param {object} like  a document whose array of them it is, where that has the same
 */
export function mapAttached(doc, map, like = null) {
  const { id, children } = photoOf(doc);
  const mapped = mapLeaves(children, map);
  if (mapped === children) return doc;
  const next = like ? likeBefore(photoOf(like).children, mapped) : mapped;
  return editNode(doc, id, (photo) => ({ ...photo, children: next }));
}

// ── The depth mask ───────────────────────────────────────────────────────────

/** The photo's one depth mask, by which something is behind its subject. */
export const DEPTH_MASK_ID = "depth";

/** That mask. `model`: { key, name } of what found the depth, where that is known. */
export const depthMask = ({ feather = null, model = null } = {}) => ({
  id: DEPTH_MASK_ID, kind: "depth", v: 1, feather: feather ?? DEFAULT_FEATHER, model,
});

const depthMaskOf = (doc) => photoOf(doc).masks.find(({ id }) => id === DEPTH_MASK_ID);

/** How softly what is behind the subject goes behind it: the depth mask's say. */
export const featherOf = (doc) => depthMaskOf(doc)?.feather ?? DEFAULT_FEATHER;

const hasLayerBehind = (doc) => leavesOn(doc, "photo").some(({ occlusion }) => occlusion?.mask === DEPTH_MASK_ID);

/** Sets that softness, and nothing else of the mask. There is a depth mask while a
 *  layer is behind the subject, and for a softness that is not the default: either
 *  there and back, the edit is what it was. */
export function patchFeather(doc, feather) {
  const { masks } = photoOf(doc);
  const mask = depthMaskOf(doc);
  if (feather === DEFAULT_FEATHER && !hasLayerBehind(doc)) {
    return mask ? patchPhoto(doc, { masks: masks.filter((item) => item !== mask) }) : doc;
  }
  if (!mask) return patchPhoto(doc, { masks: [...masks, depthMask({ feather })] });
  if (mask.feather === feather) return doc;
  return patchPhoto(doc, { masks: masks.map((item) => (item === mask ? { ...mask, feather } : item)) });
}

/**
 * How far behind the photo's subject something attached to it is: z in [0, 1), and 1 in
 * front of it (v1's zPosition, legacyLayers.attachedFromLegacy). The depth mask is there
 * while something is behind, as patchFeather has it. A group has no depth: each thing in it
 * has its own.
 */
export function setOcclusion(doc, id, z) {
  const node = leavesOn(doc, "photo").find((leaf) => leaf.id === id);
  if (!node) throw new RangeError(`Not attached to the photo: ${id}`);
  if (!(typeof z === "number" && z >= 0 && z <= 1)) throw new RangeError(`Not a place in front of or behind the subject: ${z}`);
  // A wash in front has no occlusion at all, a picture or text one of null (createShapeLayer).
  const front = node.type === "shape" ? undefined : null;
  const out = setNodeFields(doc, id, { occlusion: z < 1 ? { mask: DEPTH_MASK_ID, invert: false, z } : front });
  return out === doc ? doc : patchFeather(out, featherOf(out));
}

// `of` has each once.
function isPermutation(ids, of) {
  const all = new Set(ids);
  return ids.length === of.length && of.every((id) => all.has(id));
}

// ── Nodes ────────────────────────────────────────────────────────────────────

/** Any node's, and what starts as an instance's do, which what it resolves to is
 *  called by ("frame/model"). */
export function isTaken(doc, id) {
  let taken = false;
  walkNodes(doc, (node) => { taken ||= node.id === id || (node.type === "instance" && id.startsWith(`${node.id}/`)); });
  return taken;
}

const ATTACHABLE = ["image", "text", "shape"];

/** Attaches a node to a photo as its child `index`, by default the last. */
export function addAttached(doc, { layerId, node, index = null }) {
  const { type, children: before } = nodeOf(doc, layerId);
  if (type !== "image" || !Array.isArray(before)) throw new RangeError(`Nothing is attached to ${layerId}`);
  if (!ATTACHABLE.includes(node.type) || node.children !== undefined) throw new RangeError(`Not a node to attach: ${node.type}`);
  if (!isSoundId(node.id) || isTaken(doc, node.id)) throw new RangeError(`Not an id of its own: ${node.id}`);
  const at = index ?? before.length;
  if (!Number.isInteger(at) || at < 0 || at > before.length) throw new RangeError(`No such place among the children: ${at}`);

  const children = [...before.slice(0, at), node, ...before.slice(at)];
  return editNode(doc, layerId, (layer) => ({ ...layer, children }));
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
  return editNode(doc, id, () => null);
}

/** Sets fields of a node; undefined takes one away. They are compared by value:
 *  an equal one stays the object it was. */
export function setNodeFields(doc, id, fields) {
  nodeOf(doc, id);
  return editNode(doc, id, (node) => withFields(node, fields, valueEquals));
}

/** Puts a node's children in another order: `ids` are all of them. */
export function reorderChildren(doc, parentId, ids) {
  const children = nodeOf(doc, parentId).children ?? [];
  const byId = new Map(children.map((node) => [node.id, node]));
  if (!isPermutation(ids, [...byId.keys()])) throw new RangeError(`Not the children of ${parentId}`);
  const nodes = sameItems(children, ids.map((id) => byId.get(id)));
  return nodes === children ? doc : editNode(doc, parentId, (parent) => ({ ...parent, children: nodes }));
}

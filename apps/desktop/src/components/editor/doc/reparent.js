// Layers put in another place of the document: into a group or out of it, onto the photo or
// off it (docs/edit-document.md, 3.8 and 8.13). What goes to the other side is made one of
// that side (sides.js) and stays where it is seen; what stays on its side is the node it was.
// A group goes with all that is in it, and one that is left with nothing goes away.
//
// As in layerCommands.js a command never writes in the document it is given. One that cannot
// be done, whatever the reason, returns that document: whyNotAcross says it of the two that
// have a name in a menu (layerActions.js), and of a row dragged there is nothing to say.
//
// `ctx` is sides.js's. No command here writes down what crossed: its caller does, once it is
// a step (crossings.note).

import { boardOf, removeNode } from "./commands";
import { moveSiblings } from "./layerCommands";
import { MAX_GROUP_DEPTH, childrenOf, groupDepthOf, placeIn, topmost, withChildren, withoutEmptyGroups } from "./nodeTree";
import { canConvert, convertNode, firstRefusal, placeOnBoard, placeOnPhoto, putConverted } from "./sides";

const isGroup = (node) => node.type === "group";

// How many groups what is put in this one is in; none in the photo or the artboard.
function groupsAt(doc, parentId) {
  const { node, groups } = placeIn(doc, parentId);
  return groups.length + (isGroup(node) ? 1 : 0);
}

/**
 * These, none of them on the side `to`, taken there: each over the one before, where what
 * comes to that side goes (placeOnPhoto, placeOnBoard). `isBehindAgain`: onto the photo, as
 * far behind the subject as they were when they left it; else in front of it. The groups that
 * leaves with nothing stay.
 */
export function across(doc, ids, to, ctx, { isBehindAgain = true } = {}) {
  const parts = ids.map((id) => convertNode(placeIn(doc, id).node, to, ctx));
  let out = ids.reduce((now, id) => removeNode(now, id), doc);
  let place = to === "photo" ? placeOnPhoto(out) : placeOnBoard(out);
  for (const { node, depths } of parts) {
    out = putConverted(out, node, place, isBehindAgain ? depths : []);
    place = { ...place, above: node.id };
  }
  return out;
}

// ── Onto the photo and off it ────────────────────────────────────────────────

/** Why these cannot go to the side `to`, "photo" or "board" (canConvert's reasons), null where
 *  they can: what is there already stays as it is, so long as something is not. The photo and
 *  the artboard are no layers to take anywhere ("none"). */
export function whyNotAcross(doc, ids, to, ctx) {
  const reasons = topmost(doc, ids).map((id) => canConvert(doc, id, to, ctx)).map((reason) => (reason === "main" ? "none" : reason));
  const others = reasons.filter((reason) => reason !== "there");
  if (!others.length) return reasons.length ? "there" : "none";
  return firstRefusal(others);
}

function takenAcross(doc, ids, to, ctx) {
  if (whyNotAcross(doc, ids, to, ctx)) return doc;
  const others = topmost(doc, ids).filter((id) => placeIn(doc, id).side !== to);
  return withoutEmptyGroups(across(doc, others, to, ctx), doc);
}

/** These attached to the photo, over what is on it, each as far behind the subject as it was
 *  when it last left the photo. */
export const attachToImage = (doc, ids, ctx) => takenAcross(doc, ids, "photo", ctx);

/** These off the photo and on the artboard, right under the lowest of the user's own there. A
 *  camera's logo is the camera's from here on only with all of `ctx.env` (sides.waitsForEnv). */
export const detachFromImage = (doc, ids, ctx) => takenAcross(doc, ids, "board", ctx);

// ── Into another parent ──────────────────────────────────────────────────────

// Whether this one can be in `parentId`, which can have things in it: where it is now
// anything but the photo and the artboard can. A template's instance is nowhere but on the
// artboard, and a wash in no group (one that an agent put in one can leave it), nor on
// another side.
function canBeIn(doc, id, parentId, ctx) {
  const place = placeIn(doc, id);
  if (!place?.parent || id === boardOf(doc).driver) return false;
  if (place.parent.id === parentId) return true;
  const { node, groups } = placeIn(doc, parentId);
  if (parentId === id || groups.includes(id)) return false;
  const depth = groupDepthOf(place.node);
  if (depth > 0 && depth + groupsAt(doc, parentId) > MAX_GROUP_DEPTH) return false;
  const side = sideIn(doc, parentId);
  const reason = canConvert(doc, id, side, ctx);
  return reason === null || reason === "there" || (reason === "wash" && place.side === side && !isGroup(node));
}

// The side of what is in it. The photo itself is on the artboard's.
const sideIn = (doc, parentId) => (parentId === boardOf(doc).driver ? "photo" : placeIn(doc, parentId).side);

// These, all of the side `parentId` is of, together in it: right over what stays of it at or
// under `under`, null for the bottom. In the order they are given. None is gone in between:
// an artboard's size can hug the instance that is moved (removeNode).
function gatheredIn(doc, ids, parentId, under) {
  const chosen = new Set(ids);
  const stays = ({ id }) => !chosen.has(id);
  const siblings = childrenOf(doc, parentId);
  const below = siblings.slice(0, siblings.findIndex(({ id }) => id === under) + 1).filter(stays).length;
  const places = ids.map((id) => placeIn(doc, id));
  const parents = new Set(places.map(({ parent }) => parent.id));
  const without = [...parents].reduce((now, id) => withChildren(now, id, childrenOf(now, id).filter(stays)), doc);
  const rest = childrenOf(without, parentId);
  return withChildren(without, parentId, [...rest.slice(0, below), ...places.map(({ node }) => node), ...rest.slice(below)]);
}

/**
 * These in the photo, the artboard or a group, together, in the order they are drawn, right
 * over `above`, one of what is in it; null is under all of that, on the artboard right over
 * the photo. Over one that moves itself is over the next one under it that does not. What
 * comes onto the photo is as far behind the subject as it was when it left it. In a group that
 * is seen through it is seen through as well, and out of it no more: that is the group's.
 *
 * The document itself where one of them cannot be there (canBeIn), or they are there.
 */
export function reparent(doc, ids, { parentId, above = null }, ctx) {
  const moved = topmost(doc, ids);
  const siblings = childrenOf(doc, parentId);
  if (!siblings || !moved.every((id) => canBeIn(doc, id, parentId, ctx))) return doc;
  if (moved.every((id) => placeIn(doc, id).parent.id === parentId)) return moveSiblings(doc, moved, { parentId, above });

  const { id: boardId, driver } = boardOf(doc);
  const under = above ?? (parentId === boardId ? driver : null);
  if (under !== null && !siblings.some(({ id }) => id === under)) return doc;
  const side = sideIn(doc, parentId);
  const here = across(doc, moved.filter((id) => placeIn(doc, id).side !== side), side, ctx);
  return withoutEmptyGroups(gatheredIn(here, moved, parentId, under), doc);
}

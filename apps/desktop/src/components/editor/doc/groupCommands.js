// Layers put in a group and taken out of one (docs/edit-document.md, 3.8), as Sketch does it.
// A group is on one side, the photo's or the artboard's, with all that is in it. As in
// layerCommands.js a command never writes in the document it is given, and one that cannot be
// done returns that document: whyNotGrouped says why (layerActions.js).

import { createGroup, isSoundId } from "../../../../shared/editDocument.mjs";
import { isTaken } from "./commands";
import { MAX_GROUP_DEPTH, gathered, groupDepthOf, placeIn, topmost, withChildren, withoutEmptyGroups } from "./nodeTree";
import { across } from "./reparent";
import { canConvert, firstRefusal } from "./sides";

// Where the lowest of these is, and a group of them with it. What is on the photo is under all
// that is on the artboard: of some of both it is on the photo. A template's element, which is
// in no group, is nowhere.
const lowestOf = (doc, chosen) => placeIn(doc, chosen[0]) ?? { side: "board", groups: [] };

/** Why these cannot be put in a group (canConvert's reasons, and "deep": there would be more
 *  than MAX_GROUP_DEPTH one in another), null where they can. */
export function whyNotGrouped(doc, ids, ctx) {
  const chosen = topmost(doc, ids);
  if (!chosen.length) return "none";
  const { side, groups } = lowestOf(doc, chosen);
  const reasons = chosen.map((id) => canConvert(doc, id, side, ctx)).filter((reason) => reason !== "there");
  const depth = groups.length + 1 + Math.max(...chosen.map((id) => groupDepthOf(placeIn(doc, id)?.node ?? {})));
  return firstRefusal([...reasons, depth > MAX_GROUP_DEPTH ? "deep" : null]);
}

/**
 * These in a group of their own, where the lowest of them is, in the order they are drawn. Of
 * some on the photo and some on the artboard, those on the artboard are attached to the photo:
 * where they are seen, and in front of the subject, as they are.
 * @param {{ id, name }} group  its id (textState.newGroupId), and its name, null for none
 */
export function groupNodes(doc, ids, ctx, { id, name = null }) {
  if (whyNotGrouped(doc, ids, ctx)) return doc;
  if (!isSoundId(id) || isTaken(doc, id)) throw new RangeError(`Not an id of its own: ${id}`);
  const chosen = topmost(doc, ids);
  const { side } = lowestOf(doc, chosen);
  const others = chosen.filter((other) => placeIn(doc, other).side !== side);
  const here = withoutEmptyGroups(across(doc, others, side, ctx, { isBehindAgain: false }), doc);
  return gathered(here, chosen, createGroup({ id, name }));
}

// ── Out of it again ──────────────────────────────────────────────────────────

/** Those of these that are groups. */
export const groupsOf = (doc, ids) => [...new Set(ids)].filter((id) => placeIn(doc, id)?.node.type === "group");

// A percentage of a percentage. Between nothing and 1 % it is 1, as setOpacity has it.
function faded(own, by) {
  const opacity = ((own ?? 100) * by) / 100;
  return opacity > 0 ? Math.max(1, opacity) : 0;
}

const HAS_BACKGROUND = ["solid", "gradient"];

// A node seen through as much as it was in its group, and hidden with it. A text's background
// is drawn by an opacity of its own (layerRaster.drawTextBackground).
function released(node, { opacity, visible }) {
  const isHidden = visible === false && node.visible !== false;
  if (!isHidden && opacity === 100) return node;
  const hasBackground = node.type === "text" && HAS_BACKGROUND.includes(node.bgMode);
  return {
    ...node,
    ...(isHidden ? { visible: false } : null),
    ...(opacity === 100 ? null : { opacity: faded(node.opacity, opacity), ...(hasBackground ? { bgOpacity: faded(node.bgOpacity, opacity) } : null) }),
  };
}

/**
 * The groups among these undone: what is in each is where the group was, in its order, as seen
 * through as it was and hidden with it. Not locked with it, as in Sketch. Where they are over
 * one another, or a text over its background, the group was seen through as one and each is by
 * itself from then on: no field of theirs says otherwise.
 */
export function ungroupNodes(doc, ids) {
  const out = groupsOf(doc, ids).reduce((now, id) => {
    const { node, parent } = placeIn(now, id);
    return withChildren(now, parent.id, parent.children.flatMap((child) => (child === node ? node.children.map((leaf) => released(leaf, node)) : [child])));
  }, doc);
  return withoutEmptyGroups(out, doc);
}

/** What is selected once these were undone, of the document before and after: what was in
 *  them. */
export const freed = (before, after, ids) => topmost(after, groupsOf(before, ids).flatMap((id) => placeIn(before, id).node.children.map((child) => child.id)));

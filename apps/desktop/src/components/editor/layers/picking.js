// What a press on the stage chooses, where there are groups: a layer's group first, and what
// is in it a double click further in, as in Figma and Sketch. Which group is open is said
// nowhere: it is the one what is selected is in, so the next thing in it is one click away,
// and a click outside it is out of it.
//
// `selected` is the editor's Set of ids and `leafId` the layer that was hit (nodeTree.js's
// leaves): a template's element, its instance and the photo are in no group.

import { FRAME_ID } from "../../../../shared/editRecipe.mjs";
import { componentOf, frameOf, kindOfElement } from "../doc/frameCommands";
import { placeIn, toggled } from "../doc/nodeTree";

const NONE = Object.freeze([]);
const groupsOf = (doc, id) => placeIn(doc, id)?.groups ?? NONE;

// What a press on a leaf can be of: the groups it is in, the outermost first, and itself.
const levelsOf = (doc, leafId) => [...groupsOf(doc, leafId), leafId];

// The groups that all that is selected is in, the outermost first.
function openGroups(doc, selected) {
  const [first = NONE, ...others] = [...selected].map((id) => groupsOf(doc, id));
  const end = first.findIndex((id, i) => others.some((groups) => groups[i] !== id));
  return end < 0 ? first : first.slice(0, end);
}

/** What a press on a leaf is of: what is selected of it and its groups, and where nothing is,
 *  the outermost of them that is not open. */
export function targetOf(doc, selected, leafId) {
  const levels = levelsOf(doc, leafId);
  const own = levels.find((id) => selected.has(id));
  if (own !== undefined) return own;
  const open = openGroups(doc, selected);
  // A leaf is in no list of groups, so there is always one that is not open.
  return levels.find((id, i) => id !== open[i]);
}

/**
 * A press on a leaf, with ⇧ (`toggle`: in the selection or out of it) or ⌘ (`deep`: the leaf
 * itself, whatever it is in), or both. → { next, drags, released }
 *   next: what is selected from then on, `selected` itself where that is no other
 *   drags: whether what is selected can be dragged by it: not by what it took out
 *   released: what is selected if it is let go of where it was pressed, null for no other. A
 *     press on one of several is the beginning of a drag of them all, or a click on that one
 */
export function press(doc, selected, leafId, { toggle = false, deep = false } = {}) {
  const target = deep ? leafId : targetOf(doc, selected, leafId);
  if (toggle) {
    const next = toggled(doc, selected, target);
    return { next, drags: next.has(target), released: null };
  }
  if (selected.has(target)) return { next: selected, drags: true, released: selected.size > 1 ? new Set([target]) : null };
  return { next: new Set([target]), drags: true, released: null };
}

/**
 * A double click on a leaf: one level further in than what is selected of it, and at the leaf
 * itself its words are typed in, where it is a text. → { select, edit }
 *   select: a Set, or null where what is selected stays
 *   edit: whether to type in it
 */
export function entered(doc, selected, leafId) {
  const levels = levelsOf(doc, leafId);
  const at = levels.findIndex((id) => selected.has(id));
  if (at < 0) return { select: new Set([targetOf(doc, selected, leafId)]), edit: false };
  if (at < levels.length - 1) return { select: new Set([levels[at + 1]]), edit: false };
  return { select: selected.size > 1 ? new Set([leafId]) : null, edit: isText(doc, leafId) };
}

function isText(doc, id) {
  const place = placeIn(doc, id);
  if (place) return place.node.type === "text";
  const frame = frameOf(doc);
  const key = String(id).startsWith(`${FRAME_ID}/`) ? id.slice(FRAME_ID.length + 1) : null;
  return !!frame && key !== null && kindOfElement(componentOf(doc, frame), key).type === "text";
}

/** Esc: the group all that is selected is in, then nothing; null where nothing is selected,
 *  and it is for whatever else Esc does. */
export function escaped(doc, selected) {
  if (!selected.size) return null;
  const group = openGroups(doc, selected).at(-1);
  return new Set(group === undefined ? [] : [group]);
}

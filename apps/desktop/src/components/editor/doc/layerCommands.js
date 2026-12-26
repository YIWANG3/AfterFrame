// What the layers panel does to a document, by the ids of its rows (docs/edit-document.md,
// section 8): the artboard's, its photo's, a node's attached to the photo or on the
// artboard, in groups there too, a group's, the template's instance's and its elements'
// ("frame/model"). As in commands.js a command never writes in the document it is given, and
// one that changes nothing returns it. An id that names nothing, or nothing any more, is none.

import { FRAME_ID } from "../../../../shared/editRecipe.mjs";
import { boardOf, featherOf, patchFeather, removeNode, reorderChildren, setBoardChildren, setNodeFields } from "./commands";
import { componentOf, frameOf, patchOverride, removeFrame, setHidden } from "./frameCommands";
import { atLeastOne, childrenOf, placeIn, topmost, withoutEmptyGroups } from "./nodeTree";
import { elementKeys } from "./resolveInstance";

const ELEMENT = `${FRAME_ID}/`;
const isElementId = (id) => typeof id === "string" && id.startsWith(ELEMENT);
const keyOf = (id) => id.slice(ELEMENT.length);

/** What an id names in `doc`: "artboard", "photo", "attached" (to the photo, in groups there
 *  too), "group" (on either side), "instance" (the template's), "element" (one its template
 *  has, deleted or not; one that was detached is a node with an id of its own, and there is
 *  none of the old id), "placed" (the user's own on the artboard, in groups there too), or
 *  null. */
export function kindOf(doc, id) {
  const { id: boardId, driver } = boardOf(doc);
  if (id === boardId) return "artboard";
  if (id === driver) return "photo";
  if (isElementId(id)) {
    const frame = frameOf(doc);
    const isOne = !!frame && elementKeys(componentOf(doc, frame)).includes(keyOf(id)) && !frame.detached?.includes(keyOf(id));
    return isOne ? "element" : null;
  }
  const place = placeIn(doc, id);
  if (!place) return null;
  if (["group", "instance"].includes(place.node.type)) return place.node.type;
  return place.side === "photo" ? "attached" : "placed";
}

const NODES = ["attached", "placed", "group", "instance"];

// A field of nodes, and of elements by their overrides. With its instance, an element is
// as the instance is and keeps no say of its own. The photo and the artboard have none.
function setFlag(doc, ids, field, value) {
  const chosen = new Set(ids);
  const withFrame = frameOf(doc) && chosen.has(frameOf(doc).id);
  let out = doc;
  for (const id of chosen) {
    const kind = kindOf(out, id);
    if (NODES.includes(kind)) out = setNodeFields(out, id, { [field]: value });
    else if (kind === "element" && !withFrame) out = patchOverride(out, keyOf(id), { [field]: value });
  }
  return out;
}

/** Shows or hides these. A hidden node stays in the document: it is only not drawn. */
export const setShown = (doc, ids, shown) => setFlag(doc, ids, "visible", !!shown);

/** Locks or unlocks these: a locked one is not moved on the stage. */
export const setLocked = (doc, ids, locked) => setFlag(doc, ids, "locked", !!locked);

/** How opaque these are, in percent, each by itself: a layer, a wash and a group by their own,
 *  an element by its override. The photo, the artboard and the template's instance have none
 *  to set. An element with none in its override gets one, also of what it is seen with: what
 *  its template gives it goes by the photo (resolveInstance), and only a layout has it. Who
 *  has one leaves out those that are that opaque already. */
export function setOpacity(doc, ids, value) {
  if (!(typeof value === "number" && value >= 0 && value <= 100)) throw new RangeError(`Not a percentage: ${value}`);
  const opacity = atLeastOne(value);
  let out = doc;
  for (const id of new Set(ids)) {
    const kind = kindOf(out, id);
    if (["attached", "placed", "group"].includes(kind)) out = setNodeFields(out, id, { opacity });
    else if (kind === "element") out = patchOverride(out, keyOf(id), { opacity });
  }
  return out;
}

// What these have of a field, each that has a say of its own: as setFlag goes.
function flagsOf(doc, ids, field) {
  const frame = frameOf(doc);
  const withFrame = frame && ids.includes(frame.id);
  return [...new Set(ids)].flatMap((id) => {
    const kind = kindOf(doc, id);
    if (NODES.includes(kind)) return [placeIn(doc, id).node[field]];
    if (kind === "element" && !withFrame) return [frame.overrides[keyOf(id)]?.[field]];
    return [];
  });
}

/** What showing or hiding these at once does: true hides them (one of them is shown),
 *  false shows them, null where none of them can be (the photo, the artboard). */
export function hidesOf(doc, ids) {
  const shown = flagsOf(doc, ids, "visible").map((visible) => visible !== false);
  return shown.length ? shown.includes(true) : null;
}

/** Likewise of locking: true locks them (one of them is not), false unlocks them. */
export function locksOf(doc, ids) {
  const locked = flagsOf(doc, ids, "locked").map((value) => value === true);
  return locked.length ? locked.includes(false) : null;
}

/** ⇧⌘H: hides these if one of them is shown, else shows them all. */
export function toggleShown(doc, ids) {
  const hides = hidesOf(doc, ids);
  return hides === null ? doc : setShown(doc, ids, !hides);
}

/** ⇧⌘L: locks these if one of them is not, else unlocks them all. */
export function toggleLocked(doc, ids) {
  const locks = locksOf(doc, ids);
  return locks === null ? doc : setLocked(doc, ids, locks);
}

/** Whether a row's node can be named: the photo's and every node's, not an element's of a
 *  template or the artboard's. */
export const canRename = (doc, id) => {
  const kind = kindOf(doc, id);
  return kind === "photo" || NODES.includes(kind);
};

/** Whether deleteNodes takes this away: a node, or an element of a template; not the
 *  photo, nor the artboard. */
export const deletable = (doc, id) => [...NODES, "element"].includes(kindOf(doc, id));

/** Whether deleteNodes takes something of these away. */
export const deletesOf = (doc, ids) => ids.some((id) => deletable(doc, id));

/** A node's name, without the spaces around it; none is no name, which is what a row is
 *  called by otherwise. An element's is its template's, and the artboard has none here. */
export function renameNode(doc, id, name) {
  const kind = kindOf(doc, id);
  if (kind !== "photo" && !NODES.includes(kind)) return doc;
  const trimmed = typeof name === "string" ? name.trim() : "";
  return setNodeFields(doc, id, { name: trimmed || null });
}

// `of` has each once.
function isPermutation(ids, of) {
  const all = new Set(ids);
  return ids.length === of.length && all.size === of.length && of.every((id) => all.has(id));
}

// What is in the photo, a group or the artboard, but not the artboard's photo: their ids in
// the order they are drawn, hidden ones too. Null of anything else.
const orderIn = (doc, parentId) => childrenOf(doc, parentId)?.map(({ id }) => id).filter((id) => id !== boardOf(doc).driver) ?? null;

// The artboard's children in this order, its photo at the bottom, where it is fixed
// (docs/edit-document.md 8.2 and the end of 13.3; validateDoc's driver-order).
function orderBoard(doc, ids) {
  const { id: boardId, driver, children } = boardOf(doc);
  const byId = new Map(children.map((node) => [node.id, node]));
  const order = ids.filter((id) => id !== driver);
  if (!isPermutation(order, orderIn(doc, boardId))) throw new RangeError("Not the children of the artboard");
  return setBoardChildren(doc, [...(byId.has(driver) ? [byId.get(driver)] : []), ...order.map((id) => byId.get(id))]);
}

/** The children of the photo, of a group, or of the artboard, in this order: all of them, the
 *  hidden ones too. On the artboard the photo stays at the bottom wherever it is given. A
 *  template's elements are in its order. */
export function orderSiblings(doc, parentId, ids) {
  if (parentId === boardOf(doc).id) return orderBoard(doc, ids);
  return childrenOf(doc, parentId) ? reorderChildren(doc, parentId, ids) : doc;
}

/** These of the children of the photo, a group or the artboard, together right over `above`,
 *  another of them, in the order they are drawn; null is under all the others, on the artboard
 *  right over its photo. Over one that moves itself is over the next one under it that does
 *  not. What is not in `parentId` stays where it is. */
export function moveSiblings(doc, ids, { parentId, above = null }) {
  const order = orderIn(doc, parentId);
  const { id: boardId, driver } = boardOf(doc);
  const under = parentId === boardId && above === driver ? null : above;
  if (!order || (under !== null && !order.includes(under))) return doc;
  const chosen = new Set(ids);
  const stay = order.filter((id) => !chosen.has(id));
  const below = order.slice(0, order.indexOf(under) + 1).filter((id) => !chosen.has(id)).length;
  return orderSiblings(doc, parentId, [...stay.slice(0, below), ...order.filter((id) => chosen.has(id)), ...stay.slice(below)]);
}

// `order` with each of `chosen` one place on (`by` 1) or back (-1), a hidden one being a
// place as any other: they keep their order among themselves, and one at the end stays,
// with those of them right behind it.
function stepped(order, chosen, by) {
  const out = [...order];
  let stays = by > 0 ? out.length : -1;
  const at = by > 0 ? out.map((_, i) => out.length - 1 - i) : out.map((_, i) => i);
  for (const i of at) {
    if (!chosen.has(out[i])) continue;
    if (i + by === stays) {
      stays = i;
      continue;
    }
    [out[i], out[i + by]] = [out[i + by], out[i]];
  }
  return out;
}

/** Each of these one place up (`by` 1, drawn over one more) or down (-1) among its
 *  siblings, what is attached to the photo, on the artboard or in a group with it: at the end
 *  of a group it stays, it does not leave it. */
export function stepSiblings(doc, ids, by) {
  const chosen = new Set(ids);
  const parents = new Set([...chosen].flatMap((id) => placeIn(doc, id)?.parent?.id ?? []));
  let out = doc;
  for (const parentId of parents) out = orderSiblings(out, parentId, stepped(orderIn(doc, parentId), chosen, Math.sign(by)));
  return out;
}

/** Takes these away: a node with what is in it, and the groups that leaves with nothing; the
 *  template with its margins and background, what the user put on the artboard staying; an
 *  element as the template's Delete has it (hidden of the instance). An element of a template
 *  that goes too, before or after it, or that there is none of, is nothing more. As a write
 *  of the layers has it, the depth mask goes with the last layer behind the subject. */
export function deleteNodes(doc, ids) {
  let out = doc;
  for (const id of topmost(doc, ids)) {
    // Of what is left: once the template is gone, its elements are none.
    const kind = kindOf(out, id);
    if (["attached", "placed", "group"].includes(kind)) out = removeNode(out, id);
    else if (kind === "instance") out = removeFrame(out, { keepPlaced: true });
    else if (kind === "element") out = setHidden(out, keyOf(id), true);
  }
  if (out === doc) return doc;
  out = withoutEmptyGroups(out, doc);
  return patchFeather(out, featherOf(out));
}

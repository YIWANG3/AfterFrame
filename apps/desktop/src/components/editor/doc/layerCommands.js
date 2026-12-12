// What the layers panel does to a document, by the ids of its rows (docs/edit-document.md,
// section 8): the artboard's, its photo's, a node's attached to the photo or on the
// artboard, the template's instance's and its elements' ("frame/model"). As in
// commands.js a command never writes in the document it is given, and one that changes
// nothing returns it. An id that names nothing, or nothing any more, is none.

import { boardOf, featherOf, patchFeather, removeNode, reorderChildren, setBoardChildren, setNodeFields } from "./commands";
import { componentOf, frameOf, patchOverride, removeFrame, setHidden } from "./frameCommands";
import { FRAME_ID } from "./legacy";
import { elementKeys } from "./resolveInstance";

const ELEMENT = `${FRAME_ID}/`;
const isElementId = (id) => typeof id === "string" && id.startsWith(ELEMENT);
const keyOf = (id) => id.slice(ELEMENT.length);

/** What an id names in `doc`: "artboard", "photo", "attached" (to the photo), "instance"
 *  (the template's), "element" (one its template has, deleted or not), "placed" (the
 *  user's own on the artboard), or null. */
export function kindOf(doc, id) {
  const { id: boardId, driver, children } = boardOf(doc);
  if (id === boardId) return "artboard";
  if (id === driver) return "photo";
  if (isElementId(id)) {
    const frame = frameOf(doc);
    return frame && elementKeys(componentOf(doc, frame)).includes(keyOf(id)) ? "element" : null;
  }
  const photo = children.find((node) => node.id === driver);
  if (photo?.children?.some((node) => node.id === id)) return "attached";
  const node = children.find((other) => other.id === id);
  if (!node) return null;
  return node.type === "instance" ? "instance" : "placed";
}

const NODES = ["attached", "placed", "instance"];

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

// A node attached to the photo or on the artboard.
function nodeIn(doc, id) {
  const { driver, children } = boardOf(doc);
  const photo = children.find((node) => node.id === driver);
  return children.find((node) => node.id === id) ?? photo?.children?.find((node) => node.id === id);
}

// What these have of a field, each that has a say of its own: as setFlag goes.
function flagsOf(doc, ids, field) {
  const frame = frameOf(doc);
  const withFrame = frame && ids.includes(frame.id);
  return [...new Set(ids)].flatMap((id) => {
    const kind = kindOf(doc, id);
    if (NODES.includes(kind)) return [nodeIn(doc, id)[field]];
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

// What is on the artboard but its photo, in the order it is drawn, hidden ones too.
const boardOrder = (doc) => boardOf(doc).children.filter((node) => node.id !== boardOf(doc).driver).map(({ id }) => id);

// The artboard's children in this order, its photo at the bottom, where it is fixed (U1,
// docs/edit-document.md 8.2 and the end of 13.3; validateDoc's driver-order).
function orderBoard(doc, ids) {
  const { driver, children } = boardOf(doc);
  const byId = new Map(children.map((node) => [node.id, node]));
  const order = ids.filter((id) => id !== driver);
  if (!isPermutation(order, boardOrder(doc))) throw new RangeError("Not the children of the artboard");
  return setBoardChildren(doc, [...(byId.has(driver) ? [byId.get(driver)] : []), ...order.map((id) => byId.get(id))]);
}

/** The children of the photo, or of the artboard, in this order: all of them, the hidden
 *  ones too. On the artboard the photo stays at the bottom wherever it is given. A
 *  template's elements are in its order. */
export function orderSiblings(doc, parentId, ids) {
  const { id: boardId, driver } = boardOf(doc);
  if (parentId === driver) return reorderChildren(doc, parentId, ids);
  if (parentId === boardId) return orderBoard(doc, ids);
  return doc;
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
 *  siblings: what is attached to the photo among the others, what is on the artboard
 *  among what is there. */
export function stepSiblings(doc, ids, by) {
  const chosen = new Set(ids);
  const { driver } = boardOf(doc);
  const photo = boardOf(doc).children.find((node) => node.id === driver);
  let out = doc;
  const attached = (photo?.children ?? []).map(({ id }) => id);
  if (attached.some((id) => chosen.has(id))) out = reorderChildren(out, driver, stepped(attached, chosen, Math.sign(by)));
  const onBoard = boardOrder(out);
  if (onBoard.some((id) => chosen.has(id))) out = orderBoard(out, stepped(onBoard, chosen, Math.sign(by)));
  return out;
}

/** Takes these away: a node with what is in it; the template with its margins and
 *  background, what the user put on the artboard staying; an element as the template's
 *  Delete has it (hidden of the instance). An element of a template that goes too, before
 *  or after it, or that there is none of, is nothing more. As a write of the layers has
 *  it, the depth mask goes with the last layer behind the subject. */
export function deleteNodes(doc, ids) {
  let out = doc;
  for (const id of new Set(ids)) {
    // Of what is left: once the template is gone, its elements are none.
    const kind = kindOf(out, id);
    if (kind === "attached" || kind === "placed") out = removeNode(out, id);
    else if (kind === "instance") out = removeFrame(out, { keepPlaced: true });
    else if (kind === "element") out = setHidden(out, keyOf(id), true);
  }
  return out === doc ? doc : patchFeather(out, featherOf(out));
}

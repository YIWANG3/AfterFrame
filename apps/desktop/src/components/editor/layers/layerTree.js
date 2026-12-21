// The layers panel's tree (docs/edit-document.md, 8.2): the whole document, what is
// drawn last at the top. The artboard, then what is on it, its photo always at the
// bottom; a template's instance with its elements under it while it is open, the photo
// with what is attached to it. Pure functions of the document and of where its layout
// puts things (doc/layout.js); none of the panel's own state but which rows are open.
//
// A row: { id, kind, type, icon, parentId, depth, name, label, auto, visible, locked,
//   lockedBy, draggable, hasChildren, expanded, marks }
//   kind: "artboard", a node's type ("image", "text", "shape", "instance", "group") or
//     "element"; type: the node's type, an element's too (null for the artboard)
//   icon: what kind of thing it shows ("artboard", "photo", "text", "sticker", "logo",
//     "overlay", "frame", "group")
//   name: the node's own, null without one; label: what the row says; auto: what it
//     says without a name of its own (what a name cleared goes back to)
//   marks: { lut, depth } of the photo, { z } of what is attached to it and goes behind
//     its subject (null where it does not), { changed } of a template's element the user
//     changed and of its instance where one is changed or deleted (doc/overrides.js)
//   lockedBy: of an element, its instance's id where that is locked, and the element with
//     it (lockedIds); else null

import { walkNodes } from "../../../../shared/editDocument.mjs";
import { boardOf } from "../doc/commands";
import { componentOf } from "../doc/frameCommands";
import { lutToLegacy } from "../doc/legacy";
import { changesOf, isChanged } from "../doc/overrides";
import { elementKeys } from "../doc/resolveInstance";
import { artboardLabel, englishLabels, instanceLabel, isLogo, nodeLabel, photoLabel, templateName } from "./layerLabels";

const NO_MARKS = Object.freeze({ lut: false, depth: false, z: null, changed: false });
const NONE = Object.freeze(new Set());

// What a node shows, for its row's icon. An element's has no source: a picture in a
// template is a logo.
const ICONS = { text: "text", shape: "overlay", instance: "frame", group: "group" };
const iconOf = (node) => (node.type === "image" ? (!node.source || isLogo(node) ? "logo" : "sticker") : ICONS[node.type] ?? "group");

// The artboard's children as the panel lists them: the last drawn first, its photo last.
function listed(board) {
  const photo = board.children.filter(({ id }) => id === board.driver);
  return [...board.children.filter(({ id }) => id !== board.driver).reverse(), ...photo];
}

/**
 * The rows, top to bottom.
 * @param {object} options
 *   expanded: the ids of the instances that are open; the photo always is
 *   t: the editor's translation, for what has no name of its own (layerLabels.js)
 *   depth: whether the photo has a depth of its own; by default, whether what is attached
 *     to it goes behind its subject (a depth mask)
 */
export function layerTreeOf(doc, layout, { expanded = NONE, t = englishLabels, depth } = {}) {
  const board = boardOf(doc);
  const rows = [];
  const row = (fields) => rows.push({
    type: null, name: null, visible: true, locked: false, lockedBy: null, draggable: false,
    hasChildren: false, expanded: false, marks: NO_MARKS, auto: fields.label, ...fields,
  });
  const unnamed = (node) => ({ ...node, name: null });
  row({ id: board.id, kind: "artboard", icon: "artboard", parentId: null, depth: 0, label: artboardLabel(t), hasChildren: board.children.length > 0, expanded: true });
  for (const node of listed(board)) {
    const own = {
      id: node.id, kind: node.type, type: node.type, icon: iconOf(node), parentId: board.id, depth: 1, name: node.name ?? null,
      visible: node.visible !== false, locked: node.locked === true,
    };
    if (node.id === board.driver) {
      const attached = node.children ?? [];
      row({
        ...own, icon: "photo", label: photoLabel(node, t), auto: photoLabel(unnamed(node), t), hasChildren: attached.length > 0, expanded: true,
        marks: { ...NO_MARKS, lut: !!lutToLegacy(node.adjustments ?? []), depth: depth ?? node.masks?.some(({ kind }) => kind === "depth") ?? false },
      });
      for (const child of [...attached].reverse()) {
        // A text bound to the photo's data by the words it is laid out with, which the stage,
        // the tools and the file have (boardTransition.js layoutOf, review N43).
        const text = layout?.texts?.[child.id] ?? child.text;
        row({
          id: child.id, kind: child.type, type: child.type, icon: iconOf(child), parentId: node.id, depth: 2, name: child.name ?? null,
          label: nodeLabel(child, t, text), auto: nodeLabel(unnamed(child), t, text), visible: child.visible !== false, locked: child.locked === true, draggable: true,
          marks: child.occlusion ? { ...NO_MARKS, z: child.occlusion.z } : NO_MARKS,
        });
      }
    } else if (node.type === "instance") {
      const parts = layout?.resolved?.[node.id] ?? [];
      const open = expanded.has(node.id);
      const component = componentOf(doc, node);
      const template = templateName(component, t);
      const camera = layout?.mockups?.[node.id]?.spec?.id ?? null;
      const { changed, deleted } = changesOf(node, elementKeys(component));
      row({
        ...own, label: instanceLabel(node, { template, camera }, t), auto: instanceLabel(unnamed(node), { template, camera }, t),
        draggable: true, hasChildren: parts.length > 0, expanded: open,
        marks: changed.length || deleted.length ? { ...NO_MARKS, changed: true } : NO_MARKS,
      });
      if (!open) continue;
      // In the template's order: they are not to be put in another.
      for (const part of parts) {
        row({
          id: part.id, kind: "element", type: part.type, icon: iconOf({ type: part.type }), parentId: node.id, depth: 2, name: null,
          label: nodeLabel({ ...part, name: null }, t, layout.texts?.[part.id] ?? part.text),
          visible: part.visible !== false, locked: part.locked === true, lockedBy: node.locked === true ? node.id : null,
          marks: isChanged(node, part.element) ? { ...NO_MARKS, changed: true } : NO_MARKS,
        });
      }
    } else {
      const text = layout?.texts?.[node.id] ?? node.text;
      row({ ...own, label: nodeLabel(node, t, text), auto: nodeLabel(unnamed(node), t, text), draggable: true });
    }
  }
  return rows;
}

/**
 * Where a row dragged onto the upper or the lower `half` ("above", "below") of another
 * puts it: { parentId, ids }, the children of that parent in the order they are drawn
 * (the data's, the first at the bottom), or null where it cannot go or would stay as it
 * is. Only among its own siblings: under the photo, between a row that is open and what
 * is in it, or among another parent's children, is nowhere (another parent is U3's).
 */
export function dropOf(rows, dragId, overId, half) {
  const drag = rows.find(({ id }) => id === dragId);
  const over = rows.find(({ id }) => id === overId);
  if (!drag?.draggable || !over || over === drag || over.parentId !== drag.parentId) return null;
  const below = half === "below";
  if (below && over.hasChildren && over.expanded) return null;
  const siblings = rows.filter(({ parentId }) => parentId === drag.parentId);
  const order = siblings.filter((other) => other !== drag);
  order.splice(order.indexOf(over) + (below ? 1 : 0), 0, drag);
  // The photo stays at the bottom.
  if (siblings.at(-1) !== order.at(-1) && !siblings.at(-1).draggable) return null;
  if (order.every((other, i) => other === siblings[i])) return null;
  return { parentId: drag.parentId, ids: order.map(({ id }) => id).reverse() };
}

/** Whatever a row can be of the document: every node, hidden ones too, the elements its
 *  template has and are not deleted, and the artboard. */
export function selectableIds(doc, layout) {
  const ids = new Set([boardOf(doc).id]);
  walkNodes(doc, (node) => ids.add(node.id));
  for (const parts of Object.values(layout?.resolved ?? {})) for (const { id } of parts) ids.add(id);
  return ids;
}

/** What is locked: the nodes that are, every element of a template that is, and the
 *  elements locked of their own (by the instance's overrides). */
export function lockedIds(doc, layout) {
  const ids = new Set();
  walkNodes(doc, (node) => {
    if (node.locked === true) ids.add(node.id);
  });
  for (const node of boardOf(doc).children) {
    if (node.type !== "instance") continue;
    for (const part of layout?.resolved?.[node.id] ?? []) if (node.locked === true || part.locked === true) ids.add(part.id);
  }
  return ids;
}

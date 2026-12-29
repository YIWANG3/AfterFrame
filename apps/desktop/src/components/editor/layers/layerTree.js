// The layers panel's tree (docs/edit-document.md, 8.2): the whole document, what is
// drawn last at the top. The artboard, then what is on it, its photo always at the
// bottom; a template's instance with its elements under it while it is open, the photo
// with what is attached to it, a group with what is in it while it is open. Pure functions
// of the document and of where its layout puts things (doc/layout.js); none of the panel's
// own state but which rows are open.
//
// A row: { id, kind, type, icon, parentId, depth, name, label, auto, visible, locked,
//   lockedBy, draggable, hasChildren, expanded, top, marks }
//   kind: "artboard", a node's type ("image", "text", "shape", "instance", "group") or
//     "element"; type: the node's type, an element's too (null for the artboard)
//   icon: what kind of thing it shows ("artboard", "photo", "text", "image", "logo",
//     "overlay", "frame", "group"), a shape's its kind ("rect", "line", …)
//   name: the node's own, null without one; label: what the row says; auto: what it
//     says without a name of its own (what a name cleared goes back to)
//   marks: { lut, depth } of the photo, { lut } of a picture, { z } of what is attached to the
//     photo and goes behind its subject (null where it does not), { changed } of a template's element the user
//     changed and of its instance where one is changed or deleted (doc/overrides.js)
//   lockedBy: the id of what is locked with this in it (lockedIds): an element's instance,
//     the nearest such group around a node; else null
//   top: of what other rows can be dropped into (a group, the photo, the artboard), the id of
//     what is drawn last in it, listed or not, null for nothing in it (but the artboard's
//     photo, which nothing goes under)

import { isShape, walkNodes } from "../../../../shared/editDocument.mjs";
import { lutOf } from "../doc/canvasCommands";
import { boardOf } from "../doc/commands";
import { componentOf } from "../doc/frameCommands";
import { changesOf, isChanged } from "../doc/overrides";
import { elementKeys } from "../doc/resolveInstance";
import { artboardLabel, englishLabels, instanceLabel, isLogo, nodeLabel, photoLabel, templateName } from "./layerLabels";

const NO_MARKS = Object.freeze({ lut: false, depth: false, z: null, changed: false });
const NONE = Object.freeze(new Set());
const marksOf = ({ occlusion, adjustments }) => (occlusion || adjustments?.length
  ? { ...NO_MARKS, z: occlusion?.z ?? null, lut: !!lutOf(adjustments ?? []) } : NO_MARKS);

// What a node shows, for its row's icon: one for every picture that is no logo, whether
// it is a sticker or a photo from a file. An element's has no source: a picture in a
// template is a logo.
const ICONS = { text: "text", shape: "overlay", instance: "frame", group: "group" };
const iconOf = (node) => (node.type === "image" ? (!node.source || isLogo(node) ? "logo" : "image") : isShape(node) ? node.shape : ICONS[node.type] ?? "group");

// The artboard's children as the panel lists them: the last drawn first, its photo last.
function listed(board) {
  const photo = board.children.filter(({ id }) => id === board.driver);
  return [...board.children.filter(({ id }) => id !== board.driver).reverse(), ...photo];
}

/**
 * The rows, top to bottom.
 * @param {object} options
 *   expanded: the ids of the instances and the groups that are open; the photo always is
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
  const own = (node, parentId, level) => ({
    id: node.id, kind: node.type, type: node.type, icon: iconOf(node), parentId, depth: level, name: node.name ?? null,
    visible: node.visible !== false, locked: node.locked === true,
  });
  // Nodes of one parent, the last drawn first, each group that is open with what is in it.
  // `lockedBy`: the nearest group around them that is locked.
  const listNodes = (nodes, parentId, level, lockedBy = null) => {
    for (const node of [...nodes].reverse()) {
      const isGroup = node.type === "group";
      const open = isGroup && expanded.has(node.id);
      // A text bound to the photo's data by the words it is laid out with, which the stage,
      // the tools and the file have (boardLayout.js layoutOf, review N43).
      const text = layout?.texts?.[node.id] ?? node.text;
      row({
        ...own(node, parentId, level), label: nodeLabel(node, t, text), auto: nodeLabel(unnamed(node), t, text), lockedBy, draggable: true,
        ...(isGroup ? { hasChildren: node.children.length > 0, expanded: open, top: node.children.at(-1)?.id ?? null } : null),
        marks: marksOf(node),
      });
      if (open) listNodes(node.children, node.id, level + 1, node.locked === true ? node.id : lockedBy);
    }
  };
  row({
    id: board.id, kind: "artboard", icon: "artboard", parentId: null, depth: 0, label: artboardLabel(t), hasChildren: board.children.length > 0, expanded: true,
    top: board.children.filter(({ id }) => id !== board.driver).at(-1)?.id ?? null,
  });
  for (const node of listed(board)) {
    if (node.id === board.driver) {
      const attached = node.children ?? [];
      row({
        ...own(node, board.id, 1), icon: "photo", label: photoLabel(node, t), auto: photoLabel(unnamed(node), t), hasChildren: attached.length > 0, expanded: true,
        top: attached.at(-1)?.id ?? null,
        marks: { ...NO_MARKS, lut: !!lutOf(node.adjustments ?? []), depth: depth ?? node.masks?.some(({ kind }) => kind === "depth") ?? false },
      });
      listNodes(attached, node.id, 2);
    } else if (node.type === "instance") {
      const parts = layout?.resolved?.[node.id] ?? [];
      const open = expanded.has(node.id);
      const component = componentOf(doc, node);
      const template = templateName(component, t);
      const camera = layout?.mockups?.[node.id]?.spec?.id ?? null;
      const { changed, deleted } = changesOf(node, elementKeys(component));
      row({
        ...own(node, board.id, 1), label: instanceLabel(node, { template, camera }, t), auto: instanceLabel(unnamed(node), { template, camera }, t),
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
      listNodes([node], board.id, 1);
    }
  }
  return rows;
}

/** Which part of a row `y` down its `height` is in: the upper or the lower half ("above",
 *  "below"); of one that others can be dropped into, the middle third is that ("into"). */
export function zoneOf(row, y, height) {
  const at = y / height;
  if (row.top !== undefined && at >= 1 / 3 && at < 2 / 3) return "into";
  return at < 0.5 ? "above" : "below";
}

/**
 * Where rows dragged onto a `zone` of another (zoneOf) go: { parentId, above }, right over
 * `above` in what `parentId` has in it, null for under all of it (on the artboard, right over
 * its photo); or null where they can't. Dropped into something, they are on top of all in it;
 * under the photo, the artboard or a group that is open is into it too, as what is in it is
 * listed there. A template that is open has its elements under it, which keep its order.
 * @param {object} options
 *   allows(ids, to): whether the document's command can have these there, or they are there
 */
export function dropOf(rows, dragIds, overId, zone, { allows }) {
  const over = rows.find(({ id }) => id === overId);
  if (!over || rows.some(({ id, draggable }) => !draggable && dragIds.includes(id))) return null;
  const to = placeAt(rows, over, zone);
  return to && allows(dragIds, to) ? to : null;
}

const isPhoto = (row) => row.icon === "photo";

function placeAt(rows, over, zone) {
  if (over.kind === "element") return null;
  const isInto = zone === "into" || (zone === "below" && over.expanded);
  if (over.top !== undefined && isInto) return { parentId: over.id, above: over.top };
  if (over.kind === "artboard") return null;
  if (zone === "above") return { parentId: over.parentId, above: isPhoto(over) ? null : over.id };
  if (over.kind === "instance" && over.expanded && over.hasChildren) return null;
  const siblings = rows.filter(({ parentId }) => parentId === over.parentId);
  const under = siblings[siblings.indexOf(over) + 1];
  return { parentId: over.parentId, above: under && !isPhoto(under) ? under.id : null };
}

/** Whatever a row can be of the document: every node, hidden ones too, the elements its
 *  template has and are not deleted, and the artboard. */
export function selectableIds(doc, layout) {
  const ids = new Set([boardOf(doc).id]);
  walkNodes(doc, (node) => ids.add(node.id));
  for (const parts of Object.values(layout?.resolved ?? {})) for (const { id } of parts) ids.add(id);
  return ids;
}

/** What is locked: the nodes that are and what is in a group that is, every element of a
 *  template that is, and the elements locked of their own (by the instance's overrides). */
export function lockedIds(doc, layout) {
  const ids = new Set();
  walkNodes(doc, (node, { parent }) => {
    if (node.locked === true || (parent.type === "group" && ids.has(parent.id))) ids.add(node.id);
  });
  for (const node of boardOf(doc).children) {
    if (node.type !== "instance") continue;
    for (const part of layout?.resolved?.[node.id] ?? []) if (node.locked === true || part.locked === true) ids.add(part.id);
  }
  return ids;
}

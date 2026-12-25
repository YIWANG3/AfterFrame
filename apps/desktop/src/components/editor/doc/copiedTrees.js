// How what is copied is grouped. The clipboard has the leaves (clipboard.copyOf), each by itself:
// that is what is carried over to another photo, a crop or a mirror, and pasted. Which groups they
// were in is said beside them, by where each is among them, and the groups are made again of what
// is pasted.

import { createGroup } from "../../../../shared/editDocument.mjs";
import { setNodeFields } from "./commands";
import { gathered, placeIn, topmost } from "./nodeTree";

/**
 * What was copied of these of the document's nodes, one tree for each that is in no other of
 * them: { leaf, visible, locked }, `leaf` its place in `copies`, or { group: { name, opacity,
 * visible, locked }, children }. What was not copied (a logo with no picture) is in none, and
 * neither is a group that has nothing else.
 * @param {{ node: object }[]} copies  clipboard.copyOf's items of the same nodes; or
 *   editHistory.copiesOf's, which have a `layer` where they have no node
 */
export function treesOf(doc, ids, copies) {
  const leafOf = new Map(copies.map(({ node, layer }, i) => [(node ?? layer).id, i]));
  const treeOf = ({ id, type, name, opacity, visible, locked, children }) => {
    if (type !== "group") return leafOf.has(id) ? [{ leaf: leafOf.get(id), visible, locked }] : [];
    const trees = children.flatMap(treeOf);
    return trees.length ? [{ group: { name, opacity, visible, locked }, children: trees }] : [];
  };
  // An element of a template is no node: it is copied only where it is shown.
  return topmost(doc, ids).flatMap((id) => treeOf(placeIn(doc, id)?.node ?? { id, visible: true, locked: false }));
}

/**
 * The groups to make of what is pasted, as it was in groups when it was copied. What was
 * copied itself, a layer or a group, is shown and not locked, as a pasted layer is; what is in
 * a group is as it was.
 * @param {string[]} pastedIds  the pasted leaves', in the order of the copies
 * @param {() => string} newId  the id of another group
 * @returns {{ regroup: object[], top: string[] }}  regroup: [{ id, ids, group, leaves }], a
 *   group after those in it: its id, what is in it, its fields, and by its id whether each leaf
 *   in it is shown and locked; top: what to select, what is in no group
 */
export function regroupOf(trees, pastedIds, newId) {
  const regroup = [];
  const idOf = ({ leaf, group, children }) => {
    if (!group) return pastedIds[leaf];
    const ids = children.map(idOf);
    const id = newId();
    const leaves = children.flatMap(({ group: inner, visible, locked }, i) => (inner ? [] : [[ids[i], { visible, locked }]]));
    regroup.push({ id, ids, group, leaves: Object.fromEntries(leaves) });
    return id;
  };
  const top = trees.map((tree) => idOf(tree.group ? { ...tree, group: { ...tree.group, visible: true, locked: false } } : tree));
  return { regroup, top };
}

/** The document with the groups of `regroup` (regroupOf) made of what was pasted in it. */
export function regrouped(doc, regroup) {
  return regroup.reduce((out, { id, ids, group, leaves }) => (
    Object.entries(leaves).reduce((now, [leaf, fields]) => setNodeFields(now, leaf, fields), gathered(out, ids, createGroup({ ...group, id })))
  ), doc);
}

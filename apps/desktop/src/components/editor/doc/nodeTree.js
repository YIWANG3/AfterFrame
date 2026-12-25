// The tree of what is on an artboard, groups and what is in them: which side a node is on,
// what it is in, and what of it is drawn. The one place that says how it is walked.
//
// A thing is on the photo's side where it is among the photo's children, in however many
// groups, and on the artboard's side where it is among the artboard's; the photo itself, a
// template's instance and the artboard are on the artboard's, and in no group. A group has
// only its children, its opacity and whether it is shown and locked (3.8): where it is and
// how big is what is in it. A leaf is what is no group. An element of a template
// ("frame/model") is no node; what is asked of its instance is answered of it too.
//
// The order is the one they are drawn in, the lowest first: the document's, what is on the
// photo with the photo, at the bottom.

const boardOf = (doc) => doc.artboards[0];
const isGroup = (node) => node.type === "group";
const NONE = Object.freeze([]);

/** How many groups there can be one in another. A stored edit nests 100 deep at most
 *  (editDocument.mjs), and what an agent gives less (electron/mcp/givenRecipe.js). */
export const MAX_GROUP_DEPTH = 16;

/** How many groups there are one in another in this node, itself with them; 0 for a leaf. */
export const groupDepthOf = (node) => (isGroup(node) ? 1 + Math.max(0, ...node.children.map(groupDepthOf)) : 0);

// ── Where a node is ──────────────────────────────────────────────────────────

const placesOf = new WeakMap(); // artboard → Map(id → its place), in the order they are drawn

function placesIn(doc) {
  const board = boardOf(doc);
  if (!placesOf.has(board)) {
    const places = new Map([[board.id, { node: board, parent: null, side: "board", groups: NONE }]]);
    const walk = (parent, side, groups) => {
      for (const node of parent.children ?? NONE) {
        if (!places.has(node.id)) places.set(node.id, { node, parent, side, groups });
        if (isGroup(node)) walk(node, side, [...groups, node.id]);
        else if (node.id === board.driver) walk(node, "photo", NONE);
      }
    };
    walk(board, "board", NONE);
    placesOf.set(board, places);
  }
  return placesOf.get(board);
}

/** { node, parent, side: "photo" | "board", groups } of the node of this id: what it is in,
 *  its side, and the ids of the groups it is in, the outermost first. Null for an element of
 *  a template, and for none. */
export const placeIn = (doc, id) => placesIn(doc).get(id) ?? null;

/** The ids of all there is on one side, "photo" or "board", hidden ones too, a group before
 *  what is in it: every node but the artboard itself. */
export const idsOn = (doc, side) => [...placesIn(doc)].filter(([, place]) => place.side === side && place.parent).map(([id]) => id);

/** What the photo, the artboard or a group has in it; null of anything else. */
export function childrenOf(doc, parentId) {
  const { node } = placeIn(doc, parentId) ?? {};
  const { id, driver } = boardOf(doc);
  return node && (isGroup(node) || parentId === driver || parentId === id) ? node.children ?? NONE : null;
}

/** What a node is among, itself with it; nothing of the artboard, an element, or none. */
export const siblingsOf = (doc, id) => placeIn(doc, id)?.parent?.children ?? NONE;

// ── Leaves ───────────────────────────────────────────────────────────────────

const leavesIn = new WeakMap(); // children → their leaves
const shownIn = new WeakMap(); // children → those of them that are shown
const onBoard = new WeakMap(); // artboard → the leaves of its side

// Of these nodes and what is in their groups, group by group, so that an edit of one leaf
// leaves the other groups' as they are. The very array where that is all of them.
function gather(nodes, known, take) {
  if (!known.has(nodes)) {
    const leaves = nodes.flatMap(take);
    known.set(nodes, leaves.length === nodes.length && leaves.every((node, i) => node === nodes[i]) ? nodes : leaves);
  }
  return known.get(nodes);
}

/** The leaves of these nodes, hidden ones too. */
export const leavesOf = (nodes) => gather(nodes, leavesIn, (node) => (isGroup(node) ? leavesOf(node.children) : [node]));

/** Those of them that are drawn: none that is hidden, nor what is in a group that is. */
export const shownLeaves = (nodes) => gather(nodes, shownIn, (node) => {
  if (node.visible === false) return NONE;
  return isGroup(node) ? shownLeaves(node.children) : [node];
});

/** The leaves of one side, hidden ones too. The artboard's: all on it but its photo and a
 *  template's instance, a wash with them. */
export function leavesOn(doc, side) {
  const board = boardOf(doc);
  if (side === "photo") return leavesOf(childrenOf(doc, board.driver) ?? NONE);
  if (!onBoard.has(board)) onBoard.set(board, leavesOf(board.children).filter((node) => node.id !== board.driver && node.type !== "instance"));
  return onBoard.get(board);
}

// ── What the groups around it say of a node ──────────────────────────────────

const nodesOf = (doc, ids) => ids.map((id) => placeIn(doc, id).node);
const isElementOf = (id, instance) => instance.type === "instance" && String(id).startsWith(`${instance.id}/`);

// The instance an element is of, by its id, and what the user changed of it; null for none.
// One that was deleted, or is a layer of its own now, is none any more.
function elementIn(doc, id) {
  const instance = [...placesIn(doc).values()].find(({ node }) => isElementOf(id, node))?.node;
  if (!instance) return null;
  const key = id.slice(instance.id.length + 1);
  const isGone = [instance.hidden, instance.detached].some((keys) => keys?.includes(key));
  return isGone ? null : { instance, override: instance.overrides?.[key] };
}

/** The groups a node is in that are seen through, the outermost first: [{ id, opacity }].
 *  The same empty array where there is none. */
export function groupsAround(doc, id) {
  const { groups } = placeIn(doc, id) ?? { groups: NONE };
  const around = nodesOf(doc, groups).filter(({ opacity }) => opacity < 100);
  return around.length ? around.map((group) => ({ id: group.id, opacity: group.opacity })) : NONE;
}

/** An opacity, in percent, as it is written: more than nothing is at least 1. A number between
 *  0 and 1 is refused as a share of 1 where an agent gives the document
 *  (electron/mcp/undrawnRecipe.js). */
export const atLeastOne = (percent) => (percent > 0 ? Math.max(1, percent) : 0);

const HAS_BACKGROUND = ["solid", "gradient"];

/** A leaf or a group, or a layer of v1, seen through as much as it is in a group this opaque;
 *  a text's background with it, which is drawn by an opacity of its own
 *  (layerRaster.drawTextBackground). */
export function fadedBy(node, percent) {
  const faded = (own) => atLeastOne(((own ?? 100) * percent) / 100);
  return { ...node, opacity: faded(node.opacity), ...(HAS_BACKGROUND.includes(node.bgMode) ? { bgOpacity: faded(node.bgOpacity) } : null) };
}

/** Whether a node is shown, and every group it is in; an element, and its instance. */
export function isShownIn(doc, id) {
  const place = placeIn(doc, id);
  if (place) return [place.node, ...nodesOf(doc, place.groups)].every(({ visible }) => visible !== false);
  const element = elementIn(doc, id);
  return !!element && element.override?.visible !== false && isShownIn(doc, element.instance.id);
}

/** Whether a node is locked, or a group it is in; an element, or its instance. */
export function isLockedIn(doc, id) {
  const place = placeIn(doc, id);
  if (place) return [place.node, ...nodesOf(doc, place.groups)].some(({ locked }) => locked === true);
  const element = elementIn(doc, id);
  return !!element && (element.override?.locked === true || isLockedIn(doc, element.instance.id));
}

// ── Several of them ──────────────────────────────────────────────────────────

// The chosen, in the order they are drawn, each once: the nodes `keeps(id, place)` says yes
// to, and the elements that are among them, over their instance as they are given.
function inOrder(doc, chosen, keeps) {
  const out = [];
  for (const [id, place] of placesIn(doc)) {
    if (keeps(id, place)) out.push(id);
    out.push(...[...chosen].filter((other) => isElementOf(other, place.node)));
  }
  return out;
}

/** These with each group as its leaves, hidden ones too; an element and an instance as they
 *  are. */
export function leafIdsOf(doc, ids) {
  const chosen = new Set(ids);
  return inOrder(doc, chosen, (id, { node, groups }) => !isGroup(node) && (chosen.has(id) || groups.some((group) => chosen.has(group))));
}

/** These without what is in a group that is one of them. */
export function topmost(doc, ids) {
  const chosen = new Set(ids);
  return inOrder(doc, chosen, (id, { groups }) => chosen.has(id) && !groups.some((group) => chosen.has(group)));
}

/** A selection with this one taken out, or put in: then the groups it is in and what is in it
 *  go, as nothing is chosen twice. Only of groups: the photo, the artboard and an instance
 *  can be chosen with what is in them. */
export function toggled(doc, selected, id) {
  const next = new Set(selected);
  if (next.delete(id)) return next;
  const groupsOf = (other) => placeIn(doc, other)?.groups ?? NONE;
  for (const other of selected) if (groupsOf(id).includes(other) || groupsOf(other).includes(id)) next.delete(other);
  return next.add(id);
}

// ── Changing it ──────────────────────────────────────────────────────────────

// `doc` with what `edit(children, parent)` makes of the children of the artboard, the photo
// and every group, the innermost first. What stays the same is the same object.
function rebuilt(doc, edit) {
  const board = boardOf(doc);
  const within = (parent) => {
    const before = parent.children ?? NONE;
    const children = edit(before.map((node) => (isGroup(node) || node.id === board.driver ? within(node) : node)), parent);
    const isSame = children.length === before.length && children.every((node, i) => node === before[i]);
    return isSame ? parent : { ...parent, children };
  };
  const next = within(board);
  return next === board ? doc : { ...doc, artboards: doc.artboards.map((item) => (item === board ? next : item)) };
}

/** The photo, the artboard or a group with these in it, in this order. */
export function withChildren(doc, parentId, children) {
  if (!childrenOf(doc, parentId)) throw new RangeError(`Nothing can be in ${parentId}`);
  return rebuilt(doc, (now, { id }) => (id === parentId ? children : now));
}

/** With this node in place of the one of its id: neither the artboard nor its photo. */
export function withNode(doc, node) {
  const { parent } = placeIn(doc, node.id);
  return withChildren(doc, parent.id, parent.children.map((other) => (other.id === node.id ? node : other)));
}

/** Without the groups there is nothing in, nor those that leaves with nothing. Those that were
 *  empty already in the document `before` stay. */
export function withoutEmptyGroups(doc, before) {
  const wasEmpty = (id) => childrenOf(before, id)?.length === 0;
  return rebuilt(doc, (nodes) => nodes.filter((node) => !isGroup(node) || node.children.length > 0 || wasEmpty(node.id)));
}

/**
 * These, all of one side, in a group of their own: `group` (createGroup's), where the lowest
 * of them was, with them in the order they are drawn. A group that leaves empty goes. Whether
 * they may be in one is the caller's to ask.
 */
export function gathered(doc, ids, group) {
  const [lowest, ...rest] = topmost(doc, ids);
  if (lowest === undefined) return doc;
  const made = { ...group, children: nodesOf(doc, [lowest, ...rest]) };
  const moved = new Set(rest);
  const out = rebuilt(doc, (nodes) => nodes.filter(({ id }) => !moved.has(id)).map((node) => (node.id === lowest ? made : node)));
  return withoutEmptyGroups(out, doc);
}

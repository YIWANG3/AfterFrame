// The nodes of a document as they are seen on its photo: with the words, the camera's logo
// and the colours the layout gives them, which the document has none of. All else is as it is
// stored, nothing filled in: where a node is, and its sizes, in the unit of what it is on.
// A template's element is seen as its instance is laid out (layout.resolved).
//
// `layout` is resolveArtboard's, with the `colors` the app gives where it has them
// (doc/frameColors.js): the history's (transition.layoutOf), or a whole one.

import { valueEquals } from "../../../../shared/editDocument.mjs";
import { isLayer } from "./boardLayers";
import { componentOf, frameOf } from "./frameCommands";
import { withLaidOutWords } from "./legacyLayers";
import { placeIn, shownLeaves } from "./nodeTree";

// What the layout has of a node on the artboard.
function saidBy(layout, { id, src }) {
  const text = layout.texts[id];
  const logo = layout.logos[id];
  const { src: colored, ...colors } = layout.colors?.[id] ?? {};
  const picture = colored ?? logo?.src ?? src;
  return {
    ...(text === undefined ? null : { text }),
    ...(logo ? { natural: logo.natural, height: logo.height } : null),
    ...colors,
    ...(picture === undefined ? null : { src: picture }),
  };
}

// What draws a node and what shows its fields go by whether it is the same object. So one that
// says the same is: in a layout always, whichever others are read in between, and in another
// where it says what it said last.
const seenIn = new WeakMap(); // layout → WeakMap(node → as it is seen there)
const seenLast = new WeakMap(); // owner → Map(id → as it was seen last)

function memoOf(memos, key, make) {
  if (!memos.has(key)) memos.set(key, make());
  return memos.get(key);
}

// `make`: () => the node as it is seen. `owner`: what outlives a layout of what it is of.
function kept(node, layout, owner, make) {
  const here = memoOf(seenIn, layout, () => new WeakMap());
  const last = memoOf(seenLast, owner, () => new Map());
  let seen = here.get(node);
  if (!seen) {
    const made = make();
    const was = last.get(node.id);
    seen = was && valueEquals(was, made) ? was : made;
    here.set(node, seen);
  }
  last.set(node.id, seen);
  return seen;
}

function withSaid(node, said) {
  const isSame = Object.keys(said).every((field) => valueEquals(node[field], said[field]));
  return isSame ? node : { ...node, ...said };
}

/**
 * A node in hand as it is seen: one attached to the photo, or one the user put on the
 * artboard. An element of a template (a part of layout.resolved) is itself: it is laid out
 * with its words, its logo and its colours. The same object for as long as the node is and the
 * layout says the same of it. `src` is the picture a logo is drawn with, a path or a data: URL.
 *
 * On the photo nothing is given but the words of a text bound to its data: a logo there is the
 * one it was put there as, and nothing is coloured by what is behind it.
 */
export function seenOf(node, layout) {
  if (node.element) return node;
  return kept(node, layout, node, () => (node.place ? withSaid(node, saidBy(layout, node)) : withLaidOutWords(node, layout.texts)));
}

// The elements of a template as they are seen, the hidden ones too. A layout makes them anew,
// and the instance is another node with each override: the document's copy of the template stays.
function elementsOf(doc, instance, layout) {
  const component = componentOf(doc, instance);
  return layout.resolved[instance.id].map((part) => kept(part, layout, component, () => part));
}

// Whether there is something to see of a node on the artboard: it is a text or a picture (not
// the photo), and of a camera's logo this photo's camera has one.
const isThere = (node, layout) => isLayer(node) && layout.logos[node.id] !== null;

/**
 * The node of this id as it is seen, hidden or not: what is attached to the photo, what the
 * user put on the artboard, or an element of a template by its id ("frame/model"). Null for
 * the artboard, the photo, a group and a template's instance; for an element that was deleted
 * or is a node of its own now; for a logo this photo's camera has none of; and for none.
 */
export function seenNode(doc, id, layout) {
  const { node, side } = placeIn(doc, id) ?? {};
  if (!node) {
    const frame = frameOf(doc);
    return (frame ? elementsOf(doc, frame, layout) : []).find((part) => part.id === id) ?? null;
  }
  if (node.type === "group") return null;
  return side === "photo" || isThere(node, layout) ? seenOf(node, layout) : null;
}

/**
 * What is drawn of a document but its photo, as it is seen, the lowest first: what a template
 * has on the photo, what is attached to it, what is on the artboard. What is in a group is
 * there each by itself, and what is hidden, or in a group or a template that is, is not.
 */
export function seenLeaves(doc, layout) {
  const { children, driver } = doc.artboards[0];
  const onBoard = shownLeaves(children).flatMap((node) => {
    if (node.type === "instance") return elementsOf(doc, node, layout).filter(({ visible }) => visible !== false);
    return isThere(node, layout) ? [node] : [];
  });
  return [
    ...onBoard.filter(({ place }) => !place),
    ...shownLeaves(children.find(({ id }) => id === driver)?.children ?? []),
    ...onBoard.filter(({ place }) => place),
  ].map((node) => seenOf(node, layout));
}

// The nodes of a document as they are seen on its photo: with the words, the camera's logo
// and the colours the layout gives them, which the document has none of. All else is as it is
// stored, nothing filled in: where a node is, and its sizes, in the unit of what it is on.
// A template's element is seen as its instance is laid out (layout.resolved).
//
// And as a panel shows one: with its sizes against the output (shownNode).
//
// `layout` is resolveArtboard's, with the `colors` the app gives where it has them
// (doc/frameColors.js): the history's (editHistory.layoutOf), or a whole one. `ctx` is a
// history's contextOf(doc), with its `layoutOf`.

import { isShape, isWash, sizeFieldsOf, valueEquals } from "../../../../shared/editDocument.mjs";
import { DEFAULT_PICTURE_SCALE, layerSize } from "../layerSizeFields";
import { lookOfPicture } from "../render/editedPicture";
import { withLaidOutWords } from "./bindings";
import { isLayer } from "./boardLayers";
import { componentOf, frameOf, replaceOnBoard } from "./frameCommands";
import { sizeWays } from "./nodeSizes";
import { placeIn, shownLeaves } from "./nodeTree";
import { resolveInstance } from "./resolveInstance";
import { near, whole } from "./same";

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

// Whether there is something to see of a node on the artboard: it is a text, a picture (not
// the photo) or a shape, and of a camera's logo this photo's camera has one.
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

// ── An element, wherever it is ───────────────────────────────────────────────

const shownFrames = new WeakMap(); // a template's instance that is hidden → it shown

/**
 * The layout an element ("frame/model") is read in, and written in: `ctx`'s. But the artboard
 * goes round no camera that is hidden, and the lines in its margins would be somewhere else:
 * one of its is read as if the template were shown, as it is again once it is.
 */
export function layoutShowing(doc, id, ctx) {
  const frame = frameOf(doc);
  if (!frame || frame.visible !== false || !frame.params.mockup || !id.startsWith(`${frame.id}/`)) return ctx.layout;
  // The same object for as long as the hidden one is: laid out once.
  const shown = memoOf(shownFrames, frame, () => ({ ...frame, visible: true }));
  return ctx.layoutOf(replaceOnBoard(doc, shown));
}

/** The fields the app gives a colour in, and the logo in one of them (frameColors.withColors). */
export const GIVEN_COLOURS = ["fillColor", "shadowColor", "tint", "src"];
const placedParts = new WeakMap(); // layout → its template's elements, all of them on the artboard

/**
 * An element of the template as it is seen, but on the artboard also where it is on the photo:
 * with its `place` there and its sizes in R, which is what its override says of it. Null where
 * there is none to see (seenNode), and of what is no element. A wash has no place.
 */
export function partOnBoard(doc, id, ctx) {
  const layout = layoutShowing(doc, id, ctx);
  const part = seenNode(doc, id, layout);
  if (!part?.element) return null;
  if (part.place || isWash(part)) return part;
  const frame = frameOf(doc);
  const parts = memoOf(placedParts, layout, () => resolveInstance(frame, componentOf(doc, frame), layout, ctx.env, { onBoard: true }));
  const colours = Object.fromEntries(GIVEN_COLOURS.filter((field) => field in part).map((field) => [field, part[field]]));
  return { ...parts.find((other) => other.id === id), ...colours };
}

// ── As a panel shows it ──────────────────────────────────────────────────────

const widthOf = ({ matrix: [a, , , b] }) => Math.hypot(a, b);

// How wide the panel of a node that says nothing of its glow says it is.
export const UNSAID_GLOW = layerSize({}, "glowBlur");

/**
 * The glow, in R, of an element that says nothing of it, where its camera is hidden: as wide as
 * any other's on the artboard that goes round the camera (layoutShowing), so not on the one it
 * is shown on. It is shown as any other's all the same, as it will be with the camera there
 * again. Null of any other.
 */
export function unsaidGlow(doc, id, ctx) {
  const layout = layoutShowing(doc, id, ctx);
  if (layout === ctx.layout) return null;
  const wide = UNSAID_GLOW * layout.size.w;
  return near(seenNode(doc, id, layout)?.glowBlur, wide) ? wide : null;
}

/**
 * The node of this id as a panel shows it, and setLook takes it (fieldCommands.js): as it is
 * seen, but its sizes in 1/1920 of the output's width (nodeSizes.js), where a photo on its own
 * says nothing of one it has not; a picture's own is its `width`, a fraction of the same, and
 * not `scale` or `height` (a shape's `width` and `height` are sizes as the others). A size or an angle that is a whole number but for its last digits
 * is that number. Null where seenNode is.
 * @returns {object} with `side`: "photo" | "board", what it is on. A template's element says
 *   which it is of (`element`): one on the photo is not attached to it
 */
export function shownNode(doc, id, ctx) {
  const layout = layoutShowing(doc, id, ctx);
  const seen = seenNode(doc, id, layout);
  if (!seen) return null;
  const side = placeIn(doc, id)?.side ?? (seen.place ? "board" : "photo");
  const ways = sizeWays(ctx);
  const way = seen.place ? ways.placed : ways.attached;
  const { scale, width: _width, height: _height, ...others } = seen;
  const node = isShape(seen) ? seen : others;
  const shown = { ...node, side };
  if (node.rotation !== undefined) shown.rotation = whole(node.rotation);
  for (const field of sizeFieldsOf(node)) {
    if (!way.isSame || node[field] !== undefined) shown[field] = whole(way.shown(layerSize(node, field)));
  }
  if (unsaidGlow(doc, id, ctx) !== null) shown.glowBlur = UNSAID_GLOW;
  if (node.type === "image") shown.width = whole(way.shown(node.place ? widthOf(layout.boxes[id]) : scale ?? DEFAULT_PICTURE_SCALE));
  return shown;
}

// ── What a node says ─────────────────────────────────────────────────────────

// What a node has beside how it looks: which element it was, whether it is shown and locked,
// whose its colour is, and what only a photo has.
const UNSAID = new Set([
  "element", "visible", "locked", "blend", "autoColor", "adjustments", "masks", "geometry", "sourceVersions", "style", "fit", "process", "matte",
]);

// But a picture put on the photo or the artboard that is cropped, graded or has round corners
// (doc/pictureEdits.js) looks like that by some of those.
const PICTURE_EDITS = new Set(["adjustments", "geometry", "style", "process"]);
const isEditedPicture = (node) => node.type === "image" && node.source?.kind !== "source" && (!!lookOfPicture(node) || node.adjustments?.length > 0);

/** What a copy of a node takes along of it. */
export function takenAlong(node) {
  const isEdited = isEditedPicture(node);
  return Object.fromEntries(Object.entries(node).filter(([field]) => !UNSAID.has(field) || (isEdited && PICTURE_EDITS.has(field))));
}

/** A node with only what it says of how it looks, which is what two are told apart by. A wash is
 *  not turned, and words that are bound say to what, not to whose data nor what came of it last. */
export function saidOf(node) {
  const said = takenAlong(node);
  if (isWash(node)) {
    delete said.shape;
    delete said.rotation;
  }
  if (node.bind) {
    const { from: _from, resolved: _resolved, ...bind } = node.bind;
    said.bind = bind;
  }
  return said;
}

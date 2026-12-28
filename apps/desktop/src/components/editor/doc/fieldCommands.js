// What a panel, the words typed on the canvas and an agent write of a layer: fields of a node
// of the user's, or of what they changed of a template's element, hidden or not.
//
// A node is seen with what its document has nothing of: a bound text's words, which of a
// camera's logos it is, a colour that goes by what is behind it (seenNodes.js). So a field is
// held against what is seen, and only what is another is written. And one that is again as the
// history's current step (`head`) has it is the head's own, to the last digit and with what it
// says nothing of: there and back is no step.

import { isLine, isShape, sizeFieldsOf, valueEquals } from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { nodeSize, pinsAt, placedCentre } from "./boxes";
import { boardOf, sameItems, setBoardChildren, setNodeFields } from "./commands";
import { frameOf, replaceOnBoard, setOverride } from "./frameCommands";
import { pictureShapeOf, seenAspect } from "./layout";
import { scaledNodeSizes, sizeWays } from "./nodeSizes";
import { placeIn, withNode } from "./nodeTree";
import { isHandwriting, logoPicture, logoRefOfPicture, pictureRef } from "./pictures";
import { near } from "./same";
import { GIVEN_COLOURS, layoutShowing, partOnBoard, saidOf, seenNode, shownNode, UNSAID_GLOW, unsaidGlow } from "./seenNodes";
import { pinsAfter } from "./transformNodes";

/**
 * Some fields of a node or an element, as `fields` has them.
 * @param {string} id  the node's, or the element's ("frame/model"). Of what is no such thing by
 *   now (deleted, another template's, a logo this camera has none of) nothing is written
 * @param {object} fields  in the node's own units: against the photo's width of what is attached
 *   to it, in R of what is on the artboard, and of an element wherever it is. An undefined one is
 *   taken off. A picture's size is `scale` on the photo, else its `height`. Where it is, and how
 *   deep, is not for here (transformNodes.js, commands.setOcclusion)
 * @param {object} options
 *   ctx: the history's contextOf(doc), with its `layoutOf`
 *   head: the document of its current step, if there is one
 *   keepsPins: a text given another size grows from the edges it is pinned to, as it does when
 *     its words get longer, and not about its middle
 *   keepsEdge: a picture of another shape is where the one before it was: from the edge it is
 *     pinned to along the artboard, and about its middle up and down, but no nearer to an edge
 *     there than that one, where there is the room
 * @returns {object} the next document; the same one where nothing of it is another
 */
export function setFields(doc, id, fields, { ctx, head = null, keepsPins = false, keepsEdge = false }) {
  const side = placeIn(doc, id)?.side ?? "element";
  return WRITERS[side](doc, id, fields, { ctx, head, keepsPins, keepsEdge });
}

/** The words of a text, as they are typed: the user's from then on, and bound to nothing. */
export function setWords(doc, id, text, { ctx, head = null }) {
  return setFields(doc, id, { text }, { ctx, head });
}

/**
 * What a panel changes, in the numbers it shows (seenNodes.shownNode): the sizes against the
 * output's width, and a picture's own its `width`, a fraction of that.
 * @param {object|function} patch  the fields, or what gives them for the node as it is shown.
 *   That is given `blobs` too, the document's pixels, for a picture that is made anew
 *   (pictures.inkFields): what no node has when the history next looks is let go of, so they go
 *   in as the node is written
 */
export function setLook(doc, id, patch, { ctx, head = null }) {
  const shown = shownNode(doc, id, ctx);
  const given = shown && (typeof patch === "function" ? patch(shown, ctx.blobs) : patch);
  if (!given) return doc;
  const isAttached = placeIn(doc, id)?.side === "photo";
  const { stored } = sizeWays(ctx)[isAttached ? "attached" : "placed"];
  const sizes = sizeFieldsOf(shown);
  const { side: _side, ...all } = given;
  const { width, ...rest } = all;
  const others = isShape(shown) ? all : rest; // a shape's width is a size as the others
  const fields = Object.fromEntries(Object.entries(others).map(([field, value]) => [
    field, sizes.includes(field) && value !== undefined ? stored(value) : value,
  ]));
  // Of a glow an element says nothing of, the width shown is none it could be stored as, and back
  // to it is that glow again: the one there is, or the head's.
  if (given.glowBlur !== undefined && near(given.glowBlur, UNSAID_GLOW)) {
    fields.glowBlur = [doc, head].map((of) => of && unsaidGlow(of, id, ctx)).find((wide) => wide != null) ?? fields.glowBlur;
  }
  if (!isShape(shown) && width !== undefined && !near(width, shown.width)) {
    if (isAttached) fields.scale = stored(width);
    else fields.height = stored(width) / aspectOf({ ...shown, ...given }, ctx);
  }
  return setFields(doc, id, fields, { ctx, head, keepsPins: true });
}

const WRITERS = { photo: writeAttached, board: writePlaced, element: writeElement };

// ── What is another ──────────────────────────────────────────────────────────

// A picture that is another is all of that one: nothing of the one before it stays.
const NO_PICTURE = Object.freeze({ tint: undefined, matte: undefined, generation: undefined, pixels: undefined });
const PICTURE = ["source", "natural", ...Object.keys(NO_PICTURE)];

const has = (fields, ...names) => names.some((name) => Object.hasOwn(fields, name));

// Those of the fields that are not as they are seen in `was`. But what is seen can be another
// than what is stored: a picture's colour and shape that the layout gives, the words of a
// binding. So all that comes with another picture is of the fields, also what is as the one
// before is seen; and words that are bound to nothing any more are those that are seen.
function changedIn(was, fields) {
  const isAnother = !!fields.source && !near(fields.source, was.source);
  const isUnbound = !!was.bind && has(fields, "bind") && !fields.bind;
  const given = { ...(isAnother && NO_PICTURE), ...(isUnbound && { text: was.text }), ...fields };
  const kept = [...(isAnother ? PICTURE : []), ...(isUnbound ? ["text"] : [])];
  return Object.fromEntries(Object.entries(given).filter(([field, value]) => kept.includes(field) || !near(value, was[field])));
}
const isNone = (fields) => !Object.keys(fields).length;

// A node with every size it is drawn with, also one it says nothing of.
const sized = (node) => ({ ...node, ...scaledNodeSizes(node, 1) });

// Words that were typed are the user's: what they are bound to goes by the words it had.
const wordsOf = ({ text, bind }) => (bind ? { text, bind } : { text, bind: null });

// Each field that is as `own`, the head's node, has it is that very value, or none if it has
// none; `drawn` is the same with the sizes it is drawn with.
const headsOf = (fields, own, drawn = own) => Object.fromEntries(
  Object.entries(fields).map(([field, value]) => [field, near(value, drawn[field]) ? own[field] : value]),
);

// ── Of what is attached to the photo ─────────────────────────────────────────

function writeAttached(doc, id, given, { ctx, head }) {
  const seen = seenNode(doc, id, ctx.layout);
  if (!seen) return doc;
  // A size it has none of is one only where the numbers shown are not the stored ones.
  const drawn = sizeWays(ctx).attached.isSame ? (node) => node : sized;
  let fields = changedIn(drawn(seen), given);
  if (isNone(fields)) return doc;
  if (has(fields, "text")) Object.assign(fields, wordsOf(fields));
  const own = head && leafOf(head, id, "photo");
  if (own) fields = headsOf(fields, own, drawn(own));
  const out = setNodeFields(doc, id, fields);
  return own && valueEquals(own, placeIn(out, id).node) ? withNode(out, own) : out;
}

// ── Of what the user put on the artboard ─────────────────────────────────────

function writePlaced(doc, id, given, { ctx, head, keepsPins, keepsEdge }) {
  const seen = seenNode(doc, id, ctx.layout);
  if (!seen) return doc;
  const { node } = placeIn(doc, id);
  const at = boxOf(id, ctx.layout);
  const was = { ...sized(seen), ...(seen.type === "image" ? { height: at.size.h } : null) };
  let fields = changedIn(was, given);
  if (isNone(fields)) return doc;
  if (has(fields, "text")) Object.assign(fields, wordsOf(fields));
  if (node.type === "text" && has(fields, "fillColor")) fields.autoColor = false; // it goes by no background any more
  let isResized = isGrown(node, fields, keepsPins);
  if (node.type === "image") {
    // A camera's logo that is another than it was put there as is stored as it is seen, once
    // anything but its look is changed: its size is said of that one from here on.
    const logo = ctx.layout.logos[id];
    const isStored = !!logo?.src && !valueEquals(logo.natural, node.natural) && (isResized || has(fields, ...PICTURE));
    if (isStored) fields = { natural: logo.natural, pixels: pictureRef(seen.src, ctx.blobs), ...fields };
    // Ink of another shape is as wide as the ink before it, about the same middle.
    const isReshaped = has(fields, "natural") && isHandwriting({ ...was, ...fields });
    if (isStored || isReshaped || has(fields, "height")) {
      Object.assign(fields, { height: sizeAfter({ ...was, ...fields }, fields, at, ctx).h, width: undefined });
    }
    isResized ||= isStored || isReshaped;
  }
  if (isResized) {
    const now = { ...was, ...fields };
    const size = sizeAfter(now, fields, at, ctx);
    const middle = keepsEdge ? clearOfEdges(at, size, ctx.layout) : at.middle;
    const pins = alongKept(aboutItsMiddle(node.place, now, size, middle, ctx.layout), keepsEdge);
    if (!isNone(pins)) fields.place = { ...node.place, ...pins, of: "parent" };
  }
  const own = head && leafOf(head, id, "board");
  if (!own) return setNodeFields(doc, id, fields);
  return placedBack(setNodeFields(doc, id, headsOf(fields, own, sized(own))), id, own, { ctx, head });
}

// ── Of a template's element ──────────────────────────────────────────────────

const overrideOf = (frame, key) => (Object.hasOwn(frame.overrides, key) ? frame.overrides[key] : undefined);
const defined = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

// Which fields of a node say of an override's whether it is as it was; the one of its name, if
// it is not here.
const SAID_BY = { text: ["text", "bind"], bind: ["text", "bind"], source: ["source", "tint"], tint: ["source", "tint"] };

function writeElement(doc, id, given, { ctx, head, keepsPins, keepsEdge }) {
  const part = partOnBoard(doc, id, ctx);
  if (!part) return doc;
  const layout = layoutShowing(doc, id, ctx);
  const at = boxOf(id, layout);
  const was = { ...part, ...(part.type === "image" ? { height: at.size.h } : null) };
  const changed = changedIn(was, given);
  const now = { ...was, ...changed };
  const { source: _source, natural: _natural, tint: _tint, matte: _matte, generation: _generation, pixels: _pixels, ...fields } = changed;
  // Which picture it has is the template's to say, and which logo and in what colour the user's.
  const ref = logoRefOfPicture(now);
  if (ref && !valueEquals(ref, logoRefOfPicture(was))) {
    const { source, tint } = logoPicture(ref);
    Object.assign(fields, { tint }, valueEquals(source, was.source) ? null : { source });
  }
  // Words of its own are in place of any it is bound to, so it has the one or the other.
  if (has(fields, "text")) {
    Object.assign(now, wordsOf(fields));
    Object.assign(fields, fields.bind ? { text: undefined } : { bind: undefined });
  }
  if (isNone(fields)) return doc;

  const frame = frameOf(doc);
  const key = part.element;
  const before = overrideOf(frame, key);
  const override = { ...before, ...fields };
  if (part.place && isGrown(part, fields, keepsPins)) {
    // One on the photo is pinned nowhere yet: to both its edges, where it is.
    const isPinned = !!seenNode(doc, id, layout).place;
    const pins = alongKept(aboutItsMiddle(isPinned ? part.place : null, now, sizeAfter(now, fields, at, ctx), at.middle, layout), keepsEdge && isPinned);
    if (!isNone(pins)) override.place = { ...before?.place, ...pins, of: "parent" };
  }

  const headFrame = head && frameOf(head);
  if (headFrame?.component !== frame.component) return setOverride(doc, key, defined(override));
  const asHeads = seenAsHeads(doc, id, head, ctx);
  if (asHeads) {
    const [own, heads] = [now, asHeads.node].map(saidOf);
    for (const field of Object.keys(override)) {
      const isBack = field !== "place" && (SAID_BY[field] ?? [field]).every((name) => near(own[name], heads[name]));
      if (isBack) override[field] = overrideOf(headFrame, key)?.[field];
    }
  }
  const out = elementBack(setOverride(doc, key, defined(override)), id, key, { ctx, head, asHeads });
  return valueEquals(frameOf(out), headFrame) ? replaceOnBoard(out, headFrame) : out;
}

// ── Where it is ──────────────────────────────────────────────────────────────

// What is about its middle as it was. A text's size is not where that keeps its pins: it is laid
// out from them. A line is as high as its stroke.
const isGrown = (node, fields, keepsPins) => has(fields, "rotation", "height") || (has(fields, "fontSize") && !keepsPins)
  || (isShape(node) && has(fields, "width")) || (isLine(node) && has(fields, "strokeWidth"));

// Where the layout has a thing: its middle, and its size before it is turned.
export function boxOf(id, layout) {
  const { matrix } = layout.boxes[id];
  const [x, y] = affine.apply(matrix, [0.5, 0.5]);
  const [a, b, , c, d] = matrix;
  return { middle: { x, y }, size: { w: Math.hypot(a, c), h: Math.hypot(b, d) } };
}

// How wide a picture is to its height as the layout has it (pictureShapeOf); a logo as the logo.
function aspectOf(node, { pictureSize }) {
  const size = (logoRefOfPicture(node) ? node.natural : pictureShapeOf(node, { pictureSize })) ?? {};
  return size.w > 0 && size.h > 0 ? seenAspect(node, size) : 1;
}

// The size of a node as it is once `fields` are written, its words and its look all in it: a
// preset can be a font, a weight, a size and a turn at once.
function sizeAfter(now, fields, { size }, ctx) {
  if (now.type === "text" || isShape(now)) return nodeSize(now, ctx);
  const aspect = aspectOf(now, ctx);
  return has(fields, "height") ? { w: fields.height * aspect, h: fields.height } : { w: size.w, h: size.w / aspect };
}

// The pins that change of what is bigger or turned, and stays about its middle; all of them of
// what has none.
function aboutItsMiddle(place, { rotation }, size, middle, { size: artboard }) {
  if (!place) return pinsAt(middle, size, rotation, { x: 0, y: 0, ...artboard });
  return pinsAfter(place, middle, size, rotation, { artboard, moved: { h: false, v: false }, isResized: true });
}

/** What a thing is up and down in: the bar of the frame its middle is in, else the whole artboard. */
export function rowAround({ y }, { size, bands }) {
  if (y < bands.top) return { top: 0, bottom: bands.top };
  return y > size.h - bands.bottom ? { top: size.h - bands.bottom, bottom: size.h } : { top: 0, bottom: size.h };
}

function clearOfEdges({ middle, size: was }, { h }, layout) {
  const row = rowAround(middle, layout);
  const half = Math.max(0, row.bottom - row.top - h) / 2;
  const top = row.top + Math.min(middle.y - was.h / 2 - row.top, half) + h / 2;
  const bottom = row.bottom - Math.min(row.bottom - middle.y - was.h / 2, half) - h / 2;
  return { x: middle.x, y: Math.max(top, Math.min(bottom, middle.y)) };
}

// Of those, what is of the axis across it alone: it is `kept` at its edge along the artboard.
const alongKept = ({ h, ...pins }, kept) => (kept || !h ? pins : { h, ...pins });

// ── The head's own again ─────────────────────────────────────────────────────

function leafOf(doc, id, side) {
  const place = placeIn(doc, id);
  return place?.side === side && place.node.type !== "group" ? place.node : undefined;
}
const headsNodeOf = (head, id) => {
  const node = leafOf(head, id, "board");
  return node?.place && node.type !== "instance" ? node : undefined;
};

// The document with the head's own nodes and, where the template is the same, the head's
// changes of its elements: where each of the head's would be seen here, as the photo may be on
// another geometry and the camera turned or hidden. The instance keeps this one's camera and
// whether it is shown, which size the artboard the user's own are pinned to, and the user's own
// do not lay each other out: so this is one layout for all of them. A group is this one's, with
// the head's of what is in it, and the head's very object where that makes it the same.
function asHeadsIn(doc, head) {
  const frame = frameOf(doc);
  const headFrame = frameOf(head);
  const asHeads = (node) => {
    if (node === frame) return headFrame?.component === frame.component ? laidOutAs(headFrame, frame) : node;
    if (node.type !== "group") return headsNodeOf(head, node.id) ?? node;
    const children = sameItems(node.children, node.children.map(asHeads));
    const own = placeIn(head, node.id)?.node;
    const isHeads = own?.type === "group" && sameItems(own.children, children) === own.children && valueEquals({ ...own, children }, { ...node, children });
    if (isHeads) return own;
    return children === node.children ? node : { ...node, children };
  };
  return setBoardChildren(doc, boardOf(doc).children.map(asHeads));
}

// The head's instance with the params (the camera) of `frame` and whether that is shown. The
// same object for as long as those are the same, so that a run of edits is laid out once.
const madeOf = new WeakMap(); // the head's instance → { params, visible, made }
function laidOutAs(headFrame, { params, visible }) {
  if (headFrame.params === params && headFrame.visible === visible) return headFrame;
  const known = madeOf.get(headFrame);
  if (known && known.params === params && known.visible === visible) return known.made;
  const made = { ...headFrame, params, visible };
  madeOf.set(headFrame, { params, visible, made });
  return made;
}

// How a node or an element is seen in `doc`, and where: { node, middle, size }; null for none.
function seenIn(doc, id, ctx) {
  const at = { ...ctx, layout: ctx.layoutOf(doc) };
  const node = placeIn(doc, id) ? seenNode(doc, id, at.layout) : partOnBoard(doc, id, at);
  if (!node) return null;
  const layout = layoutShowing(doc, id, at);
  return { node, ...boxOf(id, layout), artboard: { x: 0, y: 0, ...layout.size } };
}
const seenAsHeads = (doc, id, head, ctx) => seenIn(asHeadsIn(doc, head), id, ctx);

// How they look alike: what each says, but where it is and its own size, which are the boxes'. A
// logo is the one it is seen as, whatever pixels it keeps.
function isSeenAs(one, other) {
  const [a, b] = [one, other].map(({ node }) => {
    const { place: _place, width: _width, height: _height, pixels, ...look } = sized(saidOf(node));
    return { ...look, src: node.src ?? pixels };
  });
  return near(a, b) && near(one.middle, other.middle) && near(one.size, other.size);
}

// With the head's very node, where this one of it is the same or is seen as that would be here,
// whichever of them has its colour given. But not where it has a colour of its own that is not
// seen, as the app gives another in its place: a shadow's the user picked, seen once it no longer
// does.
// Else, along an axis it is seen where the head's is, it has the head's pin.
function placedBack(doc, id, own, { ctx, head }) {
  const { node } = placeIn(doc, id);
  if (own === node) return doc;
  if (valueEquals(own, node)) return withNode(doc, own);
  const [seen, asHeads] = [seenIn(doc, id, ctx), seenAsHeads(doc, id, head, ctx)];
  if (!seen || !asHeads) return doc;
  const isUnseen = (field) => ![own, asHeads.node].some((of) => near(node[field], of[field]));
  if (!GIVEN_COLOURS.some(isUnseen) && isSeenAs(seen, asHeads)) return withNode(doc, own);
  const place = placeAsHeads(node.place, own.place, seen, asHeads);
  return place ? setNodeFields(doc, id, { place }) : doc;
}

// And so has an element, which may be none: the template's own.
function elementBack(doc, id, key, { ctx, head, asHeads }) {
  const override = overrideOf(frameOf(doc), key);
  const seen = override?.place && asHeads && seenIn(doc, id, ctx);
  const place = seen && placeAsHeads(override.place, overrideOf(frameOf(head), key)?.place, seen, asHeads);
  return place ? setOverride(doc, key, defined({ ...override, place: place.h || place.v ? place : undefined })) : doc;
}

// A place with the pins of the axes along which a thing is seen where the head's is as the head
// has them (`own`); null where that is none of them, or they would have it somewhere else.
function placeAsHeads(place, own, seen, asHeads) {
  const axes = [["h", "x"], ["v", "y"]]
    .filter(([axis, along]) => near(seen.middle[along], asHeads.middle[along]) && !valueEquals(place[axis] ?? null, own?.[axis] ?? null))
    .map(([axis]) => axis);
  if (!axes.length) return null;
  const pinned = { ...seen.node, place: { ...seen.node.place, ...Object.fromEntries(axes.map((axis) => [axis, asHeads.node.place[axis]])) } };
  if (!near(placedCentre(pinned, seen.size, seen.artboard), seen.middle)) return null;
  return defined({ ...place, ...Object.fromEntries(axes.map((axis) => [axis, own?.[axis]])) });
}

// What moving, scaling or turning layers on the stage makes of a document, a drag's every
// move and the arrow keys': fields of their nodes, and the side they are on, the photo's or
// the artboard's (docs/edit-document.md, 3.4 and 13.3 item 8).
//
// All of it is worked out from how each was as the gesture began, on the artboard as it was
// laid out then, and never from where the last move left it: there and back is where it was,
// to the last digit, and nothing is laid out on the way. It is written on the document there
// is by then, and only the fields a move has a say in: an undo in the middle of a drag, or a
// colour, stays.
//
// Where things are and how big is in R here. A node on the photo has a point of it and sizes
// against its width; one on the artboard, pins to its edges and sizes in R, and so has a
// template's element by its override, wherever it is.

import { isShape, sizeFieldsOf, valueEquals } from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { extent } from "../frameUserTemplates";
import { layerSize } from "../layerSizeFields";
import { applyTextCase } from "../textState";
import { withLaidOutWords } from "./bindings";
import { apart, quadOfBox, within } from "./boardLayers";
import { boxAbout, nodeSize, pinsAt, placedCentre } from "./boxes";
import { removeNode, sameItems, setNodeFields } from "./commands";
import { componentOf, frameOf, patchOverride } from "./frameCommands";
import { resolveInstance } from "./layout";
import { childrenOf, isShownIn, leafIdsOf, leavesOf, placeIn, siblingsOf, topmost, withNode } from "./nodeTree";
import { scaledNodeSizes } from "./nodeSizes";
import { sourceIdOf } from "./photoSources";
import { logoRefOfPicture, pictureRef } from "./pictures";
import { near, whole } from "./same";
import { aspectOf, canConvert, convertNode, placeOnBoard, placeOnPhoto, putConverted } from "./sides";

const isGroup = ({ type }) => type === "group";
const otherSide = (side) => (side === "photo" ? "board" : "photo");

// A text, a picture or a shape, on the photo or on the artboard. A wash covers what it is on,
// and the photo is where the artboard has it.
const isMovable = (node) => node.type === "text" || isShape(node) || (node.type === "image" && node.source?.kind !== "source");
// Words bound to the photo's data and logos stay on the side they are on wherever they are
// dragged. (A command puts them on the other.)
const goesAcross = (node) => isMovable(node) && !node.bind && !logoRefOfPicture(node);

// ── As a gesture begins ──────────────────────────────────────────────────────

/**
 * What a gesture moves, as it is as that begins. A group that is one of `ids` goes with all that
 * is in it, what is hidden or locked too, or it would be left behind; which of them may be
 * dragged at all is the caller's to say. The photo, the artboard, the template's instance and a
 * wash don't move: they are none of these.
 * @param {object} ctx  the history's (editHistory.contextOf), of `doc`
 * @returns {{ doc, ctx, units, items, across }}
 *   units: one for each of the topmost of `ids`, { id, side, isJudged, wasOn, wasApart }.
 *     isJudged: whether moving it can take it to the other side: all of it at once, and nothing
 *     in a group nor an element. wasOn, wasApart: whether all of it was on the photo, or none
 *   items: each text, picture and shape in them, { id, kind: "node" | "element", unit, press, center,
 *     size, quad, typedQuad, isShown }. unit: the index of its unit; press: its node, or
 *     { part, override, component } of an element: how it is laid out, placed on the artboard
 *     (also one on the photo), what the user has changed of it, and of which template it is;
 *     size: its own, before it is turned, of the words as they are typed; quad: the corners of
 *     what is seen of it, in capitals where it is in those, and typedQuad of the words as typed
 *   across: Map, unit id → what it is on the other side, once a move has taken it there
 */
export function startGesture(doc, ids, ctx) {
  const units = [];
  const items = [];
  const elements = elementsAt(doc, ctx);
  for (const id of movableOf(doc, ids, ctx.layout)) {
    const place = placeIn(doc, id);
    const own = place ? leafItems(doc, place, ctx) : [elements(id)];
    items.push(...own.map((item) => ({ ...item, unit: units.length })));
    units.push(place ? unitOf(doc, id, place, own, ctx) : { id, side: "board", isJudged: false });
  }
  return { doc, ctx, units, items, across: new Map() };
}

/** Those of these that a gesture moves, a group as one: the topmost of them that are a text, a
 *  picture or a shape, or have one in them. */
export function movableOf(doc, ids, layout) {
  const parts = partsOf(doc, layout);
  return topmost(doc, ids).filter((id) => {
    const place = placeIn(doc, id);
    if (!place) return parts.some((part) => part.id === id && isMovable(part));
    // Where the photo is not known to be, neither is what is attached to it.
    return (place.side === "board" || layout.photo) && leavesOf([place.node]).some(isMovable);
  });
}

// What a template has on this photo, as it is drawn.
const partsOf = (doc, layout) => layout.resolved[frameOf(doc)?.id] ?? [];

function unitOf(doc, id, { node, side, groups }, items, ctx) {
  const isJudged = !groups.length && leavesOf([node]).every(goesAcross) && canConvert(doc, id, otherSide(side), ctx) === null;
  if (!isJudged) return { id, side, isJudged };
  const { box } = ctx.layout.photo;
  const seen = seenOf(items);
  return { id, side, isJudged, wasOn: seen.every(({ quad }) => within(quad, box)), wasApart: seen.every(({ quad }) => apart(quad, quadOfBox(box))) };
}

/** Those of a unit's items that are seen, which say where a group is; all where none is. */
export function seenOf(items) {
  const shown = items.filter(({ isShown }) => isShown);
  return shown.length ? shown : items;
}

function leafItems(doc, { node, side }, ctx) {
  return leavesOf([node]).filter(isMovable).map((leaf) => {
    const inR = side === "photo" ? { ...leaf, ...scaledNodeSizes(leaf, ctx.layout.photo.unit) } : leaf;
    return { ...boxOf(inR, ctx), id: leaf.id, kind: "node", press: leaf, isShown: isShownIn(doc, leaf.id) };
  });
}

// What a template has on this photo of an id ("frame/model"), as an item.
function elementsAt(doc, ctx) {
  const { layout, env } = ctx;
  const frame = frameOf(doc);
  const parts = partsOf(doc, layout);
  let placed = null; // the elements, those on the photo too, by the place they have on the artboard
  return (id) => {
    const drawn = parts.find((part) => part.id === id);
    if (!drawn.place) placed ??= resolveInstance(frame, componentOf(doc, frame), layout, env, { onBoard: true });
    const part = drawn.place ? drawn : placed.find((other) => other.id === id);
    const override = Object.hasOwn(frame.overrides, part.element) ? frame.overrides[part.element] : {};
    return { ...boxOf(part, ctx), id, kind: "element", press: { part, override, component: frame.component }, isShown: isShownIn(doc, id) };
  };
}

// Where a leaf is on the artboard, its sizes in R: { center, size, quad, typedQuad }.
function boxOf(node, ctx) {
  const { layout, measure } = ctx;
  const { size, matrix } = laidOut(node, ctx);
  const [x, y] = affine.apply(matrix, [0.5, 0.5]);
  const center = { x, y };
  const typedQuad = affine.quad(matrix, { x: 0, y: 0, w: 1, h: 1 });
  const { text } = withLaidOutWords(node, layout.texts);
  const seen = node.type === "text" ? applyTextCase(text, node.textCase) : text;
  const quad = seen === text ? typedQuad : boxAbout(center, nodeSize({ ...node, text: seen }, { measure }), node.rotation).quad;
  return { center, size, quad, typedQuad };
}

function laidOut(node, { layout, measure, env }) {
  const box = layout.boxes[node.id];
  if (box) {
    const [a, b, , c, d] = box.matrix;
    return { matrix: box.matrix, size: { w: Math.hypot(a, c), h: Math.hypot(b, d) } };
  }
  // The history lays out nothing that is attached to the photo. And a logo this photo's camera
  // has none of is nowhere: in a group it goes with the rest, as it is stored.
  const size = nodeSize(withLaidOutWords(node, layout.texts), { measure, aspect: aspectOf(node, env) });
  const artboard = { x: 0, y: 0, ...layout.size };
  const center = node.anchor ? pointOf(affine.apply(affine.invert(layout.photo.toS1n), [node.anchor.u, node.anchor.v])) : placedCentre(node, size, artboard);
  return { matrix: boxAbout(center, size, node.rotation).matrix, size };
}

const pointOf = ([x, y]) => ({ x, y });

// ── What a move is ───────────────────────────────────────────────────────────

// How far it goes along each axis, in R. A way there and back again is only off in its last
// digits, and is none.
const NO_WAY = 1e-9;
const alongOf = ({ dx = 0, dy = 0 }, { w, h }) => [[dx, w], [dy, h]].map(([d, length]) => (Math.abs(d) > NO_WAY ? d * length : 0));
const isGrown = ({ k = 1, kw = 1, kh = 1 }) => k !== 1 || kw !== 1 || kh !== 1;
const isTurned = ({ turn = 0 }) => turn !== 0;
const isStill = (move, size) => !isGrown(move) && !isTurned(move) && alongOf(move, size).every((along) => along === 0);

// What a move has a say in: a drag writes no size, for what an undo in the middle of it made
// of that to stay.
const says = (move, ...keys) => keys.some((key) => move[key] !== undefined);
const saysSize = (move) => says(move, "k", "kw", "kh");

// ── What it makes of a leaf ──────────────────────────────────────────────────

// Below, `own` has the fields as they were, which they are again where the move is none: the
// node itself, or of an element what the user had changed of it.

const angleAfter = (node, own, move) => (isTurned(move) ? whole((node.rotation ?? 0) + move.turn) : own.rotation);

const OWN_SIZE = ["fontSize", "width", "height"];

/** The sizes that go with it: a text's and a shape's own, and with `effects` its outline, shadow
 *  and glow. (A picture's own is another field on each side.) */
function sizesAfter(node, own, { k = 1, kw = 1, kh = 1, effects = false }) {
  const all = sizeFieldsOf(node);
  const fields = effects ? all : all.filter((field) => OWN_SIZE.includes(field));
  return Object.fromEntries(fields.map((field) => {
    const by = k * (field === "width" ? kw : field === "height" ? kh : 1);
    return [field, by === 1 ? own[field] : whole(layerSize(node, field) * by)];
  }));
}

function attachedAfter(node, move, { layout: { size, photo: { toS1n: m } } }) {
  const [x, y] = alongOf(move, size);
  const { k = 1 } = move;
  return {
    ...(says(move, "dx", "dy") ? { anchor: x || y ? { u: node.anchor.u + m[0] * x + m[1] * y, v: node.anchor.v + m[3] * x + m[4] * y } : node.anchor } : null),
    ...(saysSize(move) ? { ...sizesAfter(node, node, move), ...(node.type === "image" ? { scale: node.scale * k } : null) } : null),
    ...(says(move, "turn") ? { rotation: angleAfter(node, node, move) } : null),
  };
}

function placedAfter(node, own, { center, size }, move, { layout, measure, blobs }) {
  const [x, y] = alongOf(move, layout.size);
  const isBack = isStill(move, layout.size);
  const { k = 1 } = move;
  const rotation = isTurned(move) ? angleAfter(node, own, move) : node.rotation;
  const fields = {
    ...(saysSize(move) ? sizesAfter(node, own, move) : null),
    ...(says(move, "turn") ? { rotation: angleAfter(node, own, move) } : null),
  };
  // Measured anew: a text on the page is not exactly k times as wide, nor a line as high.
  const grown = isGrown(move) && (node.type === "text" || isShape(node))
    ? nodeSize({ ...withLaidOutWords(node, layout.texts), ...sizesAfter(node, node, move) }, { measure })
    : { w: size.w * k, h: size.h * k };
  // A camera's logo that is another than it was put there as is stored as it is seen, once
  // anything is done to it: its size is said of that one from here on.
  const logo = layout.logos[node.id];
  const isAnother = !!logo?.src && !valueEquals(logo.natural, node.natural);
  const isStored = isAnother && !isBack;
  if (isAnother) {
    const src = layout.colors?.[node.id]?.src ?? logo.src;
    Object.assign(fields, isStored ? { natural: logo.natural, pixels: pictureRef(src, blobs) } : { natural: own.natural, pixels: own.pixels });
  }
  if (node.type === "image" && (isAnother || says(move, "k"))) {
    Object.assign(fields, isStored || isGrown(move) ? { height: grown.h, width: undefined } : { height: own.height, width: own.width });
  }
  const pins = isBack ? {} : pinsAfter(node.place, { x: center.x + x, y: center.y + y }, grown, rotation, {
    artboard: layout.size, moved: { h: x !== 0, v: y !== 0 }, isResized: isGrown(move) || isTurned(move) || isStored,
  });
  return { ...fields, place: Object.keys(pins).length ? { ...own.place, ...pins, of: "parent" } : own.place };
}

/** The pins that change. Along an axis it was moved along, a thing is pinned to what it is
 *  nearest to there now. What was only made bigger, or turned, stays about its middle and keeps
 *  the edge it is pinned to, at another distance; pinned to the artboard's middle, or by a
 *  template to its band's, it is as far from that as it was. */
export function pinsAfter(place, { x, y }, { w, h }, rotation, { artboard, moved, isResized }) {
  const made = pinsAt({ x, y }, { w, h }, rotation, { x: 0, y: 0, ...artboard });
  const { ew, eh } = extent(w, h, rotation);
  const kept = {
    h: samePin(place.h, x - ew / 2, artboard.w - x - ew / 2),
    v: samePin(place.v, y - eh / 2, artboard.h - y - eh / 2),
  };
  const pins = {};
  for (const axis of ["h", "v"]) {
    const pin = moved[axis] ? made[axis] : isResized ? kept[axis] : null;
    if (pin) pins[axis] = pin;
  }
  return pins;
}

/** The pin to the same edge, which is now this far from the artboard's start or its end; null
 *  where there is none to keep, or it is of the middle. */
function samePin(pin, fromStart, fromEnd) {
  if (!pin || pin.edge === "center") return null;
  return { ...pin, d: pin.edge === "left" || pin.edge === "top" ? fromStart : fromEnd };
}

// ── Which side it is on ──────────────────────────────────────────────────────

/**
 * The side a move takes a unit to: all of it goes, what is hidden too, by what is seen of it.
 * Off the photo once none of that is on it any more and some is in a margin; onto it once all of
 * that is on it. What a command put on a side is not taken off it by a nudge: the photo keeps
 * what was all off it by then, and the artboard what was all on the photo, but what a drag took
 * off the photo goes back there.
 */
function sideAfter({ side, wasOn, wasApart }, items, moves, judges, { layout: { size, photo }, crossings }) {
  const seen = seenOf(items);
  if (seen.every(({ id }) => isStill(moves[id] ?? {}, size))) return side;
  // By where its corners are then: what is scaled or turned is not judged.
  const after = ({ id }, quad) => {
    const [dx, dy] = alongOf(moves[id] ?? {}, size);
    return quad.map(([x, y]) => [x + dx, y + dy]);
  };
  if (side === "board") {
    const mayGo = (judges === "drag" && !wasOn) || items.every(({ id }) => crossings.wasDragged(id));
    return mayGo && seen.every((item) => within(after(item, item.quad), photo.box)) ? "photo" : "board";
  }
  if (wasApart && items.some(({ id }) => crossings.keptOnPhoto(id))) return "photo";
  if (!seen.every((item) => apart(after(item, item.quad), quadOfBox(photo.box)))) return "photo";
  // By the words as they are typed too: a save leaves out what is off the artboard by those
  // (boardLayers.isOffBoard), and would leave out what only capitals put in a margin.
  const artboard = quadOfBox({ x: 0, y: 0, ...size });
  return seen.some((item) => [item.quad, item.typedQuad].every((quad) => !apart(after(item, quad), artboard))) ? "board" : "photo";
}

// What a unit is on one side: as it was, or made one of the other, once for all the moves.
function unitOn(gesture, { id, side }, to) {
  const { node } = placeIn(gesture.doc, id);
  if (to === side) return { node, depths: [], leaves: null };
  if (!gesture.across.has(id)) {
    const made = convertNode(node, to, gesture.ctx);
    gesture.across.set(id, { ...made, leaves: new Map(leavesOf([made.node]).map((leaf) => [leaf.id, leaf])) });
  }
  return gesture.across.get(id);
}
const leafOn = (gesture, unit, item, to) => (to === unit.side ? item.press : unitOn(gesture, unit, to).leaves.get(item.id));

// What the two sides have otherwise of the same thing.
const OF_ITS_SIDE = new Set(["anchor", "place", "occlusion", "scale", "width", "height", "autoColor"]);

// What was done to a leaf meanwhile, for it on the other side, where its sizes are `k` times
// what they are here: what it has otherwise than `was`, which is what this gesture has of it on
// this side.
function doneMeanwhile(now, was, k) {
  const sizes = sizeFieldsOf(now);
  const done = {};
  for (const key of Object.keys({ ...was, ...now })) {
    if ((OF_ITS_SIDE.has(key) && !sizes.includes(key)) || near(now[key], was[key])) continue;
    done[key] = sizes.includes(key) && now[key] !== undefined ? now[key] * k : now[key];
  }
  return "fillColor" in done && now.type === "text" ? { ...done, autoColor: false } : done;
}

const withoutNone = (fields) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

// A node a move has put back as it was as the gesture began is that very one: what goes by the
// object (a layout, a picture kept) goes on by the one it had. So is a group, where all that is
// in it is. What the move did not move stays the one there is, though it says the same.
function asBegan(node, was, isMoved) {
  if (!was || node === was) return node;
  if (!isGroup(node) || !isGroup(was)) return isMoved(node.id) && valueEquals(node, was) ? was : node;
  const before = new Map(was.children.map((child) => [child.id, child]));
  const mapped = sameItems(node.children, node.children.map((child) => asBegan(child, before.get(child.id), isMoved)));
  const children = sameItems(was.children, mapped);
  const made = children === node.children ? node : { ...node, children };
  return children === was.children && valueEquals(made, was) ? was : made;
}

// `out`, which a move has made of `latest`, with what it wrote of this node so.
function backAsBegan(out, latest, gesture, id, isMoved) {
  const [node, now, was] = [out, latest, gesture.doc].map((doc) => placeIn(doc, id)?.node);
  return node === now ? out : withNode(out, asBegan(node, was, isMoved));
}

// Where it was as the gesture began: over what it was over that is there still.
function backAt(doc, gesture, { id }) {
  const parentId = placeIn(gesture.doc, id).parent.id;
  const there = new Set(childrenOf(doc, parentId).map((node) => node.id));
  const before = siblingsOf(gesture.doc, id).map((node) => node.id);
  return { parentId, above: before.slice(0, before.indexOf(id)).findLast((other) => there.has(other)) ?? null };
}

// ── A move ───────────────────────────────────────────────────────────────────

/**
 * `latest`, the document there is by now, with what a gesture has moved so far.
 * @param {object} moves  leaf id → { dx, dy, k, kw, kh, turn, effects }, since the gesture began.
 *   dx, dy: fractions of the artboard as it is shown; k: how many times as large, about its middle;
 *   kw, kh: of a shape, how many times as wide and as high, before it is turned; turn: degrees;
 *   effects: its outline, shadow and glow as well. What one leaves out it has no say in.
 *   A leaf with none stays, and a group's id is none (perLeaf)
 * @param {object} options
 *   judges: whether it can take something to the other side. "drag": wholly onto the photo, or
 *     off it into a margin. "panel": off it likewise, and onto it only what a drag took off it.
 *     false: not at all, for what scales or turns
 * What is not there any more, and an element of a template that is another by now, is left out.
 * Where the photo is drawn from another of its pictures by now (an undo in the middle of a drag),
 * all of it is: what is attached has other numbers there, which this gesture knows nothing of.
 */
export function transformed(latest, gesture, moves, { judges }) {
  if (sourceIdOf(latest) !== sourceIdOf(gesture.doc)) return latest;
  const { units, ctx } = gesture;
  const itemsOf = units.map(() => []);
  for (const item of gesture.items) if (item.kind === "element" || placeIn(latest, item.id)) itemsOf[item.unit].push(item);
  const isMoved = (id) => !!moves[id];
  let out = latest;
  const crossing = []; // [{ unit, to, node }], in the order they are drawn
  units.forEach((unit, i) => {
    const items = itemsOf[i];
    if (!items.length) return;
    if (items[0].kind === "element") {
      out = backAsBegan(elementAfter(out, items[0], moves[unit.id], ctx), latest, gesture, frameOf(latest)?.id, () => true);
      return;
    }
    const at = placeIn(latest, unit.id);
    if (!at || (at.side !== unit.side && !unit.isJudged)) return;
    const to = judges && unit.isJudged && !at.groups.length ? sideAfter(unit, items, moves, judges, ctx) : at.side;
    const byId = new Map(items.map((item) => [item.id, item]));
    // One with something in it by now that this gesture knows nothing of stays where it is.
    if (to !== at.side && leavesOf([at.node]).every(({ id }) => byId.has(id))) {
      crossing.push({ unit, to, node: acrossAfter(gesture, unit, at, to, byId, moves) });
      return;
    }
    for (const item of items) {
      if (moves[item.id] && placeIn(latest, item.id).side === at.side) out = setNodeFields(out, item.id, nodeAfter(item, leafOn(gesture, unit, item, at.side), moves[item.id], ctx));
    }
    if (at.side === unit.side) out = backAsBegan(out, latest, gesture, at.groups[0] ?? unit.id, isMoved);
  });
  return crossing.length ? putAcross(out, gesture, crossing) : out;
}

const nodeAfter = (item, node, move, ctx) => (node.anchor ? attachedAfter(node, move, ctx) : placedAfter(node, node, item, move, ctx));

function elementAfter(doc, item, move, ctx) {
  const { part, override, component } = item.press;
  const frame = frameOf(doc);
  const isGone = !frame || frame.component !== component || frame.hidden.includes(part.element) || frame.detached?.includes(part.element);
  return !move || isGone ? doc : patchOverride(doc, part.element, placedAfter(part, override, item, move, ctx));
}

// The node of a unit on the side `to`, moved, with what was done to it meanwhile where it is.
function acrossAfter(gesture, unit, { node, side }, to, items, moves) {
  const { unit: inR } = gesture.ctx.layout.photo;
  const k = to === "board" ? inR : 1 / inR;
  const carried = (now) => {
    if (isGroup(now)) return { ...now, children: now.children.map(carried) };
    const item = items.get(now.id);
    const [was, made] = [side, to].map((one) => leafOn(gesture, unit, item, one));
    return withoutNone({ ...made, ...doneMeanwhile(now, was, k), ...(moves[now.id] ? nodeAfter(item, made, moves[now.id], gesture.ctx) : null) });
  };
  return carried(node);
}

// All of them are taken out first: where what goes over goes is asked of what stays, and of
// several, each is over the one before it. What goes back, then, goes where it was.
function putAcross(doc, gesture, crossing) {
  let out = crossing.reduce((left, { unit }) => removeNode(left, unit.id), doc);
  const isBack = ({ unit, to }) => to === unit.side;
  const last = {};
  for (const { unit, to, node } of crossing.filter((one) => !isBack(one))) {
    const at = last[to] ?? (to === "photo" ? placeOnPhoto : placeOnBoard)(out);
    out = putConverted(out, node, at, unitOn(gesture, unit, to).depths);
    last[to] = { ...at, above: unit.id };
  }
  for (const { unit, node } of crossing.filter(isBack)) {
    out = putConverted(out, asBegan(node, placeIn(gesture.doc, unit.id).node, () => true), backAt(out, gesture, unit));
  }
  return out;
}

/**
 * One move of all that a gesture has, as transformed takes it.
 * @param {object} whole  a move, each leaf's the same; or with `about`, a point of the artboard
 *   ({ x, y }, fractions of it), all of it scaled (`k`) or turned (`turn`) about that as one
 *   thing: what is in it goes as far from it, and its outlines, shadows and glows grow with it
 */
export function asOne({ items, ctx: { layout } }, { about, ...move }) {
  const { w, h } = layout.size;
  const { k = 1, turn = 0 } = move;
  const radians = (turn * Math.PI) / 180;
  const [cos, sin] = [k * Math.cos(radians), k * Math.sin(radians)];
  return Object.fromEntries(items.map(({ id, center }) => {
    if (!about) return [id, move];
    const [x, y] = [center.x - about.x * w, center.y - about.y * h];
    return [id, { ...move, dx: (x * cos - y * sin - x) / w, dy: (x * sin + y * cos - y) / h, ...(says(move, "k") && { effects: true }) }];
  }));
}

/** Moves given by what is moved as one, a group by its own id, as transformed takes them: a
 *  group's is each of its leaves', what is hidden or locked too. */
export function perLeaf(doc, moves) {
  return Object.fromEntries(Object.entries(moves).flatMap(([id, move]) => leafIdsOf(doc, [id]).map((leaf) => [leaf, move])));
}
